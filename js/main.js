/* Boot. Bump KD.VERSION, version.json and CACHE in sw.js together. */
(function () {
  var KD = window.KD;
  KD.VERSION = '0.14.0';

  function boot() {
    document.getElementById('version').textContent = 'v' + KD.VERSION;
    return KD.db.open()
      .then(KD.prefs.load)
      .then(KD.workout.loadActive)
      .then(function () {
        KD.gestures.init();
        KD.overlay.init();
        KD.nav.start();
        // Accounts and sync start in the background; the app never waits on the network.
        KD.cloud.onChange(function () {
          var v = KD.nav.route().view;
          if (v === 'account' || v === 'settings' || v === 'profile') KD.nav.refresh();
          // First settle whose data this phone holds, so accounts never mix.
          KD.account.claim().then(function (ok) { if (ok && KD.cloud.isMember()) KD.sync.run(); });
        });
        // Show rows that arrived from another device on screens that list them.
        KD.sync.onChange(function (st) {
          if (st.syncing) return;
          var v = KD.nav.route().view;
          // Settings from another device (units, share switches...) show on every list screen.
          if (st.prefsChanged) {
            st.prefsChanged = false; st.lastGot = 0;
            if (['today', 'history', 'me', 'settings', 'dashboard', 'week', 'stats', 'day', 'viz'].indexOf(v) >= 0) KD.nav.refresh();
            return;
          }
          if (!st.lastGot) return;
          st.lastGot = 0;
          if (v === 'today' || v === 'history') KD.nav.refresh();
        });
        KD.cloud.init();
        // Library loads in the background so the first screen is quick.
        KD.library.load().catch(function (e) { console.warn(e); });
      })
      .catch(function (e) {
        console.error(e);
        document.getElementById('main').textContent = 'Kindred could not start: ' + e.message;
      });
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
