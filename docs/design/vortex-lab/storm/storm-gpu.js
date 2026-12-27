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
  const PARAMS = ['dx', 'dt', 'g', 'eps', 'f', 'h0', 'H1', 'H2', 'cd', 'ce', 'mu', 'nu', 'nuB', 'thE1', 'thE2', 'thB0', 'dThS', 'beta', 'tauRad', 'tauC', 'nu4', 'tauSeed', 'vSeed', 'rSeed', 'cw', 'tauSea', 'patchR', 'thS0', 'seedS', 'mld', 'open_', 'gust', 'buoy', 'pad1_', 'pad2_', 'pad3_'];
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
// Warm moist surface air (c.r, from rest) is lighter: lower pressure for the boundary layer over it.
vec3 LIGHT(vec4 c){ return vec3(-buoy * 0.5 * g * h0 * c.r / 300.0, 0.0, 0.0); }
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
  vec3 K = 0.25 * (Uc * Uc + inE * Ue * Ue + Vc * Vc + inN * Vn * Vn) + PHI(bC) + LIGHT(cC);
  // Vorticity at this cell's south-west corner.
  vec3 Z = p.x > 0 && p.y > 0 ? (Vc - Vw - (Uc - Us)) / dx : vec3(0.0);
  vec3 visc = vec3(nuB, nu, nu), ou = vec3(0.0), ov = vec3(0.0);
  float idx2 = 1.0 / (dx * dx);
  if (p.x > 0) {
    vec4 cW = texelFetch(T2, p - ivec2(1, 0), 0);
    vec3 vbar = 0.25 * (Vc + Vw + Vn + Vnw);
    vec3 Zn = p.y < n - 1 ? (Vn - Vnw - (Un - Uc)) / dx : Z;
    vec3 Kw = 0.25 * (Uw * Uw + Uc * Uc + Vw * Vw + inN * Vnw * Vnw) + PHI(bW) + LIGHT(cW);
    vec3 r = (f + 0.5 * (Z + Zn)) * vbar - (K - Kw) / dx + visc * (Ue + Uw + Un + Us - 4.0 * Uc) * idx2;
    float wf = 0.5 * (cC.b + cW.b), Qf = 0.5 * (cC.g + cW.g), wup = max(0.0, wf), wdn = max(0.0, -wf);
    r.x += (-cd * (length(vec2(Uc.x, vbar.x) + steer) * (Uc.x + steer.x) - length(steer) * steer.x) + wdn * (Uc.y - Uc.x)) / h0;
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
    vec3 Ks = 0.25 * (Us * Us + inE * Use * Use + Vs * Vs + Vc * Vc) + PHI(bS) + LIGHT(cS);
    vec3 r = -(f + 0.5 * (Z + Ze)) * ubar - (K - Ks) / dx + visc * (Ve + Vw + Vn + Vs - 4.0 * Vc) * idx2;
    float wf = 0.5 * (cC.b + cS.b), Qf = 0.5 * (cC.g + cS.g), wup = max(0.0, wf), wdn = max(0.0, -wf);
    r.x += (-cd * (length(vec2(ubar.x, Vc.x) + steer) * (Vc.x + steer.y) - length(steer) * steer.y) + wdn * (Vc.y - Vc.x)) / h0;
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
  float uc = 0.5 * (a0.r + aE.r), vc = 0.5 * (a0.g + aN.g), spd = length(vec2(uc, vc) + steer);
  float phi1 = g * (h.x + eps * h.y), full = thB0 + t.r, sst = t.a;
  float th = t.r + dt * (-(uc * 0.5 * (tE.r - tW.r) + vc * 0.5 * (tN.r - tS.r)) / dx + wdn * (thE1 - full) / h0 + ce * (spd + gust) * (thS0 + sst - dThS * phi1 - full) / h0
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
  // High cloud also thins where the upper air spreads apart, as a real outflow sheet does: the same ice over
  // more sea. (It is not thickened where that air draws together, which would pile it up at the open edge.)
  // Four readings half a cell apart: a wall of rain one cell wide has no stair steps in it.
  const SOFT = `
vec4 soft(sampler2D T, vec2 p){ vec2 e = 0.5 / vec2(textureSize(T, 0)); return 0.25 * (textureLod(T, p + e, 0.0) + textureLod(T, p - e, 0.0) + textureLod(T, p + vec2(e.x, -e.y), 0.0) + textureLod(T, p + vec2(-e.x, e.y), 0.0)); }
`;
  const FS_CLOUD = HEAD + SOFT + `
uniform sampler2D Cl, D0, D1, W0, W1, W2, G; uniform float ph0, rFull, rDeep, kLow, kMid, clK, dtT, tauLo, tauHi, kLo, kHi, kB, cMax, cMaxHi, kS, dWarm, tauWarm, r0, r1;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
void main(){
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(Cl, 0));
  vec4 mv = texture(W0, uv) * dtT / (float(n) * dx), a = soft(W1, uv); vec3 b = soft(W2, uv).rgb;
  vec2 lo = mv.xy, hi = mv.zw;
  float cl = texture(Cl, uv - lo).r, ch = texture(Cl, uv - hi).g, rain = a.g, moist = max(0.0, b.r);
  // The open edge: cloud carried out of the storm's surroundings fades over a few hours.
  float s = max(0.0, (2.0 * length(uv - 0.5) - 0.6) / 0.4), edge = exp(-dtT / 5400.0 * s * s * 4.0);
  // Cloud water saturates: heavy rain cannot pile cloud up without limit.
  // The warm core: where the lower layer is pressed thin the column is warm and dry, and cloud evaporates
  // (fast in the centre of a strong storm, hardly at all in a weak one or far out).
  float warm = max(0.0, -b.g) / dWarm, ev = exp(-dtT / tauWarm * warm * warm * warm * warm);
  // Weak rain is not a sheet: it falls from separate cloud clusters some tens of km wide that cover part of the sea,
  // more of it the harder it rains. The model gives how much rain; a fixed pattern carried by its wind gives where
  // the clusters stand, and each lasts as long as the pattern does. Heavy rain, as in an eyewall, covers everything.
  float w0 = 1.0 - abs(2.0 * ph0 - 1.0), full = 1.0 - exp(-rain / rFull);
  // The lightest rain comes from many small ones, and they gather into fewer, larger ones as it grows.
  #define CL(D, k, c, l) textureLod(G, (k * (uv - lo + texture(D, uv - lo).xy) + c) / 2.0, l).rg
  vec2 c2 = mix(CL(D1, clK, 0.37, 4.0), CL(D0, clK, 0.0, 4.0), w0), c3 = mix(CL(D1, 2.7 * clK, 0.71, 4.5), CL(D0, 2.7 * clK, 0.13, 4.5), w0);
  float grown = smoothstep(0.02, 0.35, rain), q = mix(0.52, -0.25, full), soften = mix(0.22, 0.12, grown);
  float spot = mix(0.3 * c2.g + 0.45 * c3.g + 0.25 * c3.r, 0.55 * c2.g + 0.25 * c2.r + 0.2 * c3.g, grown);
  // The pattern can leave a chance gap, like a false eye, over the middle of a weak storm. Where the model rains much
  // harder than about 50 km around, a second pattern fills such a gap with smaller clusters, more of them as the rain
  // grows; it only fills, so the edge stays as ragged as before. The rule ends as the centre deepens (the lower layer
  // 250 to 450 m thinner, winds of about 8 to 13 m/s): from there on an eye is the model's own to make.
  float near = 0.0;
  for (int k = 0; k < 8; k++) { float g = 0.7853982 * float(k); near += texture(W1, uv + 8.0 / float(n) * vec2(cos(g), sin(g))).g / 8.0; }
  vec2 c5 = mix(CL(D1, 3.3 * clK, 0.23, 4.0), CL(D0, 3.3 * clK, 0.59, 4.0), w0);
  spot = max(spot, (0.9 * c5.g + mix(0.08, kMid, smoothstep(0.08, 0.12, rain))) * smoothstep(0.2, 0.6, (rain - near) / (rain + 1e-4)) * smoothstep(-450.0, -250.0, b.g));
  // Air that rises but rains little makes low cloud first; only harder rain reaches up into the ice.
  float deep = rain / (rain + rDeep), shallow = kLow * min(1.0, rain / 0.01) * (1.0 - deep);
  rain *= mix(smoothstep(q - soften, q + 0.12, spot) / max(0.3, full), 1.0, full);
  // Showers smaller than a cell of the model: they rise where the surface air is warmer and moister than around
  // it, so they line up along the arms the model winds. Fair-weather cloud gathers there too, and clears between.
  float arm = clamp(b.b / 1.2, -1.0, 1.0), shower = moist > 0.0 ? smoothstep(0.25, 1.0, arm) * min(1.0, moist / 4.0) * smoothstep(8.0, 17.0, a.r) : 0.0;
  float fair = kB * moist * max(0.0, 0.35 + 1.1 * arm);
  float thin = exp(-0.5 * dtT * max(0.0, a.b) * 1e-4);
  o0 = vec4(edge * (cl * exp(-dtT / tauLo) * ev + dtT * (kLo * rain + shallow + fair + kS * shower) * max(0.0, 1.0 - cl / cMax)), edge * (ch * exp(-dtT / tauHi) * ev * thin + dtT * (kHi * deep * rain + 0.35 * kS * shower) * max(0.0, 1.0 - ch / cMaxHi)), 0.0, 1.0);
  o1 = r0 > 0.5 ? vec4(0.0) : vec4(texture(D0, uv - lo).xy - lo, texture(D0, uv - hi).zw - hi);
  o2 = r1 > 0.5 ? vec4(0.0) : vec4(texture(D1, uv - lo).xy - lo, texture(D1, uv - hi).zw - hi);
}`;

  // What the picture needs from the model, at cell centres: W0 = the low wind in xy, and in zw the wind that carries
  // high cloud. That cloud is kilometres deep and reaches down into the lower layer, which turns with the storm, so
  // it rides ALOFT parts of the upper wind to 1 - ALOFT of the lower.
  // W1 = (surface wind speed, rain, how fast the upper air spreads apart in 1e-4 / s, 0); W2 = (surface heat, lower layer depth, from rest).
  const FS_WIND = HEAD + `
uniform sampler2D T0, T1, T2; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
const float ALOFT = 0.7;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), e = cl(p + ivec2(1, 0)), u = cl(p + ivec2(0, 1));
  vec4 a = texelFetch(T0, p, 0), b = texelFetch(T1, p, 0), c = texelFetch(T2, p, 0);
  vec2 lo = 0.5 * vec2(a.b + texelFetch(T0, e, 0).b, a.a + texelFetch(T0, u, 0).a), hi = 0.5 * vec2(b.r + texelFetch(T1, e, 0).r, b.g + texelFetch(T1, u, 0).g) + shear;
  o0 = vec4(lo, mix(lo, hi, ALOFT));
  o1 = vec4(length(a.rg), max(0.0, c.g), 1e4 * ALOFT * (texelFetch(T1, e, 0).r - b.r + texelFetch(T1, u, 0).g - b.g) / dx, 1.0);
  // How much warmer and moister the surface air is here than around it: the model winds it into long spiral arms.
  float ring = 0.0;
  for (int k = 0; k < 16; k++) { float g = 0.3926991 * float(k); ring += texelFetch(T2, cl(p + ivec2(round((k % 2 == 0 ? 6.0 : 10.0) * vec2(cos(g), sin(g))))), 0).r; }
  o2 = vec4(c.r, b.b, c.r - ring / 16.0, 1.0);
}`;

  // The fixed grain patterns, worked out once; both repeat after GRAIN_SPAN units.
  //   r: heaped cloud, the cauliflower tops of rising air (cell noise, four sizes)
  //   g: drawn-out cloud, ice and thin sheets (smooth noise, its finest sizes folded into fibres, five sizes)
  const GRAIN_PX = 2048, GRAIN_SPAN = 2;
  const FS_GRAIN = `#version 300 es
precision highp float; precision highp int; out vec4 o; // without highp int a phone chip may keep 16 bits, and the hash below becomes all zeros: a lattice
uvec2 pcg(uvec2 v){ v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; return v ^ (v >> 16u); }
vec2 h(vec2 c, float m, uint s){ return vec2(pcg(uvec2(mod(c, m)) + s * 977u) & 65535u) / 65535.0; }
float cell(vec2 p, float m, uint s){ vec2 i = floor(p), f = p - i; float d = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = vec2(x, y), q = c + h(i + c, m, s) - f; d = min(d, dot(q, q)); } return 1.0 - min(1.0, sqrt(d)); }
float gn(vec2 p, float m, uint s){ vec2 i = floor(p), f = p - i, w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define G(x, y) dot(h(i + vec2(x, y), m, s) * 2.0 - 1.0, f - vec2(x, y))
  return mix(mix(G(0.0, 0.0), G(1.0, 0.0), w.x), mix(G(0.0, 1.0), G(1.0, 1.0), w.x), w.y); }
void main(){
  vec2 u = gl_FragCoord.xy / ${GRAIN_PX}.0; float a = 0.0, b = 0.0, k = 0.5, m = 24.0;
  for (uint q = 0u; q < 4u; q++) { a += k * cell(u * m, m, q + 1u); k *= 0.5; m *= 2.0; }
  k = 0.5; m = 12.0;
  for (uint q = 0u; q < 5u; q++) { float x = gn(u * m, m, q + 11u); b += k * (q < 3u ? 0.5 + 0.9 * x : 0.9 - 1.3 * abs(x)); k *= 0.55; m *= 2.1 - 0.1 * float(q % 2u); m = floor(m); }
  o = vec4(clamp((a / 0.9375 - 0.32) / 0.5, 0.0, 1.0), clamp((b - 0.42) / 0.6, 0.0, 1.0), 0.0, 1.0);
}`;

  // Cloud tops over the part of the sea in view, one texel per pixel of the picture:
  //   (thickness of high cloud, thickness of low cloud, height of the top / 16 km, sea ruffle)
  // Cloud is carried on between cloud passes by the same winds ("since": seconds since the last one), so it
  // glides from one pass to the next instead of hopping.
  const VIEW = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec2 res, off; uniform float view, radius;
vec2 uvAt(vec2 px){ return 0.5 + (px - 0.5 * res - off) / (2.0 * radius) * view; }
`;
  const FS_TOPS = VIEW + SOFT + `
uniform sampler2D Cl, D0, D1, W0, W1, W2, G; uniform float ph0, since; uniform vec3 lod; out vec4 o;
#define GR(p, l) textureLod(G, (p) / ${GRAIN_SPAN}.0, l).rg
// Cloud with cover c where the grain is g: broken when thin, closed when thick, soft at its edges.
float body(float c, float g){ float t = 0.8 * (1.0 - c) * (1.0 - c); return mix(smoothstep(0.0, 0.75, (g - t) / (1.0 - t)), 1.0, c * c) * c; }
void main(){
  vec2 uv = uvAt(gl_FragCoord.xy); o = vec4(0.0);
  if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) return;
  vec4 mv = textureLod(W0, uv, 0.0) * since, a = textureLod(D0, uv, 0.0), b = textureLod(D1, uv, 0.0);
  vec2 ul = uv - mv.xy, uh = uv - mv.zw, m = soft(W1, uv).rg;
  float w0 = 1.0 - abs(2.0 * ph0 - 1.0), w1 = 1.0 - w0, nrm = inversesqrt(w0 * w0 + w1 * w1);
  // Where the wind has drawn the pattern out into threads it is smoothed away: real cloud mixes, it is not scratched.
  // How much finer the pattern is here than when it was laid down, as mip levels:
  // Measured over the model's own cells, so that it changes smoothly over the picture.
  vec2 e = 1.0 / vec2(textureSize(D0, 0)), X = vec2(e.x, 0.0), Y = vec2(0.0, e.y);
  #define SLOPE4(D, d) ((textureLod(D, uv + d, 0.0) - textureLod(D, uv - d, 0.0)) / (2.0 * (d.x + d.y)))
  #define FINER(gx, gy) (3.0 * max(0.0, log2(max(length(vec2(1.0, 0.0) + gx), length(vec2(0.0, 1.0) + gy))) - 0.5))
  vec4 ax = SLOPE4(D0, X), ay = SLOPE4(D0, Y), bx = SLOPE4(D1, X), by = SLOPE4(D1, Y);
  vec4 th = vec4(FINER(ax.xy, ay.xy), FINER(bx.xy, by.xy), FINER(ax.zw, ay.zw), FINER(bx.zw, by.zw));
  #define TWO(k, U, A, B, c, l, t) (0.5 + (w0 * (GR(k * (U + A) + c, l + t.x) - 0.5) + w1 * (GR(k * (U + B) + c + 0.37, l + t.y) - 0.5)) * nrm)
  vec2 gl = clamp(TWO(7.0, ul, a.xy, b.xy, 0.0, lod.y, th.xy), 0.0, 1.0), gh = clamp(TWO(1.0, uh, a.zw, b.zw, 0.61, lod.x, th.zw), 0.0, 1.0);
  float low = textureLod(Cl, ul, 0.0).r, high = textureLod(Cl, uh, 0.0).g;
  // How hard it is raining here: heaped tops where air is rising, smooth ice where it only spreads.
  // Along the model's warm, moist arms showers reach up into the shield and stand out of it; between them it sinks.
  float arm = clamp(soft(W2, uv).b / 1.2, -1.0, 1.0), up = max(1.0 - exp(-m.y / 0.06), 0.8 * max(0.0, arm));
  float cL = 1.0 - exp(-1.1 * low), cH = 1.0 - exp(-1.15 * high);
  // Low cloud comes in clumps as well as in single heads.
  float clump = TWO(1.9, ul, a.xy, b.xy, 0.23, lod.z, th.xy).g, dL = body(cL * smoothstep(0.15, 0.85, clump + 0.35 * cL), gl.r), ice = mix(gh.g, gh.r, 0.55 * up), tr = 0.72 * (1.0 - cH);
  float dH = cH * mix(smoothstep(0.0, 0.5, (ice - tr) / (1.0 - tr)), 1.0, cH * cH * cH * cH);
  float tH = 34.0 * dH * dH * dH + 5.0 * dH * (0.35 + 1.1 * gh.g), tL = 40.0 * dL * dL + 12.0 * dL;
  float hH = 0.60 + 0.26 * cH + 0.16 * up * (gh.r - 0.4) + 0.05 * (gh.g - 0.5) + 0.075 * arm, hL = 0.06 + cL * (0.10 + 0.13 * gl.r);
  float aH = 1.0 - exp(-0.7 * tH), aL = 1.0 - exp(-0.7 * tL);
  o = vec4(tH, tL, mix(hL * aL, hH, aH), (1.0 - exp(-m.x * m.x / 40.0)) * smoothstep(0.35, 0.95, gl.g));
}`;

  // The picture, as from above in morning light: sea, low cloud, high cloud. Brightness follows how much
  // sunlight a cloud of that thickness sends back; the sun is a real direction, so tall cloud throws shadows
  // on what lies below it, into the eye too.
  const FS_DRAW = VIEW + `
uniform sampler2D Tp; uniform vec3 cSea, cCloud, cSheen; uniform float kmPx; out vec4 o;
const vec2 SUN = vec2(-0.76, 0.65); const float SLOPE = 0.62;   // toward the sun, and its height (rise over run)
vec4 tp(vec2 px, float l){ return textureLod(Tp, px / res, l); }
void main(){
  vec2 px = gl_FragCoord.xy; vec4 c = tp(px, 0.0);
  const float KM = 16.0; float h = c.b * KM;
  // Light on the slope of the top, from its near and its wider shape.
  vec2 g1 = vec2(tp(px + vec2(1.0, 0.0), 0.0).b - tp(px - vec2(1.0, 0.0), 0.0).b, tp(px + vec2(0.0, 1.0), 0.0).b - tp(px - vec2(0.0, 1.0), 0.0).b) * KM / (2.0 * kmPx);
  vec2 g2 = vec2(tp(px + vec2(5.0, 0.0), 2.0).b - tp(px - vec2(5.0, 0.0), 2.0).b, tp(px + vec2(0.0, 5.0), 2.0).b - tp(px - vec2(0.0, 5.0), 2.0).b) * KM / (10.0 * kmPx);
  vec3 L = normalize(vec3(SUN, SLOPE)), N = normalize(vec3(-(0.45 * g1 + 0.8 * g2), 1.0));
  float lit = mix(1.0, max(0.0, dot(N, L)) / L.z, clamp((c.r + c.g) / 12.0, 0.15, 1.0));   // a thin sheet lets light through and shows little relief
  // Walk toward the sun: is something taller in the way?
  float reach = (KM - h) / SLOPE / kmPx, sh = 0.0, jit = fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
  for (int k = 0; k < 10; k++) {
    float f = (float(k) + 0.35 + 0.65 * jit) / 10.0, d = reach * f * f + 1.0;
    vec4 q = tp(px + SUN * d, clamp(log2(d * 0.12), 0.0, 4.0));
    // A thin sheet casts a faint shadow, however high it is.
    sh = max(sh, clamp((q.b * KM - (h + d * kmPx * SLOPE)) / (0.6 + 0.08 * d * kmPx), 0.0, 1.0) * (1.0 - exp(-0.12 * (q.r + q.g))));
  }
  float sun = 1.0 - 0.85 * sh;
  // Open sky above: less of it down in a hole or a gap between tops.
  float sky = clamp(1.0 - 1.1 * max(0.0, tp(px, 5.0).b - c.b) - 0.35 * max(0.0, tp(px, 3.0).b - c.b), 0.25, 1.0);
  vec3 warm = vec3(1.0, 0.965, 0.90), blue = vec3(0.60, 0.74, 0.95);
  vec3 light = warm * (0.86 * sun) * min(lit, 1.35) + blue * (0.36 * sky);
  vec3 col = mix(cSea * 1.2, cSheen, 0.30 * c.a) * (0.55 + 0.45 * sun);
  float rL = c.g / (c.g + 3.2), rH = c.r / (c.r + 3.2);
  col = mix(col, cCloud * light * 0.97, rL);
  col = mix(col, cCloud * light, rH);
  col = col / (1.0 + max(0.0, max(col.r, max(col.g, col.b)) - 0.9) * 0.55);
  o = vec4(col, 1.0);
}`;

  // Every sampler name has its own texture unit, set once.
  const UNITS = { T0: 0, T1: 1, T2: 2, A0: 3, A1: 4, B: 5, C: 6, S0: 7, S1: 8, S2: 9, F0: 10, F1: 11, Cl: 0, D0: 1, D1: 2, W0: 3, W1: 4, G: 5, W2: 6, Tp: 0 };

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
    const prog = (fs) => { const p = gl.createProgram(), f = sh(gl.FRAGMENT_SHADER, fs); gl.attachShader(p, vs); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); jobs.push({ p, f }); return p; };
    const pForce = prog(FS_FORCE), pMom = prog(FS_MOM), pMass = prog(FS_MASS), pFilt = prog(FS_FILT), pCloud = prog(FS_CLOUD), pWind = prog(FS_WIND), pTops = prog(FS_TOPS), pDraw = prog(FS_DRAW), pGrain = prog(FS_GRAIN);
    const locs = new Map();
    for (const { p, f } of jobs) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p) || 'the storm could not be set up');
      gl.useProgram(p);
      const l = {}, count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let k = 0; k < count; k++) { const name = gl.getActiveUniform(p, k).name, at = gl.getUniformLocation(p, name); if (!at) continue; l[name] = at; if (name in UNITS) gl.uniform1i(at, UNITS[name]); }
      locs.set(p, l);
      const block = gl.getUniformBlockIndex(p, 'Par');
      if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, block, 0);
    }
    const tex = (w, inner, type, filter, wrap) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, w, 0, inner === gl.RG16F ? gl.RG : gl.RGBA, type, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE); return t; };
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
    const W = target([soft(n), soft(n), soft(n)], n);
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
    const grain = target([tex(GRAIN_PX, gl.RG16F, gl.HALF_FLOAT, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT)], GRAIN_PX);
    run(pGrain, grain); bind(0, grain.t[0]); gl.generateMipmap(gl.TEXTURE_2D);

    // The cloud pass's own constants.
    gl.useProgram(pCloud);
    const cloudC = { dtT: CLOUD_EVERY * P.dt, tauLo: P.tauLo || 14400, tauHi: P.tauHi || 25000, kLo: P.kLo || 1.5e-4, kHi: P.kHi || 1.1e-3, cMaxHi: P.cMaxHi || 5, rFull: P.rFull || 0.15, rDeep: P.rDeep || 0.05, kLow: P.kLow || 2e-4, kMid: P.kMid || 0.27, clK: P.clK || 3, kS: P.kS || 2e-4, kB: P.kB || 5.5e-6, cMax: P.cMax || 1.6, dWarm: P.dWarm || 1500, tauWarm: P.tauWarm || 3600 };
    for (const k in cloudC) gl.uniform1f(locs.get(pCloud)[k], cloudC[k]);
    // The grain's two records are cleared in turn, each once per GRAIN_PASSES cloud passes, half a period apart.
    const GRAIN_PASSES = 2 * Math.max(1, Math.round((P.grainT || 32400) / (2 * CLOUD_EVERY * P.dt)));

    /** The cloud tops of the last picture, made to the canvas's size. */
    let tops = null;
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
        wind();
        bind3(0, cl.t); bind(3, W.t[0]); bind(4, W.t[1]); bind(6, W.t[2]); bind(5, grain.t[0]);
        gl.useProgram(pCloud);
        gl.uniform1f(locs.get(pCloud).ph0, (cpass % GRAIN_PASSES) / GRAIN_PASSES);
        gl.uniform1f(locs.get(pCloud).r0, cpass % GRAIN_PASSES === 0 ? 1 : 0); gl.uniform1f(locs.get(pCloud).r1, (cpass + GRAIN_PASSES / 2) % GRAIN_PASSES === 0 ? 1 : 0);
        run(pCloud, cl2);
        const x = cl; cl = cl2; cl2 = x;
      }
    }
    function wind() { if (windAt !== count) { windAt = count; bind3(0, cur.t); run(pWind, W); } }
    /**
     * Draw the storm to the canvas. o.view: share of the model's width shown across the circle of
     * `radius` pixels (1 = all of it); o.off: pixel offset; colours are linear-ish sRGB 0..1 triples.
     */
    function draw(o) {
      o = o || {};
      wind();
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const view = o.view || 0.8, radius = o.radius || Math.min(w, h) / 2, off = o.off || [0, 0], part = (count % CLOUD_EVERY) / CLOUD_EVERY;
      const see = (p) => { const l = locs.get(p); gl.useProgram(p); gl.uniform2f(l.res, w, h); gl.uniform2f(l.off, off[0], off[1]); gl.uniform1f(l.view, view); gl.uniform1f(l.radius, radius); return l; };
      if (!tops || tops.w !== w || tops.h !== h) {
        if (tops) { gl.deleteTexture(tops.t); gl.deleteFramebuffer(tops.f); }
        const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
        gl.texStorage2D(gl.TEXTURE_2D, Math.min(6, Math.floor(Math.log2(Math.max(w, h))) + 1), gl.RGBA16F, w, h);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        const f = target([x], 0); tops = { t: x, f: f.f, w, h };
      }
      let l = see(pTops);
      gl.uniform1f(l.ph0, ((cpass % GRAIN_PASSES) + part) / GRAIN_PASSES);
      gl.uniform1f(l.since, part * CLOUD_EVERY * P.dt / (n * P.dx));
      // Grain texels per screen pixel, as a mip level, for the two scales the patterns are used at.
      const lod = (k) => Math.max(0, Math.log2(k * GRAIN_PX / GRAIN_SPAN * view / (2 * radius)));
      gl.uniform3f(l.lod, lod(1), lod(7), lod(1.9));
      bind3(0, cl.t); bind(3, W.t[0]); bind(4, W.t[1]); bind(6, W.t[2]); bind(5, grain.t[0]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tops.f); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
      bind(0, tops.t); gl.generateMipmap(gl.TEXTURE_2D);
      l = see(pDraw);
      gl.uniform3fv(l.cSea, o.sea || [0.027, 0.082, 0.137]); gl.uniform3fv(l.cCloud, o.cloud || [0.96, 0.975, 0.985]); gl.uniform3fv(l.cSheen, o.sheen || [0.10, 0.42, 0.50]);
      gl.uniform1f(l.kmPx, n * P.dx / 1000 * view / (2 * radius));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.drawArrays(gl.TRIANGLES, 0, 3);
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
