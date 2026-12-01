/* Chat tab: private messages between two members.
 *   #chat           your conversations, latest first (30 at a time)
 *   #chat/new       pick a member to message
 *   #chat/<id>      one conversation: newest at the bottom, earlier ones load
 *                   as you scroll up; new ones arrive every few seconds while
 *                   it is open. Hold your own message to unsend it.
 * Only the two people in a conversation can read it. See js/features/chat.js
 * and supabase/013_chat.sql. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var POLL = 4000;
  var timer = null;

  function stop() { clearInterval(timer); timer = null; }

  function pen() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', 'M3 17.25V21h3.75L17.8 9.94l-3.75-3.75zM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z');
    svg.appendChild(p);
    return svg;
  }

  function signedOut(main) {
    main.appendChild(h('div.card.feed-join#chat-join',
      h('div.title', 'Message your people'),
      h('p.sub', C.state.user ? 'Got a code from a friend? Drop it in to join, then message any member one to one.'
        : 'Sign in to message members one to one. Only the two of you can read it.'),
      h('a.btn.primary.wide', { href: '#account' }, C.state.user ? 'Enter invite code' : 'Sign in or join')));
  }

  function fail(box, e, retry) {
    box.textContent = '';
    box.appendChild(h('div.notice.soft#chat-error', h('p', e.message),
      retry ? h('button.btn.small', { type: 'button', onclick: retry }, 'Try again') : null));
  }

  /* ---------- The list ---------- */
  function chatRow(r) {
    return h('a.ch-row' + (r.unread ? '.unread' : ''), { href: '#chat/' + r.id, dataset: { chat: r.id } },
      KD.avatar({ display_name: r.other_name || '?', avatar_path: r.other_avatar }),
      h('div.ch-body',
        h('div.ch-top', h('strong.ch-name', r.other_name || 'Member'), h('span.ch-when', KD.posts.ago(r.last_at))),
        h('div.ch-last', r.blocked ? 'Blocked' : (r.last_mine ? 'You: ' : '') + (r.last_body || ''))),
      r.unread ? h('span.ch-count', { 'aria-label': r.unread + ' unread' }, r.unread > 9 ? '9+' : String(r.unread)) : null);
  }

  function list(main) {
    main.appendChild(h('header.page.chathead', h('div.row', h('h1.grow#chat-title', 'Chat'),
      KD.chat.ready() ? h('a.iconbtn#chat-new', { href: '#chat/new', 'aria-label': 'New message', title: 'New message' }, pen()) : null)));
    if (!C.configured() || !KD.chat.ready()) { signedOut(main); return; }
    var box = h('div.ch-list#chat-list');
    var more = h('div.feed-more');
    main.appendChild(box);
    main.appendChild(more);
    var all = [], next = null, loading = false;
    function draw() {
      box.textContent = '';
      if (!all.length) {
        box.appendChild(h('div.empty#chat-empty',
          h('p', 'No messages yet.'),
          h('p.sub', 'Message any member one to one. Only the two of you can read it.'),
          h('a.btn.primary', { href: '#chat/new' }, 'New message')));
        return;
      }
      all.forEach(function (r) { box.appendChild(chatRow(r)); });
    }
    function foot() {
      more.textContent = '';
      if (next) more.appendChild(h('button.btn.wide#chat-more', { type: 'button', onclick: loadMore }, 'Show more'));
    }
    function loadMore() {
      if (loading || !next) return;
      loading = true;
      KD.chat.list({ before: next }).then(function (p) { loading = false; next = p.next; all = all.concat(p.rows); draw(); foot(); },
        function (e) { loading = false; fail(more, e, loadMore); });
    }
    function first() {
      return KD.chat.list().then(function (p) { all = p.rows; next = p.next; draw(); foot(); KD.chat.unread(); },
        function (e) { fail(more, e, function () { more.textContent = ''; first(); }); });
    }
    var cached = KD.chat.cached();
    if (cached) { all = cached.rows; next = cached.next; draw(); foot(); first(); return; }
    return first();
  }

  /* ---------- Pick someone ---------- */
  function picker(main) {
    main.appendChild(h('header.page', h('a.back', { href: '#chat' }, 'Chat'), h('h1#chat-new-title', 'New message')));
    if (!KD.chat.ready()) { signedOut(main); return; }
    var search = h('input.search#chat-search', { type: 'search', placeholder: 'Search members', 'aria-label': 'Search members', autocomplete: 'off' });
    var box = h('div.ch-list#chat-members');
    main.appendChild(search);
    main.appendChild(box);
    var people = [];
    function draw() {
      var q = search.value.trim().toLowerCase();
      box.textContent = '';
      var shown = people.filter(function (p) { return !q || String(p.display_name || '').toLowerCase().indexOf(q) >= 0 || String(p.handle || '').toLowerCase().indexOf(q) >= 0; });
      if (!shown.length) { box.appendChild(h('p.sub.center', people.length ? 'Nobody by that name.' : 'No other members yet. Invite a friend first.')); return; }
      shown.forEach(function (p) {
        box.appendChild(h('button.ch-row.ch-pick', { type: 'button', dataset: { member: p.id }, onclick: function () { open(p.id); } },
          KD.avatar(p), h('div.ch-body', h('strong.ch-name', p.display_name || 'Member'), p.handle ? h('div.ch-last', '@' + p.handle) : null)));
      });
    }
    function open(id) {
      KD.chat.start(id).then(function (cid) { KD.nav.go('chat', cid, null, true); }, function (e) { KD.toast(e.message); });
    }
    search.addEventListener('input', draw);
    return KD.chat.members().then(function (rows) { people = rows; draw(); }, function (e) { fail(box, e); });
  }

  /* ---------- One conversation ---------- */
  function dayLabel(iso) {
    var d = new Date(iso), t = new Date();
    var y = new Date(t); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function clock(iso) { return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }

  function thread(main, cid) {
    var head = h('header.page.chat-thead', h('a.back', { href: '#chat' }, 'Chat'), h('h1#chat-with', 'Chat'));
    main.appendChild(head);
    if (!KD.chat.ready()) { signedOut(main); return; }
    var top = h('div.ch-earlier');
    var box = h('div.ch-msgs#chat-messages', { role: 'log', 'aria-live': 'polite' });
    var note = h('div');
    main.appendChild(top);
    main.appendChild(box);
    main.appendChild(note);
    var msgs = [], ids = {}, next = null, loading = false, info = null;
    var mine = KD.chat.me();

    function bubble(m) {
      var el = h('div.ch-msg' + (m.sender_id === mine ? '.mine' : '.theirs') + (m.pending ? '.pending' : '') + (m.failed ? '.failed' : ''), { dataset: { msg: m.id } },
        h('div.ch-text', m.body),
        h('div.ch-time', m.failed ? 'Not sent. Tap to try again.' : m.pending ? 'Sending' : clock(m.created_at)));
      if (m.failed) el.addEventListener('click', function () { m.failed = false; m.pending = true; draw(); deliver(m); });
      if (m.sender_id === mine && !m.pending && !m.failed) {
        KD.gestures.longPress(el, function () {
          KD.sheet({ title: 'Your message', actions: [{ id: 'unsend', label: 'Unsend', danger: true, fn: function () {
            KD.chat.unsend(m.id).then(function () { msgs = msgs.filter(function (x) { return x.id !== m.id; }); delete ids[m.id]; draw(); },
              function (e) { KD.toast(e.message); });
          } }] });
        });
      }
      return el;
    }
    function draw() {
      box.textContent = '';
      if (!msgs.length) { box.appendChild(h('p.sub.center.ch-hello#chat-hello', 'Say hi. Only the two of you can read this.')); return; }
      var lastDay = null;
      msgs.forEach(function (m) {
        var d = dayLabel(m.created_at);
        if (d !== lastDay) { box.appendChild(h('div.ch-day', d)); lastDay = d; }
        box.appendChild(bubble(m));
      });
    }
    function add(rows, atEnd) {
      var fresh = rows.filter(function (m) { if (ids[m.id]) return false; ids[m.id] = true; return true; });
      fresh.sort(function (a, b) { return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0; });
      msgs = atEnd ? msgs.concat(fresh) : fresh.concat(msgs);
      return fresh.length;
    }
    function toBottom() { window.scrollTo(0, document.documentElement.scrollHeight); }
    function earlier() {
      top.textContent = '';
      if (!next) return;
      top.appendChild(h('button.btn.small#chat-earlier', { type: 'button', onclick: function () {
        if (loading) return;
        loading = true;
        var h0 = document.documentElement.scrollHeight, y0 = window.scrollY;
        KD.chat.messages(cid, { before: next }).then(function (p) {
          loading = false;
          next = p.next;
          add(p.rows, false);
          draw();
          earlier();
          window.scrollTo(0, y0 + document.documentElement.scrollHeight - h0);
        }, function (e) { loading = false; KD.toast(e.message); });
      } }, 'Earlier messages'));
    }
    function lastSeen() {
      for (var i = msgs.length - 1; i >= 0; i--) if (!msgs[i].pending && !msgs[i].failed) return msgs[i].created_at;
      return null;
    }
    function poll() {
      if (document.visibilityState !== 'visible' || KD.nav.route().arg !== cid) return;
      var after = lastSeen();
      (after ? KD.chat.messages(cid, { after: after }) : KD.chat.messages(cid)).then(function (p) {
        var near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
        if (add(p.rows, true)) {
          draw();
          if (near) toBottom();
          KD.chat.markRead(cid);
        }
      }).catch(function () {});
    }
    function deliver(m) {
      var after = lastSeen() || new Date(0).toISOString();
      KD.chat.send(cid, m.body, m.id).then(function () {
        m.pending = false;
        // The server's time keeps the order right on every phone.
        return KD.chat.messages(cid, { after: after }).then(function (p) {
          p.rows.forEach(function (r) { if (r.id === m.id) m.created_at = r.created_at; });
          add(p.rows.filter(function (r) { return r.id !== m.id; }), true);
          msgs.sort(function (a, b) { return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0; });
          draw();
        });
      }, function (e) {
        m.pending = false; m.failed = true;
        draw();
        KD.toast(e.message);
      });
    }

    var input = h('textarea#chat-text', { name: 'message', rows: 1, maxLength: 2000, placeholder: 'Message', 'aria-label': 'Message' });
    var send = h('button.btn.primary#chat-send', { type: 'button', onclick: function () {
      var text = input.value.trim();
      if (!text) return;
      var m = { id: KD.util.uuid(), sender_id: mine, body: text, created_at: new Date().toISOString(), pending: true };
      ids[m.id] = true;
      msgs.push(m);
      input.value = '';
      input.style.height = '';
      draw();
      toBottom();
      KD.haptic();
      deliver(m);
    } }, 'Send');
    KD.autosize(input, 140);
    var composer = h('div.composer.ch-compose', input, send);

    return Promise.all([KD.chat.info(cid), KD.chat.messages(cid)]).then(function (r) {
      info = r[0];
      if (!info) { main.appendChild(h('div.empty#chat-gone', h('p', 'This chat is not available. The member may have left.'))); return; }
      head.querySelector('h1').textContent = info.other_name || 'Member';
      head.appendChild(h('div.row.ch-who',
        h('a.link#chat-profile', { href: '#person/' + info.other_id }, info.other_handle ? '@' + info.other_handle : 'View profile'),
        h('button.btn.small#chat-menu', { type: 'button', onclick: function () {
          KD.sheet({ title: info.other_name || 'Member', actions: [
            { id: 'profile', label: 'View profile', fn: function () { location.hash = '#person/' + info.other_id; } },
            info.i_blocked
              ? { id: 'unblock', label: 'Unblock', fn: function () { KD.chat.unblock(info.other_id).then(function () { KD.toast('Unblocked'); KD.nav.refresh(); }, function (e) { KD.toast(e.message); }); } }
              : { id: 'block', label: 'Block', danger: true, fn: function () {
                  KD.confirm('Block ' + (info.other_name || 'this member') + '? Neither of you can send messages until you unblock.', 'Block', function () {
                    KD.chat.block(info.other_id).then(function () { KD.toast('Blocked'); KD.nav.refresh(); }, function (e) { KD.toast(e.message); });
                  });
                } }
          ] });
        } }, 'More')));
      next = r[1].next;
      add(r[1].rows, true);
      draw();
      earlier();
      if (info.blocked) {
        note.appendChild(h('div.notice.soft#chat-blocked', info.i_blocked ? 'You blocked this member. Unblock to send messages.' : 'You can’t send messages in this chat.'));
      } else main.appendChild(composer);
      KD.nav.afterPaint(toBottom);
      KD.chat.markRead(cid);
      stop();
      timer = setInterval(poll, POLL);
    }, function (e) { fail(note, e, function () { KD.nav.refresh(); }); });
  }

  KD.views.chat = {
    render: function (main, route) {
      stop();
      if (route.arg === 'new') return picker(main);
      if (route.arg) return thread(main, route.arg);
      return list(main);
    },
    leave: stop
  };
})();
