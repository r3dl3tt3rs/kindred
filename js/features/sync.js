/* Supabase sync. Local first: the device is always written first, and the
 * outbox (js/core/db.js) remembers every change until the server has it.
 *
 * push: drains the outbox oldest first. Changes are collapsed to the latest
 *       per row, uploaded per table in dependency order (plans, sessions,
 *       sets; deletes the other way round), and removed from the outbox only
 *       once the server accepts them. Any failure leaves the rest queued.
 * pull: brings the member's own plans, sessions and sets down, so a new
 *       device or a reinstall gets its history back. Rows with changes still
 *       queued, and the workout in progress, are never overwritten.
 *
 * Runs only for signed-in members, a few seconds after each change, when the
 * app opens or comes back online, and from Settings.
 */
(function () {
  var KD = window.KD;
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var ORDER = ['workout_templates', 'sessions', 'session_sets'];
  var timer = null;
  var running = null;

  function int(n) { return n == null ? null : Math.round(n); }

  /* Local row -> server row. Local-only fields (cursor, rest_until) stay home. */
  var TO_SERVER = {
    workout_templates: function (r, uid) {
      return { id: r.id, owner_id: uid, name: r.name, goal: r.goal || null, level: r.level || null,
        est_minutes: int(r.est_minutes), equipment: r.equipment || [], origin: 'user', items: r.items || [],
        created_at: r.created_at, updated_at: r.updated_at };
    },
    sessions: function (r, uid) {
      return { id: r.id, user_id: uid, template_id: UUID.test(r.template_id || '') ? r.template_id : null,
        name: r.name, items: r.items || [], status: r.status, started_at: r.started_at, paused_at: r.paused_at || null,
        paused_seconds: int(r.paused_seconds) || 0, ended_at: r.ended_at || null, active_seconds: int(r.active_seconds),
        effort: r.effort || null, notes: r.notes || null, created_at: r.created_at, updated_at: r.updated_at };
    },
    session_sets: function (r) {
      return { id: r.id, session_id: r.session_id, item_id: r.item_id || null, exercise_key: r.exercise_key,
        exercise_name: r.exercise_name || null, set_no: r.set_no, reps: int(r.reps),
        weight: r.weight == null ? null : Math.round(r.weight * 100) / 100,
        duration_s: int(r.duration_s), distance_m: r.distance_m == null ? null : r.distance_m, done_at: r.done_at,
        created_at: r.created_at, updated_at: r.updated_at };
    }
  };

  function check(res) {
    if (res && res.error) { var e = new Error(res.error.message || 'Sync error'); e.code = res.error.code; throw e; }
    return res ? res.data : null;
  }

  function status(fields) {
    Object.assign(S.state, fields);
    S.listeners.forEach(function (fn) { try { fn(S.state); } catch (e) {} });
  }

  function push() {
    var sb = KD.cloud.client(), uid = KD.cloud.state.user.id;
    return KD.db.all('outbox').then(function (entries) {
      if (!entries.length) return 0;
      entries.sort(function (a, b) { return a.seq - b.seq; });
      // Latest op per row wins; every seq for that row is cleared with it.
      var latest = {}, seqs = {};
      entries.forEach(function (e) {
        var k = e.table + '/' + e.row_id;
        latest[k] = e;
        (seqs[k] = seqs[k] || []).push(e.seq);
      });
      var keys = Object.keys(latest);
      var sent = 0;

      function upserts(table) {
        var ks = keys.filter(function (k) { return latest[k].table === table && latest[k].op === 'upsert'; });
        if (!ks.length) return Promise.resolve();
        return Promise.all(ks.map(function (k) { return KD.db.get(table, latest[k].row_id); })).then(function (rows) {
          var live = [], liveKeys = [], gone = [];
          rows.forEach(function (r, i) { if (r) { live.push(TO_SERVER[table](r, uid)); liveKeys.push(ks[i]); } else gone.push(ks[i]); });
          var send = live.length ? sb.from(table).upsert(live).then(function (res) {
            // A session can point at a plan the server never saw (deleted first).
            if (res.error && table === 'sessions' && res.error.code === '23503') {
              live.forEach(function (r) { r.template_id = null; });
              return sb.from(table).upsert(live);
            }
            return res;
          }).then(check) : Promise.resolve();
          return send.then(function () {
            sent += live.length;
            var done = [];
            liveKeys.concat(gone).forEach(function (k) { done = done.concat(seqs[k]); });
            return KD.db.outboxDone(done);
          });
        });
      }

      function deletes(table) {
        var ks = keys.filter(function (k) { return latest[k].table === table && latest[k].op === 'delete'; });
        if (!ks.length) return Promise.resolve();
        var ids = ks.map(function (k) { return latest[k].row_id; });
        return sb.from(table).delete().in('id', ids).then(check).then(function () {
          sent += ids.length;
          var done = [];
          ks.forEach(function (k) { done = done.concat(seqs[k]); });
          return KD.db.outboxDone(done);
        });
      }

      var chain = Promise.resolve();
      ORDER.forEach(function (t) { chain = chain.then(function () { return upserts(t); }); });
      ORDER.slice().reverse().forEach(function (t) { chain = chain.then(function () { return deletes(t); }); });
      return chain.then(function () { return sent; });
    });
  }

  function chunk(list, n) {
    var out = [];
    for (var i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
    return out;
  }

  function pull() {
    var sb = KD.cloud.client(), uid = KD.cloud.state.user.id;
    var activeId = KD.workout.current && KD.workout.current.id;
    return KD.db.all('outbox').then(function (pending) {
      var queued = {};
      pending.forEach(function (e) { queued[e.table + '/' + e.row_id] = true; });

      function merge(table, rows) {
        if (!rows.length) return Promise.resolve(0);
        return Promise.all(rows.map(function (r) { return KD.db.get(table, r.id); })).then(function (locals) {
          var take = rows.filter(function (r, i) {
            if (queued[table + '/' + r.id] || r.id === activeId || r.session_id === activeId) return false;
            var l = locals[i];
            return !l || (r.updated_at && (!l.updated_at || Date.parse(r.updated_at) > Date.parse(l.updated_at)));
          }).map(function (r) {
            var x = Object.assign({}, r);
            if (table === 'sessions') { x.cursor = 0; x.rest_until = null; }
            return x;
          });
          return KD.db.putRaw(table, take).then(function () { return take.length; });
        });
      }

      var got = 0;
      return sb.from('workout_templates').select('*').eq('owner_id', uid).then(check)
        .then(function (rows) { return merge('workout_templates', rows || []); }).then(function (n) { got += n; })
        .then(function () { return sb.from('sessions').select('*').eq('user_id', uid).then(check); })
        .then(function (sessions) {
          sessions = sessions || [];
          return merge('sessions', sessions).then(function (n) {
            got += n;
            var ids = sessions.map(function (s) { return s.id; });
            return chunk(ids, 100).reduce(function (p, part) {
              return p.then(function () {
                return sb.from('session_sets').select('*').in('session_id', part).then(check)
                  .then(function (rows) { return merge('session_sets', rows || []); }).then(function (n2) { got += n2; });
              });
            }, Promise.resolve());
          });
        }).then(function () { return got; });
    });
  }

  var S = KD.sync = {
    state: { syncing: false, lastSync: null, error: null, pending: 0 },
    listeners: [],
    onChange: function (fn) { S.listeners.push(fn); },

    enabled: function () { return KD.cloud.configured() && KD.cloud.isMember(); },
    pending: function () { return KD.db.all('outbox').then(function (l) { return l.length; }); },

    /* Push soon after a change, batching quick edits together. */
    soon: function () {
      if (!S.enabled()) return;
      clearTimeout(timer);
      timer = setTimeout(function () { S.run({ pull: false }); }, 3000);
    },

    /* opts.pull: also bring rows down (default true). */
    run: function (opts) {
      opts = opts || {};
      if (!S.enabled()) return Promise.resolve({ sent: 0, got: 0, skipped: true });
      if (navigator.onLine === false) {
        status({ error: 'Offline. Changes are saved on this phone and will sync later.' });
        return Promise.resolve({ offline: true });
      }
      if (running) return running;
      status({ syncing: true });
      var result = { sent: 0, got: 0 };
      running = push().then(function (n) { result.sent = n; })
        .then(function () { return opts.pull === false ? 0 : pull(); })
        .then(function (n) { result.got = n || 0; return S.pending(); })
        .then(function (left) {
          status({ syncing: false, lastSync: new Date().toISOString(), error: null, pending: left, lastGot: result.got });
          return result;
        }, function (e) {
          console.warn('Sync failed', e);
          return S.pending().then(function (left) {
            status({ syncing: false, error: e.message || 'Sync failed', pending: left });
            return Object.assign(result, { error: e.message });
          });
        }).then(function (r) { running = null; return r; });
      return running;
    }
  };

  window.addEventListener('online', function () { S.run({ pull: false }); });
  // Coming back to the app also checks for changes made on other devices.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') S.run();
  });
})();
