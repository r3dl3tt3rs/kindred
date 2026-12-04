/* Notifications tab.
 *   #notifications
 * Newest first, 30 at a time; more load as you reach the end. Cheers on one
 * post group into one line ("Sam and 2 others cheered your workout").
 * Unread ones are marked until you leave; opening the tab marks them read.
 * Each opens what it is about: the post, the member, the goal or the phase
 * review. See js/features/notify.js and supabase/012_notifications.sql. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;

  var ICON = {
    goal_missed: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 3h2v6h-2zm0 8h2v2h-2z',
    goal_deadline: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm0 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
    phase_ready: 'M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2zM5 9v10h14V9zm5.6 8.2L7.4 14l1.4-1.4 1.8 1.8 4.6-4.6 1.4 1.4z'
  };

  function what(kind) { return kind === 'workout' ? 'workout' : /^goal_/.test(kind) ? 'goal post' : 'post'; }
  function quote(s) { return s ? '“' + s + '”' : ''; }
  function day(k) { return KD.schedule.parse(k).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); }

  /* Cheers on the same post, next to each other in the list, become one. */
  function group(rows) {
    var out = [], byPost = {};
    rows.forEach(function (r) {
      if (r.kind === 'cheer' && r.post_id) {
        var g = byPost[r.post_id];
        if (g) { g.others.push(r); if (!r.read_at) g.unread = true; return; }
        g = byPost[r.post_id] = { row: r, others: [], unread: !r.read_at };
        out.push(g);
        return;
      }
      out.push({ row: r, others: [], unread: !r.read_at });
    });
    return out;
  }

  /* Who, what, a line under it, and where it goes. */
  function describe(g) {
    var r = g.row, d = r.data || {};
    var who = r.actor_name || 'A member';
    var n = g.others.length;
    var whoAll = n ? who + (n === 1 ? ' and ' + (g.others[0].actor_name || 'one other') : ' and ' + n + ' others') : who;
    switch (r.kind) {
      case 'cheer': return { who: whoAll, text: ' cheered your ' + what(r.post_kind), line: r.post_line, href: '#post/' + r.post_id };
      case 'comment': return { who: who, text: ' commented on your ' + what(r.post_kind), line: quote(r.comment_line), href: '#post/' + r.post_id };
      case 'reply': return { who: who, text: ' also commented on a post you commented on', line: quote(r.comment_line), href: '#post/' + r.post_id };
      case 'joined': return { who: who, text: ' joined Kindred with your invite. Say hi.', line: r.actor_handle ? '@' + r.actor_handle : '', href: '#person/' + r.actor_id };
      case 'goal_deadline': var dw = d.due_on ? KD.goalRules.dueWords(d.due_on, KD.schedule.key(new Date())) : { lead: 'Goal due soon', rest: '. Time to push.' };
        return { who: dw.lead, text: dw.rest, line: (d.title || 'Your goal') + (d.due_on ? ', due ' + day(d.due_on) : ''), href: r.goal_id ? '#goal/' + r.goal_id : '#goals' };
      case 'goal_missed': return { who: 'Goal date passed', text: '. Reset it with a new date, or close it out.',
        line: (d.title || 'Your goal') + (d.due_on ? ', was due ' + day(d.due_on) : ''), href: r.goal_id ? '#goal/' + r.goal_id : '#goals' };
      case 'phase_ready': return { who: (d.phase || 'Your phase') + ' is done.', text: ' Your next phase is ready to review.', line: d.program || '', href: '#program/review' };
      default: return { who: who, text: '', line: '', href: '#notifications' };
    }
  }

  function badgeIcon(kind) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', ICON[kind]);
    svg.appendChild(p);
    return h('div.avatar.nt-sys', { 'aria-hidden': 'true' }, svg);
  }

  function rowEl(g) {
    var r = g.row, x = describe(g);
    var face = ICON[r.kind] ? badgeIcon(r.kind)
      : KD.avatar({ display_name: r.actor_name || '?', avatar_path: r.actor_avatar });
    return h('a.nt-row' + (g.unread ? '.unread' : ''), { href: x.href, dataset: { kind: r.kind, id: r.id },
      onclick: function () { KD.usage.track('notification_open', { kind: r.kind }); } },
      face,
      h('div.nt-body',
        h('div.nt-text', h('strong', x.who), x.text),
        x.line ? h('div.nt-line', x.line) : null,
        h('div.nt-when', KD.posts.ago(r.created_at))),
      g.unread ? h('span.nt-dot', { 'aria-label': 'New' }) : null);
  }

  function signedOut(main) {
    main.appendChild(h('div.card.feed-join#notifications-join',
      h('div.title', 'Your notifications live here'),
      h('p.sub', C.state.user ? 'Got a code from a friend? Drop it in to join, then cheers, comments and reminders show up here.'
        : 'Sign in to see cheers and comments on your workouts, plus reminders for your goals and program.'),
      h('a.btn.primary.wide', { href: '#account' }, C.state.user ? 'Enter invite code' : 'Sign in or join')));
  }

  function empty() {
    return h('div.empty#notifications-empty',
      h('p', 'Nothing yet.'),
      h('p.sub', 'Cheers and comments on your posts, goal deadlines and your next phase show up here.'));
  }

  KD.views.notifications = {
    render: function (main) {
      main.appendChild(h('header.page', h('h1#notifications-title', 'Notifications')));
      if (!C.configured() || !C.isMember || !C.isMember()) { signedOut(main); return; }

      var list = h('div.nt-list#notifications-list');
      var more = h('div.feed-more');
      main.appendChild(list);
      main.appendChild(more);
      var all = [], next = null, loading = false, observer = null;

      function draw() {
        list.textContent = '';
        if (!all.length) { list.appendChild(empty()); return; }
        group(all).forEach(function (g) { list.appendChild(rowEl(g)); });
      }
      function foot() {
        more.textContent = '';
        if (observer) { observer.disconnect(); observer = null; }
        if (!next) return;
        var btn = h('button.btn.wide#notifications-more', { type: 'button', onclick: loadMore }, 'Show more');
        more.appendChild(btn);
        if ('IntersectionObserver' in window) {
          observer = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) loadMore(); }, { rootMargin: '600px 0px' });
          observer.observe(btn);
        }
      }
      function fail(e) {
        more.textContent = '';
        more.appendChild(h('div.notice.soft#notifications-error', h('p', e.message),
          h('button.btn.small', { type: 'button', onclick: function () { more.textContent = ''; first(); } }, 'Try again')));
      }
      function loadMore() {
        if (loading || !next) return;
        loading = true;
        KD.notify.list({ before: next }).then(function (page) {
          loading = false;
          next = page.next;
          all = all.concat(page.rows);
          draw();
          foot();
        }, function (e) { loading = false; fail(e); });
      }
      function first() {
        return KD.notify.list().then(function (page) {
          all = page.rows;
          next = page.next;
          draw();
          foot();
          KD.notify.markRead();
        }, fail);
      }

      // The last page shows at once while a fresh one loads.
      var cached = KD.notify.cached();
      if (cached) { all = cached.rows; next = cached.next; draw(); foot(); first(); return; }
      return first();
    }
  };
})();
