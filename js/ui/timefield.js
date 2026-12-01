/* A time you can type: minutes and seconds side by side, − and + either side.
 *   KD.timeField({ label, value (seconds), onchange(seconds), name, min, compact })
 * Tap a box and type (the number is selected, so typing replaces it); − and +
 * step 15 s under 2 min, 30 s under 10 min, then a minute (KD.timer.step).
 * Seconds over 59 roll into minutes when you leave the box. compact draws it
 * in the plan editor's small style. el.value() reads it back. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  /* Select a box's number on tap so typing replaces it. iOS drops a select
   * made during focus, so it is made again a moment later unless a key has
   * already been typed. */
  KD.selectAll = function (inp) {
    var v = inp.value;
    try { inp.select(); } catch (e) { /* ok */ }
    setTimeout(function () { if (document.activeElement === inp && inp.value === v) { try { inp.select(); } catch (e) { /* ok */ } } }, 30);
  };

  function digits(v) { var n = parseInt(String(v).replace(/[^0-9]/g, ''), 10); return isNaN(n) ? 0 : n; }

  KD.timeField = function (o) {
    var label = o.label || 'Time', name = o.name || 'time', min = o.min || 0;
    var total = Math.max(min, Math.round(o.value || 0));
    var mIn = h('input.num.tf-m', { type: 'text', inputMode: 'numeric', name: name + '-min', autocomplete: 'off', 'aria-label': label + ', minutes' });
    var sIn = h('input.num.tf-s', { type: 'text', inputMode: 'numeric', name: name + '-sec', autocomplete: 'off', 'aria-label': label + ', seconds' });
    function show() { mIn.value = String(Math.floor(total / 60)); sIn.value = String(total % 60).padStart(2, '0'); }
    function read() { return digits(mIn.value) * 60 + digits(sIn.value); }
    function set(n, redraw) {
      total = Math.max(min, n);
      if (redraw) show();
      if (o.onchange) o.onchange(total);
    }
    [mIn, sIn].forEach(function (inp) {
      inp.addEventListener('focus', function () { KD.selectAll(inp); });
      inp.addEventListener('input', function () { set(read(), false); });
      inp.addEventListener('change', function () { set(read(), true); });
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); });
    });
    show();
    var unit = function (t) { return h('span.tf-unit', { 'aria-hidden': 'true' }, t); };
    var minus = h('button' + (o.compact ? '' : '.step'), { type: 'button', 'aria-label': 'Less ' + label, onclick: function () { set(KD.timer.step(read(), -1, min), true); } }, '−');
    var plus = h('button' + (o.compact ? '' : '.step'), { type: 'button', 'aria-label': 'More ' + label, onclick: function () { set(KD.timer.step(read(), 1, min), true); } }, '+');
    var box = o.compact ? h('div.tf-box', mIn, h('span.tf-sep', { 'aria-hidden': 'true' }, ':'), sIn)
      : h('div.tf-box', mIn, unit('min'), sIn, unit('s'));
    var el = o.compact
      ? h('div.mini.tf.compact', h('span.ml', label), h('div.mc', minus, box, plus))
      : h('div.stepper.tf', h('div.label', label), h('div.controls', minus, box, plus));
    el.value = function () { return read(); };
    return el;
  };
})();
