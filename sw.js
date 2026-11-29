/* LYRA's service worker: the app opens and keeps working without a connection.

   - The app itself (HTML, CSS, scripts, icons): network first, so a deploy
     shows up on the next load; the last copy when the network is down or
     slower than 4 s (it is then refreshed in the background).
   - /api/music answers (song lists, playlists, artists): the same, with 8 s,
     so Home and your lists still show offline. The newest 300 are kept.
   - Fonts: kept once fetched.
   - Never stored: the songs themselves (streams come from JioSaavn), the
     mood reader (POST /api/mood) and anything from other sites.

   Encore's learning and the full history live in the page (localStorage and
   IndexedDB), so plays are recorded and learned from offline as well. */
'use strict';

var SHELL_CACHE = 'lyra-shell', API_CACHE = 'lyra-api', FONT_CACHE = 'lyra-fonts';
var SHELL_WAIT = 4000, API_WAIT = 8000, API_MAX = 300;

// every file index.html loads (tests/offline.test.js checks this list)
var SHELL = [
  './', 'css/style.css', 'manifest.webmanifest', 'favicon.ico',
  'img/favicon.png', 'img/apple-touch-icon.png', 'img/icon-192.png', 'img/icon-512.png',
  'js/config.js', 'js/tracks.js', 'js/engine.js', 'js/api.js', 'js/player.js', 'js/store.js', 'js/taste.js',
  'js/encore/dsp.js', 'js/encore/dsp-worker.js', 'js/encore/profile.js', 'js/encore/model.js',
  'js/encore/history.js', 'js/encore/archive.js', 'js/encore/features.js', 'js/encore/signals.js',
  'js/encore/mood.js', 'js/encore/encore.js', 'js/encore/ui.js',
  'js/pages.js', 'js/playlists.js', 'js/app.js'
];

self.addEventListener('install', function (e) {
  // one file failing (a flaky network) doesn't stop the rest; it is fetched again when used
  e.waitUntil(caches.open(SHELL_CACHE).then(function (cache) {
    return Promise.all(SHELL.map(function (u) {
      var req = new Request(u, { cache: 'reload' });
      return fetch(req).then(function (res) { if (res.ok) return cache.put(req, res); }).catch(function () { /* later */ });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  var keep = [SHELL_CACHE, API_CACHE, FONT_CACHE];
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return keep.indexOf(k) < 0; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.indexOf('/api/music') === 0) { e.respondWith(fresh(e, API_CACHE, API_WAIT)); return; }
    if (url.pathname.indexOf('/api/') === 0) return;                         // live only
    e.respondWith(fresh(e, SHELL_CACHE, SHELL_WAIT, req.mode === 'navigate'));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(kept(req, FONT_CACHE));
});

function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* Network first. The network's answer wins if it is good and arrives within
   `ms`; otherwise the kept copy. Without a kept copy, wait for the network.
   A page load with no copy of its own falls back to the app's start page. */
function fresh(e, name, ms, page) {
  var req = e.request, net = fetch(req);
  // keep the network's answer (even when the kept copy was served first); registered
  // now, while the event is still open
  e.waitUntil(net.then(function (res) {
    if (!res || !res.ok || res.type !== 'basic') return null;
    var copy = res.clone();
    return caches.open(name).then(function (cache) {
      return cache.put(req, copy).then(function () { return name === API_CACHE ? trim(cache, API_MAX) : null; });
    });
  }).catch(function () { /* offline or full */ }));
  return caches.open(name).then(function (cache) {
    return cache.match(req).then(function (hit) { return hit || (page ? cache.match('./') : null); });
  }).then(function (hit) {
    if (!hit) return net.catch(function () { return offline(page); });
    var good = net.then(function (res) { return res && res.ok ? res : hit; }, function () { return hit; });
    return Promise.race([good, wait(ms).then(function () { return hit; })]);
  });
}

// cache first (fonts never change at the same address)
function kept(req, name) {
  return caches.open(name).then(function (cache) {
    return cache.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()).catch(function () { /* full */ });
        return res;
      });
    });
  });
}

function trim(cache, max) {
  return cache.keys().then(function (keys) {
    return Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map(function (k) { return cache.delete(k); }));
  });
}

function offline(page) {
  if (page) return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>LYRA</title>' +
    '<p style="font:16px system-ui;padding:24px">LYRA needs a connection the first time it opens. Connect once, and it opens without one after that.</p>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  return new Response(JSON.stringify({ success: false, message: 'Offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
}
