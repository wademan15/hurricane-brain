/**
 * Small, dependency-free DSP building blocks for the soundscapes, feedback layers and rewards.
 *
 * Everything is deterministic: randomness comes only from a seeded xorshift32 generator, so the
 * same seed and the same control stream give bit-identical samples. Nothing reads a clock.
 */

export const TWO_PI = 2 * Math.PI;
export const FLUSH = 1e-12;

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** One-pole coefficient for a time constant in seconds. */
export const tauCoef = (tauS: number, sr: number): number => 1 - Math.exp(-1 / (tauS * sr));
/** One-pole lowpass coefficient for a cutoff in Hz. */
export const lpCoef = (hz: number, sr: number): number => 1 - Math.exp((-TWO_PI * hz) / sr);

/** Seeded xorshift32. `next()` in [0, 1), `white()` in [-1, 1). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    // Mix the seed so nearby seeds give unrelated streams.
    let x = (Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0) || 0x2545f491;
    x ^= x >>> 13;
    this.s = x >>> 0 || 0x2545f491;
  }
  private step(): number {
    let x = this.s;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.s = x;
    return x;
  }
  next(): number {
    return this.step() / 4294967296;
  }
  white(): number {
    return this.step() / 2147483648 - 1;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** Exponential interval for a Poisson process of `ratePerS`, in samples (>= 1). */
  interval(ratePerS: number, sr: number): number {
    const r = Math.max(1e-3, ratePerS);
    return Math.max(1, Math.round((-Math.log(1 - this.next()) / r) * sr));
  }
}

/** Pink-ish noise (Kellet's economy filter), RMS about 0.25 for white input. */
export class Pink {
  b0 = 0;
  b1 = 0;
  b2 = 0;
  run(w: number): number {
    this.b0 = 0.99765 * this.b0 + w * 0.099046;
    this.b1 = 0.963 * this.b1 + w * 0.2965164;
    this.b2 = 0.57 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.11;
  }
}

/** Brown-ish noise: leaky integrator of white, RMS about 0.2. */
export class Brown {
  y = 0;
  run(w: number): number {
    this.y = this.y * 0.996 + w * 0.02;
    return this.y * 2.2;
  }
}

/** One-pole lowpass. */
export class OnePole {
  a = 0;
  y = 0;
  set(hz: number, sr: number): void {
    this.a = lpCoef(hz, sr);
  }
  run(x: number): number {
    this.y += (x - this.y) * this.a;
    if (this.y < FLUSH && this.y > -FLUSH) this.y = 0;
    return this.y;
  }
}

/**
 * Topology-preserving state-variable filter (Zavalishin). Stable under modulation.
 * After run(): `lp`, `bp`, `hp` hold the three outputs.
 */
export class Svf {
  private g = 0;
  private k = 1;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private ic1 = 0;
  private ic2 = 0;
  lp = 0;
  bp = 0;
  hp = 0;
  set(hz: number, q: number, sr: number): void {
    const f = Math.min(hz, sr * 0.45);
    this.g = Math.tan((Math.PI * f) / sr);
    this.k = 1 / Math.max(0.1, q);
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }
  /** Forget everything inside (only while its output is not being heard). */
  reset(): void {
    this.ic1 = 0;
    this.ic2 = 0;
    this.lp = 0;
    this.bp = 0;
    this.hp = 0;
  }
  run(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    if (this.ic1 < FLUSH && this.ic1 > -FLUSH) this.ic1 = 0;
    if (this.ic2 < FLUSH && this.ic2 > -FLUSH) this.ic2 = 0;
    this.lp = v2;
    this.bp = v1;
    this.hp = x - this.k * v1 - v2;
    return v2;
  }
}

/**
 * A smooth, aperiodic random value in [0, 1]: it moves from one seeded random target to the next
 * over a seeded random segment length in [minS, maxS], with a raised-cosine (zero-slope) blend.
 * Not periodic, so it never makes an amplitude modulation at a fixed rate.
 */
export class Wander {
  private from: number;
  private to: number;
  private pos = 0;
  private len = 1;
  private rng: Rng;
  private minS: number;
  private maxS: number;
  private sr: number;
  value: number;
  constructor(rng: Rng, minS: number, maxS: number, sr: number) {
    this.rng = rng;
    this.minS = minS;
    this.maxS = maxS;
    this.sr = sr;
    this.from = rng.next();
    this.to = rng.next();
    this.value = this.from;
    this.len = Math.max(1, Math.round(rng.range(minS, maxS) * sr));
  }
  setSpan(minS: number, maxS: number): void {
    this.minS = minS;
    this.maxS = maxS;
  }
  /** Advance `n` samples (call every block of n samples to save work). */
  run(n = 1): number {
    this.pos += n;
    if (this.pos >= this.len) {
      this.pos -= this.len;
      this.from = this.to;
      this.to = this.rng.next();
      this.len = Math.max(1, Math.round(this.rng.range(this.minS, this.maxS) * this.sr));
      if (this.pos >= this.len) this.pos = 0;
    }
    const u = this.pos / this.len;
    this.value = this.from + (this.to - this.from) * (0.5 - 0.5 * Math.cos(Math.PI * u));
    return this.value;
  }
}

/**
 * A pool of soft sinusoidal "pings" (water drops, chirps, distant whistles). Each ping has a
 * raised-cosine attack, then either an exponential decay ('exp') or a raised-cosine release over
 * a fixed length ('hann'), an optional pitch glide, and a soft second harmonic. Uses a rotating
 * phasor, so a sounding ping costs a few multiplies per sample.
 */
export class Pings {
  private n: number;
  private on: Uint8Array;
  private re: Float64Array;
  private im: Float64Array;
  private cw: Float64Array;
  private sw: Float64Array;
  private glide: Float64Array;
  private amp: Float64Array;
  private env: Float64Array;
  private age: Float64Array;
  private atk: Float64Array;
  private len: Float64Array;
  private dec: Float64Array;
  private hann: Uint8Array;
  private h2: Float64Array;
  private freq: Float64Array;
  private sr: number;
  active = 0;
  constructor(count: number, sr: number) {
    this.n = count;
    this.sr = sr;
    this.on = new Uint8Array(count);
    this.re = new Float64Array(count);
    this.im = new Float64Array(count);
    this.cw = new Float64Array(count);
    this.sw = new Float64Array(count);
    this.glide = new Float64Array(count);
    this.amp = new Float64Array(count);
    this.env = new Float64Array(count);
    this.age = new Float64Array(count);
    this.atk = new Float64Array(count);
    this.len = new Float64Array(count);
    this.dec = new Float64Array(count);
    this.hann = new Uint8Array(count);
    this.h2 = new Float64Array(count);
    this.freq = new Float64Array(count);
  }
  /**
   * Start a ping. `decayS` is the exponential time constant ('exp') or the whole length ('hann').
   * `glide` is the total pitch ratio over the ping (1 = none). Returns false if the pool is full.
   */
  trigger(freqHz: number, amp: number, attackS: number, decayS: number, shape: 'exp' | 'hann' = 'exp', glide = 1, h2 = 0): boolean {
    let i = 0;
    while (i < this.n && this.on[i]) i++;
    if (i >= this.n) return false;
    const sr = this.sr;
    this.on[i] = 1;
    this.active++;
    this.freq[i] = freqHz;
    const w = (TWO_PI * freqHz) / sr;
    this.cw[i] = Math.cos(w);
    this.sw[i] = Math.sin(w);
    this.re[i] = 1;
    this.im[i] = 0;
    this.amp[i] = amp;
    this.age[i] = 0;
    this.atk[i] = Math.max(1, attackS * sr);
    this.hann[i] = shape === 'hann' ? 1 : 0;
    this.len[i] = shape === 'hann' ? Math.max(this.atk[i] + 1, decayS * sr) : 0;
    this.dec[i] = shape === 'exp' ? Math.exp(-1 / (Math.max(0.002, decayS) * sr)) : 1;
    this.env[i] = 1;
    // Glide: per-sample frequency ratio, applied by re-rotating every 32 samples.
    const lenS = shape === 'hann' ? decayS : decayS * 5;
    this.glide[i] = glide === 1 ? 1 : Math.pow(glide, 32 / Math.max(1, lenS * sr));
    this.h2[i] = h2;
    return true;
  }
  run(): number {
    if (this.active === 0) return 0;
    let out = 0;
    for (let i = 0; i < this.n; i++) {
      if (!this.on[i]) continue;
      const a = this.age[i];
      let e: number;
      if (a < this.atk[i]) {
        e = 0.5 - 0.5 * Math.cos((Math.PI * a) / this.atk[i]);
      } else if (this.hann[i]) {
        const rel = this.len[i] - this.atk[i];
        const u = (a - this.atk[i]) / rel;
        if (u >= 1) {
          this.on[i] = 0;
          this.active--;
          continue;
        }
        e = 0.5 + 0.5 * Math.cos(Math.PI * u);
      } else {
        this.env[i] *= this.dec[i];
        e = this.env[i];
        if (e < 1e-4) {
          // -80 dB under the ping's own peak, already far below the layer: let it go.
          this.on[i] = 0;
          this.active--;
          continue;
        }
      }
      // Rotate the phasor.
      const re = this.re[i];
      const im = this.im[i];
      const c = this.cw[i];
      const s = this.sw[i];
      const nr = re * c - im * s;
      const ni = re * s + im * c;
      this.re[i] = nr;
      this.im[i] = ni;
      // sin(2x) = 2 sin x cos x: the phase-locked second harmonic for free.
      out += this.amp[i] * e * (ni + this.h2[i] * 2 * ni * nr);
      this.age[i] = a + 1;
      if ((a & 31) === 0) {
        // Renormalise the phasor and apply the glide.
        const m = 1 / Math.sqrt(nr * nr + ni * ni);
        this.re[i] = nr * m;
        this.im[i] = ni * m;
        if (this.glide[i] !== 1) {
          this.freq[i] *= this.glide[i];
          const w = (TWO_PI * this.freq[i]) / this.sr;
          this.cw[i] = Math.cos(w);
          this.sw[i] = Math.sin(w);
        }
      }
    }
    return out;
  }
  clear(): void {
    this.on.fill(0);
    this.active = 0;
  }
}

/** A bank of steady sine partials with smoothly settable amplitudes (exact frequency ratios: no beating). */
/**
 * The tuning every pitched sound in the app stands on: one root, the measured alpha rhythm x 16
 * (160 Hz until one is measured). The synth core keeps `rootHz` current; soundscapes, feedback
 * layers and rewards read it, so nothing pitched is ever out of tune with the tones.
 */
export interface Tuning {
  rootHz: number;
}
export const DEFAULT_ROOT_HZ = 160;

export class Partials {
  private ph: Float64Array;
  private inc: Float64Array;
  amps: Float64Array;
  private cur: Float64Array;
  private k: number;
  constructor(freqs: number[], sr: number, smoothS = 0.05) {
    this.ph = new Float64Array(freqs.length);
    this.inc = Float64Array.from(freqs.map((f) => f / sr));
    this.amps = new Float64Array(freqs.length);
    this.cur = new Float64Array(freqs.length);
    this.k = tauCoef(smoothS, sr);
  }
  /** Retune partial j (phase continuous). */
  setFreq(j: number, hz: number, sr: number): void {
    this.inc[j] = hz / sr;
  }
  run(): number {
    let out = 0;
    for (let j = 0; j < this.ph.length; j++) {
      this.cur[j] += (this.amps[j] - this.cur[j]) * this.k;
      let p = this.ph[j] + this.inc[j];
      if (p >= 1) p -= 1;
      this.ph[j] = p;
      if (this.cur[j] !== 0) out += this.cur[j] * Math.sin(TWO_PI * p);
    }
    return out;
  }
}

/**
 * Provisional constants of every fade (README "Fades").
 *  fallK        a fall is exponential over most of its length: it covers 8.69 x fallK dB (43 dB at 5) before
 *               it bends to land exactly on zero. Loudness is heard in dB, so this is an even fade to the ear;
 *               a raised cosine fall drops the last 30 dB in a tenth of its length, which is heard as a cut.
 * A fall this shape stays under 3 dB per 100 ms until it is 35 dB down when its duration is 2 s or more.
 */
export const FADE = { fallK: 5 } as const;
const FALL_SPAN = Math.exp(FADE.fallK) - 1;

/**
 * A fade that moves linearly in time over a declared full-scale duration and lands exactly on its target.
 * A rise is a raised cosine (zero slope at both ends). A fall is the same, or exponential when the fade is made
 * `even` (see FADE). The duration may be
 * changed while moving; a change of direction while moving continues from the level it has reached.
 */
export class Fade {
  /** Position 0..1 along the law now in use (rise or fall). Exactly 0 at silence and 1 at full level. */
  pos = 0;
  target = 0;
  step = 0;
  value = 0;
  private level = 0;
  private rising = true;
  /**
   * `even`: a fall to silence that is even to the ear (exponential, see FADE). Without it a fall is the raised
   * cosine too, which is what a crossfade between two sounds needs (the two halves add up).
   */
  private readonly even: boolean;
  constructor(even = false) {
    this.even = even;
  }
  setDuration(seconds: number, sr: number): void {
    this.step = 1 / (Math.max(1e-3, seconds) * sr);
  }
  setLevel(level: number): void {
    const l = clamp01(level);
    this.level = l;
    const up = !this.even || (l > this.value ? true : l < this.value ? false : this.rising);
    if (up !== this.rising) {
      this.rising = up;
      this.pos = valueToPos(this.value, up);
    }
    this.target = valueToPos(l, up);
  }
  /** Jump (only while silent or at construction). */
  reset(level: number): void {
    this.level = clamp01(level);
    this.value = this.level;
    this.pos = this.target = valueToPos(this.level, this.rising);
  }
  tick(): number {
    if (this.pos !== this.target) {
      if (this.pos < this.target) this.pos = Math.min(this.target, this.pos + this.step);
      else this.pos = Math.max(this.target, this.pos - this.step);
      this.value = this.pos === this.target ? this.level : posToValue(this.pos, this.rising);
    }
    return this.value;
  }
  get idle(): boolean {
    return this.pos === 0 && this.target === 0;
  }
  /** The level it is heading to, 0..1. */
  get targetLevel(): number {
    return this.level;
  }
}
const posToValue = (pos: number, rising: boolean): number => (pos <= 0 ? 0 : pos >= 1 ? 1 : rising ? 0.5 - 0.5 * Math.cos(Math.PI * pos) : (Math.exp(FADE.fallK * pos) - 1) / FALL_SPAN);
const valueToPos = (v: number, rising: boolean): number => (v <= 0 ? 0 : v >= 1 ? 1 : rising ? Math.acos(1 - 2 * v) / Math.PI : Math.log(1 + v * FALL_SPAN) / FADE.fallK);

/**
 * One-pole approach with a floor speed: moves by at least `floor` per sample toward the target
 * and lands on it exactly. Never overshoots.
 */
export function follow(v: number, target: number, k: number, floor: number): number {
  const d = target - v;
  if (d === 0) return v;
  let step = d * k;
  if (Math.abs(step) < floor) step = d > 0 ? floor : -floor;
  return Math.abs(step) >= Math.abs(d) ? target : v + step;
}
