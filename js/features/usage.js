/* Usage tracking: what people do in the app, for the admin's Insights screen
 * (js/views/insights.js). Behavior only, never content: the event name, the
 * screen it happened on, the time and a few small details (a goal's kind,
 * a workout's length). Never post or comment text, notes, weights or body
 * stats. Only events listed in KD.config.usage.events are recorded.
 *
 * Local first, like everything else: KD.usage.track() writes the event to the
 * 'events' store at once; sync (js/features/sync.js) sends the queue in
 * batches to app_events (supabase/010_usage.sql) for signed-in members and
 * removes what the server took. Offline use is counted when the phone is back
 * online. Each event has its own id, so a resend after a lost reply is ignored
 * by the server.
 *
 * Recorded only for a signed-in account (a phone used signed out records
 * nothing). Events from before the sign-in check has finished wait in memory.
 * The queue holds at most maxQueue events; when full the oldest go and the
 * count is recorded as an 'events_dropped' event, never dropped silently.
 *
 * A visit (app_session) starts when the app opens, or comes back after
 * visitGapMinutes away, and is recorded as 'app_open'. Every screen opened is
 * a 'screen' event; ids in the address are left out (#post/<id> is 'post').
 */
(function () {
  var KD = window.KD;
  var CFG = KD.config.usage;
  var visit = null;
  var hiddenAt = 0;
  var lastScreen = null;
  var early = [];        // events before the sign-in check finished
  var writes = 0;
  var dropped = 0;

  function installed() {
    return !!((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
  }

  /* The screen in the address, without ids. */
  function screenOf(route) {
    if (!route || !KD.views[route.view]) return null;
    var v = route.view, a = route.arg;
    if (v === 'library' && a) return 'exercise';
    if (v === 'workout' && a === 'finish') return 'workout/finish';
    if (v === 'history' && a) return 'history/one';
    if (v === 'insights' && a) return 'insights/person';
    if (v === 'drill') return 'drill';
    if (v === 'chat' && a) return a === 'new' ? 'chat/new' : 'chat/one';
    return v;
  }

  /* Small details only: up to 8 plain values, short strings. */
  function clean(props) {
    var out = {};
    Object.keys(props || {}).slice(0, 8).forEach(function (k) {
      var v = props[k];
      if (typeof v === 'number' && isFinite(v)) out[k] = Math.round(v * 100) / 100;
      else if (typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'string') out[k] = v.slice(0, 40);
    });
    return out;
  }

  function save(rows) {
    if (!rows.length) return Promise.resolve();
    return KD.db.putRaw('events', rows).then(function () {
      writes += rows.length;
      if (writes >= 100) { writes = 0; return trim(); }
    }).catch(function (e) { console.warn('Event not saved', e); });
  }

  /* Keep the queue to maxQueue, oldest out, and record how many went. */
  function trim() {
    return KD.db.all('events').then(function (all) {
      var over = all.length - CFG.maxQueue;
      if (over <= 0) return;
      all.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
      dropped += over;
      return KD.db.delRaw('events', all.slice(0, over).map(function (e) { return e.id; })).then(function () {
        var n = dropped; dropped = 0;
        return U.track('events_dropped', { n: n });
      });
    });
  }

  function row(name, props, screen) {
    return { id: KD.util.uuid(), name: name, screen: screen, props: clean(props), app_session: visit,
      app_version: KD.VERSION, utc_offset: -new Date().getTimezoneOffset(), at: KD.util.nowIso(),
      user: KD.cloud.state.user ? KD.cloud.state.user.id : null };
  }

  function call(fn, args) {
    var sb = KD.cloud.client();
    if (!sb || !KD.cloud.isAdmin()) return Promise.reject(new Error('Only the admin can see Insights.'));
    if (navigator.onLine === false) return Promise.reject(new Error('You are offline. Insights need a connection.'));
    return sb.rpc(fn, args).then(function (res) {
      if (res && res.error) {
        var msg = res.error.message || 'Insights could not load';
        if (/schema cache|could not find the function|PGRST202|42883|42P01/i.test(msg + ' ' + res.error.code)) {
          msg = /drill|report/.test(fn) ? 'This needs the latest database update: run supabase/011_usage_drill.sql (see supabase/README.md).'
            : 'Insights need the latest database update: run supabase/010_usage.sql (see supabase/README.md).';
        }
        throw new Error(msg);
      }
      return res.data;
    });
  }

  function startVisit(resume) {
    visit = KD.util.uuid();
    lastScreen = null;
    U.track('app_open', { resume: !!resume, installed: installed() });
    U.screen();
  }

  var U = KD.usage = {
    state: { error: null, sent: 0 },

    /* Record one event. props: small details, never anything a person wrote. */
    track: function (name, props) {
      if (!CFG.events[name]) { console.warn('Usage event not in KD.config.usage.events: ' + name); return Promise.resolve(); }
      if (!KD.cloud.configured()) return Promise.resolve();
      if (!visit) { visit = KD.util.uuid(); }
      var r = row(name, props, screenOf(KD.nav.route()));
      if (!KD.cloud.state.ready) { early.push(r); return Promise.resolve(); }
      if (!r.user) return Promise.resolve();
      return save([r]);
    },

    /* The screen on show, once per change. */
    screen: function () {
      var s = screenOf(KD.nav.route());
      if (!s || s === lastScreen) return;
      lastScreen = s;
      U.track('screen');
    },

    /* Events waiting on this phone. */
    pending: function () { return KD.db.all('events').then(function (l) { return l.length; }); },

    /* Send the queue for the signed-in account (called by sync). Never
     * throws: a database without 010_usage.sql keeps the events queued, and
     * workouts still back up. Resolves with the number sent. */
    send: function (sb, uid) {
      return KD.db.all('events').then(function (all) {
        var mine = all.filter(function (e) { return !e.user || e.user === uid; });
        mine.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
        var parts = [];
        for (var i = 0; i < mine.length; i += CFG.batch) parts.push(mine.slice(i, i + CFG.batch));
        var sent = 0;
        return parts.reduce(function (p, part) {
          return p.then(function () {
            var rows = part.map(function (e) {
              return { id: e.id, user_id: uid, name: e.name, screen: e.screen || null, props: e.props || {}, app_session: e.app_session || null,
                app_version: e.app_version || null, utc_offset: e.utc_offset == null ? null : e.utc_offset, at: e.at };
            });
            return sb.from('app_events').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }).then(function (res) {
              if (res && res.error) { var err = new Error(res.error.message); err.code = res.error.code; throw err; }
              sent += rows.length;
              return KD.db.delRaw('events', part.map(function (e) { return e.id; }));
            });
          });
        }, Promise.resolve()).then(function () {
          U.state.error = null; U.state.sent += sent; return sent;
        }, function (e) {
          U.state.error = e.message;
          console.warn('Usage events not sent yet', e);
          return sent;
        });
      });
    },

    /* Insights for the admin (admin_usage in supabase/010_usage.sql). */
    summary: function (days, includeMe) {
      return call('admin_usage', { days: days, include_me: includeMe !== false, max_people: 200 });
    },
    person: function (id, days) {
      return call('admin_usage_person', { member: id, days: days });
    },

    /* One number opened up (admin_usage_drill in supabase/011_usage_drill.sql).
     * f: { user, name, screen, dow, hour, day, week, month, visit }
     * by: people | visits | events | workouts | screens. after: the 'next' cursor. */
    drill: function (f, by, days, includeMe, after, pageSize) {
      return call('admin_usage_drill', { f: f || {}, by: by || 'people', days: days || 30, include_me: includeMe !== false,
        before_at: after ? after.at : null, before_id: after ? after.id : null, page_size: pageSize || 50 });
    },

    /* Emailed reports. Labels keep the email's names in step with this app. */
    labels: function () {
      var out = { screens: CFG.screens };
      Object.keys(CFG.events).forEach(function (k) { out[k] = CFG.events[k].label; });
      return out;
    },
    reportStatus: function () { return call('admin_report_status', {}); },
    emailReport: function (kind) { return call('admin_email_report', { kind: kind, labels: U.labels() }); },
    /* How one report's send went: { state: 'sending' | 'sent' | 'failed', error } (supabase/016_report_status.sql). */
    reportResult: function (id) { return call('admin_report_result', { report_id: id }); },
    /* kind null turns the schedule off. localHour: the hour on this phone, Mondays. */
    scheduleReport: function (kind, localHour) {
      var utc = ((localHour * 60 + new Date().getTimezoneOffset()) / 60 % 24 + 24) % 24;
      return call('admin_report_schedule', { kind: kind, utc_hour: Math.floor(utc), labels: U.labels() });
    },

    /* Called once at boot, after navigation starts. */
    init: function () {
      startVisit(false);
      window.addEventListener('hashchange', function () { setTimeout(U.screen, 0); });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
          hiddenAt = Date.now();
          // Ends the time on the last screen (supabase/011_usage_drill.sql).
          // Send what is queued while the app goes away.
          U.track('app_hide').then(function () { if (KD.sync.enabled()) KD.sync.run({ pull: false }); });
        } else if (hiddenAt && Date.now() - hiddenAt > CFG.visitGapMinutes * 60000) {
          startVisit(true);
        }
      });
      // Events from before the sign-in check belong to the account found.
      KD.cloud.onChange(function () {
        if (!KD.cloud.state.ready || !early.length) return;
        var uid = KD.cloud.state.user ? KD.cloud.state.user.id : null;
        var list = early; early = [];
        if (!uid) return;
        list.forEach(function (r) { r.user = uid; });
        save(list);
      });
    }
  };

  KD.usage.screenOf = screenOf;
})();
