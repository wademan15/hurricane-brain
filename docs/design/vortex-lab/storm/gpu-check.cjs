// node gpu-check.cjs [n] [steps]   runs the graphics-card storm and the lab reference side by side
// from the same start and reports the largest difference in every field.
const fs = require('fs'), path = require('path'); let pw; try { pw = require('playwright'); } catch { pw = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright'); } const { chromium } = pw;
// CHROME=1 runs on this computer's own graphics chip in Chrome instead of in software.
const n = +(process.argv[2] || 64), steps = +(process.argv[3] || 200);
(async () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const html = `<canvas id=c></canvas><script>
  const mods = {}; function require(p){ return mods[p]; }
  { const module = { exports: {} }; ${src('storm.js')}; mods['./storm.js'] = module.exports; }
  { const module = { exports: {} }; ${src('storm2d.js')}; mods['./storm2d.js'] = module.exports; }
  </script><script>${src('storm-gpu.js')}</script>`;
  const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome', headless: false, args: process.env.CHROME === 'high' ? ['--force_high_performance_gpu'] : [] } : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const pg = await b.newPage();
  pg.on('console', (m) => console.log('[page]', m.text())); pg.on('pageerror', (e) => console.log('[error]', e.message));
  await pg.setContent(html);
  const r = await pg.evaluate(({ n, steps }) => {
    const M = mods['./storm2d.js'];
    // A strong start so that every term is exercised within a short run.
    const opts = { n, vSeed: 30, rSeed: 60000 };
    const cpu = M.create(opts), g0 = M.create(opts);
    const gl = document.getElementById('c').getContext('webgl2');
    const G = StormGPU.create(gl, g0);
    const t0 = performance.now(); const drive = { sea: 370, seed: 0.8, f: 6e-5, thE1: 334, thE2: 340, shear: [4, -2], steer: [3, 1], mld: 40, ce: 1.8e-3, cd: 2e-3, mu: 1e-3, nu: 3000, nuB: 24000, tauRad: 100000, rSeed: 60000, patches: [{ x: 60000, y: 20000, a: 2e-4 }, { x: -90000, y: -50000, a: -1e-4 }] };
    for (let k = 0; k < steps; k++) G.step(drive); G.read(); const tg = performance.now() - t0;
    for (let k = 0; k < steps; k++) M.step(cpu, drive);
    const R = G.read(), out = { ms: tg, renderer: gl.getParameter(gl.RENDERER), err: gl.getError() };
    for (const k of ['ub', 'vb', 'u1', 'v1', 'u2', 'v2', 'h1', 'h2', 'thB', 'Q', 'w', 'sst']) {
      let d = 0, m = 0, off = k === 'h1' ? cpu.P.H1 : k === 'h2' ? cpu.P.H2 : k === 'thB' ? cpu.P.thB0 : 0;
      for (let q = 0; q < n * n; q++) { d = Math.max(d, Math.abs(R[k][q] - cpu[k][q])); m = Math.max(m, Math.abs(cpu[k][q] - off)); }
      out[k] = [d, m];
    }
    return out;
  }, { n, steps });
  console.log(`grid ${n}, ${steps} steps, graphics card time ${r.ms.toFixed(0)} ms (${r.renderer}), GL error ${r.err}`);
  let worst = 0;
  for (const k of Object.keys(r)) if (Array.isArray(r[k])) { const rel = r[k][0] / (r[k][1] || 1); worst = Math.max(worst, rel); console.log(`${k.padEnd(4)} largest difference ${r[k][0].toExponential(2)}  of range ${r[k][1].toExponential(2)}  (${(100 * rel).toFixed(4)} %)`); }
  if (r.err) worst = 1;
  console.log(worst < 1e-3 ? 'PASS: the two agree' : 'FAIL: they differ');
  await b.close(); process.exit(worst < 1e-3 ? 0 : 1);
})();
