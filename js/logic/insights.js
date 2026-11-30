/* Workout statistics: totals, streaks, records, trends and muscle balance,
 * worked out from finished sessions and their sets. Pure functions, no DOM.
 * Built so a summary can later be shown to friends (KD.insights.card), but
 * nothing here is shared yet.
 *
 * KD.insights.compute(sessions, sets, getExercise, now, planned) -> {
 *   (planned: optional { session id: day key } for program workouts done on
 *   another day; their week is the planned one)
 *   totals { workouts, seconds, sets, reps, volume, days },
 *   month { workouts, seconds, volume, days }, prevMonth { ... },
 *   streak { current, best } (weeks in a row with a workout),
 *   perWeek (average workouts a week over the last 8 weeks),
 *   weeks [{ monday, workouts, volume, seconds }] (last 8, oldest first),
 *   records [{ key, name, weight, reps, e1rm, at }] (best estimated max per lift),
 *   recent [{ key, name, kind, value, prev, at }] (new bests in the last 30 days),
 *   lifts [{ key, name, points [{ at, e1rm }], change }] (top lifts over time),
 *   muscles [{ id, label, sets, share }] (sets by main muscle, last 30 days),
 *   favoriteDay (0 Mon .. 6 Sun or null), avgSeconds
 * }
 */
(function () {
  var KD = window.KD;
  var DAY = 86400000;
  var WEEKS = 8;

  function e1rm(w, r, rir) { return KD.program ? KD.program.e1rm(w, r, rir) : (w && r ? w * (1 + (r + 2) / 30) : 0); }
  function monday(t) { return KD.schedule.monday(t); }

  // Muscles from the library, folded into the groups people think in.
  var GROUPS = {
    chest: 'Chest', shoulders: 'Shoulders', triceps: 'Arms', biceps: 'Arms', forearms: 'Arms',
    lats: 'Back', 'middle back': 'Back', 'lower back': 'Back', traps: 'Back', neck: 'Back',
    quadriceps: 'Legs', hamstrings: 'Legs', glutes: 'Legs', calves: 'Legs', adductors: 'Legs', abductors: 'Legs',
    abdominals: 'Core'
  };

  function windowTotals(sessions, setsBy, from, to) {
    var s = sessions.filter(function (x) { var t = Date.parse(x.started_at); return t >= from && t < to; });
    var days = {};
    var vol = 0;
    s.forEach(function (x) {
      days[KD.schedule.key(new Date(x.started_at))] = true;
      vol += KD.stats.volume(setsBy[x.id] || []);
    });
    return {
      workouts: s.length,
      seconds: s.reduce(function (t, x) { return t + (x.active_seconds || 0); }, 0),
      volume: vol,
      days: Object.keys(days).length
    };
  }

  var I = KD.insights = {
    GROUPS: GROUPS,

    compute: function (sessions, sets, getExercise, now, planned) {
      now = now || Date.now();
      var done = sessions.filter(function (s) { return s.status === 'done' || s.status == null; })
        .sort(function (a, b) { return a.started_at < b.started_at ? -1 : 1; });
      var ids = {};
      done.forEach(function (s) { ids[s.id] = s; });
      var mine = sets.filter(function (x) { return ids[x.session_id]; });
      var setsBy = {};
      mine.forEach(function (x) { (setsBy[x.session_id] = setsBy[x.session_id] || []).push(x); });

      var out = {};
      var allDays = {};
      done.forEach(function (s) { allDays[KD.schedule.key(new Date(s.started_at))] = true; });
      out.totals = {
        workouts: done.length,
        seconds: done.reduce(function (t, s) { return t + (s.active_seconds || 0); }, 0),
        sets: mine.length,
        reps: mine.reduce(function (t, x) { return t + (x.reps || 0); }, 0),
        volume: KD.stats.volume(mine),
        days: Object.keys(allDays).length
      };
      out.month = windowTotals(done, setsBy, now - 30 * DAY, now + DAY);
      out.prevMonth = windowTotals(done, setsBy, now - 60 * DAY, now - 30 * DAY);
      out.avgSeconds = done.length ? Math.round(out.totals.seconds / done.length) : 0;

      // Weeks: the last eight, and streaks of weeks with at least one workout.
      var thisMon = monday(now);
      var byWeek = {};
      done.forEach(function (s) {
        // A program workout done on another day counts for its planned week.
        var k = monday(planned && planned[s.id] ? KD.schedule.parse(planned[s.id]).getTime() : Date.parse(s.started_at));
        var w = byWeek[k] = byWeek[k] || { workouts: 0, volume: 0, seconds: 0 };
        w.workouts++;
        w.volume += KD.stats.volume(setsBy[s.id] || []);
        w.seconds += s.active_seconds || 0;
      });
      out.weeks = [];
      for (var i = WEEKS - 1; i >= 0; i--) {
        var m = KD.schedule.addDays(thisMon, -7 * i);
        var w = byWeek[m] || { workouts: 0, volume: 0, seconds: 0 };
        out.weeks.push({ monday: m, workouts: w.workouts, volume: w.volume, seconds: w.seconds });
      }
      var past = out.weeks.slice(0, WEEKS - 1);
      out.perWeek = Math.round(10 * past.reduce(function (t, w) { return t + w.workouts; }, 0) / past.length) / 10;
      // Current streak: this week counts if it has a workout; an empty week so far does not break it.
      var cur = 0, k = thisMon;
      if (!byWeek[k]) k = KD.schedule.addDays(k, -7);
      while (byWeek[k]) { cur++; k = KD.schedule.addDays(k, -7); }
      var best = 0, run = 0, prev = null;
      Object.keys(byWeek).sort().forEach(function (m) {
        run = prev && KD.schedule.addDays(prev, 7) === m ? run + 1 : 1;
        best = Math.max(best, run);
        prev = m;
      });
      out.streak = { current: cur, best: best };

      // Favourite day of the week.
      var dow = [0, 0, 0, 0, 0, 0, 0];
      done.forEach(function (s) { dow[KD.schedule.weekday(Date.parse(s.started_at))]++; });
      var top = Math.max.apply(null, dow);
      out.favoriteDay = top ? dow.indexOf(top) : null;

      // Records: best estimated max per weighted exercise, and new bests lately.
      var rec = {}, recent = [];
      mine.slice().sort(function (a, b) { return a.done_at < b.done_at ? -1 : 1; }).forEach(function (x) {
        if (!x.weight || !x.reps) return;
        var est = e1rm(x.weight, x.reps, x.rir);
        var r = rec[x.exercise_key];
        if (!r) { rec[x.exercise_key] = { key: x.exercise_key, name: x.exercise_name, weight: x.weight, reps: x.reps, e1rm: est, at: x.done_at, heaviest: x.weight }; return; }
        if (x.weight > r.heaviest + 1e-6 && Date.parse(x.done_at) >= now - 30 * DAY) {
          recent.push({ key: x.exercise_key, name: x.exercise_name, kind: 'weight', value: x.weight, prev: r.heaviest, at: x.done_at });
        }
        r.heaviest = Math.max(r.heaviest, x.weight);
        if (est > r.e1rm + 1e-6) { r.e1rm = est; r.weight = x.weight; r.reps = x.reps; r.at = x.done_at; }
      });
      out.records = Object.keys(rec).map(function (k) { return rec[k]; }).sort(function (a, b) { return b.e1rm - a.e1rm; });
      // Keep only the latest best per exercise.
      var seenRecent = {};
      out.recent = recent.reverse().filter(function (r) { if (seenRecent[r.key]) return false; seenRecent[r.key] = true; return true; }).slice(0, 6);

      // Lifts over time: the three most logged weighted exercises, best estimate per session.
      var count = {};
      mine.forEach(function (x) { if (x.weight && x.reps) count[x.exercise_key] = (count[x.exercise_key] || 0) + 1; });
      out.lifts = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).slice(0, 3).map(function (key) {
        var points = [];
        done.forEach(function (s) {
          var best = (setsBy[s.id] || []).filter(function (x) { return x.exercise_key === key; })
            .reduce(function (b, x) { return Math.max(b, e1rm(x.weight, x.reps, x.rir)); }, 0);
          if (best) points.push({ at: s.started_at, e1rm: best });
        });
        var first = points[0], last = points[points.length - 1];
        return { key: key, name: rec[key].name, points: points, change: first && last && first.e1rm ? (last.e1rm - first.e1rm) / first.e1rm : 0 };
      });

      // Muscle balance: sets in the last 30 days by group (main muscle counts 1).
      var groups = {}, total = 0;
      mine.forEach(function (x) {
        if (Date.parse(x.done_at) < now - 30 * DAY) return;
        var ex = getExercise(x.exercise_key);
        var m = ex && ex.primary_muscles && ex.primary_muscles[0];
        var g = m ? GROUPS[m] || 'Other' : 'Other';
        groups[g] = (groups[g] || 0) + 1;
        total++;
      });
      out.muscles = Object.keys(groups).map(function (g) { return { id: g.toLowerCase(), label: g, sets: groups[g], share: total ? groups[g] / total : 0 }; })
        .sort(function (a, b) { return b.sets - a.sets; });
      return out;
    },

    /* The few numbers a friend would see on your profile later. share (from
     * prefs) switches parts off; a part switched off is left out, not zeroed.
     * st may be null (no workouts yet). athlete (setup answers) gives the body
     * stats, which are shared only when switched on (off by default). */
    card: function (st, share, athlete, now) {
      share = share || {};
      var on = function (k) { return share[k] !== false && share[k] != null; };
      var dflt = function (k) { return share[k] !== false; };
      var a = athlete || {};
      var year = new Date(now || Date.now()).getFullYear();
      return {
        workouts: st && dflt('workouts') ? st.totals.workouts : null,
        streak: st && dflt('streak') ? st.streak.current : null,
        perWeek: st && dflt('perWeek') ? st.perWeek : null,
        top: st && dflt('lifts') ? st.records.slice(0, 3).map(function (r) { return { name: r.name, weight: r.weight, reps: r.reps }; }) : [],
        height_cm: on('height') && a.height_cm ? a.height_cm : null,
        weight_kg: on('weight') && a.weight_kg ? a.weight_kg : null,
        age: on('age') && a.birth_year ? year - a.birth_year : null
      };
    },

    /* Keep only the lifts you track (KD.library.tracked) in the parts of the
     * stats that are about lifts: records, new bests and strength trends.
     * Totals, volume and streaks still count every exercise. */
    trackedOnly: function (st, isTracked) {
      return Object.assign({}, st, {
        records: st.records.filter(function (r) { return isTracked(r.key); }),
        recent: st.recent.filter(function (r) { return isTracked(r.key); }),
        lifts: st.lifts.filter(function (l) { return isTracked(l.key); })
      });
    },

    /* Lift progress over a range. For each weighted exercise logged in the
     * range: best estimated max per session, the change from the first to the
     * last session in the range, and the best ever.
     * days: range length (null for all time). Returns { lifts: [...], avg, from }
     *   lifts [{ key, name, points [{ at, e1rm, weight, reps }], first, last, change, best, sessions }]
     *   sorted by how often they were logged; avg is the mean change of lifts
     *   with two or more sessions in the range (null if none). */
    progress: function (sessions, sets, days, now, limit) {
      now = now || Date.now();
      var from = days ? now - days * DAY : 0;
      var done = {};
      sessions.forEach(function (s) { if (s.status === 'done' || s.status == null) done[s.id] = s; });
      var by = {};
      sets.forEach(function (x) {
        var s = done[x.session_id];
        if (!s || !x.weight || !x.reps) return;
        var t = Date.parse(s.started_at);
        if (t < from) return;
        var l = by[x.exercise_key] = by[x.exercise_key] || { key: x.exercise_key, name: x.exercise_name, per: {}, sets: 0 };
        l.sets++;
        var est = e1rm(x.weight, x.reps, x.rir);
        var p = l.per[s.id];
        if (!p || est > p.e1rm) l.per[s.id] = { at: s.started_at, e1rm: est, weight: x.weight, reps: x.reps };
      });
      var lifts = Object.keys(by).map(function (k) {
        var l = by[k];
        var pts = Object.keys(l.per).map(function (id) { return l.per[id]; }).sort(function (a, b) { return a.at < b.at ? -1 : 1; });
        var first = pts[0], last = pts[pts.length - 1];
        var best = pts.reduce(function (b, p) { return p.e1rm > b.e1rm ? p : b; }, pts[0]);
        return { key: k, name: l.name, points: pts, first: first, last: last, best: best, sessions: pts.length, sets: l.sets,
          change: pts.length > 1 && first.e1rm ? (last.e1rm - first.e1rm) / first.e1rm : null };
      }).sort(function (a, b) { return b.sessions - a.sessions || b.sets - a.sets; });
      var moved = lifts.filter(function (l) { return l.change != null; });
      return {
        from: from,
        lifts: limit ? lifts.slice(0, limit) : lifts,
        count: lifts.length,
        avg: moved.length ? moved.reduce(function (t, l) { return t + l.change; }, 0) / moved.length : null
      };
    },

    /* Strength for your size: best estimated max divided by body weight, for
     * lifts with a record. Reference tables for percentiles by age, sex and
     * body weight will plug in here (KD.insights.standards), once they are
     * sourced; until then this is your own ratio only. */
    relative: function (records, bodyKg) {
      if (!bodyKg) return [];
      return records.map(function (r) { return { key: r.key, name: r.name, e1rm: r.e1rm, ratio: r.e1rm / bodyKg }; });
    },
    standards: null
  };
})();
