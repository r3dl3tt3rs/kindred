/* Account: sign in with an emailed code, join with an invite, see sync.
 *   #account */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var pendingEmail = '';   // email a code was sent to (kept across re-renders)
  var INVITE_KEY = 'kindred-invite';

  /* An invite code from a join link, kept until it is used. */
  function savedInvite() { try { return localStorage.getItem(INVITE_KEY) || ''; } catch (e) { return ''; } }
  function keepInvite(code) { try { if (code) localStorage.setItem(INVITE_KEY, code); else localStorage.removeItem(INVITE_KEY); } catch (e) {} }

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
        savedInvite() ? h('p.notice#invited', 'You have been invited to Kindred. Sign in with your email first; your invite code is saved for the next step.') : null,
        h('p', 'Sign in to back up your workouts and train with your friends. We email you a sign-in link. No password.'),
        h('label', 'Email', email), err, send));
      return;
    }
    var code = h('textarea.text#code-or-link', { name: 'code', rows: 2, autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: false,
      placeholder: 'Paste the link, or type the code', 'aria-label': 'Link or code from the email' });
    var go = h('button.btn.primary.big.wide#verify-code', {
      onclick: function () {
        var v = code.value.trim();
        var isLink = /https?:\/\//.test(v);
        if (!isLink && !/^\d{6,10}$/.test(v.replace(/\s+/g, ''))) return showError(err, 'Paste the link from the email, or type the code.');
        busy(go, true, 'Checking...');
        (isLink ? C.verifyLink(v) : C.verifyCode(pendingEmail, v)).then(function () { pendingEmail = ''; KD.nav.refresh(); },
          function (e) { busy(go, false, 'Sign in'); showError(err, e); });
      }
    }, 'Sign in');
    code.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go.click(); } });
    main.appendChild(h('section.form',
      h('p', 'We sent an email to ', h('strong', pendingEmail), '. It can take a minute; check spam too.'),
      h('ol.steps.tight',
        h('li', 'In the email, press and hold the sign-in link and tap ', h('strong', 'Copy'), '. Do not open it: that uses it up in Safari.'),
        h('li', 'Paste it below and tap Sign in.')),
      h('label', 'Link or code from the email', code), err, go,
      h('button.link', { onclick: function () { pendingEmail = ''; KD.nav.refresh(); } }, 'Use a different email')));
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
    var invite = h('input.text', { type: 'text', name: 'invite', autocapitalize: 'off', autocomplete: 'off', placeholder: 'Invite code', 'aria-label': 'Invite code', value: savedInvite() });
    var name = h('input.text', { type: 'text', name: 'display-name', maxLength: 60, autocomplete: 'nickname', placeholder: 'What friends call you', 'aria-label': 'Your name' });
    var join = h('button.btn.primary.big.wide#join', {
      onclick: function () {
        if (!invite.value.trim()) return showError(err, 'Drop in the invite code from your friend.');
        if (!name.value.trim()) return showError(err, 'Enter your name.');
        busy(join, true, 'Joining...');
        C.redeem(invite.value.trim(), name.value.trim()).then(function () {
          keepInvite('');
          return KD.account.claim().then(function () { return KD.sync.run(); });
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
    [invite, name].forEach(function (el) { el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); join.click(); } }); });
    main.appendChild(h('section.form',
      h('p', 'Signed in as ', h('strong', C.maskEmail(C.state.user.email) || 'you'), '. Kindred is invite only.'),
      h('p#drop-code', 'Got a code from a friend? Drop it here. It is not the code from the sign-in email.'),
      h('p.hint', 'Your email is only for signing in. Nobody else in Kindred can see it.'),
      h('p.hint#join-usage-note', 'Kindred records how the app is used, to make it better. Never what you write.'),
      h('label', 'Invite code', invite), h('label', 'Your name', name), err, join,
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
      del));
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
