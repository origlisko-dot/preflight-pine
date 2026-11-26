// Stage 8, Part B: the capture server (server/). Real HTTP on an ephemeral port, a temp folder
// for storage and an injected clock. Acceptance lines B1 to B9 of the stage 8 spec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { CONFIG } from '../server/config.mjs';
import { createStore, ID_RE } from '../server/store.mjs';
import { createServer } from '../server/server.mjs';
import { redactSecrets, REMOVED } from '../server/redact.mjs';
import { addressKey, createLimiter } from '../server/limits.mjs';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);
const SITE = 'https://site.test';
const BIG_DISK = async () => ({ bsize: 4096, blocks: 25_000_000 });

async function boot(opts = {}) {
  const dir = 'dir' in opts ? opts.dir : await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = opts.clock || { t: T0 };
  const logs = [];
  const config = { ...CONFIG, ...(opts.config || {}) };
  const store = createStore({ dir, now: () => clock.t, config, statfs: opts.statfs || BIG_DISK, log: (l) => logs.push(String(l)) });
  await store.init();
  const server = createServer({ store, config, now: () => clock.t, siteOrigins: [SITE], trustProxy: true, log: (l) => logs.push(String(l)) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const close = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); store.close(); };
  return { dir, clock, logs, store, server, base, config, close };
}
const create = (s, headers = {}) => fetch(s.base + '/api/capture/inboxes', { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json', ...headers }, body: '{}' });
const newInbox = async (s, headers) => { const r = await create(s, headers); assert.equal(r.status, 201); return r.json(); };
const hook = (s, id, body, ct = 'application/json') => fetch(s.base + '/hook/' + id, { method: 'POST', headers: { 'Content-Type': ct }, body });
const events = (s, key, after) => fetch(s.base + '/api/capture/events' + (after === undefined ? '' : '?after=' + after), { headers: { Authorization: 'Bearer ' + key, Origin: SITE } });
const inboxFolders = async (s) => readdir(join(s.dir, 'inboxes'));

/* ---------- B1: the whole life of an inbox ---------- */

test('B1 create, deliver, read, new address, delete', async () => {
  const s = await boot();
  try {
    const made = await create(s);
    assert.equal(made.status, 201);
    assert.equal(made.headers.get('cache-control'), 'no-store');
    assert.equal(made.headers.get('x-content-type-options'), 'nosniff');
    const { hookId, readKey } = await made.json();
    assert.match(hookId, ID_RE); assert.match(readKey, ID_RE); assert.notEqual(hookId, readKey);

    const d1 = await hook(s, hookId, '{"action":"buy","timenow":"2026-11-01T12:00:00Z"}');
    assert.equal(d1.status, 200); assert.equal(await d1.text(), 'ok');
    assert.equal(d1.headers.get('access-control-allow-origin'), null, 'the hook route sends no CORS header');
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
    assert.equal(page.createdAt, T0); assert.deepEqual(page.outages, []);
    assert.deepEqual(page.rejected, { cap: { n: 0, first: null, last: null }, rate: { n: 0, first: null, last: null } });
    assert.deepEqual((await (await events(s, readKey, 1)).json()).events.map((e) => e.seq), [2]);

    const turned = await fetch(s.base + '/api/capture/rotate', { method: 'POST', headers: { Authorization: 'Bearer ' + readKey, Origin: SITE } });
    assert.equal(turned.status, 200);
    const next = (await turned.json()).hookId;
    assert.match(next, ID_RE); assert.notEqual(next, hookId);
    assert.equal((await hook(s, hookId, '{}')).status, 404, 'the old address is dead');
    assert.equal((await hook(s, next, '{}')).status, 200);

    assert.equal((await inboxFolders(s)).length, 1);
    const gone = await fetch(s.base + '/api/capture/inbox', { method: 'DELETE', headers: { Authorization: 'Bearer ' + readKey, Origin: SITE } });
    assert.equal(gone.status, 204);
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
    const wrongMethod = await fetch(s.base + '/hook/' + hookId);
    assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'POST');
    assert.equal((await fetch(s.base + '/')).status, 404, 'it serves no files');
    assert.equal((await fetch(s.base + '/index.html')).status, 404);
    assert.equal((await fetch(s.base + '/healthz?' + 'a'.repeat(2100))).status, 414);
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
    assert.deepEqual(page.rejected.rate, { n: 1, first: T0 + 5000, last: T0 + 5000 });
    assert.deepEqual(page.rejected.cap, { n: 1, first: T0 + 125_000, last: T0 + 125_000 });
    assert.ok(!page.events.some((e) => e.body === 'four' || e.body === 'seven'));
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
    assert.equal(codes.filter((c) => c === 429).length, 40);
    const page = await (await events(s, a.readKey)).json();
    assert.equal(page.count, 20);
    assert.deepEqual(page.events.map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 1), 'no seq is repeated or skipped');
    assert.equal(page.rejected.cap.n, 40);
  } finally { await s.close(); }
});

test('opening inboxes: per address, per IPv6 /64, per day and in total', async () => {
  const s = await boot({ statfs: async () => ({ bsize: 1000, blocks: 60_000 }) });
  try {
    assert.equal(s.store.maxInboxes, 10, 'half of a 60 MB volume holds ten 3 MB inboxes');
    for (let i = 0; i < 5; i++) assert.equal((await create(s, { 'X-Real-IP': '203.0.113.7' })).status, 201);
    const sixth = await create(s, { 'X-Real-IP': '203.0.113.7' });
    assert.equal(sixth.status, 429);
    assert.ok(Number(sixth.headers.get('retry-after')) > 0);
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:aaaa::1' })).status, 201);
    for (let i = 0; i < 3; i++) assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:bbbb::' + i })).status, 201, 'same /64, still under 5');
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:cccc::9' })).status, 201);
    assert.equal((await create(s, { 'X-Real-IP': '2001:db8:1:2:dddd::9' })).status, 429, 'the /64 has had its five');
    assert.equal((await create(s, { 'X-Real-IP': '198.51.100.1' })).status, 503, 'the store is full at ten');
    assert.deepEqual(await (await create(s, { 'X-Real-IP': '198.51.100.2' })).json(), { error: 'full' });
    assert.equal((await inboxFolders(s)).length, 10);
  } finally { await s.close(); }
});

test('opening inboxes: the daily total', async () => {
  const s = await boot({ config: { newInboxesPerDay: 3 } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await create(s, { 'X-Real-IP': '203.0.113.' + i })).status, 201);
    assert.equal((await create(s, { 'X-Real-IP': '203.0.113.50' })).status, 429);
    s.clock.t += DAY + 1;
    assert.equal((await create(s, { 'X-Real-IP': '203.0.113.50' })).status, 201);
  } finally { await s.close(); }
});

/* ---------- B4: nothing a client sends can stop the server ---------- */

const raw = (port, bytes) => new Promise((resolve) => {
  const sock = net.connect(port, '127.0.0.1', () => { sock.write(bytes); setTimeout(() => sock.destroy(), 60); });
  sock.on('error', () => {}); sock.on('close', resolve);
});

test('B4 a thousand malformed requests, then the server still answers', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    const port = s.server.address().port;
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
    for (let i = 0; i < 300; i += 10) await Promise.all(Array.from({ length: 10 }, (_, k) => raw(port, junk[(i + k) % junk.length])));
    const h = await fetch(s.base + '/healthz');
    assert.equal(h.status, 200);
    assert.equal((await hook(s, hookId, '{"still":"here"}')).status, 200);
    const page = await (await events(s, readKey)).json();
    assert.ok(page.events.every((e) => e.body === '{"still":"here"}'), 'no malformed request stored anything');
  } finally { await s.close(); }
});

/* ---------- B5: what the server missed ---------- */

test('B5 a stop longer than 20 s is recorded as an outage; a short one is not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-cap-'));
  const clock = { t: T0 };
  let s = await boot({ dir, clock });
  const { hookId, readKey } = await newInbox(s);
  await hook(s, hookId, 'before', 'text/plain');
  clock.t += 30_000; await s.store.beat();
  await s.close();
  clock.t += 15_000;
  s = await boot({ dir, clock });
  assert.deepEqual((await (await events(s, readKey)).json()).outages, [], 'a 15 s restart is not an outage');
  await s.close();
  clock.t += 600_000;
  s = await boot({ dir, clock });
  try {
    const page = await (await events(s, readKey)).json();
    assert.deepEqual(page.outages, [{ from: T0 + 45_000, to: T0 + 645_000 }]);
    assert.deepEqual(page.events.map((e) => e.body), ['before'], 'events survive a restart');
    assert.equal((await hook(s, hookId, 'after', 'text/plain')).status, 200);
    assert.equal((await (await events(s, readKey)).json()).events[1].seq, 2, 'seq goes on after a restart');
    const later = await newInbox(s);
    assert.deepEqual((await (await events(s, later.readKey)).json()).outages, [], 'an inbox opened after the outage does not list it');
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

    s.clock.t = T0 + 91 * DAY + 121 * DAY;
    assert.deepEqual(await s.store.sweep(), { events: 0, inboxes: 2 }, 'both are idle for more than 120 days now; a removed inbox is counted once, not per event');
    assert.deepEqual(await inboxFolders(s), []);
  } finally { await s.close(); }
});

test('B6 a read keeps an idle inbox alive', async () => {
  const s = await boot();
  try {
    const a = await newInbox(s);
    await hook(s, a.hookId, 'one', 'text/plain');
    s.clock.t = T0 + 100 * DAY;
    await events(s, a.readKey);
    s.clock.t = T0 + 200 * DAY;
    await s.store.sweep();
    assert.equal((await events(s, a.readKey)).status, 200, 'last read was 100 days ago');
  } finally { await s.close(); }
});

/* ---------- B7: secrets in messages ---------- */

test('B7 the value of a secret-looking key is removed before storing; other messages are untouched', async () => {
  const s = await boot();
  try {
    const { hookId, readKey } = await newInbox(s);
    await hook(s, hookId, '{"passphrase":"x1y2z3","action":"buy","api_key":"K-999","nested":{"token":"deep"}}');
    await hook(s, hookId, '{"a": 1.0,  "signal":"long", "design":"x"}');
    await hook(s, hookId, 'token=abc123 plain text', 'text/plain');
    const [e1, e2, e3] = (await (await events(s, readKey)).json()).events;
    assert.deepEqual(JSON.parse(e1.body), { passphrase: REMOVED, action: 'buy', api_key: REMOVED, nested: { token: 'deep' } });
    const disk = await readFile(join(s.dir, 'inboxes', (await inboxFolders(s))[0], 'events.jsonl'), 'utf8');
    assert.ok(!disk.includes('x1y2z3') && !disk.includes('K-999'));
    assert.equal(e2.body, '{"a": 1.0,  "signal":"long", "design":"x"}', 'byte for byte: "signal" and "design" are not secrets');
    assert.equal(e3.body, 'token=abc123 plain text');
  } finally { await s.close(); }
});

test('redactSecrets: top-level keys only, and only for a JSON object', () => {
  assert.equal(redactSecrets('{"Password":"p","x":1}'), JSON.stringify({ Password: REMOVED, x: 1 }));
  assert.equal(redactSecrets('{"secret":null,"apiKey":5,"api-key":"k","signature":"s","authToken":"t"}'), JSON.stringify({ secret: REMOVED, apiKey: REMOVED, 'api-key': REMOVED, signature: REMOVED, authToken: REMOVED }));
  for (const same of ['plain', '[{"token":"t"}]', '"token"', '{"signal":"buy","design":1}', '{"broken":', '']) assert.equal(redactSecrets(same), same);
  /* The rule is by substring, so a harmless key can match. The docs name the substrings. */
  assert.equal(redactSecrets('{"author":"me"}'), JSON.stringify({ author: REMOVED }));
  assert.equal(REMOVED, '[removed by PineCheck]');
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

test('B8 a failed write answers 503 and the server carries on', async () => {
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
    const page = await (await events(s, readKey)).json();
    assert.deepEqual(page.events.map((e) => e.body), ['whole']);
    assert.equal((await hook(s, hookId, 'next', 'text/plain')).status, 200);
    assert.deepEqual((await (await events(s, readKey)).json()).events.map((e) => e.seq), [1, 2]);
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
    await fetch(s.base + '/api/capture/rotate', { method: 'POST', headers: { Authorization: 'Bearer ' + readKey } });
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

test('createLimiter: a window per key, and a bounded table', () => {
  const clock = { t: 0 };
  const lim = createLimiter(() => clock.t, 100);
  assert.deepEqual([lim.allow('a', 2, 1000), lim.allow('a', 2, 1000), lim.allow('a', 2, 1000)], [true, true, false]);
  assert.equal(lim.allow('b', 2, 1000), true);
  assert.equal(lim.retryAfter('a', 1000), 1);
  clock.t = 1001;
  assert.equal(lim.allow('a', 2, 1000), true);
  for (let i = 0; i < 1000; i++) lim.allow('k' + i, 2, 1000);
  assert.ok(lim.size() <= 100);
});
