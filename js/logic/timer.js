/* Workout timer math. Pure functions, no DOM.
 *
 * The timer stores timestamps, never a running count, so it stays right when
 * the phone locks, the app is backgrounded, or the page reloads:
 *   started_at       ISO time the workout started
 *   paused_at        ISO time of the current pause, or null when running
 *   paused_seconds   total of all finished pauses
 *   ended_at         ISO time it finished, or null
 *   rest_until       ISO time the current rest ends, or null
 */
(function () {
  var KD = window.KD;
  var ms = function (iso) { return iso ? Date.parse(iso) : null; };

  function pausedSeconds(s, now) {
    var extra = s.paused_at ? Math.max(0, (now - ms(s.paused_at)) / 1000) : 0;
    return (s.paused_seconds || 0) + extra;
  }

  KD.timer = {
    isPaused: function (s) { return !!s.paused_at; },

    pausedSeconds: function (s, now) {
      return pausedSeconds(s, s.ended_at ? ms(s.ended_at) : now);
    },

    activeSeconds: function (s, now) {
      var end = s.ended_at ? ms(s.ended_at) : now;
      var total = Math.max(0, (end - ms(s.started_at)) / 1000);
      return Math.max(0, total - pausedSeconds(s, end));
    },

    /* Each returns the fields to change on the session. */
    pause: function (s, now) {
      if (s.paused_at || s.ended_at) return {};
      return { paused_at: new Date(now).toISOString() };
    },
    resume: function (s, now) {
      if (!s.paused_at) return {};
      var patch = {
        paused_at: null,
        paused_seconds: (s.paused_seconds || 0) + Math.max(0, (now - ms(s.paused_at)) / 1000)
      };
      // A rest countdown does not run while paused: push its end out by the pause.
      if (s.rest_until) patch.rest_until = new Date(ms(s.rest_until) + (now - ms(s.paused_at))).toISOString();
      return patch;
    },
    finish: function (s, now) {
      var patch = KD.timer.resume(s, now);
      var merged = Object.assign({}, s, patch, { ended_at: new Date(now).toISOString() });
      patch.ended_at = merged.ended_at;
      patch.active_seconds = Math.round(KD.timer.activeSeconds(merged, now));
      patch.paused_seconds = Math.round(merged.paused_seconds || 0);
      patch.rest_until = null;
      return patch;
    },

    startRest: function (seconds, now) {
      return { rest_until: new Date(now + seconds * 1000).toISOString() };
    },
    /* Seconds left in the rest, or null when not resting. Frozen while paused. */
    restRemaining: function (s, now) {
      if (!s.rest_until) return null;
      var at = s.paused_at ? ms(s.paused_at) : now;
      return (ms(s.rest_until) - at) / 1000;
    }
  };
})();
