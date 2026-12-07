/* Swap exercise: pick a similar exercise instead of the planned one.
 * Suggestions come from rules (KD.similar, weights in KD.config.swap): same
 * program slot or main muscle, same kind, equipment you said you have.
 *
 *   KD.swap.workout(item)            in the running workout
 *   KD.swap.day(p, w, d, item, done) a program workout before it starts
 *   KD.swap.searchHref(target, key)  the library, to pick any exercise
 *   KD.swap.apply(target, key)       swap to key (asks "Just this workout" for
 *                                    program workouts). Resolves true when swapped.
 * target: { item: session item id } or { day: 'p:w:d', id: plan item id } */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function prefixed(key, id) { return String(key).slice(0, String(key).indexOf(':') + 1) + id; }

  /* What you train with and what to avoid: program answers, else setup answers. */
  function infoFor(p) {
    if (p && p.data && p.data.inputs) return Promise.resolve(p.data.inputs);
    return KD.athlete.get().then(function (row) { return row ? KD.athlete.info(row) : null; }).catch(function () { return null; });
  }

  /* Ranked suggestions for an exercise. opts: { slot, alternatives, avoid, p } */
  function suggest(key, opts) {
    opts = opts || {};
    return KD.library.load().then(function () { return infoFor(opts.p); }).then(function (info) {
      var ex = KD.library.get(key);
      if (!ex) return [];
      var T = KD.config.training;
      var slot = opts.slot && T.slots[opts.slot]
        ? T.slots[opts.slot].candidates.map(function (id) { return prefixed(key, id); })
        : KD.similar.slotOf(key, T.slots);
      (opts.alternatives || []).forEach(function (k) { if (slot.indexOf(k) < 0) slot.push(k); });
      var avoid = (opts.avoid || []).slice();
      var has = null;
      if (info && info.equipment && info.equipment.length) {
        has = { none: true };
        info.equipment.forEach(function (e) { has[e] = true; });
        (info.limits || []).forEach(function (l) {
          var r = T.limitRules[l];
          if (r) r.exercises.forEach(function (id) { avoid.push(prefixed(key, id)); });
        });
      }
      return KD.similar.rank(ex, KD.library.list, {
        slot: slot, has: has, needs: T.needs, avoid: avoid,
        beginner: !!(info && info.experience === 'beginner'),
        isTimed: KD.library.isTimed, points: KD.config.swap.points
      });
    });
  }

  function row(r, onpick) {
    var ex = r.ex;
    return h('button.swap-row', { type: 'button', dataset: { key: ex.key }, onclick: function () { onpick(ex.key); } },
      ex.image_urls[0] ? h('img.thumb', { src: ex.image_urls[0], alt: '', loading: 'lazy', decoding: 'async' }) : h('div.thumb'),
      h('span.swap-text',
        h('span.swap-name', ex.name),
        h('span.swap-sub', r.why + ' · ' + ex.equipment.map(KD.equipLabel).join(', '))));
  }

  /* The suggestion sheet. Resolves the chosen key (or nothing). */
  function sheet(name, key, sub, opts, target) {
    return suggest(key, opts).then(function (list) {
      return new Promise(function (resolve) {
        var picked = false, close;
        var shown = list.slice(0, KD.config.swap.shown);
        var body = h('div.swap-list#swap-list', shown.length ? shown.map(function (r) {
          return row(r, function (k) { picked = true; close(); setTimeout(function () { resolve(k); }, 0); });
        }) : h('p.sub', 'Nothing close enough with your equipment. Search the library instead.'));
        close = KD.sheet({
          title: 'Swap ' + name,
          sub: sub,
          body: body,
          onclose: function (a) { if (!picked && !a) resolve(null); },
          actions: [{ id: 'search', label: 'Search all exercises', fn: function () { resolve(null); KD.nav.go('library', null, S.searchQuery(target, key)); } }]
        });
      });
    });
  }

  function dayName(p, d) { return p.data.phase.days[d].name; }

  /* Program workouts: just this one (default) or every week of the phase. */
  function askWhere(p, d, key) {
    var ex = KD.library.get(key);
    return new Promise(function (resolve) {
      KD.sheet({
        title: 'Swap in ' + (ex ? ex.name : 'exercise'),
        sub: 'Targets come from what you log for it.',
        onclose: function (a) { if (!a) resolve(null); },
        actions: [
          { id: 'today', label: 'Just this workout', fn: function () { resolve(false); } },
          { id: 'every', label: 'Every ' + dayName(p, d) + ' in this phase', fn: function () { resolve(true); } }
        ]
      });
    });
  }

  function swapDay(p, w, d, id, key) {
    return askWhere(p, d, key).then(function (every) {
      if (every == null) return false;
      return KD.programs.swapExercise(p, w, d, id, key, every).then(function () {
        var ex = KD.library.get(key);
        KD.toast((ex ? ex.name : 'Swapped') + (every ? ' every ' + dayName(p, d) : ' for this workout'));
        return true;
      });
    });
  }

  var S = KD.swap = {
    suggest: suggest,

    searchQuery: function (target, key) {
      var ex = KD.library.get(key);
      var q = { swap: target.item || target.id };
      if (target.day) q.day = target.day;
      if (ex && ex.primary_muscles[0]) q.muscle = ex.primary_muscles[0];
      return q;
    },

    /* Swap to key. */
    apply: function (target, key) {
      if (target.day) {
        var m = target.day.split(':');
        return KD.programs.get(m[0]).then(function (p) {
          return p && p.status === 'active' ? swapDay(p, Number(m[1]), Number(m[2]), target.id, key) : false;
        });
      }
      var s = KD.workout.current;
      var item = s && s.items.filter(function (x) { return x.id === target.item; })[0];
      if (!item) return Promise.resolve(false);
      return KD.programs.ofSession(s).then(function (o) {
        if (o && item.plan_item_id) return swapDay(o.p, o.w, o.d, item.plan_item_id, key);
        return KD.workout.sets().then(function (sets) {
          var kept = sets.filter(function (r) { return r.item_id === item.id; }).length;
          KD.usage && KD.usage.track('exercise_swap', { every: false, program: false, live: true });
          return KD.workout.replaceItem(item.id, key, { swapped: item.swapped || item.name }, kept).then(function () {
            var ex = KD.library.get(key);
            KD.toast('Swapped in ' + (ex ? ex.name : 'the new exercise'));
            return true;
          });
        });
      });
    },

    /* In the running workout. Resolves true when swapped. */
    workout: function (item) {
      var s = KD.workout.current;
      return KD.workout.sets().then(function (sets) {
        var kept = sets.filter(function (r) { return r.item_id === item.id; }).length;
        var sub = kept ? 'Your ' + kept + ' set' + (kept === 1 ? '' : 's') + ' of it stay. The new one gets the sets left.'
          : 'Similar exercises, closest first.';
        var avoid = s.items.map(function (x) { return x.exercise_key; });
        return KD.programs.ofSession(s).then(function (o) {
          var plan = o && item.plan_item_id ? KD.programs.dayItems(o.p, o.w, o.d).filter(function (x) { return x.id === item.plan_item_id; })[0] : null;
          return sheet(item.name, item.exercise_key, sub,
            { slot: item.slot || (plan && plan.slot), alternatives: plan && plan.alternatives, avoid: avoid, p: o && o.p },
            { item: item.id });
        });
      }).then(function (key) { return key ? S.apply({ item: item.id }, key) : false; });
    },

    /* A program workout before it starts (day screen, overview). */
    day: function (p, w, d, it, done) {
      var plan = KD.programs.dayItems(p, w, d).filter(function (x) { return x.id === it.plan_item_id; })[0];
      var avoid = KD.programs.dayItems(p, w, d).map(function (x) { return x.exercise_key; });
      var target = { day: p.id + ':' + w + ':' + d, id: it.plan_item_id };
      return sheet(it.name, it.exercise_key, 'Similar exercises, closest first.',
        { slot: plan && plan.slot, alternatives: plan && plan.alternatives, avoid: avoid, p: p }, target)
        .then(function (key) { return key ? swapDay(p, w, d, it.plan_item_id, key) : false; })
        .then(function (ok) { if (ok && done) done(); return ok; });
    }
  };
})();
