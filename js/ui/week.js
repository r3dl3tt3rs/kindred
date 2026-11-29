/* Week strip: seven day circles, filled on days with a finished workout. */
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

    /* opts: { label, monday, active (set), today } */
    strip: function (opts) {
      var today = dayKey(opts.today || new Date());
      var count = 0;
      var cells = DAYS.map(function (letter, i) {
        var d = new Date(opts.monday);
        d.setDate(d.getDate() + i);
        var k = dayKey(d);
        var done = !!opts.active[k];
        if (done) count++;
        var cls = 'div.day' + (done ? '.done' : '') + (k === today ? '.today' : '') + (k > today ? '.future' : '');
        return h(cls, { title: d.toDateString() }, h('span.n', String(d.getDate())), h('span.l', letter));
      });
      return h('div.week',
        h('div.row', h('span.wlabel', opts.label), h('span.sub', count + (count === 1 ? ' day' : ' days'))),
        h('div.days', cells));
    }
  };
})();
