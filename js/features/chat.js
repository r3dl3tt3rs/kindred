/* Chat: private messages between two members. SQL: supabase/013_chat.sql.
 *   KD.chat.list({ before })            your conversations, latest first: { rows, next }
 *   KD.chat.info(cid)                   who it is with, and whether either blocked
 *   KD.chat.messages(cid, { before, after })  newest first: { rows, next }
 *   KD.chat.send(cid, text)             adds a message (its id is made here, so a retry is not a second one)
 *   KD.chat.start(memberId)             your conversation with them (made the first time)
 *   KD.chat.markRead(cid)  KD.chat.unread()  the badge on the Chat tab
 *   KD.chat.block(memberId) / unblock(memberId)
 *   KD.chat.members()                   members you can start a chat with
 * Messages are read from the server, never kept on the phone, and never
 * recorded in usage (only that one was sent). */
(function () {
  var KD = window.KD;
  var PAGE = 30, MPAGE = 40;
  var count = 0;
  var cache = null;

  function sb() { return KD.cloud.client(); }
  function me() { var u = KD.cloud.state.user; return u ? u.id : null; }
  function member() { return KD.cloud.configured() && KD.cloud.isMember && KD.cloud.isMember(); }

  function check(res) {
    if (res && res.error) {
      var msg = res.error.message || 'Something went wrong';
      if (/schema cache|could not find the function|does not exist|PGRST20[2-5]|42883|42P01/i.test(msg + ' ' + res.error.code)) {
        msg = 'Chat needs the latest database update (supabase/README.md, step 14).';
      } else if (/row-level security/i.test(msg)) msg = 'This message could not be sent. One of you may have blocked the other.';
      if (/Failed to fetch|Network/i.test(msg)) msg = 'Kindred could not reach the server. Check your connection and try again.';
      var e = new Error(msg); e.code = res.error.code; throw e;
    }
    return res ? res.data : null;
  }

  function badge(n) {
    count = n;
    var tab = document.querySelector('#tabs a[data-view="chat"]');
    if (!tab) return;
    var b = tab.querySelector('.tab-badge');
    if (!n) { if (b) b.remove(); tab.removeAttribute('aria-description'); return; }
    if (!b) { b = KD.h('span.tab-badge', { 'aria-hidden': 'true' }); tab.appendChild(b); }
    b.textContent = n > 9 ? '9+' : String(n);
    tab.setAttribute('aria-description', n + ' unread');
  }

  var Ch = KD.chat = {
    ready: function () { return member(); },
    me: me,
    count: function () { return count; },

    list: function (opts) {
      opts = opts || {};
      var args = { page_size: PAGE };
      if (opts.before) { args.before_at = opts.before.at; args.before_id = opts.before.id; }
      return sb().rpc('my_chats', args).then(check).then(function (rows) {
        rows = (rows || []).map(function (r) { r.unread = Number(r.unread) || 0; return r; });
        var last = rows[rows.length - 1];
        var out = { rows: rows, next: rows.length === PAGE && last ? { at: last.last_at, id: last.id } : null };
        if (!opts.before) cache = out;
        return out;
      });
    },
    cached: function () { return cache; },

    info: function (cid) {
      return sb().rpc('chat_info', { cid: cid }).then(check).then(function (rows) { return rows && rows[0] || null; });
    },

    messages: function (cid, opts) {
      opts = opts || {};
      var args = { cid: cid, page_size: MPAGE };
      if (opts.before) { args.before_at = opts.before.at; args.before_id = opts.before.id; }
      if (opts.after) args.after_at = opts.after;
      return sb().rpc('chat_messages', args).then(check).then(function (rows) {
        rows = rows || [];
        var last = rows[rows.length - 1];
        return { rows: rows, next: !opts.after && rows.length === MPAGE && last ? { at: last.created_at, id: last.id } : null };
      });
    },

    send: function (cid, text, id) {
      var body = String(text || '').trim().slice(0, 2000);
      if (!body) return Promise.reject(new Error('Write something first.'));
      var row = { id: id || KD.util.uuid(), conversation_id: cid, sender_id: me(), body: body };
      return sb().from('messages').insert(row).then(function (res) {
        // Already there (a retry after a lost answer): that is a send.
        if (res && res.error && res.error.code === '23505') return row;
        check(res);
        KD.usage && KD.usage.track('message_send');
        return row;
      });
    },

    unsend: function (id) {
      return sb().from('messages').delete().eq('id', id).then(check);
    },

    start: function (other) {
      return sb().rpc('start_chat', { other: other }).then(check).then(function (cid) {
        KD.usage && KD.usage.track('chat_start');
        return cid;
      });
    },

    markRead: function (cid) {
      return sb().rpc('mark_chat_read', { cid: cid }).then(check).then(Ch.unread).catch(function (e) { console.warn(e); });
    },

    unread: function () {
      if (!member()) { badge(0); return Promise.resolve(0); }
      return sb().rpc('unread_chats').then(check).then(function (n) { badge(Number(n) || 0); return count; })
        .catch(function () { return count; });
    },

    block: function (other) {
      return sb().from('blocks').insert({ blocker_id: me(), blocked_id: other }).then(function (res) {
        if (res && res.error && res.error.code === '23505') return;
        check(res);
      });
    },
    unblock: function (other) {
      return sb().from('blocks').delete().eq('blocker_id', me()).eq('blocked_id', other).then(check);
    },

    /* Members you can message (the friend cards you can see), by name. */
    members: function () {
      return KD.sync.every(function () { return sb().from('member_cards').select('id, display_name, handle, avatar_path'); }).then(function (rows) {
        return rows.filter(function (r) { return r.id !== me(); })
          .sort(function (a, b) { return String(a.display_name || '').localeCompare(String(b.display_name || '')); });
      });
    },

    forget: function () { cache = null; badge(0); },

    init: function () {
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') Ch.unread(); });
      setInterval(function () { if (document.visibilityState === 'visible') Ch.unread(); }, 120000);
      KD.cloud.onChange(function () { if (!member()) Ch.forget(); else Ch.unread(); });
    }
  };
})();
