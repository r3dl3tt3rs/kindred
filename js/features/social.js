/* The timeline: posts, cheers, comments and friend cards.
 *
 * Your own workout posts are local first, like everything else: a post is a
 * row in the 'posts' store (its id is the workout's id, so one workout has
 * at most one post) and goes up through the outbox after the workout itself.
 * A note (kind 'note') is a post of your own words, with a new id.
 * Making a post private, or sharing it again, changes its visibility.
 *
 * Reading the timeline needs the network: KD.social.feed pages through the
 * feed() function in supabase/009_timeline.sql, newest first, by a cursor
 * (the last post's created_at and id), PAGE posts at a time. The first page
 * is kept in memory so switching tabs shows it at once while it refreshes.
 *
 * Friend cards come from the member_cards view, which applies each person's
 * share switches on the server. Your own card (workouts, streak, workouts a
 * week, top lifts; never body stats) is worked out here and saved to
 * profile_cards after each sync, when it changed.
 */
(function () {
  var KD = window.KD;
  var PAGE = 20;
  var CPAGE = 50;
  var cache = { feed: null, at: 0 };   // first page of the timeline
  var lastCard = null;                // JSON of the card last saved

  function sb() { return KD.cloud.client(); }
  function me() { var u = KD.cloud.state.user; return u ? u.id : null; }

  function check(res) {
    if (res && res.error) {
      var msg = res.error.message || 'Something went wrong';
      if (/schema cache|could not find the function|does not exist|PGRST20[2-5]|42883|42P01/i.test(msg + ' ' + res.error.code)) {
        msg = 'The timeline needs the latest database update (supabase/README.md, step 10).';
      }
      if (/Failed to fetch|Network/i.test(msg)) msg = 'Kindred could not reach the server. Check your connection and pull to refresh.';
      var e = new Error(msg); e.code = res.error.code; throw e;
    }
    return res ? res.data : null;
  }

  function counts(row) {
    row.like_count = Number(row.like_count) || 0;
    row.comment_count = Number(row.comment_count) || 0;
    row.liked = !!row.liked;
    return row;
  }

  var S = KD.social = {
    PAGE: PAGE,

    /* Can this phone read the timeline? */
    ready: function () { return KD.cloud.configured() && KD.cloud.isMember(); },

    /* A page of posts. opts: { before: { at, id }, author, size }.
     * Resolves { rows, next } where next is the cursor for the following
     * page, or null at the end. */
    feed: function (opts) {
      opts = opts || {};
      var size = opts.size || PAGE;
      var args = { page_size: size };
      if (opts.before) { args.before_at = opts.before.at; args.before_id = opts.before.id; }
      if (opts.author) args.author = opts.author;
      return sb().rpc('feed', args).then(check).then(function (rows) {
        rows = (rows || []).map(counts);
        var last = rows[rows.length - 1];
        var out = { rows: rows, next: rows.length === size && last ? { at: last.created_at, id: last.id } : null };
        if (!opts.before && !opts.author) cache = { feed: out, at: Date.now() };
        return out;
      });
    },
    cached: function () { return cache.feed; },
    forget: function () { cache = { feed: null, at: 0 }; },

    /* One post (opened from a link or a list). */
    post: function (id) {
      var hit = cache.feed && cache.feed.rows.filter(function (r) { return r.id === id; })[0];
      return sb().rpc('feed', { one_post: id, page_size: 1 }).then(check).then(function (rows) {
        return rows && rows[0] ? counts(rows[0]) : null;
      }, function (e) { if (hit) return hit; throw e; });
    },

    /* Cheer (like) a post, or take the cheer back. Updates row in place. */
    cheer: function (row, on) {
      var uid = me();
      if (!uid) return Promise.reject(new Error('Sign in first.'));
      if (!!row.liked === !!on) return Promise.resolve(row);
      row.liked = !!on;
      if (on) KD.usage && KD.usage.track('cheer', { own: row.user_id === uid });
      row.like_count = Math.max(0, row.like_count + (on ? 1 : -1));
      var q = on ? sb().from('likes').insert({ post_id: row.id, user_id: uid })
        : sb().from('likes').delete().eq('post_id', row.id).eq('user_id', uid);
      return q.then(function (res) {
        // Cheering twice (another device) is fine.
        if (res && res.error && res.error.code === '23505') return row;
        check(res);
        return row;
      }).catch(function (e) {
        row.liked = !on;
        row.like_count = Math.max(0, row.like_count + (on ? -1 : 1));
        throw e;
      });
    },

    /* A page of a post's comments, oldest first. after: { at, id }. */
    comments: function (postId, after) {
      var args = { pid: postId, page_size: CPAGE };
      if (after) { args.after_at = after.at; args.after_id = after.id; }
      return sb().rpc('post_comments', args).then(check).then(function (rows) {
        rows = rows || [];
        var last = rows[rows.length - 1];
        return { rows: rows, next: rows.length === CPAGE && last ? { at: last.created_at, id: last.id } : null };
      });
    },

    comment: function (postId, text) {
      var body = String(text || '').trim().slice(0, 1000);
      if (!body) return Promise.reject(new Error('Write something first.'));
      var row = { id: KD.util.uuid(), post_id: postId, user_id: me(), body: body };
      return sb().from('comments').insert(row).then(check).then(function () {
        KD.usage && KD.usage.track('comment');
        var p = KD.cloud.state.profile || {};
        return Object.assign(row, { created_at: KD.util.nowIso(), author_name: p.display_name, author_handle: p.handle, author_avatar: p.avatar_path });
      });
    },

    deleteComment: function (id) {
      return sb().from('comments').delete().eq('id', id).then(check);
    },

    /* A member's card: { id, display_name, handle, bio, avatar_path, stats } or null. */
    card: function (userId) {
      return sb().from('member_cards').select('*').eq('id', userId).maybeSingle().then(check);
    },

    /* --- Your own posts (local first) --- */

    postFor: function (sessionId) { return KD.db.get('posts', sessionId); },

    /* Share a finished workout, or update what its post says.
     * opts: { visibility: 'members'|'private', caption } (both optional). */
    share: function (sessionId, opts) {
      opts = opts || {};
      return Promise.all([KD.db.get('sessions', sessionId), KD.workout.sets(sessionId), KD.db.all('session_sets'), S.postFor(sessionId)]).then(function (r) {
        var s = r[0], sets = r[1], old = r[3];
        if (!s || s.status !== 'done') return null;
        var body = KD.posts.body(s, sets, r[2]);
        var row = Object.assign({}, old || { id: s.id, kind: 'workout', session_id: s.id, created_at: s.ended_at || KD.util.nowIso() }, {
          body: body,
          visibility: opts.visibility || (old ? old.visibility : 'members')
        });
        if (opts.caption !== undefined) row.caption = String(opts.caption || '').trim().slice(0, 500) || null;
        if (old && old.visibility === row.visibility && (old.caption || null) === (row.caption || null) && JSON.stringify(old.body) === JSON.stringify(body)) return old;
        S.forget();
        if (!old) KD.usage && KD.usage.track('post_workout', { private: row.visibility === 'private', caption: !!row.caption });
        return KD.db.put('posts', row);
      });
    },

    /* Keep a posted workout's summary current after its sets change. */
    refresh: function (sessionId) {
      return S.postFor(sessionId).then(function (p) { return p ? S.share(sessionId) : null; });
    },

    /* id: the post's id (a workout's post has the workout's id). */
    setVisibility: function (id, visibility) {
      return S.postFor(id).then(function (p) {
        if (!p) return visibility === 'members' ? S.share(id, { visibility: 'members' }) : null;
        S.forget();
        if (visibility === 'private') KD.usage && KD.usage.track('post_private');
        return KD.db.put('posts', Object.assign({}, p, { visibility: visibility }));
      });
    },

    remove: function (id) {
      S.forget();
      return S.postFor(id).then(function (p) {
        if (p) KD.usage && KD.usage.track('post_remove', { kind: p.kind || 'workout' });
        return p ? KD.db.del('posts', id) : null;
      });
    },

    /* A post of your own words, not tied to a workout. Saved here first,
     * then sent straight away; resolves { row, sent }. */
    note: function (text) {
      var caption = String(text || '').trim().slice(0, 500);
      if (!caption) return Promise.reject(new Error('Write something first.'));
      var row = { id: KD.util.uuid(), kind: 'note', session_id: null, caption: caption, body: {}, visibility: 'members', created_at: KD.util.nowIso() };
      S.forget();
      KD.usage && KD.usage.track('post_note');
      return KD.db.put('posts', row).then(function () { return KD.sync.run({ pull: false }); })
        .then(function () { return KD.sync.pending(); })
        .then(function (left) { return { row: row, sent: !left }; });
    },

    /* New workouts post automatically unless set to "Only if I choose"
     * (Settings, the share switch 'activity'). */
    shareByDefault: function () {
      var sh = KD.prefs.get('share') || {};
      return sh.activity !== false;
    },

    /* Work out your card and save it for friends, when it changed. Body
     * stats never go in it: the server adds them from your setup answers,
     * and only when you switched them on. */
    publishCard: function () {
      if (!S.ready() || !KD.account.mine()) return Promise.resolve(false);
      return Promise.all([KD.workout.history(), KD.db.all('session_sets'), KD.library.load()]).then(function (r) {
        var st = r[0].length ? KD.insights.trackedOnly(KD.insights.compute(r[0], r[1], KD.library.get, Date.now()), KD.library.tracked) : null;
        var c = KD.insights.card(st, { workouts: true, streak: true, perWeek: true, lifts: true }, null);
        var card = {};
        ['workouts', 'streak', 'perWeek'].forEach(function (k) { if (c[k] != null) card[k] = c[k]; });
        if (c.top.length) card.top = c.top.map(function (t) { return { name: String(t.name || '').slice(0, 60), weight: t.weight, reps: t.reps }; });
        var json = JSON.stringify(card);
        if (json === lastCard) return false;
        return sb().from('profile_cards').upsert([{ user_id: me(), card: card }]).then(function (res) {
          if (res && res.error) { console.warn('Card not saved', res.error.message); return false; }
          lastCard = json;
          return true;
        });
      }).catch(function (e) { console.warn('Card not saved', e); return false; });
    }
  };
})();
