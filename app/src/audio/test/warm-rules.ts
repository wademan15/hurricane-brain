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
