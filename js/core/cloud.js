/* Supabase connection: sign-in and profile.
 *
 * Sign-in is by email. Tapping the emailed link on an iPhone opens Safari,
 * not the installed app, so the app also accepts the link pasted in (it
 * reads the one-time token from it) or a 6-digit code, when the project's
 * email template includes {{ .Token }} (needs custom SMTP on the free plan).
 *
 * Privacy: the email address is only for signing in. It lives in Supabase
 * auth, which other members can never read, and the app shows it only to its
 * owner, masked (maskEmail). Profile photos are in a private bucket.
 *
 * Signing in is not membership: a person becomes a member by redeeming an
 * invite code (redeem_invite in supabase/003_accounts.sql), which creates
 * their profiles row. The database rules (RLS) refuse everything else.
 */
(function () {
  var KD = window.KD;
  var client = null;
  var listeners = [];
  var signed = {};   // avatar path -> { url, until }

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

    /* The link from the email, pasted into the app. It carries a one-time
     * token (hashed) and its type; verifying it here signs in this app. */
    verifyLink: function (text) {
      var m = String(text).match(/https?:\/\/\S+/);
      if (!m) return Promise.reject(new Error('That does not look like the link from the email.'));
      var url;
      try { url = new URL(m[0].replace(/[>"')\]]+$/, '')); } catch (e) { return Promise.reject(new Error('That link could not be read. Copy it again.')); }
      var hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
      var tokenHash = url.searchParams.get('token_hash') || url.searchParams.get('token') || hashParams.get('token_hash');
      var type = url.searchParams.get('type') || hashParams.get('type') || 'magiclink';
      if (!tokenHash) return Promise.reject(new Error('That link has no sign-in token. Copy the link from the newest email.'));
      return C.client().auth.verifyOtp({ token_hash: tokenHash, type: type }).then(function (res) {
        if (res && res.error) throw new Error(/expired|invalid/i.test(res.error.message)
          ? 'That link has expired or was already used (opening it in Safari uses it up). Ask for a new email and paste the link without opening it.'
          : res.error.message);
        var data = res.data;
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

    /* "a•••@example.com": enough for the owner to recognise, nothing more. */
    maskEmail: function (email) {
      var m = String(email || '').match(/^(.)[^@]*(@.+)$/);
      return m ? m[1] + '\u2022\u2022\u2022' + m[2] : '';
    },

    updateProfile: function (fields) {
      if (!C.isMember()) return Promise.resolve(null);
      return C.client().from('profiles').update(fields).eq('id', C.state.user.id).then(function (res) {
        if (res && res.error && (res.error.code === '23505' || /duplicate|unique/i.test(res.error.message))) {
          throw new Error('That handle is taken. Try another.');
        }
        if (res && res.error && /schema cache|PGRST204|42703/.test(res.error.message + res.error.code)) {
          throw new Error('This needs the latest database update (see supabase/README.md).');
        }
        if (res && res.error && /check constraint|23514/.test(res.error.message + res.error.code)) {
          throw new Error('That does not fit: check the length and characters.');
        }
        fail(res);
        Object.assign(C.state.profile, fields);
        emit();
        return C.state.profile;
      });
    },

    /* Upload a profile photo (a small JPEG blob) and point the profile at it.
     * Each upload gets a new name so phones never show a stale cached photo. */
    uploadAvatar: function (blob) {
      if (!C.isMember()) return Promise.reject(new Error('Join Kindred first.'));
      var uid = C.state.user.id;
      var old = C.state.profile.avatar_path;
      var path = uid + '/avatar-' + Date.now() + '.jpg';
      var bucket = C.client().storage.from('avatars');
      return bucket.upload(path, blob, { contentType: 'image/jpeg', upsert: true, cacheControl: '3600' }).then(function (res) {
        if (res && res.error) throw new Error(/bucket|not found/i.test(res.error.message)
          ? 'Photos need the latest database update (see supabase/README.md).' : res.error.message);
        KD.usage && KD.usage.track('photo_set');
        return C.updateProfile({ avatar_path: path });
      }).then(function (p) {
        if (old && old !== path) bucket.remove([old]).catch(function () {});
        return p;
      });
    },

    removeAvatar: function () {
      var old = C.state.profile && C.state.profile.avatar_path;
      if (!old) return Promise.resolve(C.state.profile);
      return C.updateProfile({ avatar_path: null }).then(function (p) {
        C.client().storage.from('avatars').remove([old]).catch(function () {});
        return p;
      });
    },

    /* A short-lived link to a profile photo, or null. Cached for most of its life. */
    avatarUrl: function (profile) {
      var path = profile && profile.avatar_path;
      if (!path || !C.client()) return Promise.resolve(null);
      var hit = signed[path];
      if (hit && hit.until > Date.now()) return Promise.resolve(hit.url);
      return C.client().storage.from('avatars').createSignedUrl(path, 3600).then(function (res) {
        var url = res && res.data && res.data.signedUrl;
        if (url) signed[path] = { url: url, until: Date.now() + 50 * 60000 };
        return url || null;
      }, function () { return null; });
    },

    isAdmin: function () { return C.isMember() && C.state.profile.role === 'admin'; },

    /* Invites (admins only; the database refuses everyone else). */
    inviteLink: function (code) {
      return location.origin + location.pathname + '#account?invite=' + encodeURIComponent(code);
    },

    /* A new single-use code that lasts 30 days. note: who it is for. */
    createInvite: function (note) {
      if (!C.isAdmin()) return Promise.reject(new Error('Only admins can invite.'));
      var ABC = 'abcdefghjkmnpqrstuvwxyz23456789';   // no look-alike letters
      var bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      var code = 'kindred-' + Array.prototype.map.call(bytes, function (b) { return ABC[b % ABC.length]; }).join('');
      var row = { code: code, role: 'member', created_by: C.state.user.id,
        expires_at: new Date(Date.now() + KD.config.inviteDays * 86400000).toISOString() };
      if (note) row.note = String(note).trim().slice(0, 60);
      var invites = function (r) { return C.client().from('invites').insert(r); };
      return invites(row).then(function (res) {
        // Before 005_invite_notes.sql has run there is no note column: invite anyway.
        if (res && res.error && row.note && /note|schema cache|PGRST204|42703/.test(res.error.message + res.error.code)) {
          delete row.note;
          return invites(row);
        }
        return res;
      }).then(fail).then(function () { KD.usage && KD.usage.track('invite_create'); return row; });
    },

    /* Invites with who used them: [{ code, note, created_at, expires_at, used_at, used_by, joined_name }] */
    listInvites: function () {
      if (!C.isAdmin()) return Promise.resolve([]);
      var sb = C.client();
      return sb.from('invites').select('*').then(fail).then(function (rows) {
        rows = rows || [];
        var ids = rows.map(function (r) { return r.used_by; }).filter(Boolean);
        return (ids.length ? sb.from('profiles').select('id,display_name').in('id', ids).then(fail) : Promise.resolve([])).then(function (people) {
          var names = {};
          (people || []).forEach(function (p) { names[p.id] = p.display_name; });
          return rows.map(function (r) { return Object.assign({}, r, { joined_name: r.used_by ? (names[r.used_by] || 'A member') : null }); })
            .sort(function (a, b) { return (a.created_at || '') < (b.created_at || '') ? 1 : -1; });
        });
      });
    },

    cancelInvite: function (code) {
      return C.client().from('invites').delete().eq('code', code).then(fail);
    },

    /* opts.scope 'local': forget the session here only (the account is gone). */
    signOut: function (opts) {
      var sb = C.client();
      return (sb ? sb.auth.signOut(opts) : Promise.resolve()).then(function () {
        C.state.user = null; C.state.profile = null; emit();
      });
    }
  };
})();
