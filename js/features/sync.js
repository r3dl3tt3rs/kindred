/* Supabase sync. Local first: the device is always written first, and the
 * outbox (js/core/db.js) remembers every change until the server has it.
 *
 * push: drains the outbox oldest first. Changes are collapsed to the latest
 *       per row, uploaded per table in dependency order (plans, sessions,
 *       sets; deletes the other way round), and removed from the outbox only
 *       once the server accepts them. Any failure leaves the rest queued.
 * pull: brings the member's own setup answers, settings, plans, programs, sessions, sets,
 *       goals, weigh-ins and your posts down, so a new
 *       device, a reinstall or a new app gets everything back. Every table is
 *       read page by page (PAGE rows, ordered by id) until a page comes back
 *       empty, so nothing is cut off at the server's row limit. Rows with changes still
 *       queued, and the workout in progress, are never overwritten.
 *       Plans, programs and workouts that are gone from the server (deleted
 *       on another device) are removed here too, unless they still have
 *       changes queued. The count is kept in state.lastRemoved.
 *
 * events: usage events (js/features/usage.js) go after the outbox, from their
 *       own queue, and are never pulled. A failure there keeps them queued
 *       and does not stop the backup.
 *
 * Settings (user_settings, js/core/prefs.js) are merged key by key, newest
 * change wins, both ways: before upload with the server's row, and on pull.
 * They go last, so workouts still upload if 006_user_settings.sql has not run.
 *
 * Runs only for signed-in members, a few seconds after each change, when the
 * app opens or comes back online, and from Settings.
 */
(function () {
  var KD = window.KD;
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var ORDER = ['athlete_profiles', 'workout_templates', 'programs', 'sessions', 'session_sets', 'user_settings'];
  // Tables added by later SQL files go after everything else, so a database
  // that has not run that file yet still takes workouts and settings.
  var LATE = ['goals', 'weigh_ins', 'posts'];
  var PAGE = 500;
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
    athlete_profiles: function (r, uid) {
      var out = { user_id: uid, created_at: r.created_at, updated_at: r.updated_at };
      KD.athlete.FIELDS.forEach(function (k) { out[k] = r[k] == null ? null : r[k]; });
      out.equipment = r.equipment || [];
      out.limits = r.limits || [];
      return out;
    },
    user_settings: function (r, uid) {
      return { user_id: uid, prefs: r.prefs || {}, share: r.share || {}, stamps: r.stamps || {},
        created_at: r.created_at, updated_at: r.updated_at };
    },
    programs: function (r, uid) {
      return { id: r.id, owner_id: uid, name: r.name, status: r.status, data: r.data || {},
        started_at: r.started_at || null, ended_at: r.ended_at || null, created_at: r.created_at, updated_at: r.updated_at };
    },
    goals: function (r, uid) {
      return { id: r.id, owner_id: uid, kind: r.kind, title: r.title, target: r.target || {}, progress: r.progress || {},
        public: r.public || {}, visibility: r.visibility || 'members', status: r.status || 'active',
        starts_on: r.starts_on, due_on: r.due_on || null, achieved_at: r.achieved_at || null,
        created_at: r.created_at, updated_at: r.updated_at };
    },
    // Your posts: workouts and notes. Goal-hit posts are made by the database.
    posts: function (r, uid) {
      var note = r.kind === 'note';
      return { id: r.id, user_id: uid, kind: note ? 'note' : 'workout', session_id: note ? null : r.session_id, caption: r.caption || null,
        body: r.body || {}, visibility: r.visibility || 'members', created_at: r.created_at, updated_at: r.updated_at };
    },
    weigh_ins: function (r, uid) {
      return { id: r.id, user_id: uid, weight_kg: Math.round(r.weight_kg * 100) / 100, measured_at: r.measured_at,
        created_at: r.created_at, updated_at: r.updated_at };
    },
    sessions: function (r, uid) {
      return { id: r.id, user_id: uid, template_id: UUID.test(r.template_id || '') ? r.template_id : null,
        program_id: UUID.test(r.program_id || '') ? r.program_id : null,
        program_phase: r.program_phase == null ? null : r.program_phase,
        program_week: r.program_week == null ? null : r.program_week,
        program_day: r.program_day == null ? null : r.program_day,
        name: r.name, items: r.items || [], status: r.status, started_at: r.started_at, paused_at: r.paused_at || null,
        paused_seconds: int(r.paused_seconds) || 0, ended_at: r.ended_at || null, active_seconds: int(r.active_seconds),
        effort: r.effort || null, notes: r.notes || null, created_at: r.created_at, updated_at: r.updated_at };
    },
    session_sets: function (r) {
      return { id: r.id, session_id: r.session_id, item_id: r.item_id || null, exercise_key: r.exercise_key,
        exercise_name: r.exercise_name || null, set_no: r.set_no, reps: int(r.reps),
        weight: r.weight == null ? null : Math.round(r.weight * 100) / 100,
        duration_s: int(r.duration_s), distance_m: r.distance_m == null ? null : r.distance_m,
        rir: r.rir == null ? null : int(r.rir), done_at: r.done_at,
        created_at: r.created_at, updated_at: r.updated_at };
    }
  };

  /* Server row -> local row, where they differ. */
  var FROM_SERVER = {
    athlete_profiles: function (r) { var x = Object.assign({}, r, { id: 'me' }); delete x.user_id; return x; },
    user_settings: function (r) { var x = Object.assign({}, r, { id: 'me' }); delete x.user_id; return x; },
    sessions: function (r) { return Object.assign({}, r, { cursor: 0, rest_until: null }); },
    goals: function (r) { var x = Object.assign({}, r); delete x.owner_id; return x; },
    // numeric columns can come back as strings
    weigh_ins: function (r) { var x = Object.assign({}, r, { weight_kg: Number(r.weight_kg) }); delete x.user_id; return x; }
  };
  // Tables whose server key is not "id".
  var KEY = { athlete_profiles: 'user_id', user_settings: 'user_id' };

  function check(res) {
    if (res && res.error) {
      var msg = res.error.message || 'Sync error';
      // The app is newer than the database: a numbered SQL file has not been run yet.
      if (/schema cache|does not exist|PGRST20[45]|42P01|42703/.test(msg + ' ' + res.error.code)) {
        msg = 'The Kindred database needs an update (see supabase/README.md). Everything is safe on this phone meanwhile.';
      }
      var e = new Error(msg); e.code = res.error.code; throw e;
    }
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
          if (table === 'user_settings' && live.length) return pushSettings(rows[0]).then(function () { return finish(); });
          function finish() {
            sent += live.length;
            var done = [];
            liveKeys.concat(gone).forEach(function (k) { done = done.concat(seqs[k]); });
            return KD.db.outboxDone(done);
          }
          var send = live.length ? sb.from(table).upsert(live).then(function (res) {
            // A session can point at a plan the server never saw (deleted first).
            if (res.error && table === 'sessions' && res.error.code === '23503') {
              live.forEach(function (r) { r.template_id = null; r.program_id = null; });
              return sb.from(table).upsert(live);
            }
            return res;
          }).then(check) : Promise.resolve();
          return send.then(finish);
        });
      }

      function deletes(table) {
        var ks = keys.filter(function (k) { return latest[k].table === table && latest[k].op === 'delete'; });
        if (!ks.length) return Promise.resolve();
        var ids = ks.map(function (k) { return latest[k].row_id; });
        if (KEY[table]) ids = [uid];
        return sb.from(table).delete().in(KEY[table] || 'id', ids).then(check).then(function () {
          sent += ids.length;
          var done = [];
          ks.forEach(function (k) { done = done.concat(seqs[k]); });
          return KD.db.outboxDone(done);
        });
      }

      var chain = Promise.resolve();
      ORDER.forEach(function (t) { chain = chain.then(function () { return upserts(t); }); });
      ORDER.slice().reverse().forEach(function (t) { chain = chain.then(function () { return deletes(t); }); });
      LATE.forEach(function (t) { chain = chain.then(function () { return upserts(t).then(function () { return deletes(t); }); }); });
      return chain.then(function () { return sent; });
    });
  }

  /* Settings: merge with the server's row (newest change per key wins),
   * upload the result and keep it here too. */
  function serverSettings(sb, uid) {
    return sb.from('user_settings').select('*').eq('user_id', uid).maybeSingle().then(check)
      .then(function (r) { return r ? FROM_SERVER.user_settings(r) : null; });
  }
  function keepSettings(merged) {
    // Re-read: a change made while this ran is merged in, not lost.
    return KD.db.get('user_settings', KD.prefs.ID).then(function (now) {
      var row = KD.prefs.merge(now, merged);
      if (now && KD.prefs.same(now, row)) return false;
      row.updated_at = (now && now.updated_at) || merged.updated_at;
      return KD.db.putRaw('user_settings', [row]).then(function () { KD.prefs.adopt(row); return true; });
    });
  }
  function pushSettings(local) {
    var sb = KD.cloud.client(), uid = KD.cloud.state.user.id;
    return serverSettings(sb, uid).then(function (srv) {
      var merged = KD.prefs.merge(local, srv);
      return sb.from('user_settings').upsert([TO_SERVER.user_settings(merged, uid)]).then(check)
        .then(function () { return keepSettings(merged); })
        .then(function (changed) { if (changed) S.state.prefsChanged = true; });
    });
  }

  /* Every row a query matches, PAGE at a time. make() builds a fresh query.
   * Stops only on an empty page, so a server row limit smaller than PAGE
   * cannot end the read early. */
  function every(make, key) {
    var out = [];
    function next(from) {
      return make().order(key || 'id').range(from, from + PAGE - 1).then(check).then(function (rows) {
        rows = rows || [];
        out = out.concat(rows);
        return rows.length ? next(from + rows.length) : out;
      });
    }
    return next(0);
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
        rows = rows.map(FROM_SERVER[table] || function (r) { return r; });
        return Promise.all(rows.map(function (r) { return KD.db.get(table, r.id); })).then(function (locals) {
          var take = rows.filter(function (r, i) {
            if (queued[table + '/' + r.id] || r.id === activeId || r.session_id === activeId) return false;
            var l = locals[i];
            return !l || (r.updated_at && (!l.updated_at || Date.parse(r.updated_at) > Date.parse(l.updated_at)));
          });
          return KD.db.putRaw(table, take).then(function () { return take.length; });
        });
      }

      // Reads are complete (every() pages to the end), so a row missing from
      // the server was deleted there.
      var removed = 0;
      function prune(table, rows) {
        var have = {};
        rows.forEach(function (r) { have[r.id] = true; });
        return KD.db.all(table).then(function (locals) {
          var gone = locals.filter(function (l) {
            return !have[l.id] && !queued[table + '/' + l.id] && l.id !== activeId && (table !== 'athlete_profiles');
          }).map(function (l) { return l.id; });
          removed += gone.length;
          return KD.db.delRaw(table, gone).then(function () { return gone; });
        });
      }

      var got = 0;
      function table(name, col, removeGone) {
        return function () {
          return every(function () { return sb.from(name).select('*').eq(col, uid); }, KEY[name])
            .then(function (rows) {
              rows = rows || [];
              return merge(name, rows).then(function (n) { got += n; return removeGone ? prune(name, rows) : null; });
            });
        };
      }
      return Promise.resolve()
        .then(table('athlete_profiles', 'user_id'))
        .then(table('workout_templates', 'owner_id', true))
        .then(table('programs', 'owner_id', true))
        .then(function () { return every(function () { return sb.from('sessions').select('*').eq('user_id', uid); }); })
        .then(function (sessions) {
          sessions = sessions || [];
          return merge('sessions', sessions).then(function (n) {
            got += n;
            // A workout deleted elsewhere takes its sets with it.
            return prune('sessions', sessions).then(function (gone) {
              if (!gone.length) return;
              var g = {};
              gone.forEach(function (id) { g[id] = true; });
              return KD.db.all('session_sets').then(function (all) {
                return KD.db.delRaw('session_sets', all.filter(function (x) { return g[x.session_id] && !queued['session_sets/' + x.id]; }).map(function (x) { return x.id; }));
              });
            });
          }).then(function () {
            var ids = sessions.map(function (s) { return s.id; });
            return chunk(ids, 100).reduce(function (p, part) {
              return p.then(function () {
                return every(function () { return sb.from('session_sets').select('*').in('session_id', part); })
                  .then(function (rows) { return merge('session_sets', rows || []); }).then(function (n2) { got += n2; });
              });
            }, Promise.resolve());
          });
        }).then(function () {
          // Settings last: a database without 006_user_settings.sql still restores workouts.
          if (queued['user_settings/' + KD.prefs.ID]) return;
          return serverSettings(sb, uid).then(function (srv) {
            if (!srv) return;
            return keepSettings(srv).then(function (changed) { if (changed) { got++; S.state.prefsChanged = true; } });
          });
        })
        // Goals and weigh-ins last (008_goals.sql).
        .then(table('goals', 'owner_id', true))
        .then(table('weigh_ins', 'user_id', true))
        // Your workout posts and notes (posts exist since 008).
        .then(function () {
          return every(function () { return sb.from('posts').select('*').eq('user_id', uid).in('kind', ['workout', 'note']); }).then(function (rows) {
            rows = rows || [];
            return merge('posts', rows).then(function (n) { got += n; return prune('posts', rows); });
          });
        })
        .then(function () { S.state.lastRemoved = removed; return got + removed; });
    });
  }

  var S = KD.sync = {
    state: { syncing: false, lastSync: null, error: null, pending: 0 },
    listeners: [],
    onChange: function (fn) { S.listeners.push(fn); },

    /* Only once this phone's data belongs to the signed-in account (js/features/account.js). */
    enabled: function () { return KD.cloud.configured() && KD.cloud.isMember() && KD.account.mine(); },
    every: every,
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
        // Usage events (js/features/usage.js): their own queue, never blocks a backup.
        .then(function () { return KD.usage ? KD.usage.send(KD.cloud.client(), KD.cloud.state.user.id) : 0; })
        .then(function (n) { result.events = n || 0; })
        .then(function () { return opts.pull === false ? 0 : pull(); })
        .then(function (n) { result.got = n || 0; return S.pending(); })
        .then(function (left) {
          status({ syncing: false, lastSync: new Date().toISOString(), error: null, pending: left, lastGot: result.got, lastRemoved: opts.pull === false ? 0 : S.state.lastRemoved });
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
