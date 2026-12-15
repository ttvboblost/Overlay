// Recovery mode: do not intercept or cache application requests.
// This prevents an outdated service worker cache from freezing the interface.
self.addEventListener("install",event=>{
 event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate",event=>{
 event.waitUntil(
  caches.keys()
   .then(keys=>Promise.all(keys.map(key=>caches.delete(key))))
   .then(()=>self.clients.claim())
 );
});
// Deliberately no fetch handler: the browser always requests the current site assets.
