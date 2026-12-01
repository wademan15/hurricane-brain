// Signal screen, cue and reminder settings, and a Delta Deep Rest start, against the browser fake Muse 2.
// Usage: PREVIEW_URL=http://localhost:4455 node e2e/features.cjs phone|laptop
const { open, sleep, URL } = require('./personas/lib.cjs');
const kind = process.argv[2] || 'laptop';
(async () => {
  const out = `${__dirname}/out/features-${kind}`;
  const { browser, page, log, shot, text } = await open(kind, out);
  await page.goto(URL);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: /^Begin$/ }).click();
  await sleep(600);
  await page.getByRole('button', { name: /find it in you|^Skip$/ }).click();
  await page.getByRole('button', { name: 'Connect headset' }).first().click();
  await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 15000 });
  await sleep(2500);
  await page.getByRole('button', { name: /^(Look around|Explore)$/ }).first().click();
  await sleep(800);
  await page.evaluate(() => { location.hash = '#/signal'; });
  await sleep(14000);
  await shot('signal');
  for (let k = 1; k <= 3; k++) {
    await page.evaluate((k) => { const m = document.querySelector('main'); m.scrollTop = k * m.clientHeight * 0.8; }, k);
    await sleep(500);
    await shot(`signal-${k}`);
  }
  const sig = await text();
  await page.evaluate(() => { location.hash = '#/settings'; });
  await sleep(1200);
  await page.locator('details.cue-editor').first().click();
  await sleep(300);
  await page.locator('details.cue-editor').first().scrollIntoViewIfNeeded();
  await sleep(300);
  await shot('settings');
  await page.evaluate(() => { location.hash = '#/programs/delta_deep_rest'; });
  await sleep(1500);
  await shot('delta-program');
  const prog = await text();
  await page.evaluate(() => { location.hash = '#/sounds'; });
  await sleep(1000);
  await shot('night-sounds');
  const night = await text();
  await page.evaluate(() => { location.hash = '#/coupling'; });
  await sleep(35000);
  await shot('coupling');
  const coup = await text();
  const res = { couplingLive: !/Connect the headset and settle/.test(coup), kind, signalHasBands: /Band power/.test(sig) && /dB/.test(sig), signalWaiting: /Connect the headset/.test(sig), deltaListed: /Delta Deep Rest/.test(prog), nightListed: /Lantern Keeper/.test(night), errors: log.filter((l) => l.includes('pageerror')) };
  require('fs').writeFileSync(`${out}/text.txt`, `${sig}\n\n===== PROGRAM =====\n${prog}\n\n===== COUPLING =====\n${coup}\n\n===== CONSOLE =====\n${log.join('\n')}`);
  console.log('RESULT ' + JSON.stringify(res));
  await browser.close();
})();
