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

  /* "3 x 8 to 10 · 60 kg · rest 2 min" */
  function targetLine(it) {
    var u = KD.prefs.get('units');
    var work = it.duration_s ? (it.duration_s >= 120 ? Math.round(it.duration_s / 60) + ' min' : it.duration_s + ' s')
      : it.reps_low && it.reps_high ? it.reps_low + ' to ' + it.reps_high + ' reps' : (it.reps || 0) + ' reps';
    var parts = [it.sets + ' x ' + work];
    if (it.target_weight) parts.push(KD.units.format(it.target_weight, u));
    if (it.rest_s) parts.push('rest ' + (it.rest_s >= 120 ? (it.rest_s / 60) + ' min' : it.rest_s + ' s'));
    return parts.join(' · ');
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

        var prog = t.program;
        return (prog ? KD.programs.get(prog.id).then(function (p) {
          if (!p || p.status !== 'active') return false;
          prog.p = p;
          return KD.programs.state(p).then(function (st) {
            if (st.position.done[prog.week + '/' + prog.day]) return false;
            // A missed workout being made up can change too.
            prog.makeUp = KD.programs.canMakeUp(p, st, prog.week, prog.day);
            return prog.week >= st.position.week || prog.makeUp;
          });
        }) : Promise.resolve(false)).then(function (editable) {
        main.appendChild(h('header.page', prog ? h('a.back', { href: '#program' }, 'Program') : h('a.back', { href: '#today' }, 'Home')));
        main.appendChild(h('section.hero',
          hero && hero.image_urls[0] ? h('img.heroimg', { src: hero.image_urls[0], alt: '' }) : null,
          h('div.herotext',
            h('div.label', prog ? (prog.date ? KD.schedule.parse(prog.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' : '')
              + 'Week ' + (prog.week + 1) + ' of ' + prog.weeks + ' · ' + prog.week_label
              : t.readonly && KD.plans.isStarter(t.id) ? 'Starter workout' : t.from_session ? 'Repeat a workout' : 'Your plan'),
            h('h1#overview-name', t.name),
            h('div.herometa',
              h('span', 'About ' + t.est_minutes + ' min'),
              h('span', t.items.length + ' exercise' + (t.items.length === 1 ? '' : 's')),
              h('span', sets + ' sets')))));

        if (prog && prog.makeUp && prog.date) {
          main.appendChild(h('p.notice.soft.makeup#makeup-note', 'Making up ' + KD.schedule.LONG[KD.schedule.weekday(KD.schedule.parse(prog.date))]
            + '\u2019s missed workout. It counts for Week ' + (prog.week + 1) + ', with the targets that week was given.'));
        }
        if (prog) {
          main.appendChild(h('p.notice.soft#week-note', prog.deload
            ? 'Recovery week: lighter weights and fewer sets. Keep it easy so you come back stronger.'
            : 'This week, stop each set with about ' + prog.rir + ' rep' + (prog.rir === 1 ? '' : 's') + ' left in the tank. Rate each set so the next targets fit.'));
        }

        if (t.equipment.length) {
          main.appendChild(h('section', h('h3', 'Equipment'),
            h('div.tags', t.equipment.map(function (e) { return h('span.tag.alt', KD.equipLabel(e)); }))));
        }

        function row(it, i) {
          return h('a.item.tap', { href: KD.nav.href('library', it.exercise_key) },
            h('span.idx', String(i + 1)),
            thumb(it.exercise_key),
            h('div.body', h('div.title', it.name),
              h('div.sub' + (prog ? '.wrap' : ''), prog ? targetLine(it) : KD.planMath.describeItem(it)),
              prog ? KD.week.change(it) : null,
              prog ? KD.dayPlan.addedTag(it) : null,
              prog && it.why ? h('div.small.why', it.why) : null),
            h('span.mins', '~' + Math.max(1, Math.round(KD.planMath.itemSeconds(it) / 60)) + ' min'));
        }
        // A program workout can change before it starts (and while it runs):
        // add an exercise, drag to reorder, leave one out.
        if (prog && editable) {
          main.appendChild(h('section', h('h3', 'The workout'),
            KD.dayPlan.list(prog.p, prog.week, prog.day, t.items, row, function () { KD.nav.refresh(); }, 'div.plainlist'),
            h('a.btn.wide#overview-add', { href: KD.dayPlan.addHref(prog.p, prog.week, prog.day) }, '+ Add exercise'),
            t.items.length > 1 ? h('p.hint', 'Drag the handle to reorder. Changes are for this workout only, unless you add an exercise to every week.') : null));
        } else {
          main.appendChild(h('section', h('h3', 'The workout'),
            t.items.length ? h('div.list.plainlist', t.items.map(row)) : h('p.sub', 'No exercises yet.')));
        }

        var actions = h('section.actions');
        // Program workouts have no skip button on purpose: a workout that
        // never happens is marked missed when its week ends.
        if (prog) {
          // (Look over and start only.)
        } else if (!t.readonly) {
          actions.appendChild(h('a.btn.wide#edit-plan', { href: KD.nav.href('plan', t.id) }, 'Edit plan'));
        } else {
          actions.appendChild(h('button.btn.wide#copy-plan', {
            onclick: function () { KD.plans.copy(t).then(function (c) { KD.toast('Saved to your plans'); KD.nav.go('plan', c.id); }); }
          }, 'Save a copy to edit'));
        }
        if (actions.childNodes.length) main.appendChild(actions);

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
      });
    }
  };
})();
