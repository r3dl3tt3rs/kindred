/* Planned-workout math. Pure functions, no DOM. */
(function () {
  var KD = window.KD;

  function itemWork(it) {
    var e = KD.config.estimate;
    return it.duration_s ? it.duration_s : (it.reps || KD.config.defaults.reps) * e.secondsPerRep;
  }

  KD.planMath = {
    /* Seconds for one item: work per set, rest between sets, setup time. */
    itemSeconds: function (it) {
      var sets = it.sets || 1;
      return KD.config.estimate.setupSeconds + sets * itemWork(it) + Math.max(0, sets - 1) * (it.rest_s || 0);
    },
    /* Whole workout, with one rest between exercises. */
    totalSeconds: function (items) {
      return items.reduce(function (t, it, i) {
        return t + KD.planMath.itemSeconds(it) + (i < items.length - 1 ? (it.rest_s || 0) : 0);
      }, 0);
    },
    minutes: function (items) { return Math.max(1, Math.round(KD.planMath.totalSeconds(items) / 60)); },
    totalSets: function (items) { return items.reduce(function (t, it) { return t + (it.sets || 0); }, 0); },

    /* Equipment from the exercises themselves, bodyweight last. */
    equipment: function (items, lookup) {
      var seen = {};
      items.forEach(function (it) {
        var ex = lookup(it.exercise_key);
        (ex ? ex.equipment : []).forEach(function (e) { seen[e] = true; });
      });
      var list = Object.keys(seen).filter(function (e) { return e !== 'none'; });
      if (!list.length && seen.none) list.push('none');
      return list;
    },

    /* "3 x 10 · rest 90 s" or "3 x 30 s · rest 45 s" */
    describeItem: function (it) {
      var work = it.duration_s && !it.reps ? it.duration_s + ' s' : (it.reps || 0) + ' reps';
      return it.sets + ' x ' + work + ' · rest ' + it.rest_s + ' s';
    }
  };
})();
