// Aura Nest service worker: makes the app installable, opens fast, shows a friendly page when offline, and
// shows notifications. It never stores family data: no API responses and no Nest content are cached here,
// only the app's own files (scripts, styles, icons), which are public anyway.
const CACHE = 'aura-shell-v2';
const PRECACHE = ['/offline.html', '/icons/icon-192.png', '/icons/logo.webp', '/manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return; // the network, untouched
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) { // file names change with every build
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  }
});

// Notifications. The server only ever sends short, general text ("Someone in your Nest checked in"):
// names and family content stay end-to-end encrypted in the app.
self.addEventListener('push', e => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { /* plain text */ }
  const title = typeof msg.title === 'string' ? msg.title.slice(0, 80) : 'Aura Nest';
  const body = typeof msg.body === 'string' ? msg.body.slice(0, 160) : 'Something new in your Nest';
  const url = typeof msg.url === 'string' && msg.url.startsWith('/') ? msg.url : '/';
  e.waitUntil(self.registration.showNotification(title, {
    body, tag: typeof msg.tag === 'string' ? msg.tag : undefined, renotify: !!msg.tag,
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).origin === self.location.origin);
    if (open) { open.postMessage({ type: 'aura-open', url }); return open.focus(); }
    return self.clients.openWindow(url);
  }));
});
