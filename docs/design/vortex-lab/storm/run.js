const M = require('./storm.js');
const hours = +(process.argv[2] || 200), sea = process.argv[3] ? +process.argv[3] : undefined;
const S = M.create();
const every = Math.round(3600 * 10 / S.P.dt);
const steps = Math.round(hours * 3600 / S.P.dt);
console.log('hours  vmax  rmw_km  wall_km  eye_km  wmax   dp_hPa  vCentre');
for (let k = 0; k <= steps; k++) {
  if (k % every === 0) { const d = M.diagnose(S); console.log([d.hours.toFixed(0).padStart(5), d.vmax.toFixed(1).padStart(5), d.rmw.toFixed(0).padStart(6), d.rwall.toFixed(0).padStart(7), d.eye.toFixed(0).padStart(6), d.wmax.toFixed(3).padStart(6), d.dp.toFixed(1).padStart(7), d.vCentre.toFixed(2).padStart(7)].join(' ')); if (!isFinite(d.vmax)) break; }
  M.step(S, sea);
}
const pr = []; for (let i = 0; i < 40; i++) pr.push(`${(S.rc[i] / 1000).toFixed(0)}:${S.vb[i].toFixed(0)}/${S.w[i].toFixed(2)}`);
console.log('r_km:vb/w  ' + pr.join('  '));
