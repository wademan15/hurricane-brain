// Soak test: a long live session against the browser fake Muse 2 (real decode path), with link
// drops, stalls and fit changes every minute, on an Android phone and a Windows laptop viewport.
// Samples JS heap (CDP), DOM size, long tasks and page errors. Needs `vite preview`.
// Usage: PREVIEW_URL=http://localhost:4455 node e2e/soak.cjs phone|laptop [minutes]
const { open, sleep, URL } = require('./personas/lib.cjs');
const kind = process.argv[2] || 'phone';
const MIN = Number(process.argv[3] || 20);
(async () => {
  const { browser, page, log, shot } = await open(kind, `${__dirname}/out/soak-${kind}`);
  await page.addInitScript(() => {
    window.__long = 0;
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 100) window.__long++; }).observe({ entryTypes: ['longtask'] }); } catch {}
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); const m = (await cdp.send('Performance.getMetrics')).metrics; const g = (n) => m.find((x) => x.name === n)?.value ?? 0; return { heapMB: +(g('JSHeapUsedSize') / 1e6).toFixed(1), nodes: g('Nodes'), listeners: g('JSEventListeners') }; };
  await page.goto(URL);
  await page.waitForLoadState('networkidle');
  for (let i = 0; i < 12; i++) {
    const input = page.locator('main input[type=text]:visible').first();
    if (await input.count() && !(await input.inputValue())) await input.fill('Soak');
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
  const live = await page.locator('[data-testid=live-session]').count();
  const samples = [];
  const modes = ['good', 'bad-ear', 'good', 'noisy', 'good', 'blinks', 'good', 'railed', 'good', 'jaw'];
  const t0 = Date.now();
  for (let m = 0; m < MIN; m++) {
    const what = m % 5 === 2 ? 'drop' : m % 7 === 4 ? 'stall' : modes[m % modes.length];
    if (what === 'drop') await page.evaluate(() => window.__fm.drop());
    else if (what === 'stall') { await page.evaluate(() => { window.__fm.stalled = true; }); await sleep(10000); await page.evaluate(() => { window.__fm.stalled = false; }); }
    else await page.evaluate((x) => { window.__fm.mode = x; }, what);
    await sleep(60000 - (what === 'stall' ? 10000 : 0));
    const h = await heap();
    const st = await page.evaluate(() => ({ streaming: window.__fm.isStreaming(), long: window.__long, live: !!document.querySelector('[data-testid=live-session]'), blank: document.body.innerText.trim().length < 20, clock: (document.querySelector('[data-testid=live-session]')?.innerText.match(/\d+:\d\d/) || [''])[0] }));
    samples.push({ min: m + 1, what, ...h, ...st });
    console.log(JSON.stringify(samples[samples.length - 1]));
  }
  await shot('end');
  const first = samples[Math.min(2, samples.length - 1)], last = samples[samples.length - 1];
  const res = {
    kind, minutes: MIN, wallMin: +((Date.now() - t0) / 60000).toFixed(1), reachedLive: !!live,
    heapGrowthMB: +(last.heapMB - first.heapMB).toFixed(1), nodesGrowth: last.nodes - first.nodes, listenersGrowth: last.listeners - first.listeners,
    longTasks: last.long, everBlank: samples.some((s) => s.blank), stillLive: last.live, pageErrors: log.filter((l) => l.includes('pageerror')),
    consoleErrors: log.filter((l) => l.startsWith('[error]')).slice(0, 10),
  };
  console.log('RESULT ' + JSON.stringify(res));
  require('fs').writeFileSync(`${__dirname}/out/soak-${kind}/result.json`, JSON.stringify({ res, samples }, null, 1));
  await browser.close();
})();
