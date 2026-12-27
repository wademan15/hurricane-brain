/**
 * Storm model in two dimensions, lab reference (CPU). The same three-layer physics as storm.js
 * (Ooyama 1969; DeMaria and Pickle 1988; convective lag after Emanuel 1993), on a square grid so
 * that nothing is assumed to be a ring: bands, wobble and an off-centre eye are free to happen.
 *
 * C grid: u on x faces, v on y faces, depths, heat and rain on centres. SI units. Deterministic.
 */
'use strict';
const D1 = require('./storm.js').DEFAULTS;

const DEFAULTS = Object.assign({}, D1, { n: 192, dx: 6000, dt: 12, nu: 1500, nuB: 16000, thB0: 346, gust: 4, buoy: 0.15, asym: 0.25, open: true, nu4: 3.4e10, patchR: 40000, tauSeed: 43200, mld: 60, cw: 9e-9, tauSea: 432000 });

// dt: the external gravity wave (about 313 m/s) crosses 0.63 of a cell in 12 s.
// thB0: surface air at rest, where the sea's supply and the sinking dry air roughly balance.
// gust: wind of eddies too small for the grid, m/s, which goes on drawing heat from the sea in light wind.
// buoy: share of an excess of surface heat (theta-e, mostly moisture) that makes the air lighter.

// The seed swirl's wind at radius r (m), for a seed of unit strength.
const seedWind = (P, r) => { const x = r / P.rSeed; return P.vSeed * 2 * x / (1 + x * x) * Math.exp(-Math.pow(r / (6 * P.rSeed), 2)); };

/** opts.rest: start with still air and flat layers (the seed then comes only from the drive). */
function create(opts) {
  const P = Object.assign({}, DEFAULTS, opts || {});
  const n = P.n, N = n * n, mk = () => new Float64Array(N);
  const S = { P, t: 0, ub: mk(), vb: mk(), u1: mk(), v1: mk(), u2: mk(), v2: mk(), h1: mk().fill(P.H1), h2: mk().fill(P.H2), thB: mk().fill(P.thB0), Q: mk(), w: mk(), eta: mk(), sst: mk() };
  // The seed: the same weak balanced swirl as the ring model, plus a lopsided patch of slightly
  // warmer boundary-layer air so the storm is not handed perfect symmetry.
  const c = n / 2, prof = (r) => (P.rest ? 0 : seedWind(P, r));
  const nr = 4000, drr = 500, hd = new Float64Array(nr);
  let acc = 0;
  for (let k = nr - 1; k >= 0; k--) { const r = (k + 0.5) * drr, v = prof(r); acc -= (P.f * v + v * v / r) * drr / (P.g * (1 - P.eps)); hd[k] = acc; }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i;
    { const x = (i - c) * P.dx, y = (j + 0.5 - c) * P.dx, r = Math.hypot(x, y) + 1; const v = prof(r); S.u1[q] = S.ub[q] = -v * y / r; }
    { const x = (i + 0.5 - c) * P.dx, y = (j - c) * P.dx, r = Math.hypot(x, y) + 1; const v = prof(r); S.v1[q] = S.vb[q] = v * x / r; }
    const x = (i + 0.5 - c) * P.dx, y = (j + 0.5 - c) * P.dx, r = Math.hypot(x, y);
    const d = hd[Math.min(nr - 1, Math.floor(r / drr))];
    S.h1[q] = P.H1 + d; S.h2[q] = P.H2 - d;
    const xa = x - 1.5 * P.rSeed, ya = y - 0.5 * P.rSeed;
    S.thB[q] = P.thB0 + (P.rest ? 0 : P.asym) * 4 * Math.exp(-(xa * xa + ya * ya) / Math.pow(1.2 * P.rSeed, 2));
  }
  return S;
}

/**
 * One forward step. `drive` is the sea's heat (K) or an object:
 *   sea      saturation value at the sea surface, K (the fuel). Default P.thS0.
 *   seed     0..1: a push toward the weak seed swirl, applied only where the wind is below it.
 *   patches  [{ x, y, a }]: boundary-layer air warmed (a > 0) or cooled at a K/s around (x, y) m from the centre.
 *   shear    [x, y] m/s: wind of the upper layer's surroundings relative to the lower. It carries the upper
 *            layer's winds and depth downstream (the steady flow itself is taken as balanced).
 *   steer    [x, y] m/s: the storm's own travel over the sea. The model follows the storm, so the sea
 *            (its stirred-up cold water) slides the other way underneath.
 *   any constant of DEFAULTS (f, thE1, thE2, mld, ce, cd, mu, nu, nuB, tauRad, rSeed ...): its value for this step.
 */
function step(S, drive) {
  const D = drive == null ? {} : typeof drive === 'number' ? { sea: drive } : drive;
  const sea = D.sea, seedS = D.seed || 0, patches = D.patches || [];
  let P = S.P;
  for (const k in D) if (typeof D[k] === 'number' && k in S.P && k !== 'n' && k !== 'dx' && k !== 'dt') { if (P === S.P) P = Object.assign({}, S.P); P[k] = D[k]; }
  const f = P.f, thE1 = P.thE1, thE2 = P.thE2, mld = P.mld;
  const Usx = D.shear ? D.shear[0] : 0, Usy = D.shear ? D.shear[1] : 0, Vsx = D.steer ? D.steer[0] : 0, Vsy = D.steer ? D.steer[1] : 0;
  const n = P.n, N = n * n, dx = P.dx, dt = P.dt;
  const { ub, vb, u1, v1, u2, v2, h1, h2, thB, Q, w, eta, sst } = S;
  const thS0 = sea == null ? P.thS0 : sea;
  const I = (i, j) => (j < 0 ? 0 : j >= n ? n - 1 : j) * n + (i < 0 ? 0 : i >= n ? n - 1 : i);
  const phi1 = new Float64Array(N), phi2 = new Float64Array(N);
  for (let q = 0; q < N; q++) { const a = h1[q] - P.H1, b = h2[q] - P.H2; phi1[q] = P.g * (a + P.eps * b); phi2[q] = P.g * (a + b); }
  for (let q = 0; q < N; q++) {
    const s2 = thE2 + P.beta * (h2[q] - P.H2);
    eta[q] = Math.max(0, Math.min(4, 1 + (thB[q] - s2) / Math.max(1, s2 - thE1)));
  }
  // Warm moist surface air is lighter than cool dry air, so pressure is lower over it: air runs from the cool
  // pools into the warm lines, rises and rains there. This is what draws rain out into bands.
  const phiB = new Float64Array(N), kB = P.buoy * 0.5 * P.g * P.h0 / 300;
  for (let q = 0; q < N; q++) phiB[q] = phi1[q] - kB * (thB[q] - P.thB0);
  const c = n / 2, half = 0.5 * n * dx;
  // Momentum of one layer. exU/exV add that layer's own exchange terms.
  // Momentum in vector-invariant form, centred in space (Sadourny 1975): the swirl is carried by
  // (f + vorticity) x wind and the gradient of pressure plus kinetic energy, so turning flow is not
  // smeared by the grid the way an upwind scheme smears it.
  function mom(u, v, phi, visc, ex, push, carry) {
    const nu_ = new Float64Array(N), nv_ = new Float64Array(N), K = new Float64Array(N), Z = new Float64Array(N);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = j * n + i;
      const ue = i < n - 1 ? u[q + 1] : 0, vn = j < n - 1 ? v[q + n] : 0;
      K[q] = 0.25 * (u[q] * u[q] + ue * ue + v[q] * v[q] + vn * vn);
      // Vorticity on the corner (i, j): south-west corner of cell q.
      Z[q] = i > 0 && j > 0 ? (v[q] - v[q - 1] - (u[q] - u[q - n])) / dx : 0;
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = j * n + i;
      if (i > 0) {       // u at face (i, j + 1/2)
        const vbar = 0.25 * (v[q] + v[q - 1] + v[I(i, j + 1)] + v[I(i - 1, j + 1)]);
        const zeta = 0.5 * (Z[q] + Z[I(i, j + 1)]), uu = u[q];
        const lap = u[I(i + 1, j)] + u[q - 1] + u[I(i, j + 1)] + u[I(i, j - 1)] - 4 * uu;
        nu_[q] = uu + dt * ((f + zeta) * vbar - (phi[q] + K[q] - phi[q - 1] - K[q - 1]) / dx + visc * lap / (dx * dx) + ex(0, q, q - 1, uu, vbar));
        if (carry) nu_[q] -= dt * (Usx * (u[I(i + 1, j)] - u[q - 1]) + Usy * (u[I(i, j + 1)] - u[I(i, j - 1)])) / (2 * dx);
        if (push) { const x = (i - c) * dx, y = (j + 0.5 - c) * dx, r = Math.hypot(x, y) + 1, tx = -y / r, ty = x / r; nu_[q] += dt * Math.max(0, seedS * seedWind(P, r) - (uu * tx + vbar * ty)) / P.tauSeed * tx; }
      }
      if (j > 0) {       // v at face (i + 1/2, j)
        const ubar = 0.25 * (u[q] + u[I(i + 1, j)] + u[q - n] + u[I(i + 1, j - 1)]);
        const zeta = 0.5 * (Z[q] + Z[I(i + 1, j)]), vv = v[q];
        const lap = v[I(i + 1, j)] + v[I(i - 1, j)] + v[I(i, j + 1)] + v[q - n] - 4 * vv;
        nv_[q] = vv + dt * (-(f + zeta) * ubar - (phi[q] + K[q] - phi[q - n] - K[q - n]) / dx + visc * lap / (dx * dx) + ex(1, q, q - n, vv, ubar));
        if (carry) nv_[q] -= dt * (Usx * (v[I(i + 1, j)] - v[I(i - 1, j)]) + Usy * (v[I(i, j + 1)] - v[q - n])) / (2 * dx);
        if (push) { const x = (i + 0.5 - c) * dx, y = (j - c) * dx, r = Math.hypot(x, y) + 1, tx = -y / r, ty = x / r; nv_[q] += dt * Math.max(0, seedS * seedWind(P, r) - (ubar * tx + vv * ty)) / P.tauSeed * ty; }
      }
      const r = Math.hypot((i + 0.5 - c) * dx, (j + 0.5 - c) * dx) / half, s = Math.max(0, (r - 0.86) / 0.14), k = 1 / (1 + dt * s * s / 600);
      nu_[q] *= k; nv_[q] *= k;
    }
    return [nu_, nv_];
  }
  const fc = (a, q, q0) => 0.5 * (a[q] + a[q0]);
  // The sea feels the wind of the storm plus the storm's own travel, so it is windier on one side (Shapiro 1983).
  // The drag on the travelling surroundings themselves is taken as balanced.
  const Vs = Math.hypot(Vsx, Vsy);
  const [nub, nvb] = mom(ub, vb, phiB, P.nuB, (dir, q, q0, self, other) => {
    const wdn = Math.max(0, -fc(w, q, q0)), Vd = dir ? Vsy : Vsx, spd = Math.hypot(self + Vd, other + (dir ? Vsx : Vsy));
    return -P.cd * (spd * (self + Vd) - Vs * Vd) / P.h0 + wdn * ((dir ? v1 : u1)[q] - self) / P.h0;
  }, seedS > 0);
  const [nu1, nv1] = mom(u1, v1, phi1, P.nu, (dir, q, q0, self) => P.mu * ((dir ? v2 : u2)[q] - self) / fc(h1, q, q0), seedS > 0);
  const [nu2, nv2] = mom(u2, v2, phi2, P.nu, (dir, q, q0, self) => {
    const wup = Math.max(0, fc(w, q, q0)), Qf = fc(Q, q, q0), hh = P.eps * fc(h2, q, q0);
    return (Math.min(wup, Qf) * ((dir ? vb : ub)[q] - self) + Math.max(0, Qf - wup) * ((dir ? v1 : u1)[q] - self) + P.mu * ((dir ? v1 : u1)[q] - self)) / hh;
  }, false, Usx !== 0 || Usy !== 0);
  // Rising and sinking at the top of the boundary layer, from its new winds; rain answers with a lag.
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i;
    w[q] = -P.h0 * ((i < n - 1 ? nub[q + 1] : 0) - nub[q] + (j < n - 1 ? nvb[q + n] : 0) - nvb[q]) / dx;
    Q[q] += dt * ((w[q] > 0 ? eta[q] * w[q] : 0) - Q[q]) / P.tauC;
  }
  const nh1 = new Float64Array(N), nh2 = new Float64Array(N), nth = new Float64Array(N), nsst = new Float64Array(N);
  const flux = (u, v, h, i, j) => {
    const q = j * n + i;
    const fe = i < n - 1 ? u[q + 1] * 0.5 * (h[q] + h[q + 1]) : 0, fw = i > 0 ? u[q] * 0.5 * (h[q - 1] + h[q]) : 0;
    const fn = j < n - 1 ? v[q + n] * 0.5 * (h[q] + h[q + n]) : 0, fs = j > 0 ? v[q] * 0.5 * (h[q - n] + h[q]) : 0;
    return (fe - fw + fn - fs) / dx;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i, wup = Math.max(0, w[q]), wdn = Math.max(0, -w[q]);
    nh1[q] = h1[q] + dt * (-flux(nu1, nv1, h1, i, j) - (Q[q] - wup) - wdn - (h1[q] - P.H1) / P.tauRad);
    nh2[q] = h2[q] + dt * (-flux(nu2, nv2, h2, i, j) - (Usx * (h2[I(i + 1, j)] - h2[I(i - 1, j)]) + Usy * (h2[I(i, j + 1)] - h2[I(i, j - 1)])) / (2 * dx) + Q[q] / P.eps - (h2[q] - P.H2) / P.tauRad);
    const uc = 0.5 * (nub[q] + (i < n - 1 ? nub[q + 1] : 0)), vc = 0.5 * (nvb[q] + (j < n - 1 ? nvb[q + n] : 0)), spd = Math.hypot(uc + Vsx, vc + Vsy);
    const t0 = thB[q], dtx = 0.5 * (thB[I(i + 1, j)] - thB[I(i - 1, j)]), dty = 0.5 * (thB[I(i, j + 1)] - thB[I(i, j - 1)]);
    const lap = thB[I(i + 1, j)] + thB[I(i - 1, j)] + thB[I(i, j + 1)] + thB[I(i, j - 1)] - 4 * t0;
    nth[q] = t0 + dt * (-(uc * dtx + vc * dty) / dx + wdn * (thE1 - t0) / P.h0 + P.ce * (spd + P.gust) * (thS0 + sst[q] - P.dThS * phi1[q] - t0) / P.h0 + P.nuB * lap / (dx * dx));
    // The sea under the storm: wind stirs up colder water (as the cube of its speed, faster through a
    // shallow warm layer), and the sea warms back slowly.
    nsst[q] = sst[q] + dt * (-P.cw * spd * spd * spd / mld - sst[q] / P.tauSea
      + (Vsx > 0 ? Vsx * (sst[I(i + 1, j)] - sst[q]) : Vsx * (sst[q] - sst[I(i - 1, j)])) / dx + (Vsy > 0 ? Vsy * (sst[I(i, j + 1)] - sst[q]) : Vsy * (sst[q] - sst[I(i, j - 1)])) / dx);
    if (patches.length) { const x = (i + 0.5 - c) * dx, y = (j + 0.5 - c) * dx; for (const pt of patches) nth[q] += dt * pt.a * Math.exp(-((x - pt.x) * (x - pt.x) + (y - pt.y) * (y - pt.y)) / (P.patchR * P.patchR)); }
  }
  // Scale-selective damping (del-4): removes only the two-grid-point ripple that a centred scheme leaves
  // behind, in about ten minutes, and leaves anything a few cells wide alone.
  if (P.nu4 > 0) {
    const L = new Float64Array(N), k4 = dt * P.nu4 / (dx * dx * dx * dx);
    for (const a of [nub, nvb, nu1, nv1, nu2, nv2, nth]) {
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = j * n + i; L[q] = a[I(i + 1, j)] + a[I(i - 1, j)] + a[I(i, j + 1)] + a[I(i, j - 1)] - 4 * a[q]; }
      for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const q = j * n + i; a[q] -= k4 * (L[q + 1] + L[q - 1] + L[q + n] + L[q - n] - 4 * L[q]); }
    }
  }
  // Open surroundings: near the edge the layers are held at their resting depths, so the storm sits in
  // a wide atmosphere at rest instead of a closed tank that its own outflow warms.
  if (P.open) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const r = Math.hypot((i + 0.5 - c) * dx, (j + 0.5 - c) * dx) / half; if (r <= 0.86) continue;
    const s = (r - 0.86) / 0.14, k = 1 / (1 + dt * s * s / 600), q = j * n + i;
    nh1[q] = P.H1 + (nh1[q] - P.H1) * k; nh2[q] = P.H2 + (nh2[q] - P.H2) * k;
  }
  S.ub = nub; S.vb = nvb; S.u1 = nu1; S.v1 = nv1; S.u2 = nu2; S.v2 = nv2; S.h1 = nh1; S.h2 = nh2; S.thB = nth; S.sst = nsst;
  S.t += dt;
}

// One step of the three-stage Runge-Kutta scheme of Shu and Osher (1988), built from the forward step
// above. The forward step alone lets centred advection grow without limit once the wind is strong;
// this keeps it bounded without adding any smoothing.
const KEYS = ['ub', 'vb', 'u1', 'v1', 'u2', 'v2', 'h1', 'h2', 'thB', 'Q', 'sst'];
function stepRK(S, sea) {
  const t0 = S.t, s0 = {};
  for (const k of KEYS) s0[k] = Float64Array.from(S[k]);
  const blend = (a, b) => { for (const k of KEYS) { const x = S[k], y = s0[k]; for (let q = 0; q < x.length; q++) x[q] = a * y[q] + b * x[q]; } };
  step(S, sea);
  step(S, sea); blend(0.75, 0.25);
  step(S, sea); blend(1 / 3, 2 / 3);
  S.t = t0 + S.P.dt;
}

function diagnose(S) {
  const P = S.P, n = P.n;
  let vmax = 0, qm = 0, wmax = 0, pmin = 0, qp = 0;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const q = j * n + i, sp = Math.hypot(0.5 * (S.ub[q] + S.ub[q + 1]), 0.5 * (S.vb[q] + S.vb[q + n]));
    if (sp > vmax) { vmax = sp; qm = q; }
    if (S.w[q] > wmax) wmax = S.w[q];
    const p = (S.h1[q] - P.H1) + P.eps * (S.h2[q] - P.H2);
    if (p < pmin) { pmin = p; qp = q; }
  }
  const cx = qp % n, cy = Math.floor(qp / n), mx = qm % n, my = Math.floor(qm / n);
  return { hours: S.t / 3600, vmax, wmax, dp: P.g * pmin / 100 * 1.1, cx, cy, rmw: Math.hypot(mx - cx, my - cy) * P.dx / 1000 };
}

module.exports = { DEFAULTS, create, step: stepRK, stepForward: step, diagnose };
