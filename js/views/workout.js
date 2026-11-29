/* Workout player: the heart of the app.
 *   #workout          the live player
 *   #workout/finish   summary, effort, notes, save
 * Both open as a sheet over the app (js/ui/player.js), which hands this view
 * its own container; a mini player stands in while the sheet is down.
 * One exercise at a time, big buttons, rest countdown after each set,
 * timer from timestamps so it survives the phone locking or a reload. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var ticker = null;
  var drafts = {};       // item id -> { reps, weight (display units), duration_s }
  var nudged = {};       // session id -> the skip reminder was shown
  var showSteps = false;
  var alerted = null;    // rest_until value we already beeped for

  function units() { return KD.prefs.get('units'); }

  function stepper(label, value, step, min, onchange, name) {
    var input = h('input.num', { type: 'text', inputMode: 'decimal', name: name, value: value == null ? '' : value,
      'aria-label': label, onchange: function () { onchange(parse(input.value)); } });
    function parse(v) { var n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; }
    function bump(d) {
      var n = (parse(input.value) || 0) + d;
      n = Math.max(min, Math.round(n * 100) / 100);
      input.value = n;
      onchange(n);
    }
    return h('div.stepper',
      h('div.label', label),
      h('div.controls',
        h('button.step', { type: 'button', 'aria-label': 'Less ' + label, onclick: function () { bump(-step); } }, '−'),
        input,
        h('button.step', { type: 'button', 'aria-label': 'More ' + label, onclick: function () { bump(step); } }, '+')));
  }

  function draftFor(item, ex, setsForItem, last) {
    if (drafts[item.id]) return drafts[item.id];
    var here = setsForItem[setsForItem.length - 1];
    // Program targets come first, until a set is logged this session.
    if (!here && (item.target_weight || item.reps_low)) {
      drafts[item.id] = {
        reps: item.reps,
        weight: item.target_weight ? KD.units.toDisplay(item.target_weight, units()) : (last && last.sets[0] && last.sets[0].weight ? KD.units.toDisplay(last.sets[0].weight, units()) : null),
        duration_s: item.duration_s
      };
      return drafts[item.id];
    }
    var prev = here || (last && last.sets[last.sets.length - 1]) || null;
    var d = {
      reps: prev && prev.reps != null ? prev.reps : item.reps,
      weight: prev && prev.weight != null ? KD.units.toDisplay(prev.weight, units()) : null,
      duration_s: prev && prev.duration_s != null ? prev.duration_s : item.duration_s
    };
    drafts[item.id] = d;
    return d;
  }

  function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } }

  function tick() {
    var s = KD.workout.current;
    if (!s) return stopTicker();
    var now = Date.now();
    var clock = document.getElementById('clock');
    if (clock) clock.textContent = U.clock(KD.timer.activeSeconds(s, now));
    var rest = KD.timer.restRemaining(s, now);
    var restEl = document.getElementById('rest-time');
    if (rest != null) {
      if (!restEl) return render();
      restEl.textContent = U.clock(Math.max(0, Math.ceil(rest)));
      if (rest <= 3.2 && rest > 0.2 && Math.abs(rest - Math.round(rest)) < 0.13 && !s.paused_at) KD.feedback.tick();
      if (rest <= 0 && alerted !== s.rest_until) {
        alerted = s.rest_until;
        KD.feedback.restDone();
        KD.workout.restSkip().then(render);
      }
    } else if (restEl) render();
  }

  var mainEl = null;
  var gen = 0;
  /* Build off screen, then swap in, so overlapping renders never double up. */
  function render() {
    if (!mainEl) return;
    var route = KD.nav.route();
    if (route.view !== 'workout') return;
    var my = ++gen, box = document.createDocumentFragment(), target = mainEl;
    return Promise.resolve((route.arg === 'finish' ? renderFinish : renderPlayer)(box)).then(function () {
      if (my !== gen || target !== mainEl) return;
      target.textContent = '';
      target.appendChild(box);
      if (KD.overlay) KD.overlay.update();
    });
  }

  function noWorkout(main) {
    KD.feedback.keepAwake(false);
    // Back onto a workout that has finished: just go home.
    if (KD.overlay && KD.overlay.isOpen()) { setTimeout(function () { KD.nav.go('today', null, null, true); }, 0); return; }
    main.appendChild(h('div.empty',
      h('h1', 'No workout in progress'),
      h('p.sub', 'Start one from Today, or pick an exercise in the library.'),
      h('a.btn.primary', { href: '#today' }, 'Go to Today')));
  }

  function renderPlayer(main) {
    var s = KD.workout.current;
    if (!s) return noWorkout(main);
    KD.feedback.keepAwake(true);
    return KD.workout.sets().then(function (sets) {
      var now = Date.now();
      var paused = KD.timer.isPaused(s);

      // Header: name, clock, pause.
      main.appendChild(h('header.player',
        h('div.pname', s.name),
        h('div#clock.clock' + (paused ? '.paused' : ''), U.clock(KD.timer.activeSeconds(s, now))),
        h('button.btn' + (paused ? '.primary' : '') + '#pause', {
          onclick: function () { KD.feedback.unlock(); (paused ? KD.workout.resume() : KD.workout.pause()).then(render); }
        }, paused ? 'Resume' : 'Pause')));

      var ageH = (now - Date.parse(s.started_at)) / 3600000;
      if (ageH > KD.config.staleSessionHours) {
        main.appendChild(h('div.notice', 'This workout started ' + Math.floor(ageH) + ' hours ago. Finish or discard it when you are done.'));
      }

      // Rest countdown.
      var rest = KD.timer.restRemaining(s, now);
      if (rest != null) {
        main.appendChild(h('section.rest#rest',
          h('div.resttime', h('div.label', paused ? 'Rest (paused)' : 'Rest'),
            h('div#rest-time.big-time', U.clock(Math.max(0, Math.ceil(rest))))),
          h('div.restbtns',
            h('button.btn', { onclick: function () { KD.workout.restAdjust(-15).then(render); } }, '−15 s'),
            h('button.btn', { onclick: function () { KD.workout.restAdjust(15).then(render); } }, '+15 s'),
            h('button.btn.primary#skip-rest', { onclick: function () { KD.workout.restSkip().then(render); } }, 'Skip rest'))));
      }

      if (!s.items.length) {
        main.appendChild(h('div.empty',
          h('p', 'No exercises yet.'),
          h('a.btn.primary.big#add-first', { href: KD.nav.href('library', null, { pick: 1 }) }, 'Add an exercise')));
        main.appendChild(footer(sets));
        return;
      }

      var byItem = {};
      sets.forEach(function (r) { (byItem[r.item_id] = byItem[r.item_id] || []).push(r); });

      // Progress: one segment per exercise, filled by sets done.
      var totalSets = KD.planMath.totalSets(s.items), doneSets = 0;
      main.appendChild(h('div.progress', { 'aria-hidden': 'true' }, s.items.map(function (it) {
        var n = Math.min((byItem[it.id] || []).length, it.sets);
        doneSets += n;
        return h('div.seg' + (it === s.items[s.cursor] ? '.cur' : ''), { style: { flexGrow: String(it.sets || 1) } },
          h('div.fill', { style: { width: Math.round(100 * n / (it.sets || 1)) + '%' } }));
      })));
      main.appendChild(h('div.progresstext.sub', doneSets + ' of ' + totalSets + ' sets · exercise ' + (s.cursor + 1) + ' of ' + s.items.length));

      // Exercise strip.
      main.appendChild(h('nav.strip', s.items.map(function (it, i) {
        var n = (byItem[it.id] || []).length;
        return h('button.chip' + (i === s.cursor ? '.on' : '') + (n >= it.sets ? '.done' : ''), {
          onclick: function () { showSteps = false; KD.workout.patch({ cursor: i }).then(render); }
        }, h('span.cname', it.name), h('span.cnum', n + '/' + it.sets));
      })));

      var item = s.items[s.cursor] || s.items[0];
      var ex = KD.library.get(item.exercise_key);
      var mine = byItem[item.id] || [];
      return KD.workout.pastSets(item.exercise_key, s.id).then(function (past) {
        main.appendChild(exerciseCard(s, item, ex, mine, past[0]));
        main.appendChild(footer(sets));
      });
    });
  }

  function exerciseCard(s, item, ex, mine, last) {
    var u = units();
    var timed = item.duration_s != null && item.reps == null;
    var d = draftFor(item, ex, mine, last);
    var target = item.sets + ' x ' + (timed ? item.duration_s + ' s'
      : item.reps_low && item.reps_high ? item.reps_low + ' to ' + item.reps_high + ' reps' : item.reps + ' reps')
      + (item.target_weight ? ' @ ' + KD.units.format(item.target_weight, u) : '');
    var idx = s.items.indexOf(item);

    var card = h('section.card.exercise#current',
      h('div.row',
        h('button.nav' , { 'aria-label': 'Previous exercise', disabled: idx === 0,
          onclick: function () { showSteps = false; KD.workout.patch({ cursor: idx - 1 }).then(render); } }, '‹'),
        h('div.grow',
          h('h2', ex ? h('a', { href: KD.nav.href('library', item.exercise_key) }, item.name) : item.name),
          h('div.sub', 'Target ' + target + ' · rest ' + item.rest_s + ' s'),
          item.change ? KD.week.change(item) : null),
        h('button.nav', { 'aria-label': 'Next exercise', disabled: idx === s.items.length - 1,
          onclick: function () { showSteps = false; KD.workout.patch({ cursor: idx + 1 }).then(render); } }, '›')));

    // The demo up top: see the movement before the numbers. Tap for full screen.
    if (ex && ex.image_urls.length) {
      card.appendChild(h('div.flip.hero' + (ex.image_urls.length > 1 ? '.anim' : ''), { onclick: function () { KD.viewer(ex.image_urls, 0); } },
        ex.image_urls.slice(0, 2).map(function (src) { return h('img', { src: src, alt: '' }); })));
    }
    if (item.why) card.appendChild(h('div.why#why', item.why));
    if (last) card.appendChild(h('div.last', 'Last time (' + U.date(last.at) + '): ' + KD.stats.describeSets(last.sets, u)));

    // Logged sets.
    card.appendChild(h('ol.sets#sets', mine.map(function (r, i) {
      var what = r.duration_s ? r.duration_s + ' s' : (r.reps || 0) + ' reps' + (r.weight ? ' @ ' + KD.units.format(r.weight, u) : '');
      var rating = r.rir == null ? null : KD.config.training.ratings.filter(function (x) { return x.rir === r.rir; })[0];
      return KD.gestures.longPress(h('li', h('span.setno', 'Set ' + (i + 1)), h('span.what', what), rating ? h('span.rated', rating.label) : null,
        h('button.x', { 'aria-label': 'Delete set ' + (i + 1), onclick: function () { KD.workout.deleteSet(r.id).then(render); } }, '×')),
      function () {
        KD.sheet({ title: 'Set ' + (i + 1) + ': ' + what, sub: 'How did it feel?', actions: KD.config.training.ratings.map(function (rt) {
          return { id: rt.id, label: rt.label + (r.rir === rt.rir ? ' ✓' : ''), fn: function () { r.rir = rt.rir; KD.workout.updateSet(r).then(render); } };
        }).concat([{ id: 'delete', label: 'Delete set', danger: true, fn: function () { KD.workout.deleteSet(r.id).then(render); } }]) });
      });
    })));

    // How did the last set feel? Feeds the next targets (reps left in reserve).
    var lastSet = mine[mine.length - 1];
    if (lastSet && lastSet.rir == null && !timed) {
      card.appendChild(h('div.rate#rate',
        h('div.label', 'How did set ' + mine.length + ' feel?'),
        h('div.ratechips', KD.config.training.ratings.map(function (rt) {
          return h('button.chip', { type: 'button', dataset: { value: rt.id }, onclick: function () {
            lastSet.rir = rt.rir;
            KD.workout.updateSet(lastSet).then(render);
          } }, rt.label);
        }))));
    }

    // Inputs and Done set.
    var inputs = timed
      ? [stepper('Seconds', d.duration_s, 5, 0, function (v) { d.duration_s = v; }, 'duration')]
      : [stepper('Reps', d.reps, 1, 0, function (v) { d.reps = v; }, 'reps'),
         stepper('Weight (' + KD.units.label(u) + ')', d.weight, KD.prefs.get('weightStep')[u], 0, function (v) { d.weight = v; }, 'weight')];
    card.appendChild(h('div.inputs', inputs));
    card.appendChild(h('button.btn.primary.big.wide#done-set', {
      onclick: function (e) {
        // One tap, one set: a quick double tap never logs two.
        if (e.currentTarget.disabled) return;
        e.currentTarget.disabled = true;
        KD.feedback.unlock();
        KD.haptic('success');
        var vals = timed
          ? { duration_s: d.duration_s || 0 }
          : { reps: d.reps || 0, weight: KD.units.fromDisplay(d.weight, u) };
        KD.workout.logSet(item, vals, mine.length).then(function () {
          if (navigator.vibrate && KD.prefs.get('vibrate')) navigator.vibrate(30);
          render();
        });
      }
    }, 'Done set ' + (mine.length + 1)));

    card.appendChild(h('div.row.small-actions',
      h('button.link', { onclick: function () { item.sets += 1; KD.workout.patch({}).then(render); } }, 'Add a set'),
      mine.length < item.sets && idx < s.items.length - 1
        ? h('button.link#skip-exercise', { onclick: function () {
          showSteps = false;
          // A gentle nudge, once a workout: what is logged shapes next week.
          if (s.program_id && !nudged[s.id] && !mine.length) { nudged[s.id] = true; KD.toast('Skipped. Kindred builds next week from what you log, so this one keeps its target.'); }
          KD.workout.patch({ cursor: idx + 1 }).then(render);
        } }, 'Skip exercise')
        : null,
      h('button.link.danger', { onclick: function () { KD.workout.removeItem(item.id).then(render); } }, 'Remove')));

    if (ex && ex.instructions.length) {
      card.appendChild(h('button.link', { onclick: function () { showSteps = !showSteps; render(); } }, showSteps ? 'Hide steps' : 'How to do it'));
      if (showSteps) card.appendChild(h('ol.steps', ex.instructions.map(function (t) { return h('li', t); })));
    }
    // Flick the card sideways for the next or previous exercise.
    KD.gestures.swipe(card, {
      left: function () { if (idx < s.items.length - 1) { showSteps = false; KD.workout.patch({ cursor: idx + 1 }).then(render); } },
      right: function () { if (idx > 0) { showSteps = false; KD.workout.patch({ cursor: idx - 1 }).then(render); } }
    });
    return card;
  }

  function footer(sets) {
    return h('div.player-foot',
      h('a.btn.wide#add-exercise', { href: KD.nav.href('library', null, { pick: 1 }) }, 'Add exercise'),
      h('a.btn.wide.primary#finish', { href: '#workout/finish' }, sets.length ? 'Finish workout' : 'Finish or discard'));
  }

  function renderFinish(main) {
    var s = KD.workout.current;
    if (!s) return noWorkout(main);
    stopTicker();
    return KD.workout.sets().then(function (sets) {
      var u = units();
      var sum = KD.stats.summary(s, sets, Date.now());
      var effort = s.effort;
      var name = h('input.text', { type: 'text', name: 'name', value: s.name, maxLength: 80, 'aria-label': 'Workout name' });
      var notes = h('textarea', { name: 'notes', rows: 3, maxLength: 1000, placeholder: 'How did it go?' }, s.notes || '');
      var chips = h('div.effort');
      function drawChips() {
        chips.textContent = '';
        for (var i = 1; i <= KD.config.effortMax; i++) (function (n) {
          chips.appendChild(h('button.chip' + (effort === n ? '.on' : ''), { 'aria-label': 'Effort ' + n, onclick: function () { effort = n; drawChips(); } }, String(n)));
        })(i);
      }
      drawChips();
      var armed = false;
      var discard = h('button.btn.danger.wide#discard', {
        onclick: function () {
          if (!armed) { armed = true; discard.textContent = 'Tap again to discard'; setTimeout(function () { armed = false; discard.textContent = 'Discard workout'; }, 4000); return; }
          KD.workout.abandon().then(function () { KD.feedback.keepAwake(false); drafts = {}; KD.toast('Workout discarded'); KD.nav.go('today', null, null, true); });
        }
      }, 'Discard workout');

      main.appendChild(h('header.page', h('a.back', { href: '#workout' }, 'Back to workout'), h('h1', 'Finish workout')));
      main.appendChild(h('section.summary',
        stat('Time', U.clock(sum.activeSeconds)),
        stat('Exercises', sum.exercises),
        stat('Sets', sum.sets),
        stat('Volume', KD.units.formatVolume(sum.volume, u))));
      if (s.program_id) {
        var empty = s.items.filter(function (it) { return !sets.some(function (x) { return x.item_id === it.id; }); }).length;
        var unrated = sets.filter(function (x) { return x.rir == null && !x.duration_s; }).length;
        if (empty || unrated) {
          main.appendChild(h('p.notice.soft.reminder#finish-reminder',
            [empty ? empty + ' exercise' + (empty === 1 ? ' has' : 's have') + ' no sets logged, so next week keeps ' + (empty === 1 ? 'its' : 'their') + ' targets.' : null,
             unrated ? unrated + ' set' + (unrated === 1 ? ' is' : 's are') + ' not rated. Ratings help Kindred decide when to add weight.' : null].filter(Boolean).join(' ') +
            ' Go back to log them, or save as is.'));
        }
      }
      main.appendChild(h('section.form',
        h('label', 'Name', name),
        h('div.label', 'Effort (1 easy, 10 all out)'), chips,
        h('label', 'Notes', notes),
        h('p.hint', 'Saved on this device. Sharing to the timeline comes once friends can join.'),
        h('button.btn.primary.big.wide#save-workout', {
          onclick: function () {
            KD.workout.finish({ name: name.value.trim() || s.name, effort: effort || null, notes: notes.value.trim() }).then(function (done) {
              KD.feedback.keepAwake(false);
              drafts = {};
              KD.toast('Workout saved');
              KD.nav.go('history', done.id, { done: 1 }, true);
            });
          }
        }, 'Save workout'),
        discard));
    });
  }

  function stat(label, value) { return h('div.stat', h('div.v', String(value)), h('div.k', label)); }

  KD.views.workout = {
    render: function (main) {
      mainEl = main;
      return Promise.all([KD.library.load(), KD.workout.current ? null : KD.workout.loadActive()]).then(function () {
        stopTicker();
        if (KD.nav.route().arg !== 'finish' && KD.workout.current) ticker = setInterval(tick, 250);
        return render();
      });
    },
    leave: function () { stopTicker(); mainEl = null; }
  };

  // Catch up the moment the app comes back to the front.
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') tick(); });
})();
