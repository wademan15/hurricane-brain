/**
 * Space: the one room every sound in Cohereah sits in.
 *
 * The earlier comb room turned the natural wander of a measured pitch into level swings that were
 * not in the data (a sustained tone gliding across a comb peak got louder and quieter), so the
 * tones and blooms were left dry, and dry sounded clinical. This room is built so that it cannot
 * do that:
 *
 *  - Only a late tail. A predelay of 80 ms or more separates it from the dry sound, so there are no
 *    early reflections to colour the tone.
 *  - Dense. Eight long delay lines (47 to 137 ms, about 0.7 s in all) fed back through a lossless
 *    mixing matrix (Householder), behind three allpass diffusers. A gliding tone meets thousands of
 *    overlapping resonances instead of six sparse ones, and stays on any one of them for far less
 *    time than it takes to ring up.
 *  - Low-passed on the way in and inside the loop, and high-passed below 110 Hz, so the tail is warm
 *    and never muddy or hissy.
 *  - Quiet. It returns well under the dry sound, so whatever colour it has left moves the total
 *    level by a fraction of a decibel. Verified by the level-swing test (test/space.test.ts and
 *    test/recording.test.ts).
 *  - Decorrelated left and right from the same eight lines with orthogonal sign patterns. Both ears
 *    get the same dry signal and the same tail spectrum; there is no frequency difference between
 *    the ears (no binaural beat), and nothing is modulated.
 *
 * Static and deterministic: no modulation, no noise, no clock. Decays to exact zero.
 * Provisional numbers live in SPACE_PARAMS.
 */

import { lpCoef } from './dsp.ts';
import type { SpaceRecipe } from './timbre.ts';

export const SPACE_PARAMS = {
  /** Delay line lengths in samples at 48 kHz (primes: no common period). */
  lines: [2269, 2711, 3251, 3769, 4391, 4999, 5743, 6577] as const,
  /** Allpass diffuser lengths in samples at 48 kHz, and their coefficient. */
  diffusers: [241, 383, 571] as const,
  diffusion: 0.6,
  /** The tail is high-passed here on the way in, Hz. */
  lowCutHz: 110,
  /** Longest predelay the buffer holds, seconds. */
  maxPredelayS: 0.25,
  /** Tail level at amount 1 and send 1 (measured: the tail sits about 9 dB under a steady dry sound). */
  returnLevel: 1.0,
  /** When the recipe changes, the return dips and comes back over this long, seconds. */
  swapFadeS: 0.4,
  /** Values in the loop under this are flushed to exact zero (under -140 dBFS at the output). */
  flush: 2e-6,
} as const;

/** Orthogonal sign patterns (rows of a Hadamard matrix) for the left and right taps. */
const SIGN_L = [1, -1, 1, -1, 1, -1, 1, -1];
const SIGN_R = [1, 1, -1, -1, 1, 1, -1, -1];
const N = 8;

export class Space {
  private sr: number;
  private bufs: Float64Array[];
  private idx = new Int32Array(N);
  private lp = new Float64Array(N);
  private gains = new Float64Array(N);
  private damp = 0;
  private apBuf: Float64Array[];
  private apIdx: Int32Array;
  private pre: Float64Array;
  private preW = 0;
  private preLen = 1;
  private inLp1 = 0;
  private inLp2 = 0;
  private inHp = 0;
  private inA = 0;
  private hpA = 0;
  private norm = 1;
  private recipe: SpaceRecipe;
  private pending: SpaceRecipe | null = null;
  /** Return fade used only while swapping recipes: 1 = open. */
  private swap = 1;
  private swapStep = 0;
  private live = 0;
  outL = 0;
  outR = 0;

  constructor(sr: number, recipe: SpaceRecipe) {
    this.sr = sr;
    const k = sr / 48000;
    this.bufs = SPACE_PARAMS.lines.map((n) => new Float64Array(Math.max(8, Math.round(n * k))));
    this.apBuf = SPACE_PARAMS.diffusers.map((n) => new Float64Array(Math.max(4, Math.round(n * k))));
    this.apIdx = new Int32Array(this.apBuf.length);
    this.pre = new Float64Array(Math.ceil(SPACE_PARAMS.maxPredelayS * sr) + 2);
    this.hpA = lpCoef(SPACE_PARAMS.lowCutHz, sr);
    this.swapStep = 1 / (SPACE_PARAMS.swapFadeS * sr);
    this.recipe = recipe;
    this.apply(recipe);
  }

  private apply(r: SpaceRecipe): void {
    const sr = this.sr;
    this.recipe = r;
    const t60 = Math.min(12, Math.max(0.3, r.decayS));
    let g2 = 0;
    for (let i = 0; i < N; i++) {
      this.gains[i] = Math.pow(10, (-3 * this.bufs[i].length) / (sr * t60));
      g2 += this.gains[i] * this.gains[i];
    }
    // Steady-state power of a lossless-mixed loop grows as 1/(1 - g^2): take it out, so a longer
    // decay is longer, not louder.
    this.norm = Math.sqrt(1 - g2 / N) / Math.sqrt(N);
    this.damp = lpCoef(Math.min(0.4 * sr, Math.max(400, r.dampHz * 1.6)), sr);
    this.inA = lpCoef(Math.min(0.4 * sr, Math.max(300, r.dampHz)), sr);
    this.preLen = Math.max(1, Math.min(this.pre.length - 1, Math.round(Math.max(0.08, r.predelayS) * sr)));
  }

  /** Change the room. While sound is in it, the return dips to zero, the room changes, and it comes back. */
  setRecipe(r: SpaceRecipe): void {
    const c = this.pending ?? this.recipe;
    if (c.decayS === r.decayS && c.dampHz === r.dampHz && c.predelayS === r.predelayS && c.amount === r.amount && (c.width ?? 1) === (r.width ?? 1)) return;
    if (this.live === 0) {
      this.apply(r);
      this.pending = null;
      return;
    }
    this.pending = r;
  }

  /** True while anything is still sounding inside. */
  get ringing(): boolean {
    return this.live > 0;
  }

  /** One sample in; `outL` and `outR` hold the tail (already scaled by the recipe's amount). */
  run(x: number): void {
    if (x === 0 && this.live === 0) {
      this.outL = 0;
      this.outR = 0;
      if (this.pending) {
        this.apply(this.pending);
        this.pending = null;
        this.swap = 1;
      }
      return;
    }
    const F = SPACE_PARAMS.flush;
    // ---- way in: band-limit, predelay, diffuse ----
    this.inLp1 += (x - this.inLp1) * this.inA;
    this.inLp2 += (this.inLp1 - this.inLp2) * this.inA;
    this.inHp += (this.inLp2 - this.inHp) * this.hpA;
    let s = this.inLp2 - this.inHp;
    if (s < F * 1e-3 && s > -F * 1e-3) s = 0;
    const fed = s !== 0;
    const pre = this.pre;
    let r = this.preW - this.preLen;
    if (r < 0) r += pre.length;
    const delayed = pre[r];
    pre[this.preW] = s;
    if (++this.preW >= pre.length) this.preW = 0;
    s = delayed;
    const g = SPACE_PARAMS.diffusion;
    for (let j = 0; j < this.apBuf.length; j++) {
      const b = this.apBuf[j];
      const i = this.apIdx[j];
      const d = b[i];
      const y = d - g * s;
      let w = s + g * y;
      if (w < F && w > -F) w = 0;
      b[i] = w;
      this.apIdx[j] = i + 1 >= b.length ? 0 : i + 1;
      s = y;
    }
    // ---- the loop ----
    let sum = 0;
    let l = 0;
    let rr = 0;
    let energy = 0;
    const lp = this.lp;
    for (let i = 0; i < N; i++) {
      const y = this.bufs[i][this.idx[i]];
      l += SIGN_L[i] * y;
      rr += SIGN_R[i] * y;
      let v = lp[i] + (y - lp[i]) * this.damp;
      if (v < F && v > -F) v = 0;
      lp[i] = v;
      v *= this.gains[i];
      this.fbv[i] = v;
      sum += v;
    }
    sum *= 2 / N;
    for (let i = 0; i < N; i++) {
      let w = s + this.fbv[i] - sum;
      if (w < F && w > -F) w = 0;
      else energy = 1;
      this.bufs[i][this.idx[i]] = w;
      if (++this.idx[i] >= this.bufs[i].length) this.idx[i] = 0;
    }
    // `live` counts down the longest path once nothing above the flush level is being written.
    if (energy !== 0 || x !== 0 || fed) this.live = this.pre.length + this.bufs[N - 1].length + 2048;
    else if (this.live > 0) this.live--;
    if (this.live === 0) {
      this.inLp1 = 0;
      this.inLp2 = 0;
      this.inHp = 0;
    }
    // ---- recipe swap: dip, change, return ----
    if (this.pending) {
      this.swap -= this.swapStep;
      if (this.swap <= 0) {
        this.swap = 0;
        this.apply(this.pending);
        this.pending = null;
      }
    } else if (this.swap < 1) this.swap = Math.min(1, this.swap + this.swapStep);
    const sw = this.swap >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * this.swap);
    const out = this.norm * SPACE_PARAMS.returnLevel * this.recipe.amount * sw;
    // Width: 1 keeps the two decorrelated taps, 0 folds them to the middle.
    const w = this.recipe.width ?? 1;
    const mid = 0.5 * (l + rr);
    const side = 0.5 * (l - rr) * w;
    this.outL = (mid + side) * out;
    this.outR = (mid - side) * out;
  }
  private fbv = new Float64Array(N);
}

/**
 * Put a finished mono sound in a room, offline (cues and anything else rendered ahead of time).
 * Returns the dry sound plus the tail in both channels, `tailS` seconds longer than the input.
 * `amount` scales the recipe's own amount (1 = as designed).
 */
export function renderInSpace(mono: Float32Array, sr: number, recipe: SpaceRecipe, amount = 1, tailS = recipe.decayS): { left: Float32Array; right: Float32Array } {
  const n = mono.length + Math.round(tailS * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const sp = new Space(sr, { ...recipe, amount: recipe.amount * amount });
  // The last 50 ms fade to zero, so a tail cut short by `tailS` never ends on a step.
  const fade = Math.min(n, Math.round(0.05 * sr));
  for (let i = 0; i < n; i++) {
    const x = i < mono.length ? mono[i] : 0;
    sp.run(x);
    const w = i >= n - fade ? 0.5 + 0.5 * Math.cos((Math.PI * (i - (n - fade) + 1)) / fade) : 1;
    left[i] = (i < mono.length ? x : 0) + sp.outL * w;
    right[i] = (i < mono.length ? x : 0) + sp.outR * w;
  }
  return { left, right };
}

/**
 * The room's impulse response (tail only, no dry), for a browser ConvolverNode: the same room for
 * sounds played with the browser's own oscillators.
 */
export function spaceImpulse(sr: number, recipe: SpaceRecipe, seconds = Math.min(8, recipe.decayS * 1.2 + 0.3)): { left: Float32Array; right: Float32Array } {
  const n = Math.round(seconds * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const sp = new Space(sr, recipe);
  const fade = Math.round(0.1 * sr);
  for (let i = 0; i < n; i++) {
    sp.run(i === 0 ? 1 : 0);
    const w = i >= n - fade ? 0.5 + 0.5 * Math.cos((Math.PI * (i - (n - fade) + 1)) / fade) : 1;
    left[i] = sp.outL * w;
    right[i] = sp.outR * w;
  }
  return { left, right };
}
