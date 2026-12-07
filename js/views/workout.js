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
      autocomplete: 'off', 'aria-label': label, onchange: function () { onchange(parse(input.value)); } });
    // Type straight in: the number is selected on tap, and every key counts
    // (a redraw while typing never loses it).
    input.addEventListener('focus', function () { KD.selectAll(input); });
    input.addEventListener('input', function () { var n = parse(input.value); if (n != null) onchange(n); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') input.blur(); });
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
    if (s.clock) {
      var tc = document.getElementById('timed-clock');
      if (tc && tc.dataset.item === s.clock.item_id) paintClock(tc, KD.timer.clockSeconds(s, now), s.clock.goal, s);
      if (KD.workout.clockCheck()) return render();
    }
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
      h('p.sub', 'Start one from Home, or pick an exercise in the library.'),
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

      // Exercise strip. Hold a chip to move that exercise.
      main.appendChild(h('nav.strip', s.items.map(function (it, i) {
        var n = (byItem[it.id] || []).length;
        var chip = h('button.chip' + (i === s.cursor ? '.on' : '') + (n >= it.sets ? '.done' : ''), {
          onclick: function () { showSteps = false; KD.workout.patch({ cursor: i }).then(render); }
        }, h('span.cname', it.name), h('span.cnum', n + '/' + it.sets));
        KD.gestures.longPress(chip, function () { moveSheet(s, i); });
        return chip;
      })));

      var item = s.items[s.cursor] || s.items[0];
      var ex = KD.library.get(item.exercise_key);
      var mine = byItem[item.id] || [];
      return KD.workout.pastSets(item.exercise_key, s.id).then(function (past) {
        main.appendChild(exerciseCard(s, item, ex, mine, past[0], sets));
        main.appendChild(footer(sets));
      });
    });
  }

  /* How a logged set reads: "8 reps @ 60 kg", "8 reps + 10 kg" (bodyweight), "45 s". */
  function describe(r, bw, u) {
    if (r.duration_s) return KD.timer.span(r.duration_s);
    var reps = (r.reps || 0) + ' reps';
    if (bw) return reps + (r.weight ? ' + ' + KD.units.format(r.weight, u) : ' · bodyweight');
    return reps + (r.weight ? ' @ ' + KD.units.format(r.weight, u) : '');
  }
  function ratingOf(r) { return r.rir == null ? null : KD.config.training.ratings.filter(function (x) { return x.rir === r.rir; })[0]; }

  /* After the last set of an exercise: on to the next one with sets left, or,
   * when every set is in, to the finish screen. */
  function moveOn() {
    showSteps = false;
    return KD.workout.sets().then(function (sets) {
      if (!KD.workout.current) return;
      var i = KD.workout.nextOpen(sets);
      if (i < 0) return KD.workout.restSkip().then(function () { KD.nav.go('workout', 'finish'); });
      return KD.workout.patch({ cursor: i }).then(render);
    });
  }

  /* The weight box's label. Dumbbell lifts are logged per dumbbell. */
  function weightLabel(ex, bw, u) {
    return (bw ? 'Added' : KD.library.perDumbbell(ex) ? 'Per dumbbell' : 'Weight') + ' (' + KD.units.label(u) + ')';
  }

  /* Change a logged set: reps (or seconds), weight and how it felt. */
  function editSet(r, n, item, ex) {
    var u = units();
    var bw = KD.library.isBodyweight(ex);
    var v = { reps: r.reps, duration_s: r.duration_s, weight: r.weight != null ? KD.units.toDisplay(r.weight, u) : null, rir: r.rir };
    var chips = h('div.ratechips');
    function drawChips() {
      chips.textContent = '';
      KD.config.training.ratings.forEach(function (rt) {
        chips.appendChild(h('button.chip' + (v.rir === rt.rir ? '.on' : ''), { type: 'button', dataset: { value: rt.id },
          onclick: function () { v.rir = v.rir === rt.rir ? null : rt.rir; drawChips(); } }, rt.label));
      });
    }
    drawChips();
    var body = r.duration_s != null && r.reps == null
      ? h('div.inputs', KD.timeField({ label: 'Time', value: v.duration_s, name: 'edit-duration', onchange: function (x) { v.duration_s = x; } }))
      : h('div',
        h('div.inputs',
          stepper('Reps', v.reps, 1, 0, function (x) { v.reps = x; }, 'edit-reps'),
          stepper(weightLabel(ex, bw, u), v.weight, KD.prefs.get('weightStep')[u], 0, function (x) { v.weight = x; }, 'edit-weight')),
        h('div.label.feel-label', 'How did it feel?'), chips);
    KD.sheet({ title: 'Edit set ' + n, sub: item.name, body: body, actions: [
      { id: 'save', label: 'Save changes', fn: function () {
        // Read what is typed even if the field was not left.
        body.querySelectorAll('input.num').forEach(function (inp) { inp.dispatchEvent(new Event('change')); });
        if (r.duration_s != null && r.reps == null) r.duration_s = v.duration_s || 0;
        else { r.reps = v.reps || 0; r.weight = v.weight ? KD.units.fromDisplay(v.weight, u) : null; r.rir = v.rir; }
        KD.usage && KD.usage.track('set_edit');
        KD.workout.updateSet(r).then(render);
      } },
      { id: 'delete', label: 'Delete set', danger: true, fn: function () { KD.workout.deleteSet(r.id).then(render); } }
    ] });
  }

  /* The clock on a timed exercise. */
  function paintClock(box, sec, goal, s) {
    var now = box.querySelector('#tc-now'), fill = box.querySelector('#tc-fill'), note = box.querySelector('#tc-note');
    var started = sec != null;
    sec = sec || 0;
    var reached = started && goal > 0 && sec >= goal;
    if (now) now.textContent = U.clock(sec);
    if (fill) fill.style.width = (goal > 0 ? Math.min(100, 100 * sec / goal) : 0).toFixed(1) + '%';
    box.classList.toggle('reached', reached);
    if (!note) return;
    var held = s && (s.paused_at || (s.clock && s.clock.held != null));
    note.textContent = !started ? ''
      : reached ? 'Time is up. Keep going or finish when you are done.'
      : held ? 'Paused'
      : goal > 0 ? U.clock(goal - sec) + ' to go' : '';
  }

  /* A timed exercise (a 15 min bike): elapsed / total with Start, Pause and
   * Finish, instead of sets. The clock starts only on Start: planning and
   * opening the workout never start it. A typed time can be logged without
   * the clock. Several timed sets (a plank, 3 x 45 s) work the same, one set
   * at a time. */
  function timedClock(s, item, d, mine) {
    var single = item.sets <= 1;
    var setNo = mine.length + 1;
    var sec = KD.timer.clockSeconds(s, Date.now(), item.id);
    var on = sec != null;
    var held = on && (s.paused_at || s.clock.held != null);
    var goal = function () { return d.duration_s || item.duration_s || 0; };
    var box = h('section.tclock#timed-clock' + (held ? '.paused' : ''), { dataset: { item: item.id } },
      single ? null : h('div.tc-label', 'Set ' + setNo + ' of ' + item.sets),
      h('div.tc-time', h('span#tc-now.tc-now', '0:00'), h('span#tc-total.tc-total', goal() ? '/ ' + U.clock(goal()) : '')),
      h('div.tc-bar', h('div#tc-fill.tc-fill')),
      h('div#tc-note.tc-note'));

    function log(seconds, btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      KD.feedback.unlock();
      KD.haptic('success');
      KD.workout.patch({ clock: null }).then(function () {
        return KD.workout.logSet(item, { duration_s: Math.max(1, Math.round(seconds)) }, mine.length);
      }).then(function (row) {
        KD.goals.afterSet(row);
        // Timed sets are not rated: move on as soon as the last one is in.
        if (mine.length + 1 >= item.sets) return moveOn();
        render();
      });
    }
    var field = KD.timeField({ label: on ? 'Target time' : 'Time', value: goal(), name: 'duration', onchange: function (v) {
      d.duration_s = v;
      var tot = box.querySelector('#tc-total');
      if (tot) tot.textContent = v ? '/ ' + U.clock(v) : '';
      if (on) KD.workout.clockGoal(v);
      paintClock(box, KD.timer.clockSeconds(KD.workout.current, Date.now(), item.id), v, KD.workout.current);
    } });
    var finishLabel = single ? 'Finish' : 'Done set ' + setNo;
    if (!on) {
      box.appendChild(h('button.btn.primary.big.wide#clock-start', { type: 'button', onclick: function (e) {
        e.currentTarget.disabled = true;
        KD.feedback.unlock();
        KD.haptic();
        KD.workout.clockStart(item, goal()).then(render);
      } }, 'Start'));
    } else {
      box.appendChild(h('div.tc-btns',
        h('button.btn.big#clock-pause', { type: 'button', onclick: function () {
          KD.feedback.unlock();
          (held ? KD.workout.clockResume() : KD.workout.clockPause()).then(render);
        } }, held ? 'Resume' : 'Pause'),
        h('button.btn.primary.big#clock-finish', { type: 'button', onclick: function (e) {
          log(KD.timer.clockSeconds(KD.workout.current, Date.now(), item.id) || 0, e.currentTarget);
        } }, finishLabel)));
    }
    paintClock(box, sec, goal(), s);
    var wrap = h('div.timed', box, h('div.inputs', field));
    if (!on) {
      wrap.appendChild(h('button.link#log-time', { type: 'button', onclick: function (e) { log(field.value(), e.currentTarget); } },
        'Did it without the clock? Log the time'));
    }
    return wrap;
  }

  function exerciseCard(s, item, ex, mine, last, allSets) {
    var u = units();
    var timed = item.duration_s != null && item.reps == null;
    var bw = KD.library.isBodyweight(ex);
    var varies = !timed && !bw && KD.library.varies(item.exercise_key);
    var d = draftFor(item, ex, mine, last);
    if (bw && d.added == null) d.added = !!d.weight;
    var complete = mine.length >= item.sets;
    var target = (timed && item.sets === 1 ? '' : item.sets + ' x ') + (timed ? KD.timer.span(item.duration_s)
      : item.reps_low && item.reps_high ? item.reps_low + ' to ' + item.reps_high + ' reps' : item.reps + ' reps')
      + (item.target_weight ? (bw ? ' + ' : ' @ ') + KD.units.format(item.target_weight, u) + (KD.library.perDumbbell(ex) ? ' each' : '') : bw ? ' · bodyweight' : '');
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
    if (last) card.appendChild(h('div.last', 'Last time (' + U.date(last.at) + '): ' + KD.stats.describeSets(last.sets, u)
      + (KD.library.perDumbbell(ex) && last.sets.some(function (x) { return x.weight; }) ? ' per dumbbell' : '')));

    // Logged sets. Tap one to change it; the x deletes it.
    card.appendChild(h('ol.sets#sets', mine.map(function (r, i) {
      var rating = ratingOf(r);
      return h('li.tap', { role: 'button', tabIndex: 0, 'aria-label': 'Edit set ' + (i + 1),
          onclick: function (e) { if (!e.target.closest('.x')) editSet(r, i + 1, item, ex); },
          onkeydown: function (e) { if (e.key === 'Enter') editSet(r, i + 1, item, ex); } },
        h('span.setno', 'Set ' + (i + 1)), h('span.what', describe(r, bw, u)), rating ? h('span.rated', rating.label) : null,
        h('span.edit', { 'aria-hidden': 'true' }, 'Edit'),
        h('button.x', { type: 'button', 'aria-label': 'Delete set ' + (i + 1), onclick: function () { KD.workout.deleteSet(r.id).then(render); } }, '×'));
    })));

    // How did the last set feel? Feeds the next targets (reps left in reserve).
    // After an exercise's last set this comes first, then it moves on.
    var lastSet = mine[mine.length - 1];
    if (lastSet && lastSet.rir == null && !timed) {
      card.appendChild(h('div.rate#rate' + (complete ? '.final' : ''),
        h('div.label', 'How did set ' + mine.length + ' feel?'),
        h('div.ratechips', KD.config.training.ratings.map(function (rt) {
          return h('button.chip', { type: 'button', dataset: { value: rt.id }, onclick: function () {
            lastSet.rir = rt.rir;
            KD.haptic();
            KD.workout.updateSet(lastSet).then(function () { return complete ? moveOn() : render(); });
          } }, rt.label);
        }))));
    }

    var nextIdx = KD.workout.nextOpen(allSets);
    if (complete) {
      // Every target set is in: no more "Done set", just the way forward.
      card.appendChild(h('div.exdone#exercise-done', h('span.tick', { 'aria-hidden': 'true' }, '✓'),
        nextIdx < 0 ? 'That is every set in this workout.'
          : timed && item.sets === 1 && mine[0] ? 'Done: ' + KD.timer.span(mine[0].duration_s) + '.' : 'All ' + item.sets + ' sets done.'));
      card.appendChild(nextIdx < 0
        ? h('button.btn.primary.big.wide#all-done', { onclick: function () { KD.workout.restSkip().then(function () { KD.nav.go('workout', 'finish'); }); } }, 'Finish workout')
        : h('button.btn.primary.big.wide#next-exercise', { onclick: moveOn }, 'Next: ' + s.items[nextIdx].name));
    } else if (timed) {
      card.appendChild(timedClock(s, item, d, mine));
    } else {
      // Inputs and Done set.
      var weightIn;
      if (bw && !d.added) {
        weightIn = h('div.stepper.bwbox',
          h('div.label', 'Weight'),
          h('button.bw#add-weight', { type: 'button', onclick: function () { d.added = true; render(); } },
            h('span.bw-main', 'Bodyweight'), h('span.bw-add', '+ Added weight')));
      } else {
        weightIn = stepper(weightLabel(ex, bw, u), d.weight, KD.prefs.get('weightStep')[u], 0, function (v) { d.weight = v; }, 'weight');
        if (bw) weightIn.appendChild(h('button.link.bw-off#bodyweight-only', { type: 'button', onclick: function () { d.added = false; d.weight = null; render(); } }, 'Bodyweight only'));
      }
      var inputs = [stepper('Reps', d.reps, 1, 0, function (v) { d.reps = v; }, 'reps'), weightIn];
      card.appendChild(h('div.inputs', inputs));
      card.appendChild(h('button.btn.primary.big.wide#done-set', {
        onclick: function (e) {
          // One tap, one set: a quick double tap never logs two.
          if (e.currentTarget.disabled) return;
          e.currentTarget.disabled = true;
          KD.feedback.unlock();
          KD.haptic('success');
          var vals = { reps: d.reps || 0, weight: bw && !d.added ? null : KD.units.fromDisplay(d.weight, u) };
          KD.workout.logSet(item, vals, mine.length).then(function (row) {
            // A lift goal hit by this set: a toast and a haptic right away.
            KD.goals.afterSet(row);
            if (navigator.vibrate && KD.prefs.get('vibrate')) navigator.vibrate(30);
            render();
          });
        }
      }, 'Done set ' + (mine.length + 1)));
    }

    // Machines differ: track this one by feel instead of by the number.
    if (KD.library.canVary(ex)) {
      card.appendChild(h('label.vary#vary',
        h('input', { type: 'checkbox', checked: varies, onchange: function (e) { KD.library.setVaries(item.exercise_key, e.target.checked).then(render); } }),
        h('span.vary-text', h('span.vary-title', 'Weight varies between machines'),
          h('span.vary-sub', varies ? 'Log what the machine says. Kindred adjusts this one by how sets feel, not by the number.' : 'Turn on if the numbers differ from machine to machine.'))));
    }

    // Done with it early: the sets logged are what it was (nothing is marked
    // skipped). Before any set is logged, Skip moves on and it waits for later.
    var ending = mine.length > 0 && !complete;
    card.appendChild(h('div.row.small-actions',
      h('button.link#add-set', { onclick: function () { item.sets += 1; KD.workout.patch({}).then(render); } }, 'Add a set'),
      h('button.link#swap-exercise', { onclick: function () {
        KD.swap.workout(item).then(function (ok) { if (ok) { showSteps = false; render(); } });
      } }, 'Swap'),
      ending
        ? h('button.link#end-exercise', { onclick: function () {
          KD.usage && KD.usage.track('exercise_end', { done: mine.length, of: item.sets });
          KD.workout.endItem(item.id, mine.length).then(function () {
            KD.toast('Done with ' + item.name + ' at ' + mine.length + ' set' + (mine.length === 1 ? '' : 's') + '. They all count.');
            // Rate the last set first if it is not rated; that moves on too.
            return lastSet && lastSet.rir == null && !timed ? render() : moveOn();
          });
        } }, 'End exercise')
        : !mine.length && idx < s.items.length - 1
        ? h('button.link#skip-exercise', { onclick: function () {
          showSteps = false;
          // A gentle nudge, once a workout: what is logged shapes next week.
          if (s.program_id && !nudged[s.id]) { nudged[s.id] = true; KD.toast('Skipped for now. It comes back after the others, and keeps its target next week if you leave it.'); }
          KD.workout.patch({ cursor: idx + 1 }).then(render);
        } }, 'Skip for now')
        : null,
      h('button.link.danger', { onclick: function () { removeExercise(s, item).then(render); } }, 'Remove')));
    if (item.swapped) card.querySelector('.grow').appendChild(h('div.chg.added.swapped', 'Swapped in for ' + item.swapped));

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

  /* Move an exercise in the running workout. A program workout's day plan
   * changes with it (this workout only). */
  function moveSheet(s, i) {
    var it = s.items[i], last = s.items.length - 1;
    function to(j) {
      KD.programs.ofSession(s).then(function (o) {
        var ok = o && s.items.every(function (x) { return x.plan_item_id; });
        if (!ok) return KD.workout.moveTo(it.id, j);
        var ids = s.items.map(function (x) { return x.plan_item_id; });
        ids.splice(i, 1); ids.splice(j, 0, it.plan_item_id);
        return KD.programs.reorder(o.p, o.w, o.d, ids);
      }).then(render);
    }
    KD.sheet({ title: it.name, actions: [
      i > 0 ? { id: 'first', label: 'Move to the start', fn: function () { to(0); } } : null,
      i > 0 ? { id: 'earlier', label: 'Move earlier', fn: function () { to(i - 1); } } : null,
      i < last ? { id: 'later', label: 'Move later', fn: function () { to(i + 1); } } : null,
      i < last ? { id: 'end', label: 'Move to the end', fn: function () { to(last); } } : null
    ] });
  }

  /* Remove an exercise from the running workout (and, for a program workout,
   * from that day's plan for this workout). */
  function removeExercise(s, item) {
    return KD.programs.ofSession(s).then(function (o) {
      return o && item.plan_item_id ? KD.programs.removeItem(o.p, o.w, o.d, item.plan_item_id) : null;
    }).then(function () {
      return s.items.some(function (x) { return x.id === item.id; }) ? KD.workout.removeItem(item.id) : null;
    });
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

      var allIn = s.items.length && s.items.every(function (it) { return sets.filter(function (x) { return x.item_id === it.id; }).length >= it.sets; });
      main.appendChild(h('header.page', h('a.back', { href: '#workout' }, 'Back to workout'),
        allIn ? h('div.complete-badge#workout-complete', { 'aria-hidden': 'true' }, '✓') : null,
        h('h1', allIn ? 'Workout complete' : 'Finish workout'),
        allIn ? h('p.sub', 'Every set is in. Look it over, then save it.') : null));
      main.appendChild(h('section.summary',
        stat('Time', U.clock(sum.activeSeconds)),
        stat('Exercises', sum.exercises),
        stat('Sets', sum.sets),
        stat('Volume', KD.units.formatVolume(sum.volume, u))));
      if (s.program_id) {
        var empty = s.items.filter(function (it) { return !sets.some(function (x) { return x.item_id === it.id; }); }).length;
        var unrated = sets.filter(function (x) { return x.rir == null && !x.duration_s; }).length;
        // The one place Kindred reminds about logging: here, for this workout.
        var lines = ['Kindred builds next week\'s plan from the weights you log and rate here.'];
        if (empty) lines.push(empty + ' exercise' + (empty === 1 ? ' has' : 's have') + ' no sets logged, so next week keeps ' + (empty === 1 ? 'its' : 'their') + ' targets.');
        if (unrated) lines.push(unrated + ' set' + (unrated === 1 ? ' is' : 's are') + ' not rated. Ratings tell Kindred when to add weight.');
        lines.push(empty || unrated ? 'Go back to log them, or save as is.' : 'Everything is logged, so it all counts.');
        main.appendChild(h('div.notice.soft.reminder#finish-reminder', lines.map(function (l) { return h('p', l); })));
      }
      // Share with friends: on unless the Profile switch is off. Notes and
      // effort stay private either way.
      var member = KD.cloud.isMember();
      var shareInput = member ? h('input.switch#share-workout', { type: 'checkbox', checked: KD.social.shareByDefault(), name: 'share-workout',
        onchange: function () { capWrap.hidden = !shareInput.checked; } }) : null;
      var caption = h('input.text', { type: 'text', name: 'caption', maxLength: 500, placeholder: 'Say something to friends (optional)', 'aria-label': 'Caption for friends' });
      var capWrap = h('div.caption-wrap', caption);
      if (shareInput) capWrap.hidden = !shareInput.checked;
      var shareBox = member
        ? h('div.sharebox#share-box',
          h('label.switchrow', h('span.sw-text', h('span.sw-title', 'Share with friends'),
            h('span.sw-sub', 'Posts the exercises, sets and time. Notes and effort stay private.')), shareInput),
          capWrap)
        : h('p.hint', 'Saved on this phone. Sign in and join Kindred to share workouts with friends.');
      main.appendChild(h('section.form',
        h('label', 'Name', name),
        h('div.label', 'Effort (1 easy, 10 all out)'), chips,
        h('label', 'Notes', notes),
        shareBox,
        h('button.btn.primary.big.wide#save-workout', {
          onclick: function () {
            var sharing = shareInput && shareInput.checked;
            KD.workout.finish({ name: name.value.trim() || s.name, effort: effort || null, notes: notes.value.trim() }).then(function (done) {
              return (sharing ? KD.social.share(done.id, { visibility: 'members', caption: caption.value }) : Promise.resolve()).then(function () { return done; });
            }).then(function (done) {
              KD.feedback.keepAwake(false);
              drafts = {};
              KD.toast(sharing ? 'Workout saved and shared' : 'Workout saved');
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
