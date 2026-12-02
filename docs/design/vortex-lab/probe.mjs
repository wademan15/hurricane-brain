// node probe.mjs "<query>" [rhoLo rhoHi]  prints per-row summaries of the simulated fields
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const [query, lo = '0', hi = '99', every = '1'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.goto(pathToFileURL(resolve(here, 'probe.html')).href + '?' + query, { timeout: 600000 });
await page.waitForFunction(() => document.title === 'ok' || document.title === 'err', null, { timeout: 600000 });
const r = await page.evaluate(() => window.result);
if (r.err) { console.log('ERR', r.err); } else {
  console.log('energy', r.kes.map((x) => x.toExponential(2)).join(' '));
  console.log('residual', r.resid.toFixed(4), 'nan', r.nan, 'first', r.first % 256, Math.floor(r.first / 256), 'wmax', r.wmax, 'pmax', r.pmax);
  console.log('simType', r.simType, 'rings', r.rings.map((x) => x.toFixed(2)).join(' '));
  console.log('rho     a       b      E     kappa  lam    dye    dmax   m4     ph4    heat   Wrms');
  r.rows.forEach((x, i) => { if (x.rho >= +lo && x.rho <= +hi && i % +every === 0) console.log([x.rho, x.a, x.b, x.E, x.kappa, x.lam, x.dye, x.dmax, x.m4, x.ph4, x.heat, x.Wrms].map((v) => v.toFixed(3).padStart(6)).join(' ')); });
}
await browser.close();
