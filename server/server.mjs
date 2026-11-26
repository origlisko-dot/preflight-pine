// PineCheck capture server (stage 8 spec, section B-1). A second Railway service: it receives
// TradingView webhook deliveries and hands them back to the site. It serves no files.
//
//   GET    /healthz
//   GET    /api/capture/status
//   POST   /api/capture/inboxes          -> {hookId, readKey}
//   POST   /hook/:hookId                 <- TradingView
//   GET    /api/capture/events?after=N   Authorization: Bearer <readKey>
//   POST   /api/capture/rotate           Authorization: Bearer <readKey>
//   DELETE /api/capture/inbox            Authorization: Bearer <readKey>
//
// Nothing a request carries is echoed back or logged: no message, id, key or address.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { CONFIG } from './config.mjs';
import { createStore, ID_RE } from './store.mjs';
import { redactSecrets } from './redact.mjs';
import { addressKey, createLimiter } from './limits.mjs';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

export function createServer({ store, config = CONFIG, now = Date.now, siteOrigins = [], trustProxy = false, log = () => {} } = {}) {
  const origins = new Set(siteOrigins);
  const limiter = createLimiter(now);

  function send(res, status, body, extra = {}) {
    const isText = typeof body === 'string';
    const payload = body === undefined ? '' : isText ? body : JSON.stringify(body);
    const headers = { ...BASE_HEADERS, ...extra };
    if (body !== undefined) headers['Content-Type'] = isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8';
    headers['Content-Length'] = Buffer.byteLength(payload);
    res.writeHead(status, headers);
    res.end(payload);
  }

  /* CORS: only the site itself may call the API from a browser. The hook route sends none. */
  function cors(req) {
    const origin = req.headers.origin;
    const h = { Vary: 'Origin' };
    if (origin && origins.has(origin)) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
      h['Access-Control-Allow-Methods'] = 'GET, POST, DELETE';
      h['Access-Control-Max-Age'] = '600';
    }
    return h;
  }

  /* The whole body, or a refusal once it passes the cap. The count is on the stream, so a
     missing or false Content-Length changes nothing. */
  function readBody(req, max) {
    /* A body a little over the cap is read to its end and then refused, so the sender gets a
       clean 413. One far over it is not read at all: the answer is sent and the socket closed. */
    const DRAIN = 1_000_000;
    return new Promise((resolve) => {
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > DRAIN) return resolve({ ok: false, cut: true });
      let chunks = [];
      let size = 0, done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      req.on('data', (c) => {
        size += c.length;
        if (size > DRAIN) { req.pause(); return finish({ ok: false, cut: true }); }
        if (size > max) chunks = null; else if (chunks) chunks.push(c);
      });
      req.on('end', () => finish(chunks ? { ok: true, text: Buffer.concat(chunks).toString('utf8') } : { ok: false }));
      req.on('error', () => finish({ ok: false, aborted: true }));
      req.on('close', () => finish({ ok: false, aborted: true }));
    });
  }

  const bearer = (req) => {
    const m = /^Bearer ([0-9a-f]{32})$/.exec(req.headers.authorization || '');
    return m ? m[1] : null;
  };
  const clientKey = (req) => addressKey(trustProxy ? (req.headers['x-real-ip'] || req.socket.remoteAddress) : req.socket.remoteAddress);
  /* What a store refusal means to the caller. 503 makes TradingView send the alert again. */
  const refusal = { unknown: 404, disabled: 503, io: 503, rate: 429, cap: 429, full: 503 };

  async function hook(req, res, hookId) {
    if (req.method !== 'POST') { req.resume(); return send(res, 405, 'method not allowed', { Allow: 'POST' }); }
    if (!store.enabled) { req.resume(); return send(res, 503, 'unavailable'); }
    if (!ID_RE.test(hookId) || !store.hasHook(hookId)) { req.resume(); return send(res, 404, 'not found'); }
    const body = await readBody(req, config.maxBodyBytes);
    if (!body.ok) {
      if (body.aborted) return res.destroy();
      return send(res, 413, 'too large', body.cut ? { Connection: 'close' } : {});
    }
    const r = await store.append(hookId, { ct: req.headers['content-type'] || '', body: redactSecrets(body.text) });
    if (r.ok) return send(res, 200, 'ok');
    return send(res, refusal[r.reason] || 503, r.reason === 'unknown' ? 'not found' : r.reason === 'io' || r.reason === 'disabled' ? 'unavailable' : 'too many');
  }

  async function api(req, res, path, query) {
    const h = cors(req);
    if (req.method === 'OPTIONS') { req.resume(); return send(res, 204, undefined, h); }
    req.resume(); /* no API route reads a body */

    if (path === '/api/capture/status') {
      if (req.method !== 'GET') return send(res, 405, { error: 'method' }, { ...h, Allow: 'GET' });
      return send(res, 200, store.status(), h);
    }

    if (path === '/api/capture/inboxes') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method' }, { ...h, Allow: 'POST' });
      /* A browser can send this only from the site itself: the JSON content type forces a
         preflight, and the preflight is answered for the site's origin only. */
      const json = /^application\/json\b/i.test(req.headers['content-type'] || '');
      if (!req.headers.origin || !origins.has(req.headers.origin) || !json) return send(res, 403, { error: 'forbidden' }, h);
      if (!store.enabled) return send(res, 503, { error: 'disabled' }, h);
      const who = 'new:' + clientKey(req);
      if (!limiter.allow(who, config.newInboxesPerHourPerAddress, HOUR)) return send(res, 429, { error: 'rate' }, { ...h, 'Retry-After': String(limiter.retryAfter(who, HOUR)) });
      if (!limiter.allow('new:all', config.newInboxesPerDay, DAY)) return send(res, 429, { error: 'rate' }, { ...h, 'Retry-After': String(limiter.retryAfter('new:all', DAY)) });
      const r = await store.createInbox();
      if (!r.ok) return send(res, 503, { error: r.reason === 'full' ? 'full' : 'unavailable' }, h);
      return send(res, 201, { hookId: r.hookId, readKey: r.readKey }, h);
    }

    const routes = { '/api/capture/events': 'GET', '/api/capture/rotate': 'POST', '/api/capture/inbox': 'DELETE' };
    if (!(path in routes)) return send(res, 404, { error: 'not found' }, h);
    if (req.method !== routes[path]) return send(res, 405, { error: 'method' }, { ...h, Allow: routes[path] });
    if (!store.enabled) return send(res, 503, { error: 'disabled' }, h);
    const key = bearer(req);
    if (!key) return send(res, 401, { error: 'unauthorized' }, { ...h, 'WWW-Authenticate': 'Bearer' });

    if (path === '/api/capture/events') {
      const n = Number(new URLSearchParams(query).get('after'));
      const after = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const r = await store.list(key, after);
      if (!r.ok) return send(res, refusal[r.reason] || 503, { error: r.reason }, h);
      return send(res, 200, { events: r.events, next: r.next, more: r.more, count: r.count, createdAt: r.createdAt, rejected: r.rejected, outages: r.outages }, h);
    }
    if (path === '/api/capture/rotate') {
      const r = await store.rotate(key);
      if (!r.ok) return send(res, refusal[r.reason] || 503, { error: r.reason }, h);
      return send(res, 200, { hookId: r.hookId }, h);
    }
    const r = await store.remove(key);
    if (!r.ok) return send(res, refusal[r.reason] || 503, { error: r.reason }, h);
    return send(res, 204, undefined, h);
  }

  async function handle(req, res) {
    const url = req.url || '';
    if (url.length > config.maxUrlChars) { req.resume(); return send(res, 414, 'address too long', { Connection: 'close' }); }
    const q = url.indexOf('?');
    const path = q < 0 ? url : url.slice(0, q);
    const query = q < 0 ? '' : url.slice(q + 1);
    if (path === '/healthz') { req.resume(); return send(res, 200, 'ok'); }
    if (path.startsWith('/hook/')) return hook(req, res, path.slice(6));
    if (path.startsWith('/api/capture/')) return api(req, res, path, query);
    req.resume();
    return send(res, 404, 'not found');
  }

  const server = http.createServer((req, res) => {
    /* No request can end the process. An error is logged by its code only. */
    handle(req, res).catch((err) => {
      log('error: request failed (' + ((err && (err.code || err.name)) || 'error') + ')');
      try { if (res.headersSent) res.destroy(); else send(res, 500, 'error'); } catch { /* the socket is gone */ }
    });
  });
  server.headersTimeout = config.headersTimeoutMs;
  server.requestTimeout = config.requestTimeoutMs;
  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch { /* already closed */ } });
  return server;
}

/* ---------- started directly: `node server/server.mjs` ---------- */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const log = (line) => console.log(line);
  const siteOrigins = (process.env.SITE_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const store = createStore({ dir: process.env.CAPTURE_DIR || '', log });
  await store.init();
  store.start();
  const server = createServer({ store, siteOrigins, trustProxy: process.env.TRUST_PROXY === '1', log });
  const port = Number(process.env.PORT) || 8787;
  server.listen(port, '0.0.0.0', () => {
    log('capture server: listening on port ' + port + ', storage ' + (store.enabled ? 'on' : 'off')
      + ', inboxes ' + store.inboxes + ' of ' + store.maxInboxes + ', site origins ' + siteOrigins.length);
  });
  /* A redeploy sends SIGTERM: stop taking connections, let a delivery that is being written
     finish, then leave. The time until the next start is recorded as an outage by the store. */
  const stop = () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  /* A crash outside a request is logged by name and left to the platform's restart policy. */
  process.on('uncaughtException', (err) => { log('fatal: ' + ((err && (err.code || err.name)) || 'error')); process.exit(1); });
}
