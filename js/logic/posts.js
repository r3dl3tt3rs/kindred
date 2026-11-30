/* What a workout post says. Pure functions, no DOM.
 *
 * KD.posts.body(session, sets, earlier) -> the summary friends see in
 * posts.body (supabase/009_timeline.sql). Only these fields leave the phone:
 *   { v, name, seconds, sets, volume_kg, exercises [{ name, sets, weight, reps,
 *     duration_s, best }], more }
 * Never notes, effort, how sets felt, or anything about the body. earlier:
 * sets from other workouts, to mark a new heaviest weight (best).
 */
(function () {
  var KD = window.KD;
  var MAX = 8;   // exercises listed; the rest are counted in "more"

  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  /* The set that best shows the exercise: heaviest, then most reps, then longest. */
  function top(list) {
    return list.reduce(function (b, x) {
      if (!b) return x;
      if ((x.weight || 0) !== (b.weight || 0)) return (x.weight || 0) > (b.weight || 0) ? x : b;
      if ((x.reps || 0) !== (b.reps || 0)) return (x.reps || 0) > (b.reps || 0) ? x : b;
      return (x.duration_s || 0) > (b.duration_s || 0) ? x : b;
    }, null);
  }

  KD.posts = {
    MAX: MAX,

    body: function (s, sets, earlier) {
      var heaviest = {};
      (earlier || []).forEach(function (x) {
        if (x.session_id === s.id || !x.weight) return;
        heaviest[x.exercise_key] = Math.max(heaviest[x.exercise_key] || 0, x.weight);
      });
      var by = {}, order = [];
      sets.forEach(function (x) {
        var k = x.item_id || x.exercise_key;
        if (!by[k]) { by[k] = []; order.push(k); }
        by[k].push(x);
      });
      // Keep the workout's own order of exercises.
      var pos = {};
      (s.items || []).forEach(function (it, i) { pos[it.id] = i; });
      order.sort(function (a, b) { return (pos[a] == null ? 99 : pos[a]) - (pos[b] == null ? 99 : pos[b]); });
      var volume = 0;
      sets.forEach(function (x) { if (x.weight && x.reps) volume += x.weight * x.reps; });
      var exercises = order.map(function (k) {
        var list = by[k], t = top(list);
        var e = { name: clip(t.exercise_name || 'Exercise', 60), sets: list.length };
        if (t.weight) e.weight = Math.round(t.weight * 100) / 100;
        if (t.reps) e.reps = t.reps;
        if (t.duration_s) e.duration_s = t.duration_s;
        if (t.weight && heaviest[t.exercise_key] && t.weight > heaviest[t.exercise_key]) e.best = true;
        return e;
      });
      return {
        v: 1,
        name: clip(s.name || 'Workout', 80),
        seconds: Math.max(0, Math.round(s.active_seconds || 0)),
        sets: sets.length,
        volume_kg: Math.round(volume),
        exercises: exercises.slice(0, MAX),
        more: Math.max(0, exercises.length - MAX)
      };
    },

    /* "3 min ago", "2 h ago", "Yesterday", "Mon 24 Nov". */
    ago: function (iso, now) {
      var t = Date.parse(iso), n = now || Date.now();
      var s = Math.max(0, Math.round((n - t) / 1000));
      if (s < 60) return 'Just now';
      if (s < 3600) return Math.floor(s / 60) + ' min ago';
      if (s < 86400) return Math.floor(s / 3600) + ' h ago';
      var d = new Date(t), today = new Date(n);
      var y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
      if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) return 'Yesterday';
      return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    }
  };
})();
