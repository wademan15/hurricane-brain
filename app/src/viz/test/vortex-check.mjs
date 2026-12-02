#!/usr/bin/env node
/**
 * Renders the real vortex simulation headlessly and checks the authenticity rules.
 * TEST ONLY. Run from anywhere:   node app/src/viz/test/vortex-check.mjs
 *
 * (a) all-null frames            -> calm, pixel-identical across time, reason shown
 * (b) a golden cascade           -> structure forms (differs from calm) and moves while frames arrive
 * (c) frames stop                -> the picture is pixel-identical across time (no clock of its own)
 * (d) the fake test              -> the same rhythms with no alignment beyond chance draw no arm
 *                                   tracer at all (the solver's golden moisture stays exactly zero),
 *                                   and the two pictures differ to the eye: mean pixel difference
 *                                   over the vortex disc, contrast along the arm lanes, and warmth
 *                                   (vortex-b-golden.png and vortex-d-chance.png: each the same
 *                                   20 s of session time stepped in full, so not tied to this
 *                                   machine's speed)
 * (e) Data density               -> golden ratio alignment, octave alignment and each chance level
 * (f) a device without WebGL     -> the fallback visualizer is shown
 * (g) each of the twelve looks compiles and draws
 * Screenshots are written to app/src/viz/test/out/.
 *
 * This machine draws with software graphics (SwiftShader), where one step of the fluid takes about
 * a third of a second, some hundred times slower than a phone's GPU. So the page runs with the
 * too-slow fallback off and one pressure multigrid cycle a step, the fluid falls behind the
 * frames and drops steps, and the waits below are long. What is checked does not depend on speed.
 * Frame rate on real hardware is not measured here.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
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
  await page.goto(`${base}?mg=1&${query}`);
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
/**
 * The picture as numbers, read from the simulation canvas itself (no overlay, no page furniture).
 * The vortex disc is centred on the canvas with radius 0.94 of half its smaller side (the solver's
 * `unit`). Returns a GRID x GRID copy of the disc's bounding square, and two measures over the disc:
 *   lane  contrast along the arm lanes: at each of 24 radii, the standard deviation of brightness
 *         around the circle over its mean, averaged over the radii. Arms cross a circle as bright
 *         and dark lanes; an even cloud does not.
 *   warm  mean of (red - blue) / 255: gold against grey.
 */
const GRID = 96;
const grab = (page, selector = '.hb-vortex-canvas') => page.evaluate(([GRID, selector]) => {
  const src = document.querySelector(selector);
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0);
  const R = Math.min(c.width, c.height) * 0.5 * 0.94, cx = c.width / 2, cy = c.height / 2;
  const px = g.getImageData(0, 0, c.width, c.height).data;
  const at = (x, y) => { const i = 4 * (Math.min(c.height - 1, Math.max(0, Math.round(y))) * c.width + Math.min(c.width - 1, Math.max(0, Math.round(x)))); return [px[i], px[i + 1], px[i + 2]]; };
  let lane = 0, rings = 0;
  for (let k = 1; k <= 24; k++) {
    const r = R * k / 25, n = 360;
    let m = 0, v = 0; const ys = [];
    for (let a = 0; a < n; a++) { const [r_, g_, b_] = at(cx + r * Math.cos(a * 2 * Math.PI / n), cy + r * Math.sin(a * 2 * Math.PI / n)); const y = 0.2126 * r_ + 0.7152 * g_ + 0.0722 * b_; ys.push(y); m += y; }
    m /= n; for (const y of ys) v += (y - m) * (y - m);
    if (m > 1) { lane += Math.sqrt(v / n) / m; rings++; }
  }
  const grid = []; let warm = 0, bright = 0, cnt = 0;
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const u = (i + 0.5) / GRID * 2 - 1, w = (j + 0.5) / GRID * 2 - 1;
    const p = at(cx + u * R, cy + w * R);
    grid.push(...p);
    if (u * u + w * w <= 1) { warm += (p[0] - p[2]) / 255; bright += (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255; cnt++; }
  }
  return { grid, lane: rings ? lane / rings : 0, warm: warm / cnt, bright: bright / cnt };
}, [GRID, selector]);
/** Mean absolute difference of two grabs over the disc, as a share of full scale (0 to 1). */
const discDiff = (a, b) => {
  let d = 0, n = 0;
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const u = (i + 0.5) / GRID * 2 - 1, w = (j + 0.5) / GRID * 2 - 1;
    if (u * u + w * w > 1) continue;
    const k = 3 * (j * GRID + i);
    d += (Math.abs(a.grid[k] - b.grid[k]) + Math.abs(a.grid[k + 1] - b.grid[k + 1]) + Math.abs(a.grid[k + 2] - b.grid[k + 2])) / 765;
    n++;
  }
  return d / n;
};
/**
 * How far apart the golden still and the chance still must be to count as different to the eye.
 * Test tolerances, set from the stills as rendered on this machine.
 */
const DIFF = { MEAN_ABS: 0.04, LANE_RATIO: 1.3, WARM: 0.02 };
/**
 * A still that does not depend on how fast this machine draws: a second solver instance is stepped
 * through every 1/64 s step of STILL_S session seconds of a scenario's frames, from rest, then drawn
 * once framed on the outermost ring as the view frames it. Also returns what the tracers hold:
 * the mean and the share of cells above 0.1 of the arm tracer (r), the ring tracer (g) and the
 * unorganised heat (b).
 */
const STILL_S = 20;
const still = async (page, scenario, name) => {
  const r = await page.evaluate(async ([scenario, seconds]) => {
    const { Vortex } = await import('/src/viz/vortex/solver.js');
    const { VortexTimeline } = await import('/src/viz/vortex/timeline.ts');
    const { VIZ_VORTEX } = await import('/src/viz/params.ts');
    const tl = new VortexTimeline();
    document.getElementById('still')?.remove();
    const c = document.createElement('canvas');
    c.id = 'still'; c.width = c.height = 640;
    document.body.appendChild(c);
    const sim = Vortex.create(c, Vortex.TAKES[0]);
    let n = 0;
    for (let k = 0; k <= seconds * 4; k++) {
      tl.push(window.__vortex.frameFor(scenario, k * 0.25, k));
      for (let s = tl.next(); s; s = tl.next()) { sim.step(s.drive, s.ds); n++; }
    }
    let outer = 0;
    for (const m of tl.current().members) outer = Math.max(outer, Vortex.rhoOf(m.f));
    sim.draw(outer + VIZ_VORTEX.FIT_MARGIN_RHO, [0, 0]);
    const url = c.toDataURL();
    const dye = sim.read('dye');
    const tr = { r: [0, 0], g: [0, 0], b: [0, 0] };
    const cells = dye.length / 4;
    for (let i = 0; i < dye.length; i += 4) ['r', 'g', 'b'].forEach((ch, j) => { tr[ch][0] += dye[i + j] / cells; if (dye[i + j] > 0.1) tr[ch][1] += 1 / cells; });
    return { n, url, tr, coh: tl.current().coh };
  }, [scenario, STILL_S]);
  writeFileSync(resolve(out, `vortex-${name}.png`), Buffer.from(r.url.split(',')[1], 'base64'));
  const g = await grab(page, '#still');
  return { ...g, n: r.n, tr: r.tr, coh: r.coh };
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
  check('(a) all-null frames: the reason is shown in the words of the signal line', /^Signal not usable \(poor sensor contact\)$/.test(msg.trim()), msg);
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
  await shot(page, 'b-golden-live');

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
  // The two stills, made the same way: from rest, every step of 20 s of session time.
  const goldenStill = await still(page, 'golden', 'b-golden');
  const chanceStill = await still(page, 'chance', 'd-chance');
  await page.close();
  const mad = discDiff(goldenStill, chanceStill);
  const f = (x) => x.toFixed(3);
  const tr = (x) => `arm tracer mean ${f(x.tr.r[0])} over ${f(x.tr.r[1])} of cells, heat mean ${f(x.tr.b[0])} over ${f(x.tr.b[1])}, alignment beyond chance ${f(x.coh)}, ${x.n} steps`;
  console.log(`      golden: ${tr(goldenStill)}\n      chance: ${tr(chanceStill)}`);
  check('(d) chance still: no arm tracer anywhere', chanceStill.tr.r[0] === 0 && goldenStill.tr.r[0] > 0);
  const detail = `golden lane ${f(goldenStill.lane)} warm ${f(goldenStill.warm)} bright ${f(goldenStill.bright)}; chance lane ${f(chanceStill.lane)} warm ${f(chanceStill.warm)} bright ${f(chanceStill.bright)}; mean abs diff ${f(mad)}`;
  check('(d) golden and chance stills differ over the disc', mad >= DIFF.MEAN_ABS, detail);
  check('(d) arm lanes: more contrast around the circle in the golden still', goldenStill.lane >= chanceStill.lane * DIFF.LANE_RATIO, detail);
  check('(d) gold: the golden still is warmer than the chance still', goldenStill.warm - chanceStill.warm >= DIFF.WARM, detail);
}

// (e) Data density
{
  const page = await open('density=data');
  await page.evaluate(() => window.__vortex.run('both'));
  await sleep(30000);
  const text = await page.locator('[data-testid="vortex-align"]').innerText();
  check('(e) Data: golden ratio alignment and octave alignment, each beside its own chance level',
    /Golden ratio alignment\s+0\.90[\s\S]*Chance level\s+0\.31[\s\S]*Octave alignment\s+0\.74[\s\S]*Chance level\s+0\.27/i.test(text), text.replace(/\s+/g, ' '));
  await shot(page, 'e-data-both');
  const phone = await open('density=data', { width: 412, height: 600 });
  await phone.evaluate(() => window.__vortex.run('both'));
  await sleep(30000);
  // Framing: the outermost confirmed ring (3.82 Hz, rho 12.63) sits just inside the circle, and the
  // circle is as wide as the picture, so the whole vortex is in view.
  const zoom = Number(await phone.locator('.hb-vortex-zoom input').inputValue());
  const box = await phone.locator('.hb-vortex-canvas').boundingBox();
  check('(e) phone: the view is framed on the outermost ring', zoom >= 12.63 && zoom <= 13, `view rho ${zoom}, canvas ${Math.round(box.width)}x${Math.round(box.height)} of 412`);
  check('(e) phone: the picture is no wider than the screen', box.x >= 0 && box.x + box.width <= 412.5);
  const lvl = (await phone.locator('.hb-vortex-zoom').innerText()).replace(/\s+/g, ' ');
  check('(e) the scale control is labelled and names its level', /Scale/i.test(lvl) && /(Atom|Whirlpool|Hurricane|Galaxy)/.test(lvl), lvl);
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
    if (id === 1) check('(g) Calm: no scale control', (await page.locator('.hb-vortex-zoom').count()) === 0);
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
