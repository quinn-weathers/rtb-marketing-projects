// Offline support: network first (so updates arrive right away), cached copy when offline.
const CACHE = 'rtb-teleprompter-v10';
const SHELL = [
  './', 'index.html', 'display.html', 'manifest.webmanifest',
  'css/fonts.css', 'css/prompter.css', 'css/app.css',
  'js/app.js', 'js/display.js', 'js/prompter.js', 'js/store.js', 'js/import.js', 'js/lock.js', 'js/voice.js',
  'vendor/mammoth.browser.min.js',
  'img/rtb-logo-dark-bg.png', 'img/rtb-bear-shield.svg', 'img/icon-180.png', 'img/icon-192.png', 'img/icon-512.png',
  'fonts/oswald-latin-400-normal.woff2', 'fonts/oswald-latin-500-normal.woff2', 'fonts/oswald-latin-600-normal.woff2',
  'fonts/oswald-latin-700-normal.woff2', 'fonts/roboto-latin-400-normal.woff2', 'fonts/roboto-latin-500-normal.woff2',
  'fonts/roboto-latin-700-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
