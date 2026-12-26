#!/usr/bin/env node
/**
 * Measures how smoothly the real StormView runs in a real Chrome window on this computer's graphics chip.
 * TEST ONLY.   node app/src/viz/test/storm-bench.mjs [--gpu=high|low] [--w=1280 --h=800 --dpr=2] [--slow-cpu=4]
 *                 [--seconds=12] [--warm=20] [--json]
 *
 * A hurricane is formed first (--warm seconds of fixture frames at up to four times the real rate), then for --seconds it records:
 *   frame     time between drawn frames (what the eye sees as smoothness)
 *   steps     storm steps in each drawn frame: steady is smooth motion, bursts are jerks
 *   js        time the page's own code takes per frame
 *   gl calls  graphics calls per second
 *   kept      share of session time the storm simulated
 * --gpu asks Windows for the fast (high) or the power-saving (low) chip; the chip actually used is printed.
 * A phone size with --slow-cpu is emulation on this computer, never a phone measurement.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '../../..');
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require(resolve(execSync('npm root -g').toString().trim(), 'playwright')); }
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const W = +arg('w', 1280), H = +arg('h', 800), DPR = +arg('dpr', 2), warm = +arg('warm', 20), secs = +arg('seconds', 12);
const gpu = arg('gpu', ''), slowCpu = +arg('slow-cpu', 1), shot = arg('shot', '');

const { createServer } = await import(pathToFileURL(resolve(appRoot, 'node_modules/vite/dist/node/index.js')).href);
const server = await createServer({ root: appRoot, configFile: resolve(appRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const args = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
if (gpu === 'high') args.push('--force_high_performance_gpu');
if (gpu === 'low') args.push('--force_low_power_gpu');
const browser = await pw.chromium.launch({ channel: 'chrome', headless: false, args });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.addInitScript(() => {
  const B = (window.__bench = { on: false, frames: [], js: [], steps: [], calls: 0, reads: [], chip: '', now: 0 });
  const P = WebGL2RenderingContext.prototype;
  for (const k of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, k);
    if (typeof d.value !== 'function') continue;
    const f = d.value;
    P[k] = function (...a) {
      B.calls++;
      if (k === 'readPixels' || k === 'getBufferSubData') { const t = performance.now(); const r = f.apply(this, a); if (B.on) B.reads.push(performance.now() - t); return r; }
      if (k === 'drawArrays') B.draws = (B.draws ?? 0) + 1;
      return f.apply(this, a);
    };
  }
  const raf = window.requestAnimationFrame.bind(window);
  let last = 0;
  window.requestAnimationFrame = (cb) => raf((t) => {
    const d0 = B.draws ?? 0, a = performance.now();
    cb(t);
    if (B.on) { B.js.push(performance.now() - a); if (last) B.frames.push(t - last); B.steps.push((B.draws ?? 0) - d0); }
    last = t;
  });
});
await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/storm-harness.html?density=data`);
await page.waitForSelector('[data-testid="storm-view"]');
if (slowCpu > 1) { const c = await page.context().newCDPSession(page); await c.send('Emulation.setCPUThrottlingRate', { rate: slowCpu }); }
// The storm forms at up to four times real speed, then settles at the engine's own four frames a second.
await page.evaluate(() => { window.__storm.every(60); window.__storm.run('both'); });
await page.waitForTimeout(warm * 1000);
await page.evaluate(() => window.__storm.every(250));
await page.waitForTimeout(4000);
const h0 = await page.evaluate(() => { const B = window.__bench; B.on = true; B.calls0 = B.calls; B.t0 = performance.now(); return +document.querySelector('[data-testid="storm-state"]').dataset.hours; });
await page.waitForTimeout(secs * 1000);
const r = await page.evaluate((h0) => {
  const B = window.__bench; B.on = false;
  const s = document.querySelector('[data-testid="storm-state"]').dataset;
  const c = document.querySelector('.hb-vortex-canvas');
  const gl = c.getContext('webgl2'), e = gl.getExtension('WEBGL_debug_renderer_info');
  return { chip: gl.getParameter(e.UNMASKED_RENDERER_WEBGL), canvas: `${c.width}x${c.height}`, el: (performance.now() - B.t0) / 1000, calls: B.calls - B.calls0, frames: B.frames, js: B.js, draws: B.steps, reads: B.reads, wind: +s.wind, stage: s.stage, hours: +s.hours - h0 };
}, h0);
if (shot) await page.screenshot({ path: shot });
await browser.close(); await server.close();
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : 0; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const f2 = (x) => x.toFixed(2);
const med = q(r.frames, 0.5);
const drawn = r.draws.filter((d) => d > 0).length;
console.log(`chip      ${r.chip}`);
console.log(`canvas    ${r.canvas} at ${W}x${H} css, cpu slowed ${slowCpu}x`);
console.log(`storm     ${r.stage}, ${r.wind} m/s; ${f2(r.hours)} storm hours in ${f2(r.el)} s (kept ${(100 * r.hours / r.el).toFixed(0)}%)`);
console.log(`frame ms  median ${f2(med)}  p95 ${f2(q(r.frames, 0.95))}  p99 ${f2(q(r.frames, 0.99))}  worst ${f2(q(r.frames, 1))}  (${(1000 / mean(r.frames)).toFixed(0)} per second; ${r.frames.filter((x) => x > 1.5 * med).length} late of ${r.frames.length})`);
console.log(`moving    picture changed in ${(100 * drawn / r.draws.length).toFixed(0)}% of frames; draw passes per frame median ${q(r.draws, 0.5)} p95 ${q(r.draws, 0.95)} max ${q(r.draws, 1)}`);
console.log(`js ms     median ${f2(q(r.js, 0.5))}  p95 ${f2(q(r.js, 0.95))}  worst ${f2(q(r.js, 1))}`);
console.log(`gl calls  ${(r.calls / r.el / 1000).toFixed(0)} thousand per second`);
console.log(`reads     ${r.reads.length}, median ${f2(q(r.reads, 0.5))} ms, worst ${f2(q(r.reads, 1))} ms`);
process.exit(0);
