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
