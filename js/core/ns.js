/* One namespace for the whole app: window.KD. Loaded first. */
(function () {
  var KD = window.KD = window.KD || {};
  KD.views = KD.views || {};

  KD.util = {
    uuid: function () {
      if (crypto.randomUUID) return crypto.randomUUID();
      var b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
      var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
      return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
    },
    nowIso: function (ms) { return new Date(ms == null ? Date.now() : ms).toISOString(); },
    ms: function (iso) { return iso ? Date.parse(iso) : null; },

    /* 3725 -> "1:02:05", 65 -> "1:05" */
    clock: function (seconds) {
      var s = Math.max(0, Math.round(seconds || 0));
      var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
      var mm = h ? String(m).padStart(2, '0') : String(m);
      return (h ? h + ':' : '') + mm + ':' + String(r).padStart(2, '0');
    },
    /* 3725 -> "1 h 2 min", 300 -> "5 min" */
    duration: function (seconds) {
      var m = Math.round((seconds || 0) / 60);
      if (m < 60) return m + ' min';
      return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
    },
    date: function (iso) {
      return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    },
    time: function (iso) {
      return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    },
    /* Owner-facing text never carries em dashes (I-Net rule). */
    noDash: function (s) { return String(s).replace(/\s*—\s*/g, ', '); },
    debounce: function (fn, wait) {
      var t;
      return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, wait); };
    }
  };
})();
