/* Navigation lives in the address (I-Net rule): every screen and open item is
 * in the hash, so back, forward, swipe back and links all work.
 *   #today  #library  #library/<exercise key>  #library?pick=1
 *   #overview/<plan id>  #plan/new  #plan/<id>  #library?plan=<id>
 *   #week  #workout  #workout/finish (shown over the screen below, as a sheet)
 *   #history  #history/<session id>?done=1  #stats  #settings
 *   #setup/<step>  #program  #program/preview  #program/review
 *   #account[?invite=<code>]  #profile  #invites  #day/<YYYY-MM-DD>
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
  // Screens that live under another tab.
  var TAB_OF = { overview: 'today', plan: 'today', program: 'today', setup: 'today', account: 'settings', profile: 'settings', invites: 'settings', day: 'week', stats: 'history' };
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
    if (r.view === 'library') return !r.query.pick && !r.query.plan;
    return ['today', 'week', 'history', 'settings'].indexOf(r.view) >= 0 || !KD.views[r.view];
  }

  /* Where back goes when there is no history to go back to. */
  function parent(r) {
    var a = r.arg || '';
    switch (r.view) {
      case 'overview': return a.indexOf('program:') === 0 ? ['program'] : ['today'];
      case 'plan': return ['today'];
      case 'program': return a === 'preview' ? ['setup', '6'] : a === 'review' ? ['program'] : ['today'];
      case 'setup': return Number(a) > 1 ? ['setup', String(Number(a) - 1)] : ['today'];
      case 'library': return r.query.plan ? ['plan', r.query.plan] : r.query.pick ? ['workout'] : ['library'];
      case 'workout': return a === 'finish' ? ['workout'] : ['today'];
      case 'history': case 'stats': return ['history'];
      case 'day': return ['week'];
      case 'account': return ['settings'];
      case 'profile': case 'invites': return ['account'];
      default: return ['today'];
    }
  }

  function tabOf(view) { return TAB_OF[view] || view; }

  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  function render() {
    var route = parse(location.hash);
    var view = KD.views[route.view] ? route.view : 'today';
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

  /* Draw a screen into #main. */
  function paint(route, view, how, restore, sameScreen) {
    if (current && current.leave) current.leave();
    current = KD.views[view];
    var main = document.getElementById('main');
    main.textContent = '';
    var tab = tabOf(view);
    document.querySelectorAll('#tabs a').forEach(function (a) {
      a.classList.toggle('on', a.dataset.view === tab);
    });
    document.body.dataset.view = view;
    document.body.classList.toggle('kd-deep', !isRoot(route));

    var anim = !skipAnim && !sameScreen && !reduced() ? (how === 'push' ? 'kd-in-push' : how === 'back' ? 'kd-in-pop' : how === 'tab' ? 'kd-in-tab' : '') : '';
    skipAnim = false;
    main.classList.remove('kd-in-push', 'kd-in-pop', 'kd-in-tab');
    if (anim) { void main.offsetWidth; main.classList.add(anim); }

    var my = ++gen;
    if (!sameScreen) window.scrollTo(0, 0);
    Promise.resolve(current.render(main, route)).then(function () {
      if (my === gen && restore) window.scrollTo(0, restore);
    }).catch(function (e) {
      console.error(e);
      main.textContent = 'Something went wrong: ' + e.message;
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
