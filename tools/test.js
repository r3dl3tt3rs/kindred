#!/usr/bin/env node
/* Headless test harness. Serves the repo, drives the app in Chromium at phone
 * and desktop widths, and fails on any script error.
 *   node tools/test.js            run everything
 *   node tools/test.js --shots    also save screenshots to screenshots/
 * Exercise images are faked so tests never depend on the network. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const SHOTS = process.argv.includes('--shots');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { resp.writeHead(404); return resp.end(); }
      resp.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      fs.createReadStream(file).pipe(resp);
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}

let failures = 0, passes = 0;
function check(cond, msg) {
  if (cond) { passes++; console.log('  ok   ' + msg); }
  else { failures++; console.log('  FAIL ' + msg); }
}

async function run(browser, base, name, viewport, touch) {
  console.log(`\n${name} (${viewport.width}x${viewport.height})`);
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `${name}-${n}.png`), fullPage: false }); };
  const visible = (sel) => page.locator(sel).first().isVisible();

  // Today
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  check(await page.locator('.starter').count() === 4, 'Today lists 4 starter workouts');
  check(await visible('#start-empty'), 'Start-now link shows');
  check(await page.locator('.weekcard .day').count() === 7, 'Today shows this week');
  await shot('1-today');

  // Plan a workout: no clock while planning
  await page.click('#new-plan');
  await page.waitForSelector('#plan-add');
  check(/#plan\//.test(page.url()) && !/new/.test(page.url()), 'Plan a workout opens the plan builder');
  await page.fill('input[name="plan-name"]', 'Leg day');
  await page.click('#plan-add');
  await page.waitForSelector('.btn.add');
  await page.fill('input.search', 'goblet squat');
  await page.waitForTimeout(300);
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('.btn.add.added');
  await page.fill('input.search', 'plank');
  await page.waitForTimeout(300);
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('.btn.add.added');
  check(await page.evaluate(() => KD.workout.current) === null, 'Adding to a plan does not start a workout');
  await page.click('#plan-back');
  await page.waitForSelector('.planitem');
  check(await page.locator('.planitem').count() === 2, 'Plan holds the 2 added exercises');
  await page.locator('.planitem').first().locator('button[aria-label="More Sets"]').click();
  await page.waitForTimeout(400);
  await shot('1b-plan');
  await page.click('#plan-done');
  await page.waitForSelector('#start-workout');
  check(/#overview\//.test(page.url()), 'Done opens the workout overview');
  check((await page.textContent('#overview-name')) === 'Leg day', 'Overview shows the plan name');
  check(/4 x 10 reps/.test(await page.textContent('#main')), 'Overview shows the edited sets (4 x 10)');
  check(await page.evaluate(() => KD.workout.current) === null, 'Overview does not start the clock');
  await shot('1c-overview');
  await page.goto(base + '/#today');
  await page.waitForSelector('.plancard');
  check(await page.locator('.plancard:not(.starter)').count() === 1, 'Today lists the saved plan');

  // Library list, search and filters
  await page.click('#tabs a[data-view="library"]');
  await page.waitForSelector('#exercise-list .item');
  const all = await page.locator('.count').textContent();
  check(/876 exercises/.test(all), 'Library shows all 876 exercises (' + all + ')');
  await page.fill('input.search', 'squat');
  await page.waitForFunction(() => /^\d+ exercise/.test(document.querySelector('.count').textContent) && !/876/.test(document.querySelector('.count').textContent));
  const squat = parseInt(await page.locator('.count').textContent(), 10);
  check(squat > 10 && squat < 200, 'Search "squat" narrows the list (' + squat + ')');
  await page.selectOption('select[name="equipment"]', 'dumbbell');
  const dbSquat = parseInt(await page.locator('.count').textContent(), 10);
  check(dbSquat > 0 && dbSquat < squat, 'Equipment filter narrows further (' + dbSquat + ')');
  check(/equipment=dumbbell/.test(page.url()) && /q=squat/.test(page.url()), 'Filters are kept in the address');
  await shot('2-library');

  // Exercise detail
  await page.locator('#exercise-list .item a').first().click();
  await page.waitForSelector('#add-to-workout');
  check(await page.locator('ol.steps li').count() > 0, 'Exercise page shows instructions');
  check(await page.locator('.demo img').count() > 0, 'Exercise page shows images');
  await shot('3-exercise');
  await page.goBack();
  await page.waitForSelector('#exercise-list .item');
  check((await page.inputValue('input.search')) === 'squat', 'Back returns to the filtered list');

  // Start a starter workout
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  await page.locator('.starter', { hasText: 'Dumbbell full body' }).click();
  await page.waitForSelector('#start-workout');
  check(await page.evaluate(() => KD.workout.current) === null, 'Opening a starter shows its overview without starting');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  check(page.url().endsWith('#workout'), 'Starting a workout opens the player');
  check(await page.locator('.strip .chip').count() === 6, 'Player shows 6 exercises');
  const t0 = await page.locator('#clock').textContent();
  await page.waitForTimeout(1300);
  const t1 = await page.locator('#clock').textContent();
  check(t0 !== t1, 'Clock is running (' + t0 + ' -> ' + t1 + ')');

  // Log a set with weight
  await page.fill('input[name="weight"]', '20');
  await page.dispatchEvent('input[name="weight"]', 'change');
  await page.click('button[aria-label="More Reps"]');
  await page.click('#done-set');
  await page.waitForSelector('#rest');
  check(await page.locator('#sets li').count() === 1, 'Done set logs one set');
  check(/11 reps @ 20 kg/.test(await page.locator('#sets li').first().textContent()), 'Set shows 11 reps @ 20 kg');
  check(await visible('#rest-time'), 'Rest countdown starts after a set');
  await shot('4-player-rest');

  // Survives a reload
  await page.reload();
  await page.waitForSelector('#done-set');
  check(await page.locator('#sets li').count() === 1, 'Logged set survives a reload');
  check(await visible('#rest-time'), 'Rest countdown survives a reload');

  // Rest ends on its own
  await page.evaluate(() => KD.workout.patch({ rest_until: new Date(Date.now() + 800).toISOString() }));
  await page.waitForSelector('#rest', { state: 'detached', timeout: 4000 }).catch(() => {});
  check(!(await page.locator('#rest').count()), 'Rest countdown clears at zero');

  // Pause and resume
  await page.click('#pause');
  await page.waitForSelector('.clock.paused');
  const p0 = await page.locator('#clock').textContent();
  await page.waitForTimeout(1500);
  const p1 = await page.locator('#clock').textContent();
  check(p0 === p1, 'Clock stops while paused (' + p0 + ')');
  await page.click('#pause');
  await page.waitForSelector('.clock:not(.paused)');
  const paused = await page.evaluate(() => KD.workout.current.paused_seconds);
  check(paused >= 1.4, 'Paused time is recorded (' + paused.toFixed(1) + ' s)');

  // Finish the first exercise and see the cursor move on
  for (let i = 0; i < 2; i++) {
    await page.click('#done-set');
    await page.waitForSelector('#skip-rest');
    await page.click('#skip-rest');
    await page.waitForSelector('#rest', { state: 'detached' });
  }
  const cursor = await page.evaluate(() => KD.workout.current.cursor);
  check(cursor === 1, 'After 3 sets the player moves to the next exercise');

  // Add an exercise from the library
  await page.click('#add-exercise');
  await page.waitForSelector('.btn.add');
  await page.fill('input.search', 'plank');
  await page.waitForTimeout(300);
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('#done-set');
  check(await page.locator('.strip .chip').count() === 7, 'Added exercise appears in the workout');
  check(await page.evaluate(() => KD.workout.current.cursor === KD.workout.current.items.length - 1), 'Added exercise becomes the current one');
  check(await page.locator('input[name="duration"]').count() === 1, 'Plank is logged by time, not reps');

  // Finish and save
  await page.click('#finish');
  await page.waitForSelector('#save-workout');
  check(/3/.test(await page.locator('.summary .stat').nth(2).textContent()), 'Summary counts 3 sets');
  await page.click('button[aria-label="Effort 7"]');
  await page.fill('textarea[name="notes"]', 'Felt strong');
  await shot('5-finish');
  await page.click('#save-workout');
  await page.waitForURL(/#history\/.*done=1/, { timeout: 4000 }).catch(() => {});
  await page.waitForSelector('#summary-done');
  check(/Workout complete/.test(await page.textContent('#main')), 'Finishing shows the workout summary');
  check(/First time|New best/.test(await page.textContent('#main')), 'Summary shows highlights');
  check(/#history\//.test(page.url()), 'Saving opens the workout in History');
  check(/Felt strong/.test(await page.textContent('#main')), 'Notes saved');
  check(/7/.test(await page.locator('.summary .stat').nth(3).textContent()), 'Effort saved');
  await shot('6-history-detail');

  // History list, units
  await page.click('#tabs a[data-view="history"]');
  await page.waitForSelector('a.card.tap[href^="#history/"]');
  check(await page.locator('a.card.tap[href^="#history/"]').count() === 1, 'Progress lists the workout');
  check(await page.locator('.day.done').count() >= 1, 'Progress marks today as a workout day');
  await shot('7-progress');
  check(await page.evaluate(() => KD.workout.current) === null, 'No workout left in progress');
  await page.click('#tabs a[data-view="settings"]');
  await page.click('.seg button[data-value="lb"]');
  await page.click('#tabs a[data-view="history"]');
  await page.locator('a.card.tap[href^="#history/"]').first().click();
  await page.waitForSelector('.sets li');
  check(/44.1 lb/.test(await page.textContent('#main')), 'Switching to pounds converts the display (20 kg = 44.1 lb)');

  // Outbox queued every write for later sync
  const outbox = await page.evaluate(() => KD.sync.pending());
  check(outbox >= 5, 'Outbox queued writes for future sync (' + outbox + ')');

  // Offline: once the service worker is in control, the app opens without a network.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.goto(base + '/#library');
  await page.waitForSelector('#exercise-list .item', { timeout: 5000 }).catch(() => {});
  check(await page.locator('#exercise-list .item').count() > 0, 'Library opens offline');
  await ctx.setOffline(false);

  // Layout: nothing wider than the screen.
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, 'No horizontal scroll (' + overflow + ' px)');

  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function logic(browser, base) {
  console.log('\nTimer and unit logic');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(base + '/#settings');
  const r = await page.evaluate(() => {
    const T = KD.timer, iso = (ms) => new Date(ms).toISOString();
    const t = 1_000_000_000_000;
    let s = { started_at: iso(t), paused_seconds: 0, paused_at: null, rest_until: iso(t + 90_000) };
    const a = T.activeSeconds(s, t + 60_000);
    Object.assign(s, T.pause(s, t + 60_000));
    const b = T.activeSeconds(s, t + 120_000);
    const restWhilePaused = T.restRemaining(s, t + 120_000);
    Object.assign(s, T.resume(s, t + 120_000));
    const c = T.activeSeconds(s, t + 180_000);
    const restAfter = T.restRemaining(s, t + 120_000);
    const f = T.finish(s, t + 200_000);
    return { a, b, c, restWhilePaused, restAfter, fActive: f.active_seconds, fPaused: f.paused_seconds,
      lb: KD.units.toDisplay(KD.units.fromDisplay(135, 'lb'), 'lb'), kg: KD.units.toDisplay(100, 'lb'),
      desc: KD.stats.describeSets([{ reps: 10, weight: 40 }, { reps: 10, weight: 40 }, { reps: 10, weight: 40 }], 'kg') };
  });
  check(r.a === 60, 'Active time counts from start (60)');
  check(r.b === 60, 'Active time freezes while paused (60)');
  check(r.c === 120, 'Active time excludes the pause (120)');
  check(r.restWhilePaused === 30 && r.restAfter === 30, 'Rest countdown freezes during a pause');
  check(r.fActive === 140 && r.fPaused === 60, 'Finish records active and paused seconds (140, 60)');
  check(r.lb === 135, '135 lb round-trips through kg');
  check(r.kg === 220.5, '100 kg shows as 220.5 lb');
  check(r.desc === '3 x 10 @ 40 kg', 'Identical sets collapse to "3 x 10 @ 40 kg"');
  await ctx.close();
}

(async () => {
  if (SHOTS) fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  try {
    await logic(browser, base);
    await run(browser, base, 'phone', { width: 400, height: 860 }, true);
    await run(browser, base, 'desktop', { width: 1440, height: 900 }, false);
  } finally {
    await browser.close();
    srv.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})();
