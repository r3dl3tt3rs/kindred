/* A member: their friend card and their posts.
 *   #person/<member id>
 * The card comes from member_cards (supabase/009_timeline.sql), which shows
 * only the parts the member switched on. Posts page like the timeline.
 * Your own page is what friends see, plus your private posts (marked).
 */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;

  KD.views.person = {
    render: function (main, route) {
      var id = route.arg;
      var u = C.state.user;
      var self = u && u.id === id;
      var head = h('header.page', h('a.back', { href: '#friends' }, 'Friends'), h('h1', 'Profile'));
      main.appendChild(head);
      if (!KD.social.ready()) {
        main.appendChild(h('div.empty', h('p', 'Sign in to see profiles.'), h('a.btn', { href: '#account' }, 'Sign in')));
        return;
      }
      return KD.social.card(id).then(function (p) {
        if (!p) {
          main.appendChild(h('div.empty#person-gone', h('p', 'This profile is private, or the member has left.')));
          return;
        }
        head.querySelector('h1').textContent = p.display_name || 'Profile';
        main.appendChild(KD.friendCard(p, p.stats || {}, { badge: self ? 'You' : null, none: 'No stats shared.' }));
        if (self) main.appendChild(h('p.small.muted', 'This is what friends see. Change it on your Profile.'));
        else if (KD.chat.ready()) {
          main.appendChild(h('button.btn.primary.wide#person-message', { type: 'button', onclick: function (e) {
            e.target.disabled = true;
            KD.chat.start(id).then(function (cid) { KD.nav.go('chat', cid); }, function (er) { e.target.disabled = false; KD.toast(er.message); });
          } }, 'Message'));
        }

        main.appendChild(h('h3', self ? 'Your posts' : 'Posts'));
        var list = h('div.feed#person-feed');
        var more = h('div');
        main.appendChild(list);
        main.appendChild(more);
        var next = null;
        function load() {
          return KD.social.feed({ author: id, before: next }).then(function (page) {
            next = page.next;
            page.rows.forEach(function (r) { list.appendChild(KD.postCard(r)); });
            if (!list.children.length) list.appendChild(h('p.sub', self ? 'You have not shared a workout yet.' : 'No posts yet.'));
            more.textContent = '';
            if (next) more.appendChild(h('button.btn.wide#person-more', { type: 'button', onclick: load }, 'Show more'));
          }, function (e) { more.textContent = ''; more.appendChild(h('div.notice.soft', e.message)); });
        }
        return load();
      }, function (e) {
        main.appendChild(h('div.notice.soft#person-error', e.message));
      });
    }
  };
})();
