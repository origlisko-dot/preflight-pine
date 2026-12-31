/* Reality Gap — metrics, verdict, cause selection, summary text. Pure. */
import { expectedActions, alertAction, parsePayload } from './payload.js';

/* Product decision, not derived from data — tune as real reports come in. */
export const THRESHOLDS = { minSlots: 10, minor: 0.95, significant: 0.80 };

export const VERDICT_TEXT = {
  insufficient: 'Not enough live history yet',
  clean: 'Live matches backtest',
  minor: 'Minor gap',
  significant: 'Significant gap',
  severe: 'Severe gap',
};

/* Which engine rules can explain which observation. Order is display order. */
export const SYMPTOM_RULES = {
  ghost: ['R1', 'R9', 'R2', 'R4', 'R5', 'R6', 'R7'],
  phantom: ['R1', 'R9', 'R2', 'R4', 'R5', 'R6', 'A2', 'A4'],
  duplicate: ['A2', 'A4'],
  ghostExit: ['A5'],
  invalid: ['A3', 'A6'],
};

/* [singular, plural] for the group heading: "Can explain your 2 ghosts". */
export const SYMPTOM_TITLE = {
  ghost: ['ghost', 'ghosts'],
  phantom: ['phantom', 'phantoms'],
  duplicate: ['duplicate', 'duplicates'],
  ghostExit: ['ghost exit', 'ghost exits'],
  invalid: ['message that is not JSON', 'messages that are not JSON'],
};

/* These describe what the script does inside a live bar. A strategy whose code runs once
   per bar close has no such moment, so they cannot explain its gap. */
export const BAR_CLOSE_EXEMPT = ['R2', 'A2', 'A4', 'R6'];

const SYNTHETIC = 'Renko, Kagi, Line Break and Point & Figure bars can be built differently in real time than in history';

/* One sentence per (observation, rule): how that rule can lead to that observation.
   "Can" and "may" throughout: a rule in the script is a candidate, never a proven reason. */
export const CAN_EXPLAIN = {
  ghost: {
    R1: 'The backtest read a value from the future (lookahead_on). Live, that value did not exist yet, so the signal may never have formed.',
    R9: 'If this timeframe is higher than the chart, request.security returns the developing higher-timeframe bar on live bars and only closed bars in history. A backtest signal built on a closed value may not form live.',
    R2: 'Without barstate.isconfirmed the script can act inside a bar. An early live entry changes the position, so a later backtest signal may never form.',
    R4: 'With calc_on_every_tick=true the strategy enters inside the bar live and on the bar close in history, so the two can take different trades.',
    R5: SYNTHETIC + ', so a backtest signal may not form live. This does not apply to Heikin-Ashi.',
    R6: 'varip keeps values between the ticks of a live bar and not in history, so logic that reads it can decide differently live.',
    R7: 'With process_orders_on_close=true the backtest fills on the signal bar\'s close. Live, the order goes out after that close, so the logged time can differ from the trade list.',
  },
  phantom: {
    R1: 'The backtest read a value from the future (lookahead_on). Live, the script saw a different value and may have signalled where the backtest did not.',
    R9: 'If this timeframe is higher than the chart, request.security returns the developing higher-timeframe bar on live bars and only closed bars in history. Live, the script can signal on a value the backtest never saw.',
    R2: 'Without barstate.isconfirmed a condition can be true inside a bar and false at its close. The alert fires; the backtest, which sees only the close, has no signal.',
    R4: 'With calc_on_every_tick=true the strategy can enter inside a live bar on a condition that is gone at the close, where the backtest has no trade.',
    R5: SYNTHETIC + ', so a live signal may have no backtest bar. This does not apply to Heikin-Ashi.',
    R6: 'varip keeps values between the ticks of a live bar and not in history, so logic that reads it can signal live where the backtest does not.',
    A2: 'No alert() call uses freq_once_per_bar_close, so an alert can fire inside a bar on a condition that is gone at the close.',
    A4: 'alert.freq_all fires on every tick the condition holds, including inside a bar that closes without a signal.',
  },
  duplicate: {
    A2: 'No alert() call uses freq_once_per_bar_close, so an alert can also fire on an unconfirmed bar next to the real signal and be counted twice.',
    A4: 'alert.freq_all fires on every tick the condition holds, so one signal can send several alerts.',
  },
  ghostExit: {
    A5: 'alertcondition() follows a condition, not the order. An exit filled by a stop, a limit or strategy.close may have no condition that fires for it.',
  },
  invalid: {
    A3: 'This alert builds its JSON by hand with str.format. One missing quote or comma makes the whole message invalid.',
    A6: 'Single braces inside str.format are read as argument slots, so the text that is sent is not valid JSON.',
  },
};

export const BAR_CLOSE_NOTE = 'As written, this strategy calculates once per bar close (calc_on_every_tick and calc_on_order_fills are off), '
  + 'so these rules do not apply to it. Orders with a stop or limit price, and order-fill alerts, can still fire inside a bar. '
  + 'If "On every tick" or "After order is filled" is switched on in the strategy\'s Properties, the rules apply again.';

export const EXIT_HINT = 'Every ghost is an exit. If your alert fires on entries only, tick "My alert fires on entries only" and compare again.';

export const NON_CODE_CAUSES = [
  'The alert was paused or expired during this window.',
  'The alert was created before the strategy settings were changed.',
  'The alert runs on a different symbol or timeframe than the backtest.',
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

/* ---------- delay distribution ---------- */

/* Below these counts nearest-rank p90 / p99 always equal the slowest delay, so they are not shown. */
export const DELAY_P90_MIN = 10;
export const DELAY_P99_MIN = 100;

export const DELAY_DEF = "Delay runs from each matched signal's time in the List of trades to TradingView's fire time for its first alert in the Alerts log. Time a webhook or broker took after that is in neither file.";
export const DELAY_BAR_OPEN_NOTE = 'A delay of a minute or more is not always lag. For a backtest trade TradingView lists the open time of the bar it filled on, so a stop or limit order that filled later in that bar adds that time to the delay.';

/** Nearest-rank: the smallest value with at least pct% of values at or below it.
    Integer maths, so 90% of 10 is exactly 9. sorted ascending, non-empty. */
export function nearestRank(sorted, pct) {
  return sorted[Math.ceil((pct * sorted.length) / 100) - 1];
}

/** null when there is no finite delay. Signs are kept: a negative delay is a real observation. */
export function delayStats(delays) {
  const s = (delays || []).filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  return {
    count: s.length,
    p50: median(s),
    p90: s.length >= DELAY_P90_MIN ? nearestRank(s, 90) : null,
    p99: s.length >= DELAY_P99_MIN ? nearestRank(s, 99) : null,
    max: s[s.length - 1],
    min: s[0],
    early: s.filter((d) => d < 0).length,
  };
}

const MINUS = '−';

/** '2 s', '2.5 s', '1 min 1 s', '1 h 30 min', '−3 s'; '—' for null. */
export function fmtDelay(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const sign = sec < 0 ? MINUS : '';
  /* Round once, in tenths of a second, then split: rounding each part on its own printed
     '1 h 60 min' for 7170 s. Over an hour the value is shown in whole minutes. */
  const tenths = Math.round(Math.abs(sec) * 10);
  const one = (t) => (t % 10 === 0 ? String(t / 10) : (t / 10).toFixed(1));
  if (tenths < 600) return sign + one(tenths) + ' s';
  if (tenths < 36000) {
    const m = Math.floor(tenths / 600);
    const s = tenths - m * 600;
    return sign + m + ' min' + (s > 0 ? ' ' + one(s) + ' s' : '');
  }
  const totalMin = Math.round(tenths / 600);
  const h = Math.floor(totalMin / 60);
  const m = totalMin - h * 60;
  return sign + h + ' h' + (m > 0 ? ' ' + m + ' min' : '');
}

/* With an early (negative) delay, "within" would read as a magnitude, so values are signed. */
const signed = (v) => (v > 0 ? '+' : '') + fmtDelay(v);

function delayParts(stats) {
  if (!stats || stats.count < 2) return [];
  const early = stats.early > 0;
  const parts = [];
  if (stats.p90 !== null) parts.push(early ? '9 in 10 no later than ' + signed(stats.p90) : '9 in 10 within ' + fmtDelay(stats.p90));
  if (stats.p99 !== null) parts.push(early ? '99 in 100 no later than ' + signed(stats.p99) : '99 in 100 within ' + fmtDelay(stats.p99));
  parts.push(early ? 'latest ' + signed(stats.max) : 'slowest ' + fmtDelay(stats.max));
  return parts;
}

/** The card's second line: '9 in 10 within 3 s · slowest 3 s'. '' for null or one signal. */
export function delaySub(stats) {
  return delayParts(stats).join(' · ');
}

/** Notes under the cards: the definition, then early and bar-open notes when they apply. */
export function delayNotes(stats) {
  if (!stats) return [];
  const notes = [DELAY_DEF];
  if (stats.early > 0) {
    const n = stats.early;
    notes.push(n + ' matched signal' + (n === 1 ? '' : 's') + ' fired before ' + (n === 1 ? 'its' : 'their')
      + ' listed trade time (earliest ' + fmtDelay(stats.min) + '). This can happen when a strategy calculates on every tick live: '
      + "it can fill inside the signal bar, while the backtest fills at the next bar's open.");
  }
  if (stats.max >= 60) notes.push(DELAY_BAR_OPEN_NOTE);
  return notes;
}

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function verdictOf(matched, ghost, phantom, matchRate) {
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
 * wrong-side — with a direction mapping, a matched slot where an alert's action is not one
 * the slot's rows imply. It stays matched in every count and in the verdict (ruling R-4):
 * the signal fired on time, the payload said the other thing.
 */
export function buildReport(slots, trades, alerts, match, offsetSec, direction = null) {
  const { status, slotAlerts, phantoms } = match;
  let matched = 0;
  let ghost = 0;
  let wrongSide = 0;
  /* Matched slots where the mapping could actually be applied: the slot's sides are known
     and at least one of its alerts sent a recognised value. Zero means nothing was checked. */
  let judged = 0;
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
    let rowStatus = st;
    if (st === 'matched') {
      const want = direction ? expectedActions(slots[i], !!match.entriesOnly) : null;
      const acts = want && want.size ? slotAlerts[i].map((a) => alertAction(alerts[a].message, direction)).filter((x) => x !== null) : [];
      if (acts.length) judged++;
      const wrong = acts.some((act) => !want.has(act));
      if (wrong) { rowStatus = 'wrong-side'; wrongSide++; }
      else if (n > (match.expected ? match.expected[i] : slots[i].rows)) rowStatus = 'duplicate';
    }
    rows.push({
      t: slotUtc,
      kind: kinds.includes('entry') && kinds.includes('exit') ? 'entry+exit' : kinds[0],
      tradeNos: slots[i].tradeNos,
      status: rowStatus,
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
    /* null, not 0, when no mapping was given or it judged nothing: a 0 must mean "checked, all fine". */
    wrongSide: direction && judged ? wrongSide : null,
    directionJudged: direction ? judged : null,
    /* Messages that are not JSON while others are: the symptom A3/A6 can explain. All-plain-text
       alerts are the user's choice, not broken JSON. */
    invalidJson: invalidJsonCount(alerts),
    medianDelaySec: median(delays),
    delay: delayStats(delays),
    verdict: verdictOf(matched, ghost, phantom, matchRate),
    rows,
  };
}

function invalidJsonCount(alerts) {
  let json = 0;
  let not = 0;
  for (const a of alerts) {
    if (!String(a.message ?? '').trim()) continue;
    if (parsePayload(a.message)) json++; else not++;
  }
  return json ? not : 0;
}

/* Win = P&L above 0. Every other trade counts against the win rate and its loss (0 for a
   breakeven trade) goes into the average loss, so winRate·avgWin − (1−winRate)·avgLoss is
   exactly the mean P&L, the same model the Performance tab uses. */
function pnlStats(pnls) {
  const count = pnls.length;
  const winList = pnls.filter((p) => p > 0);
  const lossList = pnls.filter((p) => !(p > 0));
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const net = sum(pnls);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const p of pnls) {
    equity += p;
    if (equity > peak) peak = equity;
    if (peak - equity > maxDrawdown) maxDrawdown = peak - equity;
  }
  return {
    count,
    wins: winList.length,
    winRate: count ? (winList.length / count) * 100 : 0,
    avgWin: winList.length ? sum(winList) / winList.length : 0,
    /* "0 - x" rather than "-x": a breakeven-only loss list must give +0, which prints and compares as 0. */
    avgLoss: lossList.length ? 0 - sum(lossList) / lossList.length : 0,
    expectancy: count ? net / count : 0,
    net,
    maxDrawdown,
    pnls,
  };
}

/**
 * The backtest's own trade list, twice: all trades, and without the trades whose entry was
 * a ghost. Trades outside the live window stay in `kept` (nothing says they would have
 * been ghosts) and are counted in `outside`. null when no trade has a P&L.
 */
export function tradeStats(trades, status) {
  const withPnl = trades.filter((tr) => tr.pnl !== null && Number.isFinite(tr.pnl));
  if (!withPnl.length) return null;
  const entryStatus = (tr) => (tr.entrySlot === null ? null : status[tr.entrySlot]);
  const ghosts = withPnl.filter((tr) => entryStatus(tr) === 'ghost');
  const kept = withPnl.filter((tr) => entryStatus(tr) !== 'ghost');
  return {
    all: pnlStats(withPnl.map((tr) => tr.pnl)),
    kept: pnlStats(kept.map((tr) => tr.pnl)),
    ghostNos: ghosts.map((tr) => tr.no),
    outside: kept.filter((tr) => entryStatus(tr) === 'outside').length,
    noPnl: trades.length - withPnl.length,
  };
}

/**
 * Rule findings that can explain what the report observed, grouped by observation.
 * model is scriptModel(code) from the page, or null. Only a strategy that is known to
 * calculate on bar close moves BAR_CLOSE_EXEMPT findings to notCause; an unknown flag
 * (null) or no model exempts nothing.
 */
export function selectCauses(report, findings, model = null, barSec = null) {
  const counts = {
    ghost: report.ghost,
    phantom: report.phantom,
    duplicate: report.duplicates,
    ghostExit: report.ghostExits ?? 0,
    invalid: report.invalidJson ?? 0,
  };
  const barClose = !!model && model.isStrategy === true && model.everyTick === false && model.onFills === false;
  const exempt = new Set();
  const groups = [];
  for (const [symptom, rules] of Object.entries(SYMPTOM_RULES)) {
    if (!(counts[symptom] > 0)) continue;
    const items = [];
    for (const id of rules) {
      for (const f of findings) {
        if (f.ruleId !== id) continue;
        /* Heikin-Ashi bars are computed the same way live and in history, so R5 cannot explain
           a timing gap; its fill-price problem is what the Check tab reports. */
        if (id === 'R5' && model && model.haOnly === true) continue;
        /* A request.security call on the report's own or a lower timeframe has no developing
           higher-timeframe bar, so it cannot explain the gap. Unknown timeframes stay. */
        if (id === 'R9' && barSec && Number.isFinite(f.tfSec) && f.tfSec <= barSec) continue;
        if (barClose && BAR_CLOSE_EXEMPT.includes(id)) exempt.add(f);
        else items.push({ finding: f, why: CAN_EXPLAIN[symptom][id] });
      }
    }
    if (items.length) groups.push({ symptom, count: counts[symptom], items });
  }
  return {
    groups,
    notCause: findings.filter((f) => exempt.has(f)),
    exitHint: report.ghost > 0 && report.ghostExits === report.ghost && !report.entriesOnly,
  };
}

export function summaryText(report, meta) {
  const lines = [
    'PineCheck Reality Gap — ' + VERDICT_TEXT[report.verdict],
    ...(meta.sample ? ['Sample data, not a real strategy.'] : []),
    'Window (UTC): ' + fmtUtc(meta.windowStart) + ' – ' + fmtUtc(meta.windowEnd),
    'Alerts compared: ' + meta.alertNames.join(', '),
    ...(meta.capture ? ["Alerts: captured by PineCheck's server, not exported from TradingView's log."] : []),
    ...(meta.tradesCapture ? ['Trades: exported from Pine, not a CSV file.'] : []),
    ...(meta.capped && meta.capped.length
      ? ["Probably truncated by TradingView's 100-trigger limit: " + meta.capped.map((c) => c.name + (c.ticker ? ' (' + c.ticker + ')' : '')).join(', ')]
      : []),
    'Signals: ' + report.matched + ' matched, ' + report.ghost + ' ghost'
      + (report.ghostExits ? ' (' + report.ghostExits + (report.ghostExits === 1 ? ' exit)' : ' exits)') : '')
      + ', ' + report.phantom + ' phantom, ' + report.duplicates + ' duplicate'
      + (report.wrongSide === null || report.wrongSide === undefined ? '' : ', ' + report.wrongSide + ' wrong side'),
    'Match rate: ' + (report.matchRate === null ? '—' : (report.matchRate * 100).toFixed(1) + '%'),
  ];
  if (report.delay) {
    /* Captured alerts with no fire time in their message are timed by their arrival. */
    const arrivals = meta.capture && Number(meta.capture.arrivalTimed) > 0;
    lines.push((arrivals ? "Delay to the alert's time" : 'Delay to TradingView fire time') + ': median ' + fmtDelay(report.delay.p50)
      + delayParts(report.delay).map((p) => ', ' + p).join('')
      + (report.delay.early ? ', ' + report.delay.early + ' before the listed trade time' : ''));
  }
  if (report.ghostPnl !== null) {
    lines.push('Ghost P&L: ' + report.ghostPnl.toFixed(2)
      + (report.ghostPnlShare === null ? '' : ' (' + (report.ghostPnlShare * 100).toFixed(1) + '% of net)'));
  }
  lines.push('Bar size: ' + fmtBar(meta.barSec) + ' · Trades file time zone: ' + fmtOffset(meta.offsetSec));
  return lines.join('\n');
}
