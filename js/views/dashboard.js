/* Dashboard: your training, summed up and drawn.
 *   #dashboard?range=1m|3m|1y|all
 * Top to bottom: your open goals (#goals), your latest workout visualized (#viz, every exercise),
 * headline numbers, core lift progress over a range, strength for your size,
 * the statistics sections (js/views/stats.js) and a way into Progress
 * (#history). Lift stats cover only tracked lifts (KD.library.tracked: bench,
 * squat, deadlift and any you add with Choose lifts).
 * Everything is worked out on the device (KD.insights). */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var NS = 'http://www.w3.org/2000/svg';
  var DAY = 86400000;

  function units() { return KD.prefs.get('units'); }
  function svg(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  function pct(x) { return (x > 0 ? '+' : '') + (Math.abs(x) < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)) + '%'; }

  /* One lift's estimated max over the range: a line with a soft fill. */
  function liftChart(l) {
    var W = 300, H = 64, P = 4;
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'db-line', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    var pts = l.points;
    if (pts.length < 2) {
      s.appendChild(svg('circle', { cx: W / 2, cy: H / 2, r: 4, class: 'db-dot' }));
      return s;
    }
    var t0 = Date.parse(pts[0].at), t1 = Date.parse(pts[pts.length - 1].at) || t0 + 1;
    var vals = pts.map(function (p) { return p.e1rm; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var pad = (hi - lo) * 0.15 || hi * 0.05 || 1;
    lo -= pad; hi += pad;
    var xy = pts.map(function (p) {
      return [P + (W - 2 * P) * (Date.parse(p.at) - t0) / ((t1 - t0) || 1), H - P - (H - 2 * P) * (p.e1rm - lo) / (hi - lo)];
    });
    var line = xy.map(function (q, i) { return (i ? 'L' : 'M') + q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
    s.appendChild(svg('path', { d: line + ' L' + xy[xy.length - 1][0].toFixed(1) + ',' + H + ' L' + xy[0][0].toFixed(1) + ',' + H + ' Z', class: 'db-area' }));
    s.appendChild(svg('path', { d: line, class: 'db-stroke' }));
    var end = xy[xy.length - 1];
    s.appendChild(svg('circle', { cx: end[0], cy: end[1], r: 3.5, class: 'db-dot' }));
    return s;
  }

  /* Pick which lifts the Dashboard tracks: every weighted lift you have
   * logged, core lifts first. Saved at once; Done redraws. */
  function chooseLifts(sets) {
    var seen = {}, list = [];
    sets.forEach(function (x) {
      if (!x.weight || !x.reps || seen[x.exercise_key]) return;
      seen[x.exercise_key] = true;
      list.push({ key: x.exercise_key, name: x.exercise_name, core: KD.library.coreOf(x.exercise_key) });
    });
    list.sort(function (a, b) { return (b.core ? 1 : 0) - (a.core ? 1 : 0) || (a.name < b.name ? -1 : 1); });
    var body = list.length ? h('div.switches.liftpick#lift-pick', list.map(function (l) {
      return h('label.switchrow', { dataset: { key: l.key } },
        h('span.sw-text', h('span.sw-title', l.name), h('span.sw-sub', l.core ? 'Core lift: ' + l.core.label : 'Added by you')),
        h('input.switch', { type: 'checkbox', checked: KD.library.tracked(l.key), name: 'track-' + l.key,
          onchange: function (e) { KD.library.setTracked(l.key, e.target.checked); } }));
    })) : h('p.small', 'Log a weighted lift and it shows up here.');
    KD.sheet({ title: 'Choose lifts', sub: 'Bench press, squat and deadlift are tracked for you. Add any other lift you want to follow.',
      body: body, actions: [{ id: 'done', label: 'Done', fn: function () { KD.nav.refresh(); } }] });
  }

  function rangeOf(route) {
    var id = (route.query && route.query.range) || '3m';
    return KD.config.ranges.filter(function (r) { return r.id === id; })[0] || KD.config.ranges[1];
  }

  KD.views.dashboard = {
    render: function (main, route) {
      return Promise.all([KD.library.load(), KD.workout.history(), KD.db.all('session_sets'), KD.athlete.get(),
        KD.goals.refresh().then(KD.goals.list), KD.goals.context(), KD.programs.active()]).then(function (r) {
        // A program workout done early or late counts for its planned week.
        return (r[6] ? KD.programs.state(r[6]) : Promise.resolve(null)).then(function (pst) {
          r[7] = KD.programs.plannedDays(r[6], pst);
          return r;
        });
      }).then(function (r) {
        var sessions = r[1], sets = r[2], athlete = r[3] || {};
        var u = units();
        main.appendChild(h('header.page', h('h1#dashboard-title', 'Dashboard'),
          h('p.sub', 'Your training, summed up and drawn. Worked out on this phone.')));
        // Your goals at a glance.
        main.appendChild(KD.goalsUI.strip(r[4], r[5]));
        if (!sessions.length) {
          main.appendChild(h('div.empty#dashboard-empty',
            h('p', 'Finish a workout and this fills in: your workout visualized, lift progress, streaks, records and more.'),
            h('a.btn.primary', { href: '#today' }, 'Pick a workout')));
          return;
        }
        var now = Date.now();
        var all = KD.insights.compute(sessions, sets, KD.library.get, now, r[7]);
        var st = KD.insights.trackedOnly(all, KD.library.tracked);
        var setsOf = {};
        sets.forEach(function (x) { (setsOf[x.session_id] = setsOf[x.session_id] || []).push(x); });

        // Your latest workout, visualized.
        var withSets = sessions.filter(function (s) { return (setsOf[s.id] || []).length; });
        var latest = withSets[0];
        if (latest) {
          main.appendChild(h('a.card.tap.vizcard#viz-latest', { href: KD.nav.href('viz', latest.id) },
            h('div.row', h('div.grow', h('div.label', 'Your workout, visualized'), h('div.title', latest.name),
              h('div.sub', U.date(latest.started_at) + ' · ' + U.duration(latest.active_seconds) + ' · ' + setsOf[latest.id].length + ' sets')),
              h('span.chev', '›')),
            KD.viz.preview(latest, setsOf[latest.id]),
            h('div.vz-cta', 'See every set on a timeline')));
          if (withSets.length > 1) {
            main.appendChild(h('div.vizpick#viz-others', { dataset: { noswipe: '1' } }, withSets.slice(1, 8).map(function (s) {
              return h('a.vizchip', { href: KD.nav.href('viz', s.id) }, h('span.vc-name', s.name), h('span.vc-date', U.date(s.started_at)));
            })));
          }
        }

        // Headline numbers.
        var m = st.month, pm = st.prevMonth;
        function kpi(id, label, value, cur, prev, fmt) {
          var d = cur - prev;
          return h('div.kpi#' + id, h('div.k', label), h('div.v', value),
            prev || cur ? h('div.delta' + (d > 0 ? '.up' : d < 0 ? '.down' : ''), (d > 0 ? '+' : d < 0 ? '−' : '±') + (fmt ? fmt(Math.abs(d)) : Math.abs(d)) + ' vs prior 30 days') : null);
        }
        main.appendChild(h('section.kpis#dashboard-kpis',
          kpi('kpi-workouts', 'Workouts, 30 days', String(m.workouts), m.workouts, pm.workouts),
          kpi('kpi-volume', 'Volume, 30 days', KD.units.formatVolume(m.volume, u), m.volume, pm.volume, function (x) { return KD.units.formatVolume(x, u); }),
          h('div.kpi#kpi-streak', h('div.k', 'Week streak'), h('div.v', String(st.streak.current)), h('div.delta', 'Best ' + st.streak.best)),
          h('div.kpi#kpi-records', h('div.k', 'New bests, 30 days'), h('div.v', String(st.recent.length)), h('div.delta', st.records.length + ' lift' + (st.records.length === 1 ? '' : 's') + ' tracked'))));

        // Core lift progress over a range.
        var range = rangeOf(route);
        var tracked = sets.filter(function (x) { return KD.library.tracked(x.exercise_key); });
        var pr = KD.insights.progress(sessions, tracked, range.days, now);
        var lifts = h('div.db-lifts');
        pr.lifts.forEach(function (l) {
          var c = l.change;
          var core = KD.library.coreOf(l.key);
          lifts.appendChild(h('div.db-lift', { dataset: { key: l.key } },
            h('div.db-lhead', h('span.db-lname', l.name),
              c != null ? h('span.pct' + (c > 0.0005 ? '.up' : c < -0.0005 ? '.down' : ''), pct(c)) : h('span.pct', 'New')),
            liftChart(l),
            h('div.db-lfoot',
              h('span', l.sessions > 1 ? KD.units.format(l.first.e1rm, u) + ' → ' + KD.units.format(l.last.e1rm, u) : 'about ' + KD.units.format(l.last.e1rm, u)),
              h('span', (core ? '' : 'Added · ') + l.sessions + ' workout' + (l.sessions === 1 ? '' : 's')))));
        });
        // A core lift with nothing in the range still gets a line, so you can see it is tracked.
        var shown = {};
        pr.lifts.forEach(function (l) { var c = KD.library.coreOf(l.key); if (c) shown[c.id] = true; });
        var off = KD.prefs.get('tracked') || {};
        KD.config.coreLifts.forEach(function (c) {
          if (shown[c.id]) return;
          var takenOff = c.keys.some(function (k) { return Object.keys(off).some(function (key) { return off[key] === false && key.replace(/^[^:]*:/, '') === k; }); });
          if (takenOff) return;
          lifts.appendChild(h('div.db-lift.empty', { dataset: { core: c.id } },
            h('div.db-lhead', h('span.db-lname', c.label), h('span.pct', 'Not logged')),
            h('p.small', 'Log a ' + c.label.toLowerCase() + ' in ' + range.name + ' and its line appears here.')));
        });
        main.appendChild(h('section.card#lift-progress',
          h('div.row.db-head', h('h3.first', 'Core lifts'),
            h('div.seg.small#range', { role: 'group', 'aria-label': 'Time range' }, KD.config.ranges.map(function (rg) {
              return h('button' + (rg.id === range.id ? '.on' : ''), { type: 'button', dataset: { value: rg.id },
                onclick: function () { KD.nav.go('dashboard', null, { range: rg.id }, true); } }, rg.label);
            }))),
          pr.avg != null ? h('p.db-avg#lift-avg', 'Across your lifts: ', h('strong' + (pr.avg >= 0 ? '.up' : '.down'), pct(pr.avg)), ' in ' + range.name + '.')
            : h('p.small', pr.count ? 'Log a lift twice in ' + range.name + ' to see its change.' : 'No tracked lifts in ' + range.name + ' yet.'),
          h('p.small', 'Estimated one-rep max from your best set each workout.'),
          lifts,
          h('button.btn.wide#choose-lifts', { type: 'button', onclick: function () { chooseLifts(sets); } }, 'Choose lifts')));

        // Strength for your size.
        var rel = KD.insights.relative(st.records.slice(0, 6), athlete.weight_kg);
        if (rel.length) {
          main.appendChild(h('section.card#strength-ratio',
            h('h3.first', 'Strength for your size'),
            h('p.small', 'Estimated max as a multiple of your body weight (' + KD.units.format(athlete.weight_kg, u) + ').'),
            h('div.hbars', rel.map(function (x) {
              return h('div.hbar', h('span.hl', x.name),
                h('span.ht', h('span.hf', { style: { width: Math.min(100, Math.round(100 * x.ratio / 2.5)) + '%' } })),
                h('span.hv', x.ratio.toFixed(2) + '×'));
            })),
            h('p.hint', 'Coming next: how you compare with others your age, sex and size.')));
        }

        // The statistics sections, then Progress.
        KD.statsView.sections(main, st, { skip: { strength: true } });
        main.appendChild(h('a.card.tap#open-progress', { href: '#history' },
          h('div.row', h('div.grow', h('div.title', 'Progress and every workout'),
            h('div.sub', 'Your calendar, totals and all ' + sessions.length + ' workout' + (sessions.length === 1 ? '' : 's'))), h('span.chev', '›'))));
      });
    }
  };
})();
