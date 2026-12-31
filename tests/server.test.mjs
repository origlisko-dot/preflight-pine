// Stage 8, Part B: the capture server (server/). Real HTTP on an ephemeral port, a temp folder
// for storage and an injected clock. Acceptance lines B1 to B9 of the stage 8 spec, and the
// findings of the security review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import { mkdtemp, readdir, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { CONFIG } from '../server/config.mjs';
import { createStore, ID_RE } from '../server/store.mjs';
import { createServer, nodeIsRecentEnough } from '../server/server.mjs';
import { redactSecrets, REMOVED, UNCHECKED } from '../server/redact.mjs';
import { addressKey, createLimiter } from '../server/limits.mjs';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);
const SITE = 'https://site.test';
const BIG_DISK = async () => ({ bsize: 4096, blocks: 25_000_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(opts = {}) {
  const dir = 'dir' in opts ? opts.dir : await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = opts.clock || { t: T0 };
  const logs = [];
  const log = (l) => logs.push(String(l));
  const config = { ...CONFIG, ...(opts.config || {}) };
  const store = createStore({ dir, now: () => clock.t, config, statfs: opts.statfs || BIG_DISK, log, fs: opts.fs });
  await store.init();
  const server = createServer({ store, config, now: () => clock.t, siteOrigins: [SITE], trustProxy: opts.trustProxy !== false, log });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const close = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); store.close(); };
  return { dir, clock, logs, store, server, base, config, close, port: server.address().port };
}
const create = (s, headers = {}) => fetch(s.base + '/api/capture/inboxes', { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json', ...headers }, body: '{}' });
const newInbox = async (s, headers) => { const r = await create(s, headers); assert.equal(r.status, 201); return r.json(); };
const hook = (s, id, body, ct = 'application/json') => fetch(s.base + '/hook/' + id, { method: 'POST', headers: { 'Content-Type': ct }, body });
const events = (s, key, after) => fetch(s.base + '/api/capture/events' + (after === undefined ? '' : '?after=' + after), { headers: { Authorization: 'Bearer ' + key, Origin: SITE } });
const withKey = (s, method, path, key) => fetch(s.base + path, { method, headers: { Authorization: 'Bearer ' + key, Origin: SITE } });
const inboxFolders = async (s) => readdir(join(s.dir, 'inboxes'));
const bodies = async (s, key) => (await (await events(s, key)).json()).events.map((e) => e.body);

/* One raw request: what the server answered first, and how long the socket stayed open. */
const raw = (port, bytes, holdMs = 60) => new Promise((resolve) => {
  const started = Date.now();
  let answer = '';
  const sock = net.connect(port, '127.0.0.1', () => { sock.write(bytes); if (holdMs) setTimeout(() => sock.destroy(), holdMs); });
  sock.on('data', (d) => { answer += d.toString('latin1'); });
  sock.on('error', () => {});
  sock.on('close', () => resolve({ answer, ms: Date.now() - started }));
});

/* ---------- B1: the whole life of an inbox ---------- */

test('B1 create, deliver, read, new address, delete', async () => {
  const s = await boot();
  try {
    const made = await create(s);
    assert.equal(made.status, 201);
    assert.equal(made.headers.get('cache-control'), 'no-store');
    assert.equal(made.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(made.headers.get('referrer-policy'), 'no-referrer');
    const { hookId, readKey } = await made.json();
    assert.match(hookId, ID_RE); assert.match(readKey, ID_RE); assert.notEqual(hookId, readKey);

    const d1 = await fetch(s.base + '/hook/' + hookId, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE }, body: '{"action":"buy","timenow":"2026-11-01T12:00:00Z"}' });
    assert.equal(d1.status, 200); assert.equal(await d1.text(), 'ok');
    assert.equal(d1.headers.get('access-control-allow-origin'), null, 'the hook route sends no CORS header, even to the site');
    s.clock.t += 1000;
    assert.equal((await hook(s, hookId, 'Order sell filled on BTCUSDT', 'text/plain; charset=utf-8')).status, 200);

    const got = await events(s, readKey);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('access-control-allow-origin'), SITE);
    const page = await got.json();
    assert.deepEqual(page.events, [
      { seq: 1, t: T0, ct: 'application/json', body: '{"action":"buy","timenow":"2026-11-01T12:00:00Z"}' },
      { seq: 2, t: T0 + 1000, ct: 'text/plain; charset=utf-8', body: 'Order sell filled on BTCUSDT' },
    ]);
    assert.equal(page.count, 2); assert.equal(page.next, 2); assert.equal(page.more, false);
    assert.equal(page.createdAt, T0); assert.deepEqual(page.outages, []); assert.deepEqual(page.rejected, []);
    assert.deepEqual((await (await events(s, readKey, 1)).json()).events.map((e) => e.seq), [2]);

    const turned = await withKey(s, 'POST', '/api/capture/rotate', readKey);
    assert.equal(turned.status, 200);
    const next = (await turned.json()).hookId;
    assert.match(next, ID_RE); assert.notEqual(next, hookId);
    assert.equal((await hook(s, hookId, '{}')).status, 404, 'the old address is dead');
    assert.equal((await hook(s, next, '{}')).status, 200);

    assert.equal((await inboxFolders(s)).length, 1);
    const gone = await withKey(s, 'DELETE', '/api/capture/inbox', readKey);
    assert.equal(gone.status, 204);
    assert.equal(gone.headers.get('content-length'), null, 'a 204 carries no Content-Length');
    assert.deepEqual(await inboxFolders(s), [], 'no file remains');
    assert.equal((await events(s, readKey)).status, 404);
    assert.equal((await hook(s, next, '{}')).status, 404);
  } finally { await s.close(); }
});

test('status, health, paging and plain routing', async () => {
  const s = await boot({ config: { pageEvents: 2 } });
  try {
    const st = await fetch(s.base + '/api/capture/status');
    assert.deepEqual(await st.json(), { enabled: true, retentionDays: 90, maxEvents: 5000, maxBytes: 3_000_000 });
    const h = await fetch(s.base + '/healthz');
    assert.equal(h.status, 200); assert.equal(await h.text(), 'ok');
    const { hookId, readKey } = await newInbox(s);
    for (let i = 0; i < 5; i++) await hook(s, hookId, 'm' + i, 'text/plain');
    const p1 = await (await events(s, readKey)).json();
    assert.deepEqual([p1.events.map((e) => e.seq), p1.next, p1.more, p1.count], [[1, 2], 2, true, 5]);
    const p3 = await (await events(s, readKey, 4)).json();
    assert.deepEqual([p3.events.map((e) => e.seq), p3.more], [[5], false]);
    await hook(s, hookId, 'long type', 'text/plain; x=' + 'y'.repeat(300));
    assert.equal((await (await events(s, readKey, 5)).json()).events[0].ct.length, 100, 'the stored content type is cut to 100 characters');
    const wrongMethod = await fetch(s.base + '/hook/' + hookId);
    assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'POST');
    assert.equal((await fetch(s.base + '/')).status, 404, 'it serves no files');
    assert.equal((await fetch(s.base + '/index.html')).status, 404);
    assert.equal((await fetch(s.base + '/healthz?' + 'a'.repeat(2100))).status, 414);
    const longApi = await fetch(s.base + '/api/capture/events?' + 'a'.repeat(2100), { headers: { Origin: SITE } });
    assert.equal(longApi.status, 414);
    assert.equal(longApi.headers.get('access-control-allow-origin'), SITE, 'an error on an API path is readable by the site');
  } finally { await s.close(); }
});

test('one page of events is bounded in bytes, not in characters', async () => {
  const s = await boot({ config: { pageBytes: 400 } });
  try {
    const { hookId, readKey } = await newInbox(s);
    const wide = String.fromCharCode(0x5d0).repeat(100); /* 100 characters, 200 bytes */
    for (let i = 0; i < 3; i++) await hook(s, hookId, wide, 'text/plain');
    const p = await (await events(s, readKey)).json();
    assert.deepEqual([p.events.length, p.more, p.next], [1, true, 1]);
    assert.equal((await (await events(s, readKey, 2)).json()).events[0].body, wide);
  } finally { await s.close(); }
});

/* ---------- B2: who may read, and from where ---------- */

test('B2 a wrong key reads nothing, and other sites get no CORS', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    await hook(s, hookId, '{"a":1}');
    assert.equal((await events(s, 'f'.repeat(32))).status, 404);
    assert.equal((await events(s, hookId)).status, 404, 'the hook id is not a read key');
    assert.equal((await fetch(s.base + '/api/capture/events')).status, 401);
    assert.equal((await fetch(s.base + '/api/capture/events', { headers: { Authorization: 'Bearer nope' } })).status, 401);
    assert.equal((await fetch(s.base + '/api/capture/events', { headers: { Authorization: 'Basic ' + readKey } })).status, 401);

    const evil = await fetch(s.base + '/api/capture/events', { headers: { Authorization: 'Bearer ' + readKey, Origin: 'https://evil.test' } });
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    assert.equal((await create(s, { Origin: 'https://evil.test' })).status, 403);
    assert.equal((await fetch(s.base + '/api/capture/inboxes', { method: 'POST' })).status, 403, 'no Origin');
    assert.equal((await create(s, { 'Content-Type': 'text/plain' })).status, 403, 'a form-style post');

    const pre = await fetch(s.base + '/api/capture/events', { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), SITE);
    assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
    assert.match(pre.headers.get('vary'), /Origin/);
    const preEvil = await fetch(s.base + '/api/capture/events', { method: 'OPTIONS', headers: { Origin: 'https://evil.test', 'Access-Control-Request-Method': 'GET' } });
    assert.equal(preEvil.headers.get('access-control-allow-origin'), null);
  } finally { await s.close(); }
});

test('a read sent while "New address" is being saved still answers', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    await hook(s, hookId, '{"a":1}');
    const [turned, ...reads] = await Promise.all([withKey(s, 'POST', '/api/capture/rotate', readKey), ...Array.from({ length: 20 }, () => events(s, readKey))]);
    assert.equal(turned.status, 200);
    assert.deepEqual([...new Set(reads.map((r) => r.status))], [200], 'a 404 here would make the app throw the only code away');
  } finally { await s.close(); }
});

test('reads are limited per inbox, and the site can see how long to wait', async () => {
  const s = await boot({ config: { readsPerMinute: 3 } });
  try {
    const { readKey } = await newInbox(s);
    for (let i = 0; i < 3; i++) assert.equal((await events(s, readKey)).status, 200);
    const over = await events(s, readKey);
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers.get('retry-after')) > 0);
    assert.match(over.headers.get('access-control-expose-headers') || '', /Retry-After/);
    s.clock.t += 60_001;
    assert.equal((await events(s, readKey)).status, 200);
  } finally { await s.close(); }
});

/* ---------- B3: caps ---------- */

test('B3 too large, too fast and too many are refused, counted and not stored', async () => {
  const s = await boot({ config: { alertsPerMinute: 3, maxEvents: 5 } });
  try {
    const a = await newInbox(s);
    assert.equal((await hook(s, a.hookId, 'x'.repeat(64 * 1024 + 1), 'text/plain')).status, 413);
    assert.equal((await hook(s, a.hookId, 'x'.repeat(64 * 1024), 'text/plain')).status, 200, 'exactly 64 KB is allowed');
    assert.equal((await hook(s, a.hookId, 'two', 'text/plain')).status, 200);
    assert.equal((await hook(s, a.hookId, 'three', 'text/plain')).status, 200);
    s.clock.t += 5000;
    assert.equal((await hook(s, a.hookId, 'four', 'text/plain')).status, 429, 'over 3 a minute');
    s.clock.t += 60_000;
    assert.equal((await hook(s, a.hookId, 'five', 'text/plain')).status, 200);
    assert.equal((await hook(s, a.hookId, 'six', 'text/plain')).status, 200);
    s.clock.t += 60_000;
    assert.equal((await hook(s, a.hookId, 'seven', 'text/plain')).status, 429, 'over 5 events');
    const page = await (await events(s, a.readKey)).json();
    assert.equal(page.count, 5);
    assert.deepEqual(page.rejected, [
      { reason: 'size', from: T0, to: T0, n: 1 },
      { reason: 'rate', from: T0 + 5000, to: T0 + 5000, n: 1 },
      { reason: 'cap', from: T0 + 125_000, to: T0 + 125_000, n: 1 },
    ]);
    assert.ok(!page.events.some((e) => e.body === 'four' || e.body === 'seven'));
  } finally { await s.close(); }
});

test('refusals are kept as separate windows, survive a restart and expire', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = { t: T0 };
  const config = { alertsPerMinute: 1, maxRejectWindows: 3 };
  let s = await boot({ dir, clock, config });
  const a = await newInbox(s);
  const refusedAt = [];
  for (let i = 0; i < 5; i++) {
    clock.t = T0 + i * 10 * DAY;
    assert.equal((await hook(s, a.hookId, 'kept' + i, 'text/plain')).status, 200);
    clock.t += 1000;
    assert.equal((await hook(s, a.hookId, 'refused', 'text/plain')).status, 429);
    clock.t += 1000;
    assert.equal((await hook(s, a.hookId, 'refused again', 'text/plain')).status, 429);
    refusedAt.push(clock.t - 1000);
  }
  const windows = (await (await events(s, a.readKey)).json()).rejected;
  assert.deepEqual(windows, refusedAt.slice(2).map((t) => ({ reason: 'rate', from: t, to: t + 1000, n: 2 })), 'two refusals a second apart are one window; ten days apart they are not; only the last three are kept');
  await s.store.beat();
  await s.close();
  s = await boot({ dir, clock, config });
  try {
    assert.deepEqual((await (await events(s, a.readKey)).json()).rejected, windows, 'the counters were saved');
    clock.t = refusedAt[3] + 90 * DAY + 2000;
    await s.store.sweep();
    assert.deepEqual((await (await events(s, a.readKey)).json()).rejected.map((w) => w.from), [refusedAt[4]], 'a window older than the retention is dropped');
  } finally { await s.close(); }
});

test('B3 the byte cap counts what is on disk', async () => {
  const s = await boot({ config: { maxInboxBytes: 1000, alertsPerMinute: 1000 } });
  try {
    const a = await newInbox(s);
    let stored = 0;
    for (let i = 0; i < 12; i++) if ((await hook(s, a.hookId, 'y'.repeat(100), 'text/plain')).status === 200) stored++;
    const text = await readFile(join(s.dir, 'inboxes', (await inboxFolders(s))[0], 'events.jsonl'), 'utf8');
    assert.ok(Buffer.byteLength(text) <= 1000, 'the file never passes the cap');
    assert.equal(text.trim().split('\n').length, stored);
    assert.ok(stored >= 5 && stored < 12);
  } finally { await s.close(); }
});

test('B3 fifty deliveries at once, ten below the cap, store exactly ten', async () => {
  const s = await boot({ config: { maxEvents: 20, alertsPerMinute: 1000 } });
  try {
    const a = await newInbox(s);
    for (let i = 0; i < 10; i++) await hook(s, a.hookId, 'pre' + i, 'text/plain');
    const codes = await Promise.all(Array.from({ length: 50 }, (_, i) => hook(s, a.hookId, 'burst' + i, 'text/plain').then((r) => r.status)));
    assert.equal(codes.filter((c) => c === 200).length, 10);
    assert.ok(codes.every((c) => c === 200 || c === 429 || c === 503), 'the rest are told the inbox is full, or busy');
    const page = await (await events(s, a.readKey)).json();
    assert.equal(page.count, 20);
    assert.deepEqual(page.events.map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 1), 'no seq is repeated or skipped');
    assert.equal(page.rejected.reduce((n, w) => n + w.n, 0), 40, 'every refusal is counted');
  } finally { await s.close(); }
});

test('a burst that arrives at once still cannot pass the rate', async () => {
  const s = await boot({ config: { alertsPerMinute: 3 } });
  try {
    const a = await newInbox(s);
    /* All ten are let in together, before any is stored, so the first check sees none. */
    const codes = await Promise.all(Array.from({ length: 10 }, (_, i) => hook(s, a.hookId, 'burst' + i, 'text/plain').then((r) => r.status)));
    assert.deepEqual([codes.filter((c) => c === 200).length, codes.filter((c) => c === 429).length], [3, 7]);
    const page = await (await events(s, a.readKey)).json();
    assert.equal(page.count, 3);
    assert.deepEqual(page.rejected.map((w) => [w.reason, w.n]), [['rate', 7]]);
  } finally { await s.close(); }
});

test('a refusal that nothing else follows is still saved by the next heartbeat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = { t: T0 };
  let s = await boot({ dir, clock, config: { alertsPerMinute: 1 } });
  const a = await newInbox(s);
  await events(s, a.readKey); /* the first read is saved here, so the read after the restart writes nothing */
  await hook(s, a.hookId, 'kept', 'text/plain');
  clock.t += 1000;
  assert.equal((await hook(s, a.hookId, 'refused', 'text/plain')).status, 429);
  clock.t += 9000;
  await s.store.beat();
  await s.close();
  s = await boot({ dir, clock, config: { alertsPerMinute: 1 } });
  try {
    assert.deepEqual((await (await events(s, a.readKey)).json()).rejected, [{ reason: 'rate', from: T0 + 1000, to: T0 + 1000, n: 1 }]);
  } finally { await s.close(); }
});

test('an inbox that is over its rate or unknown is refused before the body is read', async () => {
  const s = await boot({ config: { alertsPerMinute: 1 } });
  try {
    const a = await newInbox(s);
    await hook(s, a.hookId, 'one', 'text/plain');
    const head = (id) => 'POST /hook/' + id + ' HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: 60000\r\n\r\n';
    /* The headers promise 60,000 bytes and none are sent: an answer can only come from the headers. */
    assert.match((await raw(s.port, head(a.hookId), 700)).answer, /^HTTP\/1\.1 429 /);
    assert.match((await raw(s.port, head('c'.repeat(32)), 700)).answer, /^HTTP\/1\.1 404 /);
  } finally { await s.close(); }
});

test('deliveries waiting on a slow disk are bounded; the rest are told to come back', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const fs = { ...fsp, appendFile: async (file, data, o) => { if (String(file).endsWith('events.jsonl')) await gate; return fsp.appendFile(file, data, o); } };
  const s = await boot({ fs, config: { maxPending: 3, alertsPerMinute: 1000 } });
  try {
    const a = await newInbox(s);
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => hook(s, a.hookId, 'slow' + i, 'text/plain').then((r) => r.status)));
    await sleep(300);
    release();
    const codes = await all;
    assert.deepEqual([codes.filter((c) => c === 200).length, codes.filter((c) => c === 503).length], [3, 7], 'a 503 makes TradingView send the alert again');
    const page = await (await events(s, a.readKey)).json();
    assert.equal(page.count, 3);
    assert.deepEqual(page.rejected.map((w) => [w.reason, w.n]), [['io', 7]]);
  } finally { await s.close(); }
});

test('opening inboxes: per address, per IPv6 /64, per day and in total', async () => {
  const s = await boot({ statfs: async () => ({ bsize: 1000, blocks: 60_000 }) });
  try {
    assert.equal(s.store.maxInboxes, 10, 'half of a 60 MB volume holds ten 3 MB inboxes');
    for (let i = 0; i < 5; i++) assert.equal((await create(s, { 'X-Real-IP': '203.0.113.7' })).status, 201);
    const sixth = await create(s, { 'X-Real-IP': '203.0.113.7' });
    assert.equal(sixth.status, 429);
    assert.ok(Number(sixth.headers.get('retry-after')) > 3600, 'the limit is per day');
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:aaaa::1' })).status, 201);
    for (let i = 0; i < 3; i++) assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:bbbb::' + i })).status, 201, 'same /64, still under 5');
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:cccc::9' })).status, 201);
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:dddd::9' })).status, 429, 'the /64 has had its five');
    assert.equal((await create(s, { 'X-Real-IP': '198.51.100.1' })).status, 503, 'the store is full at ten');
    assert.deepEqual(await (await create(s, { 'X-Real-IP': '198.51.100.2' })).json(), { error: 'full' });
    assert.equal((await inboxFolders(s)).length, 10);
    assert.ok(s.logs.some((l) => /refused.*full/.test(l)), 'the owner can see in the log that the store is full');
  } finally { await s.close(); }
});

test('opening inboxes: the daily total cannot be pushed out by a flood of addresses', async () => {
  const s = await boot({ config: { newInboxesPerDay: 3, limiterKeys: 20 } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await create(s, { 'X-Real-IP': '203.0.113.' + i })).status, 201);
    assert.equal((await create(s, { 'X-Real-IP': '203.0.113.50' })).status, 429);
    const flood = await Promise.all(Array.from({ length: 80 }, (_, i) => create(s, { 'X-Real-IP': '198.51.' + (i % 250) + '.' + (i + 1) }).then((r) => r.status)));
    assert.deepEqual([...new Set(flood)], [429], 'no address, however new, gets a fourth inbox today');
    s.clock.t += DAY + 1;
    assert.equal((await create(s, { 'X-Real-IP': '203.0.113.50' })).status, 201);
  } finally { await s.close(); }
});

test('opening inboxes: X-Real-IP counts only when the proxy is trusted', async () => {
  const s = await boot({ trustProxy: false });
  try {
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await create(s, { 'X-Real-IP': '203.0.113.' + i })).status);
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 429], 'six "different" addresses are one socket address');
  } finally { await s.close(); }
});

test('an inbox that could not be created keeps no slot', async () => {
  let failOnce = true;
  const fs = { ...fsp, mkdir: async (p, o) => { if (failOnce && /inboxes[\\/][0-9a-f]{64}$/.test(String(p))) { failOnce = false; throw Object.assign(new Error('disk'), { code: 'EIO' }); } return fsp.mkdir(p, o); } };
  const s = await boot({ fs });
  try {
    assert.equal((await create(s)).status, 503);
    assert.equal(s.store.inboxes, 0);
    assert.equal((await create(s)).status, 201);
    assert.equal(s.store.inboxes, 1);
  } finally { await s.close(); }
});

/* ---------- B4: nothing a client sends can stop the server ---------- */

test('B4 a thousand malformed requests, then the server still answers', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    const paths = ['/%E0%A4%A', '/hook/../' + hookId, '/hook/' + hookId + '/x', '/hook/' + 'g'.repeat(32), '/hook/' + hookId.toUpperCase(), '/hook/%00', '/api/capture/events?after=' + 'z'.repeat(50),
      '/api/capture/../../etc/passwd', '//evil.test/x.html', '/hook/' + hookId + '%0d%0aX: y', '/' + 'a'.repeat(3000), '/api/capture/events?after=-1', '/api/capture/events?after=1e99', '/\\..\\..\\x'];
    const jobs = [];
    for (let i = 0; i < 700; i++) {
      const p = paths[i % paths.length];
      const method = ['GET', 'POST', 'DELETE', 'PUT', 'OPTIONS'][i % 5];
      jobs.push(fetch(s.base + p, { method, headers: { Authorization: i % 3 ? 'Bearer ' + 'x'.repeat(i % 80) : 'Bearer ' + readKey, Origin: i % 2 ? SITE : 'null' }, body: method === 'GET' || method === 'OPTIONS' ? undefined : '{"a":' }).then((r) => r.status, () => 0));
      if (jobs.length === 50) { await Promise.all(jobs.splice(0)); }
    }
    await Promise.all(jobs);
    const junk = ['GET /\r\n\r\n', 'POST /hook/' + hookId + ' HTTP/1.1\r\nHost: x\r\nContent-Length: -5\r\n\r\n', 'POST /hook/' + hookId + ' HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999\r\n\r\nabc',
      Buffer.from([0, 255, 254, 13, 10, 13, 10]), 'GET / HTTP/9.9\r\n\r\n', 'POST /hook/' + hookId + ' HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n', 'GET /healthz HTTP/1.1\r\nHost: x\r\nX: ' + 'h'.repeat(20000) + '\r\n\r\n'];
    for (let i = 0; i < 300; i += 10) await Promise.all(Array.from({ length: 10 }, (_, k) => raw(s.port, junk[(i + k) % junk.length])));
    const h = await fetch(s.base + '/healthz');
    assert.equal(h.status, 200);
    s.clock.t += 120_000;
    assert.equal((await hook(s, hookId, '{"still":"here"}')).status, 200);
    const page = await (await events(s, readKey)).json();
    assert.ok(page.events.every((e) => e.body === '{"still":"here"}'), 'no malformed request stored anything');
  } finally { await s.close(); }
});

test('a chunked body with no Content-Length is counted on the stream', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    const chunk = (n) => n.toString(16) + '\r\n' + 'c'.repeat(n) + '\r\n';
    const head = 'POST /hook/' + hookId + ' HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n';
    assert.match((await raw(s.port, head + chunk(40_000) + chunk(30_000) + '0\r\n\r\n', 1500)).answer, /^HTTP\/1\.1 413 /);
    assert.match((await raw(s.port, head + chunk(40_000) + chunk(24_000) + '0\r\n\r\n', 1500)).answer, /^HTTP\/1\.1 200 /);
    assert.deepEqual((await (await events(s, readKey)).json()).events.map((e) => e.body.length), [64_000]);
  } finally { await s.close(); }
});

test('a connection that sends its headers or its body too slowly is closed', async () => {
  const s = await boot({ config: { headersTimeoutMs: 300, requestTimeoutMs: 600, connectionsCheckingMs: 100 } });
  try {
    const slowHead = await raw(s.port, 'GET /healthz HTTP/1.1\r\nHost: x\r\n', 0);
    assert.ok(slowHead.ms < 3000, 'unfinished headers were held for ' + slowHead.ms + ' ms');
    const { hookId } = await newInbox(s);
    const slowBody = await raw(s.port, 'POST /hook/' + hookId + ' HTTP/1.1\r\nHost: x\r\nContent-Length: 50\r\n\r\n0123456789', 0);
    assert.ok(slowBody.ms < 3000, 'an unfinished body was held for ' + slowBody.ms + ' ms');
    assert.equal((await fetch(s.base + '/healthz')).status, 200);
  } finally { await s.close(); }
});

/* ---------- B5: what the server missed ---------- */

test('B5 a stop longer than the outage line is recorded as an outage; a shorter one is not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = { t: T0 };
  let s = await boot({ dir, clock });
  const { hookId, readKey } = await newInbox(s);
  await hook(s, hookId, 'before', 'text/plain');
  for (let i = 0; i < 3; i++) { clock.t += 10_000; await s.store.beat(); }
  await s.close();
  const shortStop = CONFIG.outageMs - 1_000; /* under the line: nothing is recorded */
  clock.t += shortStop;
  s = await boot({ dir, clock });
  assert.deepEqual((await (await events(s, readKey)).json()).outages, [], 'a ' + shortStop / 1000 + ' s restart is not an outage');
  await s.close();
  const deployStop = CONFIG.outageMs + 1_000; /* the ~6 s a redeploy of the service takes */
  clock.t += deployStop;
  s = await boot({ dir, clock });
  const t1 = T0 + 30_000 + shortStop, t2 = t1 + deployStop;
  assert.deepEqual((await (await events(s, readKey)).json()).outages, [{ from: t1, to: t2 }], 'a redeploy-length stop is recorded');
  await s.close();
  clock.t += 600_000;
  s = await boot({ dir, clock });
  try {
    const page = await (await events(s, readKey)).json();
    assert.deepEqual(page.outages, [{ from: t1, to: t2 }, { from: t2, to: t2 + 600_000 }]);
    assert.deepEqual(page.events.map((e) => e.body), ['before'], 'events survive a restart');
    assert.equal((await hook(s, hookId, 'after', 'text/plain')).status, 200);
    assert.equal((await (await events(s, readKey)).json()).events[1].seq, 2, 'seq goes on after a restart');
    const later = await newInbox(s);
    assert.deepEqual((await (await events(s, later.readKey)).json()).outages, [], 'an inbox opened after the outage does not list it');
  } finally { await s.close(); }
});

test('a heartbeat that comes more than 3 s late is recorded as an outage, and old outages are dropped', async () => {
  const s = await boot();
  try {
    const { readKey } = await newInbox(s);
    s.clock.t += 10_000; await s.store.beat();
    s.clock.t += 12_900; await s.store.beat();
    assert.deepEqual((await (await events(s, readKey)).json()).outages, [], 'a heartbeat 2.9 s late is not a stall');
    s.clock.t += 13_001; await s.store.beat();
    assert.deepEqual((await (await events(s, readKey)).json()).outages, [{ from: T0 + 22_900, to: T0 + 35_901 }], 'the server was not answering: deliveries in that time may have timed out');
    s.clock.t += 121 * DAY;
    await s.store.sweep();
    assert.equal(await readFile(join(s.dir, 'outages.jsonl'), 'utf8'), '', 'an outage older than the longest-lived inbox is dropped');
  } finally { await s.close(); }
});

test('a damaged heartbeat file neither stops the start nor invents an outage from 1970', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = { t: T0 };
  let s = await boot({ dir, clock });
  const { readKey } = await newInbox(s);
  await s.close();
  await writeFile(join(dir, 'alive'), '');
  clock.t += 60_000;
  s = await boot({ dir, clock });
  assert.deepEqual((await (await events(s, readKey)).json()).outages, [], 'an empty file says nothing about when the server stopped');
  await s.close();
  await writeFile(join(dir, 'alive'), '17');
  clock.t += 60_000;
  s = await boot({ dir, clock });
  try {
    const out = (await (await events(s, readKey)).json()).outages;
    assert.equal(out.length, 1);
    assert.ok(out[0].from >= clock.t - 120 * DAY && out[0].to === clock.t, 'the outage is cut to the longest life of an inbox');
  } finally { await s.close(); }
});

/* ---------- B6: retention ---------- */

test('B6 the sweep removes events past 90 days, empty week-old inboxes and idle ones, nothing else', async () => {
  const s = await boot({ config: { alertsPerMinute: 1000 } });
  try {
    const a = await newInbox(s, { 'X-Real-IP': '203.0.113.1' });
    const empty = await newInbox(s, { 'X-Real-IP': '203.0.113.2' });
    const c = await newInbox(s, { 'X-Real-IP': '203.0.113.3' });
    await hook(s, a.hookId, 'a-old', 'text/plain');
    await hook(s, c.hookId, 'c-old', 'text/plain');
    s.clock.t = T0 + 50 * DAY;
    await hook(s, a.hookId, 'a-mid', 'text/plain');
    s.clock.t = T0 + 6 * DAY; /* a sweep before the week is up keeps the empty inbox */
    await s.store.sweep();
    assert.equal((await events(s, empty.readKey)).status, 200);

    s.clock.t = T0 + 91 * DAY;
    const counts = await s.store.sweep();
    assert.deepEqual(counts, { events: 2, inboxes: 1 });
    assert.equal((await events(s, empty.readKey)).status, 404, 'empty for more than 7 days');
    const pa = await (await events(s, a.readKey)).json(); /* this read also marks inbox a as read */
    assert.deepEqual(pa.events.map((e) => e.body), ['a-mid']);
    assert.equal(pa.count, 1);
    const pc = await (await events(s, c.readKey)).json();
    assert.deepEqual(pc.events, [], 'its only event expired, the inbox stays');
    assert.equal((await hook(s, a.hookId, 'a-new', 'text/plain')).status, 200);
    assert.equal((await (await events(s, a.readKey)).json()).events[1].seq, 3, 'seq is never reused after a sweep');

    s.clock.t = T0 + 91 * DAY + 121 * DAY + 1000;
    assert.deepEqual(await s.store.sweep(), { events: 0, inboxes: 2 }, 'both are idle for more than 120 days now; a removed inbox is counted once, not per event');
    assert.deepEqual(await inboxFolders(s), []);
  } finally { await s.close(); }
});

test('B6 a read keeps an idle inbox alive, and never shows an event past 90 days', async () => {
  const s = await boot();
  try {
    const a = await newInbox(s);
    await hook(s, a.hookId, 'one', 'text/plain');
    s.clock.t = T0 + 100 * DAY;
    const page = await (await events(s, a.readKey)).json(); /* no sweep has run */
    assert.deepEqual([page.events, page.count], [[], 0], 'the 90 days hold between sweeps too');
    s.clock.t = T0 + 200 * DAY;
    await s.store.sweep();
    assert.equal((await events(s, a.readKey)).status, 200, 'last read was 100 days ago');
  } finally { await s.close(); }
});

test('an inbox with no alert yet is kept for 30 days, and a read starts the count again', async () => {
  const s = await boot();
  try {
    const read = await newInbox(s, { 'X-Real-IP': '203.0.113.1' });
    await newInbox(s, { 'X-Real-IP': '203.0.113.2' });
    s.clock.t = T0 + 25 * DAY;
    await events(s, read.readKey);
    s.clock.t = T0 + 29 * DAY;
    await s.store.sweep();
    assert.equal(s.store.inboxes, 2, 'a strategy that has not traded for four weeks keeps its inbox');
    s.clock.t = T0 + 31 * DAY;
    await s.store.sweep();
    assert.equal(s.store.inboxes, 2, 'day 31 is still inside the day of grace: never earlier than the 30 days the copy states');
    s.clock.t = T0 + 31 * DAY + 1000;
    await s.store.sweep();
    assert.equal(s.store.inboxes, 1, 'never read, no alert for 30 days and the grace day: removed');
    s.clock.t = T0 + 55 * DAY;
    await s.store.sweep();
    assert.equal(s.store.inboxes, 1, 'read 30 days ago: kept');
    s.clock.t = T0 + 56 * DAY + 1000;
    await s.store.sweep();
    assert.equal(s.store.inboxes, 0, 'read more than 31 days ago and still no alert: removed');
  } finally { await s.close(); }
});

test('start() keeps the heartbeat and the sweep running', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const logs = [];
  const store = createStore({ dir, config: { ...CONFIG, heartbeatMs: 20, sweepEveryMs: 60 }, statfs: BIG_DISK, log: (l) => logs.push(String(l)) });
  await store.init();
  const first = Number(await readFile(join(dir, 'alive'), 'utf8'));
  store.start();
  await sleep(250);
  store.close();
  assert.ok(Number(await readFile(join(dir, 'alive'), 'utf8')) > first, 'the heartbeat file moved on');
  assert.ok(logs.some((l) => /^sweep: /.test(l)), 'a sweep ran and logged its counts: ' + logs.join(' | '));
});

/* ---------- B7: secrets in messages ---------- */

test('B7 the value of a secret-looking key is removed before storing; other messages are untouched', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    await hook(s, hookId, '{"passphrase":"x1y2z3","action":"buy","api_key":"K-999","nested":{"token":"deep-one","qty":2}}');
    await hook(s, hookId, '{"a": 1.0,  "signal":"long", "design":"x"}');
    await hook(s, hookId, 'token=abc123 plain text', 'text/plain');
    const [e1, e2, e3] = (await (await events(s, readKey)).json()).events;
    assert.deepEqual(JSON.parse(e1.body), { passphrase: REMOVED, action: 'buy', api_key: REMOVED, nested: { token: REMOVED, qty: 2 } });
    const disk = await readFile(join(s.dir, 'inboxes', (await inboxFolders(s))[0], 'events.jsonl'), 'utf8');
    assert.ok(!disk.includes('x1y2z3') && !disk.includes('K-999') && !disk.includes('deep-one'));
    assert.equal(e2.body, '{"a": 1.0,  "signal":"long", "design":"x"}', 'byte for byte: "signal" and "design" are not secrets');
    assert.equal(e3.body, 'token=abc123 plain text');
  } finally { await s.close(); }
});

test('redactSecrets: by key name, at any level it checks, and never a throw', () => {
  assert.equal(redactSecrets('{"Password":"p","x":1}'), JSON.stringify({ Password: REMOVED, x: 1 }));
  assert.equal(redactSecrets('{"secret":null,"apiKey":5,"api-key":"k","signature":"s","authToken":"t"}'), JSON.stringify({ secret: REMOVED, apiKey: REMOVED, 'api-key': REMOVED, signature: REMOVED, authToken: REMOVED }));
  assert.equal(redactSecrets('{"key":"k","pwd":"p","license":"l","webhook":"https://x/y"}'), JSON.stringify({ key: REMOVED, pwd: REMOVED, license: REMOVED, webhook: REMOVED }));
  assert.equal(redactSecrets('[{"token":"t","side":"buy"}]'), JSON.stringify([{ token: REMOVED, side: 'buy' }]), 'a list of commands');
  assert.equal(redactSecrets('{"data":{"orders":[{"auth":"a","q":1}]}}'), JSON.stringify({ data: { orders: [{ auth: REMOVED, q: 1 }] } }));
  assert.equal(redactSecrets(String.fromCharCode(0xfeff) + '{"token":"t"}'), JSON.stringify({ token: REMOVED }), 'a byte-order mark does not hide the message');
  for (const same of ['plain', '"token"', '{"signal":"buy","design":1,"keyword":"x","monkey":2,"ticker":"BTC"}', '{"broken":', '', '[1,2,3]', '{"a":{"b":{"c":1}}}']) assert.equal(redactSecrets(same), same);
  /* The rule is by substring, so a harmless key can match. The docs name the substrings. */
  assert.equal(redactSecrets('{"author":"me"}'), JSON.stringify({ author: REMOVED }));
  /* Deeper than it checks: it cannot say the message is clean, so the message is not stored. */
  const deep = '{"a":'.repeat(12) + '{"token":"t"}' + '}'.repeat(12);
  assert.equal(redactSecrets(deep), UNCHECKED);
  const wide = JSON.stringify(Array.from({ length: 6000 }, (_, i) => ({ i })));
  assert.equal(redactSecrets(wide), UNCHECKED);
  const abyss = '['.repeat(31_000) + ']'.repeat(31_000);
  const started = Date.now();
  assert.ok([abyss, UNCHECKED].includes(redactSecrets(abyss)), 'no throw on absurd nesting');
  assert.ok(Date.now() - started < 2000);
  assert.equal(REMOVED, '[removed by PineCheck]');
  assert.match(UNCHECKED, /^\[message removed by PineCheck/);
});

/* ---------- B8: storage that is off or broken ---------- */

test('B8 with no folder or an unwritable one, status says so and deliveries get 503', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'pc-cap-')), 'a-file');
  await writeFile(file, 'x');
  for (const dir of [undefined, '', join(file, 'under-a-file')]) {
    const s = await boot({ dir });
    try {
      assert.deepEqual(await (await fetch(s.base + '/api/capture/status')).json(), { enabled: false });
      assert.equal((await hook(s, 'a'.repeat(32), '{}')).status, 503, 'TradingView resends after a 5xx');
      assert.equal((await create(s)).status, 503);
      assert.equal((await events(s, 'a'.repeat(32))).status, 503);
      assert.equal((await fetch(s.base + '/healthz')).status, 200);
    } finally { await s.close(); }
  }
});

test('B8 a failed write answers 503, is counted, and the server carries on', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    const folder = join(s.dir, 'inboxes', (await inboxFolders(s))[0]);
    await mkdir(join(folder, 'events.jsonl')); /* a folder where the file should be: every append fails */
    assert.equal((await hook(s, hookId, '{"a":1}')).status, 503);
    await rm(join(folder, 'events.jsonl'), { recursive: true });
    assert.equal((await hook(s, hookId, '{"a":2}')).status, 200);
    const page = await (await events(s, readKey)).json();
    assert.deepEqual(page.events.map((e) => [e.seq, e.body]), [[1, '{"a":2}']]);
    assert.deepEqual(page.rejected.map((w) => [w.reason, w.n]), [['io', 1]]);
  } finally { await s.close(); }
});

test('a write that fails half-way leaves no fragment for the next alert to stick to', async () => {
  let failNext = false;
  const fs = { ...fsp, appendFile: async (file, data, o) => {
    if (failNext && String(file).endsWith('events.jsonl')) { failNext = false; await fsp.appendFile(file, String(data).slice(0, 25)); throw Object.assign(new Error('disk'), { code: 'EIO' }); }
    return fsp.appendFile(file, data, o);
  } };
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  let s = await boot({ dir, fs });
  const { hookId, readKey } = await newInbox(s);
  assert.equal((await hook(s, hookId, 'first', 'text/plain')).status, 200);
  failNext = true;
  assert.equal((await hook(s, hookId, 'lost', 'text/plain')).status, 503);
  assert.equal((await hook(s, hookId, 'second', 'text/plain')).status, 200);
  const page = await (await events(s, readKey)).json();
  assert.deepEqual([page.events.map((e) => [e.seq, e.body]), page.count], [[[1, 'first'], [2, 'second']], 2]);
  await s.close();
  s = await boot({ dir });
  try {
    assert.deepEqual(await bodies(s, readKey), ['first', 'second'], 'and it is still readable after a restart');
  } finally { await s.close(); }
});

test('a torn last line from a crash is dropped at start, and the rest is kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  let s = await boot({ dir });
  const { hookId, readKey } = await newInbox(s);
  await hook(s, hookId, 'whole', 'text/plain');
  await s.close();
  const file = join(dir, 'inboxes', (await readdir(join(dir, 'inboxes')))[0], 'events.jsonl');
  await writeFile(file, (await readFile(file, 'utf8')) + '{"seq":2,"t":17,"ct":"text/pl');
  s = await boot({ dir });
  try {
    assert.deepEqual(await bodies(s, readKey), ['whole']);
    assert.equal((await hook(s, hookId, 'next', 'text/plain')).status, 200);
    assert.deepEqual((await (await events(s, readKey)).json()).events.map((e) => e.seq), [1, 2]);
  } finally { await s.close(); }
});

test('an alert whose meta write was lost still protects its inbox after a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  let s = await boot({ dir });
  const { hookId, readKey } = await newInbox(s);
  const folder = join(dir, 'inboxes', (await inboxFolders(s))[0]);
  await mkdir(join(folder, 'meta.json.tmp')); /* from here on the meta file cannot be rewritten */
  assert.equal((await hook(s, hookId, 'kept', 'text/plain')).status, 200, 'the alert itself is on disk');
  await s.close();
  await rm(join(folder, 'meta.json.tmp'), { recursive: true });
  assert.equal(JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')).lastEventAt, null, 'the meta file never learned of the alert');
  s = await boot({ dir, clock: { t: T0 + 8 * DAY } });
  try {
    assert.deepEqual(await bodies(s, readKey), ['kept'], 'the sweep did not take a week-old inbox with an alert in it for an unused one');
    assert.equal((await hook(s, hookId, 'next', 'text/plain')).status, 200);
    assert.deepEqual((await (await events(s, readKey)).json()).events.map((e) => e.seq), [1, 2], 'seq was rebuilt from the file');
  } finally { await s.close(); }
});

test('start-up never deletes an inbox that holds alerts, and one bad inbox does not stop the rest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  let s = await boot({ dir });
  const a = await newInbox(s, { 'X-Real-IP': '203.0.113.1' });
  await hook(s, a.hookId, 'a1', 'text/plain');
  const folderA = (await inboxFolders(s))[0];
  const b = await newInbox(s, { 'X-Real-IP': '203.0.113.2' });
  await hook(s, b.hookId, 'b1', 'text/plain');
  const c = await newInbox(s, { 'X-Real-IP': '203.0.113.3' });
  await hook(s, c.hookId, 'c1', 'text/plain');
  const d = await newInbox(s, { 'X-Real-IP': '203.0.113.4' });
  await hook(s, d.hookId, 'd1', 'text/plain');
  const all = await inboxFolders(s);
  let folderC = null, folderD = null;
  for (const f of all) {
    const text = await readFile(join(dir, 'inboxes', f, 'events.jsonl'), 'utf8');
    if (text.includes('c1')) folderC = f;
    if (text.includes('d1')) folderD = f;
  }
  await s.close();
  await rm(join(dir, 'inboxes', folderD, 'meta.json')); /* alerts, but no meta at all */
  await writeFile(join(dir, 'inboxes', folderA, 'meta.json'), ''); /* what an unsynced rename can leave after a host crash */
  await rm(join(dir, 'inboxes', folderC, 'events.jsonl'));
  await mkdir(join(dir, 'inboxes', folderC, 'events.jsonl')); /* cannot be read as a file */
  await mkdir(join(dir, 'inboxes', '0'.repeat(64))); /* a creation that never finished: no meta, no events */
  await mkdir(join(dir, 'inboxes', 'not-an-inbox'));
  s = await boot({ dir });
  try {
    assert.equal(s.store.enabled, true, 'storage came up');
    assert.deepEqual(await bodies(s, b.readKey), ['b1'], 'the healthy inbox works');
    assert.match(await readFile(join(dir, 'inboxes', folderA, 'events.jsonl'), 'utf8'), /a1/, 'the alerts of the inbox with a broken meta are still on disk');
    assert.equal((await events(s, a.readKey)).status, 404);
    assert.equal((await events(s, c.readKey)).status, 404);
    const left = await inboxFolders(s);
    assert.ok(left.includes(folderA) && left.includes(folderC) && left.includes(folderD) && left.includes('not-an-inbox'), 'nothing that holds data, or is not ours, was deleted');
    assert.match(await readFile(join(dir, 'inboxes', folderD, 'events.jsonl'), 'utf8'), /d1/, 'alerts with no meta file beside them are kept, not taken for a leftover');
    assert.ok(!left.includes('0'.repeat(64)), 'the empty leftover is cleaned up');
    const logged = s.logs.join('\n');
    assert.equal((logged.match(/skipped at start/g) || []).length, 3, logged);
    assert.ok(!logged.includes(folderA) && !logged.includes(folderC) && !logged.includes(folderD), 'and the log names no folder');
  } finally { await s.close(); }
});

test('a "New address" or a delete that fails changes nothing', async () => {
  let failRm = false;
  const fs = { ...fsp, rm: async (p, o) => { if (failRm && /inboxes[\\/][0-9a-f]{64}$/.test(String(p))) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fsp.rm(p, o); } };
  const s = await boot({ fs });
  try {
    const { hookId, readKey } = await newInbox(s);
    const folder = join(s.dir, 'inboxes', (await inboxFolders(s))[0]);
    await mkdir(join(folder, 'meta.json.tmp'));
    assert.equal((await withKey(s, 'POST', '/api/capture/rotate', readKey)).status, 503);
    await rm(join(folder, 'meta.json.tmp'), { recursive: true });
    assert.equal((await hook(s, hookId, 'still the old address', 'text/plain')).status, 200);
    failRm = true;
    assert.equal((await withKey(s, 'DELETE', '/api/capture/inbox', readKey)).status, 503);
    assert.deepEqual(await bodies(s, readKey), ['still the old address'], 'a delete that failed left the inbox usable');
    failRm = false;
    assert.equal((await withKey(s, 'DELETE', '/api/capture/inbox', readKey)).status, 204);
    assert.deepEqual(await inboxFolders(s), []);
  } finally { await s.close(); }
});

/* ---------- B9: logs ---------- */

test('B9 the log never holds a message, an id, a key or an address', async () => {
  const s = await boot({ config: { alertsPerMinute: 2 } });
  try {
    const { hookId, readKey } = await newInbox(s, { 'X-Real-IP': '203.0.113.77' });
    await hook(s, hookId, '{"note":"very-private-message"}');
    await hook(s, hookId, 'very-private-text', 'text/plain');
    await hook(s, hookId, 'over the rate', 'text/plain');
    await events(s, readKey);
    await events(s, 'e'.repeat(32));
    const folder = join(s.dir, 'inboxes', (await inboxFolders(s))[0]);
    await mkdir(join(folder, 'meta.json.tmp')); /* makes the next meta write fail inside the server */
    s.clock.t += 120_000;
    await hook(s, hookId, 'after-a-broken-meta', 'text/plain');
    await withKey(s, 'POST', '/api/capture/rotate', readKey);
    await s.store.sweep();
    const all = s.logs.join('\n');
    assert.ok(s.logs.length >= 1, 'something was logged: ' + all);
    for (const secret of [hookId, readKey, 'very-private', 'over the rate', 'after-a-broken', '203.0.113.77', '127.0.0.1', (await inboxFolders(s))[0]]) {
      assert.ok(!all.includes(secret), 'the log holds "' + secret + '": ' + all);
    }
  } finally { await s.close(); }
});

/* ---------- small pure parts ---------- */

test('addressKey: IPv4 as it is, IPv6 by its /64, mapped IPv4 unwrapped', () => {
  assert.equal(addressKey('203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2');
  assert.equal(addressKey('2001:db8:1:2::1'), '2001:db8:1:2');
  assert.equal(addressKey('2001:db8::1'), '2001:db8:0:0');
  assert.equal(addressKey('::1'), '0:0:0:0');
  assert.equal(addressKey(''), 'unknown');
  assert.equal(addressKey(undefined), 'unknown');
  assert.equal(addressKey('x'.repeat(500)).length <= 64, true, 'a forged header cannot grow the table key');
});

test('createLimiter: a window per key, and a bounded table that drops only its oldest keys', () => {
  const clock = { t: 0 };
  const lim = createLimiter(() => clock.t, 100);
  assert.deepEqual([lim.allow('a', 2, 1000), lim.allow('a', 2, 1000), lim.allow('a', 2, 1000)], [true, true, false]);
  assert.equal(lim.allow('b', 2, 1000), true);
  assert.equal(lim.retryAfter('a', 1000), 1);
  clock.t = 1001;
  assert.equal(lim.allow('a', 2, 1000), true);
  for (let i = 0; i < 1000; i++) lim.allow('k' + i, 2, 1000);
  assert.equal(lim.size(), 100, 'full, not emptied');
  assert.equal(lim.allow('k999', 1, 1000), false, 'a key that was just counted is still counted');
});

test('the server refuses to start on a Node that ignores the flush option', () => {
  assert.deepEqual(['18.19.0', '20.9.0', '20.10.0', '21.0.0', '21.1.0', '22.1.0', '24.18.0'].map(nodeIsRecentEnough), [false, false, true, false, true, true, true]);
});
