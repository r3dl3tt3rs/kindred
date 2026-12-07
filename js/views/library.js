/* Library: browse and filter exercises, open one, add it to a workout.
 * #library?q=&muscle=&equipment=&level=      browse
 * #library?pick=1                              add to the running workout
 * #library?plan=<id>                           add to a plan (no clock)
 * #library?day=<program id>:<week>:<day>        add to a program workout (no clock)
 * #library?swap=<item id>                       swap an exercise in the running workout
 * #library?day=<p>:<w>:<d>&swap=<plan item id>  swap one in a program workout
 * #library/<key>                               one exercise (keeps pick/plan) */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var PAGE = 50;

  function select(name, label, options, value, fmt, onchange) {
    return h('label.filter', h('span', label),
      h('select', { name: name, onchange: onchange },
        h('option', { value: '' }, 'Any'),
        options.map(function (o) { return h('option', { value: o, selected: o === value }, fmt ? fmt(o) : KD.cap(o)); })));
  }

  function thumb(ex) {
    return ex.image_urls[0]
      ? h('img.thumb', { src: ex.image_urls[0], alt: '', loading: 'lazy', decoding: 'async' })
      : h('div.thumb');
  }

  /* Where an "Add" goes: the running workout, a plan, or a new plan. */
  function modeOf(route) {
    if (route.query.swap) {
      var t = route.query.day ? { day: route.query.day, id: route.query.swap } : { item: route.query.swap };
      var qq = { swap: route.query.swap };
      if (route.query.day) qq.day = route.query.day;
      return { kind: 'swap', target: t, query: qq };
    }
    if (route.query.plan) return { kind: 'plan', id: route.query.plan, query: { plan: route.query.plan } };
    if (route.query.day) return { kind: 'day', ref: route.query.day, query: { day: route.query.day } };
    if (route.query.pick && KD.workout.current) return { kind: 'workout', query: { pick: 1 } };
    return { kind: 'browse', query: null };
  }

  /* A running program workout asks whether the exercise is for today or
   * every week, and the day plan gets it too. */
  function addToWorkout(key) {
    return KD.programs.ofSession(KD.workout.current).then(function (o) {
      if (!o) return KD.workout.addExercise(key).then(function () { KD.nav.go('workout'); });
      return KD.dayPlan.askAdd(o.p, o.w, o.d, key, false).then(function (ok) { if (ok) KD.nav.go('workout'); });
    });
  }

  function add(mode, key, stay) {
    if (mode.kind === 'swap') {
      return KD.swap.apply(mode.target, key).then(function (ok) {
        if (!ok) return false;
        if (mode.target.day) KD.nav.back(); else KD.nav.go('workout');
        return ok;
      });
    }
    if (mode.kind === 'workout') return addToWorkout(key);
    if (mode.kind === 'day') {
      var m = mode.ref.split(':');
      return KD.programs.get(m[0]).then(function (p) {
        if (!p || p.status !== 'active') return false;
        return KD.dayPlan.askAdd(p, Number(m[1]), Number(m[2]), key, true).then(function (ok) {
          if (ok && !stay) KD.nav.back();
          return ok;
        });
      });
    }
    if (mode.kind === 'plan') {
      return KD.plans.find(mode.id).then(function (t) {
        if (!t || t.readonly) return;
        return KD.plans.addExercise(t, key).then(function () {
          KD.toast('Added to ' + t.name);
          if (!stay) KD.nav.go('plan', t.id);
        });
      });
    }
    // Browsing: a running workout takes it, otherwise start a new plan with it.
    if (KD.workout.current) return addToWorkout(key);
    return KD.plans.create({ name: 'My workout', items: [{ exercise_key: key }] }).then(function (t) { KD.nav.go('plan', t.id); });
  }

  function renderList(main, route) {
    var q = route.query;
    var mode = modeOf(route);
    var pick = mode.kind !== 'browse';
    var f = { q: q.q || '', muscle: q.muscle || '', equipment: q.equipment || '', level: q.level || '' };
    var shown = PAGE;
    var list = h('div.list#exercise-list');
    var count = h('p.sub.count');
    var more = h('button.btn.wide', { onclick: function () { shown += PAGE; draw(); } }, 'Show more');

    function sync() {
      var query = Object.assign({}, f, mode.query || {});
      history.replaceState(history.state, '', KD.nav.href('library', null, query));
    }

    function draw() {
      var res = KD.library.search(f);
      count.textContent = res.length + ' exercise' + (res.length === 1 ? '' : 's');
      list.textContent = '';
      res.slice(0, shown).forEach(function (ex) {
        list.appendChild(h('div.item',
          h('a.tap', { href: KD.nav.href('library', ex.key, mode.query) },
            thumb(ex),
            h('div.body',
              h('div.title', ex.name),
              h('div.sub', ex.primary_muscles.map(KD.cap).join(', ') + ' · ' + ex.equipment.map(KD.equipLabel).join(', ') + ' · ' + KD.cap(ex.level)))),
          pick ? h('button.btn.add', { 'aria-label': 'Add ' + ex.name, onclick: function (e) {
            var b = e.currentTarget;
            add(mode, ex.key, mode.kind !== 'swap').then(function (ok) { if (mode.kind === 'plan' || (mode.kind === 'day' && ok)) { b.textContent = 'Added'; b.classList.add('added'); } });
          } }, mode.kind === 'swap' ? 'Use' : 'Add') : null));
      });
      more.hidden = res.length <= shown;
    }

    var change = function (e) { f[e.target.name] = e.target.value; shown = PAGE; sync(); draw(); };

    main.appendChild(h('header.page',
      mode.kind === 'swap' ? h('div.row', h('h1', 'Swap exercise'), h('button.btn#swap-back', { onclick: function () { KD.nav.back(); } }, 'Cancel'))
        : mode.kind === 'workout' ? h('div.row', h('h1', 'Add exercise'), h('a.btn', { href: '#workout' }, 'Back to workout'))
        : mode.kind === 'plan' ? h('div.row', h('h1', 'Add to plan'), h('button.btn.primary#plan-back', { onclick: function () { KD.nav.back(); } }, 'Done'))
        : mode.kind === 'day' ? h('div.row', h('h1', 'Add exercise'), h('button.btn.primary#day-back', { onclick: function () { KD.nav.back(); } }, 'Done'))
        : h('h1', 'Exercise library'),
      h('input.search', { type: 'search', name: 'q', placeholder: 'Search ' + KD.library.list.length + ' exercises', value: f.q,
        autocomplete: 'off', oninput: KD.util.debounce(change, 150) }),
      h('div.filters',
        select('muscle', 'Muscle', KD.config.muscles, f.muscle, null, change),
        select('equipment', 'Equipment', KD.config.equipment, f.equipment, KD.equipLabel, change),
        select('level', 'Level', KD.config.levels, f.level, null, change)),
      count));
    main.appendChild(list);
    main.appendChild(more);
    main.appendChild(h('p.attribution', KD.library.meta.attribution));
    draw();
  }

  function renderOne(main, route) {
    var ex = KD.library.get(route.arg);
    if (!ex) {
      main.appendChild(h('div.empty', h('p', 'That exercise is not in the library.'), h('a.btn', { href: '#library' }, 'Back to library')));
      return;
    }
    main.appendChild(h('header.page',
      h('button.back', { onclick: function () { KD.nav.back(); } }, 'Back'),
      h('h1', ex.name),
      h('div.tags',
        ex.primary_muscles.map(function (m) { return h('span.tag', KD.cap(m)); }),
        ex.equipment.map(function (e) { return h('span.tag.alt', KD.equipLabel(e)); }),
        h('span.tag.alt', KD.cap(ex.level)),
        h('span.tag.alt', KD.cap(ex.category)))));

    if (ex.image_urls.length) {
      main.appendChild(h('div.demo', ex.image_urls.map(function (u, i) {
        return h('img', { src: u, alt: ex.name + ' position ' + (i + 1), loading: 'lazy',
          onclick: function () { KD.viewer(ex.image_urls, i); } });
      })));
    }
    var mode = modeOf(route);
    var label = mode.kind === 'swap' ? 'Swap this in' : mode.kind === 'plan' ? 'Add to plan' : mode.kind === 'day' ? 'Add to this workout'
      : KD.workout.current ? 'Add to current workout' : 'Plan a workout with this';
    main.appendChild(h('section',
      h('button.btn.primary.big.wide#add-to-workout', { onclick: function () { add(mode, ex.key, false); } }, label)));
    if (ex.instructions.length) {
      main.appendChild(h('section', h('h3', 'How to do it'), h('ol.steps', ex.instructions.map(function (s) { return h('li', s); }))));
    }
    if (ex.secondary_muscles.length) {
      main.appendChild(h('p.sub', 'Also works: ' + ex.secondary_muscles.map(KD.cap).join(', ')));
    }
    var hist = h('section');
    main.appendChild(hist);
    KD.workout.pastSets(ex.key).then(function (groups) {
      if (!groups.length) return;
      var units = KD.prefs.get('units');
      hist.appendChild(h('h3', 'Your history'));
      groups.slice(0, 5).forEach(function (g) {
        hist.appendChild(h('div.histline', h('span', KD.util.date(g.at)), h('span', KD.stats.describeSets(g.sets, units))));
      });
    });
    main.appendChild(h('p.attribution', KD.library.meta.attribution));
  }

  KD.views.library = {
    render: function (main, route) {
      main.appendChild(h('p.sub.loading', 'Loading library...'));
      return Promise.all([KD.library.load(), KD.workout.current ? null : KD.workout.loadActive()]).then(function () {
        main.textContent = '';
        if (route.arg) renderOne(main, route); else renderList(main, route);
      });
    }
  };
})();
