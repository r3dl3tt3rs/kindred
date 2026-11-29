/* Programs: the recommended plan, the current phase, and the phase review.
 *   #program            this phase: weeks, this week's workouts, what is next
 *   #program/preview    the recommended program for your answers, to accept or adjust
 *   #program/review     how the phase went, and the next phase built from it
 * Nothing here starts the clock: workouts open in the overview first. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var U = KD.util;
  var T = function () { return KD.config.training; };
  var draft = null;   // { sig, phase, schedule } the preview being adjusted
  var picking = null; // weekdays being picked, until there are enough to save

  function goalLabel(id) { return (T().goals.filter(function (g) { return g.id === id; })[0] || {}).label || 'My program'; }
  function units() { return KD.prefs.get('units'); }

  function seg(options, value, onpick) {
    return h('div.seg', { role: 'group' }, options.map(function (o) {
      return h('button' + (o[0] === value ? '.on' : ''), { type: 'button', dataset: { value: String(o[0]) }, onclick: function () { onpick(o[0]); } }, o[1]);
    }));
  }

  function rxText(it) {
    if (it.duration_s) return it.sets + ' x ' + (it.duration_s >= 120 ? Math.round(it.duration_s / 60) + ' min' : it.duration_s + ' s');
    return it.sets + ' x ' + it.reps_low + ' to ' + it.reps_high;
  }

  /* Pick which weekdays the workouts fall on. Saves once n days are picked. */
  function daysPicker(n, current, onSave) {
    var sel = (picking && picking.n === n ? picking.days : current).slice();
    var box = h('div.daypick#day-picker', { role: 'group', 'aria-label': 'Training days' });
    var note = h('div.small');
    function draw() {
      box.textContent = '';
      KD.schedule.NAMES.forEach(function (name, wd) {
        box.appendChild(h('button.chip' + (sel.indexOf(wd) >= 0 ? '.on' : ''), { type: 'button', dataset: { wd: String(wd) }, 'aria-pressed': String(sel.indexOf(wd) >= 0),
          onclick: function () {
            var i = sel.indexOf(wd);
            if (i >= 0) sel.splice(i, 1);
            else if (sel.length < n) sel.push(wd);
            else { sel.shift(); sel.push(wd); }
            sel.sort();
            if (sel.length === n) { picking = null; onSave(sel.slice()); return; }
            picking = { n: n, days: sel.slice() };
            draw();
          } }, name));
      });
      note.textContent = sel.length === n ? 'Workouts on ' + KD.schedule.label(sel) + '.' : 'Pick ' + (n - sel.length) + ' more day' + (n - sel.length === 1 ? '' : 's') + '.';
    }
    draw();
    return h('div', box, note);
  }

  /* Last week's targets against this week's: what went up or down, and what
   * was kept because nothing was logged. */
  function changesCard(p, w) {
    var plans = p.data.phase.plans || {};
    if (!w || !plans[w]) return null;
    var u = units(), seen = {}, rows = [], kept = [];
    function name(k) { var ex = KD.library.get(k); return ex ? ex.name : k; }
    plans[w].days.forEach(function (day) {
      day.forEach(function (x) {
        if (seen[x.exercise_key] || !x.prev || x.change === 'new' || x.change === 'same') return;
        seen[x.exercise_key] = true;
        if (x.change === 'assumed') { kept.push(name(x.exercise_key)); return; }
        var from = x.prev.weight != null ? KD.units.format(x.prev.weight, u) : x.prev.duration_s != null ? x.prev.duration_s + ' s' : x.prev.reps + ' reps';
        var to = x.weight != null ? KD.units.format(x.weight, u) : x.duration_s != null ? x.duration_s + ' s' : x.reps + ' reps';
        rows.push(h('li.' + x.change, h('span.grow', name(x.exercise_key)),
          h('span.small', from + ' → ' + to), KD.week.change({ change: x.change, target_weight: x.weight, prev_weight: x.prev.weight })));
      });
    });
    var ups = rows.filter(function (r) { return r.classList.contains('up'); }).length;
    return h('section.card.changes#week-changes',
      h('h3.first', 'What changed from week ' + w),
      h('p.sub', (ups ? ups + ' exercise' + (ups === 1 ? '' : 's') + ' went up because you hit your targets. '
        : rows.length ? '' : 'No weights went up this week. Hit the top of the rep range on every set and the weight goes up next week. ')
        + 'You can change any weight during the workout: Kindred uses what you actually do.'),
      rows.length ? h('ul.changelist', rows) : null,
      kept.length ? h('p.small.kept', h('strong', kept.length + ' kept the same target'), ' because nothing was logged last week: ' + kept.join(', ') + '.') : null);
  }

  function weeksList(phase, pos) {
    return h('ol.weeks', phase.weeks.map(function (w, i) {
      var state = !pos ? '' : i < pos.week || pos.complete ? '.done' : i === pos.week ? '.cur' : '';
      return h('li' + state,
        h('span.wk', 'Week ' + (i + 1)),
        h('span.wl', w.label),
        h('span.wr', w.deload ? 'lighter, fewer sets' : w.rir + ' rep' + (w.rir === 1 ? '' : 's') + ' in the tank' + (w.extraSets ? ', +' + w.extraSets + ' set on main lifts' : '')));
    }));
  }

  function howItWorks() {
    return h('section.card.explain',
      h('h3', 'How your plan adapts'),
      h('ul.bullets',
        h('li', 'Week 1 is for finding your weights. Pick weights that leave about 3 reps in the tank.'),
        h('li', 'Rate each set Easy, Good, Hard or Max. Kindred uses that, and your reps, to set the next target.'),
        h('li', 'Weight goes up only after you hit the top of the rep range on every set, by a small step.'),
        h('li', 'Each workout has a day of the week. When a week ends, the next one is built from what you logged, with any increases marked.'),
        h('li', 'Not logged? That exercise keeps its target. Missed a whole week? The plan waits. After a long break, weights ease back 10%.'),
        h('li', 'The last week of each phase is lighter so you recover, then the next phase is built from your numbers.')));
  }

  /* ---------- preview ---------- */
  function preview(main) {
    return Promise.all([KD.athlete.get(), KD.library.load(), KD.programs.active()]).then(function (r) {
      var a = r[0], current = r[2];
      if (!KD.athlete.complete(a)) { KD.nav.go('setup', '1', null, true); return; }
      var info = KD.athlete.info(a);
      var sig = JSON.stringify(info);
      if (!draft || draft.sig !== sig) draft = { sig: sig, phase: KD.program.buildPhase(info, KD.programs.ctx(), { no: 1, stage: 0 }) };
      var phase = draft.phase;
      draft.schedule = KD.schedule.fit(draft.schedule, phase.days.length);
      var mins = Math.max.apply(null, phase.days.map(function (d) { return Math.round(KD.program.daySeconds(d.items, phase.weeks) / 60); }));

      main.appendChild(h('header.page', h('a.back', { href: KD.nav.href('setup', '6') }, 'Back'),
        h('div.label', 'Recommended for you'), h('h1#preview-title', goalLabel(info.goal))));
      main.appendChild(h('section.card.summarycard',
        h('div.herometa',
          h('span', phase.split.name),
          h('span', phase.days.length + ' days a week'),
          h('span', 'up to ' + mins + ' min')),
        h('h3', 'Phase 1: ' + phase.name + ' (' + phase.weeks.length + ' weeks)'),
        h('p.sub', phase.about),
        weeksList(phase)));
      main.appendChild(howItWorks());

      main.appendChild(h('h3', 'Your week'));
      main.appendChild(h('section.card.daysbox', h('div.label', 'Training days'),
        daysPicker(phase.days.length, draft.schedule, function (days) { draft.schedule = days; KD.nav.refresh(); })));
      phase.days.forEach(function (d, di) {
        main.appendChild(h('section.card.dayplan',
          h('div.title', KD.schedule.LONG[draft.schedule[di]] + ': ' + d.name), h('div.sub', d.focus),
          h('ol.dayitems', d.items.map(function (it) {
            var alts = (it.alternatives || []).filter(function (k) { return KD.library.get(k); });
            var sel = alts.length ? h('select.swap', { 'aria-label': 'Swap ' + it.name, onchange: function () {
              KD.programs.swapItem(it, KD.library.get(sel.value), info);
              KD.nav.refresh();
            } }, h('option', { value: '' }, 'Swap'), alts.map(function (k) { return h('option', { value: k }, KD.library.get(k).name); })) : null;
            return h('li' + (it.role === 'main' ? '.main' : ''),
              h('div.grow', h('a', { href: KD.nav.href('library', it.exercise_key) }, it.name),
                h('div.small', rxText(it) + (it.role === 'main' ? ' · main lift' : it.role === 'finisher' ? ' · finisher' : ''))),
              sel);
          }))));
      });

      // Adjust: the big levers, without going back through every question.
      main.appendChild(h('details.adjust#adjust',
        h('summary', 'Adjust the plan'),
        h('div.form',
          h('div.label', 'Days a week'),
          seg(T().daysChoices.map(function (d) { return [d, String(d)]; }), info.days_per_week, function (v) { KD.athlete.save({ days_per_week: v }).then(KD.nav.refresh); }),
          h('div.label', 'Minutes per workout'),
          seg(T().minutesChoices.map(function (m) { return [m, String(m)]; }), info.session_minutes, function (v) { KD.athlete.save({ session_minutes: v }).then(KD.nav.refresh); }),
          h('div.label', 'Goal'),
          h('select.text', { onchange: function (e) { KD.athlete.save({ goal: e.target.value }).then(KD.nav.refresh); } },
            T().goals.map(function (g) { return h('option', { value: g.id, selected: g.id === info.goal }, g.label); })),
          h('a.link', { href: KD.nav.href('setup', '1') }, 'Change other answers'))));

      if (current) main.appendChild(h('p.hint', 'Starting this plan ends your current program. Your logged workouts stay.'));
      main.appendChild(h('div.startbar',
        h('button.btn.primary.big.wide#accept-plan', {
          onclick: function () {
            KD.programs.create(info, phase, draft.schedule).then(function () {
              draft = null;
              KD.toast('Plan started');
              KD.nav.go('program', null, null, true);
            });
          }
        }, 'Start this plan')));
    });
  }

  /* ---------- current program ---------- */
  function current(main) {
    return KD.programs.active().then(function (p) {
      main.appendChild(h('header.page', h('a.back', { href: '#today' }, 'Today'), h('div.label', 'Your program'),
        h('h1', p ? p.name : 'No program yet')));
      if (!p) {
        main.appendChild(h('p.sub', 'Answer a few questions and Kindred builds a phased program for you.'));
        main.appendChild(h('a.btn.primary.big.wide#go-setup', { href: '#setup' }, 'Get a plan'));
        return;
      }
      return KD.programs.state(p).then(function (st) {
        return KD.programs.gaps(p, st).then(function (g) { return [st, g]; });
      }).then(function (pair) {
        var st = pair[0], gaps = pair[1];
        var ph = p.data.phase, pos = st.position, sched = st.schedule;
        main.appendChild(h('section.card.summarycard',
          h('h3', 'Phase ' + ph.no + ': ' + ph.name),
          h('p.sub', ph.about),
          h('div.herometa', h('span', ph.split.name), h('span', ph.days.length + ' days a week'),
            h('span', pos.complete ? 'Phase complete' : 'Week ' + (pos.week + 1) + ' of ' + ph.weeks.length)),
          weeksList(ph, pos)));

        if (pos.complete) {
          main.appendChild(h('a.btn.primary.big.wide#review-phase', { href: KD.nav.href('program', 'review') }, 'Review phase and build the next'));
        } else {
          var w = pos.week;
          var plan = (ph.plans || {})[w];
          var rem = KD.week.reminder(p, st, gaps, Date.now());
          if (rem) main.appendChild(rem);
          var anchor = ph.anchors && ph.anchors[w];
          main.appendChild(h('h3', 'Week ' + (w + 1) + ': ' + ph.weeks[w].label,
            anchor ? h('span.sub.weekof', ' · from ' + KD.schedule.parse(anchor).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : null));
          main.appendChild(h('div.list.weekdays', ph.days.map(function (d, i) {
            var k = w + '/' + i, done = pos.done[k], skipped = pos.skipped[k], next = i === pos.day;
            var date = KD.schedule.dateOf(ph, sched, w, i);
            var ups = plan && plan.days[i] ? plan.days[i].filter(function (x) { return x.change === 'up'; }).length : 0;
            var kept = plan && plan.days[i] ? plan.days[i].filter(function (x) { return x.change === 'assumed'; }).length : 0;
            var href = KD.nav.href(done ? 'history' : 'overview', done ? done.id : 'program:' + p.id + ':' + w + ':' + i);
            var el = h('a.item.tap' + (next ? '.next' : ''), { href: href },
              h('span.idx' + (done ? '.ok' : ''), done ? '✓' : String(i + 1)),
              h('div.body', h('div.title', h('span.wd', KD.schedule.NAMES[KD.schedule.weekdayOf(ph, sched, w, i)]), ' ', d.name),
                h('div.sub', done ? 'Done ' + U.date(done.started_at) : skipped ? ((ph.missed || []).indexOf(k) >= 0 ? 'Missed' : 'Skipped') : (next ? 'Up next · ' : '') + d.focus),
                !done && !skipped && (ups || kept) ? h('div.small.ups', [ups ? '\u2191 ' + ups + ' heavier' : null, kept ? kept + ' kept (not logged)' : null].filter(Boolean).join(' · ')) : null),
              h('span.chev', '›'));
            if (done) return el;
            return KD.gestures.longPress(el, function () {
              KD.sheet({ title: d.name, sub: 'Week ' + (w + 1) + ' · ' + d.focus, actions: [
                { id: 'look', label: 'Look over', fn: function () { location.hash = href; } },
                skipped ? null : { id: 'skip', label: 'Skip this workout', fn: function () {
                  KD.programs.skip(p, w, i).then(function () { KD.toast('Skipped'); KD.nav.refresh(); });
                } }
              ] });
            });
          })));
          var ch = changesCard(p, w);
          if (ch) main.appendChild(ch);
          main.appendChild(h('section.card.daysbox', h('div.label', 'Training days'),
            daysPicker(ph.days.length, sched, function (days) {
              KD.programs.setSchedule(p, days).then(function () { KD.toast('Training days saved'); KD.nav.refresh(); });
            })));
          main.appendChild(h('button.btn.wide#skip-week', {
            onclick: function () { KD.programs.skipWeek(p, w).then(function () { KD.toast('Moved on to the next week'); KD.nav.refresh(); }); }
          }, 'Skip the rest of this week'));
          main.appendChild(h('p.hint', 'Missed a day? Do it later in the week. When the week ends, anything not done counts as missed and the next week starts from what you logged.'));
        }

        if ((p.data.past || []).length) {
          main.appendChild(h('section', h('h3', 'Earlier phases'), p.data.past.map(function (r) {
            return h('div.card.pastphase', h('div.title', 'Phase ' + r.no + ': ' + r.name),
              h('div.sub', r.done + ' of ' + r.planned + ' workouts · main lifts ' + pct(r.gain)));
          })));
        }

        var armed = false;
        var end = h('button.btn.danger.wide#end-program', { onclick: function () {
          if (!armed) { armed = true; end.textContent = 'Tap again to end this program'; return; }
          KD.programs.end(p).then(function () { KD.toast('Program ended'); KD.nav.go('today', null, null, true); });
        } }, 'End program');
        main.appendChild(h('section.actions',
          pos.complete ? null : h('a.btn.wide', { href: KD.nav.href('program', 'review') }, 'End this phase early'),
          h('a.btn.wide#rebuild', { href: KD.nav.href('setup', '1') }, 'Change my answers and rebuild'),
          end));
      });
    });
  }

  function pct(x) { var n = Math.round((x || 0) * 100); return (n > 0 ? '+' : '') + n + '%'; }

  /* ---------- review ---------- */
  function review(main) {
    return Promise.all([KD.programs.active(), KD.library.load(), KD.athlete.get()]).then(function (r) {
      var p = r[0];
      main.appendChild(h('header.page', h('a.back', { href: '#program' }, 'Program'), h('div.label', 'Phase review')));
      if (!p) { main.appendChild(h('p.sub', 'No program to review.')); return; }
      return KD.programs.review(p).then(function (rv) {
        var u = units();
        var headline = { great: 'Great phase', steady: 'Solid phase', tough: 'A tough phase', busy: 'A busy few weeks' }[rv.verdict];
        main.appendChild(h('h1#review-title', 'Phase ' + rv.phase + ': ' + headline));
        main.appendChild(h('section.summary',
          stat('Workouts', rv.done + ' of ' + rv.planned),
          stat('Main lifts', pct(rv.gain)),
          stat('Sets at Max', rv.rated ? Math.round(rv.hardShare * 100) + '%' : 'n/a')));
        if (rv.lifts.length) {
          main.appendChild(h('section', h('h3', 'Main lifts'), h('div.list.plainlist', rv.lifts.map(function (l) {
            var a = l.startTop, b = l.endTop;
            return h('div.item', h('div.body', h('div.title', l.name),
              h('div.sub.wrap', (a.weight ? KD.units.format(a.weight, u) + ' x ' + a.reps : '') + ' → ' + (b.weight ? KD.units.format(b.weight, u) + ' x ' + b.reps : '')
                + ' · estimated max ' + KD.units.format(l.start, u) + ' → ' + KD.units.format(l.end, u))),
              h('span.mins', pct(l.change)));
          }))));
        } else {
          main.appendChild(h('p.sub', 'No weighted main lifts logged yet, so the next phase starts from the same targets.'));
        }
        var next = KD.program.phaseDef(p.data.inputs.goal, rv.next.stage);
        main.appendChild(h('section.card.explain', h('h3', 'Next: ' + next.name), h('p.sub', next.about),
          h('ul.bullets', rv.changes.map(function (c) { return h('li', c); }))));
        main.appendChild(h('p.hint', 'Body weight or schedule changed? ', h('a.link', { href: KD.nav.href('setup', '1') }, 'Update your answers'), ' first, and the next phase uses them.'));
        main.appendChild(h('div.startbar', h('button.btn.primary.big.wide#build-next', {
          onclick: function (e) {
            e.target.disabled = true;
            var info = r[2] ? KD.athlete.info(r[2]) : null;
            KD.programs.advance(p, rv, info).then(function () { KD.toast('Phase ' + (rv.phase + 1) + ' is ready'); KD.nav.go('program', null, null, true); });
          }
        }, 'Build phase ' + (rv.phase + 1))));
      });
    });
  }

  function stat(label, value) { return h('div.stat', h('div.v', String(value)), h('div.k', label)); }

  KD.views.program = {
    render: function (main, route) {
      if (route.arg === 'preview') return preview(main);
      if (route.arg === 'review') return review(main);
      return current(main);
    }
  };
})();
