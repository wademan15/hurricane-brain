#!/usr/bin/env node
/**
 * Renders the real vortex simulation headlessly and checks the authenticity rules.
 * TEST ONLY. Run from anywhere:   node app/src/viz/test/vortex-check.mjs
 *
 * (a) all-null frames            -> calm, pixel-identical across time, reason shown
 * (b) a golden cascade           -> structure forms (differs from calm) and moves while frames arrive
 * (c) frames stop                -> the picture is pixel-identical across time (no clock of its own)
 * (d) the fake test              -> the same rhythms with no alignment beyond chance draw no arm
 *                                   tracer at all (the solver's golden moisture stays exactly zero)
 * (e) Data density               -> golden ratio alignment, octave alignment and each chance level
 * (f) a device without WebGL     -> the fallback visualizer is shown
 * (g) each of the twelve looks compiles and draws
 * Screenshots are written to app/src/viz/test/out/.
 *
 * This machine draws with software graphics (SwiftShader), where one step of the fluid takes about
 * a third of a second, some hundred times slower than a phone's GPU. So the page runs with the
 * too-slow fallback off and four pressure iterations instead of forty, the fluid falls behind the
 * frames and drops steps, and the waits below are long. What is checked does not depend on speed.
 * Frame rate on real hardware is not measured here.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '../../..');
const out = resolve(here, 'out');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/opt/node22/lib/node_modules/playwright'));
}
const { createServer } = await import(resolve(appRoot, 'node_modules/vite/dist/node/index.js'));

const server = await createServer({ root: appRoot, configFile: resolve(appRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/vortex-harness.html`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

async function open(query, viewport = { width: 900, height: 700 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}?jacobi=4&${query}`);
  await page.waitForSelector('[data-testid="vortex-view"], #fallback');
  return page;
}
/** Hash of the simulation canvas pixels (the solver keeps its drawing buffer). */
const hash = async (page) => {
  const url = await page.evaluate(() => document.querySelector('.hb-vortex-canvas').toDataURL());
  return createHash('sha256').update(url).digest('hex');
};
/** Wait until the picture has stopped changing: two hashes `gapMs` apart are equal. */
const settle = async (page, gapMs = 3000, timeoutMs = 150000) => {
  const t0 = Date.now();
  let a = await hash(page);
  for (;;) {
    await sleep(gapMs);
    const b = await hash(page);
    if (a === b) return b;
    if (Date.now() - t0 > timeoutMs) return null;
    a = b;
  }
};
const shot = (page, name) => page.screenshot({ path: resolve(out, `vortex-${name}.png`) });

// (a) all null
{
  const page = await open('density=balanced');
  await page.evaluate(() => window.__vortex.run('null'));
  await sleep(4000);
  const h1 = await hash(page);
  await sleep(4000);
  const h2 = await hash(page);
  check('(a) all-null frames: pixel-identical across time', h1 === h2);
  const msg = await page.locator('.hb-vortex-message').innerText();
  check('(a) all-null frames: the reason is shown', /poor sensor contact/.test(msg), msg);
  check('(a) all-null frames: not veiled as stale', (await page.locator('[data-stale]').count()) === 0);
  const label = await page.locator('.hb-vortex-picture').getAttribute('aria-label');
  check('(a) text alternative names the state', /calm water/.test(label ?? ''), label ?? '');
  await shot(page, 'a-null');

  // (b) golden cascade
  await page.evaluate(() => window.__vortex.run('golden'));
  await sleep(30000);
  const g1 = await hash(page);
  await sleep(3000);
  const g2 = await hash(page);
  check('(b) golden cascade: structure forms (differs from calm)', g1 !== h2);
  check('(b) golden cascade: moves while frames arrive', g1 !== g2);
  check('(b) no message over a formed vortex', (await page.locator('.hb-vortex-message').count()) === 0);
  await shot(page, 'b-golden');

  // (c) frames stop
  await page.evaluate(() => window.__vortex.run('stop'));
  // The steps still owed for frames already received run out; after that nothing may change.
  const s1 = await settle(page);
  await sleep(5000);
  const s2 = await hash(page);
  check('(c) frames stopped: pixel-identical across time', s1 !== null && s1 === s2);
  check('(c) frames stopped: says so', /No data/.test(await page.locator('.hb-vortex-message').innerText()));
  await shot(page, 'c-stopped');
  await page.close();
}

// (d) the fake test: read the solver's tracers back
{
  const page = await open('density=balanced');
  const probe = async (scenario) => {
    await page.evaluate((s) => window.__vortex.run(s), scenario);
    await sleep(6000);
    await page.evaluate(() => window.__vortex.run('stop'));
    return page.evaluate(() => {
      // The view's own solver instance is private; run the same frames through a second one.
      return import('/src/viz/vortex/solver.js').then(async ({ Vortex }) => {
        const { VortexTimeline } = await import('/src/viz/vortex/timeline.ts');
        const tl = new VortexTimeline();
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const sim = Vortex.create(c, Vortex.TAKES[0]);
        for (const f of window.__vortex.frames.slice(-12)) tl.push(f);
        let n = 0;
        for (let s = tl.next(); s; s = tl.next()) { sim.step(s.drive, s.ds); n++; }
        const dye = sim.read('dye');
        let arms = 0, heat = 0, bad = 0;
        for (let i = 0; i < dye.length; i += 4) { arms = Math.max(arms, dye[i]); heat = Math.max(heat, dye[i + 2]); if (!Number.isFinite(dye[i])) bad++; }
        sim.destroy();
        return { n, arms, heat, bad };
      });
    });
  };
  const chance = await probe('chance');
  check('(d) fake test: rhythms at chance draw no arm tracer', chance.arms === 0 && chance.bad === 0, JSON.stringify(chance));
  const golden = await probe('golden');
  check('(d) the same rhythms beyond chance do', golden.arms > 0.001 && golden.bad === 0, JSON.stringify(golden));
  await page.evaluate(() => window.__vortex.run('chance'));
  await sleep(20000);
  await shot(page, 'd-chance');
  await page.close();
}

// (e) Data density
{
  const page = await open('density=data');
  await page.evaluate(() => window.__vortex.run('both'));
  await sleep(30000);
  const text = await page.locator('[data-testid="vortex-align"]').innerText();
  check('(e) Data: golden ratio alignment beside octave alignment and both chance levels',
    /Golden ratio alignment\s+0\.90[\s\S]*Chance level\s+0\.31[\s\S]*Octave alignment\s+0\.90[\s\S]*Chance level\s+0\.31/i.test(text), text.replace(/\s+/g, ' '));
  await shot(page, 'e-data-both');
  const phone = await open('density=data', { width: 412, height: 600 });
  await phone.evaluate(() => window.__vortex.run('both'));
  await sleep(30000);
  await shot(phone, 'e-data-both-phone');
  await phone.close();
  await page.close();
}

// (f) no WebGL
{
  const page = await open('nogl=1');
  check('(f) no WebGL: the fallback is shown', (await page.locator('#fallback').count()) === 1);
  await page.close();
}

// (g) all looks
{
  let ok = 0;
  for (let id = 1; id <= 12; id++) {
    const before = errors.length;
    const page = await open(`density=calm&take=${id}`, { width: 500, height: 500 });
    await page.evaluate(() => window.__vortex.run('both'));
    await sleep(12000);
    const present = (await page.locator('.hb-vortex-canvas').count()) === 1;
    await shot(page, `look-${String(id).padStart(2, '0')}`);
    await page.close();
    if (present && errors.length === before) ok++;
  }
  check('(g) all twelve looks compile and draw', ok === 12, `${ok} of 12`);
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
