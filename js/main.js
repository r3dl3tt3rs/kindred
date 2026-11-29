/* Boot. Bump KD.VERSION, version.json and CACHE in sw.js together. */
(function () {
  var KD = window.KD;
  KD.VERSION = '0.2.0';

  function boot() {
    document.getElementById('version').textContent = 'v' + KD.VERSION;
    return KD.db.open()
      .then(KD.prefs.load)
      .then(KD.workout.loadActive)
      .then(function () {
        KD.nav.start();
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
