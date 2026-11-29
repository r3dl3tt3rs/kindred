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
