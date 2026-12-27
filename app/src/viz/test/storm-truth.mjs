#!/usr/bin/env node
/**
 * Does the storm follow what is measured? Changes one measured signal at a time and times the answer.
 * TEST ONLY.   CHROME=1 node app/src/viz/test/storm-truth.mjs [signal ...]
 *
 * Two storms get the same steady signals. At 60 s one signal changes in the second storm, and at 100 s it changes back.
 *   seen     seconds from the change until the two pictures differ visibly (root mean square of the brightness
 *            difference over SEEN, on a scale of 0..255, in the view a phone opens with)
 *   gone     seconds from the change back until they no longer differ, or '-' when they still do 60 s later
 *   eye      the most the number for the sound reached in the whole run, steady > changed
 *   the rest the changed storm minus the steady one, at the end of the 40 s: wind, rain and brightness
 * Signals enter as `StormMeasures`, after the engine and before all smoothing.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '../../..');
const out = resolve(here, 'out');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(resolve(execSync('npm root -g').toString().trim(), 'playwright'))); }
const { createServer } = await import(pathToFileURL(resolve(appRoot, 'node_modules/vite/dist/node/index.js')).href);
const server = await createServer({ root: appRoot, configFile: resolve(appRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome', headless: false } : { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const SEEN = 6;
/** [name, signals before, signals after] on top of the steady ones: a plain Alpha session, or a storm with both cascades. */
const CASES = [
  ['alpha rises', { alpha: 0.2 }, { alpha: 1 }], ['alpha falls', { alpha: 1 }, { alpha: 0 }],
  ['alpha rhythm lost', {}, { alpha: 0, seed: null }],
  ['alpha faster', { iaf: 0.2 }, { iaf: 0.9 }], ['theta rises', {}, { theta: 1 }], ['delta rises', {}, { delta: 1 }],
  ['gamma rises', {}, { gamma: 1 }], ['high beta rises', {}, { highBeta: 1 }], ['low beta rises', {}, { smr: 1 }],
  ['left-right locking', {}, { lr: 0.8 }], ['front-back locking', {}, { fb: 0.8 }],
  ['heart coherence', { heart: 0.1 }, { heart: 0.9 }], ['brain-heart link', { link: 0 }, { link: 0.9 }],
  ['golden cascade', {}, { phi: 0.8 }], ['octave cascade', {}, { oct: 0.8 }], ['both cascades', {}, { phi: 0.8, oct: 0.8 }],
  ['both + theta', {}, { phi: 0.8, oct: 0.8, theta: 1 }], ['head movement', {}, { motion: 1 }],
];
const only = process.argv.slice(2);
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/storm-harness.html`);
  await page.evaluate(async () => {
    const [I, { eyeOf }, { Storm }, { VIZ_STORM }] = await Promise.all(['/src/viz/storm/inputs.ts', '/src/viz/storm/eye.ts', '/src/viz/storm/solver.js', '/src/viz/params.ts'].map((m) => import(m)));
    const W = 412, H = 700, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    const sim = Storm.gpu(gl, Storm.create({ n: VIZ_STORM.N, rest: true }));
    const xi = [-0.6, 0.3, 0.8, -0.2, 0.5, -0.9, 0.1, 0.4, -0.3, 0.7, -0.5, 0.2, 0.9, -0.4, 0.3, -0.7].map((x) => x * 0.6);
    const steady = { ...I.NO_MEASURES, seed: 0.7, alpha: 0.7, theta: 0.2, delta: 0.1, gamma: 0.05, smr: 0.05, highBeta: 0.05, iaf: 0.5, slope: 0.6, lr: 0.05, fb: 0.05, heart: 0.2, motion: 0.05, xi };
    window.run = (before, after, from, to, end, shots = []) => {
      sim.reset();
      let i = I.REST_INPUTS, owed = 0;
      const rows = [], pics = {}, h = 1 / 32;
      for (let k = 1; k <= end * 32; k++) {
        const t = k * h, m = { ...steady, ...before, ...(t > from && t <= to ? after : {}) };
        i = I.advanceInputs(i, m, false, h);
        const d = I.stormDrive(i, sim.P);
        for (owed += (h * VIZ_STORM.STORM_S_PER_S) / sim.P.dt; owed >= 1; owed--) sim.step(d);
        if (k % 16 === 0) {
          sim.draw({ view: VIZ_STORM.VIEW_START, radius: W / 2, sea: [0.016, 0.085, 0.17], cloud: [0.965, 0.975, 0.985], sheen: [0.12, 0.36, 0.46] });
          const px = new Uint8Array(4 * W * H);
          gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const g = new Float32Array((W >> 2) * (H >> 2));
          for (let y = 0; y < (H >> 2) * 4; y++) for (let x = 0; x < W; x++) g[(y >> 2) * (W >> 2) + (x >> 2)] += px[4 * (y * W + x) + 1] / 16;
          const s = sim.read(), dg = Storm.diagnose(s);
          rows.push({ t, g, wind: dg.vmax, ring: dg.rmw, eye: eyeOf(s, dg.cx, dg.cy), rain: s.Q.reduce((a, b) => a + b, 0) });
          if (shots.includes(t)) pics[t] = cv.toDataURL('image/png');
        }
      }
      return { rows, pics };
    };
    window.compare = (before, after, seen) => {
      const a = window.run(before, {}, 60, 100, 160).rows, r = window.run(before, after, 60, 100, 160, [60, 65, 70, 80, 100, 120]), b = r.rows;
      const diff = b.map((x, k) => Math.sqrt(x.g.reduce((s, v, q) => s + (v - a[k].g[q]) ** 2, 0) / x.g.length));
      const at = (t) => b.findIndex((x) => x.t >= t), mean = (g) => g.reduce((s, v) => s + v, 0) / g.length;
      const first = diff.findIndex((d, k) => b[k].t > 60 && d > seen);
      let last = diff.length - 1; while (last >= 0 && diff[last] <= seen) last--;
      const e = at(100), at2 = (k) => +(diff[at(60 + k)] ?? 0).toFixed(1);
      return { seen: first < 0 || b[first].t > 100 ? '-' : b[first].t - 60, gone: last === diff.length - 1 ? '-' : last < 0 ? 0 : Math.max(0, b[last].t - 100), d2: at2(2), d5: at2(5), d10: at2(10), d20: at2(20), d40: at2(40),
        wind: `${a[e].wind.toFixed(1)} > ${b[e].wind.toFixed(1)}`, rain: `${a[e].rain.toFixed(0)} > ${b[e].rain.toFixed(0)}`, eye: `${Math.max(...a.map((x) => x.eye)).toFixed(2)} > ${Math.max(...b.map((x) => x.eye)).toFixed(2)}`, bright: `${mean(a[e].g).toFixed(0)} > ${mean(b[e].g).toFixed(0)}`, pics: r.pics };
    };
  });
  console.log('signal'.padEnd(20), 'seen'.padEnd(6), 'gone'.padEnd(6), 'difference at 2, 5, 10, 20, 40 s'.padEnd(34), 'wind m/s'.padEnd(14), 'rain'.padEnd(12), 'eye, most'.padEnd(14), 'brightness');
  for (const [name, before, after] of CASES) {
    if (only.length && !only.some((o) => name.includes(o))) continue;
    const r = await page.evaluate(([b, a, s]) => window.compare(b, a, s), [before, after, SEEN]);
    console.log(name.padEnd(20), String(r.seen).padEnd(6), String(r.gone).padEnd(6), [r.d2, r.d5, r.d10, r.d20, r.d40].join('  ').padEnd(34), r.wind.padEnd(14), r.rain.padEnd(12), r.eye.padEnd(14), r.bright);
    if (process.env.SHOTS) for (const [t, p] of Object.entries(r.pics)) writeFileSync(resolve(out, `truth-${name.replace(/\W+/g, '-')}-${t}.png`), Buffer.from(p.split(',')[1], 'base64'));
  }
} finally {
  await browser.close();
  await server.close();
}
