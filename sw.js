// Офлайн: спершу мережа (щоб оновлення доходили), без неї — кеш. Бібліотека аналізу кешується після першого разу.
const CACHE = 'forma-v6';
const FILES = ['./', 'index.html', 'app.js', 'logic.js', 'data.js', 'sync.js', 'videos.js', 'workout.js', 'qr.js', 'jsqr.js', 'analyze.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', e => {
  self.skipWaiting();
  // reload: не брати стару копію з HTTP-кешу браузера
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())
));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const cdn = /cdn\.jsdelivr\.net|storage\.googleapis\.com/.test(e.request.url);
  // записи з GitHub та інші чужі сайти не чіпаємо й не кешуємо
  if (!cdn && new URL(e.request.url).origin !== location.origin) return;
  // no-cache: щоразу перевіряти на сервері, чи файл змінився
  const net = () => fetch(e.request, cdn ? {} : { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  });
  e.respondWith(cdn
    ? caches.match(e.request).then(hit => hit || net())
    : net().catch(() => caches.match(e.request)));
});
