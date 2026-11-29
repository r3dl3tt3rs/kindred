/* Library adapter: free-exercise-db (public domain, Unlicense).
 * https://github.com/yuhonas/free-exercise-db
 *
 * Adapter contract (see the build spec, "Workout library (pluggable)"):
 *   meta            source name, licence, attribution, version
 *   fetchAll()      raw records from the source
 *   normalize(raw)  { exercise } or { skip: reason }
 *
 * This file runs in the browser (classic script on window.KD) and in Node
 * (tools/import-library.js loads it), so it must not touch the DOM.
 */
(function (root) {
  var KD = root.KD = root.KD || {};
  KD.library = KD.library || {};
  KD.library.sources = KD.library.sources || {};

  // Pin images and data to one commit so a change upstream never breaks the app.
  var COMMIT = 'f00c92c7dcf1216a928a52c3706c7ce8e2f71ed5';
  var BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/' + COMMIT + '/';

  var CATEGORY = {
    'strength': 'strength',
    'stretching': 'mobility',
    'plyometrics': 'plyometric',
    'powerlifting': 'powerlifting',
    'olympic weightlifting': 'olympic',
    'strongman': 'strongman',
    'cardio': 'cardio'
  };

  var EQUIPMENT = {
    'body only': 'none',
    'barbell': 'barbell',
    'dumbbell': 'dumbbell',
    'kettlebells': 'kettlebell',
    'cable': 'cable',
    'machine': 'machine',
    'bands': 'band',
    'medicine ball': 'medicine ball',
    'exercise ball': 'exercise ball',
    'foam roll': 'foam roller',
    'e-z curl bar': 'ez bar',
    'other': 'other'
  };

  var LEVEL = { beginner: 'beginner', intermediate: 'intermediate', expert: 'advanced' };

  var MUSCLES = ['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest',
    'forearms', 'glutes', 'hamstrings', 'lats', 'lower back', 'middle back', 'neck',
    'quadriceps', 'shoulders', 'traps', 'triceps'];

  function mapMuscles(list, notes) {
    var out = [];
    (list || []).forEach(function (m) {
      if (MUSCLES.indexOf(m) >= 0) out.push(m);
      else notes.push('unknown muscle "' + m + '" dropped');
    });
    return out;
  }

  var source = {
    meta: {
      source: 'free-exercise-db',
      name: 'Free Exercise DB',
      licence: 'Unlicense (public domain)',
      attribution: 'Exercise data and images from Free Exercise DB (github.com/yuhonas/free-exercise-db), public domain.',
      url: 'https://github.com/yuhonas/free-exercise-db',
      version: COMMIT
    },

    dataUrl: BASE + 'dist/exercises.json',

    fetchAll: function (fetchFn) {
      var f = fetchFn || root.fetch;
      return f(this.dataUrl).then(function (r) {
        if (!r.ok) throw new Error('free-exercise-db fetch failed: ' + r.status);
        return r.json();
      });
    },

    /* Returns { exercise, notes } or { skip: reason }. Notes list every
     * mapping that changed or dropped a value, so nothing is filtered silently. */
    normalize: function (raw) {
      if (!raw || !raw.id || !raw.name) return { skip: 'missing id or name' };
      var notes = [];
      var category = CATEGORY[raw.category];
      if (!category) { category = 'other'; notes.push('unknown category "' + raw.category + '" mapped to other'); }
      var equipment;
      if (raw.equipment == null) { equipment = 'none'; notes.push('no equipment listed, mapped to none'); }
      else if (EQUIPMENT[raw.equipment]) equipment = EQUIPMENT[raw.equipment];
      else { equipment = 'other'; notes.push('unknown equipment "' + raw.equipment + '" mapped to other'); }
      var level = LEVEL[raw.level];
      if (!level) { level = 'beginner'; notes.push('unknown level "' + raw.level + '" mapped to beginner'); }
      var primary = mapMuscles(raw.primaryMuscles, notes);
      var secondary = mapMuscles(raw.secondaryMuscles, notes);
      return {
        notes: notes,
        exercise: {
          key: 'free-exercise-db:' + raw.id,
          source: 'free-exercise-db',
          source_id: raw.id,
          name: String(raw.name).trim(),
          category: category,
          primary_muscles: primary,
          secondary_muscles: secondary,
          equipment: [equipment],
          level: level,
          mechanic: raw.mechanic || null,
          force: raw.force || null,
          instructions: (raw.instructions || []).map(function (s) { return String(s).trim(); }).filter(Boolean),
          image_urls: (raw.images || []).map(function (p) { return BASE + 'exercises/' + p; }),
          video_url: null
        }
      };
    }
  };

  KD.library.sources['free-exercise-db'] = source;
  if (typeof module !== 'undefined' && module.exports) module.exports = source;
})(typeof window !== 'undefined' ? window : globalThis);
