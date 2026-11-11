/* Reality Gap — file-format helpers. Pure: no DOM, no network. */

export const MAX_ROWS = 50000;

function sniffDelimiter(firstLine) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  let best = ',';
  for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d;
  return best;
}

/**
 * RFC 4180 CSV: quoted fields, "" escapes, newlines inside quotes, CRLF.
 * Fully empty lines are dropped. Throws RangeError past MAX_ROWS data rows.
 */
export function parseCsv(text) {
  let src = String(text ?? '');
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (src.trim() === '') return { headers: [], rows: [] };

  const nl = src.indexOf('\n');
  const delim = sniffDelimiter(nl === -1 ? src : src.slice(0, nl));

  const records = [];
  let record = [];
  let field = '';
  let inQuotes = false;
  const endRecord = () => {
    record.push(field);
    field = '';
    if (!(record.length === 1 && record[0] === '')) records.push(record);
    record = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { record.push(field); field = ''; }
    else if (ch === '\n') endRecord();
    else if (ch === '\r') { if (src[i + 1] !== '\n') endRecord(); }
    else field += ch;
  }
  if (field !== '' || record.length) endRecord();

  if (!records.length) return { headers: [], rows: [] };
  const headers = records[0].map((h) => h.trim());
  const rows = records.slice(1);
  if (rows.length > MAX_ROWS) throw new RangeError('too many rows');
  return { headers, rows };
}

const norm = (s) => String(s).toLowerCase().trim().replace(/\s+/g, ' ');

/**
 * Map logical fields to column indexes. A header matches an alias when it
 * equals it or starts with it plus a space ("Price USDT" matches "price").
 * Aliases are tried in order, so list the most specific first: with
 * ['time', 'date'], "Time triggering" wins over an earlier "Date created".
 */
export function resolveColumns(headers, aliases, required, overrides = {}) {
  const normed = headers.map(norm);
  const map = {};
  for (const [field, names] of Object.entries(aliases)) {
    for (const a of names) {
      /* percent columns ("Profit %") never stand in for the amount column */
      const idx = normed.findIndex((h) => !h.includes('%') && (h === a || h.startsWith(a + ' ')));
      if (idx !== -1) { map[field] = idx; break; }
    }
  }
  for (const [field, idx] of Object.entries(overrides)) {
    if (Number.isInteger(idx) && idx >= 0 && idx < headers.length) map[field] = idx;
  }
  return { map, missing: required.filter((f) => !(f in map)) };
}

const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Epoch seconds, or NaN. A value with no zone keeps its wall clock (read as
 * UTC); a value with Z or a numeric offset is converted to UTC. A date with
 * no time (daily charts) is midnight.
 */
export function parseTime(s) {
  const m = TIME_RE.exec(String(s ?? '').trim());
  if (!m) return NaN;
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4] || 0, m[5] || 0, m[6] || 0].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return NaN;
  let t = Date.UTC(y, mo - 1, d, h, mi, se) / 1000;
  const zone = m[7];
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    t -= sign * (Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2)) * 60);
  }
  return t;
}

/**
 * "−1,234.50 USDT" → -1234.5. NaN when nothing numeric remains.
 * Negative when a minus sits anywhere before the digits ("-$40") or the
 * value is in parentheses. With both "." and "," present the later one is
 * the decimal separator; a lone "," is a thousands separator only in the
 * 1,234 / 1,234,567 shape, otherwise a decimal comma.
 */
export function parseNumber(s) {
  const str = String(s ?? '').replace(/−/g, '-').trim();
  const m = str.match(/\d[\d.,]*/);
  if (!m) return NaN;
  const negative = /^\(.*\)$/.test(str) || str.slice(0, m.index).includes('-');
  let num = m[0].replace(/[.,]+$/, '');
  const lastDot = num.lastIndexOf('.');
  const lastComma = num.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    num = num.split(dec === '.' ? ',' : '.').join('').replace(dec, '.');
  } else if (lastComma !== -1) {
    num = /^\d{1,3}(,\d{3})+$/.test(num) ? num.replace(/,/g, '') : num.replace(',', '.');
  } else if (num.indexOf('.') !== lastDot) {
    num = num.replace(/\./g, '');
  }
  const value = Number(num);
  return Number.isNaN(value) ? NaN : negative ? -value : value;
}
