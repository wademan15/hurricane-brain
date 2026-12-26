/**
 * Storm model on the graphics card (WebGL2). The same equations, in the same order, as the lab
 * reference storm2d.js, so the two can be compared number for number (see gpu-check.cjs).
 *
 * State lives in three float textures, one texel per grid cell:
 *   T0 = (ub, vb, u1, v1)   T1 = (u2, v2, h1 - H1, h2 - H2)   T2 = (thB - thB0, Q, w, sea cooling)
 * Depths and heat are stored as departures from rest so that single precision is enough.
 *
 * Written to be cheap, because a session second is 450 steps: the constants sit in one uniform block that is
 * uploaded only when the drive changes; what depends on place and drive alone (warm patches, the open edge, the
 * seed swirl) is worked out once per drive into a texture; every neighbour is read once per pass; and the state
 * at the start of a step is kept by turning three sets of textures round, not by copying.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StormGPU = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VS = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

  // One block of constants for every pass (std140: floats pack in order, then two vec2, then the patches).
  const PARAMS = ['dx', 'dt', 'g', 'eps', 'f', 'h0', 'H1', 'H2', 'cd', 'ce', 'mu', 'nu', 'nuB', 'thE1', 'thE2', 'thB0', 'dThS', 'beta', 'tauRad', 'tauC', 'nu4', 'tauSeed', 'vSeed', 'rSeed', 'cw', 'tauSea', 'patchR', 'thS0', 'seedS', 'mld', 'open_', 'pad_'];
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
const int n = __N__;
layout(std140) uniform Par { float ${PARAMS.join(', ')}; vec2 shear, steer; vec4 pt[16]; };
ivec2 cl(ivec2 p){ return clamp(p, ivec2(0), ivec2(n - 1)); }
`;

  // Forcing: what depends only on place and on the drive, worked out once each time the drive changes.
  //   F0 = (heat of the warm and cool patches K/s, share kept at the open edge, seed wind at the x face, at the y face)
  //   F1 = (the seed's direction at the x face, at the y face)
  const FS_FORCE = HEAD + `
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
float seedWind(float r){ float x = r / rSeed, e = r / (6.0 * rSeed); return vSeed * 2.0 * x / (1.0 + x * x) * exp(-e * e); }
void main(){
  vec2 q = floor(gl_FragCoord.xy); float c = float(n) / 2.0;
  vec2 X = (q + 0.5 - c) * dx, Xu = vec2(q.x - c, q.y + 0.5 - c) * dx, Xv = vec2(q.x + 0.5 - c, q.y - c) * dx;
  float s = max(0.0, (length(X) / (c * dx) - 0.86) / 0.14), heat = 0.0;
  for (int k = 0; k < 16; k++) { vec2 d = X - pt[k].xy; heat += pt[k].z * exp(-dot(d, d) / (patchR * patchR)); }
  float ru = length(Xu) + 1.0, rv = length(Xv) + 1.0;
  o0 = vec4(heat, 1.0 / (1.0 + dt * s * s / 600.0), seedS * seedWind(ru), seedS * seedWind(rv));
  o1 = vec4(vec2(-Xu.y, Xu.x) / ru, vec2(-Xv.y, Xv.x) / rv);
}`;

  // Pass A: winds of the three layers, from the old state. Each vec3 holds (boundary layer, lower, upper).
  const FS_MOM = HEAD + `
uniform sampler2D T0, T1, T2, F0, F1;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
#define AT(P, ta, tb, U, V) vec4 ta = texelFetch(T0, P, 0), tb = texelFetch(T1, P, 0); vec3 U = vec3(ta.r, ta.b, tb.r), V = vec3(ta.g, ta.a, tb.g);
vec3 PHI(vec4 t){ float lo = g * (t.b + eps * t.a); return vec3(lo, lo, g * (t.b + t.a)); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  // The cell and its neighbours, each read once (names are compass points; held at the edge).
  AT(p, aC, bC, Uc, Vc)
  AT(cl(p + ivec2(1, 0)), aE, bE, Ue, Ve)
  AT(cl(p - ivec2(1, 0)), aW, bW, Uw, Vw)
  AT(cl(p + ivec2(0, 1)), aN, bN, Un, Vn)
  AT(cl(p - ivec2(0, 1)), aS, bS, Us, Vs)
  AT(cl(p + ivec2(-1, 1)), aNW, bNW, Unw, Vnw)
  AT(cl(p + ivec2(1, -1)), aSE, bSE, Use, Vse)
  vec4 cC = texelFetch(T2, p, 0), f0 = texelFetch(F0, p, 0), f1 = texelFetch(F1, p, 0);
  // Nothing blows through the far walls.
  float inE = p.x < n - 1 ? 1.0 : 0.0, inN = p.y < n - 1 ? 1.0 : 0.0;
  vec3 K = 0.25 * (Uc * Uc + inE * Ue * Ue + Vc * Vc + inN * Vn * Vn) + PHI(bC);
  // Vorticity at this cell's south-west corner.
  vec3 Z = p.x > 0 && p.y > 0 ? (Vc - Vw - (Uc - Us)) / dx : vec3(0.0);
  vec3 visc = vec3(nuB, nu, nu), ou = vec3(0.0), ov = vec3(0.0);
  float idx2 = 1.0 / (dx * dx);
  if (p.x > 0) {
    vec4 cW = texelFetch(T2, p - ivec2(1, 0), 0);
    vec3 vbar = 0.25 * (Vc + Vw + Vn + Vnw);
    vec3 Zn = p.y < n - 1 ? (Vn - Vnw - (Un - Uc)) / dx : Z;
    vec3 Kw = 0.25 * (Uw * Uw + Uc * Uc + Vw * Vw + inN * Vnw * Vnw) + PHI(bW);
    vec3 r = (f + 0.5 * (Z + Zn)) * vbar - (K - Kw) / dx + visc * (Ue + Uw + Un + Us - 4.0 * Uc) * idx2;
    float wf = 0.5 * (cC.b + cW.b), Qf = 0.5 * (cC.g + cW.g), wup = max(0.0, wf), wdn = max(0.0, -wf);
    r.x += (-cd * length(vec2(Uc.x, vbar.x)) * Uc.x + wdn * (Uc.y - Uc.x)) / h0;
    r.y += mu * (Uc.z - Uc.y) / (H1 + 0.5 * (bC.b + bW.b));
    r.z += (min(wup, Qf) * (Uc.x - Uc.z) + (max(0.0, Qf - wup) + mu) * (Uc.y - Uc.z)) / (eps * (H2 + 0.5 * (bC.a + bW.a)));
    r.z -= (shear.x * (Ue.z - Uw.z) + shear.y * (Un.z - Us.z)) / (2.0 * dx);
    if (seedS > 0.0) r.xy += max(vec2(0.0), f0.b - (Uc.xy * f1.x + vbar.xy * f1.y)) / tauSeed * f1.x;
    ou = Uc + dt * r;
  }
  if (p.y > 0) {
    vec4 cS = texelFetch(T2, p - ivec2(0, 1), 0);
    vec3 ubar = 0.25 * (Uc + Ue + Us + Use);
    vec3 Ze = p.x < n - 1 ? (Ve - Vc - (Ue - Use)) / dx : Z;
    vec3 Ks = 0.25 * (Us * Us + inE * Use * Use + Vs * Vs + Vc * Vc) + PHI(bS);
    vec3 r = -(f + 0.5 * (Z + Ze)) * ubar - (K - Ks) / dx + visc * (Ve + Vw + Vn + Vs - 4.0 * Vc) * idx2;
    float wf = 0.5 * (cC.b + cS.b), Qf = 0.5 * (cC.g + cS.g), wup = max(0.0, wf), wdn = max(0.0, -wf);
    r.x += (-cd * length(vec2(Vc.x, ubar.x)) * Vc.x + wdn * (Vc.y - Vc.x)) / h0;
    r.y += mu * (Vc.z - Vc.y) / (H1 + 0.5 * (bC.b + bS.b));
    r.z += (min(wup, Qf) * (Vc.x - Vc.z) + (max(0.0, Qf - wup) + mu) * (Vc.y - Vc.z)) / (eps * (H2 + 0.5 * (bC.a + bS.a)));
    r.z -= (shear.x * (Ve.z - Vw.z) + shear.y * (Vn.z - Vs.z)) / (2.0 * dx);
    if (seedS > 0.0) r.xy += max(vec2(0.0), f0.a - (ubar.xy * f1.z + Vc.xy * f1.w)) / tauSeed * f1.w;
    ov = Vc + dt * r;
  }
  ou *= f0.g; ov *= f0.g;
  o0 = vec4(ou.x, ov.x, ou.y, ov.y);
  o1 = vec4(ou.z, ov.z, 0.0, 0.0);
}`;

  // Pass B: rising air at the top of the boundary layer from its new winds; rain answers with a lag; then the
  // depths of the two layers, the heat of the boundary layer and the sea.
  const FS_MASS = HEAD + `
uniform sampler2D A0, A1, T1, T2, F0;
layout(location = 0) out vec4 o; layout(location = 1) out vec4 oB;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), pE = cl(p + ivec2(1, 0)), pW = cl(p - ivec2(1, 0)), pN = cl(p + ivec2(0, 1)), pS = cl(p - ivec2(0, 1));
  float inE = p.x < n - 1 ? 1.0 : 0.0, inN = p.y < n - 1 ? 1.0 : 0.0;
  vec4 a0 = texelFetch(A0, p, 0), aE = inE * texelFetch(A0, pE, 0), aN = inN * texelFetch(A0, pN, 0), f0 = texelFetch(F0, p, 0);
  vec2 b0 = texelFetch(A1, p, 0).rg; float bE = inE * texelFetch(A1, pE, 0).r, bN = inN * texelFetch(A1, pN, 0).g;
  vec2 h = texelFetch(T1, p, 0).ba, hE = texelFetch(T1, pE, 0).ba, hW = texelFetch(T1, pW, 0).ba, hN = texelFetch(T1, pN, 0).ba, hS = texelFetch(T1, pS, 0).ba;
  vec4 t = texelFetch(T2, p, 0), tE = texelFetch(T2, pE, 0), tW = texelFetch(T2, pW, 0), tN = texelFetch(T2, pN, 0), tS = texelFetch(T2, pS, 0);
  float w = -h0 * (aE.r - a0.r + aN.g - a0.g) / dx;
  float s2 = thE2 + beta * h.y;
  float eta = clamp(1.0 + (thB0 + t.r - s2) / max(1.0, s2 - thE1), 0.0, 4.0);
  float Q = t.g + dt * ((w > 0.0 ? eta * w : 0.0) - t.g) / tauC;
  float wup = max(0.0, w), wdn = max(0.0, -w);
  // What flows out of the cell, for (lower, upper). The west and south winds are zero on the near walls.
  vec2 H = 2.0 * vec2(H1, H2);
  vec2 flux = 0.5 * (vec2(aE.b, bE) * (H + h + hE) - vec2(a0.b, b0.r) * (H + h + hW) + vec2(aN.a, bN) * (H + h + hN) - vec2(a0.a, b0.g) * (H + h + hS)) / dx;
  float a1 = h.x + dt * (-flux.x - (Q - wup) - wdn - h.x / tauRad);
  float a2 = h.y + dt * (-flux.y - (shear.x * (hE.y - hW.y) + shear.y * (hN.y - hS.y)) / (2.0 * dx) + Q / eps - h.y / tauRad);
  float uc = 0.5 * (a0.r + aE.r), vc = 0.5 * (a0.g + aN.g), spd = length(vec2(uc, vc));
  float phi1 = g * (h.x + eps * h.y), full = thB0 + t.r, sst = t.a;
  float th = t.r + dt * (-(uc * 0.5 * (tE.r - tW.r) + vc * 0.5 * (tN.r - tS.r)) / dx + wdn * (thE1 - full) / h0 + ce * (spd + 1.0) * (thS0 + sst - dThS * phi1 - full) / h0
    + nuB * (tE.r + tW.r + tN.r + tS.r - 4.0 * t.r) / (dx * dx) + f0.r);
  float nsst = sst + dt * (-cw * spd * spd * spd / mld - sst / tauSea
    + (steer.x > 0.0 ? steer.x * (tE.a - sst) : steer.x * (sst - tW.a)) / dx + (steer.y > 0.0 ? steer.y * (tN.a - sst) : steer.y * (sst - tS.a)) / dx);
  if (open_ > 0.5) { a1 *= f0.g; a2 *= f0.g; }
  o = vec4(a1, a2, th, nsst); oB = vec4(w, Q, eta, 0.0);
}`;

  // Pass C: remove two-grid-point ripple (del-4, thirteen points) from the new winds and heat, then blend with
  // the state at the start of the step (the Runge-Kutta stage weights).
  const FS_FILT = HEAD + `
uniform sampler2D A0, A1, C, B, S0, S1, S2;
uniform float wa, wb;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
#define AT(T, x, y) texelFetch(T, cl(p + ivec2(x, y)), 0)
#define BIL(T, c) (20.0 * c - 8.0 * (AT(T, 1, 0) + AT(T, -1, 0) + AT(T, 0, 1) + AT(T, 0, -1)) + 2.0 * (AT(T, 1, 1) + AT(T, -1, 1) + AT(T, 1, -1) + AT(T, -1, -1)) + AT(T, 2, 0) + AT(T, -2, 0) + AT(T, 0, 2) + AT(T, 0, -2))
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a0 = texelFetch(A0, p, 0), a1 = texelFetch(A1, p, 0), c = texelFetch(C, p, 0), b = texelFetch(B, p, 0);
  if (nu4 > 0.0 && p.x > 0 && p.y > 0 && p.x < n - 1 && p.y < n - 1) {
    float k4 = dt * nu4 / (dx * dx * dx * dx);
    vec4 d0 = BIL(A0, a0), d1 = BIL(A1, a1), dc = BIL(C, c);
    a0 -= k4 * d0; a1.rg -= k4 * d1.rg; c.b -= k4 * dc.b;
  }
  vec4 s0 = texelFetch(S0, p, 0), s1 = texelFetch(S1, p, 0), s2 = texelFetch(S2, p, 0);
  o0 = wa * s0 + wb * a0;
  o1 = wa * s1 + wb * vec4(a1.rg, c.rg);
  o2 = vec4(wa * s2.r + wb * c.b, wa * s2.g + wb * b.g, b.r, wa * s2.a + wb * c.a);
}`;

  // Cloud: two tracers carried by the model's own winds (semi-Lagrangian). Rain makes cloud, and warm
  // moist surface air makes thin low cloud; low cloud rides the lower layer's wind, high cloud the
  // upper layer's outflow; both thin out with time. It is a picture of where the model's rain and
  // moist air have been carried, and feeds nothing back.
  // Fine grain: detail smaller than a cell is a fixed pattern looked up at where the air came from.
  // D0 and D1 hold how far the air at each point has been carried (low wind in xy, high wind in zw)
  // since that record was last cleared; the two are cleared in turn and cross-faded, so the pattern
  // flows with the wind without being wound up for ever. The grain is an approximation; where it
  // shows and how it is drawn out are the model's rain and wind.
  const FS_CLOUD = HEAD + `
uniform sampler2D Cl, D0, D1, T0, T1, T2; uniform float dtT, tauLo, tauHi, kLo, kHi, kB, cMax, dWarm, tauWarm, r0, r1;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
vec4 F(sampler2D T, vec2 g){ vec2 b = floor(g), f = g - b; ivec2 p = ivec2(b), hi = ivec2(n - 1);
  return mix(mix(texelFetch(T, clamp(p, ivec2(0), hi), 0), texelFetch(T, clamp(p + ivec2(1, 0), ivec2(0), hi), 0), f.x),
             mix(texelFetch(T, clamp(p + ivec2(0, 1), ivec2(0), hi), 0), texelFetch(T, clamp(p + ivec2(1, 1), ivec2(0), hi), 0), f.x), f.y); }
void main(){
  vec2 m = vec2(textureSize(Cl, 0)), uv = gl_FragCoord.xy / m, g = uv * float(n);
  // Winds sit on cell faces: x winds at (i, j + 1/2), y winds at (i + 1/2, j).
  vec4 ax = F(T0, g - vec2(0.0, 0.5)), ay = F(T0, g - vec2(0.5, 0.0));
  vec4 bx = F(T1, g - vec2(0.0, 0.5)), by = F(T1, g - vec2(0.5, 0.0));
  float L = float(n) * dx;
  vec2 lo = vec2(ax.b, ay.a) * dtT / L, hi = (vec2(bx.r, by.g) + shear) * dtT / L;
  float cl = texture(Cl, uv - lo).r, ch = texture(Cl, uv - hi).g;
  vec4 t2 = F(T2, g - 0.5);
  float rain = max(0.0, t2.g), moist = max(0.0, t2.r);
  float edge = 1.0 - smoothstep(0.62, 0.96, 2.0 * length(uv - 0.5));
  // Cloud water saturates: heavy rain cannot pile cloud up without limit.
  // The warm core: where the lower layer is pressed thin the column is warm and dry, and cloud evaporates
  // (fast in the centre of a strong storm, hardly at all in a weak one or far out).
  float warm = max(0.0, -F(T1, g - 0.5).b) / dWarm, ev = exp(-dtT / tauWarm * warm * warm * warm * warm);
  o0 = vec4(mix(cl * exp(-dtT / tauLo) * ev + dtT * (kLo * rain + kB * moist) * max(0.0, 1.0 - cl / cMax), 0.0, 1.0 - edge), mix(ch * exp(-dtT / tauHi) * ev + dtT * kHi * rain * max(0.0, 1.0 - ch / cMax), 0.0, 1.0 - edge), 0.0, 1.0);
  o1 = r0 > 0.5 ? vec4(0.0) : vec4(texture(D0, uv - lo).xy - lo, texture(D0, uv - hi).zw - hi);
  o2 = r1 > 0.5 ? vec4(0.0) : vec4(texture(D1, uv - lo).xy - lo, texture(D1, uv - hi).zw - hi);
}`;

  // The wind the picture needs, at cell centres: W0 = low wind in xy and high wind in zw, W1 = surface wind speed.
  const FS_WIND = HEAD + `
uniform sampler2D T0, T1; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), e = cl(p + ivec2(1, 0)), u = cl(p + ivec2(0, 1));
  vec4 a = texelFetch(T0, p, 0), b = texelFetch(T1, p, 0);
  o0 = vec4(0.5 * (a.b + texelFetch(T0, e, 0).b), 0.5 * (a.a + texelFetch(T0, u, 0).a), 0.5 * (b.r + texelFetch(T1, e, 0).r) + shear.x, 0.5 * (b.g + texelFetch(T1, u, 0).g) + shear.y);
  o1 = vec4(length(a.rg), 0.0, 0.0, 1.0);
}`;

  // The fixed grain pattern, worked out once: four sizes of smooth noise that repeat after GRAIN_SPAN units.
  const GRAIN_PX = 2048, GRAIN_SPAN = 2;
  const FS_GRAIN = `#version 300 es
precision highp float; out vec4 o;
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p, float m, float s){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  #define H(x, y) h2(mod(i + vec2(x, y), m) + s)
  return mix(mix(H(0.0, 0.0), H(1.0, 0.0), f.x), mix(H(0.0, 1.0), H(1.0, 1.0), f.x), f.y); }
void main(){
  vec2 u = gl_FragCoord.xy / ${GRAIN_PX}.0;
  o = vec4(0.42 * vn(u * 28.0, 28.0, 0.0) + 0.30 * vn(u * 66.0, 66.0, 7.0) + 0.18 * vn(u * 158.0, 158.0, 3.0) + 0.10 * vn(u * 380.0, 380.0, 1.0));
}`;

  // The picture, as from above: sea, wind sheen on it, low cloud, high cloud lit from one side.
  // Cloud is carried on between cloud passes by the same winds ("since": seconds since the last one), so it
  // glides from one pass to the next instead of hopping.
  const FS_DRAW = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D Cl, D0, D1, W0, W1, G; uniform vec2 res, off; uniform float view, radius, ph0, since; uniform vec3 cSea, cCloud, cSheen, lod; out vec4 o;
#define GR(p, l) textureLod(G, (p) / ${GRAIN_SPAN}.0, l).r
// Cover: thin cloud shows only where the grain is high (broken cloud), thick cloud is overcast.
float cov(float amt, float k, float g){ float a = 1.0 - exp(-k * amt), t = 0.95 - 1.2 * a; return a * smoothstep(t - 0.16, t + 0.16, g) * (0.78 + 0.22 * g); }
vec2 Dn(vec2 uv, vec4 mv, float w0, float w1, float nrm){
  vec2 ul = uv - mv.xy, uh = uv - mv.zw;
  float cl = textureLod(Cl, ul, 0.0).r, ch = textureLod(Cl, uh, 0.0).g;
  vec4 a = textureLod(D0, uv, 0.0), b = textureLod(D1, uv, 0.0);
  float gl = 0.5 + (w0 * (GR(ul + a.xy, lod.x) - 0.5) + w1 * (GR(ul + b.xy + 0.37, lod.x) - 0.5)) * nrm;
  float gh = 0.5 + (w0 * (GR(1.7 * (uh + a.zw) + 0.61, lod.y) - 0.5) + w1 * (GR(1.7 * (uh + b.zw) + 0.13, lod.y) - 0.5)) * nrm;
  return vec2(cov(cl, 1.3, clamp(0.5 + 2.2 * (gl - 0.5), 0.0, 1.0)), cov(ch, 1.8, clamp(0.5 + 2.2 * (gh - 0.5), 0.0, 1.0)));
}
float Hc(vec2 d){ return d.x + 1.6 * d.y; }
void main(){
  vec2 uv = 0.5 + (gl_FragCoord.xy - 0.5 * res - off) / (2.0 * radius) * view;
  vec3 col = cSea;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
    vec4 mv = textureLod(W0, uv, 0.0) * since;
    float wind = textureLod(W1, uv, 0.0).r;
    float w0 = 1.0 - abs(2.0 * ph0 - 1.0), w1 = 1.0 - w0, nrm = inversesqrt(w0 * w0 + w1 * w1);
    col = mix(col, cSheen, 0.55 * pow(clamp(wind / 60.0, 0.0, 1.0), 0.8));
    // The sea shows the model's wind: a fixed ruffle pattern, carried by the model's low wind (the same record that
    // carries the cloud grain) and as bright as the wind there is strong. Still air draws nothing.
    vec2 us = uv - mv.xy, sa = textureLod(D0, uv, 0.0).xy, sb = textureLod(D1, uv, 0.0).xy;
    float ruf = 0.5 + (w0 * (GR(2.6 * (us + sa) + 0.23, lod.z) - 0.5) + w1 * (GR(2.6 * (us + sb) + 0.71, lod.z) - 0.5)) * nrm;
    col = mix(col, cSheen, (1.0 - exp(-wind * wind / 30.0)) * (0.08 + 0.42 * smoothstep(0.34, 0.74, ruf)));
    vec2 c = Dn(uv, mv, w0, w1, nrm);
    float e = 1.2 * view / (2.0 * radius);
    vec2 grad = vec2(Hc(Dn(uv + vec2(e, 0.0), mv, w0, w1, nrm)), Hc(Dn(uv + vec2(0.0, e), mv, w0, w1, nrm))) - Hc(c);
    float light = clamp(0.82 + 0.6 * dot(grad, normalize(vec2(-1.0, 1.0))), 0.5, 1.0);
    col = mix(col, cCloud * 0.80 * light, 0.9 * c.x);
    col = mix(col, cCloud * light, c.y);
  }
  o = vec4(col, 1.0);
}`;

  // Every sampler name has its own texture unit, set once.
  const UNITS = { T0: 0, T1: 1, T2: 2, A0: 3, A1: 4, B: 5, C: 6, S0: 7, S1: 8, S2: 9, F0: 10, F1: 11, Cl: 0, D0: 1, D1: 2, W0: 3, W1: 4, G: 5 };
  const CLOUD_UNITS = { Cl: 3, D0: 4, D1: 5 };

  /**
   * gl: a WebGL2 context. S: a state made by storm2d.create (its P and its arrays are the start).
   * Returns { step(drive), draw(o), read(), requestRead(), pollRead(), reset(), destroy(), P }.
   */
  function create(gl, S) {
    const P = S.P, n = P.n, N = n * n;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('float render targets are not available');
    // All programs are handed over first and asked about afterwards, so the driver can compile them side by side.
    const jobs = [];
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src.replace('__N__', String(n))); gl.compileShader(s); return s; };
    const vs = sh(gl.VERTEX_SHADER, VS);
    const prog = (fs, units) => { const p = gl.createProgram(), f = sh(gl.FRAGMENT_SHADER, fs); gl.attachShader(p, vs); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); jobs.push({ p, f, units: Object.assign({}, UNITS, units) }); return p; };
    const pForce = prog(FS_FORCE), pMom = prog(FS_MOM), pMass = prog(FS_MASS), pFilt = prog(FS_FILT), pCloud = prog(FS_CLOUD, CLOUD_UNITS), pWind = prog(FS_WIND), pDraw = prog(FS_DRAW), pGrain = prog(FS_GRAIN);
    const locs = new Map();
    for (const { p, f, units } of jobs) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p) || 'the storm could not be set up');
      gl.useProgram(p);
      const l = {}, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let k = 0; k < count; k++) { const name = gl.getActiveUniform(p, k).name, at = gl.getUniformLocation(p, name); if (!at) continue; l[name] = at; if (name in units) gl.uniform1i(at, units[name]); }
      locs.set(p, l);
      const block = gl.getUniformBlockIndex(p, 'Par');
      if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, block, 0);
    }
    const tex = (w, inner, type, filter, wrap) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, w, 0, inner === gl.R16F ? gl.RED : gl.RGBA, type, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE); return t; };
    const field = () => tex(n, gl.RGBA32F, gl.FLOAT, gl.NEAREST);
    const target = (t, w) => { const f = gl.createFramebuffer(), at = t.map((_, k) => gl.COLOR_ATTACHMENT0 + k); gl.bindFramebuffer(gl.FRAMEBUFFER, f); t.forEach((x, k) => gl.framebufferTexture2D(gl.FRAMEBUFFER, at[k], gl.TEXTURE_2D, x, 0)); gl.drawBuffers(at); return { t, f, w, at }; };
    const pack = (a, b, c, d, off) => { const o = new Float32Array(4 * N); for (let q = 0; q < N; q++) { o[4 * q] = a[q] - off[0]; o[4 * q + 1] = b[q] - off[1]; o[4 * q + 2] = c[q] - off[2]; o[4 * q + 3] = d[q] - off[3]; } return o; };
    const begin = [pack(S.ub, S.vb, S.u1, S.v1, [0, 0, 0, 0]), pack(S.u2, S.v2, S.h1, S.h2, [0, 0, P.H1, P.H2]), pack(S.thB, S.Q, S.w, S.sst, [P.thB0, 0, 0, 0])];
    const sets = [0, 1, 2].map(() => target([field(), field(), field()], n));
    const A = target([field(), field()], n), M = target([field(), field()], n), F = target([field(), field()], n);
    // Cloud tracers: a finer half-float texture, advanced every CLOUD_EVERY steps.
    const CLOUD_EVERY = 12, m = n * (P.cloudScale || 4);
    const soft = (w) => tex(w, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR);
    let cl = target([soft(m), soft(m), soft(m)], m), cl2 = target([soft(m), soft(m), soft(m)], m);
    const W = target([soft(n), soft(n)], n);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    const par = new Float32Array(PARAMS.length + 4 + 64), ubo = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo); gl.bufferData(gl.UNIFORM_BUFFER, par.byteLength, gl.DYNAMIC_DRAW);

    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const tiled = /adreno|mali|powervr|xclipse|apple/i.test(info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '');
    const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
    const bind3 = (unit, t) => { for (let k = 0; k < t.length; k++) bind(unit + k, t[k]); };
    /** Run a program over every cell of a target. The old contents are never needed: saying so spares a phone's tiled chip loading them (on desktop chips it only costs time). */
    function run(p, to) {
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, to.w, to.w);
      if (tiled) gl.invalidateFramebuffer(gl.FRAMEBUFFER, to.at);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // The grain pattern.
    const grain = target([tex(GRAIN_PX, gl.R16F, gl.HALF_FLOAT, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT)], GRAIN_PX);
    run(pGrain, grain); bind(0, grain.t[0]); gl.generateMipmap(gl.TEXTURE_2D);

    // The cloud pass's own constants.
    gl.useProgram(pCloud);
    const cloudC = { dtT: CLOUD_EVERY * P.dt, tauLo: P.tauLo || 14400, tauHi: P.tauHi || 43200, kLo: P.kLo || 1.5e-4, kHi: P.kHi || 3e-4, kB: P.kB || 5e-6, cMax: P.cMax || 1.6, dWarm: P.dWarm || 1500, tauWarm: P.tauWarm || 3600 };
    for (const k in cloudC) gl.uniform1f(locs.get(pCloud)[k], cloudC[k]);
    // The grain's two records are cleared in turn, each once per GRAIN_PASSES cloud passes, half a period apart.
    const GRAIN_PASSES = 2 * Math.max(1, Math.round((P.grainT || 5400) / (2 * CLOUD_EVERY * P.dt)));

    let cur, a, b, cpass, count, t, last, windAt;
    /** Back to the state it was made with, keeping the compiled programs. */
    function reset() {
      [cur, a, b] = sets; cpass = 0; count = 0; t = S.t || 0; last = null; windAt = -1;
      begin.forEach((d, k) => { bind(0, cur.t[k]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.FLOAT, d); });
      gl.clearColor(0, 0, 0, 0);
      for (const c of [cl, cl2]) { gl.bindFramebuffer(gl.FRAMEBUFFER, c.f); gl.clear(gl.COLOR_BUFFER_BIT); }
      dropRead();
      setDrive({});
    }

    function setDrive(drive) {
      const D = drive == null ? {} : typeof drive === 'number' ? { sea: drive } : drive;
      for (let k = 0; k < PARAMS.length; k++) { const key = PARAMS[k], v = key in P && typeof D[key] === 'number' && key !== 'dx' && key !== 'dt' ? D[key] : P[key]; par[k] = v || 0; }
      par[PARAMS.indexOf('thS0')] = D.sea == null ? P.thS0 : D.sea;
      par[PARAMS.indexOf('seedS')] = D.seed || 0;
      par[PARAMS.indexOf('open_')] = P.open ? 1 : 0;
      const at = PARAMS.length;
      par.fill(0, at);
      if (D.shear) { par[at] = D.shear[0]; par[at + 1] = D.shear[1]; }
      if (D.steer) { par[at + 2] = D.steer[0]; par[at + 3] = D.steer[1]; }
      const pts = D.patches || [];
      for (let k = 0; k < Math.min(16, pts.length); k++) { par[at + 4 + 4 * k] = pts[k].x; par[at + 5 + 4 * k] = pts[k].y; par[at + 6 + 4 * k] = pts[k].a; }
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, par);
      run(pForce, F);
    }

    // One forward step from `from` into `to`, blended with the state at the start of the step by (wa, wb).
    function stage(from, to, wa, wb) {
      bind3(0, from.t);
      run(pMom, A);
      bind3(3, A.t);
      run(pMass, M);
      bind(6, M.t[0]); bind(5, M.t[1]);
      gl.useProgram(pFilt); gl.uniform1f(locs.get(pFilt).wa, wa); gl.uniform1f(locs.get(pFilt).wb, wb);
      run(pFilt, to);
    }
    /** `drive`: the sea's heat (K) or the same object storm2d.step takes. Pass a new object when a value changes. */
    function step(drive) {
      if (last === null || drive !== last.drive) { setDrive(drive); last = { drive }; }
      bind3(10, F.t); bind3(7, cur.t);
      stage(cur, a, 0, 1); stage(a, b, 0.75, 0.25); stage(b, a, 1 / 3, 2 / 3);
      const s = cur; cur = a; a = s;
      t += P.dt;
      if (++count % CLOUD_EVERY === 0) {
        cpass++;
        bind3(0, cur.t); bind3(3, cl.t);
        gl.useProgram(pCloud);
        gl.uniform1f(locs.get(pCloud).r0, cpass % GRAIN_PASSES === 0 ? 1 : 0); gl.uniform1f(locs.get(pCloud).r1, (cpass + GRAIN_PASSES / 2) % GRAIN_PASSES === 0 ? 1 : 0);
        run(pCloud, cl2);
        const x = cl; cl = cl2; cl2 = x;
      }
    }
    /**
     * Draw the storm to the canvas. o.view: share of the model's width shown across the circle of
     * `radius` pixels (1 = all of it); o.off: pixel offset; colours are linear-ish sRGB 0..1 triples.
     */
    function draw(o) {
      o = o || {};
      if (windAt !== count) { windAt = count; bind(0, cur.t[0]); bind(1, cur.t[1]); run(pWind, W); }
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, l = locs.get(pDraw);
      const view = o.view || 0.8, radius = o.radius || Math.min(w, h) / 2, off = o.off || [0, 0], part = (count % CLOUD_EVERY) / CLOUD_EVERY;
      gl.useProgram(pDraw); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      gl.uniform2f(l.res, w, h); gl.uniform2f(l.off, off[0], off[1]); gl.uniform1f(l.view, view); gl.uniform1f(l.radius, radius);
      gl.uniform3fv(l.cSea, o.sea || [0.027, 0.082, 0.137]); gl.uniform3fv(l.cCloud, o.cloud || [0.96, 0.975, 0.985]); gl.uniform3fv(l.cSheen, o.sheen || [0.10, 0.42, 0.50]);
      gl.uniform1f(l.ph0, ((cpass % GRAIN_PASSES) + part) / GRAIN_PASSES);
      gl.uniform1f(l.since, part * CLOUD_EVERY * P.dt / (n * P.dx));
      // Grain texels per screen pixel, as a mip level, for the three scales the pattern is used at.
      const lod = (k) => Math.max(0, Math.log2(k * GRAIN_PX / GRAIN_SPAN * view / (2 * radius)));
      gl.uniform3f(l.lod, lod(1), lod(1.7), lod(2.6));
      bind3(0, cl.t); bind3(3, W.t); bind(5, grain.t[0]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function destroy() { const e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); }

    const NAMES = [['ub', 'vb', 'u1', 'v1'], ['u2', 'v2', 'h1', 'h2'], ['thB', 'Q', 'w', 'sst']], OFF = [[0, 0, 0, 0], [0, 0, P.H1, P.H2], [P.thB0, 0, 0, 0]];
    const unpack = (out, k, px) => NAMES[k].forEach((nm, c) => { const x = out[nm] || (out[nm] = new Float64Array(N)); for (let q = 0; q < N; q++) x[q] = px[4 * q + c] + OFF[k][c]; });
    /** Every field, now. Waits for the graphics card: for checks. */
    function read() {
      const out = { t, P }, px = new Float32Array(4 * N);
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.f);
      for (let k = 0; k < 3; k++) { gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px); unpack(out, k, px); }
      return out;
    }
    // The same without waiting: ask, and collect the answer a frame or more later. One question at a time.
    const BYTES = 16 * N, pbo = gl.createBuffer(), got = new Float32Array(4 * N), seen = {};
    let asked = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, 3 * BYTES, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    function dropRead() { if (asked) gl.deleteSync(asked.sync); asked = null; }
    function requestRead() {
      if (asked) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.f); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      for (let k = 0; k < 3; k++) { gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, k * BYTES); }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      asked = { sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t };
      gl.flush();
    }
    /** The state asked for, or null while it is on its way. The arrays are reused by the next answer. */
    function pollRead() {
      if (!asked || gl.getSyncParameter(asked.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      for (let k = 0; k < 3; k++) { gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, k * BYTES, got); unpack(seen, k, got); }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      seen.t = asked.t; seen.P = P;
      dropRead();
      return seen;
    }
    reset();
    return { P, step, draw, read, requestRead, pollRead, reset, destroy, tex: () => cur.t, time: () => t };
  }

  return { create };
});
