/**
 * Water: a still, dark pool seen from above, with the four sensors at its edge where they sit on the
 * head (forehead at the top, left ear at the left). Each confirmed rhythm sends out ripples from each
 * sensor, as strong as it is measured there, at its own frequency slowed 16 times; slow rhythms make
 * long waves and fast ones short. The surface is the plain sum of them, so the pattern in the middle is real
 * interference: two frequencies an octave apart repeat, golden ones never quite do.
 *
 * Light finds the slopes of the water in the colour of the band that made them. A heartbeat is one
 * soft coral ring from the centre. A golden chain lies on the pool as a gold spiral, an octave chain as
 * violet rings, slow outside and fast inside. A faint outline of the head, nose at the top, says what the pool is. As a state holds, the water calms.
 */
import type { SceneFactory } from '../live/LiveStage.tsx';
import { planeScene } from '../live/plane.ts';

const FS = `
const vec2 AT[4] = vec2[4](vec2(-0.93, -0.28), vec2(-0.52, 0.80), vec2(0.52, 0.80), vec2(0.93, -0.28));
const float LEN[5] = float[5](0.62, 0.40, 0.26, 0.165, 0.105);
float ringAt(float hz){ return hz <= 0.0 ? -9.0 : 0.86 - 0.70 * log2(hz / 2.0) / 4.46; }
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * min(res.x, res.y)) / cam.z;
  p.y /= 1.0 - 0.25 * smoothstep(0.0, 1.0, abs(cam.y)); float cy = cos(cam.x), sy = sin(cam.x); p = mat2(cy, -sy, sy, cy) * p;
  p *= 1.16 / (1.0 + 0.03 * body.w);   // room for the whole head and all four sensors
  float R = length(p);
  vec2 slope = vec2(0.0); vec3 lit = vec3(0.0), hue = vec3(0.0); float height = 0.0;
  for (int b = 0; b < 5; b++) {
    float k = 6.2831853 / LEN[b]; vec2 g = vec2(0.0); float hb = 0.0, pw = 0.0;
    for (int s = 0; s < 4; s++) {
      vec2 d = p - AT[s]; float r = sqrt(dot(d, d) + 0.0009), a = field[b][s] * exp(-0.55 * r) / sqrt(0.35 + 2.0 * r);
      float ph = k * r - band[b].y;
      hb += a * cos(ph); g -= a * sin(ph) * d / r; pw += a;
      // Measured power with no confirmed rhythm only tints the water near its sensor; it makes no wave.
      lit += col[b] * glow[b][s] * exp(-r * r * 7.0) * 0.16;
    }
    float amp = chain.w * (0.75 + 0.25 * band[b].z);
    slope += g * amp; height += hb * amp;
    hue += col[b] * (dot(g, g) * 1.5 + hb * hb * 0.6 + 0.10 * pw * pw) * amp;
  }
  // The beat: one ring that leaves the centre and thins.
  float br = more.w * 0.55, bw = exp(-pow((R - br) / 0.07, 2.0)) * exp(-more.w * 1.3) * body.x;
  slope += (R > 1e-3 ? p / R : vec2(0.0)) * bw * 0.5 * cos((R - br) * 40.0);
  vec3 n = normalize(vec3(-slope * 0.55, 1.0));
  // Night sky in the water, and a low light far off that the slopes catch.
  vec3 v = normalize(vec3(p * 0.35, -2.2)), rf = reflect(v, n);
  float sky = 0.5 + 0.5 * rf.y, fres = 0.04 + 0.96 * pow(1.0 - max(0.0, dot(n, -v)), 5.0);
  float glint = pow(max(0.0, dot(rf, normalize(vec3(-0.35, 0.55, 0.76)))), 90.0) + 0.5 * pow(max(0.0, dot(rf, normalize(vec3(0.5, 0.35, 0.79)))), 40.0);
  float moved_ = min(1.0, dot(slope, slope) * 6.0);
  vec3 c = vec3(0.010, 0.017, 0.030) + vec3(0.012, 0.022, 0.040) * sky + vec3(0.10, 0.15, 0.22) * fres;
  vec3 tone = hue / (max(hue.r, max(hue.g, hue.b)) + 1e-4);
  c += lit + hue * 0.44 * (0.55 + 0.45 * clamp(0.5 + height, 0.0, 1.5)) + (tone * 0.75 + 0.25) * glint * moved_ * 0.95;
  c += cHeart * (bw * 0.45 + body.x * (0.05 + 0.20 * body.y) * exp(-R * R * 9.0));
  // The head the pool lies in: a faint outline with the nose at the top. It is a drawing,
  // there only while a sensor measures.
  float seen = 0.0; for (int b = 0; b < 5; b++) seen += dot(glow[b], vec4(1.0));
  float side = abs(p.x), rim = abs(R - 1.0);
  float nose = p.y > 0.9 ? abs(p.y - 1.13 + side * 1.35) * 0.6 : 9.0;
  float gapN = smoothstep(0.09, 0.12, p.y > 0.0 ? side : 9.0);
  rim = min(mix(9.0, rim, gapN), side < 0.105 ? nose : 9.0);
  c += vec3(0.42, 0.50, 0.62) * min(1.0, seen * 4.0) * (exp(-pow(rim / 0.007, 2.0)) * 0.34 + exp(-pow(rim / 0.03, 2.0)) * 0.05);
  // Chains: violet rings, and one gold spiral that turns and narrows by the same step.
  for (int i = 0; i < 4; i++) c += mix(cOct, cBoth, 0.35 * chain.z) * chain.y * (exp(-pow((R - ringAt(octv[i])) / 0.007, 2.0)) * 0.75 + exp(-pow((R - ringAt(octv[i])) / 0.035, 2.0)) * 0.14);
  float hi = max(max(gold.x, gold.y), max(gold.z, gold.w));
  if (chain.x > 0.002 && gold.x > 0.0) {
    float oc = (0.86 - R) / 0.70 * 4.46, a = fract((atan(p.x, p.y) / 6.2831853) - oc + 0.5) - 0.5;
    float near = abs(a) * 0.70 / 4.46, f = 2.0 * exp2(oc);
    float on = smoothstep(gold.x * 0.94, gold.x * 1.02, f) * (1.0 - smoothstep(hi * 0.98, hi * 1.07, f));
    c += mix(cPhi, cBoth, 0.35 * chain.z) * chain.x * on * (exp(-pow(near / 0.007, 2.0)) * 0.95 + exp(-pow(near / 0.035, 2.0)) * 0.18);
  }
  c += cSync * more.y * 0.10 * exp(-p.x * p.x * 180.0) * smoothstep(1.0, 0.2, R) + cFlow * more.x * 0.10 * smoothstep(1.1, 0.2, distance(p, vec2(0.0, -0.75)));
  c += cBlood * more.z * 0.12 * smoothstep(0.7, 0.0, distance(p, vec2(0.0, 0.92)));
  float shore = max(R, 0.0); c *= mix(1.0, 0.35, smoothstep(0.95, 1.7, shore));
  o = vec4(1.0 - exp(-1.45 * c) + dither(gl_FragCoord.xy), 1.0);
}`;

export const waterScene: SceneFactory = (gl, colours) => planeScene(gl, colours, FS);
