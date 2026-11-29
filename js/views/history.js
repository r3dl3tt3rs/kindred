/* History: past workouts, weekly totals, one workout in detail.
 *   #history            list
 *   #history/<id>       one session */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;

  function renderList(main) {
    return KD.workout.history().then(function (list) {
      main.appendChild(h('header.page', h('h1', 'History')));
      if (!list.length) {
        main.appendChild(h('div.empty', h('p', 'No workouts yet. Finished workouts show up here.'), h('a.btn.primary', { href: '#today' }, 'Start one')));
        return;
      }
      var weeks = {};
      list.forEach(function (s) {
        var k = KD.stats.weekKey(s.started_at);
        var w = weeks[k] = weeks[k] || { key: k, sessions: [], seconds: 0 };
        w.sessions.push(s);
        w.seconds += s.active_seconds || 0;
      });
      Object.keys(weeks).sort().reverse().forEach(function (k) {
        var w = weeks[k];
        var label = k === KD.stats.weekKey(U.nowIso()) ? 'This week' : 'Week of ' + new Date(k + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        main.appendChild(h('section',
          h('div.row.weekhead', h('h3', label), h('span.sub', w.sessions.length + ' workout' + (w.sessions.length === 1 ? '' : 's') + ' · ' + U.duration(w.seconds))),
          w.sessions.map(function (s) {
            return h('a.card.tap', { href: KD.nav.href('history', s.id) },
              h('div.title', s.name),
              h('div.sub', U.date(s.started_at) + ' · ' + U.duration(s.active_seconds) + ' · ' + s.items.length + ' exercise' + (s.items.length === 1 ? '' : 's') + (s.effort ? ' · effort ' + s.effort : '')));
          })));
      });
    });
  }

  function renderOne(main, id) {
    return Promise.all([KD.db.get('sessions', id), KD.workout.sets(id)]).then(function (r) {
      var s = r[0], sets = r[1];
      if (!s) {
        main.appendChild(h('div.empty', h('p', 'That workout is not on this device.'), h('a.btn', { href: '#history' }, 'Back to history')));
        return;
      }
      var u = KD.prefs.get('units');
      var sum = KD.stats.summary(s, sets);
      main.appendChild(h('header.page',
        h('a.back', { href: '#history' }, 'History'),
        h('h1', s.name),
        h('p.sub', U.date(s.started_at) + ', ' + U.time(s.started_at) + (s.ended_at ? ' to ' + U.time(s.ended_at) : ''))));
      main.appendChild(h('section.summary',
        stat('Time', U.clock(sum.activeSeconds)),
        stat('Sets', sum.sets),
        stat('Volume', KD.units.formatVolume(sum.volume, u)),
        stat('Effort', s.effort || '-')));
      if (s.paused_seconds) main.appendChild(h('p.sub', 'Paused for ' + U.duration(s.paused_seconds)));
      var groups = {};
      sets.forEach(function (x) { (groups[x.item_id] = groups[x.item_id] || []).push(x); });
      main.appendChild(h('section', s.items.map(function (it) {
        var g = groups[it.id] || [];
        return h('div.card',
          h('div.title', h('a', { href: KD.nav.href('library', it.exercise_key) }, it.name)),
          g.length ? h('ol.sets', g.map(function (x, i) {
            return h('li', h('span.setno', 'Set ' + (i + 1)),
              h('span.what', x.duration_s ? x.duration_s + ' s' : (x.reps || 0) + ' reps' + (x.weight ? ' @ ' + KD.units.format(x.weight, u) : '')));
          })) : h('div.sub', 'Skipped'));
      })));
      if (s.notes) main.appendChild(h('section', h('h3', 'Notes'), h('p.notes', s.notes)));

      var armed = false;
      var del = h('button.btn.danger.wide', {
        onclick: function () {
          if (!armed) { armed = true; del.textContent = 'Tap again to delete'; return; }
          KD.workout.deleteSession(s.id).then(function () { KD.toast('Workout deleted'); KD.nav.go('history', null, null, true); });
        }
      }, 'Delete workout');
      main.appendChild(h('section', del));
    });
  }

  function stat(label, value) { return h('div.stat', h('div.v', String(value)), h('div.k', label)); }

  KD.views.history = {
    render: function (main, route) { return route.arg ? renderOne(main, route.arg) : renderList(main); }
  };
})();
