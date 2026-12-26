#!/usr/bin/env node
/**
 * Draws the storm at chosen moments of a recorded session, with every measured frame used and none skipped.
 * TEST ONLY.   node app/src/viz/test/storm-replay.mjs [seconds ...]      (20 54 120 when none are given)
 * CHROME=1 runs on this computer's own graphics chip in Chrome. OUT=name prefixes the pictures.
 *
 * The recording (recordings/alpha-realistic-120s.json.gz) is a real app session: Train > Alpha, 10 minutes,
 * simulator scene Realistic, phone size 360 x 780. It is the simulator, not a person.
 * Format: { box: [css width, css height of the picture], rec: [[kind, frame, ms since the picture opened], ...] }
 *   kind 'f' = slow, fast or heart frame (StormTimeline.push), 'd' = depth (pushDepth), 'l' = brain-heart link (pushLink),
 *   in the order StormView received them. In the slow frames each spectrum's `psd` is left empty
 *   to save space: the storm reads `flat`, `bands` and the background instead. Everything else is as it was received.
 * Replay: each frame is pushed in order and the timeline is run dry after it, one storm step per P.dt of storm time, as
 * StormView does on a device that keeps up. The view, size and colours are StormView's own on a phone.
 * Pictures go to app/src/viz/test/out/. Software graphics needs about 13 minutes for 120 s.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '../../..');
const out = resolve(here, 'out');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(resolve(execSync('npm root -g').toString().trim(), 'playwright'))); }
const { box, rec } = JSON.parse(gunzipSync(readFileSync(resolve(here, 'recordings/alpha-realistic-120s.json.gz'))));
const times = process.argv.slice(2).map(Number).filter((t) => t > 0).sort((a, b) => a - b);
if (!times.length) times.push(20, 54, 120);

const { createServer } = await import(pathToFileURL(resolve(appRoot, 'node_modules/vite/dist/node/index.js')).href);
const server = await createServer({ root: appRoot, configFile: resolve(appRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome', headless: false } : { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/src/viz/test/storm-harness.html`);
  console.log(await page.evaluate(async ([w, h]) => {
    const [{ StormTimeline, stormDrive, isRest }, { Storm }, { VIZ_STORM, VIZ_VORTEX }] = await Promise.all(['/src/viz/storm/inputs.ts', '/src/viz/storm/solver.js', '/src/viz/params.ts'].map((m) => import(m)));
    const c = document.createElement('canvas');
    c.width = Math.round(w * VIZ_VORTEX.DPR_CAP_NARROW);
    c.height = Math.round(h * VIZ_VORTEX.DPR_CAP_NARROW);
    const gl = c.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false });
    const sim = Storm.gpu(gl, Storm.create({ n: VIZ_STORM.N, rest: true }));
    const tl = new StormTimeline({ chance: 'a', stepHz: 64 });
    let epoch = tl.epoch, owed = 0, rest = true, steps = 0;
    window.feed = (frames) => {
      for (const [kind, f] of frames) {
        if (kind === 'f') tl.push(f); else if (kind === 'd') tl.pushDepth(f); else tl.pushLink(f);
        if (tl.epoch !== epoch) { epoch = tl.epoch; sim.reset(); rest = true; owed = 0; }
        for (let s; (s = tl.next()); ) {
          if (rest && isRest(s.inputs)) continue;
          const drive = stormDrive(s.inputs, sim.P);
          for (owed += (s.ds * VIZ_STORM.STORM_S_PER_S) / sim.P.dt; owed >= 1; owed--) { sim.step(drive); rest = false; if (++steps % 40 === 0) gl.finish(); }
        }
      }
      gl.finish();
    };
    window.picture = () => {
      // SEA_AND_CLOUD of StormView.tsx.
      sim.draw({ view: VIZ_STORM.VIEW_START, radius: Math.min(c.width, c.height) / 2, sea: [0.016, 0.085, 0.17], cloud: [0.965, 0.975, 0.985], sheen: [0.12, 0.36, 0.46] });
      const png = c.toDataURL('image/png'), d = Storm.diagnose(sim.read());
      return { png, says: `wind ${d.vmax.toFixed(1)} m/s, ${d.hours.toFixed(1)} storm hours, ${steps} steps, ${tl.dropped} skipped, GL error ${gl.getError()}` };
    };
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return `${c.width} x ${c.height} on ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown graphics'}`;
  }, box));
  let i = 0;
  for (const t of times) {
    while (i < rec.length && rec[i][2] <= t * 1000) {
      const from = i;
      while (i < rec.length && i - from < 60 && rec[i][2] <= t * 1000) i++;
      await page.evaluate((r) => window.feed(r), rec.slice(from, i));
    }
    const { png, says } = await page.evaluate(() => window.picture());
    const file = resolve(out, `${process.env.OUT ?? 'replay'}-${t}s.png`);
    writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    console.log(`${t} s: ${says}  ${file}`);
  }
} finally {
  await browser.close();
  await server.close();
}
