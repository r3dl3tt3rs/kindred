/* Weights are stored in kilograms and shown in the user's units. */
(function () {
  var KD = window.KD;
  var LB = 2.20462262;

  function round(n, step) { return Math.round(n / step) * step; }

  KD.units = {
    label: function (units) { return units === 'lb' ? 'lb' : 'kg'; },

    /* kg -> number in display units, rounded to 0.1 */
    toDisplay: function (kg, units) {
      if (kg == null || kg === '') return null;
      var v = units === 'lb' ? kg * LB : kg;
      return Math.round(v * 10) / 10;
    },
    /* number in display units -> kg (kept precise so lb round-trips) */
    fromDisplay: function (value, units) {
      if (value == null || value === '' || isNaN(value)) return null;
      var v = Number(value);
      return units === 'lb' ? v / LB : v;
    },
    format: function (kg, units) {
      var v = KD.units.toDisplay(kg, units);
      if (v == null) return '';
      return (Number.isInteger(v) ? v : v.toFixed(1)) + ' ' + KD.units.label(units);
    },
    /* Total kg lifted, shown in units without decimals. */
    /* Height from centimetres: feet and inches with lb, else cm. */
    formatHeight: function (cm, units) {
      if (!cm) return '';
      if (units === 'lb') { var t = Math.round(cm / 2.54); return Math.floor(t / 12) + ' ft ' + (t % 12) + ' in'; }
      return Math.round(cm) + ' cm';
    },
    formatVolume: function (kg, units) {
      var v = KD.units.toDisplay(kg, units) || 0;
      return Math.round(v).toLocaleString() + ' ' + KD.units.label(units);
    },
    round: round
  };
})();
