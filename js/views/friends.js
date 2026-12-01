/* Friends tab: the timeline.
 *   #friends
 * Members' shared workouts and goal hits, newest first, 20 at a time; more
 * load as you reach the end. Pull to refresh (installed app) or come back to
 * the tab to see new posts. Write a post of your own at the top. The first page shows at once from memory while a
 * fresh one loads. See js/features/social.js and supabase/009_timeline.sql.
 */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;

  function header(main) {
    main.appendChild(h('header.page.feedhead',
      h('div.row', h('h1.grow', 'Friends'),
        C.canInvite && C.canInvite() ? h('a.btn.small#feed-invite', { href: '#invites' }, 'Invite') : null),
      h('p.sub', 'Workouts, goals and posts from people on Kindred. Double-tap a post to cheer.')));
  }

  function signedOut(main) {
    var signed = C.state.user;
    main.appendChild(h('div.card.feed-join#feed-join',
      h('div.title', signed ? 'Join Kindred to see your friends' : 'Your friends are here'),
      h('p.sub', signed ? 'You are signed in. Got a code from a friend? Drop it in to join and see the timeline.'
        : 'Sign in to see your friends’ workouts, cheer them on and share your own. Kindred is invite only.'),
      h('a.btn.primary.wide#feed-signin', { href: '#account' }, signed ? 'Enter invite code' : 'Sign in or join')));
  }

  function empty() {
    return h('div.empty#feed-empty',
      h('p', 'Nothing here yet.'),
      h('p.sub', 'Finish a workout and share it, and it shows here for everyone you invite.'),
      C.canInvite && C.canInvite() ? h('a.btn', { href: '#invites' }, 'Invite a friend') : h('a.btn', { href: '#today' }, 'Start a workout'));
  }

  /* Post your own words. Grows as you type; Post sends it. */
  function composer(after) {
    var box = h('textarea#note-text', { name: 'note', rows: 1, maxLength: 500, placeholder: 'What\u2019s on your mind?', 'aria-label': 'Write a post' });
    var btn = h('button.btn.primary.small#post-note', { type: 'button', disabled: true, onclick: function () {
      btn.disabled = true;
      KD.social.note(box.value).then(function (r) {
        box.value = '';
        box.style.height = '';
        wrap.classList.remove('open');
        KD.haptic();
        if (!r.sent) { KD.toast('Saved. It posts when you are back online.'); return; }
        KD.toast('Posted');
        return after();
      }, function (e) { KD.toast(e.message); }).then(function () { btn.disabled = !box.value.trim(); });
    } }, 'Post');
    var p = KD.cloud.state.profile;
    var wrap = h('div.card.note-composer#note-composer', KD.avatar(p), h('div.grow', box, h('div.nc-foot', h('span.small.muted.nc-count'), btn)));
    KD.autosize(box, 200);
    box.addEventListener('focus', function () { wrap.classList.add('open'); });
    box.addEventListener('blur', function () { if (!box.value.trim()) setTimeout(function () { if (document.activeElement !== btn) wrap.classList.remove('open'); }, 150); });
    box.addEventListener('input', function () {
      btn.disabled = !box.value.trim();
      var left = 500 - box.value.length;
      wrap.querySelector('.nc-count').textContent = left < 100 ? left + ' left' : '';
    });
    return wrap;
  }

  KD.views.friends = {
    render: function (main) {
      header(main);
      if (!C.configured() || !KD.social.ready()) { signedOut(main); return; }

      var list = h('div.feed#feed');
      var more = h('div.feed-more');
      main.appendChild(composer(function () { KD.social.forget(); return first(true); }));
      main.appendChild(list);
      main.appendChild(more);
      var next = null, loading = false, seen = {};
      var observer = null;

      function add(rows) {
        rows.forEach(function (r) {
          if (seen[r.id]) return;
          seen[r.id] = true;
          list.appendChild(KD.postCard(r, { onRemoved: function () {
            var el = list.querySelector('[data-post="' + r.id + '"]');
            if (el) el.remove();
            if (!list.children.length) list.appendChild(empty());
          } }));
        });
      }
      function foot() {
        more.textContent = '';
        if (observer) { observer.disconnect(); observer = null; }
        if (!next) {
          if (list.querySelector('.post')) more.appendChild(h('p.small.muted.feed-end', 'You are all caught up.'));
          return;
        }
        var btn = h('button.btn.wide#feed-load-more', { type: 'button', onclick: loadMore }, 'Show more');
        more.appendChild(btn);
        // Load the next page as the end comes into view.
        if ('IntersectionObserver' in window) {
          observer = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) loadMore(); }, { rootMargin: '600px 0px' });
          observer.observe(btn);
        }
      }
      function fail(e) {
        more.textContent = '';
        more.appendChild(h('div.notice.soft#feed-error', h('p', e.message),
          h('button.btn.small', { type: 'button', onclick: function () { more.textContent = ''; first(); } }, 'Try again')));
      }
      function loadMore() {
        if (loading || !next) return;
        loading = true;
        KD.social.feed({ before: next }).then(function (page) {
          loading = false;
          next = page.next;
          add(page.rows);
          foot();
        }, function (e) { loading = false; fail(e); });
      }
      function draw(page) {
        list.textContent = '';
        seen = {};
        next = page.next;
        if (!page.rows.length) list.appendChild(empty());
        add(page.rows);
        foot();
      }
      function first(force) {
        return KD.social.feed().then(function (page) {
          // Redraw only when something changed, so the list never jumps.
          if (!force && cached && JSON.stringify(page.rows) === JSON.stringify(cached.rows)) return;
          draw(page);
        }, function (e) {
          if (!cached) list.textContent = '';
          fail(e);
        });
      }

      var cached = KD.social.cached();
      if (cached) { draw(cached); first(); return; }
      list.appendChild(h('p.sub.feed-loading', 'Loading the timeline…'));
      return first();
    }
  };
})();
