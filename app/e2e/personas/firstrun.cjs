// First-run walk with the fake Muse 2: hello, tuner, headset, auto-enter. Usage: node firstrun.cjs phone|laptop
const { open, sleep, URL } = require('./lib.cjs');
const kind = process.argv[2] || 'phone';
const kid = process.argv[3] === 'kid';
(async () => {
  const env = await open(kind, `${__dirname}/../out/personas/firstrun-${kind}${kid ? '-kid' : ''}`);
  const { page, shot, log } = env;
  const words = async () => page.evaluate(() => document.body.innerText.trim().split(/\s+/).length);
  await page.goto(URL);
  await page.waitForSelector('[data-testid=golden-field]');
  await sleep(500);
  console.log('hello words:', await words());
  await shot('hello');
  const box = page.viewportSize();
  await page.mouse.move(box.width * 0.3, box.height * 0.7);
  await page.mouse.move(box.width * 0.32, box.height * 0.72);
  await sleep(200);
  await shot('hello-touch');
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await page.waitForSelector('[data-testid=golden-tuner]');
  console.log('tune words:', await words());
  await shot('tuner');
  const slider = page.getByRole('slider');
  const sb = await slider.boundingBox();
  const at = (r) => sb.x + ((r - 1.2) / 1.2) * sb.width;
  await page.mouse.move(at(1.4), sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(at(2.0), sb.y + sb.height / 2, { steps: 5 });
  await sleep(200);
  console.log('octave hit:', await page.getAttribute('[data-testid=golden-tuner]', 'data-hit'));
  await shot('tuner-octave');
  await page.mouse.move(at(1.618), sb.y + sb.height / 2, { steps: 5 });
  await page.mouse.up();
  await sleep(200);
  console.log('phi hit:', await page.getAttribute('[data-testid=golden-tuner]', 'data-hit'));
  await shot('tuner-phi');
  await page.getByRole('button', { name: /Info mode/ }).click();
  await page.locator('.gt-rings').click();
  console.log('info on rings:', (await page.locator('.ob-infobar').innerText()).slice(0, 60));
  await shot('tuner-info');
  await page.getByRole('button', { name: /Leave info mode/ }).click();
  await page.getByRole('button', { name: /find it in you/ }).click();
  await page.getByRole('button', { name: 'Connect headset' }).waitFor();
  console.log('connect words:', await words());
  await shot('connect');
  await page.getByRole('button', { name: 'Connect headset' }).click();
  await page.waitForFunction(() => window.__fm && window.__fm.isStreaming(), null, { timeout: 15000 });
  await sleep(2500);
  await shot('streaming');
  // fit: wait for "There you are.", shoot it, then let the measured hold carry us in (auto-advance)
  let held = false;
  for (let i = 0; i < 80; i++) {
    if (await page.locator('text=There you are.').count()) { held = true; break; }
    if (await page.locator('[data-testid=live-session]').count()) break;
    await sleep(250);
  }
  console.log('there you are:', held, 'sensors:', await page.$$eval('[data-sensor]', (els) => els.map((e) => e.dataset.sensor + ':' + e.dataset.state).join(' ')).catch(() => '-'), 'device:', await page.locator('[data-testid=ob-device]').innerText().catch(() => '-'), 'traces:', await page.locator('[data-testid=raw-traces]').count());
  await shot('there-you-are');
  await page.waitForSelector('[data-testid=live-session]', { timeout: 20000 }).catch(() => console.log('no live-session testid'));
  // the first session: Blink, Soften your face, Close your eyes, with the rings on the two strongest peaks
  const guide = async () => page.locator('[data-testid=first-guide]').getAttribute('data-cue', { timeout: 500 }).catch(() => 'gone');
  const ringR = async () => page.locator('[data-testid=cascade-rings]').evaluate((e) => `phi ${e.dataset.phiSteps} steps, octave ${e.dataset.octSteps} steps, rings ${e.querySelectorAll('.cr-phi').length} gold ${e.querySelectorAll('.cr-oct').length} violet ${e.querySelectorAll('.cr-peak').length} other, locked ${e.querySelectorAll('.cr-lock').length}`, null, { timeout: 500 }).catch(() => '-');
  console.log('title:', (await page.locator('.live-top .title').innerText()).replace(/\n/g, ' | '));
  const seen = [];
  for (let i = 0; i < 160; i++) {
    const c = await guide();
    if (seen[seen.length - 1] !== c) {
      seen.push(c);
      console.log('cue:', c, 'ratio:', await ringR(), 'dim veil:', await page.locator('[data-testid=dim-veil]').count());
      if (c !== 'gone') await shot('first-' + c);
    }
    if (c === 'done') break;
    await sleep(250);
  }
  await sleep(4000);
  console.log('after: cue', await guide(), 'ratio', await ringR());
  await shot('live');
  console.log('hash:', await page.evaluate(() => location.hash), 'simple view:', await page.locator('[data-testid=simple-view]').count());
  console.log('console:', log.slice(0, 10).join('\n'));
  await env.browser.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
