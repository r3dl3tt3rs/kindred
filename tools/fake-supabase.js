/* In-memory stand-in for supabase-js, injected by tools/test.js so tests
 * never touch a real project. Covers only the calls the app makes.
 * Server data lives in localStorage['fake-server'] so it survives reloads;
 * set window.KDFakeFail = true to make every server call fail. */
(function () {
  var CODE = '123456';
  function load() {
    try { return JSON.parse(localStorage.getItem('fake-server')) || null; } catch (e) { return null; }
  }
  function server() {
    var s = load() || { tables: { profiles: [], workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [], programs: [], user_settings: [], invites: [] },
      invites: { 'TEST-INVITE': { role: 'member', used_by: null }, 'TEST-ADMIN': { role: 'admin', used_by: null } }, users: {} };
    return s;
  }
  function save(s) { localStorage.setItem('fake-server', JSON.stringify(s)); }
  function uuidFor(email) {
    var h = 0;
    for (var i = 0; i < email.length; i++) h = (h * 31 + email.charCodeAt(i)) >>> 0;
    var x = ('00000000' + h.toString(16)).slice(-8);
    return x + '-0000-4000-8000-' + ('000000000000' + h.toString(16)).slice(-12);
  }
  function err(msg, code) { return { data: null, error: { message: msg, code: code } }; }

  window.KDFakeSupabase = function () {
    var listeners = [];
    function session() { try { return JSON.parse(localStorage.getItem('fake-session')); } catch (e) { return null; } }
    function setSession(s) {
      if (s) localStorage.setItem('fake-session', JSON.stringify(s)); else localStorage.removeItem('fake-session');
      listeners.forEach(function (fn) { fn(s ? 'SIGNED_IN' : 'SIGNED_OUT', s); });
    }

    function builder(table) {
      var q = { mode: 'select', filters: [], single: false, rows: null, fields: null, order: null, range: null };
      var b = {
        select: function () { q.mode = q.mode === 'select' ? 'select' : q.mode; return b; },
        eq: function (c, v) { q.filters.push(function (r) { return r[c] === v; }); return b; },
        in: function (c, list) { q.filters.push(function (r) { return list.indexOf(r[c]) >= 0; }); return b; },
        maybeSingle: function () { q.single = true; return b; },
        order: function (c) { q.order = c; return b; },
        range: function (from, to) { q.range = [from, to]; return b; },
        upsert: function (rows) { q.mode = 'upsert'; q.rows = rows; return b; },
        insert: function (row) { q.mode = 'insert'; q.rows = Array.isArray(row) ? row : [row]; return b; },
        update: function (f) { q.mode = 'update'; q.fields = f; return b; },
        delete: function () { q.mode = 'delete'; return b; },
        then: function (ok, bad) { return Promise.resolve().then(run).then(ok, bad); }
      };
      function run() {
        if (window.KDFakeFail) return err('Network request failed');
        var s = server(), t = s.tables[table] = s.tables[table] || [];
        var match = function (r) { return q.filters.every(function (f) { return f(r); }); };
        if (q.mode === 'upsert') {
          var now = new Date().toISOString();
          q.rows.forEach(function (row) {
            var rk = row.id != null ? 'id' : 'user_id';   // athlete_profiles is keyed by user_id
            var i = t.findIndex(function (r) { return r[rk] === row[rk]; });
            var copy = JSON.parse(JSON.stringify(row));
            copy.updated_at = now;
            if (i >= 0) t[i] = copy; else t.push(copy);
          });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'insert') {
          q.rows.forEach(function (row) { t.push(Object.assign({ created_at: new Date().toISOString(), used_by: null, used_at: null }, row)); });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'update') {
          if (table === 'profiles' && q.fields.handle) {
            var mine = t.filter(match)[0];
            if (t.some(function (r) { return r !== mine && r.handle === q.fields.handle; })) return err('duplicate key value violates unique constraint', '23505');
          }
          t.filter(match).forEach(function (r) { Object.assign(r, q.fields); });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'delete') {
          s.tables[table] = t.filter(function (r) { return !match(r); });
          save(s);
          return { data: null, error: null };
        }
        var rows = JSON.parse(JSON.stringify(t.filter(match)));
        if (q.order) rows.sort(function (a, c) { return String(a[q.order]) < String(c[q.order]) ? -1 : String(a[q.order]) > String(c[q.order]) ? 1 : 0; });
        // Like PostgREST: a range is cut to the server's row limit (window.KDFakeMaxRows, default 1000).
        var max = window.KDFakeMaxRows || 1000;
        if (q.range) rows = rows.slice(q.range[0], Math.min(q.range[1] + 1, q.range[0] + max));
        else rows = rows.slice(0, max);
        window.KDFakeReads = (window.KDFakeReads || 0) + 1;
        return { data: q.single ? (rows[0] || null) : rows, error: null };
      }
      return b;
    }

    /* Like supabase/007_delete_account.sql: refuse while photos remain, then
     * delete every row the caller owns (the cascade) and their invites. */
    function deleteAccount() {
      var sess = session();
      if (!sess) return Promise.resolve(err('Sign in first'));
      if (window.KDFakeNoDelete) return Promise.resolve(err('Could not find the function public.delete_my_account without parameters in the schema cache', 'PGRST202'));
      var id = sess.user.id;
      var f = {};
      try { f = JSON.parse(localStorage.getItem('fake-files')) || {}; } catch (e) {}
      if (Object.keys(f).some(function (k) { return k.indexOf('avatars/' + id + '/') === 0; })) return Promise.resolve(err('Your photos are still stored. Try again.', 'P0001'));
      var s = server(), t = s.tables;
      var mySessions = (t.sessions || []).filter(function (r) { return r.user_id === id; }).map(function (r) { return r.id; });
      Object.keys(t).forEach(function (name) {
        t[name] = t[name].filter(function (r) {
          if (name === 'profiles') return r.id !== id;
          if (name === 'session_sets') return mySessions.indexOf(r.session_id) < 0;
          if (name === 'invites') return r.created_by !== id && r.used_by !== id;
          return r.user_id !== id && r.owner_id !== id;
        });
      });
      Object.keys(s.invites).forEach(function (c) { if (s.invites[c].used_by === id) delete s.invites[c]; });
      s.deleted = (s.deleted || []).concat(id);
      save(s);
      return Promise.resolve({ data: null, error: null });
    }

    return {
      auth: {
        getSession: function () { return Promise.resolve({ data: { session: session() }, error: null }); },
        onAuthStateChange: function (fn) { listeners.push(fn); return { data: { subscription: { unsubscribe: function () {} } } }; },
        signInWithOtp: function (o) {
          if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
          window.KDFakeLastEmail = o.email;
          return Promise.resolve({ data: {}, error: null });
        },
        verifyOtp: function (o) {
          var email = o.email;
          if (o.token_hash) {
            // Links carry a hashed token; 'fakehash' stands for a fresh one.
            if (o.token_hash !== 'fakehash' || ['magiclink', 'signup', 'email'].indexOf(o.type) < 0) {
              return Promise.resolve(err('Email link is invalid or has expired'));
            }
            email = window.KDFakeLastEmail;
          } else if (o.token !== CODE) return Promise.resolve(err('Token has expired or is invalid'));
          var user = { id: uuidFor(email), email: email };
          var s = { user: user, access_token: 'fake' };
          localStorage.setItem('fake-session', JSON.stringify(s));
          setTimeout(function () { listeners.forEach(function (fn) { fn('SIGNED_IN', s); }); }, 0);
          return Promise.resolve({ data: { user: user, session: s }, error: null });
        },
        signOut: function () { setSession(null); return Promise.resolve({ error: null }); }
      },
      from: builder,
      // Storage: files kept as data URLs in localStorage['fake-files'].
      storage: {
        from: function (bucket) {
          function files() { try { return JSON.parse(localStorage.getItem('fake-files')) || {}; } catch (e) { return {}; } }
          return {
            upload: function (path, blob) {
              if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
              return new Promise(function (res) {
                var fr = new FileReader();
                fr.onload = function () { var f = files(); f[bucket + '/' + path] = fr.result; localStorage.setItem('fake-files', JSON.stringify(f)); res({ data: { path: path }, error: null }); };
                fr.readAsDataURL(blob);
              });
            },
            remove: function (paths) {
              var f = files(); paths.forEach(function (p) { delete f[bucket + '/' + p]; });
              localStorage.setItem('fake-files', JSON.stringify(f));
              return Promise.resolve({ data: [], error: null });
            },
            list: function (folder, opts) {
              if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
              var pre = bucket + '/' + folder + '/';
              var names = Object.keys(files()).filter(function (k) { return k.indexOf(pre) === 0; }).map(function (k) { return { name: k.slice(pre.length) }; });
              return Promise.resolve({ data: names.slice(0, (opts && opts.limit) || 100), error: null });
            },
            download: function (path) {
              var u = files()[bucket + '/' + path];
              if (!u) return Promise.resolve(err('Object not found'));
              return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return { data: b, error: null }; });
            },
            createSignedUrl: function (path) {
              var u = files()[bucket + '/' + path];
              return Promise.resolve(u ? { data: { signedUrl: u }, error: null } : err('Object not found'));
            }
          };
        }
      },
      rpc: function (name, args) {
        if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
        if (name === 'delete_my_account') return deleteAccount();
        if (name !== 'redeem_invite') return Promise.resolve(err('Unknown function'));
        var sess = session();
        if (!sess) return Promise.resolve(err('Sign in first'));
        var s = server();
        var me = s.tables.profiles.filter(function (p) { return p.id === sess.user.id; })[0];
        if (me) return Promise.resolve({ data: me, error: null });
        var code = String(args.invite_code).trim();
        var inv = s.invites[code] || (s.tables.invites || []).filter(function (r) { return r.code === code; })[0];
        if (!inv || inv.used_by || (inv.expires_at && Date.parse(inv.expires_at) < Date.now())) return Promise.resolve(err('That invite code is not valid or was already used'));
        me = { id: sess.user.id, display_name: args.name, role: inv.role, disabled: false, units: 'kg', visibility: 'members', handle: null, bio: null, avatar_path: null };
        s.tables.profiles.push(me);
        inv.used_by = sess.user.id;
        inv.used_at = new Date().toISOString();
        save(s);
        return Promise.resolve({ data: me, error: null });
      }
    };
  };
})();
