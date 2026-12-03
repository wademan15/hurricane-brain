// node drive.js   the ring model with the sea's heat changed during the run: does the storm follow its fuel?
const M = require('./storm.js');
const S = M.create({ open: true });
const sea = (h) => (h < 100 ? 372 : h < 180 ? 352 : 372);
for (let k = 0; k <= 280 * 600; k++) {
  const h = S.t / 3600;
  if (k % (10 * 600) === 0) { const d = M.diagnose(S); console.log(`${h.toFixed(0).padStart(4)} h  sea ${sea(h)} K  vmax ${d.vmax.toFixed(1)} m/s  rmw ${d.rmw.toFixed(0)} km  wall updraft ${d.wmax.toFixed(2)} m/s  eye ${d.eye.toFixed(0)} km  dp ${d.dp.toFixed(1)} hPa`); }
  M.step(S, sea(h));
}
