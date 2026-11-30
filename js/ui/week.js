/* Week strip: seven day circles, filled on days with a finished workout and
 * ringed on days a program workout is planned. Each day opens #day/<date>. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  function dayKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  KD.week = {
    dayKey: dayKey,

    /* Set of local day keys that have a finished workout. */
    activeDays: function (sessions) {
      var s = {};
      sessions.forEach(function (x) { s[dayKey(new Date(x.started_at))] = true; });
      return s;
    },

    /* Monday of the week holding `date`, offset by `weeks`. */
    monday: function (date, weeks) {
      var d = new Date(date);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * (weeks || 0));
      return d;
    },

    /* A small tag for how a program target compares with last week's, or null.
     * it: { change, target_weight, prev_weight } */
    change: function (it) {
      var u = KD.prefs.get('units');
      var d = it.target_weight != null && it.prev_weight != null ? it.target_weight - it.prev_weight : null;
      if (it.change === 'up') return h('span.chg.up', { title: 'Up from last week' }, '\u2191 ' + (d ? '+' + KD.units.format(d, u) : 'More than last week'));
      if (it.change === 'down') return h('span.chg.down', { title: 'Down from last week' }, '\u2193 ' + (d ? KD.units.format(-d, u) + ' lighter' : 'Easier than last week'));
      if (it.change === 'assumed') return h('span.chg.assumed', { title: 'Nothing was logged last week' }, 'Same: not logged last week');
      if (it.change === 'same') return h('span.chg.same', 'Same as last week');
      return null;
    },

    /* The note that last week wrapped up, shown during the following week, or null.
     * The reminder to log weights lives only on the finish screen of a
     * program workout, so it never sits on a screen all week. now: ms. */
    reminder: function (p, st, g, now) {
      var S = KD.schedule, ph = p.data.phase, pos = st.position;
      var lines = [];
      var n = ph.notice;
      if (n && n.week === pos.week - 1 && S.monday(Date.parse(n.at)) === S.monday(now)) {
        lines.push('Week ' + (n.week + 1) + ' wrapped up' + (n.missed ? ' with ' + n.missed + ' workout' + (n.missed === 1 ? '' : 's') + ' missed' : '') +
          '. ' + (n.missed ? 'New week, fresh start. ' : '') + 'Week ' + (pos.week + 1) + ' is built from what you logged.');
      }
      if (!lines.length) return null;
      return h('div.notice.soft.reminder#week-reminder', lines.map(function (l) { return h('p', l); }));
    },

    /* opts: { label, monday, active (set), today,
     *   planned ({ day key: 'planned' | 'missed' | 'skipped' | 'covered' | 'early' | 'late' }),
     *   tally ({ done, total } program workouts this week, from KD.programs.tally),
     *   count (false hides the count, when a card below already shows it) }
     * A program day whose workout was done on another day shows as done. */
    strip: function (opts) {
      var today = dayKey(opts.today || new Date());
      var planned = opts.planned || {};
      var count = 0, plannedCount = 0;
      var cells = DAYS.map(function (letter, i) {
        var d = new Date(opts.monday);
        d.setDate(d.getDate() + i);
        var k = dayKey(d);
        var plan = planned[k];
        var elsewhere = plan === 'early' || plan === 'late';
        var done = !!opts.active[k] || elsewhere;
        if (done) count++;
        if (plan) plannedCount++;
        var cls = 'a.day' + (done ? '.done' : '') + (plan && (!done || elsewhere) ? '.' + plan : '') + (plan ? '.has-plan' : '') + (k === today ? '.today' : '') + (k > today ? '.future' : '');
        var what = elsewhere ? 'workout done ' + plan : opts.active[k] ? 'workout done' : plan === 'planned' ? 'workout planned' : plan === 'missed' ? 'workout missed' : plan === 'skipped' ? 'workout skipped' : 'rest day';
        return h(cls, { href: '#day/' + k, dataset: { day: k }, 'aria-label': d.toDateString() + ', ' + what },
          h('span.n', String(d.getDate())), h('span.l', letter));
      });
      var t = opts.tally && opts.tally.total ? opts.tally : null;
      var line = t ? t.done + ' of ' + t.total + ' done'
        : count + (plannedCount ? ' of ' + Math.max(count, plannedCount) : '') + (count === 1 && !plannedCount ? ' day' : plannedCount ? ' done' : ' days');
      return h('div.week',
        h('div.row', h('span.wlabel', opts.label), opts.count === false ? null : h('span.sub.wcount', line)),
        h('div.days', cells));
    }
  };
})();
