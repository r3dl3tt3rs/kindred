/* Service worker: caches the app shell and library so Kindred opens offline.
 * Bump CACHE with KD.VERSION (js/main.js) and version.json. */
var CACHE = 'kindred-0.34.0';
var IMAGES = 'kindred-images-v1';
var MAX_IMAGES = 400;

var SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'data/exercises.json',
  'data/starter-workouts.json',
  'vendor/supabase-2.119.0.js',
  'js/core/ns.js',
  'js/core/config.js',
  'js/core/training.js',
  'js/core/policy.js',
  'js/core/db.js',
  'js/core/prefs.js',
  'js/core/nav.js',
  'js/core/update.js',
  'js/core/cloud.js',
  'js/logic/timer.js',
  'js/logic/units.js',
  'js/logic/stats.js',
  'js/logic/plan.js',
  'js/logic/program.js',
  'js/logic/schedule.js',
  'js/logic/insights.js',
  'js/logic/goals.js',
  'js/logic/posts.js',
  'js/logic/voice.js',
  'js/logic/usage.js',
  'js/logic/similar.js',
  'js/ui/el.js',
  'js/ui/brand.js',
  'js/ui/feedback.js',
  'js/ui/week.js',
  'js/ui/avatar.js',
  'js/ui/gestures.js',
  'js/ui/keyboard.js',
  'js/ui/timefield.js',
  'js/ui/sheet.js',
  'js/ui/dayplan.js',
  'js/ui/swap.js',
  'js/ui/drawer.js',
  'js/ui/player.js',
  'js/ui/post.js',
  'js/features/library/free-exercise-db.js',
  'js/features/library.js',
  'js/features/workout.js',
  'js/features/plans.js',
  'js/features/athlete.js',
  'js/features/programs.js',
  'js/features/goals.js',
  'js/features/social.js',
  'js/features/notify.js',
  'js/features/chat.js',
  'js/features/sync.js',
  'js/features/account.js',
  'js/features/consent.js',
  'js/features/usage.js',
  'js/views/today.js',
  'js/views/library.js',
  'js/views/overview.js',
  'js/views/plan.js',
  'js/views/workout.js',
  'js/views/history.js',
  'js/views/settings.js',
  'js/views/account.js',
  'js/views/profile.js',
  'js/views/invites.js',
  'js/views/setup.js',
  'js/views/program.js',
  'js/views/day.js',
  'js/views/week.js',
  'js/views/stats.js',
  'js/views/goals.js',
  'js/views/me.js',
  'js/views/dashboard.js',
  'js/views/viz.js',
  'js/views/friends.js',
  'js/views/post.js',
  'js/views/person.js',
  'js/views/insights.js',
  'js/views/drill.js',
  'js/views/welcome.js',
  'js/views/join.js',
  'js/views/privacy.js',
  'js/views/members.js',
  'js/views/notifications.js',
  'js/views/chat.js',
  'js/main.js'
];

self.addEventListener('install', function (e) {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages allows 10
  // minutes), so a new version never gets stored with old files inside it.
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== IMAGES; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function trim(cache) {
  cache.keys().then(function (keys) {
    if (keys.length > MAX_IMAGES) Promise.all(keys.slice(0, keys.length - MAX_IMAGES).map(function (k) { return cache.delete(k); }));
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  // Exercise images: cache on first view, so recent ones work offline.
  if (url.hostname === 'raw.githubusercontent.com' && /\.(jpe?g|png|gif|webp)$/i.test(url.pathname)) {
    e.respondWith(caches.open(IMAGES).then(function (c) {
      return c.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trim(c); }
          return res;
        });
      });
    }));
    return;
  }

  if (url.origin !== location.origin) return;

  // version.json always goes to the network so updates are seen.
  if (url.pathname.endsWith('/version.json')) return;

  // App shell: cache first, then network (and keep a copy).
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      if (req.mode === 'navigate') return caches.match('index.html');
      throw new Error('offline');
    });
  }));
});
