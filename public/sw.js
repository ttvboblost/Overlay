const CACHE_NAME = "bob-lost-studio-pwa-v103";
const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/pwa-update.js", "/startup.html"];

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
    // If the user is currently stuck on the startup screen, activate the fix immediately.
    // Otherwise preserve the normal in-app ATUALIZAR confirmation flow.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (windows.some(client => new URL(client.url).pathname === "/startup.html")) self.skipWaiting();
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

  // OAuth callbacks are one-time requests: never race them against the startup splash,
  // which could replay a consumed Google authorization code and trigger invalid_grant.
  if (url.pathname.startsWith("/auth/") || url.pathname === "/login") return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cachedSplash = await caches.match("/startup.html");
      if (!cachedSplash) return fetch(request);
      // The splash is served as its own URL with the requested destination encoded.
      // This avoids leaving the user on a cached loading document after Render wakes.
      if (url.pathname === "/startup.html") return cachedSplash;
      const returnTo = url.pathname + url.search;
      const splashUrl = new URL("/startup.html", self.location.origin);
      splashUrl.searchParams.set("returnTo", returnTo);
      const splashRedirect = () => Response.redirect(splashUrl.toString(), 302);
      let timer;
      const fallback = new Promise(resolve => {
        timer = setTimeout(() => resolve(splashRedirect()), 1800);
      });
      try {
        const response = await Promise.race([fetch(request), fallback]);
        clearTimeout(timer);
        return response.ok ? response : splashRedirect();
      } catch (error) {
        clearTimeout(timer);
        return splashRedirect();
      }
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
