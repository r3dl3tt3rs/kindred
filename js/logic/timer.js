/* Workout timer math. Pure functions, no DOM.
 *
 * The timer stores timestamps, never a running count, so it stays right when
 * the phone locks, the app is backgrounded, or the page reloads:
 *   started_at       ISO time the workout started
 *   paused_at        ISO time of the current pause, or null when running
 *   paused_seconds   total of all finished pauses
 *   ended_at         ISO time it finished, or null
 *   rest_until       ISO time the current rest ends, or null
 *   clock            the clock on a timed exercise (a 15 min bike), or null:
 *                    { item_id, from, held, off, goal, alerted }, counted in workout seconds
 *                    so pausing the workout stops it too. from: workout
 *                    seconds when it started, held: workout seconds when it
 *                    was paused (null while running), off: seconds paused,
 *                    goal: the target seconds, alerted: the "time is up"
 *                    beep has played.
 *                    Kept on this phone only (not a synced column).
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
      patch.clock = null;
      return patch;
    },

    /* A workout left running: when the last set was more than idleS seconds
     * before now, the fields that end it graceS after that set instead
     * ({ ended_at, active_seconds }), else null. Pauses count only as far
     * as they fit before the new end. */
    idleEnd: function (s, lastMs, now, idleS, graceS) {
      if (!lastMs || now - lastMs <= idleS * 1000) return null;
      var end = lastMs + graceS * 1000;
      var span = Math.max(0, (end - ms(s.started_at)) / 1000);
      var active = span - (s.paused_seconds || 0);
      if (active <= 0) active = span;
      if (s.active_seconds != null) active = Math.min(active, s.active_seconds);
      return { ended_at: new Date(end).toISOString(), active_seconds: Math.round(active) };
    },

    startRest: function (seconds, now) {
      return { rest_until: new Date(now + seconds * 1000).toISOString() };
    },
    /* The timed exercise clock. Each change returns { clock }. */
    clockStart: function (s, itemId, now, goal) {
      return { clock: { item_id: itemId, from: KD.timer.activeSeconds(s, now), held: null, off: 0, goal: goal || 0, alerted: false } };
    },
    clockPause: function (s, now) {
      var c = s.clock;
      if (!c || c.held != null) return {};
      return { clock: Object.assign({}, c, { held: KD.timer.activeSeconds(s, now) }) };
    },
    clockResume: function (s, now) {
      var c = s.clock;
      if (!c || c.held == null) return {};
      return { clock: Object.assign({}, c, { off: (c.off || 0) + Math.max(0, KD.timer.activeSeconds(s, now) - c.held), held: null }) };
    },
    /* Seconds on the exercise clock, or null when it is not running for this item. */
    clockSeconds: function (s, now, itemId) {
      var c = s.clock;
      if (!c || (itemId && c.item_id !== itemId)) return null;
      var at = c.held != null ? c.held : KD.timer.activeSeconds(s, now);
      return Math.max(0, at - c.from - (c.off || 0));
    },

    /* A length of time in words: 45 -> "45 s", 900 -> "15 min", 90 -> "1:30". */
    span: function (sec) {
      sec = Math.max(0, Math.round(sec || 0));
      if (sec < 60) return sec + ' s';
      if (sec % 60 === 0) return sec / 60 + ' min';
      return KD.util.clock(sec);
    },
    /* The next value for a time stepper: 15 s steps under 2 min, 30 s under
     * 10 min, then whole minutes. Snaps to the step. */
    step: function (sec, dir, min) {
      sec = Math.max(0, Math.round(sec || 0));
      var size = (dir > 0 ? sec : sec - 1) < 120 ? 15 : (dir > 0 ? sec : sec - 1) < 600 ? 30 : 60;
      var n = dir > 0 ? Math.floor(sec / size) * size + size : Math.ceil(sec / size) * size - size;
      return Math.max(min || 0, n);
    },

    /* Seconds left in the rest, or null when not resting. Frozen while paused. */
    restRemaining: function (s, now) {
      if (!s.rest_until) return null;
      var at = s.paused_at ? ms(s.paused_at) : now;
      return (ms(s.rest_until) - at) / 1000;
    }
  };
})();
