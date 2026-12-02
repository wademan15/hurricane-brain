/*
 * Vortex lab: the nested, scale-invariant vortex family.
 *
 * One field, drawn in log-polar space (rho = ln r, theta). A zoom is a shift in rho, so the same
 * mathematics draws every scale. Four nested levels, fastest rhythm innermost:
 *   level 0  atom       (beta / gamma member)
 *   level 1  whirlpool  (alpha member)
 *   level 2  hurricane  (theta member)
 *   level 3  galaxy     (delta member)
 * The eye of each vortex holds the next one. Radius stands for frequency: r = (f0 / f) ^ GAMMA,
 * so when neighbouring members sit a golden ratio apart every level is the same size step
 * (phi ^ GAMMA) and one unbroken golden spiral threads all of them.
 *
 * Nothing here has a clock. Motion comes only from `rot` and `flow`, which the caller advances
 * from a measured frequency. Same inputs, same picture.
 */
(function (root) {
  'use strict';

  var TAKES = [
    { id: 1, key: 'powers', name: 'Powers of Phi', style: 0, view: 0, line: 'Dive from galaxy to atom. Each eye holds the next world.' },
    { id: 2, key: 'mandala', name: 'Mandala', style: 0, view: 1, line: 'All four scales at once, ring inside ring.' },
    { id: 3, key: 'orbit', name: 'Orbit', style: 0, view: 2, line: 'Seen from above and to the side, like a craft passing over.' },
    { id: 4, key: 'funnel', name: 'Funnel', style: 0, view: 3, line: 'The vortex from the side. Atom at the tip, galaxy at the rim.' },
    { id: 5, key: 'thread', name: 'Gold Thread', style: 1, view: 0, line: 'Engraved gold line. Noise is wood grain, a cascade is guilloche.' },
    { id: 6, key: 'dust', name: 'Dust', style: 2, view: 0, line: 'Only points of light. They gather into arms when the cascade is real.' },
    { id: 7, key: 'sumi', name: 'Sumi', style: 3, view: 0, line: 'Ink on paper. One brush stroke per locked peak.' },
    { id: 8, key: 'plasma', name: 'Plasma', style: 4, view: 0, line: 'Soft colour, one hue per band, no hard edge anywhere.' },
    { id: 9, key: 'orbital', name: 'Orbital', style: 5, view: 0, line: 'Every scale drawn as an electron cloud, coloured by phase.' },
    { id: 10, key: 'relief', name: 'Porcelain', style: 6, view: 0, line: 'Carved white relief. Gold fills the grooves as it locks.' },
    { id: 11, key: 'moonwater', name: 'Moonwater', style: 7, view: 0, line: 'Night water at every scale. Calm is a flat sea.' },
    { id: 12, key: 'infrared', name: 'Infrared', style: 8, view: 0, line: 'Storm-satellite heat map. Structure reads as temperature.' },
    { id: 99, key: 'debug', name: 'Raw tracers', style: 9, view: 4, line: 'debug' },
  ];

  var VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

  function frag(style, view) {
    return [
      '#ifdef GL_FRAGMENT_PRECISION_HIGH',
      'precision highp float;',
      '#else',
      'precision mediump float;',
      '#endif',
      '#define STYLE ' + style,
      '#define VIEW ' + view,
      FRAG_BODY,
    ].join('\n');
  }

  var FRAG_BODY = `
#define TAU 6.28318530718
#define PI 3.14159265359
#define L 1.9248
#define LN2 0.6931472

uniform vec2 u_res;
uniform float u_unit;      // pixels per storm unit
uniform vec2 u_off;        // centre offset from the middle of the canvas, pixels
uniform sampler2D u_noise; // RGBA: periodic smooth noise with 8, 16, 32, 64 cells
uniform sampler2D u_hash;  // white noise, nearest
uniform float u_view;      // which level sits in the middle of the screen, 0..3
uniform float u_rot;       // rotation phase, radians (from the measured dominant frequency)
uniform vec2 u_flow;       // two flow phases 0..1, half a cycle apart
uniform float u_n;         // arms = locked golden ratio members
uniform float u_b;         // winding, cot(pitch)
uniform float u_coh;       // golden ratio alignment beyond chance 0..1
uniform float u_oct;       // octave alignment beyond chance 0..1
uniform float u_both;      // combined state 0..1
uniform float u_pres;      // any confirmed peak 0..1
uniform vec4 u_amp;        // per level 0..1 (member height above background)
uniform vec4 u_dev;        // per level phase break, radians (measured ratio error)
uniform sampler2D u_dye;   // simulation tracers: r arms, g rings, b unorganised
uniform vec2 u_sim;        // rho0, span of the simulation grid

float sat(float x) { return clamp(x, 0.0, 1.0); }
// Smooth step that is also defined when the edges are given high-to-low.
float ss(float a, float b, float x) { float u = clamp((x - a) / (b - a), 0.0, 1.0); return u * u * (3.0 - 2.0 * u); }
vec4 nz(vec2 uv) { return texture2D(u_noise, uv); }
vec4 hs(vec2 c) { return texture2D(u_hash, (c + 0.5) / 256.0); }
float fbm4(vec4 n) { return dot(n, vec4(0.42, 0.28, 0.18, 0.12)); }
float pick(vec4 v, float k) {
  return k < 0.5 ? v.x : (k < 1.5 ? v.y : (k < 2.5 ? v.z : v.w));
}

struct Fld {
  float k;      // level 0..3 (may be -1 inside the nucleus, 4 outside)
  float t;      // 0 at the level's eye wall, 1 at its rim
  float rho;    // log radius, 0 at the galaxy rim
  float psi;    // angle along which arms are constant
  float amp;
  float arm;    // 0..1 arm profile
  float slope;  // d arm / d psi, signed
  float dens;   // structure density 0..1 (arms when coherent, blotches when not)
  float st;     // streak noise along the arms
  float fn2;    // finer isotropic noise (rigid)
  float fil;    // fine filaments along the arms
  float blot;   // coarse isotropic turbulence
  float order;  // 0 turbulence .. 1 arms
  float turb;   // unorganised structure 0..1
  float fn;     // fine noise
  float ring;   // octave ring profile 0..1
  float bead;   // arm crossing ring 0..1
  vec2 across;  // screen direction across the arm
};

float armProfile(float psi, float n, float sharp, out float slope) {
  float c = cos(n * psi);
  float a = 0.5 + 0.5 * c;
  float v = pow(a, sharp);
  slope = -sin(n * psi) * sharp * pow(a + 0.001, sharp - 1.0) * 0.5;
  return v;
}

Fld field(float rho, float theta, vec2 rhat) {
  Fld f;
  float s = rho / L + 4.0;
  f.k = floor(s);
  f.t = fract(s);
  f.rho = rho;
  float kc = clamp(f.k, 0.0, 3.0);
  f.amp = pick(u_amp, kc) * step(0.0, f.k) * step(f.k, 3.5);

  // Phase break between levels: zero when the measured ratio is exactly golden.
  float d0 = pick(u_dev, kc);
  float d1 = pick(u_dev, max(kc - 1.0, 0.0));
  float dev = mix(d1, d0, ss(0.0, 0.16, f.t));

  float th = theta;
  float psi0 = th - u_b * rho;

  // Differential flow inside each level, as two blended phases so it never winds up.
  float om = mix(1.5, 0.45, f.t);
  float w1 = 1.0 - abs(2.0 * u_flow.x - 1.0);
  float o1 = om * (u_flow.x - 0.5) * 0.9 / TAU;
  float o2 = om * (u_flow.y - 0.5) * 0.9 / TAU;
  vec2 q = vec2(psi0 / TAU, rho / TAU);
  // Coarse streaks along the arms, then fine filaments.
  vec4 n = mix(nz(vec2(q.x + o2 + 0.37, q.y * 0.45 + 0.61)), nz(vec2(q.x + o1, q.y * 0.45 + 0.13)), w1);
  vec4 n2 = mix(nz(vec2((q.x + o2) * 3.0 + 0.11, q.y * 1.9 + 0.43)), nz(vec2((q.x + o1) * 3.0 + 0.71, q.y * 1.9 + 0.29)), w1);
  // Isotropic turbulence in plain log-polar space (no arm bias), coarse and fine.
  vec2 qt = vec2(th / TAU, rho / TAU);
  vec4 tn = mix(nz(qt + vec2(o2 + 0.5, 0.77)), nz(qt + vec2(o1, 0.21)), w1);
  vec4 tf = mix(nz((qt + vec2(o2, 0.0)) * 4.0 + 0.19), nz((qt + vec2(o1, 0.0)) * 4.0 + 0.83), w1);

  f.st = sat((fbm4(n) - 0.5) * 1.5 + 0.5);
  f.fil = sat((dot(n2, vec4(0.34, 0.30, 0.22, 0.14)) - 0.5) * 2.0 + 0.5);
  f.fn = sat((dot(tf, vec4(0.20, 0.30, 0.28, 0.22)) - 0.5) * 2.4 + 0.5);
  f.fn2 = sat((dot(nz(qt * 11.0 + 0.57), vec4(0.3, 0.3, 0.25, 0.15)) - 0.5) * 2.4 + 0.5);
  float blot = sat((fbm4(tn) - 0.5) * 1.5 + 0.5);
  f.blot = blot;

  // The simulated tracers. Everything structural comes from here.
  vec2 suv = vec2(theta / TAU, (rho - u_sim.x) / u_sim.y);
  vec4 dye = texture2D(u_dye, suv) * step(0.0, suv.y) * step(suv.y, 1.0);
  f.psi = psi0 + dev;
  f.arm = sat(dye.r);
  f.order = ss(0.02, 0.55, u_coh);
  float ragged = f.arm * 1.35 + (f.st - 0.5) * 0.35 + (f.fil - 0.5) * 0.22 + (f.fn - 0.5) * 0.30;
  float lam = ss(0.22, 0.95, ragged) * ss(0.02, 0.22, f.arm);
  float tur = sat(dye.b);
  float turb = ss(0.25, 0.85, tur * 1.3 + (blot - 0.5) * 0.5 + (f.fn - 0.5) * 0.45) * ss(0.02, 0.25, tur);
  f.turb = turb;
  f.dens = max(lam, turb * 0.8);
  f.ring = ss(0.18, 0.75, dye.g) * (0.75 + 0.5 * f.st);
  f.bead = ss(0.45, 0.9, f.arm) * ss(0.30, 0.8, dye.g) * u_both;
  // Relief from the screen-space gradient of the structure.
  vec2 gr = vec2(dFdx(f.dens), dFdy(f.dens)) * 9.0;
  f.slope = length(gr);
  f.across = gr / max(f.slope, 1e-4);
  return f;
}
// ---------------------------------------------------------------------------
// Views: screen point -> (rho, theta)
// ---------------------------------------------------------------------------
const vec3 LIGHT = vec3(-0.45, 0.62, 0.64);

float starLayer(vec2 q, float m, float dens) {
  vec2 g = q * m;
  vec2 c = floor(g);
  vec2 fr = fract(g);
  vec4 h = hs(vec2(mod(c.x, m), mod(c.y, 256.0)));
  vec2 d = fr - (0.2 + 0.6 * h.xy);
  float on = step(1.0 - dens, h.z);
  return on * exp(-dot(d, d) * mix(60.0, 260.0, h.w)) * (0.35 + 0.65 * h.w);
}

vec3 tone(vec3 c) {
  c = max(c, 0.0);
  c = c / (1.0 + c * 0.55);
  return pow(c, vec3(0.4545));
}

// ---------------------------------------------------------------------------
// Style 0: four real materials, nested.
// ---------------------------------------------------------------------------
#if STYLE == 0
vec3 shadeNest(Fld f, vec2 rhat, float theta, float pix) {
  float lit = dot(f.across, LIGHT.xy);
  float relief = f.slope * lit;
  vec3 col;
  float a = f.amp * u_pres;
  float t = f.t;
  vec3 space = vec3(0.0012, 0.0016, 0.0045);
  // One arm is never the twin of the next.
  float vary = 0.80 + 0.20 * cos(f.psi + 1.0) * f.order;
  if (f.k > 3.5) {
    float s = starLayer(vec2(theta / TAU, f.rho / TAU), 128.0, 0.07);
    col = space + vec3(0.75, 0.82, 1.0) * s * 0.35;
  } else if (f.k > 2.5) {
    // Galaxy: exponential disc, star clouds along the arms, dust on their inner edge, warm bulge.
    float env = ss(1.0, 0.45, t) * ss(0.03, 0.22, t);
    float d = f.dens * env * a * vary;
    float grain = 0.45 + 1.6 * f.fil * f.fn + 0.5 * f.fn2;
    vec2 q = vec2(theta / TAU, f.rho / TAU);
    float s = starLayer(q, 256.0, 0.05 + 0.60 * d) * 0.8 + starLayer(q + 0.37, 128.0, 0.04 + 0.45 * d)
            + starLayer(q + 0.61, 64.0, 0.02 + 0.25 * d * d) * 1.5;
    col = space;
    col += vec3(0.07, 0.09, 0.20) * exp(-t * 2.6) * env * a * (0.5 + 1.0 * f.blot);
    col += vec3(0.10, 0.20, 0.66) * d * grain * 0.50;
    col += vec3(0.42, 0.60, 1.0) * d * d * grain * 0.75;
    float knot = starLayer(q + 0.83, 64.0, 0.30 * d * d) + starLayer(q + 0.47, 128.0, 0.22 * d * d);
    col += vec3(1.0, 0.22, 0.40) * knot * 1.6;
    float dust = sat(f.slope * 1.8 + 0.1) * ss(0.38, 0.60, f.fil) * env * a;
    col *= 1.0 - 0.9 * dust;
    col += vec3(0.92, 0.95, 1.0) * s * (0.25 + 2.0 * d);
    float bulge = exp(-t * 7.0) * ss(0.0, 0.05, t);
    col += vec3(1.0, 0.70, 0.36) * bulge * (0.06 + 1.7 * a) * (0.75 + 0.5 * f.fn);
    col += vec3(1.0, 0.80, 0.50) * f.ring * env * 0.7 * a;
  } else if (f.k > 1.5) {
    // Hurricane on a planet: central dense overcast with a sharp eye, rain bands, open ocean.
    vec3 ocean = vec3(0.0030, 0.015, 0.050) * (0.7 + 0.7 * f.fn);
    float puff = (f.fn - 0.5) * 0.40 + (f.fn2 - 0.5) * 0.25 + (f.blot - 0.5) * 0.30 + (f.fil - 0.5) * 0.30;
    float nn = max(u_n, 1.0);
    float cover = f.dens * a;
    float cdo = ss(0.55, 1.0, f.arm);
    float c = ss(0.30, 0.62, cover + puff * 0.8);
    float groove = (f.fil - 0.5) * 0.30;
    float tops = 0.60 + 0.9 * relief + groove + 0.55 * (f.fn - 0.5) + 0.75 * (f.fn2 - 0.5) + 0.25 * (f.fil - 0.5) + 0.16 * cdo;
    vec3 cloud = mix(vec3(0.10, 0.16, 0.30), vec3(1.0, 0.985, 0.95), sat(tops));
    cloud = mix(cloud, vec3(0.30, 0.40, 0.56), ss(0.62, 0.30, cover + puff * 0.8) * 0.6);
    col = mix(ocean * (1.0 - 0.55 * sat(cover * 1.3)), cloud, c);
    col += vec3(1.0, 0.82, 0.5) * f.ring * 0.45 * a * (1.0 - c * 0.6);
    float limb = ss(0.84, 0.985, t);
    col = mix(col, vec3(0.04, 0.20, 0.60), limb * 0.6);
    col *= 1.0 - ss(0.972, 0.995, t);
    col += vec3(0.16, 0.45, 1.0) * exp(-pow((t - 0.988) / 0.010, 2.0)) * 0.55;
    col += space;
  } else if (f.k > 0.5) {
    // Whirlpool in the eye's open water: fine ripple lines, glints, foam, a dark throat.
    float env = ss(1.0, 0.55, t) * ss(0.0, 0.12, t);
    vec3 water = mix(vec3(0.0030, 0.015, 0.050), vec3(0.0, 0.050, 0.070), a * ss(1.0, 0.35, t));
    float nn = max(u_n, 1.0);
    float rip = sin(f.psi * nn * 6.0 + f.st * 10.0) * f.order + (f.fil - 0.5) * 2.0 * (1.0 - f.order);
    float rip2 = sin(f.psi * nn * 17.0 + f.fil * 14.0);
    float h = f.dens * vary * env * a;
    float sl = (relief * 0.9 + (rip * 0.42 + rip2 * 0.20) * lit) * env * a;
    float spec = pow(sat(0.50 + sl), 16.0);
    col = water * (0.75 + 0.6 * f.fn);
    col += vec3(0.0, 0.11, 0.14) * h * (0.7 + 0.5 * rip);
    col *= 1.0 + 0.5 * sl;
    col += vec3(0.78, 0.94, 1.0) * spec * 1.5 * env;
    float foam = ss(0.50, 0.95, h * (0.20 + 1.5 * f.fil * (0.5 + f.fn))) * ss(0.75, 0.12, t);
    col = mix(col, vec3(0.84, 0.95, 0.97), foam * 0.9);
    col += vec3(1.0, 0.82, 0.5) * f.ring * 0.4 * a;
    // The throat.
    col *= mix(1.0, ss(0.0, 0.30, t), 0.97 * a);
  } else {
    // Atom: a stippled probability cloud in shells, around a small warm nucleus.
    float rr = exp(f.rho + 4.0 * L);            // 1 at the atom's inner edge, 0 at the centre
    float inside = step(-0.5, f.k);
    float tt = inside * t;
    float nodes = 2.0;
    float radial = pow(abs(sin(PI * tt * nodes)), 1.2) * mix(1.0, 0.55, tt);
    float sgn = sin(PI * tt * nodes) >= 0.0 ? 0.0 : PI;
    float nn = max(floor(u_n + 0.5), 1.0);
    float lob = 0.5 + 0.5 * cos(nn * (f.psi + u_b * 0.72 * f.rho) + sgn);
    float lobes = mix(0.45, pow(lob, 1.5), f.order);
    float p = radial * lobes * a * inside;
    vec4 h1 = hs(gl_FragCoord.xy);
    vec4 h2 = hs(floor(gl_FragCoord.xy * 0.5) + 37.0);
    float dots = step(1.0 - p * 0.50, h1.x) * 0.9 + step(1.0 - p * p * 0.30, h2.y) * 0.7;
    vec3 c1 = vec3(0.40, 0.20, 1.0), c2 = vec3(0.16, 0.78, 1.0);
    vec3 cc = mix(c1, c2, sgn > 1.0 ? 1.0 : 0.0);
    cc = mix(vec3(0.5, 0.6, 1.0), cc, f.order);
    col = vec3(0.0, 0.002, 0.006);
    col += cc * p * 0.50 + cc * dots * 0.8 + vec3(0.9, 0.95, 1.0) * p * p * 0.6;
    col += vec3(1.0, 0.82, 0.5) * f.ring * radial * 0.5 * a;
    float na = u_pres * pick(u_amp, 0.0);
    col += vec3(1.0, 0.66, 0.30) * (exp(-pow(rr / 0.30, 2.0)) * 3.5 + exp(-rr * 2.2) * 0.35) * na;
    col += vec3(1.0, 0.95, 0.85) * exp(-pow(rr / 0.10, 2.0)) * 4.0 * na;
  }
  col += vec3(1.0, 0.80, 0.42) * f.bead * 2.6 * a;
  // Calm water when nothing is confirmed.
  vec3 calm = vec3(0.0030, 0.012, 0.034) * (0.8 + 0.5 * nz(vec2(theta / TAU, f.rho / TAU * 0.6)).g);
  return mix(calm, col, ss(0.0, 1.0, u_pres));
}
#endif

// ---------------------------------------------------------------------------
// Styles 1..8: one material at every scale.
// ---------------------------------------------------------------------------
vec3 bandHue(float k) {
  if (k < 0.5) return vec3(1.0, 0.78, 0.36);
  if (k < 1.5) return vec3(0.16, 0.86, 0.80);
  if (k < 2.5) return vec3(0.66, 0.36, 1.0);
  return vec3(0.22, 0.34, 1.0);
}

vec3 shadeStyle(Fld f, vec2 rhat, float theta, float pix) {
  float a = f.amp * u_pres;
  float t = f.t;
  float env = ss(0.0, 0.10, t) * ss(1.0, 0.86, t);
  float lit = dot(f.across, LIGHT.xy);
  vec3 col = vec3(0.0);
  float inside = step(-0.5, f.k) * step(f.k, 3.5);
#if STYLE == 1
  // Gold Thread: fine engraved lines of constant psi. Line count doubles each level inward.
  vec3 ink = vec3(0.020, 0.022, 0.034);
  float lines = 24.0;
  float u = f.psi / TAU * lines * max(u_n, 1.0);
  float w = fwidth(u) * 1.2 + 0.02;
  float ln = 1.0 - ss(0.0, w + 0.10, abs(fract(u) - 0.5) * 2.0 - 0.0);
  ln = ss(0.0, 1.0, 1.0 - abs(fract(u) - 0.5) * 2.0 / (0.16 + w));
  float weight = mix(0.18, 1.0, f.arm) * a;
  vec3 gold = mix(vec3(0.55, 0.50, 0.44), vec3(1.0, 0.80, 0.42), ss(0.0, 0.7, u_coh));
  col = ink + gold * sat(ln) * weight * (0.35 + 0.9 * env);
  float rw = fwidth(f.rho / LN2) * 1.5;
  col += vec3(1.0, 0.90, 0.70) * f.ring * a * 0.9;
  col += vec3(1.0, 0.92, 0.75) * exp(-pow((t - 0.02) / 0.02, 2.0)) * a * 0.5 * inside;
  col = mix(ink, col, inside * 0.999 + 0.001);
  col += vec3(1.0, 0.86, 0.55) * f.bead * 2.5 * a;
  vec3 calm = ink;
#elif STYLE == 2
  // Dust: points only.
  vec3 sky = vec3(0.012, 0.012, 0.020);
  vec2 q = vec2(theta / TAU, f.rho / TAU);
  float d = f.dens * env * a;
  float base = 0.05 * a * inside;
  float s = starLayer(q, 256.0, base + 0.75 * d) * 0.8
          + starLayer(q + 0.31, 128.0, base + 0.60 * d)
          + starLayer(q + 0.57, 64.0, 0.02 * a + 0.35 * d * d) * 1.6;
  vec3 tint = mix(vec3(0.80, 0.86, 1.0), vec3(1.0, 0.84, 0.55), ss(0.3, 0.9, u_coh) * f.arm);
  col = sky + tint * s * 1.7 + tint * d * d * 0.10;
  col += vec3(1.0, 0.86, 0.6) * f.ring * a * 0.35 * (0.5 + s * 3.0);
  col += vec3(1.0, 0.86, 0.55) * f.bead * 2.5 * a;
  vec3 calm = sky;
#elif STYLE == 3
  // Sumi: ink on warm paper.
  vec4 g = nz(gl_FragCoord.xy / 190.0);
  vec3 paper = vec3(0.945, 0.925, 0.885) * (0.965 + 0.05 * g.a + 0.03 * g.b);
  float d = f.dens * env * a;
  float edge = d * (0.55 + 0.9 * f.st) + 0.10 * (f.fn - 0.5);
  float wash = ss(0.18, 0.85, edge);
  float core = ss(0.48, 0.70, edge);
  float dry = ss(0.35, 0.55, nz(vec2(f.psi / TAU * 8.0, f.rho / TAU * 0.6)).a);
  vec3 inkc = vec3(0.070, 0.075, 0.095);
  col = mix(paper, mix(paper, inkc, 0.42), wash * 0.9);
  col = mix(col, inkc, core * mix(0.55, 0.96, dry));
  float enso = f.ring * a * (0.5 + 0.5 * dry);
  col = mix(col, inkc, sat(enso) * 0.8);
  col = mix(col, vec3(0.76, 0.52, 0.16), sat(f.bead * 3.0 * a));
  col = mix(paper, col, inside);
  vec3 calm = paper;
#elif STYLE == 4
  // Plasma: soft colour, one hue per band.
  vec3 night = vec3(0.016, 0.014, 0.034);
  float soft = mix(0.5 + 0.25 * (f.st - 0.5), 0.5 + 0.5 * cos(max(u_n, 1.0) * f.psi), ss(0.0, 0.6, u_coh));
  soft = mix(ss(0.35, 0.75, f.fn + 0.1) * 0.7, soft, ss(0.0, 0.5, u_coh));
  float tb = ss(0.80, 1.0, t);
  vec3 hue = mix(bandHue(clamp(f.k, 0.0, 3.0)), bandHue(clamp(f.k + 1.0, 0.0, 3.0)), tb * 0.5);
  float a2 = mix(a, pick(u_amp, clamp(f.k + 1.0, 0.0, 3.0)) * u_pres, tb * 0.5);
  float glow = soft * a2 * inside;
  col = night + hue * glow * (0.55 + 0.5 * sin(PI * t)) + hue * hue * glow * glow * 0.6;
  col += vec3(1.0, 0.90, 0.75) * f.ring * a * 0.35;
  col += vec3(1.0, 0.9, 0.7) * f.bead * 1.6 * a;
  vec3 calm = night;
#elif STYLE == 5
  // Orbital: stippled electron cloud, coloured by the sign of the wave.
  vec3 black = vec3(0.010, 0.010, 0.018);
  float nn = max(floor(u_n + 0.5), 1.0);
  float wave = cos(nn * 0.5 * f.psi + 0.0);
  float ord = ss(0.02, 0.5, u_coh);
  float ang = mix(0.45 + 0.5 * (f.st - 0.5), wave * wave, ord);
  float rad = pow(sin(PI * t), 1.2) * (0.55 + 0.45 * cos(TAU * t * 1.0 + PI));
  rad = pow(sin(PI * t), 1.1);
  float p = ang * rad * a * inside;
  vec4 h = hs(floor(gl_FragCoord.xy / 1.0));
  vec4 h2 = hs(floor(gl_FragCoord.xy / 2.0) + 91.0);
  float dots = step(1.0 - p * 0.62, h.x) + step(1.0 - p * p * 0.45, h2.y) * 0.8;
  vec3 pos = vec3(0.30, 0.82, 1.0), neg = vec3(1.0, 0.42, 0.62);
  vec3 ph = mix(mix(vec3(0.72, 0.76, 0.9), pos, ord), mix(vec3(0.72, 0.76, 0.9), neg, ord), step(wave, 0.0));
  col = black + ph * dots * 0.9 + ph * p * p * 0.35;
  col += vec3(1.0, 0.88, 0.6) * f.ring * a * 0.5;
  col += vec3(1.0, 0.88, 0.6) * f.bead * 2.0 * a;
  vec3 calm = black;
#elif STYLE == 6
  // Porcelain: carved relief under one light, gold in the grooves.
  float d = f.dens * env * a;
  float hgt = d + f.ring * a * 0.8;
  float sl = f.slope * env * a * lit * 1.5 + (f.st - 0.5) * 0.10 * a;
  float ringSl = -sin(TAU * f.rho / LN2) * u_oct * a * dot(rhat, LIGHT.xy) * 0.6;
  float sh = 0.80 + 0.55 * sl + ringSl * 0.4 - 0.16 * (1.0 - hgt) * a;
  vec3 clay = vec3(0.940, 0.925, 0.900);
  col = clay * sat(sh) + vec3(0.02, 0.03, 0.05) * (1.0 - sat(sh));
  float groove = ss(0.30, 0.04, f.arm) * env * a * ss(0.35, 0.9, u_coh);
  vec3 gilt = vec3(0.80, 0.60, 0.24) * (0.75 + 0.6 * f.st + 0.5 * pow(sat(0.5 + lit * 0.5), 6.0));
  col = mix(col, gilt, groove * 0.92);
  col = mix(col, vec3(0.95, 0.78, 0.36), sat(f.bead * 3.0 * a));
  float lip = exp(-pow((t - 0.015) / 0.02, 2.0)) * a * inside;
  col *= 1.0 - 0.25 * lip;
  col = mix(clay * 0.80, col, inside * 0.9 + 0.1);
  vec3 calm = clay * 0.80;
#elif STYLE == 7
  // Moonwater: a night sea at every scale.
  float d = f.dens * env * a;
  float sl = f.slope * env * a * 1.4 + (f.fn - 0.5) * 0.5 * (0.25 + a * 0.4);
  vec2 nrm = f.across * sl + rhat * (-sin(TAU * f.rho / LN2) * u_oct * a * 0.7);
  vec3 N = normalize(vec3(-nrm * 0.9, 1.0));
  vec3 H = normalize(LIGHT + vec3(0.0, 0.0, 1.0));
  float spec = pow(sat(dot(N, H)), 90.0);
  float sheen = pow(sat(dot(N, H)), 9.0);
  float fres = pow(1.0 - sat(N.z), 2.0);
  vec3 deep = mix(vec3(0.004, 0.016, 0.030), vec3(0.012, 0.050, 0.085), ss(0.0, 0.5, t));
  col = deep + vec3(0.02, 0.15, 0.19) * d * 0.8;
  col += vec3(0.30, 0.42, 0.60) * fres * 1.5 + vec3(0.36, 0.46, 0.62) * sheen * 0.35;
  vec3 glint = mix(vec3(0.92, 0.96, 1.0), vec3(1.0, 0.86, 0.58), ss(0.3, 0.9, u_coh));
  col += glint * spec * 1.6;
  float foam = ss(0.80, 1.0, d * (0.6 + 0.7 * f.st));
  col = mix(col, vec3(0.86, 0.93, 0.96), foam * 0.7);
  col *= mix(1.0, ss(0.0, 0.14, t) * 0.8 + 0.2, a);
  col += vec3(1.0, 0.86, 0.55) * f.bead * 2.4 * a;
  col = mix(deep * 0.9, col, inside * 0.9 + 0.1);
  N = normalize(vec3((f.fn - 0.5) * 0.2 * rhat, 1.0));
  vec3 calm = vec3(0.008, 0.034, 0.060) + vec3(0.36, 0.46, 0.62) * pow(sat(dot(N, H)), 9.0) * 0.3;
#elif STYLE == 9
  col = texture2D(u_dye, vec2(theta / TAU, (f.rho - u_sim.x) / u_sim.y)).rgb;
  vec3 calm = vec3(0.0);
#else
  // Infrared: enhanced satellite palette, stepped.
  float d = f.dens * env * a + f.ring * a * 0.6;
  d = sat(d * (0.7 + 0.5 * f.st) + exp(-pow((t - 0.10) / 0.06, 2.0)) * a * 0.5 * (0.4 + 0.6 * u_coh));
  float q = floor(d * 9.0 + 0.5 * f.fn) / 9.0;
  q = mix(d, q, 0.75);
  vec3 c0 = vec3(0.020, 0.020, 0.050), c1 = vec3(0.16, 0.08, 0.42), c2 = vec3(0.74, 0.12, 0.44);
  vec3 c3 = vec3(1.0, 0.52, 0.16), c4 = vec3(1.0, 0.95, 0.80);
  col = mix(c0, c1, ss(0.0, 0.25, q));
  col = mix(col, c2, ss(0.25, 0.5, q));
  col = mix(col, c3, ss(0.5, 0.75, q));
  col = mix(col, c4, ss(0.75, 1.0, q));
  col = mix(c0, col, inside);
  col += vec3(1.0, 1.0, 0.9) * f.bead * 2.0 * a;
  vec3 calm = c0;
#endif
  return mix(calm, col, u_pres);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res - u_off) / u_unit;
  float rho, theta;
  vec2 rhat;
  float fade = 1.0;
  vec3 over = vec3(0.0);
  float back = 0.0;
#if VIEW == 0
  float r = length(p);
  rhat = p / max(r, 1e-5);
  theta = atan(p.y, p.x);
  rho = log(max(r, 1e-5)) + (u_view - 3.0) * L - 0.06;
#elif VIEW == 1
  // Mandala: every level gets the same width on screen.
  float r = length(p);
  rhat = p / max(r, 1e-5);
  theta = atan(p.y, p.x);
  rho = (pow(r / 1.02, 0.85) - 1.0) * 4.0 * L;
#elif VIEW == 2
  // Orbit: the plane seen from 58 degrees, with perspective.
  float py = p.y + 0.10;
  float w = 1.0 - py * 0.42;
  vec2 g = vec2(p.x / w, py / (0.56 * w)) * 0.92;
  fade = ss(0.02, 0.25, w);
  float r = length(g);
  rhat = g / max(r, 1e-5);
  theta = atan(g.y, g.x);
  rho = log(max(r, 1e-5)) + (u_view - 3.0) * L - 0.06;
#elif VIEW == 4
  vec2 uvd = gl_FragCoord.xy / u_res;
  theta = uvd.x * TAU; rho = u_sim.x + uvd.y * u_sim.y; rhat = vec2(1.0, 0.0);
#else
  // Funnel: side view. Height is log radius, width is the radius itself.
  float span = 4.3 * L;
  float y = (p.y + 1.55) / 3.1;            // 0 bottom .. 1 top (portrait); clamps on wide screens
  rho = (y - 1.0) * span + 0.10 * L;
  float wdt = 0.10 + 0.86 * exp(rho * 0.36);
  float x = p.x / wdt;
  float ins = step(abs(x), 1.0);
  float ax = clamp(x, -1.0, 1.0);
  float th = asin(ax);
  theta = th + PI * 0.5;
  rhat = vec2(cos(theta), sin(theta));
  fade = ins;
  back = sqrt(max(0.0, 1.0 - ax * ax));
#endif
  float pix = 1.0 / u_unit;
  Fld f = field(rho, theta, rhat);
#if STYLE == 0
  vec3 col = shadeNest(f, rhat, theta, pix);
#else
  vec3 col = shadeStyle(f, rhat, theta, pix);
#endif
#if VIEW == 2
  vec3 sp = vec3(0.008, 0.010, 0.022);
  col = mix(sp, col, fade);
#elif VIEW == 3
  // Far wall of the funnel, seen through the near wall; rim light at the edges.
  Fld fb = field(rho, PI * 1.5 - (theta - PI * 0.5) , vec2(-rhat.x, rhat.y));
  vec3 colB = shadeNest(fb, vec2(-rhat.x, rhat.y), PI * 1.5 - (theta - PI * 0.5), pix);
  vec3 sp = vec3(0.008, 0.010, 0.022);
  float lum = dot(col, vec3(0.3, 0.5, 0.2));
  vec3 tube = col * (0.35 + 0.65 * back) + colB * 0.35 * (1.0 - sat(lum * 1.5));
  tube += vec3(0.5, 0.7, 1.0) * pow(1.0 - back, 3.0) * 0.10 * u_pres;
  col = mix(sp, tube, fade);
#endif
  col = tone(col);
  col += (hs(gl_FragCoord.xy).x - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

  // ---------------------------------------------------------------------------
  // Deterministic textures
  // ---------------------------------------------------------------------------
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function noiseTexture() {
    var S = 256, data = new Uint8Array(S * S * 4);
    var cells = [8, 16, 32, 64];
    for (var ch = 0; ch < 4; ch++) {
      var n = cells[ch], r = rng(1618 + ch * 7919), grid = new Float32Array(n * n);
      for (var i = 0; i < n * n; i++) grid[i] = r();
      var step = S / n;
      for (var y = 0; y < S; y++) {
        var gy = y / step, y0 = Math.floor(gy), fy = gy - y0;
        fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
        var ya = (y0 % n) * n, yb = ((y0 + 1) % n) * n;
        for (var x = 0; x < S; x++) {
          var gx = x / step, x0 = Math.floor(gx), fx = gx - x0;
          fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
          var xa = x0 % n, xb = (x0 + 1) % n;
          var v = (grid[ya + xa] * (1 - fx) + grid[ya + xb] * fx) * (1 - fy) + (grid[yb + xa] * (1 - fx) + grid[yb + xb] * fx) * fy;
          data[(y * S + x) * 4 + ch] = Math.round(v * 255);
        }
      }
    }
    return data;
  }

  function hashTexture() {
    var S = 256, data = new Uint8Array(S * S * 4), r = rng(2718);
    for (var i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
    return data;
  }

  // ---------------------------------------------------------------------------
  // The fluid simulation
  //
  // Incompressible 2D Navier-Stokes on the log-polar cylinder (theta, rho = ln r), in local time:
  // the Navier-Stokes scaling symmetry (x -> kx, t -> k^2 t, u -> u/k) made explicit, so every
  // scale runs on its own clock and the grid has the same resolution at every scale.
  //   velocity      u = U(rho) + u'    U: mean spiral-sink flow from the drive, u': simulated
  //   step          semi-Lagrangian advection, stirring forces, drag, pressure projection
  //   tracers       r arms (one source per locked member), g rings (octave pulses), b unorganised
  // No clock of its own: `step(drive, dt)` is the only thing that moves it, and with a zero drive
  // the drag brings the fluid to rest.
  // ---------------------------------------------------------------------------
  var LVL = 1.9248;                 // level spacing in rho for a golden cascade, ln(phi^4)
  var SIM_W = 256, SIM_H = 320;
  var SPAN = SIM_H * 2 * Math.PI / SIM_W;
  var RHO0 = -4 * LVL - (SPAN - 4 * LVL) * 0.5;
  var MAX_SRC = 5;

  var SIM_HEAD = [
    'precision highp float;',
    '#define TAU 6.28318530718',
    '#define PI 3.14159265359',
    '#define L ' + LVL.toFixed(5),
    '#define SPAN ' + SPAN.toFixed(6),
    '#define RHO0 ' + RHO0.toFixed(6),
    '#define H ' + (2 * Math.PI / SIM_W).toFixed(8),
    '#define MAX_SRC ' + MAX_SRC,
    'varying vec2 v_uv;',
    'uniform vec2 u_px;',
    'uniform float u_dt;',
    'uniform vec4 u_gam;    // circulation per level, rad/s in local time',
    'uniform vec4 u_tanp;   // tan(pitch) per level = ln(measured ratio) / (pi/2)',
    'uniform vec4 u_heat;   // inflow gain per level (heat source)',
    'uniform float u_gc;    // inertial-stability scale for the eye',
    'float pick(vec4 v, float k) { return k < 0.5 ? v.x : (k < 1.5 ? v.y : (k < 2.5 ? v.z : v.w)); }',
    'float ss(float a, float b, float x) { float u = clamp((x - a) / (b - a), 0.0, 1.0); return u * u * (3.0 - 2.0 * u); }',
    'float wrapA(float a) { return a - TAU * floor((a + PI) / TAU); }',
    '// Mean flow (dtheta/dt, drho/dt) and the inflow factor E (1 open, 0 blocked by rotation).',
    'vec3 meanFlow(float rho) {',
    '  float s = rho / L + 4.0;',
    '  float k = floor(s), t = fract(s);',
    '  float inl = step(0.0, k) * step(k, 3.5);',
    '  float kc = clamp(k, 0.0, 3.0);',
    '  float g = pick(u_gam, kc) * inl;',
    '  float sh = 0.55 + 0.9 * (1.0 - t);                 // faster toward the centre: shear',
    '  float x2 = exp(2.0 * L * (1.0 - t) * 0.5);          // inertial stability grows inward',
    '  float q = g * x2 / u_gc;',
    '  float E = 1.0 / (1.0 + q * q * q * q);',
    '  float rim = ss(1.0, 0.93, t);',
    '  float core = ss(0.0, 0.05, t);',
    '  return vec3(g * sh * core, -g * sh * pick(u_tanp, kc) * pick(u_heat, kc) * E * rim * core, E);',
    '}',
  ].join('\n');

  var SIM_VERT = 'attribute vec2 a;varying vec2 v_uv;void main(){v_uv=a*0.5+0.5;gl_Position=vec4(a,0.,1.);}';

  var SIM_ADVECT = SIM_HEAD + `
uniform sampler2D u_vel;
uniform float u_stir[16];   // signed slow drive per electrode per level
uniform vec4 u_stirAng;     // electrode angles
uniform float u_drag;
uniform float u_visc;
void main() {
  float rho = RHO0 + v_uv.y * SPAN;
  float theta = v_uv.x * TAU;
  vec2 up = texture2D(u_vel, v_uv).xy;
  vec2 U = meanFlow(rho).xy + up;
  vec2 back = v_uv - u_dt * U / vec2(TAU, SPAN);
  vec2 v = texture2D(u_vel, back).xy;
  // Viscosity.
  vec2 lap = texture2D(u_vel, v_uv + vec2(u_px.x, 0.0)).xy + texture2D(u_vel, v_uv - vec2(u_px.x, 0.0)).xy
           + texture2D(u_vel, v_uv + vec2(0.0, u_px.y)).xy + texture2D(u_vel, v_uv - vec2(0.0, u_px.y)).xy - 4.0 * up;
  v += u_visc * u_dt * lap / (H * H);
  // Four electrodes stir each level.
  for (int i = 0; i < 16; i++) {
    float k = floor(float(i) / 4.0);
    float e = float(i) - 4.0 * k;
    float ang = pick(u_stirAng, e);
    vec2 d = vec2(wrapA(theta - ang), rho - ((k - 4.0 + 0.55) * L));
    float sg = 0.34;
    float g = exp(-dot(d, d) / (sg * sg));
    v += u_dt * u_stir[i] * vec2(-d.y, d.x) / sg * g;
  }
  v *= 1.0 - u_drag * u_dt;
  v *= ss(0.0, 0.03, v_uv.y) * ss(1.0, 0.97, v_uv.y);
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;

  var SIM_DIV = SIM_HEAD + `
uniform sampler2D u_vel;
void main() {
  float l = texture2D(u_vel, v_uv - vec2(u_px.x, 0.0)).x, r = texture2D(u_vel, v_uv + vec2(u_px.x, 0.0)).x;
  float b = texture2D(u_vel, v_uv - vec2(0.0, u_px.y)).y, t = texture2D(u_vel, v_uv + vec2(0.0, u_px.y)).y;
  gl_FragColor = vec4((r - l + t - b) / (2.0 * H), 0.0, 0.0, 1.0);
}`;

  var SIM_JACOBI = SIM_HEAD + `
uniform sampler2D u_p;
uniform sampler2D u_div;
void main() {
  float l = texture2D(u_p, v_uv - vec2(u_px.x, 0.0)).x, r = texture2D(u_p, v_uv + vec2(u_px.x, 0.0)).x;
  float b = texture2D(u_p, v_uv - vec2(0.0, u_px.y)).x, t = texture2D(u_p, v_uv + vec2(0.0, u_px.y)).x;
  gl_FragColor = vec4((l + r + b + t - H * H * texture2D(u_div, v_uv).x) * 0.25, 0.0, 0.0, 1.0);
}`;

  var SIM_GRAD = SIM_HEAD + `
uniform sampler2D u_vel;
uniform sampler2D u_p;
void main() {
  float l = texture2D(u_p, v_uv - vec2(u_px.x, 0.0)).x, r = texture2D(u_p, v_uv + vec2(u_px.x, 0.0)).x;
  float b = texture2D(u_p, v_uv - vec2(0.0, u_px.y)).x, t = texture2D(u_p, v_uv + vec2(0.0, u_px.y)).x;
  vec2 v = texture2D(u_vel, v_uv).xy - vec2(r - l, t - b) / (2.0 * H);
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;

  var SIM_DYE = SIM_HEAD + `
uniform sampler2D u_vel;
uniform sampler2D u_dye;
uniform float u_srcN;            // locked members = arms
uniform float u_src[MAX_SRC];    // member height 0..1
uniform vec4 u_amp;              // which levels are lit
uniform vec4 u_dev;              // phase break per level
uniform vec4 u_oct;              // octave ring source per level (already pulsed)
uniform float u_stirA[16];       // unsigned residual drive per electrode per level
uniform vec4 u_stirAng;
uniform float u_beat;            // heartbeat pulse 0..1
void main() {
  float rho = RHO0 + v_uv.y * SPAN;
  float theta = v_uv.x * TAU;
  vec3 mf = meanFlow(rho);
  vec2 U = mf.xy + texture2D(u_vel, v_uv).xy;
  vec2 back = v_uv - u_dt * U / vec2(TAU, SPAN);
  vec4 c = texture2D(u_dye, back);
  float s = rho / L + 4.0;
  float k = floor(s), t = fract(s);
  float inl = step(0.0, k) * step(k, 3.5);
  float kc = clamp(k, 0.0, 3.0);
  // Decay: slow everywhere, fast where rotation blocks the inflow (the clear eye).
  float E = mf.z;
  vec3 decay = vec3(0.035, 0.05, 0.16) + vec3(1.6, 0.5, 1.2) * (1.0 - E) * inl * ss(0.0, 0.04, pick(u_gam, kc));
  c.rgb *= max(vec3(0.0), 1.0 - decay * u_dt);
  // Arm sources at the rim: one per locked member, at even angles, shifted by the level's phase break.
  float rim = exp(-pow((t - 0.90) / 0.035, 2.0)) * inl * pick(u_amp, kc);
  float src = 0.0;
  float n = max(u_srcN, 1.0);
  float sig = 0.20 * TAU / n;
  for (int j = 0; j < MAX_SRC; j++) {
    float fj = float(j);
    if (fj >= u_srcN) break;
    float d = wrapA(theta - fj * TAU / n - pick(u_dev, kc) - kc * 0.9);
    src += u_src[j] * exp(-d * d / (sig * sig));
  }
  c.r += u_dt * 2.6 * rim * src;
  c.g += u_dt * 9.0 * exp(-pow((t - 0.90) / 0.02, 2.0)) * inl * pick(u_amp, kc) * pick(u_oct, kc);
  // Unorganised tracer where the electrodes stir.
  float un = 0.0;
  for (int i = 0; i < 16; i++) {
    float kk = floor(float(i) / 4.0);
    float e = float(i) - 4.0 * kk;
    vec2 d = vec2(wrapA(theta - pick(u_stirAng, e)), rho - ((kk - 4.0 + 0.55) * L));
    un += u_stirA[i] * exp(-dot(d, d) / (0.42 * 0.42));
  }
  c.b += u_dt * 0.30 * un;
  c.rgb = min(c.rgb, vec3(1.6));
  c.rgb *= ss(0.0, 0.02, v_uv.y) * ss(1.0, 0.98, v_uv.y);
  gl_FragColor = vec4(c.rgb, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Sample drive for the gallery. The app builds the same structure from engine frames.
  // ---------------------------------------------------------------------------
  var PHI = (1 + Math.sqrt(5)) / 2;
  var DEV = [0.9, -1.3, 0.7, -0.5];
  var ORDER = [1, 2, 0, 3];          // members lock from the alpha peak outward
  var STIR_ANG = [3.60, 2.25, 0.89, -0.46]; // TP9, AF7, AF8, TP10 seen from above, front up

  /**
   *   rungs   locked cascade members, 0..4
   *   phi     golden ratio alignment beyond chance, 0..1
   *   oct     octave alignment beyond chance, 0..1
   *   noise   unorganised activity, 0..1 (defaults to what the alignment leaves over)
   *   heat    heart coherence as the heat source, 0..1
   *   time    seconds, for the slow sample fluctuations only
   */
  function sampleDrive(p, time) {
    var rungs = Math.max(0, Math.min(4, p.rungs));
    var coh = rungs >= 2 ? p.phi : 0;
    var amp = [0, 0, 0, 0];
    for (var i = 0; i < 4; i++) amp[ORDER[i]] = Math.max(0, Math.min(1, rungs - i));
    var ratio = PHI * (1 + 0.16 * (1 - coh));
    var tanp = Math.log(ratio) / (Math.PI / 2);
    var noise = p.noise != null ? p.noise : Math.pow(1 - coh * Math.min(1, rungs / 3), 1.5);
    var heat = p.heat != null ? p.heat : 0.75;
    var stir = [], stirA = [];
    for (var j = 0; j < 16; j++) {
      // Slow signed sample fluctuation per electrode per level (three fixed sines).
      var a = j * 1.7 + 0.3;
      var v = Math.sin(time * (0.21 + 0.031 * j) + a) + 0.7 * Math.sin(time * (0.47 + 0.017 * j) + 2.1 * a) + 0.5 * Math.sin(time * (0.83 - 0.011 * j) + 3.3 * a);
      stir.push(noise * 0.95 * v);
      stirA.push(noise * (0.55 + 0.25 * Math.abs(v)));
    }
    var pulse = (time / 6.0) % 1;      // one ring pulse every 6 s of sample time
    var octSrc = p.oct * (pulse < 0.10 ? 1 : 0);
    var src = [];
    for (var m = 0; m < MAX_SRC; m++) src.push(m < rungs ? (0.8 + 0.2 * Math.cos(m * 2.4)) * (0.72 + 0.28 * Math.sin(time * 0.9 + m * 1.9)) : 0);
    return {
      gam: amp.map(function (x) { return x * (0.16 + 0.42 * coh); }),
      tanp: [tanp, tanp, tanp, tanp],
      heat: [heat, heat, heat, heat].map(function (h) { return 0.5 + 0.7 * h; }),
      amp: amp,
      dev: DEV.map(function (d) { return d * (1 - coh); }),
      srcN: rungs >= 2 ? Math.floor(rungs) : (rungs >= 1 ? 1 : 0), src: src,
      oct: amp.map(function (x) { return Math.max(x, rungs > 0 ? 0 : 0) * octSrc; }),
      stir: stir, stirA: stirA,
      coh: coh, octv: p.oct, both: Math.min(coh, p.oct) > 0.5 ? Math.min(coh, p.oct) : 0,
      pres: 1, b: 1 / tanp, n: rungs,
    };
  }

  // ---------------------------------------------------------------------------
  // GL
  // ---------------------------------------------------------------------------
  function create(canvas, take) {
    var gl = canvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL is not available');
    gl.getExtension('OES_standard_derivatives');
    var hf = gl.getExtension('OES_texture_half_float');
    gl.getExtension('OES_texture_half_float_linear');
    gl.getExtension('EXT_color_buffer_half_float');
    var ft = gl.getExtension('OES_texture_float');
    gl.getExtension('OES_texture_float_linear');
    gl.getExtension('WEBGL_color_buffer_float');

    function sh(type, src) {
      var o = gl.createShader(type);
      gl.shaderSource(o, src);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o) + '\n' + src.split('\n').slice(0, 0).join('\n'));
      return o;
    }
    function program(vs, fs, names) {
      var p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      var U = {};
      names.forEach(function (k) { U[k] = gl.getUniformLocation(p, 'u_' + k); });
      return { p: p, U: U };
    }
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    function tex8(unit, data, filter) {
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      return t;
    }
    tex8(0, noiseTexture(), gl.LINEAR);
    tex8(1, hashTexture(), gl.NEAREST);

    // Float targets for the simulation: half float first, then float.
    var simType = null;
    function target(type) {
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SIM_W, SIM_H, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return ok ? { t: t, fb: fb } : null;
    }
    var types = [];
    if (hf) types.push(hf.HALF_FLOAT_OES);
    if (ft) types.push(gl.FLOAT);
    for (var ti = 0; ti < types.length && simType === null; ti++) if (target(types[ti])) simType = types[ti];
    if (simType === null) throw new Error('This device cannot render to float textures');
    function pair() { return [target(simType), target(simType)]; }
    var vel = pair(), prs = pair(), dye = pair(), div = target(simType);

    var mfU = ['px', 'dt', 'gam', 'tanp', 'heat', 'gc'];
    var P = {
      adv: program(SIM_VERT, SIM_ADVECT, mfU.concat(['vel', 'stir', 'stirAng', 'drag', 'visc'])),
      div: program(SIM_VERT, SIM_DIV, mfU.concat(['vel'])),
      jac: program(SIM_VERT, SIM_JACOBI, mfU.concat(['p', 'div'])),
      grd: program(SIM_VERT, SIM_GRAD, mfU.concat(['vel', 'p'])),
      dye: program(SIM_VERT, SIM_DYE, mfU.concat(['vel', 'dye', 'srcN', 'src', 'amp', 'dev', 'oct', 'stirA', 'stirAng', 'beat'])),
    };
    var outs = {};
    function outFor(tk) {
      if (!outs[tk.id]) {
        outs[tk.id] = program(VERT, '#extension GL_OES_standard_derivatives : enable\n' + frag(tk.style, tk.view),
          ['res', 'unit', 'off', 'noise', 'hash', 'view', 'rot', 'flow', 'n', 'b', 'coh', 'oct', 'both', 'pres', 'amp', 'dev', 'dye', 'sim']);
      }
      return outs[tk.id];
    }
    P.out = outFor(take);

    function bind(unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.t); }
    function common(pr, d, dt) {
      gl.useProgram(pr.p);
      gl.uniform2f(pr.U.px, 1 / SIM_W, 1 / SIM_H);
      gl.uniform1f(pr.U.dt, dt);
      gl.uniform4fv(pr.U.gam, d.gam);
      gl.uniform4fv(pr.U.tanp, d.tanp);
      gl.uniform4fv(pr.U.heat, d.heat);
      gl.uniform1f(pr.U.gc, 3.0);
    }
    function pass(to) { gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, SIM_W, SIM_H); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    var flow = 0, last = null;

    return {
      take: take,
      /** Change the skin. The fluid state is kept. */
      setTake: function (tk) { this.take = tk; P.out = outFor(tk); },
      simType: simType === gl.FLOAT ? 'float' : 'half float',
      unit: function () { return (this.radius || Math.min(canvas.width, canvas.height) * 0.5) * 0.94; },
      /** Advance the fluid by one fixed step under drive `d`. */
      step: function (d, dt) {
        last = d;
        common(P.adv, d, dt);
        bind(2, vel[0]); gl.uniform1i(P.adv.U.vel, 2);
        gl.uniform1fv(P.adv.U.stir, d.stir);
        gl.uniform4fv(P.adv.U.stirAng, STIR_ANG);
        gl.uniform1f(P.adv.U.drag, 0.10);
        gl.uniform1f(P.adv.U.visc, 0.0004);
        pass(vel[1]);
        common(P.div, d, dt); bind(2, vel[1]); gl.uniform1i(P.div.U.vel, 2); pass(div);
        common(P.jac, d, dt); bind(3, div); gl.uniform1i(P.jac.U.div, 3); gl.uniform1i(P.jac.U.p, 2);
        for (var i = 0; i < 20; i++) { bind(2, prs[0]); pass(prs[1]); prs.reverse(); }
        common(P.grd, d, dt); bind(2, vel[1]); gl.uniform1i(P.grd.U.vel, 2); bind(3, prs[0]); gl.uniform1i(P.grd.U.p, 3);
        pass(vel[0]);
        common(P.dye, d, dt);
        bind(2, vel[0]); gl.uniform1i(P.dye.U.vel, 2); bind(3, dye[0]); gl.uniform1i(P.dye.U.dye, 3);
        gl.uniform1f(P.dye.U.srcN, d.srcN);
        gl.uniform1fv(P.dye.U.src, d.src);
        gl.uniform4fv(P.dye.U.amp, d.amp);
        gl.uniform4fv(P.dye.U.dev, d.dev);
        gl.uniform4fv(P.dye.U.oct, d.oct);
        gl.uniform1fv(P.dye.U.stirA, d.stirA);
        gl.uniform4fv(P.dye.U.stirAng, STIR_ANG);
        gl.uniform1f(P.dye.U.beat, 0);
        pass(dye[1]); dye.reverse();
        // Fine detail drifts with the mean circulation.
        flow += dt * 0.35 * Math.max(d.gam[0], d.gam[1], d.gam[2], d.gam[3]);
      },
      /** Draw the current state. `view` is the level in the middle of the screen, 0..3. */
      draw: function (view, off) {
        var d = last;
        var U = P.out.U;
        gl.useProgram(P.out.p);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(U.res, canvas.width, canvas.height);
        gl.uniform1f(U.unit, this.unit());
        gl.uniform2f(U.off, off ? off[0] : 0, off ? off[1] : 0);
        gl.uniform1i(U.noise, 0); gl.uniform1i(U.hash, 1);
        bind(2, dye[0]); gl.uniform1i(U.dye, 2);
        gl.uniform2f(U.sim, RHO0, SPAN);
        gl.uniform1f(U.view, view);
        gl.uniform1f(U.rot, 0);
        gl.uniform2f(U.flow, flow - Math.floor(flow), flow + 0.5 - Math.floor(flow + 0.5));
        gl.uniform1f(U.n, d ? d.n : 0);
        gl.uniform1f(U.b, d ? d.b : 1);
        gl.uniform1f(U.coh, d ? d.coh : 0);
        gl.uniform1f(U.oct, d ? d.octv : 0);
        gl.uniform1f(U.both, d ? d.both : 0);
        gl.uniform1f(U.pres, d ? d.pres : 0);
        gl.uniform4fv(U.amp, d ? d.amp : [0, 0, 0, 0]);
        gl.uniform4fv(U.dev, d ? d.dev : [0, 0, 0, 0]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      /** Read back the tracer field (tests and the data overlay). Float32Array RGBA, SIM_W x SIM_H. */
      readDye: function () {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dye[0].fb);
        var px = new Uint8Array(SIM_W * SIM_H * 4);
        gl.readPixels(0, 0, SIM_W, SIM_H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      },
      destroy: function () { var e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); },
    };
  }

  root.Vortex = { TAKES: TAKES, create: create, sampleDrive: sampleDrive, L: LVL, PHI: PHI, SIM: { W: SIM_W, H: SIM_H, RHO0: RHO0, SPAN: SPAN } };
})(typeof window !== 'undefined' ? window : globalThis);
