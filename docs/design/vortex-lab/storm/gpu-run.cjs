// node gpu-run.cjs <hours> <outDir> [json options]   the graphics-card storm; writes the forecaster's
// numbers every 10 h and rain / wind maps (PGM) at the same times.
const fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const hours = +(process.argv[2] || 100), out = process.argv[3] || '.', opts = JSON.parse(process.argv[4] || '{}');
(async () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const html = `<canvas id=c></canvas><script>
  const mods = {}; function require(p){ return mods[p]; }
  { const module = { exports: {} }; ${src('storm.js')}; mods['./storm.js'] = module.exports; }
  { const module = { exports: {} }; ${src('storm2d.js')}; mods['./storm2d.js'] = module.exports; }
  </script><script>${src('storm-gpu.js')}</script>`;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const pg = await b.newPage();
  pg.on('pageerror', (e) => console.log('[error]', e.message));
  await pg.setContent(html); fs.mkdirSync(out, { recursive: true });
  await pg.evaluate((opts) => { const M = mods['./storm2d.js']; window.M = M; window.G = StormGPU.create(document.getElementById('c').getContext('webgl2'), M.create(opts)); }, opts);
  const t0 = Date.now();
  for (let h = 0; h <= hours; h += 10) {
    const r = await pg.evaluate((adv) => {
      const P = G.P, k = Math.round(adv * 3600 / P.dt); for (let i = 0; i < k; i++) G.step();
      const S = G.read(), d = M.diagnose(S), n = P.n, rain = [], wind = [];
      for (let q = 0; q < n * n; q++) { rain.push(Math.max(0, Math.min(255, Math.round(255 * Math.sqrt(Math.max(0, S.Q[q]) / 4))))); wind.push(Math.max(0, Math.min(255, Math.round(255 * Math.hypot(S.ub[q], S.vb[q]) / 70)))); }
      return { d, n, rain, wind };
    }, h === 0 ? 0 : 10);
    const d = r.d, tag = String(h).padStart(3, '0');
    console.log(`${String(h).padStart(4)} h  vmax ${d.vmax.toFixed(1)}  rmw ${d.rmw.toFixed(0)} km  wmax ${d.wmax.toFixed(2)}  dp ${d.dp.toFixed(1)} hPa  centre ${d.cx},${d.cy}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    for (const k of ['rain', 'wind']) fs.writeFileSync(`${out}/${k}-${tag}.pgm`, Buffer.concat([Buffer.from(`P5\n${r.n} ${r.n}\n255\n`), Buffer.from(r[k])]));
    if (!isFinite(d.vmax)) break;
  }
  await b.close();
})();
