/* One post and its comments.
 *   #post/<id>
 * Comments are oldest first, 50 at a time. Write one at the bottom. Hold
 * (or right click) your own comment to delete it; the post's author can
 * delete any comment on their post.
 */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;

  function back() { return h('a.back', { href: '#friends' }, 'Friends'); }

  function commentEl(c, post, onGone) {
    var u = C.state.user;
    var canDelete = u && (c.user_id === u.id || post.user_id === u.id);
    var el = h('div.comment', { dataset: { comment: c.id } },
      h('a', { href: KD.nav.href('person', c.user_id), 'aria-label': c.author_name || 'A member' },
        KD.avatar({ display_name: c.author_name || 'A member', avatar_path: c.author_avatar })),
      h('div.grow',
        h('div.c-head', h('a.c-name', { href: KD.nav.href('person', c.user_id) }, c.author_name || 'A member'),
          h('span.c-when', KD.posts.ago(c.created_at))),
        h('p.c-body', c.body)));
    if (canDelete) {
      KD.gestures.longPress(el, function () {
        KD.sheet({ title: 'Comment', actions: [{ id: 'delete-comment', label: 'Delete comment', danger: true, fn: function () {
          KD.social.deleteComment(c.id).then(function () {
            el.remove();
            post.comment_count = Math.max(0, post.comment_count - 1);
            onGone();
          }, function (e) { KD.toast(e.message); });
        } }] });
      });
    }
    return el;
  }

  KD.views.post = {
    render: function (main, route) {
      var id = route.arg;
      main.appendChild(h('header.page', back(), h('h1', 'Post')));
      if (!KD.social.ready()) {
        main.appendChild(h('div.empty', h('p', 'Sign in to see posts.'), h('a.btn', { href: '#account' }, 'Sign in')));
        return;
      }
      return KD.social.post(id).then(function (post) {
        if (!post) {
          main.appendChild(h('div.empty#post-gone', h('p', 'This post is gone, or it is private.'), h('a.btn', { href: '#friends' }, 'Back to Friends')));
          return;
        }
        var cardBox = h('div');
        function drawCard() {
          cardBox.textContent = '';
          cardBox.appendChild(KD.postCard(post, { full: true, onRemoved: function () { KD.nav.back(); } }));
        }
        drawCard();
        main.appendChild(cardBox);

        var list = h('div.comment-list#comments');
        var more = h('div');
        var next = null;
        main.appendChild(h('h3#comments-title', 'Comments'));
        main.appendChild(list);
        main.appendChild(more);

        function emptyNote() {
          if (!list.querySelector('.comment') && !list.querySelector('.c-empty')) list.appendChild(h('p.sub.c-empty', 'No comments yet. Say something nice.'));
        }
        function gone() { drawCard(); emptyNote(); }
        function add(rows) {
          var e = list.querySelector('.c-empty');
          if (rows.length && e) e.remove();
          rows.forEach(function (c) { list.appendChild(commentEl(c, post, gone)); });
        }
        function load() {
          return KD.social.comments(id, next).then(function (page) {
            next = page.next;
            add(page.rows);
            emptyNote();
            more.textContent = '';
            if (next) more.appendChild(h('button.btn.wide#more-comments', { type: 'button', onclick: load }, 'Show more comments'));
          }, function (e) { more.textContent = ''; more.appendChild(h('div.notice.soft', e.message)); });
        }

        // Write a comment.
        var box = h('textarea#comment-text', { name: 'comment', rows: 1, maxLength: 1000, placeholder: 'Add a comment', 'aria-label': 'Add a comment' });
        var send = h('button.btn.primary#send-comment', { type: 'button', onclick: function () {
          var text = box.value.trim();
          if (!text) return;
          send.disabled = true;
          KD.social.comment(id, text).then(function (c) {
            box.value = '';
            box.style.height = '';
            post.comment_count += 1;
            drawCard();
            // Shown in place; when more pages are still to load, it is the newest and loads with them.
            if (!next) add([c]);
            KD.haptic();
          }, function (e) { KD.toast(e.message); }).then(function () { send.disabled = false; });
        } }, 'Send');
        box.addEventListener('input', function () { box.style.height = ''; box.style.height = Math.min(140, box.scrollHeight) + 'px'; });
        main.appendChild(h('div.composer', box, send));
        return load();
      }, function (e) {
        main.appendChild(h('div.notice.soft#post-error', e.message));
      });
    }
  };
})();
