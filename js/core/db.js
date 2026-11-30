/* Local store on IndexedDB. Local first: every read and write hits the device.
 *
 * Stores mirror the Supabase tables in supabase/001_schema.sql, with the same
 * column names, so sync can be added without reshaping data:
 *   sessions       one workout actually done (or in progress)
 *   session_sets   one logged set
 *   workout_templates  saved plans (items inline; template_items on sync)
 *   athlete_profiles  setup answers (one row, id 'me'; user_id on the server)
 *   programs       phased training programs
 *   user_settings  your preferences and share switches (one row, id 'me';
 *                  user_id on the server), see js/core/prefs.js
 *   goals          goals you set (js/features/goals.js)
 *   weigh_ins      your weigh-ins, for body weight goals
 *   posts          your workout posts on the timeline (id = the session's id)
 *   settings       device-only key/value pairs (nothing personal; the old
 *                  'prefs' key is moved into user_settings once)
 *   outbox         pending writes for the future Supabase sync, in order
 *   events         usage events waiting to be sent (js/features/usage.js);
 *                  a queue of its own, sent and removed by sync, never pulled
 *
 * Writes to synced tables stamp updated_at and append to the outbox in the
 * same transaction, so nothing done offline can be lost before sync exists.
 */
(function () {
  var KD = window.KD;
  var NAME = 'kindred';
  var VERSION = 7;
  var SYNCED = { sessions: true, session_sets: true, workout_templates: true, athlete_profiles: true, programs: true, user_settings: true, goals: true, weigh_ins: true, posts: true };
  var dbp = null;

  function req(r) {
    return new Promise(function (res, rej) {
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function done(tx) {
    return new Promise(function (res, rej) {
      tx.oncomplete = function () { res(); };
      tx.onerror = tx.onabort = function () { rej(tx.error); };
    });
  }

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = function () {
        var db = r.result;
        // Additive only: new stores and indexes, never reshape old ones.
        if (!db.objectStoreNames.contains('sessions')) {
          var s = db.createObjectStore('sessions', { keyPath: 'id' });
          s.createIndex('status', 'status');
          s.createIndex('started_at', 'started_at');
        }
        if (!db.objectStoreNames.contains('session_sets')) {
          var ss = db.createObjectStore('session_sets', { keyPath: 'id' });
          ss.createIndex('session_id', 'session_id');
          ss.createIndex('exercise_key', 'exercise_key');
        }
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('workout_templates')) {
          db.createObjectStore('workout_templates', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('athlete_profiles')) db.createObjectStore('athlete_profiles', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('programs')) db.createObjectStore('programs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('user_settings')) db.createObjectStore('user_settings', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('goals')) db.createObjectStore('goals', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('weigh_ins')) db.createObjectStore('weigh_ins', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }

  function tx(stores, mode) {
    return open().then(function (db) { return db.transaction(stores, mode || 'readonly'); });
  }

  KD.db = {
    open: open,
    synced: SYNCED,

    get: function (store, id) {
      return tx([store]).then(function (t) { return req(t.objectStore(store).get(id)); });
    },
    all: function (store) {
      return tx([store]).then(function (t) { return req(t.objectStore(store).getAll()); });
    },
    byIndex: function (store, index, value) {
      return tx([store]).then(function (t) { return req(t.objectStore(store).index(index).getAll(value)); });
    },

    /* Insert or replace rows. Synced tables get updated_at and an outbox entry. */
    put: function (store, rows) {
      rows = Array.isArray(rows) ? rows : [rows];
      var synced = !!SYNCED[store];
      var stores = synced ? [store, 'outbox'] : [store];
      return tx(stores, 'readwrite').then(function (t) {
        var now = KD.util.nowIso();
        rows.forEach(function (row) {
          if (synced) {
            row.created_at = row.created_at || now;
            row.updated_at = now;
            t.objectStore('outbox').add({ table: store, op: 'upsert', row_id: row.id, at: now });
          }
          t.objectStore(store).put(row);
        });
        return done(t).then(function () {
          if (synced && KD.sync) KD.sync.soon();
          return rows.length === 1 ? rows[0] : rows;
        });
      });
    },

    /* Write rows exactly as given: no stamps, no outbox. Used by sync when
     * bringing rows down from the server. */
    putRaw: function (store, rows) {
      return tx([store], 'readwrite').then(function (t) {
        rows.forEach(function (row) { t.objectStore(store).put(row); });
        return done(t);
      });
    },

    /* Remove rows without queueing a delete. Used by sync when a row was
     * deleted on another device. */
    delRaw: function (store, ids) {
      if (!ids.length) return Promise.resolve();
      return tx([store], 'readwrite').then(function (t) {
        ids.forEach(function (id) { t.objectStore(store).delete(id); });
        return done(t);
      });
    },

    /* Remove handled outbox entries by their seq numbers. */
    outboxDone: function (seqs) {
      if (!seqs.length) return Promise.resolve();
      return tx(['outbox'], 'readwrite').then(function (t) {
        seqs.forEach(function (s) { t.objectStore('outbox').delete(s); });
        return done(t);
      });
    },

    del: function (store, id) {
      var synced = !!SYNCED[store];
      var stores = synced ? [store, 'outbox'] : [store];
      return tx(stores, 'readwrite').then(function (t) {
        t.objectStore(store).delete(id);
        if (synced) t.objectStore('outbox').add({ table: store, op: 'delete', row_id: id, at: KD.util.nowIso() });
        return done(t).then(function () { if (synced && KD.sync) KD.sync.soon(); });
      });
    },

    /* Settings are simple key/value pairs. */
    setting: function (key, fallback) {
      return KD.db.get('settings', key).then(function (r) { return r ? r.value : fallback; });
    },
    setSetting: function (key, value) {
      return KD.db.put('settings', { key: key, value: value });
    },

    /* Everything on the device, for backup. */
    dump: function () {
      var names = ['sessions', 'session_sets', 'workout_templates', 'athlete_profiles', 'programs', 'user_settings', 'goals', 'weigh_ins', 'posts', 'settings', 'outbox'];
      return Promise.all(names.map(KD.db.all)).then(function (lists) {
        var out = { app: 'kindred', schema: VERSION, savedAt: KD.util.nowIso() };
        names.forEach(function (n, i) { out[n] = lists[i]; });
        return out;
      });
    },

    /* Empty stores without queueing anything (an account leaving this phone). */
    clear: function (stores) {
      return tx(stores, 'readwrite').then(function (t) {
        stores.forEach(function (n) { t.objectStore(n).clear(); });
        return done(t);
      });
    },

    /* Put saved outbox entries back in the queue, in their order. */
    requeue: function (entries) {
      if (!entries.length) return Promise.resolve();
      return tx(['outbox'], 'readwrite').then(function (t) {
        entries.forEach(function (e) { var x = Object.assign({}, e); delete x.seq; t.objectStore('outbox').add(x); });
        return done(t);
      });
    },

    erase: function () {
      return open().then(function (db) {
        db.close(); dbp = null;
        return req(indexedDB.deleteDatabase(NAME));
      });
    }
  };
})();
