/* Notifications: what the server made for you, and the reminders this phone
 * works out. SQL: supabase/012_notifications.sql.
 *   KD.notify.list({ before })  a page, newest first: { rows, next }
 *   KD.notify.cached()          the last first page (shown while a fresh one loads)
 *   KD.notify.unread()          refreshes the badge on the Notifications tab
 *   KD.notify.markRead()        all read (opening the tab does this)
 *   KD.notify.check()           reminders from this phone, after a sync:
 *                               a goal due within a week, a goal whose
 *                               date passed (asks to reset it), a program
 *                               phase done and ready to review. Each is made once
 *                               (its key), so a new phone does not repeat it.
 * The server makes cheers, comments, replies and "joined with your invite".
 * Settings > Notifications switches kinds off (prefs 'notify'); the server
 * checks the same switches. Notifications are read from the server, never
 * kept in a local store, and never recorded in usage (only that one opened,
 * and its kind). */
(function () {
  var KD = window.KD;
  var PAGE = 30;
  var cache = null;
  var count = 0;
  var timer = null;

  function sb() { return KD.cloud.client(); }
  function member() { return KD.cloud.configured() && KD.cloud.isMember && KD.cloud.isMember(); }
  function wanted(what) { var n = KD.prefs.get('notify') || {}; return n[what] !== false; }

  function check(res) {
    if (res && res.error) {
      var msg = res.error.message || 'Something went wrong';
      if (/schema cache|could not find the function|does not exist|PGRST20[2-5]|42883|42P01/i.test(msg + ' ' + res.error.code)) {
        msg = 'Notifications need the latest database update (supabase/README.md, step 13).';
      }
      if (/Failed to fetch|Network/i.test(msg)) msg = 'Kindred could not reach the server. Check your connection and pull to refresh.';
      var e = new Error(msg); e.code = res.error.code; throw e;
    }
    return res ? res.data : null;
  }

  function badge(n) {
    count = n;
    var tab = document.querySelector('#tabs a[data-view="notifications"]');
    if (!tab) return;
    var b = tab.querySelector('.tab-badge');
    if (!n) { if (b) b.remove(); tab.removeAttribute('aria-description'); return; }
    if (!b) { b = KD.h('span.tab-badge', { 'aria-hidden': 'true' }); tab.appendChild(b); }
    b.textContent = n > 9 ? '9+' : String(n);
    tab.setAttribute('aria-description', n + ' unread');
  }

  function today() { return KD.schedule.key(new Date()); }

  /* Add one of this phone's reminders; a key already used is skipped. */
  function add(row) {
    return sb().from('notifications').insert(Object.assign({ user_id: KD.cloud.state.user.id }, row)).then(function (res) {
      if (res && res.error && res.error.code !== '23505') console.warn('Notification not added', res.error.message);
      return !(res && res.error);
    });
  }

  var N = KD.notify = {
    PAGE: PAGE,
    count: function () { return count; },

    list: function (opts) {
      opts = opts || {};
      var args = { page_size: PAGE };
      if (opts.before) { args.before_at = opts.before.at; args.before_id = opts.before.id; }
      return sb().rpc('my_notifications', args).then(check).then(function (rows) {
        rows = rows || [];
        var last = rows[rows.length - 1];
        var out = { rows: rows, next: rows.length === PAGE && last ? { at: last.created_at, id: last.id } : null };
        if (!opts.before) cache = out;
        return out;
      });
    },
    cached: function () { return cache; },
    forget: function () { cache = null; badge(0); },

    unread: function () {
      if (!member()) { badge(0); return Promise.resolve(0); }
      return sb().rpc('unread_notifications').then(check).then(function (n) {
        badge(Number(n) || 0);
        return count;
      }).catch(function () { return count; });
    },

    markRead: function () {
      if (!member() || !count) return Promise.resolve();
      badge(0);
      return sb().rpc('mark_notifications_read').then(check).catch(function (e) { console.warn(e); });
    },

    check: function () {
      if (!member()) return Promise.resolve(0);
      var made = 0;
      var day = today(), soon = KD.schedule.addDays(day, 7);
      var goals = wanted('goals') ? KD.goals.list().then(function (list) {
        // Due within a week, and missed (date passed in the last 30 days, so
        // old goals on a new phone stay quiet). Once per goal and date.
        var since = KD.schedule.addDays(day, -30);
        return list.filter(function (g) {
          return g.due_on && ((g.status === 'active' && g.due_on >= day && g.due_on <= soon) || (g.status === 'missed' && g.due_on >= since));
        }).reduce(function (p, g) {
          var kind = g.status === 'missed' ? 'goal_missed' : 'goal_deadline';
          return p.then(function () {
            return add({ kind: kind, goal_id: g.id, key: kind + ':' + g.id + ':' + g.due_on,
              data: { title: g.title, due_on: g.due_on } }).then(function (ok) { if (ok) made++; });
          });
        }, Promise.resolve());
      }) : Promise.resolve();
      var program = wanted('program') ? KD.programs.active().then(function (p) {
        if (!p) return;
        return KD.programs.state(p).then(function (st) {
          if (!st || !st.position || !st.position.complete) return;
          var ph = p.data.phase;
          return add({ kind: 'phase_ready', key: 'phase_ready:' + p.id + ':' + ph.no,
            data: { program: p.name, phase: ph.name, no: ph.no } }).then(function (ok) { if (ok) made++; });
        });
      }) : Promise.resolve();
      return Promise.all([goals, program]).then(function () { return N.unread(); }).then(function () { return made; })
        .catch(function (e) { console.warn(e); return made; });
    },

    init: function () {
      // The badge keeps up while the app is open: on return, and every two minutes.
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') N.unread(); });
      clearInterval(timer);
      timer = setInterval(function () { if (document.visibilityState === 'visible') N.unread(); }, 120000);
      KD.cloud.onChange(function () { if (!member()) N.forget(); else N.unread(); });
    }
  };
})();
