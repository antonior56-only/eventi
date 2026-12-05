const CACHE_VERSION = "v22";
const CACHE_PREFIX = "eventi-citta-shell-";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const MAIN_PAGE = "./index.html";
const REQUIRED_SHELL = [MAIN_PAGE, "./app.css", "./app.js"];
const OPTIONAL_SHELL = [
  "./manifest.webmanifest",
  "./manuale.html",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];
const CACHEABLE_CDN_ORIGINS = new Set(["https://unpkg.com"]);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(REQUIRED_SHELL);
    await Promise.all(OPTIONAL_SHELL.map(url => cache.add(url).catch(() => {})));
  })());
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map(name => caches.delete(name))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isLeafletCdn = CACHEABLE_CDN_ORIGINS.has(url.origin) && url.pathname.startsWith("/leaflet@");
  if (!isSameOrigin && !isLeafletCdn) return;

  if (isSameOrigin && request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone()).catch(() => {});
        return response;
      } catch {
        return (await cache.match(request)) || (await cache.match(MAIN_PAGE));
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok || response.type === "opaque") {
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      return Response.error();
    }
  })());
});
