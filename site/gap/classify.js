/* Reality Gap — which of the two export files is this? Pure. */
import { resolveColumns } from './csv.js';
import { TRADE_ALIASES } from './parse-trades.js';
import { ALERT_ALIASES } from './parse-alerts.js';

/**
 * 'trades' | 'alerts' | null, from the header row alone.
 * Both files have a date and time column, so those say nothing. A List of trades is
 * told by its trade number plus type; an Alerts log by its alert name. Headers that
 * show both, or neither, are left to the user.
 */
export function classifyCsv(headers) {
  const t = resolveColumns(headers, TRADE_ALIASES, []).map;
  const a = resolveColumns(headers, ALERT_ALIASES, []).map;
  const isTrades = 'tradeNo' in t && 'type' in t;
  const isAlerts = 'name' in a;
  if (isTrades === isAlerts) return null;
  return isTrades ? 'trades' : 'alerts';
}

const OTHER = { trades: 'alerts', alerts: 'trades' };

/**
 * Pick a slot for one or two dropped files.
 * kinds — classifyCsv() of each file. zone — the slot the drop landed on, or null for
 * a drop elsewhere on the panel.
 * why: 'classified' (its headers say so), 'zone' (unrecognised, kept where it was dropped),
 * 'pair' (unrecognised, but the other file took the other slot), 'unknown' and 'same'
 * (slot null: not loaded).
 */
export function routeFiles(kinds, zone) {
  if (kinds.length === 1) {
    const k = kinds[0];
    if (k) return [{ slot: k, why: 'classified' }];
    return [zone ? { slot: zone, why: 'zone' } : { slot: null, why: 'unknown' }];
  }
  const [a, b] = kinds;
  if (a && b) {
    return a === b
      ? [{ slot: a, why: 'classified' }, { slot: null, why: 'same' }]
      : [{ slot: a, why: 'classified' }, { slot: b, why: 'classified' }];
  }
  if (a) return [{ slot: a, why: 'classified' }, { slot: OTHER[a], why: 'pair' }];
  if (b) return [{ slot: OTHER[b], why: 'pair' }, { slot: b, why: 'classified' }];
  return [{ slot: null, why: 'unknown' }, { slot: null, why: 'unknown' }];
}
