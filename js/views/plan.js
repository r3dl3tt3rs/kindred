/* Plan builder: make or edit a saved workout. No clock here.
 *   #plan/new      create a plan, then edit it
 *   #plan/<id>     edit (changes save as you go) */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function mini(label, value, step, min, onchange) {
    // The number is a box you can type in, or step with − and +.
    var v = h('input.mv.num', { type: 'text', inputMode: 'numeric', value: String(value), autocomplete: 'off', 'aria-label': label });
    function read() { var n = parseInt(v.value, 10); return isNaN(n) ? null : Math.max(min, n); }
    v.addEventListener('focus', function () { KD.selectAll(v); });
    v.addEventListener('input', function () { var n = read(); if (n != null) { value = n; onchange(value); } });
    v.addEventListener('change', function () { v.value = String(value); });
    v.addEventListener('keydown', function (e) { if (e.key === 'Enter') v.blur(); });
    function bump(d) {
      value = Math.max(min, value + d);
      v.value = String(value);
      onchange(value);
    }
    return h('div.mini',
      h('span.ml', label),
      h('div.mc',
        h('button', { type: 'button', 'aria-label': 'Less ' + label, onclick: function () { bump(-step); } }, '−'),
        v,
        h('button', { type: 'button', 'aria-label': 'More ' + label, onclick: function () { bump(step); } }, '+')));
  }

  function editor(main, t) {
    var save = KD.util.debounce(function () { KD.plans.save(t); }, 300);
    var list = h('div.planitems');
    var meta = h('p.sub');

    function drawMeta() {
      meta.textContent = t.items.length
        ? 'About ' + KD.planMath.minutes(t.items) + ' min · ' + t.items.length + ' exercises · ' + KD.planMath.totalSets(t.items) + ' sets'
        : 'Add exercises to build your workout.';
    }

    function draw() {
      list.textContent = '';
      t.items.forEach(function (it, i) {
        var timed = it.duration_s && !it.reps;
        list.appendChild(h('div.card.planitem',
          h('div.row',
            h('div.grow', h('div.title', (i + 1) + '. ' + it.name)),
            h('button.iconbtn', { 'aria-label': 'Move up', disabled: i === 0, onclick: function () { move(i, -1); } }, '↑'),
            h('button.iconbtn', { 'aria-label': 'Move down', disabled: i === t.items.length - 1, onclick: function () { move(i, 1); } }, '↓'),
            h('button.iconbtn.danger', { 'aria-label': 'Remove ' + it.name, onclick: function () { t.items.splice(i, 1); changed(true); } }, '×')),
          h('div.minis',
            mini('Sets', it.sets, 1, 1, function (v) { it.sets = v; changed(); }),
            timed
              ? KD.timeField({ label: 'Time', value: it.duration_s, min: 5, compact: true, name: 'time-' + i, onchange: function (v) { it.duration_s = v; changed(); } })
              : mini('Reps', it.reps, 1, 1, function (v) { it.reps = v; changed(); }),
            mini('Rest', it.rest_s, 15, 0, function (v) { it.rest_s = v; changed(); }))));
      });
      drawMeta();
    }
    function changed(redraw) {
      if (redraw) draw(); else drawMeta();
      var st = document.getElementById('plan-start');
      if (st) st.disabled = !t.items.length || !!KD.workout.current;
      save();
    }
    function move(i, d) { var x = t.items[i]; t.items[i] = t.items[i + d]; t.items[i + d] = x; changed(true); }

    var name = h('input.text.titleinput', { type: 'text', name: 'plan-name', value: t.name, maxLength: 80, 'aria-label': 'Plan name',
      oninput: function () { t.name = name.value.trim() || 'My workout'; save(); } });

    var armed = false;
    var del = h('button.btn.danger.wide', {
      onclick: function () {
        if (!armed) { armed = true; del.textContent = 'Tap again to delete this plan'; return; }
        KD.plans.remove(t.id).then(function () { KD.toast('Plan deleted'); KD.nav.go('today', null, null, true); });
      }
    }, 'Delete plan');

    main.appendChild(h('header.page', h('div.label', 'Plan a workout'), name, meta));
    main.appendChild(list);
    main.appendChild(h('a.btn.wide#plan-add', { href: KD.nav.href('library', null, { plan: t.id }) }, '+ Add exercises'));
    main.appendChild(h('p.hint', 'Planning does not start the clock. Changes save as you go.'));
    var active = KD.workout.current;
    main.appendChild(h('div.startbar.two',
      h('button.btn.big#plan-done', {
        onclick: function () { KD.plans.save(t).then(function () { KD.nav.go('overview', t.id, null, true); }); }
      }, 'Save'),
      h('button.btn.primary.big#plan-start', {
        disabled: !t.items.length || !!active,
        onclick: function () {
          KD.plans.save(t).then(function () { return KD.plans.start(t); }).then(function () { KD.nav.go('workout'); });
        }
      }, 'Start workout')));
    if (active) main.appendChild(h('p.hint', 'Finish your current workout before starting another.'));
    main.appendChild(h('section', del));
    draw();
  }

  KD.views.plan = {
    render: function (main, route) {
      return KD.library.load().then(function () {
        if (route.arg === 'new') {
          var nm = (route.query.name || 'My workout').slice(0, 80);
          return KD.plans.create({ name: nm }).then(function (t) { KD.nav.go('plan', t.id, null, true); });
        }
        return KD.plans.find(route.arg).then(function (t) {
          if (!t || t.readonly) {
            main.appendChild(h('div.empty', h('p', 'That plan was not found.'), h('a.btn', { href: '#today' }, 'Back to Today')));
            return;
          }
          editor(main, t);
        });
      });
    }
  };
})();
