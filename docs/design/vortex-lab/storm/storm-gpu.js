/**
 * Storm model on the graphics card (WebGL2). The same equations, in the same order, as the lab
 * reference storm2d.js, so the two can be compared number for number (see gpu-check.cjs).
 *
 * State lives in three float textures, one texel per grid cell:
 *   T0 = (ub, vb, u1, v1)   T1 = (u2, v2, h1 - H1, h2 - H2)   T2 = (thB - thB0, Q, w, eta)
 * Depths and heat are stored as departures from rest so that single precision is enough.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StormGPU = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VS = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

  const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
uniform int n;
uniform float dx, dt, g, eps, f, h0, H1, H2, cd, ce, mu, nu, nuB, thE1, thE2, thB0, dThS, beta, tauRad, tauC, nu4, thS0, open_;
ivec2 cl(ivec2 p){ return clamp(p, ivec2(0), ivec2(n - 1)); }
float sponge(ivec2 p){
  float c = float(n) / 2.0, half_ = 0.5 * float(n) * dx;
  float r = length(vec2((float(p.x) + 0.5 - c) * dx, (float(p.y) + 0.5 - c) * dx)) / half_;
  float s = max(0.0, (r - 0.86) / 0.14);
  return 1.0 / (1.0 + dt * s * s / 600.0);
}
`;

  // Pass A: winds of the three layers, from the old state.
  const FS_MOM = HEAD + `
uniform sampler2D T0, T1, T2;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
float U(int l, ivec2 p){ return l == 0 ? texelFetch(T0, p, 0).r : l == 1 ? texelFetch(T0, p, 0).b : texelFetch(T1, p, 0).r; }
float V(int l, ivec2 p){ return l == 0 ? texelFetch(T0, p, 0).g : l == 1 ? texelFetch(T0, p, 0).a : texelFetch(T1, p, 0).g; }
float PHI(int l, ivec2 p){ vec4 t = texelFetch(T1, p, 0); return l == 2 ? g * (t.b + t.a) : g * (t.b + eps * t.a); }
float KE(int l, ivec2 p){
  float u = U(l, p), v = V(l, p);
  float ue = p.x < n - 1 ? U(l, p + ivec2(1, 0)) : 0.0, vn = p.y < n - 1 ? V(l, p + ivec2(0, 1)) : 0.0;
  return 0.25 * (u * u + ue * ue + v * v + vn * vn);
}
float Z(int l, ivec2 p){
  if (p.x <= 0 || p.y <= 0) return 0.0;
  return (V(l, p) - V(l, p - ivec2(1, 0)) - (U(l, p) - U(l, p - ivec2(0, 1)))) / dx;
}
// Exchange terms of each layer. dir 0: the x wind, dir 1: the y wind. p0 is the cell on the other side of the face.
float EX(int l, int dir, ivec2 p, ivec2 p0, float self, float other){
  vec4 a2 = texelFetch(T2, p, 0), b2 = texelFetch(T2, p0, 0);
  float wf = 0.5 * (a2.b + b2.b);
  if (l == 0) {
    float wdn = max(0.0, -wf), spd = length(vec2(self, other));
    float up = dir == 0 ? U(1, p) : V(1, p);
    return -cd * spd * self / h0 + wdn * (up - self) / h0;
  }
  if (l == 1) {
    float hf = H1 + 0.5 * (texelFetch(T1, p, 0).b + texelFetch(T1, p0, 0).b);
    float top = dir == 0 ? U(2, p) : V(2, p);
    return mu * (top - self) / hf;
  }
  float wup = max(0.0, wf), Qf = 0.5 * (a2.g + b2.g);
  float hh = eps * (H2 + 0.5 * (texelFetch(T1, p, 0).a + texelFetch(T1, p0, 0).a));
  float bl = dir == 0 ? U(0, p) : V(0, p), lo = dir == 0 ? U(1, p) : V(1, p);
  return (min(wup, Qf) * (bl - self) + max(0.0, Qf - wup) * (lo - self) + mu * (lo - self)) / hh;
}
vec2 mom(int l, ivec2 p, float visc){
  vec2 o = vec2(0.0);
  if (p.x > 0) {
    ivec2 w_ = p - ivec2(1, 0);
    float vbar = 0.25 * (V(l, p) + V(l, w_) + V(l, cl(p + ivec2(0, 1))) + V(l, cl(p + ivec2(-1, 1))));
    float zeta = 0.5 * (Z(l, p) + Z(l, cl(p + ivec2(0, 1)))), uu = U(l, p);
    float lap = U(l, cl(p + ivec2(1, 0))) + U(l, w_) + U(l, cl(p + ivec2(0, 1))) + U(l, cl(p - ivec2(0, 1))) - 4.0 * uu;
    o.x = uu + dt * ((f + zeta) * vbar - (PHI(l, p) + KE(l, p) - PHI(l, w_) - KE(l, w_)) / dx + visc * lap / (dx * dx) + EX(l, 0, p, w_, uu, vbar));
  }
  if (p.y > 0) {
    ivec2 s_ = p - ivec2(0, 1);
    float ubar = 0.25 * (U(l, p) + U(l, cl(p + ivec2(1, 0))) + U(l, s_) + U(l, cl(p + ivec2(1, -1))));
    float zeta = 0.5 * (Z(l, p) + Z(l, cl(p + ivec2(1, 0)))), vv = V(l, p);
    float lap = V(l, cl(p + ivec2(1, 0))) + V(l, cl(p - ivec2(1, 0))) + V(l, cl(p + ivec2(0, 1))) + V(l, s_) - 4.0 * vv;
    o.y = vv + dt * (-(f + zeta) * ubar - (PHI(l, p) + KE(l, p) - PHI(l, s_) - KE(l, s_)) / dx + visc * lap / (dx * dx) + EX(l, 1, p, s_, vv, ubar));
  }
  return o * sponge(p);
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  o0 = vec4(mom(0, p, nuB), mom(1, p, nu));
  o1 = vec4(mom(2, p, nu), 0.0, 0.0);
}`;

  // Pass B: rising air at the top of the boundary layer from its new winds; rain answers with a lag.
  const FS_RAIN = HEAD + `
uniform sampler2D A0, T1, T2;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(A0, p, 0);
  float ue = p.x < n - 1 ? texelFetch(A0, p + ivec2(1, 0), 0).r : 0.0, vn = p.y < n - 1 ? texelFetch(A0, p + ivec2(0, 1), 0).g : 0.0;
  float w = -h0 * (ue - a.r + vn - a.g) / dx;
  vec4 t2 = texelFetch(T2, p, 0);
  float s2 = thE2 + beta * texelFetch(T1, p, 0).a;
  float eta = clamp(1.0 + (thB0 + t2.r - s2) / max(1.0, s2 - thE1), 0.0, 4.0);
  float Q = t2.g + dt * ((w > 0.0 ? eta * w : 0.0) - t2.g) / tauC;
  o = vec4(w, Q, eta, 0.0);
}`;

  // Pass C: depths of the two layers and the heat of the boundary layer.
  const FS_MASS = HEAD + `
uniform sampler2D A0, A1, T1, T2, B;
out vec4 o;
float flux(int l, ivec2 p){   // l 1: lower layer (winds in A0.ba, depth T1.b); l 2: upper (A1.rg, T1.a)
  #define UU(q) (l == 1 ? texelFetch(A0, q, 0).b : texelFetch(A1, q, 0).r)
  #define VV(q) (l == 1 ? texelFetch(A0, q, 0).a : texelFetch(A1, q, 0).g)
  #define HH(q) (l == 1 ? H1 + texelFetch(T1, q, 0).b : H2 + texelFetch(T1, q, 0).a)
  float h = HH(p);
  float fe = p.x < n - 1 ? UU(p + ivec2(1, 0)) * 0.5 * (h + HH(p + ivec2(1, 0))) : 0.0;
  float fw = p.x > 0 ? UU(p) * 0.5 * (HH(p - ivec2(1, 0)) + h) : 0.0;
  float fn = p.y < n - 1 ? VV(p + ivec2(0, 1)) * 0.5 * (h + HH(p + ivec2(0, 1))) : 0.0;
  float fs = p.y > 0 ? VV(p) * 0.5 * (HH(p - ivec2(0, 1)) + h) : 0.0;
  return (fe - fw + fn - fs) / dx;
}
float TH(ivec2 q){ return texelFetch(T2, cl(q), 0).r; }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 t1 = texelFetch(T1, p, 0), b = texelFetch(B, p, 0), a0 = texelFetch(A0, p, 0);
  float w = b.r, Q = b.g, wup = max(0.0, w), wdn = max(0.0, -w);
  float a1 = t1.b + dt * (-flux(1, p) - (Q - wup) - wdn - t1.b / tauRad);
  float a2 = t1.a + dt * (-flux(2, p) + Q / eps - t1.a / tauRad);
  float uc = 0.5 * (a0.r + (p.x < n - 1 ? texelFetch(A0, p + ivec2(1, 0), 0).r : 0.0));
  float vc = 0.5 * (a0.g + (p.y < n - 1 ? texelFetch(A0, p + ivec2(0, 1), 0).g : 0.0));
  float spd = length(vec2(uc, vc));
  float t0 = TH(p), dtx = 0.5 * (TH(p + ivec2(1, 0)) - TH(p - ivec2(1, 0))), dty = 0.5 * (TH(p + ivec2(0, 1)) - TH(p - ivec2(0, 1)));
  float lap = TH(p + ivec2(1, 0)) + TH(p - ivec2(1, 0)) + TH(p + ivec2(0, 1)) + TH(p - ivec2(0, 1)) - 4.0 * t0;
  float phi1 = g * (t1.b + eps * t1.a), full = thB0 + t0;
  float th = t0 + dt * (-(uc * dtx + vc * dty) / dx + wdn * (thE1 - full) / h0 + ce * (spd + 1.0) * (thS0 - dThS * phi1 - full) / h0 + nuB * lap / (dx * dx));
  if (open_ > 0.5) { float k = sponge(p); a1 *= k; a2 *= k; }
  o = vec4(a1, a2, th, 0.0);
}`;

  // Pass D: remove two-grid-point ripple (del-4) from the new winds and heat, then blend with the
  // state at the start of the step (the Runge-Kutta stage weights).
  const FS_FILT = HEAD + `
uniform sampler2D A0, A1, C, B, S0, S1, S2;
uniform float wa, wb;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
#define LAP(T, q) (texelFetch(T, cl(q + ivec2(1, 0)), 0) + texelFetch(T, cl(q - ivec2(1, 0)), 0) + texelFetch(T, cl(q + ivec2(0, 1)), 0) + texelFetch(T, cl(q - ivec2(0, 1)), 0) - 4.0 * texelFetch(T, q, 0))
#define BIL(T, q) (LAP(T, q + ivec2(1, 0)) + LAP(T, q - ivec2(1, 0)) + LAP(T, q + ivec2(0, 1)) + LAP(T, q - ivec2(0, 1)) - 4.0 * LAP(T, q))
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a0 = texelFetch(A0, p, 0), a1 = texelFetch(A1, p, 0), c = texelFetch(C, p, 0), b = texelFetch(B, p, 0);
  if (nu4 > 0.0 && p.x > 0 && p.y > 0 && p.x < n - 1 && p.y < n - 1) {
    float k4 = dt * nu4 / (dx * dx * dx * dx);
    a0 -= k4 * BIL(A0, p); a1.rg -= k4 * BIL(A1, p).rg; c.b -= k4 * BIL(C, p).b;
  }
  vec4 s0 = texelFetch(S0, p, 0), s1 = texelFetch(S1, p, 0), s2 = texelFetch(S2, p, 0);
  o0 = wa * s0 + wb * a0;
  o1 = wa * s1 + wb * vec4(a1.rg, c.rg);
  o2 = vec4(wa * s2.r + wb * c.b, wa * s2.g + wb * b.g, b.r, b.b);
}`;

  const PARAMS = ['dx', 'dt', 'g', 'eps', 'f', 'h0', 'H1', 'H2', 'cd', 'ce', 'mu', 'nu', 'nuB', 'thE1', 'thE2', 'thB0', 'dThS', 'beta', 'tauRad', 'tauC', 'nu4'];

  /**
   * gl: a WebGL2 context. S: a state made by storm2d.create (its P and its arrays are the start).
   * Returns { step(sea), read(), tex(), P }.
   */
  function create(gl, S) {
    const P = S.P, n = P.n, N = n * n;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('float render targets are not available');
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const vs = sh(gl.VERTEX_SHADER, VS);
    const prog = (fs) => { const p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    const tex = (data) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, n, 0, gl.RGBA, gl.FLOAT, data || null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
    const fbo = (ts) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); ts.forEach((t, k) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(ts.map((_, k) => gl.COLOR_ATTACHMENT0 + k)); return f; };
    const pack = (a, b, c, d, off) => { const o = new Float32Array(4 * N); for (let q = 0; q < N; q++) { o[4 * q] = a[q] - off[0]; o[4 * q + 1] = b[q] - off[1]; o[4 * q + 2] = c[q] - off[2]; o[4 * q + 3] = d[q] - off[3]; } return o; };
    const set = (d) => { const t = d ? d.map(tex) : [tex(), tex(), tex()]; return { t, f: fbo(t) }; };
    let cur = set([pack(S.ub, S.vb, S.u1, S.v1, [0, 0, 0, 0]), pack(S.u2, S.v2, S.h1, S.h2, [0, 0, P.H1, P.H2]), pack(S.thB, S.Q, S.w, S.eta, [P.thB0, 0, 0, 0])]);
    let alt = set(), start = set();
    const A = [tex(), tex()], fA = fbo(A), B = tex(), fB = fbo([B]), C = tex(), fC = fbo([C]);
    const pMom = prog(FS_MOM), pRain = prog(FS_RAIN), pMass = prog(FS_MASS), pFilt = prog(FS_FILT), pCopy = prog(`#version 300 es
precision highp float; precision highp sampler2D; uniform sampler2D S0, S1, S2;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); o0 = texelFetch(S0, p, 0); o1 = texelFetch(S1, p, 0); o2 = texelFetch(S2, p, 0); }`);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    let t = S.t || 0;
    function run(p, target, texs, extra, sea) {
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, n, n);
      gl.uniform1i(gl.getUniformLocation(p, 'n'), n);
      for (const k of PARAMS) gl.uniform1f(gl.getUniformLocation(p, k), P[k] || 0);
      gl.uniform1f(gl.getUniformLocation(p, 'thS0'), sea == null ? P.thS0 : sea);
      gl.uniform1f(gl.getUniformLocation(p, 'open_'), P.open ? 1 : 0);
      for (const k in (extra || {})) gl.uniform1f(gl.getUniformLocation(p, k), extra[k]);
      let u = 0;
      for (const k in texs) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, texs[k]); gl.uniform1i(gl.getUniformLocation(p, k), u); u++; }
      gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // One forward step from `cur` into `alt`, blended with `start` by (wa, wb); then swap.
    function stage(wa, wb, sea) {
      const T = { T0: cur.t[0], T1: cur.t[1], T2: cur.t[2] };
      run(pMom, fA, T, null, sea);
      run(pRain, fB, { A0: A[0], T1: T.T1, T2: T.T2 }, null, sea);
      run(pMass, fC, { A0: A[0], A1: A[1], T1: T.T1, T2: T.T2, B }, null, sea);
      run(pFilt, alt.f, { A0: A[0], A1: A[1], C, B, S0: start.t[0], S1: start.t[1], S2: start.t[2] }, { wa, wb }, sea);
      const s = cur; cur = alt; alt = s;
    }
    function step(sea) {
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      run(pCopy, start.f, { S0: cur.t[0], S1: cur.t[1], S2: cur.t[2] });
      stage(0, 1, sea); stage(0.75, 0.25, sea); stage(1 / 3, 2 / 3, sea);
      t += P.dt;
    }
    function read() {
      const out = { t, P }, names = [['ub', 'vb', 'u1', 'v1'], ['u2', 'v2', 'h1', 'h2'], ['thB', 'Q', 'w', 'eta']], off = [[0, 0, 0, 0], [0, 0, P.H1, P.H2], [P.thB0, 0, 0, 0]];
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.f);
      for (let k = 0; k < 3; k++) {
        const px = new Float32Array(4 * N); gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px);
        names[k].forEach((nm, c) => { const a = new Float64Array(N); for (let q = 0; q < N; q++) a[q] = px[4 * q + c] + off[k][c]; out[nm] = a; });
      }
      return out;
    }
    return { P, step, read, tex: () => cur.t, time: () => t };
  }

  return { create };
});
