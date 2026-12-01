/* Welcome to Kindred: a short animated intro, swiped card by card.
 *   #welcome?next=profile[&setup=1]   after joining, then on to profile setup
 *   #welcome                          replayed from Settings; done goes back
 *
 * The words live in KD.config.intro (one entry per card), so the intro can
 * change without touching this file. Each card's drawing is plain HTML and
 * CSS (art below), animated only while its card is on screen; with reduced
 * motion the drawings show their final state. Finishing or skipping records
 * the intro version in prefs (introSeen, synced), so it shows once per account. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* Drawings, one per kind of card. Generic content only, no real people. */
  var art = {
    brand: function () {
      return h('div.ia.ia-brand',
        h('span.ia-ring'), h('span.ia-ring.r2'),
        h('img.ia-mark', { src: 'icons/icon.svg', alt: '', width: 120, height: 120 }));
    },
    week: function () {
      var days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
      var on = { 0: 'Push', 2: 'Pull', 4: 'Legs' };
      var n = 0;
      return h('div.ia.ia-week',
        h('div.ia-days', days.map(function (d, i) {
          var lift = on[i];
          return h('div.ia-day' + (lift ? '.on' : ''), { style: lift ? { '--i': n++ } : null },
            h('span.ia-dl', d), h('span.ia-dot'), lift ? h('span.ia-lift', lift) : null);
        })),
        h('div.ia-chip.up', { style: { '--i': 3 } }, h('span.ia-arrow', '↑'), 'Up from last week'));
    },
    log: function () {
      return h('div.ia.ia-log',
        h('div.ia-card',
          h('div.ia-ex', 'Bench press'),
          [1, 2, 3].map(function (n) {
            return h('div.ia-set', { style: { '--i': n - 1 } },
              h('span', 'Set ' + n), h('span.ia-reps', '8 reps'), h('span.ia-check', '✓'));
          })),
        h('div.ia-rest',
          h('span.ia-clock'),
          h('span.ia-rest-t', 'Rest')));
    },
    cheer: function () {
      return h('div.ia.ia-cheer',
        h('div.ia-card',
          h('div.ia-who', h('span.ia-av'), h('div', h('div.ia-line.w60'), h('div.ia-line.w35.muted'))),
          h('div.ia-post', 'Leg day done. 5 lifts, 18 sets.'),
          h('div.ia-likes', h('span.ia-heart', '♥'), h('span.ia-count', 'Cheers'))),
        [0, 1, 2].map(function (n) { return h('span.ia-float', { style: { '--i': n } }, '♥'); }));
    },
    bars: function () {
      var hs = [34, 42, 40, 52, 58, 66, 80];
      return h('div.ia.ia-bars',
        h('div.ia-chart', hs.map(function (v, i) {
          return h('span.ia-bar' + (i === hs.length - 1 ? '.best' : ''), { style: { '--h': v + '%', '--i': i } });
        })),
        h('div.ia-chip.best', { style: { '--i': 7 } }, 'New best'));
    }
  };

  KD.views.welcome = {
    bare: true,    // full screen: no top bar, no tabs (css: body[data-view="welcome"])
    art: art,
    render: function (main, route) {
      var cfg = KD.config.intro;
      var slides = cfg.slides;
      var q = route.query || {};
      var at = 0, left = false;

      function finish(how) {
        if (left) return;
        left = true;
        KD.usage.track(how === 'skip' ? 'intro_skip' : 'intro_done', { card: at + 1, of: slides.length });
        var save = (KD.prefs.get('introSeen') || 0) < cfg.version ? KD.prefs.set('introSeen', cfg.version) : Promise.resolve();
        save.catch(function (e) { console.warn(e); });
        if (q.next === 'profile') KD.nav.go('profile', null, { welcome: 1, next: q.setup ? 'setup' : '' }, true);
        else KD.nav.back();
      }

      var track = h('div.intro-track', { dataset: { noswipe: '1' }, tabIndex: 0, 'aria-roledescription': 'carousel', 'aria-label': 'Welcome to Kindred' },
        slides.map(function (s, i) {
          var make = art[s.art];
          return h('section.intro-slide', { dataset: { id: s.id }, 'aria-roledescription': 'slide', 'aria-label': (i + 1) + ' of ' + slides.length },
            h('div.intro-art', make ? make() : null),
            h('div.intro-words',
              h(i === 0 ? 'h1' : 'h2', s.title),
              s.tag ? h('p.intro-tag', s.tag) : null,
              h('p.intro-body', s.body)));
        }));
      var dots = h('div.intro-dots', { 'aria-hidden': 'true' }, slides.map(function () { return h('span'); }));
      var next = h('button.btn.primary.big.wide#intro-next', { type: 'button', onclick: function () {
        if (at >= slides.length - 1) finish('done'); else go(at + 1);
      } }, cfg.next);
      var skip = h('button.link#intro-skip', { type: 'button', onclick: function () { finish('skip'); } }, cfg.skip);

      function show(i) {
        at = i;
        Array.prototype.forEach.call(track.children, function (el, n) {
          el.classList.toggle('on', n === i);
          el.inert = n !== i;
        });
        Array.prototype.forEach.call(dots.children, function (d, n) { d.classList.toggle('on', n === i); });
        var last = i === slides.length - 1;
        next.textContent = last ? cfg.done : cfg.next;
        skip.style.visibility = last ? 'hidden' : '';
      }
      function go(i) {
        i = Math.max(0, Math.min(slides.length - 1, i));
        track.scrollTo({ left: i * track.clientWidth, behavior: reduced() ? 'auto' : 'smooth' });
        show(i);
      }
      var tick = false;
      track.addEventListener('scroll', function () {
        if (tick) return;
        tick = true;
        requestAnimationFrame(function () {
          tick = false;
          var i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
          if (i !== at && i >= 0 && i < slides.length) show(i);
        });
      }, { passive: true });
      track.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
      });

      main.appendChild(h('div.intro#intro',
        h('div.intro-top', h('span.intro-name', 'kindred'), skip),
        track,
        h('div.intro-foot', dots, next)));
      show(0);
      requestAnimationFrame(function () { track.focus({ preventScroll: true }); });
    }
  };
})();
