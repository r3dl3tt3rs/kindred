/* Workout statistics (beta).
 *   #stats
 * Your numbers over time: a stats card (what friends will see later), the
 * last 30 days, consistency, strength trends, records and muscle balance.
 * Numbers come from KD.insights; nothing here is shared yet. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var NS = 'http://www.w3.org/2000/svg';

  function units() { return KD.prefs.get('units'); }
  function fmtKg(kg) { return KD.units.format(kg, units()); }
  function svg(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  function delta(cur, prev, fmt) {
    if (!prev && !cur) return null;
    var d = cur - prev;
    var txt = (d > 0 ? '+' : d < 0 ? '−' : '') + (fmt ? fmt(Math.abs(d)) : Math.abs(d));
    return h('span.delta' + (d > 0 ? '.up' : d < 0 ? '.down' : ''), txt + ' vs the 30 days before');
  }
  function stat(label, value, note) {
    return h('div.stat', h('div.v', String(value)), h('div.k', label), note || null);
  }
  function short(k) { return KD.schedule.parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }

  /* Single-series columns, one per week; tap or hover a column for its value. */
  function columns(weeks, value, label, id) {
    var max = Math.max.apply(null, weeks.map(value)) || 1;
    var readout = h('div.chart-readout', { 'aria-live': 'polite' }, ' ');
    var thisWeek = weeks.length - 1;
    var bars = weeks.map(function (w, i) {
      var v = value(w);
      var pct = Math.max(v ? 4 : 0, Math.round(100 * v / max));
      var text = (i === thisWeek ? 'This week' : 'Week of ' + short(w.monday)) + ': ' + label(v);
      var col = h('button.col' + (i === thisWeek ? '.now' : ''), { type: 'button', 'aria-label': text, title: text,
        onclick: function () { readout.textContent = text; },
        onmouseenter: function () { readout.textContent = text; } },
        h('span.colbar', { style: { height: pct + '%' } }));
      return col;
    });
    var last = weeks[thisWeek];
    readout.textContent = 'This week: ' + label(value(last));
    return h('div.chart#' + id,
      h('div.cols', bars),
      h('div.colaxis', h('span', short(weeks[0].monday)), h('span', 'This week')),
      readout);
  }

  /* A line of estimated max over time for one lift. */
  function sparkline(points) {
    var W = 120, H = 36, P = 3;
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, class: 'spark', 'aria-hidden': 'true' });
    if (points.length < 2) {
      s.appendChild(svg('circle', { cx: W / 2, cy: H / 2, r: 4, class: 'spark-dot' }));
      return s;
    }
    var vals = points.map(function (p) { return p.e1rm; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var span = hi - lo || 1;
    var xy = points.map(function (p, i) {
      return [P + (W - 2 * P) * i / (points.length - 1), H - P - (H - 2 * P) * (p.e1rm - lo) / span];
    });
    s.appendChild(svg('polyline', { points: xy.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '), class: 'spark-line' }));
    var end = xy[xy.length - 1];
    s.appendChild(svg('circle', { cx: end[0], cy: end[1], r: 4, class: 'spark-dot' }));
    return s;
  }

  function statsCard(st, name) {
    var c = KD.insights.card(st);
    return h('section.card.statcard#stat-card',
      h('div.row', h('div', h('div.label', 'Your stats card'), h('div.sc-name', name)), h('span.badge.best', 'Beta')),
      h('div.sc-big',
        h('div', h('div.v', String(c.workouts)), h('div.k', 'workouts')),
        h('div', h('div.v', String(c.streak)), h('div.k', 'week streak')),
        h('div', h('div.v', String(c.perWeek)), h('div.k', 'a week'))),
      c.top.length ? h('div.sc-lifts', c.top.map(function (t) {
        return h('div.sc-lift', h('span', t.name), h('strong', fmtKg(t.weight) + ' x ' + t.reps));
      })) : null,
      h('p.small', 'When friends join, they will see a card like this on your profile. Nothing is shared yet.'));
  }

  KD.views.stats = {
    render: function (main) {
      return Promise.all([KD.library.load(), KD.workout.history(), KD.db.all('session_sets')]).then(function (r) {
        var sessions = r[1], sets = r[2];
        var u = units();
        main.appendChild(h('header.page', h('a.back', { href: '#history' }, 'Progress'),
          h('div.label', 'Beta'), h('h1#stats-title', 'Your stats')));
        if (!sessions.length) {
          main.appendChild(h('div.empty#stats-empty', h('p', 'Finish a workout and your stats start here: streaks, records, strength trends and more.'),
            h('a.btn.primary', { href: '#week' }, 'See this week')));
          return;
        }
        var st = KD.insights.compute(sessions, sets, KD.library.get, Date.now());
        var prof = KD.cloud && KD.cloud.state && KD.cloud.state.profile;
        main.appendChild(statsCard(st, (prof && prof.display_name) || 'You'));

        // Last 30 days.
        var m = st.month, pm = st.prevMonth;
        main.appendChild(h('section.card#stats-month',
          h('h3.first', 'Last 30 days'),
          h('div.summary.two',
            stat('Workouts', m.workouts, delta(m.workouts, pm.workouts)),
            stat('Active days', m.days, delta(m.days, pm.days)),
            stat('Time', U.duration(m.seconds), delta(Math.round(m.seconds / 60), Math.round(pm.seconds / 60), function (x) { return x + ' min'; })),
            stat('Volume', KD.units.formatVolume(m.volume, u), delta(m.volume, pm.volume, function (x) { return KD.units.formatVolume(x, u); })))));

        // Consistency.
        var DAYS = KD.schedule.LONG;
        main.appendChild(h('section.card#stats-consistency',
          h('h3.first', 'Workouts per week'),
          columns(st.weeks, function (w) { return w.workouts; }, function (v) { return v + ' workout' + (v === 1 ? '' : 's'); }, 'chart-weeks'),
          h('div.facts',
            h('div', h('strong', String(st.streak.current)), ' week streak'),
            h('div', h('strong', String(st.streak.best)), ' best streak'),
            h('div', h('strong', String(st.perWeek)), ' a week (last 7 weeks)'),
            st.favoriteDay != null ? h('div', 'Usually on ', h('strong', DAYS[st.favoriteDay])) : null,
            h('div', h('strong', U.duration(st.avgSeconds)), ' per workout'))));

        if (st.weeks.some(function (w) { return w.volume > 0; })) {
          main.appendChild(h('section.card#stats-volume',
            h('h3.first', 'Weekly volume'),
            h('p.small', 'Weight x reps over every set.'),
            columns(st.weeks, function (w) { return w.volume; }, function (v) { return KD.units.formatVolume(v, u); }, 'chart-volume')));
        }

        // Strength.
        if (st.lifts.length) {
          main.appendChild(h('section.card#stats-strength',
            h('h3.first', 'Strength'),
            h('p.small', 'Estimated one-rep max from your best set each workout.'),
            h('div.lifts', st.lifts.map(function (l) {
              var lastP = l.points[l.points.length - 1];
              var pct = Math.round(l.change * 100);
              return h('div.lift',
                h('div.grow', h('div.title', l.name),
                  h('div.sub', 'about ' + fmtKg(lastP.e1rm) + ' max' + (l.points.length > 1 ? ' · ' + l.points.length + ' workouts' : ''))),
                sparkline(l.points),
                h('span.pct' + (pct > 0 ? '.up' : pct < 0 ? '.down' : ''), (pct > 0 ? '+' : '') + pct + '%'));
            }))));
        }

        // Records.
        if (st.recent.length) {
          main.appendChild(h('section.card.highlights#stats-recent',
            h('h3.first', 'New bests this month'),
            st.recent.map(function (x) {
              return h('div.hl', h('span.badge.best', 'New best'), h('span', x.name + ': ' + fmtKg(x.value) + ' (was ' + fmtKg(x.prev) + ')'));
            })));
        }
        if (st.records.length) {
          main.appendChild(h('section.card#stats-records',
            h('h3.first', 'Personal records'),
            h('div.list.plainlist', st.records.slice(0, 10).map(function (x) {
              return h('a.item.tap', { href: KD.nav.href('library', x.key) },
                h('div.body', h('div.title', x.name), h('div.sub', 'Best set ' + fmtKg(x.weight) + ' x ' + x.reps + ' · ' + U.date(x.at))),
                h('span.mins', '~' + fmtKg(x.e1rm)));
            }))));
        }

        // Muscle balance.
        if (st.muscles.length) {
          var top = st.muscles[0].sets;
          main.appendChild(h('section.card#stats-muscles',
            h('h3.first', 'Muscle balance, last 30 days'),
            h('div.hbars', st.muscles.map(function (g) {
              return h('div.hbar', h('span.hl', g.label),
                h('span.ht', h('span.hf', { style: { width: Math.max(3, Math.round(100 * g.sets / top)) + '%' } })),
                h('span.hv', g.sets + ' sets'));
            })),
            h('p.small', 'Sets by each exercise\'s main muscle.')));
        }

        main.appendChild(h('section.card#stats-alltime',
          h('h3.first', 'All time'),
          h('div.summary.two',
            stat('Workouts', st.totals.workouts),
            stat('Time', U.duration(st.totals.seconds)),
            stat('Sets', st.totals.sets),
            stat('Reps', st.totals.reps))));
      });
    }
  };
})();
