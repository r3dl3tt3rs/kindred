/* Calendar for programs: which weekday each program day falls on, which
 * calendar week each program week belongs to, and how a new week's targets
 * compare with last week's. Pure functions, no DOM, no storage.
 *
 * Dates are local day keys "YYYY-MM-DD". Weekdays count from Monday (0) to
 * Sunday (6). A program's schedule is one weekday per program day, in order.
 * phase.anchors maps a program week index to the Monday key of its calendar week.
 */
(function () {
  var KD = window.KD;
  var NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  function T() { return KD.config.training; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function key(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(k) { var p = k.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function addDays(k, n) { var d = parse(k); d.setDate(d.getDate() + n); return key(d); }

  var S = KD.schedule = {
    NAMES: NAMES,
    LONG: LONG,
    key: key,
    parse: parse,
    addDays: addDays,

    /* Monday of the week holding this time (ms or Date) as a day key. */
    monday: function (t) {
      var d = new Date(t);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return key(d);
    },
    weekday: function (t) { return (new Date(t).getDay() + 6) % 7; },

    /* Spread n workouts over the week (config), e.g. 3 -> Mon, Wed, Fri. */
    defaultDays: function (n) {
      var d = T().weekdays[n];
      if (d) return d.slice();
      var out = [];
      for (var i = 0; i < Math.min(7, n); i++) out.push(i);
      return out;
    },

    /* A weekday for each of n program days, or the default spread. Two
     * workouts may share a day (someone moved one there on purpose). */
    fit: function (days, n) {
      var s = (days || []).filter(function (x) { return x === Math.floor(x) && x >= 0 && x <= 6; });
      return s.length === n ? s.slice() : S.defaultDays(n);
    },

    /* The weekday a program day falls on in week w: moved for that week
     * (phase.moves['w/d']), or its usual day. */
    weekdayOf: function (phase, schedule, w, d) {
      var m = phase.moves && phase.moves[w + '/' + d];
      return m != null ? m : schedule[d];
    },

    label: function (days) {
      return days.slice().sort().filter(function (d, i, a) { return a.indexOf(d) === i; }).map(function (d) { return NAMES[d]; }).join(', ');
    },

    /* Where week 0 starts: this week, or next week when the program starts
     * on or after the wrap-up day (so a Sunday start does not lose a week). */
    firstMonday: function (startMs) {
      var m = S.monday(startMs);
      return S.weekday(startMs) >= T().wrapUpDay ? addDays(m, 7) : m;
    },

    /* Bring the calendar up to date. Mutates phase.anchors and phase.skipped.
     * pos: from KD.program.position; startMs: program start; nowMs: today.
     * Returns { changed, rolled: { week, missed: ['w/d'] } | null, moved: week | null }.
     *  - Week 0 is anchored when first seen.
     *  - A finished week anchors the next one the Monday after (or this week if later).
     *  - When the current week's calendar week is over: if any of it was done,
     *    the rest is marked missed and the plan moves on; if none was done,
     *    the week moves to this calendar week (the plan waits). */
    sync: function (phase, pos, startMs, nowMs) {
      var a = phase.anchors = phase.anchors || {};
      var out = { changed: false, rolled: null, moved: null };
      var thisMonday = S.monday(nowMs);
      if (!a[0]) { a[0] = S.firstMonday(startMs); out.changed = true; }
      for (var w = 1; w <= pos.week; w++) {
        if (!a[w]) {
          var after = addDays(a[w - 1], 7);
          a[w] = after > thisMonday ? after : thisMonday;
          out.changed = true;
        }
      }
      if (pos.complete) return out;
      var cur = pos.week;
      if (a[cur] < thisMonday) {
        var any = false, missed = [];
        for (var d = 0; d < phase.days.length; d++) {
          var k = cur + '/' + d;
          if (pos.done[k] || pos.skipped[k]) any = true;
          else missed.push(k);
        }
        if (any) {
          phase.skipped = phase.skipped || [];
          missed.forEach(function (k) { if (phase.skipped.indexOf(k) < 0) phase.skipped.push(k); });
          phase.missed = (phase.missed || []).concat(missed.filter(function (k) { return (phase.missed || []).indexOf(k) < 0; }));
          if (cur + 1 < phase.weeks.length) a[cur + 1] = thisMonday;
          out.rolled = { week: cur, missed: missed };
        } else {
          a[cur] = thisMonday;
          out.moved = cur;
        }
        out.changed = true;
      }
      return out;
    },

    /* The last day a missed workout from week w can be made up: the Sunday
     * of the calendar week makeUpWeeks after its own (null if not anchored). */
    makeUpBy: function (phase, w) {
      var a = phase.anchors && phase.anchors[w];
      return a ? addDays(a, 7 * (1 + (T().makeUpWeeks || 0)) - 1) : null;
    },

    /* The date a program day is planned for. */
    dateOf: function (phase, schedule, w, d) {
      var a = phase.anchors && phase.anchors[w];
      return a ? addDays(a, S.weekdayOf(phase, schedule, w, d)) : null;
    },

    /* Program days planned on a date: [{ week, day }] */
    on: function (phase, schedule, dayKey) {
      var out = [];
      var a = phase.anchors || {};
      Object.keys(a).forEach(function (w) {
        w = Number(w);
        if (w >= phase.weeks.length) return;
        schedule.forEach(function (wd, d) { if (S.dateOf(phase, schedule, w, d) === dayKey) out.push({ week: w, day: d }); });
      });
      return out;
    },

    /* How a new target compares with last week's for the same exercise.
     * Returns 'up', 'down', 'same', 'new' or 'assumed'. */
    change: function (prev, next, logged) {
      if (!prev) return 'new';
      if (!logged) return 'assumed';
      if (next.feel) return next.feel === 'heavier' ? 'up' : next.feel === 'lighter' ? 'down' : 'same';
      if (next.weight != null && prev.weight != null) {
        if (next.weight > prev.weight + 1e-6) return 'up';
        if (next.weight < prev.weight - 1e-6) return 'down';
        return 'same';
      }
      var a = next.duration_s != null ? next.duration_s : next.reps, b = prev.duration_s != null ? prev.duration_s : prev.reps;
      if (a != null && b != null) return a > b ? 'up' : a < b ? 'down' : 'same';
      return 'same';
    },

    /* What is still open in a week: days to do, and what was done but not logged.
     * days: [{ k, done (session or null), skipped }], sets by session id,
     * timed(key) says whether an exercise is timed. */
    gaps: function (week, days, setsBySession, timed) {
      var g = { left: 0, unlogged: 0, noWeight: 0, unrated: 0 };
      days.forEach(function (x) {
        if (!x.done) { if (!x.skipped) g.left++; return; }
        var sets = setsBySession[x.done.id] || [];
        (x.done.items || []).forEach(function (it) {
          var mine = sets.filter(function (r) { return r.item_id === it.id; });
          if (!mine.length) { g.unlogged++; return; }
          if (timed(it.exercise_key)) return;
          if (it.target_weight && mine.some(function (r) { return !r.weight; })) g.noWeight++;
          g.unrated += mine.filter(function (r) { return r.rir == null; }).length;
        });
      });
      return g;
    }
  };
})();
