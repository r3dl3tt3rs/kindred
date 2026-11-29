/* Your workout, visualized.
 *   #viz/<session id>
 * One finished workout drawn three ways:
 *  - Session flow: work piling up over the session, each stretch colored by
 *    the exercise that did it (volume, or reps when nothing was weighted).
 *  - Timeline: a lane per exercise, every set placed when it was done; dot
 *    size follows the set's work. Gaps are your rests.
 *  - Set by set: per exercise, each set's weight (or reps) as a bar, with its
 *    rating, and the top set against last time.
 * Tap any set for its details. Colors follow the exercise (fixed order, from
 * the validated categorical palette in css/app.css, --v1..--v8); every lane
 * and panel is labelled, so color is never the only cue.
 * KD.viz.preview(session, sets) draws the small flow curve used on cards. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var NS = 'http://www.w3.org/2000/svg';
  var SLOTS = 8;

  function svg(tag, attrs, kids) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null) el.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) el.appendChild(c); });
    return el;
  }
  function text(x, y, str, cls, anchor) {
    var t = svg('text', { x: x, y: y, class: cls || null, 'text-anchor': anchor || null });
    t.textContent = str;
    return t;
  }
  function units() { return KD.prefs.get('units'); }
  function color(i) { return 'var(--v' + ((i % SLOTS) + 1) + ')'; }
  function work(x, byReps) { return byReps ? (x.reps || 0) : (x.weight || 0) * (x.reps || 0); }
  function mins(sec) { return Math.round(sec / 60); }

  /* Everything the charts need, worked out once. */
  function model(s, sets) {
    var t0 = Date.parse(s.started_at);
    var list = sets.slice().sort(function (a, b) { return a.done_at < b.done_at ? -1 : 1; });
    var lastT = list.length ? Date.parse(list[list.length - 1].done_at) : t0;
    var t1 = Math.max(s.ended_at ? Date.parse(s.ended_at) : lastT, lastT, t0 + 60000);
    var order = [];
    s.items.forEach(function (it) { if (list.some(function (x) { return x.item_id === it.id; })) order.push(it); });
    // Sets whose exercise was later removed still count, in their own lane.
    list.forEach(function (x) {
      if (!order.some(function (it) { return it.id === x.item_id; })) order.push({ id: x.item_id, name: x.exercise_name || 'Exercise', exercise_key: x.exercise_key });
    });
    var lane = {};
    order.forEach(function (it, i) { lane[it.id] = i; });
    var byReps = !list.some(function (x) { return x.weight && x.reps; });
    var cum = 0;
    var pts = list.map(function (x, i) {
      cum += work(x, byReps);
      return { set: x, t: (Date.parse(x.done_at) - t0) / 1000, lane: lane[x.item_id], work: work(x, byReps), cum: cum, n: i };
    });
    var perItem = {};
    pts.forEach(function (p) { (perItem[p.set.item_id] = perItem[p.set.item_id] || []).push(p); });
    return { s: s, t0: t0, span: (t1 - t0) / 1000, order: order, pts: pts, total: cum, byReps: byReps, perItem: perItem };
  }

  function describe(p, M) {
    var x = p.set, u = units();
    var it = M.order[p.lane];
    var setNo = M.perItem[x.item_id].indexOf(p) + 1;
    var what = x.duration_s ? x.duration_s + ' s' : (x.reps || 0) + ' reps' + (x.weight ? ' @ ' + KD.units.format(x.weight, u) : '');
    var rating = x.rir == null ? null : KD.config.training.ratings.filter(function (r) { return r.rir === x.rir; })[0];
    return it.name + ', set ' + setNo + ': ' + what + (rating ? ', ' + rating.label.toLowerCase() : '') + ', at ' + U.clock(Math.round(p.t)) + ' in';
  }

  /* ---------- Session flow ---------- */
  function flow(M, opts) {
    opts = opts || {};
    var W = 360, H = opts.mini ? 72 : 190, L = opts.mini ? 0 : 34, R = opts.mini ? 0 : 10, T = opts.mini ? 4 : 14, B = opts.mini ? 2 : 26;
    var x = function (t) { return L + (W - L - R) * Math.min(1, t / M.span); };
    var y = function (v) { return T + (H - T - B) * (1 - (M.total ? v / M.total : 0)); };
    var root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'vz-flow' + (opts.mini ? ' mini' : ''), role: 'img',
      'aria-label': 'Work over the session: ' + (M.byReps ? M.total + ' reps' : KD.units.formatVolume(M.total, units())) + ' in ' + mins(M.span) + ' minutes' });
    var defs = svg('defs');
    M.order.forEach(function (it, i) {
      defs.appendChild(svg('linearGradient', { id: 'vzg' + i + (opts.mini ? 'm' : ''), x1: 0, y1: 0, x2: 0, y2: 1 }, [
        svg('stop', { offset: '0%', 'stop-color': color(i), 'stop-opacity': 0.55 }),
        svg('stop', { offset: '100%', 'stop-color': color(i), 'stop-opacity': 0.06 })]));
    });
    var clipId = 'vzclip' + (opts.mini ? 'm' : '') + Math.random().toString(36).slice(2, 7);
    defs.appendChild(svg('clipPath', { id: clipId }, [svg('rect', { x: 0, y: 0, width: W, height: H, class: 'vz-reveal' })]));
    root.appendChild(defs);

    if (!opts.mini) {
      // Quiet grid: quarters of the total, minutes along the bottom.
      [0.25, 0.5, 0.75, 1].forEach(function (f) {
        root.appendChild(svg('line', { x1: L, x2: W - R, y1: y(M.total * f), y2: y(M.total * f), class: 'vz-grid' }));
      });
      root.appendChild(text(L - 6, y(M.total) + 4, M.byReps ? String(M.total) : KD.units.formatVolume(M.total, units()).replace(/ .*/, ''), 'vz-axis', 'end'));
      root.appendChild(text(L - 6, y(0) + 4, '0', 'vz-axis', 'end'));
      var step = M.span > 3600 ? 15 : M.span > 1800 ? 10 : 5;
      for (var m = 0; m * 60 <= M.span; m += step) root.appendChild(text(x(m * 60), H - 8, m + ' min', 'vz-axis', m === 0 ? 'start' : 'middle'));
    }

    var g = svg('g', { 'clip-path': 'url(#' + clipId + ')' });
    // A stepped area: flat during rests, a rise at each set, colored by its exercise.
    var prevT = 0, prevV = 0;
    M.pts.forEach(function (p) {
      var a = x(prevT), b = x(p.t);
      var d = 'M' + a + ',' + y(prevV) + ' L' + b + ',' + y(prevV) + ' L' + b + ',' + y(p.cum) + ' L' + b + ',' + y(0) + ' L' + a + ',' + y(0) + ' Z';
      g.appendChild(svg('path', { d: d, fill: 'url(#vzg' + p.lane + (opts.mini ? 'm' : '') + ')' }));
      prevT = p.t; prevV = p.cum;
    });
    if (M.pts.length) {
      var tail = 'M' + x(prevT) + ',' + y(prevV) + ' L' + x(M.span) + ',' + y(prevV) + ' L' + x(M.span) + ',' + y(0) + ' L' + x(prevT) + ',' + y(0) + ' Z';
      g.appendChild(svg('path', { d: tail, fill: 'url(#vzg' + M.pts[M.pts.length - 1].lane + (opts.mini ? 'm' : '') + ')' }));
    }
    // The line on top, one stroke per exercise stretch.
    prevT = 0; prevV = 0;
    M.pts.forEach(function (p) {
      g.appendChild(svg('path', { d: 'M' + x(prevT) + ',' + y(prevV) + ' H' + x(p.t) + ' V' + y(p.cum), class: 'vz-line', stroke: color(p.lane) }));
      prevT = p.t; prevV = p.cum;
    });
    if (M.pts.length) g.appendChild(svg('path', { d: 'M' + x(prevT) + ',' + y(prevV) + ' H' + x(M.span), class: 'vz-line', stroke: color(M.pts[M.pts.length - 1].lane) }));
    root.appendChild(g);
    if (!opts.mini && M.pts.length) {
      var last = M.pts[M.pts.length - 1];
      root.appendChild(svg('circle', { cx: x(last.t), cy: y(last.cum), r: 4.5, class: 'vz-end', fill: color(last.lane) }));
    }
    return root;
  }

  /* ---------- Timeline: a lane per exercise ---------- */
  function lanes(M, readout) {
    var W = 360, LANE = 46, TOP = 6, L = 8, R = 8;
    var H = TOP + LANE * M.order.length + 22;
    var x = function (t) { return L + (W - L - R) * Math.min(1, t / M.span); };
    var maxWork = Math.max.apply(null, M.pts.map(function (p) { return p.work; }).concat([1]));
    var root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'vz-lanes', role: 'group', 'aria-label': 'When each set was done, by exercise' });
    M.order.forEach(function (it, i) {
      var cy = TOP + LANE * i + 30;
      var mine = M.perItem[it.id] || [];
      root.appendChild(text(L, cy - 14, it.name, 'vz-lane'));
      root.appendChild(svg('line', { x1: L, x2: W - R, y1: cy, y2: cy, class: 'vz-track' }));
      if (mine.length > 1) root.appendChild(svg('line', { x1: x(mine[0].t), x2: x(mine[mine.length - 1].t), y1: cy, y2: cy, class: 'vz-span', stroke: color(i) }));
      mine.forEach(function (p) {
        var r = 4 + 6 * Math.sqrt(p.work / maxWork);
        var label = describe(p, M);
        var dot = svg('circle', { cx: x(p.t), cy: cy, r: r, fill: color(i), class: 'vz-dot' + (p.set.rir === 0 ? ' max' : ''), style: '--d:' + (p.n * 40) + 'ms' });
        // A bigger, invisible target for fingers.
        var hit = svg('circle', { cx: x(p.t), cy: cy, r: Math.max(r + 6, 14), class: 'vz-hit', tabindex: 0, role: 'button', 'aria-label': label });
        function show() {
          readout.textContent = label;
          root.querySelectorAll('.vz-dot.on').forEach(function (d) { d.classList.remove('on'); });
          dot.classList.add('on');
        }
        hit.addEventListener('click', show);
        hit.addEventListener('mouseenter', show);
        hit.addEventListener('focus', show);
        root.appendChild(dot);
        root.appendChild(hit);
      });
    });
    var step = M.span > 3600 ? 15 : M.span > 1800 ? 10 : 5;
    for (var m = 0; m * 60 <= M.span; m += step) root.appendChild(text(x(m * 60), H - 6, m + ' min', 'vz-axis', m === 0 ? 'start' : 'middle'));
    return root;
  }

  /* ---------- Set by set, with last time ---------- */
  function setBars(M, last, readout) {
    var u = units();
    return h('div.vz-sets', M.order.map(function (it, i) {
      var mine = M.perItem[it.id] || [];
      var byWeight = mine.some(function (p) { return p.set.weight; });
      var val = function (p) { return byWeight ? (p.set.weight || 0) : (p.set.duration_s || p.set.reps || 0); };
      var max = Math.max.apply(null, mine.map(val).concat([1]));
      var top = mine.reduce(function (b, p) { var e = KD.program.e1rm(p.set.weight, p.set.reps, p.set.rir); return e > b ? e : b; }, 0);
      var prev = last[it.exercise_key];
      var chg = top && prev ? (top - prev) / prev : null;
      return h('div.vz-ex', { style: { '--c': color(i) } },
        h('div.vz-exhead', h('span.vz-swatch'), h('span.vz-exname', it.name),
          chg != null ? h('span.vz-chg' + (chg > 0.005 ? '.up' : chg < -0.005 ? '.down' : ''), { title: 'Top set vs last time (estimated max)' },
            (chg > 0.005 ? '+' : chg < -0.005 ? '' : '±') + Math.round(chg * 100) + '% vs last time') : prev === undefined && top ? h('span.vz-chg.new', 'First time') : null),
        h('div.vz-bars', mine.map(function (p, k) {
          var v = val(p);
          var rating = p.set.rir == null ? null : KD.config.training.ratings.filter(function (r) { return r.rir === p.set.rir; })[0];
          var lab = p.set.duration_s ? p.set.duration_s + 's' : byWeight ? KD.units.toDisplay(p.set.weight || 0, u) + '×' + (p.set.reps || 0) : (p.set.reps || 0) + '';
          return h('button.vz-bar', { type: 'button', 'aria-label': describe(p, M), style: { '--h': Math.max(8, Math.round(100 * v / max)) + '%', '--d': (k * 60) + 'ms' },
            onclick: function () { readout.textContent = describe(p, M); } },
            h('span.vz-val', lab),
            h('span.vz-fill'),
            h('span.vz-rate', rating ? rating.label : ' '));
        })));
    }));
  }

  /* Rests: the gaps between sets, for the facts strip. */
  function rests(M) {
    var out = [];
    for (var i = 1; i < M.pts.length; i++) out.push(M.pts[i].t - M.pts[i - 1].t);
    return out;
  }

  function lastTimes(s, all) {
    // Best estimated max per exercise from the most recent earlier session that had it.
    var before = {};
    var bySession = {};
    all.forEach(function (x) { if (x.session_id !== s.id && x.done_at < s.started_at && x.weight && x.reps) (bySession[x.session_id] = bySession[x.session_id] || []).push(x); });
    var ids = Object.keys(bySession).sort(function (a, b) { return bySession[a][0].done_at < bySession[b][0].done_at ? 1 : -1; });
    ids.forEach(function (id) {
      var best = {};
      bySession[id].forEach(function (x) { best[x.exercise_key] = Math.max(best[x.exercise_key] || 0, KD.program.e1rm(x.weight, x.reps, x.rir)); });
      Object.keys(best).forEach(function (k) { if (before[k] == null) before[k] = best[k]; });
    });
    // Exercises never logged before are marked by leaving them out (undefined).
    return before;
  }

  KD.viz = {
    model: model,
    /* The small flow curve for cards. */
    preview: function (s, sets) {
      var M = model(s, sets);
      var el = flow(M, { mini: true });
      return h('div.vz-preview.viz-root', el);
    }
  };

  KD.views.viz = {
    render: function (main, route) {
      return Promise.all([KD.library.load(), KD.db.get('sessions', route.arg), KD.workout.sets(route.arg), KD.db.all('session_sets')]).then(function (r) {
        var s = r[1], sets = r[2];
        main.appendChild(h('header.page', h('a.back', { href: '#dashboard' }, 'Dashboard'),
          h('div.label', 'Your workout, visualized'),
          h('h1#viz-title', s ? s.name : 'Workout not found'),
          s ? h('p.sub', U.date(s.started_at) + ', ' + U.time(s.started_at) + (s.ended_at ? ' to ' + U.time(s.ended_at) : '')) : null));
        if (!s || !sets.length) {
          main.appendChild(h('div.empty', h('p', s ? 'No sets were logged in this workout, so there is nothing to draw.' : 'That workout is not on this device.'),
            h('a.btn', { href: '#dashboard' }, 'Back to the Dashboard')));
          return;
        }
        var M = model(s, sets);
        var u = units();
        var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        var box = h('div.viz-root#viz' + (reduced ? '.still' : ''));
        var readout = h('div.vz-readout', { 'aria-live': 'polite' }, 'Tap any set for its details.');

        var rs = rests(M);
        var avgRest = rs.length ? rs.reduce(function (a, b) { return a + b; }, 0) / rs.length : 0;
        var heavy = M.pts.reduce(function (b, p) { return (p.set.weight || 0) > ((b && b.set.weight) || 0) ? p : b; }, null);
        box.appendChild(h('section.vz-facts',
          h('div', h('div.v', U.clock(Math.round(s.active_seconds || M.span))), h('div.k', 'active time')),
          h('div', h('div.v', String(M.pts.length)), h('div.k', 'sets')),
          h('div', h('div.v', M.byReps ? M.total + '' : KD.units.formatVolume(M.total, u)), h('div.k', M.byReps ? 'reps' : 'volume')),
          h('div', h('div.v', rs.length ? U.clock(Math.round(avgRest)) : '-'), h('div.k', 'between sets'))));

        box.appendChild(h('section.card.vz-card#viz-flow',
          h('h3.first', 'Session flow'),
          h('p.small', (M.byReps ? 'Reps' : 'Volume (weight x reps)') + ' adding up through the workout. Flat stretches are rests; each color is an exercise.'),
          flow(M),
          h('div.vz-legend', M.order.map(function (it, i) { return h('span.vz-key', { style: { '--c': color(i) } }, h('i'), it.name); }))));

        box.appendChild(h('section.card.vz-card#viz-lanes',
          h('h3.first', 'Timeline'),
          h('p.small', 'Every set, placed when you did it. Bigger dots did more work.'),
          lanes(M, readout),
          readout));

        box.appendChild(h('section.card.vz-card#viz-sets',
          h('h3.first', 'Set by set'),
          h('p.small', 'How the weight moved within each exercise, with how each set felt.'),
          setBars(M, lastTimes(s, r[3]), readout)));

        var hl = [];
        if (heavy && heavy.set.weight) hl.push('Heaviest set: ' + M.order[heavy.lane].name + ', ' + KD.units.format(heavy.set.weight, u) + ' x ' + heavy.set.reps + '.');
        if (rs.length) {
          var longest = Math.max.apply(null, rs);
          hl.push('Longest break: ' + U.clock(Math.round(longest)) + '.');
        }
        var fastest = M.order.map(function (it) {
          var mine = M.perItem[it.id] || [];
          return { it: it, sec: mine.length > 1 ? (mine[mine.length - 1].t - mine[0].t) / (mine.length - 1) : null };
        }).filter(function (x) { return x.sec; }).sort(function (a, b) { return a.sec - b.sec; })[0];
        if (fastest) hl.push('Quickest pace: ' + fastest.it.name + ', a set every ' + U.clock(Math.round(fastest.sec)) + '.');
        if (hl.length) box.appendChild(h('section.card.vz-card#viz-notes', h('h3.first', 'Worth knowing'), h('ul.vz-notes', hl.map(function (t) { return h('li', t); }))));

        box.appendChild(h('section.actions', h('a.btn.wide', { href: KD.nav.href('history', s.id) }, 'See the workout details')));
        main.appendChild(box);
      });
    }
  };
})();
