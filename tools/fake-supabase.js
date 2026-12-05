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
    var s = load() || { tables: { profiles: [], workout_templates: [], sessions: [], session_sets: [], athlete_profiles: [], programs: [], user_settings: [], invites: [] },
      invites: { 'TEST-INVITE': { role: 'member', used_by: null }, 'TEST-ADMIN': { role: 'admin', used_by: null } }, users: {} };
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
      var q = { mode: 'select', filters: [], single: false, rows: null, fields: null, order: null, range: null };
      var b = {
        select: function () { q.mode = q.mode === 'select' ? 'select' : q.mode; return b; },
        eq: function (c, v) { q.filters.push(function (r) { return r[c] === v; }); return b; },
        in: function (c, list) { q.filters.push(function (r) { return list.indexOf(r[c]) >= 0; }); return b; },
        maybeSingle: function () { q.single = true; return b; },
        order: function (c) { q.order = c; return b; },
        range: function (from, to) { q.range = [from, to]; return b; },
        upsert: function (rows) { q.mode = 'upsert'; q.rows = rows; return b; },
        insert: function (row) { q.mode = 'insert'; q.rows = Array.isArray(row) ? row : [row]; return b; },
        update: function (f) { q.mode = 'update'; q.fields = f; return b; },
        delete: function () { q.mode = 'delete'; return b; },
        then: function (ok, bad) { return Promise.resolve().then(run).then(ok, bad); }
      };
      function run() {
        if (window.KDFakeFail) return err('Network request failed');
        var s = server(), t = s.tables[table] = s.tables[table] || [];
        var match = function (r) { return q.filters.every(function (f) { return f(r); }); };
        if (q.mode === 'upsert' && table === 'app_events' && window.KDFakeNoUsage) return err('relation "app_events" does not exist', '42P01');
        if (q.mode === 'upsert') {
          var now = new Date().toISOString();
          q.rows.forEach(function (row) {
            var rk = row.id != null ? 'id' : 'user_id';   // athlete_profiles is keyed by user_id
            var i = t.findIndex(function (r) { return r[rk] === row[rk]; });
            var copy = JSON.parse(JSON.stringify(row));
            copy.updated_at = now;
            var before = i >= 0 ? t[i] : null;
            if (i >= 0) t[i] = copy; else t.push(copy);
            if (table === 'goals') goalTriggers(s, before, copy);
          });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'insert') {
          // likes: one per person per post, like the primary key.
          if (table === 'likes' && q.rows.some(function (row) { return t.some(function (r) { return r.post_id === row.post_id && r.user_id === row.user_id; }); })) {
            return err('duplicate key value violates unique constraint "likes_pkey"', '23505');
          }
          // consents: one per person per version (supabase/020_consent.sql), only your own.
          if (table === 'consents') {
            if (q.rows.some(function (row) { return row.user_id !== me(); })) return err('new row violates row-level security policy for table "consents"', '42501');
            if (q.rows.some(function (row) { return t.some(function (r) { return r.user_id === row.user_id && r.version === row.version; }); })) {
              return err('duplicate key value violates unique constraint "consents_pkey"', '23505');
            }
          }
          if ((table === 'likes' || table === 'comments') && window.KDFakeNoTimeline) return err('relation does not exist', '42P01');
          if (table === 'messages') {
            // Like supabase/013_chat.sql: only into your own conversation, not when blocked; the server sets the time.
            var bad = q.rows.some(function (row) {
              var c = (s.tables.conversations || []).filter(function (x) { return x.id === row.conversation_id; })[0];
              return row.sender_id !== me() || !c || [c.a, c.b].indexOf(me()) < 0 || chatBlocked(s, c.a, c.b);
            });
            if (bad) return err('new row violates row-level security policy for table "messages"', '42501');
            if (q.rows.some(function (row) { return t.some(function (r) { return r.id === row.id; }); })) return err('duplicate key value violates unique constraint "messages_pkey"', '23505');
          }
          if (table === 'blocks' && q.rows.some(function (row) { return t.some(function (r) { return r.blocker_id === row.blocker_id && r.blocked_id === row.blocked_id; }); })) {
            return err('duplicate key value violates unique constraint "blocks_pkey"', '23505');
          }
          if (table === 'notifications') {
            // Like the policy in supabase/012_notifications.sql: your phone adds only its own kinds, once per key.
            if (q.rows.some(function (row) { return row.user_id !== me() || ['goal_deadline', 'goal_missed', 'phase_ready'].indexOf(row.kind) < 0 || !row.key; })) {
              return err('new row violates row-level security policy for table "notifications"', '42501');
            }
            if (q.rows.some(function (row) { return t.some(function (r) { return r.user_id === row.user_id && r.key === row.key; }); })) {
              return err('duplicate key value violates unique constraint "notifications_user_id_key_key"', '23505');
            }
          }
          q.rows.forEach(function (row) {
            var copy = Object.assign({ created_at: new Date().toISOString(), used_by: null, used_at: null }, row);
            if (table === 'comments' || table === 'notifications') copy = Object.assign({ id: uuid() }, copy);
            if (table === 'notifications') copy = Object.assign({ read_at: null, data: {} }, copy);
            t.push(copy);
            // The database triggers in 012_notifications.sql.
            if (table === 'likes') notifyCheer(s, copy);
            if (table === 'messages') {
              copy.created_at = new Date(Math.max(Date.now(), Date.parse(lastStamp(s)) + 1)).toISOString();
              s.lastStamp = copy.created_at;
              (s.tables.conversations || []).forEach(function (c) {
                if (c.id !== copy.conversation_id) return;
                c.last_at = copy.created_at;
                if (c.a === copy.sender_id) c.a_read_at = copy.created_at; else c.b_read_at = copy.created_at;
              });
            }
            if (table === 'comments') notifyComment(s, copy);
          });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'update') {
          if (table === 'profiles' && q.fields.handle) {
            var mine = t.filter(match)[0];
            if (t.some(function (r) { return r !== mine && r.handle === q.fields.handle; })) return err('duplicate key value violates unique constraint', '23505');
          }
          t.filter(match).forEach(function (r) { Object.assign(r, q.fields); });
          save(s);
          return { data: null, error: null };
        }
        if (q.mode === 'delete') {
          if (table === 'likes') t.filter(match).forEach(function (l) {
            s.tables.notifications = (s.tables.notifications || []).filter(function (n) { return !(n.kind === 'cheer' && n.post_id === l.post_id && n.actor_id === l.user_id); });
          });
          if (table === 'goals') t.filter(match).forEach(function (g) {   // posts.goal_id on delete cascade
            s.tables.posts = (s.tables.posts || []).filter(function (p) { return p.goal_id !== g.id; });
          });
          if (table === 'comments' || table === 'posts') t.filter(match).forEach(function (x) {
            s.tables.notifications = (s.tables.notifications || []).filter(function (n) { return n[table === 'posts' ? 'post_id' : 'comment_id'] !== x.id; });
          });
          s.tables[table] = t.filter(function (r) { return !match(r); });
          save(s);
          return { data: null, error: null };
        }
        if (table === 'member_cards') {
          if (window.KDFakeNoTimeline) return err('relation "member_cards" does not exist', '42P01');
          t = memberCards(s);
        }
        var rows = JSON.parse(JSON.stringify(t.filter(match)));
        if (q.order) rows.sort(function (a, c) { return String(a[q.order]) < String(c[q.order]) ? -1 : String(a[q.order]) > String(c[q.order]) ? 1 : 0; });
        // Like PostgREST: a range is cut to the server's row limit (window.KDFakeMaxRows, default 1000).
        var max = window.KDFakeMaxRows || 1000;
        if (q.range) rows = rows.slice(q.range[0], Math.min(q.range[1] + 1, q.range[0] + max));
        else rows = rows.slice(0, max);
        window.KDFakeReads = (window.KDFakeReads || 0) + 1;
        return { data: q.single ? (rows[0] || null) : rows, error: null };
      }
      return b;
    }

    /* Like supabase/009_timeline.sql. Who can see a post: its author, or
     * members when it is shared and its author's profile is not private. */
    function me() { var x = session(); return x ? x.user.id : null; }
    function uuid() { return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); }); }

    /* Like the goal triggers in supabase/008_goals.sql and 017_goal_posts.sql:
     * a goal posts when set, hit, missed, changed or reset. */
    var postClock = 0;
    function stamp() { postClock = Math.max(Date.now(), postClock + 1); return new Date(postClock).toISOString(); }
    function goalTriggers(s, old, g) {
      var posts = s.tables.posts = s.tables.posts || [];
      var pub = g.public || {};
      var b = { title: g.title, kind: g.kind, line: pub.line || '', pct: typeof pub.pct === 'number' ? pub.pct : 0, due_on: g.due_on || null };
      var add = function (kind, body, at) { posts.push({ id: uuid(), user_id: g.owner_id, kind: kind, goal_id: g.id, session_id: null, caption: null, body: body, visibility: g.visibility || 'members', created_at: at || stamp() }); };
      // goal_hit (file 8)
      var hit = posts.filter(function (p) { return p.goal_id === g.id && p.kind === 'goal_hit'; })[0];
      if (g.status === 'achieved') {
        var hb = { title: g.title, kind: g.kind, line: pub.line || '' };
        if (hit) { hit.body = hb; hit.visibility = g.visibility; } else add('goal_hit', hb, g.achieved_at || stamp());
      } else if (hit) posts.splice(posts.indexOf(hit), 1);
      if (!old) {
        if (g.status === 'active' || g.status === 'missed') add('goal_set', b, g.created_at || stamp());
        if (g.status === 'missed') add('goal_missed', b);
        return;
      }
      if (g.visibility !== old.visibility) posts.forEach(function (p) { if (p.goal_id === g.id && p.kind !== 'goal_hit') p.visibility = g.visibility; });
      if (g.status === 'missed' && old.status !== 'missed') {
        if (!posts.some(function (p) { return p.goal_id === g.id && p.kind === 'goal_missed' && p.body.due_on === g.due_on; })) add('goal_missed', b);
      } else if (g.status === 'active' && (old.status === 'missed' || g.title !== old.title || (g.due_on || null) !== (old.due_on || null))) {
        var prev = posts.filter(function (p) { return p.goal_id === g.id; }).sort(function (a, c) { return a.created_at < c.created_at ? 1 : -1; })[0];
        var tChanged = g.title !== old.title, dChanged = (g.due_on || null) !== (old.due_on || null);
        if (old.status !== 'missed' && prev && (prev.kind === 'goal_set' || prev.kind === 'goal_update') && Date.now() - Date.parse(prev.created_at) < 864e5) {
          var keep = prev.kind === 'goal_set' ? {} : { prev_title: prev.body.prev_title || (tChanged ? old.title : undefined),
            prev_due: prev.body.prev_due || (dChanged ? old.due_on : undefined), reset: prev.body.reset };
          prev.body = JSON.parse(JSON.stringify(Object.assign({}, b, keep)));
        } else {
          add('goal_update', JSON.parse(JSON.stringify(Object.assign({}, b, { prev_title: tChanged ? old.title : undefined,
            prev_due: dChanged ? old.due_on : undefined, reset: old.status === 'missed' ? true : undefined }))));
        }
      }
    }

    /* Like supabase/012_notifications.sql: the switches, the triggers and the list. */
    function wanted(s, uid, what) {
      var row = (s.tables.user_settings || []).filter(function (r) { return r.user_id === uid; })[0];
      var n = row && row.prefs && row.prefs.notify;
      return !(n && n[what] === false);
    }
    function addNote(s, row) {
      var t = s.tables.notifications = s.tables.notifications || [];
      if (row.key && t.some(function (r) { return r.user_id === row.user_id && r.key === row.key; })) return;
      t.push(Object.assign({ id: uuid(), created_at: new Date().toISOString(), read_at: null, data: {}, key: null, actor_id: null, post_id: null, comment_id: null, goal_id: null }, row));
    }
    function notifyCheer(s, like) {
      var post = (s.tables.posts || []).filter(function (p) { return p.id === like.post_id; })[0];
      if (!post || post.user_id === like.user_id || !wanted(s, post.user_id, 'cheer')) return;
      addNote(s, { user_id: post.user_id, kind: 'cheer', actor_id: like.user_id, post_id: post.id, key: 'cheer:' + post.id + ':' + like.user_id });
    }
    function notifyComment(s, c) {
      var post = (s.tables.posts || []).filter(function (p) { return p.id === c.post_id; })[0];
      if (!post) return;
      if (post.user_id !== c.user_id && wanted(s, post.user_id, 'comment')) addNote(s, { user_id: post.user_id, kind: 'comment', actor_id: c.user_id, post_id: post.id, comment_id: c.id });
      var others = {};
      (s.tables.comments || []).forEach(function (x) { if (x.post_id === c.post_id && x.id !== c.id && x.user_id !== c.user_id && x.user_id !== post.user_id) others[x.user_id] = true; });
      Object.keys(others).slice(0, 50).forEach(function (uid) {
        if (wanted(s, uid, 'comment')) addNote(s, { user_id: uid, kind: 'reply', actor_id: c.user_id, post_id: post.id, comment_id: c.id });
      });
    }
    /* Like supabase/013_chat.sql. */
    function lastStamp(s) { return s.lastStamp || new Date(0).toISOString(); }
    function chatBlocked(s, x, y) { return (s.tables.blocks || []).some(function (b) { return (b.blocker_id === x && b.blocked_id === y) || (b.blocker_id === y && b.blocked_id === x); }); }
    function chatOther(c, uid) { return c.a === uid ? c.b : c.a; }
    function chatUnread(s, c, uid) {
      var read = c.a === uid ? c.a_read_at : c.b_read_at;
      return (s.tables.messages || []).filter(function (m) { return m.conversation_id === c.id && m.sender_id !== uid && (!read || m.created_at > read); }).length;
    }
    function chatRpc(name, args) {
      var uid = me(), s = server(), t = s.tables, profs = profilesById(s);
      var convs = (t.conversations = t.conversations || []);
      var msgs = (t.messages = t.messages || []);
      var mineC = function (c) { return c.a === uid || c.b === uid; };
      var byDesc = function (a, b) { return a.k < b.k ? 1 : a.k > b.k ? -1 : a.id < b.id ? 1 : -1; };
      if (name === 'start_chat') {
        var o = profs[args.other];
        if (!uid || !profs[uid]) return err('Join Kindred first', '42501');
        if (!o || o.disabled) return err('That member is not on Kindred any more', 'P0002');
        if (chatBlocked(s, uid, args.other)) return err('You can\u2019t message this member', '42501');
        var lo = uid < args.other ? uid : args.other, hi = uid < args.other ? args.other : uid;
        var c = convs.filter(function (x) { return x.a === lo && x.b === hi; })[0];
        if (!c) {
          if (o.visibility === 'private') return err('This member\u2019s profile is private', '42501');
          c = { id: uuid(), a: lo, b: hi, a_read_at: null, b_read_at: null, created_at: new Date().toISOString(), last_at: new Date().toISOString() };
          convs.push(c);
          save(s);
        }
        return { data: c.id, error: null };
      }
      if (name === 'my_chats') {
        var rows = convs.filter(function (c) { return mineC(c) && msgs.some(function (m) { return m.conversation_id === c.id; }) && (!args.before_at || c.last_at < args.before_at || (c.last_at === args.before_at && c.id < args.before_id)); })
          .map(function (c) { return Object.assign({ k: c.last_at }, c); }).sort(byDesc).slice(0, Math.min(Math.max(args.page_size || 30, 1), 100));
        return { data: rows.map(function (c) {
          var o = profs[chatOther(c, uid)] || {};
          var last = msgs.filter(function (m) { return m.conversation_id === c.id; }).sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; })[0];
          return { id: c.id, other_id: o.id, other_name: o.display_name, other_handle: o.handle, other_avatar: o.avatar_path, last_at: c.last_at,
            last_body: last ? last.body.slice(0, 120) : null, last_mine: last ? last.sender_id === uid : false, unread: chatUnread(s, c, uid), blocked: chatBlocked(s, c.a, c.b) };
        }), error: null };
      }
      var conv = convs.filter(function (c) { return c.id === args.cid && mineC(c); })[0];
      if (name === 'chat_info') {
        if (!conv) return { data: [], error: null };
        var other = profs[chatOther(conv, uid)] || {};
        return { data: [{ id: conv.id, other_id: other.id, other_name: other.display_name, other_handle: other.handle, other_avatar: other.avatar_path,
          blocked: chatBlocked(s, conv.a, conv.b), i_blocked: (t.blocks || []).some(function (b) { return b.blocker_id === uid && b.blocked_id === other.id; }),
          other_read_at: conv.a === uid ? conv.b_read_at : conv.a_read_at }], error: null };
      }
      if (name === 'chat_messages') {
        if (!conv) return { data: [], error: null };
        return { data: msgs.filter(function (m) {
          return m.conversation_id === conv.id && (!args.before_at || m.created_at < args.before_at || (m.created_at === args.before_at && m.id < args.before_id))
            && (!args.after_at || m.created_at > args.after_at);
        }).map(function (m) { return Object.assign({ k: m.created_at }, m); }).sort(byDesc).slice(0, Math.min(Math.max(args.page_size || 40, 1), 100))
          .map(function (m) { return { id: m.id, sender_id: m.sender_id, body: m.body, created_at: m.created_at }; }), error: null };
      }
      if (name === 'mark_chat_read') {
        if (conv) { var at = new Date(Math.max(Date.now(), Date.parse(lastStamp(s)))).toISOString(); if (conv.a === uid) conv.a_read_at = at; else conv.b_read_at = at; save(s); }
        return { data: null, error: null };
      }
      if (name === 'unread_chats') return { data: convs.filter(function (c) { return mineC(c) && chatUnread(s, c, uid) > 0; }).length, error: null };
      return err('Unknown function');
    }

    function myNotifications(args) {
      var uid = me(), s = server(), t = s.tables, profs = profilesById(s);
      var by = function (name) { var o = {}; (t[name] || []).forEach(function (r) { o[r.id] = r; }); return o; };
      var posts = by('posts'), comments = by('comments');
      var rows = (t.notifications || []).filter(function (n) {
        return n.user_id === uid && (!args.before_at || n.created_at < args.before_at || (n.created_at === args.before_at && n.id < args.before_id));
      }).sort(function (a, b) { return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? 1 : -1; });
      rows = rows.slice(0, Math.min(Math.max(args.page_size || 30, 1), 100)).map(function (n) {
        var a = profs[n.actor_id] || {}, p = posts[n.post_id], c = comments[n.comment_id];
        var line = p ? (p.kind === 'workout' ? (p.body || {}).name : /^goal_/.test(p.kind) ? (p.body || {}).title : p.caption) : null;
        return { id: n.id, kind: n.kind, created_at: n.created_at, read_at: n.read_at, actor_id: n.actor_id,
          actor_name: a.display_name || null, actor_handle: a.handle || null, actor_avatar: a.avatar_path || null,
          post_id: n.post_id, post_kind: p ? p.kind : null, post_line: line ? String(line).slice(0, 80) : null,
          comment_line: c ? String(c.body).slice(0, 140) : null, goal_id: n.goal_id, data: n.data || {} };
      });
      return { data: rows, error: null };
    }
    function profilesById(s) { var o = {}; (s.tables.profiles || []).forEach(function (p) { o[p.id] = p; }); return o; }
    function canSee(p, profs, uid) {
      var a = profs[p.user_id];
      if (!a || !profs[uid]) return false;
      return p.user_id === uid || (p.visibility !== 'private' && a.visibility !== 'private' && !a.disabled);
    }
    function feed(args) {
      var uid = me(), s = server(), t = s.tables, profs = profilesById(s);
      var likes = t.likes || [], comments = t.comments || [];
      var rows = (t.posts || []).filter(function (p) {
        if (!canSee(p, profs, uid)) return false;
        if (args.author && p.user_id !== args.author) return false;
        if (args.one_post && p.id !== args.one_post) return false;
        if (p.visibility === 'private' && !(p.user_id === uid && (args.author === uid || args.one_post))) return false;
        if (args.before_at && !(p.created_at < args.before_at || (p.created_at === args.before_at && p.id < args.before_id))) return false;
        return true;
      }).sort(function (a, b) { return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? 1 : -1; });
      rows = rows.slice(0, Math.min(Math.max(args.page_size || 20, 1), 50)).map(function (p) {
        var a = profs[p.user_id];
        return Object.assign({ caption: null, goal_id: null, session_id: null }, JSON.parse(JSON.stringify(p)), {
          author_name: a.display_name, author_handle: a.handle || null, author_avatar: a.avatar_path || null,
          like_count: String(likes.filter(function (l) { return l.post_id === p.id; }).length),   // bigint comes back as text
          comment_count: comments.filter(function (c) { return c.post_id === p.id; }).length,
          liked: likes.some(function (l) { return l.post_id === p.id && l.user_id === uid; }) });
      });
      window.KDFakeFeedCalls = (window.KDFakeFeedCalls || 0) + 1;
      return { data: rows, error: null };
    }
    function postComments(args) {
      var uid = me(), s = server(), t = s.tables, profs = profilesById(s);
      var post = (t.posts || []).filter(function (p) { return p.id === args.pid; })[0];
      if (!post || !canSee(post, profs, uid)) return { data: [], error: null };
      var rows = (t.comments || []).filter(function (c) {
        return c.post_id === args.pid && (!args.after_at || c.created_at > args.after_at || (c.created_at === args.after_at && c.id > args.after_id));
      }).sort(function (a, b) { return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1; });
      rows = rows.slice(0, Math.min(Math.max(args.page_size || 50, 1), 100)).map(function (c) {
        var a = profs[c.user_id];
        return Object.assign({}, c, { author_name: a ? a.display_name : 'A member', author_handle: a ? a.handle : null, author_avatar: a ? a.avatar_path : null });
      });
      return { data: rows, error: null };
    }
    function memberCards(s) {
      var uid = me(), t = s.tables, profs = profilesById(s);
      if (!profs[uid]) return [];
      var by = function (name, key) { var o = {}; (t[name] || []).forEach(function (r) { o[r[key]] = r; }); return o; };
      var settings = by('user_settings', 'user_id'), cards = by('profile_cards', 'user_id'), ath = by('athlete_profiles', 'user_id');
      return (t.profiles || []).filter(function (p) { return p.id === uid || (p.visibility !== 'private' && !p.disabled); }).map(function (p) {
        var sh = (settings[p.id] && settings[p.id].share) || {}, c = (cards[p.id] && cards[p.id].card) || {}, a = ath[p.id] || {};
        var on = function (k) { return sh[k] !== false; };
        var st = {};
        if (on('workouts') && c.workouts != null) st.workouts = c.workouts;
        if (on('streak') && c.streak != null) st.streak = c.streak;
        if (on('perWeek') && c.perWeek != null) st.perWeek = c.perWeek;
        if (on('lifts') && c.top) st.top = c.top;
        if (sh.height === true && a.height_cm != null) st.height_cm = a.height_cm;
        if (sh.weight === true && a.weight_kg != null) st.weight_kg = String(a.weight_kg);   // numeric comes back as text
        if (sh.age === true && a.birth_year) st.age = new Date().getFullYear() - a.birth_year;
        return { id: p.id, display_name: p.display_name, handle: p.handle, bio: p.bio, avatar_path: p.avatar_path, visibility: p.visibility, stats: st };
      });
    }

    /* Like supabase/010_usage.sql: summaries for the admin only. */
    function isAdmin(s) { var p = profilesById(s)[me()]; return !!p && p.role === 'admin' && !p.disabled; }
    function local(e) { var d = new Date(Date.parse(e.at) + (e.utc_offset || 0) * 60000); return d; }
    function lday(e) { return local(e).toISOString().slice(0, 10); }
    function monday(day) { var d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
    function group(list, keyFn, make) {
      var by = {}, out = [];
      list.forEach(function (e) { var k = keyFn(e); if (!by[k]) { by[k] = { k: k, rows: [] }; out.push(by[k]); } by[k].rows.push(e); });
      return out.map(function (g) { return make(g.k, g.rows); });
    }
    function uniq(list, f) { var o = {}; list.forEach(function (x) { o[f(x)] = true; }); return Object.keys(o).length; }
    function adminUsage(args) {
      var s = server();
      if (window.KDFakeNoUsage) return err('Could not find the function public.admin_usage in the schema cache', 'PGRST202');
      if (!isAdmin(s)) return err('Only the admin can see Insights', '42501');
      var days = Math.min(Math.max(args.days || 30, 1), 730), now = Date.now(), since = now - days * 86400000;
      var people = (s.tables.profiles || []).filter(function (p) { return !p.disabled && (args.include_me !== false || p.id !== me()); });
      var ids = {}; people.forEach(function (p) { ids[p.id] = true; });
      var all = (s.tables.app_events || []).filter(function (e) { return ids[e.user_id]; });
      var ev = all.filter(function (e) { return Date.parse(e.at) >= since; });
      var done = (s.tables.sessions || []).filter(function (x) { return ids[x.user_id] && x.status === 'done' && x.ended_at && Date.parse(x.ended_at) >= since; });
      var within = function (ms) { return uniq(all.filter(function (e) { return Date.parse(e.at) >= now - ms; }), function (e) { return e.user_id; }); };
      var uw = {};
      ev.forEach(function (e) { uw[e.user_id + '|' + monday(lday(e))] = true; });
      var weeksSeen = Object.keys(uw).map(function (k) { return k.split('|'); });
      var thisMon = monday(new Date(now).toISOString().slice(0, 10));
      var plus7 = function (d) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 7); return x.toISOString().slice(0, 10); };
      var returning = group(weeksSeen.filter(function (x) { return plus7(x[1]) <= thisMon; }), function (x) { return x[1]; }, function (w, rows) {
        return { week: w, prev: rows.length, back: rows.filter(function (x) { return uw[x[0] + '|' + plus7(w)]; }).length };
      });
      var visits = group(ev.filter(function (e) { return e.app_session; }), function (e) { return e.app_session; }, function (k, rows) {
        var t = rows.map(function (e) { return Date.parse(e.at); });
        return (Math.max.apply(null, t) - Math.min.apply(null, t)) / 60000;
      }).sort(function (a, b) { return a - b; });
      var data = {
        days: days, since: new Date(since).toISOString(), now: new Date(now).toISOString(),
        totals: { members: people.length, active1: within(86400000), active7: within(7 * 86400000), active30: within(30 * 86400000),
          events: ev.length, visits: uniq(ev.filter(function (e) { return e.app_session; }), function (e) { return e.app_session; }), workouts: done.length,
          everyone: (s.tables.profiles || []).filter(function (p) { return !p.disabled; }).length },
        daily: group(ev, lday, function (k, r) { return { day: k, people: uniq(r, function (e) { return e.user_id; }), events: r.length, visits: uniq(r, function (e) { return e.app_session; }) }; }),
        weekly: group(ev, function (e) { return monday(lday(e)); }, function (k, r) { return { week: k, people: uniq(r, function (e) { return e.user_id; }), events: r.length }; }),
        monthly: group(ev, function (e) { return lday(e).slice(0, 7) + '-01'; }, function (k, r) { return { month: k, people: uniq(r, function (e) { return e.user_id; }), events: r.length }; }),
        returning: returning,
        workoutsWeekly: group(done, function (x) { return monday(x.ended_at.slice(0, 10)); }, function (k, r) { return { week: k, workouts: r.length, people: uniq(r, function (x) { return x.user_id; }) }; }),
        features: group(ev.filter(function (e) { return e.name !== 'screen'; }), function (e) { return e.name; }, function (k, r) { return { name: k, events: r.length, people: uniq(r, function (e) { return e.user_id; }) }; })
          .sort(function (a, b) { return b.events - a.events || (a.name < b.name ? -1 : 1); }),
        screens: group(ev.filter(function (e) { return e.name === 'screen' && e.screen; }), function (e) { return e.screen; }, function (k, r) { return { screen: k, events: r.length, people: uniq(r, function (e) { return e.user_id; }) }; })
          .sort(function (a, b) { return b.events - a.events; }),
        heat: group(ev, function (e) { var d = local(e); return ((d.getUTCDay() + 6) % 7) + '|' + d.getUTCHours(); }, function (k, r) {
          var x = k.split('|'); return { dow: +x[0], hour: +x[1], events: r.length, visits: uniq(r, function (e) { return e.app_session; }) };
        }),
        visitMinutes: { count: visits.length, median: visits.length ? visits[Math.floor(visits.length / 2)] : 0, mean: visits.length ? visits.reduce(function (a, b) { return a + b; }, 0) / visits.length : 0 },
        peopleTotal: people.length,
        people: people.map(function (p) {
          var mine = all.filter(function (e) { return e.user_id === p.id; });
          var last = mine.map(function (e) { return e.at; }).sort().pop() || null;
          var weeks = [];
          for (var k = 0; k < 12; k++) {
            weeks.push(uniq(mine.filter(function (e) { var a = (now - Date.parse(e.at)) / 604800000; return a >= k && a < k + 1; }), lday));
          }
          var inRange = mine.filter(function (e) { return Date.parse(e.at) >= since; });
          return { id: p.id, name: p.display_name, avatar_path: p.avatar_path || null, joined: p.created_at || null, last_seen: last, weeks: weeks,
            events: inRange.length, visits: uniq(inRange, function (e) { return e.app_session; }), workouts: done.filter(function (x) { return x.user_id === p.id; }).length };
        }).sort(function (a, b) { return (b.last_seen || '') < (a.last_seen || '') ? -1 : (b.last_seen || '') > (a.last_seen || '') ? 1 : 0; }).slice(0, args.max_people || 200)
      };
      window.KDFakeUsageCalls = (window.KDFakeUsageCalls || 0) + 1;
      return { data: JSON.parse(JSON.stringify(data)), error: null };
    }
    function adminUsagePerson(args) {
      var s = server();
      if (!isAdmin(s)) return err('Only the admin can see Insights', '42501');
      var p = profilesById(s)[args.member];
      if (!p) return { data: null, error: null };
      var days = Math.min(Math.max(args.days || 30, 1), 730), now = Date.now(), since = now - days * 86400000;
      var all = (s.tables.app_events || []).filter(function (e) { return e.user_id === p.id; });
      var ev = all.filter(function (e) { return Date.parse(e.at) >= since; });
      return { data: JSON.parse(JSON.stringify({
        days: days, now: new Date(now).toISOString(), id: p.id, name: p.display_name, avatar_path: p.avatar_path || null, joined: p.created_at || null,
        last_seen: all.map(function (e) { return e.at; }).sort().pop() || null, events: ev.length, visits: uniq(ev, function (e) { return e.app_session; }),
        workouts: (s.tables.sessions || []).filter(function (x) { return x.user_id === p.id && x.status === 'done' && x.ended_at && Date.parse(x.ended_at) >= since; }).length,
        daily: group(ev, lday, function (k, r) { return { day: k, events: r.length, visits: uniq(r, function (e) { return e.app_session; }) }; }),
        features: group(ev.filter(function (e) { return e.name !== 'screen'; }), function (e) { return e.name; }, function (k, r) { return { name: k, events: r.length }; }).sort(function (a, b) { return b.events - a.events; }),
        screens: group(ev.filter(function (e) { return e.name === 'screen' && e.screen; }), function (e) { return e.screen; }, function (k, r) { return { screen: k, events: r.length }; }).sort(function (a, b) { return b.events - a.events; }),
        heat: group(ev, function (e) { var d = local(e); return ((d.getUTCDay() + 6) % 7) + '|' + d.getUTCHours(); }, function (k, r) { var x = k.split('|'); return { dow: +x[0], hour: +x[1], events: r.length }; }),
        recent: ev.slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 50).map(function (e) {
          return { at: e.at, local_at: local(e).toISOString().slice(0, 19).replace('T', ' '), name: e.name, screen: e.screen, props: e.props };
        })
      })), error: null };
    }

    /* Like supabase/019_onboarding.sql. */
    function invitePreview(args) {
      if (window.KDFakeNoOnboarding) return err('Could not find the function public.invite_preview in the schema cache', 'PGRST202');
      var s = server(), code = String(args.invite_code || '').trim();
      var inv = s.invites[code] || (s.tables.invites || []).filter(function (r) { return r.code === code; })[0];
      if (!inv) return { data: { status: 'unknown' }, error: null };
      var by = profilesById(s)[inv.created_by];
      return { data: { status: inv.used_by ? 'used' : inv.expires_at && Date.parse(inv.expires_at) <= Date.now() ? 'expired' : 'open',
        from: by && !by.disabled ? String(by.display_name || '').trim().split(' ')[0] || null : null }, error: null };
    }
    function adminMembers(args) {
      if (window.KDFakeNoOnboarding) return err('Could not find the function public.admin_members in the schema cache', 'PGRST202');
      var s = server();
      if (!isAdmin(s)) return err('Only the admin can see members', '42501');
      var profs = profilesById(s), lv = {};
      (s.tables.member_levels || []).forEach(function (l) { lv[l.user_id] = l.level; });
      var ev = s.tables.app_events || [];
      var invs = (s.tables.invites || []).concat(Object.keys(s.invites).map(function (k) { return Object.assign({ code: k }, s.invites[k]); }));
      var rows = s.tables.profiles.map(function (p) {
        var mine = ev.filter(function (e) { return e.user_id === p.id; });
        var by = {};
        mine.forEach(function (e) { if (e.app_session) (by[e.app_session] = by[e.app_session] || []).push(Date.parse(e.at)); });
        var secs = Object.keys(by).reduce(function (a, k) { return a + (Math.max.apply(null, by[k]) - Math.min.apply(null, by[k])) / 1000; }, 0);
        var inv = invs.filter(function (i) { return i.used_by === p.id; })[0];
        return { id: p.id, name: p.display_name, avatar_path: p.avatar_path || null, joined: p.created_at || '2026-11-28T00:00:00.000Z', disabled: !!p.disabled,
          level: p.role === 'admin' ? 'admin' : lv[p.id] || 'member',
          last_seen: mine.map(function (e) { return e.at; }).sort().pop() || null,
          visits: Object.keys(by).length, seconds: Math.round(secs),
          workouts: (s.tables.sessions || []).filter(function (x) { return x.user_id === p.id && x.status === 'done'; }).length,
          invited_by: inv && inv.created_by && profs[inv.created_by] ? profs[inv.created_by].display_name : null };
      }).sort(function (a, b) { return a.joined < b.joined ? 1 : a.joined > b.joined ? -1 : a.id < b.id ? 1 : -1; });
      if (args.before_at) rows = rows.filter(function (r) { return r.joined < args.before_at || (r.joined === args.before_at && r.id < args.before_id); });
      return { data: rows.slice(0, Math.min(Math.max(args.page_size || 50, 1), 200)), error: null };
    }

    /* Like supabase/011_usage_drill.sql: drill-downs and reports. */
    function screenSeconds(all) {
      var bySess = {}, out = {};
      all.forEach(function (e) { if (e.app_session) (bySess[e.app_session] = bySess[e.app_session] || []).push(e); });
      Object.keys(bySess).forEach(function (k) {
        var list = bySess[k].slice().sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1; });
        var last = Date.parse(list[list.length - 1].at);
        var marks = list.filter(function (e) { return ['screen', 'app_hide', 'app_open'].indexOf(e.name) >= 0; });
        marks.forEach(function (e, i) {
          if (e.name !== 'screen') return;
          var end = marks[i + 1] ? Date.parse(marks[i + 1].at) : last;
          out[e.id] = Math.max(0, Math.min(Math.round((end - Date.parse(e.at)) / 1000), 1800));
        });
      });
      return out;
    }
    function page(rows, key, args) {
      var lim = Math.min(Math.max(args.page_size || 50, 1), 200);
      if (args.before_at) rows = rows.filter(function (r) { return r[key[0]] < args.before_at || (r[key[0]] === args.before_at && String(r[key[1]]) < args.before_id); });
      rows = rows.slice(0, lim);
      var last = rows[lim - 1];
      return { rows: rows, next: rows.length === lim && last ? { at: last[key[0]], id: String(last[key[1]]) } : null };
    }
    function desc(key) { return function (a, b) { return a[key[0]] < b[key[0]] ? 1 : a[key[0]] > b[key[0]] ? -1 : String(a[key[1]]) < String(b[key[1]]) ? 1 : -1; }; }
    function adminUsageDrill(args) {
      var s = server();
      if (window.KDFakeNoDrill) return err('Could not find the function public.admin_usage_drill in the schema cache', 'PGRST202');
      if (!isAdmin(s)) return err('Only the admin can see Insights', '42501');
      var f = args.f || {}, by = args.by || 'people';
      var days = Math.min(Math.max(args.days || 30, 1), 730), now = Date.now(), since = now - days * 86400000;
      var profs = profilesById(s);
      var ok = function (uid) { var p = profs[uid]; return p && !p.disabled && (args.include_me !== false || uid !== me()); };
      var out = { by: by, days: days, now: new Date(now).toISOString() };
      if (by === 'workouts') {
        var w = (s.tables.sessions || []).filter(function (x) {
          return x.status === 'done' && x.ended_at && Date.parse(x.ended_at) >= since && ok(x.user_id) && (!f.user || x.user_id === f.user)
            && (!f.week || monday(x.ended_at.slice(0, 10)) === f.week) && (!f.day || x.ended_at.slice(0, 10) === f.day);
        }).map(function (x) {
          var secs = x.active_seconds != null ? x.active_seconds : Math.round((Date.parse(x.ended_at) - Date.parse(x.started_at)) / 1000);
          return { id: x.id, user_id: x.user_id, person: profs[x.user_id].display_name, avatar_path: profs[x.user_id].avatar_path || null, name: x.name || 'Workout',
            started_at: x.started_at, ended_at: x.ended_at, seconds: secs, sets: (s.tables.session_sets || []).filter(function (z) { return z.session_id === x.id; }).length };
        }).sort(desc(['ended_at', 'id']));
        out.summary = { workouts: w.length, people: uniq(w, function (x) { return x.user_id; }), seconds: w.reduce(function (a, x) { return a + x.seconds; }, 0) };
        return { data: Object.assign(out, page(w, ['ended_at', 'id'], args)), error: null };
      }
      var all = (s.tables.app_events || []);
      var secs = screenSeconds(all.filter(function (e) { return Date.parse(e.at) >= since - 86400000; }));
      var ev = all.filter(function (e) {
        if (Date.parse(e.at) < since || !ok(e.user_id)) return false;
        var d = local(e), day = lday(e);
        return (!f.user || e.user_id === f.user) && (!f.visit || e.app_session === f.visit) && (!f.name || e.name === f.name)
          && (!f.screen || e.screen === f.screen) && (f.dow == null || (d.getUTCDay() + 6) % 7 === +f.dow) && (f.hour == null || d.getUTCHours() === +f.hour)
          && (!f.day || day === f.day) && (!f.week || monday(day) === f.week) && (!f.month || day.slice(0, 7) + '-01' === f.month);
      }).map(function (e) {
        return Object.assign({}, e, { person: profs[e.user_id].display_name, avatar_path: profs[e.user_id].avatar_path || null,
          lt: local(e).toISOString().slice(0, 19).replace('T', ' '), seconds: secs[e.id] != null ? secs[e.id] : null });
      });
      var ts = ev.map(function (e) { return e.at; }).sort();
      out.summary = { events: ev.length, people: uniq(ev, function (e) { return e.user_id; }), visits: uniq(ev.filter(function (e) { return e.app_session; }), function (e) { return e.app_session; }),
        seconds: ev.reduce(function (a, e) { return a + (e.seconds || 0); }, 0), first: ts[0] || null, last: ts[ts.length - 1] || null };
      var rows;
      if (by === 'events') {
        rows = ev.map(function (e) { return { id: e.id, user_id: e.user_id, person: e.person, avatar_path: e.avatar_path, name: e.name, screen: e.screen, props: e.props,
          visit: e.app_session, at: e.at, local_at: e.lt, seconds: e.seconds }; }).sort(desc(['at', 'id']));
        return { data: JSON.parse(JSON.stringify(Object.assign(out, page(rows, ['at', 'id'], args)))), error: null };
      }
      if (by === 'visits') {
        rows = group(ev.filter(function (e) { return e.app_session; }), function (e) { return e.app_session; }, function (k, r) {
          var t = r.map(function (e) { return e.at; }).sort(), whole = all.filter(function (a) { return a.app_session === k; }), wt = whole.map(function (a) { return Date.parse(a.at); });
          return { id: k, user_id: r[0].user_id, person: r[0].person, avatar_path: r[0].avatar_path, start: t[0], stop: t[t.length - 1],
            local_start: r.map(function (e) { return e.lt; }).sort()[0], events: r.length, seconds: r.reduce(function (a, e) { return a + (e.seconds || 0); }, 0),
            all_events: whole.length, length_s: Math.round((Math.max.apply(null, wt) - Math.min.apply(null, wt)) / 1000) };
        }).sort(desc(['start', 'id']));
        return { data: JSON.parse(JSON.stringify(Object.assign(out, page(rows, ['start', 'id'], args)))), error: null };
      }
      if (by === 'screens') {
        out.rows = group(ev.filter(function (e) { return e.name === 'screen' && e.screen; }), function (e) { return e.screen; }, function (k, r) {
          var tot = r.reduce(function (a, e) { return a + (e.seconds || 0); }, 0);
          return { screen: k, events: r.length, people: uniq(r, function (e) { return e.user_id; }), seconds: tot, avg_seconds: Math.round(tot / r.length) };
        }).sort(function (a, b) { return b.events - a.events; });
        out.next = null;
        return { data: out, error: null };
      }
      var plus7 = function (d) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 7); return x.toISOString().slice(0, 10); };
      rows = group(ev, function (e) { return e.user_id; }, function (k, r) {
        var t = r.map(function (e) { return e.at; }).sort();
        return { user_id: k, person: r[0].person, avatar_path: r[0].avatar_path, events: r.length, visits: uniq(r, function (e) { return e.app_session; }),
          active_days: uniq(r, lday), seconds: r.reduce(function (a, e) { return a + (e.seconds || 0); }, 0), first: t[0], last: t[t.length - 1],
          back: f.week ? all.some(function (a) { return a.user_id === k && monday(lday(a)) === plus7(f.week); }) : null };
      }).sort(desc(['last', 'user_id']));
      return { data: JSON.parse(JSON.stringify(Object.assign(out, page(rows, ['last', 'user_id'], args)))), error: null };
    }
    function reportsRpc(name, args) {
      var s = server();
      if (window.KDFakeNoDrill) return err('Could not find the function public.' + name + ' in the schema cache', 'PGRST202');
      if (!isAdmin(s)) return err('Admins only', '42501');
      s.reports = s.reports || { kind: null, utc_hour: null, last: [], labels: null };
      var configured = !!window.KDFakeEmailReady;
      if (name === 'admin_email_report') {
        if (!configured) return err('Email is not set up yet: add the Brevo key and sender to Vault (supabase/README.md)', 'P0001');
        s.reports.labels = args.labels || s.reports.labels;
        // Like 016: the result is copied onto the report once the email
        // service answers (after two polls here, so Sending shows first).
        s.reports.last.unshift({ id: s.reports.last.length + 1, sent_at: new Date().toISOString(), kind: args.kind, scheduled: false, polls: 0,
          status_code: window.KDFakeSendError ? 401 : 201, error: window.KDFakeSendError || null });
        save(s);
        return { data: { id: s.reports.last.length }, error: null };
      }
      if (name === 'admin_report_result') {
        if (window.KDFakeNoReportResult) return err('Could not find the function public.admin_report_result in the schema cache', 'PGRST202');
        var rep = s.reports.last.filter(function (x) { return x.id === args.report_id; })[0];
        if (!rep) return err('No such report', 'P0002');
        rep.polls++;
        save(s);
        var answered = rep.polls > 1 && !window.KDFakeNoAnswer;
        return { data: { id: rep.id, kind: rep.kind, state: !answered ? 'sending' : rep.error || rep.status_code >= 300 ? 'failed' : 'sent',
          status_code: answered ? rep.status_code : null, error: answered ? rep.error : null }, error: null };
      }
      if (name === 'admin_report_schedule') {
        s.reports.kind = args.kind || null;
        s.reports.utc_hour = args.kind ? args.utc_hour : null;
        save(s);
      }
      var monday = s.reports.last.filter(function (x) { return x.scheduled; })[0];
      return { data: { configured: configured, kind: s.reports.kind, utc_hour: s.reports.utc_hour,
        missed: monday && monday.error ? { sent_at: monday.sent_at, kind: monday.kind, error: monday.error } : null }, error: null };
    }

    /* Like supabase/007_delete_account.sql: refuse while photos remain, then
     * delete every row the caller owns (the cascade) and their invites. */
    function deleteAccount() {
      var sess = session();
      if (!sess) return Promise.resolve(err('Sign in first'));
      if (window.KDFakeNoDelete) return Promise.resolve(err('Could not find the function public.delete_my_account without parameters in the schema cache', 'PGRST202'));
      var id = sess.user.id;
      var f = {};
      try { f = JSON.parse(localStorage.getItem('fake-files')) || {}; } catch (e) {}
      if (Object.keys(f).some(function (k) { return k.indexOf('avatars/' + id + '/') === 0; })) return Promise.resolve(err('Your photos are still stored. Try again.', 'P0001'));
      var s = server(), t = s.tables;
      var mySessions = (t.sessions || []).filter(function (r) { return r.user_id === id; }).map(function (r) { return r.id; });
      Object.keys(t).forEach(function (name) {
        t[name] = t[name].filter(function (r) {
          if (name === 'profiles') return r.id !== id;
          if (name === 'session_sets') return mySessions.indexOf(r.session_id) < 0;
          if (name === 'invites') return r.created_by !== id && r.used_by !== id;
          if (name === 'notifications') return r.user_id !== id && r.actor_id !== id;
          if (name === 'conversations') return r.a !== id && r.b !== id;
          if (name === 'messages') return r.sender_id !== id && (t.conversations || []).some(function (c) { return c.id === r.conversation_id && c.a !== id && c.b !== id; });
          if (name === 'blocks') return r.blocker_id !== id && r.blocked_id !== id;
          return r.user_id !== id && r.owner_id !== id;
        });
      });
      Object.keys(s.invites).forEach(function (c) { if (s.invites[c].used_by === id) delete s.invites[c]; });
      s.deleted = (s.deleted || []).concat(id);
      save(s);
      return Promise.resolve({ data: null, error: null });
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
      // Storage: files kept as data URLs in localStorage['fake-files'].
      storage: {
        from: function (bucket) {
          function files() { try { return JSON.parse(localStorage.getItem('fake-files')) || {}; } catch (e) { return {}; } }
          return {
            upload: function (path, blob) {
              if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
              return new Promise(function (res) {
                var fr = new FileReader();
                fr.onload = function () { var f = files(); f[bucket + '/' + path] = fr.result; localStorage.setItem('fake-files', JSON.stringify(f)); res({ data: { path: path }, error: null }); };
                fr.readAsDataURL(blob);
              });
            },
            remove: function (paths) {
              var f = files(); paths.forEach(function (p) { delete f[bucket + '/' + p]; });
              localStorage.setItem('fake-files', JSON.stringify(f));
              return Promise.resolve({ data: [], error: null });
            },
            list: function (folder, opts) {
              if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
              var pre = bucket + '/' + folder + '/';
              var names = Object.keys(files()).filter(function (k) { return k.indexOf(pre) === 0; }).map(function (k) { return { name: k.slice(pre.length) }; });
              return Promise.resolve({ data: names.slice(0, (opts && opts.limit) || 100), error: null });
            },
            download: function (path) {
              var u = files()[bucket + '/' + path];
              if (!u) return Promise.resolve(err('Object not found'));
              return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return { data: b, error: null }; });
            },
            createSignedUrl: function (path) {
              var u = files()[bucket + '/' + path];
              return Promise.resolve(u ? { data: { signedUrl: u }, error: null } : err('Object not found'));
            }
          };
        }
      },
      rpc: function (name, args) {
        if (window.KDFakeFail) return Promise.resolve(err('Network request failed'));
        if (name === 'delete_my_account') return deleteAccount();
        if ((name === 'feed' || name === 'post_comments') && window.KDFakeNoTimeline) {
          return Promise.resolve(err('Could not find the function public.' + name + ' in the schema cache', 'PGRST202'));
        }
        if (name === 'feed') return Promise.resolve(feed(args || {}));
        if (name === 'admin_usage') return Promise.resolve(adminUsage(args || {}));
        if (name === 'invite_preview') return Promise.resolve(invitePreview(args || {}));
        if (name === 'admin_members') return Promise.resolve(adminMembers(args || {}));
        if (name === 'admin_usage_person') return Promise.resolve(adminUsagePerson(args || {}));
        if (name === 'admin_usage_drill') return Promise.resolve(adminUsageDrill(args || {}));
        if (['admin_report_status', 'admin_email_report', 'admin_report_result', 'admin_report_schedule'].indexOf(name) >= 0) return Promise.resolve(reportsRpc(name, args || {}));
        if (name === 'post_comments') return Promise.resolve(postComments(args || {}));
        if (['my_notifications', 'unread_notifications', 'mark_notifications_read'].indexOf(name) >= 0 && window.KDFakeNoNotify) {
          return Promise.resolve(err('Could not find the function public.' + name + ' in the schema cache', 'PGRST202'));
        }
        if (name === 'my_notifications') return Promise.resolve(myNotifications(args || {}));
        if (['start_chat', 'my_chats', 'chat_info', 'chat_messages', 'mark_chat_read', 'unread_chats'].indexOf(name) >= 0) {
          if (window.KDFakeNoChat) return Promise.resolve(err('Could not find the function public.' + name + ' in the schema cache', 'PGRST202'));
          return Promise.resolve(chatRpc(name, args || {}));
        }
        if (name === 'unread_notifications') {
          var who = (session() || { user: {} }).user.id;
          var mine = (server().tables.notifications || []).filter(function (n) { return n.user_id === who && !n.read_at; });
          return Promise.resolve({ data: Math.min(mine.length, 100), error: null });
        }
        if (name === 'mark_notifications_read') {
          var sv = server(), now = new Date().toISOString(), reader = (session() || { user: {} }).user.id;
          (sv.tables.notifications || []).forEach(function (n) { if (n.user_id === reader && !n.read_at) n.read_at = now; });
          save(sv);
          return Promise.resolve({ data: null, error: null });
        }
        if (name === 'can_invite') {
          if (window.KDFakeNoLevels) return Promise.resolve(err('Could not find the function public.can_invite in the schema cache', 'PGRST202'));
          var sv2 = server(), uid = (session() || { user: {} }).user.id;
          var prof = sv2.tables.profiles.filter(function (p) { return p.id === uid; })[0];
          var lvl = (sv2.tables.member_levels || []).filter(function (l) { return l.user_id === uid; })[0];
          return Promise.resolve({ data: !!prof && !prof.disabled && (prof.role === 'admin' || !!(lvl && lvl.level === 'ambassador')), error: null });
        }
        if (name !== 'redeem_invite') return Promise.resolve(err('Unknown function'));
        var sess = session();
        if (!sess) return Promise.resolve(err('Sign in first'));
        var s = server();
        var me = s.tables.profiles.filter(function (p) { return p.id === sess.user.id; })[0];
        if (me) return Promise.resolve({ data: me, error: null });
        var code = String(args.invite_code).trim();
        var inv = s.invites[code] || (s.tables.invites || []).filter(function (r) { return r.code === code; })[0];
        if (!inv || inv.used_by || (inv.expires_at && Date.parse(inv.expires_at) < Date.now())) return Promise.resolve(err('That invite code is not valid or was already used'));
        me = { id: sess.user.id, display_name: args.name, role: inv.role, disabled: false, units: 'kg', visibility: 'members', handle: null, bio: null, avatar_path: null };
        s.tables.profiles.push(me);
        if (inv.level === 'ambassador' && inv.role === 'member') {
          (s.tables.member_levels = s.tables.member_levels || []).push({ user_id: me.id, level: 'ambassador', set_by: inv.created_by || null });
        }
        inv.used_by = sess.user.id;
        inv.used_at = new Date().toISOString();
        if (inv.created_by && inv.created_by !== sess.user.id && wanted(s, inv.created_by, 'joined')) {
          addNote(s, { user_id: inv.created_by, kind: 'joined', actor_id: sess.user.id, key: 'joined:' + sess.user.id });
        }
        save(s);
        return Promise.resolve({ data: me, error: null });
      }
    };
  };
})();
