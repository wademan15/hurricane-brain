const M = require('./storm.js');
function run(name, opts, sea, hours = 160) { const S = M.create(opts); const steps = Math.round(hours * 3600 / S.P.dt); for (let k = 0; k < steps; k++) M.step(S, sea); const d = M.diagnose(S); console.log(name.padEnd(22), `vmax ${d.vmax.toFixed(1)} m/s  rmw ${d.rmw.toFixed(0)} km  eye ${d.eye.toFixed(0)} km  wall updraft ${d.wmax.toFixed(2)} m/s  dp ${d.dp.toFixed(1)} hPa`); }
run('warm sea (372 K)', {}, 372);
run('cool sea (356 K)', {}, 356);
run('warmer sea (378 K)', {}, 378);
run('no rotation', { f: 0 }, 372);
run('no seed swirl', { vSeed: 0 }, 372);
