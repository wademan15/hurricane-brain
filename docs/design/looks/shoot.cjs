const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async () => {
  const mode = process.argv[2] || 'sheet', ds = (process.argv[3] || '1,2,3,4,5,6,7,8,9,10,11,12').split(',');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1970, height: 900 }, deviceScaleFactor: mode === 'sheet' ? 1 : 2 });
  p.on('console', m => m.type() === 'error' && console.log(m.text())); p.on('pageerror', e => console.log('ERR', e.message));
  if (mode === 'sheet') for (const d of ds) { await p.goto('http://localhost:8765/mock.html?d=' + d); await p.waitForSelector('body[data-ready]'); await p.screenshot({ path: `out/sheet-${d}.png`, fullPage: true }); }
  else { await p.goto('http://localhost:8765/mock.html'); await p.waitForSelector('body[data-ready]'); for (const d of ds) for (const s of ['hello', 'connect', 'live', 'calm', 'home']) await p.locator(`#p-${d}-${s}`).screenshot({ path: `out/img/${d}-${s}.png` }); }
  await b.close();
})();
