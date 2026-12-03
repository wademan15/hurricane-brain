// Record calibration session, walked end to end with the in-app simulator: settle (real 30 s
// countdown), each of the three protocols at a fast time scale, Flag artifact, export, and a check
// of the exported file. Screenshots into e2e/out/record/<size>/.
// Usage: vite preview (PREVIEW_URL, default http://localhost:4173), then
//   node e2e/record-calibration.cjs [phone|laptop] [scale]
const path = require('path');
const fs = require('fs');
const { chromium, devices } = require('/opt/node22/lib/node_modules/playwright');

const URL = process.env.PREVIEW_URL || 'http://localhost:4173';
const SIZE = process.argv[2] || 'phone';
const SCALE = Number(process.argv[3] || '0.03');
const OUT = path.join(__dirname, 'out', 'record', SIZE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext(
    SIZE === 'phone' ? { ...devices['Pixel 7'], deviceScaleFactor: 2, acceptDownloads: true } : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, acceptDownloads: true },
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(String(e.stack || e).slice(0, 400)));
  let n = 0;
  const shot = async (name) => {
    const f = path.join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: f });
    console.log('shot', path.relative(process.cwd(), f));
  };

  await page.goto(URL);
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Look around' }).click();
  await sleep(800);
  // Through You > Lab, as a person would.
  await page.goto(`${URL}/#/lab`);
  await page.getByRole('button', { name: /Record calibration session/ }).click();
  await page.waitForSelector('.rec');
  await page.evaluate((s) => { location.hash = `#/record/scale/${s}`; }, SCALE);
  await sleep(500);
  await shot('connect');
  await page.getByRole('button', { name: 'Use the simulator' }).click();
  await page.waitForSelector('[data-testid=rec-eyes_closed]:not([disabled])', { timeout: 30000 });
  await sleep(1500);
  await shot('choose');

  const results = [];
  for (const [i, id] of ['eyes_closed', 'breath_6bpm', 'artifacts_math'].entries()) {
    await page.click(`[data-testid=rec-${id}]`);
    await page.waitForSelector('.rec-count');
    await sleep(2500);
    await shot(`${id}-settle`);
    if (i === 0) {
      // the real settle: 30 s of stillness counted down by the recorder
      await page.waitForSelector('[data-testid=rec-flag]', { timeout: 45000 });
    } else {
      await page.getByRole('button', { name: 'Start now' }).click();
      await page.waitForSelector('[data-testid=rec-flag]');
    }
    await sleep(1500);
    await shot(`${id}-recording`);
    await page.click('[data-testid=rec-flag]');
    const total = 600 * SCALE * 1000;
    if (id === 'breath_6bpm') {
      await sleep(Math.max(0, 0.3 * total));
      await shot(`${id}-pacer`);
    }
    if (id === 'artifacts_math') {
      await sleep(Math.max(0, 0.12 * total));
      await shot(`${id}-blinks`);
    }
    await page.waitForSelector('text=Recording complete', { timeout: total + 20000 });
    await shot(`${id}-done`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export .muse.jsonl' }).click()]);
    const file = path.join(OUT, dl.suggestedFilename());
    await dl.saveAs(file);
    const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
    const types = {};
    for (const l of lines) types[l.type] = (types[l.type] || 0) + 1;
    const markers = lines.filter((l) => l.type === 'marker');
    const eegT = lines.filter((l) => l.type === 'eeg').map((l) => l.t_ms);
    results.push({
      file: dl.suggestedFilename(),
      header: lines[0].type, footer: lines[lines.length - 1].type, ended: lines[lines.length - 1].ended,
      protocol: lines[0].protocol, model: lines[0].device_model, simulated: lines[0].simulated,
      types, flags: markers.filter((m) => m.phase === 'manual_flag').length,
      blocks: markers.filter((m) => m.phase === 'start').map((m) => m.block).join(','),
      eegSpanS: eegT.length ? (eegT[eegT.length - 1] - eegT[0]) / 1000 : 0,
      eegRateHz: eegT.length ? (types.eeg / 4) * 12 / ((eegT[eegT.length - 1] - eegT[0]) / 1000) : 0,
      bytes: fs.statSync(file).size,
    });
    // gz export works too
    const [gz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export compressed (.gz)' }).click()]);
    await gz.saveAs(path.join(OUT, gz.suggestedFilename()));
    await page.getByRole('button', { name: 'Done' }).click();
    await sleep(800);
  }
  await shot('saved-list');
  console.log(JSON.stringify(results, null, 1));
  console.log('errors', errors.length ? errors : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
