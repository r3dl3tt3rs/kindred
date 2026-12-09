/* Schedule (was This week): the planning tab.
 *   #week          this week (or next, when this one is empty and the program starts next)
 *   #week?w=-1|0|1 last, this or next week
 * Every day with its program workouts and anything done. Hold a workout and
 * drag it to another day to move it; Undo, or make it the usual day, from the
 * toast. Each day opens #day/<date>. Nothing here starts the clock. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var S = function () { return KD.schedule; };
  var TITLES = { '-1': 'Last week', '0': 'This week', '1': 'Next week' };
  var STATUS = { done: 'Done', missed: 'Missed', skipped: 'Skipped' };

  /* Program workouts in the calendar week starting monday: { day key: [entry] } */
  function entries(p, st, cal, monday) {
    var out = {}, ph = p.data.phase, pos = st.position, sched = st.schedule;
    var anchored = null;
    Object.keys(ph.anchors || {}).forEach(function (w) { if (ph.anchors[w] === monday) anchored = Number(w); });
    if (anchored != null) {
      for (var i = 0; i < 7; i++) {
        var k = S().addDays(monday, i);
        if (cal[k]) out[k] = cal[k].map(function (e) { return Object.assign({ date: k }, e); });
      }
      return out;
    }
    // Not reached yet: where the next week would fall.
    if (pos.complete) return out;
    var last = -1;
    Object.keys(ph.anchors || {}).forEach(function (w) { if (Number(w) > last) last = Number(w); });
    if (last < 0 || monday <= ph.anchors[last]) return out;
    var w = last + Math.round((S().parse(monday) - S().parse(ph.anchors[last])) / (7 * 86400000));
    if (w >= ph.weeks.length) return out;
    ph.days.forEach(function (d, di) {
      var k = S().addDays(monday, S().weekdayOf(ph, sched, w, di));
      (out[k] = out[k] || []).push({ week: w, day: di, name: d.name, focus: d.focus, status: 'planned', session: null, date: k, ahead: true });
    });
    return out;
  }

  /* A workout not started yet can be dragged, even from a day already gone
   * this week (to today or later). A missed one being made up can too. */
  function movable(e, today, pos) {
    if (e.status !== 'planned' || e.session) return false;
    return e.makeup || (!pos.complete && e.week >= pos.week);
  }

  function dayName(k) { return S().LONG[S().weekday(S().parse(k))]; }

  function sub(e, st, today, made) {
    if (e.makeup) return 'Make-up: ' + dayName(e.from) + '\u2019s, Week ' + (e.week + 1) + ' · ';
    if (!STATUS[st]) return '';
    if (e.session && (e.when || e.planned || e.madeUp)) return KD.programs.doneNote(e) + ' · ';
    if (st === 'missed' && e.makeUpBy && e.makeUpBy >= today) {
      var on = made && made[e.week + '/' + e.day];
      return (on ? 'Missed, making it up ' + dayName(on) : 'Missed, can make up') + ' · ';
    }
    return STATUS[st] + ' · ';
  }

  function card(e, today, pos, p, made) {
    var can = movable(e, today, pos);
    var st = e.session ? 'done' : e.status;
    var href = e.session ? KD.nav.href('history', e.session.id) : e.ahead ? KD.nav.href('overview', 'program:' + p.id + ':' + e.week + ':' + e.day) : '#day/' + e.date;
    var data = can ? { week: String(e.week), pday: String(e.day), date: e.date } : {};
    if (can && e.makeup) data.makeup = '1';
    return h('a.wk-card.' + st + (can ? '.movable' : '') + (e.makeup ? '.makeup' : ''), { href: href, dataset: data },
      h('span.wk-dot'),
      h('div.wk-body', h('div.wk-name', e.name), h('div.wk-sub', sub(e, st, today, made) + e.focus)),
      can ? h('span.grip', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : h('span.chev', '›'));
  }

  /* Something done that day that is not on the program for it. A program
   * workout that counts for a day in another week says which. */
  function sessionCard(s, p, st) {
    var note = KD.programs.countsFor(p, st, s);
    return h('a.wk-card.done.extra' + (note ? '.elsewhere' : ''), { href: KD.nav.href('history', s.id) },
      h('span.wk-dot'),
      h('div.wk-body', h('div.wk-name', s.name), h('div.wk-sub', (note || 'Done') + ' · ' + U.duration(s.active_seconds))),
      h('span.chev', '›'));
  }

  /* Missed last week, can still be made up and not put on a day yet: drag
   * one onto a day this week. */
  function tray(p, st, today) {
    var placed = p.data.phase.makeups || {};
    var list = KD.programs.makeUps(p, st).filter(function (e) {
      return !placed[e.week + '/' + e.day] && KD.prefs.get('letMissed') !== p.id + ':' + e.week;
    });
    if (!list.length) return null;
    return h('div.wk-tray#week-makeups',
      h('div.label', list.length === 1 ? 'Missed last week' : list.length + ' missed last week'),
      h('div.wk-slot', list.map(function (e) {
        var c = card(Object.assign({}, e, { status: 'planned', makeup: true, from: e.date }), today, st.position, p);
        c.querySelector('.wk-sub').textContent = dayName(e.date) + '\u2019s, Week ' + (e.week + 1) + ' · ' + e.focus;
        return c;
      })),
      h('p.small.muted', 'Drag it onto a day to make it up. It still counts for Week ' + (list[0].week + 1) + '.'));
  }

  /* ---------- drag to move ---------- */
  function enableDrag(list, onDrop) {
    var press = null, drag = null;
    var HOLD = 320;

    function slotAt(x, y) {
      var el = document.elementFromPoint(x, y);
      return el && el.closest ? el.closest('.wkday[data-day]') : null;
    }
    function start(cardEl, x, y) {
      var r = cardEl.getBoundingClientRect();
      var ghost = cardEl.cloneNode(true);
      ghost.classList.add('wk-ghost');
      ghost.removeAttribute('href');
      ghost.style.width = r.width + 'px';
      ghost.style.left = r.left + 'px';
      ghost.style.top = r.top + 'px';
      document.body.appendChild(ghost);
      cardEl.classList.add('wk-lifted');
      list.classList.add('dragging');
      document.body.classList.add('wk-dragging');
      KD.haptic('heavy');
      var home = cardEl.closest('.wkday');
      drag = { card: cardEl, ghost: ghost, dx: x - r.left, dy: y - r.top, from: home ? home.dataset.day : null, over: null };
      move(x, y);
    }
    function move(x, y) {
      drag.ghost.style.transform = 'translate(' + (x - drag.dx - parseFloat(drag.ghost.style.left)) * 0.15 + 'px,' + (y - drag.dy - parseFloat(drag.ghost.style.top)) + 'px) scale(1.03)';
      var slot = slotAt(x, y);
      var key = slot ? slot.dataset.day : null;
      if (key !== drag.over) {
        list.querySelectorAll('.drop-on, .drop-no').forEach(function (s) { s.classList.remove('drop-on', 'drop-no'); });
        drag.over = key;
        if (slot) {
          var ok = !slot.classList.contains('past');
          slot.classList.add(ok ? 'drop-on' : 'drop-no');
          if (ok && key !== drag.from) KD.haptic();
        }
      }
      // Scroll when held near the top or bottom edge.
      var edge = 70, vh = window.innerHeight;
      if (y < edge) window.scrollBy(0, -8);
      else if (y > vh - edge - 70) window.scrollBy(0, 8);
    }
    function end(cancelled) {
      var d = drag; drag = null;
      list.classList.remove('dragging');
      document.body.classList.remove('wk-dragging');
      list.querySelectorAll('.drop-on, .drop-no').forEach(function (s) { s.classList.remove('drop-on', 'drop-no'); });
      d.ghost.remove();
      d.card.classList.remove('wk-lifted');
      KD.gestures.eatNextClick();
      var target = !cancelled && d.over && d.over !== d.from ? list.querySelector('.wkday[data-day="' + d.over + '"]') : null;
      if (target && !target.classList.contains('past')) onDrop(d.card, d.over);
    }
    function cancelPress() { if (press) { clearTimeout(press.t); press = null; } }

    function down(e, x, y) {
      var c = e.target.closest('.wk-card.movable');
      if (!c) return;
      press = { x: x, y: y, card: c, t: setTimeout(function () { var pr = press; press = null; start(pr.card, pr.x, pr.y); }, HOLD) };
    }
    // Touch and mouse. Document listeners come off when the screen is left.
    var on = {
      touchmove: function (e) {
        if (press && (Math.abs(e.touches[0].clientX - press.x) > 8 || Math.abs(e.touches[0].clientY - press.y) > 8)) cancelPress();
        if (drag) { if (e.cancelable) e.preventDefault(); move(e.touches[0].clientX, e.touches[0].clientY); }
      },
      touchend: function () { cancelPress(); if (drag) end(false); },
      touchcancel: function () { cancelPress(); if (drag) end(true); },
      mousemove: function (e) {
        if (press && (Math.abs(e.clientX - press.x) > 6 || Math.abs(e.clientY - press.y) > 6)) cancelPress();
        if (drag) { e.preventDefault(); move(e.clientX, e.clientY); }
      },
      mouseup: function () { cancelPress(); if (drag) end(false); }
    };
    list.addEventListener('touchstart', function (e) { if (e.touches.length === 1) down(e, e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    list.addEventListener('mousedown', function (e) { if (e.button === 0) down(e, e.clientX, e.clientY); });
    list.addEventListener('contextmenu', function (e) { if (e.target.closest('.wk-card.movable')) e.preventDefault(); });
    list.addEventListener('dragstart', function (e) { e.preventDefault(); });
    Object.keys(on).forEach(function (k) { document.addEventListener(k, on[k], k === 'touchmove' ? { passive: false } : false); });
    return function () {
      cancelPress();
      if (drag) end(true);
      Object.keys(on).forEach(function (k) { document.removeEventListener(k, on[k], k === 'touchmove' ? { passive: false } : false); });
    };
  }

  /* Put a missed workout on a day this week to make it up (the fallback to
   * dragging it in, also on the day screen). current: the day it is on now. */
  KD.planMakeUp = function (p, w, d, current, done) {
    var today = S().key(new Date()), mon = S().monday(Date.now());
    var by = KD.schedule.makeUpBy(p.data.phase, w), acts = [];
    for (var i = 0; i < 7; i++) {
      var k = S().addDays(mon, i);
      if (k === current || k < today || (by && k > by)) continue;
      (function (k, i) {
        acts.push({ id: 'makeup-' + i, label: S().LONG[i] + ', ' + S().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), fn: function () { madeUp(p, w, d, k, done); } });
      })(k, i);
    }
    KD.sheet({ title: 'Make up ' + p.data.phase.days[d].name, sub: 'Pick a day. It still counts for Week ' + (w + 1) + '.', actions: acts });
  };

  function madeUp(p, w, d, toDate, done) {
    var was = (p.data.phase.makeups || {})[w + '/' + d] || null;
    var name = p.data.phase.days[d].name;
    KD.programs.planMakeUp(p, w, d, toDate).then(function () {
      KD.haptic('success');
      if (done) done(toDate); else KD.nav.refresh();
      KD.toast(name + ' is on ' + dayName(toDate) + '. It counts for Week ' + (w + 1) + '.', [
        { id: 'undo', label: 'Undo', fn: function () { KD.programs.planMakeUp(p, w, d, was).then(function () { KD.nav.refresh(); }); } }
      ]);
    });
  }

  /* Ask where to move a workout: the fallback to dragging (also on the day screen). */
  KD.moveWorkout = function (p, w, d, fromDate, done) {
    var monday = S().monday(S().parse(fromDate));
    var today = S().key(new Date());
    var acts = [];
    for (var i = 0; i < 7; i++) {
      var k = S().addDays(monday, i);
      if (k === fromDate || k < today) continue;
      (function (k, i) {
        acts.push({ id: 'move-' + i, label: S().LONG[i] + ', ' + S().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), fn: function () { moved(p, w, d, fromDate, k, done); } });
      })(k, i);
    }
    KD.sheet({ title: 'Move ' + p.data.phase.days[d].name, sub: 'Pick a day this week', actions: acts });
  };

  function moved(p, w, d, fromDate, toDate, done) {
    var wd = S().weekday(S().parse(toDate)), was = S().weekday(S().parse(fromDate));
    var name = p.data.phase.days[d].name;
    KD.programs.moveDay(p, w, d, wd).then(function () {
      KD.haptic('success');
      if (done) done(); else KD.nav.refresh();
      KD.toast(name + ' moved to ' + S().LONG[wd], [
        { id: 'undo', label: 'Undo', fn: function () { KD.programs.moveDay(p, w, d, was).then(function () { KD.nav.refresh(); }); } },
        { id: 'every', label: 'Every week', fn: function () {
          KD.programs.moveEvery(p, w, d, wd).then(function () { KD.toast(name + ' is on ' + S().LONG[wd] + ' every week'); KD.nav.refresh(); });
        } }
      ]);
    });
  }

  var stopDrag = null;

  KD.views.week = {
    render: function (main, route) {
      return Promise.all([KD.library.load(), KD.programs.active(), KD.workout.history(), KD.plans.list()]).then(function (r) {
        var p = r[1], sessions = r[2], plans = r[3];
        return (p ? KD.programs.state(p) : Promise.resolve(null)).then(function (st) {
          return (st ? KD.programs.gaps(p, st) : Promise.resolve(null)).then(function (g) {
            var now = Date.now();
            var today = S().key(new Date(now));
            var thisMon = S().monday(now);
            var cal = p && st ? KD.programs.calendar(p, st) : {};
            var ups = p && st ? KD.programs.makeUpDays(p, st) : {};
            var made = p ? p.data.phase.makeups || {} : {};
            var byDay = {};
            sessions.forEach(function (s) { var k = KD.week.dayKey(new Date(s.started_at)); (byDay[k] = byDay[k] || []).push(s); });
            function has(mon, list) { for (var i = 0; i < 7; i++) { var k = S().addDays(mon, i); if ((list[k] || []).length || (byDay[k] || []).length) return true; } return false; }

            var off = route.query.w != null ? Math.max(-1, Math.min(1, Number(route.query.w) || 0)) : null;
            if (off == null) {
              off = 0;
              // This week is empty and the program starts next week: show that one.
              if (p && st && !has(thisMon, entries(p, st, cal, thisMon)) && has(S().addDays(thisMon, 7), entries(p, st, cal, S().addDays(thisMon, 7)))) off = 1;
            }
            var mon = S().addDays(thisMon, 7 * off);
            var list = p && st ? entries(p, st, cal, mon) : {};
            var fmt = function (k) { return S().parse(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };

            main.appendChild(h('header.page.weekhead',
              h('div.pager',
                h('button.pg#week-prev', { type: 'button', 'aria-label': 'Previous week', disabled: off <= -1, onclick: function () { KD.nav.go('week', null, { w: off - 1 }, true); } }, '‹'),
                h('div.pg-mid', h('h1#week-title', TITLES[String(off)]), h('div.sub', fmt(mon) + ' to ' + fmt(S().addDays(mon, 6)))),
                h('button.pg#week-next', { type: 'button', 'aria-label': 'Next week', disabled: off >= 1, onclick: function () { KD.nav.go('week', null, { w: off + 1 }, true); } }, '›'))));

            if (p && st) {
              var ph = p.data.phase, pos = st.position;
              if (ph.anchors && ph.anchors[0] > thisMon && off === 1 && ph.anchors[0] === mon) {
                main.appendChild(h('div.notice.soft.starts#program-starts', 'Your program starts ' + S().parse(ph.anchors[0]).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) + '.'));
              }
              var doneN = ph.days.filter(function (d, i) { return pos.done[pos.week + '/' + i]; }).length;
              main.appendChild(h('a.card.tap.weekprog#week-program', { href: '#program' },
                h('div.row', h('div.grow',
                  h('div.label', p.name + ' · ' + ph.name),
                  h('div.title', pos.complete ? 'Phase complete: see how it went' : 'Week ' + (pos.week + 1) + ' of ' + ph.weeks.length + ': ' + ph.weeks[pos.week].label),
                  h('div.sub', pos.complete ? 'Build your next phase' : doneN + ' of ' + ph.days.length + ' workouts done')),
                  h('span.chev', '›'))));
              if (off === 0) { var rem = KD.week.reminder(p, st, g, now); if (rem) main.appendChild(rem); }
            }

            var anyMovable = false;
            var days = [];
            for (var i = 0; i < 7; i++) {
              var k = S().addDays(mon, i);
              var es = (list[k] || []).concat(ups[k] || []);
              var extra = (byDay[k] || []).slice().reverse().filter(function (s) { return !es.some(function (e) { return e.session && e.session.id === s.id; }); });
              var cards = es.map(function (e) { if (p && movable(e, today, st.position)) anyMovable = true; return card(e, today, st.position, p, made); })
                .concat(extra.map(function (s) { return sessionCard(s, p, st); }));
              var date = S().parse(k);
              days.push(h('div.wkday' + (k === today ? '.today' : '') + (k < today ? '.past' : '') + (!cards.length ? '.restday' : ''), { dataset: { day: k } },
                h('a.wk-date', { href: '#day/' + k, 'aria-label': date.toDateString() }, h('span.wk-dow', S().NAMES[i]), h('span.wk-n', String(date.getDate()))),
                h('div.wk-slot', cards.length ? cards : h('a.wk-rest', { href: '#day/' + k }, k === today ? 'Rest day · today' : 'Rest'))));
            }
            var tr = p && st && off === 0 ? tray(p, st, today) : null;
            if (tr) anyMovable = true;
            if (anyMovable) main.appendChild(h('p.hint.draghint#drag-hint', h('span.grip.inline', h('i'), h('i'), h('i')), 'Hold a workout and drag it to another day.'));
            var listEl = h('div.weeklist#week-days', tr, days);
            main.appendChild(listEl);
            if (stopDrag) { stopDrag(); stopDrag = null; }
            if (p && anyMovable) {
              stopDrag = enableDrag(listEl, function (cardEl, toDate) {
                if (cardEl.dataset.makeup) madeUp(p, Number(cardEl.dataset.week), Number(cardEl.dataset.pday), toDate);
                else moved(p, Number(cardEl.dataset.week), Number(cardEl.dataset.pday), cardEl.dataset.date, toDate);
              });
            }

            main.appendChild(h('section.actions.weekactions',
              h('a.btn.wide#week-plan', { href: '#plan/new' }, '+ Plan a workout'),
              p ? null : h('a.btn.primary.wide#week-getplan', { href: '#setup' }, 'Get a program made for you'),
              plans.length ? h('a.btn.wide', { href: '#today' }, 'Your saved plans (' + plans.length + ')') : null));
          });
        });
      });
    },
    leave: function () { if (stopDrag) { stopDrag(); stopDrag = null; } }
  };
})();
