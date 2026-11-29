/* Programs: a phased plan made from the setup answers (js/logic/program.js),
 * saved on the device and synced. Workouts from a program are worked out
 * fresh each time from the plan and the sets logged so far, so targets always
 * reflect the latest numbers.
 *
 * programs row: id, owner_id, name, status ('active', 'done', 'ended'),
 *   data { version, inputs (setup answers used), phase (current), past[] (reviews) },
 *   started_at, ended_at, created_at, updated_at
 * A program workout's plan id is "program:<program id>:<week>:<day>".
 */
(function () {
  var KD = window.KD;
  var U = KD.util;
  var PG = KD.program;

  function ctx() { return { get: KD.library.get, isTimed: KD.library.isTimed }; }
  function units() { return KD.prefs.get('units'); }
  function roundKg() {
    var u = units();
    return KD.units.fromDisplay(KD.prefs.get('weightStep')[u], u);
  }
  function fmtKg(kg) { return KD.units.format(kg, units()); }

  var R = KD.programs = {
    ctx: ctx,
    /* The clock targets are worked out against (tests move it). */
    now: function () { return Date.now(); },

    list: function () {
      return KD.db.all('programs').then(function (l) {
        return l.sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
      });
    },

    active: function () {
      return R.list().then(function (l) { return l.filter(function (p) { return p.status === 'active'; })[0] || null; });
    },

    get: function (id) { return KD.db.get('programs', id); },

    /* A first phase for these answers, not saved yet. */
    preview: function (info) {
      return KD.library.load().then(function () { return PG.buildPhase(info, ctx(), { no: 1, stage: 0 }); });
    },

    /* Save a new active program; any other active one ends. */
    create: function (info, phase) {
      return R.list().then(function (all) {
        var ending = all.filter(function (p) { return p.status === 'active'; }).map(function (p) {
          p.status = 'ended'; p.ended_at = U.nowIso(); return p;
        });
        var row = {
          id: U.uuid(), owner_id: null,
          name: KD.config.training.goals.filter(function (g) { return g.id === info.goal; }).map(function (g) { return g.label; })[0] || 'My program',
          status: 'active',
          data: { version: 1, inputs: info, phase: phase, past: [] },
          started_at: U.nowIso(), ended_at: null
        };
        return (ending.length ? KD.db.put('programs', ending) : Promise.resolve()).then(function () {
          return KD.db.put('programs', row);
        });
      });
    },

    save: function (p) { return KD.db.put('programs', p); },

    end: function (p) {
      p.status = 'ended'; p.ended_at = U.nowIso();
      return R.save(p);
    },

    /* Finished sessions that belong to this program. */
    sessions: function (p) {
      return KD.workout.history().then(function (list) {
        return list.filter(function (s) { return s.program_id === p.id; });
      });
    },

    /* Where the person is now: { position, sessions, week, day } */
    state: function (p) {
      return R.sessions(p).then(function (sessions) {
        var pos = PG.position(p.data.phase, sessions);
        return { position: pos, sessions: sessions };
      });
    },

    /* A program day as a plan the overview and player understand, with today's targets. */
    workout: function (p, w, d) {
      var phase = p.data.phase;
      var day = phase.days[d], week = phase.weeks[w];
      if (!day || !week) return Promise.resolve(null);
      var info = p.data.inputs || {};
      var now = R.now();
      return KD.library.load().then(function () {
        return Promise.all(day.items.map(function (it) { return KD.workout.pastSets(it.exercise_key); }));
      }).then(function (pasts) {
        var items = day.items.map(function (it, i) {
          var rx = PG.weekRx(it, week);
          var sg = PG.suggest(it, pasts[i], { week: week, now: now, bodyKg: info.weight_kg, experience: info.experience,
            age: PG.age(info, now), roundKg: roundKg(), fmt: fmtKg }, ctx());
          return {
            exercise_key: it.exercise_key, name: it.name, role: it.role, slot: it.slot,
            sets: rx.sets, reps: rx.duration_s ? null : sg.reps, duration_s: rx.duration_s ? sg.duration_s : null,
            rest_s: it.rest_s, reps_low: rx.reps_low, reps_high: rx.reps_high, rir: rx.rir,
            target_weight: sg.weight, why: sg.why
          };
        });
        var t = {
          id: 'program:' + p.id + ':' + w + ':' + d,
          name: day.name, focus: day.focus, readonly: true, origin: 'program',
          program: { id: p.id, name: p.name, phase: phase.no, phase_name: phase.name, week: w, day: d,
            weeks: phase.weeks.length, week_label: week.label, deload: !!week.deload, rir: week.rir },
          items: items
        };
        t.est_minutes = items.length ? KD.planMath.minutes(items) : 0;
        t.equipment = KD.planMath.equipment(items, KD.library.get);
        return t;
      });
    },

    /* "program:<id>:<w>:<d>" -> plan */
    find: function (ref) {
      var m = String(ref).split(':');
      return R.get(m[1]).then(function (p) { return p ? R.workout(p, Number(m[2]), Number(m[3])) : null; });
    },

    skip: function (p, w, d) {
      var k = w + '/' + d;
      var list = p.data.phase.skipped = p.data.phase.skipped || [];
      if (list.indexOf(k) < 0) list.push(k);
      return R.save(p);
    },

    /* Every unfinished day of the current week, skipped at once. */
    skipWeek: function (p, w) {
      return R.state(p).then(function (st) {
        p.data.phase.days.forEach(function (d, i) {
          var k = w + '/' + i;
          if (!st.position.done[k] && p.data.phase.skipped.indexOf(k) < 0) p.data.phase.skipped.push(k);
        });
        return R.save(p);
      });
    },

    /* Swap one exercise for another that fits the same slot. */
    swap: function (p, dayIndex, itemId, newKey) {
      var day = p.data.phase.days[dayIndex];
      var it = day && day.items.filter(function (x) { return x.id === itemId; })[0];
      var ex = KD.library.get(newKey);
      if (!it || !ex) return Promise.resolve(p);
      R.swapItem(it, ex, p.data.inputs);
      return p.id ? R.save(p) : Promise.resolve(p);
    },

    /* Change an item in place (also used on unsaved previews). */
    swapItem: function (it, ex, info) {
      var old = it.exercise_key;
      var timed = KD.library.isTimed(ex);
      var r = PG.rx(info, it.role === 'main' ? 'main' : 'accessory', it.slot, { repShift: 0, accessorySets: 0 }, {}, timed);
      if (timed !== !!it.duration_s) {
        it.duration_s = r.duration_s; it.reps_low = r.reps_low; it.reps_high = r.reps_high;
      }
      it.exercise_key = ex.key; it.name = ex.name;
      it.alternatives = (it.alternatives || []).filter(function (k) { return k !== ex.key; }).concat([old]);
    },

    /* Look back over the current phase. */
    review: function (p) {
      return R.sessions(p).then(function (sessions) {
        var mine = sessions.filter(function (s) { return s.program_phase === p.data.phase.no; });
        return Promise.all(mine.map(function (s) { return KD.workout.sets(s.id); })).then(function (lists) {
          var by = {};
          mine.forEach(function (s, i) { by[s.id] = lists[i]; });
          return PG.review(p.data.phase, mine, by, p.data.inputs);
        });
      });
    },

    /* Start the next phase from a review. Answers can be updated on the way. */
    advance: function (p, review, info) {
      if (info) p.data.inputs = info;
      return KD.library.load().then(function () {
        var next = PG.nextPhase(p.data.phase, review, p.data.inputs, ctx());
        p.data.past = (p.data.past || []).concat([{
          no: review.phase, name: review.name, done: review.done, planned: review.planned,
          adherence: review.adherence, gain: review.gain, verdict: review.verdict, ended_at: U.nowIso(),
          lifts: review.lifts.map(function (l) { return { name: l.name, start: l.start, end: l.end, change: l.change }; })
        }]);
        p.data.phase = next;
        return R.save(p);
      });
    }
  };
})();
