/* Invites: admins and Ambassadors make single-use invite codes and text
 * them from their own phone (an sms: link opens Messages, nothing is sent by
 * Kindred, so it is free).
 *   #invites
 * The link opens the invite landing page (#join?invite=<code>, js/views/join.js).
 * Admins pick what the invite makes the person (KD.config.accessLevels) and see
 * who can invite; Ambassadors never see a level, only their own invites. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var U = KD.util;

  /* The invite text: short, with the three steps and the code (on iPhone the
   * home screen app cannot see the code the browser saved, so it is here to
   * copy too). Words live in KD.config.inviteText. */
  function message(code) {
    var T = KD.config.inviteText;
    /* A blank line between parts so it reads easily in Messages: the
     * intro, the code on its own, each step, then the link. */
    return [T.intro + ' ' + T.code, code]
      .concat(T.steps.map(function (s, i) { return (i + 1) + '. ' + s; }))
      .concat([C.inviteLink(code)])
      .join('\n\n');
  }

  /* A phone number as Messages wants it: digits, with a leading + kept. */
  function cleanPhone(v) {
    var t = String(v || '').trim();
    var d = t.replace(/\D/g, '');
    return d ? (t.charAt(0) === '+' ? '+' : '') + d : '';
  }

  /* Messages with the number and the invite text filled in. Nothing is sent
   * by Kindred: the text goes from the admin's own phone, so it is free. */
  function smsUrl(phone, code) {
    return 'sms:' + (phone || '') + '?&body=' + encodeURIComponent(message(code));
  }
  function text(phone, code) {
    KD.usage && KD.usage.track('invite_text');
    KD.views.invites.open(smsUrl(phone, code));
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
    return { cls: '.waiting', text: 'Sent, not joined yet' + (r.expires_at ? ' · valid until ' + U.date(r.expires_at) : '') };
  }

  /* Admins: everyone who can invite, each opening their profile, where an
   * admin changes their level. */
  function inviters(main) {
    var box = h('section#inviters');
    main.appendChild(box);
    return C.inviters().then(function (people) {
      box.appendChild(h('h3', 'Who can invite'));
      people.forEach(function (p) {
        box.appendChild(h('a.card.tap.inviter', { href: '#person/' + p.id, dataset: { id: p.id } },
          h('div.row', h('div.grow', h('div.title', p.display_name || 'A member'), h('div.sub', KD.config.accessLevels[p.level].label + ': ' + KD.config.accessLevels[p.level].sub)),
            h('span.chev', '\u203a'))));
      });
      box.appendChild(h('p.hint', 'Everyone else is a ' + KD.config.accessLevels.member.label + '. Open someone\u2019s profile to change their level.'));
    }, function (e) { box.appendChild(h('p.small.muted', e.message)); });
  }

  KD.views.invites = {
    /* Opens Messages (tests swap this out). */
    open: function (url) { location.href = url; },
    render: function (main) {
      main.appendChild(h('header.page', h('a.back', { href: '#account' }, 'Account'), h('h1', 'Invite friends')));
      if (!C.canInvite()) {
        main.appendChild(h('p.sub', 'Kindred is invite only. Ask the friend who brought you in.'));
        return;
      }
      var admin = C.isAdmin();
      var L = KD.config.accessLevels;
      var level = KD.config.inviteLevels[0];
      var picker = null;
      if (admin) {
        var levelHint = h('p.hint#invite-level-hint');
        var seg = h('div.seg#invite-level', { role: 'radiogroup', 'aria-label': 'Invite as' });
        var pick = function (id) {
          level = id;
          Array.prototype.forEach.call(seg.children, function (b) {
            var on = b.dataset.level === id;
            b.classList.toggle('on', on);
            b.setAttribute('aria-checked', on ? 'true' : 'false');
          });
          levelHint.textContent = L[id].sub + '. Only admins see levels.';
        };
        KD.config.inviteLevels.forEach(function (id) {
          seg.appendChild(h('button', { type: 'button', role: 'radio', dataset: { level: id }, onclick: function () { pick(id); } }, L[id].label));
        });
        pick(level);
        picker = h('div.invite-as', h('div.label', 'Invite as'), seg, levelHint);
      }
      var err = h('p.error', { role: 'alert', hidden: true });
      var phone = h('input.text#invite-phone', { type: 'tel', name: 'invite-phone', autocomplete: 'tel', inputMode: 'tel', placeholder: 'Their mobile number', 'aria-label': 'Their mobile number' });
      var note = h('input.text', { type: 'text', name: 'invite-note', maxLength: 60, placeholder: 'Their name (only you see this)', 'aria-label': 'Who is it for' });
      var ready = h('div#invite-ready');
      function create(then) {
        err.hidden = true;
        var who = note.value.trim();
        var num = cleanPhone(phone.value);
        return C.createInvite(who || (num ? 'Texted to \u2022\u2022' + num.slice(-4) : ''), level).then(function (row) {
          note.value = '';
          phone.value = '';
          return then(row, num);
        }, function (e) { err.hidden = false; err.textContent = e.message; });
      }
      var send = h('button.btn.primary.big.wide#send-invite', {
        onclick: function () {
          if (cleanPhone(phone.value).replace('+', '').length < 7) { err.hidden = false; err.textContent = 'Enter their mobile number.'; return; }
          send.disabled = true;
          create(function (row, num) {
            send.disabled = false;
            // If Messages did not open (some browsers want a fresh tap), this button does it.
            ready.textContent = '';
            ready.appendChild(h('div.notice', h('div', 'Invite ready. Messages opens with the text filled in; tap send there.'),
              h('button.btn.small#open-messages', { type: 'button', onclick: function () { text(num, row.code); } }, 'Open Messages')));
            text(num, row.code);
            loadList();
          }).then(function () { send.disabled = false; });
        }
      }, 'Send invite');
      var make = h('button.link#make-invite', {
        onclick: function () {
          make.disabled = true;
          create(function (row) {
            return share(row.code).then(function () { KD.nav.refresh(); });
          }).then(function () { make.disabled = false; });
        }
      }, 'Or make a link to share another way');
      main.appendChild(h('section.form',
        h('p.sub', 'Each invite works once, for one person, for ' + KD.config.inviteDays + ' days. Send opens Messages on your phone with the invite and three short steps filled in. It goes from your number, so it costs nothing.'),
        h('label', 'Their mobile number', phone),
        h('label', 'Who is it for', note), picker, err, send, ready, make));

      var list = h('section#invite-list', h('p.sub', 'Loading invites...'));
      main.appendChild(list);
      var who = admin ? h('div#inviters-box') : null;
      if (who) main.appendChild(who);
      function loadList() {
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
                h('div.sub', st.text),
                admin && r.role !== 'admin' ? h('span.tag.level', (L[r.level] || L.member).label) : null,
                admin && r.made_by ? h('div.small.muted.madeby', 'Made by ' + r.made_by) : null),
                open ? h('div.invite-acts',
                  h('button.btn.small.text-invite', { type: 'button', onclick: function () { text('', r.code); } }, 'Text'),
                  h('button.btn.small.share', { type: 'button', onclick: function () { share(r.code); } }, 'Share')) : null),
              h('div.code', r.code),
              open ? h('div.small.linktext', C.inviteLink(r.code)) : null,
              cancel));
          });
          if (admin) { who.textContent = ''; return inviters(who); }
        }, function (e) {
          list.textContent = '';
          list.appendChild(h('p.error', e.message));
        });
      }
      return loadList();
    }
  };
})();
