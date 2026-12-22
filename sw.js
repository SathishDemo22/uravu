/* Uravu service worker: the app opens from files saved on the phone, so a weak signal never holds it up.
   You MUST change VERSION whenever you publish: phones keep the saved files until they see a new VERSION. */
const VERSION = 'uravu-2026-12-22-2';
const SHELL = [
  './', './index.html', './privacy.html', './manifest.webmanifest', './css/app.css', './config.js', './vendor/supabase.js',
  './js/core.js', './js/data.js', './js/views.js', './js/tree.js', './js/person.js', './js/pages.js', './js/shell.js', './js/cloud.js', './js/account.js', './js/remind.js', './js/main.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
];
const FONT_CACHE = 'uravu-fonts';

// A new version waits until the open app is closed (or asks for it, see js/main.js), so a page never runs a mix of old and new files
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('message', e => { if (e.data === 'take-over') self.skipWaiting(); });

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== FONT_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Saved files first; the network only when one is missing. On localhost the network comes first, so edits show at once.
const DEV = self.location.hostname === 'localhost';
const shellFile = (req, key) => DEV ? networkFirst(req, key) : caches.open(VERSION).then(c => c.match(key, { ignoreSearch: true })).then(hit => hit || networkFirst(req, key));
const networkFirst = (req, key) => fetch(req).then(res => {
  if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(key, copy)); }
  return res;
}).catch(() => caches.match(key, { ignoreSearch: true }));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The page itself
  if (req.mode === 'navigate') {
    e.respondWith(/\/privacy(\.html)?$/.test(url.pathname) ? shellFile(req, './privacy.html') : shellFile(req, './index.html').then(r => r || caches.match('./')));
    return;
  }

  // Google Fonts: keep a copy once downloaded
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONT_CACHE).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }).catch(() => hit);
      return url.hostname === 'fonts.gstatic.com' ? (hit || net) : (hit ? (net.catch(() => {}), hit) : net);
    })));
    return;
  }

  if (url.origin !== self.location.origin) return;

  // The app's code and styles: same as the page, so a new page never runs with old code
  if (req.destination === 'script' || req.destination === 'style') {
    e.respondWith(shellFile(req, req));
    return;
  }

  // Icons, manifest: saved copy first, refreshed in the background
  e.respondWith(caches.open(VERSION).then(c => c.match(req, { ignoreSearch: true }).then(hit => {
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; });
    return hit ? (net.catch(() => {}), hit) : net;
  })));
});

// Morning reminders (sent by the uravu-reminders Edge Function). Tapping one opens the Dates or Documents page.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : '' }; }
  const url = new URL(m.open === 'docs' ? './#/home/docs' : './#/home/dates', self.registration.scope).href;
  e.waitUntil(self.registration.showNotification(m.title || 'Uravu', {
    body: m.body || '', icon: './icons/icon-192.png', badge: './icons/favicon-32.png', tag: 'uravu-reminder', renotify: true, data: { url },
    silent: false, vibrate: [200, 100, 200],   // sound + buzz, so the phone treats it as an alert rather than a quiet one
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const win = list.find(c => c.url.startsWith(self.registration.scope));
    if (!win) return self.clients.openWindow(url);
    return win.focus().then(w => (w && w.navigate ? w.navigate(url) : null)).catch(() => self.clients.openWindow(url));
  }));
});
