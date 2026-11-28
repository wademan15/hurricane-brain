/**
 * Pure functions of the depth readings. No clock, no randomness.
 *
 * The engine sends one `DepthFrame` a second (crates/hb-engine/src/depth.rs). Here each
 * measure is smoothed with one declared time constant, compared with the person's own start of
 * the session (median and robust scale of the first `baselineS` seconds), and named in words.
 * A null frame value resets that measure's smoothing; it is never filled in.
 */
import type { DepthFrame, Measured } from '../engine/frames';
import type { DepthParams } from './params';

export const DEPTH_MEASURES = ['lzc', 'mse_ci', 'hfd', 'aperiodic'] as const;
export type DepthMeasure = (typeof DEPTH_MEASURES)[number];

export interface Baseline {
  median: number;
  scale: number;
  n: number;
}

export type Direction = 'up' | 'level' | 'down';
export type EdgeZone = 'poised' | 'near' | 'free';

export interface MeasureView {
  /** Smoothed value, or null when the latest frame did not measure it. */
  value: number | null;
  /** Why it is null ('ok' when measured). */
  why: Measured['why'];
  /** (value - start median) / start scale, or null before the start is set. */
  z: number | null;
  direction: Direction | null;
}

export interface CouplingView {
  pair: string;
  z: number | null;
  chance: number | null;
  mi: number | null;
  coupled: boolean;
  why: Measured['why'];
}

export interface DepthView {
  t: number;
  measures: Record<DepthMeasure, MeasureView>;
  edge: { value: number | null; zone: EdgeZone | null; spanS: number; needS: number; why: Measured['why'] };
  coupling: CouplingView[];
  bridges: { pair: string; wpli: number | null; why: Measured['why'] }[];
  chorus: number | null;
  /** Seconds of the start measured so far, and whether it is set. */
  start: { n: number; set: boolean };
}

export function robustBaseline(values: readonly number[], minScale: number): Baseline | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const med = (a: number[]) => (a.length % 2 ? a[(a.length - 1) / 2] : 0.5 * (a[a.length / 2 - 1] + a[a.length / 2]));
  const m = med(s);
  const dev = s.map((v) => Math.abs(v - m)).sort((a, b) => a - b);
  return { median: m, scale: Math.max(minScale, 1.4826 * med(dev)), n: values.length };
}

/** Exponential smoothing over dt seconds with time constant tau; a null resets. */
export function smooth(prev: number | null, next: number | null, dt: number, tau: number): number | null {
  if (next === null || !Number.isFinite(next)) return null;
  if (prev === null || !(dt > 0) || !(tau > 0)) return next;
  const a = 1 - Math.exp(-dt / tau);
  return prev + a * (next - prev);
}

export function directionOf(z: number | null, movedZ: number): Direction | null {
  if (z === null) return null;
  return z >= movedZ ? 'up' : z <= -movedZ ? 'down' : 'level';
}

export function edgeZone(v: number | null, p: DepthParams): EdgeZone | null {
  if (v === null) return null;
  return v >= p.edgeHigh ? 'poised' : v >= p.edgeLow ? 'near' : 'free';
}

export function frameValue(d: DepthFrame, m: DepthMeasure): Measured {
  return d[m];
}

const BAND_WORD: Record<string, string> = { delta: 'delta', theta: 'theta', alpha: 'alpha', beta: 'beta', gamma: 'gamma' };

export function couplingViews(d: DepthFrame): CouplingView[] {
  return d.coupling.map((c) => ({
    pair: `${BAND_WORD[c.phase_band] ?? c.phase_band}-${BAND_WORD[c.amp_band] ?? c.amp_band}`,
    z: c.z.v, chance: c.chance.v, mi: c.mi.v, coupled: c.coupled && c.z.v !== null, why: c.z.why,
  }));
}

export function bridgeViews(d: DepthFrame): DepthView['bridges'] {
  return d.sync.map((s) => ({ pair: `${s.a}-${s.b}`, wpli: s.wpli.v, why: s.wpli.why }));
}
