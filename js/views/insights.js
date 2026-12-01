/* Insights: how Kindred is used, for the admin only.
 *   #insights[?days=30&me=0]          everyone
 *   #insights/<member id>[?days=30]   one member
 * Numbers come from admin_usage() and admin_usage_person()
 * (supabase/010_usage.sql), which refuse anyone but the admin. Rules for
 * rising, steady and fading are in js/logic/usage.js. Charts use the
 * Dashboard's styles; every value can be read by tapping its mark. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var CFG = KD.config.usage;
  var DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var NAMES = { rising: 'rising', steady: 'steady', 'new': 'new', fading: 'fading', quiet: 'gone quiet', never: 'not seen yet' };
  var DOW_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  function R() { return KD.usageRules; }
  function n(x) { return Number(x) || 0; }
  function plural(x, word) { return x + ' ' + word + (x === 1 ? '' : 's'); }
  function people(x) { return x + (x === 1 ? ' person' : ' people'); }
  function shortDay(k) { return R().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function monthName(k) { return R().parse(k).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }); }
  function featureLabel(name) { return (CFG.events[name] && CFG.events[name].label) || name; }
  function screenLabel(s) { return CFG.screens[s] || s; }
  function stat(label, value, note) { return h('div.stat', h('div.v', String(value)), h('div.k', label), note ? h('div.note', note) : null); }
  function minutes(m) { m = n(m); return m < 1 ? 'Under 1 min' : m < 60 ? Math.round(m) + ' min' : U.duration(Math.round(m * 60)); }

  /* Columns, one per item; tap or hover a column to read it. */
  function columns(items, value, text, axis, id) {
    var max = Math.max.apply(null, items.map(value).concat([1]));
    var readout = h('div.chart-readout', { 'aria-live': 'polite' }, ' ');
    var last = items.length - 1;
    var cols = items.map(function (it, i) {
      var v = value(it), t = text(it);
      var pct = Math.max(v ? 4 : 0, Math.round(100 * v / max));
      return h('button.col' + (i === last ? '.now' : ''), { type: 'button', 'aria-label': t, title: t,
        onclick: function () { readout.textContent = t; },
        onmouseenter: function () { readout.textContent = t; } },
        h('span.colbar', { style: { height: pct + '%' } }));
    });
    if (items.length) readout.textContent = text(items[last]);
    return h('div.chart' + (items.length > 20 ? '.dense' : '') + (id ? '#' + id : ''),
      h('div.cols', cols),
      h('div.colaxis', h('span', axis[0]), h('span', axis[1])),
      readout);
  }

  /* Ranked bars with a value and who. */
  function ranked(rows, label, id, limit) {
    var top = Math.max.apply(null, rows.map(function (r) { return n(r.events); }).concat([1]));
    return h('div.hbars.ranked' + (id ? '#' + id : ''), rows.slice(0, limit || 50).map(function (r) {
      return h('div.hbar', { title: label(r) + ': ' + r.events + (r.people != null ? ', ' + people(n(r.people)) : '') },
        h('span.hl', label(r)),
        h('span.ht', h('span.hf', { style: { width: Math.max(3, Math.round(100 * n(r.events) / top)) + '%' } })),
        h('span.hv', String(r.events) + (r.people != null ? ' · ' + r.people + 'p' : '')));
    }));
  }

  /* Weekday by hour grid, darker where busier. */
  function heatmap(ht, id) {
    var readout = h('div.chart-readout', { 'aria-live': 'polite' }, ht.top ? 'Busiest: ' + DOW_LONG[ht.top.dow] + ' around ' + R().hour(ht.top.hour) : 'Nothing yet');
    var cells = [];
    ht.grid.forEach(function (row, d) {
      cells.push(h('span.hm-day', DOW[d]));
      row.forEach(function (v, hr) {
        var t = DOW_LONG[d] + ', ' + R().hour(hr) + ': ' + v;
        var cell = h('button.hm-cell', { type: 'button', title: t, 'aria-label': t,
          onclick: function () { readout.textContent = t; }, onmouseenter: function () { readout.textContent = t; } });
        if (v) cell.style.setProperty('--hm', (0.15 + 0.85 * v / ht.max).toFixed(2));
        else cell.classList.add('zero');
        cells.push(cell);
      });
    });
    return h('div.chart#' + id,
      h('div.heatmap', cells),
      h('div.hm-axis', h('span'), h('span', '12 AM'), h('span', '6 AM'), h('span', '12 PM'), h('span', '6 PM'), h('span', '11 PM')),
      readout);
  }

  function rangeBar(route, extra) {
    var days = Number(route.query.days) || 30;
    return h('div.ins-controls',
      h('div.seg.small#ins-range', { role: 'group', 'aria-label': 'Range' }, CFG.ranges.map(function (r) {
        return h('button' + (r.days === days ? '.on' : ''), { type: 'button', dataset: { days: r.days },
          onclick: function () { KD.nav.go('insights', route.arg, Object.assign({}, route.query, { days: r.days }), true); } }, r.label);
      })),
      extra || null);
  }

  /* Weeks from days, for long ranges: { week (Monday), people max, events, visits }. */
  function weeks(days) {
    var out = [], by = {};
    days.forEach(function (d) {
      var dt = R().parse(d.day);
      var mon = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - ((dt.getDay() + 6) % 7));
      var k = R().key(mon);
      if (!by[k]) { by[k] = { week: k, events: 0, visits: 0, active: 0 }; out.push(by[k]); }
      by[k].events += d.events; by[k].visits += d.visits; if (d.events) by[k].active++;
    });
    return out;
  }

  function trendTag(t) { return h('span.trend.' + t.id, t.label); }

  /* Active days in each of the last 8 weeks, oldest first. */
  function minibars(w) {
    var list = (w || []).slice(0, 8).map(Number).reverse();
    return h('span.minibars', { 'aria-hidden': 'true' }, list.map(function (v) {
      return h('span.mb', { style: { height: Math.max(v ? 15 : 4, Math.round(100 * v / 7)) + '%' } });
    }));
  }

  function everyone(main, route) {
    var days = Number(route.query.days) || 30;
    var withMe = route.query.me !== '0';
    var meToggle = h('label.toggle.inline', h('span', 'Include me'),
      h('input.switch#ins-me', { type: 'checkbox', checked: withMe, onchange: function (e) {
        KD.nav.go('insights', null, Object.assign({}, route.query, { me: e.target.checked ? null : '0' }), true);
      } }));
    main.appendChild(rangeBar(route, meToggle));
    var box = h('div#insights-body', h('p.sub', 'Working it out...'));
    main.appendChild(box);
    return KD.usage.summary(days, withMe).then(function (d) {
      box.textContent = '';
      draw(box, d, days);
    }, function (e) {
      box.textContent = '';
      box.appendChild(h('p.error#insights-error', e.message));
    });
  }

  function draw(box, d, days) {
    var now = Date.parse(d.now) || Date.now();
    var t = d.totals || {};
    var daily = R().fillDays(d.daily, Math.min(days, 366), now);
    var last30 = daily.slice(-30);
    var members = (d.people || []).map(function (p) { return Object.assign({}, p, { trend: R().trend(p, now) }); });

    // Headline.
    box.appendChild(h('section.card#ins-totals',
      h('h3.first', 'Active people'),
      h('div.summary.two',
        stat('Today', n(t.active1), 'of ' + plural(n(t.members), 'member')),
        stat('Last 7 days', n(t.active7)),
        stat('Last 30 days', n(t.active30)),
        stat('Stickiness', R().stickiness(last30, n(t.active30)) + '%', 'daily ÷ monthly')),
      h('h3', 'In the last ' + plural(days, 'day')),
      h('div.summary.two',
        stat('Visits', n(t.visits)),
        stat('Typical visit', minutes(d.visitMinutes && d.visitMinutes.median)),
        stat('Workouts', n(t.workouts)),
        stat('Things done', n(t.events)))));

    // People.
    var counts = {};
    members.forEach(function (p) { counts[p.trend.id] = (counts[p.trend.id] || 0) + 1; });
    var order = ['rising', 'steady', 'new', 'fading', 'quiet', 'never'];
    box.appendChild(h('section.card#ins-people',
      h('h3.first', 'People'),
      h('p.small#people-counts', order.filter(function (k) { return counts[k]; }).map(function (k) {
        return counts[k] + ' ' + NAMES[k];
      }).join(', ') || 'No members yet.'),
      h('div.list.plainlist', members.map(function (p) {
        var active = n((p.weeks || [])[0]);
        return h('a.item.tap.person-row', { href: KD.nav.href('insights', p.id, { days: days }), dataset: { trend: p.trend.id } },
          KD.avatar({ display_name: p.name, avatar_path: p.avatar_path }, 'avatar'),
          h('div.body', h('div.title', p.name),
            h('div.sub', (p.last_seen ? 'Seen ' + R().ago(p.last_seen, now).toLowerCase() : 'Not seen yet') + ' · ' + plural(active, 'day') + ' this week')),
          minibars(p.weeks), trendTag(p.trend));
      })),
      n(d.peopleTotal) > members.length ? h('p.small', 'Showing ' + members.length + ' of ' + d.peopleTotal + ' members, most recently seen first.') : null,
      h('p.small', 'Bars: days active in each of the last 8 weeks. Rising or fading compares the last 2 weeks with the 4 before.')));

    // Active people over time.
    var span = daily.slice(-Math.min(days, 30));
    if (days <= 30) {
      box.appendChild(h('section.card#ins-daily',
        h('h3.first', 'Active people by day'),
        columns(span, function (x) { return x.people; },
          function (x) { return shortDay(x.day) + ': ' + people(x.people) + ', ' + plural(x.visits, 'visit'); },
          [shortDay(span[0].day), 'Today'], 'chart-daily')));
    } else {
      var wk = R().fillWeeks(d.weekly, days, now, ['people', 'events']);
      if (wk.length) {
        box.appendChild(h('section.card#ins-weekly',
          h('h3.first', 'Active people by week'),
          columns(wk, function (x) { return x.people; },
            function (x) { return 'Week of ' + shortDay(x.week) + ': ' + people(x.people); },
            ['Week of ' + shortDay(wk[0].week), 'This week'], 'chart-weekly')));
      }
    }

    // Coming back.
    var back = R().returning(d.returning);
    if (back.length) {
      var avg = Math.round(back.reduce(function (a, b) { return a + b.pct; }, 0) / back.length);
      box.appendChild(h('section.card#ins-returning',
        h('h3.first', 'Coming back'),
        h('p.small', 'Of the people active in a week, the share who came back the next week. Average ' + avg + '%.'),
        columns(back, function (x) { return x.pct; },
          function (x) { return 'Week of ' + shortDay(x.week) + ': ' + x.back + ' of ' + x.prev + ' came back (' + x.pct + '%)'; },
          ['Week of ' + shortDay(back[0].week), 'Last week'], 'chart-returning')));
    }

    // Features.
    var feats = (d.features || []).filter(function (f) { return f.name !== 'app_open'; });
    var unused = R().unused(d.features, CFG.events);
    box.appendChild(h('section.card#ins-features',
      h('h3.first', 'Features, most used first'),
      feats.length ? ranked(feats, function (r) { return featureLabel(r.name); }, 'feature-bars') : h('p.sub', 'Nothing yet in this range.'),
      unused.length ? h('div',
        h('h4.sw-head', 'Not used in this range'),
        h('div.chips#unused', unused.map(function (k) { return h('span.tag.alt', featureLabel(k)); }))) : null,
      h('p.small', 'Count of times, then how many people (p).')));

    if ((d.screens || []).length) {
      box.appendChild(h('section.card#ins-screens',
        h('h3.first', 'Screens, most opened first'),
        ranked(d.screens, function (r) { return screenLabel(r.screen); }, 'screen-bars', 15)));
    }

    // When.
    var ht = R().heat(d.heat, 'events');
    box.appendChild(h('section.card#ins-when',
      h('h3.first', 'When people use Kindred'),
      heatmap(ht, 'chart-heat'),
      ht.total ? h('div.facts',
        h('div', 'Busiest day ', h('strong', DOW_LONG[ht.bestDow])),
        h('div', 'Busiest hour ', h('strong', R().hour(ht.bestHour)))) : null,
      h('p.small', 'In each person\'s own local time.')));

    // Month by month, for long ranges.
    var months = (d.monthly || []).slice().sort(function (a, b) { return String(a.month) < String(b.month) ? -1 : 1; }).map(function (m) { return { month: String(m.month).slice(0, 10), people: n(m.people), events: n(m.events) }; });
    if (days >= 90 && months.length > 1) {
      box.appendChild(h('section.card#ins-monthly',
        h('h3.first', 'Month by month'),
        columns(months, function (x) { return x.events; },
          function (x) { return monthName(x.month) + ': ' + x.events + ' things done by ' + people(x.people); },
          [monthName(months[0].month), monthName(months[months.length - 1].month)], 'chart-monthly')));
    }

    // Workouts logged.
    var ww = R().fillWeeks(d.workoutsWeekly, days, now, ['workouts', 'people']);
    if (ww.some(function (x) { return x.workouts; })) {
      box.appendChild(h('section.card#ins-workouts',
        h('h3.first', 'Workouts finished by week'),
        columns(ww, function (x) { return x.workouts; },
          function (x) { return 'Week of ' + shortDay(x.week) + ': ' + plural(x.workouts, 'workout') + ' by ' + people(x.people); },
          ['Week of ' + shortDay(ww[0].week), 'This week'], 'chart-workouts')));
    }

    box.appendChild(h('p.hint', 'Kindred records what people do in the app, never what they write. Everyone is told in Settings.'));
  }

  function one(main, route) {
    var days = Number(route.query.days) || 30;
    main.appendChild(rangeBar(route));
    var box = h('div#insights-body', h('p.sub', 'Working it out...'));
    main.appendChild(box);
    return KD.usage.person(route.arg, days).then(function (d) {
      box.textContent = '';
      if (!d) { box.appendChild(h('p.sub', 'This member was not found.')); return; }
      var now = Date.parse(d.now) || Date.now();
      var daily = R().fillDays(d.daily, Math.min(days, 366), now);
      var activeDays = daily.filter(function (x) { return x.events; }).length;
      var title = main.querySelector('header.page h1');
      if (title) title.textContent = d.name;
      box.appendChild(h('section.card#person-head',
        h('div.row', KD.avatar({ display_name: d.name, avatar_path: d.avatar_path }, 'avatar'),
          h('div.grow', h('div.title', d.name), h('div.sub', 'Joined ' + U.date(d.joined) + ' · seen ' + R().ago(d.last_seen, now).toLowerCase()))),
        h('div.summary.two',
          stat('Active days', activeDays, 'of the last ' + days),
          stat('Visits', n(d.visits)),
          stat('Workouts', n(d.workouts)),
          stat('Things done', n(d.events)))));

      var series = days <= 90 ? daily : weeks(daily);
      box.appendChild(h('section.card#person-activity',
        h('h3.first', days <= 90 ? 'Activity by day' : 'Active days by week'),
        days <= 90
          ? columns(series, function (x) { return x.events; }, function (x) { return shortDay(x.day) + ': ' + x.events + ' things, ' + plural(x.visits, 'visit'); },
            [shortDay(series[0].day), 'Today'], 'person-daily')
          : columns(series, function (x) { return x.active; }, function (x) { return 'Week of ' + shortDay(x.week) + ': ' + plural(x.active, 'day') + ' active'; },
            ['Week of ' + shortDay(series[0].week), 'This week'], 'person-weekly')));

      if ((d.features || []).length) {
        box.appendChild(h('section.card#person-features', h('h3.first', 'What they do'),
          ranked(d.features.filter(function (f) { return f.name !== 'app_open'; }), function (r) { return featureLabel(r.name); }, 'person-feature-bars')));
      }
      if ((d.screens || []).length) {
        box.appendChild(h('section.card#person-screens', h('h3.first', 'Where they go'),
          ranked(d.screens, function (r) { return screenLabel(r.screen); }, 'person-screen-bars', 10)));
      }
      var ht = R().heat(d.heat, 'events');
      if (ht.total) {
        box.appendChild(h('section.card#person-when', h('h3.first', 'When'), heatmap(ht, 'person-heat'),
          h('div.facts', h('div', 'Usually ', h('strong', DOW_LONG[ht.bestDow])), h('div', 'Around ', h('strong', R().hour(ht.bestHour)))),
          h('p.small', 'Their local time.')));
      }
      var recent = (d.recent || []).filter(function (e) { return e.name !== 'screen'; });
      box.appendChild(h('section.card#person-recent', h('h3.first', 'Latest'),
        recent.length ? h('div.list.plainlist', recent.slice(0, 25).map(function (e) {
          var local = new Date(String(e.local_at).replace(' ', 'T').slice(0, 19));
          return h('div.item', h('div.body', h('div.title', featureLabel(e.name)),
            h('div.sub', local.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ', '
              + local.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + (e.screen ? ' · ' + screenLabel(e.screen) : ''))));
        })) : h('p.sub', 'Nothing in this range.'),
        h('p.small', 'Their local time. Screens opened are counted above, not listed.')));
    }, function (e) {
      box.textContent = '';
      box.appendChild(h('p.error#insights-error', e.message));
    });
  }

  KD.views.insights = {
    render: function (main, route) {
      var person = !!route.arg;
      main.appendChild(h('header.page', h('a.back', { href: person ? '#insights' : '#me' }, person ? 'Insights' : 'Profile'),
        h('h1', person ? 'Member' : 'Insights')));
      if (!KD.cloud.isAdmin()) {
        main.appendChild(h('p.sub#insights-admin-only', KD.cloud.state.ready ? 'Insights are for the admin only.' : 'Connecting...'));
        return;
      }
      return person ? one(main, route) : everyone(main, route);
    }
  };
})();
