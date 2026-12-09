#!/usr/bin/env node
/* Headless test harness. Serves the repo, drives the app in Chromium at phone
 * and desktop widths, and fails on any script error.
 *   node tools/test.js            run everything
 *   node tools/test.js --shots    also save screenshots to screenshots/
 *   --accounts, --programs, --updates, --goals, --timeline, --usage, --privacy   run only that part (after the logic checks)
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
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' ')));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + ' @' + JSON.stringify(m.location())); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `${name}-${n}.png`), fullPage: false }); };
  const visible = (sel) => page.locator(sel).first().isVisible();

  // Today
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  check(await page.locator('.starter').count() === 4, 'Today lists 4 starter workouts');
  check(await visible('#start-empty'), 'Custom workout link shows');
  check(await visible('#get-plan'), 'Today offers a recommended plan');
  await page.click('#start-empty');
  await page.waitForSelector('#plan-add');
  check(await page.evaluate(() => KD.workout.current) === null, 'Custom workout opens the planner, clock not started');
  check((await page.inputValue('input[name="plan-name"]')) === 'Custom workout', 'Custom workout is named');
  check(await page.locator('#plan-start').isDisabled(), 'Start is off until an exercise is added');
  await page.evaluate(async () => { const id = KD.nav.route().arg; const t = await KD.plans.find(id); await KD.plans.remove(t.id); });
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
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

  // Library list, search and filters (one tap from Today)
  await page.click('#open-library');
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

  // Dumbbell lifts say the weight is for one dumbbell.
  const dbIdx = await page.evaluate(() => KD.workout.current.items.findIndex((it) => KD.library.perDumbbell(KD.library.get(it.exercise_key))));
  check(dbIdx >= 0, 'Dumbbell full body has a dumbbell lift');
  await page.evaluate((i) => KD.workout.patch({ cursor: i }).then(() => KD.nav.refresh()), dbIdx);
  await page.waitForFunction(() => /Per dumbbell/.test((document.querySelector('#current .inputs') || {}).textContent || ''));
  check(true, 'Dumbbell weight box says per dumbbell');
  await shot('4a-dumbbell');
  await page.evaluate(() => KD.workout.patch({ cursor: 0 }).then(() => KD.nav.refresh()));
  await page.waitForFunction(() => !/Per dumbbell/.test((document.querySelector('#current .inputs') || {}).textContent || ''));
  check(true, 'and other lifts just say Weight');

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
  check(await page.evaluate(() => KD.workout.current.cursor) === 0, 'After the last set the player stays to ask how it felt');
  check(await page.locator('#rate.final').count() === 1 && await page.locator('#done-set').count() === 0, 'The last set gets a rating, and no "Done set 4"');
  check(/Next: /.test(await page.textContent('#next-exercise')), 'and a button to the next exercise');
  await page.click('#rate.final button[data-value="good"]');
  await page.waitForFunction(() => KD.workout.current.cursor === 1);
  check(await page.evaluate(async () => (await KD.workout.sets())[2].rir) === 2, 'Rating the last set saves it and moves to the next exercise');

  // Tap a logged set to fix it.
  await page.evaluate(() => KD.workout.patch({ cursor: 0 }));
  await page.locator('#done-set, #next-exercise').first().waitFor();
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('#sets li');
  await page.locator('#sets li').nth(1).click();
  await page.waitForSelector('.sheet input[name="edit-weight"]');
  await page.fill('.sheet input[name="edit-weight"]', '22.5');
  await page.click('.sheet button[aria-label="More Reps"]');
  await page.click('.sheet .ratechips button[data-value="hard"]');
  await page.click('.sheet-btn[data-action="save"]');
  await page.waitForFunction(async () => (await KD.workout.sets())[1].weight === 22.5);
  const edited = await page.evaluate(async () => (await KD.workout.sets())[1]);
  check(edited.weight === 22.5 && edited.reps === 12 && edited.rir === 1, 'Editing a set changes its weight, reps and rating (' + [edited.reps, edited.weight, edited.rir] + ')');
  await page.waitForFunction(() => /12 reps @ 22.5 kg/.test(document.querySelector('#sets').textContent));
  check(true, 'The edited set shows its new numbers');
  await page.evaluate(() => KD.workout.patch({ cursor: 1 }));
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('#done-set');

  // Add an exercise from the library
  await page.click('#add-exercise');
  await page.waitForSelector('.btn.add');
  await page.fill('input.search', 'plank');
  await page.waitForTimeout(300);
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('#timed-clock');
  check(await page.locator('.strip .chip').count() === 7, 'Added exercise appears in the workout');
  check(await page.evaluate(() => KD.workout.current.cursor === KD.workout.current.items.length - 1), 'Added exercise becomes the current one');
  check(await page.locator('input[name="duration-min"]').count() === 1 && await page.locator('input[name="reps"]').count() === 0, 'Plank is logged by time, not reps');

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
  await menu(page, 'dashboard');
  await page.click('#open-progress');
  await page.waitForSelector('a.card.tap[href^="#history/"]');
  check(await page.locator('a.card.tap[href^="#history/"]').count() === 1, 'Progress lists the workout');
  check(await page.locator('.day.done').count() >= 1, 'Progress marks today as a workout day');
  await shot('7-progress');
  check(await page.evaluate(() => KD.workout.current) === null, 'No workout left in progress');
  check(await page.locator('#tabs a[data-view="settings"]').count() === 0 && await page.locator('#tabs a[data-view="friends"]').count() === 1, 'Tabs have Friends; Settings is not a tab');
  await menu(page, 'profile');
  await page.click('#settings-link');
  await page.waitForSelector('.seg button[data-value="lb"]');
  await page.click('.seg button[data-value="lb"]');
  await page.evaluate(() => { location.hash = '#history'; });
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

async function dbClosed(browser, base) {
  console.log('\nDatabase connection closed by the browser');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  // iPhone closes the connection when the app sits in the background (say,
  // while the person copies a sign-in code from Mail). Do the same here.
  const r = await page.evaluate(async () => {
    const before = (await KD.db.all('outbox')).length;
    (await KD.db.open()).close();
    const read = await KD.db.all('sessions').then(() => 'ok', (e) => e.message);
    (await KD.db.open()).close();
    await KD.db.put('weigh_ins', { id: 'w-closed', kg: 80, at: new Date().toISOString() });
    const row = await KD.db.get('weigh_ins', 'w-closed');
    const queued = (await KD.db.all('outbox')).filter((e) => e.row_id === 'w-closed').length;
    (await KD.db.open()).close();
    return { read, row: !!row, queued, before };
  });
  check(r.read === 'ok', 'A read after the connection closed reopens and works (' + r.read + ')');
  check(r.row && r.queued === 1, 'A write after the connection closed lands once, queued once for sync (' + r.queued + ')');
  await page.evaluate(() => { location.hash = '#history'; });
  await page.waitForTimeout(800);
  const text = await page.locator('#main').innerText();
  check(!/Something went wrong/.test(text), 'A screen drawn after the connection closed shows, not "Something went wrong"');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function updates(browser, base) {
  console.log('\nUpdates');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  await ctx.route(/supabase\.co/, (r) => r.abort());
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  // Pretend a newer version is out while the files stay old (a stale cache).
  await ctx.route(/version\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"9.9.9"}' }));
  const page = await ctx.newPage();
  let loads = 0;
  page.on('load', () => { loads++; });
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  await page.waitForTimeout(20000);
  check(loads >= 2 && loads <= 2, 'A stale version reloads exactly once, never loops (' + loads + ' page loads)');
  await page.evaluate(async () => {
    const t = await KD.plans.find('starter-bodyweight');
    await KD.plans.start(t);
    sessionStorage.clear();
    await KD.update.check(false);
  });
  await page.waitForSelector('#update-banner', { timeout: 15000 }).catch(() => {});
  check(await page.locator('#update-banner').count() === 1, 'During a workout an update shows a banner instead of reloading');
  await page.click('#update-banner .btn:not(.primary)');
  await page.evaluate(() => KD.update.check(false));
  check(await page.locator('#update-banner').count() === 0, 'Later dismisses the banner and it does not come back');
  await ctx.close();
}

async function accounts(browser, base) {
  console.log('\nAccounts and sync (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  async function device(serverState, maxRows) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    // A tiny server row limit proves every read pages to the end.
    if (maxRows) await ctx.addInitScript((n) => { window.KDFakeMaxRows = n; }, maxRows);
    if (serverState) await ctx.addInitScript((s) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', s); }, serverState);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  const serverCount = (page, table) => page.evaluate((t) => JSON.parse(localStorage.getItem('fake-server')).tables[t].length, table);

  // Device A: work offline first, then sign in.
  const A = await device();
  let page = A.page;
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  check(await page.locator('#signin-card').count() === 1, 'Today offers sign-in when signed out');
  // Settings saved by a version before 0.13 (device only) move into the synced row.
  await page.evaluate(() => KD.db.setSetting('prefs', { units: 'lb', restSeconds: 120,
    share: { workouts: false, streak: true, perWeek: true, lifts: true, activity: true, height: false, weight: false, age: true },
    varies: { 'free-exercise-db:Smith_Machine_Bench_Press': false }, tracked: { 'free-exercise-db:Barbell_Curl': true } }));
  await page.reload();
  await page.waitForSelector('.starter');
  const moved = await page.evaluate(async () => ({ row: await KD.db.get('user_settings', 'me'), units: KD.prefs.get('units'),
    age: KD.prefs.get('share').age, streak: KD.prefs.get('share').streak, pending: await KD.sync.pending(),
    curl: KD.prefs.get('tracked')['free-exercise-db:Barbell_Curl'] }));
  check(moved.row && moved.row.prefs.units === 'lb' && moved.row.share.workouts === false && moved.row.stamps.units, 'Old device-only settings move into the synced settings row');
  check(moved.units === 'lb' && moved.age === true && moved.streak === true && moved.curl === true, 'Moved settings read back the same');
  check(moved.pending === 1, 'Moved settings are queued to upload');
  await page.reload();
  await page.waitForSelector('.starter');
  check(await page.evaluate(() => KD.sync.pending()) === 1, 'Settings move only once');
  await page.evaluate(async () => {
    const t = await KD.plans.create({ name: 'Push day', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 2, reps: 12 }] });
    await KD.plans.start(t);
    const it = KD.workout.current.items[0];
    await KD.workout.logSet(it, { reps: 12 }, 0);
    await KD.workout.logSet(it, { reps: 10 }, 1);
    await KD.workout.finish({ effort: 6 });
    await KD.athlete.save({ sex: 'male', goal: 'muscle', experience: 'beginner', days_per_week: 3, session_minutes: 45,
      equipment: KD.config.training.places[0].equipment, limits: [], weight_kg: 80, birth_year: 1990 });
    const info = KD.athlete.info(await KD.athlete.get());
    const prog = await KD.programs.create(info, await KD.programs.preview(info));
    const w = await KD.programs.workout(prog, 0, 0);
    await KD.plans.start(w);
    await KD.workout.logSet(KD.workout.current.items[0], { reps: 10, weight: 40, rir: 2 }, 0);
    await KD.workout.finish({});
  });
  await page.goto(base + '/#account');
  await page.waitForSelector('#send-code');
  await page.fill('input[name="email"]', 'not-an-email');
  await page.click('#send-code');
  check(/valid email/.test(await page.textContent('.error')), 'Rejects a bad email');
  await page.fill('input[name="email"]', 'test.user.a@example.com');
  await page.click('#send-code');
  await page.waitForSelector('#verify-code');
  await page.fill('[name="code"]', '000000');
  await page.click('#verify-code');
  await page.waitForSelector('.error:not([hidden])');
  check(/did not work/i.test(await page.textContent('.error')), 'Wrong code shows an error');
  await page.fill('[name="code"]', '123456');
  await page.click('#verify-code');
  await page.waitForSelector('#join');
  check(await page.evaluate(() => KD.sync.enabled()) === false, 'Signed in without an invite is not a member (no sync)');
  await page.fill('input[name="invite"]', 'WRONG');
  await page.fill('input[name="display-name"]', 'Test User A');
  await page.check('#agree-terms'); await page.click('#join');
  await page.waitForSelector('.error:not([hidden])');
  check(/not valid/.test(await page.textContent('.error')), 'Bad invite code is refused');
  await page.fill('input[name="invite"]', 'TEST-INVITE');
  await page.check('#agree-terms'); await page.click('#join');
  // Welcome to Kindred: shown once after joining, card by card.
  await page.waitForSelector('#intro .intro-slide.on');
  const cards = await page.evaluate(() => KD.config.intro.slides.length);
  check(/#welcome\?/.test(page.url()) && await page.locator('.intro-slide').count() === cards, 'Joining opens the Welcome to Kindred intro (' + cards + ' cards)');
  check(!(await page.isVisible('#tabs')), 'The intro is full screen (no tabs)');
  check(/Lift each other\./.test(await page.textContent('.intro-slide.on')), 'The first card says Lift each other.');
  if (process.argv.includes('--shots')) await page.screenshot({ path: path.join(root, 'screenshots', 'intro-1.png') });
  // Swipe (scroll the track) to the second card.
  await page.evaluate(() => { const t = document.querySelector('.intro-track'); t.scrollTo({ left: t.clientWidth, behavior: 'auto' }); });
  await page.waitForFunction(() => document.querySelector('.intro-slide.on').dataset.id === KD.config.intro.slides[1].id);
  check(true, 'Swiping moves to the next card');
  for (let i = 2; i < cards; i++) {
    await page.click('#intro-next');
    await page.waitForFunction((n) => document.querySelector('.intro-slide.on').dataset.id === KD.config.intro.slides[n].id, i);
    await page.waitForTimeout(1300);
    if (process.argv.includes('--shots')) await page.screenshot({ path: path.join(root, 'screenshots', 'intro-' + (i + 1) + '.png') });
  }
  check((await page.textContent('#intro-next')) === await page.evaluate(() => KD.config.intro.done) && !(await page.isVisible('#intro-skip')), 'The last card says Let\'s go, with no Skip');
  await page.click('#intro-next');
  await page.waitForSelector('#save-profile');
  check(await page.waitForFunction(() => KD.prefs.get('introSeen') === KD.config.intro.version, null, { timeout: 4000 }).then(() => true, () => false), 'Finishing the intro records it as seen (synced setting)');
  check(/welcome=1/.test(page.url()) && /next=setup/.test(page.url()) === false, 'Joining opens profile setup (setup answers already done, so no setup step after)');
  check(!/test\.user\.a@example\.com/.test(await page.textContent('body')), 'Profile setup never shows the email');
  await page.fill('input[name="handle"]', 'Test User!');
  check((await page.inputValue('input[name="handle"]')) === 'testuser', 'Handle keeps only lowercase letters, numbers and _');
  await page.fill('textarea[name="bio"]', 'Lifting most mornings');
  await page.click('.seg button[data-value="private"]');
  await page.setInputFiles('input[type="file"]', { name: 'me.png', mimeType: 'image/png', buffer: PIXEL });
  await page.waitForFunction(() => KD.cloud.state.profile.avatar_path, null, { timeout: 5000 }).catch(() => {});
  check(/^[0-9a-f-]+\/avatar-\d+\.jpg$/.test(await page.evaluate(() => KD.cloud.state.profile.avatar_path) || ''), 'Photo uploads into the member\'s own folder');
  await page.waitForSelector('#save-profile');
  check((await page.inputValue('input[name="handle"]')) === 'testuser', 'Unsaved edits survive the photo upload');
  await page.click('#save-profile');
  await page.waitForURL(/#today/, { timeout: 4000 }).catch(() => {});
  const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.profiles[0]);
  check(prof.handle === 'testuser' && prof.bio === 'Lifting most mornings' && prof.visibility === 'private', 'Profile name, handle, bio and visibility saved');
  check(!('email' in prof), 'The profile row holds no email');
  await page.goto(base + '/#account');
  await page.waitForSelector('#sync-now');
  check((await page.textContent('#email-masked')) === 't\u2022\u2022\u2022@example.com', 'Account shows the email masked, to its owner only');
  check(!/test\.user\.a@example\.com/.test(await page.textContent('body')), 'Full email never appears on screen');
  await page.waitForFunction(() => /Backed up/.test(document.querySelector('#sync-status').textContent), null, { timeout: 8000 }).catch(() => {});
  check(/Backed up/.test(await page.textContent('#sync-status')), 'Joining backs up right away');
  check(await serverCount(page, 'sessions') === 2, 'Workouts uploaded');
  check(await serverCount(page, 'session_sets') === 3, 'All sets uploaded');
  check(await serverCount(page, 'workout_templates') === 1, 'Plan uploaded');
  check(await serverCount(page, 'athlete_profiles') === 1, 'Setup answers uploaded');
  check(await serverCount(page, 'programs') === 1, 'Program uploaded');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-server')).tables.user_settings.length === 1, null, { timeout: 8000 }).catch(() => {});
  const srvSet = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.user_settings[0] || {});
  check(srvSet.user_id && !('id' in srvSet) && srvSet.prefs && srvSet.prefs.units === 'lb' && srvSet.prefs.restSeconds === 120, 'Settings uploaded, keyed by the account');
  check(srvSet.share && srvSet.share.workouts === false && srvSet.share.age === true && srvSet.prefs.tracked['free-exercise-db:Barbell_Curl'] === true &&
    srvSet.prefs.varies['free-exercise-db:Smith_Machine_Bench_Press'] === false, 'Share switches, Dashboard lifts and machine settings uploaded');
  const srvAth = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.athlete_profiles[0]);
  check(srvAth.user_id && !('id' in srvAth) && srvAth.goal === 'muscle', 'Setup answers are keyed by the account on the server');
  const progSess = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.sessions.filter((x) => x.program_id).length);
  check(progSess === 1, 'Program workout uploads with its program link');
  const rirSet = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.session_sets.filter((x) => x.rir === 2).length);
  check(rirSet === 1, 'Set rating (reps in reserve) uploads');
  // Opening the program can save its calendar, which queues one more upload a few seconds later.
  await page.waitForFunction(() => KD.sync.pending() === 0, null, { timeout: 8000 }).catch(() => {});
  check(await page.evaluate(() => KD.sync.pending()) === 0, 'Outbox is empty after sync');
  const uploaded = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.sessions[0]);
  check(uploaded.user_id && !('cursor' in uploaded) && !('rest_until' in uploaded), 'Upload sets user_id and leaves device-only fields home');
  await page.screenshot({ path: path.join(root, 'screenshots', 'account.png') }).catch(() => {});

  // A change made while the server is unreachable waits in the outbox.
  await page.evaluate(() => { window.KDFakeFail = true; });
  await page.evaluate(async () => { const t = (await KD.plans.list())[0]; t.name = 'Push day v2'; await KD.plans.save(t); await KD.sync.run(); });
  check(await page.evaluate(() => KD.sync.pending()) > 0, 'Failed sync keeps the change queued');
  check(/Network/.test(await page.textContent('#sync-status')), 'Sync error is shown');
  await page.evaluate(() => { window.KDFakeFail = false; return KD.sync.run(); });
  check(await page.evaluate(() => KD.sync.pending()) === 0, 'Queued change goes up once the server is back');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.workout_templates[0].name) === 'Push day v2', 'Server has the edited plan');
  // Deletes reach the server too.
  await page.evaluate(async () => { const t = await KD.plans.create({ name: 'Temp' }); await KD.sync.run(); await KD.plans.remove(t.id); await KD.sync.run(); });
  check(await serverCount(page, 'workout_templates') === 1, 'Deleted plan is removed on the server');
  const serverState = await page.evaluate(() => localStorage.getItem('fake-server'));
  await A.ctx.close();

  // Device B: fresh install (the new app), same account, everything comes back.
  // Its server returns one row a request, so every read has to page.
  const B = await device(serverState, 1);
  page = B.page;
  await page.goto(base + '/#account');
  await page.waitForSelector('#send-code');
  // Changed here before signing in: kept, and the rest still comes back.
  await page.evaluate(() => KD.prefs.set('sound', false));
  await page.fill('input[name="email"]', 'test.user.a@example.com');
  await page.click('#send-code');
  await page.waitForSelector('#verify-code');
  await page.fill('[name="code"]', 'https://example.supabase.co/auth/v1/verify?token=usedhash&type=signup&redirect_to=https://example.com/');
  await page.click('#verify-code');
  await page.waitForSelector('.error:not([hidden])');
  check(/already used/.test(await page.textContent('.error')), 'A used link explains to paste without opening');
  await page.fill('[name="code"]', 'Confirm your mail <https://example.supabase.co/auth/v1/verify?token=fakehash&type=signup&redirect_to=https://example.com/kindred/>');
  await page.click('#verify-code');
  await page.waitForSelector('#sync-now');
  check(true, 'Pasting the email link signs in');
  await page.waitForFunction(() => KD.sync.state.lastSync, null, { timeout: 8000 }).catch(() => {});
  // A plan made on the other device appears on Today without leaving the screen.
  await page.evaluate(() => { location.hash = '#today'; });
  await page.waitForSelector('.plancard');
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fake-server'));
    s.tables.workout_templates.push({ id: '22222222-2222-4222-8222-222222222222', owner_id: s.tables.profiles[0].id, name: 'Made on Mac',
      items: [], equipment: [], est_minutes: 0, origin: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    localStorage.setItem('fake-server', JSON.stringify(s));
    return KD.sync.run();
  });
  await page.waitForFunction(() => /Made on Mac/.test(document.getElementById('main').textContent), null, { timeout: 4000 }).catch(() => {});
  check(/Made on Mac/.test(await page.textContent('#main')), 'Plan from another device shows on Today without navigating');
  await page.goto(base + '/#history');
  await page.waitForSelector('a.card.tap[href^="#history/"]', { timeout: 5000 }).catch(() => {});
  check(await page.locator('a.card.tap[href^="#history/"]').count() === 2, 'New device restores workout history');
  check(await page.evaluate(async () => { const a = await KD.athlete.get(); return a && a.goal === 'muscle' && a.id === 'me'; }), 'New device restores setup answers');
  check(await page.evaluate(async () => !!(await KD.programs.active())), 'New device restores the program');
  check(await page.evaluate(async () => (await KD.plans.list()).map((p) => p.name).sort().join()) === 'Made on Mac,Push day v2', 'New device restores plans');
  check(await page.evaluate(() => KD.sync.pending()) === 0, 'Restored rows are not re-queued');
  const restored = await page.evaluate(() => ({ units: KD.prefs.get('units'), rest: KD.prefs.get('restSeconds'), sound: KD.prefs.get('sound'),
    share: KD.prefs.get('share'), curl: KD.library.tracked('free-exercise-db:Barbell_Curl'), smith: KD.library.varies('free-exercise-db:Smith_Machine_Bench_Press') }));
  check(restored.units === 'lb' && restored.rest === 120 && restored.curl === true && restored.smith === false, 'New device restores settings, Dashboard lifts and machine settings');
  check(restored.share.workouts === false && restored.share.age === true && restored.share.height === false, 'New device restores the share switches');
  check(restored.sound === false && await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.user_settings[0].prefs.sound) === false,
    'A setting changed before signing in is kept and merged, not replacing the account\'s settings');
  // A newer change on another device wins key by key; an older one does not.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fake-server'));
    const r = s.tables.user_settings[0];
    r.prefs.units = 'kg'; r.stamps.units = new Date(Date.now() + 1000).toISOString();
    r.prefs.restSeconds = 60; r.stamps.restSeconds = '2000-01-01T00:00:00.000Z';
    localStorage.setItem('fake-server', JSON.stringify(s));
    return KD.sync.run();
  });
  check(await page.evaluate(() => KD.prefs.get('units') === 'kg' && KD.prefs.get('restSeconds') === 120), 'Settings merge per key: newer change wins');
  check(await page.evaluate(() => KD.sync.pending()) === 0, 'Merged settings are not re-queued');
  // A plan deleted on another device goes away here on the next sync; a plan
  // made here and not yet uploaded stays.
  await page.evaluate(async () => {
    window.KDFakeFail = true;
    await KD.plans.create({ name: 'Made offline' });
    const s = JSON.parse(localStorage.getItem('fake-server'));
    s.tables.workout_templates = s.tables.workout_templates.filter((t) => t.name !== 'Made on Mac');
    localStorage.setItem('fake-server', JSON.stringify(s));
  });
  await page.evaluate(async () => { const r = await KD.sync.run(); window.KDFakeFail = false; return r; });
  check(await page.evaluate(async () => (await KD.plans.list()).some((p) => p.name === 'Made on Mac')), 'A failed sync removes nothing');
  await page.evaluate(() => KD.sync.run());
  const names = await page.evaluate(async () => (await KD.plans.list()).map((p) => p.name).sort().join());
  check(names === 'Made offline,Push day v2', 'A plan deleted on another device is removed here, new local plans stay (' + names + ')');
  check(await page.evaluate(() => KD.sync.state.lastRemoved) === 1 && await page.evaluate(() => KD.sync.pending()) === 0, 'The removal is counted and not sent back');
  await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem('fake-server'));
    const gone = s.tables.sessions[0].id;
    s.tables.sessions = s.tables.sessions.filter((x) => x.id !== gone);
    s.tables.session_sets = s.tables.session_sets.filter((x) => x.session_id !== gone);
    localStorage.setItem('fake-server', JSON.stringify(s));
    window.KDGone = gone;
    await KD.sync.run();
  });
  check(await page.evaluate(async () => (await KD.workout.history()).length === 1 && !(await KD.db.all('session_sets')).some((x) => x.session_id === window.KDGone)), 'A workout deleted on another device is removed here with its sets');
  // Signing out backs up first, then clears this phone.
  // The intro was recorded on the account, and replays from Settings.
  await page.evaluate(() => KD.sync.run());
  const us = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.user_settings || []);
  check(us.some((r) => r.prefs && r.prefs.introSeen === 1), 'Seeing the intro syncs to the account, so another phone does not show it again');
  await page.goto(base + '/#settings');
  await page.waitForSelector('#intro-link');
  await page.click('#intro-link');
  await page.waitForSelector('#intro .intro-slide.on');
  check(true, 'Settings replays the Welcome to Kindred intro');
  await page.click('#intro-skip');
  await page.waitForSelector('#intro-link');
  check(!/welcome/.test(page.url()), 'Skipping a replay goes back to Settings');
  await page.goto(base + '/#account');
  await page.waitForSelector('#sign-out');
  await page.click('#sign-out');
  await page.click('.sheet-btn[data-action="sign-out"]');
  await page.waitForSelector('#signed-out');
  check(/backed up to your account/.test(await page.textContent('#signed-out')), 'Signing out says the workouts are backed up');
  check(await page.evaluate(async () => (await KD.workout.history()).length + (await KD.plans.list()).length) === 0, 'Signing out clears workouts and plans from the phone');
  check(await page.evaluate(() => KD.cloud.state.user) === null && await page.locator('#send-code').count() === 1, 'Signed out');
  const afterOut = await page.evaluate(() => localStorage.getItem('fake-server'));
  await B.ctx.close();

  await accountSwitch(afterOut);

  // The real supabase-js loads.
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const p2 = await ctx.newPage();
  await p2.goto(base + '/#settings');
  await p2.waitForSelector('#account-link');
  check(await p2.evaluate(() => typeof window.supabase.createClient === 'function' && KD.cloud.configured()), 'Vendored supabase-js loads and is configured');
  await ctx.close();

  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));

  // Device C: two accounts on one phone never mix; download; delete.
  async function accountSwitch(state) {
    console.log('  Two accounts on one phone, download my data, delete my account');
    const D = await device(state);
    const pg = D.page;
    const fakeSrv = () => pg.evaluate(() => JSON.parse(localStorage.getItem('fake-server')));
    const settled = () => pg.waitForFunction(() => KD.account.mine() && KD.sync.state.lastSync && !KD.sync.state.syncing, null, { timeout: 8000 }).catch(() => {});
    async function signIn(email, invite, name) {
      await pg.goto(base + '/#account');
      await pg.waitForSelector('#send-code');
      await pg.fill('input[name="email"]', email);
      await pg.click('#send-code');
      await pg.waitForSelector('#verify-code');
      await pg.fill('[name="code"]', '123456');
      await pg.click('#verify-code');
      if (invite) {
        await pg.waitForSelector('#join');
        await pg.fill('input[name="invite"]', invite);
        await pg.fill('input[name="display-name"]', name);
        await pg.check('#agree-terms'); await pg.click('#join');
        await skipIntro(pg);
        await pg.waitForSelector('#save-profile');
      } else await pg.waitForSelector('#sync-now');
      await settled();
    }
    async function signOut() {
      await pg.goto(base + '/#account');
      await pg.waitForSelector('#sign-out');
      await pg.click('#sign-out');
      await pg.click('.sheet-btn[data-action="sign-out"]');
      await pg.waitForSelector('#signed-out');
    }
    // Swap the signed-in account without signing out (like a session that changed under the app).
    async function become(id, email) {
      await pg.evaluate((s) => localStorage.setItem('fake-session', s), JSON.stringify({ user: { id, email }, access_token: 'fake' }));
      await pg.reload();
      await pg.waitForFunction((u) => KD.cloud.state.user && KD.cloud.state.user.id === u, id, { timeout: 8000 });
      await settled();
    }
    const localNames = () => pg.evaluate(async () => (await KD.plans.list()).map((p) => p.name).sort().join());

    await signIn('test.user.a@example.com');
    const aId = await pg.evaluate(() => KD.cloud.state.user.id);
    check(await pg.evaluate(async () => (await KD.workout.history()).length) === 1, 'Signing back in brings the workouts back');
    await pg.evaluate(async () => { window.KDFakeFail = true; await KD.plans.create({ name: 'A offline' }); });
    await signOut();
    check(/1 change had not backed up/.test(await pg.textContent('#signed-out')), 'Signing out offline says what has not backed up');
    check(await pg.evaluate(async () => (await KD.plans.list()).length + (await KD.sync.pending())) === 0, 'The unsynced change is put aside, not left in the phone\'s data');

    await signIn('test.user.b@example.com', 'TEST-ADMIN', 'Test User B');
    const bId = await pg.evaluate(() => KD.cloud.state.user.id);
    check(await pg.evaluate(async () => (await KD.workout.history()).length) === 0 && await localNames() === '', 'A second account starts with none of the first account\'s data');
    await pg.evaluate(async () => {
      const t = await KD.plans.create({ name: 'B plan', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 1, reps: 10 }] });
      await KD.plans.start(t);
      await KD.workout.logSet(KD.workout.current.items[0], { reps: 10 }, 0);
      await KD.workout.finish({});
      await KD.sync.run();
      window.KDFakeFail = true;
      await KD.plans.create({ name: 'B offline' });
    });
    let srv = await fakeSrv();
    check(srv.tables.sessions.filter((s) => s.user_id === bId).length === 1 && srv.tables.sessions.filter((s) => s.user_id === aId).length === 1, 'Each account\'s workouts upload under that account');

    // The phone switches to A without a sign-out: B's data leaves, A's comes back with its put-aside change.
    await become(aId, 'test.user.a@example.com');
    check(await localNames() === 'A offline,Made offline,Push day v2', 'Switching accounts shows only that account\'s plans, with its put-aside change back (' + await localNames() + ')');
    check(await pg.evaluate(async () => (await KD.workout.history()).length) === 1, 'Switching accounts shows only that account\'s workouts');
    srv = await fakeSrv();
    check(srv.tables.workout_templates.some((t) => t.name === 'A offline' && t.owner_id === aId), 'The put-aside change uploads to its own account');
    check(!srv.tables.workout_templates.some((t) => t.name === 'B offline'), 'The other account\'s unsynced change is never uploaded to this account');
    await become(bId, 'test.user.b@example.com');
    srv = await fakeSrv();
    check(srv.tables.workout_templates.some((t) => t.name === 'B offline' && t.owner_id === bId) && await localNames() === 'B offline,B plan', 'Switching back restores and uploads the other account\'s change');

    // Download my data: everything the server holds for B, with the photo.
    await pg.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = c.height = 4;
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
      await KD.cloud.uploadAvatar(blob);
    });
    await pg.goto(base + '/#account');
    await pg.waitForSelector('#download-data');
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 8000 }), pg.click('#download-data')]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    const data = JSON.parse(text);
    check(/^kindred-my-data-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), 'Download my data saves a dated file');
    check(data.kind === 'account-data' && data.counts.sessions === 1 && data.counts.session_sets === 1 && data.counts.workout_templates === 2 &&
      data.counts.profiles === 1 && 'user_settings' in data.counts, 'The file holds the account\'s profile, settings, plans, workouts and sets');
    check(Object.keys(data.notRead).length === 0 && data.notBackedUp === 0, 'Nothing was left out of the file');
    check(data.tables.sessions.every((s) => s.user_id === bId) && !text.includes(aId), 'The file holds only this account\'s rows');
    check(data.photo && /^data:image\//.test(data.photo.dataUrl), 'The file includes the profile photo');
    check(!text.includes('test.user.b@example.com') && data.account.email === 't\u2022\u2022\u2022@example.com', 'The file shows the email masked only');

    // Delete my account. Before 007 has run, the app says the database needs an update.
    await pg.evaluate(() => { window.KDFakeNoDelete = true; });
    await pg.click('#delete-account');
    await pg.click('.sheet-btn[data-action="delete"]');
    await pg.click('.sheet-btn[data-action="confirm"]');
    await pg.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /database update/.test(t.textContent)), null, { timeout: 5000 }).catch(() => {});
    check([...await pg.$$eval('.toast', (ts) => ts.map((t) => t.textContent))].some((t) => /database update/.test(t)), 'Delete before the SQL update explains what is needed');
    check(await pg.evaluate(() => !!KD.cloud.state.user) && (await fakeSrv()).tables.sessions.some((s) => s.user_id === bId), 'A refused delete keeps the account');
    await pg.evaluate(() => { window.KDFakeNoDelete = false; });
    await pg.click('#delete-account');
    await pg.click('.sheet-btn[data-action="delete"]');
    await pg.click('.sheet-btn[data-action="confirm"]');
    await pg.waitForSelector('#deleted', { timeout: 8000 });
    srv = await fakeSrv();
    const left = Object.keys(srv.tables).filter((t) => srv.tables[t].some((r) => [r.id, r.user_id, r.owner_id, r.created_by, r.used_by].includes(bId)));
    check(left.length === 0, 'Deleting removes every row of the account from the server' + (left.length ? ' (left: ' + left.join() + ')' : ''));
    check(!Object.keys(await pg.evaluate(() => JSON.parse(localStorage.getItem('fake-files') || '{}'))).some((k) => k.includes(bId)), 'Deleting removes the account\'s photos');
    check(srv.tables.sessions.filter((s) => s.user_id === aId).length === 1 && srv.tables.profiles.some((p) => p.id === aId), 'Other accounts are untouched');
    check(await pg.evaluate(async () => !KD.cloud.state.user && (await KD.workout.history()).length === 0 && (await KD.plans.list()).length === 0 && (await KD.sync.pending()) === 0),
      'After deleting, the phone is signed out and empty');
    await D.ctx.close();
  }
}


async function invites(browser, base) {
  console.log('\nInvites (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  async function device(serverState, opts) {
    opts = opts || {};
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true }, opts.userAgent ? { userAgent: opts.userAgent } : {}));
    if (opts.standalone) await ctx.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => /display-mode: standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q); });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    if (serverState) await ctx.addInitScript((s) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', s); }, serverState);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  async function signIn(page, email) {
    await page.waitForSelector('#send-code');
    await page.fill('input[name="email"]', email);
    await page.click('#send-code');
    await page.waitForSelector('#verify-code');
    await page.fill('[name="code"]', '123456');
    await page.click('#verify-code');
    await page.waitForSelector('#join');
  }

  // The owner joins as admin and makes an invite.
  const A = await device();
  let page = A.page;
  await page.goto(base + '/#account');
  await signIn(page, 'owner@example.com');
  await page.fill('input[name="invite"]', 'TEST-ADMIN');
  await page.fill('input[name="display-name"]', 'Owner');
  await page.check('#agree-terms'); await page.click('#join');
  await skipIntro(page);
  await page.waitForSelector('#save-profile');
  await page.goto(base + '/#account');
  await page.waitForSelector('#invites-link');
  check(true, 'Admins see Invite friends on Account');
  await page.click('#invites-link');
  await page.waitForSelector('#send-invite');
  await page.evaluate(() => { window.__sms = ''; KD.views.invites.open = (u) => { window.__sms = u; }; });
  // Send by text: number, level, Send opens Messages with the invite filled in.
  await page.click('#send-invite');
  check(/mobile number/.test(await page.textContent('.error')), 'Send asks for a number first');
  await page.fill('#invite-phone', '+1 (555) 010-2030');
  await page.fill('input[name="invite-note"]', 'Test User B');
  await page.click('#send-invite');
  await page.waitForFunction(() => window.__sms);
  const sms = await page.evaluate(() => window.__sms);
  check(sms.indexOf('sms:+15550102030?&body=') === 0, 'Send opens Messages to the number typed (' + sms.slice(0, 22) + ')');
  const body = decodeURIComponent(sms.slice(sms.indexOf('body=') + 5));
  await page.waitForSelector('.invite.waiting');
  const code = await page.locator('.invite .code').first().textContent();
  check(/^kindred-[a-z0-9]{8}$/.test(code), 'Invite code is made (' + code + ')');
  check(body.includes('#join?invite=' + code) && body.includes(code), 'The text holds the join link and the code');
  check(/Chrome/.test(body) && /Add to Home Screen/.test(body) && /code:\nkindred-[a-z0-9]{8}\n\n1\. /.test(body) && /\n\n2\. /.test(body) && /\n\n3\. [^\n]+\n\nhttp/.test(body), 'The text has three short steps (Chrome, home screen, sign in), the code on its own line, blank lines between');
  check(body.length < 400 && !/—/.test(body), 'The text is short, with no em dashes (' + body.length + ' characters)');
  check(await page.locator('#open-messages').count() === 1, 'An Open Messages button is there if Messages did not open');
  check(/Test User B/.test(await page.textContent('#invite-list')) && /Sent, not joined yet/.test(await page.textContent('#invite-list')), 'Invite shows who it is for, sent');
  await page.evaluate(() => { navigator.share = undefined; window.__copied = ''; navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await page.locator('.invite.waiting .share').first().click();
  await page.waitForFunction(() => window.__copied);
  const copied = await page.evaluate(() => window.__copied);
  check(copied === body, 'Share sends the same text');
  await page.screenshot({ path: path.join(root, 'screenshots', 'invites.png') }).catch(() => {});
  const serverState = await page.evaluate(() => localStorage.getItem('fake-server'));
  const link = copied.slice(copied.indexOf('http'));
  await A.ctx.close();

  // A friend taps the link on an iPhone, in Chrome: the landing page.
  const CRIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
  const B0 = await device(serverState, { userAgent: CRIOS });
  page = B0.page;
  await page.goto(link.replace(/^https?:\/\/[^/]+/, base));
  await page.waitForSelector('#join-head');
  await page.waitForFunction(() => /Owner invited you/.test(document.querySelector('#join-head').textContent));
  check(true, 'Landing page says who sent the invite');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('tabs')).display) === 'none', 'Landing page is full screen (no tabs)');
  const steps = await page.textContent('.join-steps');
  check(/top right, next to the address bar/.test(steps) && /Add to Home Screen/.test(steps), 'iPhone Chrome gets Chrome steps');
  check((await page.textContent('#join-code')).trim() === code, 'Landing page shows the invite code to copy');
  check(/paste this in once/.test(steps) && /spam/.test(steps), 'iPhone steps explain pasting the code once, and checking spam');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'join-iphone-chrome.png'), fullPage: true });
  await page.evaluate(() => { window.__copied = ''; navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await page.click('#copy-code');
  check(await page.evaluate(() => window.__copied) === code, 'Copy puts the invite code on the clipboard');
  await B0.ctx.close();

  // Safari and Android get their own steps; a used-up invite says so.
  const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const B1 = await device(serverState, { userAgent: SAFARI });
  await B1.page.goto(link.replace(/^https?:\/\/[^/]+/, base));
  await B1.page.waitForSelector('#join-head');
  check(/Prefer Chrome/.test(await B1.page.textContent('.join-steps')), 'iPhone Safari offers to copy the link into Chrome');
  await B1.ctx.close();
  const DROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const B2a = await device(serverState, { userAgent: DROID });
  await B2a.page.goto(link.replace(/^https?:\/\/[^/]+/, base));
  await B2a.page.waitForSelector('#join-head');
  check(/Add to Home screen/.test(await B2a.page.textContent('.join-steps')) && /fills itself in/.test(await B2a.page.textContent('.join-steps')), 'Android Chrome gets the menu steps');
  if (SHOTS) await B2a.page.screenshot({ path: path.join(root, 'screenshots', 'join-android.png'), fullPage: true });
  await B2a.ctx.close();

  // The home screen app on iPhone starts with empty storage: it opens on
  // sign in, and the invite text pastes in as just the code.
  const B = await device(serverState, { userAgent: CRIOS, standalone: true });
  page = B.page;
  await page.goto(base + '/#today');
  await page.waitForSelector('#send-code');
  check(await page.evaluate(() => location.hash) === '#account', 'First open of the installed app goes to sign in');
  check(/We email you a code/.test(await page.textContent('main')), 'Sign in says a code is emailed, not a link');
  await page.fill('input[name="email"]', 'friend@example.com');
  await page.click('#send-code');
  await page.waitForSelector('#verify-code');
  check(/spam/.test(await page.textContent('#spam-hint')) && await page.locator('#resend-code').count() === 1, 'Code step mentions spam and can send a new code');
  check(!/Copy|paste the link/i.test(await page.textContent('main')), 'Code step no longer asks to copy a link');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'signin-code.png') });
  await page.fill('[name="code"]', '123456');
  await page.click('#verify-code');
  await page.waitForSelector('#join');
  check((await page.inputValue('input[name="invite"]')) === '', 'Home screen app does not have the code from the browser (iPhone)');
  await page.evaluate((t) => { navigator.clipboard.readText = () => Promise.resolve(t); }, body);
  await page.click('#paste-invite');
  check((await page.inputValue('input[name="invite"]')) === code, 'Paste takes the code out of the whole invite text');
  await page.fill('input[name="invite"]', 'Hey ' + link);
  await page.dispatchEvent('input[name="invite"]', 'input');
  check((await page.inputValue('input[name="invite"]')) === code, 'Pasting the link keeps just the code');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'join-form.png') });
  await page.fill('input[name="display-name"]', 'Test User B');
  await page.check('#agree-terms'); await page.click('#join');
  await skipIntro(page);
  await page.waitForSelector('#save-profile');
  check(await page.evaluate(() => KD.cloud.isMember() && !KD.cloud.isAdmin()), 'Friend joins as a member, not an admin');
  check(await page.evaluate(() => localStorage.getItem('kindred-invite')) === null, 'Used invite code is forgotten');
  await page.goto(base + '/#account');
  await page.waitForSelector('#sync-now');
  check(await page.locator('#invites-link').count() === 0, 'Members do not see Invite friends');
  await page.goto(base + '/#members');
  await page.waitForSelector('main .sub');
  check(/Only the admin/.test(await page.textContent('main')) && await page.locator('.member').count() === 0, 'Members list is admin only');
  check(/Only the admin can see members/.test(await page.evaluate(() => KD.cloud.client().rpc('admin_members', {}).then((r) => r.error && r.error.message))), 'The server refuses the Members list to non-admins');
  await page.evaluate(() => KD.usage.track('screen', { screen: 'today' }));
  await page.evaluate(() => KD.sync.run());
  const used = await page.evaluate(() => localStorage.getItem('fake-server'));
  await B.ctx.close();

  // The link in a browser that already holds the code (Android, or the old
  // link): sign in and the code is filled in.
  const D = await device(used);
  await D.page.goto(base + '/#account?invite=' + code);
  await D.page.waitForSelector('#invited');
  check(true, 'Old invite links still open sign in with the code kept');
  await D.page.goto(base + '/#join?invite=' + code);
  await D.page.waitForSelector('#join-status:not([hidden])');
  check(/already used/.test(await D.page.textContent('#join-status')), 'A used invite says so on the landing page');
  await D.ctx.close();

  // The owner sees who joined; the code cannot be used twice.
  const A2 = await device(used);
  page = A2.page;
  await page.goto(base + '/#account');
  await signIn(page, 'owner@example.com').catch(() => {});
  await page.goto(base + '/#invites');
  await page.waitForSelector('.invite');
  check(/Joined: Test User B/.test(await page.textContent('#invite-list')), 'Owner sees the friend joined');
  check(await page.locator('.invite .share').count() === 0, 'A used invite cannot be shared again');
  const reuse = await page.evaluate(async (c) => {
    const s = JSON.parse(localStorage.getItem('fake-server'));
    return s.tables.invites.filter((r) => r.code === c)[0].used_by ? 'used' : 'open';
  }, code);
  check(reuse === 'used', 'Invite is marked used on the server');
  // The Members list: who joined, their level and key stats.
  await page.goto(base + '/#members');
  await page.waitForSelector('.member');
  const mtext = await page.textContent('#member-list');
  check(await page.locator('.member').count() === 2 && /Test User B/.test(mtext) && /Owner/.test(mtext), 'Members lists everyone who joined');
  const bCard = page.locator('.member', { hasText: 'Test User B' });
  const bText = await bCard.textContent();
  check(/invited by Owner/.test(bText) && /Member/.test(bText) && /Last active/.test(bText) && /Time in app/.test(bText) && /Workouts/.test(bText), 'A member shows level, who invited them, last active, time in app and workouts');
  check(/Today/.test(bText), 'Last active shows today for the friend (' + bText.replace(/\s+/g, ' ').slice(0, 120) + ')');
  check(/Admin/.test(await page.locator('.member', { hasNotText: 'Test User B' }).textContent()), 'The admin shows as Admin');
  await page.waitForSelector('#members-invites h3');
  check(/Invites not used yet/.test(await page.textContent('#members-invites')), 'Members lists invites not used yet');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'members.png'), fullPage: true });
  await bCard.click();
  await page.waitForFunction(() => /^#insights\//.test(location.hash));
  check(true, 'Tapping a member opens their Insights');
  await page.goto(base + '/#invites');
  await page.waitForSelector('#send-invite');
  // Cancel an unused invite.
  await page.evaluate(() => { navigator.share = undefined; navigator.clipboard.writeText = () => Promise.resolve(); });
  await page.click('#make-invite');
  await page.waitForSelector('.invite.waiting');
  await page.locator('.invite.waiting .link.danger').click();
  await page.locator('.invite.waiting .link.danger').click();
  await page.waitForFunction(() => !document.querySelector('.invite.waiting'));
  check(true, 'Cancelling removes an unused invite');

  // Levels: the admin picks Ambassador for an invite.
  check(await page.locator('#invite-level button').count() === 2, 'Admins pick a level for an invite');
  check(await page.locator('#invite-level button.on').getAttribute('data-level') === 'member', 'Invites are for a Member unless the admin picks');
  await page.fill('input[name="invite-note"]', 'Test User E');
  await page.click('#invite-level [data-level="ambassador"]');
  await page.click('#make-invite');
  await page.waitForSelector('.invite.waiting');
  check(/Ambassador/.test(await page.locator('.invite.waiting').first().textContent()), 'Admin sees the level on an invite');
  const ambCode = await page.locator('.invite.waiting .code').first().textContent();
  check(await page.evaluate((c) => JSON.parse(localStorage.getItem('fake-server')).tables.invites.filter((r) => r.code === c)[0].level, ambCode) === 'ambassador', 'Ambassador invite is saved with its level');
  await page.waitForSelector('#inviters .inviter');
  check(/Owner/.test(await page.textContent('#inviters')), 'Admin sees who can invite');
  const withAmb = await page.evaluate(() => localStorage.getItem('fake-server'));
  await A2.ctx.close();

  // An Ambassador joins: can invite Members, never sees a level.
  const E = await device(withAmb);
  page = E.page;
  await page.goto(base + '/#account?invite=' + ambCode);
  await signIn(page, 'ambassador@example.com');
  await page.fill('input[name="display-name"]', 'Test User E');
  await page.check('#agree-terms'); await page.click('#join');
  await skipIntro(page);
  await page.waitForSelector('#save-profile');
  check(await page.evaluate(() => KD.cloud.canInvite() && !KD.cloud.isAdmin()), 'An Ambassador can invite and is not an admin');
  await page.goto(base + '/#account');
  await page.waitForSelector('#invites-link');
  check(true, 'Ambassadors see Invite friends');
  await page.click('#invites-link');
  await page.waitForSelector('#make-invite');
  check(await page.locator('#invite-level').count() === 0, 'Ambassadors do not pick a level');
  await page.evaluate(() => { navigator.share = undefined; navigator.clipboard.writeText = () => Promise.resolve(); });
  await page.fill('input[name="invite-note"]', 'Test User F');
  await page.click('#make-invite');
  await page.waitForSelector('.invite.waiting');
  check(await page.locator('#invite-list .invite').count() === 1, 'Ambassadors see only their own invites');
  check(!/Ambassador|Member|level/i.test(await page.textContent('main')), 'Ambassadors never see a level');
  check(await page.locator('#inviters').count() === 0, 'Ambassadors do not see who can invite');
  await page.evaluate(() => KD.cloud.createInvite('forced', 'ambassador'));
  const eRows = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('fake-server')); const me = KD.cloud.state.user.id; return s.tables.invites.filter((r) => r.created_by === me).map((r) => r.level); });
  check(eRows.length === 2 && eRows.every((l) => l === 'member'), 'An Ambassador invite is always a Member invite');
  const ambState = await page.evaluate(() => localStorage.getItem('fake-server'));
  await E.ctx.close();

  // The admin changes a member's level on their profile.
  const A3 = await device(ambState);
  page = A3.page;
  await page.goto(base + '/#account');
  await signIn(page, 'owner@example.com').catch(() => {});
  const bId = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.profiles.filter((p) => p.display_name === 'Test User B')[0].id);
  await page.goto(base + '/#person/' + bId);
  await page.waitForSelector('#person-level-pick');
  check(await page.locator('#person-level-pick button.on').getAttribute('data-level') === 'member', 'Members who joined before levels are Members');
  await page.click('#person-level-pick [data-level="ambassador"]');
  await page.waitForFunction((id) => (JSON.parse(localStorage.getItem('fake-server')).tables.member_levels || []).some((l) => l.user_id === id && l.level === 'ambassador'), bId);
  check(true, 'Admin makes a Member an Ambassador');
  await page.screenshot({ path: path.join(root, 'screenshots', 'invite-level.png') }).catch(() => {});
  await A3.ctx.close();

  // A Member sees no level on anyone's profile.
  const B2 = await device(ambState);
  page = B2.page;
  await page.goto(base + '/#account');
  await signIn(page, 'friend@example.com').catch(() => {});
  const eId = JSON.parse(ambState).tables.profiles.filter((p) => p.display_name === 'Test User E')[0].id;
  await page.goto(base + '/#person/' + eId);
  await page.waitForSelector('#person-feed');
  check(await page.locator('#person-level').count() === 0, 'Members see no levels on profiles');
  await B2.ctx.close();
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
}

async function gestures(browser, base) {
  console.log('\nApp feel: gestures and navigation (phone, installed-app mode)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  await ctx.addInitScript(() => { window.KDForceGestures = true; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  async function drag(x0, y0, x1, y1, steps = 10, ms = 12) {
    await touch('touchStart', x0, y0);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await page.waitForTimeout(ms); }
    await touch('touchEnd');
    await page.waitForTimeout(400);
  }
  async function hold(x, y, ms = 650) { await touch('touchStart', x, y); await page.waitForTimeout(ms); await touch('touchEnd'); await page.waitForTimeout(400); }
  const center = async (sel) => { await page.locator(sel).first().scrollIntoViewIfNeeded(); await page.waitForTimeout(100); const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

  // Swipe back from a pushed screen.
  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  await page.locator('.starter').first().click();
  await page.waitForSelector('#start-workout');
  check(await page.evaluate(() => KD.nav.depth()) === 1, 'Opening a workout pushes a screen');
  await page.waitForTimeout(450);
  const bar = await page.evaluate(() => {
    const nb = document.querySelector('#main .navbar');
    const ids = {}; let dup = 0;
    document.querySelectorAll('[id]').forEach((e) => { if (ids[e.id]) dup++; ids[e.id] = 1; });
    return { back: !!(nb && nb.querySelector('.nb-back')), label: nb && nb.querySelector('.nb-back').getAttribute('aria-label'), text: nb && nb.querySelector('.nb-back').textContent.trim(), layers: document.querySelectorAll('.page-layer').length, dup };
  });
  check(bar.back && /Back to/.test(bar.label) && bar.text === '', 'Deep screens get an app-style top bar with a back chevron (' + bar.label + ')');
  check(bar.layers === 0 && bar.dup === 0, 'After the slide, the old screen is gone and no ids are doubled');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(() => document.querySelector('#main .navbar.titled'), null, { timeout: 2000 }).catch(() => {});
  check(await page.locator('#main .navbar.titled .nb-title').count() === 1, 'Scrolling down shows the title in the top bar');
  await page.evaluate(() => window.scrollTo(0, 0));
  // Mid-swipe, the screen underneath is already there (no blank page).
  await touch('touchStart', 60, 400);
  for (let i = 1; i <= 5; i++) { await touch('touchMove', 60 + 20 * i, 402); await page.waitForTimeout(16); }
  const mid = await page.evaluate(() => ({ under: document.querySelectorAll('.page-layer.under').length, tx: getComputedStyle(document.getElementById('main')).transform }));
  check(mid.under === 1 && mid.tx !== 'none', 'Mid-swipe the previous screen sits underneath while this one follows the finger');
  await touch('touchEnd');
  await page.waitForTimeout(500);
  await drag(60, 400, 300, 410);
  await page.waitForFunction(() => location.hash === '#today', null, { timeout: 3000 }).catch(() => {});
  check(await page.evaluate(() => location.hash) === '#today', 'Swiping right goes back');
  await page.waitForSelector('.starter');
  check(await page.evaluate(() => KD.nav.depth()) === 0, 'Back to the first screen of the tab');

  // On a tab's first screen, swiping right opens the side menu instead.
  // (The quick mid-swipe above already went back, so that last drag opened the menu.)
  await page.evaluate(() => KD.drawer.close());
  await page.waitForTimeout(400);
  await touch('touchStart', 60, 400);
  for (let i = 1; i <= 5; i++) { await touch('touchMove', 60 + 20 * i, 402); await page.waitForTimeout(16); }
  const half = await page.evaluate(() => { const d = document.getElementById('drawer'); return d ? d.getBoundingClientRect().right : -1; });
  check(half > 60 && half < 300, 'Mid-swipe on Home the menu follows the finger (' + Math.round(half) + ' px)');
  await touch('touchEnd');
  await page.waitForTimeout(400);
  await drag(40, 400, 330, 405);
  check(await page.evaluate(() => KD.drawer.isOpen() && location.hash === '#today'), 'Swiping right on Home opens the side menu (and does not go back)');
  check(await page.locator('#drawer .dr-me').count() === 1 && await page.locator('#drawer .dr-item').count() >= 6, 'The menu shows you at the top, then its items');
  await drag(300, 400, 40, 405);
  await page.waitForTimeout(300);
  check(await page.evaluate(() => !KD.drawer.isOpen() && !document.getElementById('drawer-wrap')), 'Swiping left closes it');
  await drag(40, 400, 330, 405);
  await page.click('.drawer-scrim', { position: { x: 380, y: 400 } });
  await page.waitForTimeout(350);
  check(await page.evaluate(() => !document.getElementById('drawer-wrap')), 'A tap outside closes it');
  await drag(40, 400, 330, 405);
  await page.click('#drawer .dr-item[data-menu="dashboard"]');
  await page.waitForSelector('#dashboard-title');
  await page.waitForTimeout(400);
  check(await page.evaluate(() => KD.nav.depth() === 1 && !document.getElementById('drawer-wrap')), 'A menu item pushes its screen and the menu closes');
  check(await page.locator('#tabs a.on').getAttribute('data-view') === 'today', 'Dashboard opens under the tab you were on');
  await drag(60, 400, 300, 410);
  await page.waitForFunction(() => location.hash === '#today', null, { timeout: 3000 }).catch(() => {});
  check(await page.evaluate(() => location.hash === '#today' && !KD.drawer.isOpen()), 'From the Dashboard, swiping right goes back, not to the menu');
  await page.waitForSelector('.starter');

  // A short, slow drag springs back instead.
  await page.locator('.starter').first().click();
  await page.waitForSelector('#start-workout');
  await drag(60, 400, 110, 405, 10, 40);
  await page.waitForTimeout(400);
  check(/#overview\//.test(page.url()), 'A short drag springs back and stays');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('main')).transform) === 'none', 'Page settles back in place');

  // Opened straight onto a deep screen: back goes to its parent, not out of the app.
  {
    const fresh = await ctx.newPage();
    await fresh.goto(base + '/#library/' + encodeURIComponent('free-exercise-db:Pushups'));
    await fresh.waitForSelector('#add-to-workout');
    await fresh.click('.back');
    await fresh.waitForFunction(() => location.hash === '#library');
    check(true, 'Back on a screen opened by link goes to its parent, not out of the app');
    await fresh.close();
  }
  await page.goto(base + '/#library');

  // Scroll position is kept when coming back.
  await page.waitForSelector('#exercise-list .item');
  await page.evaluate(() => window.scrollTo(0, 1500));
  await page.waitForTimeout(150);
  // Tap in place (a scripted click, so the test does not scroll the list first).
  const y0 = await page.evaluate(() => {
    const a = [...document.querySelectorAll('#exercise-list .item a')].find((x) => x.getBoundingClientRect().top > 100);
    const y = window.scrollY;
    a.click();
    return y;
  });
  await page.waitForSelector('#add-to-workout');
  check(await page.evaluate(() => window.scrollY) === 0, 'A new screen opens at the top');
  await page.click('.back');
  await page.waitForSelector('#exercise-list .item');
  await page.waitForTimeout(300);
  const y1 = await page.evaluate(() => window.scrollY);
  check(y0 > 1000 && Math.abs(y1 - y0) < 60, 'Back returns to the same scroll position (' + y0 + ' -> ' + y1 + ')');

  // Tapping the current tab: pops to its first screen, then scrolls to the top.
  await page.locator('#exercise-list .item a').first().click();
  await page.waitForSelector('#add-to-workout');
  await page.click('#tabs a[data-view="today"]');
  await page.waitForFunction(() => location.hash === '#today');
  check(true, 'Tapping the current tab pops back to its first screen');
  await page.waitForSelector('.starter');
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(100);
  await page.click('#tabs a[data-view="today"]');
  await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 3000 }).catch(() => {});
  check(await page.evaluate(() => window.scrollY) === 0, 'Tapping it again scrolls to the top');

  // Photos open full screen.
  await page.goto(base + '/#library/' + encodeURIComponent('free-exercise-db:Pushups'));
  await page.waitForSelector('.demo img');
  await page.locator('.demo img').first().click();
  await page.waitForSelector('.viewer');
  check(await page.locator('.viewer-dots span').count() === 2, 'Tapping a demo photo opens the full-screen viewer');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.sheet-wrap', { state: 'detached' });
  check(true, 'Escape closes the viewer');

  // Press and hold a plan card for quick actions.
  await page.evaluate(() => KD.plans.create({ name: 'Hold me', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 2, reps: 10 }] }));
  await page.goto(base + '/#today');
  await page.waitForSelector('.plancard:not(.starter)');
  const [hx, hy] = await center('.plancard:not(.starter)');
  await hold(hx, hy);
  await page.waitForSelector('.sheet');
  const acts = await page.locator('.sheet .sheet-btn').allTextContents();
  check(acts.includes('Look over') && acts.includes('Edit plan') && acts.includes('Delete plan'), 'Holding a plan opens its actions (' + acts.join(', ') + ')');
  check(/#today$/.test(page.url()), 'Holding does not also open the plan');
  await page.click('.sheet-btn[data-action="delete"]');
  await page.waitForSelector('.sheet-btn[data-action="confirm"]');
  await page.click('.sheet-btn[data-action="confirm"]');
  await page.waitForFunction(async () => (await KD.plans.list()).length === 0);
  check(true, 'Delete asks again, then deletes');

  // Swipe down closes a sheet.
  await page.waitForSelector('.sheet-wrap', { state: 'detached' });
  await page.waitForSelector('.starter');
  await page.waitForTimeout(300);
  // Clear of the "Plan deleted" toast at the bottom.
  await page.evaluate(() => document.querySelector('.starter').scrollIntoView({ block: 'center' }));
  const [sx, sy] = await center('.starter');
  await hold(sx, sy);
  await page.waitForSelector('.sheet');
  const sb = await page.locator('.sheet').boundingBox();
  await drag(200, sb.y + 10, 200, sb.y + 250);
  await page.waitForSelector('.sheet-wrap', { state: 'detached', timeout: 2000 }).catch(() => {});
  check(await page.locator('.sheet-wrap').count() === 0, 'Swiping a sheet down closes it');

  // Pull to refresh.
  await page.evaluate(() => { window.__refreshed = 0; const r = KD.nav.refresh; KD.nav.refresh = function () { window.__refreshed++; return r.apply(this, arguments); }; window.scrollTo(0, 0); });
  await drag(200, 200, 200, 520, 12, 15);
  await page.waitForFunction(() => window.__refreshed > 0, null, { timeout: 3000 }).catch(() => {});
  check(await page.evaluate(() => window.__refreshed) > 0, 'Pulling down at the top refreshes');
  await page.waitForSelector('#ptr', { state: 'hidden' });

  // Player: flick between exercises, one tap logs one set, hold a set to rate it.
  await page.locator('.starter', { hasText: 'Dumbbell full body' }).click();
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  await page.waitForTimeout(400);   // the player sheet slides up first
  const cb = await page.locator('#current h2').boundingBox();
  await drag(330, cb.y + 10, 80, cb.y + 15);
  await page.waitForFunction(() => KD.workout.current.cursor === 1, null, { timeout: 2000 }).catch(() => {});
  check(await page.evaluate(() => KD.workout.current.cursor) === 1, 'Flicking the exercise card left shows the next exercise');
  check(await page.evaluate(() => location.hash) === '#workout', 'Flicking does not navigate');
  await drag(80, cb.y + 10, 330, cb.y + 15);
  await page.waitForFunction(() => KD.workout.current.cursor === 0, null, { timeout: 2000 }).catch(() => {});
  check(await page.evaluate(() => KD.workout.current.cursor) === 0, 'Flicking right goes back an exercise');
  await page.locator('#done-set').dblclick();
  await page.waitForSelector('#sets li');
  await page.waitForTimeout(500);
  check(await page.evaluate(async () => (await KD.workout.sets()).length) === 1, 'A double tap on Done set logs one set, not two');
  await page.click('#skip-rest').catch(() => {});
  await page.waitForSelector('#rest', { state: 'detached' }).catch(() => {});
  await page.waitForTimeout(500);
  await page.locator('#sets li .what').first().click();
  await page.waitForSelector('.sheet .ratechips');
  await page.click('.sheet .ratechips button[data-value="hard"]');
  await page.click('.sheet-btn[data-action="save"]');
  await page.waitForFunction(async () => (await KD.workout.sets())[0].rir === 1);
  check(true, 'Tapping a logged set lets you rate it');
  await page.evaluate(() => KD.workout.abandon());

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, 'No horizontal scroll (' + overflow + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();

  // In a browser tab, Safari's own swipe back is left alone.
  const ctx2 = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx2.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx2.route(/supabase\.co/, (r) => r.abort());
  const p2 = await ctx2.newPage();
  const cdp2 = await ctx2.newCDPSession(p2);
  await p2.goto(base + '/#overview/starter-bodyweight');
  await p2.waitForSelector('#start-workout');
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 60, y: 400 }] });
  for (let i = 1; i <= 10; i++) await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 60 + 24 * i, y: 400 }] });
  await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p2.waitForTimeout(400);
  check(/#overview\//.test(p2.url()), 'In a browser tab the app leaves swipe back to the browser');
  await p2.goto(base + '/#today');
  await p2.waitForSelector('#menu-btn');
  await p2.click('#menu-btn');
  await p2.waitForSelector('#drawer .dr-item');
  check(await p2.evaluate(() => KD.drawer.isOpen()), 'In a browser tab the menu opens from the button on Home');
  await p2.keyboard.press('Escape');
  await p2.waitForTimeout(350);
  check(await p2.evaluate(() => !document.getElementById('drawer-wrap')), 'Escape closes the menu');
  await ctx2.close();
}

async function programs(browser, base) {
  console.log('\nPrograms (phone, local)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `program-${n}.png`), fullPage: true }); };

  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.click('#get-plan');
  await page.waitForSelector('#setup-about');
  await page.fill('input[name="birth-year"]', '1990');
  await page.dispatchEvent('input[name="birth-year"]', 'change');
  check(await page.locator('#setup-about .seg button').count() === 2, 'Sex offers only Male and Female');
  check(await page.locator('#setup-next').isDisabled(), 'About step needs Male or Female picked');
  await page.click('.seg button[data-value="male"]');
  await page.waitForFunction(() => !document.querySelector('#setup-next').disabled);
  await page.fill('input[name="height"]', '180');
  await page.dispatchEvent('input[name="height"]', 'change');
  await page.fill('input[name="weight"]', '80');
  await page.dispatchEvent('input[name="weight"]', 'change');
  await shot('1-about');
  await page.click('#setup-next');
  await page.waitForSelector('#setup-goal');
  check(await page.locator('#setup-next').isDisabled(), 'Goal step needs an answer');
  await page.click('.choice[data-value="muscle"]');
  await page.waitForSelector('#setup-experience');
  await page.click('.choice[data-value="beginner"]');
  await page.waitForSelector('#setup-schedule');
  await page.click('.seg button[data-value="3"]');
  await page.click('#setup-next');
  await page.waitForSelector('#setup-equipment');
  await page.click('.choice[data-value="gym"]');
  await shot('2-equipment');
  await page.click('#setup-next');
  await page.waitForSelector('#setup-limits');
  await page.click('#setup-next');
  await page.waitForSelector('#accept-plan');
  const a = await page.evaluate(() => KD.athlete.get());
  check(a.weight_kg === 80 && a.birth_year === 1990 && a.height_cm === 180 && a.goal === 'muscle', 'Setup answers are saved');
  check(await page.locator('.dayplan').count() === 3, 'Recommended plan has 3 days for 3 days a week');
  check(/Full body/.test(await page.textContent('#main')) && /Find your weights/.test(await page.textContent('#main')), 'Preview shows the split and the week plan');
  check(await page.evaluate(() => KD.workout.current) === null, 'Preview does not start anything');
  await shot('3-preview');
  // Swap the first exercise.
  const first = await page.locator('.dayitems li a').first().textContent();
  const sel = page.locator('select.swap').first();
  const opt = await sel.locator('option').nth(1).getAttribute('value');
  await sel.selectOption(opt);
  await page.waitForTimeout(300);
  const swapped = await page.locator('.dayitems li a').first().textContent();
  check(swapped !== first, 'Swap replaces an exercise (' + first + ' -> ' + swapped + ')');
  // Adjust days: 4 days gives upper and lower.
  await page.click('#adjust summary');
  await page.click('#adjust .seg button[data-value="4"]');
  await page.waitForFunction(() => document.querySelectorAll('.dayplan').length === 4);
  check(/Upper and lower/.test(await page.textContent('#main')), 'Adjusting to 4 days switches to upper and lower');
  await page.click('#adjust summary').catch(() => {});
  await page.click('#adjust .seg button[data-value="3"]');
  await page.waitForFunction(() => document.querySelectorAll('.dayplan').length === 3);
  await page.click('#accept-plan');
  await page.waitForURL(/#program$/);
  check(await page.evaluate(async () => (await KD.programs.active()).status) === 'active', 'Accepting saves an active program');
  const named = await page.evaluate(async () => {
    const p = await KD.programs.active();
    const fresh = p.data.phase.days.map((d) => d.name);
    p.data.phase.days[0].name = 'Upper A';   // a program saved before the rename
    await KD.db.putRaw('programs', [p]);
    const again = await KD.programs.get(p.id);
    return { fresh, old: again.data.phase.days[0].name, want: KD.config.training.days[again.data.phase.days[0].key].name };
  });
  check(named.fresh.every((n) => /^[A-Z][\w ]+ \((Full body|Upper|Lower|Push|Pull|Legs)\)$/.test(n)), 'Program workouts have a name with the split in brackets (' + named.fresh.join(', ') + ')');
  check(named.old === named.want, 'A program saved with an old workout name reads with the new one');
  await shot('4-program');

  await page.goto(base + '/#today');
  await page.waitForSelector('#program-card');
  check(/Week 1 of 5/.test(await page.textContent('#program-card')), 'Today shows the program week');
  await page.click('#program-next');
  await page.waitForSelector('#start-workout');
  check(/#overview\/program:/.test(decodeURIComponent(page.url())), 'Up next opens the overview');
  check(/in the tank/.test(await page.textContent('#week-note')), 'Overview explains this week\'s effort');
  check(await page.locator('.why').count() > 0, 'Overview shows why each target was chosen');
  check(/A cautious first guess/.test(await page.textContent('#main')), 'Barbell lifts get a cautious first weight from body weight');
  check(await page.evaluate(() => KD.workout.current) === null, 'Overview does not start the clock');
  await shot('5-overview');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  const tw = await page.inputValue('input[name="weight"]');
  check(Number(tw) >= 20, 'Player fills in the target weight (' + tw + ' kg)');
  check(await page.locator('#why').count() === 1, 'Player shows the reason for the target');
  await page.click('#done-set');
  await page.waitForSelector('#rate');
  await shot('6-rate');
  await page.click('#rate button[data-value="good"]');
  await page.waitForSelector('#rate', { state: 'detached' });
  check(await page.evaluate(async () => (await KD.workout.sets())[0].rir) === 2, 'Rating a set Good saves 2 reps in reserve');
  check(/Good/.test(await page.textContent('#sets')), 'Rated set shows its rating');
  await page.evaluate(() => KD.workout.finish({}));
  await page.goto(base + '/#today');
  await page.waitForSelector('#program-card');
  check(await page.locator('#program-card .weekdots .dot.done').count() === 1, 'Finishing moves the program to the next day');

  // No way to skip a workout: one that never happens is missed when the week ends.
  await page.click('#program-next');
  await page.waitForSelector('#start-workout');
  check(await page.locator('#skip-day').count() === 0 && !/Skip this workout/.test(await page.textContent('#main')), 'A program workout has no skip option');
  await page.goto(base + '/#program');
  await page.waitForSelector('.weekdays .item');
  check(await page.locator('#skip-week').count() === 0, 'and the week has no skip option either');

  // Fast-forward a whole phase: every workout done, top of the range on every set.
  const res = await page.evaluate(async () => {
    const p = await KD.programs.active();
    const ph = p.data.phase;
    ph.skipped = [];
    await KD.programs.save(p);
    let t = Date.now() - 31 * 864e5;
    for (let w = 0; w < ph.weeks.length; w++) {
      for (let d = 0; d < ph.days.length; d++) {
        const st = await KD.programs.state(p);
        if (st.position.done[w + '/' + d]) continue;
        KD.programs.now = () => t;
        const plan = await KD.programs.workout(p, w, d);
        await KD.plans.start(plan);
        const s = KD.workout.current;
        s.started_at = new Date(t).toISOString();
        for (const it of s.items) {
          for (let i = 0; i < it.sets; i++) {
            const row = await KD.workout.logSet(it, it.duration_s ? { duration_s: it.duration_s } : { reps: it.reps_high || it.reps, weight: it.target_weight || 30 + w * 2.5, rir: 2 }, i);
            row.done_at = new Date(t + i * 60000).toISOString();
            await KD.workout.updateSet(row);
          }
        }
        await KD.workout.finish({});
        t += 2 * 864e5;
      }
    }
    KD.programs.now = () => Date.now();
    const st = await KD.programs.state(p);
    return { complete: st.position.complete, done: st.sessions.length };
  });
  check(res.complete && res.done === 15, 'A finished phase is complete (' + res.done + ' workouts)');
  await page.goto(base + '/#today');
  await page.waitForSelector('#program-card');
  check(/Phase 1 complete/.test(await page.textContent('#program-card')), 'Today says the phase is complete');
  await page.goto(base + '/#program/review');
  await page.waitForSelector('#build-next');
  const rtext = await page.textContent('#main');
  if (!/Great phase/.test(rtext)) console.log(await page.evaluate(async () => JSON.stringify(await KD.programs.review(await KD.programs.active()))));
  check(/Great phase/.test(rtext), 'A full phase with progress is reviewed as great');
  check(/Volume/.test(rtext), 'Next phase for building muscle is Volume');
  await shot('7-review');
  const before = await page.evaluate(async () => { const p = await KD.programs.active(); return p.data.phase.days[0].items.filter((i) => i.role === 'main').map((i) => i.exercise_key).join(); });
  await page.click('#build-next');
  await page.waitForURL(/#program$/);
  const after = await page.evaluate(async () => {
    const p = await KD.programs.active();
    const w = await KD.programs.workout(p, 0, 0);
    return { no: p.data.phase.no, past: p.data.past.length, mains: p.data.phase.days[0].items.filter((i) => i.role === 'main').map((i) => i.exercise_key).join(),
      why: w.items[0].why, weight: w.items[0].target_weight };
  });
  check(after.no === 2 && after.past === 1, 'Phase 2 starts and phase 1 is kept in the history');
  check(after.mains === before, 'Main lifts carry over to the next phase');
  check(after.weight > 0 && /Up|hit/.test(after.why), 'Phase 2 targets build on the last numbers (' + after.why + ')');
  await shot('8-phase2');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, 'No horizontal scroll on the program screen (' + overflow + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

function KD_label_ok(t) { return /Tue.*Fri.*Sat/.test(t); }

async function weekly(browser, base) {
  console.log('\nWeekly calendar and week-to-week plan (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `weekly-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(150); };

  // Monday 30 November 2026.
  await page.clock.setFixedTime(at(2026, 11, 30));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');

  const L = await page.evaluate(() => {
    const S = KD.schedule, o = {};
    o.def3 = S.defaultDays(3).join(',');
    o.sunday = S.firstMonday(new Date(2026, 10, 29, 10).getTime());
    o.wed = S.firstMonday(new Date(2026, 10, 25, 10).getTime());
    const ph = { weeks: [{}, {}, {}], days: [{}, {}, {}], skipped: [] };
    const r = S.sync(ph, { week: 0, day: 1, done: { '0/0': {} }, skipped: {}, complete: false }, new Date(2026, 10, 25).getTime(), new Date(2026, 11, 1, 9).getTime());
    o.rolled = r.rolled && r.rolled.missed.join(',');
    o.next = ph.anchors[1];
    const ph2 = { weeks: [{}, {}], days: [{}, {}], skipped: [] };
    const r2 = S.sync(ph2, { week: 0, day: 0, done: {}, skipped: {}, complete: false }, new Date(2026, 10, 25).getTime(), new Date(2026, 11, 1, 9).getTime());
    o.moved = r2.moved === 0 ? ph2.anchors[0] : null;
    o.ch = [S.change(null, { weight: 40 }, true), S.change({ weight: 40 }, { weight: 42.5 }, true), S.change({ weight: 40 }, { weight: 40 }, false), S.change({ weight: 40 }, { weight: 37.5 }, true)].join(',');
    return o;
  });
  check(L.def3 === '0,2,4', 'Three days a week default to Monday, Wednesday, Friday');
  check(L.sunday === '2026-11-30' && L.wed === '2026-11-23', 'A program started on a Sunday begins the next Monday; midweek starts count this week');
  check(L.rolled === '0/1,0/2' && L.next === '2026-11-30', 'When a week ends, workouts not done count as missed and the plan moves on');
  check(L.moved === '2026-11-30', 'A week with nothing done moves to the new week instead');
  check(L.ch === 'new,up,assumed,down', 'Targets are compared with last week (new, up, assumed, down)');

  // A program for three days a week.
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'beginner',
    days_per_week: 3, session_minutes: 45, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#day-picker');
  const titles = async () => (await page.locator('.dayplan .title').allTextContents()).map((t) => t.split(':')[0]).join(',');
  check(await titles() === 'Monday,Wednesday,Friday', 'Preview puts the workouts on Monday, Wednesday and Friday');
  await page.click('#day-picker .chip[data-wd="0"]');
  check(/Pick 1 more day/.test(await page.textContent('.daysbox')), 'Unpicking a day asks for one more');
  await page.click('#day-picker .chip[data-wd="1"]');
  await page.waitForFunction(() => /^Tuesday/.test((document.querySelector('.dayplan .title') || {}).textContent || ''));
  check(await titles() === 'Tuesday,Wednesday,Friday', 'Picking days moves the workouts (Tuesday, Wednesday, Friday)');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');
  const p0 = await page.evaluate(() => KD.programs.active());
  check(p0.data.schedule.join(',') === '1,2,4', 'The program keeps the picked days');
  check(p0.data.phase.anchors[0] === '2026-11-30', 'Week 1 is this calendar week');
  check(!!(p0.data.phase.plans && p0.data.phase.plans[0]), 'Week 1 targets are made when the week begins');
  check((await page.locator('.weekdays .wd').allTextContents()).join(',') === 'Tue,Wed,Fri', 'Program screen shows each workout\'s day');
  await shot('1-program');

  await go('#today', '.weekcard');
  check(await page.locator('.weekcard .day.has-plan').count() === 3, 'Today\'s week strip rings the planned days');
  check(/today|Tuesday/.test(await page.textContent('#program-card')), 'Up next says which day it is planned for');

  // Tap a day in Progress.
  await go('#history', '.week');
  check(await page.locator('.week').nth(1).locator('.day.has-plan').count() === 3, 'Progress shows the planned days this week');
  await page.locator('.week').nth(1).locator('a.day[data-day="2026-12-01"]').click();
  await page.waitForSelector('#day-title');
  check(/#day\/2026-12-01$/.test(page.url()), 'Tapping a day opens that day');
  const day1 = p0.data.phase.days[0].name;
  check((await page.textContent('#main')).includes(day1) && await page.locator('.dayplan.planned').count() === 1, 'The day shows its planned workout (' + day1 + ')');
  check(await page.locator('.dayplan .dayedit .editrow').count() === p0.data.phase.days[0].items.length, 'with every exercise and its target, ready to change');
  await shot('2-day');
  await page.goBack();
  await page.waitForSelector('.week');
  check(/#history$/.test(page.url()), 'Back returns to Progress');
  await go('#day/2026-12-03', '#day-title');
  check(await page.locator('#rest-day').count() === 1, 'A day with nothing planned is a rest day');

  // Tuesday: do workout 1, logging only the first exercise, at the top of the range.
  await page.clock.setFixedTime(at(2026, 12, 1, 18));
  await go('#day/2026-12-01', '.day-start');
  await page.click('.day-start');
  await page.waitForSelector('#start-workout');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  const first = await page.evaluate(() => KD.workout.current.items[0]);
  for (let i = 0; i < first.sets; i++) {
    await page.click('#done-set');
    await page.waitForFunction((n) => document.querySelectorAll('#sets li').length === n || KD.workout.current.cursor > 0, i + 1);
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => KD.workout.patch({ cursor: 0 }));
  await page.click('#finish');
  await page.waitForSelector('#save-workout');
  const fin = await page.locator('#finish-reminder').textContent().catch(() => '');
  check(/no sets logged/.test(fin) && /next week/.test(fin), 'Finishing with exercises not logged gives a gentle reminder');
  await shot('3-finish');
  await page.click('#save-workout');
  await page.waitForSelector('#summary-done');

  // Saturday: the week is nearly over.
  await page.clock.setFixedTime(at(2026, 12, 5));
  await go('#program', '.weekdays');
  check(await page.locator('#week-reminder').count() === 0, 'The reminder to log weights is not shown all week');
  await go('#today', '#program-card');
  check(await page.locator('#week-reminder').count() === 0 && !/no weights logged/.test(await page.textContent('#main')), 'nor on Today');
  await shot('4-week-end');

  // Next Tuesday: week 1 wrapped up, week 2 is built from it.
  await page.clock.setFixedTime(at(2026, 12, 8));
  await go('#program', '.weekdays');
  const p1 = await page.evaluate(() => KD.programs.active());
  check(p1.data.phase.anchors[1] === '2026-12-07', 'Week 2 is the new calendar week');
  check((p1.data.phase.missed || []).join(',') === '0/1,0/2', 'The two workouts not done were marked missed');
  const w2 = p1.data.phase.plans[1];
  check(!!w2, 'Week 2 targets were made at the start of the week');
  const ch1 = w2.days[0].filter((x) => x.exercise_key === first.exercise_key)[0];
  check(ch1 && ch1.change === 'up', 'An exercise done at the top of the range goes up (' + (ch1 && ch1.change) + ')');
  const kept = w2.days[0].filter((x) => x.exercise_key !== first.exercise_key && x.change === 'assumed').length;
  check(kept > 0, 'Exercises not logged keep last week\'s target, marked as assumed (' + kept + ')');
  check(/Week 1 wrapped up with 2 workouts missed/.test(await page.textContent('#main')), 'Program says week 1 wrapped up');
  check(await page.locator('#week-changes .chg.up').count() >= 1, 'What changed from week 1 lists the increase');
  await shot('5-week2');
  await go('#overview/' + encodeURIComponent('program:' + p1.id + ':1:0'), '#overview-name');
  check(/↑ \+/.test(await page.textContent('#main')), 'Overview marks the heavier target');
  check(/not logged last week/.test(await page.textContent('#main')), 'and the ones kept because nothing was logged');
  await go('#week', '#week-days');
  check(await page.locator('#week-makeups .wk-card').count() === 2, 'Last week\'s two missed workouts wait above the days, to drag in');
  // Leave them missed (as on Home): the tray goes away.
  await page.evaluate((id) => KD.prefs.set('letMissed', id + ':0'), p1.id);
  await go('#week', '#week-days');
  check(await page.locator('#week-makeups').count() === 0, 'Leave it missed hides them here too');
  check(await page.locator('#week-days .wk-card').count() === 3, 'This week lists the three planned workouts on their days');
  check(await page.locator('#week-program').count() === 1, 'This week shows the program week');
  await page.waitForTimeout(400);
  await shot('6-this-week');

  // Drag Wednesday's workout to Thursday: hold, then move.
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  check(await page.locator('#drag-hint').count() === 1, 'This week says workouts can be dragged');
  // Tap a toast button where it sits on screen (the topmost element there must be the button).
  const tapToast = (id) => page.evaluate((id) => {
    const b = document.querySelector('.toast.act .toast-btn[data-action="' + id + '"]');
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (hit !== b) throw new Error('Toast button is covered by ' + (hit && hit.className));
    b.click();
  }, id);
  const wedCard = '.wkday[data-day="2026-12-09"] .wk-card.movable';
  await page.locator(wedCard).scrollIntoViewIfNeeded();
  const cb = await page.locator(wedCard).boundingBox();
  const tb = await page.locator('.wkday[data-day="2026-12-10"] .wk-slot').boundingBox();
  const wedName = (await page.locator(wedCard + ' .wk-name').textContent()).trim();
  await touch('touchStart', cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(450);
  check(await page.locator('.wk-ghost').count() === 1, 'Holding a workout lifts it');
  for (let i = 1; i <= 8; i++) { await touch('touchMove', cb.x + cb.width / 2, cb.y + cb.height / 2 + (tb.y + tb.height / 2 - cb.y - cb.height / 2) * i / 8); await page.waitForTimeout(20); }
  check(await page.locator('.wkday[data-day="2026-12-10"].drop-on').count() === 1, 'The day under the finger lights up');
  await shot('7-dragging');
  await touch('touchEnd');
  await page.waitForSelector('.toast .toast-btn[data-action="undo"]');
  const mv = await page.evaluate(() => KD.programs.active().then((p) => p.data.phase.moves || {}));
  check(mv['1/1'] === 3, 'Dropping it on Thursday moves that workout this week (' + JSON.stringify(mv) + ')');
  check((await page.textContent('.toast.act')).includes(wedName + ' moved to Thursday'), 'A note says where it went, with Undo');
  await page.waitForSelector('.wkday[data-day="2026-12-10"] .wk-card');
  check(await page.locator('.wkday[data-day="2026-12-09"] .wk-card').count() === 0, 'Wednesday is now a rest day');
  await shot('8-moved');
  await page.waitForTimeout(400);
  await tapToast('undo');
  await page.waitForFunction(() => document.querySelector('.wkday[data-day="2026-12-09"] .wk-card'));
  const undone = await page.evaluate(() => KD.programs.active().then((p) => (p.data.phase.moves || {})['1/1']));
  check(undone == null, 'Undo puts it back on Wednesday');

  // Hold without moving far, then let go on the same day: nothing moves, no navigation.
  const cb2 = await page.locator(wedCard).boundingBox();
  await touch('touchStart', cb2.x + 30, cb2.y + cb2.height / 2);
  await page.waitForTimeout(450);
  await touch('touchEnd');
  await page.waitForTimeout(400);
  check(/#week/.test(page.url()) && await page.locator('.toast-btn[data-action="undo"]').count() === 0, 'Letting go on the same day leaves it where it was');

  // Move via the day screen, then make it every week.
  await go('#day/2026-12-09', '.move-day');
  await page.click('.move-day');
  await page.waitForSelector('.sheet-wrap [data-action="move-5"]');
  check(await page.locator('.sheet-wrap [data-action="move-0"]').count() === 0, 'Move to another day offers only days from today on');
  await page.click('.sheet-wrap [data-action="move-5"]');
  await page.waitForFunction(() => /#day\/2026-12-12$/.test(location.hash));
  check(true, 'Moving from the day screen opens the new day (Saturday)');
  await page.waitForSelector('.toast .toast-btn[data-action="every"]');
  await page.waitForTimeout(400);
  await tapToast('every');
  await page.waitForFunction(() => KD.programs.active().then((p) => p.data.schedule[1] === 5));
  const pe = await page.evaluate(() => KD.programs.active());
  check(pe.data.schedule.join(',') === '1,5,4' && !(pe.data.phase.moves || {})['1/1'], 'Every week moves that workout to Saturday from now on');
  check(KD_label_ok(await page.evaluate(() => KD.schedule.label([1, 5, 4]))), 'Program days read in calendar order');

  // Pager.
  await go('#week', '#week-days');
  await page.click('#week-next');
  await page.waitForFunction(() => /w=1/.test(location.hash));
  await page.waitForSelector('#week-title');
  check((await page.textContent('#week-title')) === 'Next week', 'The arrows page to next week');
  check(await page.locator('#week-next[disabled]').count() === 1, 'and stop there');
  check(await page.locator('.wkday[data-day="2026-12-19"] .wk-card').count() === 1, 'Next week shows the workout on its new day');
  await go('#history', '.week');
  check(await page.locator('.week').first().locator('.day.missed').count() === 2, 'Last week shows the two missed days');
  check(await page.locator('.week').first().locator('.day.done').count() === 1, 'and the one done');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(sw <= 0, 'No horizontal scroll (' + sw + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

/* A program workout done early (Monday's, on the Sunday before) counts for
 * its planned day everywhere, and says when it was done. */
const KD_WIN = ['Hell yeah', 'Killing it', 'LFG'];

async function slipped(browser, base) {
  console.log('\nA program workout whose day slipped by, and the brand (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `slipped-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);

  // Sunday 29 November: a Monday, Wednesday, Friday program from Monday.
  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'beginner',
    days_per_week: 3, session_minutes: 45, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await page.evaluate(() => { location.hash = '#program/preview'; });
  await page.waitForSelector('#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');
  const name = await page.evaluate(() => KD.programs.active().then((p) => p.data.phase.days[0].name));

  // Thursday: Monday's workout slipped by. Today offers Thursday to Sunday.
  await page.clock.setFixedTime(at(2026, 12, 3));
  await page.goto(base + '/#today');
  await page.waitForSelector('#slipped');
  await shot(1);
  const txt = await page.textContent('#slipped');
  check(txt.includes(name + ' slipped by. Move it to another day this week?'), 'Today says the workout slipped by and offers to move it');
  check(await page.locator('#slipped .chip').count() === 4, 'It offers today through Sunday (4 days)');
  check(await page.locator('#slip-pass').count() === 1, 'And a way to let it go');
  // Not this week: fresh start on Monday, and the offer goes away.
  await page.click('#slip-pass');
  await page.waitForSelector('#slipped-let');
  check(/New week, fresh start on Monday\./.test(await page.textContent('#slipped-let')), 'Letting it go says new week, fresh start on Monday');
  check(await page.evaluate(() => [...document.querySelectorAll('.toast')].some((t) => /No problem\. New week, fresh start on Monday\./.test(t.textContent))), 'With a toast');
  check(await page.locator('#slipped').count() === 0, 'The offer does not come back');

  // Changed their mind (the choice is a synced pref): move it to today.
  await page.evaluate(() => KD.prefs.set('letSlide', '').then(() => KD.nav.refresh()));
  await page.waitForSelector('#slipped');
  await page.click('#slipped .chip[data-day="2026-12-03"]');
  await page.waitForSelector('#program-card');
  await page.waitForTimeout(300);
  check(await page.locator('#slipped').count() === 0, 'Moving it to today clears the offer');
  check(/Up next · today/.test(await page.textContent('#program-card')), 'The workout is now up next today');

  // The brand: lockup in About, the new icon, and lines picked the same way each time.
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#brand');
  check(/Lift each other\./.test(await page.textContent('#brand')) && /Fitness for you and your tribe\./.test(await page.textContent('#brand')), 'About shows the tagline and the line under it');
  const icon = await page.evaluate(() => fetch('icons/icon.svg').then((r) => r.text()));
  check(/#ff6a3d/.test(icon) && /#15161a/.test(icon), 'The app icon is the High five K');
  const v = await page.evaluate(() => [KD.voice.pick('win', 'goal-a'), KD.voice.pick('win', 'goal-a'), KD.voice.pick('props', 'post-b')]);
  check(v[0] === v[1] && KD_WIN.includes(v[0]), 'A win line is picked the same way every time (' + v[0] + ')');
  check(/\.$/.test(v[2]), 'Cheer nudges are full sentences (' + v[2] + ')');
  check(!errors.length, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function makeup(browser, base) {
  console.log('\nMaking up a missed program workout (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `makeup-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(150); };

  // Sunday 29 November: a Monday, Wednesday, Friday program from Monday.
  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.evaluate(() => KD.prefs.set('units', 'lb'));
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'beginner',
    days_per_week: 3, session_minutes: 45, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');
  const p0 = await page.evaluate(() => KD.programs.active());
  const fri = p0.data.phase.days[2].name;

  // Monday: do Monday's workout (nothing logged). Wednesday and Friday slip by.
  await page.clock.setFixedTime(at(2026, 11, 30, 18));
  await go('#day/2026-11-30', '.day-start');
  await page.click('.day-start');
  await page.waitForSelector('#start-workout');
  await page.click('#start-workout');
  await page.waitForSelector('#finish');
  await page.click('#finish');
  await page.waitForSelector('#save-workout');
  await page.click('#save-workout');
  await page.waitForSelector('#summary-done');

  // Next Monday: week 1 wrapped up with two missed, week 2 built.
  await page.clock.setFixedTime(at(2026, 12, 7, 9));
  await go('#today', '#make-up');
  const p1 = await page.evaluate(() => KD.programs.active());
  check((p1.data.phase.missed || []).join(',') === '0/1,0/2', 'Wednesday and Friday were marked missed when the week ended');
  check(!!p1.data.phase.plans[1], 'Week 2 targets were made at the start of the week');
  const card = await page.textContent('#make-up');
  check(/2 workouts from Week 1 got away\. Make them up\? They still count for Week 1\./.test(card), 'Home offers to make up last week\'s missed workouts');
  check(await page.locator('#make-up .makeup-go').count() === 2 && /until Sunday, Dec 13/.test(card), 'one button each, and until when (end of this week)');
  check(!/skip/i.test(card), 'No skip option');
  await shot('1-home');

  // The missed day says so, and offers to make it up (it does not start anything).
  await go('#day/2026-12-04', '.day-makeup');
  const dayTxt = await page.textContent('.dayplan');
  check(/Missed: the week ended first/.test(dayTxt) && /You can still make it up, until Sunday, December 13\. It counts for Week 1/.test(dayTxt), 'The missed day says it can still be made up, and until when');
  check(await page.locator('.dayplan .dayedit .editrow').count() > 0, 'Its exercises can still be changed before starting');
  await shot('2-day');
  await page.click('.day-makeup');
  await page.waitForSelector('#start-workout');
  check(/#overview\//.test(page.url()) && await page.evaluate(() => !KD.workout.current), 'Make it up opens the overview; the clock has not started');
  check(/Making up Friday’s missed workout\. It counts for Week 1/.test(await page.textContent('#makeup-note')), 'The overview says it is a make-up for Friday, Week 1');
  await shot('3-overview');

  // Which of its exercises kept last week's target in week 2 (nothing logged)?
  const keyA = await page.evaluate(() => KD.programs.active().then((p) => {
    const x = p.data.phase.plans[1].days[2].filter((t) => t.change === 'assumed')[0];
    return x && x.exercise_key;
  }));
  check(!!keyA, 'Week 2 Friday has a target kept because nothing was logged (' + keyA + ')');

  await page.clock.setFixedTime(at(2026, 12, 7, 18));
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  const s = await page.evaluate(() => ({ w: KD.workout.current.program_week, d: KD.workout.current.program_day }));
  check(s.w === 0 && s.d === 2, 'The workout runs as Week 1, Friday');
  // Log that exercise's sets.
  const idx = await page.evaluate((k) => KD.workout.current.items.findIndex((i) => i.exercise_key === k), keyA);
  await page.evaluate((i) => KD.workout.patch({ cursor: i }), idx);
  await page.evaluate(() => KD.nav.refresh());
  const it = await page.evaluate((i) => KD.workout.current.items[i], idx);
  for (let i = 0; i < it.sets; i++) {
    await page.waitForSelector('#done-set');
    await page.click('#done-set');
    await page.waitForFunction((n) => document.querySelectorAll('#sets li').length === n || KD.workout.current.cursor !== window.__c, i + 1);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(200);
  await page.click('#finish');
  await page.waitForSelector('#save-workout');
  await page.click('#save-workout');
  await page.waitForSelector('#summary-done');

  // It counts for Friday of week 1, and week 2 stays where it was.
  await page.evaluate((k) => { window.__k = k; }, keyA);
  const after = await page.evaluate(() => KD.programs.active().then((p) => KD.programs.state(p).then((st) => {
    const cal = KD.programs.calendar(p, st);
    const e = cal['2026-12-04'][0];
    const t = p.data.phase.plans[1].days[2].filter((x) => x.exercise_key === window.__k)[0];
    return { week: st.position.week, madeUp: e.madeUp, status: e.status, tally: KD.programs.tally(cal, '2026-11-30'),
      caught: (p.data.phase.plans[1].caught || []).length, change: t && t.change, up: t && t.caught_up,
      ups: KD.programs.makeUps(p, st).map((x) => x.week + '/' + x.day).join(',') };
  })));
  check(after.status === 'done' && after.madeUp, 'Friday\'s workout now counts as done, made up');
  check(after.tally.done === 2 && after.tally.total === 3, 'Week 1 now counts 2 of 3 done (' + JSON.stringify(after.tally) + ')');
  check(after.week === 1, 'Week 2 is still the current week');
  check(after.ups === '0/1', 'Only Wednesday is left to make up');
  const t2 = await page.evaluate(() => KD.programs.active().then((p) => {
    const t = p.data.phase.plans[1].days[2].filter((x) => x.exercise_key === window.__k)[0];
    return { change: t.change, up: !!t.caught_up, caught: (p.data.phase.plans[1].caught || []).length };
  }));
  check(t2.change !== 'assumed' && t2.up && t2.caught === 1, 'Week 2\'s kept target for that exercise now uses the made-up sets (' + t2.change + ')');

  await go('#day/2026-12-04', '.dayplan');
  check(/Made up today/.test(await page.textContent('.dayplan .status')), 'The day says it was made up today');
  await shot('4-made-up');
  await go('#week', '#week-days');
  await go('#today', '#make-up');
  check(/Wednesday’s .* got away/.test(await page.textContent('#make-up')), 'Home now offers only Wednesday');
  await page.click('#makeup-pass');
  await page.waitForFunction(() => !document.querySelector('#make-up'));
  check(await page.evaluate(() => KD.prefs.get('letMissed')) === p0.id + ':0', 'Leave it missed hides the offer for that week');
  const still = await page.evaluate(() => KD.programs.active().then((p) => (p.data.phase.missed || []).join(',')));
  check(still === '0/1,0/2', 'and the workouts stay as they were (missed stays recorded)');

  // After the week the offer ends.
  await page.clock.setFixedTime(at(2026, 12, 14, 9));
  await go('#day/2026-12-02', '.dayplan');
  check(await page.locator('.day-makeup').count() === 0 && !/make it up/i.test(await page.textContent('.dayplan')), 'After that week, a missed day can no longer be made up');
  check(!errors.length, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

/* Andrew's week: a missed workout from last week brought into this week,
 * a workout done on another day of its week shows once, a workout from a
 * day gone by dragged to today, and a workout left running for hours. */
async function catchup(browser, base) {
  console.log('\nMissed last week, done on other days, dragged from yesterday (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `catchup-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr, mi) => new Date(y, m - 1, d, hr || 10, mi || 0);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(150); };
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  async function dragTo(from, toDay) {
    await page.locator(from).scrollIntoViewIfNeeded();
    const cb = await page.locator(from).boundingBox();
    const tb = await page.locator('.wkday[data-day="' + toDay + '"] .wk-slot').boundingBox();
    await touch('touchStart', cb.x + cb.width / 2, cb.y + cb.height / 2);
    await page.waitForTimeout(450);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', cb.x + cb.width / 2, cb.y + cb.height / 2 + (tb.y + tb.height / 2 - cb.y - cb.height / 2) * i / 8); await page.waitForTimeout(20); }
    await touch('touchEnd');
    await page.waitForSelector('.toast .toast-btn[data-action="undo"]');
    await page.waitForTimeout(300);
  }
  // Start program day w/d, log one set at the clock time, finish at finishAt (or now).
  const doDay = (w, d) => page.evaluate(([w, d]) => KD.programs.active().then((p) => KD.programs.workout(p, w, d)).then((t) => KD.plans.start(t))
    .then(() => KD.workout.logSet(KD.workout.current.items[0], { reps: 8, weight: 40, rir: 2 }, 0)), [w, d]);
  const finish = () => page.evaluate(() => KD.workout.finish({}));

  // Sunday 29 November: four days a week (Mon, Tue, Thu, Fri) from Monday.
  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'beginner',
    days_per_week: 4, session_minutes: 45, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');
  const p0 = await page.evaluate(() => KD.programs.active());
  check(p0.data.schedule.join(',') === '0,1,3,4', 'Four days: Monday, Tuesday, Thursday, Friday');
  const names = p0.data.phase.days.map((d) => d.name);

  // Week 1: Monday, Tuesday, Thursday done; Friday's moved to Sunday and missed.
  for (const [d, day] of [[0, 30], [1, 1], [2, 3]]) {
    await page.clock.setFixedTime(day === 30 ? at(2026, 11, 30, 18) : at(2026, 12, day, 18));
    await doDay(0, d); await finish();
  }
  await page.evaluate(() => KD.programs.active().then((p) => KD.programs.moveDay(p, 0, 3, 6)));

  // Monday 7 December: week 1 wrapped up with Friday's missed.
  await page.clock.setFixedTime(at(2026, 12, 7, 9));
  await go('#week', '#week-days');
  const p1 = await page.evaluate(() => KD.programs.active());
  check((p1.data.phase.missed || []).join(',') === '0/3', 'Last week\'s moved workout was missed');
  check(await page.locator('#week-makeups .wk-card.movable').count() === 1, 'This week offers last week\'s missed workout to drag in');
  check((await page.textContent('#week-makeups')).includes(names[3]) && /still counts for Week 1/.test(await page.textContent('#week-makeups')), 'It names it and says it counts for Week 1');
  await shot('1-tray');

  // Drag it onto Monday (today).
  await dragTo('#week-makeups .wk-card.movable', '2026-12-07');
  const mk = await page.evaluate(() => KD.programs.active().then((p) => p.data.phase.makeups || {}));
  check(mk['0/3'] === '2026-12-07', 'Dropping it on Monday puts the make-up there (' + JSON.stringify(mk) + ')');
  check(await page.locator('#week-makeups').count() === 0, 'and it leaves the tray');
  const monTxt = await page.textContent('.wkday[data-day="2026-12-07"]');
  check(monTxt.includes(names[3]) && /Make-up: Sunday’s, Week 1/.test(monTxt), 'Monday shows it as last week\'s make-up');
  const tally = await page.textContent('#week-program');
  check(/0 of 4 workouts done/.test(tally), 'This week still counts 4 of its own (' + tally.trim() + ')');
  await shot('2-placed');

  // The day screen offers to make it up; do it.
  await go('#day/2026-12-07', '.day-makeup');
  check(/Making up Sunday’s missed workout/.test(await page.textContent('#main')), 'Monday\'s day screen says it is a make-up');
  await page.clock.setFixedTime(at(2026, 12, 7, 12));
  await doDay(0, 3); await finish();
  await go('#week', '#week-days');
  const monCards = await page.locator('.wkday[data-day="2026-12-07"] .wk-card').allTextContents();
  check(monCards.filter((t) => t.includes(names[3])).length === 1 && monCards.some((t) => /Made up: Sunday’s workout, Week 1/.test(t)), 'Monday lists the made-up workout once, saying it counted for Week 1 (' + monCards.join(' | ') + ')');
  check(/0 of 4 workouts done/.test(await page.textContent('#week-program')), 'and it does not count for this week');

  // Also on Monday: this week's Friday workout, done early.
  await page.clock.setFixedTime(at(2026, 12, 7, 18));
  await doDay(1, 3); await finish();
  await go('#week', '#week-days');
  const mon2 = await page.locator('.wkday[data-day="2026-12-07"] .wk-card').allTextContents();
  check(mon2.filter((t) => t.includes(names[3]) && /Done, planned for Friday/.test(t)).length === 1, 'Friday\'s workout done Monday shows once, on Monday (' + mon2.join(' | ') + ')');
  check(await page.locator('.wkday[data-day="2026-12-11"] .wk-card').count() === 0, 'Friday is now free, not a second copy');
  check(/1 of 4 workouts done/.test(await page.textContent('#week-program')), 'This week counts it once (1 of 4)');

  // Tuesday: Monday's workout, left running until Wednesday morning.
  await page.clock.setFixedTime(at(2026, 12, 8, 13));
  await doDay(1, 0);
  await page.clock.setFixedTime(at(2026, 12, 9, 8, 30));
  const s0 = await finish();
  check(s0.active_seconds <= 5 * 60 && s0.ended_at === at(2026, 12, 8, 13, 2).toISOString(), 'A workout left running ends just after its last set (' + s0.active_seconds + ' s)');

  // Wednesday: Tuesday's workout was not done; drag it from yesterday to today.
  await go('#week', '#week-days');
  const tue = await page.locator('.wkday[data-day="2026-12-08"] .wk-card').allTextContents();
  check(tue.some((t) => t.includes(names[0]) && /Done, planned for Monday/.test(t)), 'Monday\'s workout shows on Tuesday, where it was done');
  check(await page.locator('.wkday[data-day="2026-12-07"] .wk-card', { hasText: names[0] }).count() === 0, 'and not on Monday too');
  const yest = '.wkday[data-day="2026-12-08"] .wk-card.movable';
  check(await page.locator(yest).count() === 1, 'Yesterday\'s workout not started can still be dragged');
  await dragTo(yest, '2026-12-09');
  const mv = await page.evaluate(() => KD.programs.active().then((p) => p.data.phase.moves || {}));
  check(mv['1/1'] === 2, 'Dropping it on today moves it to Wednesday (' + JSON.stringify(mv) + ')');
  check((await page.textContent('.wkday[data-day="2026-12-09"]')).includes(names[1]), 'Today shows it');
  check(/2 of 4 workouts done/.test(await page.textContent('#week-program')), 'This week: 2 of 4 done');
  await shot('3-moved-today');
  // The day screen offers the same, from a day gone by.
  await page.evaluate(() => KD.programs.active().then((p) => KD.programs.moveDay(p, 1, 1, 1)));
  await go('#day/2026-12-08', '.move-day');
  check(true, 'Yesterday\'s day screen offers Move to another day');

  // A workout saved before this fix, left running 19 hours, is tidied up.
  const fixed = await page.evaluate(() => {
    const id = KD.util.uuid();
    const s = { id, user_id: null, template_id: null, program_id: null, name: 'Old', items: [], cursor: 0, status: 'done',
      started_at: '2026-12-01T10:00:00.000Z', paused_at: null, paused_seconds: 0, rest_until: null,
      ended_at: '2026-12-02T05:19:00.000Z', active_seconds: 69540, effort: null, notes: '' };
    return KD.db.put('sessions', s).then(() => KD.db.put('session_sets', { id: KD.util.uuid(), session_id: id, item_id: 'x', exercise_key: 'k', exercise_name: 'K',
      set_no: 1, reps: 5, weight: 50, duration_s: null, distance_m: null, rir: 2, done_at: '2026-12-01T10:40:00.000Z' }))
      .then(() => KD.workout.tidyIdle()).then((ids) => KD.db.get('sessions', id).then((x) => ({ n: ids.length, secs: x.active_seconds })));
  });
  check(fixed.n === 1 && fixed.secs === 42 * 60, 'An old workout left running is cut to its last set plus 2 min (' + JSON.stringify(fixed) + ')');
  check(!errors.length, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function early(browser, base) {
  console.log('\nA program workout done early (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `early-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(150); };

  // Sunday 29 November: set up a Monday, Wednesday, Friday program (it starts Monday).
  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'beginner',
    days_per_week: 3, session_minutes: 45, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');
  const p0 = await page.evaluate(() => KD.programs.active());
  check(p0.data.phase.anchors[0] === '2026-11-30', 'The program starts Monday');
  const name = p0.data.phase.days[0].name;

  // Do Monday's workout today, Sunday.
  await go('#overview/' + encodeURIComponent('program:' + p0.id + ':0:0'), '#start-workout');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  await page.click('#done-set');
  await page.waitForTimeout(150);
  await page.evaluate(() => KD.workout.finish({}));

  // Monday: it counts as done, once, and Today says it was done yesterday.
  await page.clock.setFixedTime(at(2026, 11, 30, 8));
  await page.goto(base + '/#today');
  await page.waitForSelector('#program-card');
  await page.waitForTimeout(300);
  const strip = await page.textContent('.weekcard .wcount');
  check(strip === '1 of 3 done', 'Today\'s week strip counts the early workout (' + strip + ')');
  check(!/of 3 done/.test(await page.textContent('#program-card')), 'The program card does not repeat the count');
  check(await page.locator('.weekcard .day[data-day="2026-11-30"].done.early').count() === 1, 'Monday shows as done, early');
  check(await page.locator('#program-card .weekdots .dot.done').count() === 1, 'The program card marks the first workout done');
  const note = await page.locator('#today-done-early').textContent().catch(() => '');
  check(note.includes(name) && /already done\. You did it early, yesterday\./.test(note), 'Today notes today\'s workout was done yesterday (' + note + ')');
  check(!/Up next · today/.test(await page.textContent('#program-card')), 'Up next is the following workout, not today\'s');
  await shot('1-today');

  await go('#week', '#week-days');
  const mon = await page.textContent('.wkday[data-day="2026-11-30"]');
  check(/Done early, yesterday/.test(mon), 'This week shows Monday\'s workout done early');
  check(/1 of 3 workouts done/.test(await page.textContent('#week-program')), 'and counts it');
  await shot('2-week');

  await go('#day/2026-11-30', '#day-title');
  check(/Done early, yesterday/.test(await page.textContent('.dayplan .status')), 'The day screen says it was done early');
  check(await page.locator('.day-start').count() === 0, 'and does not offer to start it again');

  await go('#history', '.week');
  check(/1 of 3 done/.test(await page.locator('.week').nth(1).textContent()), 'Progress counts it for this week');
  await go('#dashboard', '.chart-readout');
  const readout = await page.locator('.chart-readout').first().textContent();
  check(/^This week: 1 workout/.test(readout), 'The Dashboard counts it for this week too (' + readout + ')');

  // Next Monday, nothing else done: only the two not done are missed.
  await page.clock.setFixedTime(at(2026, 12, 7));
  await go('#program', '.weekdays');
  const p1 = await page.evaluate(() => KD.programs.active());
  check((p1.data.phase.missed || []).join(',') === '0/1,0/2', 'When the week ends the early workout is not missed (' + (p1.data.phase.missed || []).join(',') + ')');
  check(!!p1.data.phase.plans[1], 'and week 2 is built');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function dayedit(browser, base) {
  console.log('\nChanging a program workout: add, drag, every week, in sync with the workout (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `dayedit-${n}.png`), fullPage: true }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(200); };
  const names = () => page.$$eval('.dayedit .editrow', (rows) => rows.map((r) => (r.querySelector('.title') || r.querySelector('a')).textContent.trim()));
  let BENCH = '';

  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');
  await page.evaluate(() => KD.prefs.set('units', 'lb'));
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'intermediate',
    days_per_week: 3, session_minutes: 60, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');

  // Monday: the day screen's plan can change before the workout starts.
  await page.clock.setFixedTime(at(2026, 11, 30, 9));
  await go('#day/2026-11-30', '.dayedit');
  const before = await names();
  check(before.length >= 3 && !before.includes(BENCH), 'The day plan lists its exercises with drag handles (' + before.length + ')');
  check(await page.evaluate(() => !KD.workout.current), 'No workout is running');
  await page.click('.day-add');
  await page.waitForSelector('#day-back');
  await page.fill('input.search', 'barbell shrug');
  await page.waitForTimeout(250);
  BENCH = (await page.locator('#exercise-list .item .title').first().textContent()).trim();
  check(!before.includes(BENCH), 'Adding one not in the plan (' + BENCH + ')');
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('.sheet-btn[data-action="today"]');
  check(/Every .* in this phase/.test(await page.textContent('.sheet-btn[data-action="every"]')), 'Adding asks: just this workout or every week');
  await shot('1-ask');
  await page.click('.sheet-btn[data-action="today"]');
  await page.waitForSelector('.btn.add.added');
  check(await page.evaluate(() => !KD.workout.current), 'Adding did not start the clock');
  await page.click('#day-back');
  await page.waitForSelector('.dayedit');
  await page.waitForTimeout(250);
  let now = await names();
  check(now[now.length - 1] === BENCH, 'The day plan shows it, at the end');
  check(/Added for this workout/.test(await page.locator('.dayedit .editrow').last().textContent()), 'marked as added for this workout');

  // Drag it to the start by its handle.
  const grip = page.locator('.dayedit .editrow').last().locator('.grip');
  const gb = await grip.boundingBox();
  const fb = await page.locator('.dayedit .editrow').first().boundingBox();
  // A finger, as on a phone.
  const cdp = await ctx.newCDPSession(page);
  const tx = gb.x + gb.width / 2, ty = gb.y + gb.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx, y: ty + (fb.y - gb.y - 6) * i / 8 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  now = await names();
  check(now[0] === BENCH && now.length === before.length + 1, 'Dragging moves it to the start (' + now[0] + ')');
  check(JSON.stringify(now.slice(1)) === JSON.stringify(before), 'and keeps the rest in order');
  await shot('2-day');

  const p = await page.evaluate(() => KD.programs.active());
  const next = await page.evaluate(() => KD.programs.active().then((p) => KD.programs.dayItems(p, 1, 0).map((x) => x.name)));
  check(!next.includes(BENCH) && next[0] === before[0], 'Next week\'s same workout is unchanged (today only)');

  // The overview agrees, and the workout starts in that order.
  const ref = 'program:' + p.id + ':0:0';
  await go('#overview/' + encodeURIComponent(ref), '#start-workout');
  const ov = await names();
  check(ov[0] === BENCH && ov.length === now.length, 'The overview shows the same plan');
  await shot('2b-overview');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  const s1 = await page.evaluate(() => KD.workout.current.items.map((x) => x.name));
  check(s1[0] === BENCH && s1.length === now.length, 'The workout starts with it');

  // In the workout: add one for every week; it shows in the workout and the day plan.
  await page.evaluate(() => { location.hash = KD.nav.href('library', null, { pick: 1 }); });
  await page.waitForSelector('input.search');
  await page.fill('input.search', 'hammer curls');
  await page.waitForTimeout(250);
  const hammer = await page.locator('#exercise-list .item .title').first().textContent();
  await page.locator('.btn.add').first().click();
  await page.waitForSelector('.sheet-btn[data-action="every"]');
  await page.click('.sheet-btn[data-action="every"]');
  await page.waitForSelector('#done-set');
  await page.waitForTimeout(200);
  const s2 = await page.evaluate(() => KD.workout.current.items.map((x) => x.name));
  check(s2[s2.length - 1] === hammer, 'The workout gets it (' + hammer + ')');
  const next2 = await page.evaluate(() => KD.programs.active().then((p) => KD.programs.dayItems(p, 1, 0).map((x) => x.name)));
  check(next2.includes(hammer) && !next2.includes(BENCH), 'Every week: next week has it too, but not the one-off');

  // Hold a chip to move it; the day plan follows.
  await page.locator('.strip .chip').last().dispatchEvent('contextmenu');
  await page.waitForSelector('.sheet-btn[data-action="earlier"]');
  await page.click('.sheet-btn[data-action="earlier"]');
  await page.waitForTimeout(300);
  const s3 = await page.evaluate(() => KD.workout.current.items.map((x) => x.name));
  check(s3[s3.length - 2] === hammer, 'Moving in the workout works');
  await go('#day/2026-11-30', '.dayedit');
  check(!(await page.evaluate(() => document.body.classList.contains('player-open'))), 'The workout is minimized');
  now = await names();
  check(JSON.stringify(now) === JSON.stringify(s3), 'The day plan under the workout matches it (' + now.length + ' exercises)');
  check(/Added every week/.test(await page.locator('.dayedit .editrow').nth(now.length - 2).textContent()), 'and marks the every-week one');
  await shot('3-live');

  // Change the plan while the workout runs: the workout changes too.
  const third = now[2];
  await page.locator('.dayedit .editrow').nth(2).locator('.more').click();
  await page.waitForSelector('.sheet-btn[data-action="first"]');
  await page.click('.sheet-btn[data-action="first"]');
  await page.waitForTimeout(300);
  const s4 = await page.evaluate(() => KD.workout.current.items.map((x) => x.name));
  check(s4[0] === third && (await names())[0] === third, 'Moving on the day plan moves it in the running workout');
  await page.locator('.dayedit .editrow').nth(now.length - 2).locator('.more').click();
  await page.waitForSelector('.sheet-btn[data-action="remove"]');
  check(/Remove from every/.test(await page.textContent('.sheet-btn[data-action="remove"]')), 'An every-week exercise offers Remove from every week');
  await page.click('.sheet-btn[data-action="remove"]');
  await page.waitForTimeout(300);
  const s5 = await page.evaluate(() => KD.workout.current.items.map((x) => x.name));
  check(!s5.includes(hammer) && !(await names()).includes(hammer), 'Removing it takes it out of both');
  const next3 = await page.evaluate(() => KD.programs.active().then((p) => KD.programs.dayItems(p, 1, 0).map((x) => x.name)));
  check(!next3.includes(hammer), 'and out of next week');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function swap(browser, base) {
  console.log('\nSwap exercise and End exercise (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `swap-${n}.png`) }); };
  const at = (y, m, d, hr) => new Date(y, m - 1, d, hr || 10);
  const go = async (hash, sel) => { await page.evaluate((h) => { if (location.hash === h) KD.nav.refresh(); else location.hash = h; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(200); };
  const items = () => page.evaluate(() => KD.workout.current.items.map((x) => ({ key: x.exercise_key, name: x.name, sets: x.sets, plan: x.plan_item_id || null, target: x.target_weight || null, swapped: x.swapped || null })));
  const week = (w, d) => page.evaluate(([w, d]) => KD.programs.active().then((p) => KD.programs.dayItems(p, w, d).map((x) => x.exercise_key)), [w, d]);

  await page.clock.setFixedTime(at(2026, 11, 29));
  await page.goto(base + '/#today');
  await page.waitForSelector('#get-plan');

  // The rules on their own: a bench press gets chest presses, the slot's own first.
  const r = await page.evaluate(() => KD.library.load().then(() => {
    const ex = KD.library.get('free-exercise-db:Barbell_Bench_Press_-_Medium_Grip');
    const list = KD.similar.rank(ex, KD.library.list, { slot: KD.similar.slotOf(ex.key, KD.config.training.slots), needs: KD.config.training.needs,
      has: { none: true, dumbbell: true, machine: true }, isTimed: KD.library.isTimed, points: KD.config.swap.points });
    const plank = KD.library.get('free-exercise-db:Plank');
    const timed = KD.similar.rank(plank, KD.library.list, { isTimed: KD.library.isTimed, points: KD.config.swap.points });
    return { top: list.slice(0, 6).map((x) => x.ex.name), chest: list.slice(0, 6).every((x) => x.ex.primary_muscles.indexOf('chest') >= 0),
      noBarbell: list.every((x) => x.ex.equipment.indexOf('barbell') < 0), timedOnly: timed.every((x) => KD.library.isTimed(x.ex)), n: timed.length };
  }));
  check(r.top[0] === 'Dumbbell Bench Press', 'A bench press suggests the slot\'s own first (' + r.top.slice(0, 3).join(', ') + ')');
  check(r.chest, 'Every top suggestion works the chest');
  check(r.noBarbell, 'Only equipment you have');
  check(r.timedOnly && r.n > 0, 'A timed exercise swaps only for timed ones (' + r.n + ')');

  await page.evaluate(() => KD.prefs.set('units', 'lb'));
  await page.evaluate(() => KD.athlete.save({ birth_year: 1990, sex: 'male', height_cm: 180, weight_kg: 80, goal: 'muscle', experience: 'intermediate',
    days_per_week: 3, session_minutes: 60, equipment: KD.config.training.places.filter((p) => p.id === 'gym')[0].equipment }));
  await go('#program/preview', '#accept-plan');
  await page.click('#accept-plan');
  await page.waitForSelector('.weekdays');

  // Before a workout starts: the day plan's menu swaps too.
  await page.clock.setFixedTime(at(2026, 11, 30, 9));
  await go('#day/2026-11-30', '.dayedit');
  const plan0 = await week(0, 0);
  await page.locator('.dayedit .editrow').nth(1).locator('.more').click();
  await page.waitForSelector('.sheet-btn[data-action="swap"]');
  await page.click('.sheet-btn[data-action="swap"]');
  await page.waitForSelector('#swap-list .swap-row');
  const offered = await page.$$eval('#swap-list .swap-row', (rows) => rows.map((x) => x.dataset.key));
  check(offered.length >= 3 && offered.every((k) => plan0.indexOf(k) < 0), 'Swap offers similar exercises not already in the workout (' + offered.length + ')');
  await page.locator('#swap-list .swap-row').first().click();
  await page.waitForSelector('.sheet-btn[data-action="today"]');
  await page.click('.sheet-btn[data-action="today"]');
  await page.waitForTimeout(400);
  const plan1 = await week(0, 0);
  check(plan1[1] === offered[0] && plan1.length === plan0.length, 'Just this workout: it takes the same place');
  check((await week(1, 0))[1] === plan0[1], 'Next week keeps the planned one');
  check(/Swapped in for/.test(await page.locator('.dayedit .editrow').nth(1).textContent()), 'The day plan marks it swapped');
  check(await page.evaluate(() => !KD.workout.current), 'Swapping did not start the clock');

  // Start it; the workout has the swap, with its own target.
  const p = await page.evaluate(() => KD.programs.active());
  await go('#overview/' + encodeURIComponent('program:' + p.id + ':0:0'), '#start-workout');
  await page.click('#start-workout');
  await page.waitForSelector('#done-set');
  let it = await items();
  check(it[1].key === offered[0] && it[1].swapped, 'The workout starts with the swapped exercise');

  // In the workout, before any set: swap the first one, this workout only.
  await page.click('#swap-exercise');
  await page.waitForSelector('#swap-list .swap-row');
  await page.waitForTimeout(500);
  await shot('1-sheet');
  const pick = await page.locator('#swap-list .swap-row').first().getAttribute('data-key');
  await page.locator('#swap-list .swap-row').first().click();
  await page.waitForSelector('.sheet-btn[data-action="today"]');
  check(/Every .* in this phase/.test(await page.textContent('.sheet-btn[data-action="every"]')), 'Swapping a program exercise asks: just this workout or every week');
  await page.waitForTimeout(500);
  await shot('2-ask');
  await page.click('.sheet-btn[data-action="today"]');
  await page.waitForFunction((k) => KD.workout.current.items[0].exercise_key === k, pick);
  await page.waitForSelector('#current .swapped');
  it = await items();
  check(it[0].key === pick && it.length === plan0.length, 'The first exercise is swapped in place (' + it[0].name + ')');
  check((await week(0, 0))[0] === pick && (await week(1, 0))[0] === plan0[0], 'The day plan follows; next week does not');
  check(await page.isVisible('#swap-exercise') && /Swapped in for/.test(await page.textContent('#current')), 'The card says what it replaced');
  await shot('3-swapped');

  // Two sets, then End exercise: they count, and it moves on.
  await page.waitForTimeout(300);
  for (let i = 0; i < 2; i++) {
    // Sets are ordered by when they were logged: let the fixed clock move on.
    await page.clock.setFixedTime(new Date(at(2026, 11, 30, 9).getTime() + (i + 1) * 60000));
    await page.click('#done-set');
    await page.waitForSelector('#rate .chip');
    await page.locator('#rate .chip').nth(1).click();
    await page.waitForTimeout(250);
  }
  check(!(await page.isVisible('#skip-exercise')) && await page.isVisible('#end-exercise'), 'After a set, End exercise replaces Skip');
  await shot('4-end');
  await page.click('#end-exercise');
  await page.waitForTimeout(400);
  it = await items();
  const sets = await page.evaluate(() => KD.workout.sets().then((l) => l.length));
  check(it[0].sets === 2 && sets === 2, 'Ending keeps both sets and the exercise is done at 2');
  check(await page.evaluate(() => KD.workout.current.cursor) === 1, 'and it moves on to the next one');
  check(/2\/2/.test(await page.locator('.strip .chip').first().textContent()), 'The strip shows it done');

  // One set on the next, then swap every week: the set stays, the new one follows.
  await page.clock.setFixedTime(new Date(at(2026, 11, 30, 9).getTime() + 5 * 60000));
  await page.click('#done-set');
  await page.waitForSelector('#rate .chip');
  await page.locator('#rate .chip').nth(1).click();
  await page.waitForTimeout(250);
  const before = await items();
  await page.click('#swap-exercise');
  await page.waitForSelector('#swap-list .swap-row');
  check(/1 set of it stay/.test(await page.textContent('.sheet-sub')), 'The sheet says logged sets stay');
  const pick2 = await page.locator('#swap-list .swap-row').first().getAttribute('data-key');
  await page.locator('#swap-list .swap-row').first().click();
  await page.waitForSelector('.sheet-btn[data-action="every"]');
  await page.click('.sheet-btn[data-action="every"]');
  await page.waitForTimeout(500);
  it = await items();
  check(it[1].key === before[1].key && it[1].sets === 1 && it[2].key === pick2, 'Its logged set stays; the new one follows it');
  check(it[2].sets === before[1].sets - 1, 'with the sets that were left (' + it[2].sets + ')');
  check(await page.evaluate(() => KD.workout.current.cursor) === 2, 'and the player is on it');
  check((await week(1, 0)).indexOf(pick2) >= 0 && (await week(1, 0)).indexOf(before[1].key) < 0, 'Every week: next week has the new one');

  // Search the library for any exercise.
  await page.click('#swap-exercise');
  await page.waitForSelector('.sheet-btn[data-action="search"]');
  await page.click('.sheet-btn[data-action="search"]');
  await page.waitForSelector('#swap-back');
  check(await page.inputValue('select[name="muscle"]') !== '', 'The library opens on the same muscle');
  const pick3 = await page.locator('#exercise-list .item').nth(3).locator('.title').textContent();
  await page.locator('#exercise-list .item').nth(3).locator('.btn.add').click();
  await page.waitForSelector('.sheet-btn[data-action="today"]');
  await page.click('.sheet-btn[data-action="today"]');
  await page.waitForSelector('#done-set');
  await page.waitForTimeout(300);
  it = await items();
  check(it[2].name === pick3.trim(), 'Picking one in the library swaps it in and goes back (' + pick3.trim() + ')');

  // A workout that is not a program: swaps right away, no question.
  await page.evaluate(() => KD.workout.abandon());
  await page.evaluate(() => KD.workout.start({ name: 'Mine', items: [{ exercise_key: 'free-exercise-db:Barbell_Curl', sets: 3, reps: 10 }] }));
  await go('#workout', '#swap-exercise');
  await page.click('#swap-exercise');
  await page.waitForSelector('#swap-list .swap-row');
  await page.locator('#swap-list .swap-row').first().click();
  await page.waitForTimeout(400);
  it = await items();
  check(it.length === 1 && it[0].key !== 'free-exercise-db:Barbell_Curl' && it[0].sets === 3, 'A plain workout swaps in place (' + it[0].name + ')');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function overlay(browser, base) {
  console.log('\nWorkout overlay and This week (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `overlay-${n}.png`) }); };
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  async function drag(x0, y0, x1, y1, steps = 10, ms = 14) {
    await touch('touchStart', x0, y0);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await page.waitForTimeout(ms); }
    await touch('touchEnd');
    await page.waitForTimeout(450);
  }
  const visible = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && !e.hidden && getComputedStyle(e).display !== 'none'; }, sel);

  await page.goto(base + '/#today');
  await page.waitForSelector('.starter');
  check((await page.locator('#tabs a').allTextContents()).join(',') === 'Home,Friends,Schedule,Notifications,Chat', 'Tabs: Home, Friends, Schedule, Notifications, Chat');
  check(!(await visible('#mini-player')), 'No mini player without a workout');

  await page.locator('.starter', { hasText: 'Dumbbell full body' }).click();
  await page.waitForSelector('#start-workout');
  await page.click('#start-workout');
  await page.waitForSelector('#player-sheet #done-set');
  await page.waitForTimeout(650);
  check(await visible('#player-sheet'), 'Starting a workout slides the player up over the app');
  const look = await page.evaluate(() => {
    const sh = document.getElementById('player-sheet'), cs = getComputedStyle(sh), sc = getComputedStyle(document.getElementById('player-scrim'));
    return { top: sh.getBoundingClientRect().top, radius: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor, app: getComputedStyle(document.body).backgroundColor, scrim: Number(sc.opacity), blur: cs.backdropFilter || cs.webkitBackdropFilter };
  });
  check(look.top >= 30 && look.radius >= 20, 'The sheet stops short of the top with rounded corners (' + look.top + ' px, ' + look.radius + ' px)');
  check(look.bg !== look.app && /rgba/.test(look.bg) && /blur/.test(look.blur), 'It has its own see-through, blurred surface (' + look.bg + ' over ' + look.app + ')');
  check(look.scrim > 0.9, 'and the app behind it is dimmed');
  check(await page.locator('#main #overview-name').count() === 1, 'The screen underneath stays as it was');
  check(await page.locator('#player-sheet .flip.hero').count() === 1 && await page.locator('#player-sheet .progress').count() === 1, 'Full player shows the demo and the workout progress bar');
  await shot('1-full');
  if (SHOTS) { await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(100); await shot('1-full-dark'); await page.emulateMedia({ colorScheme: 'light' }); }

  await page.click('#player-down');
  await page.waitForFunction(() => !KD.overlay.isOpen());
  await page.waitForTimeout(550);
  check(!(await visible('#player-sheet')), 'Minimize tucks the player away');
  check(/#overview\//.test(page.url()), 'and goes back to the screen underneath');
  check(await visible('#mini-player'), 'A mini player stays above the tabs');
  const first = await page.evaluate(() => KD.workout.current.items[0].name);
  check((await page.textContent('#mini-player .mp-title')) === first, 'Mini player names the current exercise (' + first + ')');
  const t1 = await page.textContent('#mini-player .mp-time');
  await page.waitForTimeout(1300);
  check((await page.textContent('#mini-player .mp-time')) !== t1, 'Mini player clock runs (' + t1 + ')');
  check(/Resume/.test(await page.textContent('#main .startbar')), 'Underneath now offers Resume, not a second Start');

  await page.click('#tabs a[data-view="week"]');
  await page.waitForSelector('#week-days');
  check(await page.locator('#week-days .wkday').count() === 7, 'This week lists all seven days');
  check(await visible('#mini-player'), 'The mini player follows you between tabs');
  await page.waitForTimeout(400);
  await shot('2-week-mini');

  // Tap the mini player to open; drag the sheet down to close.
  await page.click('#mini-player');
  await page.waitForSelector('#player-sheet #done-set');
  await page.waitForTimeout(650);
  check(/#workout$/.test(page.url()), 'Tapping the mini player opens the workout');
  await drag(200, 50, 200, 420);
  await page.waitForFunction(() => !KD.overlay.isOpen(), null, { timeout: 2000 }).catch(() => {});
  check(/#week$/.test(page.url()) && !(await page.evaluate(() => KD.overlay.isOpen())), 'Dragging the sheet down tucks it away');
  const mb = await page.locator('#mini-player').boundingBox();
  await drag(200, mb.y + 30, 200, mb.y - 80, 8, 14);
  await page.waitForFunction(() => KD.overlay.isOpen(), null, { timeout: 2000 }).catch(() => {});
  check(await page.evaluate(() => KD.overlay.isOpen()), 'Flicking the mini player up opens it');
  await page.waitForTimeout(650);

  // Log a set, then finish.
  await page.click('#done-set');
  await page.waitForSelector('#sets li');
  await page.click('#finish');
  await page.waitForSelector('#save-workout');
  check(await visible('#player-sheet'), 'Finishing happens in the sheet too');
  await page.click('#save-workout');
  await page.waitForSelector('#summary-done');
  await page.waitForTimeout(400);
  check(!(await page.evaluate(() => KD.overlay.isOpen())) && !(await visible('#mini-player')), 'Saving closes the player and the mini player');
  check(/#history\//.test(page.url()), 'and shows the summary');

  // A deep link to a running workout opens over Today.
  await page.evaluate(() => KD.plans.start({ name: 'Deep link', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 2, reps: 10 }] }));
  const p2 = await ctx.newPage();
  await p2.goto(base + '/#workout');
  await p2.waitForSelector('#player-sheet #done-set');
  check(await p2.locator('#main .starter').count() > 0, 'Opening #workout directly puts Today underneath');
  await p2.click('#player-down');
  await p2.waitForFunction(() => !KD.overlay.isOpen());
  check(/#today$/.test(p2.url()), 'and minimizing lands on Today');
  await p2.click('#mini-player');
  await p2.waitForSelector('#player-sheet #done-set');
  await p2.waitForTimeout(650);
  // Push-ups: bodyweight by default, weight only if added.
  check(await p2.locator('#add-weight').count() === 1 && await p2.locator('input[name="weight"]').count() === 0, 'Push-ups start at bodyweight, with no weight to type');
  await p2.click('#done-set');
  await p2.waitForSelector('#sets li');
  check(/10 reps · bodyweight/.test(await p2.textContent('#sets')), 'A bodyweight set reads "10 reps · bodyweight"');
  await p2.click('#skip-rest');
  await p2.click('#add-weight');
  await p2.waitForSelector('input[name="weight"]');
  await p2.fill('input[name="weight"]', '10');
  await p2.dispatchEvent('input[name="weight"]', 'change');
  await p2.click('#done-set');
  await p2.waitForFunction(() => document.querySelectorAll('#sets li').length === 2);
  check(/10 reps \+ 10 kg/.test(await p2.textContent('#sets')), 'Added weight is logged on top of bodyweight (10 reps + 10 kg)');
  // The last planned set: rate it, then the workout is complete.
  check(await p2.locator('#done-set').count() === 0 && await p2.locator('#all-done').count() === 1, 'After the last planned set it stops asking for more');
  await p2.click('#rate button[data-value="hard"]');
  await p2.waitForSelector('#workout-complete');
  check(/#workout\/finish$/.test(p2.url()) && /Workout complete/.test(await p2.textContent('#player-sheet h1')), 'Rating the last set goes to Workout complete');
  check(!(await p2.evaluate(() => KD.workout.current.rest_until)), 'with no rest timer left running');
  await p2.click('#save-workout');
  await p2.waitForSelector('#summary-done');
  check(/#history\//.test(p2.url()), 'then saving shows the summary');

  // A single timed exercise (a 15 min bike): a clock, not sets.
  await p2.evaluate(() => KD.plans.start({ name: 'Off day', items: [{ exercise_key: 'free-exercise-db:Recumbent_Bike', sets: 1, duration_s: 900 }] }));
  await p2.goto(base + '/#workout');
  await p2.waitForSelector('#player-sheet #timed-clock');
  await p2.waitForTimeout(650);
  check(await p2.locator('#done-set').count() === 0 && /Start/.test(await p2.textContent('#clock-start')), 'A single timed exercise shows a clock with Start, not "Done set 1"');
  check(/0:00/.test(await p2.textContent('#tc-now')) && /15:00/.test(await p2.textContent('#tc-total')), 'It reads 0:00 / 15:00 before it starts');
  check(!(await p2.evaluate(() => KD.workout.current.clock)), 'Opening it never starts the exercise clock');
  check(/Target 15 min/.test(await p2.textContent('#current .sub')), 'The target reads "15 min", not "1 x 900 s"');
  // Type 30 minutes straight in.
  await p2.click('input[name="duration-min"]');
  await p2.keyboard.type('30');
  check((await p2.textContent('#tc-total')) === '/ 30:00', 'Typing 30 in the minutes box makes it 30:00 (' + await p2.textContent('#tc-total') + ')');
  check(await p2.evaluate(() => getComputedStyle(document.querySelector('input[name="duration-min"]')).webkitUserSelect || getComputedStyle(document.querySelector('input[name="duration-min"]')).userSelect) !== 'none', 'Number boxes stay typeable on iOS (no user-select: none)');
  await p2.click('input[name="duration-sec"]');
  await p2.click('#clock-start');
  await p2.waitForSelector('#clock-finish');
  // Wind the clock forward 5:45 by moving its start back.
  await p2.evaluate(() => { const c = KD.workout.current.clock; c.from -= 345; return KD.workout.patch({}); });
  await p2.waitForTimeout(600);
  check(/^5:4[5-7]$/.test(await p2.textContent('#tc-now')) && /to go/.test(await p2.textContent('#tc-note')), 'Running, it shows elapsed of total (' + await p2.textContent('#tc-now') + ' / 30:00) and time to go');
  await p2.click('#clock-pause');
  await p2.waitForSelector('#timed-clock.paused');
  const held = await p2.textContent('#tc-now');
  await p2.waitForTimeout(1200);
  check((await p2.textContent('#tc-now')) === held && /Resume/.test(await p2.textContent('#clock-pause')), 'Pause holds the clock');
  await p2.click('#clock-pause');
  await p2.click('#player-down');
  await p2.waitForFunction(() => !KD.overlay.isOpen());
  await p2.waitForTimeout(600);
  check(/of 30:00/.test(await p2.textContent('#mini-player .mp-label')) && /^5:4/.test(await p2.textContent('#mini-player .mp-time')), 'The mini player shows the bike clock (' + await p2.textContent('#mini-player .mp-time') + ' ' + await p2.textContent('#mini-player .mp-label') + ')');
  check(!/Set 1 of 1/.test(await p2.textContent('#mini-player .mp-sub')), 'and no "Set 1 of 1"');
  await p2.click('#mini-player');
  await p2.waitForSelector('#clock-finish');
  await p2.waitForTimeout(650);
  await p2.evaluate(() => { const c = KD.workout.current.clock; c.from -= 1800; return KD.workout.patch({}); });
  await p2.waitForSelector('#timed-clock.reached');
  check(/Time is up/.test(await p2.textContent('#tc-note')) && await p2.evaluate(() => KD.workout.current.clock.alerted), 'At the target it says time is up (and beeps once), and keeps counting');
  await p2.click('#clock-finish');
  await p2.waitForSelector('#workout-complete');
  const bike = await p2.evaluate(async () => (await KD.workout.sets())[0].duration_s);
  check(bike >= 2140 && bike < 2160, 'Finish logs the time on the clock (' + bike + ' s) and goes to Workout complete');
  await p2.click('#save-workout');
  await p2.waitForSelector('#summary-done');

  // Several timed sets, typed without the clock; editing a set takes min:sec.
  await p2.evaluate(() => KD.plans.start({ name: 'Planks', items: [{ exercise_key: 'free-exercise-db:Plank', sets: 2, duration_s: 45 }] }));
  await p2.goto(base + '/#workout');
  await p2.waitForSelector('#player-sheet #timed-clock');
  await p2.waitForTimeout(650);
  check(/Set 1 of 2/.test(await p2.textContent('#timed-clock')) && /Target 2 x 45 s/.test(await p2.textContent('#current .sub')), 'Several timed sets count as sets (Set 1 of 2, 2 x 45 s)');
  await p2.fill('input[name="duration-sec"]', '50');
  await p2.click('#log-time');
  await p2.waitForSelector('#sets li');
  check(/50 s/.test(await p2.textContent('#sets')), 'A typed time logs without the clock (50 s)');
  await p2.locator('#sets li .what').first().click();
  await p2.waitForSelector('.sheet input[name="edit-duration-min"]');
  await p2.fill('.sheet input[name="edit-duration-min"]', '1');
  await p2.fill('.sheet input[name="edit-duration-sec"]', '5');
  await p2.click('.sheet-btn[data-action="save"]');
  await p2.waitForFunction(async () => (await KD.workout.sets())[0].duration_s === 65);
  await p2.waitForFunction(() => /1:05/.test(document.querySelector('#sets').textContent), null, { timeout: 3000 }).catch(() => {});
  check(/1:05/.test(await p2.textContent('#sets')), 'Editing a timed set takes minutes and seconds (1:05)');
  await p2.evaluate(() => KD.workout.abandon());
  await p2.close();

  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(sw <= 0, 'No horizontal scroll (' + sw + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function stats(browser, base) {
  console.log('\nDashboard, workout visualized and Profile (phone)');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `stats-${n}.png`), fullPage: true }); };
  await page.clock.setFixedTime(new Date(2026, 11, 3, 12));   // Thursday 3 December 2026
  await page.goto(base + '/#stats');
  await page.waitForSelector('#dashboard-empty');
  check(/#dashboard$/.test(page.url()), 'The old stats address opens the Dashboard');
  check(true, 'With no workouts, the Dashboard explains what will show');

  // Five weeks of squats and bench, getting stronger, three workouts most weeks.
  await page.evaluate(async () => {
    const S = 'free-exercise-db:Barbell_Squat', B = 'free-exercise-db:Barbell_Bench_Press_-_Medium_Grip', P = 'free-exercise-db:Pushups';
    const sessions = [], sets = [];
    let n = 0;
    for (let w = 4; w >= 0; w--) {
      for (const d of (w === 2 ? [0] : [0, 2, 4])) {
        const day = new Date(2026, 10, 30 - 7 * w + d, 18);
        if (day > new Date(2026, 11, 3, 12)) continue;
        const id = 'stat-' + (++n);
        sessions.push({ id, name: 'Session ' + n, status: 'done', items: [], started_at: day.toISOString(), ended_at: day.toISOString(), active_seconds: 3000, paused_seconds: 0 });
        const kg = 60 + n * 2.5;
        for (let i = 1; i <= 3; i++) {
          sets.push({ id: id + '-s' + i, session_id: id, item_id: 'a', exercise_key: S, exercise_name: 'Barbell Squat', set_no: i, reps: 8, weight: kg, rir: 2, done_at: new Date(day.getTime() + i * 60000).toISOString() });
          sets.push({ id: id + '-b' + i, session_id: id, item_id: 'b', exercise_key: B, exercise_name: 'Barbell Bench Press - Medium Grip', set_no: i, reps: 8, weight: kg - 20, rir: 2, done_at: new Date(day.getTime() + (3 + i) * 60000).toISOString() });
          sets.push({ id: id + '-p' + i, session_id: id, item_id: 'c', exercise_key: P, exercise_name: 'Pushups', set_no: i, reps: 15, weight: null, rir: null, done_at: new Date(day.getTime() + (6 + i) * 60000).toISOString() });
          // Curls in two early workouts: a weighted lift that is not a core lift.
          if (n <= 2) sets.push({ id: id + '-c' + i, session_id: id, item_id: 'd', exercise_key: 'free-exercise-db:Dumbbell_Bicep_Curl', exercise_name: 'Dumbbell Bicep Curl', set_no: i, reps: 10, weight: 12 + n, rir: 2, done_at: new Date(day.getTime() + (9 + i) * 60000).toISOString() });
        }
      }
    }
    await KD.db.put('sessions', sessions);
    await KD.db.put('session_sets', sets);
  });
  const L = await page.evaluate(async () => {
    const st = KD.insights.compute(await KD.workout.history(), await KD.db.all('session_sets'), KD.library.get, Date.now());
    return { workouts: st.totals.workouts, cur: st.streak.current, best: st.streak.best, weeks: st.weeks.map((w) => w.workouts).join(','),
      top: st.records[0].name, liftUp: st.lifts[0].change > 0, recent: st.recent.length, fav: st.favoriteDay, muscles: st.muscles.map((m) => m.label).join(',') };
  });
  check(L.workouts === 12, 'Counts every finished workout (' + L.workouts + ')');
  check(L.weeks === '0,0,0,3,3,1,3,2', 'Workouts per week, oldest first (' + L.weeks + ')');
  check(L.cur === 5 && L.best === 5, 'Week streak counts weeks in a row with a workout (' + L.cur + ', best ' + L.best + ')');
  check(L.top === 'Barbell Squat' && L.liftUp, 'Records and strength trends find the top lift going up');
  check(L.recent >= 2, 'New bests this month are listed (' + L.recent + ')');
  check(L.fav === 0, 'Favourite day is Monday');
  check(/Legs/.test(L.muscles) && /Chest/.test(L.muscles), 'Muscle balance groups sets (' + L.muscles + ')');

  await page.evaluate(() => KD.athlete.save({ sex: 'male', weight_kg: 80, birth_year: 1990, goal: 'strength', experience: 'intermediate', days_per_week: 3, session_minutes: 60, equipment: ['barbell', 'dumbbell', 'none'] }));
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('#viz-latest');
  check((await page.locator('#tabs a').allTextContents()).join(',') === 'Home,Friends,Schedule,Notifications,Chat', 'Tabs: Home, Friends, Schedule, Notifications, Chat');
  check(await page.locator('#viz-latest .vz-flow path').count() > 3, 'The latest workout shows a small session-flow preview');
  check(await page.locator('#viz-others .vizchip').count() >= 5, 'Earlier workouts can be visualized too');
  check(await page.locator('#dashboard-kpis .kpi').count() === 4, 'Four headline numbers');
  check(await page.locator('#range button.on').getAttribute('data-value') === '3m', 'Lift progress starts at 3 months');
  check(await page.locator('#lift-progress .db-lift:not(.empty)').count() === 2, 'Core lifts shows squat and bench, not the curls');
  check(await page.locator('#lift-progress .db-lift.empty[data-core="deadlift"]').count() === 1, 'and a line for deadlift, not logged yet');
  check(/Core lifts/.test(await page.textContent('#lift-progress h3')), 'The section is called Core lifts');
  check(/Across your lifts: \+/.test(await page.textContent('#lift-avg')), 'and the average change across lifts (' + (await page.textContent('#lift-avg')) + ')');
  const pct3 = await page.locator('#lift-progress .pct').first().textContent();
  await page.click('#range button[data-value="1m"]');
  await page.waitForFunction(() => /range=1m/.test(location.hash) && (document.querySelector('#range button.on') || {dataset: {}}).dataset.value === '1m');
  const pct1 = await page.locator('#lift-progress .pct').first().textContent();
  check(pct1 !== pct3, 'Changing the range changes the numbers (' + pct3 + ' over 3 months, ' + pct1 + ' over 1)');
  check(await page.locator('#strength-ratio .hbar').count() === 2 && /×/.test(await page.textContent('#strength-ratio')), 'Strength for your size shows multiples of body weight');
  check(await page.locator('#chart-weeks .col').count() === 8 && await page.locator('#chart-volume .col').count() === 8, 'Eight weeks of workouts and volume');
  await page.locator('#chart-weeks .col').nth(4).click();
  check(/Week of .*: 3 workouts/.test(await page.textContent('#chart-weeks .chart-readout')), 'Tapping a week shows its number');
  check(await page.locator('#stats-records .item').count() === 2, 'Personal records list only tracked lifts');
  check(!/Curl/.test(await page.textContent('#dashboard-kpis')) && !/Curl/.test(await page.textContent('main')), 'Lifts you do not track stay off the Dashboard');
  check(await page.locator('#stats-muscles .hbar').count() >= 2, 'Muscle balance bars');
  await page.waitForTimeout(400);
  await shot('1-dashboard');

  // Choose lifts: add the curls.
  await page.click('#choose-lifts');
  await page.waitForSelector('#lift-pick .switchrow');
  check(await page.locator('#lift-pick .switchrow').count() === 3, 'Choose lifts lists every weighted lift you logged');
  check(await page.locator('#lift-pick .switchrow input:checked').count() === 2, 'with the core lifts already on');
  await page.click('#lift-pick .switchrow[data-key="free-exercise-db:Dumbbell_Bicep_Curl"] input');
  await shot('1b-choose-lifts');
  await page.click('.sheet-btn[data-action="done"]');
  await page.click('#range button[data-value="all"]');
  await page.waitForFunction(() => document.querySelectorAll('#lift-progress .db-lift:not(.empty)').length === 3);
  check(/Added/.test(await page.textContent('#lift-progress .db-lift[data-key="free-exercise-db:Dumbbell_Bicep_Curl"]')), 'An added lift joins the chart, marked Added');
  check(await page.locator('#stats-records .item').count() === 3, 'and its record shows');
  await page.evaluate(() => KD.library.setTracked('free-exercise-db:Dumbbell_Bicep_Curl', false));
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForFunction(() => document.querySelectorAll('#lift-progress .db-lift:not(.empty)').length === 2);
  check(true, 'Taking it off again removes it');
  await page.click('#open-progress');
  await page.waitForSelector('a.card.tap[href^="#history/"]');
  check(await page.locator('#tabs a.on, #tabs a[aria-current="page"]').first().getAttribute('data-view') === 'today', 'Progress opens under the tab the Dashboard was opened from');
  await page.goBack();
  await page.waitForSelector('#viz-latest');

  // Your workout, visualized.
  await page.click('#viz-latest');
  await page.waitForSelector('#viz-lanes');
  check(await page.locator('#viz-flow .vz-legend .vz-key').count() === 3, 'Session flow has a key for each exercise');
  check(await page.locator('#viz-lanes .vz-lane').count() === 3 && await page.locator('#viz-lanes .vz-dot').count() === 9, 'The timeline has a lane per exercise and a dot per set');
  await page.locator('#viz-lanes .vz-hit').nth(4).click();
  check(/Barbell Bench Press.*set 2: 8 reps @/.test(await page.textContent('.vz-readout')), 'Tapping a set tells you what it was (' + (await page.textContent('.vz-readout')) + ')');
  check(await page.locator('#viz-sets .vz-bar').count() === 9, 'Set by set draws a bar per set');
  check(/\+\d+% vs last time/.test(await page.textContent('#viz-sets')), 'and compares the top set with last time');
  check(/Heaviest set: Barbell Squat/.test(await page.textContent('#viz-notes')), 'Worth knowing points out the heaviest set');
  await page.waitForTimeout(1600);
  await shot('2-viz');
  if (SHOTS) { await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(200); await shot('2-viz-dark'); await page.emulateMedia({ colorScheme: 'light' }); }

  // Profile: who you are, and what friends will see.
  await menu(page, 'profile');
  await page.waitForSelector('#friend-card');
  check(/12/.test(await page.textContent('#friend-card .sc-big')), 'Profile previews the card friends will see');
  check(await page.locator('#share .switchrow').count() === 7, 'Each part of it has its own switch, body stats included');
  check(await page.locator('#friend-card .fc-body').count() === 0, 'Height, weight and age are off until you turn them on');
  check(await page.locator('.switchrow[data-share="height"] input:checked').count() === 0 && /Not in your setup answers/.test(await page.textContent('.switchrow[data-share="height"]')), 'Height says when there is no answer yet');
  await page.click('.switchrow[data-share="weight"] input');
  await page.waitForSelector('#fc-weight');
  check(/80 kg/.test(await page.textContent('#fc-weight')), 'Turning on body weight puts it on the card');
  await page.click('.switchrow[data-share="age"] input');
  await page.waitForSelector('#fc-age');
  check(/36 years old/.test(await page.textContent('#fc-age')), 'and age is worked out from the birth year');
  check(await page.evaluate(() => KD.prefs.get('share').weight === true && KD.prefs.get('share').age === true), 'Body stat switches are remembered');
  check(!/Curl/.test(await page.textContent('#friend-card')), 'Top lifts on the card come from tracked lifts');
  await page.click('.switchrow[data-share="lifts"] input');
  await page.waitForFunction(() => !document.querySelector('#friend-card .sc-lifts'));
  check(await page.evaluate(() => KD.prefs.get('share').lifts) === false, 'Switching off top lifts hides them from the card and remembers it');
  await page.click('.switchrow[data-share="streak"] input');
  await page.waitForFunction(() => !/week streak/.test(document.querySelector('#friend-card').textContent));
  check(true, 'Switching off the streak takes it off the card');
  await shot('3-profile');

  // Body weight: logged straight from Profile.
  check(await page.locator('#log-body-weight').isVisible(), 'Profile has a Log body weight button');
  await page.click('#log-body-weight');
  await page.waitForSelector('.sheet input[name="weigh-in"]');
  await page.fill('.sheet input[name="weigh-in"]', '81.5');
  await page.click('.sheet-btn[data-action="save-weigh-in"]');
  await page.waitForFunction(() => /81\.5 kg/.test((document.querySelector('#me-weight-now') || {}).textContent || ''));
  check(/Logged today/.test(await page.textContent('#me-weight')), 'Profile shows the new body weight, logged today');
  check(await page.evaluate(async () => (await KD.athlete.get()).weight_kg) === 81.5, 'and it updates the setup answers');
  // Pounds come back exactly as typed (193 lb was showing 192.9 lb), and a
  // day keeps one weigh-in: logging again changes it.
  const lbTrip = await page.evaluate(async () => {
    const bad = [];
    for (let t = 1000; t <= 4000; t += 7) {
      const lb = t / 10;
      const row = await KD.goals.weighIn(KD.units.fromDisplay(lb, 'lb'), null, true);
      if (KD.units.toDisplay(row.weight_kg, 'lb') !== lb) bad.push(lb);
    }
    return { bad, count: (await KD.db.all('weigh_ins')).length };
  });
  check(lbTrip.bad.length === 0, 'Body weights typed in lb (100.0 to 400.0) show back as typed' + (lbTrip.bad.length ? ': ' + lbTrip.bad.slice(0, 5).join(', ') : ''));
  check(lbTrip.count === 1, 'Logging again the same day changes that day\'s weigh-in (' + lbTrip.count + ')');
  const tidied = await page.evaluate(async () => {
    const at = new Date().toISOString();
    for (let i = 0; i < 3; i++) await KD.db.put('weigh_ins', { id: KD.util.uuid(), weight_kg: 87.5, measured_at: new Date(Date.now() - (i + 1) * 60000).toISOString() });
    const list = await KD.goals.weighIns();
    return [list.length, (await KD.db.all('weigh_ins')).length, list[0].weight_kg !== 87.5];
  });
  check(tidied.join() === '1,1,true', 'Extra weigh-ins on one day are removed, keeping the latest (' + tidied.join() + ')');
  await page.evaluate(() => KD.goals.weighIn(81.5, null, true));

  // Setup answers: see them all, change one.
  await page.click('#answers-link');
  await page.waitForSelector('#answers-list');
  check(await page.locator('#answers-list .answer').count() === 6, 'Setup answers lists all six');
  check(/Born 1990 · Male/.test(await page.textContent('#answers-list')) && /3 days a week · 60 min each/.test(await page.textContent('#answers-list')), 'with each answer in plain words');
  await page.click('.answer[data-step="schedule"]');
  await page.waitForSelector('#setup-schedule');
  check(await page.locator('.progress.steps').count() === 0 && (await page.textContent('#setup-next')) === 'Done', 'Changing one answer shows just that question, with Done');
  await page.click('#setup-schedule .seg button[data-value="4"]');
  await page.click('#setup-next');
  await page.waitForSelector('#answers-list');
  check(/4 days a week/.test(await page.textContent('#answers-list')), 'Done goes back to the list with the new answer');
  check(await page.locator('#start-over').count() === 1, 'Starting over is still there');
  await shot('4-answers');

  // The library moved: one tap from Today.
  await page.click('#tabs a[data-view="today"]');
  await page.click('#open-library');
  await page.waitForSelector('#exercise-list .item');
  check(/#library$/.test(page.url()), 'Today opens the exercise library');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(sw <= 0, 'No horizontal scroll (' + sw + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function goals(browser, base) {
  console.log('\nGoals (phone, fake Supabase)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  await ctx.addInitScript(fake);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', `goals-${n}.png`), fullPage: true }); };
  const S = 'free-exercise-db:Barbell_Squat';
  await page.clock.setFixedTime(new Date(2026, 11, 3, 12));   // Thursday 3 December 2026
  await page.goto(base + '/#goals');
  await page.waitForSelector('#goals-empty');
  check(true, 'Goals explains itself when there are none');
  check(await page.evaluate(() => document.querySelector('a.back').getAttribute('href')) === '#me', 'Goals sits under Profile');

  // Rules, worked out without the screen.
  const L = await page.evaluate(async (S) => {
    await KD.prefs.set('units', 'lb');
    const R = KD.goalRules;
    const ses = (id, d, status) => ({ id, status: status || 'done', started_at: new Date(2026, 10, d, 18).toISOString(), ended_at: new Date(2026, 10, d, 19).toISOString() });
    const set = (sid, reps, kg, d) => ({ id: sid + reps + kg, session_id: sid, exercise_key: S, reps, weight: kg, done_at: new Date(2026, 10, d, 18, 30).toISOString() });
    const now = new Date(2026, 11, 3, 12).getTime();
    const base = { sessions: [ses('a', 20), ses('b', 27), ses('x', 28, 'abandoned')], sets: [set('a', 5, 100, 20), set('b', 5, 105, 27), set('b', 3, 112, 27), set('x', 5, 115, 28)], weighIns: [], units: 'lb', now };
    const lift = { kind: 'lift', status: 'active', starts_on: '2026-11-25', target: { exercise_key: S, exercise_name: 'Barbell Squat', reps: 5, weight_kg: 110, start: 100 } };
    const l1 = R.evaluate(lift, base);
    const hitCtx = Object.assign({}, base, { sets: base.sets.concat([set('b', 6, 110, 27)]) });
    const l2 = R.evaluate(lift, hitCtx);
    const old = R.evaluate(Object.assign({}, lift, { starts_on: '2026-11-28' }), hitCtx);
    const reps = R.evaluate({ kind: 'lift', starts_on: '2026-11-01', target: { exercise_key: S, reps: 15, weight_kg: null, start: 10 } },
      Object.assign({}, base, { sets: [set('a', 12, null, 20)] }));
    const wk = (days) => days.map((d, i) => ses('w' + i, d));
    const weekly = { kind: 'consistency', status: 'active', starts_on: '2026-11-16', target: { mode: 'weekly', per_week: 3, weeks: 2 } };
    const short = R.evaluate(weekly, Object.assign({}, base, { sessions: wk([16, 18, 20, 23, 25, 30]).concat([ses('d1', 30), ses('d2', 30)]) }));
    const two = R.evaluate(weekly, Object.assign({}, base, { sessions: wk([16, 18, 20, 23, 25, 27]) }));
    const midweek = R.evaluate(Object.assign({}, weekly, { starts_on: '2026-11-18' }), Object.assign({}, base, { sessions: wk([19, 23, 24, 25]) }));
    const total = R.evaluate({ kind: 'consistency', starts_on: '2026-11-20', target: { mode: 'total', workouts: 5 } }, Object.assign({}, base, { sessions: wk([19, 20, 22, 24, 26]).concat([ses('ab', 27, 'abandoned')]) }));
    const body = { kind: 'body', status: 'active', starts_on: '2026-11-01', target: { direction: 'lose', start_kg: 90, weight_kg: 85 } };
    const b1 = R.evaluate(body, Object.assign({}, base, { weighIns: [{ weight_kg: 89, measured_at: new Date(2026, 10, 10).toISOString() }, { weight_kg: 88, measured_at: new Date(2026, 10, 20).toISOString() }] }));
    const late = R.status({ status: 'active', due_on: '2026-12-01' }, { done: false }, now);
    const onTime = R.status({ status: 'active', due_on: '2026-12-03' }, { done: false }, now);
    return { l1, l2, old, reps, short, two, midweek, total, b1, late, onTime,
      bodyNow: KD.units.format(88, 'lb'), bodyGoal: KD.units.format(85, 'lb'), bodyStart: KD.units.format(90, 'lb'),
      title: R.title('lift', lift.target, 'lb'), titleBody: R.title('body', body.target, 'lb'), titleW: R.title('consistency', weekly.target, 'lb') };
  }, S);
  check(!L.l1.done && Math.abs(L.l1.pct - 0.5) < 0.01 && /Best 231.5 lb x 5/.test(L.l1.line), 'Lift goal: best weight for the target reps, half way from where you started (' + L.l1.line + ')');
  check(L.l2.done && L.l2.pct === 1, 'A set at the target weight for the reps hits it');
  check(!L.old.done, 'Sets from before the goal was set do not count as hitting it');
  check(Math.abs(L.reps.pct - 0.4) < 0.01 && /12 reps/.test(L.reps.line), 'Reps-only goal counts reps in a set');
  check(L.l1.share && !/to go/.test(L.l1.share), 'Friends see the best so far, not how far to go');
  check(L.short.have === 1 && !L.short.done, 'Weekly goal: a short week starts the count again (' + L.short.line + ')');
  check(L.two.done && L.two.pct === 1, 'Two full weeks in a row hits it');
  check(L.midweek.have === 1, 'The week a goal starts in never breaks the run');
  check(L.total.have === 4 && Math.abs(L.total.pct - 0.8) < 0.01, 'Total goal counts finished workouts from the start, not discarded ones (' + L.total.line + ')');
  check(Math.abs(L.b1.pct - 0.4) < 0.01 && /Lost 4.4 lb of 11 lb/.test(L.b1.share), 'Body weight goal: progress from weigh-ins (' + L.b1.share + ')');
  check([L.bodyNow, L.bodyGoal, L.bodyStart].every((w) => L.b1.share.indexOf(w) < 0), 'Friends never see a body weight, only the change');
  check(L.late === 'missed' && L.onTime === 'active', 'A goal past its date is missed; on the day it is still open');
  check(L.title === 'Barbell Squat: 242.5 lb x 5' && L.titleBody === 'Lose 11 lb' && L.titleW === '3 workouts a week for 2 weeks', 'Titles say the target plainly (' + [L.title, L.titleBody, L.titleW].join('; ') + ')');

  // A squat history to set a goal against.
  await page.evaluate(async (S) => {
    const day = new Date(2026, 10, 26, 18).toISOString();
    await KD.db.put('sessions', [{ id: 'g-1', name: 'Legs', status: 'done', items: [], started_at: day, ended_at: day, active_seconds: 3000, paused_seconds: 0 }]);
    await KD.db.put('session_sets', [{ id: 'g-1-1', session_id: 'g-1', item_id: 'a', exercise_key: S, exercise_name: 'Barbell Squat', set_no: 1, reps: 5, weight: 100, rir: 2, done_at: day }]);
  }, S);

  // Set a lift goal.
  await page.goto(base + '/#goal/new');
  await page.waitForSelector('#goal-kinds');
  check(await page.locator('#goal-kinds .card').count() === 3, 'Three kinds of goal: lift, consistency, body weight');
  await page.waitForTimeout(SHOTS ? 900 : 0);
  await shot('1-kinds');
  await page.click('#goal-kinds [data-kind="lift"]');
  await page.waitForSelector('#goal-form');
  await page.click('#save-goal');
  check(/Pick an exercise/.test(await page.textContent('#goal-error')), 'Saving without an exercise says what is missing');
  await page.click('#goal-exercise .chip[data-key="' + S + '"]');
  await page.waitForSelector('#goal-exercise .chip.on');
  check(/Your heaviest set: 220.5 lb x 5/.test(await page.textContent('#goal-context')), 'Your own numbers show for context');
  check((await page.inputValue('input[name="goal-weight"]')) === '' && (await page.inputValue('input[name="goal-reps"]')) === '', 'No target is suggested: weight and reps start empty');
  check(!/suggest|recommend/i.test(await page.textContent('#main')), 'Nothing on the form suggests a target');
  await page.fill('input[name="goal-search"]', 'pull');
  await page.waitForFunction(() => document.querySelectorAll('#goal-exercise .chip').length > 2);
  check(await page.locator('#goal-exercise .chip.on').count() === 1, 'Searching keeps the chosen exercise');
  await page.fill('input[name="goal-weight"]', '225');
  await page.fill('input[name="goal-reps"]', '5');
  await shot('2-lift-form');
  await page.click('#save-goal');
  await page.waitForSelector('#goal-hero');
  const liftId = await page.evaluate(() => KD.nav.route().arg);
  check((await page.textContent('#goal-title')) === 'Barbell Squat: 225 lb x 5', 'The goal is set and opens (' + (await page.textContent('#goal-title')) + ')');
  check(/Best 220.5 lb x 5, 4.5 lb to go/.test(await page.textContent('#goal-line')), 'It shows the best so far and what is left');
  check(await page.locator('#goal-preview').count() === 1 && /working toward a goal/.test(await page.textContent('#goal-preview')), 'Shared by default, with a preview of what friends see');
  const lg = await page.evaluate((id) => KD.goals.get(id), liftId);
  check(lg.visibility === 'members' && lg.status === 'active' && Math.abs(lg.target.start - 100) < 0.01, 'Saved shared, open, starting from your best');
  check(lg.public && lg.public.line && !('need' in lg.public) && lg.progress.need, 'Friends get a percent and a line; the numbers stay in progress');
  await page.waitForTimeout(SHOTS ? 900 : 0);
  await shot('3-goal');

  // Hit it in a workout: a toast right away, then a celebration.
  await page.evaluate(async (S) => { await KD.workout.start({ name: 'Squat day', items: [{ exercise_key: S, sets: 2, reps: 5 }] }); }, S);
  await page.goto(base + '/#workout');
  await page.waitForSelector('#player-sheet #done-set');
  for (const [n, v] of [['weight', '225'], ['reps', '5']]) {
    await page.fill('#player-sheet input[name="' + n + '"]', v);
    await page.dispatchEvent('#player-sheet input[name="' + n + '"]', 'change');
  }
  await page.click('#player-sheet #done-set');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Goal hit/.test(t.textContent)), null, { timeout: 4000 }).catch(() => {});
  check(await page.evaluate(() => [...document.querySelectorAll('.toast')].some((t) => /(Hell yeah|Killing it|LFG)\. Goal hit: Barbell Squat: 225 lb x 5/.test(t.textContent))), 'Logging the set that hits it says so mid-workout');
  const hit = await page.evaluate((id) => KD.goals.get(id), liftId);
  check(hit.status === 'achieved' && hit.achieved_at && hit.public.pct === 1, 'The goal is marked hit, with when');
  await page.goto(base + '/#workout/finish');
  await page.waitForSelector('#save-workout');
  await page.click('#save-workout');
  await page.waitForSelector('.goalhit');
  check(/Goal hit/.test(await page.textContent('.goalhit')) && /(Hell yeah|Killing it|LFG)\. Applause incoming\./.test(await page.textContent('.goalhit')), 'The workout summary celebrates the goal, in Kindred\'s voice');
  await shot('4-summary');
  await page.click('.goalhit');
  await page.waitForSelector('#goal-hero.party');
  check(await page.locator('#goal-hero .confetti i').count() > 10, 'Opening it plays the celebration');
  check(/Hit /.test(await page.textContent('#goal-meta')) && /hit a goal/.test(await page.textContent('#goal-preview')), 'It shows when, and the post friends will see');
  check(/double tap/.test(await page.textContent('#goal-preview')), 'and says friends cheer with a double tap');
  await page.waitForTimeout(900);
  await shot('5-hit');

  // Body weight goal: private numbers, the change for friends.
  await page.goto(base + '/#goal/new?kind=body');
  await page.waitForSelector('#goal-form');
  check((await page.inputValue('input[name="goal-target"]')) === '', 'No goal weight is suggested');
  await page.fill('input[name="goal-start"]', '200');
  await page.fill('input[name="goal-target"]', '210');
  await page.click('#save-goal');
  check(/not below/.test(await page.textContent('#goal-error')), 'A goal weight above your weight is not a loss');
  await page.fill('input[name="goal-target"]', '190');
  await page.click('#save-goal');
  await page.waitForSelector('#weigh-ins');
  const bodyId = await page.evaluate(() => KD.nav.route().arg);
  check((await page.textContent('#goal-title')) === 'Lose 10 lb', 'Body goal is titled by the change (' + (await page.textContent('#goal-title')) + ')');
  await page.clock.setFixedTime(new Date(2026, 11, 4, 8, 0));   // weighed in the next morning (one weigh-in a day)
  await page.click('#log-weight');
  await page.waitForSelector('input[name="weigh-in"]');
  await page.fill('input[name="weigh-in"]', '196');
  await page.click('.sheet-btn[data-action="save-weigh-in"]');
  await page.waitForFunction(() => /Now 196 lb/.test((document.querySelector('#goal-line') || {}).textContent || ''));
  const prev = await page.textContent('#goal-preview');
  check(/Lost 4 lb of 10 lb/.test(prev), 'Friends see the change (' + prev.replace(/\s+/g, ' ') + ')');
  check(!/196|200|190/.test(prev), 'and never the weight itself');
  check(await page.locator('#weigh-ins .item').count() === 2, 'Weigh-ins are listed');
  const bw = await page.evaluate(async () => ({ a: (await KD.athlete.get()).weight_kg }));
  check(Math.abs(KD_round(bw.a * 2.20462262) - 196) < 0.2, 'The newest weigh-in updates your body weight');
  await page.waitForTimeout(SHOTS ? 900 : 0);
  await shot('6-body');
  await page.click('#goal-sharing input[name="goal-share"]');
  await page.waitForFunction(() => !document.querySelector('#goal-preview'));
  check(await page.evaluate((id) => KD.goals.get(id).then((g) => g.visibility), bodyId) === 'private', 'A goal can be made private');

  // Consistency goal.
  await page.goto(base + '/#goal/new?kind=consistency');
  await page.waitForSelector('#goal-mode');
  await page.click('#goal-mode button[data-value="total"]');
  await page.fill('input[name="goal-workouts"]', '12');
  await page.fill('input[name="goal-due"]', '2026-12-31');
  await page.click('#save-goal');
  await page.waitForSelector('#goal-hero');
  check((await page.textContent('#goal-title')) === '12 workouts' && /By .*Dec 31/.test(await page.textContent('#goal-meta')), 'Consistency goal with a date (' + (await page.textContent('#goal-meta')) + ')');
  await page.click('#edit-goal');
  await page.waitForSelector('#goal-form');
  check((await page.inputValue('input[name="goal-workouts"]')) === '12', 'Changing a goal starts from its target');
  await page.fill('input[name="goal-workouts"]', '10');
  await page.click('#save-goal');
  await page.waitForFunction(() => /^10 workouts$/.test((document.querySelector('#goal-title') || {}).textContent || ''));
  check(true, 'and saves the new target');

  // Where goals show.
  await page.goto(base + '/#me');
  await page.waitForSelector('#me-goals');
  check(await page.locator('#me-goals .goalcard').count() === 2 && /See all 3/.test(await page.textContent('#all-goals')), 'Profile shows open goals and links to all');
  check(await page.locator('#me-goals .gpriv').count() === 1 && await page.locator('#me-goals .gshared').count() === 1, 'each marked Shared or Private');
  await page.goto(base + '/#dashboard');
  await page.waitForSelector('#goal-strip');
  check(await page.locator('#goal-strip .goalchip:not(.add)').count() === 2, 'Dashboard shows open goals at a glance');
  await page.goto(base + '/#goals');
  await page.waitForSelector('#goals-achieved');
  check(await page.locator('#goals-active .goalcard').count() === 2 && await page.locator('#goals-achieved .goalcard').count() === 1, 'Goals lists open goals, then the ones hit');
  check(!/—/.test(await page.textContent('body')), 'No em dashes');
  await page.waitForTimeout(SHOTS ? 900 : 0);
  await shot('7-list');

  // Backed up for members, like everything else.
  await page.goto(base + '/#account');
  await page.waitForSelector('#send-code');
  await page.fill('input[name="email"]', 'test.user.g@example.com');
  await page.click('#send-code');
  await page.waitForSelector('#verify-code');
  await page.fill('[name="code"]', '123456');
  await page.click('#verify-code');
  await page.waitForSelector('#join');
  await page.fill('input[name="invite"]', 'TEST-INVITE');
  await page.fill('input[name="display-name"]', 'Test User G');
  await page.check('#agree-terms'); await page.click('#join');
  await skipIntro(page);
  await page.waitForSelector('#save-profile');
  await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('fake-server') || '{}'); return s.tables && (s.tables.goals || []).length === 3; }, null, { timeout: 8000 }).catch(() => {});
  await page.waitForFunction(() => !KD.sync.state.syncing);
  const srv = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables);
  check((srv.goals || []).length === 3 && srv.goals.every((g) => g.owner_id && !('id' in g) === false), 'Goals upload, owned by the account');
  check((srv.weigh_ins || []).length === 2 && srv.weigh_ins.every((w) => w.user_id), 'Weigh-ins upload');
  const sb = (srv.goals || []).find((g) => g.kind === 'body') || { public: {} };
  check(sb.visibility === 'private' && !/196|200|190/.test(JSON.stringify(sb.public)), 'The shareable part of a body goal holds no weight');
  await page.goto(base + '/#goal/' + liftId);
  await page.waitForSelector('#delete-goal');
  await page.click('#delete-goal');
  await page.click('.sheet-btn[data-action="confirm"]');
  await page.waitForFunction(() => !/#goal\//.test(location.hash));
  await page.waitForFunction(async () => { await KD.sync.run(); return JSON.parse(localStorage.getItem('fake-server')).tables.goals.length === 2; }, null, { timeout: 8000, polling: 500 }).catch(() => {});
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.goals.length) === 2, 'Deleting a goal removes it from the server too');

  // Accountability: a missed goal notifies, asks to reset, and posts.
  console.log('  Missed goals');
  const mid = await page.evaluate(async () => {
    const all = await KD.goals.list();
    const g = all.find((x) => x.kind === 'consistency');
    const past = KD.schedule.addDays(KD.schedule.key(new Date()), -1);
    await KD.db.put('goals', Object.assign({}, g, { due_on: past, starts_on: KD.schedule.addDays(past, -14) }));
    await KD.goals.refresh();
    return g.id;
  });
  check(await page.evaluate((id) => KD.goals.get(id).then((g) => g.status), mid) === 'missed', 'A goal past its date is marked missed');
  await page.goto(base + '/#today');
  await page.waitForSelector('#goal-missed-' + mid);
  check(/Goal date passed/.test(await page.textContent('#goal-missed-' + mid)) && await page.locator('#goal-missed-' + mid + ' .reset-goal').count() === 1,
    'Home asks: reset the missed goal or close it out');
  await page.evaluate((id) => document.getElementById('goal-missed-' + id).scrollIntoView({ block: 'center' }), mid);
  await shot('8-home-missed');
  await page.evaluate(() => KD.sync.run());
  await page.waitForFunction(() => !KD.sync.state.syncing);
  let posts = await page.evaluate((id) => JSON.parse(localStorage.getItem('fake-server')).tables.posts.filter((p) => p.goal_id === id), mid);
  check(posts.some((p) => p.kind === 'goal_set') && posts.some((p) => p.kind === 'goal_missed'), 'A shared goal posts when set and when missed (' + posts.map((p) => p.kind).join(', ') + ')');
  await page.evaluate(() => KD.notify.check());
  const nts = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.notifications || []);
  check(nts.filter((n) => n.kind === 'goal_missed' && n.goal_id === mid).length === 1, 'and a notification says the date passed');
  await page.evaluate(() => KD.notify.check());
  check((await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.notifications)).filter((n) => n.kind === 'goal_missed').length === 1, 'only once');
  await page.goto(base + '/#notifications');
  await page.waitForSelector('.nt-row[data-kind="goal_missed"]');
  const ntText = await page.textContent('.nt-row[data-kind="goal_missed"]');
  check(/Goal date passed/.test(ntText) && /Reset it/.test(ntText) && /was due/.test(ntText), 'The notification asks to reset it (' + ntText.replace(/\s+/g, ' ').trim() + ')');
  await shot('9-notification');
  await page.click('.nt-row[data-kind="goal_missed"]');
  await page.waitForSelector('#goal-missed .reset-goal');
  await shot('10-goal-missed');
  await page.click('#goal-missed .reset-goal');
  await page.waitForSelector('#goal-form');
  check(/Reset goal/.test(await page.textContent('h1')) && (await page.inputValue('input[name="goal-due"]')) === '', 'Reset starts with no date');
  check((await page.inputValue('input[name="goal-workouts"]')) === '10', 'and keeps your own target, nothing suggested');
  await page.click('#save-goal');
  check(/Pick a new date/.test(await page.textContent('#goal-error')), 'A reset needs a new date');
  await page.fill('input[name="goal-due"]', KD_FUTURE());
  await page.click('#save-goal');
  await page.waitForSelector('#goal-hero');
  check(await page.evaluate((id) => KD.goals.get(id).then((g) => g.status), mid) === 'active', 'Reset brings the goal back');
  await page.evaluate(() => KD.sync.run());
  await page.waitForFunction(() => !KD.sync.state.syncing);
  posts = await page.evaluate((id) => JSON.parse(localStorage.getItem('fake-server')).tables.posts.filter((p) => p.goal_id === id), mid);
  const up = posts.find((p) => p.kind === 'goal_update') || { body: {} };
  check(up.body.reset === true && up.body.due_on === KD_FUTURE(), 'and posts the reset with the new date');
  await page.goto(base + '/#friends');
  await page.waitForSelector('.post[data-kind="goal_missed"]');
  const fm = await page.textContent('.post[data-kind="goal_missed"]');
  const fu = await page.textContent('.post[data-kind="goal_update"]');
  check(/Missed a goal/.test(fm) && /Date passed/.test(fm) && /Reset a goal/.test(fu) && /Back at it\. New date/.test(fu), 'The timeline shows the miss and the reset');
  check(!/—/.test(await page.textContent('body')), 'No em dashes');
  await shot('11-timeline');

  // A private goal's posts stay private; closing out a miss.
  await page.evaluate(async (id) => {
    const g = await KD.goals.get(id);
    await KD.goals.setVisibility(g, 'private');
    const g2 = await KD.goals.get(id);
    await KD.db.put('goals', Object.assign({}, g2, { due_on: KD.schedule.addDays(KD.schedule.key(new Date()), -1) }));
    await KD.goals.refresh();
    await KD.sync.run();
  }, mid);
  await page.waitForFunction(() => !KD.sync.state.syncing);
  posts = await page.evaluate((id) => JSON.parse(localStorage.getItem('fake-server')).tables.posts.filter((p) => p.goal_id === id), mid);
  check(posts.length >= 3 && posts.every((p) => p.visibility === 'private'), 'Making a goal private makes its posts private');
  await page.goto(base + '/#goal/' + mid);
  await page.waitForSelector('#goal-missed .close-goal');
  await page.click('#goal-missed .close-goal');
  await page.click('.sheet-btn[data-action="confirm"]');
  await page.waitForFunction((id) => KD.goals.get(id).then((g) => g.status === 'ended'), mid);
  await page.goto(base + '/#goals');
  await page.waitForSelector('#goals-ended');
  { const n = await page.locator('#goals-ended .goalcard').count(); check(n === 1, 'A closed goal is listed under Closed (' + n + ', ' + (await page.locator('#goals-ended').count()) + ')'); }
  await page.goto(base + '/#today');
  await page.waitForSelector('#home-today');
  check(await page.locator('.goalmissed').count() === 0, 'and Home stops asking');

  const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(sw <= 0, 'No horizontal scroll (' + sw + ' px)');
  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}

async function engine(browser, base) {
  console.log('\nProgram rules');
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.goto(base + '/#settings');
  const r = await page.evaluate(async () => {
    await KD.library.load();
    const T = KD.config.training, P = KD.program, c = KD.programs.ctx();
    const missing = [];
    Object.values(T.slots).forEach((s) => s.candidates.forEach((id) => { if (!KD.library.get(P.key(id))) missing.push(id); }));
    Object.keys(T.startRatios).concat(Object.keys(T.needs)).forEach((id) => { if (!KD.library.get(P.key(id))) missing.push(id); });
    Object.values(T.limitRules).forEach((l) => l.exercises.forEach((id) => { if (!KD.library.get(P.key(id))) missing.push(id); }));
    const base = { goal: 'muscle', experience: 'intermediate', session_minutes: 60, equipment: T.places[0].equipment, limits: [] };
    const splits = [2, 3, 4, 5, 6].map((d) => P.buildPhase(Object.assign({}, base, { days_per_week: d }), c, {}).days.length);
    const knees = P.buildPhase(Object.assign({}, base, { days_per_week: 4, limits: ['knees'] }), c, {});
    const kneeBad = knees.days.some((d) => d.items.some((i) => i.slot === 'lunge' || T.limitRules.knees.exercises.includes(i.exercise_key.split(':')[1])));
    const home = P.buildPhase(Object.assign({}, base, { days_per_week: 3, equipment: T.places[2].equipment }), c, {});
    const homeOk = home.days.every((d) => d.items.length >= 3 && d.items.every((i) => KD.library.get(i.exercise_key).equipment.every((e) => e === 'none')));
    const short = P.buildPhase(Object.assign({}, base, { days_per_week: 3, session_minutes: 30 }), c, {});
    const fits = short.days.every((d) => d.items.length === 3 || P.daySeconds(d.items, short.weeks) <= 30 * 60);
    const it = { slot: 'squat', exercise_key: P.key('Barbell_Squat'), role: 'main', sets: 3, reps_low: 6, reps_high: 10 };
    const wk = T.weeks.intermediate, now = Date.now(), at = new Date(now - 3 * 864e5).toISOString(), old = new Date(now - 30 * 864e5).toISOString();
    const S = (sets, week, when) => P.suggest(it, [{ at: when || at, sets }], { week: week || wk[1], now, roundKg: 2.5 }, c);
    return {
      missing, splits, kneeBad, homeOk, fits,
      up: S([{ weight: 60, reps: 10, rir: 2 }, { weight: 60, reps: 10, rir: 2 }, { weight: 60, reps: 10, rir: 2 }]).weight,
      hold: S([{ weight: 60, reps: 8 }, { weight: 60, reps: 7 }]).weight,
      down: S([{ weight: 60, reps: 5, rir: 0 }, { weight: 60, reps: 4, rir: 0 }]).weight,
      capped: S([{ weight: 40, reps: 12, rir: 4 }, { weight: 40, reps: 12, rir: 4 }]).weight,
      brk: S([{ weight: 60, reps: 8 }], wk[1], old).weight,
      deload: S([{ weight: 60, reps: 10 }], wk[4]).weight,
      deloadSets: P.weekRx(it, wk[4]).sets, pushSets: P.weekRx(it, wk[3]).sets,
      first: P.suggest(it, [], { week: wk[0], now, roundKg: 2.5, bodyKg: 80, experience: 'beginner' }, c).weight,
      lbStep: P.suggest(it, [{ at, sets: [{ weight: 45.36, reps: 10 }, { weight: 45.36, reps: 10 }] }], { week: wk[1], now, roundKg: KD.units.fromDisplay(5, 'lb') }, c).weight,
      feel: (() => {
        const cv = Object.assign({}, c, { varies: () => true });
        const top = P.suggest(it, [{ at, sets: [{ weight: 60, reps: 10, rir: 2 }, { weight: 60, reps: 10, rir: 2 }] }], { week: wk[1], now, roundKg: 2.5 }, cv);
        const grind = P.suggest(it, [{ at, sets: [{ weight: 60, reps: 4, rir: 0 }] }], { week: wk[1], now, roundKg: 2.5 }, cv);
        return [top.weight, top.feel, grind.feel, KD.schedule.change({ weight: 60 }, top, true), KD.schedule.change({ weight: 60 }, grind, true)].join(',');
      })(),
      dumbbell: (() => {
        const cd = Object.assign({}, c, { perDumbbell: () => true });
        const di = { slot: 'h_push', exercise_key: P.key('Dumbbell_Bench_Press'), role: 'main', sets: 3, reps_low: 8, reps_high: 12 };
        const first = P.suggest(di, [], { week: wk[0], now, roundKg: 2.5 }, cd).why;
        const up = P.suggest(di, [{ at, sets: [{ weight: 20, reps: 12, rir: 2 }, { weight: 20, reps: 12, rir: 2 }] }], { week: wk[1], now, roundKg: 2.5 }, cd).why;
        return [first, up, KD.library.perDumbbell(KD.library.get(P.key('Dumbbell_Bench_Press'))), KD.library.perDumbbell(KD.library.get(P.key('Barbell_Squat')))];
      })(),
      smith: [KD.library.varies(P.key('Smith_Machine_Bench_Press')), KD.library.varies(P.key('Barbell_Squat')), KD.library.canVary(KD.library.get(P.key('Pullups'))), KD.library.isBodyweight(KD.library.get(P.key('Pullups')))].join(',')
    };
  });
  check(r.missing.length === 0, 'Every exercise named in the training rules exists' + (r.missing.length ? ': ' + r.missing.join(', ') : ''));
  check(r.splits.join() === '2,3,4,5,6', 'Days a week sets the number of training days (' + r.splits.join() + ')');
  check(!r.kneeBad, 'Knee limit leaves out lunges and hard-on-the-knee exercises');
  check(r.homeOk, 'No-equipment plans use bodyweight exercises only, at least 3 a day');
  check(r.fits, 'Short sessions are trimmed to fit 30 minutes');
  check(r.up === 65, 'Top of the range on every set: +5 kg on a squat (' + r.up + ')');
  check(r.feel === ',heavier,lighter,up,down', 'When weight varies between machines, targets go by feel, not a number (' + r.feel + ')');
  check(r.smith === 'true,false,false,true', 'Smith machines start as varying; pull-ups are bodyweight (' + r.smith + ')');
  check(/one dumbbell/.test(r.dumbbell[0]) && /per dumbbell/.test(r.dumbbell[1]) && r.dumbbell[2] === true && r.dumbbell[3] === false,
    'Dumbbell targets say the weight is per dumbbell (' + r.dumbbell[0] + ' / ' + r.dumbbell[1] + ')');
  check(r.hold === 60, 'Missed the range: same weight (' + r.hold + ')');
  check(r.down === 57.5, 'A grind with sets at Max: about 5% lighter (' + r.down + ')');
  check(r.capped === 42.5, 'Easy sets still increase by at most 7% (' + r.capped + ')');
  check(r.brk === 55, 'After a break of a month: 10% lighter (' + r.brk + ')');
  check(r.deload === 55 && r.deloadSets === 2, 'Recovery week: lighter and fewer sets (' + r.deload + ' kg, ' + r.deloadSets + ' sets)');
  check(r.pushSets === 4, 'Push week adds a set to main lifts');
  check(r.first === 30, 'First squat guess is cautious (' + r.first + ' kg for 80 kg body weight)');
  const lbv = KD_round(r.lbStep * 2.20462262);
  check(lbv > 100 && Math.abs(lbv / 5 - Math.round(lbv / 5)) < 0.02, 'In pounds, weights go up in 5 lb steps (100 -> ' + lbv + ' lb)');
  await ctx.close();
}
async function timeline(browser, base) {
  console.log('\nFriends timeline (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b', Cp = 'cccccccc-0000-4000-8000-00000000000c';
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const posts = [
    { id: id(1), user_id: B, kind: 'workout', session_id: id(101), visibility: 'members', caption: 'Felt strong', created_at: iso(2 * 3600e3),
      body: { v: 1, name: 'Leg day', seconds: 3000, sets: 12, volume_kg: 4200, exercises: [{ name: 'Barbell Squat', sets: 4, weight: 100, reps: 5, best: true }], more: 0 } },
    { id: id(2), user_id: B, kind: 'goal_hit', goal_id: id(201), visibility: 'members', created_at: iso(3600e3), body: { title: 'Squat 100 kg', kind: 'lift', line: 'Hit on Monday' } },
    { id: id(3), user_id: Cp, kind: 'workout', session_id: id(103), visibility: 'members', created_at: iso(1800e3), body: { name: 'Hidden profile workout' } },
    { id: id(4), user_id: B, kind: 'workout', session_id: id(104), visibility: 'private', created_at: iso(1200e3), body: { name: 'Private of B' } }
  ];
  for (let i = 0; i < 24; i++) {
    posts.push({ id: id(500 + i), user_id: B, kind: 'workout', session_id: id(600 + i), visibility: 'members', created_at: iso((3 + i) * 86400e3),
      body: { v: 1, name: 'Older workout ' + i, seconds: 1800, sets: 6, volume_kg: 1000, exercises: [], more: 0 } });
  }
  const state = JSON.stringify({
    tables: {
      // Everyone has agreed to the current Privacy Policy and Terms.
      consents: [A, B, Cp].map((u) => ({ user_id: u, version: 1, accepted_at: '2026-12-01T00:00:00Z' })),
      profiles: [
        { id: A, display_name: 'Test User A', role: 'admin', visibility: 'members', disabled: false, handle: 'testa', bio: null, avatar_path: null },
        { id: B, display_name: 'Test User B', role: 'member', visibility: 'members', disabled: false, handle: 'testb', bio: 'Squats on Mondays', avatar_path: null },
        { id: Cp, display_name: 'Test User C', role: 'member', visibility: 'private', disabled: false, handle: null, bio: null, avatar_path: null }],
      workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [{ user_id: B, height_cm: 180, weight_kg: 70, birth_year: 1995 }], programs: [],
      user_settings: [{ user_id: B, prefs: {}, share: { streak: false, weight: true }, stamps: {} }], invites: [],
      posts, likes: [], comments: [{ id: id(900), post_id: id(1), user_id: B, body: 'Thanks all', created_at: iso(5000e3) }],
      profile_cards: [{ user_id: B, card: { workouts: 12, streak: 3, perWeek: 2, top: [{ name: 'Barbell Squat', weight: 100, reps: 5 }] } }]
    },
    invites: {}, users: {}
  });
  async function device(signedIn) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    await ctx.addInitScript((st) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', st); }, state);
    if (signedIn) await ctx.addInitScript((a) => { if (!localStorage.getItem('fake-session')) localStorage.setItem('fake-session', JSON.stringify({ user: { id: a, email: 'test.user.a@example.com' }, access_token: 'fake' })); }, A);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  const server = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables);
  const shot = async (page, n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'timeline-' + n + '.png') }); };

  // Signed out: the tab explains and links to sign in.
  const out = await device(false);
  await out.page.goto(base + '/#friends');
  await out.page.waitForSelector('#feed-join');
  check(/Sign in/.test(await out.page.textContent('#feed-join')), 'Signed out, Friends offers sign-in');
  check(await out.page.locator('.post').count() === 0, 'Signed out, no posts are shown');
  await out.ctx.close();

  const { ctx, page } = await device(true);
  await page.goto(base + '/#friends');
  await page.waitForSelector('.post');
  check(await page.locator('.post').count() === 20, 'Timeline loads one page of 20 posts');
  const names = await page.locator('.post .post-title').allTextContents();
  check(names[0] === 'Squat 100 kg' && names[1] === 'Leg day', 'Newest first: the goal hit, then the workout');
  check(!names.some((n) => /Hidden profile|Private of B/.test(n)), 'Posts from private profiles and private posts never show');
  check(/Felt strong/.test(await page.textContent('#feed')) && /New best/.test(await page.textContent('#feed')), 'A workout post shows its caption and a new best');
  const short = page.locator('[data-post="' + id(1) + '"]');
  check(await short.locator('.post-ex').count() === 0 && await short.locator('.post-hi').count() === 1 && /See all \d+ exercises|See the exercise/.test(await short.locator('.post-more-link').textContent()), 'A feed workout post is short: one highlight and a link, no exercise list');
  check(/100 kg x 5/.test(await short.locator('.post-hi').textContent()), 'The highlight shows the set in your units');
  await shot(page, '1-feed');
  await short.locator('.post-more-link').click();
  await page.waitForSelector('.post .post-ex li');
  check(/top 100 kg x 5/.test(await page.textContent('.post .post-ex')), 'Tapping it opens the whole workout, every exercise with its top set');
  await page.goBack();
  await page.waitForSelector('#feed .post');
  await page.locator('#feed-load-more').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('.post').length === 26);
  check(await page.locator('.post').count() === 26, 'Scrolling to the end loads the next page (26 in all)');
  await page.waitForSelector('.feed-end');
  check(new Set(await page.locator('.post').evaluateAll((l) => l.map((x) => x.dataset.post))).size === 26, 'Pages never repeat a post');

  // Cheer: double-tap the card, then tap the heart to take it back.
  await page.evaluate(() => window.scrollTo(0, 0));
  const legs = page.locator('[data-post="' + id(1) + '"]');
  await legs.locator('.post-title').dblclick();
  await page.waitForFunction((pid) => JSON.parse(localStorage.getItem('fake-server')).tables.likes.some((l) => l.post_id === pid), id(1));
  check(await legs.locator('.pa.cheer.on').count() === 1 && (await legs.locator('.pa.cheer .pa-count').textContent()) === '1', 'Double-tap cheers the post (count 1)');
  await legs.locator('.pa.cheer').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-server')).tables.likes.length === 0);
  check(await legs.locator('.pa.cheer.on').count() === 0, 'Tapping the heart takes the cheer back');
  await legs.locator('.pa.cheer').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-server')).tables.likes.length === 1);
  check(await legs.locator('.post-more').count() === 0, 'Someone else’s post has no options menu');

  // Comments
  await legs.locator('a.pa.comments').click();
  await page.waitForSelector('#comments .comment');
  check(/Thanks all/.test(await page.textContent('#comments')), 'A post shows its comments');
  check(await page.locator('.post .pa.cheer.on').count() === 1, 'The post page keeps your cheer');
  await page.fill('#comment-text', 'Great session!');
  await page.click('#send-comment');
  await page.waitForFunction(() => document.querySelectorAll('#comments .comment').length === 2);
  const tables = await server(page);
  check(tables.comments.length === 2 && tables.comments[1].user_id === A && tables.comments[1].body === 'Great session!', 'A comment is saved as you');
  check((await page.locator('.post .pa.static .pa-count').textContent()) === '2', 'Comment count goes up');
  await shot(page, '2-post');

  // A friend card shows only what its owner switched on (applied on the server).
  await page.locator('#comments .comment .c-name').first().click();
  await page.waitForSelector('#friend-card');
  const card = await page.textContent('#friend-card');
  check(/Test User B/.test(card) && /12/.test(card) && /Squats on Mondays/.test(card), 'Friend card shows name, bio and workouts');
  check(!/week streak/.test(card), 'A stat switched off (streak) is not on the friend card');
  check(await page.locator('#fc-weight').count() === 1 && await page.locator('#fc-height').count() === 0, 'Body weight shows only because it was switched on; height stays hidden');
  check(await page.locator('#person-feed .post').count() === 20 && await page.locator('#person-more').count() === 1, 'Their posts page 20 at a time');
  check(await page.evaluate(() => KD.nav.parent(KD.nav.route())[0]) === 'friends' && await page.locator('.navbar .back, header.page .back, .navbar a').count() >= 1, 'Person sits under Friends with a back link');
  await shot(page, '3-person');

  // Share a workout from the finish screen.
  await page.evaluate(async () => {
    const t = await KD.plans.create({ name: 'Push day', items: [{ exercise_key: 'free-exercise-db:Barbell_Bench_Press_-_Medium_Grip', sets: 2, reps: 5 }] });
    await KD.plans.start(t);
    const it = KD.workout.current.items[0];
    await KD.workout.logSet(it, { reps: 5, weight: 80, rir: 2 }, 0);
    await KD.workout.logSet(it, { reps: 5, weight: 85, rir: 1 }, 1);
  });
  await page.goto(base + '/#workout/finish');
  await page.waitForSelector('#share-workout');
  check(await page.isChecked('#share-workout'), 'Share with friends is on by default');
  await page.click('#share-box .switchrow');
  check(!(await page.isChecked('#share-workout')) && await page.locator('input[name="caption"]').isHidden(), 'The switch turns sharing off for this workout (caption hides)');
  await page.click('#share-box .switchrow');
  await page.fill('input[name="caption"]', 'New bench best');
  await page.fill('textarea[name="notes"]', 'private note about my shoulder');
  await shot(page, '4-finish');
  await page.click('#save-workout');
  await page.waitForSelector('header.page.done');
  await page.evaluate(() => KD.sync.run());
  let t2 = await server(page);
  const mine = t2.posts.filter((p) => p.user_id === A);
  check(mine.length === 1 && mine[0].visibility === 'members' && mine[0].caption === 'New bench best', 'The workout posts once, shared, with its caption');
  check(mine[0].id === mine[0].session_id && t2.sessions.some((s) => s.id === mine[0].session_id), 'The post is the workout’s own (same id), uploaded after it');
  const bodyText = JSON.stringify(mine[0].body);
  check(!/shoulder|effort|rir|notes|weight_kg/.test(bodyText) && mine[0].body.exercises[0].weight === 85 && mine[0].body.sets === 2, 'Post body has the sets and top weight, never notes, effort or ratings');
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('fake-server')).tables.profile_cards || []).some((c) => c.user_id === 'aaaaaaaa-0000-4000-8000-00000000000a'), null, { timeout: 8000 }).catch(() => {});
  t2 = await server(page);
  const myCard = (t2.profile_cards || []).filter((c) => c.user_id === A)[0];
  check(myCard && myCard.card.workouts === 1 && !('weight_kg' in myCard.card) && !('height_cm' in myCard.card) && !('age' in myCard.card), 'Your card is saved for friends, without body stats');

  // History detail: one switch makes it private.
  check(await page.locator('#history-share-switch').isChecked(), 'The workout summary says it is shared');
  await page.click('#history-share .switchrow');
  await page.waitForFunction(() => /Only you/.test(document.querySelector('#history-share .sw-sub').textContent));
  await page.evaluate(async () => { await KD.sync.run({ pull: false }); await KD.sync.run({ pull: false }); });
  t2 = await server(page);
  check(t2.posts.filter((p) => p.user_id === A)[0].visibility === 'private', 'Making it private updates the server');
  await page.click('#tabs a[data-view="friends"]');
  await page.waitForSelector('.post');
  check(!/Push day/.test(await page.textContent('#feed')), 'A private post is not on the timeline');
  await page.evaluate((a) => { location.hash = '#person/' + a; }, A);
  await page.waitForSelector('#person-feed .post.private');
  check(/Only you/.test(await page.textContent('#person-feed .post.private')), 'Your own page shows your private post, marked Only you');
  await page.click('#person-feed .post.private .post-more');
  await page.click('.sheet [data-action="visibility"]');
  await page.waitForFunction(() => !document.querySelector('#person-feed .post.private'));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  t2 = await server(page);
  check(t2.posts.filter((p) => p.user_id === A)[0].visibility === 'members', 'The post menu shares it again');
  await page.click('#tabs a[data-view="friends"]');
  await page.waitForFunction(() => /Push day/.test(document.querySelector('#feed').textContent));
  check((await page.locator('.post .post-title').first().textContent()) === 'Push day', 'Your shared workout tops the timeline');

  // Remove a post: gone from the server, the workout stays.
  await page.click('.post .post-more');
  await page.click('.sheet [data-action="remove"]');
  await page.click('.sheet [data-action="confirm"]');
  await page.waitForFunction(() => !/Push day/.test(document.querySelector('#feed').textContent));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  t2 = await server(page);
  check(!t2.posts.some((p) => p.user_id === A) && t2.sessions.length === 1, 'Remove from timeline deletes the post, not the workout');

  // Settings open from the side menu, under the tab you were on (Friends here).
  await page.evaluate(() => KD.drawer.open());
  await page.click('.dr-item[data-menu="settings"]');
  await page.waitForSelector('#export');
  check(KD_tab(await page.locator('#tabs a.on, #tabs a[aria-current="page"]').first().getAttribute('data-view')) === 'friends', 'Settings from the menu opens under the tab you were on');
  await page.waitForFunction(() => !document.getElementById('drawer-wrap'));

  // A database without 009: a clear message, nothing breaks.
  await page.evaluate(() => { window.KDFakeNoTimeline = true; KD.social.forget(); location.hash = '#friends'; });
  await page.waitForSelector('#feed-error');
  check(/database update/.test(await page.textContent('#feed-error')), 'Before the SQL update, Friends says the database needs updating');
  await page.evaluate(() => { window.KDFakeNoTimeline = false; });
  await page.click('#feed-error button');
  await page.waitForSelector('.post');
  check(await page.locator('.post').count() === 20, 'Try again loads the timeline');

  // A post of your own words.
  check(await page.locator('#post-note').isHidden(), 'The Post button shows once you start writing');
  await page.click('#note-text');
  check(await page.evaluate(() => document.body.classList.contains('kb-open')) && await page.locator('#tabs').isHidden(), 'While typing, the tab bar steps aside (keyboard up)');
  const y0 = await page.evaluate(() => window.scrollY);
  await page.keyboard.type('Line one\nLine two\nLine three');
  check(await page.evaluate(() => window.scrollY) === y0 && await page.evaluate(() => document.querySelector('#note-text').offsetHeight > 60), 'The box grows as you type and the page holds still');
  await page.fill('#note-text', '');
  await page.fill('#note-text', 'Who is in for Saturday?');
  await page.click('#post-note');
  await page.waitForFunction(() => (document.querySelector('.post .post-note') || {}).textContent === 'Who is in for Saturday?');
  t2 = await server(page);
  const note = t2.posts.filter((p) => p.user_id === A && p.kind === 'note')[0];
  check(note && note.caption === 'Who is in for Saturday?' && note.session_id === null && note.visibility === 'members', 'A note posts to the timeline as you, not tied to a workout');
  check((await page.locator('.post').first().getAttribute('data-kind')) === 'note', 'Your note tops the timeline');
  await shot(page, '5-note');
  await page.click('.post .post-more');
  check(await page.locator('.sheet [data-action="open-workout"]').count() === 0, 'A note has no Open workout');
  await page.click('.sheet [data-action="remove"]');
  await page.click('.sheet [data-action="confirm"]');
  await page.waitForFunction(() => !document.querySelector('.post .post-note'));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  t2 = await server(page);
  check(!t2.posts.some((p) => p.kind === 'note'), 'Deleting a note removes it from the server');
  check(await page.evaluate(() => !document.body.classList.contains('kb-open')) && await page.locator('#tabs').isVisible(), 'After posting, the tab bar is back');
  // Leaving a screen while typing puts the keyboard away and brings the tabs back.
  await page.click('#note-text');
  await page.evaluate(() => { location.hash = '#dashboard'; });
  await page.waitForSelector('#dashboard-title');
  await page.waitForTimeout(150);
  check(await page.evaluate(() => !document.body.classList.contains('kb-open') && document.activeElement === document.body) && await page.locator('#tabs').isVisible(), 'Leaving a screen while typing closes the keyboard; the tabs come back');

  // Settings: post finished workouts only when you choose.
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('.seg button[data-value="choose"]');
  check(await page.locator('.seg button[data-value="auto"].on').count() === 1, 'Workouts post automatically by default');
  await page.click('.seg button[data-value="choose"]');
  await page.waitForFunction(() => KD.prefs.get('share').activity === false);
  await page.evaluate(async () => {
    const t = await KD.plans.create({ name: 'Quiet day', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 1, reps: 10 }] });
    await KD.plans.start(t);
    await KD.workout.logSet(KD.workout.current.items[0], { reps: 10 }, 0);
  });
  await page.goto(base + '/#workout/finish');
  await page.waitForSelector('#share-workout');
  check(!(await page.isChecked('#share-workout')), 'With Only if I choose, the finish screen starts with sharing off');
  await page.click('#save-workout');
  await page.waitForSelector('header.page.done');
  await page.evaluate(() => KD.sync.run());
  t2 = await server(page);
  check(!t2.posts.some((p) => p.user_id === A), 'and the workout is not posted');

  check(errors.length === 0, 'No script errors in the timeline' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await ctx.close();
}
async function usage(browser, base) {
  console.log('\nUsage tracking and Insights (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b', Cp = 'cccccccc-0000-4000-8000-00000000000c';
  const now = Date.now(), DAY = 86400e3;
  let n = 0;
  const ev = (user, daysAgo, name, screen) => ({ id: '00000000-0000-4000-9000-' + String(++n).padStart(12, '0'), user_id: user, name, screen: screen || null,
    props: {}, app_session: '00000000-0000-4000-a000-' + String(user === B ? 1000 + Math.floor(daysAgo) : 2000 + Math.floor(daysAgo)).padStart(12, '0'),
    app_version: '0.17.0', utc_offset: -300, at: new Date(now - daysAgo * DAY - 3600e3).toISOString() });
  const events = [];
  // B: 5 days a week lately, 1 day a week before that: rising.
  [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].forEach((d) => { events.push(ev(B, d, 'app_open', 'today'), ev(B, d, 'screen', 'friends'), ev(B, d, 'cheer', 'friends')); });
  [15, 22, 29, 36].forEach((d) => { events.push(ev(B, d, 'app_open', 'today'), ev(B, d, 'workout_start', 'overview')); });
  // C: active a month or two ago, not since: gone quiet.
  for (let d = 30; d < 60; d += 2) events.push(ev(Cp, d, 'app_open', 'today'), ev(Cp, d, 'screen', 'week'));
  // One visit of B with times on screens: Today 40 s, Friends 100 s, then away.
  const visit = '00000000-0000-4000-b000-000000000001';
  [['app_open', 'today', 0], ['screen', 'today', 1], ['screen', 'friends', 41], ['cheer', 'friends', 60], ['app_hide', 'friends', 141]].forEach((x) => {
    events.push({ id: '00000000-0000-4000-9000-' + String(++n).padStart(12, '0'), user_id: B, name: x[0], screen: x[1], props: {}, app_session: visit,
      app_version: '0.18.0', utc_offset: -300, at: new Date(now - 3 * 3600e3 + x[2] * 1000).toISOString() });
  });
  for (let i = 0; i < 60; i++) events.push(ev(B, 5 + i / 100, 'set_log', 'workout'));
  const state = JSON.stringify({
    tables: {
      // Everyone has agreed to the current Privacy Policy and Terms.
      consents: [A, B, Cp].map((u) => ({ user_id: u, version: 1, accepted_at: '2026-12-01T00:00:00Z' })),
      profiles: [
        { id: A, display_name: 'Test User A', role: 'admin', visibility: 'members', disabled: false, handle: 'testa', bio: null, avatar_path: null, created_at: new Date(now - 90 * DAY).toISOString() },
        { id: B, display_name: 'Test User B', role: 'member', visibility: 'members', disabled: false, handle: 'testb', bio: null, avatar_path: null, created_at: new Date(now - 60 * DAY).toISOString() },
        { id: Cp, display_name: 'Test User C', role: 'member', visibility: 'members', disabled: false, handle: null, bio: null, avatar_path: null, created_at: new Date(now - 70 * DAY).toISOString() }],
      workout_templates: [], sessions: [{ id: '00000000-0000-4000-8000-000000000777', user_id: B, status: 'done', name: 'Leg day', started_at: new Date(now - 2 * DAY).toISOString(), ended_at: new Date(now - 2 * DAY + 3600e3).toISOString() }],
      session_sets: [], athlete_profiles: [], programs: [], user_settings: [], invites: [], posts: [], likes: [], comments: [], app_events: events
    },
    invites: {}, users: {}
  });
  async function device(uid) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    await ctx.addInitScript((st) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', st); }, state);
    await ctx.addInitScript((a) => { if (!localStorage.getItem('fake-session')) localStorage.setItem('fake-session', JSON.stringify({ user: { id: a, email: 'test.user@example.com' }, access_token: 'fake' })); }, uid);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  const server = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables);
  const queued = (page) => page.evaluate(() => KD.db.all('events'));
  const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(root, 'screenshots', 'usage-' + name + '.png'), fullPage: true }); } };

  // Rules.
  const { ctx, page } = await device(A);
  await page.goto(base + '/#today');
  await page.waitForFunction(() => KD.cloud.state.ready && KD.cloud.isAdmin() && KD.account.mine());
  const rules = await page.evaluate((now) => {
    const R = KD.usageRules, iso = (d) => new Date(now - d * 86400e3).toISOString();
    const t = (weeks, seen, joined) => R.trend({ weeks, last_seen: iso(seen), joined: iso(joined == null ? 100 : joined) }, now).id;
    return { rising: t([5, 5, 1, 1, 1, 1], 0), fading: t([1, 0, 4, 4, 5, 4], 1), steady: t([3, 3, 3, 2, 3, 3], 0), quiet: t([0, 0, 0, 3], 20),
      fresh: t([2], 0, 5), never: R.trend({ weeks: [], last_seen: null }, now).id, ago: R.ago(iso(1), now), hour: R.hour(18),
      heat: R.heat([{ dow: 1, hour: 18, events: 9 }, { dow: 5, hour: 9, events: 4 }]).top,
      unused: R.unused([{ name: 'cheer' }], { cheer: 1, comment: 1, screen: 1 }), fill: R.fillDays([], 7, now).length };
  }, now);
  check(rules.rising === 'rising' && rules.fading === 'fading' && rules.steady === 'steady' && rules.quiet === 'quiet' && rules.fresh === 'new' && rules.never === 'never',
    'Trend rules: rising, fading, steady, gone quiet, new, never (' + [rules.rising, rules.fading, rules.steady, rules.quiet, rules.fresh, rules.never].join(', ') + ')');
  check(rules.ago === 'Yesterday' && rules.hour === '6 PM', 'Last seen and hour read naturally');
  check(rules.heat.dow === 1 && rules.heat.hour === 18, 'Heat grid finds the busiest slot');
  check(rules.unused.join() === 'comment', 'Unused features are listed, screens left out');
  check(rules.fill === 7, 'Quiet days are filled with zeros');

  // Recording on the phone.
  await page.goto(base + '/#friends');
  await page.waitForTimeout(200);
  await page.goto(base + '/#post/00000000-0000-4000-8000-000000000123');
  await page.waitForTimeout(300);
  await page.evaluate(() => KD.usage.track('not_a_real_event'));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  const sentA = (await server(page)).app_events.filter((e) => e.user_id === A);
  check(sentA.some((e) => e.name === 'app_open' && e.app_session && e.utc_offset != null && e.app_version), 'Opening the app records a visit with time zone and version');
  let q = sentA;
  const screens = q.filter((e) => e.name === 'screen').map((e) => e.screen);
  check(screens.includes('friends') && screens.includes('post'), 'Screens opened are recorded (' + screens.join(', ') + ')');
  check(!JSON.stringify(q).includes('000000000123'), 'Ids in the address are never recorded');
  check(!q.some((e) => e.name === 'not_a_real_event'), 'Events not in the catalog are refused');
  check(errors.some((e) => /not_a_real_event/.test(e)) === false, 'A refused event only warns');

  // Behavior, never content.
  await page.evaluate(() => KD.social.note('A secret thing I wrote'));
  await page.evaluate(() => KD.goals.create('consistency', { per_week: 3 }, {}));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  let t = await server(page);
  const mine = t.app_events.filter((e) => e.user_id === A);
  check(mine.some((e) => e.name === 'post_note') && mine.some((e) => e.name === 'goal_create' && e.props.kind === 'consistency'), 'Posting and goals are recorded with small details');
  check(!JSON.stringify(t.app_events).includes('secret thing'), 'What people write is never recorded');
  check((await queued(page)).length === 0, 'Sync sends the queue and empties it');
  const count1 = t.app_events.length;
  await page.evaluate(() => KD.sync.run({ pull: false }));
  check((await server(page)).app_events.length === count1, 'Sending again adds nothing');

  // Offline, then back.
  await page.evaluate(() => { window.KDFakeFail = true; });
  await page.evaluate(() => KD.usage.track('cheer'));
  await page.evaluate(() => KD.sync.run({ pull: false }));
  check((await queued(page)).some((e) => e.name === 'cheer'), 'Offline, events wait on the phone');
  await page.evaluate(() => { window.KDFakeFail = false; });
  await page.evaluate(() => KD.sync.run({ pull: false }));
  check((await queued(page)).length === 0 && (await server(page)).app_events.some((e) => e.user_id === A && e.name === 'cheer'), 'Back online, they are sent');

  // A database without 010: workouts still back up, events wait.
  await page.evaluate(() => { window.KDFakeNoUsage = true; });
  await page.evaluate(() => KD.usage.track('weigh_in'));
  await page.evaluate(() => KD.prefs.set('restSeconds', 120));
  const r = await page.evaluate(() => KD.sync.run({ pull: false }));
  t = await server(page);
  check(!r.error && t.user_settings.some((x) => x.user_id === A), 'Without the usage table, the backup still runs');
  check((await queued(page)).some((e) => e.name === 'weigh_in'), 'and the events stay queued');
  await page.evaluate(() => { window.KDFakeNoUsage = false; });
  await page.evaluate(() => KD.sync.run({ pull: false }));

  // A full queue drops the oldest and says how many.
  const cap = await page.evaluate(async () => {
    KD.config.usage.maxQueue = 40;
    window.KDFakeFail = true;
    for (let i = 0; i < 120; i++) await KD.usage.track('set_log');
    const all = await KD.db.all('events');
    window.KDFakeFail = false;
    KD.config.usage.maxQueue = 3000;
    return { n: all.length, dropped: all.filter((e) => e.name === 'events_dropped').map((e) => e.props.n) };
  });
  check(cap.n <= 40 + 100 && cap.n < 120 && cap.dropped.length >= 1 && cap.dropped[0] > 0, 'A full queue keeps the newest and records the drop (' + cap.n + ' kept, dropped ' + cap.dropped.join('+') + ')');
  await page.evaluate(() => KD.sync.run({ pull: false }));

  // Disclosure.
  await page.goto(base + '/#settings');
  await page.waitForSelector('#usage-note');
  check(/never what you write/i.test(await page.textContent('#usage-note')), 'Settings says what is recorded');

  // Insights.
  await page.goto(base + '/#me');
  await page.waitForSelector('#insights-link');
  await page.click('#insights-link');
  await page.waitForSelector('#ins-people');
  check(/#insights$/.test(page.url()), 'Profile opens Insights for the admin');
  const rows = await page.locator('.person-row').evaluateAll((l) => l.map((x) => [x.querySelector('.title').textContent, x.dataset.trend]));
  const trendOf = (nm) => (rows.find((x) => x[0] === nm) || [])[1];
  check(rows.length === 3, 'Every member is listed (' + rows.length + ')');
  check(trendOf('Test User B') === 'rising' && trendOf('Test User C') === 'quiet', 'B is rising, C has gone quiet');
  check(rows[0][0] !== 'Test User C', 'Most recently seen first');
  const feats = await page.textContent('#feature-bars');
  check(/Cheered a post/.test(feats) && /Set a goal/.test(feats), 'Features are ranked by use');
  check(/Commented/.test(await page.textContent('#unused')), 'Unused features are named');
  check(await page.locator('#chart-heat .hm-cell').count() === 168, 'Weekday by hour grid has 168 cells');
  check(await page.locator('#chart-daily .col').count() === 30, 'Active people by day covers 30 days');
  check(await page.locator('#chart-returning').count() === 1, 'Coming back week to week is shown');
  check(/Today/.test(await page.textContent('#ins-totals')) && (await page.locator('#ins-totals .stat').count()) === 8, 'Headline numbers show');
  await shot(page, '1-insights');
  await page.locator('#ins-range button', { hasText: '90D' }).click();
  await page.waitForSelector('#ins-weekly');
  check(/days=90/.test(page.url()), 'Range is kept in the address');
  check(await page.locator('#chart-workouts').count() === 1, 'Workouts finished by week shows');
  await page.click('#ins-me');
  await page.waitForFunction(() => /me=0/.test(location.hash) && document.querySelectorAll('.person-row').length === 2);
  check(true, 'Include me off leaves the admin out');
  await page.locator('.person-row', { hasText: 'Test User B' }).click();
  await page.waitForSelector('#person-recent');
  check(/#insights\/bbbbbbbb/.test(page.url()) && (await page.textContent('#person-head')).includes('Test User B'), 'A member opens their own page');
  check(/Cheered a post/.test(await page.textContent('#person-recent')), 'Their latest activity is listed');
  check(await page.locator('#person-heat .hm-cell').count() === 168, 'with their usual times');
  await shot(page, '2-person');
  await page.evaluate(() => KD.nav.back());
  await page.waitForSelector('#ins-people');
  check(/#insights/.test(page.url()) && !/insights\//.test(page.url()), 'Back returns to Insights');

  // Drill-downs: double-tap any number, down to single events.
  await page.goto(base + '/#insights?days=30');
  await page.waitForSelector('#screen-bars');
  check(/Friends \(\d+ (s|min)\)/.test(await page.textContent('#screen-bars')), 'Screens show average time on screen');
  await page.locator('#screen-bars .hbar', { hasText: 'Friends' }).dblclick();
  await page.waitForSelector('#drill-rows .drill-row');
  check(/#drill\?/.test(page.url()) && /screen=friends/.test(page.url()) && /by=people/.test(page.url()), 'Double-tapping a screen opens who used it');
  check(/Opened Friends/.test(await page.textContent('#drill-title')), 'The drill-down says what it shows (' + await page.textContent('#drill-title') + ')');
  check(await page.locator('#drill-rows .drill-row', { hasText: 'Test User B' }).count() === 1, 'Who opened it is listed');
  check(!/On screen\s*0/.test(await page.textContent('#drill-summary')), 'with time on the screen');
  await shot(page, '3-drill-people');
  await page.locator('#drill-rows .drill-row', { hasText: 'Test User B' }).click();
  await page.waitForFunction(() => /by=visits/.test(location.hash) && /user=bbbbbbbb/.test(location.hash) && document.querySelector('#drill-rows a[data-visit]'));
  const chipsText = await page.textContent('#drill-filters');
  check(/Test User B/.test(chipsText), 'A person opens their visits, named in the filters (' + chipsText + ')');
  const visits = await page.locator('#drill-rows .drill-row').count();
  check(visits >= 2, 'Their visits are listed (' + visits + ')');
  await page.locator('#drill-rows a.drill-row[data-visit="' + visit + '"]').click();
  await page.waitForFunction((v) => location.hash.includes('visit=' + v) && /by=events/.test(location.hash) && document.querySelector('#drill-rows .event'), visit);
  const ground = await page.locator('#drill-rows .event').allTextContents();
  check(ground.some((t) => /Opened Friends/.test(t) && /1 min|100 s|1 min 40 s/.test(t)) && ground.some((t) => /Opened Home/.test(t) && /40 s here/.test(t)),
    'A visit shows every event with time on each screen');
  check(await page.locator('#drill-rows a.event').count() === 0, 'Single events are the ground level');
  await shot(page, '4-drill-visit');
  // Take a filter off to widen.
  await page.locator('#drill-filters .unfilter').first().click();
  await page.waitForFunction(() => !/visit=/.test(location.hash) && document.querySelector('#drill-rows .drill-row'));
  check(true, 'Taking a filter off widens the view');
  // Every event, a page at a time.
  await page.goto(base + '/#insights?days=30');
  await page.waitForSelector('#ins-totals');
  await page.locator('#ins-totals .stat', { hasText: 'Things done' }).dblclick();
  await page.waitForSelector('#drill-rows .event');
  check(/by=events/.test(page.url()) && (await page.locator('#drill-rows .event').count()) === 50, 'Things done opens every event, 50 at a time');
  await page.click('#drill-more');
  await page.waitForFunction(() => document.querySelectorAll('#drill-rows .event').length > 50);
  const evCount = await page.locator('#drill-rows .event').count();
  check(evCount > 50, 'Show more loads the next page (' + evCount + ')');
  await page.goto(base + '/#insights?days=30');
  await page.waitForSelector('#ins-totals');
  await page.locator('#ins-totals .stat', { hasText: 'Workouts' }).dblclick();
  await page.waitForSelector('#drill-rows .drill-row');
  check(/by=workouts/.test(page.url()) && /Test User B: Leg day/.test(await page.textContent('#drill-rows')), 'Workouts opens the workouts finished');
  await page.goto(base + '/#insights?days=30');
  await page.waitForSelector('#chart-heat');
  await page.locator('#chart-heat .hm-cell:not(.zero)').first().click();
  check(await page.locator('#chart-heat .chart-readout .see').count() === 1, 'A tapped square offers See who');
  await page.locator('#chart-heat .hm-cell:not(.zero)').first().dblclick();
  await page.waitForFunction(() => /dow=\d/.test(location.hash) && /hour=\d/.test(location.hash));
  check(true, 'Double-tapping a square opens that weekday and hour');
  await page.goto(base + '/#insights/' + B + '?days=30');
  await page.waitForSelector('#person-head .stat');
  await page.locator('#person-head .stat', { hasText: 'Things done' }).dblclick();
  await page.waitForFunction(() => /by=events/.test(location.hash) && /user=bbbbbbbb/.test(location.hash));
  check(true, 'A member\'s numbers open too');
  await page.evaluate(() => KD.nav.back());
  await page.waitForFunction(() => /#insights\/bbbbbbbb/.test(location.hash));
  check(true, 'Back returns to the member');

  // Reports by email.
  await page.goto(base + '/#insights?days=30');
  await page.waitForSelector('#ins-reports .report-buttons');
  check(await page.locator('#reports-setup').count() === 1 && await page.locator('[data-report="weekly"]').isDisabled(), 'Before setup, Reports explains the one-time setup');
  await page.evaluate(() => { window.KDFakeEmailReady = true; });
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('[data-report="weekly"]:not([disabled])');
  await page.click('[data-report="weekly"]');
  await page.waitForSelector('#report-status.sending');
  check(/Sending: This week/.test(await page.textContent('#report-status')) && await page.locator('[data-report="monthly"]').isDisabled(),
    'Email me shows Sending while the report goes out, buttons paused');
  await page.waitForSelector('#report-status.sent', { timeout: 10000 });
  check(/Sent: This week/.test(await page.textContent('#report-status')) && !(await page.locator('[data-report="monthly"]').isDisabled()), 'then Sent once the email service answers');
  check(await page.locator('#report-log, .report-row').count() === 0, 'Past reports are not listed');
  await page.click('#report-schedule [data-kind="weekly"]');
  await page.waitForSelector('#report-schedule [data-kind="weekly"].on');
  const rep = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).reports);
  check(rep.kind === 'weekly' && rep.utc_hour === (((8 * 60 + new Date().getTimezoneOffset()) / 60 % 24 + 24) % 24 | 0) && rep.labels && rep.labels.cheer === 'Cheered a post',
    'Every Monday is scheduled at 8 AM local, with the app\'s labels');
  await shot(page, '5-reports');
  await page.evaluate(() => { window.KDFakeSendError = '{"message":"We have detected you are using an unrecognised IP address 203.0.113.9. If you performed this action make sure to add the new IP address in this link: https://app.brevo.com/security/authorised_ips","code":"unauthorized"}'; });
  await page.click('[data-report="monthly"]');
  await page.waitForSelector('#report-status.failed .report-why', { timeout: 10000 });
  const why = await page.textContent('#report-status .report-why');
  check(/Not sent: This month/.test(await page.textContent('#report-status')) && /Authorised IPs/.test(why), 'A failed email says Not sent and why in plain words');
  await page.click('#report-status .report-raw summary');
  check(/203\.0\.113\.9/.test(await page.textContent('#report-status .report-raw')), 'and the full error opens on tap');
  await shot(page, '5-report-error');
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fake-server'));
    s.reports.last.unshift({ id: 99, sent_at: new Date(Date.now() - 3 * 864e5).toISOString(), kind: 'weekly', scheduled: true, polls: 9, status_code: 401, error: '{"message":"Key not found","code":"unauthorized"}' });
    localStorage.setItem('fake-server', JSON.stringify(s));
  });
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('#report-missed');
  check(/Monday report on .* was not sent/.test(await page.textContent('#report-missed')) && /API key/.test(await page.textContent('#report-missed')), 'A Monday report that did not go out is noted with why');
  await page.evaluate(() => { window.KDFakeNoReportResult = true; });
  await page.click('[data-report="people"]');
  await page.waitForSelector('#report-status.sent', { timeout: 10000 });
  check(/On its way: Members/.test(await page.textContent('#report-status')), 'Before 016 is run, a send still says it is on its way');
  await page.evaluate(() => { window.KDFakeNoReportResult = false; });
  await page.evaluate(() => { window.KDFakeSendError = null; });
  await page.click('#report-schedule [data-kind="off"]');
  await page.waitForSelector('#report-schedule [data-kind="off"].on');
  check(true, 'and can be switched off');

  // Leaving the app ends the time on the last screen.
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-server')).tables.app_events.some((e) => e.name === 'app_hide' && e.user_id.startsWith('aaaaaaaa')));
  check(true, 'Leaving the app is recorded and sent');
  await ctx.close();

  // A member: no Insights.
  const M = await device(B);
  await M.page.goto(base + '/#me');
  await M.page.waitForFunction(() => KD.cloud.state.ready && KD.cloud.isMember());
  await M.page.waitForSelector('#edit-profile');
  check(await M.page.locator('#insights-link').count() === 0, 'Members do not see Insights on Profile');
  await M.page.goto(base + '/#insights');
  await M.page.waitForSelector('#insights-admin-only');
  check(true, 'Members opening Insights are told it is for the admin');
  const refused = await M.page.evaluate(async () => (await KD.cloud.client().rpc('admin_usage', { days: 30 })).error);
  check(refused && /admin/i.test(refused.message), 'The server refuses the summary to members');
  const refused2 = await M.page.evaluate(async () => (await KD.cloud.client().rpc('admin_usage_drill', { f: {}, by: 'events' })).error);
  check(refused2 && /admin/i.test(refused2.message), 'and every drill-down');
  // Delete my account takes the events with it.
  await M.page.evaluate(() => KD.sync.run());
  await M.page.evaluate(() => KD.account.remove());
  t = await server(M.page);
  check(!t.app_events.some((e) => e.user_id === B), 'Deleting an account deletes its events');
  await M.ctx.close();
  check(errors.filter((e) => !/Usage event not in/.test(e)).length === 0, 'No script errors in usage' + (errors.length ? ': ' + errors.join(' | ') : ''));
}
async function notifications(browser, base) {
  console.log('\nNotifications (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b', Cp = 'cccccccc-0000-4000-8000-00000000000c', D = 'dddddddd-0000-4000-8000-00000000000d';
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const old = [];
  for (let i = 0; i < 31; i++) old.push({ id: id(700 + i), user_id: A, kind: 'phase_ready', key: 'old:' + i, data: { phase: 'Phase ' + i, program: 'Old program' }, created_at: iso((2 + i) * 86400e3), read_at: iso(86400e3), actor_id: null, post_id: null, comment_id: null, goal_id: null });
  const state = JSON.stringify({
    tables: {
      // Everyone has agreed to the current Privacy Policy and Terms.
      consents: [A, B, Cp].map((u) => ({ user_id: u, version: 1, accepted_at: '2026-12-01T00:00:00Z' })),
      profiles: [
        { id: A, display_name: 'Test User A', role: 'admin', visibility: 'members', disabled: false, handle: 'testa', bio: null, avatar_path: null },
        { id: B, display_name: 'Test User B', role: 'member', visibility: 'members', disabled: false, handle: 'testb', bio: null, avatar_path: null },
        { id: Cp, display_name: 'Test User C', role: 'member', visibility: 'members', disabled: false, handle: null, bio: null, avatar_path: null }],
      workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [], programs: [], user_settings: [],
      invites: [{ code: 'kindred-testcode', created_by: A, role: 'member', used_by: null, used_at: null, expires_at: null }],
      posts: [
        { id: id(1), user_id: A, kind: 'note', visibility: 'members', caption: 'Hello all', created_at: iso(5 * 3600e3), body: {} },
        { id: id(2), user_id: A, kind: 'workout', session_id: id(102), visibility: 'members', created_at: iso(4 * 3600e3), body: { v: 1, name: 'Leg day', exercises: [] } }],
      likes: [], comments: [{ id: id(900), post_id: id(2), user_id: Cp, body: 'Big numbers', created_at: iso(3 * 3600e3) }],
      notifications: old
    },
    invites: {}, users: {}
  });
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
  await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await ctx.route(/supabase\.co/, (r) => r.abort());
  await ctx.addInitScript((st) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', st); }, state);
  await ctx.addInitScript((a) => { if (!localStorage.getItem('fake-session')) localStorage.setItem('fake-session', JSON.stringify({ user: { id: a, email: 'test.user.a@example.com' }, access_token: 'fake' })); }, A);
  await ctx.addInitScript(fake);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const server = () => page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables);
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'notify-' + n + '.png') }); };
  // Someone else does something: the same fake server, their session for one call.
  const as = (who, fn, arg) => page.evaluate(async ([who, fn, arg]) => {
    const me = localStorage.getItem('fake-session');
    localStorage.setItem('fake-session', JSON.stringify({ user: { id: who, email: 'x@example.com' }, access_token: 'fake' }));
    try { const r = await (new Function('sb', 'arg', 'return (' + fn + ')(sb, arg)'))(KD.cloud.client(), arg); if (r && r.error) throw new Error(r.error.message); }
    finally { localStorage.setItem('fake-session', me); }
  }, [who, fn.toString(), arg]);

  await page.goto(base + '/#today');
  await page.waitForFunction(() => KD.cloud.isMember && KD.cloud.isMember());
  await as(B, (sb, a) => sb.from('likes').insert({ post_id: a, user_id: 'bbbbbbbb-0000-4000-8000-00000000000b' }), id(1));
  await as(B, (sb, a) => sb.from('likes').insert({ post_id: a, user_id: 'bbbbbbbb-0000-4000-8000-00000000000b' }), id(2));
  await as(Cp, (sb, a) => sb.from('likes').insert({ post_id: a, user_id: 'cccccccc-0000-4000-8000-00000000000c' }), id(1));
  await as(B, (sb, a) => sb.from('comments').insert({ id: a.cid, post_id: a.pid, user_id: 'bbbbbbbb-0000-4000-8000-00000000000b', body: 'Strong work today' }), { cid: id(901), pid: id(2) });
  await as(A, (sb, a) => sb.from('likes').insert({ post_id: a, user_id: 'aaaaaaaa-0000-4000-8000-00000000000a' }), id(1));
  let t = await server();
  const forA = t.notifications.filter((n) => n.user_id === A && !n.read_at);
  check(forA.length === 4, 'Cheers and a comment on your posts make 4 notifications (' + forA.length + ')');
  check(!t.notifications.some((n) => n.user_id === A && n.actor_id === A), 'Cheering your own post makes none');
  check(t.notifications.some((n) => n.user_id === Cp && n.kind === 'reply' && n.actor_id === B), 'Someone who commented before hears about the new comment');
  check(!t.notifications.some((n) => n.user_id === B && n.kind === 'reply'), 'The person commenting is not told about their own comment');

  await page.evaluate(() => KD.notify.unread());
  check(await page.locator('#tabs a[data-view="notifications"] .tab-badge').textContent() === '4', 'The Notifications tab shows 4 unread');
  await shot('0-badge');

  await page.click('#tabs a[data-view="notifications"]');
  await page.waitForSelector('.nt-row');
  const rows = await page.locator('.nt-row').evaluateAll((l) => l.slice(0, 3).map((x) => ({ kind: x.dataset.kind, text: x.textContent, unread: x.classList.contains('unread') })));
  check(rows[0].kind === 'comment' && /Test User B commented on your workout/.test(rows[0].text) && /Strong work today/.test(rows[0].text), 'Newest first: the comment, with what it said');
  const grouped = rows.filter((r) => r.kind === 'cheer');
  check(grouped.some((r) => /Test User C and Test User B cheered your post/.test(r.text) && /Hello all/.test(r.text)), 'Cheers on one post group into one line');
  check(rows.every((r) => r.unread), 'New ones are marked');
  check(await page.locator('.nt-row').count() === 29, 'One page of 30 (two cheers grouped into one line)');
  await shot('1-list');
  await page.waitForFunction(() => !document.querySelector('#tabs .tab-badge'));
  t = await server();
  check(t.notifications.filter((n) => n.user_id === A && !n.read_at).length === 0, 'Opening the tab marks them read, and the badge goes');
  await page.locator('#notifications-more').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('.nt-row').length === 34);
  check(await page.locator('.nt-row').count() === 34, 'Scrolling to the end loads the rest (35 in all, two grouped)');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('.nt-row[data-kind="comment"]');
  await page.waitForFunction((pid) => location.hash === '#post/' + pid, id(2));
  check(true, 'A comment opens its post');
  check(await page.locator('#tabs a.on').getAttribute('data-view') === 'notifications', 'The post opens under Notifications, the tab you were on');

  // Taking a cheer back takes its notification with it.
  await as(Cp, (sb, a) => sb.from('likes').delete().eq('post_id', a).eq('user_id', 'cccccccc-0000-4000-8000-00000000000c'), id(1));
  t = await server();
  check(!t.notifications.some((n) => n.kind === 'cheer' && n.actor_id === Cp), 'Taking back a cheer removes it');

  // Switches: cheers off, and the server stops making them.
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#notify-settings');
  check(await page.locator('#notify-settings .switchrow').count() === 5, 'Settings has a switch for each kind');
  await page.locator('[data-notify="cheer"] input').uncheck();
  await page.evaluate(() => KD.sync.run());
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fake-server')).tables.user_settings.some((r) => r.prefs && r.prefs.notify && r.prefs.notify.cheer === false));
  await as(Cp, (sb, a) => sb.from('likes').insert({ post_id: a, user_id: 'cccccccc-0000-4000-8000-00000000000c' }), id(2));
  t = await server();
  check(!t.notifications.some((n) => n.kind === 'cheer' && n.actor_id === Cp && n.post_id === id(2)), 'With cheers switched off, none are made');

  // Joined with your invite.
  await as(D, (sb) => sb.rpc('redeem_invite', { invite_code: 'kindred-testcode', name: 'Test User D' }));
  t = await server();
  check(t.notifications.some((n) => n.user_id === A && n.kind === 'joined' && n.actor_id === D), 'Someone joining with your invite tells you');

  // Reminders this phone works out: a goal due within a week, once.
  const due = await page.evaluate(() => KD.schedule.addDays(KD.schedule.key(new Date()), 4));
  await page.evaluate((d) => KD.goals.create('consistency', { per_week: 3 }, { due_on: d }), due);
  await page.evaluate(() => KD.sync.run());
  await page.evaluate(() => KD.notify.check());
  await page.evaluate(() => KD.notify.check());
  t = await server();
  check(t.notifications.filter((n) => n.user_id === A && n.kind === 'goal_deadline').length === 1, 'A goal due within a week makes one reminder, not one per check');
  await page.evaluate(() => { location.hash = '#notifications'; });
  await page.waitForSelector('.nt-row[data-kind="goal_deadline"]');
  check(/4 days left/.test(await page.textContent('.nt-row[data-kind="goal_deadline"]')) && !/week/i.test(await page.textContent('.nt-row[data-kind="goal_deadline"] .nt-text')), 'It says exactly how long is left (4 days), never a rounded "one week"');
  const words = await page.evaluate(() => ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-08', '2026-11-30'].map((d) => KD.goalRules.dueWords(d, '2026-12-01').lead));
  check(JSON.stringify(words) === JSON.stringify(['Due today', 'Due tomorrow', '2 days left', 'One week left', 'Goal date passed']), 'Goal reminder wording is exact to the day: ' + words.join(' / '));
  check(/joined Kindred with your invite/.test(await page.textContent('.nt-row[data-kind="joined"]')), 'The new member shows with a nudge to say hi');
  await shot('2-kinds');
  const refused = await page.evaluate(() => KD.cloud.client().from('notifications').insert({ user_id: 'bbbbbbbb-0000-4000-8000-00000000000b', kind: 'goal_deadline', key: 'x' }));
  check(refused && refused.error, 'A phone cannot make notifications for anyone else');

  // Deleting your account takes notifications you got and ones you caused.
  await as(B, (sb) => sb.rpc('delete_my_account'));
  t = await server();
  check(!t.notifications.some((n) => n.user_id === B || n.actor_id === B), 'A deleted account leaves no notifications behind');
  const events = await page.evaluate(() => KD.db.all('events'));
  check(events.some((e) => e.name === 'notification_open' && e.props && e.props.kind === 'comment') || (await server()).app_events && (await server()).app_events.some((e) => e.name === 'notification_open'), 'Opening a notification is recorded (its kind only)');
  await ctx.close();
  check(errors.length === 0, 'No script errors in notifications' + (errors.length ? ': ' + errors.join(' | ') : ''));
}
async function chat(browser, base) {
  console.log('\nChat (fake Supabase, phone)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const errors = [];
  const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b', Cp = 'cccccccc-0000-4000-8000-00000000000c', E = 'eeeeeeee-0000-4000-8000-00000000000e';
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const lo = A < E ? A : E, hi = A < E ? E : A;
  const older = [];
  for (let i = 0; i < 45; i++) older.push({ id: id(1000 + i), conversation_id: id(77), sender_id: i % 2 ? A : E, body: 'Old message ' + i, created_at: iso((50 - i) * 3600e3) });
  const state = JSON.stringify({
    tables: {
      // Everyone has agreed to the current Privacy Policy and Terms.
      consents: [A, B, Cp, E].map((u) => ({ user_id: u, version: 1, accepted_at: '2026-12-01T00:00:00Z' })),
      profiles: [
        { id: A, display_name: 'Test User A', role: 'admin', visibility: 'members', disabled: false, handle: 'testa', bio: null, avatar_path: null },
        { id: B, display_name: 'Test User B', role: 'member', visibility: 'members', disabled: false, handle: 'testb', bio: null, avatar_path: null },
        { id: Cp, display_name: 'Test User C', role: 'member', visibility: 'private', disabled: false, handle: null, bio: null, avatar_path: null },
        { id: E, display_name: 'Test User E', role: 'member', visibility: 'members', disabled: false, handle: 'teste', bio: null, avatar_path: null }],
      workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [], programs: [], user_settings: [], invites: [],
      posts: [], likes: [], comments: [], notifications: [], blocks: [],
      conversations: [{ id: id(77), a: lo, b: hi, a_read_at: iso(1), b_read_at: iso(1), created_at: iso(60 * 3600e3), last_at: older[44].created_at }],
      messages: older
    },
    invites: {}, users: {}
  });
  async function device(signedIn) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    await ctx.addInitScript((st) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', st); }, state);
    if (signedIn) await ctx.addInitScript((a) => { if (!localStorage.getItem('fake-session')) localStorage.setItem('fake-session', JSON.stringify({ user: { id: a, email: 'test.user.a@example.com' }, access_token: 'fake' })); }, A);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  const out = await device(false);
  await out.page.goto(base + '/#chat');
  await out.page.waitForSelector('#chat-join');
  check(true, 'Signed out, Chat offers sign-in');
  await out.ctx.close();

  const { ctx, page } = await device(true);
  const server = () => page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables);
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'chat-' + n + '.png') }); };
  const as = (who, fn, arg) => page.evaluate(async ([who, fn, arg]) => {
    const me = localStorage.getItem('fake-session');
    localStorage.setItem('fake-session', JSON.stringify({ user: { id: who, email: 'x@example.com' }, access_token: 'fake' }));
    try { return await (new Function('sb', 'arg', 'return (' + fn + ')(sb, arg)'))(KD.cloud.client(), arg); }
    finally { localStorage.setItem('fake-session', me); }
  }, [who, fn.toString(), arg]);

  await page.goto(base + '/#chat');
  await page.waitForSelector('.ch-row');
  check(await page.locator('.ch-row').count() === 1 && /Old message 44/.test(await page.textContent('.ch-row')), 'Chat lists your conversations with the last message');
  await page.click('#chat-new');
  await page.waitForSelector('.ch-pick');
  const people = await page.locator('.ch-pick .ch-name').allTextContents();
  check(people.includes('Test User B') && !people.includes('Test User C') && !people.includes('Test User A'), 'New message lists members you can see, not private profiles or yourself (' + people.join(', ') + ')');
  await page.fill('#chat-search', 'user b');
  check(await page.locator('.ch-pick').count() === 1, 'Search narrows the list');
  await page.click('.ch-pick[data-member="' + B + '"]');
  await page.waitForSelector('#chat-hello');
  check(/^#chat\/[0-9a-f-]{36}$/.test(await page.evaluate(() => location.hash)), 'Picking someone opens your chat with them');
  check(await page.locator('#tabs a.on').getAttribute('data-view') === 'chat', 'It sits under the Chat tab');
  check(await page.textContent('#chat-with') === 'Test User B', 'The chat shows who it is with');
  const cid = await page.evaluate(() => KD.nav.route().arg);

  await page.fill('#chat-text', 'Leg day tomorrow at 6?');
  await page.click('#chat-send');
  await page.waitForSelector('.ch-msg.mine:not(.pending)');
  let t = await server();
  check(t.messages.filter((m) => m.conversation_id === cid).length === 1 && t.messages.some((m) => m.body === 'Leg day tomorrow at 6?' && m.sender_id === A), 'Sending saves the message');
  check(await page.locator('.ch-msg').count() === 1, 'It shows once, not twice');

  // A reply arrives while the chat is open.
  await as(B, (sb, a) => sb.from('messages').insert({ id: a.id, conversation_id: a.cid, sender_id: 'bbbbbbbb-0000-4000-8000-00000000000b', body: 'In. Bring chalk.' }), { id: id(5001), cid });
  await page.waitForSelector('.ch-msg.theirs', { timeout: 8000 });
  check(/Bring chalk/.test(await page.textContent('.ch-msg.theirs')), 'A reply shows up while the chat is open');
  await shot('2-thread');

  // Nobody else can read it, admins included.
  const peek = await as(Cp, async (sb, c) => ({ m: (await sb.rpc('chat_messages', { cid: c })).data.length, i: (await sb.rpc('chat_info', { cid: c })).data.length,
    w: !!(await sb.from('messages').insert({ id: '00000000-0000-4000-8000-000000009999', conversation_id: c, sender_id: 'cccccccc-0000-4000-8000-00000000000c', body: 'hi' })).error }), cid);
  check(peek.m === 0 && peek.i === 0 && peek.w, 'Someone outside the chat can neither read nor write in it');

  // Unread badge and the list.
  await page.evaluate(() => { location.hash = '#chat'; });
  await page.waitForSelector('.ch-row[data-chat="' + cid + '"]');
  await as(B, (sb, a) => sb.from('messages').insert({ id: a.id, conversation_id: a.cid, sender_id: 'bbbbbbbb-0000-4000-8000-00000000000b', body: 'You there?' }), { id: id(5002), cid });
  await page.evaluate(() => KD.chat.unread());
  check(await page.locator('#tabs a[data-view="chat"] .tab-badge').textContent() === '1', 'The Chat tab shows 1 unread chat');
  await page.evaluate(() => KD.nav.refresh());
  await page.waitForSelector('.ch-row.unread');
  check(/You there\?/.test(await page.textContent('.ch-row[data-chat="' + cid + '"]')) && await page.locator('.ch-row').first().getAttribute('data-chat') === cid, 'The newest chat is on top with its last message');
  await shot('1-list');
  await page.click('.ch-row[data-chat="' + cid + '"]');
  await page.waitForSelector('.ch-msg.theirs');
  await page.waitForFunction(() => !document.querySelector('#tabs a[data-view="chat"] .tab-badge'));
  check(true, 'Opening it marks it read');

  // Earlier messages load a page at a time.
  await page.evaluate((c) => { location.hash = '#chat/' + c; }, id(77));
  await page.waitForSelector('#chat-earlier');
  check(await page.locator('.ch-msg').count() === 40, 'A long chat opens on its newest 40');
  await page.click('#chat-earlier');
  await page.waitForFunction(() => document.querySelectorAll('.ch-msg').length === 45);
  check(await page.locator('#chat-earlier').count() === 0 && /Old message 0/.test(await page.textContent('.ch-msg')), 'Earlier messages load, oldest at the top');

  // Block: no more messages either way.
  await page.evaluate((c) => { location.hash = '#chat/' + c; }, cid);
  await page.waitForSelector('#chat-menu');
  await page.click('#chat-menu');
  await page.click('.sheet-btn[data-action="block"]');
  await page.click('.sheet-btn[data-action="confirm"]');
  await page.waitForSelector('#chat-blocked');
  check(await page.locator('#chat-text').count() === 0, 'After blocking, there is no message box');
  const sent = await as(B, (sb, a) => sb.from('messages').insert({ id: a.id, conversation_id: a.cid, sender_id: 'bbbbbbbb-0000-4000-8000-00000000000b', body: 'Hello?' }), { id: id(5003), cid });
  check(sent && sent.error, 'A blocked member cannot send');
  const again = await as(B, (sb) => sb.rpc('start_chat', { other: 'aaaaaaaa-0000-4000-8000-00000000000a' }));
  check(again && again.error, 'or start a new chat');
  await page.click('#chat-menu');
  await page.click('.sheet-btn[data-action="unblock"]');
  await page.waitForSelector('#chat-text');
  check(true, 'Unblocking brings the message box back');

  // From a member's profile.
  await page.evaluate(() => { location.hash = '#person/eeeeeeee-0000-4000-8000-00000000000e'; });
  await page.waitForSelector('#person-message');
  await page.click('#person-message');
  await page.waitForFunction((c) => location.hash === '#chat/' + c, id(77));
  check(true, 'Message on a profile opens your chat with them');

  // Usage: that a message was sent, never what it said.
  const ev = await page.evaluate(() => KD.db.all('events'));
  const srvEv = (await server()).app_events || [];
  const allEv = ev.concat(srvEv);
  check(allEv.some((e) => e.name === 'message_send'), 'Sending is recorded');
  check(!JSON.stringify(allEv).includes('Bring chalk') && !JSON.stringify(allEv).includes('Leg day tomorrow'), 'Message text is never recorded');

  // Deleting an account takes its chats with it.
  await as(B, (sb) => sb.rpc('delete_my_account'));
  t = await server();
  check(!t.conversations.some((c) => c.a === B || c.b === B) && !t.messages.some((m) => m.sender_id === B), 'A deleted account leaves no chats behind');
  await ctx.close();
  check(errors.length === 0, 'No script errors in chat' + (errors.length ? ': ' + errors.join(' | ') : ''));
}
/* Open a side menu item, from Home's menu button. */
/* Privacy Policy and Terms: the page, the join tick, and existing members
 * agreeing once (again when the version goes up). */
async function privacy(browser, base) {
  console.log('\nPrivacy policy and agreeing to it (phone, fake Supabase)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const A = '00000000-0000-4000-8000-00000000000a';
  const N = '00000000-0000-4000-8000-0000000000ee';
  const errors = [];
  async function device(uid, email, state, version) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
    if (version) {
      // A new version of the policy, as a later release would ship it.
      await ctx.route(/js\/core\/policy\.js/, async (r) => {
        const body = fs.readFileSync(path.join(root, 'js/core/policy.js'), 'utf8').replace(/version: \d+,/, 'version: ' + version + ',');
        r.fulfill({ status: 200, contentType: 'application/javascript', body });
      });
    }
    await ctx.addInitScript((st) => { if (!localStorage.getItem('fake-server')) localStorage.setItem('fake-server', st); }, JSON.stringify(state));
    await ctx.addInitScript((a) => { if (!localStorage.getItem('fake-session')) localStorage.setItem('fake-session', JSON.stringify({ user: { id: a[0], email: a[1] }, access_token: 'fake' })); }, [uid, email]);
    await ctx.addInitScript(fake);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { ctx, page };
  }
  const tables = () => ({ profiles: [{ id: A, display_name: 'Test User A', role: 'admin', visibility: 'members', disabled: false, handle: 'testa', bio: null, avatar_path: null }],
    workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [], programs: [], user_settings: [], invites: [], posts: [], likes: [], comments: [] });
  const consents = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fake-server')).tables.consents || []);

  // The policy itself: plain text, no em dashes, every section listed.
  let d = await device(A, 'test.user.a@example.com', { tables: Object.assign(tables(), { consents: [{ user_id: A, version: 1, accepted_at: '2026-12-01T00:00:00Z' }] }), invites: {}, users: {} });
  let page = d.page;
  await page.goto(base + '/#settings');
  await page.waitForSelector('#privacy-link');
  await page.click('#privacy-link');
  await page.waitForSelector('#policy-short');
  const pol = await page.evaluate(() => ({ text: document.getElementById('main').textContent, secs: document.querySelectorAll('.policy-sec').length, n: KD.policy.sections.length, ver: document.getElementById('policy-version').textContent }));
  check(pol.secs === pol.n && pol.n >= 8, 'Settings opens Privacy and terms with every section (' + pol.n + ')');
  check(/Version 1, updated/.test(pol.ver), 'The policy shows its version and date');
  check(!/—/.test(pol.text), 'The policy has no em dashes');
  check(/not medical advice/i.test(pol.text) && /end-to-end/.test(pol.text) && /Download my data/.test(pol.text) && /Delete my account/.test(pol.text) && /30 days/.test(pol.text),
    'The policy covers medical advice, chat encryption, download, delete and backups');
  check(!/example\.com|@/.test(pol.text.replace(/\(@[a-z0-9_]+\)/g, '')), 'The policy names no email address');
  check(await page.locator('#policy-agreed').count() === 1, 'A member who agreed sees when');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'privacy-1-policy.png') });
  // Agreed already (on the server): no prompt, and the phone learns it.
  await page.goto(base + '/#friends');
  await page.waitForTimeout(800);
  check(!/#agree/.test(page.url()) && await page.evaluate(() => (KD.prefs.get('agreed') || {}).version) === 1, 'A member who agreed is not asked again, and the phone keeps it');
  await d.ctx.close();

  // An existing member who has not agreed: asked once, then back where they were.
  d = await device(A, 'test.user.a@example.com', { tables: tables(), invites: {}, users: {} });
  page = d.page;
  await page.goto(base + '/#friends');
  await page.waitForSelector('#agree-btn');
  check(/#agree\?to=friends/.test(page.url()) && !(await page.isVisible('#tabs')), 'A member who has not agreed gets the full-screen agree step first');
  check(await page.locator('.policy-short li').count() === (await page.evaluate(() => KD.policy.short.length)), 'The agree step shows the short version');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'privacy-2-agree.png') });
  await page.evaluate(() => { location.hash = '#dashboard'; });
  await page.waitForTimeout(300);
  check(/#agree/.test(page.url()), 'Other screens wait until they agree');
  await page.click('#agree-read');
  await page.waitForSelector('#policy-short');
  check(/#privacy/.test(page.url()), 'They can read the full policy first');
  await page.evaluate(() => KD.nav.back());
  await page.waitForSelector('#agree-btn');
  await page.click('#agree-btn');
  await page.waitForFunction(() => !/#agree/.test(location.hash));
  await page.waitForTimeout(300);
  let rows = await consents(page);
  check(rows.length === 1 && rows[0].user_id === A && rows[0].version === 1 && rows[0].accepted_at, 'Agreeing saves the version and time on the server');
  check(await page.evaluate(() => (KD.prefs.get('agreed') || {}).version) === 1, 'and in synced settings');
  await page.reload();
  await page.waitForTimeout(800);
  check(!/#agree/.test(page.url()), 'Asked only once');
  await d.ctx.close();

  // The version goes up: asked again, with words that say it changed.
  const prior = { tables: Object.assign(tables(), { consents: [{ user_id: A, version: 1, accepted_at: '2026-12-01T00:00:00Z' }],
    user_settings: [{ user_id: A, id: 'me', prefs: { agreed: { version: 1, at: '2026-12-01T00:00:00Z' } }, share: {}, stamps: { agreed: '2026-12-01T00:00:00Z' } }] }), invites: {}, users: {} };
  d = await device(A, 'test.user.a@example.com', prior, 2);
  page = d.page;
  await page.goto(base + '/#today');
  await page.waitForSelector('#agree-btn', { timeout: 8000 });
  check(/updated/.test(await page.textContent('#agree h1')), 'A new version asks again and says it was updated');
  await page.click('#agree-btn');
  await page.waitForFunction(() => !/#agree/.test(location.hash));
  await page.waitForTimeout(300);
  rows = await consents(page);
  check(rows.length === 2 && rows.some((r) => r.version === 2), 'Each version agreed to is its own record');
  await d.ctx.close();

  // A new member: the join form needs the tick, and it is saved once they join.
  d = await device(N, 'test.user.n@example.com', { tables: Object.assign(tables(), { consents: [] }), invites: { 'TEST-INVITE': { role: 'member', used_by: null } }, users: {} });
  page = d.page;
  await page.goto(base + '/#account');
  await page.waitForSelector('#join');
  await page.fill('input[name="invite"]', 'TEST-INVITE');
  await page.fill('input[name="display-name"]', 'Test User N');
  await page.click('#join');
  await page.waitForSelector('.error:not([hidden])');
  check(/Privacy Policy and Terms/.test(await page.textContent('.error')), 'Joining without the tick says why');
  check(await page.evaluate(() => KD.cloud.isMember()) === false, 'and does not join');
  if (SHOTS) await page.screenshot({ path: path.join(root, 'screenshots', 'privacy-3-join.png') });
  await page.check('#agree-terms');
  await page.click('#terms-link');
  await page.waitForSelector('#policy-short');
  await page.evaluate(() => KD.nav.back());
  await page.waitForSelector('#join');
  check(await page.inputValue('input[name="display-name"]') === 'Test User N' && await page.inputValue('input[name="invite"]') === 'TEST-INVITE' && await page.isChecked('#agree-terms'), 'Reading the policy keeps the invite, name and tick');
  await page.click('#join');
  await page.waitForSelector('#intro-skip');
  await page.waitForTimeout(300);
  rows = await consents(page);
  check(rows.length === 1 && rows[0].user_id === N && rows[0].version === 1, 'A new member\'s agreement is saved when they join');
  check(!/#agree/.test(page.url()), 'New members are not asked twice');
  await d.ctx.close();

  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
}

async function menu(page, id) {
  if (await page.evaluate(() => location.hash !== '#today')) await page.evaluate(() => { location.hash = '#today'; });
  await page.waitForSelector('#menu-btn');
  await page.click('#menu-btn');
  await page.waitForSelector('#drawer .dr-item[data-menu="' + id + '"]');
  await page.click('#drawer .dr-item[data-menu="' + id + '"]');
  await page.waitForFunction(() => !document.getElementById('drawer-wrap'));
}
/* New members see the Welcome to Kindred intro after joining; skip it. */
function KD_FUTURE() { const d = new Date(Date.now() + 40 * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
async function skipIntro(p) { await p.waitForSelector('#intro-skip'); await p.click('#intro-skip'); }
function KD_tab(v) { return v; }
function KD_round(n) { return Math.round(n * 10) / 10; }

(async () => {
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  try {
    await logic(browser, base);
    await engine(browser, base);
    await dbClosed(browser, base);
    if (process.argv.includes('--accounts')) { await accounts(browser, base); return; }
    if (process.argv.includes('--programs')) { await programs(browser, base); return; }
    if (process.argv.includes('--weekly')) { await weekly(browser, base); await early(browser, base); await slipped(browser, base); await makeup(browser, base); await catchup(browser, base); return; }
    if (process.argv.includes('--overlay')) { await overlay(browser, base); return; }
    if (process.argv.includes('--dayedit')) { await dayedit(browser, base); return; }
    if (process.argv.includes('--swap')) { await swap(browser, base); return; }
    if (process.argv.includes('--stats')) { await stats(browser, base); return; }
    if (process.argv.includes('--goals')) { await goals(browser, base); return; }
    if (process.argv.includes('--timeline')) { await timeline(browser, base); return; }
    if (process.argv.includes('--invites')) { await invites(browser, base); return; }
    if (process.argv.includes('--gestures')) { await gestures(browser, base); return; }
    if (process.argv.includes('--updates')) { await updates(browser, base); return; }
    if (process.argv.includes('--usage')) { await usage(browser, base); return; }
    if (process.argv.includes('--notify')) { await notifications(browser, base); return; }
    if (process.argv.includes('--chat')) { await chat(browser, base); return; }
    if (process.argv.includes('--privacy')) { await privacy(browser, base); return; }
    await updates(browser, base);
    await accounts(browser, base);
    await invites(browser, base);
    await gestures(browser, base);
    await programs(browser, base);
    await weekly(browser, base);
    await early(browser, base);
    await slipped(browser, base);
    await makeup(browser, base);
    await catchup(browser, base);
    await overlay(browser, base);
    await dayedit(browser, base);
    await swap(browser, base);
    await stats(browser, base);
    await goals(browser, base);
    await timeline(browser, base);
    await usage(browser, base);
    await notifications(browser, base);
    await chat(browser, base);
    await privacy(browser, base);
    await run(browser, base, 'phone', { width: 400, height: 860 }, true);
    await run(browser, base, 'desktop', { width: 1440, height: 900 }, false);
  } finally {
    await browser.close();
    srv.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})();
