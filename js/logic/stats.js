/* Summaries over logged sets. Pure functions, no DOM. */
(function () {
  var KD = window.KD;

  KD.stats = {
    /* Volume in kg: sum of reps x weight over sets that have both. */
    volume: function (sets) {
      return sets.reduce(function (t, s) {
        return t + (s.reps && s.weight ? s.reps * s.weight : 0);
      }, 0);
    },

    summary: function (session, sets, now) {
      var keys = {};
      sets.forEach(function (s) { keys[s.exercise_key] = true; });
      return {
        activeSeconds: session.active_seconds != null ? session.active_seconds : KD.timer.activeSeconds(session, now || Date.now()),
        sets: sets.length,
        exercises: Object.keys(keys).length,
        volume: KD.stats.volume(sets),
        reps: sets.reduce(function (t, s) { return t + (s.reps || 0); }, 0)
      };
    },

    /* "3 x 10 @ 40 kg" style line for one exercise's sets. */
    describeSets: function (sets, units) {
      if (!sets.length) return '';
      var parts = sets.map(function (s) {
        if (s.duration_s) return KD.timer.span(s.duration_s);
        var w = s.weight ? ' @ ' + KD.units.format(s.weight, units) : '';
        return (s.reps || 0) + w;
      });
      // Collapse identical sets: "10 @ 40 kg" x3 -> "3 x 10 @ 40 kg".
      var same = parts.every(function (p) { return p === parts[0]; });
      return same ? (parts.length > 1 ? parts.length + ' x ' : '') + parts[0] : parts.join(', ');
    },

    /* Sets grouped by session, newest session first. */
    bySession: function (sets) {
      var map = {};
      sets.forEach(function (s) { (map[s.session_id] = map[s.session_id] || []).push(s); });
      return Object.keys(map).map(function (id) {
        var list = map[id].sort(function (a, b) { return a.set_no - b.set_no; });
        return { session_id: id, at: list[list.length - 1].done_at, sets: list };
      }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    },

    /* Monday-start week key, "2026-11-23". */
    weekKey: function (iso) {
      var d = new Date(iso);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
  };
})();
