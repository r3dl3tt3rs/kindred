/* Editing one program workout before or during it: add an exercise (this
 * workout only, or every week of the phase), drag to reorder, take one out.
 * Used by the day screen, the workout overview and the workout sheet; the
 * changes live in KD.programs (phase.edits) and reach a running workout too.
 *
 *   KD.reorder(list, onmove(from, to))   drag rows by their .grip (mark it data-noswipe)
 *   KD.dayPlan.list(p, w, d, items, row, done)   an editable list
 *   KD.dayPlan.addHref(p, w, d)          library link that adds to this workout
 *   KD.dayPlan.askAdd(p, w, d, key, stay)   "Just this workout" or "Every week"
 * The ⋯ menu also offers Swap exercise (js/ui/swap.js). */
(function () {
  var KD = window.KD;
  var h = KD.h;

  /* Drag rows of a list by their handle. Other rows slide out of the way. */
  KD.reorder = function (list, onmove) {
    list.addEventListener('pointerdown', function (e) {
      var grip = e.target.closest('.grip');
      if (!grip || !list.contains(grip) || (e.button && e.button !== 0)) return;
      var rows = Array.prototype.slice.call(list.children);
      var row = rows.filter(function (r) { return r.contains(grip); })[0];
      if (!row || rows.length < 2) return;
      e.preventDefault();
      var from = rows.indexOf(row), to = from;
      var rects = rows.map(function (r) { return r.getBoundingClientRect(); });
      var step = rects[1].top - rects[0].top;
      var y0 = e.clientY;
      try { grip.setPointerCapture(e.pointerId); } catch (x) {}
      list.classList.add('reordering');
      row.classList.add('lifting');
      KD.haptic && KD.haptic('light');

      function move(ev) {
        var dy = ev.clientY - y0;
        row.style.transform = 'translateY(' + dy + 'px)';
        var mid = rects[from].top + rects[from].height / 2 + dy;
        to = from;
        rects.forEach(function (r, i) {
          var c = r.top + r.height / 2;
          if (i < from && mid < c) to = Math.min(to, i);
          if (i > from && mid > c) to = Math.max(to, i);
        });
        rows.forEach(function (r, i) {
          if (i === from) return;
          var sh = from < to && i > from && i <= to ? -step : from > to && i < from && i >= to ? step : 0;
          r.style.transform = sh ? 'translateY(' + sh + 'px)' : '';
        });
      }
      function up() {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        list.classList.remove('reordering');
        row.classList.remove('lifting');
        rows.forEach(function (r) { r.style.transform = ''; });
        if (to !== from) { KD.haptic && KD.haptic('light'); onmove(from, to); }
      }
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    return list;
  };

  function dayName(p, d) { return p.data.phase.days[d].name; }

  var D = KD.dayPlan = {
    addHref: function (p, w, d) {
      return KD.nav.href('library', null, { day: p.id + ':' + w + ':' + d });
    },

    /* Ask where an added exercise goes, then add it. Resolves true once added. */
    askAdd: function (p, w, d, key, stay) {
      var ex = KD.library.get(key);
      return new Promise(function (resolve) {
        function go(every) {
          KD.programs.addExercise(p, w, d, key, every, stay).then(function () {
            KD.toast(every ? 'Added to every ' + dayName(p, d) + ' workout' : 'Added to this workout');
            resolve(true);
          });
        }
        KD.sheet({
          onclose: function (picked) { if (!picked) resolve(false); },
          title: 'Add ' + (ex ? ex.name : 'exercise'),
          sub: 'It goes at the end. Drag it to move it.',
          actions: [
            { id: 'today', label: 'Just this workout', fn: function () { go(false); } },
            { id: 'every', label: 'Every ' + dayName(p, d) + ' in this phase', fn: function () { go(true); } }
          ]
        });
      });
    },

    /* Long-press or ⋯ on an exercise: move it to the start, or take it out. */
    menu: function (p, w, d, items, i, done) {
      var it = items[i];
      var ids = items.map(function (x) { return x.plan_item_id; });
      function order(j) {
        ids.splice(i, 1); ids.splice(j, 0, it.plan_item_id);
        KD.programs.reorder(p, w, d, ids).then(done);
      }
      KD.sheet({
        title: it.name,
        actions: [
          i > 0 ? { id: 'first', label: 'Move to the start', fn: function () { order(0); } } : null,
          i < items.length - 1 ? { id: 'last', label: 'Move to the end', fn: function () { order(items.length - 1); } } : null,
          { id: 'swap', label: 'Swap exercise', fn: function () { KD.swap.day(p, w, d, it, done); } },
          { id: 'remove', danger: true,
            label: it.added === 'every' ? 'Remove from every ' + dayName(p, d) : it.added ? 'Remove' : 'Leave out of this workout',
            fn: function () { KD.programs.removeItem(p, w, d, it.plan_item_id).then(done); } }
        ]
      });
    },

    /* An editable list: row(it, i) draws an exercise; done() redraws after a change. */
    list: function (p, w, d, items, row, done, tag) {
      tag = tag || 'ol';
      var list = h(tag + '.dayedit', items.map(function (it, i) {
        var body = row(it, i);
        // Hold the exercise (not the handle, which drags) for its options.
        KD.gestures.longPress(body, function () { D.menu(p, w, d, items, i, done); });
        return h((tag.indexOf('div') === 0 ? 'div' : 'li') + '.editrow' + (it.role === 'main' ? '.main' : ''), { dataset: { key: it.exercise_key } },
          h('span.grip', { 'aria-hidden': 'true', title: 'Drag to move', dataset: { noswipe: '1' } }, h('i'), h('i'), h('i')),
          body,
          h('button.iconbtn.more', { type: 'button', 'aria-label': 'Options for ' + it.name,
            onclick: function () { D.menu(p, w, d, items, i, done); } }, '⋯'));
      }));
      return KD.reorder(list, function (from, to) {
        var ids = items.map(function (x) { return x.plan_item_id; });
        var id = ids.splice(from, 1)[0];
        ids.splice(to, 0, id);
        KD.programs.reorder(p, w, d, ids).then(done);
      });
    },

    /* "Added for this workout" / "Added every week" / "Swapped in for X" */
    addedTag: function (it) {
      if (it.swapped) return h('span.chg.added.swapped', 'Swapped in for ' + it.swapped);
      return it.added ? h('span.chg.added', it.added === 'every' ? 'Added every week' : 'Added for this workout') : null;
    }
  };
})();
