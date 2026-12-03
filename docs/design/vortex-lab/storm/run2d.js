// node run2d.js <hours> <outDir>   writes rain (w) and wind speed maps as PGM every 10 h
const fs = require('fs'); const M = require('./storm2d.js');
const hours = +(process.argv[2] || 160), out = process.argv[3] || '.';
const S = M.create(Object.assign({ n: +(process.env.N || 192) }, JSON.parse(process.env.OPTS || '{}'))); const n = S.P.n; fs.mkdirSync(out, { recursive: true });
const steps = Math.round(hours * 3600 / S.P.dt), every = Math.round(10 * 3600 / S.P.dt);
function pgm(name, f) { const b = Buffer.alloc(n * n); for (let q = 0; q < n * n; q++) b[q] = Math.max(0, Math.min(255, Math.round(f(q)))); fs.writeFileSync(`${out}/${name}.pgm`, Buffer.concat([Buffer.from(`P5\n${n} ${n}\n255\n`), b])); }
for (let k = 0; k <= steps; k++) {
  if (k % every === 0) { const d = M.diagnose(S); console.log(`${d.hours.toFixed(0).padStart(4)} h  vmax ${d.vmax.toFixed(1)}  rmw ${d.rmw.toFixed(0)} km  wmax ${d.wmax.toFixed(2)}  dp ${d.dp.toFixed(1)} hPa  centre ${d.cx},${d.cy}`);
    if (!isFinite(d.vmax)) break; const tag = String(Math.round(d.hours)).padStart(3, '0');
    pgm(`rain-${tag}`, (q) => 255 * Math.sqrt(Math.max(0, S.Q[q]) / 4)); pgm(`wind-${tag}`, (q) => 255 * Math.hypot(S.ub[q], S.vb[q]) / 60); }
  M.step(S);
}
