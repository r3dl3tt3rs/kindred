/* Programs: a phased plan made from the setup answers (js/logic/program.js),
 * saved on the device and synced. Workouts from a program are worked out
 * fresh each time from the plan and the sets logged so far, so targets always
 * reflect the latest numbers.
 *
 * programs row: id, owner_id, name, status ('active', 'done', 'ended'),
 *   data { version, inputs (setup answers used), phase (current), past[] (reviews),
 *          schedule (weekday per program day, Mon 0 to Sun 6) },
 *   phase.anchors { week: Monday key }, phase.plans { week: { made_at, days: [[target]] } }
 *   (the targets each week was given when it began, worked out from the week before),
 *   phase.missed ['w/d'] (days the calendar moved past), phase.notice (the last wrap-up),
 *   phase.moves { 'w/d': weekday } (one week's workout moved to another day).
 *   started_at, ended_at, created_at, updated_at
 * A program workout's plan id is "program:<program id>:<week>:<day>".
 */
(function () {
  var KD = window.KD;
  var U = KD.util;
  var PG = KD.program;

  function ctx() { return { get: KD.library.get, isTimed: KD.library.isTimed, varies: KD.library.varies,
    perDumbbell: function (k) { return KD.library.perDumbbell(KD.library.get(k)); } }; }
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

    /* Weekday for each program day. */
    schedule: function (p) { return KD.schedule.fit(p.data.schedule, p.data.phase.days.length); },
    setSchedule: function (p, days) {
      p.data.schedule = KD.schedule.fit(days, p.data.phase.days.length);
      return R.save(p);
    },

    /* Move one workout to another weekday, for week w only. */
    moveDay: function (p, w, d, weekday) {
      var ph = p.data.phase, k = w + '/' + d;
      ph.moves = ph.moves || {};
      if (weekday === R.schedule(p)[d]) delete ph.moves[k]; else ph.moves[k] = weekday;
      KD.usage && KD.usage.track('workout_move', { every: false });
      return R.save(p);
    },

    /* Make a weekday a workout's usual day, from week w on. */
    moveEvery: function (p, w, d, weekday) {
      var sched = R.schedule(p).slice();
      sched[d] = weekday;
      KD.usage && KD.usage.track('workout_move', { every: true });
      p.data.schedule = sched;
      var ph = p.data.phase;
      Object.keys(ph.moves || {}).forEach(function (k) {
        var x = k.split('/');
        if (Number(x[1]) === d && Number(x[0]) >= w) delete ph.moves[k];
      });
      return R.save(p);
    },

    /* Save a new active program; any other active one ends. */
    create: function (info, phase, schedule) {
      return R.list().then(function (all) {
        var ending = all.filter(function (p) { return p.status === 'active'; }).map(function (p) {
          p.status = 'ended'; p.ended_at = U.nowIso(); return p;
        });
        var row = {
          id: U.uuid(), owner_id: null,
          name: KD.config.training.goals.filter(function (g) { return g.id === info.goal; }).map(function (g) { return g.label; })[0] || 'My program',
          status: 'active',
          data: { version: 1, inputs: info, phase: phase, past: [], schedule: KD.schedule.fit(schedule, phase.days.length) },
          started_at: U.nowIso(), ended_at: null
        };
        KD.usage && KD.usage.track('program_create', { goal: info.goal || null, days: phase.days.length, replaced: ending.length > 0 });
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

    /* Where the person is now: { position, sessions, schedule, calendar }.
     * Also brings the calendar up to date (a week that has ended wraps up)
     * and makes the targets for a week the first time it comes up. */
    state: function (p) {
      return R.sessions(p).then(function (sessions) {
        var phase = p.data.phase;
        var pos = PG.position(phase, sessions);
        var cal = KD.schedule.sync(phase, pos, Date.parse(p.started_at || p.created_at) || R.now(), R.now());
        if (cal.rolled) {
          pos = PG.position(phase, sessions);
          phase.notice = { week: cal.rolled.week, missed: cal.rolled.missed.length, at: U.nowIso(R.now()) };
          KD.schedule.sync(phase, pos, 0, R.now());
        }
        var need = !pos.complete && !(phase.plans && phase.plans[pos.week]);
        return (need ? R.buildWeek(p, pos.week) : Promise.resolve()).then(function () {
          return cal.changed || need ? R.save(p) : null;
        }).then(function () {
          return { position: pos, sessions: sessions, schedule: R.schedule(p), calendar: cal };
        });
      });
    },

    /* The targets for a program week, worked out once from everything logged
     * so far and compared with the week before. An exercise not logged since
     * last week's targets were made keeps them (an assumption, marked). */
    buildWeek: function (p, w) {
      var phase = p.data.phase, week = phase.weeks[w];
      var info = p.data.inputs || {};
      var now = R.now();
      var prev = phase.plans && phase.plans[w - 1];
      var keys = [];
      phase.days.forEach(function (d) { d.items.forEach(function (it) { if (keys.indexOf(it.exercise_key) < 0) keys.push(it.exercise_key); }); });
      return KD.library.load().then(function () {
        return Promise.all(keys.map(function (k) { return KD.workout.pastSets(k); }));
      }).then(function (pasts) {
        var past = {};
        keys.forEach(function (k, i) { past[k] = pasts[i]; });
        var days = phase.days.map(function (day, d) {
          return day.items.map(function (it) {
            var before = prev ? R.prevTarget(prev, d, it) : null;
            var mine = past[it.exercise_key] || [];
            var logged = !before || (mine.length > 0 && mine[0].at >= prev.made_at);
            var sg;
            if (before && !logged && !week.deload) {
              sg = { weight: before.weight, reps: before.reps, duration_s: before.duration_s,
                why: 'Not logged last week, so this keeps last week\'s target. Log your sets and Kindred can move you up.' };
            } else {
              sg = PG.suggest(it, mine, { week: week, now: now, bodyKg: info.weight_kg, experience: info.experience,
                age: PG.age(info, now), roundKg: roundKg(), fmt: fmtKg }, ctx());
            }
            return {
              id: it.id, exercise_key: it.exercise_key, weight: sg.weight == null ? null : sg.weight,
              reps: sg.reps == null ? null : sg.reps, duration_s: sg.duration_s == null ? null : sg.duration_s, why: sg.why,
              change: KD.schedule.change(before, sg, logged),
              prev: before ? { weight: before.weight, reps: before.reps, duration_s: before.duration_s } : null
            };
          });
        });
        phase.plans = phase.plans || {};
        phase.plans[w] = { made_at: U.nowIso(now), days: days };
        return phase.plans[w];
      });
    },

    /* Last week's target for the same item, or the same exercise on any day. */
    prevTarget: function (plan, d, it) {
      var same = (plan.days[d] || []).filter(function (x) { return x.id === it.id && x.exercise_key === it.exercise_key; })[0];
      if (same) return same;
      for (var i = 0; i < plan.days.length; i++) {
        var m = plan.days[i].filter(function (x) { return x.exercise_key === it.exercise_key; })[0];
        if (m) return m;
      }
      return null;
    },

    /* Planned program days by date: { day key: [{ week, day, name, focus, status, session, doneOn, when }] }
     * status: 'done', 'missed' (the week ended first), 'skipped' or 'planned'.
     * A workout done on another day (early or late) still counts for its planned
     * day: doneOn is the day it was done and when is 'early', 'late' or null. */
    calendar: function (p, st) {
      var phase = p.data.phase, sched = R.schedule(p), out = {};
      var missed = {};
      (phase.missed || []).forEach(function (k) { missed[k] = true; });
      Object.keys(phase.anchors || {}).forEach(function (w) {
        w = Number(w);
        if (w >= phase.weeks.length) return;
        phase.days.forEach(function (day, d) {
          var k = w + '/' + d;
          var date = KD.schedule.dateOf(phase, sched, w, d);
          var done = st.position.done[k];
          var on = done ? KD.schedule.key(new Date(done.started_at)) : null;
          (out[date] = out[date] || []).push({ week: w, day: d, name: day.name, focus: day.focus, session: done || null,
            doneOn: on, when: !on || on === date ? null : on < date ? 'early' : 'late',
            status: done ? 'done' : missed[k] ? 'missed' : st.position.skipped[k] ? 'skipped' : 'planned' });
        });
      });
      return out;
    },

    /* { session id: planned day key } for program workouts done on another
     * day, so week counts put them in their planned week. */
    plannedDays: function (p, st) {
      var out = {};
      if (!p || !st) return out;
      var cal = R.calendar(p, st);
      Object.keys(cal).forEach(function (date) {
        cal[date].forEach(function (e) { if (e.session && e.when) out[e.session.id] = date; });
      });
      return out;
    },

    /* The calendar as week strip marks: { day key: class }. 'early' and 'late'
     * mean the day's workout is done, on another day; 'covered' done that day. */
    marks: function (cal) {
      var m = {};
      Object.keys(cal).forEach(function (date) {
        var list = cal[date];
        var st = list.some(function (x) { return x.status === 'planned'; }) ? 'planned'
          : list.some(function (x) { return x.status === 'missed'; }) ? 'missed'
          : list.some(function (x) { return x.status === 'skipped'; }) ? 'skipped'
          : list.some(function (x) { return x.when === 'early'; }) ? 'early'
          : list.some(function (x) { return x.when === 'late'; }) ? 'late' : 'covered';
        m[date] = st;
      });
      return m;
    },

    /* Program workouts planned in the calendar week from monday (day key), and
     * how many are done, wherever they were done: { done, total } */
    tally: function (cal, monday) {
      var t = { done: 0, total: 0 };
      for (var i = 0; i < 7; i++) {
        (cal[KD.schedule.addDays(monday, i)] || []).forEach(function (e) { t.total++; if (e.status === 'done') t.done++; });
      }
      return t;
    },

    /* When an entry was done: "today", "yesterday", "on Sunday". */
    doneDay: function (e) {
      var S = KD.schedule, today = S.key(new Date());
      return e.doneOn === today ? 'today' : e.doneOn === S.addDays(today, -1) ? 'yesterday'
        : e.doneOn === S.addDays(today, 1) ? 'tomorrow' : 'on ' + S.LONG[S.weekday(S.parse(e.doneOn))];
    },

    /* "early, yesterday" / "late, on Wednesday" for an entry done on another day, or null. */
    whenNote: function (e) { return e.when ? e.when + ', ' + R.doneDay(e) : null; },

    /* What is still open this week, for reminders: { left, unlogged, noWeight, unrated } */
    gaps: function (p, st) {
      var w = st.position.week;
      var days = p.data.phase.days.map(function (d, i) {
        var k = w + '/' + i;
        return { k: k, done: st.position.done[k] || null, skipped: !!st.position.skipped[k] };
      });
      var done = days.filter(function (x) { return x.done; });
      return Promise.all(done.map(function (x) { return KD.workout.sets(x.done.id); })).then(function (lists) {
        var by = {};
        done.forEach(function (x, i) { by[x.done.id] = lists[i]; });
        return KD.schedule.gaps(w, days, by, function (k) { var ex = KD.library.get(k); return !!ex && (KD.library.isTimed(ex) || KD.library.isBodyweight(ex)); });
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
        var plan = phase.plans && phase.plans[w];
        var items = day.items.map(function (it, i) {
          var rx = PG.weekRx(it, week);
          // The week's targets, set when the week began; live for weeks not reached yet.
          var made = plan && (plan.days[d] || []).filter(function (x) { return x.id === it.id && x.exercise_key === it.exercise_key; })[0];
          var sg = made || PG.suggest(it, pasts[i], { week: week, now: now, bodyKg: info.weight_kg, experience: info.experience,
            age: PG.age(info, now), roundKg: roundKg(), fmt: fmtKg }, ctx());
          return {
            exercise_key: it.exercise_key, name: it.name, role: it.role, slot: it.slot,
            sets: rx.sets, reps: rx.duration_s ? null : sg.reps, duration_s: rx.duration_s ? sg.duration_s : null,
            rest_s: it.rest_s, reps_low: rx.reps_low, reps_high: rx.reps_high, rir: rx.rir,
            target_weight: sg.weight, why: sg.why,
            change: made ? made.change : null, prev_weight: made && made.prev ? made.prev.weight : null
          };
        });
        var t = {
          id: 'program:' + p.id + ':' + w + ':' + d,
          name: day.name, focus: day.focus, readonly: true, origin: 'program',
          program: { id: p.id, name: p.name, phase: phase.no, phase_name: phase.name, week: w, day: d,
            date: KD.schedule.dateOf(phase, R.schedule(p), w, d),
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
        KD.usage && KD.usage.track('program_advance', { phase: review.phase + 1 });
        return R.save(p);
      });
    }
  };
})();
