/* Home: the Kindred brand, then the Today section (this week at a glance, your program's next workout), then other
 * workouts to look over and start. Nothing here starts the clock: every path
 * goes through a plan or an overview with an explicit Start button. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;

  /* Press and hold a workout card: the quick actions. */
  function planMenu(t) {
    var active = KD.workout.current;
    KD.sheet({ title: t.name, sub: t.items.length + ' exercises · about ' + t.est_minutes + ' min', actions: [
      { id: 'look', label: 'Look over', fn: function () { KD.nav.go('overview', t.id); } },
      !active && t.items.length ? { id: 'start', label: 'Start workout now', fn: function () {
        KD.plans.start(t).then(function () { KD.nav.go('workout'); });
      } } : null,
      t.readonly ? { id: 'copy', label: 'Save a copy to edit', fn: function () {
        KD.plans.copy(t).then(function (c) { KD.toast('Saved to your plans'); KD.nav.go('plan', c.id); });
      } } : { id: 'edit', label: 'Edit plan', fn: function () { KD.nav.go('plan', t.id); } },
      t.readonly ? null : { id: 'duplicate', label: 'Duplicate', fn: function () {
        KD.plans.copy(Object.assign({}, t, { name: t.name + ' copy' })).then(function () { KD.toast('Duplicated'); KD.nav.refresh(); });
      } },
      t.readonly ? null : { id: 'delete', label: 'Delete plan', danger: true, fn: function () {
        KD.confirm('Delete "' + t.name + '"?', 'Delete plan', function () {
          KD.plans.remove(t.id).then(function () { KD.toast('Plan deleted'); KD.nav.refresh(); });
        });
      } }
    ] });
  }

  function searchIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M10.5 3a7.5 7.5 0 0 1 5.96 12.06l4.24 4.24-1.4 1.4-4.24-4.24A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z');
    svg.appendChild(path);
    return svg;
  }

  function planCard(t, label) {
    var names = t.items.map(function (it) { return it.name; });
    return KD.gestures.longPress(h('a.card.tap.plancard' + (label === 'starter' ? '.starter' : ''), { href: KD.nav.href('overview', t.id) },
      h('div.row',
        h('div.grow',
          h('div.title', t.name),
          h('div.sub', [t.level ? KD.cap(t.level) : null,
            t.items.length ? 'about ' + t.est_minutes + ' min' : 'empty',
            t.items.length + ' exercise' + (t.items.length === 1 ? '' : 's'),
            t.equipment && t.equipment.length ? t.equipment.map(KD.equipLabel).join(', ') : null].filter(Boolean).join(' · ')),
          names.length ? h('div.small', names.join(', ')) : null),
        h('span.chev', '›'))), function () { planMenu(t); });
  }

  /* The next program workout's day went by without it. While the week has
   * days left, offer to move it; if the person passes (or no day is left),
   * the week ends as usual and the next one starts fresh. */
  function slipped(p, pos, day, when, today) {
    var S = KD.schedule;
    var key = p.id + ':' + pos.week + '/' + pos.day;
    var sunday = S.addDays(S.monday(S.parse(when).getTime()), 6);
    if (today > sunday) return null;
    if (KD.prefs.get('letSlide') === key) return h('p.small.muted#slipped-let', 'New week, fresh start on Monday.');
    var days = [];
    for (var k = today; k <= sunday; k = S.addDays(k, 1)) days.push(k);
    return h('div.notice.soft.slipped#slipped',
      h('p', day.name + ' slipped by. Move it to another day this week?'),
      h('div.slip-days', days.map(function (k, i) {
        var wd = S.weekday(S.parse(k));
        return h('button.chip', { type: 'button', dataset: { day: k }, onclick: function () {
          KD.programs.moveDay(p, pos.week, pos.day, wd).then(function () {
            KD.haptic('success');
            KD.toast(day.name + ' moved to ' + (i ? S.LONG[wd] : 'today'));
            KD.nav.refresh();
          });
        } }, i ? S.LONG[wd] : 'Today');
      })),
      h('button.link#slip-pass', { type: 'button', onclick: function () {
        KD.prefs.set('letSlide', key).then(function () {
          KD.toast('No problem. New week, fresh start on Monday.');
          KD.nav.refresh();
        });
      } }, 'Not this week'));
  }

  /* Missed workouts from last week that can still be made up. Each opens its
   * overview (plan, then Start); nothing starts here. "Leave it" only hides
   * the offer for that week: the workouts stay missed either way. */
  function makeUpCard(p, st) {
    var S = KD.schedule;
    var list = KD.programs.makeUps(p, st).filter(function (e) { return KD.prefs.get('letMissed') !== p.id + ':' + e.week; });
    if (!list.length) return null;
    var w = list[0].week;
    list = list.filter(function (e) { return e.week === w; });
    var one = list.length === 1;
    return h('div.notice.soft.makeup#make-up',
      h('p', one ? S.LONG[S.weekday(S.parse(list[0].date))] + '\u2019s ' + list[0].name + ' got away. Make it up? It still counts for Week ' + (w + 1) + '.'
        : list.length + ' workouts from Week ' + (w + 1) + ' got away. Make them up? They still count for Week ' + (w + 1) + '.'),
      h('div.makeup-list', list.map(function (e) {
        return h('a.btn.wide.makeup-go' + (one ? '.primary' : ''), { href: KD.nav.href('overview', 'program:' + p.id + ':' + e.week + ':' + e.day), dataset: { k: e.week + '/' + e.day } },
          one ? 'Make it up' : 'Make up ' + S.NAMES[S.weekday(S.parse(e.date))] + ': ' + e.name);
      })),
      h('p.small.muted', 'You can until ' + S.parse(list[0].makeUpBy).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) + '. ',
        h('button.link#makeup-pass', { type: 'button', onclick: function () {
          KD.prefs.set('letMissed', p.id + ':' + w).then(function () {
            KD.toast('No problem. Fresh week, fresh start.');
            KD.nav.refresh();
          });
        } }, one ? 'Leave it missed' : 'Leave them missed')));
  }

  /* The program card: phase, week, and the next workout. */
  function programCard(p, st, gaps) {
    var ph = p.data.phase, pos = st.position;
    if (pos.complete) {
      return h('a.card.tap.program#program-card', { href: KD.nav.href('program', 'review') },
        h('div.label', 'Your program'),
        h('div.title', 'Phase ' + ph.no + ' complete'),
        h('div.sub', 'See how it went and build the next phase.'),
        h('span.btn.primary', 'Review phase'));
    }
    var week = ph.weeks[pos.week], day = ph.days[pos.day];
    var when = KD.schedule.dateOf(ph, st.schedule, pos.week, pos.day);
    var today = KD.schedule.key(new Date());
    var whenLabel = !when ? 'Up next' : when === today ? 'Up next · today' : when < today ? 'Up next · planned ' + KD.schedule.NAMES[KD.schedule.weekday(KD.schedule.parse(when))]
      : 'Up next · ' + KD.schedule.LONG[KD.schedule.weekday(KD.schedule.parse(when))];
    // Today's program workout, if it was done on another day (usually early).
    var cal = KD.programs.calendar(p, st);
    var moved = (cal[today] || []).filter(function (e) { return e.status === 'done' && e.when; });
    return h('section.card.program#program-card',
      h('a.row.tap', { href: '#program' },
        h('div.grow',
          h('div.label', p.name + ' · ' + ph.name),
          // The count for the week sits once, on the week strip above.
          h('div.sub', 'Week ' + (pos.week + 1) + ' of ' + ph.weeks.length + ' · ' + week.label)),
        h('span.chev', '\u203a')),
      h('div.weekdots', ph.days.map(function (d, i) {
        var k = pos.week + '/' + i;
        return h('span.dot' + (pos.done[k] ? '.done' : pos.skipped[k] ? '.skip' : i === pos.day ? '.next' : ''), { title: d.name });
      })),
      makeUpCard(p, st),
      moved.length ? h('p.small.early-note#today-done-early', moved.map(function (e) {
        return 'Today\u2019s ' + e.name + ' is already done. You did it ' + (e.when === 'early' ? 'early, ' : '') + KD.programs.doneDay(e) + '.';
      }).join(' ')) : null,
      h('div.next',
        h('div.label', whenLabel),
        h('div.title', day.name),
        h('div.sub', day.focus + ' · ' + day.items.length + ' exercises')),
      when && when < today ? slipped(p, pos, day, when, today) : null,
      KD.week.reminder(p, st, gaps, Date.now()),
      h('a.btn.primary.wide#program-next', { href: KD.nav.href('overview', 'program:' + p.id + ':' + pos.week + ':' + pos.day) }, 'Look over and start'));
  }

  KD.views.today = {
    render: function (main) {
      return Promise.all([KD.workout.loadActive(), KD.library.load(), KD.library.starters(), KD.workout.history(), KD.plans.list(),
        KD.programs.active(), KD.athlete.get(),
        KD.goals.refresh().then(KD.goals.missed).catch(function (e) { console.warn('Goal check failed', e); return []; })])
        .then(function (r) {
          var program = r[5];
          return (program ? KD.programs.state(program) : Promise.resolve(null)).then(function (st) {
            return (st ? KD.programs.gaps(program, st) : Promise.resolve(null)).then(function (g) { return [r, st, g]; });
          });
        }).then(function (pair) {
          var r = pair[0], pst = pair[1], gaps = pair[2];
          var active = r[0], past = r[3], plans = r[4], program = r[5], athlete = r[6], missed = r[7];
          return Promise.all(r[2].map(function (s) { return KD.plans.find(s.id); })).then(function (starters) {
            // Home leads with the brand; the greeting and date sit under it,
            // quieter, as the opening line of the Today section.
            main.appendChild(h('header.page.homehead',
              KD.brand.home(),
              // The exercise library lives one tap from Home, and the side
              // menu has a button here for Safari (no swipe there).
              h('a.iconbtn#open-library', { href: '#library', 'aria-label': 'Exercise library', title: 'Exercise library' }, searchIcon()),
              KD.drawer.icon()));
            var hour = new Date().getHours();
            var greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
            main.appendChild(h('div.home-today#home-today',
              h('h2', 'Today'),
              h('p.home-greet', greet + ' \u00b7 ' + new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }))));

            if (KD.cloud.configured() && KD.cloud.state.ready && !KD.cloud.isMember()) {
              main.appendChild(h('a.card.tap.signin#signin-card', { href: '#account' },
                h('div.row', h('div.grow', h('div.title', 'Back up your workouts'),
                  h('div.sub', KD.cloud.state.user ? 'Got a code from a friend? Drop it in to finish joining.' : 'Sign in with your email. No password.')),
                  h('span.chev', '\u203a'))));
            }

            var pcal = program && pst ? KD.programs.calendar(program, pst) : {};
            main.appendChild(h('div.card.weekcard',
              KD.week.strip({ label: 'This week', monday: KD.week.monday(new Date()), active: KD.week.activeDays(past),
                planned: KD.programs.marks(pcal), tally: KD.programs.tally(pcal, KD.schedule.monday(Date.now())) })));

            // A goal whose date passed asks for an answer: reset it or close it out.
            missed.forEach(function (g) { main.appendChild(KD.goalsUI.missedCard(g, { pct: (g.progress || {}).pct })); });

            if (program && pst) main.appendChild(programCard(program, pst, gaps));
            else {
              main.appendChild(h('a.card.tap.getplan#get-plan', { href: '#setup' },
                h('div.row', h('div.grow',
                  h('div.title', KD.athlete.complete(athlete) ? 'Get your next program' : 'Get a plan made for you'),
                  h('div.sub', 'Answer a few questions and Kindred builds a phased program that grows with you.')),
                  h('span.chev', '\u203a'))));
            }

            // The Dashboard lives in the side menu; Home keeps a way in.
            main.appendChild(h('a.card.tap.dashteaser#home-dashboard', { href: '#dashboard' },
              h('div.row', h('div.grow',
                h('div.title', 'Your dashboard'),
                h('div.sub', past.length ? past.length + ' workout' + (past.length === 1 ? '' : 's') + ' logged. See your lifts, records and every workout drawn.'
                  : 'Your lifts, records and every workout drawn, once you log your first.')),
                h('span.chev', '\u203a'))));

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
                h('a.link#start-empty', { href: KD.nav.href('plan', 'new', { name: 'Custom workout' }) }, 'Plan a custom workout'),
                ', pick your exercises, then press Start.'));
            }
          });
        });
    }
  };
})();
