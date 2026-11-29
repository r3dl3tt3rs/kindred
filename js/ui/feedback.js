/* Sound, vibration and screen wake lock for gym use. */
(function () {
  var KD = window.KD;
  var ctx = null;
  var lock = null;
  var wantLock = false;

  function beep(freq, dur, at) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq;
    o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.4, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.start(at); o.stop(at + dur + 0.05);
  }

  KD.feedback = {
    /* Call from a tap so iOS lets audio play later. */
    unlock: function () {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
      } catch (e) { ctx = null; }
    },
    restDone: function () {
      if (KD.prefs.get('sound') && ctx) {
        try { var t = ctx.currentTime; beep(880, 0.15, t); beep(880, 0.15, t + 0.25); beep(1320, 0.3, t + 0.5); } catch (e) {}
      }
      if (KD.prefs.get('vibrate') && navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
    },
    tick: function () {
      if (KD.prefs.get('sound') && ctx) { try { beep(660, 0.08, ctx.currentTime); } catch (e) {} }
    },

    /* Keep the screen on while a workout is open. Re-acquired on return. */
    keepAwake: function (on) {
      wantLock = on;
      if (!('wakeLock' in navigator)) return;
      if (on && !lock && document.visibilityState === 'visible') {
        navigator.wakeLock.request('screen').then(function (l) {
          lock = l;
          l.addEventListener('release', function () { lock = null; });
        }).catch(function () {});
      } else if (!on && lock) {
        lock.release().catch(function () {});
        lock = null;
      }
    }
  };

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && wantLock) KD.feedback.keepAwake(true);
  });
})();
