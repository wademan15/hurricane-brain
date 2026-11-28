/**
 * Pure functions of the mind index and the calibration minute. No state, no clock, no randomness.
 *
 * Raw index per slow frame (temporal pair TP9/TP10, band power ABOVE the fitted background, dB):
 *
 *   x = alpha - betaWeight * beta - emgWeight * max(0, emg)
 *
 * where emg is the mean muscle level (`quality[].emg_db`) over the usable channels. Alpha up is
 * calmer; beta and muscle up are more active. Power above background is used so that a change in
 * contact or overall level is not mistaken for a change in state. A frame counts only when the
 * temporal spectrum is valid, both bands are measured and the temporal clean fraction is at least
 * `minCleanFraction`; otherwise x is null with the engine's reason.
 */
import type { HeartFrame, Measured, Reason, SlowFrame } from '../engine/frames';
import { heartExtras, mv } from './heartExtras';
import type { MindParams } from './params';
import type { CalMeasure, MeasureBaseline, MeasureComparison, MindZone, ProfileBaselineRef } from './types';

export interface FrameValues {
  x: number | null;
  why: Reason;
  alpha: number | null;
  theta: number | null;
  beta: number | null;
  emg: number | null;
}

const TEMPORAL = ['TP9', 'TP10'];

/** Mean muscle level over usable channels, or null. */
export function meanEmg(slow: SlowFrame): number | null {
  const v = slow.quality.filter((q) => q.usable && q.emg_db !== null && Number.isFinite(q.emg_db)).map((q) => q.emg_db as number);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** The raw mind value and the calibration measures of one slow frame. */
export function frameValues(slow: SlowFrame, p: MindParams): FrameValues {
  const none = (why: Reason): FrameValues => ({ x: null, why, alpha: null, theta: null, beta: null, emg: meanEmg(slow) });
  const sp = slow.spectra.find((s) => s.site === 'temporal');
  if (!sp) return none('no_data');
  const alpha = mv(sp.bands.alpha.above_bg_db);
  const theta = mv(sp.bands.theta.above_bg_db);
  const beta = mv(sp.bands.beta.above_bg_db);
  const emg = meanEmg(slow);
  const out = { alpha, theta, beta, emg };
  if (sp.why !== 'ok') return { ...out, x: null, why: sp.why };
  const tq = slow.quality.filter((q) => TEMPORAL.includes(q.name) && q.usable);
  if (!tq.length) return { ...out, x: null, why: 'bad_contact' };
  const clean = tq.reduce((a, q) => a + q.clean_fraction, 0) / tq.length;
  if (clean < p.minCleanFraction) return { ...out, x: null, why: 'insufficient_clean' };
  if (alpha === null) return { ...out, x: null, why: sp.bands.alpha.above_bg_db.why === 'ok' ? 'not_available' : sp.bands.alpha.above_bg_db.why };
  if (beta === null) return { ...out, x: null, why: sp.bands.beta.above_bg_db.why === 'ok' ? 'not_available' : sp.bands.beta.above_bg_db.why };
  const x = alpha - p.betaWeight * beta - p.emgWeight * Math.max(0, emg ?? 0);
  return { ...out, x, why: 'ok' };
}

/** Calibration measures carried by a heart frame. */
export function heartValues(f: HeartFrame): { hr: number | null; breath: number | null; movement: number | null } {
  const x = heartExtras(f);
  return { hr: mv(f.hr_bpm), breath: mv(x.breath_bpm_fused) ?? mv(f.breath_bpm), movement: mv(x.body?.movement) };
}

export function mean(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median and robust scale (1.4826 x median absolute deviation, floored), or null with no values. */
export function robustBaseline(xs: readonly number[], minScale: number): MeasureBaseline | null {
  if (!xs.length) return null;
  const med = median(xs);
  const mad = median(xs.map((x) => Math.abs(x - med)));
  return { median: med, scale: Math.max(minScale, 1.4826 * mad), n: xs.length };
}

/** Value of a second from its frames: the mean of the valid ones if there are enough; else null with the commonest reason. */
export function secondValue(vals: readonly FrameValues[], p: MindParams): { x: number | null; why: Reason } {
  const ok = vals.filter((v) => v.x !== null).map((v) => v.x as number);
  if (ok.length >= p.minFramesPerSecond) return { x: mean(ok), why: 'ok' };
  if (!vals.length) return { x: null, why: 'no_data' };
  const counts = new Map<Reason, number>();
  for (const v of vals) if (v.x === null) counts.set(v.why, (counts.get(v.why) ?? 0) + 1);
  let best: Reason = 'insufficient_clean';
  let n = -1;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  return { x: null, why: best };
}

/** One step of the declared exponential smoothing over whole seconds; a null input resets it. */
export function smoothStep(prev: number | null, x: number | null, tauS: number): number | null {
  if (x === null) return null;
  if (prev === null) return x;
  return prev + (x - prev) * (1 - Math.exp(-1 / tauS));
}

/** Index in baseline-scale units (positive: calmer than the baseline). */
export function zIndex(s: number, base: MeasureBaseline): number {
  return (s - base.median) / base.scale;
}

export function calm01(z: number, spanZ: number): number {
  return Math.min(1, Math.max(0, 0.5 + z / (2 * spanZ)));
}

/**
 * The zone the index points to, with hysteresis: staying in calm needs z >= enter - h (never
 * below 0), staying in active needs z <= -(enter - h). Without a current zone, the plain
 * thresholds apply. Dwell is applied by the caller.
 */
export function targetZone(z: number, current: MindZone | null, enterZ: number, hysteresisZ: number): MindZone {
  const exit = Math.max(0, enterZ - hysteresisZ);
  if (current === 'calm' && z >= exit) return 'calm';
  if (current === 'active' && z <= -exit) return 'active';
  if (z >= enterZ) return 'calm';
  if (z <= -enterZ) return 'active';
  return 'neutral';
}

/**
 * Mind baseline from the stored profile baselines, for when there is no calibration today.
 * median = mean(alpha) - bw mean(beta) - ew max(0, mean(emg)); scale combines the SDs in
 * quadrature (ignoring their covariance, so it is an approximation, documented in NOTES.md).
 */
export function profileMindBaseline(profile: Partial<Record<CalMeasure, ProfileBaselineRef>>, p: MindParams): MeasureBaseline | null {
  const a = profile.alpha;
  const b = profile.beta;
  const e = profile.emg;
  if (!a || !b || !e) return null;
  const emgOn = e.mean > 0;
  const med = a.mean - p.betaWeight * b.mean - (emgOn ? p.emgWeight * e.mean : 0);
  const sc = Math.sqrt(a.sd ** 2 + (p.betaWeight * b.sd) ** 2 + (emgOn ? (p.emgWeight * e.sd) ** 2 : 0));
  return { median: med, scale: Math.max(p.minScaleDb, sc), n: Math.min(a.n, b.n, e.n) };
}

/** Today's baseline of one measure against the stored profile baseline. */
export function compareMeasure(measure: CalMeasure, today: MeasureBaseline | null, profile: ProfileBaselineRef | null, differenceSd: number, minProfileSd: number): MeasureComparison {
  if (!today || !profile) return { measure, today, profile, diffSd: null, differs: false, direction: null };
  const d = (today.median - profile.mean) / Math.max(minProfileSd, profile.sd);
  return { measure, today, profile, diffSd: d, differs: Math.abs(d) >= differenceSd, direction: d > 0 ? 'higher' : d < 0 ? 'lower' : null };
}

/** The measured value of a field, as Measured. */
export function measured(v: number | null, why: Reason): Measured {
  return v === null ? { v: null, se: null, why: why === 'ok' ? 'not_available' : why } : { v, se: null, why: 'ok' };
}
