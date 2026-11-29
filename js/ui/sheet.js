/* Bottom sheets and a full-screen photo viewer.
 *   KD.sheet({ title, sub, actions: [{ label, danger, fn }] })   action sheet
 *   KD.viewer(urls, start)                                      photos, full screen
 * Both close with Cancel, a tap outside, Escape, the back button or a swipe down. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var open = null;

  function close() {
    if (!open) return;
    var o = open;
    open = null;
    o.wrap.classList.add('closing');
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    setTimeout(function () { o.wrap.remove(); }, 180);
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  /* Drag the panel down to dismiss. */
  function dragDown(panel) {
    var y0 = null, dy = 0;
    panel.addEventListener('touchstart', function (e) { if (e.target.closest('input, .controls, .ratechips')) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; panel.style.transition = 'none'; }, { passive: true });
    panel.addEventListener('touchmove', function (e) {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      if (dy > 0) { e.preventDefault(); panel.style.transform = 'translateY(' + dy + 'px)'; }
    }, { passive: false });
    panel.addEventListener('touchend', function () {
      panel.style.transition = '';
      if (dy > 90) close(); else panel.style.transform = '';
      y0 = null;
    });
  }

  function mount(wrap, panel) {
    close();
    document.body.appendChild(wrap);
    open = { wrap: wrap };
    document.addEventListener('keydown', onKey);
    // Navigating away (including swipe or browser back) closes it.
    setTimeout(function () { window.addEventListener('hashchange', close); }, 0);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    dragDown(panel);
  }

  KD.sheet = function (opts) {
    var panel = h('div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Options' },
      h('div.grabber'),
      opts.title ? h('div.sheet-title', opts.title) : null,
      opts.sub ? h('div.sheet-sub', opts.sub) : null,
      opts.body ? h('div.sheet-body', opts.body) : null,
      h('div.sheet-actions', opts.actions.filter(Boolean).map(function (a) {
        return h('button.sheet-btn' + (a.danger ? '.danger' : ''), { type: 'button', dataset: { action: a.id || '' }, onclick: function () {
          close();
          setTimeout(a.fn, 0);
        } }, a.label);
      })),
      h('button.sheet-btn.cancel', { type: 'button', onclick: close }, 'Cancel'));
    var wrap = h('div.sheet-wrap', panel);
    mount(wrap, panel);
    var first = panel.querySelector('.sheet-btn');
    if (first && !('ontouchstart' in window)) first.focus();
    return close;
  };
  KD.sheet.close = close;

  /* Ask before something that cannot be undone. */
  KD.confirm = function (title, label, fn) {
    return KD.sheet({ title: title, actions: [{ id: 'confirm', label: label, danger: true, fn: fn }] });
  };

  KD.viewer = function (urls, start) {
    var i = start || 0;
    var img = h('img', { src: urls[i], alt: '' });
    var dots = h('div.viewer-dots');
    function draw() {
      img.src = urls[i];
      dots.textContent = '';
      if (urls.length > 1) urls.forEach(function (u, k) { dots.appendChild(h('span' + (k === i ? '.on' : ''))); });
    }
    var panel = h('div.viewer', img, dots, h('button.viewer-close', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'));
    if (urls.length > 1) KD.gestures.swipe(img, {
      left: function () { i = (i + 1) % urls.length; draw(); },
      right: function () { i = (i - 1 + urls.length) % urls.length; draw(); }
    });
    img.addEventListener('click', close);
    draw();
    var wrap = h('div.sheet-wrap.dark', panel);
    mount(wrap, panel);
    return close;
  };
})();
