/* Touch gestures that make Kindred feel like a native app.
 *
 *   Swipe back      drag right anywhere on a screen that has a back; the page
 *                   follows your finger and lets go like iOS. Only in the
 *                   installed app (Safari and Android have their own back).
 *   Side menu       drag right on a tab's first screen (nothing to go back
 *                   to) and the menu (js/ui/drawer.js) follows your finger.
 *   Pull to refresh pull down at the top of Today, Friends (and a post or a
 *                   person), Progress, Program, Account and Invites: syncs,
 *                   then redraws.
 *   KD.gestures.longPress(el, fn)   press and hold (or right click)
 *   KD.gestures.doubleTap(el, fn)   two quick taps
 *   KD.gestures.swipe(el, { left, right })   a horizontal flick on one element
 *   KD.haptic(kind)   a short buzz where the phone supports it
 *
 * Gestures never start on inputs, sliders, chips rows or anything marked
 * data-noswipe, and a swipe never also counts as a tap.
 */
(function () {
  var KD = window.KD;
  var NO_START = 'input, textarea, select, .strip, .seg, .ratechips, .minis, .controls, .sheet, #mini-player, [data-noswipe]';
  var LOCK = 10;   // px before a drag picks a direction

  function standalone() {
    return window.navigator.standalone === true ||
      (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  }
  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* Stop the click that follows a gesture from also counting as a tap. */
  function eatNextClick() {
    function stop() { window.removeEventListener('click', eat, true); window.removeEventListener('touchstart', stop, true); window.removeEventListener('pointerdown', stop, true); }
    function eat(e) { e.preventDefault(); e.stopPropagation(); stop(); }
    window.addEventListener('click', eat, true);
    // A new touch is a new gesture: stop waiting for the old one's click.
    setTimeout(function () { window.addEventListener('touchstart', stop, true); window.addEventListener('pointerdown', stop, true); }, 0);
    setTimeout(stop, 350);
  }

  KD.haptic = function (kind) {
    if (!navigator.vibrate || KD.prefs.get('vibrate') === false) return;
    try { navigator.vibrate(kind === 'heavy' ? 20 : kind === 'success' ? [12, 40, 12] : 8); } catch (e) {}
  };

  var G = KD.gestures = {
    eatNextClick: eatNextClick,
    // Tests (and curious owners) can turn the app-only gestures on in a browser tab.
    force: !!window.KDForceGestures,
    enabled: function () { return G.force || standalone(); },

    longPress: function (el, fn, ms) {
      var t = null, x = 0, y = 0;
      function cancel() { clearTimeout(t); t = null; el.classList.remove('pressing'); }
      el.addEventListener('touchstart', function (e) {
        if (e.touches.length > 1) return cancel();
        x = e.touches[0].clientX; y = e.touches[0].clientY;
        el.classList.add('pressing');
        t = setTimeout(function () {
          t = null;
          el.classList.remove('pressing');
          KD.haptic('heavy');
          eatNextClick();
          fn(e);
        }, ms || 480);
      }, { passive: true });
      el.addEventListener('touchmove', function (e) {
        if (t && (Math.abs(e.touches[0].clientX - x) > LOCK || Math.abs(e.touches[0].clientY - y) > LOCK)) cancel();
      }, { passive: true });
      el.addEventListener('touchend', cancel);
      el.addEventListener('touchcancel', cancel);
      el.addEventListener('contextmenu', function (e) { e.preventDefault(); cancel(); fn(e); });
      return el;
    },

    doubleTap: function (el, fn) {
      var last = 0, lx = 0, ly = 0;
      el.addEventListener('click', function (e) {
        var now = Date.now();
        if (now - last < 320 && Math.abs(e.clientX - lx) < 30 && Math.abs(e.clientY - ly) < 30) {
          last = 0;
          e.preventDefault();
          fn(e);
        } else { last = now; lx = e.clientX; ly = e.clientY; }
      });
      el.addEventListener('dblclick', function (e) { e.preventDefault(); });
      return el;
    },

    /* Horizontal flick on one element. opts: { left(), right() } */
    swipe: function (el, opts) {
      var sx = 0, sy = 0, st = 0, lock = null, active = false;
      el.addEventListener('touchstart', function (e) {
        // Skip controls inside the element, but not the element itself (it is
        // marked data-noswipe so the page-level swipe back leaves it alone).
        var hit = e.target.closest(NO_START);
        active = e.touches.length === 1 && !(hit && hit !== el && el.contains(hit));
        if (!active) return;
        sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); lock = null;
      }, { passive: true });
      el.addEventListener('touchmove', function (e) {
        if (!active) return;
        var dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
        if (!lock && (Math.abs(dx) > LOCK || Math.abs(dy) > LOCK)) lock = Math.abs(dx) > Math.abs(dy) * 1.4 ? 'x' : 'y';
        if (lock === 'x') {
          e.preventDefault();
          e.stopPropagation();
          el.style.transform = 'translateX(' + dx * 0.35 + 'px)';
        }
      }, { passive: false });
      el.addEventListener('touchend', function (e) {
        if (!active) return;
        active = false;
        el.style.transform = '';
        if (lock !== 'x') return;
        eatNextClick();
        var dx = e.changedTouches[0].clientX - sx;
        var fast = Math.abs(dx) / Math.max(1, Date.now() - st) > 0.4;
        if (Math.abs(dx) > 60 || (fast && Math.abs(dx) > 30)) {
          KD.haptic();
          if (dx < 0 && opts.left) opts.left();
          if (dx > 0 && opts.right) opts.right();
        }
      });
      el.addEventListener('touchcancel', function () { active = false; el.style.transform = ''; });
      el.dataset.noswipe = '1';   // the page-level swipe back leaves it alone
      return el;
    }
  };

  /* ---------- Swipe back ----------
   * The page follows your finger and the screen behind slides in from the
   * left under a fading shade, like iOS. Letting go past a quarter of the
   * width, or with a flick, finishes the move; the screen behind is the real
   * one, drawn while its snapshot is still showing, so there is no jump. */
  var main, shade, drag = null;

  function backStart(e) {
    if (!G.enabled() || e.touches.length !== 1 || document.querySelector('.sheet-wrap') || (KD.overlay && KD.overlay.isOpen())) return;
    if (KD.drawer && KD.drawer.isOpen()) return;
    var menu = !KD.nav.canBack();
    if (menu && !KD.drawer) return;
    if (e.target.closest(NO_START)) return;
    var t = e.touches[0];
    drag = { x: t.clientX, y: t.clientY, t: Date.now(), lock: null, dx: 0, lt: Date.now(), ldx: 0, v: 0, under: null, menu: menu };
  }
  function place(dx) {
    var w = window.innerWidth, p = Math.min(1, dx / w);
    main.style.transform = 'translate3d(' + dx + 'px,0,0)';
    if (drag && drag.under) drag.under.style.transform = 'translate3d(' + (-0.3 * w * (1 - p)) + 'px,0,0)';
    if (drag && drag.under) drag.under.style.setProperty('--shade', String(0.18 * (1 - p)));
    else shade.style.opacity = String(0.2 * (1 - p));
  }
  function backMove(e) {
    if (!drag) return;
    if (document.body.classList.contains('wk-dragging')) { drag = null; return; }
    var t = e.touches[0];
    var dx = t.clientX - drag.x, dy = t.clientY - drag.y;
    if (!drag.lock) {
      if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) {
        // iPhone decides early whether a touch scrolls the page. Claim a
        // clearly sideways start before it does, or the swipe never follows.
        if (dx >= 3 && dx > Math.abs(dy) * 2 && e.cancelable) e.preventDefault();
        return;
      }
      drag.lock = dx > 0 && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (drag.lock === 'y') { drag = null; return; }
      if (drag.menu && !KD.drawer.dragStart()) { drag = null; return; }
      if (!drag.menu) {
        main.classList.add('dragging');
        var prev = KD.nav.peekBack();
        if (prev) drag.under = KD.nav.layer(prev.node, prev.scroll, 'under live');
        else shade.hidden = false;
      }
    }
    if (e.cancelable) e.preventDefault();
    var now = Date.now();
    var nd = Math.max(0, dx);
    // Speed over the last moments, not the whole drag, so a flick at the end counts.
    if (now > drag.lt) { drag.v = drag.v * 0.4 + 0.6 * (nd - drag.ldx) / (now - drag.lt); drag.lt = now; drag.ldx = nd; }
    drag.dx = nd;
    if (drag.menu) KD.drawer.dragMove(nd);
    else place(nd);
  }
  function backEnd() {
    if (!drag) return;
    var d = drag;
    drag = null;
    if (d.lock !== 'x') return;
    eatNextClick();
    var w = window.innerWidth;
    var v = Date.now() - d.lt > 120 ? 0 : d.v;
    if (d.menu) { KD.drawer.dragEnd(d.dx, v); return; }
    var go = d.dx > w * 0.25 || (v > 0.3 && d.dx > 30);
    var ms = reduced() ? 0 : Math.max(120, Math.min(260, ((go ? w - d.dx : d.dx) / Math.max(0.8, v)) | 0));
    main.classList.remove('dragging');
    main.style.transition = 'transform ' + ms + 'ms cubic-bezier(.2,.8,.2,1)';
    if (d.under) d.under.style.transition = 'transform ' + ms + 'ms cubic-bezier(.2,.8,.2,1), --shade ' + ms + 'ms';
    shade.style.transition = 'opacity ' + ms + 'ms';
    requestAnimationFrame(function () {
      if (go) {
        main.style.transform = 'translate3d(' + w + 'px,0,0)';
        if (d.under) { d.under.style.transform = 'translate3d(0,0,0)'; d.under.style.setProperty('--shade', '0'); }
        shade.style.opacity = '0';
      } else {
        main.style.transform = '';
        if (d.under) { d.under.style.transform = 'translate3d(' + (-0.3 * w) + 'px,0,0)'; d.under.style.setProperty('--shade', '.18'); }
        shade.style.opacity = '0';
      }
    });
    setTimeout(function () {
      shade.hidden = true;
      shade.style.transition = '';
      if (!go) {
        main.style.transition = '';
        main.style.transform = '';
        KD.nav.dropLayer(d.under);
        return;
      }
      KD.haptic();
      // The real screen is drawn behind the snapshot, then the snapshot goes.
      KD.nav.afterPaint(function () {
        KD.nav.dropLayer(d.under);
        if (!d.under && !reduced()) { main.classList.remove('kd-in-fade'); void main.offsetWidth; main.classList.add('kd-in-fade'); }
      });
      KD.nav.back({ animated: true });
    }, ms + 16);
  }

  /* ---------- Pull to refresh ---------- */
  var PULL_VIEWS = { today: true, week: true, history: true, program: true, account: true, invites: true, friends: true, post: true, person: true, insights: true, drill: true, notifications: true, chat: true };
  var ptr, pull = null, busy = false;
  var PULL_AT = 70;

  function pullStart(e) {
    if (!G.enabled() || busy || e.touches.length !== 1 || window.scrollY > 0) return;
    if (!PULL_VIEWS[KD.nav.route().view] || e.target.closest(NO_START) || document.querySelector('.sheet-wrap') || (KD.overlay && KD.overlay.isOpen())) return;
    pull = { y: e.touches[0].clientY, x: e.touches[0].clientX, dy: 0, lock: null };
  }
  function pullMove(e) {
    if (!pull) return;
    if (document.body.classList.contains('wk-dragging')) { pull = null; ptr.hidden = true; ptr.style.transform = ''; return; }
    var dy = e.touches[0].clientY - pull.y, dx = e.touches[0].clientX - pull.x;
    if (!pull.lock) {
      if (Math.abs(dy) < LOCK && Math.abs(dx) < LOCK) return;
      pull.lock = dy > 0 && Math.abs(dy) > Math.abs(dx) && window.scrollY <= 0 ? 'y' : 'no';
      if (pull.lock === 'no') { pull = null; return; }
    }
    e.preventDefault();
    pull.dy = Math.min(120, dy * 0.5);
    ptr.hidden = false;
    ptr.style.transform = 'translate(-50%, ' + pull.dy + 'px) rotate(' + pull.dy * 4 + 'deg)';
    ptr.classList.toggle('ready', pull.dy >= PULL_AT);
    if (pull.dy >= PULL_AT && !pull.buzzed) { pull.buzzed = true; KD.haptic(); }
  }
  function pullEnd() {
    if (!pull) return;
    var p = pull;
    pull = null;
    if (p.dy < PULL_AT) { ptr.style.transform = ''; ptr.hidden = true; return; }
    eatNextClick();
    busy = true;
    ptr.classList.add('spinning');
    ptr.style.transform = 'translate(-50%, ' + PULL_AT + 'px)';
    var start = Date.now();
    Promise.resolve(KD.sync && KD.sync.enabled() ? KD.sync.run() : null).catch(function () {}).then(function () {
      return new Promise(function (r) { setTimeout(r, Math.max(0, 450 - (Date.now() - start))); });
    }).then(function () {
      KD.nav.refresh();
      ptr.classList.remove('spinning', 'ready');
      ptr.style.transform = '';
      ptr.hidden = true;
      busy = false;
    });
  }

  G.init = function () {
    main = document.getElementById('main');
    shade = KD.h('div#swipe-shade', { hidden: true, 'aria-hidden': 'true' });
    ptr = KD.h('div#ptr', { hidden: true, 'aria-hidden': 'true' });
    document.body.appendChild(shade);
    document.body.appendChild(ptr);
    document.addEventListener('touchstart', function (e) { backStart(e); pullStart(e); }, { passive: true });
    document.addEventListener('touchmove', function (e) { backMove(e); pullMove(e); }, { passive: false });
    document.addEventListener('touchend', function () { backEnd(); pullEnd(); });
    document.addEventListener('touchcancel', function () { backEnd(); pullEnd(); });
    if (standalone()) document.documentElement.classList.add('standalone');
  };
})();
