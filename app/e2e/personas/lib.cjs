// Shared helpers for the persona runs.
const { chromium, devices } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const URL = process.env.PREVIEW_URL || 'http://localhost:4173';
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-muse.js'), 'utf8');

async function open(kind, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = kind === 'phone'
    ? await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: Number(process.env.SHOT_DSF || 1) })
    : await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: Number(process.env.SHOT_DSF || 1) });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`[${m.type()}] ${m.text()}`.slice(0, 400)); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${String(e.stack || e).slice(0, 600)}`));
  let n = 0;
  const shot = async (name) => {
    const f = path.join(outDir, `${String(++n).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: f, fullPage: true }).catch(() => {});
    return f;
  };
  const text = async () => page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/\n{2,}/g, '\n'));
  return { browser, ctx, page, log, shot, text };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { open, sleep, URL };
