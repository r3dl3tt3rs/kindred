/* Your account on this phone: whose data it holds, signing out, downloading
 * everything the server keeps for you, and deleting the account.
 *
 * Whose data: the device setting 'owner' is the account the local data
 * belongs to.
 *   - No owner (used signed out, or saved before 0.14): the first account to
 *     sign in takes it, so workouts logged before signing in back up.
 *   - Another account: its changes that have not backed up yet are put aside
 *     on this phone ('stash:<id>'), its data is cleared, and the new account's
 *     comes down from the server. The put-aside changes come back and upload
 *     the next time that account signs in here.
 * Sync waits until this is settled (mine()), so one account's workouts are
 * never uploaded into another's.
 *
 * Signing out backs up first, then clears this phone the same way.
 *
 * Deleting the account removes the photos (Storage allows that only through
 * its API), then calls delete_my_account() (supabase/007_delete_account.sql),
 * which deletes the sign-in and, by cascade, every row the person owns. The
 * server refuses while photos remain.
 */
(function () {
  var KD = window.KD;
  var STORES = Object.keys(KD.db.synced).concat('outbox', 'events');
  var claimed = null;    // account whose data this phone holds, once checked
  var claiming = null;   // { uid, p }

  // Every server table with a person's rows: [table, owner column, key to page by].
  var MINE = [
    ['profiles', 'id', 'id'], ['athlete_profiles', 'user_id', 'user_id'], ['user_settings', 'user_id', 'user_id'],
    ['workout_templates', 'owner_id'], ['programs', 'owner_id'], ['sessions', 'user_id'], ['plans', 'user_id'],
    ['gyms', 'user_id'], ['live_status', 'user_id', 'user_id'], ['posts', 'user_id'], ['comments', 'user_id'],
    ['likes', 'user_id', 'post_id'], ['invites', 'created_by', 'code'], ['goals', 'owner_id'], ['weigh_ins', 'user_id'],
    ['profile_cards', 'user_id', 'user_id'], ['app_events', 'user_id'], ['notifications', 'user_id'],
    ['messages', 'sender_id'], ['blocks', 'blocker_id', 'blocked_id'],
    ['consents', 'user_id', 'version']
  ];

  function uid() { var u = KD.cloud.state.user; return u ? u.id : null; }
  function stashKey(id) { return 'stash:' + id; }

  function check(res) {
    if (res && res.error) {
      var msg = res.error.message || 'Something went wrong';
      if (/schema cache|could not find the function|PGRST202|42883/i.test(msg + ' ' + res.error.code)) {
        msg = 'This needs the latest database update (see supabase/README.md).';
      }
      throw new Error(msg);
    }
    return res ? res.data : null;
  }

  /* Put an account's changes that have not backed up aside, by row. */
  function stash(owner) {
    return KD.db.all('outbox').then(function (entries) {
      if (!entries.length || !owner) return 0;
      entries.sort(function (a, b) { return a.seq - b.seq; });
      var keys = {};
      entries.forEach(function (e) { keys[e.table + '/' + e.row_id] = e; });
      return Promise.all(Object.keys(keys).map(function (k) {
        return KD.db.get(keys[k].table, keys[k].row_id).then(function (r) { return [k, r || null]; });
      })).then(function (pairs) {
        return KD.db.setting(stashKey(owner), null).then(function (old) {
          var s = old || { entries: [], rows: {} };
          s.entries = s.entries.concat(entries);
          pairs.forEach(function (p) { s.rows[p[0]] = p[1]; });
          return KD.db.setSetting(stashKey(owner), s).then(function () { return entries.length; });
        });
      });
    });
  }

  /* Bring an account's put-aside changes back and queue them again. */
  function restore(id) {
    return KD.db.setting(stashKey(id), null).then(function (s) {
      if (!s) return 0;
      var byTable = {};
      Object.keys(s.rows).forEach(function (k) {
        var r = s.rows[k];
        if (!r) return;
        var t = k.slice(0, k.indexOf('/'));
        (byTable[t] = byTable[t] || []).push(r);
      });
      return Object.keys(byTable).reduce(function (p, t) {
        return p.then(function () { return KD.db.putRaw(t, byTable[t]); });
      }, Promise.resolve())
        .then(function () { return KD.db.requeue(s.entries); })
        .then(function () { return KD.db.del('settings', stashKey(id)); })
        .then(function () { return s.entries.length; });
    });
  }

  /* The account's data leaves this phone; what has not backed up is kept aside. */
  function leave(owner) {
    return stash(owner).then(function (n) {
      return KD.db.clear(STORES).then(function () { return KD.db.setSetting('owner', null); }).then(function () { return n; });
    });
  }

  function saveFile(name, data) {
    var blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    var a = KD.h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  function dataUrl(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  var A = KD.account = {
    /* True once this phone's data belongs to the signed-in account. */
    mine: function () { return !!claimed && claimed === uid(); },

    /* Settle whose data this phone holds. Resolves true when sync can run;
     * false when signed out, or when the page reloads with the new account. */
    claim: function () {
      var u = uid();
      if (!u) { claimed = null; return Promise.resolve(false); }
      if (claimed === u) return Promise.resolve(true);
      if (claiming && claiming.uid === u) return claiming.p;
      var p = KD.db.setting('owner', null).then(function (owner) {
        if (owner && owner !== u) {
          return leave(owner).then(function () { return KD.db.setSetting('owner', u); })
            .then(function () { return restore(u); })
            .then(function () { location.reload(); return false; });
        }
        return (owner ? Promise.resolve() : KD.db.setSetting('owner', u))
          .then(function () { return restore(u); })
          .then(function () { claimed = u; return true; });
      });
      claiming = { uid: u, p: p };
      p.then(function () { claiming = null; }, function () { claiming = null; });
      return p;
    },

    /* Back up, clear this phone and sign out. Resolves with the number of
     * changes that could not back up (kept aside for the next sign-in). */
    signOut: function () {
      if (KD.workout.current) return Promise.reject(new Error('Finish or end your workout first.'));
      var u = uid();
      return (KD.sync.enabled() ? KD.sync.run() : Promise.resolve())
        .then(function () { return KD.db.setting('owner', null); })
        .then(function (owner) { return leave(owner || u); })
        .then(function (left) {
          claimed = null;
          return KD.cloud.signOut().then(function () { return left; });
        });
    },

    /* Everything the server holds for this account, as one object. Backs up
     * first, so the file is current. A table that cannot be read is listed
     * under notRead, never left out silently. */
    collect: function () {
      var sb = KD.cloud.client(), u = uid();
      if (!sb || !u) return Promise.reject(new Error('Sign in first.'));
      if (navigator.onLine === false) return Promise.reject(new Error('You are offline. Connect to download your data.'));
      var out = { app: 'kindred', kind: 'account-data', appVersion: KD.VERSION, exportedAt: KD.util.nowIso(),
        account: { id: u, email: KD.cloud.maskEmail(KD.cloud.state.user.email) }, counts: {}, notRead: {}, tables: {}, photo: null };
      function read(t, col, key) {
        return KD.sync.every(function () { return sb.from(t).select('*').eq(col, u); }, key || 'id')
          .then(function (rows) { out.tables[t] = rows; out.counts[t] = rows.length; },
            function (e) { out.notRead[t] = e.message; });
      }
      return KD.sync.run()
        .then(function () { return KD.sync.pending(); })
        .then(function (n) { out.notBackedUp = n; })   // changes still only on this phone, not in the file
        .then(function () {
          return MINE.reduce(function (p, m) { return p.then(function () { return read(m[0], m[1], m[2]); }); }, Promise.resolve());
        }).then(function () {
          var ids = (out.tables.sessions || []).map(function (s) { return s.id; });
          var sets = [];
          var parts = [];
          for (var i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
          return parts.reduce(function (p, part) {
            return p.then(function () {
              return KD.sync.every(function () { return sb.from('session_sets').select('*').in('session_id', part); })
                .then(function (rows) { sets = sets.concat(rows); });
            });
          }, Promise.resolve()).then(function () { out.tables.session_sets = sets; out.counts.session_sets = sets.length; },
            function (e) { out.notRead.session_sets = e.message; });
        }).then(function () {
          var me = (out.tables.profiles || [])[0];
          if (!me || !me.avatar_path) return;
          return sb.storage.from('avatars').download(me.avatar_path).then(function (res) {
            if (!res || res.error || !res.data) throw new Error((res && res.error && res.error.message) || 'Photo not found');
            return dataUrl(res.data);
          }).then(function (url) { out.photo = { path: me.avatar_path, dataUrl: url }; },
            function (e) { out.notRead.photo = e.message; });
        }).then(function () { return out; });
    },

    download: function () {
      return A.collect().then(function (d) {
        KD.usage && KD.usage.track('data_download');
        saveFile('kindred-my-data-' + KD.util.nowIso().slice(0, 10) + '.json', d);
        return d;
      });
    },

    /* Delete the account on the server, then everything of it on this phone. */
    remove: function () {
      var sb = KD.cloud.client(), u = uid();
      if (!sb || !u) return Promise.reject(new Error('Sign in first.'));
      if (navigator.onLine === false) return Promise.reject(new Error('You are offline. Connect to delete your account.'));
      var bucket = sb.storage.from('avatars');
      // Remove the photos a page at a time until none are left.
      function photos(round) {
        return bucket.list(u, { limit: 100 }).then(check).then(function (files) {
          files = (files || []).filter(function (f) { return f && f.name; });
          if (!files.length || round > 50) return;
          return bucket.remove(files.map(function (f) { return u + '/' + f.name; })).then(check)
            .then(function () { return photos(round + 1); });
        });
      }
      return photos(0)
        .then(function () { return sb.rpc('delete_my_account'); }).then(check)
        .then(function () { return KD.db.clear(STORES); })
        .then(function () { return KD.db.del('settings', stashKey(u)); })
        .then(function () { return KD.db.setSetting('owner', null); })
        .then(function () { claimed = null; return KD.cloud.signOut({ scope: 'local' }).catch(function () {}); });
    }
  };
})();
