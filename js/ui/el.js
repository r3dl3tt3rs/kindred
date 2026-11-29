/* Element builder. Text is always set as text, never as HTML.
 *   KD.h('button.big.primary', { onclick: fn }, 'Done set')
 */
(function () {
  var KD = window.KD;

  KD.h = function (sel, attrs) {
    var m = sel.split(/(?=[.#])/);
    var el = document.createElement(m[0] || 'div');
    m.slice(1).forEach(function (p) {
      if (p[0] === '.') el.classList.add(p.slice(1));
      else if (p[0] === '#') el.id = p.slice(1);
    });
    var kids = Array.prototype.slice.call(arguments, 2);
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'object') {
        // Custom properties (--name) need setProperty; the rest assign directly.
        Object.keys(v).forEach(function (p) { if (p.indexOf('--') === 0) el.style.setProperty(p, v[p]); else el.style[p] = v[p]; });
      }
      else if (k in el && k !== 'list' && k !== 'type') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    (function add(list) {
      list.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) add(c);
        else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
      });
    })(kids);
    return el;
  };

  /* Short toast at the bottom of the screen. actions: [{ label, fn }] adds
   * buttons (like Undo) and keeps it up a little longer. */
  KD.toast = function (text, actions) {
    document.querySelectorAll('.toast.act').forEach(function (x) { x.remove(); });
    var t = KD.h('div.toast' + (actions ? '.act' : ''), { role: 'status' }, KD.h('span', text),
      (actions || []).map(function (a) {
        return KD.h('button.toast-btn', { type: 'button', dataset: { action: a.id || '' }, onclick: function () { t.remove(); a.fn(); } }, a.label);
      }));
    document.body.appendChild(t);
    var ms = actions ? 5000 : 1800;
    setTimeout(function () { t.classList.add('out'); }, ms);
    setTimeout(function () { t.remove(); }, ms + 500);
  };

  KD.cap = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; };
  KD.equipLabel = function (e) { return KD.config.equipmentLabels[e] || KD.cap(e); };
})();
