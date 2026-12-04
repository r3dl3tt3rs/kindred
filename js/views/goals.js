/* Goals: set your own, see how far along you are, celebrate a hit.
 *   #goals                    every goal: open, hit, missed (under Profile)
 *   #goal/new[?kind=...]      pick a kind, then set the target
 *   #goal/<id>                one goal: progress, weigh-ins, sharing
 *   #goal/<id>?edit=1         change the target, date or sharing
 *   #goal/<id>?reset=1        a missed goal: a new date, and the target kept or changed
 *   #goal/<id>?hit=1          the same, with the celebration played
 * Kindred never suggests a target. Your current numbers show for context.
 * KD.goalsUI holds the pieces Profile, Dashboard and the workout summary use. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var NS = 'http://www.w3.org/2000/svg';

  function units() { return KD.prefs.get('units'); }
  function svg(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  function day(key) { return U.date(KD.schedule.parse(key).toISOString()); }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(n) ? null : n; }

  /* A progress ring. Full with a check mark once hit. */
  function ring(pct, done, cls) {
    var R = 22, C = 2 * Math.PI * R;
    var s = svg('svg', { viewBox: '0 0 56 56', class: 'gring' + (cls ? ' ' + cls : '') + (done ? ' done' : ''), 'aria-hidden': 'true' });
    s.appendChild(svg('circle', { cx: 28, cy: 28, r: R, class: 'gr-track' }));
    var arc = svg('circle', { cx: 28, cy: 28, r: R, class: 'gr-fill', transform: 'rotate(-90 28 28)',
      'stroke-dasharray': C.toFixed(2), 'stroke-dashoffset': (C * (1 - (done ? 1 : pct))).toFixed(2) });
    s.appendChild(arc);
    var t = svg('text', { x: 28, y: 28, class: 'gr-text', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = done ? '✓' : Math.round(pct * 100) + '%';
    s.appendChild(t);
    return s;
  }

  /* What to show for a goal now: live numbers, but a hit stays a hit. */
  function view(g, ctx) {
    var ev = KD.goalRules.evaluate(g, ctx);
    var hit = g.status === 'achieved';
    return { pct: hit ? 1 : ev.pct, done: hit, line: ev.line, share: hit && g.public && g.public.line ? g.public.line : ev.share };
  }

  function meta(g, now) {
    if (g.status === 'achieved') return 'Hit ' + U.date(g.achieved_at);
    if (g.status === 'missed') return 'Date passed ' + day(g.due_on);
    if (g.status === 'ended') return 'Closed' + (g.due_on ? ', was due ' + day(g.due_on) : '');
    if (!g.due_on) return 'No end date';
    var left = KD.goalRules.daysLeft(g, now);
    return 'By ' + day(g.due_on) + (left === 0 ? ', today' : ', ' + left + ' day' + (left === 1 ? '' : 's') + ' left');
  }

  function shareBadge(g) {
    return g.visibility === 'private' ? h('span.badge.gpriv', 'Private') : h('span.badge.best.gshared', 'Shared');
  }

  function card(g, ctx) {
    var v = view(g, ctx);
    return h('a.card.tap.goalcard', { href: KD.nav.href('goal', g.id), dataset: { goal: g.id, status: g.status } },
      ring(v.pct, v.done),
      h('div.grow', h('div.title', g.title), h('div.sub', v.line), h('div.small.muted', meta(g, ctx.now))),
      shareBadge(g));
  }

  /* The post friends will see, drawn here as a preview. */
  function friendPreview(g, v) {
    var prof = KD.cloud.isMember && KD.cloud.isMember() ? KD.cloud.state.profile : null;
    var hit = g.status === 'achieved', missed = g.status === 'missed' || g.status === 'ended';
    return h('div.card.goalpost' + (hit ? '.hit' : '') + '#goal-preview',
      h('div.row', KD.avatar(prof), h('div.grow', h('div.sc-name', (prof && prof.display_name) || 'You'),
        h('div.sub', hit ? 'hit a goal' : missed ? 'missed a goal' : 'is working toward a goal'))),
      h('div.gp-title', g.title),
      h('div.gbar', h('span', { style: { width: Math.round(v.pct * 100) + '%' } })),
      h('div.small', v.share),
      hit ? h('div.gp-cheer', h('span.gp-heart', { 'aria-hidden': 'true' }, '♥'), h('span', 'Friends cheer this with a double tap on the timeline.')) : null);
  }

  /* Celebration card for the workout summary. */
  function hitCard(g) {
    return h('a.card.tap.goalhit', { href: KD.nav.href('goal', g.id, { hit: 1 }), dataset: { goal: g.id } },
      h('div.gh-burst', { 'aria-hidden': 'true' }, ring(1, true, 'big')),
      h('div.grow', h('div.label', 'Goal hit'), h('div.title', g.title),
        h('div.sub', KD.voice.pick('win', g.id) + '. ' + (g.visibility === 'private' ? 'Private: only you see it.' : 'Applause incoming.'))),
      h('span.chev', '›'));
  }

  /* Dashboard strip: open goals at a glance, and a way to set one. */
  function strip(goals, ctx) {
    var open = goals.filter(function (g) { return g.status === 'active'; });
    return h('div.vizpick.goalstrip#goal-strip', { dataset: { noswipe: '1' } },
      open.map(function (g) {
        var v = view(g, ctx);
        return h('a.vizchip.goalchip', { href: KD.nav.href('goal', g.id), dataset: { goal: g.id } },
          ring(v.pct, v.done, 'small'), h('span.vc-name', g.title));
      }),
      h('a.vizchip.goalchip.add#strip-new-goal', { href: '#goal/new' }, h('span.gc-plus', '+'), h('span.vc-name', open.length ? 'New goal' : 'Set a goal')));
  }

  /* Confetti for a hit, played once. CSS does the motion. */
  function confetti() {
    var box = h('div.confetti', { 'aria-hidden': 'true' });
    for (var i = 0; i < 28; i++) {
      box.appendChild(h('i', { style: { left: (3 + (i * 37) % 94) + '%', '--d': ((i * 53) % 600) + 'ms', '--r': ((i * 47) % 360) + 'deg', '--c': 'var(--v' + (1 + i % 8) + ', var(--accent))' } }));
    }
    return box;
  }

  KD.goalsUI = { ring: ring, card: card, strip: strip, hitCard: hitCard, view: view,
    missedCard: function (g, v) { return missedCard(g, v, true); }, weighSheet: function (last, then) { weighSheet(last, then); } };

  /* ---------- the list ---------- */
  KD.views.goals = {
    render: function (main) {
      return KD.goals.refresh().then(function () { return Promise.all([KD.goals.list(), KD.goals.context()]); }).then(function (r) {
        var goals = r[0], ctx = r[1];
        main.appendChild(h('header.page', h('a.back', { href: '#me' }, 'Profile'), h('h1', 'Goals'),
          h('p.sub', 'Set your own targets. Your tribe holds you to them: a shared goal posts when you set it, change it, hit it or miss it.')));
        main.appendChild(h('a.btn.primary.wide#new-goal', { href: '#goal/new' }, 'Set a goal'));
        if (!goals.length) {
          main.appendChild(h('div.empty#goals-empty', h('p', 'No goals yet. A lift, a habit or a body weight: pick a number that means something to you.')));
          return;
        }
        [['missed', 'Date passed'], ['active', 'Working on'], ['achieved', 'Hit'], ['ended', 'Closed']].forEach(function (sec) {
          var list = goals.filter(function (g) { return g.status === sec[0]; });
          if (!list.length) return;
          main.appendChild(h('section.goals#goals-' + sec[0], h('h3', sec[1]), list.map(function (g) { return card(g, ctx); })));
        });
      });
    }
  };

  /* ---------- the editor ---------- */
  var KINDS = [
    { id: 'lift', label: 'Lift', sub: 'A weight for some reps on one exercise, or reps on a bodyweight move.' },
    { id: 'consistency', label: 'Consistency', sub: 'Workouts every week for some weeks, or a total by a date.' },
    { id: 'body', label: 'Body weight', sub: 'Lose or gain to a number you choose. Friends only ever see the change.' }
  ];

  function pickKind(main) {
    main.appendChild(h('header.page', h('a.back', { href: '#goals' }, 'Goals'), h('h1', 'New goal'), h('p.sub', 'What kind of goal?')));
    main.appendChild(h('section#goal-kinds', KINDS.map(function (k) {
      return h('a.card.tap', { href: KD.nav.href('goal', 'new', { kind: k.id }), dataset: { kind: k.id } },
        h('div.row', h('div.grow', h('div.title', k.label), h('div.sub', k.sub)), h('span.chev', '›')));
    })));
  }

  function field(label, input, note) { return h('label', label, input, note || null); }
  function numInput(name, value, mode) {
    return h('input.text', { type: 'text', inputMode: mode || 'decimal', name: name, value: value == null ? '' : value, autocomplete: 'off' });
  }
  function seg(name, options, value, onpick) {
    var box = h('div.seg#' + name, { role: 'group' });
    function draw() {
      box.textContent = '';
      options.forEach(function (o) {
        box.appendChild(h('button' + (o[0] === value ? '.on' : ''), { type: 'button', dataset: { value: o[0] },
          onclick: function () { value = o[0]; draw(); onpick(value); } }, o[1]));
      });
    }
    draw();
    return box;
  }

  /* Lift picker: your lifts and the core lifts, or search the library. */
  function exercisePicker(sets, chosen, onpick) {
    var box = h('div.expick#goal-exercise');
    var count = {};
    sets.forEach(function (x) { if (x.reps && KD.library.get(x.exercise_key)) count[x.exercise_key] = (count[x.exercise_key] || 0) + 1; });
    var mine = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).slice(0, 8);
    KD.config.coreLifts.forEach(function (c) {
      var key = 'free-exercise-db:' + c.keys[0];
      if (KD.library.get(key) && mine.indexOf(key) < 0 && !mine.some(function (k) { return KD.library.coreOf(k) === c; })) mine.push(key);
    });
    var results = h('div.chips.expick-list');
    var q = h('input.search', { type: 'search', name: 'goal-search', placeholder: 'Search exercises', autocomplete: 'off',
      oninput: function () { draw(); } });
    function chip(key) {
      var ex = KD.library.get(key);
      return h('button.chip' + (key === chosen ? '.on' : ''), { type: 'button', dataset: { key: key },
        onclick: function () { chosen = key; draw(); onpick(ex); } }, ex.name);
    }
    function draw() {
      results.textContent = '';
      var term = q.value.trim();
      var keys = term ? KD.library.search({ q: term }).filter(function (e) { return !KD.library.isTimed(e); }).slice(0, 10).map(function (e) { return e.key; }) : mine;
      if (chosen && keys.indexOf(chosen) < 0) keys = [chosen].concat(keys);
      keys.forEach(function (k) { results.appendChild(chip(k)); });
      if (!keys.length) results.appendChild(h('p.small', 'Nothing matches.'));
    }
    draw();
    box.appendChild(q);
    box.appendChild(results);
    return box;
  }

  function editor(main, kind, g, reset) {
    var u = units();
    var editing = !!g;
    reset = !!(g && reset);
    var t = g ? g.target : {};
    return Promise.all([KD.library.load(), KD.db.all('session_sets'), KD.workout.history(), KD.goals.currentWeight()]).then(function (r) {
      var sets = r[1], sessions = r[2], weightNow = r[3];
      var d = {
        exercise_key: t.exercise_key || null, exercise_name: t.exercise_name || null,
        repsOnly: t.exercise_key ? t.weight_kg == null : false,
        reps: t.reps || null, weight: t.weight_kg != null ? KD.units.toDisplay(t.weight_kg, u) : null,
        mode: t.mode || 'weekly', per_week: t.per_week || null, weeks: t.weeks || null, workouts: t.workouts || null,
        direction: t.direction || 'lose',
        start: t.start_kg != null ? KD.units.toDisplay(t.start_kg, u) : weightNow ? KD.units.toDisplay(weightNow, u) : null,
        target: kind === 'body' && t.weight_kg != null ? KD.units.toDisplay(t.weight_kg, u) : null,
        due_on: g && !reset ? g.due_on : null,
        share: g ? g.visibility !== 'private' : KD.config.goalSetting.visibility === 'members'
      };
      var label = KINDS.filter(function (k) { return k.id === kind; })[0];
      var shared = editing && g.visibility !== 'private';
      main.appendChild(h('header.page', h('a.back', { href: editing ? KD.nav.href('goal', g.id) : '#goal/new' }, editing ? g.title : 'New goal'),
        h('h1', reset ? 'Reset goal' : editing ? 'Change goal' : label.label + ' goal'),
        h('p.sub', reset ? 'Pick a new date. Keep your target or change it.' + (shared ? ' Your tribe sees the reset on the timeline.' : '')
          : editing && g.status === 'achieved' ? 'A new target starts this goal over.'
          : shared ? 'Friends see a new target or date on the timeline.' : label.sub)));

      var form = h('section.form.goalform#goal-form', { dataset: { kind: kind } });
      var body = h('div');
      var error = h('p.error#goal-error', { role: 'alert' });
      form.appendChild(body);

      // Your numbers, for context only.
      function liftContext() {
        if (!d.exercise_key) return h('p.small.gctx#goal-context', 'Pick an exercise.');
        var mine = sets.filter(function (x) { return x.exercise_key === d.exercise_key && x.reps; });
        if (!mine.length) return h('p.small.gctx#goal-context', 'You have not logged this one yet.');
        if (d.repsOnly) return h('p.small.gctx#goal-context', 'Your best: ' + KD.goalRules.best(mine, d.exercise_key, 0, true) + ' reps in a set.');
        var top = mine.filter(function (x) { return x.weight; }).sort(function (a, b) { return b.weight - a.weight || b.reps - a.reps; })[0];
        return h('p.small.gctx#goal-context', top ? 'Your heaviest set: ' + KD.units.format(top.weight, u) + ' x ' + top.reps + '.' : 'No weighted sets logged yet.');
      }

      function draw() {
        body.textContent = '';
        if (kind === 'lift') {
          var ctxBox = h('div', liftContext());
          body.appendChild(h('div.label', 'Exercise'));
          body.appendChild(exercisePicker(sets, d.exercise_key, function (ex) {
            var changed = d.exercise_key !== ex.key;
            d.exercise_key = ex.key; d.exercise_name = ex.name;
            if (changed && !editing) d.repsOnly = KD.library.isBodyweight(ex);
            draw();
          }));
          body.appendChild(ctxBox);
          body.appendChild(h('label.check', h('input', { type: 'checkbox', name: 'goal-reps-only', checked: d.repsOnly,
            onchange: function (e) { d.repsOnly = e.target.checked; draw(); } }), ' Reps only, no weight'));
          body.appendChild(h('div.grid2',
            d.repsOnly ? null : field('Weight (' + KD.units.label(u) + ')', numInput('goal-weight', d.weight)),
            field(d.repsOnly ? 'Reps in one set' : 'Reps', numInput('goal-reps', d.reps, 'numeric'))));
        } else if (kind === 'consistency') {
          var done = sessions.filter(function (s) { return Date.parse(s.started_at) >= Date.now() - 56 * 86400000; }).length;
          body.appendChild(seg('goal-mode', [['weekly', 'Every week'], ['total', 'A total']], d.mode, function (v) { d.mode = v; draw(); }));
          if (d.mode === 'weekly') {
            body.appendChild(h('div.grid2',
              field('Workouts a week', numInput('goal-per-week', d.per_week, 'numeric')),
              field('Weeks in a row', numInput('goal-weeks', d.weeks, 'numeric'))));
            body.appendChild(h('p.small', 'A week runs Monday to Sunday. A week short starts the count again; the week you set the goal never does.'));
          } else {
            body.appendChild(field('Workouts', numInput('goal-workouts', d.workouts, 'numeric')));
            body.appendChild(h('p.small', 'Counts finished workouts from today' + (d.due_on ? ' to the date below.' : '. Add a date to give it an end.')));
          }
          body.appendChild(h('p.small.gctx#goal-context', 'Last 8 weeks: ' + done + ' workout' + (done === 1 ? '' : 's') + '.'));
        } else {
          body.appendChild(seg('goal-direction', [['lose', 'Lose'], ['gain', 'Gain']], d.direction, function (v) { d.direction = v; }));
          body.appendChild(h('div.grid2',
            field('Weight now (' + KD.units.label(u) + ')', numInput('goal-start', d.start)),
            field('Goal weight (' + KD.units.label(u) + ')', numInput('goal-target', d.target))));
          body.appendChild(h('p.small', 'Private: your weight is never shown to anyone. A shared goal shows friends only the change, like "Lost 4 of 10 lb".'));
        }
        body.appendChild(field(reset ? 'New date' : 'By (optional)', h('input.text', { type: 'date', name: 'goal-due', value: d.due_on || '', min: editing && !reset ? null : KD.schedule.key(new Date()) })));
        body.appendChild(h('div.switches', h('label.switchrow',
          h('span.sw-text', h('span.sw-title', 'Share with members'),
            h('span.sw-sub', 'Friends see the goal and how far along you are, and can cheer when you hit it.')),
          h('input.switch', { type: 'checkbox', name: 'goal-share', checked: d.share, onchange: function (e) { d.share = e.target.checked; } }))));
      }

      // Inputs are read when saving, so typing never redraws the form.
      function read() {
        var val = function (n) { var el = form.querySelector('[name="' + n + '"]'); return el ? el.value : null; };
        ['weight', 'reps', 'per_week', 'weeks', 'workouts', 'start', 'target'].forEach(function (k) {
          var v = val('goal-' + k.replace('_', '-'));
          if (v != null) d[k] = num(v);
        });
        d.due_on = val('goal-due') || null;
      }
      function whole(n, lo, hi) { return n != null && n === Math.round(n) && n >= lo && n <= hi; }

      function build() {
        if (kind === 'lift') {
          if (!d.exercise_key) return 'Pick an exercise.';
          if (!whole(d.reps, 1, 200)) return 'Enter the reps as a whole number.';
          if (!d.repsOnly && !(d.weight > 0)) return 'Enter the weight.';
          return { exercise_key: d.exercise_key, exercise_name: d.exercise_name, reps: d.reps,
            weight_kg: d.repsOnly ? null : KD.units.fromDisplay(d.weight, u) };
        }
        if (kind === 'consistency') {
          if (d.mode === 'weekly') {
            if (!whole(d.per_week, 1, 7)) return 'Workouts a week: a whole number from 1 to 7.';
            if (!whole(d.weeks, 1, 104)) return 'Weeks in a row: a whole number from 1 to 104.';
            return { mode: 'weekly', per_week: d.per_week, weeks: d.weeks };
          }
          if (!whole(d.workouts, 1, 1000)) return 'Enter how many workouts.';
          return { mode: 'total', workouts: d.workouts };
        }
        if (!(d.start > 0) || !(d.target > 0)) return 'Enter your weight now and your goal weight.';
        var s = KD.units.fromDisplay(d.start, u), tg = KD.units.fromDisplay(d.target, u);
        if (s < 20 || s > 400 || tg < 20 || tg > 400) return 'Check the weights.';
        if (d.direction === 'lose' ? tg >= s : tg <= s) return d.direction === 'lose' ? 'The goal weight is not below your weight now.' : 'The goal weight is not above your weight now.';
        return { direction: d.direction, start_kg: s, weight_kg: tg };
      }

      draw();
      form.appendChild(error);
      form.appendChild(h('button.btn.primary.big.wide#save-goal', { type: 'button', onclick: function (e) {
        read();
        error.textContent = '';
        var target = build();
        if (typeof target === 'string') { error.textContent = target; return; }
        if (reset && !d.due_on) { error.textContent = 'Pick a new date.'; return; }
        if (d.due_on && (!editing || reset) && d.due_on < KD.schedule.key(new Date())) { error.textContent = 'The date has already passed.'; return; }
        e.currentTarget.disabled = true;
        var vis = d.share ? 'members' : 'private';
        var same = editing && JSON.stringify(Object.assign({}, g.target, target)) === JSON.stringify(g.target);
        var changes = Object.assign({ due_on: d.due_on, visibility: vis }, same ? {} : { target: target });
        var done = reset ? KD.goals.reset(g, changes)
          : editing ? KD.goals.update(g, changes)
          : KD.goals.create(kind, target, { due_on: d.due_on, visibility: vis });
        done.then(function (saved) {
          KD.toast(reset ? 'Goal reset. Back at it.' : editing ? 'Goal saved' : 'Goal set');
          if (editing) KD.nav.back(); else KD.nav.go('goal', saved.id, null, true);
        });
      } }, reset ? 'Reset goal' : editing ? 'Save' : 'Set goal'));
      main.appendChild(form);
    });
  }

  /* A missed goal asks: reset it or close it out. Also used on Home. A
   * closed goal can start again. */
  function missedCard(g, v, compact) {
    var closed = g.status === 'ended';
    var shared = g.visibility !== 'private';
    var pct = Math.round(((v && v.pct) || 0) * 100);
    var said = closed ? 'You closed this one out.'
      : 'The date passed ' + day(g.due_on) + (pct ? ', with you ' + pct + '% of the way there.' : '.') + ' Reset it with a new date, or close it out.';
    return h('section.card.goalmissed#goal-missed' + (compact ? '-' + g.id : ''), { dataset: { goal: g.id } },
      compact ? h('div.label', 'Goal date passed') : null,
      compact ? h('div.title', g.title) : null,
      h('p.sub', said),
      shared && !closed ? h('p.small.muted', 'Shared: your tribe sees the miss on the timeline, and the comeback when you reset it.') : null,
      h('div.row.gm-actions',
        h('a.btn.primary.reset-goal', { href: KD.nav.href('goal', g.id, { reset: 1 }) }, closed ? 'Start it again' : 'Reset goal'),
        closed ? null : h('button.btn.close-goal', { type: 'button', onclick: function () {
          KD.confirm('Close out this goal? It stays in your goals under Closed.', 'Close goal', function () {
            KD.goals.close(g).then(function () { KD.toast('Goal closed'); KD.nav.refresh(); });
          });
        } }, 'Close it out')));
  }

  /* ---------- one goal ---------- */
  function weighSheet(last, then) {
    var u = units();
    var input = numInput('weigh-in', last != null ? KD.units.toDisplay(last, u) : null);
    KD.sheet({ title: 'Log body weight', sub: 'Private to you. It also updates the body weight in your setup answers.',
      body: field('Weight (' + KD.units.label(u) + ')', input),
      actions: [{ id: 'save-weigh-in', label: 'Save', fn: function () {
        var v = num(input.value);
        var kg = KD.units.fromDisplay(v, u);
        if (!(kg >= 20 && kg <= 400)) { KD.toast('Check the weight'); return; }
        KD.goals.weighIn(kg).then(then);
      } }] });
    setTimeout(function () { input.focus(); }, 300);
  }

  function detail(main, id, party) {
    return KD.goals.refresh().then(function () {
      return Promise.all([KD.goals.get(id), KD.goals.context(), KD.goals.weighIns()]);
    }).then(function (r) {
      var g = r[0], ctx = r[1], ins = r[2];
      if (!g) {
        main.appendChild(h('div.empty', h('p', 'That goal is not on this device.'), h('a.btn', { href: '#goals' }, 'Goals')));
        return;
      }
      var v = view(g, ctx);
      var hit = g.status === 'achieved';
      main.appendChild(h('header.page', h('a.back', { href: '#goals' }, 'Goals'), h('h1#goal-title', g.title)));
      var hero = h('section.card.goalhero' + (hit ? '.hit' : '') + (hit && party ? '.party' : '') + '#goal-hero',
        hit && party ? confetti() : null,
        ring(v.pct, v.done, 'big'),
        hit ? h('div.label.gh-label', 'Goal hit') : null,
        h('div.gh-line#goal-line', hit ? KD.voice.win(g.id, v.line, g.visibility !== 'private').trim() : v.line),
        h('div.small.muted#goal-meta', meta(g, ctx.now)));
      main.appendChild(hero);
      if (hit && party) KD.haptic('success');
      if (g.status === 'missed' || g.status === 'ended') main.appendChild(missedCard(g, v));

      if (g.kind === 'body') {
        var since = ins.filter(function (w) { return Date.parse(w.measured_at) >= KD.schedule.parse(g.starts_on).getTime(); });
        main.appendChild(h('section#weigh-ins', h('div.row', h('h3', 'Weigh-ins'),
          hit ? null : h('button.btn.small#log-weight', { type: 'button', onclick: function () { weighSheet(ins[0] && ins[0].weight_kg, KD.nav.refresh); } }, 'Log weight')),
          since.length ? h('div.list.plainlist', since.slice(0, 12).map(function (w) {
            return h('div.item', { dataset: { id: w.id } }, h('span.grow', U.date(w.measured_at)), h('strong', KD.units.format(w.weight_kg, units())),
              h('button.link.danger', { type: 'button', 'aria-label': 'Delete weigh-in', onclick: function () {
                KD.confirm('Delete this weigh-in?', 'Delete', function () { KD.goals.removeWeighIn(w.id).then(KD.nav.refresh); });
              } }, 'Delete'));
          })) : h('p.small', 'No weigh-ins yet.'),
          h('p.hint', 'Your weight stays private. Friends only see the change.')));
      }

      // Sharing: the switch and what friends will see.
      var shared = g.visibility !== 'private';
      main.appendChild(h('section#goal-sharing', h('h3', 'Sharing'),
        h('div.switches', h('label.switchrow',
          h('span.sw-text', h('span.sw-title', 'Share with members'),
            h('span.sw-sub', shared ? 'Friends see this goal and how far along you are.' : 'Only you see this goal.')),
          h('input.switch', { type: 'checkbox', name: 'goal-share', checked: shared, onchange: function (e) {
            KD.goals.setVisibility(g, e.target.checked ? 'members' : 'private').then(KD.nav.refresh);
          } }))),
        shared ? h('div', h('h4.sw-head', 'What friends will see'), friendPreview(g, v)) : null,
        h('p.hint', 'Friends are not on Kindred yet, so nothing is shown to anyone until they join. A private profile hides your goals too.')));

      main.appendChild(h('section.actions',
        g.status === 'missed' || g.status === 'ended' ? null : h('a.btn.wide#edit-goal', { href: KD.nav.href('goal', g.id, { edit: 1 }) }, 'Change goal'),
        h('button.btn.danger.wide#delete-goal', { type: 'button', onclick: function () {
          KD.confirm(shared ? 'Delete this goal and its timeline posts?' : 'Delete this goal?', 'Delete goal', function () {
            KD.goals.remove(g.id).then(function () { KD.toast('Goal deleted'); KD.nav.back(); });
          });
        } }, 'Delete goal')));
    });
  }

  KD.views.goal = {
    render: function (main, route) {
      if (route.arg === 'new') {
        var kind = route.query.kind;
        if (KD.goalRules.KINDS.indexOf(kind) < 0) return pickKind(main);
        return editor(main, kind, null);
      }
      if (route.query.edit || route.query.reset) {
        return KD.goals.get(route.arg).then(function (g) {
          if (!g) return detail(main, route.arg);
          return editor(main, g.kind, g, !!route.query.reset);
        });
      }
      return detail(main, route.arg, !!route.query.hit);
    }
  };
})();
