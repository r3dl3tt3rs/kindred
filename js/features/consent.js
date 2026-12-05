/* Agreeing to the Privacy Policy and Terms (KD.policy, js/core/policy.js).
 *
 * New members tick "I agree" on the join form; the agreement is saved once
 * they are a member. A member who has not agreed to the current version
 * (everyone who joined before it existed, or after the version goes up) is
 * sent to #agree before anything else, once, on their next open.
 *
 * Kept in two places:
 *  - the consents table (supabase/020_consent.sql): one row per member per
 *    version, with the time. Owner only, never changed. The record.
 *  - prefs 'agreed' { version, at } (synced): so the phone knows without
 *    asking the server, offline too. An agreement the server has not got yet
 *    (offline, or before 020 has run) is sent on the next check.
 *
 * The app never waits on the network: until the server has answered, nobody
 * is stopped. Only a member the server says has not agreed is asked. */
(function () {
  var KD = window.KD;
  var state = 'unknown';     // 'unknown' | 'ok' | 'needed'
  var checked = null;        // user id the state is for
  var running = null;        // the check in flight
  var joining = null;        // { version, at } ticked on the join form, before membership
  var held = null;          // { version, at } agreed in this visit (prefs may still be saving)
  var prior = 0;             // the newest version the server says this member agreed to
  // Screens a member who still has to agree can open.
  var OPEN = { agree: true, privacy: true, account: true, join: true };

  function uid() { var u = KD.cloud.state.user; return u ? u.id : null; }
  function local() {
    var a = KD.prefs.get('agreed');
    if (a && a.version >= KD.policy.version) return a;
    if (joining && joining.version >= KD.policy.version) return joining;
    if (held && held.version >= KD.policy.version && held.user === uid()) return held;
    return null;
  }
  function missingTable(e) {
    return !!e && /schema cache|PGRST205|PGRST204|42P01|does not exist/.test((e.message || '') + ' ' + (e.code || ''));
  }

  /* Send an agreement to the server. A repeat (already there) is fine. */
  function send(a) {
    var sb = KD.cloud.client();
    if (!sb || !uid()) return Promise.resolve(false);
    return sb.from('consents').insert({ user_id: uid(), version: a.version, accepted_at: a.at }).then(function (res) {
      if (res && res.error && !/23505|duplicate/.test(res.error.code + ' ' + res.error.message)) throw res.error;
      return true;
    }).catch(function (e) { console.warn('Agreement not saved yet', e); return false; });
  }

  function gate() {
    if (state !== 'needed' || !KD.nav) return;
    var r = KD.nav.route();
    if (!OPEN[r.view]) KD.nav.refresh();
  }

  var K = KD.consent = {
    state: function () { return state; },

    /* Should this screen wait until the member has agreed? */
    blocks: function (view) { return state === 'needed' && KD.cloud.isMember() && !OPEN[view]; },

    /* The version agreed to before this one (0: none), so #agree can say it changed. */
    prior: function () { return Math.max(prior, ((KD.prefs.get('agreed') || {}).version || 0)); },

    /* Work out whether the signed-in member has agreed to this version.
     * Runs when the account changes (js/main.js) and after a sync. */
    check: function () {
      var id = uid();
      if (!id || !KD.cloud.isMember()) { state = 'unknown'; checked = null; return Promise.resolve(state); }
      if (checked === id && state === 'ok') return Promise.resolve(state);
      if (running) return running;
      var v = KD.policy.version;
      var sb = KD.cloud.client();
      running = KD.sync.every(function () { return sb.from('consents').select('*').eq('user_id', id); }, 'version').then(function (rows) {
        var row = null;
        prior = 0;
        (rows || []).forEach(function (r) {
          if (r.version >= v) row = r;
          else prior = Math.max(prior, r.version);
        });
        var mine = local();
        if (row) {
          state = 'ok';
          if (!KD.prefs.get('agreed') || (KD.prefs.get('agreed').version || 0) < v) return KD.prefs.set('agreed', { version: v, at: row.accepted_at });
        } else if (mine) {
          // Agreed on this phone while the server could not take it: send it now.
          state = 'ok';
          return send(mine);
        } else state = 'needed';
      }).catch(function (e) {
        // Before 020_consent.sql has run there is no table: ask once, keep it on the phone.
        if (missingTable(e)) state = local() ? 'ok' : 'needed';
        else state = local() ? 'ok' : 'unknown';   // offline: never stop anyone on a guess
        if (!missingTable(e)) console.warn('Agreement not checked', e);
      }).then(function () {
        checked = id;
        running = null;
        gate();
        return state;
      });
      return running;
    },

    /* Ticked "I agree" on the join form: counts at once, saved after joining (save). */
    tick: function (on) { joining = on ? { version: KD.policy.version, at: new Date().toISOString() } : null; },
    ticked: function () { return !!joining; },

    /* Agree now (the #agree screen), or save the join form's tick once a member. */
    accept: function () {
      var a = joining || { version: KD.policy.version, at: new Date().toISOString() };
      joining = null;
      held = { version: a.version, at: a.at, user: uid() };
      state = 'ok';
      checked = uid();
      KD.usage.track('terms_agree', { version: a.version });
      return KD.prefs.set('agreed', { version: a.version, at: a.at }).then(function () { return send(a); });
    }
  };
})();
