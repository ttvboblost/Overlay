const CACHE_NAME = "bob-lost-studio-pwa-v13";
const APP_SHELL = ["/", "/manifest.webmanifest", "/icon.svg", "/scene-editor.html"];

// O usuário escolhe quando aplicar uma atualização já baixada.
self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
  );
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

  // Navegações sempre tentam a versão atual do servidor primeiro.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put("/", response.clone()));
        return response;
      }).catch(async () => (await caches.match(request)) || (await caches.match("/")) || Response.error())
    );
    return;
  }

  if (["/manifest.webmanifest", "/icon.svg"].includes(url.pathname)) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
  }
});