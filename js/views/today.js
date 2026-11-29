/* Today: this week at a glance, then pick a workout to look over and start.
 * Nothing here starts the clock except the explicit "Start now" link. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;

  function planCard(t, label) {
    var names = t.items.map(function (it) { return it.name; });
    return h('a.card.tap.plancard' + (label === 'starter' ? '.starter' : ''), { href: KD.nav.href('overview', t.id) },
      h('div.row',
        h('div.grow',
          h('div.title', t.name),
          h('div.sub', [t.level ? KD.cap(t.level) : null,
            t.items.length ? 'about ' + t.est_minutes + ' min' : 'empty',
            t.items.length + ' exercise' + (t.items.length === 1 ? '' : 's'),
            t.equipment && t.equipment.length ? t.equipment.map(KD.equipLabel).join(', ') : null].filter(Boolean).join(' · ')),
          names.length ? h('div.small', names.join(', ')) : null),
        h('span.chev', '›')));
  }

  KD.views.today = {
    render: function (main) {
      return Promise.all([KD.workout.loadActive(), KD.library.load(), KD.library.starters(), KD.workout.history(), KD.plans.list()])
        .then(function (r) {
          var active = r[0], past = r[3], plans = r[4];
          return Promise.all(r[2].map(function (s) { return KD.plans.find(s.id); })).then(function (starters) {
            var hour = new Date().getHours();
            var greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
            main.appendChild(h('header.page', h('h1', greet),
              h('p.sub', new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))));

            if (KD.cloud.configured() && KD.cloud.state.ready && !KD.cloud.isMember()) {
              main.appendChild(h('a.card.tap.signin#signin-card', { href: '#account' },
                h('div.row', h('div.grow', h('div.title', 'Back up your workouts'),
                  h('div.sub', KD.cloud.state.user ? 'Enter your invite code to finish joining.' : 'Sign in with your email. No password.')),
                  h('span.chev', '\u203a'))));
            }

            main.appendChild(h('a.card.tap.weekcard', { href: '#history' },
              KD.week.strip({ label: 'This week', monday: KD.week.monday(new Date()), active: KD.week.activeDays(past) })));

            if (active) {
              main.appendChild(h('section.card.live',
                h('div.row',
                  h('div',
                    h('div.label', 'In progress'),
                    h('h2', active.name),
                    h('div.sub', U.clock(KD.timer.activeSeconds(active, Date.now())) + (active.paused_at ? ' (paused)' : ''))),
                  h('a.btn.primary', { href: '#workout' }, 'Resume'))));
            }

            main.appendChild(h('section',
              h('div.row.sechead', h('h3', 'Your plans'), h('a.btn.small#new-plan', { href: '#plan/new' }, '+ Plan a workout')),
              plans.length ? plans.map(function (t) { return planCard(t, 'plan'); })
                : h('p.hint', 'Plan a workout ahead of time: pick exercises, sets, reps and rest. The clock only starts when you press Start.')));

            if (!active && past.length) {
              var last = past[0];
              main.appendChild(h('section',
                h('h3', 'Repeat'),
                h('a.card.tap', { href: KD.nav.href('overview', 'session:' + last.id) },
                  h('div.row', h('div.grow',
                    h('div.title', last.name),
                    h('div.sub', U.date(last.started_at) + ' · ' + last.items.length + ' exercises · ' + U.duration(last.active_seconds))),
                    h('span.chev', '›')))));
            }

            main.appendChild(h('section',
              h('h3', 'Starter workouts'),
              starters.filter(Boolean).map(function (t) { return planCard(t, 'starter'); })));

            if (!active) {
              main.appendChild(h('p.hint.center',
                'No plan? ',
                h('button.link#start-empty', {
                  onclick: function () {
                    KD.feedback.unlock();
                    KD.workout.start({ name: 'Workout' }).then(function () { KD.nav.go('library', null, { pick: 1 }); });
                  }
                }, 'Start now and add exercises as you go')));
            }
          });
        });
    }
  };
})();
