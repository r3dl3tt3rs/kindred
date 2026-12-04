/* Goals you set, and weigh-ins for body weight goals. Local first: written to
 * the device at once, synced to goals and weigh_ins (supabase/008_goals.sql).
 *
 * Kindred never suggests a target; you type your own. KD.goalRules
 * (js/logic/goals.js) works out how far along each goal is.
 *
 * refresh() re-checks every open goal against your workouts and weigh-ins,
 * marks goals hit (achieved_at is when the set, workout or weigh-in did it)
 * or missed (date passed), and keeps two summaries on each row:
 *   progress  for you: { pct, have, need, line }  (owner-only on the server)
 *   public    for friends: { pct, line }  (body weight goals: the change only)
 * A shared goal shows on the timeline when it is set, hit, missed, changed
 * or reset (database triggers, supabase/008_goals.sql and 017_goal_posts.sql);
 * friends cheer and comment there. A missed goal asks you to reset it or
 * close it out (Home, the goal and a notification). It runs when the app opens, after each
 * set and workout, after a weigh-in and after sync brings rows down.
 */
(function () {
  var KD = window.KD;
  var R = function () { return KD.goalRules; };
  var OPEN = { active: true, missed: true };

  /* The calendar day on this phone, for one weigh-in a day. */
  function localDay(iso) {
    var d = new Date(iso);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function today() { return KD.schedule.key(new Date()); }
  function units() { return KD.prefs.get('units'); }
  function same(a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); }

  function context() {
    return Promise.all([KD.db.all('sessions'), KD.db.all('session_sets'), KD.db.all('weigh_ins')]).then(function (r) {
      return { sessions: r[0], sets: r[1], weighIns: r[2], units: units(), now: Date.now() };
    });
  }

  /* The goal with fresh numbers and status. Returns the changed row, or null. */
  function apply(g, ctx) {
    if (!OPEN[g.status]) return null;
    var ev = R().evaluate(g, ctx);
    var status = R().status(g, ev, ctx.now);
    var progress = { pct: round(ev.pct), have: ev.have, need: ev.need, line: ev.line };
    var pub = { pct: round(ev.pct), line: ev.share };
    var achieved = status === 'achieved' ? ev.at || KD.util.nowIso(ctx.now) : null;
    if (status === g.status && same(progress, g.progress) && same(pub, g.public) && achieved === (g.achieved_at || null)) return null;
    return Object.assign({}, g, { status: status, progress: progress, public: pub, achieved_at: achieved });
  }
  function round(x) { return Math.round(x * 1000) / 1000; }

  var G = KD.goals = {
    list: function () {
      return KD.db.all('goals').then(function (all) {
        var rank = { active: 0, missed: 1, achieved: 2, ended: 3 };
        return all.sort(function (a, b) {
          return (rank[a.status] - rank[b.status])
            || (a.status === 'achieved' ? (a.achieved_at < b.achieved_at ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1));
        });
      });
    },
    get: function (id) { return KD.db.get('goals', id); },
    context: context,

    /* kind, target (see js/logic/goals.js), opts { due_on, visibility }.
     * Lift goals remember your best when set; body goals log the starting
     * weight you typed as a weigh-in. */
    create: function (kind, target, opts) {
      opts = opts || {};
      var g = {
        id: KD.util.uuid(), kind: kind, target: Object.assign({}, target),
        visibility: opts.visibility || KD.config.goalSetting.visibility, status: 'active',
        starts_on: today(), due_on: opts.due_on || null, achieved_at: null, progress: {}, public: {}
      };
      return context().then(function (ctx) {
        var first = Promise.resolve();
        if (kind === 'lift') g.target.start = R().best(ctx.sets, target.exercise_key, target.reps, target.weight_kg == null);
        if (kind === 'body') first = G.weighIn(target.start_kg, null, true);
        g.title = R().title(kind, g.target, units());
        KD.usage && KD.usage.track('goal_create', { kind: kind, shared: g.visibility !== 'private', due: !!g.due_on });
        return first.then(context).then(function (ctx2) {
          return KD.db.put('goals', apply(g, ctx2) || g);
        });
      });
    },

    /* Change the target, the date or sharing. A new target starts the goal
     * over (not hit yet); a later date brings a missed goal back. */
    update: function (g, changes) {
      var next = Object.assign({}, g, changes);
      if (changes.target) {
        next.target = Object.assign({}, g.target, changes.target);
        next.title = R().title(g.kind, next.target, units());
        next.status = 'active';
        next.achieved_at = null;
      }
      if ('due_on' in changes && next.status === 'missed') next.status = 'active';
      return context().then(function (ctx) { return KD.db.put('goals', apply(next, ctx) || next); });
    },
    /* A missed goal, started again: a new date (required, not past) and,
     * if you like, a new target. Shared goals post the reset. */
    reset: function (g, changes) {
      KD.usage && KD.usage.track('goal_reset', { kind: g.kind, target: !!changes.target });
      return G.update(g, Object.assign({}, changes, { status: 'active' }));
    },
    /* Close out a missed goal: it stays in your list under Closed, and its
     * posts stay on the timeline. */
    close: function (g) {
      KD.usage && KD.usage.track('goal_close', { kind: g.kind });
      return KD.db.put('goals', Object.assign({}, g, { status: 'ended' }));
    },
    /* Missed goals waiting for an answer (reset or close), newest date first. */
    missed: function () {
      return KD.db.all('goals').then(function (all) {
        return all.filter(function (g) { return g.status === 'missed'; })
          .sort(function (a, b) { return a.due_on < b.due_on ? 1 : -1; });
      });
    },
    setVisibility: function (g, vis) { return KD.db.put('goals', Object.assign({}, g, { visibility: vis })); },
    remove: function (id) { return KD.db.del('goals', id); },

    /* Re-check every open goal. Resolves to the goals that were just hit. */
    refresh: function () {
      return Promise.all([KD.db.all('goals'), context()]).then(function (r) {
        var changed = r[0].map(function (g) { return apply(g, r[1]); }).filter(Boolean);
        if (!changed.length) return [];
        var was = {};
        r[0].forEach(function (g) { was[g.id] = g.status; });
        return KD.db.put('goals', changed).then(function () {
          var hits = changed.filter(function (g) { return g.status === 'achieved' && was[g.id] !== 'achieved'; });
          hits.forEach(function (g) { KD.usage && KD.usage.track('goal_hit', { kind: g.kind }); });
          return hits;
        });
      });
    },

    /* After a set is logged: a lift goal on that exercise may be hit. Shows
     * a toast with a haptic right away, in the middle of the workout. */
    afterSet: function (row) {
      return KD.db.all('goals').then(function (all) {
        var open = all.some(function (g) { return g.kind === 'lift' && g.status === 'active' && g.target.exercise_key === row.exercise_key; });
        if (!open) return [];
        return G.refresh().then(function (hits) {
          hits.forEach(function (g) { KD.haptic('success'); KD.toast(KD.voice.pick('win', g.id) + '. Goal hit: ' + g.title); });
          return hits;
        });
      }).catch(function (e) { console.warn('Goal check failed', e); return []; });
    },

    /* Goals hit during a workout (from its start until now). */
    hitSince: function (iso) {
      return G.refresh().then(function () { return KD.db.all('goals'); }).then(function (all) {
        return all.filter(function (g) { return g.status === 'achieved' && g.achieved_at && g.achieved_at >= iso; });
      });
    },

    /* Weigh-ins, newest first. One per day: if a day has more than one
     * (logged twice before v0.26.2), the latest stays and the others are
     * deleted, synced, and the count is shown once. */
    weighIns: function () {
      return KD.db.all('weigh_ins').then(function (l) {
        l.sort(function (a, b) { return a.measured_at < b.measured_at ? 1 : -1; });
        var seen = {}, keep = [], extra = [];
        l.forEach(function (w) { var k = localDay(w.measured_at); (seen[k] ? extra : keep).push(w); seen[k] = true; });
        if (!extra.length) return keep;
        return Promise.all(extra.map(function (w) { return KD.db.del('weigh_ins', w.id); })).then(function () {
          KD.toast && KD.toast('Kept one weigh-in a day: removed ' + extra.length + ' extra');
          return keep;
        });
      });
    },
    /* Log a weight (kg). One weigh-in a day: logging again the same day
     * changes that day's weigh-in. The newest weigh-in is also the body
     * weight in your setup answers, so strength for your size stays current. */
    weighIn: function (kg, at, noRefresh) {
      var when = at || KD.util.nowIso();
      KD.usage && KD.usage.track('weigh_in');
      return G.weighIns().then(function (list) {
        var same = list.filter(function (w) { return localDay(w.measured_at) === localDay(when); })[0];
        var row = Object.assign({}, same || { id: KD.util.uuid() }, { weight_kg: Math.round(kg * 100) / 100, measured_at: when });
        return KD.db.put('weigh_ins', row).then(G.weighIns).then(function (list2) {
          if (list2[0] && list2[0].id === row.id) return KD.athlete.save({ weight_kg: row.weight_kg });
        }).then(function () { return noRefresh ? [] : G.refresh(); }).then(function (hits) {
          (hits || []).forEach(function (g) { KD.haptic('success'); KD.toast(KD.voice.pick('win', g.id) + '. Goal hit: ' + g.title); });
          return row;
        });
      });
    },
    removeWeighIn: function (id) { return KD.db.del('weigh_ins', id).then(G.refresh); },

    /* The latest weight you have: newest weigh-in, else the setup answers. */
    currentWeight: function () {
      return Promise.all([G.weighIns(), KD.athlete.get()]).then(function (r) {
        return r[0][0] ? r[0][0].weight_kg : (r[1] && r[1].weight_kg) || null;
      });
    }
  };
})();
