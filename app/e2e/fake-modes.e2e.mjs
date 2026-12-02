// One headless end-to-end test for each mode of the fake Muse 2 (e2e/personas/fake-muse.js),
// through the whole built app: fake Web Bluetooth -> real Muse decoder -> real wasm engine -> UI.
//
// Needs the built app served by vite preview:
//   cd app && pnpm build && pnpm preview          (serves http://localhost:4173)
//   node --test e2e/fake-modes.e2e.mjs            (PREVIEW_URL overrides the address)
// Uses the pre-installed Playwright and its Chromium (PLAYWRIGHT overrides the module path).
//
// Each test asserts what the mode exists to exercise, from the app's own screen and the fake's
// own counters. Run time is about seven minutes: the default mode runs past the 60 s calibration so
// the stillness readout is measured.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright');
const here = dirname(fileURLToPath(import.meta.url));
const URL = process.env.PREVIEW_URL || 'http://localhost:4173';
const FAKE = readFileSync(join(here, 'personas', 'fake-muse.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A fresh browser with the fake headset in `mode` from the first instant. */
async function start(mode) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(`${FAKE}\nwindow.__fm.mode = ${JSON.stringify(mode)};`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.goto(URL);
  return { browser, page, errors, fm: (fn, arg) => page.evaluate(fn, arg) };
}

/** First run up to the connect screen, then press Connect headset. */
async function connect(page) {
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.getByRole('button', { name: /find it in you|^Skip$/ }).click();
  await page.getByRole('button', { name: 'Connect headset' }).click();
}

/** Wait for the fit check to pass: the exact "There you are." and a "Dive in" without "anyway". */
async function waitThereYouAre(page, timeoutMs = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const said = await page.getByText('There you are.', { exact: true }).count();
    const dive = await page.getByRole('button', { name: 'Dive in', exact: true }).count();
    if (said && dive) return (Date.now() - t0) / 1000;
    await sleep(250);
  }
  return null;
}

async function diveIn(page) {
  await page.getByRole('button', { name: 'Dive in', exact: true }).click();
  await page.waitForSelector('[data-testid=live-session]', { timeout: 20000 });
}

const text = (page, sel) => page.locator(sel).first().innerText().then((s) => s.replace(/\s+/g, ' ').trim()).catch(() => '');
/** The golden ratio state badge: "Holding", "Fading" or "Not holding" ('' when not on screen). */
const phiStatus = async (page) => {
  const t = await text(page, '[data-testid=state-phi]');
  return /Not holding/.test(t) ? 'Not holding' : /Holding/.test(t) ? 'Holding' : /Fading/.test(t) ? 'Fading' : '';
};
const signal = (page) => text(page, '[data-testid=signal-state]');
const readout = (page, key) => text(page, `[data-testid=headset-live] [data-key=${key}] .v`);
/** Confirmed peaks in the spectrum table, by band name. */
const bands = (page) => page.evaluate(() => {
  const out = [];
  for (const tr of document.querySelectorAll('tr')) {
    const head = tr.querySelector('th[scope=row]')?.textContent ?? '';
    const cells = [...tr.querySelectorAll('td')].map((td) => td.textContent.trim());
    if (/^Track \d/.test(head)) out.push({ hz: parseFloat(cells[0]), band: cells[2] });
  }
  return out;
});

test('good (default): fit passes, optical only after p50, counter wrap is seamless, stillness is measured, golden never holds', async () => {
  const { browser, page, errors, fm } = await start('good');
  try {
    await connect(page);
    const fitS = await waitThereYouAre(page);
    assert.ok(fitS !== null, 'fit check never said "There you are." with a plain "Dive in"');
    const cmds = await fm(() => window.__fm.commands.slice());
    const preset = cmds.findIndex((c) => c === 'p50' || c === 'p51');
    assert.ok(preset >= 0 && preset < cmds.indexOf('d'), `optical preset before d: ${cmds.join(',')}`);
    assert.ok((await fm(() => window.__fm.headset.sent.ppg)) > 0, 'no optical data after p50');
    await diveIn(page);
    const phi = [], snaps = [];
    // 100 s: the counters (starting at 65000) wrap after about 26 s; calibration ends at 60 s; the
    // golden persona first holds after about 80 s, so a golden default would show by then.
    for (let s = 0; s < 100; s += 5) {
      await sleep(5000);
      phi.push(await phiStatus(page));
      snaps.push(await bands(page));
    }
    const sent = await fm(() => window.__fm.headset.sent.eeg);
    assert.ok(65000 + sent > 65536 + 200, `the EEG counter did not wrap (${sent} packets)`);
    assert.match(await signal(page), /good/i, 'signal not good after the counter wrap');
    const still = await readout(page, 'stillness');
    const stillSub = await text(page, '[data-testid=headset-live] [data-key=stillness] .s');
    console.log(`  good: stillness ${still} (${stillSub}), heart ${await readout(page, 'heart')}, golden state ${phi.join(',')}`);
    assert.equal(stillSub, 'still', `a still head is read as "${stillSub}"`);
    assert.match(still, /^\d+%$/, `stillness not measured after calibration: "${still}"`);
    assert.ok(parseInt(still, 10) >= 80, `a still head reads ${still} still (gyroscope copy of the accelerometer?)`);
    assert.match(await readout(page, 'heart'), /^\d+$/, 'no heart rate from the optical pulse');
    assert.ok(phi.every((p) => p === 'Not holding'), `the default persona read golden: ${phi.join(' | ')}`);
    // Theta waxes and wanes, so it is confirmed in some snapshots and not others.
    const ratios = snaps.map((b) => {
      const theta = b.find((x) => x.band === 'theta'), alpha = b.find((x) => x.band === 'alpha');
      return theta && alpha ? alpha.hz / theta.hz : null;
    }).filter((r) => r !== null);
    console.log(`  good: alpha / theta in ${ratios.length} of ${snaps.length} snapshots: ${ratios.map((r) => r.toFixed(3)).join(' ')}`);
    assert.ok(ratios.length >= 3, `theta and alpha both measured in only ${ratios.length} of ${snaps.length} snapshots`);
    // Planted: 10 / 6.6 = 1.515. Golden would be 1.618; the engine's tolerance is 0.03.
    assert.ok(ratios.every((r) => r < 1.575), `alpha / theta too near the golden ratio for the default persona: ${ratios.map((r) => r.toFixed(3)).join(' ')}`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('golden: the same person with theta at alpha / 1.618 reads golden ratio holding', async () => {
  const { browser, page, errors } = await start('golden');
  try {
    await connect(page);
    assert.ok((await waitThereYouAre(page)) !== null, 'fit check never passed');
    await diveIn(page);
    let heldAt = null;
    for (let s = 0; s < 180 && heldAt === null; s += 2) {
      await sleep(2000);
      if ((await phiStatus(page)) === 'Holding') heldAt = s + 2;
    }
    assert.ok(heldAt !== null, 'golden ratio never held in 180 s');
    console.log(`  golden: holding after ${heldAt} s in the live session`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('bursty: 30 to 90 ms connection events, shuffled order and 0.5% loss still give a good signal and a measured alpha', async () => {
  const { browser, page, errors, fm } = await start('bursty');
  try {
    await connect(page);
    assert.ok((await waitThereYouAre(page)) !== null, 'fit check never passed on a bursty link');
    await diveIn(page);
    const at = () => fm(() => ({ ms: performance.now(), events: window.__fm.events, t: window.__fm.t, sent: { ...window.__fm.headset.sent } }));
    const a = await at();
    await sleep(30000);
    const b0 = await at();
    // The connection events come as fast as the page's timers allow (a loaded page fires them late,
    // as a busy radio does); samples are owed by wall time, so the head keeps pace regardless.
    const wallS = (b0.ms - a.ms) / 1000;
    console.log(`  bursty: ${((b0.events - a.events) / wallS).toFixed(1)} delivering events a second; ${(b0.t - a.t).toFixed(1)} s of signal in ${wallS.toFixed(1)} s of wall time`);
    assert.ok(Math.abs(b0.t - a.t - wallS) < 2.5, `the signal fell behind wall time: ${(b0.t - a.t).toFixed(1)} s in ${wallS.toFixed(1)} s`);
    assert.equal(await fm(() => window.__fm.headset.shuffle), true);
    const sent = b0.sent;
    assert.ok(sent.lost > 0, `nothing was lost (${JSON.stringify(sent)})`);
    assert.match(await signal(page), /good/i);
    const b = await bands(page);
    assert.ok(b.some((x) => x.band === 'alpha' && Math.abs(x.hz - 10) < 0.7), `alpha not measured: ${JSON.stringify(b)}`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('slowReplies: no reply to h or v1, the app still streams and starts a session', async () => {
  const { browser, page, errors, fm } = await start('slowReplies');
  try {
    await connect(page);
    await page.waitForFunction(() => window.__fm.isStreaming(), null, { timeout: 20000 });
    assert.ok((await waitThereYouAre(page)) !== null, 'fit check never passed');
    await diveIn(page);
    await sleep(10000);
    const cmds = await fm(() => window.__fm.commands.slice());
    assert.ok(cmds.includes('h') && cmds.includes('v1'), `h and v1 were sent: ${cmds.join(',')}`);
    assert.deepEqual(await fm(() => window.__fm.headset.silentTo.slice()), ['h', 'v1']);
    assert.match(await signal(page), /good/i);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('appHeld: the chooser ends with no device; the app says so and offers Connect again', async () => {
  const { browser, page, fm } = await start('appHeld');
  try {
    await connect(page);
    // The Muse app holding the headset is the likeliest reason for an empty chooser: the app says so.
    await page.getByText(/Close the Muse app/).waitFor({ timeout: 10000 });
    assert.equal(await fm(() => window.__fm.isStreaming()), false);
    assert.equal(await fm(() => window.__fm.requests), 1);
    await page.getByRole('button', { name: 'Connect headset' }).waitFor({ timeout: 5000 });
    assert.ok(await page.getByRole('button', { name: 'Connect headset' }).isEnabled());
  } finally { await browser.close(); }
});

test('blinkyGood: natural blinks on AF7 and AF8 do not fail the fit or the signal, and alpha is still measured', async () => {
  const { browser, page, errors, fm } = await start('blinkyGood');
  try {
    assert.equal(await fm(() => window.__fm.headset.signal.blinks), true);
    await connect(page);
    assert.ok((await waitThereYouAre(page, 60000)) !== null, 'natural blinks failed the fit check');
    await diveIn(page);
    await sleep(30000);
    assert.match(await signal(page), /good/i);
    const b = await bands(page);
    assert.ok(b.some((x) => x.band === 'alpha' && Math.abs(x.hz - 10) < 0.7), `alpha not measured: ${JSON.stringify(b)}`);
    // Blinks are delta: they must not appear as a confirmed slow rhythm.
    assert.ok(!b.some((x) => x.hz < 3), `a blink became a peak: ${JSON.stringify(b)}`);
    assert.equal(await phiStatus(page), 'Not holding');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
