/* Supabase connection: sign-in and profile.
 *
 * Sign-in is a 6-digit code sent by email, typed into the app. A code works
 * inside the installed iPhone app; a magic link would open Safari instead.
 * The emailed link still works as a fallback when opened in the browser.
 *
 * Signing in is not membership: a person becomes a member by redeeming an
 * invite code (redeem_invite in supabase/003_accounts.sql), which creates
 * their profiles row. The database rules (RLS) refuse everything else.
 */
(function () {
  var KD = window.KD;
  var client = null;
  var listeners = [];

  function factory() {
    // Tests swap in a fake client; the app uses the vendored supabase-js.
    if (window.KDFakeSupabase) return window.KDFakeSupabase;
    return window.supabase && window.supabase.createClient;
  }

  function emit() { listeners.forEach(function (fn) { try { fn(C.state); } catch (e) { console.error(e); } }); }

  function fail(res) {
    if (res && res.error) throw new Error(res.error.message || String(res.error));
    return res ? res.data : null;
  }

  var C = KD.cloud = {
    /* user: auth user or null; profile: profiles row or null */
    state: { ready: false, user: null, profile: null },

    configured: function () { return !!(KD.config.supabase.url && KD.config.supabase.anonKey && factory()); },

    client: function () {
      if (!client && C.configured()) {
        client = factory()(KD.config.supabase.url, KD.config.supabase.anonKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'kindred-auth' }
        });
      }
      return client;
    },

    onChange: function (fn) { listeners.push(fn); },
    isMember: function () { return !!C.state.profile && !C.state.profile.disabled; },

    /* Called once at boot. Never blocks the app: offline or unconfigured is fine. */
    init: function () {
      var sb = C.client();
      if (!sb) { C.state.ready = true; return Promise.resolve(C.state); }
      sb.auth.onAuthStateChange(function (event, session) {
        var user = session ? session.user : null;
        var changed = (user && user.id) !== (C.state.user && C.state.user.id);
        C.state.user = user;
        if (!user) { C.state.profile = null; emit(); return; }
        // Supabase advises not to await other calls inside this callback.
        if (changed) setTimeout(function () { C.loadProfile().then(emit, emit); }, 0);
      });
      return sb.auth.getSession().then(function (res) {
        var session = res && res.data && res.data.session;
        C.state.user = session ? session.user : null;
        return C.state.user ? C.loadProfile().catch(function (e) { console.warn('Profile not loaded', e); }) : null;
      }).catch(function (e) { console.warn('Supabase not reachable', e); })
        .then(function () { C.state.ready = true; emit(); return C.state; });
    },

    loadProfile: function () {
      var u = C.state.user;
      if (!u) return Promise.resolve(null);
      return C.client().from('profiles').select('*').eq('id', u.id).maybeSingle().then(function (res) {
        C.state.profile = fail(res) || null;
        return C.state.profile;
      });
    },

    sendCode: function (email) {
      return C.client().auth.signInWithOtp({
        email: email,
        options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname }
      }).then(fail);
    },

    verifyCode: function (email, code) {
      return C.client().auth.verifyOtp({ email: email, token: String(code).replace(/\s+/g, ''), type: 'email' }).then(function (res) {
        var data = fail(res);
        C.state.user = data && data.user ? data.user : (data && data.session ? data.session.user : null);
        return C.loadProfile();
      }).then(function (p) { emit(); return p; });
    },

    redeem: function (code, name) {
      return C.client().rpc('redeem_invite', { invite_code: code, name: name }).then(function (res) {
        C.state.profile = fail(res);
        emit();
        return C.state.profile;
      });
    },

    updateProfile: function (fields) {
      if (!C.isMember()) return Promise.resolve(null);
      return C.client().from('profiles').update(fields).eq('id', C.state.user.id).then(function (res) {
        fail(res);
        Object.assign(C.state.profile, fields);
        emit();
        return C.state.profile;
      });
    },

    signOut: function () {
      var sb = C.client();
      return (sb ? sb.auth.signOut() : Promise.resolve()).then(function () {
        C.state.user = null; C.state.profile = null; emit();
      });
    }
  };
})();
