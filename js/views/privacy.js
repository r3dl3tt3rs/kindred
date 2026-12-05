/* The Privacy Policy and Terms, and agreeing to them.
 *   #privacy            the full text (KD.policy), from Settings and the join form
 *   #agree[?to=<hash>]  full screen: a member who has not agreed to the
 *                       current version agrees here, then goes on to `to`
 * The words live in js/core/policy.js; agreeing is js/features/consent.js. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var P = function () { return KD.policy; };

  function longDate(iso) {
    var d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + 'T12:00:00') : new Date(iso);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function stamp() { return 'Version ' + P().version + ', updated ' + longDate(P().updated); }

  function shortList() {
    return h('ul.policy-short', P().short.map(function (t) { return h('li', t); }));
  }

  function para(b) {
    if (b && b.list) return h('ul.policy-list', b.list.map(function (t) { return h('li', t); }));
    return h('p', b);
  }

  KD.views.privacy = {
    render: function (main) {
      var p = P();
      main.appendChild(h('header.page', h('a.back', { href: '#settings' }, 'Settings'), h('h1', p.title)));
      var a = KD.prefs.get('agreed');
      main.appendChild(h('p.sub#policy-version', stamp()));
      if (KD.cloud.isMember() && a && a.version >= p.version && a.at) {
        main.appendChild(h('p.hint#policy-agreed', 'You agreed to this version on ' + longDate(a.at) + '.'));
      }
      main.appendChild(h('section.card.policy-card#policy-short', h('h3', 'The short version'), shortList()));
      main.appendChild(h('nav.policy-toc', { 'aria-label': 'Sections' }, p.sections.map(function (s) {
        return h('a.chip', { href: '#privacy', onclick: function (e) {
          e.preventDefault();
          var el = document.getElementById('policy-' + s.id);
          if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 64, behavior: 'smooth' });
        } }, s.title);
      })));
      p.sections.forEach(function (s) {
        main.appendChild(h('section.policy-sec', { id: 'policy-' + s.id }, h('h2', s.title), s.body.map(para)));
      });
      main.appendChild(h('p.hint.center', stamp()));
    }
  };

  KD.views.agree = {
    bare: true,   // full screen: no tabs (css: body[data-view="agree"])
    render: function (main, route) {
      var p = P();
      var q = (route && route.query) || {};
      var before = KD.consent.prior();
      var changed = before > 0 && before < p.version;
      var err = h('p.error', { role: 'alert', hidden: true });
      var btn = h('button.btn.primary.big.wide#agree-btn', { type: 'button', onclick: function () {
        btn.disabled = true;
        btn.textContent = 'Saving...';
        KD.consent.accept().then(function () {
          var to = String(q.to || '').replace(/^#/, '');
          if (!to || /^agree\b/.test(to)) return KD.nav.go('today', null, null, true);
          history.replaceState(history.state, '', '#' + to);
          KD.nav.refresh();
        }, function (e) { btn.disabled = false; btn.textContent = 'I agree'; err.hidden = false; err.textContent = e.message; });
      } }, 'I agree');
      main.appendChild(h('div.agree#agree',
        KD.brand.lockup({ small: true }),
        h('h1.join-head', changed ? 'We updated our privacy policy and terms' : 'Your privacy, in plain English'),
        h('p.join-sub', changed ? 'Take a look at what changed, then agree to keep training.'
          : 'Kindred now has a privacy policy and terms. Here is the short version.'),
        h('section.card.policy-card', shortList()),
        h('p.center', h('a.link#agree-read', { href: '#privacy' }, 'Read the full privacy policy and terms')),
        h('p.hint.center', stamp()),
        err,
        btn,
        h('p.hint.center', 'Not for you? You can ', h('a.link.inline', { href: '#account' }, 'download your data or delete your account'), ' instead.')));
    }
  };
})();
