/**
 * How open and calm the storm's eye is, 0..1, read from the model's own wind and rain and from nothing else.
 * 0: no eye. 1: a dry, still centre with rain all the way round it and at least a tropical storm's wind in the ring.
 *
 * The four things that make an eye are multiplied, so all must hold: the ring is strong, the centre is calm,
 * the centre is dry, and the wall is closed. The limits are chosen numbers (VIZ_STORM.EYE_*).
 */
import { VIZ_STORM } from '../params.ts';
import type { StormState } from './solver.js';

const ramp = (x: number, lo: number, hi: number) => {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
const SECTORS = 16;

/** `cx`, `cy`: the cell of lowest pressure, as `Storm.diagnose` gives it. */
export function eyeOf(S: Pick<StormState, 'ub' | 'vb' | 'Q' | 'P'>, cx: number, cy: number): number {
  const { n, dx } = S.P;
  const reach = Math.floor(VIZ_STORM.EYE_REACH_M / dx);
  const wind = new Float64Array(reach + 1);
  const count = new Float64Array(reach + 1);
  const cells = (use: (r: number, q: number, sector: number) => void) => {
    for (let j = Math.max(0, cy - reach); j <= Math.min(n - 2, cy + reach); j++)
      for (let i = Math.max(0, cx - reach); i <= Math.min(n - 2, cx + reach); i++) {
        const r = Math.hypot(i - cx, j - cy);
        if (r > reach) continue;
        const turn = Math.atan2(j - cy, i - cx) / (2 * Math.PI) + 1;
        use(r, j * n + i, Math.floor(turn * SECTORS) % SECTORS);
      }
  };
  const speed = (q: number) => Math.hypot(0.5 * (S.ub[q]! + S.ub[q + 1]!), 0.5 * (S.vb[q]! + S.vb[q + n]!));
  cells((r, q) => {
    const k = Math.round(r);
    wind[k]! += speed(q);
    count[k]! += 1;
  });
  // The ring: the distance at which the wind, averaged all the way round, is strongest.
  let ring = 0;
  let best = 0;
  for (let k = 0; k <= reach; k++) {
    const v = count[k]! > 0 ? wind[k]! / count[k]! : 0;
    if (v > best) {
      best = v;
      ring = k;
    }
  }
  const strong = ramp(best, VIZ_STORM.EYE_WIND_MIN, VIZ_STORM.EYE_WIND_FULL);
  if (strong === 0 || ring < 2) return 0;
  const wall = new Float64Array(SECTORS);
  let inWind = 0;
  let inRain = 0;
  let inside = 0;
  cells((r, q, s) => {
    if (r <= 0.4 * ring) {
      inWind += speed(q);
      inRain += Math.max(0, S.Q[q]!);
      inside++;
    } else if (r <= 1.6 * ring) wall[s] = Math.max(wall[s]!, S.Q[q]!);
  });
  const rain = wall.reduce((a, b) => a + b, 0) / SECTORS;
  if (!(rain > 0) || inside === 0) return 0;
  const closed = wall.filter((x) => x > 0.4 * rain).length / SECTORS;
  const calm = 1 - ramp(inWind / inside / best, VIZ_STORM.EYE_CALM, VIZ_STORM.EYE_ROUGH);
  const dry = 1 - ramp(inRain / inside / rain, VIZ_STORM.EYE_DRY, VIZ_STORM.EYE_WET);
  return strong * calm * dry * ramp(closed, 0.5, 1);
}
