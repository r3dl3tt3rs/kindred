/* Navigation lives in the address (I-Net rule): every screen and open item is
 * in the hash, so back, forward, swipe back and links all work.
 *   #today  #library  #library/<exercise key>  #library?pick=1
 *   #overview/<plan id>  #plan/new  #plan/<id>  #library?plan=<id>
 *   #workout  #workout/finish  #history  #history/<session id>?done=1  #settings
 *   #setup/<step>  #program  #program/preview  #program/review  #account[?invite=<code>]  #profile  #invites
 */
(function () {
  var KD = window.KD;
  var current = null;
  // Screens that live under another tab.
  var TAB_OF = { overview: 'today', plan: 'today', program: 'today', setup: 'today', account: 'settings', profile: 'settings', invites: 'settings' };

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

  function render() {
    var route = parse(location.hash);
    var view = KD.views[route.view] ? route.view : 'today';
    if (current && current.leave) current.leave();
    current = KD.views[view];
    var main = document.getElementById('main');
    main.textContent = '';
    main.scrollTop = 0;
    var tab = TAB_OF[view] || view;
    document.querySelectorAll('#tabs a').forEach(function (a) {
      a.classList.toggle('on', a.dataset.view === tab);
    });
    document.body.dataset.view = view;
    Promise.resolve(current.render(main, route)).catch(function (e) {
      console.error(e);
      main.textContent = 'Something went wrong: ' + e.message;
    });
  }

  KD.nav = {
    parse: parse,
    href: build,
    route: function () { return parse(location.hash); },
    /* Push a new history entry, or replace the current one. */
    go: function (view, arg, query, replace) {
      var h = build(view, arg, query);
      if (h === location.hash) return render();
      if (replace) { history.replaceState(null, '', h); render(); }
      else location.hash = h;
    },
    /* Re-render the current screen in place. */
    refresh: function () { render(); },
    start: function () {
      window.addEventListener('hashchange', render);
      render();
    }
  };
})();
