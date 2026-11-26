// Stage 8, Part A: the web app manifest, its icons and the service worker (site/sw.js).
// The worker is loaded into a vm with a fake cache and a fake network, so each rule of the
// spec (network first, what is kept, what answers offline) is exercised without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const read = (...p) => readFileSync(join(SITE, ...p), 'utf8');

/* ---------- manifest and icons ---------- */

const pngSize = (file) => {
  const b = readFileSync(join(SITE, file));
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', file + ' is a PNG file');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('manifest: the fields an install needs', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.id, '/');
  assert.equal(m.name, 'PineCheck');
  assert.equal(m.short_name, 'PineCheck');
  assert.equal(m.start_url, '/');
  assert.equal(m.scope, '/');
  assert.equal(m.display, 'standalone');
  assert.match(m.background_color, /^#[0-9a-f]{6}$/i);
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i);
  assert.ok(!/tradingview/i.test(JSON.stringify(m)), 'the manifest does not use the TradingView name');
});

test('manifest: every icon exists at its stated size', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  const seen = m.icons.map((i) => i.sizes + (i.purpose ? ' ' + i.purpose : ''));
  assert.deepEqual(seen, ['192x192', '512x512', '512x512 maskable']);
  for (const icon of m.icons) {
    assert.equal(icon.type, 'image/png');
    assert.ok(!/^(\/|https?:)/.test(icon.src), icon.src + ' is relative to the manifest');
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.deepEqual(pngSize(icon.src), [w, h], icon.src);
  }
});

test('index.html links the manifest, a theme colour and a 180 px touch icon', () => {
  const head = (read('index.html').match(/<head>[\s\S]*?<\/head>/i) || [''])[0];
  assert.match(head, /<link rel="manifest" href="manifest\.webmanifest">/);
  const theme = (head.match(/<meta name="theme-color" content="(#[0-9a-f]{6})">/i) || [])[1];
  assert.equal(theme, JSON.parse(read('manifest.webmanifest')).theme_color);
  assert.match(head, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
  assert.deepEqual(pngSize('icons/apple-touch-icon.png'), [180, 180]);
});

/* ---------- service worker ---------- */

const ORIGIN = 'https://app.test';
const resp = (status, extra = {}) => ({ status, type: 'basic', redirected: false, clone() { return { ...this, copy: true }; }, ...extra });
const keyOf = (k) => (typeof k === 'string' ? k : k.url);

function loadWorker({ online = true, routes = {}, kept = {}, brokenStorage = false, oldCaches = [], addAllFails = false } = {}) {
  const w = { listeners: {}, store: new Map(Object.entries(kept)), fetched: [], names: new Set(oldCaches), skipped: false, claimed: false, precacheInit: [] };
  const cache = {
    match: async (k) => w.store.get(keyOf(k)),
    put: async (k, res) => { w.store.set(keyOf(k), res); },
    addAll: async (list) => { if (addAllFails) throw new TypeError('Request failed'); for (const r of list) { w.precacheInit.push(r.cache); w.store.set(keyOf(r), resp(200)); } },
  };
  const sandbox = {
    URL, Response,
    Request: class { constructor(url, init = {}) { this.url = url; Object.assign(this, init); } },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type, fn) => { w.listeners[type] = fn; },
      skipWaiting: async () => { w.skipped = true; },
      clients: { claim: async () => { w.claimed = true; } },
    },
    caches: {
      open: async (name) => { if (brokenStorage) throw new Error('storage is not available'); w.names.add(name); return cache; },
      keys: async () => [...w.names],
      delete: async (name) => w.names.delete(name),
    },
    fetch: async (request, init) => {
      w.fetched.push({ url: request.url, init });
      if (!online) throw new TypeError('Failed to fetch');
      return routes[new URL(request.url).pathname] || resp(404);
    },
  };
  vm.runInNewContext(read('sw.js'), sandbox, { filename: 'sw.js' });
  return w;
}

async function ask(w, path, { mode = 'no-cors', method = 'GET', origin = ORIGIN } = {}) {
  let answer; const waits = [];
  w.listeners.fetch({ request: { url: origin + path, method, mode }, respondWith: (p) => { answer = p; }, waitUntil: (p) => { waits.push(p); } });
  if (!answer) return { handled: false };
  const res = await answer;
  await Promise.all(waits);
  return { handled: true, res, waits: waits.length };
}

async function lifecycle(w, type) {
  const waits = [];
  w.listeners[type]({ waitUntil: (p) => { waits.push(p); } });
  await Promise.all(waits);
}

test('worker: online, a 200 is returned from the network and kept by path, without the query', async () => {
  const fresh = resp(200);
  const w = loadWorker({ routes: { '/gap/ui.js': fresh }, kept: { '/gap/ui.js': resp(200, { old: true }) } });
  const { res, waits } = await ask(w, '/gap/ui.js?v=3');
  assert.equal(res, fresh, 'the network answer is returned, not the kept copy');
  assert.equal(waits, 1, 'the write is handed to waitUntil, so the browser does not stop the worker before it lands');
  assert.equal(w.fetched[0].init.cache, 'no-cache', 'the browser cache is revalidated');
  assert.equal(w.store.get('/gap/ui.js').copy, true);
  assert.ok(!w.store.has('/gap/ui.js?v=3'));
});

test('worker: online, a page is answered from the network even when a copy is kept', async () => {
  const fresh = resp(200);
  const w = loadWorker({ routes: { '/': fresh, '/docs': fresh }, kept: { '/': resp(200, { old: true }), '/docs': resp(200, { old: true }) } });
  assert.equal((await ask(w, '/', { mode: 'navigate' })).res, fresh);
  assert.equal((await ask(w, '/docs', { mode: 'navigate' })).res, fresh);
});

test('worker: online, a server error is returned as it is even when a copy is kept', async () => {
  const w = loadWorker({ routes: { '/gap/ui.js': resp(500), '/': resp(503) }, kept: { '/gap/ui.js': resp(200, { old: true }), '/': resp(200, { old: true }) } });
  assert.equal((await ask(w, '/gap/ui.js')).res.status, 500);
  assert.equal((await ask(w, '/', { mode: 'navigate' })).res.status, 503);
  assert.equal(w.store.get('/gap/ui.js').old, true, 'and the error does not replace the kept copy');
});

test('worker: online, a 404 is returned as it is even when an old copy exists', async () => {
  const w = loadWorker({ kept: { '/gap/gone.js': resp(200, { old: true }) } });
  const { res } = await ask(w, '/gap/gone.js');
  assert.equal(res.status, 404);
  assert.ok(!res.old);
});

test('worker: a redirect is passed through untouched and not kept', async () => {
  const redirect = resp(0, { type: 'opaqueredirect' });
  const w = loadWorker({ routes: { '/docs.html': redirect } });
  const { res } = await ask(w, '/docs.html', { mode: 'navigate' });
  assert.equal(res, redirect);
  assert.ok(!w.store.has('/docs.html'));
});

test('worker: an answer that followed a redirect, or is not a plain same-site one, is not kept', async () => {
  const w = loadWorker({ routes: { '/a.js': resp(200, { redirected: true }), '/b.js': resp(200, { type: 'cors' }), '/c.js': resp(500) } });
  for (const p of ['/a.js', '/b.js', '/c.js']) {
    const { res } = await ask(w, p);
    assert.ok(res, p + ' is still answered');
    assert.ok(!w.store.has(p), p + ' is not kept');
  }
});

test('worker: offline, the kept copy answers', async () => {
  const copy = resp(200);
  const w = loadWorker({ online: false, kept: { '/gap/ui.js': copy } });
  assert.equal((await ask(w, '/gap/ui.js?x=1')).res, copy);
});

test('worker: offline, a .html address falls back to the copy kept under its clean address', async () => {
  const docs = resp(200), app = resp(200);
  const w = loadWorker({ online: false, kept: { '/docs': docs, '/': app } });
  assert.equal((await ask(w, '/docs.html', { mode: 'navigate' })).res, docs);
  assert.equal((await ask(w, '/docs/', { mode: 'navigate' })).res, docs);
  assert.equal((await ask(w, '/index.html', { mode: 'navigate' })).res, app);
  assert.equal((await ask(w, '/index', { mode: 'navigate' })).res, app);
  assert.equal((await ask(w, '/', { mode: 'navigate' })).res, app);
});

test('worker: offline, a page that was never kept shows the offline page, not the app', async () => {
  const app = resp(200);
  const w = loadWorker({ online: false, kept: { '/': app } });
  const { res } = await ask(w, '/pricing', { mode: 'navigate' });
  assert.notEqual(res, app);
  assert.equal(res.status, 503);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const html = await res.text();
  assert.ok(html.includes('<a href="/" target="_top"'), 'inside a frame the link opens the app in the whole window');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(text.includes('PineCheck is offline. This page was not saved on this device.'), text);
});

test('worker: offline, a file that was never kept fails like any network error', async () => {
  const w = loadWorker({ online: false, kept: { '/': resp(200) } });
  const { res } = await ask(w, '/gap/never.js');
  assert.equal(res.type, 'error');
});

test('worker: other sites and requests that are not GET are left alone', async () => {
  const w = loadWorker();
  assert.equal((await ask(w, '/css2?family=Heebo', { origin: 'https://fonts.googleapis.com' })).handled, false);
  assert.equal((await ask(w, '/anything', { method: 'POST' })).handled, false);
  assert.equal(w.fetched.length, 0);
});

test('worker: when its storage throws, an online request is still answered from the network', async () => {
  const fresh = resp(200);
  const w = loadWorker({ routes: { '/': fresh }, brokenStorage: true });
  assert.equal((await ask(w, '/', { mode: 'navigate' })).res, fresh);
});

test('worker: when its own handling throws, the request goes to the network once more', async () => {
  const w = loadWorker({ online: false, brokenStorage: true });
  await assert.rejects(ask(w, '/', { mode: 'navigate' }), /Failed to fetch/);
  assert.equal(w.fetched.length, 2);
  assert.equal(w.fetched[1].init, undefined, 'the second try is a plain fetch');
});

/* Every module the Reality tab loads, found by following the imports from gap/ui.js. */
function importGraph(entry) {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of read('gap', file).matchAll(/from\s+'\.\/([^']+)'/g)) walk(m[1]);
  };
  walk(entry);
  return [...seen].map((f) => '/gap/' + f);
}

test('worker: install keeps the app shell, checked against the server, and takes over at once', async () => {
  const w = loadWorker();
  await lifecycle(w, 'install');
  const expected = ['/', '/config.js', '/manifest.webmanifest', '/vendor/lightweight-charts-5.2.0.js', ...importGraph('ui.js')].sort();
  assert.deepEqual([...w.store.keys()].sort(), expected);
  assert.equal(expected.length, 18, 'four shell files and the 14 modules of the Reality tab');
  assert.ok(w.precacheInit.every((c) => c === 'no-cache'), 'each shell file is revalidated, not taken blindly from the browser cache');
  assert.equal(w.skipped, true);
});

test('worker: an install that cannot keep the whole shell fails, and does not take over', async () => {
  const w = loadWorker({ addAllFails: true });
  await assert.rejects(lifecycle(w, 'install'), /Request failed/);
  assert.equal(w.skipped, false);
});

test('worker: every shell path is a file of the site, and the chart library is the one the app loads', async () => {
  const w = loadWorker();
  await lifecycle(w, 'install');
  for (const path of w.store.keys()) {
    const file = path === '/' ? 'index.html' : path.slice(1);
    assert.ok(existsSync(join(SITE, file)), path + ' is in the shell but ' + file + ' is not a file under site/');
  }
  const vendor = [...w.store.keys()].filter((p) => p.startsWith('/vendor/'));
  assert.equal(vendor.length, 1);
  assert.ok(read('index.html').includes("'" + vendor[0].slice(1) + "'"), 'index.html loads ' + vendor[0]);
});

/* The recovery worker in docs/recovery replaces a broken sw.js. It must take over at once,
   delete PineCheck's caches, remove the registration and reload the open pages. */
test('kill switch: takes over at once, clears the caches, unregisters and reloads open pages', async () => {
  const listeners = {}; const names = new Set(['pinecheck-shell-v1', 'someone-elses-cache']);
  const done = { skipped: false, unregistered: false, reloaded: [] };
  const sandbox = {
    self: {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      skipWaiting: async () => { done.skipped = true; },
      registration: { unregister: async () => { done.unregistered = true; return true; } },
      clients: { matchAll: async () => [{ url: 'https://app.test/#sample', navigate: async (u) => { done.reloaded.push(u); } }, { url: 'https://app.test/docs', navigate: async () => { throw new Error('gone'); } }] },
    },
    caches: { keys: async () => [...names], delete: async (n) => names.delete(n) },
  };
  vm.runInNewContext(readFileSync(join(SITE, '..', 'docs', 'recovery', 'sw-kill-switch.js'), 'utf8'), sandbox, { filename: 'sw-kill-switch.js' });
  assert.equal(listeners.fetch, undefined, 'it handles no request');
  for (const type of ['install', 'activate']) { const waits = []; listeners[type]({ waitUntil: (p) => waits.push(p) }); await Promise.all(waits); }
  assert.deepEqual(done, { skipped: true, unregistered: true, reloaded: ['https://app.test/#sample'] });
  assert.deepEqual([...names], ['someone-elses-cache']);
});

test('worker: activate removes older PineCheck caches only, and claims open pages', async () => {
  const w = loadWorker({ oldCaches: ['pinecheck-shell-v0', 'someone-elses-cache'] });
  await lifecycle(w, 'install');
  await lifecycle(w, 'activate');
  assert.ok(!w.names.has('pinecheck-shell-v0'));
  assert.ok(w.names.has('someone-elses-cache'));
  assert.equal(w.names.size, 2);
  assert.equal(w.claimed, true);
});
