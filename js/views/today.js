/* Today: resume a workout in progress, or start one. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function startTemplate(t) {
    KD.feedback.unlock();
    return KD.workout.start({ name: t.name, template_id: t.id, items: t.items }).then(function () {
      KD.nav.go('workout');
    });
  }

  KD.views.today = {
    render: function (main) {
      return Promise.all([KD.workout.loadActive(), KD.library.load(), KD.library.starters(), KD.workout.history()])
        .then(function (r) {
          var active = r[0], starters = r[2], past = r[3];
          var hour = new Date().getHours();
          var greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
          main.appendChild(h('header.page', h('h1', greet), h('p.sub', 'Ready to train?')));

          if (active) {
            main.appendChild(h('section.card.live',
              h('div.row',
                h('div',
                  h('div.label', 'In progress'),
                  h('h2', active.name),
                  h('div.sub', KD.util.clock(KD.timer.activeSeconds(active, Date.now())) + (active.paused_at ? ' (paused)' : ''))),
                h('a.btn.primary', { href: '#workout' }, 'Resume'))));
          } else {
            main.appendChild(h('section',
              h('button.btn.primary.big.wide#start-empty', {
                onclick: function () {
                  KD.feedback.unlock();
                  KD.workout.start({ name: 'Workout' }).then(function () { KD.nav.go('library', null, { pick: 1 }); });
                }
              }, 'Start an empty workout'),
              h('p.hint', 'Then add exercises from the library as you go.')));
          }

          if (!active && past.length) {
            var last = past[0];
            main.appendChild(h('section',
              h('h3', 'Repeat'),
              h('button.card.tap', {
                onclick: function () {
                  startTemplate({ name: last.name, id: last.template_id, items: last.items.map(function (it) {
                    return { exercise_key: it.exercise_key, sets: it.sets, reps: it.reps, duration_s: it.duration_s, rest_s: it.rest_s };
                  }) });
                }
              },
                h('div.title', last.name),
                h('div.sub', KD.util.date(last.started_at) + ' · ' + last.items.length + ' exercises · ' + KD.util.duration(last.active_seconds)))));
          }

          if (!active) {
            main.appendChild(h('section',
              h('h3', 'Starter workouts'),
              starters.map(function (t) {
                var names = t.items.map(function (it) { var e = KD.library.get(it.exercise_key); return e ? e.name : null; }).filter(Boolean);
                return h('button.card.tap.starter', { onclick: function () { startTemplate(t); } },
                  h('div.title', t.name),
                  h('div.sub', KD.cap(t.level) + ' · about ' + t.est_minutes + ' min · ' + t.equipment.map(KD.equipLabel).join(', ')),
                  h('div.small', names.join(', ')));
              }),
              h('p.hint', 'Recommended workouts based on your goals and equipment come in a later version.')));
          }
        });
    }
  };
})();
