/**
 * Brain age: an age read from three minutes of quiet, eyes-closed brainwaves.
 *
 * The model is a weighted sum learned from 608 people aged 20 to 70. How it was trained and tested:
 * lab/brain_age/train.py and docs/research/brain-age.md. This file repeats the script's reading
 * steps exactly (test/core.test.ts holds them together), and every number it uses comes from
 * model.json, which the script writes.
 */
import model from './model.json';
import { BRAIN_AGE_PARAMS as P } from './params';

const SITES = ['TP9', 'AF7', 'AF8', 'TP10'] as const;
const N = model.windowSamples;
const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
const HANN_POWER = HANN.reduce((s, w) => s + w * w, 0);
const SKIP = new Set(model.skipBins);
const BAND_BINS = model.bands.map((b) => {
  const out: number[] = [];
  for (let k = b.first; k <= b.last; k++) if (!SKIP.has(k)) out.push(k);
  return out;
});

/** One reading: the age, and the ages the middle 80% of people with that reading have. */
export interface BrainAge {
  age: number;
  low: number;
  high: number;
}

/** Real and imaginary parts of the first `N / 2` bins, in place (radix 2). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(step * k);
      const s = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const tr = re[j] * c - im[j] * s;
        const ti = re[j] * s + im[j] * c;
        re[j] = re[i] - tr;
        im[j] = im[i] - ti;
        re[i] += tr;
        im[i] += ti;
      }
    }
  }
}

/** Take the best straight line out of a window, and say how far what is left swings. */
function detrend(x: Float64Array): number {
  const mid = (N - 1) / 2;
  let mean = 0;
  let slope = 0;
  for (let i = 0; i < N; i++) {
    mean += x[i];
    slope += x[i] * (i - mid);
  }
  mean /= N;
  slope /= (N * (N * N - 1)) / 12;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < N; i++) {
    x[i] -= mean + slope * (i - mid);
    if (x[i] < lo) lo = x[i];
    if (x[i] > hi) hi = x[i];
  }
  return hi - lo;
}

type Mat4 = number[];

function times(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) out[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return out;
}

/** Logarithm of a symmetric positive 4 x 4 matrix, by Jacobi rotations. */
function logSym(m: Mat4): Mat4 {
  const a = [...m];
  const v = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0;
    let diag = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i === j) diag += a[i * 5] ** 2; else off += a[i * 4 + j] ** 2;
    if (off <= 1e-26 * diag) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 4; q++) {
        if (a[p * 4 + q] === 0) continue;
        const theta = (a[q * 5] - a[p * 5]) / (2 * a[p * 4 + q]);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 4; k++) {
          const x = a[k * 4 + p];
          const y = a[k * 4 + q];
          a[k * 4 + p] = c * x - s * y;
          a[k * 4 + q] = s * x + c * y;
        }
        for (let k = 0; k < 4; k++) {
          const x = a[p * 4 + k];
          const y = a[q * 4 + k];
          a[p * 4 + k] = c * x - s * y;
          a[q * 4 + k] = s * x + c * y;
          const vx = v[k * 4 + p];
          const vy = v[k * 4 + q];
          v[k * 4 + p] = c * vx - s * vy;
          v[k * 4 + q] = s * vx + c * vy;
        }
      }
    }
  }
  const out = new Array<number>(16).fill(0);
  for (let e = 0; e < 4; e++) {
    const l = Math.log(Math.max(a[e * 5], 1e-9));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out[i * 4 + j] += v[i * 4 + e] * l * v[j * 4 + e];
  }
  return out;
}

/** The age for the summed cross-spectra of `clean` windows. */
function readAge(sums: Mat4[], clean: number): number {
  const scale = 2 / (model.rateHz * HANN_POWER) / clean;
  let age = model.intercept;
  let w = 0;
  sums.forEach((sum, b) => {
    const W = model.whiten[b];
    const L = logSym(times(times(W, sum.map((x) => x * scale)), W));
    for (let i = 0; i < 4; i++) for (let j = i; j < 4; j++) age += model.weights[w++] * L[i * 4 + j] * (i === j ? 1 : Math.SQRT2);
  });
  return age;
}

/** The range shown with an age. It starts no lower than the youngest people the model learned from. */
export function rangeOf(age: number): BrainAge {
  return { age, low: Math.min(age, Math.max(P.youngest, model.low[0] + model.low[1] * age)), high: model.high[0] + model.high[1] * age };
}

/** Listens to raw headset samples for one reading. */
export class BrainAgeReader {
  private readonly ring = SITES.map(() => new Float64Array(N));
  private filled = 0;
  private next: number | null = null;
  private start: number | null = null;
  private readonly sums: Mat4[] = BAND_BINS.map(() => new Array<number>(16).fill(0));
  /** Windows with every sensor quiet enough to use. */
  clean = 0;
  /** Seconds of headset time since the first sample, dropouts included. */
  seconds = 0;

  /**
   * Interleaved samples, as the headset sends them. `contact`: are all four sensors usable now?
   * A window that ends while one is not is left out.
   */
  push(firstIndex: number, samples: Float32Array, channels: readonly string[], rateHz: number, contact = true): void {
    if (rateHz !== model.rateHz) return;
    const at = SITES.map((s) => channels.indexOf(s));
    const nCh = channels.length;
    if (at.some((i) => i < 0)) return;
    this.start ??= firstIndex;
    // A dropout: nothing is filled in, the window starts again after it.
    if (this.next !== null && firstIndex !== this.next) this.filled = 0;
    const n = Math.floor(samples.length / nCh);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 4; c++) this.ring[c][this.filled] = samples[i * nCh + at[c]];
      if (++this.filled === N) {
        if (contact) this.window();
        for (const r of this.ring) r.copyWithin(0, model.hopSamples);
        this.filled = N - model.hopSamples;
      }
    }
    this.next = firstIndex + n;
    this.seconds = (this.next - this.start) / model.rateHz;
  }

  private window(): void {
    const re: Float64Array[] = [];
    const im: Float64Array[] = [];
    for (const r of this.ring) {
      const x = r.slice();
      const swing = detrend(x);
      if (!(swing <= model.limitUv) || swing === 0) return;
      for (let i = 0; i < N; i++) x[i] *= HANN[i];
      const y = new Float64Array(N);
      fft(x, y);
      re.push(x);
      im.push(y);
    }
    this.clean++;
    BAND_BINS.forEach((bins, b) => {
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          let s = 0;
          for (const k of bins) s += re[i][k] * re[j][k] + im[i][k] * im[j][k];
          this.sums[b][i * 4 + j] += s / bins.length;
        }
      }
    });
  }

  /** The reading, or null when too little of the time was clean. */
  result(minClean: number = P.minCleanWindows): BrainAge | null {
    if (this.clean < Math.max(1, minClean)) return null;
    const age = readAge(this.sums, this.clean);
    return Number.isFinite(age) ? rangeOf(age) : null;
  }
}
