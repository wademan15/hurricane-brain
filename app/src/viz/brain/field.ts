/**
 * The electric field around the head, from what the four sensors measure.
 *
 * A patch of cortex working in rhythm is, seen from outside, a small current dipole pointing out of
 * the head. One is placed under each sensor for each band, as strong as the measured rhythm there, and
 * the lines are traced through the sum of the four. So where the lines go between the sensors, and how
 * neighbours push each other's lines aside, is the field law's answer. That there is one source under
 * each sensor, and none elsewhere, is an approximation: four sensors cannot say more.
 */
import type { Vec3 } from '../live/gl.ts';
import { inside, SENSORS } from './shape.ts';

/** Reach of a band's lines out of the head at full strength: slow rhythms wide, fast ones close. */
export const REACH = [1.15, 0.92, 0.72, 0.48, 0.30] as const;
/** Depth of a source under its sensor. */
const DEPTH = 0.10;
export const LINES_PER_SENSOR = 9;
const STEPS = 34;

const SOURCES = SENSORS.map(({ at, out }) => at.map((x, i) => x - DEPTH * out[i]!) as Vec3);

/** Field of the four dipoles with these strengths at p. */
export function fieldAt(p: Vec3, strength: readonly number[]): Vec3 {
  const e: Vec3 = [0, 0, 0];
  for (let s = 0; s < 4; s++) {
    const m = strength[s]!;
    if (m <= 0) continue;
    const c = SOURCES[s]!, n = SENSORS[s]!.out;
    const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2], r2 = x * x + y * y + z * z + 1e-4, r = Math.sqrt(r2);
    const nr = (3 * (n[0] * x + n[1] * y + n[2] * z)) / r2, k = m / (r2 * r);
    e[0] += k * (nr * x - n[0]);
    e[1] += k * (nr * y - n[1]);
    e[2] += k * (nr * z - n[2]);
  }
  return e;
}

/** One line: leaves the head beside sensor `s` toward `turn` and is followed until it comes back or runs out. */
export function traceLine(band: number, s: number, turn: number, strength: readonly number[]): Vec3[] {
  const { at, out } = SENSORS[s]!;
  const reach = REACH[band]! * (0.45 + 0.55 * strength[s]!);
  // A line of a single dipole that reaches out to L leaves it at sin^2(angle) = r / L.
  const start = 0.13, tilt = Math.asin(Math.sqrt(Math.min(0.95, start / reach)));
  const up: Vec3 = Math.abs(out[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let a: Vec3 = [up[1] * out[2] - up[2] * out[1], up[2] * out[0] - up[0] * out[2], up[0] * out[1] - up[1] * out[0]];
  const al = Math.hypot(...a);
  a = [a[0] / al, a[1] / al, a[2] / al];
  const b: Vec3 = [out[1] * a[2] - out[2] * a[1], out[2] * a[0] - out[0] * a[2], out[0] * a[1] - out[1] * a[0]];
  const c = Math.cos(turn), q = Math.sin(turn), co = Math.cos(tilt), si = Math.sin(tilt), o = SOURCES[s]!;
  let p = [0, 1, 2].map((i) => o[i]! + start * (co * out[i]! + si * (c * a[i]! + q * b[i]!))) as Vec3;
  const pts: Vec3[] = [at.map((x, i) => x - 0.02 * out[i]!) as Vec3, p];
  const h = (reach * 2.6) / STEPS;
  for (let k = 0; k < STEPS; k++) {
    // Midpoint steps along the direction of the field.
    const e = fieldAt(p, strength), l = Math.hypot(...e);
    if (l < 1e-9) break;
    const m: Vec3 = [p[0] + (0.5 * h * e[0]) / l, p[1] + (0.5 * h * e[1]) / l, p[2] + (0.5 * h * e[2]) / l];
    const f = fieldAt(m, strength), fl = Math.hypot(...f);
    if (fl < 1e-9) break;
    p = [p[0] + (h * f[0]) / fl, p[1] + (h * f[1]) / fl, p[2] + (h * f[2]) / fl];
    pts.push(p);
    if (k > 2 && inside(p)) break;
  }
  return pts;
}
