/**
 * The spiral: your whole spectrum wound on one stair. Every turn is an octave and height is frequency,
 * so notes an octave apart stand straight above each other, and a golden step always turns by the
 * same angle (0.694 of a circle). The two alignments are therefore two shapes anyone can see:
 *
 * - octave chain: a violet column, straight up;
 * - golden chain: a gold star that turns by the same step each time and never closes.
 *
 * The stair stands out from its axis by the measured power above background at that frequency, in
 * the band's colour, and is dark where nothing stands above it. A confirmed rhythm is a bright ring
 * with waves running out of it at its own measured frequency, slowed 16 times. The heart glows at
 * the foot of the axis, one soft pulse a beat; the breath swells the whole.
 */
import { VIZ_LIVE } from '../params.ts';
import { lens, Lines, moved, mul, rotation, scaling, type Rgb, type Vec3 } from '../live/gl.ts';
import type { SceneFactory } from '../live/LiveStage.tsx';
import { SPECTRUM_HI, SPECTRUM_LO, SPECTRUM_POINTS, spectrumHz } from '../live/measures.ts';

const TURNS = Math.log2(SPECTRUM_HI / SPECTRUM_LO);
const STAIR = 5, RINGS = 8, WAVES = 3, STEPS = 7, HEART = 3;
const EDGES: [number, 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma'][] = [[4, 'delta'], [8, 'theta'], [13, 'alpha'], [30, 'beta'], [99, 'gamma']];
const bandOf = (hz: number) => EDGES.find(([to]) => hz < to)![1];

/** Where a frequency stands: one octave to the turn, slow low and wide, fast high and close. */
export function stairAt(hz: number, out = 0): Vec3 {
  const oct = Math.log2(hz / SPECTRUM_LO), a = 2 * Math.PI * oct, r = (0.98 - 0.45 * (oct / TURNS)) * (1 + out);
  return [r * Math.sin(a), -0.95 + (1.9 * oct) / TURNS, r * Math.cos(a)];
}

export const spiralScene: SceneFactory = (gl, colours) => {
  const TREADS = SPECTRUM_POINTS;
  const lines = new Lines(gl, STAIR + TREADS + RINGS * (1 + WAVES) + STEPS * 2 + HEART);
  const T0 = STAIR, P0 = T0 + TREADS, C0 = P0 + RINGS * (1 + WAVES), H0 = C0 + STEPS * 2;
  const tint: Rgb[] = Array.from({ length: TREADS }, (_, i) => colours[bandOf(spectrumHz(i))]);
  const ring = (c: Vec3, r: number): Vec3[] => Array.from({ length: 40 }, (_, i) => { const a = (i / 39) * 2 * Math.PI; return [c[0] + r * Math.sin(a), c[1], c[2] + r * Math.cos(a)]; });
  for (let i = 0; i < HEART; i++) lines.path(H0 + i, ring([0, -1.1, 0], 0.16 + 0.17 * i));
  const chains = { phi: [] as number[], oct: [] as number[] };

  return {
    draw(s, cam, w, h) {
      const proj = lens(w, h, 0.62, 0.5, 20);
      const tall = h > 1.2 * w;
      const world = mul(moved(0, w > 2.2 * h ? 0 : 0.1, -(tall ? 3.7 : 4.5) / cam.zoom), mul(rotation(0, 0.36 + cam.lift), rotation(1, (w > 2.2 * h ? -0.35 : 0.5) + cam.yaw)));
      let view = mul(world, scaling(1 + VIZ_LIVE.BREATH_SWING * s.breath));
      if (w > 2.2 * h) {
        // A wide, short picture: the stair lies along it, slow at the left, drawn out to fill the width.
        const long = scaling(1);
        long[5] = Math.min(3, (0.62 * w) / h);
        view = mul(view, mul(rotation(2, -Math.PI / 2), long));
      }
      if (tall) {
        // An upright phone picture: the stair is drawn taller, so its turns stand clear of each other.
        const up = scaling(1);
        up[5] = 1.45;
        view = mul(view, up);
      }
      const hold = Math.max(s.phi, s.octave, s.both), still = 1 - VIZ_LIVE.STILL_SHARE * hold;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.010, 0.015, 0.027, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);

      // The stair: its rail follows the measured spectrum, and a tread joins it to the resting radius.
      let lit = 0;
      for (let i = 0; i < TREADS; i++) lit = Math.max(lit, s.spectrum[i]!);
      const at = (i: number) => stairAt(spectrumHz(i), 0.42 * s.spectrum[i]!);
      for (let k = 0; k < STAIR; k++) {
        const a = Math.round((k * (TREADS - 1)) / STAIR), b = Math.round(((k + 1) * (TREADS - 1)) / STAIR);
        lines.path(k, Array.from({ length: b - a + 1 }, (_, i) => at(a + i)));
        lines.style(k, { colour: tint[(a + b) >> 1]!, light: 0.6 * Math.min(1, lit * 3), width: 0.02, open: false });
      }
      for (let i = 0; i < TREADS; i++) {
        const v = s.spectrum[i]!;
        if (v > 0.01) lines.path(T0 + i, [stairAt(spectrumHz(i), -0.85 * v), at(i)]);
        lines.style(T0 + i, v > 0.01 ? { colour: tint[i]!, light: 0.25 + 0.75 * v, width: 0.03, open: true } : null);
      }

      for (let i = 0; i < RINGS; i++) {
        const p = s.peaks[i], n = P0 + i * (1 + WAVES);
        const c = p && stairAt(p.hz, 0.42 * p.level);
        for (let k = 0; k <= WAVES; k++) {
          if (!p || !c) { lines.style(n + k, null); continue; }
          // k = 0 is the rhythm itself; the others leave it, one wave after another, and thin out.
          const out = k === 0 ? 0 : (((p.phase / (2 * Math.PI) + k) / WAVES) % 1);
          lines.path(n + k, ring(c, 0.045 + 0.05 * p.level + out * 0.34));
          lines.style(n + k, { colour: p.phi && s.phi > s.octave ? colours.phi : p.oct && s.octave > 0.5 ? colours.octave : colours[p.band], light: k === 0 ? 0.4 + 0.6 * p.level : 0.55 * p.level * still * Math.sin(Math.PI * out), width: k === 0 ? 0.03 : 0.012, open: false });
        }
      }

      for (const [q, key, on, name] of [[0, 'phi', s.phi, 'phi'], [1, 'oct', s.octave, 'octave']] as const) {
        const now = s.peaks.filter((p) => p[key]).map((p) => p.hz);
        if (now.length) chains[key] = now; // a chain that ends fades where it stood
        for (let i = 0; i < STEPS; i++) {
          const lo = chains[key][i], hi = chains[key][i + 1], n = C0 + q * STEPS + i;
          if (lo === undefined || hi === undefined || on <= 0.002) { lines.style(n, null); continue; }
          lines.path(n, [stairAt(lo, 0.2), stairAt(hi, 0.2)]);
          lines.style(n, { colour: colours[name].map((x, j) => x + (colours.both[j]! - x) * 0.35 * s.both) as Rgb, light: 1.0 * on, width: 0.03, open: false });
        }
      }
      for (let i = 0; i < HEART; i++) lines.style(H0 + i, { colour: colours.heart, light: s.heart * (0.14 + 0.45 * s.link + 0.4 * s.beat) * (1 - 0.25 * i), width: 0.045, open: false });
      lines.draw(view, proj, w, h);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
};
