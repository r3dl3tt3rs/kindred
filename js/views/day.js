/* One calendar day: the program workout planned for it and what was done.
 *   #day/<YYYY-MM-DD>
 * Opened from a day in the week strips (Today and Progress). */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var S = function () { return KD.schedule; };

  var STATUS = {
    done: 'Done', missed: 'Missed: the week ended first', skipped: 'Skipped', planned: 'Planned'
  };

  function relative(k) {
    var today = S().key(new Date());
    if (k === today) return 'Today';
    if (k === S().addDays(today, 1)) return 'Tomorrow';
    if (k === S().addDays(today, -1)) return 'Yesterday';
    return null;
  }

  /* "Sunday, December 13" (or "today") */
  function by(k) {
    return k === S().key(new Date()) ? 'the end of today' : S().parse(k).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  }

  function targetLine(it) {
    var u = KD.prefs.get('units');
    var work = it.duration_s ? KD.timer.span(it.duration_s) : it.reps_low && it.reps_high ? it.reps_low + ' to ' + it.reps_high + ' reps' : (it.reps || 0) + ' reps';
    return it.sets + ' x ' + work + (it.target_weight ? ' · ' + KD.units.format(it.target_weight, u) : '');
  }

  function plannedCard(p, entry, t, st, activeSession) {
    var status = entry.status;
    var cur = !st.position.complete && entry.week === st.position.week;
    var card = h('section.card.dayplan.' + status,
      h('div.label', 'Week ' + (entry.week + 1) + ' · ' + p.data.phase.weeks[entry.week].label),
      h('div.title', entry.name),
      h('div.sub', entry.focus),
      h('div.status.' + status + (entry.when ? '.' + entry.when : '') + (entry.madeUp ? '.madeup' : '') + (entry.makeup ? '.makeup' : ''), entry.session
        ? (entry.when || entry.planned ? KD.programs.doneNote(entry) + ' (' + U.date(entry.session.started_at) + ')' : 'Done ' + U.date(entry.session.started_at))
        : entry.makeup ? 'Making up ' + S().LONG[S().weekday(S().parse(entry.from))] + '\u2019s missed workout'
        : STATUS[status]));
    // A missed workout can still be done for a while; it counts for its own day.
    var makeUp = !entry.session && (status === 'missed' || entry.makeup) && KD.programs.canMakeUp(p, st, entry.week, entry.day);
    var placed = (p.data.phase.makeups || {})[entry.week + '/' + entry.day];
    if (makeUp) {
      card.appendChild(h('p.small.makeup-note', (entry.makeup ? 'You can make it up until ' : placed ? 'Planned for ' + S().LONG[S().weekday(S().parse(placed))] + '. You can make it up until ' : 'You can still make it up, until ')
        + by(entry.makeUpBy)
        + '. It counts for Week ' + (entry.week + 1) + ', with this workout\u2019s targets.'));
    }
    var editable = !entry.session && (status === 'planned' && entry.week >= st.position.week || makeUp);
    if (t && editable) {
      // Change this workout before (or while) doing it: add, drag, take out.
      card.appendChild(KD.dayPlan.list(p, entry.week, entry.day, t.items, function (it) {
        return h('div.grow', h('a', { href: KD.nav.href('library', it.exercise_key) }, it.name),
          h('div.small', targetLine(it), ' ', KD.week.change(it), KD.dayPlan.addedTag(it)));
      }, function () { KD.nav.refresh(); }));
      card.appendChild(h('div.row.dayedit-actions',
        h('a.btn.day-add', { href: KD.dayPlan.addHref(p, entry.week, entry.day) }, '+ Add exercise'),
        t.items.length > 1 ? h('span.small.muted', 'Drag the handle to reorder') : null));
    } else if (t) {
      card.appendChild(h('ol.dayitems', t.items.map(function (it) {
        return h('li' + (it.role === 'main' ? '.main' : ''),
          h('div.grow', h('a', { href: KD.nav.href('library', it.exercise_key) }, it.name),
            h('div.small', targetLine(it), ' ', KD.week.change(it))));
      })));
    }
    if (entry.session) {
      card.appendChild(h('a.btn.wide', { href: KD.nav.href('history', entry.session.id) }, 'See what you did'));
    }
    if (!entry.session && (status === 'planned' && cur || makeUp)) {
      card.appendChild(activeSession ? h('a.btn.primary.wide', { href: '#workout' }, 'Resume ' + activeSession.name)
        : h('a.btn.primary.wide' + (makeUp ? '.day-makeup' : '.day-start'), { href: KD.nav.href('overview', 'program:' + p.id + ':' + entry.week + ':' + entry.day) },
          makeUp ? 'Make it up' : 'Look over and start'));
    }
    // Putting a missed workout on a day this week: the same as dragging it in on Schedule.
    if (makeUp) {
      card.appendChild(h('button.btn.wide.makeup-day', { type: 'button', onclick: function () {
        KD.planMakeUp(p, entry.week, entry.day, placed || null, function (k) { KD.nav.go('day', k, null, true); });
      } }, placed ? 'Move to another day' : 'Pick a day this week'));
      return card;
    }
    // Moving by hand: the same as dragging it on Schedule (also from a day gone by).
    var when = KD.schedule.dateOf(p.data.phase, st.schedule, entry.week, entry.day);
    if (!entry.session && status === 'planned' && !st.position.complete && entry.week >= st.position.week && when) {
      card.appendChild(h('button.btn.wide.move-day', { type: 'button', onclick: function () {
        KD.moveWorkout(p, entry.week, entry.day, when, function () {
          KD.nav.go('day', KD.schedule.dateOf(p.data.phase, KD.programs.schedule(p), entry.week, entry.day), null, true);
        });
      } }, 'Move to another day'));
    }
    return card;
  }

  KD.views.day = {
    render: function (main, route) {
      var k = /^\d{4}-\d{2}-\d{2}$/.test(route.arg || '') ? route.arg : S().key(new Date());
      var date = S().parse(k);
      return Promise.all([KD.library.load(), KD.programs.active(), KD.workout.history(), KD.workout.loadActive()]).then(function (r) {
        var p = r[1], sessions = r[2], activeSession = r[3];
        var rel = relative(k);
        main.appendChild(h('header.page', h('a.back', { href: '#week' }, 'Schedule'),
          h('div.label', rel || S().LONG[S().weekday(date)]),
          h('h1#day-title', date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))));

        var done = sessions.filter(function (s) { return KD.week.dayKey(new Date(s.started_at)) === k; });
        return (p ? KD.programs.state(p) : Promise.resolve(null)).then(function (st) {
          var planned = p && st ? (KD.programs.calendar(p, st)[k] || []).concat(KD.programs.makeUpDays(p, st)[k] || []) : [];
          return Promise.all(planned.map(function (e) { return KD.programs.workout(p, e.week, e.day); })).then(function (ts) {
            if (planned.length) {
              main.appendChild(h('h3', 'Planned'));
              planned.forEach(function (e, i) { main.appendChild(plannedCard(p, e, ts[i], st, activeSession)); });
            }
            var extra = done.filter(function (s) { return !planned.some(function (e) { return e.session && e.session.id === s.id; }); });
            if (extra.length) {
              main.appendChild(h('h3', planned.length ? 'Also done' : 'Done'));
              main.appendChild(h('div.list', extra.map(function (s) {
                var note = p && st ? KD.programs.countsFor(p, st, s) : null;
                return h('a.item.tap', { href: KD.nav.href('history', s.id) },
                  h('div.body', h('div.title', s.name),
                    h('div.sub', (note ? note + ' · ' : '') + U.time(s.started_at) + ' · ' + U.duration(s.active_seconds) + ' · ' + s.items.length + ' exercise' + (s.items.length === 1 ? '' : 's'))),
                  h('span.chev', '›'));
              })));
            }
            if (!planned.length && !extra.length) {
              main.appendChild(h('div.empty.small#rest-day',
                h('p', p ? 'Rest day. Nothing is planned.' : 'Nothing logged on this day.'),
                p ? h('a.btn', { href: '#program' }, 'See your program') : h('a.btn', { href: '#setup' }, 'Get a plan')));
            }
            if (p && st) {
              main.appendChild(h('p.hint', 'Your training days: ' + S().label(st.schedule) + '. ',
                h('a.link', { href: '#program' }, 'Change them')));
            }
          });
        });
      });
    }
  };
})();
