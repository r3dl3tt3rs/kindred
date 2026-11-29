/* Quiet updates (I-Net rule): compare the running version to version.json.
 * When a newer version is out, the service worker fetches it fresh, then the
 * app reloads by itself if no workout is open, or shows a Reload banner.
 * It reloads at most once per version, so a stale cache can never cause a
 * reload loop or a banner that keeps coming back. */
(function () {
  var KD = window.KD;
  var KEY = 'kd-update-tried';

  function tried() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } }
  function markTried(v) { try { sessionStorage.setItem(KEY, v); } catch (e) {} }

  function reload(v) { markTried(v); location.reload(); }

  function banner(v) {
    if (document.getElementById('update-banner')) return;
    var b = KD.h('div#update-banner.banner',
      KD.h('span', 'Kindred ' + v + ' is ready.'),
      KD.h('button.btn', { onclick: function () { markTried(v); b.remove(); } }, 'Later'),
      KD.h('button.btn.primary', { onclick: function () { reload(v); } }, 'Reload'));
    document.body.appendChild(b);
  }

  /* Ask the service worker to fetch the new version, and wait (briefly) for it to take over. */
  function freshWorker() {
    if (!navigator.serviceWorker || !navigator.serviceWorker.getRegistration) return Promise.resolve();
    return navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return;
      return new Promise(function (res) {
        var t = setTimeout(res, 10000);
        navigator.serviceWorker.addEventListener('controllerchange', function () { clearTimeout(t); res(); }, { once: true });
        reg.update().catch(function () { clearTimeout(t); res(); });
      });
    }).catch(function () {});
  }

  var checking = false;
  KD.update = {
    check: function (manual) {
      if (checking) return Promise.resolve();
      checking = true;
      return fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (v) {
        if (!v.version || v.version === KD.VERSION) { if (manual) KD.toast('You have the latest version'); return; }
        // Already reloaded for this version and still running the old one: the
        // new files are on their way. Do not loop; the next open picks them up.
        if (tried() === v.version && !manual) return;
        return freshWorker().then(function () {
          if (manual || KD.workout.current) banner(v.version);
          else reload(v.version);
        });
      }).catch(function () { if (manual) KD.toast('Could not check right now'); })
        .then(function () { checking = false; });
    }
  };
})();
