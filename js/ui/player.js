/* The workout overlay. A workout happens sometimes, so it sits over the app
 * instead of having a tab:
 *  - a mini player above the tabs while a workout runs: clock, rest
 *    countdown, the current exercise and a progress line. Tap it or flick it
 *    up to open the full player.
 *  - the full player (#workout, #workout/finish) slides up as a sheet over
 *    whatever screen you were on. Drag it down, tap the chevron or go back to
 *    tuck it away; the screen underneath is just as you left it.
 * The route still lives in the hash (#workout); nav.js asks this file to show
 * it instead of replacing #main.
 */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var sheet, scrim, body, mini, miniParts, openView = null, sets = null, setsFor = null, lastFetch = 0;

  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* ---------- mini player ---------- */
  function refreshSets(force) {
    var s = KD.workout.current;
    if (!s) { sets = null; return; }
    if (!force && setsFor === s.id && Date.now() - lastFetch < 3000) return;
    lastFetch = Date.now();
    setsFor = s.id;
    KD.workout.sets(s.id).then(function (l) { sets = l; draw(); }).catch(function () {});
  }

  function draw() {
    var s = KD.workout.current;
    var show = !!s && !openView && KD.nav.route().view !== 'workout';
    mini.hidden = !show;
    document.body.classList.toggle('has-mini', show);
    if (!show) return;
    var now = Date.now();
    var item = s.items[s.cursor] || s.items[0];
    var done = (sets || []).filter(function (r) { return item && r.item_id === item.id; }).length;
    var total = KD.planMath.totalSets(s.items) || 1;
    var all = Math.min(total, (sets || []).length);
    var ex = item && KD.library.get(item.exercise_key);
    var rest = KD.timer.restRemaining(s, now);
    var img = ex && ex.image_urls[0];
    if (miniParts.img.dataset.src !== (img || '')) {
      miniParts.img.dataset.src = img || '';
      if (img) miniParts.img.src = img; else miniParts.img.removeAttribute('src');
    }
    // A timed exercise on the clock shows its own time: 5:45 of 15:00.
    var clockItem = s.clock && s.items.filter(function (it) { return it.id === s.clock.item_id; })[0];
    if (clockItem) { item = clockItem; done = (sets || []).filter(function (r) { return r.item_id === item.id; }).length; KD.workout.clockCheck(); }
    var single = item && item.duration_s != null && item.reps == null && item.sets <= 1;
    miniParts.title.textContent = item ? item.name : s.name;
    miniParts.sub.textContent = !item ? 'Add an exercise'
      : single ? (done ? 'Done · ' : '') + s.name
      : 'Set ' + Math.min(done + 1, item.sets) + ' of ' + item.sets + (done >= item.sets ? ' · done' : '') + ' · ' + s.name;
    var tc = clockItem && rest == null ? KD.timer.clockSeconds(s, now) : null;
    miniParts.label.textContent = s.paused_at || (tc != null && s.clock.held != null) ? 'Paused'
      : rest != null ? 'Rest' : tc != null ? (s.clock.goal ? 'of ' + U.clock(s.clock.goal) : 'On the clock') : 'Time';
    miniParts.time.textContent = U.clock(rest != null ? Math.max(0, Math.ceil(rest)) : tc != null ? tc : KD.timer.activeSeconds(s, now));
    mini.classList.toggle('resting', rest != null);
    mini.classList.toggle('paused', !!s.paused_at);
    miniParts.fill.style.width = Math.round(100 * all / total) + '%';
  }

  function buildMini() {
    miniParts = {
      img: h('img.mp-img', { alt: '' }),
      title: h('div.mp-title'),
      sub: h('div.mp-sub'),
      label: h('div.mp-label'),
      time: h('div.mp-time'),
      fill: h('div.mp-fill')
    };
    mini = h('a#mini-player', { href: '#workout', hidden: true, 'aria-label': 'Open the workout' },
      h('div.mp-track', miniParts.fill),
      h('div.mp-row',
        h('div.mp-thumb', miniParts.img),
        h('div.mp-text', miniParts.title, miniParts.sub),
        h('div.mp-clock', miniParts.label, miniParts.time),
        h('span.mp-up', { 'aria-hidden': 'true' }, '⌃')));
    // Flick it up to open, like pulling up a sheet.
    var y0 = null;
    mini.addEventListener('touchstart', function (e) { y0 = e.touches[0].clientY; }, { passive: true });
    mini.addEventListener('touchmove', function (e) {
      if (y0 == null) return;
      var dy = e.touches[0].clientY - y0;
      if (dy < 0) { e.preventDefault(); mini.style.transform = 'translateY(' + Math.max(-40, dy / 2) + 'px)'; }
      if (dy < -40) { y0 = null; mini.style.transform = ''; KD.haptic(); KD.nav.go('workout'); }
    }, { passive: false });
    mini.addEventListener('touchend', function () { y0 = null; mini.style.transform = ''; });
    mini.addEventListener('click', function (e) { e.preventDefault(); KD.nav.go('workout'); });
    return mini;
  }

  /* ---------- full player sheet ---------- */
  function collapse() { KD.nav.back(); }

  function buildSheet() {
    body = h('div#player-body');
    sheet = h('div#player-sheet', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Workout' },
      h('div.ps-top',
        h('div.grabber'),
        h('button.ps-down#player-down', { type: 'button', 'aria-label': 'Minimize workout', onclick: collapse }, '⌄')),
      body);
    dragDown();
    return sheet;
  }

  /* Drag the sheet down to tuck it away: from the top bar always, and from
   * the content when it is scrolled to the top. */
  function dragDown() {
    var d = null;
    sheet.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      var top = e.target.closest('.ps-top');
      if (!top && (body.scrollTop > 0 || e.target.closest('input, textarea, select, .strip, .ratechips, .controls, [data-noswipe]'))) return;
      d = { y: e.touches[0].clientY, x: e.touches[0].clientX, t: Date.now(), dy: 0, lock: null, top: !!top, lt: Date.now(), ly: 0, v: 0 };
    }, { passive: true });
    sheet.addEventListener('touchmove', function (e) {
      if (!d) return;
      var dy = e.touches[0].clientY - d.y, dx = e.touches[0].clientX - d.x;
      if (!d.lock) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        d.lock = dy > 0 && Math.abs(dy) > Math.abs(dx) && (d.top || body.scrollTop <= 0) ? 'y' : 'no';
        if (d.lock === 'no') { d = null; return; }
        sheet.classList.add('dragging');
      }
      if (e.cancelable) e.preventDefault();
      var now = Date.now(), nd = Math.max(0, dy);
      if (now > d.lt) { d.v = d.v * 0.4 + 0.6 * (nd - d.ly) / (now - d.lt); d.lt = now; d.ly = nd; }
      d.dy = nd;
      sheet.style.transform = 'translateY(' + nd + 'px)';
      scrim.style.transition = 'none';
      scrim.style.opacity = String(Math.max(0, 1 - nd / (sheet.offsetHeight || 600)));
    }, { passive: false });
    function end() {
      if (!d) return;
      var x = d; d = null;
      if (x.lock !== 'y') return;
      sheet.classList.remove('dragging');
      scrim.style.transition = ''; scrim.style.opacity = '';
      var v = Date.now() - x.lt > 120 ? 0 : x.v;
      if (x.dy > 110 || (v > 0.4 && x.dy > 30)) { KD.haptic(); collapse(); }
      else sheet.style.transform = '';
    }
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
  }

  var P = KD.overlay = {
    isOpen: function () { return !!openView; },

    /* Show an overlay view (the workout) for this route. */
    open: function (view, route) {
      var first = !openView;
      openView = KD.views[view];
      var box = h('div.player-box');
      body.textContent = '';
      body.appendChild(box);
      body.scrollTop = 0;
      sheet.hidden = false;
      scrim.hidden = false;
      sheet.classList.remove('closing');
      sheet.style.transform = '';
      void scrim.offsetWidth;   // start the fade from clear
      document.body.classList.add('player-open');
      if (first && !reduced()) { sheet.classList.remove('kd-sheet-in'); void sheet.offsetWidth; sheet.classList.add('kd-sheet-in'); }
      draw();
      return openView.render(box, route);
    },

    close: function () {
      if (!openView) return;
      if (openView.leave) openView.leave();
      openView = null;
      document.body.classList.remove('player-open');
      sheet.classList.remove('kd-sheet-in', 'dragging');
      sheet.classList.add('closing');
      setTimeout(function () {
        if (openView) return;
        sheet.hidden = true;
        scrim.hidden = true;
        sheet.classList.remove('closing');
        sheet.style.transform = '';
        body.textContent = '';
      }, reduced() ? 0 : 400);
      refreshSets(true);
      draw();
    },

    /* Redraw the mini player now (after a set, a start, a finish). */
    update: function () { refreshSets(true); draw(); },

    init: function () {
      document.body.appendChild(buildMini());
      // Tapping the dimmed app behind the sheet tucks the sheet away.
      scrim = h('div#player-scrim', { hidden: true, 'aria-hidden': 'true', onclick: collapse });
      document.body.appendChild(scrim);
      document.body.appendChild(buildSheet());
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && openView && !document.querySelector('.sheet-wrap')) collapse();
      });
      setInterval(function () { if (KD.workout.current && !openView) { refreshSets(false); draw(); } else if (!mini.hidden) draw(); }, 500);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') draw(); });
    }
  };
})();
