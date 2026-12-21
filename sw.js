// Офлайн: спершу мережа (щоб оновлення доходили), без неї — кеш. Бібліотека аналізу кешується після першого разу.
const CACHE = 'forma-v1';
const FILES = ['./', 'index.html', 'app.js', 'logic.js', 'store.js', 'analyze.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const cdn = /cdn\.jsdelivr\.net|storage\.googleapis\.com/.test(e.request.url);
  const net = () => fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  });
  e.respondWith(cdn
    ? caches.match(e.request).then(hit => hit || net())
    : net().catch(() => caches.match(e.request)));
});
