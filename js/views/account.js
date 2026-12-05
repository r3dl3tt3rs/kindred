/* Account: sign in with an emailed code, join with an invite, see sync.
 *   #account */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var pendingEmail = '';   // email a code was sent to (kept across re-renders)
  var pendingName = '';    // name and invite typed on the join form (kept while reading the policy)
  var pendingInvite = '';

  /* An invite code from a join link, kept until it is used (KD.cloud). */
  function savedInvite() { return C.savedInvite(); }
  function keepInvite(code) { C.keepInvite(code); }

  function errorBox() { return h('p.error', { role: 'alert', hidden: true }); }
  function showError(box, e) { box.hidden = false; box.textContent = (e && e.message) || String(e); }

  function busy(btn, on, label) {
    btn.disabled = on;
    if (label) btn.textContent = label;
  }

  function signInForm(main) {
    var err = errorBox();
    if (!pendingEmail) {
      var email = h('input.text', { type: 'email', name: 'email', autocomplete: 'email', inputMode: 'email', placeholder: 'you@example.com', 'aria-label': 'Email' });
      var send = h('button.btn.primary.big.wide#send-code', {
        onclick: function () {
          var v = email.value.trim();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return showError(err, 'Enter a valid email address.');
          busy(send, true, 'Sending...');
          C.sendCode(v).then(function () { pendingEmail = v; KD.nav.refresh(); },
            function (e) { busy(send, false, 'Email me a code'); showError(err, e); });
        }
      }, 'Email me a code');
      email.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
      main.appendChild(h('section.form',
        savedInvite() ? h('p.notice#invited', 'You\u2019re invited. Sign in with your email first; your invite code is saved for the next step.') : null,
        h('p', 'Sign in to back up your workouts and train with your tribe. We email you a code to type in. No password.'),
        h('label', 'Email', email), err, send,
        h('p.hint.center', h('a.link.inline#signin-privacy', { href: '#privacy' }, 'Privacy and terms'))));
      return;
    }
    // The code from the email (6 to 10 digits). A sign-in link pasted from an
    // older email still works.
    var code = h('input.text.otp#code-or-link', { type: 'text', name: 'code', inputMode: 'numeric', autocomplete: 'one-time-code',
      autocapitalize: 'off', spellcheck: false, placeholder: 'Code from the email', 'aria-label': 'Code from the email' });
    var go = h('button.btn.primary.big.wide#verify-code', {
      onclick: function () {
        var v = code.value.trim();
        var isLink = /https?:\/\//.test(v);
        if (!isLink && !/^\d{6,10}$/.test(v.replace(/\s+/g, ''))) return showError(err, 'Type the code from the email: just the numbers.');
        busy(go, true, 'Checking...');
        (isLink ? C.verifyLink(v) : C.verifyCode(pendingEmail, v)).then(function () { pendingEmail = ''; KD.nav.refresh(); },
          function (e) {
            busy(go, false, 'Sign in');
            showError(err, /expired|invalid/i.test(e && e.message) && !isLink ? 'That code did not work. It may have expired: tap Send a new code.' : e);
          });
      }
    }, 'Sign in');
    code.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    var again = h('button.link#resend-code', { onclick: function () {
      again.disabled = true;
      C.sendCode(pendingEmail).then(function () { again.textContent = 'New code sent'; KD.toast('New code sent'); },
        function (e) { again.disabled = false; showError(err, /rate|seconds|security/i.test(e.message) ? 'Wait a minute, then try again.' : e); });
    } }, 'Send a new code');
    main.appendChild(h('section.form',
      h('p', 'We emailed a code to ', h('strong', pendingEmail), '.'),
      h('p.hint#spam-hint', 'It can take a minute. Not there? Check spam or junk for an email from Kindred.'),
      h('label', 'Code from the email', code), err, go,
      again,
      h('button.link', { onclick: function () { pendingEmail = ''; KD.nav.refresh(); } }, 'Use a different email')));
    setTimeout(function () { try { code.focus(); } catch (e) {} }, 50);
  }

  /* Download, sign out, delete: the account's own controls. */
  function download(btn) {
    busy(btn, true, 'Preparing your data...');
    KD.account.download().then(function () { busy(btn, false, 'Download my data'); KD.toast('Your data is downloading'); },
      function (e) { busy(btn, false, 'Download my data'); KD.toast(e.message); });
  }

  function signOut() {
    KD.sheet({ title: 'Sign out?', sub: 'Your workouts back up to your account first, then leave this phone. Sign in again to bring them back.',
      actions: [{ id: 'sign-out', label: 'Sign out', danger: true, fn: function () {
        KD.account.signOut().then(function (left) {
          location.hash = '#account?out=' + (left || 0);
          location.reload();
        }, function (e) { KD.toast(e.message); });
      } }] });
  }

  function deleteAccount(btn) {
    var label = btn.textContent;
    function go() {
      busy(btn, true, 'Deleting...');
      KD.account.remove().then(function () {
        location.hash = '#account?deleted=1';
        location.reload();
      }, function (e) { busy(btn, false, label); KD.toast(e.message); });
    }
    KD.sheet({ title: 'Delete your account?',
      sub: 'This permanently deletes your profile, photo, workouts, plans, program, setup answers and settings from Kindred, and removes them from this phone. It cannot be undone.',
      actions: [
        C.isMember() ? { id: 'download', label: 'Download my data first', fn: function () { download(document.getElementById('download-data') || btn); } } : null,
        { id: 'delete', label: 'Delete my account', danger: true, fn: function () {
          KD.confirm('Delete everything? This cannot be undone.', 'Delete my account forever', go);
        } }] });
  }

  function joinForm(main) {
    var err = errorBox();
    var invite = h('input.text', { type: 'text', name: 'invite', autocapitalize: 'off', autocomplete: 'off', placeholder: 'Invite code', 'aria-label': 'Invite code', value: pendingInvite || savedInvite() });
    var name = h('input.text', { type: 'text', name: 'display-name', maxLength: 60, autocomplete: 'nickname', placeholder: 'What friends call you', 'aria-label': 'Your name', value: pendingName });
    name.addEventListener('input', function () { pendingName = name.value; });
    // Required: agree to the Privacy Policy and Terms (js/core/policy.js). Saved once a member.
    var agree = h('input#agree-terms', { type: 'checkbox', name: 'agree', checked: KD.consent.ticked(), onchange: function () { KD.consent.tick(agree.checked); } });
    var tick = h('label.terms-tick', agree, h('span', 'I agree to the ', h('a.link.inline#terms-link', { href: '#privacy' }, 'Privacy Policy and Terms'),
      '. I am 18 or over, and I understand Kindred is not medical advice.'));
    var join = h('button.btn.primary.big.wide#join', {
      onclick: function () {
        if (!invite.value.trim()) return showError(err, 'Drop in the invite code from your friend.');
        if (!name.value.trim()) return showError(err, 'Enter your name.');
        if (!agree.checked) return showError(err, 'Tick the box to agree to the Privacy Policy and Terms.');
        KD.consent.tick(true);
        busy(join, true, 'Joining...');
        C.redeem(invite.value.trim(), name.value.trim()).then(function () {
          keepInvite('');
          pendingName = ''; pendingInvite = '';
          return KD.account.claim().then(function () { return KD.consent.accept(); }).then(function () { return KD.sync.run(); });
        }).then(function () { return KD.athlete.get(); }).then(function (a) {
          // New members see the intro once, set up their profile, then answer
          // the training questions.
          var setup = !KD.athlete.complete(a);
          if ((KD.prefs.get('introSeen') || 0) < KD.config.intro.version) KD.nav.go('welcome', null, { next: 'profile', setup: setup ? 1 : '' }, true);
          else { KD.toast('Welcome to Kindred'); KD.nav.go('profile', null, { welcome: 1, next: setup ? 'setup' : '' }, true); }
        },
          function (e) { busy(join, false, 'Join'); showError(err, e); });
      }
    }, 'Join');
    // Pasting the whole invite text (or the link) keeps just the code.
    invite.addEventListener('input', function () {
      var c = C.findInvite(invite.value);
      if (c && c !== invite.value) invite.value = c;
      pendingInvite = invite.value;
    });
    var paste = navigator.clipboard && navigator.clipboard.readText ? h('button.btn.small#paste-invite', { type: 'button', onclick: function () {
      navigator.clipboard.readText().then(function (t) {
        var c = C.findInvite(t);
        if (!c) return showError(err, 'No invite code on the clipboard. Copy it from the invite text, then try again.');
        invite.value = c; pendingInvite = c; err.hidden = true;
        if (!name.value.trim()) name.focus();
      }, function () { showError(err, 'Paste the invite code into the box instead.'); });
    } }, 'Paste') : null;
    [invite, name].forEach(function (el) { el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); join.click(); } }); });
    main.appendChild(h('section.form',
      h('p', 'Signed in as ', h('strong', C.maskEmail(C.state.user.email) || 'you'), '. Kindred is invite only.'),
      h('p#drop-code', savedInvite() ? 'Your invite code is filled in. Add your name and you\u2019re in.' : 'Drop in the invite code from your friend\u2019s text (it starts with kindred-). It is not the code from the sign-in email.'),
      h('p.hint', 'Your email is only for signing in. Nobody else in Kindred can see it.'),
      h('p.hint#join-usage-note', 'Kindred records how the app is used, to make it better. Never what you write.'),
      h('label', 'Invite code', h('div.row.invite-field', invite, paste)), h('label', 'Your name', name), tick, err, join,
      h('button.link', { onclick: signOut }, 'Sign out'),
      h('button.link#delete-account', { onclick: function (e) { deleteAccount(e.currentTarget); } }, 'Delete my sign-in')));
  }

  function memberView(main) {
    var p = C.state.profile;
    var st = KD.sync.state;
    var line = h('p.sub#sync-status');
    function draw(s) {
      line.textContent = s.syncing ? 'Syncing...'
        : s.error ? s.error
        : s.lastSync ? 'Backed up ' + KD.util.time(s.lastSync) + (s.pending ? ', ' + s.pending + ' change' + (s.pending === 1 ? '' : 's') + ' waiting' : '') + (s.lastRemoved ? '. Removed ' + s.lastRemoved + ' deleted on another device' : '')
        : 'Not synced yet on this device.';
    }
    draw(st);
    KD.sync.onChange(function (s) { if (document.body.contains(line)) draw(s); });

    main.appendChild(h('a.card.tap#profile-link', { href: '#profile' },
      h('div.row', KD.avatar(p, 'avatar'),
        h('div.grow', h('div.title', p.display_name),
          h('div.sub', p.handle ? '@' + p.handle : 'Set up your profile'),
          p.role === 'admin' ? h('span.tag', 'Admin') : null),
        h('span.chev', '\u203a'))));
    if (C.canInvite()) {
      main.appendChild(h('a.card.tap#invites-link', { href: '#invites' },
        h('div.row', h('div.grow', h('div.title', 'Invite friends'), h('div.sub', 'Make a code and text a join link')), h('span.chev', '\u203a'))));
    }
    main.appendChild(h('section',
      h('div.label', 'Sign-in email'),
      h('p#email-masked', C.maskEmail(C.state.user.email)),
      h('p.hint', 'Only used to sign you in. It never appears on your profile, and other members cannot see it.')));
    main.appendChild(h('section',
      h('h3', 'Backup'),
      line,
      h('button.btn.wide#sync-now', { onclick: function () { KD.sync.run().then(function (r) { if (!r.error) KD.toast('Synced'); }); } }, 'Sync now'),
      h('button.btn.wide#sign-out', { onclick: signOut }, 'Sign out')));
    var dl = h('button.btn.wide#download-data', { onclick: function () { download(dl); } }, 'Download my data');
    var del = h('button.btn.danger.wide#delete-account', { onclick: function () { deleteAccount(del); } }, 'Delete my account');
    main.appendChild(h('section',
      h('h3', 'Your account'),
      h('p.sub', 'Download a file with everything your account holds: profile, photo, setup answers, settings, plans, programs and every workout and set.'),
      dl,
      h('p.sub', 'Deleting your account removes all of it from Kindred for good.'),
      del,
      h('a.card.tap#account-privacy', { href: '#privacy' }, h('div.row', h('div.grow', h('div.title', 'Privacy and terms'),
        h('div.sub', 'What Kindred keeps, who sees it, and your choices')), h('span.chev', '\u203a')))));
  }

  KD.views.account = {
    render: function (main, route) {
      // Arrived from an invite link: keep the code for the join step.
      var q = (route && route.query) || {};
      if (q.invite) keepInvite(String(q.invite).trim().slice(0, 60));
      main.appendChild(h('header.page', h('a.back', { href: '#settings' }, 'Settings'), h('h1', 'Account')));
      if (q.deleted) main.appendChild(h('p.notice#deleted', 'Your account and everything in it was deleted.'));
      if (q.out != null) main.appendChild(h('p.notice#signed-out', +q.out
        ? 'Signed out. ' + q.out + ' change' + (+q.out === 1 ? '' : 's') + ' had not backed up yet; they stay on this phone and back up when you sign in again.'
        : 'Signed out. Your workouts are backed up to your account.'));
      if (!C.configured()) {
        main.appendChild(h('p.sub', 'Accounts are not set up in this copy of Kindred.'));
        return;
      }
      if (!C.state.ready) {
        main.appendChild(h('p.sub', 'Connecting...'));
        return;
      }
      if (!C.state.user || !C.isMember()) main.appendChild(KD.brand.lockup());
      if (!C.state.user) return signInForm(main);
      if (!C.isMember()) return joinForm(main);
      return memberView(main);
    }
  };
})();
