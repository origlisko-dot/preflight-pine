/* Reality Gap — metrics, verdict, cause selection, summary text. Pure. */

/* Product decision, not derived from data — tune as real reports come in. */
export const THRESHOLDS = { minSlots: 10, minor: 0.95, significant: 0.80 };

export const VERDICT_TEXT = {
  insufficient: 'Not enough live history yet',
  clean: 'Live matches backtest',
  minor: 'Minor gap',
  significant: 'Significant gap',
  severe: 'Severe gap',
};

export const REPAINT_RULES = ['R1', 'R2', 'R4', 'R5', 'R6', 'R7'];
export const DUPLICATE_RULES = ['A2', 'A4'];

export const NON_CODE_CAUSES = [
  'The alert was paused or expired during this window.',
  'The alert was created before the strategy settings were changed.',
  'The alert runs on a different symbol or timeframe than the backtest.',
  'The log was truncated: TradingView keeps only the last 100 triggers per alert.',
];

const pad = (n) => String(n).padStart(2, '0');

/** Epoch seconds → "YYYY-MM-DD HH:mm:ss" (UTC). */
export function fmtUtc(t) {
  return new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** 10800 → "UTC+03:00". */
export function fmtOffset(sec) {
  const abs = Math.abs(sec);
  return 'UTC' + (sec < 0 ? '−' : '+') + pad(Math.floor(abs / 3600)) + ':' + pad((abs % 3600) / 60);
}

/** 3600 → "1 hour". */
export function fmtBar(sec) {
  const units = [[604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'min']];
  for (const [size, name] of units) {
    if (sec >= size && sec % size === 0) {
      const n = sec / size;
      return n + ' ' + name + (n > 1 && name !== 'min' ? 's' : '');
    }
  }
  return sec + ' s';
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function verdictOf(matched, ghost, phantom, matchRate) {
  if (matched + ghost < THRESHOLDS.minSlots) return 'insufficient';
  if (ghost === 0 && phantom === 0) return 'clean';
  if (matchRate >= THRESHOLDS.minor) return 'minor';
  if (matchRate >= THRESHOLDS.significant) return 'significant';
  return 'severe';
}

/**
 * ghost   — backtest signal with no live alert.
 * phantom — live alert with no backtest signal.
 * Slots outside the live window or dropped (entries-only) take no part.
 */
export function buildReport(slots, trades, alerts, match, offsetSec) {
  const { status, slotAlerts, phantoms } = match;
  let matched = 0;
  let ghost = 0;
  let outsideWindow = 0;
  const delays = [];
  const rows = [];

  for (let i = 0; i < slots.length; i++) {
    const st = status[i];
    if (st === 'outside') { outsideWindow++; continue; }
    if (st === 'dropped') continue;
    const slotUtc = slots[i].t - offsetSec;
    const n = slotAlerts[i].length;
    let delaySec = null;
    if (st === 'matched') {
      matched++;
      delaySec = alerts[slotAlerts[i][0]].t - slotUtc;
      delays.push(delaySec);
    } else ghost++;
    const kinds = slots[i].kinds;
    rows.push({
      t: slotUtc,
      kind: kinds.includes('entry') && kinds.includes('exit') ? 'entry+exit' : kinds[0],
      tradeNos: slots[i].tradeNos,
      status: st === 'matched' && n > (match.expected ? match.expected[i] : slots[i].rows) ? 'duplicate' : st,
      alerts: n,
      delaySec,
    });
  }
  for (const a of phantoms) {
    rows.push({ t: alerts[a].t, kind: 'alert', tradeNos: [], status: 'phantom', alerts: 1, delaySec: null });
  }
  rows.sort((a, b) => a.t - b.t);

  const phantom = phantoms.length;
  const denom = matched + ghost + phantom;
  const matchRate = denom ? matched / denom : null;

  let ghostPnl = null;
  let ghostPnlShare = null;
  if (trades.some((tr) => tr.pnl !== null)) {
    ghostPnl = 0;
    let inWindowNet = 0;
    for (const tr of trades) {
      if (tr.entrySlot === null) continue;
      const st = status[tr.entrySlot];
      if (st !== 'matched' && st !== 'ghost') continue;
      const pnl = tr.pnl ?? 0;
      inWindowNet += pnl;
      if (st === 'ghost') ghostPnl += pnl;
    }
    if (inWindowNet > 0) ghostPnlShare = ghostPnl / inWindowNet;
  }
  /* Counted in signals, like `ghost`: one bar that closes three trades is one ghost exit. */
  const ghostExits = slots.filter((s, i) => status[i] === 'ghost' && !s.kinds.includes('entry')).length;

  return {
    matched, ghost, phantom,
    duplicates: match.duplicates,
    outsideWindow,
    ignored: match.ignored,
    alertsOutside: match.alertsOutside ?? 0,
    matchRate, ghostPnl, ghostPnlShare, ghostExits,
    medianDelaySec: median(delays),
    verdict: verdictOf(matched, ghost, phantom, matchRate),
    rows,
  };
}

/** Rule findings that can explain what the report observed. */
export function selectCauses(report, findings) {
  const pick = (ids) => findings.filter((f) => ids.includes(f.ruleId));
  return {
    repaint: report.ghost > 0 || report.phantom > 0 ? pick(REPAINT_RULES) : [],
    alerts: report.duplicates > 0 ? pick(DUPLICATE_RULES) : [],
  };
}

export function summaryText(report, meta) {
  const lines = [
    'PineCheck Reality Gap — ' + VERDICT_TEXT[report.verdict],
    'Window (UTC): ' + fmtUtc(meta.windowStart) + ' – ' + fmtUtc(meta.windowEnd),
    'Alerts compared: ' + meta.alertNames.join(', '),
    'Signals: ' + report.matched + ' matched, ' + report.ghost + ' ghost'
      + (report.ghostExits ? ' (' + report.ghostExits + (report.ghostExits === 1 ? ' exit)' : ' exits)') : '')
      + ', ' + report.phantom + ' phantom, ' + report.duplicates + ' duplicate',
    'Match rate: ' + (report.matchRate === null ? '—' : (report.matchRate * 100).toFixed(1) + '%'),
  ];
  if (report.ghostPnl !== null) {
    lines.push('Ghost P&L: ' + report.ghostPnl.toFixed(2)
      + (report.ghostPnlShare === null ? '' : ' (' + (report.ghostPnlShare * 100).toFixed(1) + '% of net)'));
  }
  lines.push('Bar size: ' + fmtBar(meta.barSec) + ' · Trades file time zone: ' + fmtOffset(meta.offsetSec));
  return lines.join('\n');
}
