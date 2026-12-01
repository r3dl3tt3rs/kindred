/* Drill-down: any number on Insights, opened up, down to single events.
 *   #drill?by=people|visits|events|workouts&days=30[&me=0]
 *          [&user=&name=&screen=&dow=&hour=&day=&week=&month=&visit=]
 * Admin only; numbers come from admin_usage_drill (supabase/011_usage_drill.sql),
 * a page at a time. Each level opens the next: people, then a person's
 * visits, then a visit's events (ground level). Every filter shows as a chip
 * that can be taken off to widen the view. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var CFG = KD.config.usage;
  var KEYS = ['user', 'name', 'screen', 'dow', 'hour', 'day', 'week', 'month', 'visit'];
  var DOW = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
  var TABS = [['people', 'People'], ['visits', 'Visits'], ['events', 'Every event']];

  function R() { return KD.usageRules; }
  function n(x) { return Number(x) || 0; }
  function featureLabel(name) { return (CFG.events[name] && CFG.events[name].label) || name; }
  function screenLabel(s) { return CFG.screens[s] || s; }
  function plural(x, w) { return x + ' ' + w + (x === 1 ? '' : 's'); }
  function people(x) { return x + (x === 1 ? ' person' : ' people'); }

  function secs(s) {
    s = n(s);
    if (s < 60) return s + ' s';
    if (s < 3600) return Math.floor(s / 60) + ' min' + (s % 60 >= 30 && s < 600 ? ' ' + (s % 60) + ' s' : '');
    return Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min';
  }
  /* A member's local time, as stored ("2026-11-30 18:42:10"): shown as is. */
  function local(t) {
    var d = new Date(String(t).replace(' ', 'T').slice(0, 19));
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ', '
      + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  function mine(t) { return KD.util.date(t) + ', ' + KD.util.time(t); }

  /* The filters in an address, and an address for filters. */
  function filters(q) {
    var f = {};
    KEYS.forEach(function (k) { if (q[k] != null && q[k] !== '') f[k] = q[k]; });
    return f;
  }
  function href(f, by, q) {
    var x = Object.assign({}, f, { by: by, days: q.days || 30 });
    if (q.me === '0') x.me = '0';
    return KD.nav.href('drill', null, x);
  }

  /* Words for one filter. who: the member's name once known. */
  function words(k, v, f, who) {
    switch (k) {
      case 'user': return who || 'One member';
      case 'name': return v === 'screen' ? (f.screen ? null : 'Screens opened') : featureLabel(v);
      case 'screen': return (f.name === 'screen' ? 'Opened ' : 'On ') + screenLabel(v);
      case 'dow': return DOW[+v];
      case 'hour': return 'around ' + R().hour(+v);
      case 'day': return R().parse(v).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      case 'week': return 'Week of ' + R().parse(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      case 'month': return R().parse(v).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      case 'visit': return 'One visit';
    }
    return v;
  }

  function stat(label, value) { return h('div.stat', h('div.v', String(value)), h('div.k', label)); }

  function personRow(r, f, q) {
    var sub = [plural(n(r.events), 'time'), plural(n(r.visits), 'visit')];
    if (n(r.seconds)) sub.push(secs(r.seconds) + ' on screen');
    sub.push('last seen ' + R().ago(r.last).toLowerCase());
    return h('a.item.tap.drill-row', { href: href(Object.assign({}, f, { user: r.user_id }), 'visits', q), dataset: { user: r.user_id } },
      KD.avatar({ display_name: r.person, avatar_path: r.avatar_path }, 'avatar'),
      h('div.body', h('div.title', r.person), h('div.sub', sub.join(' · '))),
      r.back == null ? null : h('span.trend.' + (r.back ? 'rising' : 'fading'), r.back ? 'Came back' : 'Did not'),
      h('span.chev', '›'));
  }

  function visitRow(r, f, q) {
    var len = n(r.length_s);
    var sub = [plural(n(r.events), 'match') + (n(r.all_events) > n(r.events) ? ' of ' + r.all_events + ' things' : ''),
      len ? secs(len) + ' long' : 'under a minute'];
    if (n(r.seconds)) sub.push(secs(r.seconds) + ' on screen');
    return h('a.item.tap.drill-row', { href: href({ visit: r.id }, 'events', q), dataset: { visit: r.id } },
      h('div.body', h('div.title', (f.user ? '' : r.person + ', ') + local(r.local_start)), h('div.sub', sub.join(' · '))),
      h('span.chev', '›'));
  }

  function eventRow(r, f, q) {
    var bits = [local(r.local_at)];
    if (!f.user && !f.visit) bits.unshift(r.person);
    if (r.screen && r.name !== 'screen') bits.push(screenLabel(r.screen));
    if (r.seconds != null && r.name === 'screen') bits.push(secs(r.seconds) + ' here');
    var props = Object.keys(r.props || {}).map(function (k) { return k + ': ' + r.props[k]; }).join(', ');
    var title = r.name === 'screen' ? 'Opened ' + screenLabel(r.screen) : featureLabel(r.name);
    var body = h('div.body', h('div.title', title), h('div.sub', bits.join(' · ')), props ? h('div.small.props', props) : null);
    if (f.visit || !r.visit) return h('div.item.drill-row.event', body);
    return h('a.item.tap.drill-row.event', { href: href({ visit: r.visit }, 'events', q) }, body, h('span.chev', '›'));
  }

  function workoutRow(r, f, q) {
    var day = R().key(new Date(r.ended_at));
    return h('a.item.tap.drill-row', { href: href({ user: r.user_id, day: day }, 'events', q) },
      KD.avatar({ display_name: r.person, avatar_path: r.avatar_path }, 'avatar'),
      h('div.body', h('div.title', r.person + ': ' + r.name),
        h('div.sub', mine(r.ended_at) + ' · ' + secs(r.seconds) + ' · ' + plural(n(r.sets), 'set'))),
      h('span.chev', '›'));
  }

  KD.views.drill = {
    render: function (main, route) {
      var q = route.query || {};
      var by = q.by || 'people';
      var days = Number(q.days) || 30;
      var f = filters(q);
      var title = h('h1#drill-title', 'Details');
      main.appendChild(h('header.page', h('a.back', { href: '#insights' }, 'Insights'), title));
      if (!KD.cloud.isAdmin()) {
        main.appendChild(h('p.sub#insights-admin-only', KD.cloud.state.ready ? 'Insights are for the admin only.' : 'Connecting...'));
        return;
      }
      var chips = h('div.chips#drill-filters');
      main.appendChild(chips);
      main.appendChild(h('p.small#drill-range', 'Last ' + plural(days, 'day') + (q.me === '0' ? ', you left out' : '') + '. Times are each member\'s own.'));
      if (by !== 'workouts') {
        main.appendChild(h('div.seg.small#drill-tabs', { role: 'group', 'aria-label': 'Show' }, TABS.map(function (t) {
          return h('button' + (t[0] === by ? '.on' : ''), { type: 'button', dataset: { by: t[0] },
            onclick: function () { KD.nav.go('drill', null, Object.assign({}, q, { by: t[0] }), true); } }, t[1]);
        })));
      }
      var head = h('section.card#drill-summary', h('p.sub', 'Working it out...'));
      var list = h('div.list.plainlist#drill-rows');
      var more = h('button.btn.wide#drill-more', { type: 'button', style: { display: 'none' } }, 'Show more');
      main.appendChild(head);
      main.appendChild(h('section', list, more));

      function drawChips(who) {
        chips.textContent = '';
        Object.keys(f).forEach(function (k) {
          var w = words(k, f[k], f, who);
          if (!w) return;
          var rest = Object.assign({}, f); delete rest[k];
          if (k === 'screen' && rest.name === 'screen') delete rest.name;
          chips.appendChild(h('span.tag.filter', w, h('a.unfilter', { href: href(rest, k === 'visit' ? 'visits' : by, q), 'aria-label': 'Remove ' + w }, '×')));
        });
        var parts = Object.keys(f).map(function (k) { return words(k, f[k], f, who); }).filter(Boolean);
        title.textContent = by === 'workouts' ? 'Workouts finished' : parts.length ? parts.join(', ') : 'Everything';
      }
      drawChips(null);

      function page(after) {
        more.disabled = true;
        return KD.usage.drill(f, by, days, q.me !== '0', after).then(function (d) {
          var s = d.summary || {};
          if (!after) {
            head.textContent = '';
            head.appendChild(by === 'workouts'
              ? h('div.summary.three', stat('Workouts', n(s.workouts)), stat('People', n(s.people)), stat('Time', secs(s.seconds)))
              : h('div.summary.two', stat('Times', n(s.events)), stat('People', n(s.people)), stat('Visits', n(s.visits)),
                stat('On screen', n(s.seconds) ? secs(s.seconds) : '0')));
            if (!d.rows.length) list.appendChild(h('p.sub#drill-empty', 'Nothing here in this range.'));
          }
          if (f.user && d.rows[0] && d.rows[0].person) drawChips(d.rows[0].person);
          d.rows.forEach(function (r) {
            list.appendChild(by === 'events' ? eventRow(r, f, q) : by === 'visits' ? visitRow(r, f, q)
              : by === 'workouts' ? workoutRow(r, f, q) : personRow(r, f, q));
          });
          more.style.display = d.next ? '' : 'none';
          more.disabled = false;
          more.onclick = function () { page(d.next); };
        }, function (e) {
          head.textContent = '';
          head.appendChild(h('p.error#insights-error', e.message));
        });
      }
      return page(null);
    }
  };

  KD.drill = { href: function (f, by, q) { return href(f, by, q || {}); } };
})();
