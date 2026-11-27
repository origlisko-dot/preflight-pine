// Storage of the capture server: one folder per inbox under CAPTURE_DIR, JSON Lines for the
// events (stage 8 spec, section B-2). No database, no dependencies. The clock and the file
// functions are injected, so tests can move time and break the disk.
//
//   CAPTURE_DIR/
//     alive            epoch ms of the last heartbeat
//     outages.jsonl    {from, to}: times the server was not running, or not answering
//     inboxes/<sha256(readKey)>/
//       meta.json      {v, hookHash, createdAt, lastEventAt, lastReadAt, nextSeq, rejected}
//       events.jsonl   {seq, t, ct, body}
//
// The server keeps only the SHA-256 of the hook id and of the read key. Neither id is ever
// part of a file path, and nothing here logs an id, a message or a folder name.
import * as nodeFs from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { join } from 'node:path';
import { CONFIG } from './config.mjs';

const DAY = 86_400_000;
export const ID_RE = /^[0-9a-f]{32}$/;
const FOLDER_RE = /^[0-9a-f]{64}$/;
const REASONS = ['rate', 'cap', 'size', 'io'];
const sha = (s) => createHash('sha256').update(s).digest('hex');
const newId = () => randomBytes(16).toString('hex');
const codeOf = (err) => (err && (err.code || err.name)) || 'error';
const GONE = { ok: false, reason: 'unknown' };

export function createStore({ dir, now = Date.now, config = CONFIG, statfs, log = () => {}, fs = nodeFs } = {}) {
  const { mkdir, readFile, writeFile, appendFile, rename, rm, readdir, truncate } = fs;
  const byHook = new Map();   // hook hash -> inbox
  const byRead = new Map();   // read hash -> inbox
  const root = dir ? join(dir, 'inboxes') : null;
  let outages = [];
  let enabled = false;
  let maxInboxes = config.maxInboxes;
  let timer = null;
  let lastBeatAt = null;
  let lastSweepAt = 0;
  let lastFullLogAt = -Infinity;

  /* ---------- files ---------- */
  /* Written to the disk before the rename, so a host crash cannot leave an empty file under
     the real name. */
  async function writeAtomic(file, text) {
    await writeFile(file + '.tmp', text, { flush: true });
    await rename(file + '.tmp', file);
  }
  async function saveMeta(b) {
    await writeAtomic(join(b.dir, 'meta.json'), JSON.stringify({ v: 1, hookHash: b.hookHash, createdAt: b.createdAt, lastEventAt: b.lastEventAt, lastReadAt: b.lastReadAt, nextSeq: b.nextSeq, rejected: b.rejected }));
    b.dirty = false;
  }
  /* A meta write that fails is not a lost alert: the event is already in events.jsonl, and
     seq and the time of the last alert are rebuilt from that file at the next start. */
  async function saveMetaSoft(b) {
    try { await saveMeta(b); } catch (err) { b.dirty = true; log('store: meta write failed (' + codeOf(err) + ')'); }
  }
  const parseLine = (line) => {
    try { const e = JSON.parse(line); return e && Number.isInteger(e.seq) && Number.isFinite(e.t) && typeof e.body === 'string' ? e : null; } catch { return null; }
  };
  async function readEvents(b) {
    let text = '';
    try { text = await readFile(join(b.dir, 'events.jsonl'), 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    return { lines: text.split('\n').filter(Boolean), bytes: Buffer.byteLength(text) };
  }
  async function writeEvents(b, lines) {
    const text = lines.map((l) => l + '\n').join('');
    await writeAtomic(join(b.dir, 'events.jsonl'), text);
    b.count = lines.length;
    b.bytes = Buffer.byteLength(text);
  }
  const blank = (folder, readHash) => ({ dir: folder, readHash, hookHash: '', createdAt: 0, lastEventAt: null, lastReadAt: null, nextSeq: 1, rejected: [],
    count: 0, bytes: 0, recent: [], reads: [], pending: 0, queue: Promise.resolve(), ready: false, dead: false, dirty: false });

  /* One queue per inbox: the cap check, the append and the meta update of one delivery finish
     before the next one starts, so two deliveries at the cap cannot both pass. */
  function enqueue(b, fn) {
    const run = b.queue.then(() => (b.dead ? GONE : fn()));
    b.queue = run.catch(() => {});
    return run;
  }
  const inboxOf = (readKey) => {
    const b = ID_RE.test(readKey) ? byRead.get(sha(readKey)) : null;
    return b && b.ready && !b.dead ? b : null;
  };

  /* ---------- what the server could not record (R8-12) ---------- */
  /* Refusals are kept as windows: one more within five minutes extends the last window of the
     same reason, otherwise a new one starts. A span from the first refusal ever to the last
     would hide every signal in between. */
  function noteRejected(b, reason, t) {
    let last = null;
    for (let i = b.rejected.length - 1; i >= 0 && !last; i--) if (b.rejected[i].reason === reason) last = b.rejected[i];
    if (last && t >= last.from && t - last.to <= config.rejectJoinMs) { last.to = Math.max(last.to, t); last.n += 1; }
    else {
      b.rejected.push({ reason, from: t, to: t, n: 1 });
      while (b.rejected.length > config.maxRejectWindows) b.rejected.shift();
    }
    b.dirty = true; /* written by the next heartbeat, so a flood of refused requests is not a flood of writes */
  }
  async function addOutage(gap) {
    outages.push(gap);
    try { await appendFile(join(dir, 'outages.jsonl'), JSON.stringify(gap) + '\n', { flush: true }); } catch (err) { log('store: outage could not be saved (' + codeOf(err) + ')'); }
  }

  /* ---------- start ---------- */
  async function loadInbox(name) {
    if (!FOLDER_RE.test(name)) return; /* not ours: left alone */
    const b = blank(join(root, name), name);
    let metaText = null, metaMissing = false;
    try { metaText = await readFile(join(b.dir, 'meta.json'), 'utf8'); } catch (err) { if (err.code === 'ENOENT') metaMissing = true; else throw err; }
    const { lines, bytes } = await readEvents(b);
    if (metaMissing && lines.length === 0) {
      /* Left over from a creation that never finished: no meta, no alerts. */
      await rm(b.dir, { recursive: true, force: true });
      return;
    }
    let meta = null;
    try { meta = JSON.parse(metaText); } catch { meta = null; }
    if (!meta || typeof meta.hookHash !== 'string' || !Number.isFinite(meta.createdAt)) {
      /* It holds alerts but cannot be served. Never deleted here: a person can still repair it. */
      throw Object.assign(new Error('unreadable meta'), { code: 'EBADMETA' });
    }
    Object.assign(b, { hookHash: meta.hookHash, createdAt: meta.createdAt, lastEventAt: Number.isFinite(meta.lastEventAt) ? meta.lastEventAt : null,
      lastReadAt: Number.isFinite(meta.lastReadAt) ? meta.lastReadAt : null, nextSeq: Number.isInteger(meta.nextSeq) ? meta.nextSeq : 1,
      rejected: Array.isArray(meta.rejected) ? meta.rejected.filter((w) => w && REASONS.includes(w.reason) && Number.isFinite(w.from) && Number.isFinite(w.to) && Number.isInteger(w.n)) : [] });
    const good = lines.filter((line) => parseLine(line));
    b.count = good.length;
    b.bytes = bytes;
    if (good.length !== lines.length) await writeEvents(b, good); /* a torn line from a crash in the middle of an append */
    if (good.length) {
      const last = parseLine(good[good.length - 1]);
      b.nextSeq = Math.max(b.nextSeq, last.seq + 1);
      b.lastEventAt = Math.max(b.lastEventAt ?? 0, last.t);
    }
    b.ready = true;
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
      const s = await (statfs || fs.statfs)(dir);
      const total = Number(s.bsize) * Number(s.blocks);
      if (total > 0) maxInboxes = Math.max(1, Math.min(config.maxInboxes, Math.floor(total / 2 / config.maxInboxBytes)));
    } catch { /* keep the configured number */ }
    let names = [];
    try { names = await readdir(root); } catch (err) { log('store: inboxes could not be listed (' + codeOf(err) + ')'); return false; }
    for (const name of names) {
      /* One inbox that cannot be read must not stop the others, or the process. */
      try { await loadInbox(name); } catch (err) { log('store: an inbox was skipped at start (' + codeOf(err) + ')'); }
    }
    try {
      const text = await readFile(join(dir, 'outages.jsonl'), 'utf8');
      outages = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && Number.isFinite(o.from) && Number.isFinite(o.to));
    } catch { outages = []; }
    enabled = true;
    await sweep();
    /* Last, so that the outage ends as close as possible to the moment the server listens. */
    let last = NaN;
    try { last = Number(await readFile(join(dir, 'alive'), 'utf8')); } catch { last = NaN; }
    const t = now();
    if (Number.isFinite(last) && last > 0 && last <= t && t - last > config.outageMs) {
      await addOutage({ from: Math.max(last, t - config.idleInboxDays * DAY), to: t });
    }
    lastBeatAt = null;
    await beat();
    return true;
  }

  /* Heartbeat. The time written here is what an outage is measured from at the next start.
     A heartbeat that comes late means the process was not answering either, and deliveries
     in that time may have timed out at the sender: that is recorded as an outage too. */
  async function beat() {
    if (!enabled) return;
    const t = now();
    if (lastBeatAt !== null && t - lastBeatAt > config.heartbeatMs + config.stallMs) await addOutage({ from: lastBeatAt, to: t });
    lastBeatAt = t;
    try { await writeAtomic(join(dir, 'alive'), String(t)); } catch (err) { log('store: heartbeat failed (' + codeOf(err) + ')'); }
    for (const b of byRead.values()) if (b.dirty && b.ready) await enqueue(b, () => saveMetaSoft(b));
  }
  function start() {
    if (timer || !enabled) return;
    lastSweepAt = now();
    timer = setInterval(() => {
      beat().catch(() => {});
      if (now() - lastSweepAt >= config.sweepEveryMs) {
        lastSweepAt = now();
        sweep().then((c) => log('sweep: removed ' + c.events + ' events and ' + c.inboxes + ' inboxes'), () => {});
      }
    }, config.heartbeatMs);
    timer.unref();
  }
  function close() { if (timer) clearInterval(timer); timer = null; }

  /* ---------- inboxes ---------- */
  async function createInbox() {
    if (!enabled) return { ok: false, reason: 'disabled' };
    if (byRead.size >= maxInboxes) {
      if (now() - lastFullLogAt > 600_000) { lastFullLogAt = now(); log('inboxes: creation refused (full, ' + byRead.size + ' of ' + maxInboxes + ')'); }
      return { ok: false, reason: 'full' };
    }
    const hookId = newId();
    const readKey = newId();
    const b = blank(join(root, sha(readKey)), sha(readKey));
    b.hookHash = sha(hookId);
    b.createdAt = now();
    byRead.set(b.readHash, b); /* the place is taken before the first await, so the total cannot be passed */
    try {
      await mkdir(b.dir, { recursive: true });
      await saveMeta(b);
    } catch (err) {
      byRead.delete(b.readHash);
      await rm(b.dir, { recursive: true, force: true }).catch(() => {});
      log('store: inbox could not be created (' + codeOf(err) + ')');
      return { ok: false, reason: 'io' };
    }
    b.ready = true;
    byHook.set(b.hookHash, b);
    return { ok: true, hookId, readKey };
  }

  /* Events past the retention are never served, also between two sweeps. */
  async function expire(b, t) {
    const { lines } = await readEvents(b);
    const kept = lines.filter((line) => { const e = parseLine(line); return e && e.t >= t - config.retentionDays * DAY; });
    if (kept.length !== lines.length) await writeEvents(b, kept);
    return { lines: kept, removed: lines.length - kept.length };
  }

  /* A delivery, in two steps. reserve() runs before the body is read and costs nothing: an
     unknown address, an inbox over its rate or its cap, and one with too many deliveries in
     flight are refused from memory. The caller then reads the body and calls append(), or
     cancel() when the body never arrived or was too large. */
  function reserve(hookId) {
    if (!enabled) return { ok: false, reason: 'disabled' };
    const b = ID_RE.test(hookId) ? byHook.get(sha(hookId)) : null;
    if (!b || !b.ready || b.dead) return GONE;
    const t = now();
    if (b.pending >= config.maxPending) { noteRejected(b, 'io', t); return { ok: false, reason: 'busy' }; }
    b.recent = b.recent.filter((x) => x > t - 60_000);
    if (b.recent.length >= config.alertsPerMinute) { noteRejected(b, 'rate', t); return { ok: false, reason: 'rate' }; }
    if (b.count >= config.maxEvents || b.bytes >= config.maxInboxBytes) { noteRejected(b, 'cap', t); return { ok: false, reason: 'cap' }; }
    b.pending += 1;
    let open = true;
    const done = () => { if (open) { open = false; b.pending -= 1; } };
    return {
      ok: true,
      cancel(reason) { done(); if (reason && !b.dead) noteRejected(b, reason, now()); },
      /* `prepare` (the removal of secrets) runs here, after the delivery was accepted. */
      append({ ct = '', body = '', prepare = (x) => x } = {}) {
        return enqueue(b, async () => {
          if (b.hookHash !== sha(hookId)) return GONE; /* the address was changed while this waited */
          const at = now();
          b.recent = b.recent.filter((x) => x > at - 60_000);
          if (b.recent.length >= config.alertsPerMinute) { noteRejected(b, 'rate', at); return { ok: false, reason: 'rate' }; }
          const line = JSON.stringify({ seq: b.nextSeq, t: at, ct: String(ct).slice(0, 100), body: prepare(body) }) + '\n';
          const size = Buffer.byteLength(line);
          if (b.count >= config.maxEvents || b.bytes + size > config.maxInboxBytes) { noteRejected(b, 'cap', at); return { ok: false, reason: 'cap' }; }
          const file = join(b.dir, 'events.jsonl');
          try {
            /* flush: the line is on the disk, not only in the system's write cache, before the
               sender is told 200. */
            await appendFile(file, line, { flush: true });
          } catch (err) {
            /* Whatever part of the line did land is cut off, so the next line starts clean. */
            await truncate(file, b.bytes).catch(() => {});
            noteRejected(b, 'io', at);
            log('store: append failed (' + codeOf(err) + ')');
            return { ok: false, reason: 'io' };
          }
          const seq = b.nextSeq;
          b.recent.push(at); b.count += 1; b.bytes += size; b.nextSeq += 1; b.lastEventAt = at;
          await saveMetaSoft(b);
          return { ok: true, seq };
        }).finally(done);
      },
    };
  }

  function list(readKey, after = 0) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = inboxOf(readKey);
    if (!b) return Promise.resolve(GONE);
    const t0 = now();
    b.reads = b.reads.filter((x) => x > t0 - 60_000);
    if (b.reads.length >= config.readsPerMinute) return Promise.resolve({ ok: false, reason: 'rate', retryAfter: Math.max(1, Math.ceil((b.reads[0] + 60_000 - t0) / 1000)) });
    b.reads.push(t0);
    return enqueue(b, async () => {
      const t = now();
      const { lines } = await expire(b, t);
      const events = [];
      let bytes = 0, more = false;
      for (const line of lines) {
        const e = parseLine(line);
        if (!e || e.seq <= after) continue;
        const size = Buffer.byteLength(line);
        if (events.length >= config.pageEvents || (events.length && bytes + size > config.pageBytes)) { more = true; break; }
        events.push({ seq: e.seq, t: e.t, ct: typeof e.ct === 'string' ? e.ct : '', body: e.body });
        bytes += size;
      }
      if (b.lastReadAt === null || t - b.lastReadAt >= DAY) { b.lastReadAt = t; await saveMetaSoft(b); }
      return { ok: true, events, next: events.length ? events[events.length - 1].seq : after, more, count: b.count, createdAt: b.createdAt,
        rejected: b.rejected.map((w) => ({ ...w })), outages: outages.filter((o) => o.to > b.createdAt) };
    });
  }

  function rotate(readKey) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = inboxOf(readKey);
    if (!b) return Promise.resolve(GONE);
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

  /* The folder goes first. If that fails nothing has changed and the inbox still works. */
  async function drop(b) {
    await rm(b.dir, { recursive: true, force: true });
    b.dead = true;
    byHook.delete(b.hookHash);
    byRead.delete(b.readHash);
  }
  function remove(readKey) {
    if (!enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    const b = inboxOf(readKey);
    if (!b) return Promise.resolve(GONE);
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
      if (!b.ready) continue;
      await enqueue(b, async () => {
        /* A strategy can go weeks without a trade. Its owner looking at the inbox counts as use,
           so a watched inbox is not deleted under the first alert it is waiting for. */
        const neverUsed = b.count === 0 && b.lastEventAt === null && t - Math.max(b.createdAt, b.lastReadAt ?? 0) > config.emptyInboxDays * DAY + DAY;
        /* One day of grace on both rules: a read is written to disk at most once a day, so the
           stored time can be up to a day older than the last real read. With the grace an inbox
           is never deleted before the days the copy promises have passed. */
        const idle = t - Math.max(b.lastEventAt ?? b.createdAt, b.lastReadAt ?? b.createdAt) > config.idleInboxDays * DAY + DAY;
        if (neverUsed || idle) {
          try { await drop(b); counts.inboxes += 1; } catch (err) { log('store: sweep could not delete an inbox (' + codeOf(err) + ')'); }
          return { ok: true };
        }
        counts.events += (await expire(b, t)).removed;
        const fresh = b.rejected.filter((w) => w.to >= t - config.retentionDays * DAY);
        if (fresh.length !== b.rejected.length) { b.rejected = fresh; b.dirty = true; }
        return { ok: true };
      }).catch((err) => { log('store: sweep failed for an inbox (' + codeOf(err) + ')'); });
    }
    const keepFrom = t - config.idleInboxDays * DAY;
    if (outages.some((o) => o.to < keepFrom)) {
      outages = outages.filter((o) => o.to >= keepFrom);
      await writeAtomic(join(dir, 'outages.jsonl'), outages.map((o) => JSON.stringify(o) + '\n').join('')).catch((err) => { log('store: outages could not be trimmed (' + codeOf(err) + ')'); });
    }
    return counts;
  }

  return {
    init, start, close, beat, sweep, createInbox, reserve, list, rotate, remove,
    get enabled() { return enabled; },
    get maxInboxes() { return maxInboxes; },
    get inboxes() { return byRead.size; },
    status: () => (enabled ? { enabled: true, retentionDays: config.retentionDays, maxEvents: config.maxEvents, maxBytes: config.maxInboxBytes } : { enabled: false }),
  };
}
