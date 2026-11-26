/* PineCheck service worker: kill switch.

   Use it only if a broken site/sw.js has shipped and visitors are stuck on it.

   1. Copy this file over site/sw.js.
   2. In the same push, remove the registration from site/index.html (the line that calls
      navigator.serviceWorker.register('sw.js')). Otherwise every visit registers the worker
      again right after this file removed it.
   3. Push.

   What happens next: a browser checks sw.js against the server after a page load in the site,
   even a load the broken worker answered. Chrome waits until the old worker has been idle, so
   the check can come half a minute or more after the load. It finds this file, which takes over at once,
   deletes PineCheck's caches, removes itself and reloads the open pages, which then come from
   the server with no worker in between. So a visitor is repaired on the visit AFTER the push
   reaches them, and that one page load is still answered by the broken worker. A visitor who
   is offline is not reached until they are online again.

   Deleting site/sw.js instead does NOT remove a worker: a 404 for the script leaves the old
   one installed.

   tests/sw.test.mjs runs this file; the headless check of stage 8 ran it against a real
   Chrome with the real worker installed. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('pinecheck-')) await caches.delete(name);
    }
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      try { await client.navigate(client.url); } catch (err) { /* that window is gone or cannot be reloaded */ }
    }
  })());
});
