// The build stamps the cache name below (vite.config.ts rewrites it in dist/sw.js);
// activate deletes older 'huldr-*' caches. Dev serves this file unchanged.
const CACHE = 'huldr-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('huldr-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if ((req.method !== 'GET' && req.method !== 'HEAD') || new URL(req.url).origin !== self.location.origin)
    return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (req.mode === 'navigate') {
        try {
          const res = await fetch(req);
          await cache.put(req, res.clone());
          return res;
        } catch {
          return (
            (await cache.match(req)) ||
            cache.match(new URL('./index.html', self.registration.scope))
          );
        }
      }
      if (req.method === 'HEAD') {
        try {
          return await fetch(req);
        } catch (err) {
          const hit = await cache.match(req, { ignoreMethod: true }); // a cached GET response is fine for HEAD
          if (hit) return hit;
          throw err;
        }
      }
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) await cache.put(req, res.clone());
      return res;
    })()
  );
});
