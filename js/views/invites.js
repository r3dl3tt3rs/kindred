/* Invites: admins make single-use invite codes and share a join link.
 *   #invites
 * The link opens Account with the code filled in (#account?invite=<code>). */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var U = KD.util;

  function message(code) {
    return 'Join me on Kindred, our workout app. Open this link, sign in with your email, and your invite code '
      + code + ' is filled in for you: ' + C.inviteLink(code);
  }

  /* Share sheet where there is one (phones), else copy to the clipboard. */
  function share(code) {
    var text = message(code);
    if (navigator.share) {
      return navigator.share({ title: 'Join me on Kindred', text: text }).catch(function (e) {
        if (e && e.name === 'AbortError') return;
        return copy(text);
      });
    }
    return copy(text);
  }
  function copy(text) {
    return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
      .then(function () { KD.toast('Invite copied. Paste it into a text.'); },
        function () { KD.toast('Copy the link shown under the invite.'); });
  }

  function status(r) {
    if (r.used_by) return { cls: '.joined', text: 'Joined' + (r.joined_name ? ': ' + r.joined_name : '') + (r.used_at ? ' · ' + U.date(r.used_at) : '') };
    if (r.expires_at && Date.parse(r.expires_at) < Date.now()) return { cls: '.expired', text: 'Expired ' + U.date(r.expires_at) };
    return { cls: '.waiting', text: 'Waiting' + (r.expires_at ? ' · valid until ' + U.date(r.expires_at) : '') };
  }

  KD.views.invites = {
    render: function (main) {
      main.appendChild(h('header.page', h('a.back', { href: '#account' }, 'Account'), h('h1', 'Invite friends')));
      if (!C.isAdmin()) {
        main.appendChild(h('p.sub', 'Only the admin can invite people for now. Ask them for an invite code.'));
        return;
      }
      var err = h('p.error', { role: 'alert', hidden: true });
      var note = h('input.text', { type: 'text', name: 'invite-note', maxLength: 60, placeholder: 'Who is it for? (only you see this)', 'aria-label': 'Who is it for' });
      var make = h('button.btn.primary.big.wide#make-invite', {
        onclick: function () {
          err.hidden = true;
          make.disabled = true;
          C.createInvite(note.value).then(function (row) {
            note.value = '';
            make.disabled = false;
            return share(row.code).then(function () { KD.nav.refresh(); });
          }, function (e) { make.disabled = false; err.hidden = false; err.textContent = e.message; });
        }
      }, 'Make an invite');
      main.appendChild(h('section.form',
        h('p.sub', 'Each invite works once, for one person, for ' + KD.config.inviteDays + ' days. Kindred makes a code and a link you can text. Your friend opens the link, signs in with their email, and joins.'),
        h('label', 'Who is it for', note), err, make));

      var list = h('section#invite-list', h('p.sub', 'Loading invites...'));
      main.appendChild(list);
      return C.listInvites().then(function (rows) {
        list.textContent = '';
        list.appendChild(h('h3', 'Your invites'));
        if (!rows.length) { list.appendChild(h('p.hint', 'No invites yet.')); return; }
        rows.forEach(function (r) {
          var st = status(r);
          var open = !r.used_by && st.cls === '.waiting';
          var armed = false;
          var cancel = open ? h('button.link.danger', { type: 'button', onclick: function () {
            if (!armed) { armed = true; cancel.textContent = 'Tap again to cancel'; return; }
            C.cancelInvite(r.code).then(function () { KD.toast('Invite cancelled'); KD.nav.refresh(); }, function (e) { KD.toast(e.message); });
          } }, 'Cancel') : null;
          list.appendChild(h('div.card.invite' + st.cls, { dataset: { code: r.code } },
            h('div.row', h('div.grow',
              h('div.title', r.note || (r.role === 'admin' ? 'Admin invite' : 'Invite')),
              h('div.sub', st.text)),
              open ? h('button.btn.small.share', { type: 'button', onclick: function () { share(r.code); } }, 'Share') : null),
            h('div.code', r.code),
            open ? h('div.small.linktext', C.inviteLink(r.code)) : null,
            cancel));
        });
      }, function (e) {
        list.textContent = '';
        list.appendChild(h('p.error', e.message));
      });
    }
  };
})();
