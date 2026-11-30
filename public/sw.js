const CACHE_NAME = "bob-lost-studio-pwa-v25";
const APP_SHELL = ["/", "/manifest.webmanifest", "/icon.svg", "/scene-editor.html"];

// O usuário escolhe quando aplicar uma atualização já baixada.
self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Baixa novamente o app e o editor novo, sem reutilizar respostas antigas do cache HTTP.
    await Promise.all(APP_SHELL.map(async url => {
      const response = await fetch(new Request(url, { cache: "reload" }));
      if (!response.ok) throw new Error("Falha ao atualizar " + url);
      await cache.put(url, response);
    }));
    // Aplica a nova versão automaticamente em todos os clientes deste aparelho.
    await self.skipWaiting();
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

  // Navegações tentam sempre a versão atual do servidor primeiro.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) caches.open(CACHE_NAME).then(cache => {
          cache.put(request, response.clone());
          if (url.pathname === "/") cache.put("/", response.clone());
        });
        return response;
      }).catch(async () => (await caches.match(request)) || (await caches.match(url.pathname)) || (await caches.match("/")) || Response.error())
    );
    return;
  }

  if (["/manifest.webmanifest", "/icon.svg", "/scene-editor.html"].includes(url.pathname)) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
  }
});
