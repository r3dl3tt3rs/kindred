/* Progress (under the Dashboard): weekly consistency, totals and past workouts.
 *   #history               progress overview and workout list
 *   #history/<id>          one workout
 *   #history/<id>?done=1   the summary right after finishing */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var DAY = 86400000;

  function stat(label, value, note) {
    return h('div.stat', h('div.v', String(value)), h('div.k', label), note ? h('div.note', note) : null);
  }

  function windowStats(sessions, from, to) {
    var inWin = sessions.filter(function (s) { var t = Date.parse(s.started_at); return t >= from && t < to; });
    return {
      workouts: inWin.length,
      days: Object.keys(KD.week.activeDays(inWin)).length,
      seconds: inWin.reduce(function (t, s) { return t + (s.active_seconds || 0); }, 0)
    };
  }

  function renderProgress(main) {
    return Promise.all([KD.workout.history(), KD.db.all('session_sets'), KD.programs.active()]).then(function (r) {
      return (r[2] ? KD.programs.state(r[2]) : Promise.resolve(null)).then(function (st) { r.push(st); return r; });
    }).then(function (r) {
      var list = r[0];
      var cal = r[2] && r[3] ? KD.programs.calendar(r[2], r[3]) : {};
      var marks = KD.programs.marks(cal);
      var lastMon = KD.schedule.addDays(KD.schedule.monday(Date.now()), -7), thisMon = KD.schedule.monday(Date.now());
      var doneIds = {};
      list.forEach(function (s) { doneIds[s.id] = true; });
      var allSets = r[1].filter(function (x) { return doneIds[x.session_id]; });
      var u = KD.prefs.get('units');
      var active = KD.week.activeDays(list);

      main.appendChild(h('header.page', h('a.back', { href: '#dashboard' }, 'Dashboard'), h('h1', 'Progress'), h('p.sub', 'Your calendar and every workout you have logged.')));
      main.appendChild(h('section.card',
        h('h3.first', 'Workout consistency'),
        KD.week.strip({ label: 'Last week', monday: KD.week.monday(new Date(), -1), active: active, planned: marks, tally: KD.programs.tally(cal, lastMon) }),
        KD.week.strip({ label: 'This week', monday: KD.week.monday(new Date()), active: active, planned: marks, tally: KD.programs.tally(cal, thisMon) }),
        h('p.hint.legend', r[2] ? 'Tap a day to see its workout. Ringed days have a program workout planned.' : 'Tap a day to see what you did.')));

      var now = Date.now();
      var cur = windowStats(list, now - 30 * DAY, now + DAY);
      var prev = windowStats(list, now - 60 * DAY, now - 30 * DAY);
      var diff = cur.days - prev.days;
      main.appendChild(h('section.card',
        h('h3.first', 'Past 30 days'),
        h('div.bignum', h('span.v', String(cur.days)), h('span.k', 'active day' + (cur.days === 1 ? '' : 's')),
          prev.days || cur.days ? h('span.delta' + (diff >= 0 ? '.up' : '.down'), (diff >= 0 ? '+' : '') + diff + ' vs the 30 days before') : null),
        h('div.summary.three',
          stat('Workouts', cur.workouts),
          stat('Time', U.duration(cur.seconds)),
          stat('Volume', KD.units.formatVolume(KD.stats.volume(allSets.filter(function (x) { return Date.parse(x.done_at) >= now - 30 * DAY; })), u)))));

      if (list.length) {
        var first = list[list.length - 1];
        main.appendChild(h('section.card',
          h('h3.first', 'Since ' + new Date(first.started_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })),
          h('div.summary.three',
            stat('Workouts', list.length),
            stat('Time', U.duration(list.reduce(function (t, s) { return t + (s.active_seconds || 0); }, 0))),
            stat('Sets', allSets.length))));
      }

      main.appendChild(h('h3', 'Workouts'));
      if (!list.length) {
        main.appendChild(h('div.empty.small', h('p', 'No workouts yet. Finished workouts show up here.'), h('a.btn.primary', { href: '#today' }, 'Pick a workout')));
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
          h('div.row.weekhead', h('span.wlabel', label), h('span.sub', w.sessions.length + ' workout' + (w.sessions.length === 1 ? '' : 's') + ' · ' + U.duration(w.seconds))),
          w.sessions.map(function (s) {
            return KD.gestures.longPress(h('a.card.tap', { href: KD.nav.href('history', s.id) },
              h('div.title', s.name),
              h('div.sub', U.date(s.started_at) + ' · ' + U.duration(s.active_seconds) + ' · ' + s.items.length + ' exercise' + (s.items.length === 1 ? '' : 's') + (s.effort ? ' · effort ' + s.effort : ''))),
            function () {
              KD.sheet({ title: s.name, sub: U.date(s.started_at), actions: [
                { id: 'open', label: 'Open', fn: function () { KD.nav.go('history', s.id); } },
                { id: 'repeat', label: 'Do it again', fn: function () { KD.nav.go('overview', 'session:' + s.id); } },
                { id: 'delete', label: 'Delete workout', danger: true, fn: function () {
                  KD.confirm('Delete "' + s.name + '"?', 'Delete workout', function () {
                    KD.workout.deleteSession(s.id).then(function () { KD.toast('Workout deleted'); KD.nav.refresh(); });
                  });
                } }
              ] });
            });
          })));
      });
    });
  }

  /* New bests: heaviest weight per exercise beyond anything logged before. */
  function highlights(s, sets, allSets) {
    var before = {};
    allSets.forEach(function (x) {
      if (x.session_id === s.id || x.done_at >= s.started_at) return;
      var b = before[x.exercise_key] = before[x.exercise_key] || { any: true, weight: 0 };
      if (x.weight > b.weight) b.weight = x.weight;
    });
    var best = {};
    sets.forEach(function (x) {
      var b = best[x.exercise_key] = best[x.exercise_key] || { name: x.exercise_name, weight: 0 };
      if (x.weight > b.weight) b.weight = x.weight;
    });
    var out = [];
    Object.keys(best).forEach(function (k) {
      var b = best[k], p = before[k];
      if (!p) out.push({ kind: 'first', name: b.name });
      else if (b.weight && b.weight > p.weight) out.push({ kind: 'best', name: b.name, weight: b.weight, prev: p.weight });
    });
    return out;
  }

  /* On the timeline or not: one switch, and a link to the post. */
  function shareRow(s, post) {
    var on = !!post && post.visibility === 'members';
    var box = h('div.card.sharebox#history-share');
    var input = h('input.switch#history-share-switch', { type: 'checkbox', checked: on, name: 'history-share', onchange: function () {
      KD.social.setVisibility(s.id, input.checked ? 'members' : 'private').then(function (p) {
        KD.toast(input.checked ? 'Shared with friends' : 'Only you can see this workout');
        KD.sync.run({ pull: false });
        box.replaceWith(shareRow(s, p));
      });
    } });
    box.appendChild(h('label.switchrow', h('span.sw-text', h('span.sw-title', 'Shared with friends'),
      h('span.sw-sub', on ? 'On the Friends timeline. Notes and effort stay private.' : 'Only you can see this workout.')), input));
    if (on) box.appendChild(h('a.link#open-post', { href: KD.nav.href('post', s.id) }, 'See the post, cheers and comments'));
    return box;
  }

  function renderOne(main, id, justDone) {
    // A shared workout's post follows edits to its sets (no write when unchanged).
    return KD.social.refresh(id).catch(function () {}).then(function () {
      return Promise.all([KD.db.get('sessions', id), KD.workout.sets(id), KD.db.all('session_sets'), KD.workout.history(), KD.plans.list(), null, KD.social.postFor(id)]);
    }).then(function (r) {
      // Goals this workout hit: celebrated right under the header.
      return (justDone && r[0] ? KD.goals.hitSince(r[0].started_at) : Promise.resolve([])).then(function (hits) { r[5] = hits; return r; });
    }).then(function (r) {
      var s = r[0], sets = r[1];
      if (!s) {
        main.appendChild(h('div.empty', h('p', 'That workout is not on this device.'), h('a.btn', { href: '#history' }, 'Back to progress')));
        return;
      }
      var u = KD.prefs.get('units');
      var sum = KD.stats.summary(s, sets);

      if (justDone) {
        var thisWeek = r[3].filter(function (x) { return KD.stats.weekKey(x.started_at) === KD.stats.weekKey(U.nowIso()); }).length;
        main.appendChild(h('header.page.done',
          h('div.label', 'Workout complete'),
          h('h1', s.name),
          h('p.sub', 'Nice work. That is ' + thisWeek + ' workout' + (thisWeek === 1 ? '' : 's') + ' this week.')));
        r[5].forEach(function (g) { main.appendChild(KD.goalsUI.hitCard(g)); });
        if (r[5].length) KD.haptic('success');
      } else {
        main.appendChild(h('header.page',
          h('a.back', { href: '#history' }, 'Progress'),
          h('h1', s.name),
          h('p.sub', U.date(s.started_at) + ', ' + U.time(s.started_at) + (s.ended_at ? ' to ' + U.time(s.ended_at) : ''))));
      }

      main.appendChild(h('section.summary',
        stat('Time', U.clock(sum.activeSeconds)),
        stat('Sets', sum.sets),
        stat('Volume', KD.units.formatVolume(sum.volume, u)),
        stat('Effort', s.effort || '-')));
      if (s.paused_seconds >= 60) main.appendChild(h('p.sub', 'Paused for ' + U.duration(s.paused_seconds)));
      if (KD.cloud.isMember()) main.appendChild(shareRow(s, r[6]));
      if (sets.length) {
        main.appendChild(h('a.card.tap.vizcard#open-viz', { href: KD.nav.href('viz', s.id) },
          h('div.row', h('div.grow', h('div.label', 'Your workout, visualized'), h('div.title', 'See every set on a timeline')), h('span.chev', '\u203a')),
          KD.viz.preview(s, sets)));
      }

      var hl = highlights(s, sets, r[2]);
      if (hl.length) {
        main.appendChild(h('section.card.highlights', h('h3.first', 'Highlights'),
          hl.slice(0, 6).map(function (x) {
            return h('div.hl', h('span.badge' + (x.kind === 'best' ? '.best' : ''), x.kind === 'best' ? 'New best' : 'First time'),
              h('span', x.name + (x.kind === 'best' ? ': ' + KD.units.format(x.weight, u) + (x.prev ? ' (was ' + KD.units.format(x.prev, u) + ')' : '') : '')));
          })));
      }

      if (justDone) {
        main.appendChild(h('div.card.weekcard',
          KD.week.strip({ label: 'This week', monday: KD.week.monday(new Date()), active: KD.week.activeDays(r[3]) })));
      }

      var groups = {};
      sets.forEach(function (x) { (groups[x.item_id] = groups[x.item_id] || []).push(x); });
      main.appendChild(h('h3', 'Exercises'));
      main.appendChild(h('section', s.items.map(function (it) {
        var g = groups[it.id] || [];
        return h('div.card',
          h('div.row', h('div.title', h('a', { href: KD.nav.href('library', it.exercise_key) }, it.name)),
            g.length ? h('span.sub', KD.units.formatVolume(KD.stats.volume(g), u)) : null),
          it.target_weight || it.reps_low ? h('div.small.target', 'Suggested ' + it.sets + ' x '
            + (it.duration_s ? KD.timer.span(it.duration_s) : it.reps_low && it.reps_high ? it.reps_low + ' to ' + it.reps_high : it.reps)
            + (it.target_weight ? ' @ ' + KD.units.format(it.target_weight, u) : '')) : null,
          g.length ? h('ol.sets', g.map(function (x, i) {
            var off = it.target_weight && x.weight && Math.abs(x.weight - it.target_weight) > 0.01;
            return h('li', h('span.setno', 'Set ' + (i + 1)),
              h('span.what', x.duration_s ? KD.timer.span(x.duration_s) : (x.reps || 0) + ' reps' + (x.weight ? ' @ ' + KD.units.format(x.weight, u) : '')),
              off ? h('span.rated', 'your call') : null);
          })) : h('div.sub', 'Skipped'));
      })));
      if (s.notes) main.appendChild(h('section', h('h3', 'Notes'), h('p.notes', s.notes)));

      var savedPlan = r[4].some(function (p) { return p.id === s.template_id; });
      var actions = h('section.actions');
      if (!savedPlan && s.items.length) {
        actions.appendChild(h('button.btn.wide#save-as-plan', {
          onclick: function () {
            KD.plans.copy({ name: s.name, items: s.items }).then(function (t) { KD.toast('Saved to your plans'); KD.nav.go('overview', t.id); });
          }
        }, 'Save as a plan'));
      }
      if (justDone) actions.appendChild(h('a.btn.primary.wide#summary-done', { href: '#today' }, 'Done'));
      var armed = false;
      var del = h('button.btn.danger.wide', {
        onclick: function () {
          if (!armed) { armed = true; del.textContent = 'Tap again to delete'; return; }
          KD.workout.deleteSession(s.id).then(function () { KD.toast('Workout deleted'); KD.nav.go('history', null, null, true); });
        }
      }, 'Delete workout');
      if (!justDone) actions.appendChild(del);
      main.appendChild(actions);
    });
  }

  KD.views.history = {
    render: function (main, route) { return route.arg ? renderOne(main, route.arg, !!route.query.done) : renderProgress(main); }
  };
})();
