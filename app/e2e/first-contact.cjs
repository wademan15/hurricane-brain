// Tune in (first contact), walked end to end with the fake Muse 2 at 412 x 915, one screenshot per
// step into e2e/out/first-contact/. The fake's modes play the person: off the head, on, the left
// ear pad lifted, a clenched jaw, blinks, eyes open and closed (alpha scale), and the power button.
// Usage: vite preview (PREVIEW_URL, default :4173), then `node e2e/first-contact.cjs [fake|sim]`.
const path = require('path');
const fs = require('fs');
const { chromium, devices } = require('/opt/node22/lib/node_modules/playwright');

const URL = process.env.PREVIEW_URL || 'http://localhost:4173';
const MODE = process.argv[2] || 'fake';
const OUT = path.join(__dirname, 'out', 'first-contact', MODE);
const FAKE = fs.readFileSync(path.join(__dirname, 'personas', 'fake-muse.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, acceptDownloads: true });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => { if (m.type() === 'error') log.push(`[error] ${m.text()}`.slice(0, 300)); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${String(e.stack || e).slice(0, 400)}`));
  let n = 0;
  const shot = async (name) => {
    const f = path.join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: f });
    console.log('shot', path.relative(process.cwd(), f));
  };
  const fm = (js) => page.evaluate(js);
  const phase = (id) => page.getAttribute(`[data-testid=${id}]`, 'data-phase');
  // Phases in order: reaching a later one also counts (a quick phase can pass between two polls).
  const ORDER = { 'fc-fit-phase': ['fit', 'ear', 'back', 'jaw', 'blink', 'done'], 'fc-eyes-phase': ['ready', 'open', 'closed', 'reopen', 'done'], 'fc-heart-phase': ['ready', 'count', 'enter', 'done'] };
  const waitPhase = async (id, want, ms) => {
    const until = Date.now() + ms;
    const o = ORDER[id];
    while (Date.now() < until) {
      if (o.indexOf(await phase(id)) >= o.indexOf(want)) return true;
      await sleep(250);
    }
    throw new Error(`${id} never reached ${want} (at ${await phase(id)})`);
  };
  const verdict = async (ms) => {
    await page.waitForSelector('[data-testid=fc-verdict]', { timeout: ms });
    return page.$$eval('[data-testid=fc-verdict]', (els) => els.map((e) => `${e.dataset.outcome}: ${e.textContent}`).join(' | '));
  };
  const next = async (screen) => {
    await page.click('[data-testid=fc-next]');
    await page.waitForSelector(`[data-testid=first-contact][data-screen=${screen}]`);
    await sleep(700); // the screen's entry transition
  };

  // First run: hello, skip the tuner, then the onboarding entry link.
  await page.goto(URL);
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.click('[data-testid=ob-tune-in]');
  await page.waitForSelector('[data-testid=first-contact][data-screen=prepare]');
  await sleep(800);
  console.log('hash', await page.evaluate(() => location.hash), 'bluetooth', await page.getAttribute('[data-testid=fc-bluetooth]', 'data-state'));
  console.log('guided chrome hidden: nav', !(await page.isVisible('nav.nav')), 'detail toggle', !(await page.isVisible('.topbar .density-toggle')));
  await shot('prepare');

  // 1 -> 2: find the headset (still on the table).
  if (MODE === 'sim') await page.getByRole('button', { name: 'Use the simulator' }).click();
  else {
    await fm(() => { window.__fm.mode = 'off-head'; });
    await page.click('[data-testid=fc-find]');
  }
  await page.waitForSelector('[data-testid=first-contact][data-screen=found]', { timeout: 20000 });
  console.log('found:', await verdict(15000));
  await sleep(1500);
  await shot('found');

  // 3: on the table, 15 s.
  await next('table');
  await sleep(8000);
  await shot('table-live');
  console.log('table:', await verdict(20000));
  await shot('table-result');

  // 4: put it on, then the three probes.
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'good'; });
  await next('fit');
  await sleep(3000);
  await shot('fit-put-on');
  await waitPhase('fc-fit-phase', 'ear', 90000);
  await sleep(1000);
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'left-ear-off'; });
  await sleep(1500);
  await shot('fit-ear');
  await waitPhase('fc-fit-phase', 'back', 20000);
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'good'; });
  await waitPhase('fc-fit-phase', 'jaw', 30000);
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'jaw'; });
  await sleep(1500);
  await shot('fit-jaw');
  await waitPhase('fc-fit-phase', 'blink', 20000);
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'blinks'; });
  await sleep(4000);
  await shot('fit-blink');
  await waitPhase('fc-fit-phase', 'done', 25000);
  if (MODE !== 'sim') await fm(() => { window.__fm.mode = 'good'; });
  console.log('fit:', await page.$$eval('.fc-mini li', (els) => els.map((e) => e.textContent).join(' | ')));
  await shot('fit-done');

  // 5: eyes open, closed, open again.
  await next('eyes');
  await shot('eyes-ready');
  if (MODE !== 'sim') await fm(() => { window.__fm.alpha = 0.35; });
  await page.click('[data-testid=fc-begin]');
  await sleep(14000);
  await shot('eyes-open');
  await waitPhase('fc-eyes-phase', 'closed', 15000);
  if (MODE !== 'sim') await fm(() => { window.__fm.alpha = 1.8; });
  await sleep(20000);
  await shot('eyes-closed');
  await waitPhase('fc-eyes-phase', 'reopen', 15000);
  if (MODE !== 'sim') await fm(() => { window.__fm.alpha = 0.35; });
  await waitPhase('fc-eyes-phase', 'done', 20000);
  if (MODE !== 'sim') await fm(() => { window.__fm.alpha = 1; });
  console.log('eyes:', await verdict(5000));
  await shot('eyes-result');

  // 6: heart. The fake's pulse runs near 66 bpm.
  await next('heart');
  await shot('heart-ready');
  await page.click('[data-testid=fc-heart-start]');
  await sleep(4000);
  await shot('heart-count');
  await waitPhase('fc-heart-phase', 'enter', 35000);
  console.log('heart count before any input:', JSON.stringify(await page.inputValue('[data-testid=fc-count]')));
  await shot('heart-enter-blank');
  await page.click('[aria-label="Two more"]');
  console.log('heart count after first tap:', await page.inputValue('[data-testid=fc-count]'));
  await page.fill('[data-testid=fc-count]', '66');
  await shot('heart-enter');
  await page.click('[data-testid=fc-heart-check]');
  console.log('heart:', await verdict(5000));
  await shot('heart-result');

  // 7: drop: the power button for 10 s (the simulator cannot be switched off: skipped there).
  await next('drop');
  await shot('drop-ready');
  if (MODE === 'sim') {
    await page.click('[data-testid=fc-skip]');
  } else {
    await fm(() => window.__fm.switchOff(10000));
    await sleep(5000);
    await shot('drop-away');
    console.log('drop:', await verdict(90000));
    await sleep(1500);
    await shot('drop-result');
    await next('done');
  }
  await page.waitForSelector('[data-testid=fc-result]');
  await sleep(800);
  console.log('simulator label:', await page.getAttribute('[data-testid=fc-result]', 'data-simulator'));
  console.log('result:\n ', await page.$$eval('.fc-tiles li', (els) => els.map((e) => e.getAttribute('aria-label')).join('\n  ')));
  await shot('done');
  await page.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, '0')}-done-full.png`), fullPage: true });
  // One quiet "Save logs": the headset log (with its raw recording when there is one) and this result.
  const names = [];
  page.on('download', (d) => names.push(d.suggestedFilename()));
  await page.click('[data-testid=fc-save-log]');
  await sleep(1500);
  console.log('downloads:', names.join(', ') || 'none');
  console.log('start a session:', await page.isVisible('[data-testid=fc-start]'));
  console.log('nav on done:', await page.isVisible('nav.nav'));
  const stored = await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('hurricane-brain');
    r.onsuccess = () => res('db ok');
    r.onerror = () => res('no db');
  }));
  console.log('storage:', stored);
  console.log('console:', log.slice(0, 10).join('\n') || 'clean');
  await browser.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
