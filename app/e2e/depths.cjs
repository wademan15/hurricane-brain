// Depths screen against the browser fake Muse 2 (real decode path and the real engine).
// Onboard, connect, quick start a session, wait for the start minute, open #/depths, end the
// session and open its results. Needs `vite preview`.
// Usage: PREVIEW_URL=http://localhost:4455 node e2e/depths.cjs phone|laptop [seconds]
const { open, sleep, URL } = require('./personas/lib.cjs');
const kind = process.argv[2] || 'laptop';
const SECS = Number(process.argv[3] || 80);
(async () => {
  const out = `${__dirname}/out/depths-${kind}`;
  const { browser, page, log, shot, text } = await open(kind, out);
  await page.goto(URL);
  await page.waitForLoadState('networkidle');
  for (let i = 0; i < 12; i++) {
    const input = page.locator('main input[type=text]:visible').first();
    if (await input.count() && !(await input.inputValue())) await input.fill('Traveler');
    const gs = page.getByRole('button', { name: 'Get started' });
    if (await gs.count()) { await gs.click(); break; }
    const nx = page.getByRole('button', { name: 'Next' });
    if (await nx.count()) { await nx.click(); continue; }
    break;
  }
  await page.waitForSelector('text=Connect headset', { timeout: 15000 });
  await page.getByRole('button', { name: 'Connect headset' }).first().click();
  await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 15000 });
  await sleep(1500);
  await page.getByRole('button', { name: /Quick start/ }).first().click();
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await page.locator('[data-testid=live-session]').count()) break;
    const b = page.getByRole('button', { name: 'Start session', exact: true });
    if (await b.count() && await b.first().isEnabled()) { await b.first().click(); continue; }
    if (i === 30) await page.getByRole('button', { name: 'Skip the check and start' }).click().catch(() => {});
  }
  await sleep(SECS * 1000);
  await page.evaluate(() => { location.hash = '#/depths'; });
  await sleep(2500);
  const depthText = await text();
  await shot('depths');
  const res = { kind, live: true, hasRichness: /Richness/.test(depthText), measured: /Richness\s*\n[^\n]*\n\s*\d\.\d\d/.test(depthText), notMeasured: (depthText.match(/not measured/g) || []).length };
  // End the session and look at its results.
  await page.evaluate(() => { location.hash = '#/session'; });
  await sleep(1000);
  const close = page.getByRole('button', { name: /^(Close|End|Stop)/ }).first();
  if (await close.count()) {
    await close.click().catch(() => {});
    await sleep(500);
    const confirm = page.getByRole('button', { name: /^(End|Stop|Yes|End session|Close)/ }).last();
    if (await confirm.count()) await confirm.click().catch(() => {});
  }
  await sleep(2500);
  const after = await text();
  await shot('after-session');
  res.resultsHasDepths = /Depths/.test(after);
  require('fs').writeFileSync(`${out}/text.txt`, `${depthText}\n\n===== AFTER =====\n${after}\n\n===== CONSOLE =====\n${log.join('\n')}`);
  res.pageErrors = log.filter((l) => l.includes('pageerror'));
  console.log('RESULT ' + JSON.stringify(res));
  await browser.close();
})();
