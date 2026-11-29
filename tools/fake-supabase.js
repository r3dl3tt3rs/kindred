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
    var s = load() || { tables: { profiles: [], workout_templates: [], sessions: [], session_sets: [] },
      invites: { 'TEST-INVITE': { role: 'member', used_by: null } }, users: {} };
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
      var q = { mode: 'select', filters: [], single: false, rows: null, fields: null };
      var b = {
        select: function () { q.mode = q.mode === 'select' ? 'select' : q.mode; return b; },
        eq: function (c, v) { q.filters.push(function (r) { return r[c] === v; }); return b; },
        in: function (c, list) { q.filters.push(function (r) { return list.indexOf(r[c]) >= 0; }); return b; },
        maybeSingle: function () { q.single = true; return b; },
        upsert: function (rows) { q.mode = 'upsert'; q.rows = rows; return b; },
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
            var i = t.findIndex(function (r) { return r.id === row.id; });
            var copy = JSON.parse(JSON.stringify(row));
            copy.updated_at = now;
            if (i >= 0) t[i] = copy; else t.push(copy);
          });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'update') {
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
        return { data: q.single ? (rows[0] || null) : rows, error: null };
      }
      return b;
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
      rpc: function (name, args) {
        if (name !== 'redeem_invite') return Promise.resolve(err('Unknown function'));
        var sess = session();
        if (!sess) return Promise.resolve(err('Sign in first'));
        var s = server();
        var me = s.tables.profiles.filter(function (p) { return p.id === sess.user.id; })[0];
        if (me) return Promise.resolve({ data: me, error: null });
        var inv = s.invites[String(args.invite_code).trim()];
        if (!inv || inv.used_by) return Promise.resolve(err('That invite code is not valid or was already used'));
        me = { id: sess.user.id, display_name: args.name, role: inv.role, disabled: false, units: 'kg' };
        s.tables.profiles.push(me);
        inv.used_by = sess.user.id;
        save(s);
        return Promise.resolve({ data: me, error: null });
      }
    };
  };
})();
