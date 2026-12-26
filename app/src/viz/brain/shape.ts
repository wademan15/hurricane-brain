/**
 * The brain's form. Anatomy, not data: it never changes with a measurement. Two hemispheres with their
 * lobes, cerebellum and stem, built from formulas so nothing is downloaded. Axes: x to the person's
 * right, y up, z forward; half the length of the brain is about 0.9.
 */
import type { Vec3 } from '../live/gl.ts';

const g = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/** A point on hemisphere `side` (-1 left, 1 right) in direction `d` from its middle; d.x points outward. */
export function cortexPoint(side: number, d: Vec3): Vec3 {
  const [u, v, w] = d;
  let x = u > 0 ? 0.66 * u ** 0.92 : 0.02 * u;
  let y = v > 0 ? 0.62 * v : 0.40 * v;
  let z = 0.90 * w;
  // Narrower at the forehead, fuller above the ears, tucked in at the back.
  x *= 1 - 0.22 * Math.max(0, w) ** 2 - 0.12 * Math.max(0, -w) ** 3 + 0.05 * g(w, -0.25, 0.4);
  const top = Math.min(1, Math.max(0, (v + 0.35) / 0.7));
  y += -0.10 * w * w * (-0.4 + 1.4 * top * top * (3 - 2 * top)) + 0.03 * g(w, -0.2, 0.5);
  // The temporal lobe hangs below and to the side; the groove above it is the Sylvian fissure.
  const low = g(v, -0.62, 0.42) * g(w, 0.12, 0.52) * Math.max(0, u);
  x += 0.07 * low;
  y -= 0.17 * low;
  z += 0.09 * low;
  const line = v + 0.22 - 0.42 * (-w + 0.3) * 0.8;
  x -= 0.085 * g(line, 0, 0.085) * g(w, 0.12, 0.48) * Math.max(0, u) ** 0.5;
  return [side * (0.034 + x), y, z];
}

export interface Mesh {
  pos: Float32Array;
  nor: Float32Array;
  /** 0 cortex, 1 cerebellum, 2 stem. */
  kind: Float32Array;
  idx: Uint32Array;
}

/** The whole brain: a sphere made of six squares for each part, shaped, with smooth normals. */
export function brainMesh(n: number): Mesh {
  const parts: { kind: number; n: number; at: (d: Vec3) => Vec3 }[] = [
    { kind: 0, n, at: (d) => cortexPoint(-1, [-d[0], d[1], d[2]]) },
    { kind: 0, n, at: (d) => cortexPoint(1, d) },
    { kind: 1, n: n >> 1, at: (d) => [0.43 * d[0], -0.37 + 0.20 * d[1] - 0.05 * d[2] + 0.03 * g(d[0], 0, 0.18) * d[1] * -1, -0.50 + 0.30 * d[2] + 0.05 * g(d[0], 0, 0.2)] },
    { kind: 2, n: n >> 2, at: (d) => [0.115 * d[0] * (1 + 0.35 * g(d[1], 0.35, 0.3)), -0.56 + 0.40 * d[1], -0.17 + 0.12 * d[2] - 0.10 * (1 - d[1]) * 0.5] },
  ];
  const nv = parts.reduce((a, p) => a + 6 * (p.n + 1) ** 2, 0), nt = parts.reduce((a, p) => a + 12 * p.n * p.n, 0);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), kind = new Float32Array(nv), idx = new Uint32Array(nt * 3);
  let v = 0, t = 0;
  for (const p of parts) {
    for (let f = 0; f < 6; f++) {
      const ax = f >> 1, s = f & 1 ? 1 : -1, base = v;
      const dir = (a: number, b: number): Vec3 => {
        const q: Vec3 = [0, 0, 0];
        q[ax] = s;
        q[(ax + 1) % 3] = Math.tan((a * Math.PI) / 4);
        q[(ax + 2) % 3] = Math.tan((b * Math.PI) / 4) * s;
        const l = Math.hypot(...q);
        return [q[0] / l, q[1] / l, q[2] / l];
      };
      for (let j = 0; j <= p.n; j++) {
        for (let i = 0; i <= p.n; i++) {
          const a = (2 * i) / p.n - 1, b = (2 * j) / p.n - 1, e = 0.01;
          const d = dir(a, b), c = p.at(d), c1 = p.at(dir(a + e, b)), c0 = p.at(dir(a - e, b)), d1 = p.at(dir(a, b + e)), d0 = p.at(dir(a, b - e));
          const ux = c1[0] - c0[0], uy = c1[1] - c0[1], uz = c1[2] - c0[2], wx = d1[0] - d0[0], wy = d1[1] - d0[1], wz = d1[2] - d0[2];
          let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
          // Point it outward, whichever way this face of the cube winds.
          const flip = (Math.sign(nx * d[0] + ny * d[1] + nz * d[2]) || 1) / (Math.hypot(nx, ny, nz) || 1);
          nx *= flip; ny *= flip; nz *= flip;
          pos.set(c, v * 3);
          nor.set([nx, ny, nz], v * 3);
          kind[v++] = p.kind;
          if (i < p.n && j < p.n) {
            const k = base + j * (p.n + 1) + i;
            idx.set([k, k + 1, k + p.n + 1, k + 1, k + p.n + 2, k + p.n + 1], t);
            t += 6;
          }
        }
      }
    }
  }
  return { pos, nor, kind, idx };
}

/** Where the headset's four sensors sit over the cortex, and the way out of the head there (LIVE_SITES order). */
export const SENSORS: { at: Vec3; out: Vec3 }[] = ([[-0.70, -0.20, -0.34], [-0.40, 0.16, 0.74], [0.40, 0.16, 0.74], [0.70, -0.20, -0.34]] as Vec3[]).map((at) => {
  const l = Math.hypot(...at);
  return { at, out: [at[0] / l, at[1] / l, at[2] / l] };
});

/** Rough test for "inside the head", so a field line ends where it goes back in. */
export const inside = (p: Vec3) => (p[0] / 0.70) ** 2 + ((p[1] - 0.03) / (p[1] > 0.03 ? 0.60 : 0.55)) ** 2 + (p[2] / 0.88) ** 2 < 0.94;
