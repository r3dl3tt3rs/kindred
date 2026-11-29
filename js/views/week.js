/* This week: the planning tab. Every day of the week with its program
 * workout and anything done, then a look at next week.
 *   #week
 * Each day opens #day/<date>. Nothing here starts the clock. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var S = function () { return KD.schedule; };

  var STATUS = { done: 'Done', missed: 'Missed', skipped: 'Skipped', planned: '' };

  function dayRow(k, planned, done, today) {
    var date = S().parse(k);
    var past = k < today;
    var lines = [];
    planned.forEach(function (e) {
      lines.push(h('div.wk-line.' + e.status,
        h('span.wk-dot'), h('span.wk-name', e.name),
        e.status !== 'planned' ? h('span.wk-st', STATUS[e.status]) : past ? h('span.wk-st', 'Not done yet') : null));
    });
    done.forEach(function (s) {
      if (planned.some(function (e) { return e.session && e.session.id === s.id; })) return;
      lines.push(h('div.wk-line.done', h('span.wk-dot'), h('span.wk-name', s.name), h('span.wk-st', U.duration(s.active_seconds))));
    });
    // A program workout done on another day than planned shows where it happened.
    var cls = 'a.item.tap.wkday' + (k === today ? '.today' : '') + (past ? '.past' : '') + (!lines.length ? '.restday' : '');
    return h(cls, { href: '#day/' + k, dataset: { day: k } },
      h('div.wk-date', h('span.wk-dow', S().NAMES[S().weekday(date)]), h('span.wk-n', String(date.getDate()))),
      h('div.body', lines.length ? lines : h('div.sub', 'Rest day')),
      h('span.chev', '›'));
  }

  KD.views.week = {
    render: function (main) {
      return Promise.all([KD.library.load(), KD.programs.active(), KD.workout.history(), KD.plans.list()]).then(function (r) {
        var p = r[1], sessions = r[2], plans = r[3];
        return (p ? KD.programs.state(p) : Promise.resolve(null)).then(function (st) {
          return (st ? KD.programs.gaps(p, st) : Promise.resolve(null)).then(function (g) {
            var now = Date.now();
            var today = S().key(new Date(now));
            var mon = S().monday(now);
            var sun = S().addDays(mon, 6);
            var fmt = function (k) { return S().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
            main.appendChild(h('header.page', h('h1', 'This week'), h('p.sub', fmt(mon) + ' to ' + fmt(sun))));

            var cal = p && st ? KD.programs.calendar(p, st) : {};
            if (p && st) {
              var ph = p.data.phase, pos = st.position;
              var doneN = ph.days.filter(function (d, i) { return pos.done[pos.week + '/' + i]; }).length;
              main.appendChild(h('a.card.tap.weekprog#week-program', { href: '#program' },
                h('div.row', h('div.grow',
                  h('div.label', p.name + ' · ' + ph.name),
                  h('div.title', pos.complete ? 'Phase complete: see how it went' : 'Week ' + (pos.week + 1) + ' of ' + ph.weeks.length + ': ' + ph.weeks[pos.week].label),
                  h('div.sub', pos.complete ? 'Build your next phase' : doneN + ' of ' + ph.days.length + ' workouts done · ' + S().label(st.schedule))),
                  h('span.chev', '›'))));
              var rem = KD.week.reminder(p, st, g, now);
              if (rem) main.appendChild(rem);
            }

            var byDay = {};
            sessions.forEach(function (s) { var k = KD.week.dayKey(new Date(s.started_at)); (byDay[k] = byDay[k] || []).push(s); });
            var days = [];
            for (var i = 0; i < 7; i++) {
              var k = S().addDays(mon, i);
              days.push(dayRow(k, cal[k] || [], (byDay[k] || []).slice().reverse(), today));
            }
            main.appendChild(h('div.list.weeklist#week-days', days));

            // Next week, from the plan (targets are set when it begins).
            if (p && st && !st.position.complete) {
              var ph2 = p.data.phase, pos2 = st.position;
              var nextMon = S().addDays(mon, 7);
              var w = null;
              Object.keys(ph2.anchors || {}).forEach(function (x) { if (ph2.anchors[x] === nextMon) w = Number(x); });
              if (w == null && ph2.anchors[pos2.week] === mon && pos2.week + 1 < ph2.weeks.length) w = pos2.week + 1;
              if (w == null && ph2.anchors[pos2.week] === nextMon) w = pos2.week;
              if (w != null) {
                main.appendChild(h('h3', 'Next week · ' + ph2.weeks[w].label));
                main.appendChild(h('div.list.nextweek', ph2.days.map(function (d, di) {
                  return h('a.item.tap', { href: KD.nav.href('overview', 'program:' + p.id + ':' + w + ':' + di) },
                    h('div.wk-date', h('span.wk-dow', S().NAMES[st.schedule[di]]), h('span.wk-n', String(S().parse(S().addDays(nextMon, st.schedule[di])).getDate()))),
                    h('div.body', h('div.title', d.name), h('div.sub', d.focus)),
                    h('span.chev', '›'));
                })));
                main.appendChild(h('p.hint', 'Next week\'s weights are set when it begins, from what you log this week.'));
              }
            }

            main.appendChild(h('section.actions.weekactions',
              h('a.btn.wide#week-plan', { href: '#plan/new' }, '+ Plan a workout'),
              p ? null : h('a.btn.primary.wide#week-getplan', { href: '#setup' }, 'Get a program made for you'),
              plans.length ? h('a.btn.wide', { href: '#today' }, 'Your saved plans (' + plans.length + ')') : null));
          });
        });
      });
    }
  };
})();
