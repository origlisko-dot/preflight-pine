/* Reality Gap — saved reports. Pure: the storage object is passed in (localStorage in
   the app, a plain fake in the tests). A report is stored as its two input files plus
   the settings, and re-run on open, so the stored shape never mirrors the report's. */

export const REPORT_PREFIX = 'pine-reports:';
/* Per report, in JSON characters. localStorage holds about 5 MB per site, shared with
   the script library. */
export const MAX_REPORT_CHARS = 1_000_000;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isOverrides = (v) => isObj(v) && Object.values(v).every((n) => Number.isInteger(n) && n >= 0);
/* Added in stage 6: absent or null on reports saved before it, which open as "not checked". */
const isDirection = (v) => v === undefined || v === null
  || (isObj(v) && ['key', 'buy', 'sell'].every((k) => typeof v[k] === 'string' && v[k] !== ''));

/* Added in stage 8: how the alerts were captured (absent or null for a dropped file). The
   alerts themselves are in alertsText like any other; this only carries the times with no
   record, so a reopened report leaves out the same signals. */
const isGap = (g) => isObj(g) && isNum(g.from) && isNum(g.to) && typeof g.reason === 'string' && g.reason.length <= 20 && Number.isInteger(g.n) && g.n >= 0;
const isCapture = (v) => v === undefined || v === null
  || (isObj(v) && isNum(v.since) && isNum(v.loadedAt) && Number.isInteger(v.arrivalTimed) && v.arrivalTimed >= 0
    && Array.isArray(v.gaps) && v.gaps.length <= 500 && v.gaps.every(isGap));

/* Added in stage 8, Part C: how the trades were exported from Pine (absent or null for a
   dropped List of trades CSV). The trades themselves are in tradesText like any other. */
const isTradesCapture = (v) => v === undefined || v === null
  || (isObj(v) && isNum(v.run) && isNum(v.receivedAt)
    && typeof v.s === 'string' && v.s.length <= 100
    && typeof v.sym === 'string' && v.sym.length <= 64
    && typeof v.tf === 'string' && v.tf.length <= 20
    && Number.isInteger(v.fi) && v.fi >= 0
    && Number.isInteger(v.d) && v.d >= 0
    && Number.isInteger(v.closedCount) && v.closedCount >= 0
    && Number.isInteger(v.openCount) && v.openCount >= 0);

function isEntry(e) {
  if (!isObj(e) || !isObj(e.inputs)) return false;
  const i = e.inputs;
  return typeof e.name === 'string' && e.name !== ''
    && typeof e.savedAt === 'string' && e.savedAt !== ''
    && typeof e.verdict === 'string'
    && (e.matchRate === null || isNum(e.matchRate))
    && typeof e.sample === 'boolean'
    && typeof i.tradesText === 'string' && typeof i.alertsText === 'string'
    && isOverrides(i.tradesOverrides) && isOverrides(i.alertsOverrides)
    && Array.isArray(i.selectedNames) && i.selectedNames.every((n) => typeof n === 'string')
    && isNum(i.barSec) && isNum(i.offsetSec)
    && typeof i.offsetManual === 'boolean' && typeof i.entriesOnly === 'boolean'
    && isDirection(i.direction)
    && isCapture(i.capture)
    && isTradesCapture(i.tradesCapture);
}

/** entry → { ok: true, key, json } | { ok: false, reason: 'too-large' | 'invalid' }
 *  'invalid': the entry would not be read back, so it is not written and "Saved" is not said. */
export function serializeReport(entry) {
  const json = JSON.stringify(entry);
  if (json.length > MAX_REPORT_CHARS) return { ok: false, reason: 'too-large' };
  if (!parseReport(json)) return { ok: false, reason: 'invalid' };
  return { ok: true, key: REPORT_PREFIX + entry.savedAt, json };
}

/** JSON text → entry, or null for anything that is not a complete entry. */
export function parseReport(json) {
  let e;
  try { e = JSON.parse(json); } catch { return null; }
  return isEntry(e) ? e : null;
}

/** Every readable saved report, newest first. Damaged items are skipped. */
export function listReports(storage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(REPORT_PREFIX)) continue;
    const entry = parseReport(storage.getItem(key));
    if (entry) out.push({ key, entry });
  }
  return out.sort((a, b) => (a.entry.savedAt < b.entry.savedAt ? 1 : a.entry.savedAt > b.entry.savedAt ? -1 : 0));
}

export function deleteReport(storage, key) {
  storage.removeItem(key);
}
