/* Quiet updates (I-Net rule): compare the running version to version.json.
 * If newer, reload by itself when no workout is open, otherwise show a banner. */
(function () {
  var KD = window.KD;

  function banner(v) {
    if (document.getElementById('update-banner')) return;
    document.body.appendChild(KD.h('div#update-banner.banner',
      KD.h('span', 'Kindred ' + v + ' is ready.'),
      KD.h('button.btn.primary', { onclick: function () { location.reload(); } }, 'Reload')));
  }

  KD.update = {
    check: function (manual) {
      return fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (v) {
        if (!v.version || v.version === KD.VERSION) { if (manual) KD.toast('You have the latest version'); return; }
        var reg = navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration() : Promise.resolve(null);
        return reg.then(function (r) { return r && r.update(); }).catch(function () {}).then(function () {
          if (!KD.workout.current && !manual) location.reload();
          else banner(v.version);
        });
      }).catch(function () { if (manual) KD.toast('Could not check right now'); });
    }
  };
})();
