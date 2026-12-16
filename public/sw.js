const CACHE_NAME = "bob-lost-studio-pwa-v122";
const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/pwa-update.js"];
const NEVER_CACHE = /^\/(?:api\/|auth\/|login(?:\/|$)|logout(?:\/|$)|ws\/)/;

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(APP_SHELL.map(async path => {
      const response = await fetch(new Request(path, { cache: "reload", credentials: "same-origin" }));
      if (response.ok) await cache.put(path, response);
    }));
    // The page-level updater coordinates activation and defers it during OAuth.
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("bob-lost-studio-pwa-") && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response && response.ok && response.type !== "opaque") {
      const url = new URL(request.url);
      const responseUrl = new URL(response.url || request.url);
      // Cache a navigation only under its exact path. A /studio/:key response
      // must never become the cached response for / (the PWA start_url).
      if (cacheKey && responseUrl.pathname === url.pathname) {
        await cache.put(cacheKey, response.clone());
      } else if (!cacheKey && /\.(?:js|css|mjs|svg|png|webp|jpg|jpeg|woff2?)$/i.test(url.pathname)) {
        await cache.put(request, response.clone());
      }
    }
    return response;
  } catch (error) {
    const cached = cacheKey ? await cache.match(cacheKey) : await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/ws/")) return;
  if (NEVER_CACHE.test(url.pathname)) return;

  if (request.mode === "navigate") {
    // Always ask the server first for / and /studio/:key so auth redirects,
    // current routes and current HTML are never replaced by a stale app shell.
    event.respondWith(networkFirst(request, url.pathname === "/" ? null : request));
    return;
  }

  if (APP_SHELL.includes(url.pathname) || /\.(?:js|css|mjs|svg|png|webp|jpg|jpeg|woff2?)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request, null));
  }
});
