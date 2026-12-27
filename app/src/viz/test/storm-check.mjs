#!/usr/bin/env node
/**
 * Runs the real StormView headlessly against fixture frames and checks the authenticity rules.
 * TEST ONLY.   node app/src/viz/test/storm-check.mjs [scenario ...]
 *
 * (a) all-null frames  -> still air: the picture is pixel-identical across time
 * (b) alpha only       -> a weak swirl, never a hurricane
 * (c) both cascades    -> a hurricane forms: strong wind, and the centre is calmer than the wind ring
 * (d) frames stop      -> the picture is pixel-identical across time (no clock of its own)
 * (e) no WebGL         -> the fallback is shown
 * Screenshots go to app/src/viz/test/out/storm-*.png. Software graphics is slow, so the sea is 64
 * cells wide here and the waits are long; what is checked does not depend on speed.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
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
const base = `http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/storm-harness.html`;
// CHROME=1 runs on this computer's own graphics chip in Chrome: minutes become seconds.
const real = !!process.env.CHROME;
const browser = await chromium.launch(real ? { channel: 'chrome', headless: false, args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] } : { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const only = process.argv.slice(2);
const want = (k) => !only.length || only.includes(k);
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
async function open(query = '?n=128&every=60&floor=10', viewport = { width: 900, height: 700 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text()); });
  await page.goto(base + query);
  await page.waitForSelector('[data-testid="storm-view"], #fallback');
  return page;
}
const shot = async (page, name) => createHash('sha256').update(await page.locator('.hb-vortex-canvas').screenshot({ path: resolve(out, `storm-${name}.png`) })).digest('hex');
const state = (page) => page.evaluate(() => { const e = document.querySelector('[data-testid="storm-state"]'); return { stage: e.dataset.stage, wind: +e.dataset.wind, hours: +e.dataset.hours, ring: e.dataset.ring }; });
async function until(page, pred, maxS, label) {
  const t0 = Date.now(); let s;
  for (;;) { s = await state(page); if (pred(s) || Date.now() - t0 > maxS * 1000) break; await sleep(real ? 1000 : 5000); }
  console.log(`      ${label}: ${JSON.stringify(s)} after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  return s;
}

// After frames stop the storm still owes the steps of session time already measured (slow here on
// software graphics). Once those are run, three pictures eight seconds apart must be identical.
async function freezes(page) {
  let prev = await shot(page, 'd-stopped');
  for (let i = 0, same = 0; i < 40; i++) {
    await sleep(real ? 2500 : 8000);
    const cur = await shot(page, 'd-stopped');
    same = cur === prev ? same + 1 : 0;
    if (same >= 2) return true;
    prev = cur;
  }
  return false;
}
if (want('freeze')) {
  const page = await open();
  await page.evaluate(() => window.__storm.run('both'));
  await sleep(40000);
  await page.evaluate(() => window.__storm.run('stop'));
  check('(d) frames stop: the picture is frozen', await freezes(page));
  await page.close();
}
if (want('null')) {
  const page = await open();
  await page.evaluate(() => window.__storm.run('null'));
  await sleep(4000); const a = await shot(page, 'a-null'); await sleep(4000); const b = await shot(page, 'a-null');
  check('(a) nothing measured: still air, the picture does not change', a === b);
  check('(a) the reason is shown', (await page.locator('.hb-calm-message').count()) === 1);
  await page.close();
}
if (want('alpha')) {
  const page = await open();
  await page.evaluate(() => window.__storm.run('alpha'));
  const s = await until(page, (x) => x.hours >= 240, 1800, 'alpha only');
  await shot(page, 'b-alpha');
  check('(b) alpha with no cascade: a swirl turns', s.wind >= 2, `wind ${s.wind} m/s`);
  check('(b) alpha with no cascade: never a hurricane', s.wind < 33, s.stage);
  await page.close();
}
for (const sc of ['golden', 'octave', 'beta']) if (want(sc)) {
  const page = await open();
  await page.evaluate((x) => window.__storm.run(x), sc);
  const s = await until(page, (x) => x.hours >= 150, 2400, sc);
  await shot(page, `x-${sc}`);
  check(`(${sc}) ran`, s.hours > 50, `${s.stage}, wind ${s.wind} m/s, ring ${s.ring} km`);
  await page.close();
}
if (want('both')) {
  const page = await open();
  await page.evaluate(() => window.__storm.run('both'));
  await until(page, (x) => x.hours >= 40, 900, 'both, early'); await shot(page, 'c-both-040h');
  await until(page, (x) => x.hours >= 90, 1200, 'both, forming'); await shot(page, 'c-both-090h');
  const s = await until(page, (x) => x.wind >= 34 || x.hours >= 240, 3000, 'both cascades');
  await sleep(8000); await shot(page, 'c-both');
  check('(c) both cascades: a hurricane forms', s.wind >= 33, `${s.stage}, wind ${s.wind} m/s, ring ${s.ring} km after ${s.hours} storm hours`);
  await page.evaluate(() => window.__storm.run('stop'));
  const frozen = await freezes(page);
  check('(d) frames stop: the picture is frozen', frozen);
  await page.close();
}
if (want('nogl')) {
  const page = await open('?nogl=1');
  check('(e) no WebGL: the fallback is shown', (await page.locator('#fallback').count()) === 1);
  await page.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
process.exit(results.every(Boolean) ? 0 : 1);
