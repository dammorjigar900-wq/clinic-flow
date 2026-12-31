const SHELL = 'shell-__BUILD__';
const API = 'api-v1';
const PRECACHE = self.__PRECACHE || ['/'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== API).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));

async function networkFirst(req, cacheName, fallback) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok && !fallback) await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(fallback || req);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.pathname.startsWith('/socket.io')) return;
  if (url.pathname.startsWith('/api/')) {
    if (!url.pathname.startsWith('/api/v1/auth')) e.respondWith(networkFirst(request, API)); // fresh online, last copy offline
  } else if (url.origin !== location.origin) return;
  else if (request.mode === 'navigate') e.respondWith(networkFirst(request, SHELL, '/'));
  else e.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetch(request))); // hashed assets: cache first
});
