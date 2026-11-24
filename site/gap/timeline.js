/* Reality Gap — timeline layout and filter counts. Pure: report rows in, positions out. */

/**
 * Two lanes of marks for the report's timeline strip.
 * backtest — one mark per backtest signal row (matched, ghost, duplicate), at its slot time.
 * live     — one mark per row that has a live alert: a slot row at slot time + delay,
 *            a phantom row at the alert's own time. A ghost row has no live mark.
 * x is the mark's position in [0, 1] between the earliest and latest mark; when every
 * mark shares one time they all sit in the middle.
 */
export function timelineMarks(rows) {
  const backtest = [];
  const live = [];
  rows.forEach((r, row) => {
    if (r.kind !== 'alert') backtest.push({ t: r.t, status: r.status, row });
    if (r.alerts > 0) live.push({ t: r.kind === 'alert' ? r.t : r.t + (r.delaySec ?? 0), status: r.status, row });
  });
  const all = [...backtest, ...live];
  if (!all.length) return { start: null, end: null, backtest: [], live: [] };
  const start = Math.min(...all.map((m) => m.t));
  const end = Math.max(...all.map((m) => m.t));
  const span = end - start;
  const place = (m) => ({ x: span ? (m.t - start) / span : 0.5, t: m.t, status: m.status, row: m.row });
  return { start, end, backtest: backtest.map(place), live: live.map(place) };
}

/** Rows per status, which is exactly what each filter chip shows. */
export function statusCounts(rows) {
  const counts = { all: rows.length, matched: 0, ghost: 0, phantom: 0, duplicate: 0, 'wrong-side': 0 };
  for (const r of rows) if (r.status !== 'all' && r.status in counts) counts[r.status]++;
  return counts;
}
