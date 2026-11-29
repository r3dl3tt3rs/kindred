/* Workout overview: look over a planned workout before doing it.
 *   #overview/<plan id | starter-id | session:<id>>
 * Nothing runs here. The clock starts only when you press Start. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function thumb(key) {
    var ex = KD.library.get(key);
    return ex && ex.image_urls[0] ? h('img.thumb', { src: ex.image_urls[0], alt: '', loading: 'lazy' }) : h('div.thumb');
  }

  KD.views.overview = {
    render: function (main, route) {
      return KD.library.load().then(function () { return KD.plans.find(route.arg); }).then(function (t) {
        if (!t) {
          main.appendChild(h('div.empty', h('p', 'That workout was not found.'), h('a.btn', { href: '#today' }, 'Back to Today')));
          return;
        }
        var active = KD.workout.current;
        var sets = KD.planMath.totalSets(t.items);
        var hero = KD.library.get(t.items[0] && t.items[0].exercise_key);

        main.appendChild(h('header.page', h('a.back', { href: '#today' }, 'Today')));
        main.appendChild(h('section.hero',
          hero && hero.image_urls[0] ? h('img.heroimg', { src: hero.image_urls[0], alt: '' }) : null,
          h('div.herotext',
            h('div.label', t.readonly && KD.plans.isStarter(t.id) ? 'Starter workout' : t.from_session ? 'Repeat a workout' : 'Your plan'),
            h('h1#overview-name', t.name),
            h('div.herometa',
              h('span', 'About ' + t.est_minutes + ' min'),
              h('span', t.items.length + ' exercise' + (t.items.length === 1 ? '' : 's')),
              h('span', sets + ' sets')))));

        if (t.equipment.length) {
          main.appendChild(h('section', h('h3', 'Equipment'),
            h('div.tags', t.equipment.map(function (e) { return h('span.tag.alt', KD.equipLabel(e)); }))));
        }

        main.appendChild(h('section', h('h3', 'The workout'),
          t.items.length ? h('div.list.plainlist', t.items.map(function (it, i) {
            return h('a.item.tap', { href: KD.nav.href('library', it.exercise_key) },
              h('span.idx', String(i + 1)),
              thumb(it.exercise_key),
              h('div.body', h('div.title', it.name), h('div.sub', KD.planMath.describeItem(it))),
              h('span.mins', '~' + Math.max(1, Math.round(KD.planMath.itemSeconds(it) / 60)) + ' min'));
          })) : h('p.sub', 'No exercises yet.')));

        var actions = h('section.actions');
        if (!t.readonly) {
          actions.appendChild(h('a.btn.wide#edit-plan', { href: KD.nav.href('plan', t.id) }, 'Edit plan'));
        } else {
          actions.appendChild(h('button.btn.wide#copy-plan', {
            onclick: function () { KD.plans.copy(t).then(function (c) { KD.toast('Saved to your plans'); KD.nav.go('plan', c.id); }); }
          }, 'Save a copy to edit'));
        }
        main.appendChild(actions);

        // Start bar, pinned above the tabs.
        var bar = h('div.startbar');
        if (active) {
          bar.appendChild(h('div.sub', 'Finish your current workout first.'));
          bar.appendChild(h('a.btn.primary.big.wide', { href: '#workout' }, 'Resume ' + active.name));
        } else {
          bar.appendChild(h('button.btn.primary.big.wide#start-workout', {
            disabled: !t.items.length,
            onclick: function () { KD.plans.start(t).then(function () { KD.nav.go('workout'); }); }
          }, 'Start workout'));
        }
        main.appendChild(bar);
      });
    }
  };
})();
