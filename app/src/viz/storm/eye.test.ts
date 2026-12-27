import { describe, expect, it } from 'vitest';
import { eyeOf } from './eye.ts';

/** A round vortex: `top` m/s at `ring` cells, `inner` rain at the centre, `wall` rain per direction (turns 0..1). `least`: smallest share of the ring's wind inside it. */
function vortex(top: number, inner: number, wall: (turn: number) => number, least = 0) {
  const n = 64, c = 32, ring = 6, N = n * n;
  const ub = new Float64Array(N), vb = new Float64Array(N), Q = new Float64Array(N);
  const v = (r: number) => (r < ring ? top * Math.max(r / ring, least) : (top * ring) / r);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const q = j * n + i;
      const a = Math.hypot(i - 0.5 - c, j - c) || 1, b = Math.hypot(i - c, j - 0.5 - c) || 1, r = Math.hypot(i - c, j - c);
      ub[q] = (-v(a) * (j - c)) / a;
      vb[q] = (v(b) * (i - c)) / b;
      Q[q] = r < ring / 2 ? inner : r < 1.5 * ring ? wall((Math.atan2(j - c, i - c) / (2 * Math.PI) + 1) % 1) : 0;
    }
  return eyeOf({ ub, vb, Q, P: { n, dx: 6000, dt: 12 } }, c, c);
}

describe('eye of the storm, from the model', () => {
  it('is open for a calm dry centre inside a closed hurricane ring', () => {
    expect(vortex(40, 0, () => 1)).toBeGreaterThan(0.9);
    expect(vortex(17, 0, () => 1)).toBeGreaterThan(0.8); // a tropical storm can open one too
  });
  it('is shut in still air, a weak swirl, a wet centre, a rough centre and a broken wall', () => {
    expect(vortex(0, 0, () => 0)).toBe(0);
    expect(vortex(7, 0, () => 1)).toBe(0);
    expect(vortex(40, 1, () => 1)).toBe(0);
    expect(vortex(40, 0.38, () => 1)).toBeLessThan(0.3); // an eye filling with rain as the storm fades
    expect(vortex(40, 0, () => 1, 0.95)).toBeLessThan(0.2);
    expect(vortex(40, 0, (t) => (t < 0.45 ? 1 : 0))).toBe(0);
  });
  it('opens steadily as the wind grows', () => {
    const e = [8, 10, 13, 16, 20].map((w) => vortex(w, 0, () => 1));
    for (let k = 1; k < e.length; k++) expect(e[k]!).toBeGreaterThanOrEqual(e[k - 1]!);
    expect(e[2]!).toBeGreaterThan(0.2);
    expect(e[2]!).toBeLessThan(0.95);
  });
});
