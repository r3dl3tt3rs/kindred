/* Kindred's voice: rotating lines for wins and cheers, so they never feel
 * canned. The pools live in KD.config.voice. A line is picked from a seed
 * (a goal or post id), so the same moment always reads the same way. */
(function () {
  var KD = window.KD;

  function hash(s) {
    var x = 0;
    s = String(s == null ? '' : s);
    for (var i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
    return x;
  }

  KD.voice = {
    hash: hash,
    /* One line from a pool by seed. pool: a key of KD.config.voice or a list. */
    pick: function (pool, seed) {
      var list = typeof pool === 'string' ? (KD.config.voice[pool] || []) : pool || [];
      if (!list.length) return '';
      return list[hash(seed) % list.length];
    },
    /* "Hell yeah. 100 kg bench." plus "Applause incoming." when friends see it. */
    win: function (seed, line, shared) {
      return KD.voice.pick('win', seed) + '. ' + (line ? line.replace(/\.$/, '') + '. ' : '') + (shared ? 'Applause incoming.' : '');
    }
  };
})();
