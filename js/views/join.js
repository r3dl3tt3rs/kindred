/* The invite landing page: where an invite link opens.
 *   #join?invite=<code>
 * In a browser it says who invited you and walks you through adding Kindred
 * to your home screen, with steps for the phone and browser you are on. On
 * iPhone the home screen app keeps its own storage, separate from the
 * browser, so the invite code is shown to copy and paste once (Android
 * shares storage, so the code fills itself in). In the installed app it goes
 * straight to sign in, with the code kept. Full screen: no tabs. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var installEvent = null;   // Android Chrome's install prompt, when it offers one

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installEvent = e;
    var b = document.getElementById('install-app');
    if (b) b.hidden = false;
  });

  function standalone() {
    return window.navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  }

  /* Which phone and browser: steps differ for each. */
  function device() {
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    var android = /Android/.test(ua);
    var browser = /CriOS/.test(ua) ? 'chrome' : /FxiOS|EdgiOS|OPiOS/.test(ua) ? 'other'
      : ios ? 'safari' : /SamsungBrowser/.test(ua) ? 'samsung' : /Chrome\//.test(ua) ? 'chrome' : 'other';
    return { os: ios ? 'ios' : android ? 'android' : 'desktop', browser: browser };
  }

  function copy(text, okWords) {
    var done = function () { KD.toast(okWords); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(done, function () { KD.toast('Press and hold to copy it'); });
    }
    KD.toast('Press and hold to copy it');
    return Promise.resolve();
  }

  function step(n, title) {
    var body = Array.prototype.slice.call(arguments, 2);
    return h('li.join-step', h('div.join-num', String(n)), h.apply(null, ['div.join-body', h('div.join-title', title)].concat(body)));
  }

  /* Step 1: put Kindred on the home screen. */
  function installStep(d) {
    var link = location.href;
    if (d.os === 'desktop') {
      return step(1, 'Open this link on your phone',
        h('p', 'Kindred is a phone app. Text yourself this link, or open the invite text on your phone.'),
        h('p.small.join-link', link));
    }
    if (d.os === 'ios' && d.browser === 'chrome') {
      return step(1, 'Add Kindred to your home screen',
        h('p', 'Tap the ', h('strong', 'Share'), ' icon at the top right, next to the address bar (no icon? tap ', h('strong', '⋯'), ' then Share).'),
        h('p', 'Scroll down, tap ', h('strong', 'Add to Home Screen'), ', keep ', h('strong', 'Open as Web App'), ' on if you see it, then tap ', h('strong', 'Add'), '.'));
    }
    if (d.os === 'ios') {
      return step(1, 'Add Kindred to your home screen',
        h('p', 'Tap ', h('strong', 'Share'), ' (the square with an arrow; tap ', h('strong', '⋯'), ' first if you don’t see it).'),
        h('p', 'Scroll down, tap ', h('strong', 'Add to Home Screen'), ', keep ', h('strong', 'Open as Web App'), ' on if you see it, then tap ', h('strong', 'Add'), '.'),
        d.browser === 'safari' ? h('p.hint', 'Prefer Chrome? ',
          h('button.link.inline#copy-link', { type: 'button', onclick: function () { copy(link, 'Link copied. Paste it into Chrome.'); } }, 'Copy this link'),
          ', open it in Chrome and follow the same steps there.') : null);
    }
    var install = h('button.btn.primary.wide#install-app', { type: 'button', hidden: !installEvent, onclick: function () {
      if (!installEvent) return;
      installEvent.prompt();
      installEvent.userChoice.then(function () { installEvent = null; install.hidden = true; }, function () {});
    } }, 'Install Kindred');
    return step(1, 'Add Kindred to your home screen',
      install,
      h('p', 'Tap ', h('strong', '⋮'), ' at the top right, then ', h('strong', 'Add to Home screen'), ' (or ', h('strong', 'Install app'), '), then ', h('strong', 'Install'), '.'));
  }

  /* Step 2: the invite code, to carry into the home screen app. */
  function codeStep(code, d) {
    return step(2, d.os === 'ios' ? 'Copy your invite code' : 'Your invite code',
      h('div.row.join-code-row',
        h('div.grow.join-code#join-code', code),
        h('button.btn.small#copy-code', { type: 'button', onclick: function () { copy(code, 'Invite code copied'); } }, 'Copy')),
      h('p.hint', d.os === 'ios'
        ? 'The home screen app starts fresh, so you paste this in once when you join.'
        : 'It fills itself in when you join. It’s here in case it doesn’t.'));
  }

  function openStep(n) {
    return step(n, 'Open Kindred from your home screen',
      h('p', 'Enter your email and we send you a code. Type it in, then add your name and you’re in.'),
      h('p.hint#join-spam', 'The email can take a minute. Not there? Check spam or junk for an email from Kindred.'));
  }

  KD.views.join = {
    bare: true,   // full screen: no tabs (css: body[data-view="join"])
    render: function (main, route) {
      var q = (route && route.query) || {};
      var code = C.findInvite(q.invite || '') || '';
      if (code) C.keepInvite(code);
      var d = device();

      // Already in the installed app (or a member): no install steps.
      if (C.isMember() || standalone()) {
        var to = C.isMember() ? 'today' : 'account';
        setTimeout(function () { KD.nav.go(to, null, null, true); }, 0);
        return;
      }

      var wrap = h('div.join#join');
      main.appendChild(wrap);
      wrap.appendChild(KD.brand.lockup());
      var head = h('h1.join-head#join-head', code ? 'You’re invited' : 'Get Kindred');
      var sub = h('p.join-sub', code ? 'A friend saved you a spot. Three quick steps and you’re training with your tribe.'
        : 'Kindred is invite only. Three quick steps, then drop in the code from your invite.');
      var flag = h('p.notice#join-status', { hidden: true });
      wrap.appendChild(head);
      wrap.appendChild(sub);
      wrap.appendChild(flag);
      wrap.appendChild(h('ol.join-steps',
        installStep(d),
        code ? codeStep(code, d) : null,
        openStep(code ? 3 : 2)));
      wrap.appendChild(h('p.center', h('a.link.small#join-here', { href: '#account' }, 'Or sign in right here in the browser')));
      wrap.appendChild(h('p.center', h('a.link.small#join-privacy', { href: '#privacy' }, 'Privacy and terms')));

      if (code) {
        C.invitePreview(code).then(function (p) {
          if (!p || !document.body.contains(head)) return;
          if (p.from) {
            head.textContent = p.from + ' invited you to Kindred';
            sub.textContent = p.from + ' saved you a spot. Three quick steps and you’re training with your tribe.';
          }
          var who = p.from || 'your friend';
          var words = p.status === 'used' ? 'This invite was already used. If that wasn’t you, ask ' + who + ' for a new one.'
            : p.status === 'expired' ? 'This invite has expired. Ask ' + who + ' for a new one.'
            : p.status === 'unknown' ? 'This invite code doesn’t look right. Check the link, or ask for a new one.' : '';
          if (words) { flag.textContent = words; flag.hidden = false; }
        });
      }
    }
  };
})();
