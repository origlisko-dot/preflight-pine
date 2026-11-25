/* Reality Gap — align backtest slots with live alerts. Pure. */

export const TIMEFRAMES = [60, 180, 300, 900, 1800, 2700, 3600, 7200, 10800, 14400, 86400, 604800];

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

/** GCD of the gaps between slot times, snapped down to a known timeframe. */
export function inferBarSeconds(slots) {
  const times = [...new Set(slots.map((s) => s.t))].sort((a, b) => a - b);
  if (times.length < 2) return null;
  let g = 0;
  for (let i = 1; i < times.length; i++) g = gcd(g, times[i] - times[i - 1]);
  let best = TIMEFRAMES[0];
  for (const tf of TIMEFRAMES) if (tf <= g) best = tf;
  return best;
}

/**
 * Attach each alert to the nearest in-window slot within tolSec.
 * slotUtc = slot.t - offsetSec. Slots must be sorted by t, alerts by t.
 *
 * status per slot: 'outside' (not in the live window), 'dropped' (entries-only
 * mode, slot has no entry row), 'ghost' (no alert), 'matched'.
 */
export function matchSlots(slots, alerts, opts) {
  const { offsetSec, tolSec, windowStart, windowEnd, entriesOnly } = opts;
  const utc = slots.map((s) => s.t - offsetSec);
  const status = new Array(slots.length);
  const slotAlerts = slots.map(() => []);
  /* How many alerts a slot should produce. In entries-only mode a reversal slot
     (exit + entry) is expected to alert once, for its entry. */
  const expected = slots.map((s) => (entriesOnly ? s.kinds.filter((k) => k === 'entry').length : s.rows));
  const inWindow = [];

  /* The live window opens at the slot the earliest alert belongs to (or at
     that alert, if it belongs to none). A fixed one-bar margin before the
     earliest alert would pull in the slot just before it — which a truncated
     log never recorded — and report it as a ghost. */
  let lower = windowStart;
  {
    let lo = 0;
    let hi = utc.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (utc[mid] < windowStart) lo = mid + 1; else hi = mid; }
    let bestDist = Infinity;
    for (const k of [lo - 1, lo]) {
      if (k < 0 || k >= utc.length) continue;
      const dist = Math.abs(windowStart - utc[k]);
      if (dist < bestDist && dist <= tolSec) { bestDist = dist; lower = Math.min(windowStart, utc[k]); }
    }
  }

  for (let i = 0; i < slots.length; i++) {
    if (utc[i] < lower || utc[i] > windowEnd) { status[i] = 'outside'; continue; }
    status[i] = entriesOnly && !slots[i].kinds.includes('entry') ? 'dropped' : 'ghost';
    inWindow.push(i);
  }

  /* Alerts from before or after the backtest's own date range say nothing
     about it (limited chart history, an older export): not phantoms. */
  const rangeStart = utc.length ? utc[0] - tolSec : -Infinity;
  const rangeEnd = utc.length ? utc[utc.length - 1] + tolSec : Infinity;

  const phantoms = [];
  let ignored = 0;
  let alertsOutside = 0;
  for (let a = 0; a < alerts.length; a++) {
    const t = alerts[a].t;
    if (t < rangeStart || t > rangeEnd) { alertsOutside++; continue; }
    let lo = 0;
    let hi = inWindow.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (utc[inWindow[mid]] < t) lo = mid + 1; else hi = mid;
    }
    let best = -1;
    let bestDist = Infinity;
    for (const k of [lo - 1, lo]) {
      if (k < 0 || k >= inWindow.length) continue;
      const dist = Math.abs(t - utc[inWindow[k]]);
      if (dist < bestDist) { bestDist = dist; best = inWindow[k]; }
    }
    if (best === -1 || bestDist > tolSec) { phantoms.push(a); continue; }
    if (status[best] === 'dropped') { ignored++; continue; }
    slotAlerts[best].push(a);
  }

  let duplicates = 0;
  for (const i of inWindow) {
    if (status[i] === 'dropped') continue;
    const n = slotAlerts[i].length;
    if (n > 0) {
      status[i] = 'matched';
      duplicates += Math.max(0, n - expected[i]);
    }
  }
  return { status, slotAlerts, expected, phantoms, duplicates, ignored, alertsOutside, entriesOnly: !!entriesOnly };
}

/**
 * Find the trades file's UTC offset by trying every half-hour offset.
 *
 * Scoring counts only TIGHT matches (first alert within a few minutes of the
 * slot). A whole-bar tolerance is too loose here: on a strategy that trades
 * every few bars, an offset several hours off still lands every alert within
 * one bar of some slot. Order fills fire within seconds of the bar boundary,
 * so the true offset is the one where alerts sit on top of slots.
 * Ties go to the smallest total delay. Returns offsetSec: null when the
 * answer would be a guess.
 */
export function detectOffset(slots, alerts, tolSec) {
  if (!alerts.length || !slots.length) return { offsetSec: null, matched: 0, ambiguous: true };
  const windowStart = alerts[0].t;
  const windowEnd = alerts[alerts.length - 1].t;
  const tight = Math.min(tolSec, Math.max(60, Math.min(300, Math.round(tolSec / 20))));

  const scored = [];
  for (let off = -43200; off <= 50400; off += 1800) {
    const m = matchSlots(slots, alerts, { offsetSec: off, tolSec, windowStart, windowEnd, entriesOnly: false });
    let matched = 0;
    let delay = 0;
    for (let i = 0; i < slots.length; i++) {
      if (m.status[i] !== 'matched') continue;
      const d = Math.abs(alerts[m.slotAlerts[i][0]].t - (slots[i].t - off));
      if (d > tight) continue;
      matched++;
      delay += d;
    }
    scored.push({ off, matched, delay });
  }

  let best = scored[0];
  for (const s of scored) {
    const better = s.matched > best.matched
      || (s.matched === best.matched && s.delay < best.delay)
      || (s.matched === best.matched && s.delay === best.delay && Math.abs(s.off) < Math.abs(best.off));
    if (better) best = s;
  }
  const ambiguous = best.matched < 3
    || scored.some((s) => Math.abs(s.off - best.off) > tolSec && s.matched >= best.matched);
  return { offsetSec: ambiguous ? null : best.off, matched: best.matched, ambiguous };
}
