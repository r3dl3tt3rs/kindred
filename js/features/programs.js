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
 *   A missed workout can still be done ("made up") until KD.schedule.makeUpBy;
 *   it then counts for its planned day, and plans[w].caught lists the made-up
 *   sessions whose sets already refreshed the current week's kept targets.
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

  /* Workout names come from KD.config.training.days by day type, so a
   * renamed workout ("Upper A" became "Armor (Upper)") reads the same in
   * programs made before the change. Saved with the new name next time. */
  function named(p) {
    var T = KD.config.training.days;
    var phase = p && p.data && p.data.phase;
    ((phase && phase.days) || []).forEach(function (d) {
      if (d && T[d.key] && d.name !== T[d.key].name) d.name = T[d.key].name;
    });
    return p;
  }

  var R = KD.programs = {
    ctx: ctx,
    /* The clock targets are worked out against (tests move it). */
    now: function () { return Date.now(); },

    list: function () {
      return KD.db.all('programs').then(function (l) {
        l.forEach(named);
        return l.sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
      });
    },

    active: function () {
      return R.list().then(function (l) { return l.filter(function (p) { return p.status === 'active'; })[0] || null; });
    },

    get: function (id) { return KD.db.get('programs', id).then(function (p) { return p && named(p); }); },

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
        var late = need || pos.complete ? [] : R.lateSessions(phase, pos.week, sessions);
        return (need ? R.buildWeek(p, pos.week) : late.length ? R.catchUp(p, pos, late) : Promise.resolve()).then(function () {
          return cal.changed || need || late.length ? R.save(p) : null;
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
          return day.items.map(function (it) { return R.target(p, w, d, it, past[it.exercise_key] || [], now); });
        });
        phase.plans = phase.plans || {};
        phase.plans[w] = { made_at: U.nowIso(now), days: days };
        return phase.plans[w];
      });
    },

    /* One exercise's target for week w, from its logged sets (newest first). */
    target: function (p, w, d, it, mine, now) {
      var phase = p.data.phase, week = phase.weeks[w], info = p.data.inputs || {};
      var prev = phase.plans && phase.plans[w - 1];
      var before = prev ? R.prevTarget(prev, d, it) : null;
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
    },

    /* Workouts from an earlier week finished after week w's targets were made
     * (made up), not yet used to refresh them. */
    lateSessions: function (phase, w, sessions) {
      var plan = phase.plans && phase.plans[w];
      if (!plan) return [];
      var made = Date.parse(plan.made_at), caught = plan.caught || [];
      return sessions.filter(function (s) {
        return s.program_phase === phase.no && s.program_week < w && caught.indexOf(s.id) < 0
          && Date.parse(s.ended_at || s.started_at) >= made;
      });
    },

    /* A made-up workout logs sets the current week's targets did not have.
     * Targets kept only because nothing was logged ('assumed') are worked out
     * again from those sets, for the days of the week not done yet. Targets
     * already set from logged sets stay as they were made. */
    catchUp: function (p, pos, late) {
      var phase = p.data.phase, w = pos.week, plan = phase.plans[w], now = R.now();
      var keys = [];
      plan.days.forEach(function (list, d) {
        if (pos.done[w + '/' + d]) return;
        list.forEach(function (x) { if (x.change === 'assumed' && keys.indexOf(x.exercise_key) < 0) keys.push(x.exercise_key); });
      });
      return KD.library.load().then(function () {
        return Promise.all(keys.map(function (k) { return KD.workout.pastSets(k); }));
      }).then(function (pasts) {
        var past = {};
        keys.forEach(function (k, i) { past[k] = pasts[i]; });
        plan.days = plan.days.map(function (list, d) {
          if (pos.done[w + '/' + d]) return list;
          return list.map(function (x) {
            if (x.change !== 'assumed' || !past[x.exercise_key]) return x;
            var it = (phase.days[d].items || []).filter(function (y) { return y.id === x.id && y.exercise_key === x.exercise_key; })[0];
            if (!it) return x;
            var nx = R.target(p, w, d, it, past[x.exercise_key], now);
            if (nx.change === 'assumed') return x;
            nx.caught_up = true;
            return nx;
          });
        });
        plan.caught = (plan.caught || []).concat(late.map(function (s) { return s.id; }));
        return plan;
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

    /* Planned program days by date: { day key: [{ week, day, name, focus, status, session, doneOn, when, planned }] }
     * status: 'done', 'missed' (the week ended first), 'skipped' or 'planned'.
     * A workout done on another day of its own calendar week moved there: it
     * is listed on the day it was done, with planned the day it was planned.
     * One done in another week (early, or made up) still counts for its
     * planned day: doneOn is the day it was done and when is 'early', 'late' or null. */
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
          // Done on another day of its own week: it moved there, so it shows
          // once, on the day it was done (planned says where it was).
          var a = phase.anchors[w];
          var here = !!(on && on !== date && !missed[k] && on >= a && on <= KD.schedule.addDays(a, 6));
          var at = here ? on : date;
          (out[at] = out[at] || []).push({ week: w, day: d, name: day.name, focus: day.focus, session: done || null,
            doneOn: on, when: !on || on === date || here ? null : on < date ? 'early' : 'late',
            planned: here ? date : null,
            madeUp: !!(done && missed[k] && on !== date), date: at,
            makeUpBy: !done && missed[k] ? KD.schedule.makeUpBy(phase, w) : null,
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

    /* "Made up today", "Done early, yesterday", "Done, planned for Friday" or "Done". */
    doneNote: function (e) {
      return e.madeUp ? 'Made up ' + R.doneDay(e) : e.when ? 'Done ' + R.whenNote(e)
        : e.planned ? 'Done, planned for ' + KD.schedule.LONG[KD.schedule.weekday(KD.schedule.parse(e.planned))] : 'Done';
    },

    /* For a program session listed on the day it was done but counted for a
     * day in another week: "Made up: Friday's workout, Week 1" or
     * "Done early: Monday's workout, Week 2". Null for anything else. */
    countsFor: function (p, st, s) {
      if (!p || !st || !s || s.program_id !== p.id || s.program_phase !== p.data.phase.no) return null;
      var cal = R.calendar(p, st), hit = null;
      Object.keys(cal).forEach(function (date) {
        cal[date].forEach(function (e) { if (e.session && e.session.id === s.id && e.when) hit = e; });
      });
      if (!hit) return null;
      var day = KD.schedule.LONG[KD.schedule.weekday(KD.schedule.parse(hit.date))];
      return (hit.madeUp ? 'Made up' : hit.when === 'early' ? 'Done early' : 'Done late') + ': ' + day + '\u2019s workout, Week ' + (hit.week + 1);
    },

    /* Make-ups put on a day (dragged in from last week): { day key: [entry] }
     * for missed workouts not done yet that can still be made up. Not part of
     * calendar(), so week counts are unchanged: they count for their own week. */
    makeUpDays: function (p, st) {
      var ph = p.data.phase, out = {}, set = ph.makeups || {};
      R.makeUps(p, st).forEach(function (e) {
        var k = e.week + '/' + e.day, on = set[k];
        if (!on) return;
        (out[on] = out[on] || []).push(Object.assign({}, e, { date: on, from: e.date, makeup: true, status: 'planned' }));
      });
      return out;
    },

    /* Put a missed workout (week w, day d) on a day to make it up (null clears). */
    planMakeUp: function (p, w, d, dayKey) {
      var ph = p.data.phase;
      ph.makeups = ph.makeups || {};
      if (dayKey) ph.makeups[w + '/' + d] = dayKey; else delete ph.makeups[w + '/' + d];
      KD.usage && KD.usage.track('workout_move', { every: false });
      return R.save(p);
    },

    /* Missed workouts that can still be made up today, oldest first. */
    makeUps: function (p, st) {
      var today = KD.schedule.key(new Date(R.now())), out = [];
      var cal = R.calendar(p, st);
      Object.keys(cal).sort().forEach(function (date) {
        cal[date].forEach(function (e) { if (e.status === 'missed' && e.makeUpBy && e.makeUpBy >= today) out.push(e); });
      });
      return out;
    },

    /* Whether program day w/d is a missed workout that can be made up today. */
    canMakeUp: function (p, st, w, d) {
      return R.makeUps(p, st).some(function (e) { return e.week === w && e.day === d; });
    },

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
      var list = R.dayItems(p, w, d);
      return KD.library.load().then(function () {
        return Promise.all(list.map(function (it) { return KD.workout.pastSets(it.exercise_key); }));
      }).then(function (pasts) {
        var plan = phase.plans && phase.plans[w];
        var items = list.map(function (it, i) {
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
            change: made ? made.change : null, prev_weight: made && made.prev ? made.prev.weight : null,
            plan_item_id: it.id, added: !it.added ? null : day.items.indexOf(it) >= 0 ? 'every' : 'today',
            swapped: it.swapped || null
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

    /* ---- Changing one workout's exercises ------------------------------
     * phase.edits['w/d'] = { add: [items for that workout only], order: [item ids],
     *                        drop: [planned item ids left out of that workout] }
     * "Every week" adds go into the day itself (phase.days[d].items, added: true).
     * While that workout is running, every change goes to the session too,
     * so the day plan and the workout sheet always match. */
    edits: function (p, w, d) {
      var all = p.data.phase.edits || {};
      return all[w + '/' + d] || { add: [], order: null, drop: [] };
    },
    editsFor: function (p, w, d) {
      var ph = p.data.phase, k = w + '/' + d;
      ph.edits = ph.edits || {};
      var e = ph.edits[k] = ph.edits[k] || {};
      e.add = e.add || []; e.drop = e.drop || [];
      return e;
    },

    /* The running workout, if it is this program day. */
    live: function (p, w, d) {
      var s = KD.workout.current;
      return s && s.status === 'in_progress' && s.program_id === p.id && s.program_week === w && s.program_day === d
        && (s.program_phase == null || s.program_phase === p.data.phase.no) ? s : null;
    },

    /* The items of a program day as written, with this workout's changes. */
    dayItems: function (p, w, d) {
      var day = p.data.phase.days[d], e = R.edits(p, w, d);
      var drop = e.drop || [];
      var items = day.items.concat(e.add || []).filter(function (it) { return drop.indexOf(it.id) < 0; });
      if (e.order && e.order.length) {
        var pos = function (it) { var i = e.order.indexOf(it.id); return i < 0 ? 1e6 + items.indexOf(it) : i; };
        items = items.slice().sort(function (a, b) { return pos(a) - pos(b); });
      }
      return items;
    },

    /* A program item for an exercise someone added: targets like any accessory
     * (a barbell compound lift is treated as a main lift). */
    newItem: function (p, ex) {
      var ph = p.data.phase, info = p.data.inputs || {};
      var id = ex.key.slice(ex.key.indexOf(':') + 1);
      var slots = KD.config.training.slots, slot = null;
      Object.keys(slots).some(function (s) { if ((slots[s].candidates || []).indexOf(id) >= 0) { slot = s; return true; } return false; });
      var lower = ['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'];
      if (!slot && ex.primary_muscles.some(function (m) { return lower.indexOf(m) >= 0; })) slot = 'squat';
      var role = ex.mechanic === 'compound' && ex.equipment.indexOf('barbell') >= 0 ? 'main' : 'accessory';
      var r = PG.rx(info, role, slot, PG.phaseDef(info.goal, ph.stage || 0), ph.carry || {}, KD.library.isTimed(ex));
      return Object.assign({ id: 'a' + U.uuid().slice(0, 8), slot: slot, exercise_key: ex.key, name: ex.name, role: role,
        added: true, alternatives: [] }, r);
    },

    /* Add an exercise to week w, day d: that workout only, or every week of the
     * phase. A running workout gets it at the end (stay: without going to it). */
    addExercise: function (p, w, d, key, every, stay) {
      var ex = KD.library.get(key);
      if (!ex) return Promise.resolve(null);
      var it = R.newItem(p, ex);
      if (every) p.data.phase.days[d].items.push(it);
      else R.editsFor(p, w, d).add.push(it);
      KD.usage && KD.usage.track('program_add', { every: !!every, live: !!R.live(p, w, d) });
      return R.save(p).then(function () {
        if (!R.live(p, w, d)) return it;
        return R.workout(p, w, d).then(function (t) {
          var spec = t.items.filter(function (x) { return x.plan_item_id === it.id; })[0];
          return KD.workout.addExercise(key, spec, stay).then(function () { return it; });
        });
      });
    },

    /* Swap a program exercise for another (Swap exercise): this workout only
     * (the planned one is left out and the new one takes its place, marked
     * swapped) or every week of the phase (the day itself changes). Targets
     * for the new exercise come from its own logged sets, like any other.
     * A running workout changes too: sets already logged on the old one stay
     * and end it there (KD.workout.replaceItem). Resolves the new plan item. */
    swapExercise: function (p, w, d, id, key, every) {
      var ex = KD.library.get(key);
      var items = R.dayItems(p, w, d);
      var orig = items.filter(function (x) { return x.id === id; })[0];
      if (!ex || !orig) return Promise.resolve(null);
      var day = p.data.phase.days[d], info = p.data.inputs || {};
      var ed = R.editsFor(p, w, d);
      var inDay = day.items.indexOf(orig) >= 0;
      var base = orig.swap_of ? day.items.filter(function (x) { return x.id === orig.swap_of; })[0] : null;
      var it;
      if (every && base) {
        // A one-off swap made for every week: the planned one changes and
        // this workout goes back to it.
        ed.add = ed.add.filter(function (x) { return x !== orig; });
        ed.drop = ed.drop.filter(function (x) { return x !== base.id; });
        if (ed.order) ed.order = ed.order.map(function (x) { return x === orig.id ? base.id : x; });
        it = base;
        R.swapItem(it, ex, info);
      } else if (every && inDay) {
        it = orig;
        R.swapItem(it, ex, info);
      } else if (every) {
        // Added for this workout only; now it joins the day, every week.
        ed.add = ed.add.filter(function (x) { return x !== orig; });
        it = orig;
        R.swapItem(it, ex, info);
        day.items.push(it);
        ed.order = items.map(function (x) { return x.id; });
      } else if (!inDay) {
        // Already this workout's own (added or swapped in): change it in place.
        it = orig;
        R.swapItem(it, ex, info);
      } else {
        it = JSON.parse(JSON.stringify(orig));
        it.id = 's' + U.uuid().slice(0, 8);
        it.added = true;
        it.swap_of = orig.id;
        it.swapped = orig.name;
        R.swapItem(it, ex, info);
        ed.add.push(it);
        if (ed.drop.indexOf(orig.id) < 0) ed.drop.push(orig.id);
        ed.order = items.map(function (x) { return x.id === orig.id ? it.id : x.id; });
      }
      KD.usage && KD.usage.track('exercise_swap', { every: !!every, program: true, live: !!R.live(p, w, d) });
      return R.save(p).then(function () {
        var s = R.live(p, w, d);
        var si = s && s.items.filter(function (x) { return x.plan_item_id === id; })[0];
        if (!si) return it;
        var t;
        return R.workout(p, w, d).then(function (x) { t = x; return KD.workout.sets(); }).then(function (sets) {
          var spec = t && t.items.filter(function (x) { return x.plan_item_id === it.id; })[0];
          var kept = sets.filter(function (r) { return r.item_id === si.id; }).length;
          return KD.workout.replaceItem(si.id, key, spec, kept);
        }).then(function () { return it; });
      });
    },

    /* Put a workout's exercises in this order (item ids). Only that workout. */
    reorder: function (p, w, d, ids) {
      R.editsFor(p, w, d).order = ids.slice();
      return R.save(p).then(function () {
        var s = R.live(p, w, d);
        if (!s) return;
        var cur = s.items[s.cursor];
        var pos = function (it) { var i = ids.indexOf(it.plan_item_id); return i < 0 ? 1e6 + s.items.indexOf(it) : i; };
        var items = s.items.slice().sort(function (a, b) { return pos(a) - pos(b); });
        return KD.workout.patch({ items: items, cursor: Math.max(0, items.indexOf(cur)) });
      });
    },

    /* Take an exercise out of this workout. Something you added goes away for
     * good (from every week too if it was added there); a planned one is left
     * out of this workout only. Sets already logged stay in the workout. */
    removeItem: function (p, w, d, id) {
      var e = R.editsFor(p, w, d), day = p.data.phase.days[d];
      var n = e.add.length;
      e.add = e.add.filter(function (x) { return x.id !== id; });
      if (e.add.length === n) {
        var mine = day.items.filter(function (x) { return x.id === id && x.added; })[0];
        if (mine) day.items.splice(day.items.indexOf(mine), 1);
        else if (e.drop.indexOf(id) < 0) e.drop.push(id);
      }
      if (e.order) e.order = e.order.filter(function (x) { return x !== id; });
      return R.save(p).then(function () {
        var s = R.live(p, w, d);
        var it = s && s.items.filter(function (x) { return x.plan_item_id === id; })[0];
        if (!it) return;
        return KD.workout.sets().then(function (sets) {
          if (!sets.some(function (r) { return r.item_id === it.id; })) return KD.workout.removeItem(it.id);
        });
      });
    },

    /* The program day a running workout belongs to: { p, w, d } or null. */
    ofSession: function (s) {
      if (!s || !s.program_id) return Promise.resolve(null);
      return R.get(s.program_id).then(function (p) {
        return p && p.status === 'active' && R.live(p, s.program_week, s.program_day) ? { p: p, w: s.program_week, d: s.program_day } : null;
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
        KD.usage && KD.usage.track('program_advance', { phase: review.phase + 1 });
        return R.save(p);
      });
    }
  };
})();
