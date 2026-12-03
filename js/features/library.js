/* Exercise library. Reads the normalized data/exercises.json built by
 * tools/import-library.js; never the outside source directly. */
(function () {
  var KD = window.KD;
  var lib = KD.library = KD.library || {};
  var loading = null;
  var starters = null;

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  lib.load = function () {
    if (loading) return loading;
    loading = fetch(KD.config.library.file).then(function (r) {
      if (!r.ok) throw new Error('Could not load the exercise library (' + r.status + ')');
      return r.json();
    }).then(function (data) {
      lib.meta = data.meta;
      lib.list = data.exercises;
      lib.byKey = {};
      lib.list.forEach(function (e) {
        lib.byKey[e.key] = e;
        e._search = norm(e.name + ' ' + e.primary_muscles.join(' ') + ' ' + e.equipment.join(' '));
      });
      return lib;
    }).catch(function (e) { loading = null; throw e; });
    return loading;
  };

  lib.get = function (key) { return lib.byKey ? lib.byKey[key] : null; };

  lib.isTimed = function (ex) {
    return !!ex && (KD.config.timedCategories.indexOf(ex.category) >= 0 || KD.config.timedForces.indexOf(ex.force) >= 0);
  };

  /* Bodyweight moves (pull-ups, dips, push-ups): no equipment and counted in reps. */
  lib.isBodyweight = function (ex) {
    return !!ex && ex.equipment.length === 1 && ex.equipment[0] === 'none' && !lib.isTimed(ex);
  };

  /* Dumbbell lifts: the weight logged is one dumbbell, never the pair. */
  lib.perDumbbell = function (ex) {
    return !!ex && ex.equipment.indexOf('dumbbell') >= 0 && !lib.isTimed(ex) && !lib.isBodyweight(ex);
  };

  /* Exercises whose weight means different things on different machines
   * (Smith machines, cable stacks, plate-loaded machines). The owner sets
   * this per exercise; Smith machines start switched on. Kept in prefs
   * ('varies': { key: true|false }). */
  lib.canVary = function (ex) {
    return !!ex && !lib.isTimed(ex) && !lib.isBodyweight(ex) &&
      (/smith/i.test(ex.name) || ex.equipment.some(function (e) { return ['machine', 'cable', 'other'].indexOf(e) >= 0; }));
  };
  lib.varies = function (key) {
    var m = KD.prefs.get('varies') || {};
    if (m[key] != null) return !!m[key];
    var ex = lib.get(key);
    return !!ex && /smith/i.test(ex.name);
  };
  lib.setVaries = function (key, on) {
    var m = Object.assign({}, KD.prefs.get('varies') || {});
    m[key] = !!on;
    return KD.prefs.set('varies', m);
  };

  /* Lifts the Dashboard tracks: the core families in config (bench, squat,
   * deadlift) plus any lift the owner adds; any of them can be taken off.
   * Kept in prefs ('tracked': { key: true|false }). */
  function bare(key) { return String(key || '').replace(/^[^:]*:/, ''); }
  lib.coreOf = function (key) {
    var b = bare(key);
    return KD.config.coreLifts.filter(function (c) { return c.keys.indexOf(b) >= 0; })[0] || null;
  };
  lib.tracked = function (key) {
    var m = KD.prefs.get('tracked') || {};
    if (m[key] != null) return !!m[key];
    return !!lib.coreOf(key);
  };
  lib.setTracked = function (key, on) {
    var m = Object.assign({}, KD.prefs.get('tracked') || {});
    m[key] = !!on;
    return KD.prefs.set('tracked', m);
  };

  /* filters: { q, muscle, equipment, level, category } */
  lib.search = function (f) {
    f = f || {};
    var words = norm(f.q).split(' ').filter(Boolean);
    return lib.list.filter(function (e) {
      if (f.muscle && e.primary_muscles.indexOf(f.muscle) < 0) return false;
      if (f.equipment && e.equipment.indexOf(f.equipment) < 0) return false;
      if (f.level && e.level !== f.level) return false;
      if (f.category && e.category !== f.category) return false;
      for (var i = 0; i < words.length; i++) if (e._search.indexOf(words[i]) < 0) return false;
      return true;
    });
  };

  lib.starters = function () {
    if (starters) return Promise.resolve(starters);
    return fetch(KD.config.library.starterFile).then(function (r) { return r.json(); }).then(function (d) {
      starters = d.templates;
      return starters;
    });
  };
})();
