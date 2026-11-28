// Rook, the breaker. Each scenario runs in a fresh browser. Usage: node breaker.cjs phone|laptop [scenario,...]
const { open, sleep, URL } = require('./lib.cjs');
const fs = require('fs');
const kind = process.argv[2] || 'phone';
const only = process.argv[3] ? process.argv[3].split(',') : null;
const OUT = `${__dirname}/../out/personas/breaker-${kind}`;
const results = [];

async function onboard(page, { name = 'Rook', age = null } = {}) {
  await page.goto(URL);
  await page.waitForLoadState('networkidle');
  for (let i = 0; i < 12; i++) {
    const input = page.locator('main input[type=text]:visible').first();
    if (await input.count() && !(await input.inputValue())) await input.fill(name);
    if (age && await page.getByRole('button', { name: age, exact: true }).count()) await page.getByRole('button', { name: age, exact: true }).click();
    const gs = page.getByRole('button', { name: 'Get started' });
    if (await gs.count()) { await gs.click(); break; }
    const nx = page.getByRole('button', { name: 'Next' });
    if (await nx.count()) { await nx.click(); continue; }
    break;
  }
  await page.waitForSelector('text=Connect headset', { timeout: 15000 });
}
async function connect(page) {
  await page.getByRole('button', { name: 'Connect headset' }).first().click();
  await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 15000 });
  await sleep(1500);
}
async function quickStart(page) {
  await page.getByRole('button', { name: /Quick start/ }).first().click();
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await page.locator('[data-testid=live-session]').count()) break;
    const b = page.getByRole('button', { name: 'Start session', exact: true });
    if (await b.count() && await b.first().isEnabled()) { await b.first().click(); continue; }
    if (i === 30) await page.getByRole('button', { name: 'Skip the check and start' }).click().catch(() => {});
  }
  await sleep(1000);
}
const liveText = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 1500));

async function scenario(name, fn) {
  if (only && !only.includes(name)) return;
  const dir = `${OUT}/${name}`;
  const env = await open(kind, dir);
  const notes = [];
  const note = (s) => notes.push(s);
  let crashed = null;
  try { await fn({ ...env, note }); } catch (e) { crashed = String(e.message || e).split('\n')[0]; await env.shot('crash'); }
  const blank = await env.page.evaluate(() => document.body.innerText.trim().length < 20).catch(() => true);
  results.push({ name, crashed, blank, notes, console: env.log.slice(0, 30) });
  console.log(`--- ${name}: ${crashed ? 'SCRIPT FAIL ' + crashed : 'done'}${blank ? ' BLANK PAGE' : ''}\n  ${notes.join('\n  ')}\n  console: ${env.log.slice(0, 8).join('\n   ')}`);
  await env.browser.close();
}

(async () => {
  await scenario('live-dropouts', async ({ page, shot, note }) => {
    await onboard(page);
    await connect(page);
    await shot('connected');
    await quickStart(page);
    await sleep(15000);
    await shot('live-15s');
    note('live 15s: ' + (await liveText(page)).slice(0, 400));
    await page.evaluate(() => window.__fm.drop());
    await sleep(1500);
    await shot('after-drop');
    note('states right after drop: ' + (await page.locator('[data-testid=state-cells], .chips').first().innerText().catch(() => '?')).replace(/\s+/g, ' '));
    note('after drop: ' + (await liveText(page)).slice(0, 300));
    await sleep(8000);
    note('8s after drop, streaming=' + (await page.evaluate(() => window.__fm.isStreaming())));
    await shot('after-reconnect');
    await page.evaluate(() => { window.__fm.stalled = true; });
    await sleep(8000);
    await shot('stalled-8s');
    note('stalled 8s: ' + (await liveText(page)).slice(0, 300));
    await page.evaluate(() => { window.__fm.stalled = false; });
    for (const m of ['bad-ear', 'flat', 'railed', 'noisy', 'blinks', 'jaw', 'off-head', 'good']) {
      await page.evaluate((m) => { window.__fm.mode = m; }, m);
      await sleep(7000);
      await shot('mode-' + m);
      note(`mode ${m}: ` + (await page.evaluate(() => (document.querySelector('[data-testid=signal-state]')?.innerText || document.querySelector('.live')?.innerText || '').replace(/\s+/g, ' ').slice(0, 200))));
    }
    // drop permanently: headset turned off
    await page.evaluate(() => { window.__fm.failConnects = 999; window.__fm.drop(); });
    await sleep(20000);
    await shot('headset-gone-20s');
    note('headset gone 20s: ' + (await liveText(page)).slice(0, 400));
  });

  await scenario('fit-drop', async ({ page, shot, note }) => {
    await onboard(page);
    await connect(page);
    await page.getByRole('button', { name: /Quick start/ }).first().click();
    await sleep(14000);
    note('ready before drop: ' + (await page.locator('[data-testid=fit-state]').innerText().catch(() => '?')));
    await page.evaluate(() => { window.__fm.failConnects = 999; window.__fm.drop(); });
    await sleep(6000);
    await shot('ready-after-drop');
    note('ready 6s after headset gone: ' + (await page.locator('[data-testid=fit-state]').innerText().catch(() => '?')) + ' | start enabled=' + (await page.getByRole('button', { name: 'Start session', exact: true }).isEnabled().catch(() => '?')));
    note('toasts: ' + (await page.locator('.toast, [role=status]').allInnerTexts()).join(' | ').slice(0, 300));
  });

  await scenario('double-taps', async ({ page, shot, note }) => {
    await onboard(page);
    const c = page.getByRole('button', { name: 'Connect headset' }).first();
    await Promise.all([c.click({ timeout: 3000 }).catch(() => {}), c.click({ force: true, timeout: 3000 }).catch(() => {}), c.click({ force: true, timeout: 3000 }).catch(() => {})]);
    await sleep(3000);
    note('connect x3, commands sent: ' + (await page.evaluate(() => window.__fm.commands.join(','))));
    await shot('after-triple-connect');
    const q = page.getByRole('button', { name: /Quick start/ }).first();
    for (let i = 0; i < 6; i++) await q.click({ force: true, timeout: 1000 }).catch(() => {});
    await sleep(3000);
    await shot('after-6-quickstart');
    note('after 6x quick start: ' + (await liveText(page)).slice(0, 300));
    // stop + confirm spam
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: /Stop session|Close/ }).first().click({ force: true, timeout: 1000 }).catch(() => {});
      await page.getByRole('button', { name: /^(Stop|End|Stop and save|End session)/ }).last().click({ force: true, timeout: 1000 }).catch(() => {});
    }
    await sleep(2000);
    await shot('after-stop-spam');
    note('after stop spam: ' + (await liveText(page)).slice(0, 400));
    const sessions = await page.evaluate(async () => { const dbs = await indexedDB.databases(); return dbs.map((d) => d.name).join(','); });
    note('dbs: ' + sessions);
  });

  await scenario('no-bluetooth', async ({ page, shot, note }) => {
    await page.addInitScript(() => { window.__fm.noBluetooth = true; });
    await onboard(page).catch((e) => note('onboard: ' + e.message.split('\n')[0]));
    await page.getByRole('button', { name: /Connect/ }).first().click({ timeout: 3000 }).catch(() => note('no Connect button'));
    await sleep(1500);
    await shot('no-bt');
    note('no bluetooth: ' + (await liveText(page)).slice(0, 500));
  });

  await scenario('chooser-cancel-and-fail', async ({ page, shot, note }) => {
    await onboard(page);
    await page.evaluate(() => { window.__fm.deny = true; });
    await page.getByRole('button', { name: 'Connect headset' }).first().click();
    await sleep(1500);
    await shot('cancelled');
    note('cancelled: ' + (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(300, 900));
    await page.evaluate(() => { window.__fm.deny = false; window.__fm.failConnects = 1; });
    await page.getByRole('button', { name: /Connect headset|Try again|Reconnect/ }).first().click();
    await sleep(3000);
    await shot('failed-once');
    note('failed once then?: streaming=' + (await page.evaluate(() => window.__fm.isStreaming())) + ' ' + (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(300, 900));
  });

  await scenario('back-reload-routes', async ({ page, shot, note }) => {
    await onboard(page);
    await connect(page);
    await quickStart(page);
    await sleep(5000);
    await page.goBack();
    await sleep(1500);
    await shot('after-back');
    note('after back: ' + (await liveText(page)).slice(0, 300));
    await page.goForward();
    await sleep(1500);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await sleep(2000);
    await shot('after-reload');
    note('after reload mid-session: ' + (await liveText(page)).slice(0, 300));
    for (const r of ['#/programs/nope', '#/history/does-not-exist', '#/%E0%A4%A', '#/session/x/y/z', '#/heart/zzz', '#/' + 'a'.repeat(5000), '#/ready']) {
      await page.evaluate((h) => { location.hash = h; }, r);
      await sleep(700);
      const t = await page.evaluate(() => document.body.innerText.trim().length);
      note(`route ${r.slice(0, 30)}: textlen=${t}`);
      if (t < 20) await shot('blank-' + r.slice(2, 12));
    }
  });

  await scenario('bad-files', async ({ page, shot, note }) => {
    await onboard(page);
    const tmp = `${OUT}/tmpfiles`; fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(`${tmp}/empty.hbraw`, '');
    fs.writeFileSync(`${tmp}/garbage.hbraw`, Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) & 255)));
    fs.writeFileSync(`${tmp}/photo.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    const real = `${__dirname}/../out/recordings/background_only.hbraw`;
    if (fs.existsSync(real)) { const b = fs.readFileSync(real); fs.writeFileSync(`${tmp}/truncated.hbraw`, b.subarray(0, Math.floor(b.length * 0.37))); }
    for (const f of ['empty.hbraw', 'garbage.hbraw', 'photo.jpg', 'truncated.hbraw']) {
      if (!fs.existsSync(`${tmp}/${f}`)) continue;
      await page.evaluate(() => { location.hash = '#/home'; });
      await sleep(500);
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.getByRole('button', { name: 'Open a recording file' }).click()]);
      await chooser.setFiles(`${tmp}/${f}`);
      await sleep(f === 'truncated.hbraw' ? 12000 : 2500);
      await shot('file-' + f);
      note(`${f}: ` + (await liveText(page)).slice(0, 300));
      const exit = page.getByRole('button', { name: /^Exit/ });
      if (await exit.count()) await exit.first().click().catch(() => {});
    }
  });

  await scenario('odd-inputs', async ({ page, shot, note }) => {
    await onboard(page, { name: '👁️‍🗨️'.repeat(400) + '<img src=x onerror=alert(1)>' + '‮evil' });
    await shot('home-huge-name');
    const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    note(`huge name: scrollWidth ${w.sw} vs ${w.cw}`);
    await page.evaluate(() => { location.hash = '#/profiles'; });
    await sleep(800);
    await shot('profiles-huge-name');
    const w2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    note(`profiles: scrollWidth ${w2.sw} vs ${w2.cw}`);
  });

  await scenario('offline', async ({ ctx, page, shot, note }) => {
    await onboard(page);
    await sleep(3000);
    const sw = await page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration()));
    note('service worker registered: ' + sw);
    await ctx.setOffline(true);
    await page.reload().catch((e) => note('reload offline failed: ' + e.message.split('\n')[0]));
    await sleep(2500);
    await shot('offline-reload');
    note('offline: ' + (await liveText(page)).slice(0, 200));
    await page.evaluate(() => { location.hash = '#/settings'; });
    await sleep(800);
    await shot('offline-settings');
  });

  await scenario('kid-mode', async ({ page, shot, note }) => {
    await onboard(page, { name: 'Nephew', age: 'Child' });
    await shot('kid-home');
    note('kid home: ' + (await liveText(page)).slice(0, 500));
    await connect(page);
    await quickStart(page);
    await sleep(10000);
    await shot('kid-live');
    note('kid live: ' + (await liveText(page)).slice(0, 500));
    // child mashes the screen
    const vp = page.viewportSize();
    for (let i = 0; i < 40; i++) await page.mouse.click((i * 97) % vp.width, (i * 131) % vp.height).catch(() => {});
    await sleep(1000);
    await shot('kid-after-mash');
    note('kid after mash: ' + (await liveText(page)).slice(0, 300));
    await page.evaluate(() => { location.hash = '#/settings'; });
    await sleep(800);
    await shot('kid-to-settings');
    note('kid typed #/settings: ' + (await liveText(page)).slice(0, 200));
  });

  await scenario('clear-storage', async ({ page, shot, note }) => {
    await onboard(page);
    await connect(page);
    await quickStart(page);
    await sleep(5000);
    await page.evaluate(async () => { localStorage.clear(); for (const d of await indexedDB.databases()) indexedDB.deleteDatabase(d.name); });
    await sleep(3000);
    await page.getByRole('button', { name: /Stop session|Close/ }).first().click().catch(() => {});
    await sleep(500);
    await page.getByRole('button', { name: /^(Stop|End)/ }).last().click().catch(() => {});
    await sleep(2000);
    await shot('after-stop-cleared');
    note('stop after clear: ' + (await liveText(page)).slice(0, 300));
    await page.reload(); await sleep(2000);
    await shot('reload-after-clear');
    note('reload after clear: ' + (await liveText(page)).slice(0, 150));
  });

  await scenario('settings-chaos', async ({ page, shot, note }) => {
    await onboard(page);
    await connect(page);
    await quickStart(page);
    await sleep(3000);
    await page.evaluate(() => { location.hash = '#/settings'; });
    await sleep(800);
    const btns = page.locator('main button:visible, main input[type=checkbox]:visible, main select:visible');
    const n = await btns.count();
    note('settings controls: ' + n);
    let clicked = 0;
    for (let i = 0; i < n; i++) {
      const b = btns.nth(i);
      const label = ((await b.innerText({ timeout: 800 }).catch(() => '')) || (await b.getAttribute('aria-label', { timeout: 800 }).catch(() => '')) || '').trim();
      if (/delete|erase|clear|export|import|remove|reset|forget/i.test(label)) continue;
      const tag = await b.evaluate((e) => e.tagName, null, { timeout: 800 }).catch(() => '');
      if (tag === 'SELECT') { const opts = await b.locator('option').count(); await b.selectOption({ index: opts - 1 }).catch(() => {}); }
      else await b.click({ timeout: 800 }).catch(() => {});
      clicked++;
      if (await page.locator('[data-testid=live-session]').count()) { await page.evaluate(() => { location.hash = '#/settings'; }); await sleep(300); }
    }
    note('clicked ' + clicked);
    await shot('settings-after');
    await page.evaluate(() => { location.hash = '#/session'; });
    await sleep(3000);
    await shot('session-after-settings');
    note('session after chaos: ' + (await liveText(page)).slice(0, 300));
    for (const r of ['home', 'programs', 'history', 'progress', 'heart']) {
      await page.evaluate((h) => { location.hash = '#/' + h; }, r);
      await sleep(600);
      if ((await page.evaluate(() => document.body.innerText.trim().length)) < 20) { note('BLANK ' + r); await shot('blank-' + r); }
    }
  });

  await scenario('long-export', async ({ page, shot, note }) => {
    await onboard(page);
    await page.evaluate(() => { location.hash = '#/settings'; });
    await sleep(800);
    const exp = page.getByRole('button', { name: /Export/ });
    note('export buttons (no data): ' + (await exp.allInnerTexts()).join(' | '));
    for (let i = 0; i < await exp.count(); i++) {
      const dl = page.waitForEvent('download', { timeout: 4000 }).catch(() => null);
      await exp.nth(i).click().catch(() => {});
      const d = await dl; note(`export ${i}: ${d ? d.suggestedFilename() : 'no download'}`);
    }
    await shot('settings-exported-empty');
    // speed up: run a replay as fast as possible is better for long data
    await page.evaluate(() => { location.hash = '#/home'; });
    await connect(page);
    await quickStart(page);
    await sleep(90000);
    await page.getByRole('button', { name: /Stop session|Close/ }).first().click().catch(() => {});
    await sleep(500);
    await shot('stop-dialog');
    await page.getByRole('button', { name: /^(Stop|End)/ }).last().click().catch(() => {});
    await sleep(2000);
    await shot('finished');
    note('finished: ' + (await liveText(page)).slice(0, 400));
    await page.evaluate(() => { location.hash = '#/history'; });
    await sleep(1000);
    await shot('history');
    const first = page.locator('main a[href^="#/history/"]').first();
    if (await first.count()) {
      await first.click(); await sleep(1000); await shot('history-detail');
      const ex = page.getByRole('button', { name: /Export|CSV|Download/ });
      note('detail exports: ' + (await ex.allInnerTexts()).join(' | '));
      for (let i = 0; i < await ex.count(); i++) {
        const dl = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
        await ex.nth(i).click().catch(() => {});
        const d = await dl;
        if (d) { const p = `${OUT}/long-export/${d.suggestedFilename()}`; await d.saveAs(p); note(`export ${d.suggestedFilename()} ${fs.statSync(p).size} bytes`); } else note(`export ${i}: none`);
      }
    } else note('no history entry link');
  });

  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
})();
