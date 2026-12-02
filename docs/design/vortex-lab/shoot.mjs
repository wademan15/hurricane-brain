#!/usr/bin/env node
// Renders stills of the vortex takes. node shoot.mjs <outDir> "<name>:<query>" ...
// Optional env: W, H, DPR (default 412 x 915 at 1), SHEET=cols to also write a contact sheet.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const [outDir, ...shots] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const W = +(process.env.W ?? 412), H = +(process.env.H ?? 915), DPR = +(process.env.DPR ?? 1);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const PAR = +(process.env.PAR ?? 4);
let next = 0;
async function worker() {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
  page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
  while (next < shots.length) {
    const s = shots[next++];
    const i = s.indexOf(':');
    const name = s.slice(0, i), query = s.slice(i + 1);
    await page.goto(pathToFileURL(resolve(here, 'still.html')).href + '?' + query, { timeout: 1500000 });
    await page.waitForFunction(() => document.title === 'ok' || document.title === 'err', null, { timeout: 1500000 });
    await page.screenshot({ path: resolve(outDir, name + '.png') });
    console.log(name, await page.title());
  }
}
await Promise.all(Array.from({ length: PAR }, worker));
await browser.close();
