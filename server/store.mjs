// Storage of the capture server: one folder per inbox under CAPTURE_DIR, JSON Lines for the
// events (stage 8 spec, section B-2). No database, no dependencies. The clock is injected.
//
//   CAPTURE_DIR/
//     alive            epoch ms of the last heartbeat
//     outages.jsonl    {from, to}: times the server was not running
//     inboxes/<sha256(readKey)>/
//       meta.json      {v, hookHash, createdAt, lastEventAt, lastReadAt, nextSeq, rejected}
//       events.jsonl   {seq, t, ct, body}
//
// The server keeps only the SHA-256 of the hook id and of the read key. Neither id is ever
// part of a file path, and nothing here logs an id, a message or a folder name.
import { mkdir, readFile, writeFile, appendFile, rename, rm, readdir, statfs as fsStatfs } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { join } from 'node:path';
import { CONFIG } from './config.mjs';

const DAY = 86_400_000;
export const ID_RE = /^[0-9a-f]{32}$/;
const FOLDER_RE = /^[0-9a-f]{64}$/;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const newId = () => randomBytes(16).toString('hex');
const noRejections = () => ({ cap: { n: 0, first: null, last: null }, rate: { n: 0, first: null, last: null } });
const codeOf = (err) => (err && (err.code || err.name)) || 'error';

export function createStore({ dir, now = Date.now, config = CONFIG, statfs = fsStatfs, log = () => {} } = {}) {
  const byHook = new Map();   // hook hash -> inbox
  const byRead = new Map();   // read hash -> inbox
  const root = dir ? join(dir, 'inboxes') : null;
  let outages = [];
  let enabled = false;
  let maxInboxes = config.maxInboxes;
  let timer = null;

  /* ---------- files ---------- */
  async function writeAtomic(file, text) {
    await writeFile(file + '.tmp', text);
    await rename(file + '.tmp', file);
  }
  async function saveMeta(b) {
    await writeAtomic(join(b.dir, 'meta.json'), JSON.stringify({ v: 1, hookHash: b.hookHash, createdAt: b.createdAt, lastEventAt: b.lastEventAt, lastReadAt: b.lastReadAt, nextSeq: b.nextSeq, rejected: b.rejected }));
    b.dirty = false;
    b.savedAt = now();
  }
  /* A meta write that fails is not a lost alert: the event is already in events.jsonl and the
     counters are rebuilt from it at the next start. */
  async function saveMetaSoft(b) {
    try { await saveMeta(b); } catch (err) { b.dirty = true; log('store: meta write failed (' + codeOf(err) + ')'); }
  }
  const parseLine = (line) => {
    try { const e = JSON.parse(line); return e && Number.isInteger(e.seq) && Number.isFinite(e.t) && typeof e.body === 'string' ? e : null; } catch { return null; }
  };
  async function readEvents(b) {
    let text = '';
    try { text = await readFile(join(b.dir, 'events.jsonl'), 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const lines = text.split('\n').filter(Boolean);
    return { lines, bytes: Buffer.byteLength(text) };
  }

  /* One queue per inbox: the cap check, the append and the meta update of one delivery finish
     before the next one starts, so two deliveries at the cap cannot both pass. */
  function enqueue(b, fn) {
    const run = b.queue.then(() => (b.dead ? { ok: false, reason: 'unknown' } : fn()));
    b.queue = run.catch(() => {});
    return run;
  }

  /* ---------- start ---------- */
  async function loadInbox(name) {
    const folder = join(root, name);
    let meta = null;
    try { meta = JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')); } catch { meta = null; }
    if (!FOLDER_RE.test(name) || !meta || typeof meta.hookHash !== 'string' || !Number.isFinite(meta.createdAt)) {
      /* Left over from a crash between creating the folder and writing its meta. */
      await rm(folder, { recursive: true, force: true }).catch(() => {});
      return;
    }
    const b = { dir: folder, readHash: name, hookHash: meta.hookHash, createdAt: meta.createdAt, lastEventAt: meta.lastEventAt ?? null, lastReadAt: meta.lastReadAt ?? null,
      nextSeq: Number.isInteger(meta.nextSeq) ? meta.nextSeq : 1, rejected: { ...noRejections(), ...(meta.rejected || {}) }, count: 0, bytes: 0, recent: [], queue: Promise.resolve(), dead: false, dirty: false, savedAt: 0 };
    const { lines, bytes } = await readEvents(b);
    const good = lines.filter((line) => parseLine(line));
    b.bytes = bytes;
    if (good.length !== lines.length) { /* a torn last line from a crash in the middle of an append */
      const text = good.map((line) => line + '\n').join('');
      await writeAtomic(join(folder, 'events.jsonl'), text);
      b.bytes = Buffer.byteLength(text);
    }
    b.count = good.length;
    if (good.length) b.nextSeq = Math.max(b.nextSeq, parseLine(good[good.length - 1]).seq + 1);
    byHook.set(b.hookHash, b);
    byRead.set(b.readHash, b);
  }

  async function init() {
    enabled = false;
    if (!dir) return false;
    try {
      await mkdir(root, { recursive: true });
      await writeFile(join(dir, '.probe'), String(now()));
      await rm(join(dir, '.probe'), { force: true });
    } catch (err) {
      log('store: folder is not writable (' + codeOf(err) + ')');
      return false;
    }
    try {
      const s = await statfs(dir);
      const total = Number(s.bsize) * Number(s.blocks);
      if (total > 0) maxInboxes = Math.max(1, Math.min(config.maxInboxes, Math.floor(total / 2 / config.maxInboxBytes)));
    } catch { /* keep the configured number */ }
    for (const name of await readdir(root)) await loadInbox(name);
    try {
      const text = await readFile(join(dir, 'outages.jsonl'), 'utf8');
      outages = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && Number.isFinite(o.from) && Number.isFinite(o.to));
    } catch { outages = []; }
    let last = NaN;
    try { last = Number(await readFile(join(dir, 'alive'), 'utf8')); } catch { last = NaN; }
    const t = now();
    if (last > 0 && t - last > config.outageMs) {
      const gap = { from: last, to: t };
      outages.push(gap);
      await appendFile(join(dir, 'outages.jsonl'), JSON.stringify(gap) + '\n');
    }
    enabled = true;
    await beat();
    await sweep();
    return true;
  }

  /* Heartbeat: the time written here is what an outage is measured from at the next start. */
  async function beat() {
    if (!enabled) return;
    try { await writeAtomic(join(dir, 'alive'), String(now())); } catch (err) { log('store: heartbeat failed (' + codeOf(err) + ')'); }
    for (const b of byRead.values()) if (b.dirty) await enqueue(b, () => saveMetaSoft(b));
  }
  function start() {
    if (timer || !enabled) return;
    let ticks = 0;
    timer = setInterval(() => {
      beat().catch(() => {});
      if (++ticks % Math.round(DAY / config.heartbeatMs) === 0) sweep().then((c) => log('sweep: removed ' + c.events + ' events and ' + c.inboxes + ' inboxes'), () => {});
    }, config.heartbeatMs);
    timer.unref();
  }
  function close() { if (timer) clearInterval(timer); timer = null; }

  /* ---------- inboxes ---------- */
  async function createInbox() {
    if (!enabled) return { ok: false, reason: 'disabled' };
    if (byRead.size >= maxInboxes) return { ok: false, reason: 'full' };
    const hookId = newId();
    const readKey = newId();
    const b = { dir: join(root, sha(readKey)), readHash: sha(readKey), hookHash: sha(hookId), createdAt: now(), lastEventAt: null, lastReadAt: null, nextSeq: 1,
      rejected: noRejections(), count: 0, bytes: 0, recent: [], queue: Promise.resolve(), dead: false, dirty: false, savedAt: 0 };
    byRead.set(b.readHash, b); /* reserve the place before the first await, so the total cannot be passed */
    try {
      await mkdir(b.dir, { recursive: true });
      await saveMeta(b);
    } catch (err) {
      byRead.delete(b.readHash);
      await rm(b.dir, { recursive: true, force: true }).catch(() => {});
      log('store: inbox could not be created (' + codeOf(err) + ')');
      return { ok: false, reason: 'io' };
    }
    byHook.set(b.hookHash, b);
    return { ok: true, hookId, readKey };
  }

  const hasHook = (hookId) => ID_RE.test(hookId) && byHook.has(sha(hookId));

  function noteRejected(b, reason, t) {
    const r = b.rejected[reason];
    r.n += 1;
    if (r.first === null) r.first = t;
    r.last = t;
    b.dirty = true; /* written by the next heartbeat, so a flood of refused requests is not a flood of writes */
  }

  function append(hookId, { ct = '', body = '' } = {}) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = ID_RE.test(hookId) ? byHook.get(sha(hookId)) : null;
    if (!b) return Promise.resolve({ ok: false, reason: 'unknown' });
    return enqueue(b, async () => {
      if (b.hookHash !== sha(hookId)) return { ok: false, reason: 'unknown' }; /* the address was changed while this waited */
      const t = now();
      b.recent = b.recent.filter((x) => x > t - 60_000);
      if (b.recent.length >= config.alertsPerMinute) { noteRejected(b, 'rate', t); return { ok: false, reason: 'rate' }; }
      const line = JSON.stringify({ seq: b.nextSeq, t, ct: String(ct).slice(0, 100), body }) + '\n';
      const size = Buffer.byteLength(line);
      if (b.count >= config.maxEvents || b.bytes + size > config.maxInboxBytes) { noteRejected(b, 'cap', t); return { ok: false, reason: 'cap' }; }
      try {
        /* flush: the line is on the disk, not only in the system's write cache, before the
           sender is told 200. */
        await appendFile(join(b.dir, 'events.jsonl'), line, { flush: true });
      } catch (err) {
        log('store: append failed (' + codeOf(err) + ')');
        return { ok: false, reason: 'io' };
      }
      const seq = b.nextSeq;
      b.recent.push(t); b.count += 1; b.bytes += size; b.nextSeq += 1; b.lastEventAt = t;
      await saveMetaSoft(b);
      return { ok: true, seq };
    });
  }

  function list(readKey, after = 0) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = ID_RE.test(readKey) ? byRead.get(sha(readKey)) : null;
    if (!b || !byHook.has(b.hookHash)) return Promise.resolve({ ok: false, reason: 'unknown' });
    return enqueue(b, async () => {
      const { lines } = await readEvents(b);
      const events = [];
      let bytes = 0, more = false;
      for (const line of lines) {
        const e = parseLine(line);
        if (!e || e.seq <= after) continue;
        if (events.length >= config.pageEvents || (events.length && bytes + line.length > config.pageBytes)) { more = true; break; }
        events.push({ seq: e.seq, t: e.t, ct: typeof e.ct === 'string' ? e.ct : '', body: e.body });
        bytes += line.length;
      }
      const t = now();
      if (b.lastReadAt === null || t - b.lastReadAt >= DAY) { b.lastReadAt = t; await saveMetaSoft(b); }
      return { ok: true, events, next: events.length ? events[events.length - 1].seq : after, more, count: b.count, createdAt: b.createdAt,
        rejected: b.rejected, outages: outages.filter((o) => o.to > b.createdAt) };
    });
  }

  function rotate(readKey) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = ID_RE.test(readKey) ? byRead.get(sha(readKey)) : null;
    if (!b || !byHook.has(b.hookHash)) return Promise.resolve({ ok: false, reason: 'unknown' });
    return enqueue(b, async () => {
      const hookId = newId();
      const old = b.hookHash;
      b.hookHash = sha(hookId);
      try { await saveMeta(b); } catch (err) { b.hookHash = old; log('store: new address could not be saved (' + codeOf(err) + ')'); return { ok: false, reason: 'io' }; }
      byHook.delete(old);
      byHook.set(b.hookHash, b);
      return { ok: true, hookId };
    });
  }

  async function drop(b) {
    b.dead = true;
    byHook.delete(b.hookHash);
    byRead.delete(b.readHash);
    await rm(b.dir, { recursive: true, force: true });
  }
  function remove(readKey) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = ID_RE.test(readKey) ? byRead.get(sha(readKey)) : null;
    if (!b || !byHook.has(b.hookHash)) return Promise.resolve({ ok: false, reason: 'unknown' });
    return enqueue(b, async () => {
      try { await drop(b); } catch (err) { log('store: delete failed (' + codeOf(err) + ')'); return { ok: false, reason: 'io' }; }
      return { ok: true };
    });
  }

  /* ---------- retention (R8-6) ---------- */
  async function sweep() {
    const counts = { events: 0, inboxes: 0 };
    if (!enabled) return counts;
    const t = now();
    for (const b of [...byRead.values()]) {
      await enqueue(b, async () => {
        const neverUsed = b.lastEventAt === null && t - b.createdAt > config.emptyInboxDays * DAY;
        const idle = t - Math.max(b.lastEventAt ?? b.createdAt, b.lastReadAt ?? b.createdAt) > config.idleInboxDays * DAY;
        if (neverUsed || idle) {
          try { await drop(b); counts.inboxes += 1; } catch (err) { log('store: sweep could not delete an inbox (' + codeOf(err) + ')'); }
          return { ok: true };
        }
        const { lines } = await readEvents(b);
        const kept = lines.filter((line) => { const e = parseLine(line); return e && e.t >= t - config.retentionDays * DAY; });
        if (kept.length !== lines.length) {
          const text = kept.map((l) => l + '\n').join('');
          await writeAtomic(join(b.dir, 'events.jsonl'), text);
          counts.events += lines.length - kept.length;
          b.count = kept.length;
          b.bytes = Buffer.byteLength(text);
        }
        return { ok: true };
      }).catch((err) => { log('store: sweep failed for an inbox (' + codeOf(err) + ')'); });
    }
    const keepFrom = t - config.idleInboxDays * DAY;
    if (outages.some((o) => o.to < keepFrom)) {
      outages = outages.filter((o) => o.to >= keepFrom);
      await writeAtomic(join(dir, 'outages.jsonl'), outages.map((o) => JSON.stringify(o) + '\n').join('')).catch(() => {});
    }
    return counts;
  }

  return {
    init, start, close, beat, sweep, createInbox, hasHook, append, list, rotate, remove,
    get enabled() { return enabled; },
    get maxInboxes() { return maxInboxes; },
    get inboxes() { return byRead.size; },
    status: () => (enabled ? { enabled: true, retentionDays: config.retentionDays, maxEvents: config.maxEvents, maxBytes: config.maxInboxBytes } : { enabled: false }),
  };
}
