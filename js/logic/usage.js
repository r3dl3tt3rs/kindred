/* Usage rules for the admin Insights screen (js/views/insights.js). Pure
 * functions over the summaries from admin_usage() (supabase/010_usage.sql).
 * Thresholds live in KD.config.usage.trend. */
(function () {
  var KD = window.KD;
  var DAY = 86400000;

  function sum(list) { return list.reduce(function (a, b) { return a + (Number(b) || 0); }, 0); }

  /* Local calendar date 'YYYY-MM-DD' of a Date. */
  function key(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function parse(k) { var p = String(k).slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

  var L = KD.usageRules = {
    key: key,
    parse: parse,

    /* Rising, steady, fading, quiet (not seen for a while), new or never.
     * person: { joined, last_seen, weeks: [active days, newest week first] } */
    trend: function (person, now, cfg) {
      cfg = cfg || KD.config.usage.trend;
      now = now || Date.now();
      if (!person.last_seen) return { id: 'never', label: 'Not seen yet' };
      var away = (now - Date.parse(person.last_seen)) / DAY;
      if (away >= cfg.quietDays) return { id: 'quiet', label: 'Gone quiet' };
      if (person.joined && (now - Date.parse(person.joined)) / DAY < cfg.newDays) return { id: 'new', label: 'New' };
      var w = (person.weeks || []).map(Number);
      var recent = sum(w.slice(0, cfg.recent)) / cfg.recent;
      var base = sum(w.slice(cfg.recent, cfg.recent + cfg.base)) / cfg.base;
      var diff = recent - base;
      if (Math.abs(diff) < cfg.minDays) return { id: 'steady', label: 'Steady', recent: recent, base: base };
      if (base === 0) return { id: 'rising', label: 'Rising', recent: recent, base: base };
      var rel = diff / base;
      if (rel >= cfg.minChange) return { id: 'rising', label: 'Rising', recent: recent, base: base };
      if (rel <= -cfg.minChange) return { id: 'fading', label: 'Fading', recent: recent, base: base };
      return { id: 'steady', label: 'Steady', recent: recent, base: base };
    },

    /* Every day of the range, oldest first, with zeros for quiet days. */
    fillDays: function (rows, days, now) {
      var by = {};
      (rows || []).forEach(function (r) { by[String(r.day).slice(0, 10)] = r; });
      var out = [], end = new Date(now || Date.now());
      for (var i = days - 1; i >= 0; i--) {
        var d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i);
        var r = by[key(d)] || {};
        out.push({ day: key(d), people: Number(r.people) || 0, events: Number(r.events) || 0, visits: Number(r.visits) || 0 });
      }
      return out;
    },

    /* Every week (by its Monday) from the range start to this week, oldest
     * first, with zeros for quiet weeks. fields: numeric fields to copy. */
    fillWeeks: function (rows, days, now, fields) {
      var by = {};
      (rows || []).forEach(function (r) { by[String(r.week).slice(0, 10)] = r; });
      var end = new Date(now || Date.now());
      var start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days + 1);
      var mon = new Date(start.getFullYear(), start.getMonth(), start.getDate() - ((start.getDay() + 6) % 7));
      var out = [];
      for (var d = mon; d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)) {
        var r = by[key(d)] || {}, row = { week: key(d) };
        fields.forEach(function (f) { row[f] = Number(r[f]) || 0; });
        out.push(row);
      }
      return out;
    },

    /* Weekday by hour grid. dow 0 = Monday. Busiest cell, day and hour. */
    heat: function (rows, field) {
      field = field || 'events';
      var grid = [], byDow = [0, 0, 0, 0, 0, 0, 0], byHour = [], max = 0, top = null;
      for (var d = 0; d < 7; d++) { grid.push([]); for (var h = 0; h < 24; h++) grid[d].push(0); }
      for (var x = 0; x < 24; x++) byHour.push(0);
      (rows || []).forEach(function (r) {
        var n = Number(r[field]) || 0;
        grid[r.dow][r.hour] += n;
        byDow[r.dow] += n;
        byHour[r.hour] += n;
      });
      grid.forEach(function (row, d) { row.forEach(function (n, h) { if (n > max) { max = n; top = { dow: d, hour: h, n: n }; } }); });
      var bestDow = byDow.indexOf(Math.max.apply(null, byDow));
      var bestHour = byHour.indexOf(Math.max.apply(null, byHour));
      var total = sum(byDow);
      return { grid: grid, max: max, top: top, byDow: byDow, byHour: byHour, total: total,
        bestDow: total ? bestDow : null, bestHour: total ? bestHour : null };
    },

    /* Week to week: share of last week's people who came back. */
    returning: function (rows) {
      return (rows || []).slice().sort(function (a, b) { return String(a.week) < String(b.week) ? -1 : 1; }).map(function (r) {
        var prev = Number(r.prev) || 0, back = Number(r.back) || 0;
        return { week: String(r.week).slice(0, 10), prev: prev, back: back, pct: prev ? Math.round(100 * back / prev) : 0 };
      });
    },

    /* Features in the catalog nobody used in the range (the barely used end). */
    unused: function (features, catalog) {
      var used = {};
      (features || []).forEach(function (f) { used[f.name] = true; });
      return Object.keys(catalog).filter(function (k) { return !used[k] && ['screen', 'app_open', 'app_hide', 'events_dropped'].indexOf(k) < 0; });
    },

    /* "Today", "Yesterday", "5 days ago", "3 weeks ago". */
    ago: function (iso, now) {
      if (!iso) return 'Never';
      var n = now ? new Date(now) : new Date();
      var days = Math.round((parse(key(n)) - parse(key(new Date(iso)))) / DAY);
      if (days <= 0) return 'Today';
      if (days === 1) return 'Yesterday';
      if (days < 14) return days + ' days ago';
      if (days < 60) return Math.floor(days / 7) + ' weeks ago';
      return Math.floor(days / 30) + ' months ago';
    },

    hour: function (h) {
      if (h === 0) return '12 AM';
      if (h === 12) return '12 PM';
      return (h % 12) + (h < 12 ? ' AM' : ' PM');
    },

    /* Average of daily active people over the range, against monthly active:
     * how many days in a month the typical person opens the app. */
    stickiness: function (days, active30) {
      if (!active30 || !days.length) return 0;
      var avg = sum(days.map(function (d) { return d.people; })) / days.length;
      return Math.round(100 * avg / active30);
    }
  };
})();
