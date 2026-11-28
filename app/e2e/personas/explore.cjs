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
  for (let i = 0; i < 20; i++) {
    await rec(`onboard-${i}`);
    const btns = await page.locator('main button:visible').allInnerTexts();
    dump.push(`[buttons] ${btns.join(' | ')}`);
    const input = page.locator('main input[type=text]:visible, main input:not([type]):visible').first();
    if (await input.count() && !(await input.inputValue())) await input.fill('Mara');
    const cbs = page.locator('main input[type=checkbox]:visible');
    for (let k = 0; k < await cbs.count(); k++) if (!(await cbs.nth(k).isChecked())) await cbs.nth(k).check().catch(() => {});
    const next = page.getByRole('button', { name: /^(Next|Continue|I understand|Agree|Get started|Start)/ }).first();
    if (!(await next.count())) break;
    await next.click().catch((e) => dump.push('[click fail] ' + e.message));
    if (!(await page.locator('text=/Next|Get started|Continue/').count())) { await rec('after-onboarding'); break; }
  }
  for (const r of ['home', 'ready', 'fit', 'programs', 'discover', 'progress', 'heart', 'heart/info', 'signatures', 'history', 'profiles', 'settings']) {
    await page.evaluate((h) => { location.hash = '#/' + h; }, r);
    await rec('screen-' + r.replace('/', '-'));
    dump.push(`[buttons] ${(await page.locator('main button:visible').allInnerTexts()).join(' | ')}`);
  }
  fs.writeFileSync(`${out}/text.txt`, dump.join('\n') + '\n\n===== CONSOLE =====\n' + log.join('\n'));
  await browser.close();
})();
