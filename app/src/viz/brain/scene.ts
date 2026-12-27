/**
 * The brain: a dark glass cortex lit only by what the four sensors measure.
 *
 * - Light on the surface: each band's power above background, in its colour, strongest under the sensor
 *   that measures it and fading with distance. Slow bands spread wide, fast ones stay close.
 * - Waves on the surface: a confirmed rhythm runs out from each sensor at its own measured frequency,
 *   drawn 16 times slower. Where waves from two sensors meet they add, as waves do.
 * - Lines in the air: the electric field of those rhythms (field.ts).
 * - Around the head, height is frequency: an octave chain is closed rings, a golden chain one spiral
 *   that turns and narrows by the same step each time.
 * - Coral from below is the heart, with one soft pulse a beat; its strength is the brain-heart link.
 *   Aqua over the top, front to back: in the flow. Periwinkle from ear to ear: left and right in step.
 *   Amber at the forehead: blood oxygen.
 */
import { VIZ_LIVE } from '../params.ts';
import { lens, Lines, moved, mul, program, rotation, scaling, type Vec3 } from '../live/gl.ts';
import type { SceneFactory } from '../live/LiveStage.tsx';
import { LIVE_BANDS, type LivePeak } from '../live/measures.ts';
import { LINES_PER_SENSOR, traceLine } from './field.ts';
import { brainMesh, SENSORS } from './shape.ts';

/** How far a band's light spreads over the cortex, and the length of its drawn waves. */
const SPREAD = [0.62, 0.54, 0.46, 0.34, 0.25];
const WAVELENGTH = [0.80, 0.52, 0.34, 0.20, 0.13];
/** Waves that fold the cortex: the same spacing in every direction gives winding grooves, as in a real one. */
const FOLDS = 16;
const FOLD_K = Array.from({ length: FOLDS }, (_, i) => {
  const y = 1 - (2 * i + 1) / FOLDS, r = Math.sqrt(1 - y * y), a = i * 2.399963, k = 43 + 6 * Math.sin(i * 1.7);
  return [r * Math.cos(a) * k, y * k, r * Math.sin(a) * k, (i * i * 1.31) % 6.2832];
});

const VS = `
layout(location = 0) in vec3 pos; layout(location = 1) in vec3 nor; layout(location = 2) in float kind;
uniform mat4 view, proj; uniform vec4 K[${FOLDS}]; out vec3 P, V, N; flat out float kd;
void main(){
  float f = 0.0; for (int i = 0; i < ${FOLDS}; i++) f += cos(dot(K[i].xyz, pos) + K[i].w);
  f *= ${(1 / Math.sqrt(FOLDS / 2)).toFixed(5)};
  vec3 p = pos - nor * (kind < 0.5 ? 0.026 * exp(-f * f * 6.0) : 0.0);
  P = pos; N = nor; kd = kind; vec4 v = view * vec4(p, 1.0); V = v.xyz; gl_Position = proj * v;
}`;
const FS = `
in vec3 P, V, N; flat in float kd; out vec4 o;
uniform mat4 view; uniform vec4 K[${FOLDS}]; uniform vec3 at[4], col[5], heart, blood; uniform vec4 glow[5], field[5]; uniform vec3 wave[5]; uniform vec4 body; uniform float still;
void main(){
  vec3 n = normalize(N), dF = vec3(0.0); float f = 0.0;
  if (kd < 0.5) {
    for (int i = 0; i < ${FOLDS}; i++) { float a = dot(K[i].xyz, P) + K[i].w; f += cos(a); dF -= sin(a) * K[i].xyz; }
    const float s = ${(1 / Math.sqrt(FOLDS / 2)).toFixed(5)}; f *= s; dF *= s;
  } else if (kd < 1.5) { float a = 92.0 * (P.y + 0.35 * P.z * P.z - 0.25 * P.x * P.x); f = 1.1 * cos(a); dF = -1.1 * sin(a) * vec3(0.0, 92.0, 0.0); }
  else f = 1.2;
  float groove = exp(-f * f * 6.0);
  // Slope of the folded surface: a groove exp(-6 f^2) deep.
  vec3 g = 0.016 * 12.0 * f * groove * dF * (kd < 0.5 ? 1.0 : 0.5); g -= n * dot(g, n);
  vec3 m = normalize(n - clamp(length(g), 0.0, 1.6) * normalize(g + 1e-6));
  vec3 e = normalize(-V), nv = normalize(mat3(view) * m), sv = normalize(mat3(view) * n);
  float face = max(0.0, dot(nv, e)), rim = pow(1.0 - max(0.0, dot(sv, e)), 3.0);
  float deep = kd < 0.5 ? smoothstep(0.012, 0.075, abs(P.x)) : 1.0;   // the gap between the halves is in shadow
  float open_ = (1.0 - 0.80 * groove) * (0.12 + 0.88 * deep), sheen = pow(max(0.0, dot(nv, normalize(e + vec3(-0.35, 0.8, 0.3)))), 26.0);
  // The unlit form: just enough to see that a brain is there.
  vec3 c = vec3(0.020, 0.028, 0.044) * open_ * (0.35 + 0.65 * face) + vec3(0.05, 0.075, 0.12) * rim * (0.35 + 0.65 * open_) * deep + vec3(0.030, 0.038, 0.055) * sheen * open_;
  vec4 d; for (int s = 0; s < 4; s++) d[s] = distance(P, at[s]);
  vec3 lit = vec3(0.0);
  for (int b = 0; b < 5; b++) {
    vec4 w = exp(-d * d / (wave[b].x * wave[b].x));
    float amp = dot(glow[b], w), k = 6.2831853 / wave[b].y;
    // Each sensor's wave runs outward from it; they add with their signs.
    float sum = dot(field[b] * w, cos(k * d - wave[b].z)), env = dot(field[b], w) + 1e-4;
    float crest = clamp(sum / env, -1.0, 1.0);
    lit += col[b] * amp * (0.62 + 0.62 * still * crest * min(1.0, env * 3.0));
  }
  if (kd > 0.5) lit *= 0.35;
  float front = smoothstep(0.35, 0.85, P.z);
  lit *= 1.7; lit += blood * body.z * front * 0.55;
  c += lit * open_ * (0.30 + 0.75 * face) + lit * rim * 0.65 * deep + (lit * 0.5 + 0.25 * dot(lit, vec3(0.33))) * sheen;
  // The heart lights the head from below.
  float under = smoothstep(0.25, -0.75, P.y) * (0.45 + 0.55 * max(0.0, -m.y));
  c += heart * under * open_ * (body.x * 0.10 + body.y * 0.55 + body.w * 0.16);
  c = 1.0 - exp(-1.5 * c);
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

const LINES = 5 * 4 * LINES_PER_SENSOR;
const RINGS = 8, FLOWS = 7, BRIDGES = 5, SPIRALS = 4;

/** Height and radius of a frequency around the head: slow low and wide, fast high and narrow (one octave, one step). */
export function station(hz: number): { y: number; r: number } {
  const x = Math.min(1, Math.max(0, Math.log2(hz) / Math.log2(45)));
  return { y: -0.60 + 1.72 * x, r: 1.26 - 0.92 * x };
}

const ringPath = (hz: number): Vec3[] => {
  const { y, r } = station(hz);
  return Array.from({ length: 48 }, (_, i) => { const a = (i / 47) * 2 * Math.PI; return [r * Math.sin(a), y, r * Math.cos(a)]; });
};
/** From the lowest member to the highest: one golden step turns by one golden angle, 0.694 of a circle. */
const spiralPath = (lo: number, hi: number, a: number, b: number): Vec3[] =>
  Array.from({ length: 48 }, (_, i) => {
    const hz = lo * (hi / lo) ** (a + ((b - a) * i) / 47), { y, r } = station(hz), t = 2 * Math.PI * Math.log2(hz);
    return [r * Math.sin(t), y, r * Math.cos(t)];
  });

export const brainScene: SceneFactory = (gl, colours) => {
  const mesh = brainMesh(116);
  const prog = program(gl, VS, FS);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  ([[mesh.pos, 3], [mesh.nor, 3], [mesh.kind, 1]] as const).forEach(([data, n], i) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const lines = new Lines(gl, LINES + RINGS + SPIRALS + FLOWS + BRIDGES);
  const R0 = LINES, S0 = R0 + RINGS, F0 = S0 + SPIRALS, B0 = F0 + FLOWS;
  for (let i = 0; i < FLOWS; i++) {
    const x = ((i - (FLOWS - 1) / 2) / FLOWS) * 0.9, up = 0.10 + 0.05 * (i % 3);
    lines.path(F0 + i, Array.from({ length: 24 }, (_, k): Vec3 => { const a = Math.PI * (0.06 + (0.88 * k) / 23); return [x * (0.6 + 0.4 * Math.sin(a)), 0.02 + (0.66 + up - x * x * 0.35) * Math.sin(a), (0.95 + up) * Math.cos(a)]; }));
  }
  for (let i = 0; i < BRIDGES; i++) {
    const h = 0.68 + 0.09 * i;
    lines.path(B0 + i, Array.from({ length: 24 }, (_, k): Vec3 => { const a = Math.PI * (k / 23); return [-(0.74 + 0.05 * i) * Math.cos(a), -0.2 + (h + 0.2) * Math.sin(a), -0.34 + 0.12 * Math.sin(a)]; }));
  }
  const f3 = (n: string, v: readonly number[]) => gl.uniform3fv(prog.u(n), v);
  gl.useProgram(prog.p);
  gl.uniform4fv(prog.u('K'), FOLD_K.flat());
  f3('at', SENSORS.flatMap((s) => s.at));
  f3('col', LIVE_BANDS.flatMap((b) => colours[b]));
  f3('heart', colours.heart);
  f3('blood', colours.blood);

  /** The strengths each band's lines were last traced for, so that still fields are not traced again. */
  const traced = LIVE_BANDS.map(() => [-1, -1, -1, -1]);
  const chainNow = { phi: [] as number[], oct: [] as number[] };
  const members = (peaks: LivePeak[], k: 'phi' | 'oct') => {
    const now = peaks.filter((p) => p[k]).map((p) => p.hz);
    if (now.length) chainNow[k] = now; // a chain that ends fades where it stood
    return chainNow[k];
  };
  const lightOf = new Float32Array(LINES);

  return {
    draw(s, cam, w, h) {
      const proj = lens(w, h, 0.62, 0.5, 20);
      // A wide, short picture comes closer, so the brain still fills its height.
      // An upright phone picture is held by its width, so there it comes closer too.
      const wide = w > 2.2 * h ? 3.3 : h > 1.2 * w ? 3.0 : 4.0;
      // Seen from behind and above, so that left is left.
      const world = mul(moved(0, -0.08, -wide / cam.zoom), mul(rotation(0, 0.60 + cam.lift), rotation(1, Math.PI + 0.42 + cam.yaw)));
      const swell = 1 + VIZ_LIVE.BREATH_SWING * s.breath;
      const head = mul(world, mul(scaling(swell), mul(rotation(0, -s.pitch), rotation(2, -s.roll))));
      const hold = Math.max(s.phi, s.octave, s.both);
      const still = 1 - VIZ_LIVE.STILL_SHARE * hold;

      gl.viewport(0, 0, w, h);
      gl.clearColor(0.010, 0.015, 0.027, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(prog.p);
      gl.uniformMatrix4fv(prog.u('view'), false, head);
      gl.uniformMatrix4fv(prog.u('proj'), false, proj);
      const live = s.bands.map((b) => 0.7 + 0.3 * b.swell);
      gl.uniform4fv(prog.u('glow'), s.bands.flatMap((b, i) => b.glow.map((x) => x * live[i]!)));
      gl.uniform4fv(prog.u('field'), s.bands.flatMap((b) => b.wave));
      gl.uniform3fv(prog.u('wave'), s.bands.flatMap((b, i) => [SPREAD[i]!, WAVELENGTH[i]!, b.phase]));
      gl.uniform4f(prog.u('body'), s.heart, s.link, s.blood, s.beat * s.heart);
      gl.uniform1f(prog.u('still'), still);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, mesh.idx.length, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);

      s.bands.forEach((b, i) => {
        const at = i * 4 * LINES_PER_SENSOR;
        if (b.field.some((x, k) => Math.abs(x - traced[i]![k]!) > 0.004)) {
          traced[i] = [...b.field];
          for (let k = 0; k < 4; k++) {
            if (b.field[k]! <= 0.004) continue;
            for (let j = 0; j < LINES_PER_SENSOR; j++) lines.path(at + k * LINES_PER_SENSOR + j, traceLine(i, k, ((j + 0.13 * i) / LINES_PER_SENSOR) * 2 * Math.PI, b.field));
          }
        }
        for (let k = 0; k < 4; k++) {
          for (let j = 0; j < LINES_PER_SENSOR; j++) {
            const n = at + k * LINES_PER_SENSOR + j;
            lightOf[n] = b.field[k]! * live[i]!;
            lines.style(n, { colour: colours[LIVE_BANDS[i]!], light: 1.15 * lightOf[n]!, width: 0.024 - 0.003 * i, swells: b.wave[k]! > 0.004 ? 0.75 * still : 0, depth: 1 + i * 0.75, phase: b.phase });
          }
        }
      });

      const oct = members(s.peaks, 'oct'), phi = members(s.peaks, 'phi');
      const tint = (c: 'phi' | 'octave') => colours[c].map((x, i) => x + (colours.both[i]! - x) * 0.45 * s.both) as [number, number, number];
      for (let i = 0; i < RINGS; i++) {
        const hz = oct[i];
        if (hz !== undefined && s.octave > 0.002) lines.path(R0 + i, ringPath(hz));
        lines.style(R0 + i, hz === undefined ? null : { colour: tint('octave'), light: 0.85 * s.octave, width: 0.022, open: false });
      }
      for (let i = 0; i < SPIRALS; i++) {
        const on = phi.length > 1 && s.phi > 0.002;
        if (on) lines.path(S0 + i, spiralPath(phi[0]!, phi[phi.length - 1]!, i / SPIRALS, (i + 1) / SPIRALS));
        lines.style(S0 + i, on ? { colour: tint('phi'), light: 0.95 * s.phi, width: 0.024, open: false } : null);
      }
      const alpha = s.bands[2]!.phase;
      for (let i = 0; i < FLOWS; i++) lines.style(F0 + i, { colour: colours.flow, light: 0.5 * s.flow, width: 0.014, swells: 0.8 * still, depth: 2, phase: alpha });
      for (let i = 0; i < BRIDGES; i++) lines.style(B0 + i, { colour: colours.sync, light: 0.45 * s.sync, width: 0.013, open: true });
      lines.draw(head, proj, w, h);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
};
