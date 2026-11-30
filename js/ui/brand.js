/* The Kindred lockup: the High five K, the name, the tagline and the line
 * under it. Shown where people meet Kindred (sign in, join) and in About. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  KD.brand = {
    tagline: 'Lift each other.',
    line: 'Fitness for you and your people.',
    /* opts: { small } for the compact row in Settings. */
    lockup: function (opts) {
      opts = opts || {};
      return h('div.brand' + (opts.small ? '.small' : '') + '#brand',
        h('img.brand-mark', { src: 'icons/icon.svg', alt: '', width: 64, height: 64 }),
        h('div.brand-text',
          h('div.brand-name', 'kindred'),
          h('div.brand-tag', KD.brand.tagline),
          h('div.brand-line', KD.brand.line)));
    }
  };
})();
