/* Your preferences: units, rest, sound, the share switches on Profile, lifts
 * on the Dashboard (tracked) and machines whose weight varies (varies).
 *
 * Kept in the synced user_settings store (one row, id 'me'; user_id on the
 * server, supabase/006_user_settings.sql), so a new phone or a new app gets
 * them back on sign-in. Held in memory once loaded (KD.prefs.values).
 *
 * Row: { id: 'me', prefs: { key: value }, share: { item: bool },
 *        stamps: { 'units': iso, 'share.age': iso, 'tracked.<exercise>': iso } }
 * Only what you changed is stored; anything else is the default in config.
 * Every change has a timestamp, so two devices merge key by key (newest
 * wins) instead of one replacing the other (KD.prefs.merge, used by sync).
 * The switch maps (share, tracked, varies) merge one switch at a time.
 *
 * Before version 0.13 these lived on the device only, in the settings store
 * ('prefs'). They are moved into user_settings once, then upload on sync. */
(function () {
  var KD = window.KD;
  var ID = 'me';
  var MAPS = { share: true, tracked: true, varies: true, notify: true };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /* JSON with object keys sorted, for comparing rows. */
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function blank() { return { id: ID, prefs: {}, share: {}, stamps: {} }; }
  function norm(row) {
    row = row ? clone(row) : blank();
    row.id = ID;
    row.prefs = row.prefs || {};
    row.share = row.share || {};
    row.stamps = row.stamps || {};
    return row;
  }

  /* 'units' -> row.prefs.units, 'share.age' -> row.share.age,
   * 'tracked.<key>' -> row.prefs.tracked[<key>]. Split at the first dot only. */
  function split(path) {
    var i = path.indexOf('.');
    return i < 0 ? [path, null] : [path.slice(0, i), path.slice(i + 1)];
  }
  function has(row, path) {
    var p = split(path);
    if (p[0] === 'share') return p[1] != null && p[1] in row.share;
    if (!(p[0] in row.prefs)) return false;
    return p[1] == null || (row.prefs[p[0]] != null && p[1] in row.prefs[p[0]]);
  }
  function read(row, path) {
    var p = split(path);
    if (p[0] === 'share') return row.share[p[1]];
    return p[1] == null ? row.prefs[p[0]] : (row.prefs[p[0]] || {})[p[1]];
  }
  function write(row, path, v) {
    var p = split(path);
    if (p[0] === 'share') { row.share[p[1]] = v; return; }
    if (p[1] == null) { row.prefs[p[0]] = v; return; }
    row.prefs[p[0]] = Object.assign({}, row.prefs[p[0]] || {});
    row.prefs[p[0]][p[1]] = v;
  }
  /* Every stored value's path, stamped or not. */
  function paths(row) {
    var out = {};
    Object.keys(row.stamps).forEach(function (k) { if (has(row, k)) out[k] = true; });
    Object.keys(row.share).forEach(function (k) { out['share.' + k] = true; });
    Object.keys(row.prefs).forEach(function (k) {
      if (MAPS[k] && row.prefs[k] && typeof row.prefs[k] === 'object') {
        Object.keys(row.prefs[k]).forEach(function (s) { out[k + '.' + s] = true; });
      } else out[k] = true;
    });
    return Object.keys(out);
  }

  /* Defaults with the row's values on top. */
  function values(row) {
    var d = KD.config.defaults;
    var out = clone(d);
    Object.keys(row.prefs).forEach(function (k) {
      out[k] = MAPS[k] ? Object.assign({}, d[k] || {}, row.prefs[k] || {}) : clone(row.prefs[k]);
    });
    out.share = Object.assign({}, d.share, row.share);
    return out;
  }

  /* Old device-only prefs (a diff from the defaults) -> a stamped row. */
  function fromLegacy(old) {
    var row = blank(), now = KD.util.nowIso();
    Object.keys(old).forEach(function (k) {
      var v = old[k];
      if ((MAPS[k] || k === 'share') && v && typeof v === 'object') {
        Object.keys(v).forEach(function (s) { write(row, k + '.' + s, v[s]); row.stamps[k + '.' + s] = now; });
      } else { write(row, k, v); row.stamps[k] = now; }
    });
    return row;
  }

  var P = KD.prefs = {
    ID: ID,
    values: Object.assign({}, KD.config.defaults),

    load: function () {
      return KD.db.get('user_settings', ID).then(function (row) {
        if (row) return row;
        // First run of 0.13 on a device that already has settings: move them
        // into the synced store (queued, so they upload on the next sync).
        return KD.db.setting('prefs', null).then(function (old) {
          if (!old || typeof old !== 'object' || !Object.keys(old).length) return null;
          return KD.db.put('user_settings', fromLegacy(old));
        });
      }).then(function (row) {
        P.values = values(norm(row));
        return P.values;
      });
    },

    get: function (k) { return P.values[k]; },

    /* Set one preference. For the switch maps (share, tracked, varies) pass
     * the whole map; only the switches that changed get a new stamp. */
    set: function (k, v) {
      return KD.db.get('user_settings', ID).then(function (row) {
        row = norm(row);
        var now = KD.util.nowIso();
        if (MAPS[k] && v && typeof v === 'object') {
          var cur = P.values[k] || {};
          Object.keys(v).forEach(function (s) {
            if (v[s] === cur[s]) return;
            write(row, k + '.' + s, v[s]);
            row.stamps[k + '.' + s] = now;
          });
        } else {
          write(row, k, v);
          row.stamps[k] = now;
        }
        P.values = values(row);
        KD.usage && KD.usage.track('setting_change', { key: k });
        return KD.db.put('user_settings', row);
      });
    },

    /* Merge two rows key by key: the newer stamp wins, a ≥ b on a tie. */
    merge: function (a, b) {
      a = norm(a); b = norm(b);
      var out = norm(Object.assign({}, a, { prefs: {}, share: {}, stamps: {} }));
      var all = {};
      paths(a).concat(paths(b)).forEach(function (k) { all[k] = true; });
      Object.keys(all).forEach(function (k) {
        var inA = has(a, k), inB = has(b, k);
        var ta = a.stamps[k] || '', tb = b.stamps[k] || '';
        var src = !inB ? a : !inA ? b : (tb > ta ? b : a);
        write(out, k, clone(read(src, k) === undefined ? null : read(src, k)));
        if (src.stamps[k]) out.stamps[k] = src.stamps[k];
      });
      if (b.created_at && (!a.created_at || b.created_at < a.created_at)) out.created_at = b.created_at;
      return out;
    },

    /* Same settings? (ignores row timestamps) */
    same: function (a, b) {
      a = norm(a); b = norm(b);
      return stable([a.prefs, a.share, a.stamps]) === stable([b.prefs, b.share, b.stamps]);
    },

    /* Use a row that sync wrote. */
    adopt: function (row) { P.values = values(norm(row)); return P.values; }
  };
})();
