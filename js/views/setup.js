/* Setup questions: the few answers a program is built from.
 *   #setup        start (or #setup/1 ... #setup/6)
 *   #setup/<n>?edit=1   change one answer, then back to #answers
 *   #answers      every answer at a glance; tap one to change it
 * Answers save as you go (private to you), then #program/preview shows the
 * recommended program. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var T = function () { return KD.config.training; };
  var STEPS = ['about', 'goal', 'experience', 'schedule', 'equipment', 'limits'];
  var TITLES = { about: 'About you', goal: 'Your main goal', experience: 'Your experience', schedule: 'Your week',
    equipment: 'Where you train', limits: 'Anything to go easy on?' };

  function units() { return KD.prefs.get('units'); }

  function choice(item, on, onpick) {
    return h('button.card.tap.choice' + (on ? '.on' : ''), { type: 'button', dataset: { value: item.id }, onclick: onpick },
      h('div.title', item.label), item.sub ? h('div.sub', item.sub) : null);
  }

  function seg(options, value, onpick) {
    var box = h('div.seg', { role: 'group' });
    function draw() {
      box.textContent = '';
      options.forEach(function (o) {
        box.appendChild(h('button' + (o[0] === value ? '.on' : ''), { type: 'button', dataset: { value: String(o[0]) },
          onclick: function () { value = o[0]; draw(); onpick(o[0]); } }, o[1]));
      });
    }
    draw();
    return box;
  }

  function num(name, value, attrs, onchange) {
    var el = h('input.text.num', Object.assign({ type: 'text', inputMode: 'decimal', name: name, value: value == null ? '' : value,
      onchange: function () { var n = parseFloat(String(el.value).replace(',', '.')); onchange(isNaN(n) ? null : n); } }, attrs || {}));
    return el;
  }

  function about(box, a, save) {
    var u = units();
    var year = num('birth-year', a.birth_year, { inputMode: 'numeric', placeholder: 'e.g. 1988', 'aria-label': 'Birth year' }, function (v) {
      save({ birth_year: v && v > 1900 && v <= new Date().getFullYear() - 10 ? Math.round(v) : null });
    });
    var weight = num('weight', a.weight_kg ? KD.units.toDisplay(a.weight_kg, u) : null, { placeholder: u === 'lb' ? 'e.g. 175' : 'e.g. 80', 'aria-label': 'Weight' }, function (v) {
      var kg = v ? KD.units.fromDisplay(v, u) : null;
      save({ weight_kg: kg && kg >= 20 && kg <= 400 ? Math.round(kg * 100) / 100 : null });
    });
    var height;
    if (u === 'lb') {
      var totalIn = a.height_cm ? Math.round(a.height_cm / 2.54) : null;
      var ft = num('height-ft', totalIn ? Math.floor(totalIn / 12) : null, { inputMode: 'numeric', placeholder: 'ft', 'aria-label': 'Height feet' }, setIn);
      var inch = num('height-in', totalIn ? totalIn % 12 : null, { inputMode: 'numeric', placeholder: 'in', 'aria-label': 'Height inches' }, setIn);
      function setIn() {
        var f = parseFloat(ft.value) || 0, i = parseFloat(inch.value) || 0;
        var cm = (f * 12 + i) * 2.54;
        save({ height_cm: cm >= 50 && cm <= 260 ? Math.round(cm * 10) / 10 : null });
      }
      height = h('div.pair', ft, h('span', 'ft'), inch, h('span', 'in'));
    } else {
      height = h('div.pair', num('height', a.height_cm, { inputMode: 'numeric', placeholder: 'e.g. 178', 'aria-label': 'Height in cm' }, function (v) {
        save({ height_cm: v && v >= 50 && v <= 260 ? v : null });
      }), h('span', 'cm'));
    }
    box.appendChild(h('section.form',
      h('p.sub', 'These set safe starting points. They are private: only you can see them. Sex is required; the rest you can skip.'),
      h('label', 'Birth year', year),
      h('div.label', 'Sex'),
      seg([['male', 'Male'], ['female', 'Female']], a.sex === 'male' || a.sex === 'female' ? a.sex : null, function (v) { save({ sex: v }); }),
      h('div.label', 'Height'), height,
      h('label', 'Weight (' + KD.units.label(u) + ')', h('div.pair', weight, h('span', KD.units.label(u))))));
  }

  function pickList(box, list, value, onpick) {
    box.appendChild(h('div.choices', list.map(function (g) {
      return choice(g, g.id === value, function () { onpick(g.id); });
    })));
  }

  function schedule(box, a, save) {
    box.appendChild(h('section.form',
      h('div.label', 'Days a week you can train'),
      seg(T().daysChoices.map(function (d) { return [d, String(d)]; }), a.days_per_week || 3, function (v) { save({ days_per_week: v }); }),
      h('p.hint', 'Pick what you can keep up on a busy week. You can always do more.'),
      h('div.label', 'Minutes per workout'),
      seg(T().minutesChoices.map(function (m) { return [m, String(m)]; }), a.session_minutes || 45, function (v) { save({ session_minutes: v }); })));
    if (!a.days_per_week || !a.session_minutes) save({ days_per_week: a.days_per_week || 3, session_minutes: a.session_minutes || 45 });
  }

  function equipment(box, a, save) {
    var have = {};
    (a.equipment || []).forEach(function (e) { have[e] = true; });
    var place = KD.athlete.placeOf(a.equipment);
    var list = h('div.choices');
    var extras = h('div.tags.toggles');
    function draw() {
      list.textContent = '';
      T().places.forEach(function (p) {
        list.appendChild(choice(p, p.id === place, function () {
          place = p.id; have = {};
          p.equipment.forEach(function (e) { have[e] = true; });
          commit(); draw();
        }));
      });
      extras.textContent = '';
      T().extras.forEach(function (e) {
        extras.appendChild(h('button.tag' + (have[e] ? '.on' : ''), { type: 'button', dataset: { value: e },
          onclick: function () { if (have[e]) delete have[e]; else have[e] = true; have.none = true; commit(); draw(); } },
        e === 'pullup bar' ? 'Pull-up bar' : KD.equipLabel(e)));
      });
    }
    function commit() { save({ equipment: Object.keys(have) }); }
    draw();
    box.appendChild(list);
    box.appendChild(h('section', h('div.label', 'Also have'), extras));
  }

  function limits(box, a, save) {
    var on = {};
    (a.limits || []).forEach(function (l) { on[l] = true; });
    var tags = h('div.tags.toggles');
    function draw() {
      tags.textContent = '';
      T().limits.forEach(function (l) {
        tags.appendChild(h('button.tag' + (on[l.id] ? '.on' : ''), { type: 'button', dataset: { value: l.id },
          onclick: function () { if (on[l.id]) delete on[l.id]; else on[l.id] = true; save({ limits: Object.keys(on) }); draw(); } }, l.label));
      });
    }
    draw();
    box.appendChild(h('section.form',
      h('p.sub', 'Kindred leaves out exercises that are hard on these areas and picks gentler ones. This is not medical advice: if something hurts, stop and check with a professional.'),
      tags,
      h('p.hint', 'Nothing to add? Just continue.')));
  }

  function label(list, id) { var x = list.filter(function (g) { return g.id === id; })[0]; return x ? x.label : null; }

  /* One line per step, in plain words. */
  function summary(step, a) {
    var u = units();
    if (step === 'about') {
      var parts = [];
      if (a.birth_year) parts.push('Born ' + a.birth_year);
      if (a.sex) parts.push(KD.cap(a.sex));
      if (a.height_cm) {
        if (u === 'lb') { var t = Math.round(a.height_cm / 2.54); parts.push(Math.floor(t / 12) + ' ft ' + (t % 12) + ' in'); }
        else parts.push(Math.round(a.height_cm) + ' cm');
      }
      if (a.weight_kg) parts.push(KD.units.format(a.weight_kg, u));
      return parts.join(' · ');
    }
    if (step === 'goal') return label(T().goals, a.goal);
    if (step === 'experience') return label(T().experience, a.experience);
    if (step === 'schedule') return a.days_per_week ? a.days_per_week + ' days a week · ' + (a.session_minutes || 45) + ' min each' : null;
    if (step === 'equipment') {
      var place = label(T().places, KD.athlete.placeOf(a.equipment));
      var extra = T().extras.filter(function (e) { return (a.equipment || []).indexOf(e) >= 0; }).map(function (e) { return e === 'pullup bar' ? 'Pull-up bar' : KD.equipLabel(e); });
      return [place].concat(extra).filter(Boolean).join(' · ') || null;
    }
    if (step === 'limits') return (a.limits || []).length ? a.limits.map(function (l) { return label(T().limits, l) || l; }).join(', ') : 'Nothing to go easy on';
    return null;
  }

  KD.views.answers = {
    render: function (main) {
      return Promise.all([KD.athlete.get(), KD.programs.active()]).then(function (r) {
        var a = r[0] || { equipment: [], limits: [] };
        main.appendChild(h('header.page', h('a.back', { href: '#me' }, 'Profile'), h('h1', 'Setup answers'),
          h('p.sub', 'Private to you. Tap one to change it.')));
        main.appendChild(h('div.list.answers#answers-list', STEPS.map(function (step, i) {
          var val = summary(step, a);
          return h('a.item.tap.answer', { href: KD.nav.href('setup', String(i + 1), { edit: 1 }), dataset: { step: step } },
            h('div.body', h('div.label', TITLES[step]), h('div.title' + (val ? '' : '.missing'), val || 'Not answered yet')),
            h('span.chev', '\u203a'));
        })));
        if (r[1]) main.appendChild(h('p.hint#answers-note', 'Your current program keeps going as it is. New answers shape your next phase, or you can build a fresh program from them.'));
        main.appendChild(h('section.actions',
          r[1] ? h('a.btn.wide#rebuild', { href: KD.nav.href('program', 'preview') }, 'Build a program from these answers') : null,
          h('a.btn.wide#start-over', { href: KD.nav.href('setup', '1') }, 'Start over from the first question')));
      });
    }
  };

  KD.views.setup = {
    render: function (main, route) {
      var n = Math.max(1, Math.min(STEPS.length, parseInt(route.arg, 10) || 1));
      var step = STEPS[n - 1];
      var q = route.query || {};
      return KD.athlete.get().then(function (a) {
        a = a || { equipment: [], limits: [] };
        var nextBtn;
        function save(fields) {
          Object.assign(a, fields);
          if (nextBtn) nextBtn.disabled = !ready();
          return KD.athlete.save(fields);
        }
        function ready() {
          if (step === 'about') return a.sex === 'male' || a.sex === 'female';
          if (step === 'goal') return !!a.goal;
          if (step === 'experience') return !!a.experience;
          if (step === 'equipment') return !!(a.equipment && a.equipment.length);
          return true;
        }
        function go(i) {
          if (q.edit) return KD.nav.back();
          if (i > STEPS.length) return KD.nav.go('program', 'preview');
          KD.nav.go('setup', String(i), q.welcome ? { welcome: 1 } : null);
        }

        if (q.edit) {
          main.appendChild(h('header.page', h('a.back', { href: '#answers' }, 'Setup answers'), h('h1', TITLES[step])));
        } else main.appendChild(h('header.page',
          n > 1 ? h('a.back', { href: KD.nav.href('setup', String(n - 1), q.welcome ? { welcome: 1 } : null) }, 'Back')
            : h('a.back', { href: '#today', dataset: q.welcome ? { go: '1' } : null }, q.welcome ? 'Skip for now' : 'Home'),
          h('div.label', 'Step ' + n + ' of ' + STEPS.length),
          h('h1', TITLES[step])));
        if (!q.edit) main.appendChild(h('div.progress.steps', STEPS.map(function (s, i) {
          return h('div.seg', h('div.fill', { style: { width: i < n ? '100%' : '0%' } }));
        })));

        var box = h('div.setupstep#setup-' + step);
        main.appendChild(box);
        if (step === 'about') about(box, a, save);
        if (step === 'goal') pickList(box, T().goals, a.goal, function (v) { save({ goal: v }).then(function () { go(n + 1); }); });
        if (step === 'experience') pickList(box, T().experience, a.experience, function (v) { save({ experience: v }).then(function () { go(n + 1); }); });
        if (step === 'schedule') schedule(box, a, save);
        if (step === 'equipment') equipment(box, a, save);
        if (step === 'limits') limits(box, a, save);

        nextBtn = h('button.btn.primary.big.wide#setup-next', { disabled: !ready(), onclick: function () {
          // Number inputs save on change; give a focused one the chance first.
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
          setTimeout(function () { go(n + 1); }, 0);
        } }, q.edit ? 'Done' : n === STEPS.length ? 'See my plan' : 'Continue');
        main.appendChild(h('div.startbar', nextBtn));
      });
    }
  };
})();
