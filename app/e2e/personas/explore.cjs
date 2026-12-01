// Newcomer walk: onboarding as offered, then every screen. Dumps text + screenshots.
const { open, sleep, URL } = require('./lib.cjs');
const fs = require('fs');
const kind = process.argv[2] || 'phone';
const out = `${__dirname}/../out/personas/explore-${kind}`;
(async () => {
  const { browser, page, log, shot, text } = await open(kind, out);
  const dump = [];
  const rec = async (name) => { await sleep(400); dump.push(`\n===== ${name} (${page.url()}) =====\n` + (await text())); await shot(name); };
  await page.goto(URL);
  await page.waitForLoadState('networkidle');
  // New first run: hello (age), the golden ratio tuner, the headset. Walk it as a newcomer would.
  await rec('onboard-hello');
  await page.fill('input[type=number]', '34');
  await page.getByRole('button', { name: /Let.s go/ }).click();
  await rec('onboard-tuner');
  await page.getByRole('button', { name: 'Skip' }).click();
  await rec('onboard-headset');
  await page.getByRole('button', { name: /Not now/ }).click();
  await rec('after-onboarding');
  for (const r of ['home', 'ready', 'fit', 'programs', 'discover', 'progress', 'heart', 'heart/info', 'signatures', 'history', 'profiles', 'settings']) {
    await page.evaluate((h) => { location.hash = '#/' + h; }, r);
    await rec('screen-' + r.replace('/', '-'));
    dump.push(`[buttons] ${(await page.locator('main button:visible').allInnerTexts()).join(' | ')}`);
  }
  fs.writeFileSync(`${out}/text.txt`, dump.join('\n') + '\n\n===== CONSOLE =====\n' + log.join('\n'));
  await browser.close();
})();
