/* Workout sessions and logged sets. Every change is saved to the device at
 * once (and queued in the outbox for future sync), so closing the app, a dead
 * battery or a dropped signal never loses a set.
 *
 * sessions row:     id, user_id, template_id, name, items[], cursor, status
 *                   (in_progress, done, abandoned), started_at, paused_at,
 *                   paused_seconds, rest_until, ended_at, active_seconds,
 *                   effort, notes
 * items[] entry:    id, exercise_key, name, sets, reps, duration_s, rest_s, and
 *                   for program workouts: role, reps_low, reps_high, rir,
 *                   target_weight (kg), why, change (vs last week: up, down,
 *                   same, new, assumed), prev_weight (last week's target, kg)
 *                   program_id, program_phase, program_week, program_day: set
 *                   when the session is a program workout
 * session_sets row: id, session_id, item_id, exercise_key, exercise_name,
 *                   set_no, reps, weight (kg), duration_s, distance_m, rir
 *                   (reps left in reserve, from the Easy/Good/Hard/Max rating), done_at
 */
(function () {
  var KD = window.KD;
  var U = KD.util;

  function save(s) { return KD.db.put('sessions', s); }

  function itemFrom(ex, spec) {
    spec = spec || {};
    var timed = KD.library.isTimed(ex);
    var d = KD.prefs.values;
    var it = {
      id: U.uuid(),
      exercise_key: ex.key,
      name: ex.name,
      sets: spec.sets || d.sets,
      reps: timed ? null : (spec.reps || d.reps),
      duration_s: timed || spec.duration_s ? (spec.duration_s || d.timedSeconds) : null,
      rest_s: spec.rest_s != null ? spec.rest_s : d.restSeconds
    };
    // Program targets ride along so the player can show them.
    ['role', 'reps_low', 'reps_high', 'rir', 'target_weight', 'why', 'change', 'prev_weight', 'plan_item_id', 'added', 'slot', 'swapped'].forEach(function (k) {
      if (spec[k] != null) it[k] = spec[k];
    });
    return it;
  }

  var W = KD.workout = {
    current: null,

    /* The in-progress session, if any. Kept in memory once loaded. */
    loadActive: function () {
      return KD.db.byIndex('sessions', 'status', 'in_progress').then(function (list) {
        list.sort(function (a, b) { return a.started_at < b.started_at ? 1 : -1; });
        W.current = list[0] || null;
        return W.current;
      });
    },

    /* opts: { name, template_id, program: {id, phase, week, day},
     *         items: [{exercise_key, sets, reps, duration_s, rest_s, ...targets}] } */
    start: function (opts) {
      opts = opts || {};
      var items = (opts.items || []).map(function (it) {
        var ex = KD.library.get(it.exercise_key);
        return ex ? itemFrom(ex, it) : null;
      }).filter(Boolean);
      var s = {
        id: U.uuid(),
        user_id: null,
        template_id: opts.template_id || null,
        program_id: opts.program ? opts.program.id : null,
        program_phase: opts.program ? opts.program.phase : null,
        program_week: opts.program ? opts.program.week : null,
        program_day: opts.program ? opts.program.day : null,
        name: opts.name || 'Workout',
        items: items,
        cursor: 0,
        status: 'in_progress',
        started_at: U.nowIso(),
        paused_at: null,
        paused_seconds: 0,
        rest_until: null,
        ended_at: null,
        active_seconds: null,
        effort: null,
        notes: ''
      };
      W.current = s;
      KD.usage && KD.usage.track('workout_start', { from: opts.program ? 'program' : opts.template_id ? (KD.plans.isStarter(opts.template_id) ? 'starter' : 'plan') : 'custom', exercises: items.length });
      return save(s);
    },

    patch: function (fields) {
      Object.assign(W.current, fields);
      return save(W.current);
    },

    /* Adds at the end and goes to it (stay: keep the current exercise). */
    addExercise: function (key, spec, stay) {
      var ex = KD.library.get(key);
      if (!ex || !W.current) return Promise.resolve(null);
      var it = itemFrom(ex, spec);
      W.current.items.push(it);
      if (!stay) W.current.cursor = W.current.items.length - 1;
      return save(W.current).then(function () { return it; });
    },

    removeItem: function (itemId) {
      var s = W.current;
      var i = s.items.findIndex(function (it) { return it.id === itemId; });
      if (i < 0) return Promise.resolve();
      s.items.splice(i, 1);
      s.cursor = Math.max(0, Math.min(s.cursor, s.items.length - 1));
      return save(s);
    },

    /* Swap an exercise for another (spec: program targets, if any). With no
     * sets logged it is replaced where it stands. With kept sets logged, it
     * ends there (those sets stay, under its own name) and the new exercise
     * follows it with the sets that were left. Goes to the new one. */
    replaceItem: function (itemId, key, spec, kept) {
      var s = W.current, ex = KD.library.get(key);
      var i = s ? s.items.findIndex(function (it) { return it.id === itemId; }) : -1;
      if (i < 0 || !ex) return Promise.resolve(null);
      var old = s.items[i];
      spec = Object.assign({}, spec || {});
      var timed = KD.library.isTimed(ex), wasTimed = old.duration_s != null && old.reps == null;
      if (spec.sets == null) spec.sets = old.sets;
      if (spec.rest_s == null) spec.rest_s = old.rest_s;
      if (!spec.reps && !timed && !wasTimed) spec.reps = old.reps;
      if (!spec.duration_s && timed && wasTimed) spec.duration_s = old.duration_s;
      if (kept) spec.sets = Math.max(1, spec.sets - kept);
      var it = itemFrom(ex, spec);
      if (kept) {
        old.sets = kept;
        delete old.plan_item_id;
        s.items.splice(i + 1, 0, it);
        s.cursor = i + 1;
      } else {
        s.items[i] = it;
        s.cursor = i;
      }
      if (s.clock && s.clock.item_id === itemId) s.clock = null;
      return save(s).then(function () { return it; });
    },

    /* Done with an exercise before its last set: the sets logged are what it
     * was. They count like any other; nothing is marked skipped. */
    endItem: function (itemId, logged) {
      var it = W.current && W.current.items.filter(function (x) { return x.id === itemId; })[0];
      if (!it || !logged) return Promise.resolve();
      it.sets = logged;
      return save(W.current);
    },

    moveItem: function (itemId, dir) {
      var s = W.current;
      var i = s.items.findIndex(function (it) { return it.id === itemId; });
      var j = i + dir;
      if (i < 0 || j < 0 || j >= s.items.length) return Promise.resolve();
      var t = s.items[i]; s.items[i] = s.items[j]; s.items[j] = t;
      if (s.cursor === i) s.cursor = j; else if (s.cursor === j) s.cursor = i;
      return save(s);
    },

    /* Move an exercise to position j (0 is first). */
    moveTo: function (itemId, j) {
      var s = W.current;
      var i = s.items.findIndex(function (it) { return it.id === itemId; });
      if (i < 0 || j < 0 || j >= s.items.length || i === j) return Promise.resolve();
      var cur = s.items[s.cursor];
      var it = s.items.splice(i, 1)[0];
      s.items.splice(j, 0, it);
      s.cursor = Math.max(0, s.items.indexOf(cur));
      return save(s);
    },

    sets: function (sessionId) {
      return KD.db.byIndex('session_sets', 'session_id', sessionId || (W.current && W.current.id)).then(function (list) {
        return list.sort(function (a, b) { return a.done_at < b.done_at ? -1 : 1; });
      });
    },

    /* Log one set and start the rest countdown. values: { reps, weight (kg), duration_s, rir } */
    logSet: function (item, values, doneSets) {
      var s = W.current;
      var row = {
        id: U.uuid(),
        session_id: s.id,
        item_id: item.id,
        exercise_key: item.exercise_key,
        exercise_name: item.name,
        set_no: doneSets + 1,
        reps: values.reps != null ? values.reps : null,
        weight: values.weight != null ? values.weight : null,
        duration_s: values.duration_s != null ? values.duration_s : null,
        distance_m: null,
        rir: values.rir != null ? values.rir : null,
        done_at: U.nowIso()
      };
      // Stays on this exercise: the player asks how the set felt, then moves on (W.next).
      KD.usage && KD.usage.track('set_log');
      return KD.db.put('session_sets', row).then(function () {
        return W.patch(KD.timer.startRest(item.rest_s || KD.prefs.get('restSeconds'), Date.now()));
      }).then(function () { return row; });
    },

    /* The next exercise with sets still to do after the current one (wrapping
     * round), or -1 when every exercise has its target sets. */
    nextOpen: function (sets) {
      var s = W.current;
      if (!s) return -1;
      var n = s.items.length, count = {};
      sets.forEach(function (r) { count[r.item_id] = (count[r.item_id] || 0) + 1; });
      for (var k = 1; k <= n; k++) {
        var i = (s.cursor + k) % n;
        if ((count[s.items[i].id] || 0) < s.items[i].sets) return i;
      }
      return -1;
    },

    updateSet: function (row) { return KD.db.put('session_sets', row); },
    deleteSet: function (id) { return KD.db.del('session_sets', id); },

    pause: function () { return W.patch(KD.timer.pause(W.current, Date.now())); },
    resume: function () { return W.patch(KD.timer.resume(W.current, Date.now())); },
    restAdjust: function (delta) {
      var s = W.current;
      if (!s.rest_until) return Promise.resolve();
      return W.patch({ rest_until: new Date(Date.parse(s.rest_until) + delta * 1000).toISOString() });
    },
    restSkip: function () { return W.patch({ rest_until: null }); },

    /* The clock on a timed exercise (KD.timer.clock*). Starting it ends any
     * rest and resumes a paused workout: tapping Start means you are going. */
    clockStart: function (item, goal) {
      var go = W.current.paused_at ? W.resume() : Promise.resolve();
      return go.then(function () {
        return W.patch(Object.assign({ rest_until: null }, KD.timer.clockStart(W.current, item.id, Date.now(), goal)));
      });
    },
    clockPause: function () { return W.patch(KD.timer.clockPause(W.current, Date.now())); },
    clockResume: function () {
      var go = W.current.paused_at ? W.resume() : Promise.resolve();
      return go.then(function () { return W.patch(KD.timer.clockResume(W.current, Date.now())); });
    },
    clockGoal: function (goal) {
      var c = W.current && W.current.clock;
      if (!c) return Promise.resolve();
      return W.patch({ clock: Object.assign({}, c, { goal: goal, alerted: c.alerted && goal <= KD.timer.clockSeconds(W.current, Date.now()) }) });
    },
    /* Beep once when the clock reaches its goal (it keeps counting). */
    clockCheck: function () {
      var s = W.current, c = s && s.clock;
      if (!c || c.alerted || !c.goal || c.held != null || s.paused_at) return false;
      if (KD.timer.clockSeconds(s, Date.now()) < c.goal) return false;
      c.alerted = true;
      KD.feedback.restDone();
      KD.haptic && KD.haptic('success');
      W.patch({});
      return true;
    },

    finish: function (fields) {
      var now = Date.now(), s = W.current;
      var patch = KD.timer.finish(s, now);
      patch.status = 'done';
      Object.assign(patch, fields || {});
      return W.patch(patch).then(function () {
        W.current = null;
        // Left running long after the last set: it ends just after that set.
        return W.sets(s.id).then(function (sets) {
          var idle = W.idleEnd(s, sets, now);
          KD.usage && KD.usage.track('workout_finish', { minutes: Math.round(((idle || s).active_seconds || 0) / 60), program: !!s.program_id, trimmed: !!idle });
          return idle ? save(Object.assign(s, idle)) : s;
        });
      }).then(function () { return s; });
    },

    /* { ended_at, active_seconds } for a workout whose last set was long
     * before now (KD.config.training.idleEndMinutes), else null. */
    idleEnd: function (s, sets, now) {
      var T = KD.config.training, last = 0;
      sets.forEach(function (r) { var t = Date.parse(r.done_at); if (t > last) last = t; });
      return KD.timer.idleEnd(s, last, now, T.idleEndMinutes * 60, T.idleGraceMinutes * 60);
    },

    /* Workouts finished before v0.34 that were left running for hours after
     * their last set: end them just after it, and update their post. */
    tidyIdle: function () {
      var T = KD.config.training;
      return W.history().then(function (list) {
        var long = list.filter(function (s) { return s.ended_at && (s.active_seconds || 0) > T.idleEndMinutes * 60; });
        return Promise.all(long.map(function (s) {
          return W.sets(s.id).then(function (sets) {
            var fix = W.idleEnd(s, sets, Date.parse(s.ended_at));
            if (!fix) return null;
            return KD.db.put('sessions', Object.assign(s, fix)).then(function () { return KD.social.refresh(s.id); }).then(function () { return s.id; });
          });
        }));
      }).then(function (ids) { return ids.filter(Boolean); });
    },

    abandon: function () {
      var patch = KD.timer.finish(W.current, Date.now());
      patch.status = 'abandoned';
      KD.usage && KD.usage.track('workout_abandon', { minutes: Math.round((patch.active_seconds || 0) / 60) });
      return W.patch(patch).then(function () { W.current = null; });
    },

    /* Finished sessions, newest first. */
    history: function () {
      return KD.db.byIndex('sessions', 'status', 'done').then(function (list) {
        return list.sort(function (a, b) { return a.started_at < b.started_at ? 1 : -1; });
      });
    },

    /* Sets from earlier sessions for one exercise, grouped by session, newest first. */
    pastSets: function (exerciseKey, excludeSessionId) {
      return KD.db.byIndex('session_sets', 'exercise_key', exerciseKey).then(function (list) {
        return KD.stats.bySession(list.filter(function (r) { return r.session_id !== excludeSessionId; }));
      });
    },

    deleteSession: function (id) {
      return W.sets(id).then(function (sets) {
        return Promise.all(sets.map(function (r) { return KD.db.del('session_sets', r.id); }));
      }).then(function () { return KD.social.remove(id); })
        .then(function () { return KD.db.del('sessions', id); });
    }
  };
})();
