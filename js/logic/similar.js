/* Similar exercises, for Swap exercise. Pure rules, no DOM, no AI:
 *   KD.similar.rank(ex, list, opts) -> [{ ex, score, why }] best first
 * opts: {
 *   slot:     exercise keys listed for the same program slot, in order
 *   has:      equipment on hand ({ name: true }), or null for anything
 *   needs:    { source id: [equipment, any one of] } (KD.config.training.needs)
 *   avoid:    keys ruled out (limits, already in the workout)
 *   beginner: true to leave advanced moves out
 *   isTimed:  fn(ex) -> true for exercises counted in time
 *   points:   KD.config.swap.points
 * }
 * A candidate must be the same kind (timed or reps; a stretch only for a
 * stretch) and share a main muscle or the slot. Points rank the rest. */
(function () {
  var KD = window.KD;

  var STOP = { with: 1, the: 1, and: 1, on: 1, to: 1, a: 1, of: 1, one: 1, two: 1, arm: 1, leg: 1, grip: 1, medium: 1, wide: 1, close: 1 };
  function words(name) {
    var out = {};
    String(name || '').toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').forEach(function (w) {
      if (w.length > 2 && !STOP[w]) out[w.replace(/s$/, '')] = true;
    });
    return out;
  }
  function bare(key) { return String(key || '').replace(/^[^:]*:/, ''); }
  function stretch(ex) { return ex.category === 'mobility'; }

  var S = KD.similar = {
    /* Whether an exercise can be done with this equipment. */
    canDo: function (ex, has, needs) {
      if (!has) return true;
      var n = needs && needs[bare(ex.key)];
      return n ? n.some(function (e) { return has[e]; }) : ex.equipment.every(function (e) { return e === 'none' || has[e]; });
    },

    rank: function (ex, list, opts) {
      opts = opts || {};
      var P = opts.points || {};
      var timed = opts.isTimed ? !!opts.isTimed(ex) : false;
      var slot = opts.slot || [];
      var avoid = {};
      (opts.avoid || []).forEach(function (k) { avoid[k] = true; });
      var main = ex.primary_muscles[0];
      var mine = words(ex.name);
      var out = [];
      list.forEach(function (c) {
        if (c.key === ex.key || avoid[c.key]) return;
        if ((opts.isTimed ? !!opts.isTimed(c) : false) !== timed) return;
        if (stretch(c) !== stretch(ex)) return;
        if (opts.beginner && c.level === 'advanced') return;
        if (!S.canDo(c, opts.has, opts.needs)) return;
        var si = slot.indexOf(c.key);
        var shared = c.primary_muscles.filter(function (m) { return ex.primary_muscles.indexOf(m) >= 0; });
        if (si < 0 && !shared.length) return;
        var score = 0, why = [];
        if (si >= 0) { score += (P.slot || 0) - si; why.push('Same movement'); }
        if (c.primary_muscles[0] === main) score += P.mainMuscle || 0;
        else if (shared.length) score += P.otherMuscle || 0;
        if (c.force && c.force === ex.force) score += P.force || 0;
        if (c.mechanic && c.mechanic === ex.mechanic) score += P.mechanic || 0;
        if (c.equipment.join() === ex.equipment.join()) score += P.equipment || 0;
        var sec = c.secondary_muscles.filter(function (m) { return ex.secondary_muscles.indexOf(m) >= 0; }).length;
        score += Math.min(3, sec) * (P.secondary || 0);
        var w = Object.keys(words(c.name)).filter(function (x) { return mine[x]; }).length;
        score += Math.min(3, w) * (P.nameWord || 0);
        if (c.level === ex.level) score += P.level || 0;
        if (c.level === 'advanced') score += P.advanced || 0;
        if (!why.length) why.push(shared.length ? 'Works ' + shared.join(' and ') : 'Same movement');
        out.push({ ex: c, score: score, why: why[0] });
      });
      out.sort(function (a, b) { return b.score - a.score || (a.ex.name < b.ex.name ? -1 : 1); });
      return out;
    },

    /* The keys listed with this exercise in any program slot (config), in order. */
    slotOf: function (key, slots) {
      var id = bare(key), prefix = String(key).slice(0, String(key).length - id.length);
      var out = [];
      Object.keys(slots || {}).forEach(function (s) {
        var c = slots[s].candidates || [];
        if (c.indexOf(id) < 0) return;
        c.forEach(function (x) { if (out.indexOf(prefix + x) < 0) out.push(prefix + x); });
      });
      return out;
    }
  };
})();
