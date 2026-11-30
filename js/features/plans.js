/* Workout plans: saved workouts you can look over, edit and start later.
 * Planning never starts the clock; only KD.plans.start does.
 *
 * workout_templates row: id, owner_id, name, goal, level, est_minutes,
 *   equipment[], origin ('library' starter or 'user'), items[], created_at,
 *   updated_at. items[]: id, exercise_key, name, sets, reps, duration_s, rest_s
 * Starters from data/starter-workouts.json use the same shape (read only).
 */
(function () {
  var KD = window.KD;
  var U = KD.util;

  function normItem(it) {
    var ex = KD.library.get(it.exercise_key);
    var timed = ex ? KD.library.isTimed(ex) : !!it.duration_s;
    var d = KD.prefs.values;
    return {
      id: it.id || U.uuid(),
      exercise_key: it.exercise_key,
      name: it.name || (ex ? ex.name : it.exercise_key),
      sets: it.sets || d.sets,
      reps: timed ? null : (it.reps || d.reps),
      duration_s: timed ? (it.duration_s || d.timedSeconds) : null,
      rest_s: it.rest_s || d.restSeconds
    };
  }

  function refresh(t) {
    t.est_minutes = t.items.length ? KD.planMath.minutes(t.items) : 0;
    t.equipment = KD.planMath.equipment(t.items, KD.library.get);
    return t;
  }

  var P = KD.plans = {
    isStarter: function (id) { return String(id).indexOf('starter-') === 0; },

    list: function () {
      return KD.db.all('workout_templates').then(function (l) {
        return l.sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; });
      });
    },

    /* A saved plan, a starter, "session:<id>" (a past workout to repeat), or
     * "program:<id>:<week>:<day>" (a workout from a program, with targets). */
    find: function (id) {
      if (String(id).indexOf('program:') === 0) return KD.programs.find(id);
      if (P.isStarter(id)) {
        return KD.library.starters().then(function (list) {
          var s = list.filter(function (x) { return x.id === id; })[0];
          return s ? refresh(Object.assign({}, s, { items: s.items.map(normItem), readonly: true })) : null;
        });
      }
      if (String(id).indexOf('session:') === 0) {
        return KD.db.get('sessions', id.slice(8)).then(function (s) {
          if (!s) return null;
          return refresh({ id: id, name: s.name, origin: 'user', readonly: true, from_session: s.id,
            template_id: s.template_id, items: s.items.map(function (it) { return normItem(Object.assign({}, it, { id: null })); }) });
        });
      }
      return KD.db.get('workout_templates', id);
    },

    create: function (fields) {
      var t = refresh(Object.assign({
        id: U.uuid(), owner_id: null, name: 'My workout', goal: null, level: null,
        origin: 'user', items: []
      }, fields || {}));
      t.items = t.items.map(normItem);
      refresh(t);
      KD.usage && KD.usage.track('plan_create', { exercises: t.items.length });
      return KD.db.put('workout_templates', t);
    },

    /* An editable copy of a starter or past workout. */
    copy: function (src) {
      return P.create({ name: src.name, goal: src.goal || null, level: src.level || null,
        items: src.items.map(function (it) { return Object.assign({}, it, { id: null }); }) });
    },

    save: function (t) { return KD.db.put('workout_templates', refresh(t)); },
    remove: function (id) { return KD.db.del('workout_templates', id); },

    addExercise: function (t, key) {
      if (!KD.library.get(key)) return Promise.resolve(t);
      t.items.push(normItem({ exercise_key: key }));
      return P.save(t);
    },

    /* The only way a plan becomes a running workout: starts the clock. */
    start: function (t) {
      KD.feedback.unlock();
      return KD.workout.start({
        name: t.name,
        template_id: t.program ? null : t.readonly ? (t.template_id || (P.isStarter(t.id) ? t.id : null)) : t.id,
        program: t.program || null,
        items: t.items
      });
    }
  };
})();
