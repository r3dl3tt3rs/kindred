/* Insights: how Kindred is used, for the admin only.
 *   #insights[?days=30&me=0]          everyone
 *   #insights/<member id>[?days=30]   one member
 * Numbers come from admin_usage() and admin_usage_person()
 * (supabase/010_usage.sql), which refuse anyone but the admin. Rules for
 * rising, steady and fading are in js/logic/usage.js. Charts use the
 * Dashboard's styles; every value can be read by tapping its mark.
 * Double-tap any number, bar, column or cell to open it up (#drill,
 * js/views/drill.js), down to single events. Reports by email at the end. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var CFG = KD.config.usage;
  var DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var NAMES = { rising: 'rising', steady: 'steady', 'new': 'new', fading: 'fading', quiet: 'gone quiet', never: 'not seen yet' };
  var DOW_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var REPORTS = [['weekly', 'This week'], ['monthly', 'This month'], ['people', 'Members']];
  var Q = { days: 30, me: null };   // the range and Include me, carried into drill-downs

  /* Where a number opens to: { f: filters, by, days } -> #drill. */
  function drillHref(t) { return KD.drill.href(t.f || {}, t.by || 'people', { days: t.days || Q.days, me: Q.me }); }
  var hintTimer = null;
  function open(t) { clearTimeout(hintTimer); KD.haptic(); location.hash = drillHref(t); }
  /* Double-tap opens; a single tap says so once. */
  function drillable(el, t) {
    if (!t) return el;
    el.classList.add('drill');
    KD.gestures.doubleTap(el, function () { open(t); });
    return el;
  }
  var hinted = false;
  function hint() {
    if (hinted) return;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { hinted = true; KD.toast('Double-tap to see who and when'); }, 400);
  }
  function readout(box, text, t) {
    box.textContent = text;
    if (t) box.appendChild(h('a.link.see', { href: drillHref(t) }, ' See who \u203a'));
  }

  function R() { return KD.usageRules; }
  function n(x) { return Number(x) || 0; }
  function plural(x, word) { return x + ' ' + word + (x === 1 ? '' : 's'); }
  function people(x) { return x + (x === 1 ? ' person' : ' people'); }
  function shortDay(k) { return R().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function monthName(k) { return R().parse(k).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }); }
  function featureLabel(name) { return (CFG.events[name] && CFG.events[name].label) || name; }
  function screenLabel(s) { return CFG.screens[s] || s; }
  function stat(label, value, note, t) {
    var el = h('div.stat', { onclick: t ? hint : null }, h('div.v', String(value)), h('div.k', label), note ? h('div.note', note) : null);
    return drillable(el, t);
  }
  function duration(s) { return s < 60 ? s + ' s' : Math.round(s / 60) + ' min'; }
  function minutes(m) { m = n(m); return m < 1 ? 'Under 1 min' : m < 60 ? Math.round(m) + ' min' : U.duration(Math.round(m * 60)); }

  /* Columns, one per item; tap or hover a column to read it. */
  function columns(items, value, text, axis, id, to) {
    var max = Math.max.apply(null, items.map(value).concat([1]));
    var out = h('div.chart-readout', { 'aria-live': 'polite' }, ' ');
    var last = items.length - 1;
    var cols = items.map(function (it, i) {
      var v = value(it), t = text(it), target = to ? to(it) : null;
      var pct = Math.max(v ? 4 : 0, Math.round(100 * v / max));
      return drillable(h('button.col' + (i === last ? '.now' : ''), { type: 'button', 'aria-label': t, title: t,
        onclick: function () { readout(out, t, target); },
        onmouseenter: function () { readout(out, t, target); } },
        h('span.colbar', { style: { height: pct + '%' } })), target);
    });
    // Show the newest bar with something in it, so a quiet week so far does not read as zero.
    var shown = last;
    while (shown > 0 && !value(items[shown])) shown--;
    if (items.length) readout(out, text(items[shown]), to ? to(items[shown]) : null);
    var readoutEl = out;
    return h('div.chart' + (items.length > 20 ? '.dense' : '') + (id ? '#' + id : ''),
      h('div.cols', cols),
      h('div.colaxis', h('span', axis[0]), h('span', axis[1])),
      readoutEl);
  }

  /* Ranked bars with a value and who. to(row): where a double-tap opens. */
  function ranked(rows, label, id, limit, to) {
    var top = Math.max.apply(null, rows.map(function (r) { return n(r.events); }).concat([1]));
    return h('div.hbars.ranked' + (id ? '#' + id : ''), rows.slice(0, limit || 50).map(function (r) {
      var target = to ? to(r) : null;
      return drillable(h('div.hbar', { title: label(r) + ': ' + r.events + (r.people != null ? ', ' + people(n(r.people)) : ''), onclick: target ? hint : null },
        h('span.hl', label(r)),
        h('span.ht', h('span.hf', { style: { width: Math.max(3, Math.round(100 * n(r.events) / top)) + '%' } })),
        h('span.hv', String(r.events) + (r.people != null ? ' · ' + r.people + 'p' : ''))), target);
    }));
  }

  /* Weekday by hour grid, darker where busier. */
  function heatmap(ht, id, f) {
    var out = h('div.chart-readout', { 'aria-live': 'polite' }, ht.top ? 'Busiest: ' + DOW_LONG[ht.top.dow] + ' around ' + R().hour(ht.top.hour) : 'Nothing yet');
    var by = f && f.user ? 'events' : 'people';
    var cells = [];
    ht.grid.forEach(function (row, d) {
      cells.push(h('span.hm-day', DOW[d]));
      row.forEach(function (v, hr) {
        var t = DOW_LONG[d] + ', ' + R().hour(hr) + ': ' + v;
        var target = v ? { f: Object.assign({}, f || {}, { dow: d, hour: hr }), by: by } : null;
        var cell = drillable(h('button.hm-cell', { type: 'button', title: t, 'aria-label': t,
          onclick: function () { readout(out, t, target); }, onmouseenter: function () { readout(out, t, target); } }), target);
        if (v) cell.style.setProperty('--hm', (0.15 + 0.85 * v / ht.max).toFixed(2));
        else cell.classList.add('zero');
        cells.push(cell);
      });
    });
    return h('div.chart#' + id,
      h('div.heatmap', cells),
      h('div.hm-axis', h('span'), h('span', '12 AM'), h('span', '6 AM'), h('span', '12 PM'), h('span', '6 PM'), h('span', '11 PM')),
      out);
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
    Q = { days: days, me: withMe ? null : '0' };
    var meToggle = h('label.toggle.inline', h('span', 'Include me'),
      h('input.switch#ins-me', { type: 'checkbox', checked: withMe, onchange: function (e) {
        KD.nav.go('insights', null, Object.assign({}, route.query, { me: e.target.checked ? null : '0' }), true);
      } }));
    main.appendChild(rangeBar(route, meToggle));
    var box = h('div#insights-body', h('p.sub', 'Working it out...'));
    main.appendChild(box);
    var times = KD.usage.drill({}, 'screens', days, withMe).catch(function () { return null; });
    return Promise.all([KD.usage.summary(days, withMe), times]).then(function (r) {
      box.textContent = '';
      var secs = {};
      ((r[1] && r[1].rows) || []).forEach(function (x) { secs[x.screen] = n(x.avg_seconds); });
      draw(box, r[0], days, secs);
      box.appendChild(reports());
    }, function (e) {
      box.textContent = '';
      box.appendChild(h('p.error#insights-error', e.message));
    });
  }

  function draw(box, d, days, secs) {
    var now = Date.parse(d.now) || Date.now();
    var t = d.totals || {};
    var daily = R().fillDays(d.daily, Math.min(days, 366), now);
    var last30 = daily.slice(-30);
    var members = (d.people || []).map(function (p) { return Object.assign({}, p, { trend: R().trend(p, now) }); });

    // Headline.
    box.appendChild(h('section.card#ins-totals',
      h('h3.first', 'Active people'),
      h('div.summary.two',
        stat('Today', n(t.active1), 'of ' + plural(n(t.members), 'member'), { days: 1 }),
        stat('Last 7 days', n(t.active7), null, { days: 7 }),
        stat('Last 30 days', n(t.active30), null, { days: 30 }),
        stat('Stickiness', R().stickiness(last30, n(t.active30)) + '%', 'daily ÷ monthly', { days: 30 })),
      h('h3', 'In the last ' + plural(days, 'day')),
      h('div.summary.two',
        stat('Visits', n(t.visits), null, { by: 'visits' }),
        stat('Typical visit', minutes(d.visitMinutes && d.visitMinutes.median), null, { by: 'visits' }),
        stat('Workouts', n(t.workouts), null, { by: 'workouts' }),
        stat('Things done', n(t.events), null, { by: 'events' })),
      h('p.small.drill-hint', 'Double-tap any number, bar or square to see who and when.')));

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
          [shortDay(span[0].day), 'Today'], 'chart-daily', function (x) { return x.people ? { f: { day: x.day } } : null; })));
    } else {
      var wk = R().fillWeeks(d.weekly, days, now, ['people', 'events']);
      if (wk.length) {
        box.appendChild(h('section.card#ins-weekly',
          h('h3.first', 'Active people by week'),
          columns(wk, function (x) { return x.people; },
            function (x) { return 'Week of ' + shortDay(x.week) + ': ' + people(x.people); },
            ['Week of ' + shortDay(wk[0].week), 'This week'], 'chart-weekly', function (x) { return x.people ? { f: { week: x.week } } : null; })));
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
          ['Week of ' + shortDay(back[0].week), 'Last week'], 'chart-returning', function (x) { return { f: { week: x.week }, days: Math.max(days, 7) + 7 }; })));
    }

    // Features.
    var feats = (d.features || []).filter(function (f) { return f.name !== 'app_open' && f.name !== 'app_hide'; });
    var unused = R().unused(d.features, CFG.events);
    box.appendChild(h('section.card#ins-features',
      h('h3.first', 'Features, most used first'),
      feats.length ? ranked(feats, function (r) { return featureLabel(r.name); }, 'feature-bars', 50, function (r) { return { f: { name: r.name } }; }) : h('p.sub', 'Nothing yet in this range.'),
      unused.length ? h('div',
        h('h4.sw-head', 'Not used in this range'),
        h('div.chips#unused', unused.map(function (k) { return h('span.tag.alt', featureLabel(k)); }))) : null,
      h('p.small', 'Count of times, then how many people (p).')));

    if ((d.screens || []).length) {
      box.appendChild(h('section.card#ins-screens',
        h('h3.first', 'Screens, most opened first'),
        ranked(d.screens, function (r) { return screenLabel(r.screen) + (secs && secs[r.screen] ? ' (' + duration(secs[r.screen]) + ')' : ''); }, 'screen-bars', 15,
          function (r) { return { f: { name: 'screen', screen: r.screen } }; }),
        h('p.small', 'In brackets: average time on the screen.')));
    }

    // When.
    var ht = R().heat(d.heat, 'events');
    box.appendChild(h('section.card#ins-when',
      h('h3.first', 'When people use Kindred'),
      heatmap(ht, 'chart-heat', {}),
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
          [monthName(months[0].month), monthName(months[months.length - 1].month)], 'chart-monthly', function (x) { return { f: { month: x.month } }; })));
    }

    // Workouts logged.
    var ww = R().fillWeeks(d.workoutsWeekly, days, now, ['workouts', 'people']);
    if (ww.some(function (x) { return x.workouts; })) {
      box.appendChild(h('section.card#ins-workouts',
        h('h3.first', 'Workouts finished by week'),
        columns(ww, function (x) { return x.workouts; },
          function (x) { return 'Week of ' + shortDay(x.week) + ': ' + plural(x.workouts, 'workout') + ' by ' + people(x.people); },
          ['Week of ' + shortDay(ww[0].week), 'This week'], 'chart-workouts', function (x) { return x.workouts ? { f: { week: x.week }, by: 'workouts' } : null; })));
    }

    box.appendChild(h('p.hint', 'Kindred records what people do in the app, never what they write. Everyone is told in Settings.'));
  }

  function one(main, route) {
    var days = Number(route.query.days) || 30;
    var me = { user: route.arg };
    Q = { days: days, me: null };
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
          stat('Active days', activeDays, 'of the last ' + days, { f: me, by: 'visits' }),
          stat('Visits', n(d.visits), null, { f: me, by: 'visits' }),
          stat('Workouts', n(d.workouts), null, { f: me, by: 'workouts' }),
          stat('Things done', n(d.events), null, { f: me, by: 'events' }))));

      var series = days <= 90 ? daily : weeks(daily);
      box.appendChild(h('section.card#person-activity',
        h('h3.first', days <= 90 ? 'Activity by day' : 'Active days by week'),
        days <= 90
          ? columns(series, function (x) { return x.events; }, function (x) { return shortDay(x.day) + ': ' + x.events + ' things, ' + plural(x.visits, 'visit'); },
            [shortDay(series[0].day), 'Today'], 'person-daily', function (x) { return x.events ? { f: { user: me.user, day: x.day }, by: 'visits' } : null; })
          : columns(series, function (x) { return x.active; }, function (x) { return 'Week of ' + shortDay(x.week) + ': ' + plural(x.active, 'day') + ' active'; },
            ['Week of ' + shortDay(series[0].week), 'This week'], 'person-weekly', function (x) { return x.events ? { f: { user: me.user, week: x.week }, by: 'visits' } : null; })));

      if ((d.features || []).length) {
        box.appendChild(h('section.card#person-features', h('h3.first', 'What they do'),
          ranked(d.features.filter(function (f) { return f.name !== 'app_open' && f.name !== 'app_hide'; }), function (r) { return featureLabel(r.name); }, 'person-feature-bars', 50,
            function (r) { return { f: { user: me.user, name: r.name }, by: 'events' }; })));
      }
      if ((d.screens || []).length) {
        box.appendChild(h('section.card#person-screens', h('h3.first', 'Where they go'),
          ranked(d.screens, function (r) { return screenLabel(r.screen); }, 'person-screen-bars', 10,
            function (r) { return { f: { user: me.user, name: 'screen', screen: r.screen }, by: 'events' }; })));
      }
      var ht = R().heat(d.heat, 'events');
      if (ht.total) {
        box.appendChild(h('section.card#person-when', h('h3.first', 'When'), heatmap(ht, 'person-heat', me),
          h('div.facts', h('div', 'Usually ', h('strong', DOW_LONG[ht.bestDow])), h('div', 'Around ', h('strong', R().hour(ht.bestHour)))),
          h('p.small', 'Their local time.')));
      }
      var recent = (d.recent || []).filter(function (e) { return e.name !== 'screen' && e.name !== 'app_hide'; });
      box.appendChild(h('section.card#person-recent', h('h3.first', 'Latest'),
        recent.length ? h('div.list.plainlist', recent.slice(0, 25).map(function (e) {
          var local = new Date(String(e.local_at).replace(' ', 'T').slice(0, 19));
          return h('div.item', h('div.body', h('div.title', featureLabel(e.name)),
            h('div.sub', local.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ', '
              + local.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + (e.screen ? ' · ' + screenLabel(e.screen) : ''))));
        })) : h('p.sub', 'Nothing in this range.'),
        h('a.link#person-every', { href: drillHref({ f: me, by: 'events' }) }, 'Every event, with time on each screen \u203a'),
        h('p.small', 'Their local time. Screens opened are counted above, not listed.')));
    }, function (e) {
      box.textContent = '';
      box.appendChild(h('p.error#insights-error', e.message));
    });
  }

  /* Reports by email (supabase/011_usage_drill.sql). */
  /* An email error in plain words, plus the full text from the email service. */
  function sendError(raw) {
    raw = String(raw);
    var msg = raw;
    try { var j = JSON.parse(raw); if (j && j.message) msg = j.message; } catch (e) { /* not JSON, or cut short */ }
    if (msg === raw) { var m = /"message"\s*:\s*"([^"]*)/.exec(raw); if (m) msg = m[1]; }
    var text = msg;
    if (/unrecogni[sz]ed IP|authori[sz]ed_?ips/i.test(raw)) {
      text = 'Brevo blocked the request because it came from an address it does not know. In Brevo, open Security, then Authorised IPs, and deactivate blocking. The database sends from changing addresses, so a list of allowed addresses will not work.';
    } else if (/key not found|api key is not enabled|unauthori[sz]ed/i.test(raw)) {
      text = 'Brevo did not accept the API key. Check the brevo_api_key Vault secret holds an API key (starts xkeysib-), not the SMTP key.';
    } else if (/sender/i.test(raw)) {
      text = 'Brevo did not accept the sender. The report_sender Vault secret must be a sender verified in Brevo (Senders, domains and IPs).';
    }
    return { text: text, raw: raw };
  }

  function reports() {
    var box = h('section.card#ins-reports', h('h3.first', 'Reports by email'), h('p.sub', 'Checking...'));
    function kindName(k) { return (REPORTS.filter(function (r) { return r[0] === k; })[0] || [k, k])[1]; }
    function draw(st) {
      box.textContent = '';
      box.appendChild(h('h3.first', 'Reports by email'));
      if (!st.configured) {
        box.appendChild(h('p.notice.soft#reports-setup', 'Email needs a one-time setup: a free Brevo API key and your sender address in Supabase Vault. The steps are in supabase/README.md.'));
      }
      box.appendChild(h('p.small', 'Sent to your sign-in email. Members are listed by name; you are left out of the numbers.'));
      if (st.missed) {
        var mw = sendError(st.missed.error);
        box.appendChild(h('div.notice.soft#report-missed', h('div', 'The Monday report on ' + KD.util.date(st.missed.sent_at) + ' was not sent.'),
          h('div.small.report-why', mw.text),
          mw.raw !== mw.text ? h('details.report-raw', h('summary', 'Full error'), h('div.small', mw.raw)) : null));
      }
      configured = !!st.configured;
      buttons = REPORTS.map(function (r) {
        return h('button.btn.small', { type: 'button', disabled: !configured || !!sending, dataset: { report: r[0] }, onclick: function () { send(r[0]); } }, 'Email me: ' + r[1]);
      });
      box.appendChild(h('div.report-buttons', buttons));
      box.appendChild(statusLine);
      var hour = 8;
      box.appendChild(h('div.label', 'Every Monday at ' + R().hour(hour) + ' (your time)'));
      box.appendChild(h('div.seg.small#report-schedule', { role: 'group' }, [[null, 'Off'], ['weekly', 'This week'], ['monthly', 'This month']].map(function (o) {
        return h('button' + ((st.kind || null) === o[0] ? '.on' : ''), { type: 'button', disabled: !st.configured && o[0] !== null, dataset: { kind: o[0] || 'off' },
          onclick: function () {
            KD.usage.scheduleReport(o[0], hour).then(function (s2) {
              KD.toast(o[0] ? kindName(o[0]) + ' report every Monday' : 'Monday reports off');
              draw(s2);
            }, function (e) { KD.toast(e.message); });
          } }, o[1]);
      })));
    }
    /* Only the report being sent now: Sending, then Sent or Not sent. The
     * inbox is the record, so past reports are not listed. */
    var statusLine = h('div.report-status#report-status', { role: 'status', 'aria-live': 'polite' });
    var sending = null, fade = null, buttons = [], configured = false;
    function send(kind) {
      if (sending) return;
      sending = kind;
      buttons.forEach(function (b) { b.disabled = true; });
      show('sending', 'Sending: ' + kindName(kind) + '...');
      KD.usage.emailReport(kind).then(function (res) {
        return watch(res && res.id, kind);
      }).catch(function (e) {
        show('failed', 'Not sent: ' + kindName(kind), { text: e.message, raw: e.message });
      }).then(function () {
        sending = null;
        buttons.forEach(function (b) { b.disabled = !configured; });
      });
    }
    function show(state, text, why) {
      clearTimeout(fade);
      statusLine.textContent = '';
      statusLine.className = 'report-status' + (state ? ' ' + state : '');
      if (!state) return;
      statusLine.appendChild(h('div.report-state', text));
      if (why) {
        statusLine.appendChild(h('div.small.report-why', why.text));
        if (why.raw !== why.text) statusLine.appendChild(h('details.report-raw', h('summary', 'Full error'), h('div.small', why.raw)));
      }
      if (state === 'sent') fade = setTimeout(function () { show(null); }, 8000);
    }
    /* Ask the database how the send went, every 2 seconds for up to a minute. */
    function watch(id, kind) {
      var name = kindName(kind), started = Date.now();
      return new Promise(function (done) {
        (function poll() {
          if (!box.isConnected) return done();
          KD.usage.reportResult(id).then(function (r) {
            if (r.state === 'sent') { show('sent', 'Sent: ' + name + '. Check your inbox.'); return done(); }
            if (r.state === 'failed') { show('failed', 'Not sent: ' + name, sendError(r.error || 'The email service answered ' + r.status_code)); return done(); }
            if (Date.now() - started > 60000) { show('sending', 'Still sending: ' + name + '. It should reach your inbox in a few minutes.'); return done(); }
            setTimeout(poll, 2000);
          }, function () {
            /* An older database (before 016) cannot say; the email is on its way. */
            show('sent', 'On its way: ' + name + '. Check your inbox.');
            done();
          });
        })();
      });
    }
    KD.usage.reportStatus().then(draw, function (e) {
      box.textContent = '';
      box.appendChild(h('h3.first', 'Reports by email'));
      box.appendChild(h('p.error#reports-error', e.message));
    });
    return box;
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
