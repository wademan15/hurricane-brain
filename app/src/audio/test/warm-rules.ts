/**
 * The sound rules as measurements (README "Sound rules"): given rendered audio, how rough, how
 * bright and how sharp it is. Used by warm.test.ts to hold every sound in the app to the rules.
 *
 * These can only tell that a sound is not rough, not bright and not sharp. They cannot tell that
 * it is beautiful: that is judged by ear.
 */
import { roughness } from '../roughness.ts';
import { SR, spectrum } from './helpers.ts';

export interface WarmScore {
  /** Sensory roughness of the strongest partials (90th percentile over the clip). 0 = smooth. */
  rough: number;
  /** Spectral centroid, Hz (mean over the clip, 40 Hz to 8 kHz). */
  centroidHz: number;
  /** Strongest component above 2 kHz and above 4 kHz, dB relative to the strongest component (worst window). */
  above2kDb: number;
  above4kDb: number;
  /** Share of the energy above 2 kHz, above 4 kHz and below 100 Hz, dB. */
  share2kDb: number;
  share4kDb: number;
  shareLowDb: number;
  /** Sharpness, acum (after DIN 45692, from Bark-band energies; 90th percentile over the clip). */
  sharpAcum: number;
}

/** The limits (README "Sound rules"). Pitched sounds keep `tonal`; the nature sounds, which are noise by nature, keep `nature`. */
export const WARM_LIMITS = {
  tonal: { rough: 0.1, centroidHz: [180, 700], above2kDb: -30, above4kDb: -50, shareLowDb: -15, sharpAcum: 1 },
  nature: { centroidHz: [180, 700], share2kDb: -20, share4kDb: -35, shareLowDb: -10, sharpAcum: 1 },
} as const;

const N = 16384;
const bark = (f: number) => 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan((f / 7500) ** 2);
const db = (x: number) => 10 * Math.log10(x + 1e-15);
const pct = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
};

export function warmScore(x: Float32Array): WarmScore {
  const wins: Float32Array[] = [];
  let loudest = 0;
  const rmsOf = (w: Float32Array) => {
    let e = 0;
    for (let i = 0; i < w.length; i++) e += w[i] * w[i];
    return Math.sqrt(e / w.length);
  };
  for (let i = 0; i + N <= x.length; i += N / 2) {
    const w = x.subarray(i, i + N);
    wins.push(w);
    loudest = Math.max(loudest, rmsOf(w));
  }
  const rough: number[] = [];
  const cen: number[] = [];
  const sharp: number[] = [];
  let h2 = -Infinity;
  let h4 = -Infinity;
  const total = new Float64Array(N / 2);
  let df = SR / N;
  for (const w of wins) {
    if (rmsOf(w) < Math.max(3e-4, 0.1 * loudest)) continue;
    const sp = spectrum(w);
    const A = sp.mag;
    df = sp.df;
    let top = 0;
    let top2 = 0;
    let top4 = 0;
    let ce = 0;
    let cs = 0;
    const band = new Float64Array(24);
    for (let k = 1; k < A.length; k++) {
      const f = k * df;
      const e = A[k] * A[k];
      total[k] += e;
      const z = Math.floor(bark(f));
      if (z < 24) band[z] += e;
      if (f <= 40 || f >= 8000) continue;
      if (A[k] > top) top = A[k];
      if (f >= 2000 && A[k] > top2) top2 = A[k];
      if (f >= 4000 && A[k] > top4) top4 = A[k];
      ce += f * e;
      cs += e;
    }
    cen.push(ce / cs);
    h2 = Math.max(h2, 20 * Math.log10(top2 / top + 1e-12));
    h4 = Math.max(h4, 20 * Math.log10(top4 / top + 1e-12));
    // Roughness of the 40 strongest peaks within 40 dB of the strongest.
    const peaks: { hz: number; amp: number }[] = [];
    for (let k = 2; k < A.length - 1; k++) {
      const f = k * df;
      if (f <= 40 || f >= 8000) continue;
      if (A[k] > A[k - 1] && A[k] > A[k + 1] && A[k] > top * 0.01) peaks.push({ hz: f, amp: A[k] / top });
    }
    peaks.sort((a, b) => b.amp - a.amp);
    rough.push(roughness(peaks.slice(0, 40)));
    // Sharpness: specific loudness per Bark band (power to the 0.23, above a floor 60 dB under the loudest band), weighted toward the top.
    let bmax = 0;
    for (let z = 0; z < 24; z++) bmax = Math.max(bmax, band[z]);
    let num = 0;
    let den = 0;
    for (let z = 0; z < 24; z++) {
      const n = Math.max(0, Math.pow(band[z] / (bmax * 1e-6), 0.23) - 1);
      const zc = z + 0.5;
      const g = zc <= 15.8 ? 1 : 0.15 * Math.exp(0.42 * (zc - 15.8)) + 0.85;
      num += n * g * zc;
      den += n;
    }
    sharp.push((0.11 * num) / den);
  }
  if (rough.length === 0) throw new Error('warmScore: the clip is silent');
  let all = 0;
  let all20 = 0;
  let e2 = 0;
  let e4 = 0;
  let lo = 0;
  for (let k = 1; k < total.length; k++) {
    const f = k * df;
    if (f > 20) all20 += total[k];
    if (f > 40) all += total[k];
    if (f >= 2000) e2 += total[k];
    if (f >= 4000) e4 += total[k];
    if (f > 20 && f < 100) lo += total[k];
  }
  return {
    rough: pct(rough, 0.9),
    centroidHz: cen.reduce((a, b) => a + b, 0) / cen.length,
    above2kDb: h2,
    above4kDb: h4,
    share2kDb: db(e2 / all),
    share4kDb: db(e4 / all),
    shareLowDb: db(lo / all20),
    sharpAcum: pct(sharp, 0.9),
  };
}

/** The rules a clip breaks, by name (empty = it keeps them all). */
export function warmFailures(x: Float32Array, kind: 'tonal' | 'nature' = 'tonal'): string[] {
  const s = warmScore(x);
  const out: string[] = [];
  const bad = (name: string, ok: boolean, v: number) => {
    if (!ok) out.push(`${name} ${v.toFixed(2)}`);
  };
  if (kind === 'tonal') {
    const L = WARM_LIMITS.tonal;
    bad('roughness', s.rough < L.rough, s.rough);
    bad('centroid', s.centroidHz >= L.centroidHz[0] && s.centroidHz <= L.centroidHz[1], s.centroidHz);
    bad('above 2 kHz', s.above2kDb <= L.above2kDb, s.above2kDb);
    bad('above 4 kHz', s.above4kDb <= L.above4kDb, s.above4kDb);
    bad('below 100 Hz', s.shareLowDb <= L.shareLowDb, s.shareLowDb);
    bad('sharpness', s.sharpAcum < L.sharpAcum, s.sharpAcum);
  } else {
    const L = WARM_LIMITS.nature;
    bad('centroid', s.centroidHz >= L.centroidHz[0] && s.centroidHz <= L.centroidHz[1], s.centroidHz);
    bad('energy above 2 kHz', s.share2kDb <= L.share2kDb, s.share2kDb);
    bad('energy above 4 kHz', s.share4kDb <= L.share4kDb, s.share4kDb);
    bad('below 100 Hz', s.shareLowDb <= L.shareLowDb, s.shareLowDb);
    bad('sharpness', s.sharpAcum < L.sharpAcum, s.sharpAcum);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Movement: flutter (rule 6) and sudden drops (rule 7)
// ---------------------------------------------------------------------------------------------

/** Limits on how the level may move (README "Sound rules", rules 6 and 7). */
export const MOVE_LIMITS = {
  /** Deepest allowed modulation of the level between `flutterHz`, as a fraction of the level: a buzz or beat. */
  flutter: 0.05,
  flutterHz: [15, 45],
  /** A held sound may not waver slower than that either (from 0.5 Hz up). */
  heldHz: [0.5, 45],
  /** Fastest allowed fall of the level while it is within `dropFloorDb` of the clip's loudest, dB per 100 ms. */
  dropDbPer100ms: { held: 3, struck: 6 },
  dropFloorDb: -35,
} as const;

const ENV_SR = 1000;

/**
 * The level of a clip over time, at 1 kHz: the square of the signal low-passed four times at `cutHz`, then the
 * square root. A true envelope, not short RMS windows. At 100 Hz the carrier's own cycles are gone and beats up
 * to 45 Hz are kept (for flutter). At 20 Hz the 53 and 80 Hz difference tones of the chord's own intervals are
 * gone too, so a fall is measured without their ripple (for sudden drops).
 */
export function envelope(x: Float32Array, cutHz = 100): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * cutHz) / SR);
  const step = SR / ENV_SR;
  const out = new Float32Array(Math.floor(x.length / step));
  let y1 = 0;
  let y2 = 0;
  let y3 = 0;
  let y4 = 0;
  for (let i = 0; i < x.length; i++) {
    y1 += (2 * x[i] * x[i] - y1) * a;
    y2 += (y1 - y2) * a;
    y3 += (y2 - y3) * a;
    y4 += (y3 - y4) * a;
    if (i % step === 0 && i / step < out.length) out[i / step] = Math.sqrt(Math.max(0, y4));
  }
  return out;
}

/**
 * Deepest modulation of the level between loHz and hiHz, as a fraction of the mean level, and its frequency.
 * Hann windows of 2 s over the parts of the clip within 20 dB of its loudest.
 */
export function flutter(x: Float32Array, loHz: number, hiHz: number): { depth: number; hz: number } {
  const e = envelope(x);
  const W = 2 * ENV_SR;
  let peak = 0;
  for (let i = 0; i < e.length; i++) peak = Math.max(peak, e[i]);
  let best = { depth: 0, hz: 0 };
  for (let s = 0; s + W <= e.length; s += W / 2) {
    let mean = 0;
    let min = Infinity;
    for (let i = 0; i < W; i++) {
      mean += e[s + i];
      min = Math.min(min, e[s + i]);
    }
    mean /= W;
    if (min < 0.1 * peak) continue;
    // A direct transform at 0.5 Hz steps (the window is 2 s). The slow trend is taken out first (a line fit).
    let sx = 0;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < W; i++) {
      const t = i - (W - 1) / 2;
      sx += t;
      sxx += t * t;
      sxy += t * (e[s + i] - mean);
    }
    void sx;
    const slope = sxy / sxx;
    for (let f = Math.max(0.5, loHz); f <= hiHz; f += 0.5) {
      let re = 0;
      let im = 0;
      let ws = 0;
      for (let i = 0; i < W; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W);
        const v = (e[s + i] - mean - slope * (i - (W - 1) / 2)) * w;
        const ph = (2 * Math.PI * f * i) / ENV_SR;
        re += v * Math.cos(ph);
        im -= v * Math.sin(ph);
        ws += w;
      }
      // Undo what the 100 Hz smoothing took from a modulation at f.
      const depth = ((2 * Math.hypot(re, im)) / ws / mean) * (1 + (f / 100) ** 2) ** 2;
      if (depth > best.depth) best = { depth, hz: f };
    }
  }
  return best;
}

/** Fastest fall of the level over any 100 ms, dB, while it starts within MOVE_LIMITS.dropFloorDb of the clip's loudest. */
export function fastestDrop(x: Float32Array): number {
  const e = envelope(x, 20);
  let peak = 0;
  for (let i = 0; i < e.length; i++) peak = Math.max(peak, e[i]);
  const floor = peak * Math.pow(10, MOVE_LIMITS.dropFloorDb / 20);
  const d = ENV_SR / 10;
  let worst = 0;
  for (let i = 0; i + d < e.length; i++) {
    if (e[i] < floor) continue;
    const drop = 20 * Math.log10(e[i] / Math.max(e[i + d], 1e-9));
    if (drop > worst) worst = drop;
  }
  return worst;
}

/** The movement rules a clip breaks. `held`: a sustained sound (stricter); otherwise a struck or phrased one. */
export function moveFailures(x: Float32Array, kind: 'held' | 'struck' = 'held'): string[] {
  const out: string[] = [];
  const fl = flutter(x, MOVE_LIMITS.flutterHz[0], MOVE_LIMITS.flutterHz[1]);
  if (fl.depth > MOVE_LIMITS.flutter) out.push(`flutter ${(100 * fl.depth).toFixed(1)}% at ${fl.hz} Hz`);
  const dr = fastestDrop(x);
  if (dr > MOVE_LIMITS.dropDbPer100ms[kind]) out.push(`drop ${dr.toFixed(1)} dB per 100 ms`);
  return out;
}
