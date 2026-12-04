const CACHE_NAME = "bob-lost-studio-pwa-v69";
const APP_SHELL = ["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/boot.html", "/pwa-update.js"];

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Um recurso secundário indisponível não pode impedir a atualização do app inteiro.
    await Promise.allSettled(APP_SHELL.map(async url => {
      const response = await fetch(new Request(url, { cache: "reload" }));
      if (!response.ok) throw new Error("Falha ao atualizar " + url);
      await cache.put(url, response);
    }));
    // Aguarda o usuário tocar em ATUALIZAR; não substitui o app aberto sozinho.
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

  if (request.mode === "navigate" && !url.searchParams.has("__boot_ready") && (url.pathname === "/" || url.pathname.startsWith("/studio/"))) {
    event.respondWith((async () => {
      const shell = await caches.match("/boot.html");
      if (!shell) return fetch(request);
      return new Response(await shell.text(), {status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        const privatePage = url.pathname === "/" || url.pathname === "/welcome" || url.pathname === "/admin/users" || url.pathname === "/admin/support" || url.pathname === "/support" || url.pathname.startsWith("/studio/");
        if (response.ok && !privatePage) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
        return response;
      }).catch(async () => {
        const privatePage = url.pathname === "/" || url.pathname === "/welcome" || url.pathname === "/admin/users" || url.pathname === "/admin/support" || url.pathname === "/support" || url.pathname.startsWith("/studio/");
        if (privatePage) return Response.error();
        return (await caches.match(request)) || (await caches.match(url.pathname)) || Response.error();
      })
    );
    return;
  }

  if (["/manifest.webmanifest", "/icon.svg", "/scene-editor.html", "/pwa-update.js"].includes(url.pathname)) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
  }
});
