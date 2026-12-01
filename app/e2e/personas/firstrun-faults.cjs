// First-run connect screen under faults. Usage: node firstrun-faults.cjs phone
const { open, sleep, URL } = require('./lib.cjs');
const kind = process.argv[2] || 'phone';
async function toConnect(page) {
  await page.goto(URL);
  await page.waitForSelector('[data-testid=golden-field]');
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
}
const tag = (page) => page.locator('.ob-actions .ob-tag').innerText().catch(() => '-');
(async () => {
  for (const mode of ['noisy', 'bad-ear', 'off-head', 'blinks', 'cancel', 'nobt']) {
    const env = await open(kind, `${__dirname}/../out/personas/firstrun-faults-${kind}/${mode}`);
    const { page, shot } = env;
    if (mode === 'nobt') await page.addInitScript(() => { window.__fm && (window.__fm.noBluetooth = true); });
    await toConnect(page);
    if (mode === 'nobt') {
      console.log(mode, '|', await tag(page), '| buttons:', (await page.locator('.ob-actions button').allInnerTexts()).join(' / '));
      await shot('nobt'); await env.browser.close(); continue;
    }
    if (mode === 'cancel') {
      await page.evaluate(() => { window.__fm.deny = true; });
      await page.getByRole('button', { name: 'Connect headset' }).click();
      await sleep(800);
      await page.evaluate(() => { window.__fm.deny = false; });
      const enabled = await page.getByRole('button', { name: 'Connect headset' }).isEnabled();
      await page.getByRole('button', { name: 'Connect headset' }).click().catch(() => {});
      await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 10000 }).then(() => console.log(mode, '| retry enabled:', enabled, '| streams after retry: yes')).catch(() => console.log(mode, '| retry enabled:', enabled, '| streams after retry: NO'));
      await env.browser.close(); continue;
    }
    await page.evaluate((m) => { window.__fm.mode = m; }, mode);
    await page.getByRole('button', { name: 'Connect headset' }).click();
    await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 15000 });
    const seen = new Set();
    for (let i = 0; i < 40; i++) { seen.add(await tag(page)); await sleep(500); if (await page.locator('[data-testid=live-session]').count()) { seen.add('ENTERED SESSION'); break; } }
    console.log(mode, '|', [...seen].join(' / '), '| button:', await page.locator('.ob-actions .ob-go').innerText().catch(() => '-'));
    await shot(mode);
    await env.browser.close();
  }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
