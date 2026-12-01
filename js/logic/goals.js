/* Goals: how far along each goal is, and whether it is hit. Pure functions,
 * no DOM, no storage. Kindred never suggests a target: you set your own,
 * and the app shows your current numbers for context.
 *
 * A goal (store and table 'goals', supabase/008_goals.sql):
 *   { id, kind: 'lift' | 'consistency' | 'body', title, target, progress,
 *     public, visibility: 'members' | 'private',
 *     status: 'active' | 'achieved' | 'missed' | 'ended',
 *     starts_on 'YYYY-MM-DD', due_on 'YYYY-MM-DD' | null, achieved_at }
 *   target, by kind:
 *     lift         { exercise_key, exercise_name, reps, weight_kg (null: reps only), start }
 *                  start is the best (kg, or reps) when the goal was set.
 *     consistency  { mode: 'weekly', per_week, weeks } (that many workouts
 *                  every week, weeks in a row) or { mode: 'total', workouts }
 *     body         { direction: 'lose' | 'gain', weight_kg, start_kg }
 *
 * KD.goalRules.evaluate(goal, ctx) -> { pct 0..1, done, at (when it was hit),
 *   have, need, line (for you), share (for friends: never a body weight) }
 * ctx: { sessions, sets, weighIns, units, now }. Sessions of any status come
 * in; only finished ones count for consistency, and sets from a discarded
 * workout never count.
 */
(function () {
  var KD = window.KD;
  var DAY = 86400000;
  var EPS = 0.05;   // kg: 225 lb typed and 225 lb logged are the same weight

  function startMs(dayKey) { return KD.schedule.parse(dayKey).getTime(); }
  function endMs(dayKey) { return startMs(KD.schedule.addDays(dayKey, 1)); }
  function clamp(x) { return Math.max(0, Math.min(1, x)); }
  function fmt(kg, u) { return KD.units.format(kg, u); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }

  function lift(g, ctx) {
    var t = g.target, u = ctx.units;
    var bad = {};
    ctx.sessions.forEach(function (s) { if (s.status === 'abandoned') bad[s.id] = true; });
    var from = startMs(g.starts_on);
    var mine = ctx.sets.filter(function (x) { return x.exercise_key === t.exercise_key && !bad[x.session_id] && x.reps; })
      .sort(function (a, b) { return a.done_at < b.done_at ? -1 : 1; });
    var repsOnly = t.weight_kg == null;
    var best = null, bestSet = null, at = null;
    mine.forEach(function (x) {
      if (repsOnly) {
        if (best == null || x.reps > best) { best = x.reps; bestSet = x; }
        if (!at && x.reps >= t.reps && Date.parse(x.done_at) >= from) at = x.done_at;
      } else {
        if (x.reps >= t.reps && x.weight && (best == null || x.weight > best)) { best = x.weight; bestSet = x; }
        if (!at && x.reps >= t.reps && x.weight >= t.weight_kg - EPS && Date.parse(x.done_at) >= from) at = x.done_at;
      }
    });
    var need = repsOnly ? t.reps : t.weight_kg;
    var start = t.start == null ? 0 : t.start;
    var have = best == null ? start : best;
    var pct = at ? 1 : need > start ? clamp((have - start) / (need - start)) : 0;
    var line, share;
    if (repsOnly) {
      line = best == null ? 'No sets logged yet' : 'Best ' + plural(best, 'rep') + ' in a set';
      share = line;
    } else {
      line = bestSet ? 'Best ' + fmt(bestSet.weight, u) + ' x ' + bestSet.reps : 'No set of ' + plural(t.reps, 'rep') + ' or more yet';
      if (!at && bestSet) line += ', ' + fmt(need - have, u) + ' to go';
      share = bestSet ? 'Best so far ' + fmt(bestSet.weight, u) + ' x ' + bestSet.reps : 'Just started';
    }
    return { pct: pct, done: !!at, at: at, have: have, need: need, line: line, share: share };
  }

  function consistency(g, ctx) {
    var t = g.target;
    var from = startMs(g.starts_on);
    var due = g.due_on ? endMs(g.due_on) : Infinity;
    var done = ctx.sessions.filter(function (s) {
      var ms = Date.parse(s.started_at);
      return (s.status === 'done' || s.status == null) && ms >= from && ms < due;
    }).sort(function (a, b) { return a.started_at < b.started_at ? -1 : 1; });

    if (t.mode === 'total') {
      var n = done.length;
      var hit = n >= t.workouts ? done[t.workouts - 1] : null;
      var line = plural(Math.min(n, t.workouts), 'workout') + ' of ' + t.workouts;
      return { pct: clamp(n / t.workouts), done: !!hit, at: hit ? hit.ended_at || hit.started_at : null, have: n, need: t.workouts, line: line, share: line };
    }

    // Weekly: Monday to Sunday weeks from the week the goal starts. A week
    // with fewer workouts than planned restarts the run, except the first
    // week (the goal may have started midweek) and this week (not over yet).
    var byWeek = {};
    done.forEach(function (s) {
      var k = KD.schedule.monday(Date.parse(s.started_at));
      (byWeek[k] = byWeek[k] || []).push(s);
    });
    var first = KD.schedule.monday(from), thisWeek = KD.schedule.monday(ctx.now);
    var run = 0, at = null;
    for (var k = first; k <= thisWeek && !at; k = KD.schedule.addDays(k, 7)) {
      var list = byWeek[k] || [];
      if (list.length >= t.per_week) {
        run++;
        if (run >= t.weeks) { var s = list[t.per_week - 1]; at = s.ended_at || s.started_at; }
      } else if (k !== first && k !== thisWeek) run = 0;
    }
    var thisCount = (byWeek[thisWeek] || []).length;
    var line2 = plural(Math.min(run, t.weeks), 'week') + ' of ' + t.weeks + ' in a row';
    var lineMe = at ? line2 : line2 + ', ' + Math.min(thisCount, t.per_week) + ' of ' + t.per_week + ' this week';
    return { pct: clamp(run / t.weeks), done: !!at, at: at, have: run, need: t.weeks, line: lineMe, share: line2 };
  }

  function body(g, ctx) {
    var t = g.target, u = ctx.units;
    var from = startMs(g.starts_on);
    var ins = (ctx.weighIns || []).filter(function (w) { return Date.parse(w.measured_at) >= from; })
      .sort(function (a, b) { return a.measured_at < b.measured_at ? -1 : 1; });
    var lose = t.direction !== 'gain';
    var at = null;
    ins.forEach(function (w) {
      if (!at && (lose ? w.weight_kg <= t.weight_kg + EPS : w.weight_kg >= t.weight_kg - EPS)) at = w.measured_at;
    });
    var now = ins.length ? ins[ins.length - 1].weight_kg : t.start_kg;
    var goal = Math.abs(t.start_kg - t.weight_kg);
    var moved = lose ? t.start_kg - now : now - t.start_kg;
    var pct = at ? 1 : goal ? clamp(moved / goal) : 0;
    var verb = lose ? 'Lost' : 'Gained';
    // Friends see the change only, never the weight itself.
    var share = verb + ' ' + fmt(Math.max(0, moved), u) + ' of ' + fmt(goal, u);
    var line = ins.length ? 'Now ' + fmt(now, u) + (at ? '' : ', ' + fmt(Math.max(0, lose ? now - t.weight_kg : t.weight_kg - now), u) + ' to go')
      : 'Log a weigh-in to see progress';
    return { pct: pct, done: !!at, at: at, have: now, need: t.weight_kg, line: line, share: share };
  }

  var R = KD.goalRules = {
    KINDS: ['lift', 'consistency', 'body'],

    evaluate: function (g, ctx) {
      var f = g.kind === 'lift' ? lift : g.kind === 'body' ? body : consistency;
      return f(g, ctx);
    },

    /* Status after an evaluation. Hit stays hit; a goal past its date that
     * is not hit is missed, and comes back if the date moves later. */
    status: function (g, ev, now) {
      if (g.status === 'ended') return 'ended';
      if (g.status === 'achieved') return 'achieved';
      if (ev.done) return 'achieved';
      if (g.due_on && now >= endMs(g.due_on)) return 'missed';
      return 'active';
    },

    /* Calendar days from today to a due date ('YYYY-MM-DD' both): 0 on the
     * day, 1 the day before, negative once it has passed. */
    daysUntil: function (dueOn, today) {
      return Math.round((Date.parse(dueOn + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / DAY);
    },
    /* The goal reminder's words, exact to the day, read when it is shown (not
     * when it was made): { lead, rest }. */
    dueWords: function (dueOn, today) {
      var n = KD.goalRules.daysUntil(dueOn, today);
      if (n < 0) return { lead: 'Goal date passed', rest: '. See where you landed.' };
      if (n === 0) return { lead: 'Due today', rest: ': last shot at your goal. Make it count.' };
      if (n === 1) return { lead: 'Due tomorrow', rest: ': one day left on your goal. Time to push.' };
      if (n === 7) return { lead: 'One week left', rest: ' on your goal. Time to push.' };
      if (n % 7 === 0) return { lead: n / 7 + ' weeks left', rest: ' on your goal. Time to push.' };
      return { lead: n + ' days left', rest: ' on your goal. Time to push.' };
    },

    /* Days left until the end of the due date (0 on the day), or null. */
    daysLeft: function (g, now) {
      if (!g.due_on) return null;
      return Math.max(0, Math.ceil((endMs(g.due_on) - now) / DAY) - 1);
    },

    /* A goal's title, made from its target, in your units. */
    title: function (kind, t, units) {
      if (kind === 'lift') {
        var name = t.exercise_name || 'Lift';
        return t.weight_kg == null ? name + ': ' + plural(t.reps, 'rep') + ' in a set'
          : name + ': ' + fmt(t.weight_kg, units) + ' x ' + t.reps;
      }
      if (kind === 'body') {
        var d = Math.abs(t.start_kg - t.weight_kg);
        return (t.direction === 'gain' ? 'Gain ' : 'Lose ') + fmt(d, units);
      }
      if (t.mode === 'total') return plural(t.workouts, 'workout');
      return plural(t.per_week, 'workout') + ' a week for ' + plural(t.weeks, 'week');
    },

    /* Your best on an exercise: the heaviest weight for at least reps (or the
     * most reps in a set for reps-only goals). null if nothing logged. */
    best: function (sets, key, reps, repsOnly) {
      var b = null;
      sets.forEach(function (x) {
        if (x.exercise_key !== key || !x.reps) return;
        if (repsOnly) { if (b == null || x.reps > b) b = x.reps; }
        else if (x.reps >= reps && x.weight && (b == null || x.weight > b)) b = x.weight;
      });
      return b;
    }
  };
})();
