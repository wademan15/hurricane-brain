// GENERATED FILE. DO NOT EDIT.
// Copied from docs/design/vortex-lab/vortex.js by `pnpm sync-vortex` (app/scripts/sync-vortex.mjs).
// Source sha256 (first 16 hex digits): adfd486bc5972f76
// Change the solver in the lab file and run the script again.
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
uniform float u_ring[8];   // rho of each confirmed member's ring, inside to outside
uniform float u_skin[8];   // skin of the annulus inside each ring: 0 atom, 1 whirlpool, 2 hurricane, 3 galaxy
uniform float u_ringN;
uniform float u_ringC;     // how many of the rings are confirmed rhythms; the rest are the fixed band levels
uniform float u_inner;     // width of the annulus inside the innermost ring
uniform vec2 u_span;       // innermost and outermost rho worth showing
uniform sampler2D u_dye;   // simulation tracers: r arms, g rings, b unorganised
uniform vec2 u_sim;        // rho0, span of the simulation grid
// The app look's palette, linear RGB. Colour only: no structure depends on it.
uniform vec3 u_cSpace;     // the stage behind everything
uniform vec3 u_cSea;       // open water at hurricane scale
uniform vec3 u_cAccent;    // the look's accent: whirlpool water, limb light
uniform vec3 u_cGold;      // golden ratio structure
uniform vec3 u_cPaper;     // light looks: the clay
uniform vec3 u_cInk;       // light looks: the shade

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
  float rin;    // rho of the innermost edge
  float fn;     // fine noise
  float ring;   // octave ring profile 0..1
  float bead;   // arm crossing ring 0..1
  vec2 across;  // screen direction across the arm
  float can;    // canopy aloft
  float lam;    // arm structure alone
  float rim;    // thin line at each confirmed rhythm's own radius
  float heat;   // unorganised tracer, unshaped
  vec2 agrad;   // screen direction up the smooth arm tracer, length 0..1
  float same;   // 1 when the next confirmed ring out has the same skin: one world, no edge between them
};

float armProfile(float psi, float n, float sharp, out float slope) {
  float c = cos(n * psi);
  float a = 0.5 + 0.5 * c;
  float v = pow(a, sharp);
  slope = -sin(n * psi) * sharp * pow(a + 0.001, sharp - 1.0) * 0.5;
  return v;
}

// Smooth (cubic B-spline) read of the tracers, so a grid cell never shows as a facet.
vec4 dyeSmooth(vec2 uv) {
  vec2 res = vec2(256.0, 768.0);
  vec2 st = uv * res - 0.5;
  vec2 i = floor(st), fr = st - i;
  vec2 w0 = (1.0 - fr) * (1.0 - fr) * (1.0 - fr) / 6.0;
  vec2 w1 = (4.0 - 6.0 * fr * fr + 3.0 * fr * fr * fr) / 6.0;
  vec2 w3 = fr * fr * fr / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / res, h1 = (i + 1.5 + w3 / g1) / res;
  return (texture2D(u_dye, vec2(h0.x, h0.y)) * g0.x + texture2D(u_dye, vec2(h1.x, h0.y)) * g1.x) * g0.y
       + (texture2D(u_dye, vec2(h0.x, h1.y)) * g0.x + texture2D(u_dye, vec2(h1.x, h1.y)) * g1.x) * g1.y;
}

Fld field(float rho, float theta, vec2 rhat) {
  Fld f;
  // Which member's annulus is this? k is its skin, t runs 0 at the next ring in to 1 at its own ring.
  f.k = 4.0; f.t = 0.0; f.rim = 0.0;
  float prev = u_ring[0] - u_inner;
  float found = 0.0;
  if (rho < prev) { f.k = -1.0; found = 1.0; }
  f.same = 0.0;
  float pending = 0.0;
  for (int i = 0; i < 8; i++) {
    if (pending > 0.5) { if (float(i) < u_ringC && abs(u_skin[i] - f.k) < 0.5) f.same = 1.0; pending = 0.0; }
    if (float(i) < u_ringN && found < 0.5) {
      if (rho <= u_ring[i]) { f.k = u_skin[i]; f.t = (rho - prev) / max(u_ring[i] - prev, 1e-3); found = 1.0; pending = 1.0; }
      prev = u_ring[i];
      if (float(i) < u_ringC) f.rim = max(f.rim, exp(-pow((rho - u_ring[i]) / 0.010, 2.0)));
    }
  }
  f.rin = u_ring[0] - u_inner;
  f.rho = rho;
  f.amp = step(0.0, f.k) * step(f.k, 3.5);

  float dev = 0.0;

  float th = theta;
  float psi0 = th - u_b * rho;

  // Differential flow inside each level, as two blended phases so it never winds up.
  float om = 1.0;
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
  vec4 dye = dyeSmooth(suv) * step(0.0, suv.y) * step(suv.y, 1.0);
  f.psi = psi0 + dev;
  f.can = sat(dye.a);
  f.arm = max(sat(dye.r), 0.75 * f.can);
  f.order = ss(0.04, 0.45, f.arm);        // from the tracer, not from the alignment number
  // Structure follows the tracers smoothly; noise only grains it, it never cuts an edge.
  float lam = ss(0.04, 0.62, f.arm) * (0.78 + 0.22 * f.st);
  float tur = sat(dye.b);
  float turb = ss(0.02, 0.70, tur) * sat(0.62 + 0.80 * (blot - 0.5) + 0.30 * (f.fn - 0.5));
  f.turb = turb;
  f.heat = tur;
  vec2 ag = vec2(dFdx(f.arm), dFdy(f.arm));
  f.agrad = ag / (length(ag) + 0.02);
  f.dens = max(lam, turb * 0.8);
  f.lam = lam;
  f.ring = ss(0.12, 1.10, dye.g) * (0.45 + 0.75 * f.fn + 0.45 * (f.blot - 0.5));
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
  vec3 space = u_cSpace;
  // One arm is never the twin of the next.
  float vary = 0.80 + 0.20 * cos(f.psi + 1.0) * f.order;
  if (f.k > 3.5) {
    float s = starLayer(vec2(theta / TAU, f.rho / TAU), 128.0, 0.07);
    col = space + vec3(0.75, 0.82, 1.0) * s * 0.35;
  } else if (f.k > 2.5) {
    // Galaxy: exponential disc, star clouds along the arms, dust on their inner edge, warm bulge.
    float env = ss(1.02, 0.97, t) * ss(0.03, 0.22, t);
    float d = ss(0.06, 0.70, f.arm + (f.st - 0.5) * 0.16 + (f.fil - 0.5) * 0.08) * env * a * vary;
    float haze = f.turb * env * a;
    float grain = 0.70 + 1.0 * f.fil * f.fn + 0.25 * f.fn2;
    float glow = ss(0.03, 0.60, f.arm) * env * a;
    vec2 q = vec2(theta / TAU, f.rho / TAU);
    float s = starLayer(q, 256.0, 0.05 + 0.60 * d) * 0.8 + starLayer(q + 0.37, 128.0, 0.04 + 0.45 * d)
            + starLayer(q + 0.61, 64.0, 0.02 + 0.25 * d * d) * 1.5;
    col = space;
    col += vec3(0.085, 0.090, 0.105) * haze * (0.55 + 0.9 * f.blot);
    col += vec3(0.085, 0.058, 0.036) * glow;
    col += vec3(0.16, 0.24, 0.55) * d * (1.0 - d) * grain * 0.25;
    col += vec3(0.55, 0.66, 0.95) * d * d * grain * 0.15;
    col += u_cGold * (d * 0.55 + d * d * 2.00) * f.order;
    float knot = starLayer(q + 0.83, 64.0, 0.30 * d * d) + starLayer(q + 0.47, 128.0, 0.22 * d * d);
    col += vec3(1.0, 0.22, 0.40) * knot * 1.6;
    float dust = ss(0.52, 0.78, f.fil) * (0.4 + 0.6 * f.st) * d;
    col *= 1.0 - 0.55 * dust;
    col += vec3(0.92, 0.95, 1.0) * s * (0.25 + 2.0 * d);
    float bulge = exp(-t * 7.0) * ss(0.0, 0.05, t);
    col += vec3(1.0, 0.70, 0.36) * bulge * 1.7 * a * f.arm * (0.75 + 0.5 * f.fn);
    col += vec3(1.0, 0.80, 0.50) * f.ring * env * 1.2 * a;
  } else if (f.k > 1.5) {
    // Hurricane on a planet: open sea, soft unorganised overcast, and rain bands that follow the arm
    // tracer smoothly (no threshold, so no ragged edge), lit gold as they organise, round a clear eye.
    vec3 ocean = u_cSea * (0.72 + 0.56 * f.fn);
    float band = ss(0.03, 0.55, f.arm) * a;
    float core = ss(0.35, 1.05, f.arm) * a;
    float streak = sat(0.62 + 0.55 * (f.st - 0.5) + 0.40 * (f.fil - 0.5));
    float over = ss(0.01, 0.40, f.heat) * (1.0 - band) * a;
    float billow = sat(0.50 + 0.80 * (f.blot - 0.5) + 0.45 * (f.fn - 0.5) + 0.30 * (f.fn2 - 0.5));
    float side = dot(f.agrad, LIGHT.xy) * band * (1.0 - core);
    col = ocean * (1.0 - 0.45 * band);
    // Unorganised activity: grey overcast, thick where the measured amplitude is, never a hard edge.
    vec3 grey = mix(vec3(0.07, 0.085, 0.12), vec3(0.36, 0.40, 0.48), billow);
    col = mix(col, grey, over * (0.35 + 0.55 * billow));
    // The warm light of an organised band on the sea round it.
    col += u_cGold * 0.10 * ss(0.01, 0.35, f.arm) * a;
    // The band itself: cream at the edge, gold in the core, grained along its own spiral.
    vec3 bandCol = mix(vec3(0.95, 0.80, 0.56), u_cGold, 0.45 + 0.40 * core) * (0.50 + 0.75 * streak);
    bandCol *= 1.0 + 0.45 * side + 0.12 * core;
    col = mix(col, bandCol, band * (0.72 + 0.28 * streak));
    col += u_cGold * core * core * 0.16 * (0.6 + 0.8 * f.fil);
    col += vec3(1.0, 0.82, 0.5) * f.ring * 0.9 * a * (1.0 - band * 0.6);
    // The storm's edge is drawn once, at the outermost rhythm of this scale. A second rhythm at the
    // same scale keeps its fine ring but does not get an edge of its own inside the storm.
    float edge = 1.0 - f.same;
    float limb = ss(0.955, 0.99, t) * edge;
    col = mix(col, u_cAccent * 0.55, limb * 0.6);
    col *= 1.0 - ss(0.985, 0.998, t) * edge;
    col += u_cAccent * exp(-pow((t - 0.994) / 0.006, 2.0)) * 0.55 * edge;
    col += space;
  } else if (f.k > 0.5) {
    // Whirlpool in the eye's open water: fine ripple lines, glints, foam, a dark throat.
    float env = ss(1.0, 0.97, t) * ss(0.0, 0.12, t);
    vec3 water = mix(u_cSea, u_cAccent * 0.085, a * ss(1.0, 0.35, t));
    float nn = max(u_n, 1.0);
    float rip = sin(f.psi * nn * 6.0 + f.st * 10.0) * f.arm + (f.fil - 0.5) * 2.0 * f.turb;
    float rip2 = sin(f.psi * nn * 17.0 + f.fil * 14.0) * f.arm;
    float h = f.dens * vary * env * a;
    float alit = dot(f.agrad, LIGHT.xy);
    float sl = (alit * f.arm * (1.0 - f.arm) * 2.4 + (rip * 0.42 + rip2 * 0.20) * alit) * env * a;
    float spec = pow(sat(0.50 + sl), 16.0);
    col = water * (0.75 + 0.6 * f.fn);
    col += u_cAccent * 0.16 * h * (0.7 + 0.5 * rip);
    // Unorganised activity at this scale: a soft mist on the water, thick where it was measured.
    float mist = ss(0.01, 0.40, f.heat) * env * a * sat(0.50 + 0.80 * (f.blot - 0.5) + 0.45 * (f.fn - 0.5));
    col = mix(col, mix(u_cAccent * 0.10, vec3(0.30, 0.36, 0.42), f.fn2), mist * 0.55);
    col *= 1.0 + 0.5 * sl;
    col += vec3(0.78, 0.94, 1.0) * spec * 1.5 * env;
    float foam = ss(0.50, 0.95, h * (0.20 + 1.5 * f.fil * (0.5 + f.fn))) * ss(0.75, 0.12, t);
    col = mix(col, vec3(0.84, 0.95, 0.97), foam * 0.9);
    col += vec3(1.0, 0.82, 0.5) * f.ring * 0.8 * a;
    // The throat.
    col *= mix(1.0, ss(0.0, 0.30, t), 0.97 * a);
  } else {
    // Atom: a stippled probability cloud in shells, around a small warm nucleus.
    float rr = exp(f.rho - f.rin);              // 1 at the atom's inner edge, 0 at the centre
    float inside = step(-0.5, f.k);
    float tt = inside * t;
    float nodes = 2.0;
    float radial = pow(abs(sin(PI * tt * nodes)), 1.2) * mix(1.0, 0.55, tt);
    float sgn = sin(PI * tt * nodes) >= 0.0 ? 0.0 : PI;
    float nn = max(floor(u_n + 0.5), 1.0);
    float lob = 0.5 + 0.5 * cos(nn * (f.psi + u_b * 0.72 * f.rho) + sgn);
    float lobes = 0.30 + 0.70 * f.arm;
    float p = radial * lobes * a * inside;
    vec4 h1 = hs(gl_FragCoord.xy);
    vec4 h2 = hs(floor(gl_FragCoord.xy * 0.5) + 37.0);
    float dots = step(1.0 - p * 0.50, h1.x) * 0.9 + step(1.0 - p * p * 0.30, h2.y) * 0.7;
    vec3 c1 = vec3(0.40, 0.20, 1.0), c2 = vec3(0.16, 0.78, 1.0);
    vec3 cc = mix(c1, c2, sgn > 1.0 ? 1.0 : 0.0);
    cc = mix(vec3(0.5, 0.6, 1.0), cc, f.order);
    col = vec3(0.0, 0.002, 0.006);
    col += cc * p * 0.50 + cc * dots * 0.8 + vec3(0.9, 0.95, 1.0) * p * p * 0.6;
    col += vec3(1.0, 0.82, 0.5) * f.ring * radial * 0.9 * a;
    float na = u_pres * step(0.5, u_ringC);
    col += vec3(1.0, 0.66, 0.30) * (exp(-pow(rr / 0.30, 2.0)) * 3.5 + exp(-rr * 2.2) * 0.35) * na;
    col += vec3(1.0, 0.95, 0.85) * exp(-pow(rr / 0.10, 2.0)) * 4.0 * na;
  }
  col += vec3(1.0, 0.80, 0.42) * f.bead * 2.6 * a;
  // Every confirmed rhythm shows as a fine ring at its own radius, cascade or not.
  col += vec3(0.50, 0.62, 0.95) * f.rim * 0.22 * u_pres;
  // Calm water when nothing is confirmed.
  vec3 calm = u_cSea * 0.75 * (0.8 + 0.5 * nz(vec2(theta / TAU, f.rho / TAU * 0.6)).g);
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
  float env = ss(0.0, 0.04, t) * ss(1.0, 0.985, t);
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
  float weight = f.dens * a;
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
  float soft = max(f.arm, 0.55 * f.turb);
  float tb = ss(0.80, 1.0, t);
  vec3 hue = mix(bandHue(clamp(f.k, 0.0, 3.0)), bandHue(clamp(f.k + 1.0, 0.0, 3.0)), tb * 0.5);
  float a2 = a;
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
  float ord = f.order;
  float ang = max(f.arm, 0.5 * f.turb);
  wave = f.arm - 1.5 * f.can + 1e-3;     // sign: which torus the tracer belongs to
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
  float ringSl = 0.0;
  float sh = 0.94 + 0.55 * sl + ringSl * 0.4 - 0.16 * (1.0 - hgt) * a;
  // Lifted so that, after the tone curve, plain clay comes out as the look's own paper.
  vec3 clay = u_cPaper / max(vec3(0.2), 1.0 - 0.55 * u_cPaper);
  col = clay * sat(sh) + u_cInk * (1.0 - sat(sh));
  // The bands are the grooves: gold fills them as the cascade locks, on plain clay.
  float groove = ss(0.06, 0.55, f.arm) * env * a * ss(0.35, 0.9, u_coh);
  vec3 gilt = u_cGold * vec3(0.80, 1.0, 1.41) * (0.75 + 0.6 * f.st + 0.5 * pow(sat(0.5 + lit * 0.5), 6.0));
  col = mix(col, gilt, groove * 0.92);
  col = mix(col, vec3(0.95, 0.78, 0.36), sat(f.bead * 3.0 * a));
  float lip = exp(-pow((t - 0.015) / 0.02, 2.0)) * a * inside;
  col *= 1.0 - 0.25 * lip;
  col = mix(clay * 0.94, col, inside * 0.9 + 0.1);
  vec3 calm = clay * 0.94;
#elif STYLE == 7
  // Moonwater: a night sea at every scale.
  float d = f.dens * env * a;
  float sl = f.slope * env * a * 1.4 + (f.fn - 0.5) * 0.5 * (0.25 + a * 0.4);
  vec2 nrm = f.across * sl;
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
  rho = log(max(r, 1e-5)) + u_view;
#elif VIEW == 1
  // Mandala: every level gets the same width on screen.
  float r = length(p);
  rhat = p / max(r, 1e-5);
  theta = atan(p.y, p.x);
  rho = mix(u_span.x, u_span.y, pow(r / 1.02, 0.85));
#elif VIEW == 2
  // Orbit: the plane seen from 58 degrees, with perspective.
  float py = p.y + 0.10;
  float w = 1.0 - py * 0.42;
  vec2 g = vec2(p.x / w, py / (0.56 * w)) * 0.92;
  fade = ss(0.02, 0.25, w);
  float r = length(g);
  rhat = g / max(r, 1e-5);
  theta = atan(g.y, g.x);
  rho = log(max(r, 1e-5)) + u_view;
#elif VIEW == 4
  vec2 uvd = gl_FragCoord.xy / u_res;
  theta = uvd.x * TAU; rho = u_sim.x + uvd.y * u_sim.y; rhat = vec2(1.0, 0.0);
#else
  // Funnel: side view. Height is log radius, width is the radius itself.
  float y = (p.y + 1.55) / 3.1;            // 0 bottom .. 1 top (portrait); clamps on wide screens
  rho = mix(u_span.x, u_span.y + 0.2, y);
  float wdt = 0.10 + 0.86 * exp((rho - u_span.y - 0.2) * 0.36);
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
  // The fluid simulation (docs/spec/vortex-physics.md, sections 1 to 8, 14 and 17.2)
  //
  // Domain: the log-polar cylinder (theta, rho = ln r) on one absolute axis, radius standing for
  // frequency: rho(f) = GAMMA ln(F_IN / f). Each ring runs on its own rhythm's clock,
  // kappa(rho) = f(rho) / F_REF.
  //   mean flow     spiral sink per cascade step, built on the CPU from the drive (a_bar, b_bar)
  //   simulated     perturbation vorticity W' = r^2 omega' and streamfunction psi'
  //   tracers       r golden-chain moisture, g octave-chain moisture, b heat of unorganised activity
  // No clock of its own and no random input: `step(drive)` is the only thing that moves it.
  // Not yet here (spec section 18): limiter advection, the upper layer, the well's energy return,
  // the standing-wave field, the pentagon forcing, the CPU reference.
  // ---------------------------------------------------------------------------
  var GAMMA = 4, F_IN = 90, F_REF = 10;
  var SIM_W = 256, SIM_H = 768;
  var HCELL = 2 * Math.PI / SIM_W;
  var SPAN = SIM_H * HCELL;
  var PHI = (1 + Math.sqrt(5)) / 2;
  var PRM = {
    B0: 2 * Math.PI * F_REF / 200, H_HALF: 6, K_EXC: 1, EXC_POW: 4, RING_W: 0.35,
    X_REF: 0.625, B_C0: (2 * Math.PI * F_REF / 200) * (15 / 21 * 2) / (0.625 * 0.625), EYE_BLEND: 0.15, NU_0: 0.0005, ALPHA_0: 0.15, ALPHA_V: 2, VRW_GAIN: 1,
    LAMBDA_0: 0.03, LAMBDA_SUB: 0.03, THETA_0: 0, SRC_GAIN: 0.45, SRC_W: 0.06, SRC_BAND: 0.35, ARM_FADE: 15,
    STIR_GAIN: 0.1, STIR_W_THETA: 0.35, HEAT_SRC: 0.02, HEAT_GAIN: 1, SCORE_HALF: 1,
    BREATH_Q: 0.15, RSA_HALF: 5, BREATH_ALL: 0.10, PULSE_A: 0.05, PULSE_LEN: 0.35,
    UP_F: 1, C_LAYER: 0.5, OCT_GAIN: 0.05, C_WAVE: 8 * (2 * Math.PI * F_REF / 200) * Math.log(1 / 0.625) / Math.PI, Z_WAVE: 0.08, K_PIN: 100, ETA_REF: 0.2,
    PENT_GAIN: 0.2, WELL_GAIN: 0.5, WELL_OFFSET: Math.log((5 / 3) / ((1 + Math.sqrt(5)) / 2)), STEP_HZ: 64, MG_LEVELS: 6, MG_CYCLES: 2, MG_SMOOTH: 2, MG_COARSE: 24,
  };
  // The default palette, linear RGB. A look may replace any entry at draw time.
  var PALETTE = {
    space: [0.0012, 0.0016, 0.0045], sea: [0.0030, 0.015, 0.050], accent: [0.16, 0.45, 1.0],
    gold: [1.0, 0.60, 0.17], paper: [0.940, 0.925, 0.900], ink: [0.02, 0.03, 0.05],
  };
  function toLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  var BAND_EDGES = [1, 4, 8, 13, 45];                 // delta, theta, alpha, beta+gamma
  var BAND_BETA = [0.8, 0.9, 1.0, 1.0];
  var ELECTRODE = [36, -36, 108, -108].map(function (d) { return d * Math.PI / 180; }); // AF7 AF8 TP9 TP10
  function rhoOf(f) { return GAMMA * Math.log(F_IN / f); }
  function bandOf(f) { for (var i = 0; i < 4; i++) if (f < BAND_EDGES[i + 1]) return i; return 3; }
  var SKIN_OF_BAND = [3, 2, 1, 0];                    // delta galaxy, theta hurricane, alpha whirlpool, beta atom
  var PADDLE_RHO = [], PADDLE_W = [];
  for (var bi = 0; bi < 4; bi++) {
    PADDLE_RHO.push(rhoOf(Math.sqrt(BAND_EDGES[bi] * BAND_EDGES[bi + 1])));
    PADDLE_W.push(0.25 * (rhoOf(BAND_EDGES[bi]) - rhoOf(BAND_EDGES[bi + 1])));
  }

  /**
   * Build the mean-flow profiles from a drive (spec sections 3, 4, 7, 17.2).
   * drive: { members: [{ f, h }], chains: [{ kind: 'phi'|'oct', idx: [member indices, low f first], excess }],
   *          heat (coherence score or null), vagal (0..1 or null), breath (phase or null), rsa, coupling, lock q,
   *          beatAge (s since last beat or null) }
   * Returns Float32Arrays pa = (a_bar, b_bar, G, E), pb = (kappa, lambda, alpha_tot, 0) per row, and ring data.
   */
  function buildProfiles(d) {
    var n = SIM_H, P = PRM;
    var pa = new Float32Array(n * 4), pb = new Float32Array(n * 4);
    var mem = d.members.map(function (m, i) {
      var exc = 0;
      d.chains.forEach(function (c) { if (c.idx.indexOf(i) >= 0) exc = Math.max(exc, c.excess); });
      var s = m.h / (m.h + P.H_HALF);
      return { f: m.f, h: m.h, rho: rhoOf(m.f), D: s * (1 + P.K_EXC * exc), i: i };
    });
    var rings = mem.slice().sort(function (a, b) { return a.rho - b.rho; });   // inside (fast) to outside (slow)
    var H = 1 + P.HEAT_GAIN * (d.heat == null ? 0 : d.heat / (d.heat + P.SCORE_HALF));
    var alphaHat = P.ALPHA_0 * (1 + P.ALPHA_V * (d.vagal == null ? 0 : d.vagal));
    var breath = d.breath == null ? 1 : 1 + P.BREATH_Q * (d.rsa / (d.rsa + P.RSA_HALF)) * Math.cos(d.breath);
    var swell = d.breath == null ? 1 : 1 + P.BREATH_ALL * (d.coupling || 0) * Math.cos(d.breath);
    H *= swell;
    var pulse = 0;
    if (d.beatAge != null && d.beatAge >= 0 && d.beatAge <= P.PULSE_LEN) pulse = P.PULSE_A * P.B0 * Math.sin(2 * Math.PI * d.beatAge / P.PULSE_LEN);
    // Chain annuli: [rho_in, rho_out] with the step's own pitch.
    var ann = [];
    d.chains.forEach(function (c) {
      var ms = c.idx.map(function (i) { return mem[i]; }).sort(function (a, b) { return a.rho - b.rho; });
      if (ms.length < 2) return;
      var chi = 1 - Math.pow(1 - Math.max(0, Math.min(1, c.excess)), P.EXC_POW);
      var sum = 0;
      for (var j = 1; j < ms.length; j++) {
        var x = (ms[j].rho - ms[j - 1].rho) / GAMMA;                 // ln of the measured ratio of this step
        sum += x;
        ann.push({ lo: ms[j - 1].rho, hi: ms[j].rho, tanp: 2 * x / Math.PI, chi: chi, Dlo: ms[j - 1].D, Dhi: ms[j].D, kind: c.kind });
      }
      var mean = sum / (ms.length - 1);
      ann.push({ lo: ms[0].rho - GAMMA * mean, hi: ms[0].rho, tanp: 2 * mean / Math.PI, chi: chi, Dlo: ms[0].D, Dhi: ms[0].D, kind: c.kind, innermost: true });
    });
    var bbar = new Float64Array(n), abar = new Float64Array(n), Ev = new Float64Array(n);
    var pc = new Float32Array(n * 4), rimRho = new Float64Array(n), xeRow = new Float64Array(n), rimB = new Float64Array(n);
    for (var r = 0; r < n; r++) {
      var rho = (r + 0.5) * HCELL;
      var kappa = (F_IN / F_REF) * Math.exp(-rho / GAMMA);
      // Strength: linear between chain members, Gaussian skirt elsewhere; the largest applies.
      var D = 0, k;
      for (k = 0; k < ann.length; k++) {
        var A = ann[k];
        if (rho >= A.lo && rho <= A.hi) D = Math.max(D, A.Dlo + (A.Dhi - A.Dlo) * (rho - A.lo) / (A.hi - A.lo));
      }
      for (k = 0; k < mem.length; k++) { var dz = (rho - mem[k].rho) / P.RING_W; D = Math.max(D, mem[k].D * Math.exp(-dz * dz)); }
      // Rim: the nearest member ring at or outside rho.
      var rim = null;
      for (k = 0; k < rings.length; k++) if (rings[k].rho >= rho) { rim = rings[k]; break; }
      var x = rim ? Math.exp(rho - rim.rho) : 1;
      var fHere = F_IN * Math.exp(-rho / GAMMA);
      var beta = BAND_BETA[bandOf(Math.max(1, Math.min(44.9, fHere)))];
      var b = P.B0 * D * Math.pow(x, 1 - beta) * swell;
      var E = 1, xe = 0;
      if (rim) { xe = Math.sqrt(P.B0 * rim.D / (P.B_C0 * H)); E = 1 / (1 + Math.pow(xe / x, 8)); }
      // Inflow: only inside chain annuli, pitch from the step's own measured ratio, weighted by chi.
      var wsum = 0, tsum = 0, well = 0;
      for (k = 0; k < ann.length; k++) {
        var B = ann[k];
        if (rho > B.lo && rho <= B.hi) {
          var w = D * B.chi + 1e-9; wsum += w; tsum += w * B.tanp * B.chi;
          if (B.kind === 'phi' && rim && x <= xe) { var u = x / xe; well = Math.max(well, B.chi * (1 - u * u * Math.exp(2 * (1 - u)))); }
        }
      }
      var a = wsum > 0 ? -b * (tsum / wsum) * E * breath * swell : 0;
      if (wsum > 0) a += pulse;
      bbar[r] = b; abar[r] = a; Ev[r] = E;
      rimRho[r] = rim ? rim.rho : -1; xeRow[r] = xe; rimB[r] = rim ? P.B0 * rim.D * swell : 0;
      pb[r * 4] = kappa;
      // Subsidence clears tracer inside the eye proper; at the wall itself the inflow converges and cloud piles up.
      pb[r * 4 + 1] = P.LAMBDA_0 + P.LAMBDA_SUB * (1 - E) * (1 - E) * (rim ? 1 : 0);
      pb[r * 4 + 2] = alphaHat + P.WELL_GAIN * (d.lock || 0) * well;
    }
    for (r = 0; r < n; r++) {
      var bm = bbar[Math.max(0, r - 1)], bp = bbar[Math.min(n - 1, r + 1)];
      var G = (bp - 2 * bbar[r] + bm) / (HCELL * HCELL) - (bp - bm) / (2 * HCELL) / GAMMA;
      pa[r * 4] = abar[r]; pa[r * 4 + 1] = bbar[r]; pa[r * 4 + 2] = Math.max(-40, Math.min(40, G)) * P.VRW_GAIN; pa[r * 4 + 3] = Ev[r];
    }
    // Upper layer (spec 17.1): outflow aloft, turning against the lower layer with the lock q; vertical flux w.
    var q = d.lock || 0, rowOf = function (rho) { return Math.max(0, Math.min(n - 1, Math.round(rho / HCELL - 0.5))); };
    for (r = 0; r < n; r++) {
      var rm = Math.max(0, r - 1), rp = Math.min(n - 1, r + 1);
      var w = -(pb[rp * 4] * abar[rp] - pb[rm * 4] * abar[rm]) / ((rp - rm) * HCELL);
      var bup = bbar[r];
      if (rimRho[r] >= 0 && xeRow[r] > 0) {
        var xx = Math.exp((r + 0.5) * HCELL - rimRho[r]);
      }
      // Reference model: the second torus turns against the first as a whole, by the lock, and also pulls inward.
      bup = -P.UP_F * q * bbar[r];
      pc[r * 4] = bup; pc[r * 4 + 1] = w; pc[r * 4 + 2] = rimRho[r];
    }
    // Octave cavities (spec 17.4) and five-fold eyewalls (17.5).
    var oct = [], pent = [], chiPhi = 0;
    d.chains.forEach(function (c) { if (c.kind === 'phi' && c.idx.length >= 2) chiPhi = Math.max(chiPhi, 1 - Math.pow(1 - Math.max(0, Math.min(1, c.excess)), P.EXC_POW)); });
    d.chains.forEach(function (c) {
      if (c.kind !== 'oct' || c.idx.length < 2) return;
      var chi = 1 - Math.pow(1 - Math.max(0, Math.min(1, c.excess)), P.EXC_POW);
      var ms = c.idx.map(function (i) { return mem[i]; }).sort(function (a, b) { return a.rho - b.rho; });
      for (var j = 1; j < ms.length; j++) oct.push({ lo: ms[j - 1].rho, hi: ms[j].rho, inner: ms[j - 1].i, outer: ms[j].i, s: ms[j].h / (ms[j].h + P.H_HALF), h: ms[j].h, chi: chi });
      // Two members a double octave apart turning against each other make a five-fold figure (4 + 1) on every
      // ring from the inner member out to the outer one, between that ring's eyewall and its rim.
      for (var a2 = 0; a2 + 2 < ms.length; a2++) {
        var c2 = a2 + 2;
        rings.forEach(function (m) {
          if (m.rho > ms[a2].rho + 1e-6 && m.rho <= ms[c2].rho + 1e-6 && pent.length < 3) {
            var xe2 = Math.sqrt(P.B0 * m.D / (P.B_C0 * H)), be = P.B0 * m.D;
            pent.push({ rho: m.rho, lnxe: Math.log(Math.min(0.95, xe2)), amp: P.PENT_GAIN * chi * be * be, outer: ms[c2].i, inner: ms[a2].i });
          }
        });
      }
    });
    // Golden-chain sources: N members, N sources per ring, on the reference golden spiral.
    var src = [];
    d.chains.forEach(function (c) {
      // Arms belong to a cascade: three rhythms or more. One pair alone never draws them.
      if (c.kind !== 'phi' || c.idx.length < 3) return;
      var chi = 1 - Math.pow(1 - Math.max(0, Math.min(1, c.excess)), P.EXC_POW);
      var N = c.idx.length, tanPhi = 2 * Math.log(PHI) / Math.PI;
      // Rain forms all along the inflow line, not at one point: each source is a band from just inside
      // its ring to its eyewall, lying on the spiral of the chain's own measured pitch.
      var rr = c.idx.map(function (i) { return mem[i].rho; });
      var meanStep = (Math.max.apply(null, rr) - Math.min.apply(null, rr)) / ((N - 1) * GAMMA);
      var tanp = Math.max(0.05, 2 * meanStep / Math.PI);
      c.idx.forEach(function (i) {
        var m = mem[i], xe = Math.min(0.95, Math.sqrt(P.B0 * m.D / (P.B_C0 * H)));
        src.push({ rho: m.rho - 2 * P.SRC_W, ang: P.THETA_0 - m.rho / tanPhi, n: N, str: P.SRC_GAIN * (F_IN / F_REF) * Math.exp(-m.rho / GAMMA) * m.h * chi,
          wind: 1 / tanp, len: Math.max(0, -Math.log(xe) - 2 * P.SRC_W) });
      });
    });
    return {
      pa: pa, pb: pb, pc: pc, src: src, oct: oct, pent: pent, E: Ev, memF: mem.map(function (m) { return m.f; }), memId: d.members.map(function (m, i) { return m.id == null ? 'i' + i : 'k' + m.id; }),
      rings: rings.map(function (m) { return m.rho; }),
      skins: rings.map(function (m) { return SKIN_OF_BAND[bandOf(m.f)]; }),
      inner: rings.length > 1 ? (rings[rings.length - 1].rho - rings[0].rho) / (rings.length - 1) : GAMMA * Math.log(PHI),
    };
  }

  /**
   * The standing-wave field of the octave chain (spec 17.4). The drive is the same all the way round, so the
   * field is a function of radius only and is integrated here, one value per row. Leapfrog, sub-stepped.
   * st: { eta, prev: Float64Array(SIM_H), phase: [] }. Writes the octave moisture source into prof.pb[.w].
   */
  function waveStep(st, prof, ds) {
    var n = SIM_H, P = PRM, pb = prof.pb, k, r;
    // Phases follow each rhythm by its identity, so they do not swap when another rhythm appears or ends.
    var byId = st.byId || {}, next = {};
    for (k = 0; k < prof.memF.length; k++) { var id = prof.memId ? prof.memId[k] : 'i' + k; next[id] = (byId[id] || 0) + (prof.memF[k] / F_REF) * P.B0 * ds; st.phase[k] = next[id]; }
    st.byId = next; st.phase.length = prof.memF.length;
    var lo = n, hi = -1;
    prof.oct.forEach(function (o) { lo = Math.min(lo, Math.floor(o.lo / HCELL) - 2); hi = Math.max(hi, Math.ceil(o.hi / HCELL) + 2); });
    lo = Math.max(1, lo); hi = Math.min(n - 2, hi);
    for (r = 0; r < n; r++) { pb[r * 4 + 3] = 0; if (r < lo || r > hi) { st.eta[r] = 0; st.prev[r] = 0; } }
    if (hi < lo) return;
    var kmax = pb[lo * 4], sub = Math.max(1, Math.ceil(ds * kmax * Math.max(P.C_WAVE / (0.35 * HCELL), Math.sqrt(P.K_PIN) / 0.7)));
    var dt = ds / sub, drive = new Float64Array(n), pin = new Float64Array(n), gain = new Float64Array(n);
    for (r = lo; r <= hi; r++) {
      var rho = (r + 0.5) * HCELL, inside = false;
      pin[r] = 1 - prof.E[r];
      prof.oct.forEach(function (o) {
        if (rho > o.lo && rho <= o.hi) { inside = true; drive[r] += o.s * o.chi * prof.E[r] * (Math.sin(4 * st.phase[o.outer]) + Math.sin(4 * st.phase[o.inner])); gain[r] = Math.max(gain[r], P.OCT_GAIN * (o.h / 12) * o.chi); }
      });
      if (!inside) pin[r] += 1;
    }
    for (var it = 0; it < sub; it++) {
      var e = st.eta, o2 = st.prev;
      for (r = lo; r <= hi; r++) {
        var kp = pb[r * 4], g = kp * P.Z_WAVE * dt;
        var up = prof.pc[(r + 1) * 4 + 2] === prof.pc[r * 4 + 2] ? e[r + 1] : e[r];     // free end at the rim
        var acc = kp * kp * (P.C_WAVE * P.C_WAVE * (up - 2 * e[r] + e[r - 1]) / (HCELL * HCELL) - P.K_PIN * pin[r] * e[r] + drive[r]);
        o2[r] = (2 * e[r] - (1 - g) * o2[r] + dt * dt * acc) / (1 + g);
      }
      st.eta = o2; st.prev = e;
    }
    for (r = lo; r <= hi; r++) { var u = st.eta[r] / P.ETA_REF; pb[r * 4 + 3] = gain[r] * pb[r * 4] * u * u; }
  }

  var SIM_HEAD = [
    'precision highp float;',
    '#define TAU 6.28318530718',
    '#define PI 3.14159265359',
    '#define SPAN ' + SPAN.toFixed(6),
    '#define H ' + HCELL.toFixed(8),
    'varying vec2 v_uv;',
    'uniform vec2 u_px;',
    'uniform float u_ds;',
    'uniform sampler2D u_pa;   // a_bar, b_bar, G, E',
    'uniform sampler2D u_pb;   // kappa, lambda, alpha_tot, octave moisture source',
    'uniform sampler2D u_pc;   // b of the upper layer, vertical flux w',
    'uniform sampler2D u_s;    // W prime, psi prime',
    'float ss(float a, float b, float x) { float u = clamp((x - a) / (b - a), 0.0, 1.0); return u * u * (3.0 - 2.0 * u); }',
    'float wrapA(float a) { return a - TAU * floor((a + PI) / TAU); }',
    '// Total velocity on the cylinder in session time: (d theta / ds, d rho / ds).',
    'vec2 velocity(vec4 pa, float kappa, float extra) {',
    '  float pl = texture2D(u_s, v_uv - vec2(u_px.x, 0.0)).g, pr = texture2D(u_s, v_uv + vec2(u_px.x, 0.0)).g;',
    '  float pd = texture2D(u_s, v_uv - vec2(0.0, u_px.y)).g, pu = texture2D(u_s, v_uv + vec2(0.0, u_px.y)).g;',
    '  float ap = (pr - pl) / (2.0 * H);      // a prime =  d psi / d theta',
    '  float bp = -(pu - pd) / (2.0 * H);     // b prime = -d psi / d rho',
    '  return kappa * vec2(pa.y + bp, pa.x + ap + extra);',
    '}',
  ].join('\n');

  var SIM_VERT = 'attribute vec2 a;varying vec2 v_uv;void main(){v_uv=a*0.5+0.5;gl_Position=vec4(a,0.,1.);}';

  // Vorticity step: advection with the r^2 weight, the vortex-Rossby term, stirring, drag and the well.
  var SIM_ADVECT = SIM_HEAD + `
uniform float u_xi[16];     // signed slow stirring per electrode per band, already times gain and quality
uniform vec4 u_el;          // electrode angles
uniform vec4 u_prho;        // paddle rho per band
uniform vec4 u_pw;          // paddle width per band
uniform float u_nu;
uniform vec4 u_pent[3];     // rim rho, strength, phase, ln of the eye fraction
float pick(vec4 v, float k) { return k < 0.5 ? v.x : (k < 1.5 ? v.y : (k < 2.5 ? v.z : v.w)); }
void main() {
  vec4 pa = texture2D(u_pa, vec2(0.5, v_uv.y));
  vec4 pb = texture2D(u_pb, vec2(0.5, v_uv.y));
  float kappa = pb.x;
  float rho = v_uv.y * SPAN, theta = v_uv.x * TAU;
  vec2 vel = velocity(pa, kappa, 0.0);
  vec2 back = v_uv - u_ds * vel / vec2(TAU, SPAN);
  vec4 sd = texture2D(u_s, back);
  // Each ring runs on the clock kappa(rho), which is the flow of an ideal fluid on a surface whose area
  // element is 1/kappa. There W = omega / kappa, vorticity carried along a path keeps omega, so W changes
  // by kappa(start)/kappa(end) = exp(d rho / GAMMA). With this weight the advection conserves energy.
  float W = sd.r * exp(u_ds * vel.y / ${GAMMA.toFixed(1)});
  float pl = texture2D(u_s, v_uv - vec2(u_px.x, 0.0)).g, pr = texture2D(u_s, v_uv + vec2(u_px.x, 0.0)).g;
  float ap = (pr - pl) / (2.0 * H);
  float F = 0.0;
  for (int i = 0; i < 16; i++) {
    float k = floor(float(i) / 4.0);
    float e = float(i) - 4.0 * k;
    float dth = wrapA(theta - pick(u_el, e)) / 0.35;
    float dr = (rho - pick(u_prho, k)) / pick(u_pw, k);
    F += u_xi[i] * exp(-dth * dth - dr * dr);
  }
  for (int j = 0; j < 3; j++) {
    float wn = clamp((rho - u_pent[j].x - u_pent[j].w) / max(-u_pent[j].w, 1e-3), 0.0, 1.0) * step(rho, u_pent[j].x);
    F += u_pent[j].y * cos(5.0 * theta - u_pent[j].z) * wn;
  }
  W += kappa * u_ds * (-ap * pa.z + F);
  // Viscosity (explicit, small) and linear drag with the well profile (implicit).
  vec4 c = texture2D(u_s, v_uv);
  float nb = texture2D(u_s, v_uv - vec2(u_px.x, 0.0)).r + texture2D(u_s, v_uv + vec2(u_px.x, 0.0)).r
           + texture2D(u_s, v_uv - vec2(0.0, u_px.y)).r + texture2D(u_s, v_uv + vec2(0.0, u_px.y)).r;
  float cd = kappa * u_ds * u_nu / (H * H);
  W = (W + cd * nb) / (1.0 + 4.0 * cd);      // point-implicit, stable at any clock rate
  W /= 1.0 + kappa * u_ds * pb.z;
  W *= step(u_px.y * 1.5, v_uv.y) * step(v_uv.y, 1.0 - u_px.y * 1.5);
  gl_FragColor = vec4(W, c.g, 0.0, 1.0);
}`;

  // Poisson: Delta psi = -W, one Jacobi sweep. psi = 0 at both ends.
  var SIM_JACOBI = SIM_HEAD + `
void main() {
  vec4 c = texture2D(u_s, v_uv);
  float l = texture2D(u_s, v_uv - vec2(u_px.x, 0.0)).g, r = texture2D(u_s, v_uv + vec2(u_px.x, 0.0)).g;
  float b = texture2D(u_s, v_uv - vec2(0.0, u_px.y)).g, t = texture2D(u_s, v_uv + vec2(0.0, u_px.y)).g;
  float psi = (l + r + b + t + H * H * c.r) * 0.25;
  psi *= step(u_px.y * 1.5, v_uv.y) * step(v_uv.y, 1.0 - u_px.y * 1.5);
  gl_FragColor = vec4(c.r, psi, 0.0, 1.0);
}`;

  // Multigrid for the Poisson problem. Every level holds (right-hand side, psi). u_h2 is that level's h squared.
  var MG_HEAD = 'precision highp float;\nvarying vec2 v_uv;\nuniform sampler2D u_t;\nuniform vec2 u_px;\nuniform float u_h2;\n' +
    'float edge() { return step(u_px.y * 1.5, v_uv.y) * step(v_uv.y, 1.0 - u_px.y * 1.5); }\n';
  var MG_SMOOTH = MG_HEAD + `
void main() {
  vec4 c = texture2D(u_t, v_uv);
  float nb = texture2D(u_t, v_uv - vec2(u_px.x, 0.0)).g + texture2D(u_t, v_uv + vec2(u_px.x, 0.0)).g
           + texture2D(u_t, v_uv - vec2(0.0, u_px.y)).g + texture2D(u_t, v_uv + vec2(0.0, u_px.y)).g;
  float psi = mix(c.g, (nb + u_h2 * c.r) * 0.25, 0.8);
  gl_FragColor = vec4(c.r, psi * edge(), 0.0, 1.0);
}`;
  // Residual of the finer level (u_t, cell u_pf, h squared u_hf2), averaged onto this level; psi starts at zero.
  var MG_RESTRICT = MG_HEAD + `
uniform vec2 u_pf;
uniform float u_hf2;
float res(vec2 p) {
  vec4 c = texture2D(u_t, p);
  float nb = texture2D(u_t, p - vec2(u_pf.x, 0.0)).g + texture2D(u_t, p + vec2(u_pf.x, 0.0)).g
           + texture2D(u_t, p - vec2(0.0, u_pf.y)).g + texture2D(u_t, p + vec2(0.0, u_pf.y)).g;
  return c.r + (nb - 4.0 * c.g) / u_hf2;
}
void main() {
  vec2 o = 0.5 * u_pf;
  float r = 0.25 * (res(v_uv + vec2(-o.x, -o.y)) + res(v_uv + vec2(o.x, -o.y)) + res(v_uv + vec2(-o.x, o.y)) + res(v_uv + o));
  gl_FragColor = vec4(r * edge(), 0.0, 0.0, 1.0);
}`;
  // Add the coarser level's correction (u_c, interpolated) to this level's psi.
  var MG_PROLONG = MG_HEAD + `
uniform sampler2D u_c;
void main() {
  vec4 c = texture2D(u_t, v_uv);
  gl_FragColor = vec4(c.r, (c.g + texture2D(u_c, v_uv).g) * edge(), 0.0, 1.0);
}`;

  var SIM_DYE = SIM_HEAD + `
uniform sampler2D u_dye;
uniform float u_srcN;
uniform vec4 u_src[8];      // rho, first angle, arms, strength
uniform vec2 u_srcB[8];     // band: winding (1 / tan pitch), length inward in rho
uniform float u_lock;
uniform float u_heat[16];   // unorganised amplitude per electrode per band, times gain and quality
uniform vec4 u_el;
uniform vec4 u_prho;
uniform vec4 u_pw;
float pick(vec4 v, float k) { return k < 0.5 ? v.x : (k < 1.5 ? v.y : (k < 2.5 ? v.z : v.w)); }
void main() {
  vec4 pa = texture2D(u_pa, vec2(0.5, v_uv.y));
  vec4 pb = texture2D(u_pb, vec2(0.5, v_uv.y));
  float kappa = pb.x;
  float rho = v_uv.y * SPAN, theta = v_uv.x * TAU;
  vec2 vel = velocity(pa, kappa, 0.0);
  vec2 back = v_uv - u_ds * vel / vec2(TAU, SPAN);
  vec4 c = texture2D(u_dye, back);
  // Rain bands are fed all along their length, so they also fade soon after the feed stops.
  c.rgb /= 1.0 + kappa * u_ds * vec3(pb.y * ${PRM.ARM_FADE.toFixed(1)}, pb.y, pb.y * 3.0);
  for (int j = 0; j < 8; j++) {
    if (float(j) >= u_srcN) break;
    vec4 sj = u_src[j];
    float along = clamp(sj.x - rho, 0.0, u_srcB[j].y);       // how far in along the band this row is
    float dr = (rho - (sj.x - along)) / ${PRM.SRC_W.toFixed(3)};
    float seg = TAU / sj.z;
    float dth = (mod(theta - sj.y - along * u_srcB[j].x + 0.5 * seg, seg) - 0.5 * seg) / ${(PRM.SRC_W*1.6).toFixed(3)};
    c.r += u_ds * sj.w * ${PRM.SRC_BAND.toFixed(3)} * pa.w * exp(-dr * dr - dth * dth);
  }
  for (int i = 0; i < 16; i++) {
    float k = floor(float(i) / 4.0);
    float e = float(i) - 4.0 * k;
    float dth = wrapA(theta - pick(u_el, e)) / 0.35;
    float dr = (rho - pick(u_prho, k)) / pick(u_pw, k);
    c.b += u_ds * kappa * u_heat[i] * exp(-dth * dth - dr * dr);
  }
  c.g += u_ds * pb.w;
  // Second torus: the same sources, a quarter of their spacing round (the two tori stand in quadrature),
  // in the layer that turns the other way, by the lock.
  vec4 pc = texture2D(u_pc, vec2(0.5, v_uv.y));
  vec2 backUp = v_uv - u_ds * kappa * vec2(pc.x, pa.x) / vec2(TAU, SPAN);
  float m = texture2D(u_dye, backUp).a;
  m /= 1.0 + kappa * u_ds * pb.y * ${PRM.ARM_FADE.toFixed(1)};
  for (int j = 0; j < 8; j++) {
    if (float(j) >= u_srcN) break;
    vec4 sj = u_src[j];
    float along = clamp(sj.x - rho, 0.0, u_srcB[j].y);
    float dr = (rho - (sj.x - along)) / ${PRM.SRC_W.toFixed(3)};
    float seg = TAU / sj.z;
    float dth = (mod(theta - sj.y - along * u_srcB[j].x - 0.25 * seg + 0.5 * seg, seg) - 0.5 * seg) / ${(PRM.SRC_W*1.6).toFixed(3)};
    m += u_ds * sj.w * ${PRM.SRC_BAND.toFixed(3)} * pa.w * u_lock * exp(-dr * dr - dth * dth);
  }
  c = min(c, vec4(2.0));
  c *= step(u_px.y * 1.5, v_uv.y) * step(v_uv.y, 1.0 - u_px.y * 1.5);
  gl_FragColor = vec4(c.rgb, max(m, 0.0) * step(u_px.y * 1.5, v_uv.y) * step(v_uv.y, 1.0 - u_px.y * 1.5));
}`;

  // ---------------------------------------------------------------------------
  // Sample drive for the gallery: the same structure the app will build from engine frames.
  // ---------------------------------------------------------------------------
  /**
   *   rungs  locked members of the golden chain, 0..4     phi  its alignment beyond chance, 0..1
   *   oct    alignment beyond chance of a 5, 10, 20 Hz octave chain, 0..1
   *   heart  heart coherence, 0..1, or null when not measured
   *   time   session seconds (drives only the slow sample fluctuation of the unorganised amplitude)
   */
  function sampleDrive(p, time) {
    var rungs = Math.max(0, Math.min(4, Math.round(p.rungs)));
    var coh = rungs >= 2 ? p.phi : 0;
    var R = PHI * (1 + 0.16 * (1 - coh));                 // the sample step drifts off golden as alignment falls
    var order = [10, 10 / R, 10 * R, 10 / (R * R)];        // alpha first, then theta, beta, delta
    var members = [], phiIdx = [];
    for (var i = 0; i < rungs; i++) { members.push({ f: order[i], h: 15 - 2 * i }); phiIdx.push(i); }
    var chains = [];
    if (rungs >= 2) chains.push({ kind: 'phi', idx: phiIdx, excess: coh });
    if (p.oct > 0.01 && rungs >= 1) {
      var o = [0];
      members.push({ f: 5.0, h: 13 }); o.push(members.length - 1);
      members.push({ f: 20.0, h: 13 }); o.push(members.length - 1);
      chains.push({ kind: 'oct', idx: o, excess: p.oct });
    }
    // Unorganised amplitude per electrode per band (uV): larger when less of the power is in locked peaks.
    var xi = [], heat = [];
    for (var j = 0; j < 16; j++) {
      var ph = j * 1.7 + 0.3;
      var fl = Math.sin(time * (0.21 + 0.031 * j) + ph) + 0.7 * Math.sin(time * (0.47 + 0.017 * j) + 2.1 * ph) + 0.5 * Math.sin(time * (0.83 - 0.011 * j) + 3.3 * ph);
      var A = 12 * (p.noise == null ? 0.5 : p.noise);     // uV, its own input: nothing ties it to alignment
      xi.push(PRM.STIR_GAIN * A * 0.35 * fl);
      heat.push(PRM.HEAT_SRC * A);
    }
    var hrPeriod = 1.0, breathPeriod = 10;
    return {
      members: members, chains: chains, xi: xi, heat: heat,
      heart: p.heart,
      coh: coh, octv: p.oct, tanpRef: 2 * Math.log(R) / Math.PI,
      profile: { members: members, chains: chains, heat: p.heart == null ? null : 4 * p.heart, vagal: p.heart == null ? null : p.heart,
        breath: p.heart == null ? null : (2 * Math.PI * time / breathPeriod) % (2 * Math.PI), rsa: p.heart == null ? 0 : 12 * p.heart,
        coupling: p.heart == null ? 0 : p.heart, lock: p.lock == null ? 0.8 : p.lock, beatAge: p.heart == null ? null : time % hrPeriod },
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
    var hfl = gl.getExtension('OES_texture_half_float_linear');
    gl.getExtension('EXT_color_buffer_half_float');
    var ft = gl.getExtension('OES_texture_float');
    var ftl = gl.getExtension('OES_texture_float_linear');
    gl.getExtension('WEBGL_color_buffer_float');
    if (!ft) throw new Error('This device cannot use float textures');

    function sh(type, src) {
      var o = gl.createShader(type);
      gl.shaderSource(o, src);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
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
    // Material grain for the skins only. The solver reads neither.
    tex8(0, noiseTexture(), gl.LINEAR);
    tex8(1, hashTexture(), gl.NEAREST);

    var simType = null;
    function target(type, w, h) {
      w = w || SIM_W; h = h || SIM_H;
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 0);   // every channel is a field that starts at rest
      gl.clear(gl.COLOR_BUFFER_BIT);
      return ok ? { t: t, fb: fb, w: w, h: h } : null;
    }
    // The solver samples its fields with linear filtering, so the type must support it.
    var types = [];
    if (ftl) types.push(gl.FLOAT);
    if (hf && hfl) types.push(hf.HALF_FLOAT_OES);
    for (var ti = 0; ti < types.length && simType === null; ti++) if (target(types[ti])) simType = types[ti];
    if (simType === null) throw new Error('This device cannot run the simulation (no filterable float render target)');
    var st = [target(simType), target(simType)], dye = [target(simType), target(simType)];
    // Multigrid levels below the full grid: each a pair of (right-hand side, psi) targets.
    var mg = [st];
    for (var ml = 1; ml < PRM.MG_LEVELS; ml++) mg.push([target(simType, SIM_W >> ml, SIM_H >> ml), target(simType, SIM_W >> ml, SIM_H >> ml)]);
    function profileTex() {
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return { t: t };
    }
    var texPa = profileTex(), texPb = profileTex(), texPc = profileTex();
    var wave = { eta: new Float64Array(SIM_H), prev: new Float64Array(SIM_H), phase: [] };
    function upload(unit, tx, data) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tx.t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, SIM_H, 0, gl.RGBA, gl.FLOAT, data);
    }

    var cu = ['px', 'ds', 'pa', 'pb', 'pc', 's'];
    var P = {
      adv: program(SIM_VERT, SIM_ADVECT, cu.concat(['xi', 'el', 'prho', 'pw', 'nu', 'pent'])),
      smooth: program(SIM_VERT, MG_SMOOTH, ['t', 'px', 'h2']),
      restrict: program(SIM_VERT, MG_RESTRICT, ['t', 'px', 'h2', 'pf', 'hf2']),
      prolong: program(SIM_VERT, MG_PROLONG, ['t', 'px', 'h2', 'c']),
      dye: program(SIM_VERT, SIM_DYE, cu.concat(['dye', 'srcN', 'src', 'srcB', 'heat', 'el', 'prho', 'pw', 'lock'])),
    };
    var OUT_U = ['res', 'unit', 'off', 'noise', 'hash', 'view', 'rot', 'flow', 'n', 'b', 'coh', 'oct', 'both', 'pres', 'dye', 'sim', 'ring', 'skin', 'ringN', 'ringC', 'inner', 'span', 'cSpace', 'cSea', 'cAccent', 'cGold', 'cPaper', 'cInk'];
    var outs = {};
    function outFor(tk) {
      if (!outs[tk.id]) outs[tk.id] = program(VERT, '#extension GL_OES_standard_derivatives : enable\n' + frag(tk.style, tk.view), OUT_U);
      return outs[tk.id];
    }
    P.out = outFor(take);

    function bind(unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.t); }
    function common(pr, ds) {
      gl.useProgram(pr.p);
      gl.uniform2f(pr.U.px, 1 / SIM_W, 1 / SIM_H);
      gl.uniform1f(pr.U.ds, ds);
      bind(4, texPa); gl.uniform1i(pr.U.pa, 4);
      bind(5, texPb); gl.uniform1i(pr.U.pb, 5);
      bind(6, texPc); gl.uniform1i(pr.U.pc, 6);
      gl.uniform4fv(pr.U.el, ELECTRODE);
      gl.uniform4fv(pr.U.prho, PADDLE_RHO);
      gl.uniform4fv(pr.U.pw, PADDLE_W);
    }
    function pass(to) { gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, to.w, to.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    function mgUse(pr, l) {
      var lv = mg[l];
      gl.useProgram(pr.p);
      gl.uniform2f(pr.U.px, 1 / lv[0].w, 1 / lv[0].h);
      gl.uniform1f(pr.U.h2, HCELL * HCELL * (1 << l) * (1 << l));
      gl.uniform1i(pr.U.t, 2);
    }
    function mgSmooth(l, n) { mgUse(P.smooth, l); var lv = mg[l]; for (var i = 0; i < n; i++) { bind(2, lv[0]); pass(lv[1]); lv.reverse(); } }
    function vcycle(l) {
      if (l === mg.length - 1) { mgSmooth(l, PRM.MG_COARSE); return; }
      mgSmooth(l, PRM.MG_SMOOTH);
      mgUse(P.restrict, l + 1);
      gl.uniform2f(P.restrict.U.pf, 1 / mg[l][0].w, 1 / mg[l][0].h);
      gl.uniform1f(P.restrict.U.hf2, HCELL * HCELL * (1 << l) * (1 << l));
      bind(2, mg[l][0]); pass(mg[l + 1][0]);
      vcycle(l + 1);
      mgUse(P.prolong, l);
      bind(2, mg[l][0]); bind(7, mg[l + 1][0]); gl.uniform1i(P.prolong.U.c, 7);
      pass(mg[l][1]); mg[l].reverse();
      mgSmooth(l, PRM.MG_SMOOTH);
    }
    var flow = 0, last = null, prof = null;

    return {
      take: take,
      setTake: function (tk) { this.take = tk; P.out = outFor(tk); },
      simType: simType === gl.FLOAT ? 'float' : 'half float',
      unit: function () { return (this.radius || Math.min(canvas.width, canvas.height) * 0.5) * 0.94; },
      profiles: function () { return prof; },
      wave: function () { return wave; },
      /** Return the fluid to rest without rebuilding anything. */
      reset: function () {
        [st[0], st[1], dye[0], dye[1]].forEach(function (t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); });
        wave.eta.fill(0); wave.prev.fill(0); wave.phase = []; wave.byId = {}; flow = 0; last = null; prof = null;
      },
      /** Advance the fluid by one fixed step of session time under drive `d`. */
      step: function (d, ds) {
        last = d;
        prof = buildProfiles(d.profile);
        waveStep(wave, prof, ds);
        upload(4, texPa, prof.pa); upload(5, texPb, prof.pb); upload(6, texPc, prof.pc);
        // 1 vorticity
        common(P.adv, ds);
        bind(2, st[0]); gl.uniform1i(P.adv.U.s, 2);
        gl.uniform1fv(P.adv.U.xi, d.xi);
        gl.uniform1f(P.adv.U.nu, PRM.NU_0);
        var pv = new Float32Array(12);
        prof.pent.forEach(function (e, i) { pv[i * 4] = e.rho; pv[i * 4 + 1] = e.amp; pv[i * 4 + 2] = wave.phase[e.outer] - wave.phase[e.inner]; pv[i * 4 + 3] = e.lnxe; });
        for (var pi = prof.pent.length; pi < 3; pi++) pv[pi * 4] = -99;
        gl.uniform4fv(P.adv.U.pent, pv);
        pass(st[1]); st.reverse();
        // 2 streamfunction
        for (var cyc = 0; cyc < PRM.MG_CYCLES; cyc++) vcycle(0);
        // 3 tracers
        common(P.dye, ds);
        bind(2, st[0]); gl.uniform1i(P.dye.U.s, 2);
        bind(3, dye[0]); gl.uniform1i(P.dye.U.dye, 3);
        var sv = new Float32Array(32), ns = Math.min(8, prof.src.length);
        for (var j = 0; j < ns; j++) { sv[j * 4] = prof.src[j].rho; sv[j * 4 + 1] = prof.src[j].ang; sv[j * 4 + 2] = prof.src[j].n; sv[j * 4 + 3] = prof.src[j].str; }
        gl.uniform1f(P.dye.U.srcN, ns);
        gl.uniform4fv(P.dye.U.src, sv);
        var sb = new Float32Array(16);
        for (j = 0; j < ns; j++) { sb[j * 2] = prof.src[j].wind; sb[j * 2 + 1] = prof.src[j].len; }
        gl.uniform2fv(P.dye.U.srcB, sb);
        gl.uniform1fv(P.dye.U.heat, d.heat);
        gl.uniform1f(P.dye.U.lock, d.profile.lock || 0);
        pass(dye[1]); dye.reverse();
      },
      /** Draw the current state. `view` is the rho that sits at the edge of the vortex circle. `pal` (optional) is the look's palette: sRGB triples 0..1 under
       *  space, sea, accent, gold, paper, ink. Colour only. */
      draw: function (view, off, pal) {
        var d = last, U = P.out.U;
        gl.useProgram(P.out.p);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(U.res, canvas.width, canvas.height);
        gl.uniform1f(U.unit, this.unit());
        gl.uniform2f(U.off, off ? off[0] : 0, off ? off[1] : 0);
        gl.uniform1i(U.noise, 0); gl.uniform1i(U.hash, 1);
        bind(2, dye[0]); gl.uniform1i(U.dye, 2);
        gl.uniform2f(U.sim, 0, SPAN);
        for (var pk in PALETTE) {
          var pv = pal && pal[pk] ? pal[pk].map(toLinear) : PALETTE[pk];
          gl.uniform3f(U['c' + pk.charAt(0).toUpperCase() + pk.slice(1)], pv[0], pv[1], pv[2]);
        }
        gl.uniform1f(U.view, view);
        gl.uniform1f(U.rot, 0);
        gl.uniform2f(U.flow, flow - Math.floor(flow), flow + 0.5 - Math.floor(flow + 0.5));
        var rg = new Float32Array(8), sk = new Float32Array(8), nr = prof ? Math.min(8, prof.rings.length) : 0;
        for (var i = 0; i < 8; i++) { rg[i] = i < nr ? prof.rings[i] : 99; sk[i] = i < nr ? prof.skins[i] : 0; }
        // Beyond the outermost confirmed rhythm the levels are the four fixed bands of the frequency
        // axis, so measured unorganised activity has water to show in before any peak is confirmed.
        var conf = nr, lastRho = nr ? rg[nr - 1] : -1e9;
        var inner = conf > 0 ? prof.inner : rhoOf(BAND_EDGES[3]) - rhoOf(BAND_EDGES[4]);
        for (var bi = 3; bi >= 0 && nr < 8; bi--) {
          var edge = rhoOf(BAND_EDGES[bi]);
          if (edge > lastRho + 1.0) { rg[nr] = edge; sk[nr] = SKIN_OF_BAND[bi]; nr++; }
        }
        gl.uniform1fv(U.ring, rg); gl.uniform1fv(U.skin, sk);
        gl.uniform1f(U.ringN, nr);
        gl.uniform1f(U.ringC, conf);
        gl.uniform1f(U.inner, inner);
        gl.uniform2f(U.span, conf ? rg[0] - inner : rg[0] - inner, conf ? rg[conf - 1] + 0.1 : rg[nr - 1] + 0.1);
        gl.uniform1f(U.n, d ? d.members.length : 0);
        gl.uniform1f(U.b, d && d.tanpRef > 0 ? 1 / d.tanpRef : 3.27);
        gl.uniform1f(U.coh, d ? d.coh : 0);
        gl.uniform1f(U.oct, d ? d.octv : 0);
        gl.uniform1f(U.both, d ? Math.min(d.coh, d.octv) : 0);
        gl.uniform1f(U.pres, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      /** Read a field back for tests: 'state' (W, psi) or 'dye' (r, g, b). Float32Array, SIM_W x SIM_H x 4. */
      read: function (which) {
        var t = which === 'dye' ? dye[0] : st[0];
        var out = new Float32Array(SIM_W * SIM_H * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        gl.readPixels(0, 0, SIM_W, SIM_H, gl.RGBA, gl.FLOAT, out);
        return out;
      },
      destroy: function () { var e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); },
    };
  }

  root.Vortex = {
    TAKES: TAKES, create: create, waveStep: waveStep, sampleDrive: sampleDrive, buildProfiles: buildProfiles, rhoOf: rhoOf, PHI: PHI, PRM: PRM,
    GAMMA: GAMMA, SIM: { W: SIM_W, H: SIM_H, SPAN: SPAN, STEP_HZ: PRM.STEP_HZ },
  };
})(typeof window !== 'undefined' ? window : globalThis);

// Added by sync-vortex: the lab file attaches `Vortex` to the global; re-export it as a module.
export const Vortex = (typeof window !== 'undefined' ? window : globalThis).Vortex;
