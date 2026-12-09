/* Navigation lives in the address (I-Net rule): every screen and open item is
 * in the hash, so back, forward, swipe back and links all work.
 *   #today  #library  #library/<exercise key>  #library?pick=1
 *   #overview/<plan id>  #plan/new  #plan/<id>  #library?plan=<id>
 *   #week  #workout  #workout/finish (shown over the screen below, as a sheet)
 *   #history  #history/<session id>?done=1  #stats  #settings
 *   #setup/<step>  #program  #program/preview  #program/review
 *   #account[?invite=<code>]  #profile  #invites  #day/<YYYY-MM-DD>
 *   #goals  #goal/<id>[?edit=1|hit=1]  #goal/new[?kind=lift|consistency|body]
 *   #friends (the timeline)  #post/<id>  #person/<member id>
 *   #notifications  #chat (tabs)  #chat/new  #chat/<conversation id>
 *   #welcome[?next=profile] (the intro, full screen)
 *   #join?invite=<code> (the invite landing page, full screen)
 *   #privacy (the Privacy Policy and Terms)  #agree[?to=<hash>] (agree to them, full screen)
 *   #members (admin only)
 *   #insights[?days=&me=0]  #insights/<member id>  #drill?by=&<filters> (admin only)
 *
 * Like a native app, screens form a stack inside each tab:
 *  - each history entry remembers its depth (history.state.kd), so the app
 *    knows whether a change is a push, a back or a tab switch, and animates it;
 *  - KD.nav.back() goes back in history, or to the screen's parent when the
 *    app was opened straight onto a deep screen (nothing to go back to);
 *  - scroll position is kept per screen and restored on back;
 *  - tapping the current tab pops to its first screen, or scrolls to the top.
 */
(function () {
  var KD = window.KD;
  var current = null;
  // The tabs, in order (index.html #tabs).
  var TABS = ['today', 'friends', 'week', 'notifications', 'chat'];
  // Screens that always live under one tab. Every other screen (the side
  // menu's Profile, Dashboard, Library, Settings, a post or a member...)
  // opens under the tab you were on, like X; opened straight from a link,
  // a post or member goes under Friends, anything else under Home.
  var TAB_OF = { day: 'week', welcome: 'today', join: 'today', agree: 'today' };
  var LINKED = { post: 'friends', person: 'friends' };
  var lastTab = 'today';
  var lastPainted = false;  // nothing drawn yet: the app opened on this screen
  // Views shown over the current screen instead of replacing it (js/ui/player.js).
  var OVERLAY = { workout: true };
  var depth = 0;            // depth of the entry on screen
  var lastKey = null;       // depth|hash of the screen on screen, for scroll memory
  var scrolls = {};         // depth|hash -> scrollY
  var pending = null;       // 'push' | 'back' | 'tab' | 'none' for the next render
  var skipAnim = false;     // a swipe already animated the change
  var gen = 0;
  var first = true;         // the screen the app opened on has nothing behind it
  var mainKey = null;       // depth|hash of the screen drawn in #main
  var stack = [];           // keys of the screens in this tab's stack, by depth
  var cache = {};           // key -> { node, scroll }: snapshots of screens behind
  var waiters = [];         // run once the next screen is drawn and shown

  function parse(hash) {
    var h = (hash || '').replace(/^#/, '');
    var q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (p) {
        if (!p) return;
        var kv = p.split('=');
        q[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
      });
      h = h.slice(0, qi);
    }
    var parts = h.split('/');
    return { view: parts[0] || 'today', arg: parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null, query: q };
  }

  function build(view, arg, query) {
    var h = '#' + view + (arg ? '/' + encodeURIComponent(arg) : '');
    var keys = Object.keys(query || {}).filter(function (k) { return query[k] != null && query[k] !== ''; });
    if (keys.length) h += '?' + keys.map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(query[k]); }).join('&');
    return h;
  }

  /* The first screen of each tab. */
  function isRoot(r) {
    if (r.arg) return false;
    return TABS.indexOf(r.view) >= 0 || !KD.views[r.view];
  }

  /* Where back goes when there is no history to go back to. */
  function parent(r) {
    var a = r.arg || '';
    switch (r.view) {
      case 'overview': return a.indexOf('program:') === 0 ? ['program'] : ['today'];
      case 'plan': return ['today'];
      case 'program': return a === 'preview' ? ['setup', '6'] : a === 'review' ? ['program'] : ['today'];
      case 'setup': return Number(a) > 1 ? ['setup', String(Number(a) - 1)] : ['today'];
      case 'library': return r.query.plan ? ['plan', r.query.plan] : r.query.day ? ['overview', 'program:' + r.query.day] : r.query.pick || r.query.swap ? ['workout'] : a ? ['library'] : ['today'];
      case 'workout': return a === 'finish' ? ['workout'] : ['today'];
      case 'history': return a ? ['history'] : ['dashboard'];
      case 'stats': case 'viz': return ['dashboard'];
      case 'dashboard': case 'me': return ['today'];
      case 'chat': return ['chat'];
      case 'answers': return ['me'];
      case 'day': return ['week'];
      case 'account': return ['settings'];
      case 'settings': return ['me'];
      case 'post': case 'person': return ['friends'];
      case 'profile': return ['me'];
      case 'goals': return ['me'];
      case 'goal': return a !== 'new' && r.query.edit ? ['goal', a] : ['goals'];
      case 'invites': return ['account'];
      case 'welcome': return r.query.next === 'profile' ? ['profile'] : ['settings'];
      case 'insights': return a ? ['insights'] : ['me'];
      case 'members': return ['me'];
      case 'join': return ['account'];
      case 'privacy': return ['settings'];
      case 'agree': return ['today'];
      case 'drill': return r.query.user ? ['insights', r.query.user] : ['insights'];
      default: return ['today'];
    }
  }

  function tabOf(view) { return TABS.indexOf(view) >= 0 ? view : TAB_OF[view] || (!lastPainted ? LINKED[view] : null) || lastTab; }

  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  function render() {
    var route = parse(location.hash);
    var view = KD.views[route.view] ? route.view : 'today';
    // A member who has not agreed to the current Privacy Policy and Terms
    // agrees first (js/features/consent.js), then carries on where they were.
    if (KD.consent && KD.consent.blocks(view)) {
      pending = null;
      return N.go('agree', null, { to: location.hash.replace(/^#/, '') }, true);
    }
    var st = history.state;
    var how = pending;
    pending = null;

    // Work out what kind of move this is from the entry's remembered depth.
    var newDepth;
    if (how === 'none' || how === 'tab') newDepth = how === 'tab' ? 0 : depth;
    else if (st && typeof st.kd === 'number') { newDepth = st.kd; how = how || (st.kd < depth ? 'back' : st.kd > depth ? 'push' : 'none'); }
    else if (first) { newDepth = 0; how = 'none'; }
    else { newDepth = isRoot(route) ? 0 : depth + 1; how = how || 'push'; }
    first = false;
    if (!st || st.kd !== newDepth) history.replaceState({ kd: newDepth }, '');
    if (lastKey) scrolls[lastKey] = window.scrollY;
    depth = newDepth;
    var key = depth + '|' + location.hash;
    var sameScreen = key === lastKey;
    lastKey = key;
    stack[depth] = key;
    stack.length = depth + 1;

    // The workout opens over whatever is on screen. Opened straight from a
    // link, Today goes underneath first.
    if (OVERLAY[view]) {
      if (!current) { paint(parse('#today'), 'today', 'none', 0, false); mainKey = '0|#today'; }
      if (KD.overlay) return KD.overlay.open(view, route);
    }
    var fromOverlay = KD.overlay && KD.overlay.isOpen();
    if (fromOverlay) {
      KD.overlay.close();
      // Back down to the screen that was underneath: redraw it in place
      // (it may say Start or Resume), without moving or animating.
      if (key === mainKey) { paint(route, view, 'none', window.scrollY, true); KD.overlay.update(); return; }
    }
    paint(route, view, how, sameScreen ? window.scrollY : how === 'back' ? scrolls[key] || 0 : 0, sameScreen);
    mainKey = key;
    if (KD.overlay) KD.overlay.update();
  }

  /* ---------- page transitions ----------
   * Like a native stack: a new screen slides in over the old one, which
   * drifts left under a shade; back does the reverse. The old screen is a
   * snapshot (its DOM, kept in `cache`) shown in a layer while the new one is
   * drawn, so nothing jumps or flashes. Swipe back (js/ui/gestures.js) shows
   * the screen behind with KD.nav.peekBack(). */
  /* The snapshot sits in a closed shadow root, so its old ids and classes
   * never clash with the screen being drawn (for scripts and for tests). */
  var appSheet = null;
  function sheetFor() {
    if (appSheet !== null) return appSheet;
    appSheet = false;
    try {
      var text = '';
      Array.prototype.forEach.call(document.styleSheets, function (ss) {
        if (!/app\.css/.test(ss.href || '')) return;
        Array.prototype.forEach.call(ss.cssRules, function (r) { text += r.cssText + '\n'; });
      });
      var cs = new CSSStyleSheet();
      cs.replaceSync(text);
      appSheet = cs;
    } catch (e) { appSheet = false; }
    return appSheet;
  }
  function layer(node, scroll, cls) {
    var inner = document.createElement('div');
    inner.className = 'page-inner';
    inner.appendChild(node);
    inner.style.transform = 'translateY(' + (-scroll || 0) + 'px)';
    var shadeEl = document.createElement('div');
    shadeEl.className = 'kd-shade';
    var el = document.createElement('div');
    el.className = 'page-layer ' + cls;
    el.setAttribute('aria-hidden', 'true');
    el.inert = true;
    var sheet = sheetFor();
    if (sheet && el.attachShadow) {
      var root = el.attachShadow({ mode: 'closed' });
      root.adoptedStyleSheets = [sheet];
      root.appendChild(inner);
      root.appendChild(shadeEl);
    } else {
      node.querySelectorAll('[id]').forEach(function (x) { x.removeAttribute('id'); });
      el.appendChild(inner);
      el.appendChild(shadeEl);
    }
    document.body.appendChild(el);
    return el;
  }
  function dropLayer(el) { if (el && el.parentNode) el.parentNode.removeChild(el); }
  function painted() {
    var w = waiters; waiters = [];
    w.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
  }

  /* A native top bar on screens that have a back: a chevron, and the title
   * once the big one scrolls away. */
  function navbar(main, route) {
    if (isRoot(route) || (current && current.bare)) return;
    var head = main.querySelector('header.page');
    var back = head && head.querySelector(':scope > .back');
    if (back && back.dataset.go) back = null;   // a real link (like "Skip for now"), not a back
    var title = (head && head.querySelector('h1')) || main.querySelector('h1');
    if (back) {
      back.setAttribute('aria-label', 'Back to ' + (back.textContent.trim() || 'previous screen'));
      back.textContent = '';
    } else {
      back = KD.h('button.back', { type: 'button', 'aria-label': 'Back', onclick: function () { N.back(); } });
    }
    back.classList.add('nb-back');
    var bar = KD.h('div.navbar', back, KD.h('div.nb-title', title ? title.textContent : ''));
    main.insertBefore(bar, main.firstChild);
    barState();
  }
  function barState() {
    var main = document.getElementById('main');
    var bar = main && main.querySelector(':scope > .navbar');
    if (!bar) return;
    var h1 = main.querySelector('header.page h1') || main.querySelector('h1');
    var y = window.scrollY;
    bar.classList.toggle('scrolled', y > 4);
    bar.classList.toggle('titled', !!h1 && y > h1.offsetTop + h1.offsetHeight - bar.offsetHeight);
  }
  var barTick = false;
  window.addEventListener('scroll', function () {
    if (barTick) return;
    barTick = true;
    requestAnimationFrame(function () { barTick = false; barState(); });
  }, { passive: true });

  /* Draw a screen into #main. */
  function paint(route, view, how, restore, sameScreen) {
    if (current && current.leave) current.leave();
    current = KD.views[view];
    var main = document.getElementById('main');
    // Keep the screen being left as a snapshot: for the slide, and for swipe back.
    var leaving = null, leavingScroll = window.scrollY;
    if (!sameScreen && main.firstChild) {
      leaving = document.createElement('div');
      while (main.firstChild) leaving.appendChild(main.firstChild);
      if (mainKey) cache[mainKey] = { node: leaving, scroll: leavingScroll };
    } else main.textContent = '';
    Object.keys(cache).forEach(function (k) { if (stack.indexOf(k) < 0 && k !== mainKey) delete cache[k]; });

    var tab = lastTab = tabOf(view);
    lastPainted = true;
    document.querySelectorAll('#tabs a').forEach(function (a) {
      a.classList.toggle('on', a.dataset.view === tab);
    });
    document.body.dataset.view = view;
    document.body.classList.toggle('kd-deep', !isRoot(route));

    var mode = skipAnim ? 'swipe' : sameScreen || reduced() ? 'none'
      : how === 'push' && leaving ? 'push' : how === 'back' && leaving ? 'pop' : how === 'tab' ? 'tab' : 'none';
    skipAnim = false;
    main.classList.remove('kd-in-push', 'kd-in-pop', 'kd-in-tab', 'kd-in-fade', 'kd-in-under');
    var cover = mode === 'push' ? layer(leaving, leavingScroll, 'under') : mode === 'pop' ? layer(leaving, leavingScroll, 'over') : null;
    if (cover || mode === 'swipe') main.style.visibility = 'hidden';

    var my = ++gen;
    if (!sameScreen) window.scrollTo(0, 0);
    function reveal() {
      if (my !== gen) { dropLayer(cover); return; }
      if (restore) window.scrollTo(0, restore);
      if (mode === 'swipe') { main.style.transform = ''; main.style.transition = ''; }
      main.style.visibility = '';
      void main.offsetWidth;
      if (mode === 'push') { cover.classList.add('to-left'); main.classList.add('kd-in-push'); }
      else if (mode === 'pop') { cover.classList.add('to-right'); main.classList.add('kd-in-under'); }
      else if (mode === 'tab') main.classList.add('kd-in-tab');
      if (cover) setTimeout(function () { dropLayer(cover); }, 360);
      barState();
      painted();
    }
    Promise.resolve(current.render(main, route)).then(function () {
      if (my === gen) navbar(main, route);
      reveal();
    }).catch(function (e) {
      console.error(e);
      main.textContent = 'Something went wrong: ' + e.message;
      reveal();
    });
  }

  var N = KD.nav = {
    parse: parse,
    href: build,
    isRoot: isRoot,
    parent: parent,
    route: function () { return parse(location.hash); },
    depth: function () { return depth; },
    /* Can this screen go back (swipe back, back links)? */
    canBack: function () { return !isRoot(parse(location.hash)); },

    /* The screen a swipe back would land on, as a snapshot: { node, scroll }, or null. */
    peekBack: function () {
      if (!(depth > 0 && history.state && history.state.kd > 0)) return null;
      return cache[stack[depth - 1]] || null;
    },
    layer: layer,
    dropLayer: dropLayer,
    /* Run fn once the next screen has been drawn and shown. */
    afterPaint: function (fn) { waiters.push(fn); },

    /* Push a new history entry, or replace the current one. */
    go: function (view, arg, query, replace) {
      var h = build(view, arg, query);
      if (h === location.hash) return render();
      if (replace) {
        history.replaceState({ kd: isRoot(parse(h)) ? 0 : depth }, '', h);
        pending = 'none';
        render();
      } else location.hash = h;
    },

    /* Back one screen: history when there is some, else the parent screen. */
    back: function (opts) {
      if (opts && opts.animated) skipAnim = true;
      var r = parse(location.hash);
      if (depth > 0 && history.state && history.state.kd > 0) { history.back(); return; }
      var p = parent(r);
      pending = 'back';
      history.replaceState({ kd: 0 }, '', build(p[0], p[1] || null));
      render();
    },

    /* Re-render the current screen in place, keeping the scroll position. */
    refresh: function () { pending = 'none'; render(); },

    start: function () {
      window.addEventListener('hashchange', render);
      // Back links go back (so history stays a stack) rather than pushing the parent.
      document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a.back');
        if (!a || a.dataset.go || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
        if (isRoot(parse(location.hash))) return;
        e.preventDefault();
        N.back();
      });
      // Tabs: switch tabs as a fresh stack; tapping the current tab pops to
      // its first screen, or scrolls to the top when already there.
      document.getElementById('tabs').addEventListener('click', function (e) {
        var a = e.target.closest('a[data-view]');
        if (!a) return;
        e.preventDefault();
        var here = parse(location.hash);
        if (a.dataset.view === tabOf(here.view)) {
          if (isRoot(here)) window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
          else { pending = 'back'; history.replaceState({ kd: 0 }, '', '#' + a.dataset.view); render(); }
          return;
        }
        if (location.hash === '#' + a.dataset.view) return;
        pending = 'tab';
        history.pushState({ kd: 0 }, '', '#' + a.dataset.view);
        render();
      });
      render();
    }
  };
})();
