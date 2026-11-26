/* PineCheck service worker.
   Network first: while there is a network every file comes from the server, so a deploy is
   live at once. The cache is only a fallback for when there is no network.
   It handles same-origin GET requests and nothing else.

   If a broken worker ever ships: deploy an sw.js that unregisters itself and deletes its
   caches (self.registration.unregister() in activate). Browsers fetch this file fresh, so one
   visit replaces the bad one. */
const CACHE = 'pinecheck-shell-v1';

/* The app shell, kept at install so the app opens offline after one online visit.
   tests/sw.test.mjs fails if this list and the imports of gap/ui.js drift apart. */
const SHELL = [
  '/',
  '/config.js',
  '/manifest.webmanifest',
  '/gap/ui.js',
  '/gap/classify.js',
  '/gap/csv.js',
  '/gap/limits.js',
  '/gap/match.js',
  '/gap/parse-alerts.js',
  '/gap/parse-trades.js',
  '/gap/payload.js',
  '/gap/reminder.js',
  '/gap/report.js',
  '/gap/samples.js',
  '/gap/share.js',
  '/gap/store.js',
  '/gap/timeline.js',
  '/vendor/lightweight-charts-5.2.0.js',
];

const OFFLINE_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>PineCheck is offline</title></head>'
  + '<body style="margin:0;padding:48px 24px;background:#070C0A;color:#F2F7F3;font:16px/1.5 system-ui,sans-serif">'
  + '<h1 style="font-size:20px;margin:0 0 8px">PineCheck is offline.</h1>'
  + '<p style="margin:0 0 20px;color:#C7D2CB">This page was not saved on this device.</p>'
  + '<p style="margin:0"><a href="/" style="color:#2FBF71">Open the app</a></p></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('pinecheck-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

/* The server answers /docs.html with a redirect to /docs, and / for /index.html, so a page is
   kept under its clean address. */
function cleanPath(path) {
  let p = path.replace(/\.html$/, '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p === '/index' || p === '' ? '/' : p;
}

/* No network: the kept copy, or for a page that was never kept, a short notice. Only the
   app's own address is answered with the app. */
async function fromCache(request, url) {
  const cache = await caches.open(CACHE);
  const hit = (await cache.match(url.pathname)) || (await cache.match(cleanPath(url.pathname)));
  if (hit) return hit;
  if (request.mode === 'navigate') {
    return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  return Response.error();
}

async function answer(event, url) {
  let res;
  try {
    res = await fetch(event.request, { cache: 'no-cache' });
  } catch (err) {
    return fromCache(event.request, url);
  }
  /* Whatever the server said is returned as it is: a 404 stays a 404, a redirect stays a
     redirect. Only a plain 200 from this site is kept, under its path. */
  if (res.status === 200 && res.type === 'basic' && !res.redirected) {
    const copy = res.clone();
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)).catch(() => {}));
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  event.respondWith(answer(event, url).catch(() => fetch(request)));
});
