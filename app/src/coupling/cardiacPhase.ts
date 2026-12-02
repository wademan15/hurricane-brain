/**
 * Cardiac-phase locking of alpha: does the strength of alpha depend on where in the heartbeat
 * cycle it is measured?
 *
 * The ear-sensor alpha envelope is binned by cardiac phase (time since the beat as a fraction of
 * the beat-to-beat interval) and the modulation index (Tort et al. 2010: the KL divergence of the
 * phase-binned amplitude from uniform, divided by log N) is compared with the same index after
 * circularly shifting the beat train by seeded random offsets. That keeps both rhythms intact and
 * only breaks their alignment, so the chance level comes from the same procedure as the value.
 * With headset pulse timing, beats are moved earlier by the pulse transit time.
 */

import { Rng, Svf, OnePole } from '../audio/dsp';
import { COUPLING_PARAMS as P } from './params';

export interface LockReading {
  /** Modulation index 0..1, or null while warming up. */
  mi: number | null;
  /** Mean surrogate modulation index. */
  chance: number | null;
  /** Fraction of surrogates at least as large (with the +1 correction). */
  p: number | null;
  beats: number;
  /** Mean envelope per cardiac phase bin, normalized to sum 1 (empty while warming up). */
  profile: number[];
}

/** Tort modulation index of a binned amplitude distribution. */
export function modulationIndex(binMeans: number[]): number | null {
  const n = binMeans.length;
  const s = binMeans.reduce((a, b) => a + b, 0);
  if (!(s > 0) || binMeans.some((v) => !(v >= 0))) return null;
  let h = 0;
  for (const v of binMeans) {
    const p = v / s;
    if (p > 0) h -= p * Math.log(p);
  }
  return (Math.log(n) - h) / Math.log(n);
}

/** Mean of `env` per cardiac phase bin, for beats `beats` (sorted). Null if too few samples. */
export function phaseBins(envT: Float64Array, env: Float32Array, n: number, beats: number[], bins: number): number[] | null {
  const sum = new Array<number>(bins).fill(0);
  const cnt = new Array<number>(bins).fill(0);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = envT[i];
    const v = env[i];
    if (!Number.isFinite(v)) continue;
    while (k + 1 < beats.length && beats[k + 1] <= t) k++;
    if (k + 1 >= beats.length || beats[k] > t) continue;
    const rr = beats[k + 1] - beats[k];
    if (rr < P.rrMinS || rr > P.rrMaxS) continue;
    const b = Math.min(bins - 1, Math.floor(((t - beats[k]) / rr) * bins));
    sum[b] += v;
    cnt[b]++;
  }
  if (cnt.some((c) => c < 3)) return null;
  return sum.map((s, i) => s / cnt[i]);
}

export class CardiacPhaseLock {
  private bp = new Svf();
  private lp1 = new OnePole();
  private lp2 = new OnePole();
  private fs = 0;
  private dec = 1;
  private decN = 0;
  private cap: number;
  private envT: Float64Array;
  private env: Float32Array;
  private head = 0;
  private filled = 0;
  private beats: number[] = [];
  private lastCompute = -Infinity;
  private reading: LockReading = { mi: null, chance: null, p: null, beats: 0, profile: [] };
  private readonly seed: number;
  private readonly beatShiftS: number;

  constructor(seed = 1, beatShiftS = 0) {
    this.seed = seed;
    this.beatShiftS = beatShiftS;
    this.cap = Math.ceil(P.lockWindowS * P.envRateHz) + 8;
    this.envT = new Float64Array(this.cap);
    this.env = new Float32Array(this.cap);
  }

  private setRate(fs: number): void {
    this.fs = fs;
    this.bp.set(P.alphaCentreHz, P.alphaQ, fs);
    this.lp1.set(P.envLowpassHz, fs);
    this.lp2.set(P.envLowpassHz, fs);
    this.dec = Math.max(1, Math.round(fs / P.envRateHz));
  }

  /** One channel of EEG (µV), first sample at time t0, at rate fs. */
  pushEeg(t0: number, fs: number, x: ArrayLike<number>): void {
    if (fs !== this.fs) this.setRate(fs);
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      const bad = !Number.isFinite(v) || Math.abs(v) > P.artifactUv;
      this.bp.run(bad ? 0 : v);
      const e = Math.sqrt(Math.max(0, this.lp2.run(this.lp1.run(this.bp.bp * this.bp.bp)) * 2));
      if (++this.decN >= this.dec) {
        this.decN = 0;
        this.envT[this.head] = t0 + i / fs;
        this.env[this.head] = bad ? Number.NaN : e;
        this.head = (this.head + 1) % this.cap;
        this.filled = Math.min(this.cap, this.filled + 1);
      }
    }
  }

  pushBeat(t: number, flagged: boolean): void {
    if (flagged) return;
    const tb = t - this.beatShiftS;
    if (this.beats.length && tb <= this.beats[this.beats.length - 1]) return;
    this.beats.push(tb);
  }

  private ordered(): { t: Float64Array; v: Float32Array; n: number } {
    const n = this.filled;
    const t = new Float64Array(n);
    const v = new Float32Array(n);
    const start = (this.head - n + this.cap) % this.cap;
    for (let i = 0; i < n; i++) {
      t[i] = this.envT[(start + i) % this.cap];
      v[i] = this.env[(start + i) % this.cap];
    }
    return { t, v, n };
  }

  /** Recompute at most every lockEveryS on the session clock `now`. */
  update(now: number): LockReading {
    if (now - this.lastCompute < P.lockEveryS) return this.reading;
    this.lastCompute = now;
    const { t, v, n } = this.ordered();
    if (n < 2) return this.reading;
    const t0 = t[0];
    const t1 = t[n - 1];
    this.beats = this.beats.filter((b) => b >= t0 - P.rrMaxS);
    const beats = this.beats.filter((b) => b <= t1);
    if (beats.length < P.lockMinBeats) {
      this.reading = { mi: null, chance: null, p: null, beats: beats.length, profile: [] };
      return this.reading;
    }
    const bins = phaseBins(t, v, n, beats, P.phaseBins);
    const mi = bins ? modulationIndex(bins) : null;
    if (mi === null || !bins) {
      this.reading = { mi: null, chance: null, p: null, beats: beats.length, profile: [] };
      return this.reading;
    }
    // Surrogates: the same beat train, circularly shifted inside the window.
    const L = t1 - t0;
    const rng = new Rng(this.seed + Math.round(t1 * 4));
    let ge = 0;
    let sum = 0;
    let m = 0;
    for (let s = 0; s < P.lockSurrogates; s++) {
      const d = P.rrMaxS * 2 + rng.next() * (L - P.rrMaxS * 4);
      const sh = beats.map((b) => t0 + ((((b - t0 + d) % L) + L) % L)).sort((a, b) => a - b);
      const sb = phaseBins(t, v, n, sh, P.phaseBins);
      const smi = sb ? modulationIndex(sb) : null;
      if (smi === null) continue;
      m++;
      sum += smi;
      if (smi >= mi) ge++;
    }
    const total = bins.reduce((a, b) => a + b, 0);
    this.reading = { mi, chance: m ? sum / m : null, p: m ? (ge + 1) / (m + 1) : null, beats: beats.length, profile: bins.map((b) => b / total) };
    return this.reading;
  }
}
