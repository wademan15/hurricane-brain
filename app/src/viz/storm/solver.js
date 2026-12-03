// GENERATED FILE. DO NOT EDIT.
// Copied from docs/design/vortex-lab/storm/ by `pnpm sync-storm` (app/scripts/sync-storm.mjs).
// Source sha256 (first 16 hex digits): a6e7f1a8f1ec3ccf
// Change the model in the lab files and run the script again.
/* eslint-disable */
const mods = {};
const require = (p) => mods[p];
// ---- storm.js ----
{ const module = { exports: {} }; const exports = module.exports;
/**
 * Storm model, lab reference (CPU). An axisymmetric three-layer hurricane after Ooyama (1969,
 * "Numerical simulation of the life cycle of tropical cyclones") in the primitive-equation slab form
 * of DeMaria and Pickle (1988): a boundary layer of fixed depth under two shallow layers.
 *
 * Nothing about the storm is placed. Given a weak initial swirl, a sea that is warmer than the air and
 * rotation, the model decides for itself whether a storm forms, where the wall of rising air sits, how
 * fast the wind gets and whether the middle clears into an eye:
 *
 *   - friction at the sea turns the swirl inward in the boundary layer;
 *   - where that inflow converges, air rises (w > 0) and, if the boundary-layer air is buoyant
 *     (eta > 1), it drags lower-layer air up with it into the upper layer: that is the heating;
 *   - the lower layer converges to replace it and spins up by keeping its angular momentum;
 *   - stronger wind takes more heat and moisture from the sea (surface flux), which keeps eta up;
 *   - the upper layer warms as it fills, which lowers eta, so the storm reaches a limit;
 *   - inside the radius of strongest wind the boundary layer diverges, air sinks, no heating: the eye.
 *
 * State on a staggered radial grid (u on faces, the rest on centres), SI units.
 * Deterministic: fixed step, no random numbers.
 */
'use strict';

const DEFAULTS = {
  n: 240, dr: 4000,            // 960 km of radius
  dt: 6,                       // s; the external gravity wave (about 330 m/s) sets it
  g: 9.81, eps: 0.9,           // gravity; density of the upper layer over the lower
  f: 5e-5,                     // Coriolis parameter (about 20 degrees latitude)
  h0: 1000, H1: 5000, H2: 5000, // boundary layer depth (fixed), resting depths of the two layers
  cd: 1.5e-3, ce: 1.5e-3,      // surface drag and surface exchange coefficients
  mu: 5e-4,                    // friction between the two layers, m/s
  nu: 1500,                    // lateral eddy viscosity, m2/s
  thE1: 332,                   // equivalent potential temperature of the lower layer (the dry middle air), K
  thE2: 342,                   // saturation value of the upper layer at rest, K
  thB0: 352,                   // boundary layer at rest: eta = 2 there, as in Ooyama's standard case
  thS0: 372,                   // saturation value at the sea surface at rest pressure, K (the sea's heat)
  dThS: 0.004,                 // rise of the sea value per m2/s2 of pressure fall (about 1 K per 2.5 hPa)
  beta: 0.015,                 // warming of the upper layer's saturation value per metre it thickens, K/m
  tauRad: 2 * 86400,           // radiative relaxation of the layer depths, s
  tauB: 86400,                 // relaxation of boundary-layer air toward its resting value far from the storm, s
  tauC: 2400,                  // time convection takes to answer the inflow, s (Emanuel 1993); it also keeps
                               // heating from feeding grid-scale gravity waves
  nuB: 4000,                   // lateral mixing in the boundary layer, m2/s
  seedS: 0, tauSeed: 43200,    // strength (0..1) and time scale (s) of the push toward the seed swirl; 0: off
  open: false,                 // true: hold the far field at rest (see step)
  vSeed: 8, rSeed: 80000,      // the initial swirl: peak wind (m/s) and its radius (m)
};

function create(opts) {
  const P = Object.assign({}, DEFAULTS, opts || {});
  const n = P.n, dr = P.dr;
  const rc = new Float64Array(n), rf = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) rc[i] = (i + 0.5) * dr;
  for (let i = 0; i <= n; i++) rf[i] = i * dr;
  const mk = () => new Float64Array(n), mkf = () => new Float64Array(n + 1);
  const S = {
    P, rc, rf, t: 0,
    ub: mkf(), u1: mkf(), u2: mkf(),
    vb: mk(), v1: mk(), v2: mk(),
    h1: mk().fill(P.H1), h2: mk().fill(P.H2),
    thB: mk().fill(P.thB0),
    w: mk(), eta: mk(), Q: mk(),
  };
  for (let i = 0; i < n; i++) {
    const x = rc[i] / P.rSeed;
    const v = P.vSeed * 2 * x / (1 + x * x) * Math.exp(-Math.pow(rc[i] / (6 * P.rSeed), 2));
    S.v1[i] = v; S.vb[i] = v;
  }
  // Start in balance: the lower layer is drawn down at the centre just enough to hold the swirl
  // (gradient wind), the upper layer rises by the same amount, so the upper layer feels no force.
  let acc = 0;
  for (let i = n - 1; i >= 0; i--) {
    acc -= (P.f * S.v1[i] + S.v1[i] * S.v1[i] / rc[i]) * dr / (P.g * (1 - P.eps));
    S.h1[i] = P.H1 + acc; S.h2[i] = P.H2 - acc;
  }
  return S;
}

/** One step. `sea` (optional) overrides thS0: the heat of the sea, the model's one fuel. */
function step(S, sea) {
  const P = S.P, n = P.n, dr = P.dr, dt = P.dt, rc = S.rc, rf = S.rf;
  const { ub, u1, u2, vb, v1, v2, h1, h2, thB, w, eta, Q } = S;
  const thS0 = sea == null ? P.thS0 : sea;
  const phi1 = new Float64Array(n), phi2 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    phi1[i] = P.g * ((h1[i] - P.H1) + P.eps * (h2[i] - P.H2));
    phi2[i] = P.g * ((h1[i] - P.H1) + (h2[i] - P.H2));
  }
  // Vertical motion at the top of the boundary layer, from its own convergence.
  for (let i = 0; i < n; i++) w[i] = -P.h0 * (rf[i + 1] * ub[i + 1] - rf[i] * ub[i]) / (rc[i] * dr);
  // Buoyancy of boundary-layer air against the upper layer, which warms as it thickens.
  for (let i = 0; i < n; i++) {
    const thE2s = P.thE2 + P.beta * (h2[i] - P.H2);
    const e = 1 + (thB[i] - thE2s) / Math.max(1, thE2s - P.thE1);
    eta[i] = Math.max(0, Math.min(4, e));
    Q[i] += dt * ((w[i] > 0 ? eta[i] * w[i] : 0) - Q[i]) / P.tauC;
  }
  const face = (a, i) => 0.5 * (a[i - 1] + a[i]);
  const lap = (a, i) => {        // viscous term for a centred swirl: (1/r) d/dr (r da/dr) - a/r2
    const am = i > 0 ? a[i - 1] : -a[0], ap = i < n - 1 ? a[i + 1] : a[n - 1];
    return (rf[i + 1] * (ap - a[i]) - rf[i] * (a[i] - am)) / (rc[i] * dr * dr) - a[i] / (rc[i] * rc[i]);
  };
  const lapF = (a, i) => (a[i + 1] - 2 * a[i] + a[i - 1]) / (dr * dr) + (a[i + 1] - a[i - 1]) / (2 * dr * rf[i]) - a[i] / (rf[i] * rf[i]);
  const upw = (u, a, i) => (u > 0 ? (a[i] - (i > 0 ? a[i - 1] : a[0])) : ((i < n - 1 ? a[i + 1] : a[i]) - a[i])) / dr;

  // Radial winds on faces (forward step with the old heights).
  const nub = new Float64Array(n + 1), nu1 = new Float64Array(n + 1), nu2 = new Float64Array(n + 1);
  for (let i = 1; i < n; i++) {
    const r = rf[i];
    const wf = face(w, i), wdn = Math.max(0, -wf), wup = Math.max(0, wf), Qf = face(Q, i);
    const vbf = face(vb, i), v1f = face(v1, i), v2f = face(v2, i), h1f = face(h1, i), h2f = face(h2, i);
    const adv = (u) => (u[i] > 0 ? u[i] * (u[i] - u[i - 1]) : u[i] * (u[i + 1] - u[i])) / dr;
    const spd = Math.hypot(ub[i], vbf);
    nub[i] = ub[i] + dt * (-adv(ub) + (P.f + vbf / r) * vbf - (phi1[i] - phi1[i - 1]) / dr
      - P.cd * spd * ub[i] / P.h0 + wdn * (u1[i] - ub[i]) / P.h0 + P.nuB * lapF(ub, i));
    nu1[i] = u1[i] + dt * (-adv(u1) + (P.f + v1f / r) * v1f - (phi1[i] - phi1[i - 1]) / dr
      + P.mu * (u2[i] - u1[i]) / h1f + P.nu * lapF(u1, i));
    nu2[i] = u2[i] + dt * (-adv(u2) + (P.f + v2f / r) * v2f - (phi2[i] - phi2[i - 1]) / dr
      + (Math.min(wup, Qf) * (ub[i] - u2[i]) + Math.max(0, Qf - wup) * (u1[i] - u2[i])) / (P.eps * h2f)
      + P.mu * (u1[i] - u2[i]) / (P.eps * h2f) + P.nu * lapF(u2, i));
  }
  // A sponge near the outer wall absorbs the gravity waves the adjustment sends out.
  for (let i = 1; i < n; i++) {
    const s = Math.max(0, (i - 0.85 * n) / (0.15 * n)), k = 1 / (1 + dt * s * s / 600);
    nub[i] *= k; nu1[i] *= k; nu2[i] *= k;
  }

  // Swirl, heat and depth on centres, using the new radial winds (forward-backward).
  for (let i = 0; i < n; i++) w[i] = -P.h0 * (rf[i + 1] * nub[i + 1] - rf[i] * nub[i]) / (rc[i] * dr);
  const nvb = new Float64Array(n), nv1 = new Float64Array(n), nv2 = new Float64Array(n);
  const nh1 = new Float64Array(n), nh2 = new Float64Array(n), nth = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = rc[i];
    const ubc = 0.5 * (nub[i] + nub[i + 1]), u1c = 0.5 * (nu1[i] + nu1[i + 1]), u2c = 0.5 * (nu2[i] + nu2[i + 1]);
    const wdn = Math.max(0, -w[i]), wup = Math.max(0, w[i]);
    const spd = Math.hypot(ubc, vb[i]);
    // The disturbance (optional): a push toward the weak seed swirl, only where the wind is below it.
    const xs = r / P.rSeed, vs = P.seedS * P.vSeed * 2 * xs / (1 + xs * xs) * Math.exp(-Math.pow(r / (6 * P.rSeed), 2));
    const pushB = P.seedS > 0 ? Math.max(0, vs - vb[i]) / P.tauSeed : 0, push1 = P.seedS > 0 ? Math.max(0, vs - v1[i]) / P.tauSeed : 0;
    nvb[i] = vb[i] + dt * (pushB + -ubc * (upw(ubc, vb, i) + vb[i] / r + P.f) - P.cd * spd * vb[i] / P.h0
      + wdn * (v1[i] - vb[i]) / P.h0 + P.nuB * lap(vb, i));
    nv1[i] = v1[i] + dt * (push1 + -u1c * (upw(u1c, v1, i) + v1[i] / r + P.f) + P.mu * (v2[i] - v1[i]) / h1[i] + P.nu * lap(v1, i));
    nv2[i] = v2[i] + dt * (-u2c * (upw(u2c, v2, i) + v2[i] / r + P.f)
      + (Math.min(wup, Q[i]) * (vb[i] - v2[i]) + Math.max(0, Q[i] - wup) * (v1[i] - v2[i])) / (P.eps * h2[i])
      + P.mu * (v1[i] - v2[i]) / (P.eps * h2[i]) + P.nu * lap(v2, i));
    // Depths: upwind fluxes. Rising air leaves the lower layer with the entrainment (eta - 1) w; sinking air leaves it too.
    const fl = (u, h, k) => (k <= 0 || k >= n ? 0 : rf[k] * u[k] * (u[k] > 0 ? h[k - 1] : h[k]));
    nh1[i] = h1[i] + dt * (-(fl(nu1, h1, i + 1) - fl(nu1, h1, i)) / (r * dr) - (Q[i] - wup) - wdn - (h1[i] - P.H1) / P.tauRad);
    nh2[i] = h2[i] + dt * (-(fl(nu2, h2, i + 1) - fl(nu2, h2, i)) / (r * dr) + Q[i] / P.eps - (h2[i] - P.H2) / P.tauRad);
    // Boundary-layer heat: carried by the inflow, diluted by sinking dry air, fed by the sea in proportion to the wind.
    const thS = thS0 - P.dThS * phi1[i];
    const thm = i > 0 ? thB[i - 1] : thB[0], thp = i < n - 1 ? thB[i + 1] : thB[n - 1];
    nth[i] = thB[i] + dt * (-ubc * upw(ubc, thB, i) + wdn * (P.thE1 - thB[i]) / P.h0
      + P.ce * (spd + 1) * (thS - thB[i]) / P.h0 - (thB[i] - P.thB0) / P.tauB * 0
      + P.nuB * (rf[i + 1] * (thp - thB[i]) - rf[i] * (thB[i] - thm)) / (r * dr * dr));
  }
  // Open surroundings (optional): near the outer wall the layers are held at their resting depths, so
  // the storm sits in a wide atmosphere at rest instead of a closed tank that its own outflow warms.
  if (P.open) for (let i = Math.floor(0.85 * n); i < n; i++) {
    const s = (i - 0.85 * n) / (0.15 * n), k = 1 / (1 + dt * s * s / 600);
    nh1[i] = P.H1 + (nh1[i] - P.H1) * k; nh2[i] = P.H2 + (nh2[i] - P.H2) * k;
  }
  S.ub = nub; S.u1 = nu1; S.u2 = nu2; S.vb = nvb; S.v1 = nv1; S.v2 = nv2; S.h1 = nh1; S.h2 = nh2; S.thB = nth;
  S.t += dt;
}

/** What a forecaster would read off the storm. Nothing here feeds back into the model. */
function diagnose(S) {
  const P = S.P, n = P.n;
  let vmax = 0, im = 0;
  for (let i = 0; i < n; i++) if (S.vb[i] > vmax) { vmax = S.vb[i]; im = i; }
  let wmax = 0, iw = 0;
  for (let i = 0; i < n; i++) if (S.w[i] > wmax) { wmax = S.w[i]; iw = i; }
  // The eye: the stretch from the centre out to the wall where air is not rising.
  let eye = 0;
  while (eye < iw && S.w[eye] <= 0.1 * wmax) eye++;
  const p0 = P.g * ((S.h1[0] - P.H1) + P.eps * (S.h2[0] - P.H2)) / 100 * 1.1;   // hPa, density about 1.1
  return { hours: S.t / 3600, vmax, rmw: S.rc[im] / 1000, wmax, rwall: S.rc[iw] / 1000, eye: S.rc[eye] / 1000 * (wmax > 0.02 ? 1 : 0), dp: p0, vCentre: S.vb[0], eta0: S.eta[iw] };
}

module.exports = { DEFAULTS, create, step, diagnose };

mods['./storm.js'] = module.exports; }
// ---- storm2d.js ----
{ const module = { exports: {} }; const exports = module.exports;
/**
 * Storm model in two dimensions, lab reference (CPU). The same three-layer physics as storm.js
 * (Ooyama 1969; DeMaria and Pickle 1988; convective lag after Emanuel 1993), on a square grid so
 * that nothing is assumed to be a ring: bands, wobble and an off-centre eye are free to happen.
 *
 * C grid: u on x faces, v on y faces, depths, heat and rain on centres. SI units. Deterministic.
 */
'use strict';
const D1 = require('./storm.js').DEFAULTS;

const DEFAULTS = Object.assign({}, D1, { n: 192, dx: 6000, dt: 8, nu: 1500, nuB: 16000, asym: 0.25, open: true, nu4: 3.4e10, patchR: 40000, tauSeed: 43200, mld: 60, cw: 9e-9, tauSea: 432000 });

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
  const [nub, nvb] = mom(ub, vb, phi1, P.nuB, (dir, q, q0, self, other) => {
    const wdn = Math.max(0, -fc(w, q, q0)), spd = Math.hypot(self, other);
    return -P.cd * spd * self / P.h0 + wdn * ((dir ? v1 : u1)[q] - self) / P.h0;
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
    const uc = 0.5 * (nub[q] + (i < n - 1 ? nub[q + 1] : 0)), vc = 0.5 * (nvb[q] + (j < n - 1 ? nvb[q + n] : 0)), spd = Math.hypot(uc, vc);
    const t0 = thB[q], dtx = 0.5 * (thB[I(i + 1, j)] - thB[I(i - 1, j)]), dty = 0.5 * (thB[I(i, j + 1)] - thB[I(i, j - 1)]);
    const lap = thB[I(i + 1, j)] + thB[I(i - 1, j)] + thB[I(i, j + 1)] + thB[I(i, j - 1)] - 4 * t0;
    nth[q] = t0 + dt * (-(uc * dtx + vc * dty) / dx + wdn * (thE1 - t0) / P.h0 + P.ce * (spd + 1) * (thS0 + sst[q] - P.dThS * phi1[q] - t0) / P.h0 + P.nuB * lap / (dx * dx));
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

mods['./storm2d.js'] = module.exports; }
// ---- storm-gpu.js ----
{ const module = { exports: {} }; const exports = module.exports;
/**
 * Storm model on the graphics card (WebGL2). The same equations, in the same order, as the lab
 * reference storm2d.js, so the two can be compared number for number (see gpu-check.cjs).
 *
 * State lives in three float textures, one texel per grid cell:
 *   T0 = (ub, vb, u1, v1)   T1 = (u2, v2, h1 - H1, h2 - H2)   T2 = (thB - thB0, Q, w, sea cooling)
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
uniform float dx, dt, g, eps, f, h0, H1, H2, cd, ce, mu, nu, nuB, thE1, thE2, thB0, dThS, beta, tauRad, tauC, nu4, thS0, open_, seedS, tauSeed, vSeed, rSeed, mld, cw, tauSea, patchR;
uniform vec2 shear, steer;
uniform vec3 pt[16];
float seedWind(float r){ float x = r / rSeed, e = r / (6.0 * rSeed); return vSeed * 2.0 * x / (1.0 + x * x) * exp(-e * e); }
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
    if (l == 2 && shear != vec2(0.0)) o.x -= dt * (shear.x * (U(l, cl(p + ivec2(1, 0))) - U(l, w_)) + shear.y * (U(l, cl(p + ivec2(0, 1))) - U(l, cl(p - ivec2(0, 1))))) / (2.0 * dx);
    if (l < 2 && seedS > 0.0) { float c = float(n) / 2.0; vec2 X = vec2((float(p.x) - c) * dx, (float(p.y) + 0.5 - c) * dx); float r = length(X) + 1.0; vec2 t = vec2(-X.y, X.x) / r; o.x += dt * max(0.0, seedS * seedWind(r) - (uu * t.x + vbar * t.y)) / tauSeed * t.x; }
  }
  if (p.y > 0) {
    ivec2 s_ = p - ivec2(0, 1);
    float ubar = 0.25 * (U(l, p) + U(l, cl(p + ivec2(1, 0))) + U(l, s_) + U(l, cl(p + ivec2(1, -1))));
    float zeta = 0.5 * (Z(l, p) + Z(l, cl(p + ivec2(1, 0)))), vv = V(l, p);
    float lap = V(l, cl(p + ivec2(1, 0))) + V(l, cl(p - ivec2(1, 0))) + V(l, cl(p + ivec2(0, 1))) + V(l, s_) - 4.0 * vv;
    o.y = vv + dt * (-(f + zeta) * ubar - (PHI(l, p) + KE(l, p) - PHI(l, s_) - KE(l, s_)) / dx + visc * lap / (dx * dx) + EX(l, 1, p, s_, vv, ubar));
    if (l == 2 && shear != vec2(0.0)) o.y -= dt * (shear.x * (V(l, cl(p + ivec2(1, 0))) - V(l, cl(p - ivec2(1, 0)))) + shear.y * (V(l, cl(p + ivec2(0, 1))) - V(l, s_))) / (2.0 * dx);
    if (l < 2 && seedS > 0.0) { float c = float(n) / 2.0; vec2 X = vec2((float(p.x) + 0.5 - c) * dx, (float(p.y) - c) * dx); float r = length(X) + 1.0; vec2 t = vec2(-X.y, X.x) / r; o.y += dt * max(0.0, seedS * seedWind(r) - (ubar * t.x + vv * t.y)) / tauSeed * t.y; }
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
  float a2 = t1.a + dt * (-flux(2, p) - (shear.x * (texelFetch(T1, cl(p + ivec2(1, 0)), 0).a - texelFetch(T1, cl(p - ivec2(1, 0)), 0).a) + shear.y * (texelFetch(T1, cl(p + ivec2(0, 1)), 0).a - texelFetch(T1, cl(p - ivec2(0, 1)), 0).a)) / (2.0 * dx) + Q / eps - t1.a / tauRad);
  float uc = 0.5 * (a0.r + (p.x < n - 1 ? texelFetch(A0, p + ivec2(1, 0), 0).r : 0.0));
  float vc = 0.5 * (a0.g + (p.y < n - 1 ? texelFetch(A0, p + ivec2(0, 1), 0).g : 0.0));
  float spd = length(vec2(uc, vc));
  float t0 = TH(p), dtx = 0.5 * (TH(p + ivec2(1, 0)) - TH(p - ivec2(1, 0))), dty = 0.5 * (TH(p + ivec2(0, 1)) - TH(p - ivec2(0, 1)));
  float lap = TH(p + ivec2(1, 0)) + TH(p - ivec2(1, 0)) + TH(p + ivec2(0, 1)) + TH(p - ivec2(0, 1)) - 4.0 * t0;
  float phi1 = g * (t1.b + eps * t1.a), full = thB0 + t0, sst = texelFetch(T2, p, 0).a;
  float th = t0 + dt * (-(uc * dtx + vc * dty) / dx + wdn * (thE1 - full) / h0 + ce * (spd + 1.0) * (thS0 + sst - dThS * phi1 - full) / h0 + nuB * lap / (dx * dx));
  #define SS(q) texelFetch(T2, cl(q), 0).a
  float nsst = sst + dt * (-cw * spd * spd * spd / mld - sst / tauSea
    + (steer.x > 0.0 ? steer.x * (SS(p + ivec2(1, 0)) - sst) : steer.x * (sst - SS(p - ivec2(1, 0)))) / dx + (steer.y > 0.0 ? steer.y * (SS(p + ivec2(0, 1)) - sst) : steer.y * (sst - SS(p - ivec2(0, 1)))) / dx);
  { float c = float(n) / 2.0; vec2 X = vec2((float(p.x) + 0.5 - c) * dx, (float(p.y) + 0.5 - c) * dx); for (int k = 0; k < 16; k++) { if (pt[k].z != 0.0) { vec2 d = X - pt[k].xy; th += dt * pt[k].z * exp(-dot(d, d) / (patchR * patchR)); } } }
  if (open_ > 0.5) { float k = sponge(p); a1 *= k; a2 *= k; }
  o = vec4(a1, a2, th, nsst);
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
  const FS_CLOUD = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D Cl, D0, D1, T0, T1, T2; uniform int n; uniform vec2 shear; uniform float dx, dtT, tauLo, tauHi, kLo, kHi, kB, cMax, dWarm, tauWarm, r0, r1;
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

  // The picture, as from above: sea, wind sheen on it, low cloud, high cloud lit from one side.
  const FS_DRAW = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D Cl, D0, D1, T0; uniform int n; uniform vec2 res, off; uniform float view, radius, ph0, ph1; uniform vec3 cSea, cCloud, cSheen; out vec4 o;
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + 1.0), f.x), f.y); }
float grain(vec2 p){ return 0.42 * vn(p * 14.0) + 0.30 * vn(p * 33.0 + 7.1) + 0.18 * vn(p * 79.0 + 3.7) + 0.10 * vn(p * 190.0 + 1.3); }
// Cover: thin cloud shows only where the grain is high (broken cloud), thick cloud is overcast.
float cov(float amt, float k, float g){ float a = 1.0 - exp(-k * amt), t = 0.95 - 1.2 * a; return a * smoothstep(t - 0.16, t + 0.16, g) * (0.78 + 0.22 * g); }
vec2 Dn(vec2 uv){
  vec4 c = texture(Cl, uv), a = texture(D0, uv), b = texture(D1, uv);
  float w0 = 1.0 - abs(2.0 * ph0 - 1.0), w1 = 1.0 - w0, nrm = inversesqrt(w0 * w0 + w1 * w1);
  float gl = 0.5 + (w0 * (grain(uv + a.xy) - 0.5) + w1 * (grain(uv + b.xy + 0.37) - 0.5)) * nrm;
  float gh = 0.5 + (w0 * (grain(1.7 * (uv + a.zw) + 0.61) - 0.5) + w1 * (grain(1.7 * (uv + b.zw) + 0.13) - 0.5)) * nrm;
  return vec2(cov(c.r, 1.3, clamp(0.5 + 2.2 * (gl - 0.5), 0.0, 1.0)), cov(c.g, 1.8, clamp(0.5 + 2.2 * (gh - 0.5), 0.0, 1.0)));
}
float Hc(vec2 d){ return d.x + 1.6 * d.y; }
void main(){
  vec2 uv = 0.5 + (gl_FragCoord.xy - 0.5 * res - off) / (2.0 * radius) * view;
  vec3 col = cSea;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
    vec2 g = uv * float(n) - 0.5, b = floor(g), f = g - b; ivec2 p = ivec2(b), hi = ivec2(n - 1);
    #define SP(q) length(texelFetch(T0, clamp(q, ivec2(0), hi), 0).rg)
    float wind = mix(mix(SP(p), SP(p + ivec2(1, 0)), f.x), mix(SP(p + ivec2(0, 1)), SP(p + ivec2(1, 1)), f.x), f.y);
    col = mix(col, cSheen, 0.55 * pow(clamp(wind / 60.0, 0.0, 1.0), 0.8));
    // The sea shows the model's wind: a fixed ruffle pattern, carried by the model's low wind (the same record that
    // carries the cloud grain) and as bright as the wind there is strong. Still air draws nothing.
    vec4 sa = texture(D0, uv), sb = texture(D1, uv);
    float s0 = 1.0 - abs(2.0 * ph0 - 1.0), s1 = 1.0 - s0, sn = inversesqrt(s0 * s0 + s1 * s1);
    float ruf = 0.5 + (s0 * (grain(2.6 * (uv + sa.xy) + 0.23) - 0.5) + s1 * (grain(2.6 * (uv + sb.xy) + 0.71) - 0.5)) * sn;
    col = mix(col, cSheen, (1.0 - exp(-wind * wind / 30.0)) * (0.08 + 0.42 * smoothstep(0.34, 0.74, ruf)));
    vec2 c = Dn(uv);
    float e = 1.2 * view / (2.0 * radius);
    vec2 grad = vec2(Hc(Dn(uv + vec2(e, 0.0))), Hc(Dn(uv + vec2(0.0, e)))) - Hc(c);
    float light = clamp(0.82 + 0.6 * dot(grad, normalize(vec2(-1.0, 1.0))), 0.5, 1.0);
    col = mix(col, cCloud * 0.80 * light, 0.9 * c.x);
    col = mix(col, cCloud * light, c.y);
  }
  o = vec4(col, 1.0);
}`;

  const PARAMS = ['dx', 'dt', 'g', 'eps', 'f', 'h0', 'H1', 'H2', 'cd', 'ce', 'mu', 'nu', 'nuB', 'thE1', 'thE2', 'thB0', 'dThS', 'beta', 'tauRad', 'tauC', 'nu4', 'tauSeed', 'vSeed', 'rSeed', 'cw', 'tauSea', 'patchR', 'thS0', 'seedS', 'mld'];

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
    let cur = set([pack(S.ub, S.vb, S.u1, S.v1, [0, 0, 0, 0]), pack(S.u2, S.v2, S.h1, S.h2, [0, 0, P.H1, P.H2]), pack(S.thB, S.Q, S.w, S.sst, [P.thB0, 0, 0, 0])]);
    let alt = set(), start = set();
    const A = [tex(), tex()], fA = fbo(A), B = tex(), fB = fbo([B]), C = tex(), fC = fbo([C]);
    const pMom = prog(FS_MOM), pRain = prog(FS_RAIN), pMass = prog(FS_MASS), pFilt = prog(FS_FILT), pCopy = prog(`#version 300 es
precision highp float; precision highp sampler2D; uniform sampler2D S0, S1, S2;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); o0 = texelFetch(S0, p, 0); o1 = texelFetch(S1, p, 0); o2 = texelFetch(S2, p, 0); }`);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // Cloud tracers: a finer half-float texture, advanced every CLOUD_EVERY steps.
    const CLOUD_EVERY = 12, m = n * (P.cloudScale || 4);
    const ctex = () => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, m, m, 0, gl.RGBA, gl.HALF_FLOAT, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return x; };
    const cset = () => { const t = [ctex(), ctex(), ctex()]; return { t, f: fbo(t) }; };
    let cl = cset(), cl2 = cset();
    for (const c of [cl, cl2]) { gl.bindFramebuffer(gl.FRAMEBUFFER, c.f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    // The grain's two records are cleared in turn, each once per GRAIN_PASSES cloud passes, half a period apart.
    const GRAIN_PASSES = 2 * Math.max(1, Math.round((P.grainT || 5400) / (2 * CLOUD_EVERY * P.dt)));
    let cpass = 0;
    const pCloud = prog(FS_CLOUD), pDraw = prog(FS_DRAW);
    let count = 0;
    let t = S.t || 0;
    const locs = new Map();
    const loc = (p, k) => { let m = locs.get(p); if (!m) locs.set(p, (m = {})); return k in m ? m[k] : (m[k] = gl.getUniformLocation(p, k)); };
    const ptBuf = new Float32Array(48), ZERO = [0, 0], vec = { shear: ZERO, steer: ZERO };
    function run(p, target, texs, extra, V, w, h) {
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w || n, h || n);
      gl.uniform1i(loc(p, 'n'), n);
      for (const k of PARAMS) gl.uniform1f(loc(p, k), (V || P)[k] || 0);
      gl.uniform1f(loc(p, 'open_'), P.open ? 1 : 0);
      if (loc(p, 'pt[0]')) gl.uniform3fv(loc(p, 'pt[0]'), ptBuf);
      if (loc(p, 'shear')) gl.uniform2f(loc(p, 'shear'), vec.shear[0], vec.shear[1]);
      if (loc(p, 'steer')) gl.uniform2f(loc(p, 'steer'), vec.steer[0], vec.steer[1]);
      for (const k in (extra || {})) gl.uniform1f(loc(p, k), extra[k]);
      let u = 0;
      for (const k in texs) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, texs[k]); gl.uniform1i(loc(p, k), u); u++; }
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
    /** `drive`: the sea's heat (K) or the same object storm2d.step takes. */
    function step(drive) {
      const D = drive == null ? {} : typeof drive === 'number' ? { sea: drive } : drive;
      const sea = Object.assign({}, P, { thS0: D.sea == null ? P.thS0 : D.sea, seedS: D.seed || 0 });
      for (const k in D) if (typeof D[k] === 'number' && k in P && k !== 'n' && k !== 'dx' && k !== 'dt') sea[k] = D[k];
      vec.shear = D.shear || ZERO; vec.steer = D.steer || ZERO;
      ptBuf.fill(0); (D.patches || []).slice(0, 16).forEach((q, k) => { ptBuf[3 * k] = q.x; ptBuf[3 * k + 1] = q.y; ptBuf[3 * k + 2] = q.a; });
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      run(pCopy, start.f, { S0: cur.t[0], S1: cur.t[1], S2: cur.t[2] });
      stage(0, 1, sea); stage(0.75, 0.25, sea); stage(1 / 3, 2 / 3, sea);
      t += P.dt;
      if (++count % CLOUD_EVERY === 0) {
        cpass++;
        run(pCloud, cl2.f, { Cl: cl.t[0], D0: cl.t[1], D1: cl.t[2], T0: cur.t[0], T1: cur.t[1], T2: cur.t[2] }, { dtT: CLOUD_EVERY * P.dt, tauLo: P.tauLo || 14400, tauHi: P.tauHi || 43200, kLo: P.kLo || 1.5e-4, kHi: P.kHi || 3e-4, kB: P.kB || 5e-6, cMax: P.cMax || 1.6, dWarm: P.dWarm || 1500, tauWarm: P.tauWarm || 3600, r0: cpass % GRAIN_PASSES === 0 ? 1 : 0, r1: (cpass + GRAIN_PASSES / 2) % GRAIN_PASSES === 0 ? 1 : 0 }, sea, m, m);
        const x = cl; cl = cl2; cl2 = x;
      }
    }
    /**
     * Draw the storm to the canvas. o.view: share of the model's width shown across the circle of
     * `radius` pixels (1 = all of it); o.off: pixel offset; colours are linear-ish sRGB 0..1 triples.
     */
    function draw(o) {
      o = o || {};
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
      gl.useProgram(pDraw); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
      gl.uniform1i(loc(pDraw, 'n'), n); gl.uniform2f(loc(pDraw, 'res'), W, H);
      gl.uniform2f(loc(pDraw, 'off'), (o.off || [0, 0])[0], (o.off || [0, 0])[1]);
      gl.uniform1f(loc(pDraw, 'view'), o.view || 0.8); gl.uniform1f(loc(pDraw, 'radius'), o.radius || Math.min(W, H) / 2);
      gl.uniform3fv(loc(pDraw, 'cSea'), o.sea || [0.027, 0.082, 0.137]); gl.uniform3fv(loc(pDraw, 'cCloud'), o.cloud || [0.96, 0.975, 0.985]); gl.uniform3fv(loc(pDraw, 'cSheen'), o.sheen || [0.10, 0.42, 0.50]);
      gl.uniform1f(loc(pDraw, 'ph0'), (cpass % GRAIN_PASSES) / GRAIN_PASSES); gl.uniform1f(loc(pDraw, 'ph1'), ((cpass + GRAIN_PASSES / 2) % GRAIN_PASSES) / GRAIN_PASSES);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cl.t[0]); gl.uniform1i(loc(pDraw, 'Cl'), 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, cur.t[0]); gl.uniform1i(loc(pDraw, 'T0'), 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, cl.t[1]); gl.uniform1i(loc(pDraw, 'D0'), 2);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, cl.t[2]); gl.uniform1i(loc(pDraw, 'D1'), 3);
      gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function destroy() { const e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); }
    function read() {
      const out = { t, P }, names = [['ub', 'vb', 'u1', 'v1'], ['u2', 'v2', 'h1', 'h2'], ['thB', 'Q', 'w', 'sst']], off = [[0, 0, 0, 0], [0, 0, P.H1, P.H2], [P.thB0, 0, 0, 0]];
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.f);
      for (let k = 0; k < 3; k++) {
        const px = new Float32Array(4 * N); gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px);
        names[k].forEach((nm, c) => { const a = new Float64Array(N); for (let q = 0; q < N; q++) a[q] = px[4 * q + c] + off[k][c]; out[nm] = a; });
      }
      return out;
    }
    return { P, step, draw, read, destroy, tex: () => cur.t, time: () => t };
  }

  return { create };
});

mods['./storm-gpu.js'] = module.exports; }
const m2 = mods['./storm2d.js'];
export const Storm = { DEFAULTS: m2.DEFAULTS, create: m2.create, stepCpu: m2.step, diagnose: m2.diagnose, gpu: mods['./storm-gpu.js'].create };
