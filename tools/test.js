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
  await ctx.route(/supabase\.co/, (r) => r.abort());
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
  async function device(serverState) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true });
    await ctx.route(/raw\.githubusercontent\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await ctx.route(/supabase\.co/, (r) => r.abort());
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
  await page.evaluate(async () => {
    const t = await KD.plans.create({ name: 'Push day', items: [{ exercise_key: 'free-exercise-db:Pushups', sets: 2, reps: 12 }] });
    await KD.plans.start(t);
    const it = KD.workout.current.items[0];
    await KD.workout.logSet(it, { reps: 12 }, 0);
    await KD.workout.logSet(it, { reps: 10 }, 1);
    await KD.workout.finish({ effort: 6 });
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
  check(/invalid/i.test(await page.textContent('.error')), 'Wrong code shows an error');
  await page.fill('[name="code"]', '123456');
  await page.click('#verify-code');
  await page.waitForSelector('#join');
  check(await page.evaluate(() => KD.sync.enabled()) === false, 'Signed in without an invite is not a member (no sync)');
  await page.fill('input[name="invite"]', 'WRONG');
  await page.fill('input[name="display-name"]', 'Test User A');
  await page.click('#join');
  await page.waitForSelector('.error:not([hidden])');
  check(/not valid/.test(await page.textContent('.error')), 'Bad invite code is refused');
  await page.fill('input[name="invite"]', 'TEST-INVITE');
  await page.click('#join');
  await page.waitForSelector('#sync-now');
  await page.waitForFunction(() => /Backed up/.test(document.querySelector('#sync-status').textContent), null, { timeout: 8000 }).catch(() => {});
  check(/Backed up/.test(await page.textContent('#sync-status')), 'Joining backs up right away');
  check(await serverCount(page, 'sessions') === 1, 'Workout uploaded');
  check(await serverCount(page, 'session_sets') === 2, 'Both sets uploaded');
  check(await serverCount(page, 'workout_templates') === 1, 'Plan uploaded');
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

  // Device B: fresh install, same account, history comes back.
  const B = await device(serverState);
  page = B.page;
  await page.goto(base + '/#account');
  await page.waitForSelector('#send-code');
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
  check(await page.locator('a.card.tap[href^="#history/"]').count() === 1, 'New device restores workout history');
  check(await page.evaluate(async () => (await KD.plans.list()).map((p) => p.name).sort().join()) === 'Made on Mac,Push day v2', 'New device restores plans');
  check(await page.evaluate(() => KD.sync.pending()) === 0, 'Restored rows are not re-queued');
  await page.goto(base + '/#account');
  await page.click('#sign-out');
  await page.waitForSelector('#send-code');
  check(await page.evaluate(async () => (await KD.workout.history()).length) === 1, 'Signing out keeps workouts on the phone');
  await B.ctx.close();

  // The real supabase-js loads.
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const p2 = await ctx.newPage();
  await p2.goto(base + '/#settings');
  await p2.waitForSelector('#account-link');
  check(await p2.evaluate(() => typeof window.supabase.createClient === 'function' && KD.cloud.configured()), 'Vendored supabase-js loads and is configured');
  await ctx.close();

  check(errors.length === 0, 'No script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
}

(async () => {
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  try {
    await logic(browser, base);
    if (process.argv.includes('--accounts')) { await accounts(browser, base); return; }
    if (process.argv.includes('--updates')) { await updates(browser, base); return; }
    await updates(browser, base);
    await accounts(browser, base);
    await run(browser, base, 'phone', { width: 400, height: 860 }, true);
    await run(browser, base, 'desktop', { width: 1440, height: 900 }, false);
  } finally {
    await browser.close();
    srv.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})();
