/* Meteo Planner service worker.
 * Same-origin files only (the app shell): stale-while-revalidate, so the app opens offline after one visit.
 * It NEVER touches cross-origin requests (Open-Meteo, aviationweather proxy, map tiles, radar): those always go to the network,
 * and the model data itself is kept in IndexedDB by the app. __BUILD__ is replaced at build time so every deploy
 * gets its own cache and old ones are deleted. */
const CACHE = 'meteoplanner-shell-__BUILD__';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // The page loads its scripts BEFORE this worker controls it, so those files would never be cached on a first visit.
    // Pre-cache the build's hashed assets, found in index.html, so the app also works offline right after installing.
    try {
      const html = await (await fetch('./index.html', { cache: 'no-store' })).text();
      const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll(assets);
    } catch { /* offline install or no assets listed (dev): runtime caching still applies */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // weather APIs, tiles, radar: network only, not our business
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // ignoreVary: module scripts are requested in CORS mode (an Origin header), which would otherwise miss entries stored under Vary: Origin
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate', ignoreVary: true });
    const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => undefined);
    if (cached) { e.waitUntil(network); return cached; }
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') { const shell = await cache.match('./index.html'); if (shell) return shell; }
    return Response.error();
  })());
});
