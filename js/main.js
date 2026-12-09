/* Boot. Bump KD.VERSION, version.json and CACHE in sw.js together. */
(function () {
  var KD = window.KD;
  KD.VERSION = '0.34.0';

  function boot() {
    document.getElementById('version').textContent = 'v' + KD.VERSION;
    return KD.db.open()
      .then(KD.prefs.load)
      .then(KD.workout.loadActive)
      .then(function () {
        KD.gestures.init();
        KD.keyboard.init();
        KD.overlay.init();
        KD.nav.start();
        // Usage events for the admin's Insights (behavior only, never content).
        KD.usage.init();
        // The Notifications badge, and reminders this phone works out (goals, phases).
        KD.notify.init();
        // The Chat badge: conversations with something unread.
        KD.chat.init();
        // Accounts and sync start in the background; the app never waits on the network.
        KD.cloud.onChange(function () {
          var v = KD.nav.route().view;
          if (['account', 'settings', 'profile', 'friends', 'post', 'person', 'me', 'insights', 'drill', 'notifications', 'chat', 'members', 'join', 'privacy'].indexOf(v) >= 0) KD.nav.refresh();
          // First settle whose data this phone holds, so accounts never mix.
          KD.account.claim().then(function (ok) { if (ok && KD.cloud.isMember()) KD.sync.run(); });
          // Members agree to the current Privacy Policy and Terms once (js/features/consent.js).
          KD.consent.check();
        });
        // Show rows that arrived from another device on screens that list them.
        // Your friend card follows your workouts (saved only when it changed).
        var publish = KD.util.debounce(function () { KD.social.publishCard(); }, 4000);
        KD.sync.onChange(function (st) {
          if (st.syncing) return;
          if (!st.error) { publish(); KD.notify.check(); KD.chat.unread(); }
          var v = KD.nav.route().view;
          // Settings from another device (units, share switches...) show on every list screen.
          if (st.prefsChanged) {
            st.prefsChanged = false; st.lastGot = 0;
            if (['today', 'history', 'me', 'settings', 'dashboard', 'week', 'stats', 'day', 'viz', 'goals', 'goal'].indexOf(v) >= 0) KD.nav.refresh();
            return;
          }
          if (!st.lastGot) return;
          st.lastGot = 0;
          // Workouts or weigh-ins from another device can move goals along.
          KD.goals.refresh().then(function (hits) {
            if (hits.length || ['today', 'history', 'me', 'dashboard', 'goals', 'goal'].indexOf(v) >= 0) KD.nav.refresh();
          }).catch(function (e) { console.warn(e); });
        });
        KD.cloud.init().then(firstOpen);
        // Workouts left running for hours after their last set end just after it.
        KD.workout.tidyIdle().catch(function (e) { console.warn(e); });
        // Goals catch up with the calendar (a date passing) in the background.
        KD.goals.refresh().catch(function (e) { console.warn(e); });
        // Library loads in the background so the first screen is quick.
        KD.library.load().catch(function (e) { console.warn(e); });
      })
      .catch(function (e) {
        console.error(e);
        document.getElementById('main').textContent = 'Kindred could not start: ' + e.message;
      });
  }

  /* The first time the installed app opens on a phone, signed out, it goes
   * straight to sign in (a new member's next step). Once per phone. */
  function firstOpen(st) {
    var installed = window.navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    var KEY = 'kindred-first-open';
    try {
      if (!installed || !st || st.user || !KD.cloud.configured() || localStorage.getItem(KEY)) return;
      localStorage.setItem(KEY, '1');
    } catch (e) { return; }
    if (KD.nav.route().view === 'today') KD.nav.go('account', null, null, true);
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('Service worker not registered', e); });
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') KD.update.check(false);
  });
  setTimeout(function () { KD.update.check(false); }, 3000);

  boot();
})();
