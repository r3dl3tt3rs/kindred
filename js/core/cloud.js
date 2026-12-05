/* Supabase connection: sign-in and profile.
 *
 * Sign-in is by email: the email carries a one-time code ({{ .Token }}, 6 to
 * 10 digits, set in the Supabase dashboard) that the person types into the
 * app. A code works in the installed app, where a tapped link would sign in
 * the browser instead (on iPhone the two keep separate storage). Older
 * emails had a link; the app still accepts it pasted in.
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
  var INVITE_KEY = 'kindred-invite';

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
        if (!user) { C.state.profile = null; C.state.canInvite = false; emit(); return; }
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
        return C.loadRights();
      }).then(function () { return C.state.profile; });
    },

    /* Can this person invite? Asks can_invite() (supabase/014_invite_levels.sql),
     * which says yes or no, never the level. Before 014 has run: admins only. */
    loadRights: function () {
      C.state.canInvite = false;
      if (!C.isMember()) return Promise.resolve(false);
      return C.client().rpc('can_invite').then(function (res) {
        C.state.canInvite = res && !res.error ? res.data === true : C.isAdmin();
        return C.state.canInvite;
      }, function () { C.state.canInvite = C.isAdmin(); return C.state.canInvite; });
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
        return C.loadRights();
      }).then(function () {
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

    /* Admins and Ambassadors can invite (the database refuses everyone else). */
    canInvite: function () { return C.isMember() && (C.isAdmin() || C.state.canInvite === true); },

    /* Invites */
    /* Opens the invite landing page (js/views/join.js). Older links went
     * straight to #account?invite=, which still works. */
    inviteLink: function (code) {
      return location.origin + location.pathname + '#join?invite=' + encodeURIComponent(code);
    },

    /* An invite code from a join link, kept on this device until it is used.
     * On iPhone the home screen app does not share storage with the browser,
     * so the landing page also shows the code to copy (js/views/join.js). */
    savedInvite: function () { try { return localStorage.getItem(INVITE_KEY) || ''; } catch (e) { return ''; } },
    keepInvite: function (code) {
      try { if (code) localStorage.setItem(INVITE_KEY, String(code).trim().slice(0, 60)); else localStorage.removeItem(INVITE_KEY); } catch (e) {}
    },
    /* The invite code in pasted text: the whole invite message, the link or
     * the code alone. '' when there is none. */
    findInvite: function (text) {
      var t = String(text || '');
      var m = t.match(/invite=([^&\s#]+)/) || t.match(/\bkindred-[a-z0-9]{6,12}\b/i);
      var c = m ? m[1] || m[0] : t.trim();
      try { c = decodeURIComponent(c).trim(); } catch (e) { c = c.trim(); }
      if (/^kindred-/i.test(c)) c = c.toLowerCase();   // codes are lower case; phones capitalise
      return /^\S{4,60}$/.test(c) && !/^https?:/i.test(c) ? c : '';
    },

    /* What the landing page may know before sign-in: { status: 'open' |
     * 'used' | 'expired' | 'unknown', from: inviter's first name }, or null
     * when it cannot tell (offline, or supabase/019_onboarding.sql not run). */
    invitePreview: function (code) {
      var sb = C.client();
      if (!sb || !code) return Promise.resolve(null);
      return sb.rpc('invite_preview', { invite_code: code }).then(function (res) {
        return res && !res.error && res.data ? res.data : null;
      }, function () { return null; });
    },

    /* Admin Members list, newest first, a page at a time (cursor: the last
     * row's joined and id). Rows: { id, name, avatar_path, level, joined,
     * last_seen, visits, seconds, workouts, invited_by, disabled }. */
    members: function (cursor, size) {
      if (!C.isAdmin()) return Promise.reject(new Error('Admins only.'));
      return C.client().rpc('admin_members', { before_at: cursor ? cursor.joined : null, before_id: cursor ? cursor.id : null, page_size: size || 50 }).then(function (res) {
        if (res && res.error && /schema cache|PGRST202|admin_members/.test(res.error.message + ' ' + res.error.code)) {
          throw new Error('Members needs the latest database update: run supabase/019_onboarding.sql.');
        }
        return fail(res) || [];
      });
    },

    /* A new single-use code that lasts 30 days. note: who it is for.
     * level: what the invite makes them (KD.config.inviteLevels); only admins
     * choose, every other invite is a Member invite. */
    createInvite: function (note, level) {
      if (!C.canInvite()) return Promise.reject(new Error('Invites are not open to you.'));
      var ABC = 'abcdefghjkmnpqrstuvwxyz23456789';   // no look-alike letters
      var bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      var code = 'kindred-' + Array.prototype.map.call(bytes, function (b) { return ABC[b % ABC.length]; }).join('');
      var row = { code: code, role: 'member', level: C.isAdmin() && level === 'ambassador' ? 'ambassador' : 'member',
        created_by: C.state.user.id,
        expires_at: new Date(Date.now() + KD.config.inviteDays * 86400000).toISOString() };
      if (note) row.note = String(note).trim().slice(0, 60);
      function insert(r) {
        return C.client().from('invites').insert(r).then(function (res) {
          var e = res && res.error;
          if (!e || !/schema cache|PGRST204|42703|column/.test(e.message + ' ' + e.code)) return res;
          // A column from a later SQL file is missing: invite without it, if that changes nothing that matters.
          var miss = /level/.test(e.message) ? 'level' : /note/.test(e.message) ? 'note' : null;
          if (miss === 'level' && r.level !== 'member') throw new Error('Run supabase/014_invite_levels.sql before making Ambassador invites.');
          if (!miss || !(miss in r)) return res;
          var less = Object.assign({}, r);
          delete less[miss];
          return insert(less);
        });
      }
      return insert(row).then(fail).then(function () { KD.usage && KD.usage.track('invite_create'); return row; });
    },

    /* Invites with who used them: [{ code, note, level, created_at, expires_at,
     * used_at, used_by, joined_name, made_by }]. Admins see every invite,
     * Ambassadors their own. */
    listInvites: function () {
      if (!C.canInvite()) return Promise.resolve([]);
      var sb = C.client();
      var q = sb.from('invites').select('*');
      if (!C.isAdmin()) q = q.eq('created_by', C.state.user.id);
      return q.then(fail).then(function (rows) {
        rows = rows || [];
        var ids = [];
        rows.forEach(function (r) { [r.used_by, r.created_by].forEach(function (x) { if (x && ids.indexOf(x) < 0) ids.push(x); }); });
        return (ids.length ? sb.from('profiles').select('id,display_name').in('id', ids).then(fail) : Promise.resolve([])).then(function (people) {
          var names = {};
          (people || []).forEach(function (p) { names[p.id] = p.display_name; });
          return rows.map(function (r) {
            return Object.assign({}, r, {
              joined_name: r.used_by ? (names[r.used_by] || 'A member') : null,
              made_by: r.created_by && r.created_by !== C.state.user.id ? (names[r.created_by] || 'A member') : null
            });
          }).sort(function (a, b) { return (a.created_at || '') < (b.created_at || '') ? 1 : -1; });
        });
      });
    },

    /* --- Levels (admins only; member_levels is unreadable to anyone else) --- */

    /* A member's level: 'admin', 'ambassador' or 'member'. */
    levelOf: function (id) {
      if (!C.isAdmin()) return Promise.reject(new Error('Admins only.'));
      var sb = C.client();
      return sb.from('profiles').select('id,role').eq('id', id).maybeSingle().then(fail).then(function (p) {
        if (p && p.role === 'admin') return 'admin';
        return sb.from('member_levels').select('*').eq('user_id', id).maybeSingle().then(fail).then(function (l) {
          return l && l.level === 'ambassador' ? 'ambassador' : 'member';
        });
      });
    },

    setLevel: function (id, level) {
      if (!C.isAdmin()) return Promise.reject(new Error('Admins only.'));
      if (KD.config.inviteLevels.indexOf(level) < 0) return Promise.reject(new Error('Unknown level.'));
      return C.client().from('member_levels').upsert([{ user_id: id, level: level, set_by: C.state.user.id, updated_at: new Date().toISOString() }]).then(fail);
    },

    /* Everyone who can invite: [{ id, display_name, level }], admins first. */
    inviters: function () {
      if (!C.isAdmin()) return Promise.resolve([]);
      var sb = C.client();
      return Promise.all([
        sb.from('profiles').select('id,display_name,role').eq('role', 'admin').then(fail),
        sb.from('member_levels').select('user_id,level').eq('level', 'ambassador').then(fail)
      ]).then(function (got) {
        var amb = (got[1] || []).map(function (l) { return l.user_id; });
        return (amb.length ? sb.from('profiles').select('id,display_name,role').in('id', amb).then(fail) : Promise.resolve([])).then(function (people) {
          var admins = (got[0] || []).map(function (p) { return { id: p.id, display_name: p.display_name, level: 'admin' }; });
          var ambs = (people || []).filter(function (p) { return p.role !== 'admin'; })
            .map(function (p) { return { id: p.id, display_name: p.display_name, level: 'ambassador' }; });
          return admins.concat(ambs);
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
        C.state.user = null; C.state.profile = null; C.state.canInvite = false; emit();
      });
    }
  };
})();
