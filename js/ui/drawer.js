/* The side menu: slides in from the left, like X.
 *   KD.drawer.open()   KD.drawer.close()   KD.drawer.isOpen()
 *   KD.drawer.icon()   a menu button for a screen's header (Home has one)
 * Opens by swiping right on a tab's first screen (installed app; deeper
 * screens keep swipe back) or from the menu button. Your avatar, name and
 * handle sit at the top and open your Profile; the items are
 * KD.config.menu (admin-only items show for admins, invite items for
 * people who can invite). Closes on a tap
 * outside, a swipe left, Escape, or any navigation. Not in the address:
 * like a sheet, it is a menu over the screen, not a screen. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var NS = 'http://www.w3.org/2000/svg';
  var ICONS = {
    profile: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.5-8 5.5V21h16v-1.5c0-3-3.6-5.5-8-5.5z',
    dashboard: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z',
    library: 'M10.5 3a7.5 7.5 0 0 1 5.96 12.06l4.24 4.24-1.4 1.4-4.24-4.24A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
    progress: 'M3 20h18v2H3zM5 12h3v6H5zm5.5-5h3v11h-3zM16 9h3v9h-3z',
    goals: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm0 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
    program: 'M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2zM5 9v10h14V9zm2 2h10v2H7zm0 4h6v2H7z',
    invites: 'M15 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-3.3 0-7 1.7-7 4v2h14v-2c0-2.3-3.7-4-7-4zM6 9V6H4v3H1v2h3v3h2v-3h3V9z',
    insights: 'M4 19h16v2H2V3h2zm2-3l4-5 3 3 5-7 1.6 1.2L13.3 17l-3-3L7.6 17.2z',
    settings: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm8.4 2.3l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 0 1-1.7 1l-.3 2H12h-4.1l-.3-2a7.6 7.6 0 0 1-1.7-1l-1.9.7-2-3.4 1.6-1.2a7.7 7.7 0 0 1 0-2l-1.6-1.2 2-3.4 1.9.7a7.6 7.6 0 0 1 1.7-1l.3-2h8.2l.3 2a7.6 7.6 0 0 1 1.7 1l1.9-.7 2 3.4-1.6 1.2a7.7 7.7 0 0 1 0 2z',
    menu: 'M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z'
  };

  function icon(name) {
    var svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', ICONS[name] || ICONS.menu);
    svg.appendChild(p);
    return svg;
  }

  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  var wrap = null, panel = null, scrim = null;
  var state = 'closed';   // closed | open | dragging

  function width() { return panel ? panel.offsetWidth : Math.min(320, window.innerWidth * 0.84); }

  /* Who you are, at the top: tap to open your Profile. */
  function head() {
    var C = KD.cloud;
    var member = C && C.isMember && C.isMember();
    var prof = member ? C.state.profile : null;
    return h('a.dr-me#drawer-me', { href: '#me' },
      prof ? KD.avatar(prof, 'big') : h('div.avatar.big.dr-anon', { 'aria-hidden': 'true' }, icon('profile')),
      h('div.dr-name', (prof && prof.display_name) || 'Your profile'),
      h('div.dr-handle', prof && prof.handle ? '@' + prof.handle : member ? 'Add a handle so friends can find you' : 'Sign in or join'));
  }

  function items() {
    var admin = KD.cloud && KD.cloud.isAdmin && KD.cloud.isAdmin();
    var invite = KD.cloud && KD.cloud.canInvite && KD.cloud.canInvite();
    return (KD.config.menu || []).filter(function (it) { return (!it.admin || admin) && (!it.invite || invite); });
  }

  function link(it) {
    return h('a.dr-item', { href: it.href, dataset: { menu: it.id } }, icon(it.icon || it.id), h('span', it.label));
  }

  function build() {
    var list = items();
    panel = h('nav.drawer#drawer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu', 'data-noswipe': '1' },
      head(),
      h('div.dr-list', list.filter(function (it) { return !it.foot; }).map(link)),
      h('div.dr-foot', list.filter(function (it) { return it.foot; }).map(link),
        h('div.dr-version', 'Kindred ' + (KD.VERSION || ''))));
    scrim = h('div.drawer-scrim', { onclick: function () { N.close(); } });
    wrap = h('div.drawer-wrap#drawer-wrap', scrim, panel);
    // Any link in the menu: close as the new screen opens.
    panel.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (!a) return;
      var here = location.hash || '#today';
      if (a.getAttribute('href') === here) { e.preventDefault(); }
      N.close();
    });
    dragClosed(panel);
    document.body.appendChild(wrap);
  }

  /* p: 0 (closed) to 1 (open). */
  function place(p, animate) {
    var ms = animate && !reduced() ? 240 : 0;
    panel.style.transition = ms ? 'transform ' + ms + 'ms cubic-bezier(.2,.8,.2,1)' : 'none';
    scrim.style.transition = ms ? 'opacity ' + ms + 'ms' : 'none';
    panel.style.transform = 'translate3d(' + (-(1 - p) * 100) + '%,0,0)';
    scrim.style.opacity = String(p);
    return ms;
  }

  function onKey(e) { if (e.key === 'Escape') N.close(); }
  function onHash() { N.close(); }

  function settle(open) {
    if (!wrap) return;
    var ms = place(open ? 1 : 0, true);
    if (open) {
      state = 'open';
      document.body.classList.add('drawer-open');
      document.addEventListener('keydown', onKey);
      window.addEventListener('hashchange', onHash);
      if (!('ontouchstart' in window)) { var f = panel.querySelector('a'); if (f) f.focus({ preventScroll: true }); }
    } else {
      state = 'closed';
      document.body.classList.remove('drawer-open');
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hashchange', onHash);
      var w = wrap;
      wrap = panel = scrim = null;
      setTimeout(function () { if (w.parentNode) w.parentNode.removeChild(w); }, ms + 20);
    }
  }

  /* Swipe left on the open menu to close it; it follows the finger. */
  function dragClosed(el) {
    var d = null;
    function start(e) {
      if (state !== 'open' || e.touches.length !== 1) return;
      d = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: null, dx: 0, t: Date.now() };
    }
    function move(e) {
      if (!d) return;
      var dx = e.touches[0].clientX - d.x, dy = e.touches[0].clientY - d.y;
      if (!d.lock) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        d.lock = dx < 0 && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (d.lock === 'y') { d = null; return; }
      }
      if (e.cancelable) e.preventDefault();
      d.dx = Math.min(0, dx);
      place(1 + d.dx / width(), false);
    }
    function end() {
      if (!d) return;
      var x = d; d = null;
      if (x.lock !== 'x') return;
      KD.gestures.eatNextClick();
      var fast = -x.dx / Math.max(1, Date.now() - x.t) > 0.4;
      settle(!(-x.dx > width() * 0.3 || (fast && -x.dx > 30)));
    }
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return { start: start, move: move, end: end };
  }

  var N = KD.drawer = {
    isOpen: function () { return !!wrap; },
    open: function () {
      if (wrap) return;
      if (KD.sheet && KD.sheet.close) KD.sheet.close();
      build();
      place(0, false);
      void panel.offsetWidth;
      if (KD.usage) KD.usage.track('menu_open');
      settle(true);
    },
    close: function () { if (wrap && state !== 'closed') settle(false); },

    /* Swipe right from a tab's first screen (js/ui/gestures.js): the menu
     * follows the finger, then opens or springs back. */
    dragStart: function () {
      if (wrap) return false;
      if (KD.sheet && KD.sheet.close) KD.sheet.close();
      build();
      state = 'dragging';
      place(0, false);
      // The scrim takes over the touch from here: swipe left closes it too.
      dragClosed(scrim);
      return true;
    },
    dragMove: function (dx) { if (wrap && state === 'dragging') place(Math.max(0, Math.min(1, dx / width())), false); },
    dragEnd: function (dx, v) {
      if (!wrap || state !== 'dragging') return;
      var go = dx > width() * 0.35 || (v > 0.3 && dx > 30);
      if (go && KD.usage) KD.usage.track('menu_open');
      if (go) { KD.haptic(); settle(true); }
      else settle(false);
    },

    /* A menu button for a screen's header. */
    icon: function () {
      return h('button.iconbtn#menu-btn', { type: 'button', 'aria-label': 'Menu', title: 'Menu', onclick: function () { N.open(); } }, icon('menu'));
    },
    iconFor: icon
  };
})();
