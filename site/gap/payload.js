/* Reality Gap — what the alert messages say: JSON or not, which keys, which tickers, and
   which way each one trades. Pure. */

/** A JSON object, else null (arrays, strings, numbers and broken JSON are not payloads). */
export function parsePayload(message) {
  const text = String(message ?? '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The order direction a slot's rows imply: entry long and exit short buy, exit long and
 * entry short sell. A slot with a row of unknown side (a Type with no long/short word)
 * returns an empty set: half a picture would flag a correct alert as wrong. In entries-only
 * mode the alert fires for entries only, so exit rows say nothing about it.
 */
export function expectedActions(slot, entriesOnly = false) {
  const out = new Set();
  const sides = slot.sides || [];
  for (let i = 0; i < slot.kinds.length; i++) {
    if (entriesOnly && slot.kinds[i] !== 'entry') continue;
    const side = sides[i] ?? null;
    if (side === null) return new Set();
    const buys = (slot.kinds[i] === 'entry') === (side === 'long');
    out.add(buys ? 'buy' : 'sell');
  }
  return out;
}

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** 'buy' | 'sell' | null for one message under a mapping { key, buy, sell }. */
export function alertAction(message, direction) {
  if (!direction) return null;
  const buy = norm(direction.buy);
  const sell = norm(direction.sell);
  if (!buy || !sell || buy === sell) return null;
  const p = parsePayload(message);
  if (!p || !(direction.key in p)) return null;
  const v = p[direction.key];
  if (v !== null && typeof v === 'object') return null;
  const got = norm(v);
  return got === buy ? 'buy' : got === sell ? 'sell' : null;
}

/* Word pairs a payload commonly uses for order direction, [buy word, sell word]. */
const PAIRS = [['buy', 'sell'], ['long', 'short']];

/**
 * A mapping to offer the user, never to apply on its own: the first top-level key (most
 * frequent first) whose every value is one word of a known pair. The values keep the
 * case they were seen in; a side never seen gets the pair's own word.
 */
export function suggestDirection(alerts) {
  const audit = auditPayloads(alerts);
  for (const { key } of audit.keys) {
    const seen = new Map();
    let usable = true;
    for (const a of alerts) {
      const p = parsePayload(a.message);
      if (!p || !(key in p)) continue;
      const v = p[key];
      if (v === null || typeof v === 'object') { usable = false; break; }
      if (!seen.has(norm(v))) seen.set(norm(v), String(v).trim());
    }
    if (!usable || !seen.size) continue;
    for (const [b, s] of PAIRS) {
      if ([...seen.keys()].every((w) => w === b || w === s)) {
        return { key, buy: seen.get(b) ?? b, sell: seen.get(s) ?? s };
      }
    }
  }
  return null;
}

/**
 * What the given alerts carried. keys: top-level JSON keys, most frequent first, with up to
 * eight distinct values each. tickers: most frequent first; tickerOutliers are every ticker
 * but the most common one.
 */
export function auditPayloads(alerts) {
  let json = 0;
  let notJson = 0;
  let empty = 0;
  const keys = new Map();
  const tickers = new Map();
  for (const a of alerts) {
    if (a.ticker) tickers.set(a.ticker, (tickers.get(a.ticker) || 0) + 1);
    const text = String(a.message ?? '').trim();
    if (!text) { empty++; continue; }
    const p = parsePayload(text);
    if (!p) { notJson++; continue; }
    json++;
    for (const [k, v] of Object.entries(p)) {
      let e = keys.get(k);
      if (!e) { e = { key: k, count: 0, values: [] }; keys.set(k, e); }
      e.count++;
      const shown = v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v);
      if (e.values.length < 8 && !e.values.includes(shown)) e.values.push(shown);
    }
  }
  const byCount = (a, b) => b.count - a.count;
  const tickerList = [...tickers].map(([ticker, count]) => ({ ticker, count })).sort((a, b) => b.count - a.count || a.ticker.localeCompare(b.ticker));
  return {
    total: alerts.length, json, notJson, empty,
    keys: [...keys.values()].sort(byCount).map((e) => ({ ...e, values: [...e.values].sort() })),
    tickers: tickerList,
    /* Only when one ticker clearly leads: a tie gives no "expected" ticker to differ from. */
    tickerOutliers: tickerList.length > 1 && tickerList[0].count > tickerList[1].count ? tickerList.slice(1) : [],
  };
}
