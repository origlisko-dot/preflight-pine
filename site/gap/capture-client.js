/* Reality Gap — live capture: the one module of the site that sends a request to a server
   other than the site's own (stage 8, R8-14). It talks only to the capture server named in
   PC_CONFIG.captureUrl. It sends no file, no script and no report: only the inbox's read key
   in a header. Nothing here runs until the user opens the Live capture block. */

import { isSaneMs } from './capture.js';

/** The capture server's address, without a trailing slash. Empty when capture is switched off. */
export const captureBase = () => String((globalThis.PC_CONFIG && globalThis.PC_CONFIG.captureUrl) || '').replace(/\/+$/, '');

/* Every answer is { ok, status, data, retryAfter }. status 0 means the server was not reached. */
async function call(path, { method = 'GET', key = null, json = false } = {}) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (json) headers['Content-Type'] = 'application/json';
  let res;
  try {
    /* 15 s: a request that hangs must not leave the block waiting for ever. */
    res = await fetch(captureBase() + path, { method, headers, body: json ? '{}' : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
  } catch (e) {
    return { ok: false, status: 0, data: null, retryAfter: 0 };
  }
  let data = null;
  if (res.status !== 204) { try { data = await res.json(); } catch (e) { data = null; } }
  return { ok: res.ok, status: res.status, data, retryAfter: Number(res.headers.get('Retry-After')) || 0 };
}

export const createInbox = () => call('/api/capture/inboxes', { method: 'POST', json: true });
export const rotateHook = (readKey) => call('/api/capture/rotate', { method: 'POST', key: readKey });
export const removeInbox = (readKey) => call('/api/capture/inbox', { method: 'DELETE', key: readKey });

/** How many alerts an inbox holds and when it was opened, without downloading them. */
export async function inboxInfo(readKey) {
  const r = await call('/api/capture/events?after=' + Number.MAX_SAFE_INTEGER, { key: readKey });
  if (!r.ok) return { ok: false, status: r.status, retryAfter: r.retryAfter };
  /* An answer that is not what the server sends is treated as a server fault (status 500). */
  if (!r.data || !Number.isInteger(r.data.count) || r.data.count < 0 || !isSaneMs(r.data.createdAt)) return { ok: false, status: 500, retryAfter: 0 };
  return { ok: true, status: 200, count: r.data.count, createdAt: r.data.createdAt };
}

/** Every captured event, page by page. Twelve pages is more than a full inbox needs. */
export async function listEvents(readKey) {
  const events = [];
  let after = 0;
  let last = null;
  for (let page = 0; page < 12; page++) {
    const r = await call('/api/capture/events?after=' + after, { key: readKey });
    if (!r.ok) return { ok: false, status: r.status, retryAfter: r.retryAfter };
    if (!r.data || !Array.isArray(r.data.events) || !isSaneMs(r.data.createdAt)) return { ok: false, status: 500, retryAfter: 0 };
    last = r.data;
    for (const e of r.data.events) {
      /* A time no date can be made of would throw when it is shown; such an event is dropped. */
      if (e && isSaneMs(e.t) && Number.isFinite(e.seq) && typeof e.body === 'string') events.push({ seq: e.seq, t: e.t, ct: typeof e.ct === 'string' ? e.ct : '', body: e.body });
    }
    if (!r.data.more) break;
    after = r.data.next;
  }
  return { ok: true, status: 200, events, createdAt: last.createdAt,
    rejected: Array.isArray(last.rejected) ? last.rejected : [], outages: Array.isArray(last.outages) ? last.outages : [] };
}
