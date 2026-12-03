/* Program engine: turns setup answers into a phased program, works out each
 * week's targets, suggests weights from what was logged, and reviews a phase
 * to shape the next one. Pure functions, no DOM, no network, no LLM.
 * All numbers come from KD.config.training (js/core/training.js).
 *
 * The rules in plain words:
 *  - Start cautious. Week 1 finds working weights with about 3 reps in reserve.
 *  - Earn every increase. Weight goes up only after the top of the rep range is
 *    hit on every set, by one small step (two if every set felt easy), and never
 *    more than 7% at once.
 *  - Listen to effort. Sets rated Max with missed reps bring the weight down a
 *    little; a phase with many Max sets makes the next one easier.
 *  - Life happens. The program moves by workouts done, not by the calendar. After
 *    a long break the weight drops 10%. Low attendance makes the next phase
 *    shorter per day rather than harder.
 *  - Recover on purpose. The last week of each phase is lighter.
 *
 * Shapes
 *   info   { birth_year, sex, height_cm, weight_kg, goal, experience,
 *            days_per_week, session_minutes, equipment[], limits[] }
 *   ctx    { get(key) -> exercise, isTimed(ex) -> bool }
 *   phase  { no, name, about, stage, carry, weeks[], days[], skipped[] }
 *   day    { key, name, focus, items[] }
 *   item   { id, slot, exercise_key, name, role, sets, reps_low, reps_high,
 *            duration_s, rest_s, alternatives[] }
 */
(function () {
  var KD = window.KD;
  var PREFIX = 'free-exercise-db:';
  function T() { return KD.config.training; }
  function key(id) { return PREFIX + id; }
  function idOf(k) { return String(k).replace(PREFIX, ''); }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function roundTo(n, step) { return Math.round(n / step) * step; }

  var P = KD.program = {
    key: key,

    /* Equipment someone can use, as a lookup. 'none' is always there. */
    equipmentSet: function (info) {
      var has = { none: true };
      (info.equipment || []).forEach(function (e) { has[e] = true; });
      return has;
    },

    split: function (info) {
      var days = clamp(info.days_per_week || 3, 1, 6);
      var k = days === 3 && info.experience === 'advanced' ? '3-advanced' : String(days);
      var s = T().splits[k];
      return { key: k, name: s.name, days: s.days.slice() };
    },

    /* Can this person do this exercise with their equipment and limits? */
    allowed: function (id, info, ctx) {
      var ex = ctx.get(key(id));
      if (!ex) return false;
      var has = P.equipmentSet(info);
      var needs = T().needs[id];
      var okEq = needs ? needs.some(function (e) { return has[e]; })
        : ex.equipment.every(function (e) { return has[e]; });
      if (!okEq) return false;
      if (info.experience === 'beginner' && ex.level === 'advanced') return false;
      var limits = info.limits || [];
      for (var i = 0; i < limits.length; i++) {
        var r = T().limitRules[limits[i]];
        if (r && r.exercises.indexOf(id) >= 0) return false;
      }
      return true;
    },

    /* The slot to use, after limits swap whole slots out. */
    slotFor: function (slot, info) {
      (info.limits || []).forEach(function (l) {
        var r = T().limitRules[l];
        if (r && r.slots.indexOf(slot) >= 0 && r.instead[slot]) slot = r.instead[slot];
      });
      return slot;
    },

    /* Exercises that fit a slot for this person, best first. */
    options: function (slot, info, ctx) {
      var s = T().slots[slot];
      return s ? s.candidates.filter(function (id) { return P.allowed(id, info, ctx); }) : [];
    },

    pick: function (slot, variant, info, ctx, used) {
      var list = P.options(slot, info, ctx).filter(function (id) { return !used[id]; });
      if (!list.length) return null;
      return list[Math.min(variant, list.length - 1)];
    },

    phaseDef: function (goal, stage) {
      var seq = T().phases[goal] || T().phases['default'];
      // After the last phase type, keep cycling through the later ones.
      var i = stage < seq.length ? stage : 1 + ((stage - 1) % (seq.length - 1));
      return seq[i];
    },

    /* Base prescription for an item by goal, role and phase. */
    rx: function (info, role, slot, phaseDef, carry, timed) {
      var g = T().goalsRx[info.goal] || T().goalsRx.general;
      var base = g[role === 'main' ? 'main' : 'accessory'];
      var lo = base.reps[0], hi = base.reps[1];
      if (role === 'main') { lo = Math.max(3, lo + phaseDef.repShift); hi = Math.max(lo + 1, hi + phaseDef.repShift); }
      var sets = base.sets + (role === 'main' ? 0 : phaseDef.accessorySets + (carry.accessoryDelta || 0));
      if (info.experience === 'beginner' && role !== 'main') sets = Math.min(sets, 3);
      sets = clamp(sets, 2, 6);
      if (slot === 'core') { lo = 10; hi = 15; sets = Math.min(sets, 3); }
      var rest = base.rest;
      // Older lifters get a little more rest between sets.
      var age = P.age(info);
      if (age && age >= 50) rest += 30;
      if (timed) return { sets: sets, reps_low: null, reps_high: null, duration_s: T().timedSeconds[info.experience] || 30, rest_s: Math.min(rest, 60) };
      return { sets: sets, reps_low: lo, reps_high: hi, duration_s: null, rest_s: rest };
    },

    /* Seconds a day takes at its busiest week. */
    daySeconds: function (items, weeks) {
      var extra = Math.max.apply(null, weeks.map(function (w) { return w.extraSets || 0; }));
      return KD.planMath.totalSeconds(items.map(function (it) {
        return { sets: it.sets + (it.role === 'main' ? extra : 0), reps: it.reps_high, duration_s: it.duration_s, rest_s: it.rest_s };
      }));
    },

    /* One phase: weeks and days with exercises. opts: { no, stage, carry, keep } */
    buildPhase: function (info, ctx, opts) {
      opts = opts || {};
      var carry = opts.carry || {};
      var stage = opts.stage || 0;
      var def = P.phaseDef(info.goal, stage);
      var weeks = T().weeks[info.experience] || T().weeks.beginner;
      var split = P.split(info);
      var budget = (info.session_minutes || 45) * 60;
      var no = opts.no || 1;
      var keep = opts.keep || {};   // dayIndex/slotIndex -> exercise id, for main lifts carried over

      // Main lifts first, across all days, so an exercise is never a main lift
      // one day and an accessory (with a different rep range) another day.
      var mains = {}, mainIds = {};
      split.days.forEach(function (dk, di) {
        var used = {};
        T().days[dk].slots.forEach(function (pair, si) {
          var slot = P.slotFor(pair[0], info);
          if (si >= 2 || slot === 'core') return;
          var kept = keep[di + '/' + si];
          var id = kept && !used[kept] && P.allowed(kept, info, ctx) ? kept : P.pick(slot, pair[1], info, ctx, used);
          if (!id) return;
          used[id] = true; mains[di + '/' + si] = id; mainIds[id] = true;
        });
      });

      var days = split.days.map(function (dk, di) {
        var d = T().days[dk];
        var used = {}, items = [];
        d.slots.forEach(function (pair, si) {
          var slot = P.slotFor(pair[0], info);
          var main = si < 2 && slot !== 'core';
          var variant = pair[1] + (main ? 0 : (carry.rotate || 0));
          var id = main ? mains[di + '/' + si] : P.pick(slot, variant, info, ctx, Object.assign({}, mainIds, used));
          if (!id) return;
          used[id] = true;
          var ex = ctx.get(key(id));
          var timed = ctx.isTimed(ex);
          var r = P.rx(info, main ? 'main' : 'accessory', slot, def, carry, timed);
          items.push(Object.assign({
            id: 'p' + no + 'd' + di + 'i' + si, slot: slot, exercise_key: key(id), name: ex.name,
            role: main ? 'main' : 'accessory',
            alternatives: P.options(slot, info, ctx).filter(function (x) { return x !== id; }).map(key)
          }, r));
        });
        // Thin day: fill it from the filler slots.
        T().fillers.forEach(function (slot, fi) {
          if (items.length >= T().minItems) return;
          slot = P.slotFor(slot, info);
          var id = P.pick(slot, 0, info, ctx, Object.assign({}, mainIds, used));
          if (!id) return;
          used[id] = true;
          var ex = ctx.get(key(id));
          items.push(Object.assign({ id: 'p' + no + 'd' + di + 'x' + fi, slot: slot, exercise_key: key(id), name: ex.name, role: 'accessory',
            alternatives: P.options(slot, info, ctx).filter(function (x) { return x !== id; }).map(key) },
            P.rx(info, 'accessory', slot, def, carry, ctx.isTimed(ex))));
        });
        // Fit the time: drop the lowest priority extras first, keep at least 3.
        var minItems = 3;
        var maxItems = items.length + (carry.slotsDelta || 0);
        while (items.length > minItems && (items.length > maxItems || P.daySeconds(items, weeks) > budget)) items.pop();
        // Conditioning finisher for goals that want it, when there is time left.
        var fin = (T().goalsRx[info.goal] || {}).finisher;
        if (fin) {
          var cid = P.pick('conditioning', di % 2, info, ctx, used);
          if (cid) {
            var cex = ctx.get(key(cid));
            var cItem = { id: 'p' + no + 'd' + di + 'f', slot: 'conditioning', exercise_key: key(cid), name: cex.name, role: 'finisher',
              sets: 1, reps_low: ctx.isTimed(cex) ? null : 20, reps_high: ctx.isTimed(cex) ? null : 30,
              duration_s: ctx.isTimed(cex) ? fin * 60 : null, rest_s: 0,
              alternatives: P.options('conditioning', info, ctx).filter(function (x) { return x !== cid; }).map(key) };
            if (P.daySeconds(items.concat([cItem]), weeks) <= budget + 300) items.push(cItem);
          }
        }
        return { key: dk, name: d.name, focus: d.focus, items: items };
      });

      return { no: no, name: def.name, about: def.about, stage: stage, carry: carry, split: split,
        weeks: weeks.map(function (w) { return Object.assign({}, w); }), days: days, skipped: [] };
    },

    /* Targets for one item in one week. */
    weekRx: function (item, week) {
      var sets = item.sets + (item.role === 'main' ? (week.extraSets || 0) : 0);
      if (week.deload) sets = Math.max(1, Math.round(item.sets * T().deload.setsFactor));
      if (item.role === 'finisher') sets = 1;
      return { sets: sets, reps_low: item.reps_low, reps_high: item.reps_high, duration_s: item.duration_s, rir: week.rir };
    },

    /* Estimated one-rep max (Epley), counting reps left in reserve. */
    e1rm: function (weight, reps, rir) {
      if (!weight || !reps) return 0;
      return weight * (1 + (reps + (rir == null ? 2 : rir)) / 30);
    },

    /* Best estimated max in one session's sets. */
    bestE1rm: function (sets) {
      return sets.reduce(function (b, s) { return Math.max(b, P.e1rm(s.weight, s.reps, s.rir)); }, 0);
    },

    stepFor: function (item, ctx) {
      var ex = ctx.get(item.exercise_key);
      var s = T().steps;
      if (ex && ex.equipment.indexOf('dumbbell') >= 0) return s.dumbbell;
      if (ex && ex.mechanic === 'isolation') return s.isolation;
      return (T().slots[item.slot] || {}).lower ? s.lower : s.upper;
    },

    /* What to aim for today on one item.
     *   past: earlier sessions with this exercise, newest first: [{ at, sets: [{reps, weight, rir, duration_s}] }]
     *   opts: { week, now, bodyKg, experience, roundKg }
     * Returns { weight (kg or null), reps, duration_s, why, first } */
    suggest: function (item, past, opts, ctx) {
      var rx = P.weekRx(item, opts.week);
      var roundKg = opts.roundKg || 2.5;
      var hi = rx.reps_high, lo = rx.reps_low;
      var last = past && past[0];
      var out = { weight: null, reps: hi, duration_s: rx.duration_s || null, why: '', first: !last };

      if (rx.duration_s) {
        if (!last) { out.why = 'Hold steady for the whole time. Stop early if your form slips.'; return out; }
        var best = Math.max.apply(null, last.sets.map(function (s) { return s.duration_s || 0; }));
        if (best >= rx.duration_s && item.role !== 'finisher') {
          out.duration_s = Math.min(rx.duration_s * 2, best + 5);
          out.why = 'Up 5 s: you held ' + best + ' s last time.';
        } else out.why = 'Aim for ' + rx.duration_s + ' s. Last time your best was ' + best + ' s.';
        return out;
      }

      // Dumbbell lifts are logged per dumbbell, so the words say so.
      var each = !!(ctx && ctx.perDumbbell && ctx.perDumbbell(item.exercise_key));
      var pick = each ? 'Pick dumbbells' : 'Pick a weight';
      var logOne = each ? ' Log the weight of one dumbbell.' : '';
      if (!last) {
        var ratio = T().startRatios[idOf(item.exercise_key)];
        if (ratio && opts.bodyKg) {
          var guess = opts.bodyKg * ratio * (T().experienceFactor[opts.experience] || 1) * (opts.age >= 55 ? 0.85 : 1);
          out.weight = Math.max(T().emptyBarKg, roundTo(guess, roundKg));
          out.why = 'A cautious first guess. ' + pick + ' you could lift about ' + (hi + rx.rir) + ' times, so ' + hi + ' reps leaves ' + rx.rir + ' in the tank.' + logOne;
        } else {
          out.why = 'First time: ' + pick.toLowerCase() + ' you could lift about ' + (hi + rx.rir) + ' times, so ' + hi + ' reps leaves ' + rx.rir + ' in the tank.' + logOne;
        }
        out.reps = hi;
        return out;
      }

      var weighted = last.sets.filter(function (s) { return s.weight; });
      if (!weighted.length) {
        // Bodyweight: progress by reps.
        var reps = last.sets.map(function (s) { return s.reps || 0; });
        var minR = Math.min.apply(null, reps), maxR = Math.max.apply(null, reps);
        if (minR >= hi) { out.reps = hi + 2; out.why = 'You hit ' + hi + ' on every set. Go for ' + (hi + 2) + ', or slow the lowering down.'; }
        else { out.reps = clamp(maxR + 1, lo, hi); out.why = 'Aim for ' + out.reps + ' reps. Last time: ' + reps.join(', ') + '.'; }
        if (opts.week.deload) { out.reps = lo; out.why = 'Recovery week: fewer sets and easy reps.'; }
        return out;
      }

      if (ctx && ctx.varies && ctx.varies(item.exercise_key)) return P.byFeel(out, last, weighted, lo, hi, opts.week);

      var w = Math.max.apply(null, weighted.map(function (s) { return s.weight; }));
      var atW = weighted.filter(function (s) { return s.weight === w; });
      var repsAtW = atW.map(function (s) { return s.reps || 0; });
      var minReps = Math.min.apply(null, repsAtW);
      var rated = atW.filter(function (s) { return s.rir != null; });
      var anyMax = rated.some(function (s) { return s.rir === 0; });
      var allEasy = rated.length === atW.length && rated.every(function (s) { return s.rir >= 4; });
      var step = Math.max(P.stepFor(item, ctx), roundKg);
      var next = w, why;
      var median = repsAtW.slice().sort(function (a, b) { return a - b; })[Math.floor(repsAtW.length / 2)];

      if (median < lo - 3 || median > hi + 3) {
        // A different rep range than last time: convert through the estimated max.
        var est = P.e1rm(w, median, rated.length ? rated[0].rir : 2);
        next = est / (1 + (hi + rx.rir) / 30);
        why = 'New rep range. From your ' + median + ' reps at ' + '{w}' + ', about {n} fits ' + lo + ' to ' + hi + ' reps.';
      } else if (minReps >= hi && !anyMax) {
        var inc = step * (allEasy ? 2 : 1);
        var cap = Math.max(roundKg, w * T().maxWeeklyIncrease);
        next = w + Math.min(inc, cap);
        why = 'Up {d}: you hit ' + hi + ' reps on every set last time' + (allEasy ? ' and it felt easy.' : '.');
      } else if (minReps < lo && anyMax) {
        next = w * 0.95;
        why = 'A little lighter: last time was a grind. Aim for ' + lo + ' to ' + hi + ' clean reps.';
      } else if (minReps < lo) {
        why = 'Same weight. Aim for at least ' + lo + ' reps on every set.';
      } else {
        why = 'Same weight. Try for one more rep than last time (' + repsAtW.join(', ') + ').';
      }

      var days = (opts.now - Date.parse(last.at)) / 86400000;
      if (days > T().breakDays) { next = next * T().breakFactor; why = 'Back after a break, so about 10% lighter to ease in.'; }
      if (opts.week.deload) { next = w * T().deload.loadFactor; why = 'Recovery week: a bit lighter and fewer sets.'; }

      next = Math.max(roundKg, roundTo(next, roundKg));
      var fmt = opts.fmt || function (kg) { return Math.round(kg * 10) / 10 + ' kg'; };
      why = why.replace('{w}', fmt(w)).replace('{n}', fmt(next) + (each ? ' each' : '')).replace('{d}', fmt(next - w) + (each ? ' per dumbbell' : ''));
      out.weight = next;
      out.reps = opts.week.deload ? lo : (minReps >= hi ? lo : clamp(Math.max.apply(null, repsAtW) + 1, lo, hi));
      out.why = why;
      out.from = w;
      return out;
    },

    /* For an exercise whose weight varies between machines: numbers from one
     * machine say little about the next, so the target is a feel, not a weight.
     * out.feel: 'heavier' | 'same' | 'lighter'; out.weight stays null. */
    byFeel: function (out, last, weighted, lo, hi, week) {
      var reps = weighted.map(function (s) { return s.reps || 0; });
      var minR = Math.min.apply(null, reps);
      var rated = weighted.filter(function (s) { return s.rir != null; });
      var anyMax = rated.some(function (s) { return s.rir === 0; });
      if (week.deload) { out.feel = 'lighter'; out.reps = lo; out.why = 'Recovery week: go a bit lighter than last time, with fewer sets.'; return out; }
      if (minR >= hi && !anyMax) { out.feel = 'heavier'; out.reps = lo; out.why = 'Weight varies between machines, so go by feel: you hit ' + hi + ' reps on every set, so pick a little heavier than last time.'; }
      else if (minR < lo && anyMax) { out.feel = 'lighter'; out.reps = lo; out.why = 'Weight varies between machines, so go by feel: last time was a grind, so pick a little lighter.'; }
      else { out.feel = 'same'; out.reps = clamp(Math.max.apply(null, reps) + 1, lo, hi); out.why = 'Weight varies between machines, so go by feel: about the same effort as last time, for one more rep (' + reps.join(', ') + ').'; }
      return out;
    },

    /* Where someone is in a phase, from the program sessions they finished.
     * sessions: done sessions of this program and phase. Returns
     * { week, day, done: { 'w/d': session }, complete } */
    position: function (phase, sessions) {
      var done = {};
      sessions.forEach(function (s) { if (s.program_phase === phase.no) done[s.program_week + '/' + s.program_day] = s; });
      var skipped = {};
      (phase.skipped || []).forEach(function (k) { skipped[k] = true; });
      for (var w = 0; w < phase.weeks.length; w++) {
        for (var d = 0; d < phase.days.length; d++) {
          var k = w + '/' + d;
          if (!done[k] && !skipped[k]) return { week: w, day: d, done: done, skipped: skipped, complete: false };
        }
      }
      return { week: phase.weeks.length - 1, day: phase.days.length - 1, done: done, skipped: skipped, complete: true };
    },

    /* Look back at a phase. setsBySession: { session id: [sets] }.
     * Returns numbers, a verdict, and the carry for the next phase with reasons. */
    review: function (phase, sessions, setsBySession, info) {
      var R = T().review;
      var mine = sessions.filter(function (s) { return s.program_phase === phase.no; });
      var planned = phase.weeks.length * phase.days.length;
      var adherence = planned ? Math.min(1, mine.length / planned) : 0;
      var rated = 0, maxed = 0;
      mine.forEach(function (s) {
        (setsBySession[s.id] || []).forEach(function (r) { if (r.rir != null) { rated++; if (r.rir === 0) maxed++; } });
      });
      var hardShare = rated ? maxed / rated : 0;

      // Main lifts: best estimated max in the first and last weeks they were done.
      var lifts = [], seen = {};
      phase.days.forEach(function (d) {
        d.items.forEach(function (it) {
          if (it.role !== 'main' || seen[it.exercise_key]) return;
          seen[it.exercise_key] = true;
          // In program order (week, then day), whatever the dates.
          var points = mine.slice().sort(function (a, b) {
            return (a.program_week - b.program_week) || (a.program_day - b.program_day);
          }).map(function (s) {
            var rows = (setsBySession[s.id] || []).filter(function (r) { return r.exercise_key === it.exercise_key; });
            return { week: s.program_week, best: P.bestE1rm(rows), top: rows.reduce(function (b, r) { return r.weight > (b.weight || 0) ? r : b; }, {}) };
          }).filter(function (p) { return p.best > 0 && !(phase.weeks[p.week] || {}).deload; });
          if (!points.length) return;
          var a = points[0], b = points[points.length - 1];
          lifts.push({ exercise_key: it.exercise_key, name: it.name, start: a.best, end: b.best,
            change: a.best ? (b.best - a.best) / a.best : 0, startTop: a.top, endTop: b.top });
        });
      });
      var gain = lifts.length ? lifts.reduce(function (t, l) { return t + l.change; }, 0) / lifts.length : 0;

      var prev = phase.carry || {};
      var carry = { rotate: (prev.rotate || 0) + 1, accessoryDelta: prev.accessoryDelta || 0, slotsDelta: prev.slotsDelta || 0 };
      var stage = phase.stage + 1;
      var changes = [], verdict;
      if (adherence < R.lowAdherence) {
        verdict = 'busy';
        stage = phase.stage;
        carry.slotsDelta = Math.max(-2, carry.slotsDelta - 1);
        changes.push('Workouts get one exercise shorter, so they are easier to fit in. The phase type repeats.');
      } else if (hardShare > R.tooHardShare || gain < -0.02) {
        verdict = 'tough';
        stage = phase.stage;
        carry.accessoryDelta = Math.max(-1, carry.accessoryDelta - 1);
        changes.push('A little less volume: many sets were rated Max, so the next phase backs off slightly.');
      } else if (adherence >= R.goodAdherence && gain >= R.goodGain) {
        verdict = 'great';
        if (carry.slotsDelta < 0) { carry.slotsDelta += 1; changes.push('One exercise added back, since you kept up well.'); }
        changes.push('On to the next phase type: ' + P.phaseDef(info.goal, stage).name + '.');
      } else {
        verdict = 'steady';
        changes.push('On to the next phase type: ' + P.phaseDef(info.goal, stage).name + ', at the same overall volume.');
      }
      changes.push('Main lifts stay the same so you keep building on them. Accessories rotate for variety.');
      changes.push('Starting weights come from your best sets this phase.');

      return { phase: phase.no, name: phase.name, planned: planned, done: mine.length, adherence: adherence,
        hardShare: hardShare, rated: rated, lifts: lifts, gain: gain, verdict: verdict,
        next: { stage: stage, carry: carry }, changes: changes };
    },

    /* The next phase, keeping main lifts and applying the review's carry. */
    nextPhase: function (phase, review, info, ctx) {
      var keep = {};
      var split = P.split(info);
      var sameSplit = phase.split && phase.split.key === split.key;
      if (sameSplit) {
        phase.days.forEach(function (d, di) {
          d.items.forEach(function (it) {
            if (it.role === 'main') keep[di + '/' + Number(it.id.split('i')[1])] = idOf(it.exercise_key);
          });
        });
      }
      return P.buildPhase(info, ctx, { no: phase.no + 1, stage: review.next.stage, carry: review.next.carry, keep: keep });
    },

    /* Age in years from a birth year, or null. */
    age: function (info, now) {
      return info.birth_year ? new Date(now || Date.now()).getFullYear() - info.birth_year : null;
    }
  };
})();
