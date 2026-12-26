/**
 * Aurora: the sky as the brain, the sea as the body.
 *
 * Five curtains of light, one a band, hung at the height of its frequency: delta low and wide, gamma high
 * and fine. Across the sky is around the head, from the left ear at the left to the right ear at the
 * right, so a curtain is bright where the sensors measure it. A confirmed rhythm folds its curtain,
 * and the folds travel at its measured frequency slowed 16 times; power without a confirmed rhythm is a
 * still haze. The width and folds of a curtain are a drawing; brightness, place, height and speed are measured.
 *
 * Below, the sea lies dark until a heart is measured, then holds a coral light under the horizon with one soft
 * pulse a beat, stronger with the brain-heart link. The breath lifts the horizon a little. A golden chain is
 * gold arches at its rhythms' heights, an octave chain violet ones.
 */
import type { SceneFactory } from '../live/LiveStage.tsx';
import { planeScene } from '../live/plane.ts';

const FS = `
const float FINE[5] = float[5](1.6, 2.3, 3.2, 5.0, 8.0);
float lift(float hz){ return 0.06 + 0.74 * clamp(log2(max(hz, 2.0) / 2.0) / 4.46, 0.0, 1.0); }
// Around the head: ears at 0.12 and 0.88 of the way across, forehead sensors at 0.37 and 0.63.
float around(vec4 v, float x){ vec4 w = exp(-pow((vec4(0.12, 0.37, 0.63, 0.88) - x) / 0.17, vec4(2.0))); return dot(v, w); }
vec3 sky(vec2 q){   // q.x 0..1 across, q.y height over the horizon in units of the sky
  vec3 c = vec3(0.0); float x = q.x, y = q.y;
  for (int b = 0; b < 5; b++) {
    float hz = band[b].x > 0.0 ? band[b].x : (b == 0 ? 3.0 : b == 1 ? 6.0 : b == 2 ? 10.0 : b == 3 ? 19.0 : 37.0);
    float ph = band[b].y, f = FINE[b], a = around(field[b], x) * chain.w + 1e-5, still = around(glow[b], x);
    float base = lift(hz) + 0.05 * sin(3.1 * x + float(b) * 1.9);
    // Folds: a travelling wave and its own bend, all at the rhythm's one frequency.
    float w1 = 6.2831853 * f * x - ph, w2 = 6.2831853 * f * 0.382 * x - ph + 1.7;
    float fold = a * (0.050 * sin(w1) + 0.070 * sin(w2)) / (0.6 + 0.2 * f);
    float d = y - base - fold, tall = 0.30 - 0.035 * float(b);
    // A curtain is sharp below and drawn out above, and brighter where it folds toward us.
    float edge = smoothstep(-0.018, 0.012, d) * exp(-max(d, 0.0) / (tall * (0.35 + 0.65 * still)));
    float turned = 0.60 + 0.40 * a * sin(w1 + 1.2 * sin(w2)), ray = 0.80 + 0.20 * a * sin(6.2831853 * f * 7.3 * (x + fold * 1.5) - ph);
    float s = still * still * 0.55 + 0.45 * still;
    c += col[b] * s * edge * turned * ray * (0.80 + 0.20 * band[b].z) * 1.35;
    c += col[b] * s * exp(-abs(d) * 34.0) * 0.55 + col[b] * s * exp(-d * d * 14.0) * 0.06;
  }
  float arch = 0.10 * (1.0 - pow(2.0 * x - 1.0, 2.0)), px = 2.2 / res.y;
  for (int i = 0; i < 4; i++) {
    float g = abs(y - lift(gold[i]) - arch), v = abs(y - lift(octv[i]) - arch);
    if (gold[i] > 0.0) c += mix(cPhi, cBoth, 0.35 * chain.z) * chain.x * (exp(-pow(g / (0.0035 + px), 2.0)) * 0.55 + exp(-g * 38.0) * 0.16);
    if (octv[i] > 0.0) c += mix(cOct, cBoth, 0.35 * chain.z) * chain.y * (exp(-pow(v / (0.0035 + px), 2.0)) * 0.55 + exp(-v * 38.0) * 0.16);
  }
  c += cFlow * more.x * 0.10 * exp(-pow((y - 0.88) / 0.10, 2.0));
  c += cSync * more.y * 0.16 * exp(-pow((x - 0.5) / 0.018, 2.0)) * smoothstep(0.0, 0.3, y) * smoothstep(1.1, 0.5, y);
  c += cBlood * more.z * 0.14 * exp(-pow((x - 0.5) / 0.22, 2.0)) * exp(-y * 5.0);
  return c;
}
void main(){
  vec2 uv = gl_FragCoord.xy / res; float asp = min(1.0, res.x / res.y);
  float hor = 0.27 + 0.02 * body.w - 0.10 * cam.y;
  float x = 0.5 + (uv.x - 0.5) / cam.z * mix(0.80, 1.0, asp) + cam.x * 0.12, y = (uv.y - hor) / (1.0 - 0.27) / cam.z * 0.98;
  vec3 c;
  float heart = body.x * (0.16 + 0.55 * body.y + 0.35 * body.z);
  if (y >= 0.0) {
    c = mix(vec3(0.012, 0.022, 0.040), vec3(0.006, 0.009, 0.018), smoothstep(0.0, 0.7, y)) + sky(vec2(x, y));
    c += cHeart * heart * exp(-y * 16.0) * exp(-pow((x - 0.5) / 0.42, 2.0)) * 0.55;
  } else {
    // The sea mirrors the sky; the measured waves are what breaks the mirror up.
    float z = -y * 0.98, dist = 1.0 / (0.05 + z * 3.0); vec2 r = vec2(0.0);
    for (int b = 0; b < 4; b++) {
      float a = (field[b].x + field[b].y + field[b].z + field[b].w) * 0.25 * chain.w, k = 5.0 * FINE[b];
      r += a * vec2(0.010 * sin(k * 1.7 * (x - 0.5) * dist * 0.3 + k * dist - band[b].y), 0.050 * sin(k * dist * 1.0 + 2.0 * (x - 0.5) * dist - band[b].y)) / (1.0 + 0.5 * float(b));
    }
    c = vec3(0.006, 0.010, 0.019) + sky(vec2(x + r.x, max(0.0, z * 1.35 + r.y * (0.3 + z)))) * (0.42 * exp(-z * 1.6)) * vec3(0.80, 0.92, 1.0);
    c += cHeart * heart * (exp(-z * 7.0) * exp(-pow((x + r.x * 2.0 - 0.5) / (0.10 + 0.35 * z), 2.0)) * 0.9 + 0.10 * exp(-z * 3.0));
  }
  o = vec4(1.0 - exp(-1.35 * c) + dither(gl_FragCoord.xy), 1.0);
}`;

export const auroraScene: SceneFactory = (gl, colours) => planeScene(gl, colours, FS);
