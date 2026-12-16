const CACHE_NAME = "bob-lost-studio-pwa-v121";
const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/pwa-update.js"];

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(APP_SHELL.map(async url => {
      const response = await fetch(new Request(url, { cache: "reload" }));
      if (!response.ok) throw new Error("Falha ao atualizar " + url);
      await cache.put(url, response);
    }));
    // If the old worker has trapped every open window on startup.html, release
    // that obsolete splash immediately. Normal app updates still respect the OAuth guard.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const trappedOnStartup = windows.length > 0 && windows.every(client => ["/", "/startup.html"].includes(new URL(client.url).pathname));
    if (trappedOnStartup) self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("bob-lost-studio-pwa-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/ws/")) return;

  // OAuth callbacks are one-time requests; never replay them through the startup splash.
  if (url.pathname.startsWith("/auth/") || url.pathname === "/login") return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const roomRequest = (await cache.keys()).find(request => new URL(request.url).pathname.startsWith("/studio/"));
      const cached = await cache.match("/") || await cache.match("/index.html") || (roomRequest ? await cache.match(roomRequest) : null);
      const network = fetch(request).then(response => {
        if (response && response.ok && (new URL(response.url).pathname === url.pathname || (url.pathname === "/" && new URL(response.url).pathname.startsWith("/studio/"))) && response.headers.get("content-type")?.includes("text/html")) {
          cache.put("/", response.clone()).catch(() => {});
        }
        return response;
      }).catch(() => null);
      if (!cached) return (await network) || Response.error();
      let timer;
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(cached), 2200); });
      const response = await Promise.race([network, timeout]);
      clearTimeout(timer);
      return response && response.ok ? response : cached;
    })());
    return;
  }

  if (APP_SHELL.includes(url.pathname)) {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
        return response;
      }).catch(() => caches.match(request))
    );
  }
});