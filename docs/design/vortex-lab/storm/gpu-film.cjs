// node gpu-film.cjs <hours> <outDir> [json drive] [every]   the graphics-card storm from still air under a
// fixed drive, drawn as the app draws it: one PNG every `every` storm hours, with the forecaster's numbers.
const fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const hours = +(process.argv[2] || 80), out = process.argv[3] || '.', drive = JSON.parse(process.argv[4] || '{"sea":372,"seed":1}'), every = +(process.argv[5] || 10);
(async () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const html = `<body style="margin:0;background:#000"><canvas id=c width=720 height=720></canvas><script>
  const mods = {}; function require(p){ return mods[p]; }
  { const module = { exports: {} }; ${src('storm.js')}; mods['./storm.js'] = module.exports; }
  { const module = { exports: {} }; ${src('storm2d.js')}; mods['./storm2d.js'] = module.exports; }
  </script><script>${src('storm-gpu.js')}</script>`;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const pg = await b.newPage({ viewport: { width: 720, height: 720 } });
  pg.on('pageerror', (e) => console.log('[error]', e.message)); pg.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
  await pg.setContent(html); fs.mkdirSync(out, { recursive: true });
  await pg.evaluate((o) => { const M = mods['./storm2d.js']; window.M = M; window.G = StormGPU.create(document.getElementById('c').getContext('webgl2', { preserveDrawingBuffer: true }), M.create(Object.assign({ n: 128, rest: true }, o))); }, JSON.parse(process.env.OPTS || '{}'));
  for (let h = 0; h <= hours; h += every) {
    const d = await pg.evaluate(({ adv, drive }) => { const k = Math.round(adv * 3600 / G.P.dt); for (let i = 0; i < k; i++) G.step(drive); G.draw({ view: 0.8 }); return M.diagnose(G.read()); }, { adv: h === 0 ? 0 : every, drive });
    console.log(`${String(h).padStart(4)} h  vmax ${d.vmax.toFixed(1)}  rmw ${d.rmw.toFixed(0)} km  wmax ${d.wmax.toFixed(2)}  dp ${d.dp.toFixed(1)} hPa  centre ${d.cx},${d.cy}`);
    await pg.locator('#c').screenshot({ path: `${out}/f-${String(h).padStart(3, '0')}.png` });
  }
  await b.close();
})();
