/* The on-screen keyboard, mostly for iOS.
 *
 * In the installed app, iOS shrinks the page while the keyboard is up and
 * does not always put it back: fixed bars (the tabs, the mini player) can be
 * left floating mid-screen after the keyboard goes, especially when you move
 * to another screen while typing. So:
 *  - while a text field has focus, body.kb-open hides the tab bar and mini
 *    player, like a native app;
 *  - leaving a screen closes the keyboard first;
 *  - when the keyboard goes, the page is nudged so iOS lays fixed bars out
 *    against the full screen again.
 *
 * KD.autosize(textarea, max) grows a text box with its text without moving
 * the page (resetting its height first would shrink the page for a moment,
 * and iOS scrolls when that happens).
 */
(function () {
  var KD = window.KD;
  var FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="number"], input[type="tel"], input[type="url"], input[type="password"], [contenteditable="true"]';

  function isField(el) { return !!(el && el.matches && el.matches(FIELD)); }

  /* Make iOS lay out fixed bars again: a scroll to where we already are. */
  function nudge() {
    requestAnimationFrame(function () {
      window.scrollTo(window.scrollX, window.scrollY);
    });
  }

  function settle() {
    setTimeout(function () {
      if (isField(document.activeElement)) return;
      document.body.classList.remove('kb-open');
      nudge();
    }, 60);
  }

  KD.keyboard = {
    init: function () {
      document.addEventListener('focusin', function (e) { if (isField(e.target)) document.body.classList.add('kb-open'); });
      document.addEventListener('focusout', function (e) { if (isField(e.target)) settle(); });
      // Moving to another screen while typing: put the keyboard away first.
      window.addEventListener('hashchange', function () {
        if (isField(document.activeElement)) document.activeElement.blur();
        settle();
      });
      // The keyboard went away without a blur (dismissed by iOS).
      var vv = window.visualViewport;
      if (vv) {
        var full = vv.height;
        vv.addEventListener('resize', function () {
          if (vv.height >= full - 40) { full = Math.max(full, vv.height); if (!isField(document.activeElement)) settle(); else nudge(); }
        });
      }
    },
    isField: isField
  };

  KD.autosize = function (el, max) {
    function fit() {
      var y = window.scrollY;
      el.style.height = 'auto';
      var want = Math.min(max || 200, el.scrollHeight + (el.offsetHeight - el.clientHeight));
      el.style.height = Math.max(want, 0) + 'px';
      // Keep the page where it was, so the line you type stays put.
      if (window.scrollY !== y) window.scrollTo(window.scrollX, y);
    }
    el.addEventListener('input', fit);
    el.fit = fit;
    return el;
  };
})();
