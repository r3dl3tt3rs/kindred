/* Setup answers: age, body stats, goal, schedule, equipment, limits.
 * Private: stored on the device (one row, id 'me') and in athlete_profiles,
 * which only the owner can read. Never shown to anyone else.
 *
 * athlete_profiles row: id ('me'), birth_year, sex, height_cm, weight_kg (kg),
 *   goal, experience, days_per_week, session_minutes, equipment[], limits[]
 */
(function () {
  var KD = window.KD;
  var saving = Promise.resolve();
  var ID = 'me';

  var A = KD.athlete = {
    FIELDS: ['birth_year', 'sex', 'height_cm', 'weight_kg', 'goal', 'experience', 'days_per_week',
      'session_minutes', 'equipment', 'limits'],

    get: function () { return KD.db.get('athlete_profiles', ID); },

    /* Has the person answered enough to make a program? */
    complete: function (row) {
      return !!(row && (row.sex === 'male' || row.sex === 'female') && row.goal && row.experience && row.days_per_week && row.session_minutes && row.equipment && row.equipment.length);
    },

    /* One save at a time: quick answers in a row (sex, then height) each
     * read the row the last one wrote, so none is lost. */
    save: function (fields) {
      var p = saving.then(function () { return A.get(); }).then(function (row) {
        row = Object.assign({ id: ID, equipment: [], limits: [] }, row || {});
        A.FIELDS.forEach(function (k) { if (k in fields) row[k] = fields[k]; });
        return KD.db.put('athlete_profiles', row);
      });
      saving = p.catch(function () {});
      return p;
    },

    /* The engine's view of the answers. */
    info: function (row) {
      var r = row || {};
      var info = {};
      A.FIELDS.forEach(function (k) { info[k] = r[k] == null ? null : r[k]; });
      info.equipment = (r.equipment || []).slice();
      info.limits = (r.limits || []).slice();
      info.goal = info.goal || 'general';
      info.experience = info.experience || 'beginner';
      info.days_per_week = info.days_per_week || 3;
      info.session_minutes = info.session_minutes || 45;
      return info;
    },

    /* The "where you train" choice that best matches saved equipment. */
    placeOf: function (equipment) {
      var have = {};
      (equipment || []).forEach(function (e) { have[e] = true; });
      var best = null;
      KD.config.training.places.forEach(function (p) {
        var all = p.equipment.every(function (e) { return have[e]; });
        if (all && (!best || p.equipment.length > best.equipment.length)) best = p;
      });
      return best ? best.id : null;
    }
  };
})();
