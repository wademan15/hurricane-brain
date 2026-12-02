// Team review capture: walks first run with the fake Muse 2, a live session, results, then every screen.
// Usage: node e2e/capture.cjs <baseUrl> <outDir> phone|laptop [mode]
//   mode: a fake-muse mode (default "good", the non-golden person; also golden, blinks, blinkyGood, ...).
// Copied from the team's capture script (team/screens/capture.cjs) with two changes: the fake headset
// comes from this checkout, and shot 09 waits for the fit check to really pass (P1-5).
const { chromium, devices } = require(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const [, , URL, OUT, kind = 'phone', mode = 'good'] = process.argv;
const FAKE = fs.readFileSync(path.join(__dirname, 'personas', 'fake-muse.js'), 'utf8') + `\nwindow.__fm.mode = ${JSON.stringify(mode)};`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = kind === 'phone'
    ? await browser.newContext({ ...devices['Pixel 7'] })
    : await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => { if (m.type() === 'error') log.push(`[error] ${m.text()}`.slice(0, 300)); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${String(e).slice(0, 300)}`));
  const dump = [];
  let n = 0;
  const rec = async (name, full = true) => {
    await sleep(500);
    const f = `${String(++n).padStart(2, '0')}-${name}`;
    await page.screenshot({ path: path.join(OUT, f + '.png'), fullPage: full }).catch(() => {});
    const t = await page.evaluate(() => document.body.innerText.replace(/\n{2,}/g, '\n')).catch(() => '');
    const btn = await page.locator('button:visible, a:visible').allInnerTexts().catch(() => []);
    dump.push(`\n===== ${f} (${page.url().replace(URL, '')}) words=${t.trim().split(/\s+/).length} =====\n${t}\n[controls] ${btn.map((b) => b.trim().replace(/\n/g, ' ')).filter(Boolean).join(' | ')}`);
    console.log('shot', f);
  };
  const tryClick = async (re, t = 4000) => {
    const b = page.getByRole('button', { name: re }).first();
    try { await b.click({ timeout: t }); return true; } catch { return false; }
  };
  try {
    await page.goto(URL);
    await page.waitForLoadState('networkidle');
    await sleep(800);
    await rec('firstrun-hello', false);
    const box = page.viewportSize();
    await page.mouse.move(box.width * 0.3, box.height * 0.6); await page.mouse.move(box.width * 0.5, box.height * 0.5, { steps: 6 });
    await rec('firstrun-hello-touched', false);
    await tryClick(/^Begin$/);
    await rec('firstrun-tuner', false);
    const slider = page.getByRole('slider').first();
    if (await slider.count()) {
      const sb = await slider.boundingBox();
      const at = (r) => sb.x + ((r - 1.2) / 1.2) * sb.width;
      await page.mouse.move(at(1.4), sb.y + sb.height / 2); await page.mouse.down();
      await page.mouse.move(at(2.0), sb.y + sb.height / 2, { steps: 5 }); await rec('firstrun-tuner-octave', false);
      await page.mouse.move(at(1.618), sb.y + sb.height / 2, { steps: 5 }); await page.mouse.up(); await rec('firstrun-tuner-golden', false);
    }
    if (await tryClick(/Info mode/, 1500)) { await page.locator('.gt-rings').click({ timeout: 1500 }).catch(() => {}); await rec('firstrun-tuner-info', false); await tryClick(/Leave info mode/, 1500); }
    (await tryClick(/find it in you/, 2500)) || (await tryClick(/Skip|Next|Continue/, 1500));
    await rec('firstrun-connect', false);
    await tryClick(/Connect headset/);
    await page.waitForFunction(() => window.__fm && window.__fm.isStreaming && window.__fm.isStreaming(), null, { timeout: 15000 }).catch(() => log.push('fake muse never streamed'));
    await sleep(2500);
    await rec('firstrun-sensors-settling', false);
    // "Dive in anyway" is on screen from the start; only the exact "There you are." or a plain
    // "Dive in" (never "Dive in anyway") means the fit check passed.
    let fit = false;
    for (let i = 0; i < 120 && !fit; i++) {
      fit = (await page.getByText('There you are.', { exact: true }).count()) > 0 || (await page.getByRole('button', { name: 'Dive in', exact: true }).count()) > 0;
      if (!fit) await sleep(500);
    }
    if (!fit) log.push('fit check never passed in 60 s');
    await rec(fit ? 'firstrun-there-you-are' : 'firstrun-fit-not-passed', false);
    if (!(await tryClick(/^Dive in$/))) await tryClick(/Dive in/);
    await page.waitForSelector('[data-testid=live-session]', { timeout: 20000 }).catch(() => log.push('no live-session after Dive in'));
    await sleep(6000); await rec('live-06s', false);
    await sleep(14000); await rec('live-20s', false);
    await sleep(25000); await rec('live-45s', false);
    await rec('live-45s-fullpage', true);
    // Every control on the live screen, one tap each that looks like a view or density switch.
    const liveBtns = await page.locator('[data-testid=live-session] button:visible').allInnerTexts().catch(() => []);
    dump.push('[live controls] ' + liveBtns.join(' | '));
    for (const re of [/Data|Detail|Full|More/i, /Info mode/i]) { if (await tryClick(re, 1200)) { await rec('live-after-' + String(re).replace(/\W+/g, '').slice(0, 14), false); } }
    await tryClick(/Leave info mode/, 800);
    await tryClick(/Stop session|Close|End|Stop/, 2500);
    await rec('live-stop-prompt', false);
    await page.getByRole('button', { name: /^(Stop|End|Stop and save|End session|Yes)/ }).last().click({ timeout: 2500 }).catch(() => {});
    await sleep(2500);
    await rec('results');
    for (const r of ['home', 'ready', 'fit', 'programs', 'discover', 'progress', 'heart', 'depths', 'signatures', 'sentic', 'sleep', 'history', 'sessions', 'profiles', 'learn', 'settings']) {
      await page.evaluate((h) => { location.hash = '#/' + h; }, r);
      await sleep(900);
      await rec('screen-' + r);
    }
    // First program detail and first history detail.
    await page.evaluate(() => { location.hash = '#/programs'; }); await sleep(600);
    const link = page.locator('main a[href^="#/programs/"], main button').first();
    await link.click({ timeout: 2000 }).catch(() => {}); await rec('program-detail');
    await page.evaluate(() => { location.hash = '#/history'; }); await sleep(600);
    await page.locator('main a[href^="#/history/"], main a[href^="#/results/"]').first().click({ timeout: 2000 }).catch(() => {}); await rec('history-detail');
  } catch (e) { log.push('CAPTURE FAIL ' + e.message); }
  fs.writeFileSync(path.join(OUT, 'text.txt'), dump.join('\n') + '\n\n===== CONSOLE =====\n' + log.join('\n'));
  await browser.close();
})();
