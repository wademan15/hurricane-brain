/**
 * Walks a built app to a simulator session, switches Reinforce on in the sound mixer, waits for the
 * beat, and records what the headphones are sent before and during it.
 * Usage: node e2e/reinforce-walk.cjs <dir with the built app> <out dir> [base path, default /hurricane-brain/]
 * Prints, for the band under 250 Hz: how strongly left and right drift against each other at the
 * beat rate (binaural), before and during the beat.
 */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(process.argv[2]);
const OUT = path.resolve(process.argv[3]);
const BASE = process.argv[4] || '/hurricane-brain/';
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (!p.startsWith(BASE)) { res.writeHead(404); return res.end(); }
  p = p.slice(BASE.length) || 'index.html';
  const f = path.join(DIR, p);
  if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

/** In the page: keep the last seconds of what reaches the output, both ears. */
function tap() {
  const SEC = 8;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (dest instanceof AudioDestinationNode && !this.__tap) {
      const ctx = dest.context;
      if (!ctx.__cap) {
        const n = Math.floor(ctx.sampleRate * SEC);
        const cap = (ctx.__cap = { sr: ctx.sampleRate, l: new Float32Array(n), r: new Float32Array(n), i: 0, n });
        const sp = ctx.createScriptProcessor(4096, 2, 1);
        sp.__tap = true;
        sp.onaudioprocess = (e) => {
          const a = e.inputBuffer.getChannelData(0);
          const b = e.inputBuffer.getChannelData(1);
          for (let k = 0; k < a.length; k++) { cap.l[cap.i % n] = a[k]; cap.r[cap.i % n] = b[k]; cap.i++; }
        };
        const mute = ctx.createGain();
        mute.__tap = true;
        mute.gain.value = 0;
        connect.call(sp, mute);
        connect.call(mute, dest);
        ctx.__sp = sp;
        window.__capCtx = ctx;
      }
      connect.call(this, ctx.__sp);
    }
    return connect.call(this, dest, ...rest);
  };
  window.__grab = () => {
    const c = window.__capCtx && window.__capCtx.__cap;
    if (!c || c.i < c.n) return null;
    const order = (x) => { const o = new Float32Array(c.n); const s = c.i % c.n; o.set(x.subarray(s)); o.set(x.subarray(0, s), c.n - s); return Array.from(o); };
    return { sr: c.sr, l: order(c.l), r: order(c.r) };
  };
}

/** Under 250 Hz: how much the left-right phase turns at `rate` (0 = ears in step, 1 = a clean binaural beat). */
function interaural(cap, rate) {
  const { sr, l, r } = cap;
  const lp = (x) => { const k = 1 - Math.exp((-2 * Math.PI * 250) / sr); let a = 0, b = 0, c = 0; return x.map((v) => { a += (v - a) * k; b += (a - b) * k; c += (b - c) * k; return c; }); };
  const L = lp(l), R = lp(r);
  // The product of the ears, smoothed: with a binaural beat it swings at the rate.
  const hop = Math.floor(sr / 200);
  const prod = [], pow = [];
  for (let i = 0; i + hop < L.length; i += hop) {
    let p = 0, e = 0;
    for (let k = i; k < i + hop; k++) { p += L[k] * R[k]; e += (L[k] * L[k] + R[k] * R[k]) / 2; }
    prod.push(p); pow.push(e);
  }
  const at = (f) => { let re = 0, im = 0; prod.forEach((v, k) => { re += v * Math.cos((2 * Math.PI * f * k) / 200); im += v * Math.sin((2 * Math.PI * f * k) / 200); }); return 2 * Math.hypot(re, im) / pow.reduce((a, b) => a + b, 1e-12); };
  const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
  return { atRate: at(rate), nearby: Math.max(at(rate * 0.77), at(rate * 1.31)), rmsL: rms(l), rmsR: rms(r), peak: Math.max(...l.map(Math.abs).filter((_, i) => i % 7 === 0)) };
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}${BASE}`;
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.addInitScript(tap);
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, name + '.png') }); console.log('shot', name); };
  await page.goto(url);
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Look around' }).click();
  await page.getByRole('button', { name: 'Try the simulator' }).click();
  // Home's own one-tap start (the state trained last, alpha on a fresh install).
  const go = page.locator('[data-testid=home-train-again]');
  await go.waitFor({ timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid=home-train-again]')?.disabled, null, { timeout: 90000 });
  console.log('starting:', (await go.textContent()).trim());
  await shot('0-home');
  // STATE=theta|beta|delta trains that state from the Train page instead.
  if (process.env.STATE) {
    await page.evaluate(() => { location.hash = 'train'; });
    await page.locator(`[data-testid=train-${process.env.STATE}]`).first().click({ timeout: 30000 });
  } else await go.click();
  const start = page.getByRole('button', { name: 'Start session' });
  await Promise.race([page.waitForSelector('.inst-sound', { timeout: 60000 }), start.waitFor({ timeout: 60000 }).then(() => start.click())]);
  await page.waitForSelector('.inst-sound', { timeout: 60000 });
  await page.waitForTimeout(25000);
  await shot('1-session');
  await page.locator('.inst-sound').first().click();
  await page.waitForSelector('[data-testid=sound-mixer]');
  const row = page.locator('[data-testid=reinforce-now]');
  await row.scrollIntoViewIfNeeded();
  const sw = page.getByRole('switch', { name: 'Reinforce' });
  console.log('default switch state:', await sw.getAttribute('aria-checked'));
  await shot('2-mixer-reinforce-off');
  const before = await page.evaluate(() => window.__grab());
  await sw.click();
  await page.waitForTimeout(600);
  await row.scrollIntoViewIfNeeded();
  await shot('3-mixer-reinforce-on');
  const t0 = Date.now();
  await page.waitForFunction(() => /Hz/.test(document.querySelector('[data-testid=reinforce-now]')?.textContent ?? ''), null, { timeout: 240000 });
  const text = await row.textContent();
  const rate = Number(/([\d.]+) Hz/.exec(text)[1]);
  process.env.RATE_OUT && fs.writeFileSync(process.env.RATE_OUT, String(rate));
  console.log(`beat shown after ${((Date.now() - t0) / 1000).toFixed(0)} s:`, text);
  // Catch a beat that is still playing 13 s in (a state that leaves fades its beat out early: wait for the next one).
  const playing = () => page.evaluate(() => /Hz/.test(document.querySelector('[data-testid=reinforce-now]')?.textContent ?? ''));
  let during = null;
  for (let tries = 0; tries < 6 && !during; tries++) {
    await page.waitForFunction(() => /Hz/.test(document.querySelector('[data-testid=reinforce-now]')?.textContent ?? ''), null, { timeout: 240000 });
    await page.waitForTimeout(Number(process.env.HOLD_MS || 13000));
    if (!(await playing())) { console.log('state left early, waiting for the next beat'); continue; }
    await page.getByRole('radiogroup', { name: 'Reinforce strength' }).scrollIntoViewIfNeeded();
    await shot('4-mixer-beat-playing');
    during = await page.evaluate(() => window.__grab());
    console.log('captured during:', await row.textContent());
  }
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForTimeout(500);
  await shot('5-session-beat-playing');
  await page.locator('.inst-sound').first().click();
  await page.waitForFunction(() => /Resting/.test(document.querySelector('[data-testid=reinforce-now]')?.textContent ?? ''), null, { timeout: 60000 });
  await row.scrollIntoViewIfNeeded();
  await shot('6-mixer-resting');
  await page.waitForTimeout(9000);
  const rest = await page.evaluate(() => window.__grab());
  const res = { shown: text, rate, before: before && interaural(before, rate), during: during && interaural(during, rate), rest: rest && interaural(rest, rate) };
  console.log(JSON.stringify(res, null, 1));
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  for (const [k, c] of Object.entries({ before, during, rest })) if (c) fs.writeFileSync(path.join(OUT, k + '.f32'), Buffer.from(new Float32Array([c.sr, ...c.l, ...c.r]).buffer));
  await browser.close();
  server.close();
})().catch((e) => { console.error('WALK FAILED', e); process.exit(1); });
