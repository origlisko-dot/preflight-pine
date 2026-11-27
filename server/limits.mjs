// Rate limiting for the capture server: who is asking, and how often.

/* The key a limit is counted under. IPv4 as it is; IPv6 by its /64, because one customer line
   owns a whole /64; an IPv4-mapped IPv6 address is unwrapped. Anything else is cut short, so a
   forged header cannot make the table key long. The key is never stored or logged. */
export function addressKey(address) {
  const a = String(address || '').trim().toLowerCase();
  if (!a) return 'unknown';
  const mapped = a.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return a;
  if (/^[0-9a-f:]+$/.test(a) && a.includes(':') && a.length <= 39) {
    const [head, tail] = a.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const fill = a.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0;
    const groups = [...left, ...Array(fill).fill('0'), ...right];
    return groups.slice(0, 4).map((g) => { const n = parseInt(g, 16); return Number.isFinite(n) ? n.toString(16) : '0'; }).concat(['0', '0', '0', '0']).slice(0, 4).join(':');
  }
  return a.slice(0, 64);
}

/* A sliding window per key. The table is bounded: past `maxKeys` the oldest keys are dropped,
   so a limit that must never be forgotten (a total for everyone) gets a limiter of its own. */
export function createLimiter(now = Date.now, maxKeys = 10_000) {
  const hits = new Map();
  const live = (key, windowMs) => {
    const t = now();
    const list = (hits.get(key) || []).filter((x) => x > t - windowMs);
    return list;
  };
  return {
    allow(key, max, windowMs) {
      const list = live(key, windowMs);
      if (list.length >= max) { hits.set(key, list); return false; }
      list.push(now());
      hits.delete(key); hits.set(key, list); /* move to the young end */
      while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
      return true;
    },
    /* Whole seconds until the oldest counted hit leaves the window. */
    retryAfter(key, windowMs) {
      const list = live(key, windowMs);
      return list.length ? Math.max(1, Math.ceil((list[0] + windowMs - now()) / 1000)) : 1;
    },
    size: () => hits.size,
  };
}
