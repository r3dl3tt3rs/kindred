/* User preferences, kept in the settings store and held in memory once loaded.
 * Later these become columns on the profiles row (units, goals, equipment...). */
(function () {
  var KD = window.KD;
  var KEY = 'prefs';

  KD.prefs = {
    values: Object.assign({}, KD.config.defaults),

    load: function () {
      return KD.db.setting(KEY, {}).then(function (saved) {
        KD.prefs.values = Object.assign({}, KD.config.defaults, saved || {});
        return KD.prefs.values;
      });
    },
    get: function (k) { return KD.prefs.values[k]; },
    set: function (k, v) {
      KD.prefs.values[k] = v;
      var saved = {};
      Object.keys(KD.prefs.values).forEach(function (key) {
        if (KD.prefs.values[key] !== KD.config.defaults[key]) saved[key] = KD.prefs.values[key];
      });
      return KD.db.setSetting(KEY, saved);
    }
  };
})();
