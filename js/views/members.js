/* Members: everyone in Kindred at a glance, for admins.
 *   #members
 * Each member shows their level, when they joined, when they were last
 * active, how many visits and how much time in the app, workouts logged and
 * who invited them. Read only through admin_members() (supabase/019), which
 * refuses non-admins and returns counts, never content. Tap a member for
 * their Insights page. Invites not used yet (sent or expired) are listed
 * underneath. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var U = KD.util;
  var PAGE = 50;

  function plural(x, word) { x = Number(x) || 0; return x + ' ' + word + (x === 1 ? '' : 's'); }

  /* Time in the app: "Under 1 min", "12 min", "3 h 5 min". */
  function timeIn(s) { s = Number(s) || 0; return s < 60 ? (s ? 'Under 1 min' : 'None yet') : U.duration(s); }

  /* "Today 9:41 AM", "Yesterday 6:02 PM", "5 days ago", "Not yet". */
  function lastActive(iso, now) {
    if (!iso) return 'Not yet';
    var a = KD.usageRules.ago(iso, now);
    return /^(Today|Yesterday)$/.test(a) ? a + ' ' + U.time(iso) : a;
  }

  function levelLabel(id) { var L = KD.config.accessLevels; return (L[id] || L.member).label; }

  function card(m, now) {
    return h('a.card.tap.member#member-' + m.id, { href: '#insights/' + m.id, dataset: { id: m.id } },
      h('div.row', KD.avatar({ display_name: m.name, avatar_path: m.avatar_path }, 'avatar'),
        h('div.grow',
          h('div.title', m.name || 'A member', ' ', h('span.tag.level', levelLabel(m.level)), m.disabled ? h('span.tag', 'Off') : null),
          h('div.sub', 'Joined ' + U.date(m.joined) + (m.invited_by ? ' · invited by ' + m.invited_by : ''))),
        h('span.chev', '›')),
      h('div.member-stats',
        h('div.mstat', h('div.mstat-v', lastActive(m.last_seen, now)), h('div.mstat-k', 'Last active')),
        h('div.mstat', h('div.mstat-v', timeIn(m.seconds)), h('div.mstat-k', 'Time in app')),
        h('div.mstat', h('div.mstat-v', String(Number(m.visits) || 0)), h('div.mstat-k', 'Visits')),
        h('div.mstat', h('div.mstat-v', String(Number(m.workouts) || 0)), h('div.mstat-k', 'Workouts'))));
  }

  /* Invites nobody has used yet: still out (sent) or expired. */
  function pending(main) {
    var box = h('section#members-invites');
    main.appendChild(box);
    return C.listInvites().then(function (rows) {
      var out = rows.filter(function (r) { return !r.used_by; });
      box.appendChild(h('h3', 'Invites not used yet'));
      if (!out.length) { box.appendChild(h('p.hint', 'None. Everyone you invited has joined.')); return; }
      out.forEach(function (r) {
        var expired = r.expires_at && Date.parse(r.expires_at) < Date.now();
        box.appendChild(h('a.card.tap.invite-out' + (expired ? '.expired' : '.waiting'), { href: '#invites', dataset: { code: r.code } },
          h('div.row', h('div.grow',
            h('div.title', r.note || 'Invite', ' ', h('span.tag.level', levelLabel(r.level))),
            h('div.sub', expired ? 'Expired ' + U.date(r.expires_at) : 'Sent ' + U.date(r.created_at) + ', not joined yet')),
            h('span.chev', '›'))));
      });
    }, function (e) { box.appendChild(h('p.small.muted', e.message)); });
  }

  KD.views.members = {
    render: function (main) {
      main.appendChild(h('header.page', h('a.back', { href: '#me' }, 'Profile'), h('h1', 'Members')));
      if (!C.isAdmin()) {
        main.appendChild(h('p.sub', 'Only the admin can see this.'));
        return;
      }
      main.appendChild(h('a.btn.primary.wide#members-invite', { href: '#invites' }, 'Invite someone'));
      var head = h('p.sub#members-count', 'Loading members...');
      var list = h('section#member-list');
      var more = h('button.btn.wide#members-more', { type: 'button', hidden: true }, 'Show more');
      main.appendChild(head);
      main.appendChild(list);
      main.appendChild(more);
      main.appendChild(h('p.hint', 'Time in app adds up each visit from first tap to last. Tap a member for their Insights.'));
      var shown = 0, last = null;
      function page() {
        more.disabled = true;
        return C.members(last, PAGE).then(function (rows) {
          var now = Date.now();
          rows.forEach(function (m) { list.appendChild(card(m, now)); });
          shown += rows.length;
          if (rows.length) last = rows[rows.length - 1];
          head.textContent = plural(shown, 'member') + (rows.length === PAGE ? ' so far' : '');
          more.hidden = rows.length < PAGE;
          more.disabled = false;
        }, function (e) {
          head.textContent = '';
          list.appendChild(h('p.error', e.message));
        });
      }
      more.addEventListener('click', page);
      return page().then(function () { return pending(main); });
    }
  };
})();
