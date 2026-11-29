// shortcut: one cache, never pruned. Old hashed assets pile up a few hundred KB per release. Prune on activate if it ever matters.
const CACHE = 'huldr-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', () => self.clients.claim());

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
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
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) await cache.put(req, res.clone());
      return res;
    })()
  );
});
