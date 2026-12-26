#!/usr/bin/env node
/**
 * Checks a live picture (the brain and those on the same stage) with fixture frames. TEST ONLY.
 *   CHROME=1 node src/viz/test/live-check.mjs [brain ...]   CHROME=high picks the faster chip
 * (a) nothing measured: dark and still   (b) frames stop: frozen   (c) each scenario draws, and differs
 * (d) no WebGL: the fallback   (e) no page errors.  Also prints frame times and writes screenshots to out/live-*.png.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), appRoot = resolve(here, '../../..'), out = resolve(here, 'out');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(resolve(execSync('npm root -g').toString().trim(), 'playwright'))); }
const { createServer } = await import(pathToFileURL(resolve(appRoot, 'node_modules/vite/dist/node/index.js')).href);
const server = await createServer({ root: appRoot, configFile: resolve(appRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/live-harness.html`;
const real = process.env.CHROME;
const browser = await chromium.launch(real
  ? { channel: 'chrome', headless: false, args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(real === 'high' ? ['--force_high_performance_gpu'] : [])] }
  : { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let bad = 0;
const check = (name, ok, detail = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const views = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const SCENES = ['weak', 'alpha', 'golden', 'octave', 'both', 'body'];

async function open(query, viewport = { width: 1000, height: 760 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/favicon|this device cannot draw|GPU stall/.test(m.text() + m.location().url)) errors.push(m.text()); });
  await page.goto(base + query);
  await page.waitForSelector('[data-testid="live-picture"], #fallback');
  return page;
}
const shot = async (page, name) => createHash('sha256').update(await page.locator('.hb-vortex-canvas').screenshot({ path: resolve(out, `live-${name}.png`) })).digest('hex');

await Promise.all((views.length ? views : ['brain', 'spiral', 'water', 'aurora']).map(async (v) => {
  const page = await open(`?view=${v}`);
  const run = (s) => page.evaluate((x) => window.__live.run(x), s);
  await run('null');
  await sleep(3000); // the first frames change the words over the picture
  const n1 = await shot(page, `${v}-null`);
  await sleep(1200);
  check(`${v} (a) nothing measured: still`, n1 === await shot(page, `${v}-null`));
  const seen = new Set([n1]);
  for (const s of SCENES) {
    await run(s);
    await sleep(6500);
    seen.add(await shot(page, `${v}-${s}`));
  }
  check(`${v} (c) every scenario draws its own picture`, seen.size === SCENES.length + 1);
  const t = await page.evaluate(() => new Promise((done) => {
    const g = []; let last = 0; const t0 = performance.now();
    const f = (n) => { if (last) g.push(n - last); last = n; if (n - t0 < 4000) requestAnimationFrame(f); else { g.sort((a, b) => a - b); done({ mid: g[g.length >> 1], p99: g[Math.floor(g.length * 0.99)], worst: g.at(-1) }); } };
    requestAnimationFrame(f);
  }));
  console.log(`      ${v}: frame ms median ${t.mid.toFixed(1)}, p99 ${t.p99.toFixed(1)}, worst ${t.worst.toFixed(1)}`);
  await run('stop');
  await sleep(2600);
  const s1 = await shot(page, `${v}-stopped`);
  await sleep(1500);
  check(`${v} (b) frames stop: frozen`, s1 === await shot(page, `${v}-stopped`));
  const phone = await open(`?view=${v}`, { width: 412, height: 760 });
  await phone.evaluate(() => window.__live.run('body'));
  await sleep(6000);
  await shot(phone, `${v}-phone`);
  const short = await open(`?view=${v}`, { width: 1074, height: 178 });
  await short.evaluate(() => window.__live.run('body'));
  await sleep(5000);
  await shot(short, `${v}-short`);
  const none = await open(`?view=${v}&nogl=1`);
  check(`${v} (d) no WebGL: the fallback`, (await none.locator('#fallback').count()) === 1);
}));
check('(e) no page errors', !errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
process.exit(bad ? 1 : 0);
