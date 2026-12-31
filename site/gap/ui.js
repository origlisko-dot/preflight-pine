/* Reality Gap — DOM wiring for the Reality tab. The only gap/ module that touches the DOM.
   Files are read with File.text() and never leave the page: this module sends no request.
   The optional Live capture block talks to the capture server through capture-client.js,
   and only after the user opens it. */
import { parseCsv } from './csv.js';
import { parseTrades } from './parse-trades.js';
import { parseAlerts, alertNames } from './parse-alerts.js';
import { TIMEFRAMES, inferBarSeconds, matchSlots, detectOffset } from './match.js';
import {
  buildReport, selectCauses, summaryText, tradeStats,
  VERDICT_TEXT, NON_CODE_CAUSES, THRESHOLDS, fmtUtc, fmtOffset, fmtBar,
  fmtDelay, delaySub, delayNotes, DELAY_DEF,
  SYMPTOM_TITLE, BAR_CLOSE_NOTE, EXIT_HINT,
} from './report.js';
import { SAMPLE_TRADES_CSV, SAMPLE_ALERTS_CSV, SAMPLE_ALERT_NAME } from './samples.js';
import { timelineMarks, statusCounts } from './timeline.js';
import { classifyCsv, routeFiles } from './classify.js';
import { auditPayloads, suggestDirection, alertAction } from './payload.js';
import { LOG_RETENTION_DAYS, liveWindow, truncationNotes } from './limits.js';
import { ICS_SUMMARY, reminderPlan, reminderCopy, icsDescription, buildIcs } from './reminder.js';
import { encodeSnapshot, decodeSnapshot, fmtElapsed, SNAP_MAX_CHARS } from './share.js';
import { serializeReport, parseReport, listReports, deleteReport } from './store.js';
import {
  eventsToCsv, eventTime, hookTemplate, hookUrl, makeCode, parseCode, captureGaps, markUnrecorded,
  gapNotes, captureLimitLine, arrivalNote, CAPTURE_DELAY_DEF, CAPTURE_GHOST_LINE, CONSENT_TEXT,
  CAPTURE_BETA_LINE, CAPTURE_STEPS, CAPTURE_STEPS_NOTE, SAVE_CODE_TEXT, NEW_ADDRESS_WARNING, DELETE_WARNING,
  GONE_TEXT, OFFLINE_TEXT, SERVER_ERROR_TEXT, CODE_KEPT_TEXT, NOROOM_TEXT,
  NAME_HINT, STORAGE_FAILED_TEXT, CODE_CHANGED_TEXT, ROTATE_UNSURE_TEXT, CONNECT_ADDRESS_NOTE, EMPTY_INBOX_NOTE, NO_ALERTS_TEXT,
  REFUSAL_LIST_FULL_NOTE, CAPTURE_GHOST_NOTE, CAPTURE_NON_CODE_CAUSE, GHOST_WORDS, inboxLine,
} from './capture.js';
import {
  DEFAULT_LOOKBACK_DAYS, splitInboxEvents, assembleBacktestRuns, runToTradesCsv, tfToBarSec,
  pineExportSnippet, backtestRunLabel, incompleteRunText, backtestNotes,
  BT_BETA_LINE, BT_TIMING_NOTE, BT_PRIVACY_NOTE, BT_STEPS, NO_BACKTEST_TEXT, BT_DELAY_DEF_FILE, BT_DELAY_DEF_CAPTURE,
} from './backtest-capture.js';
import { captureBase, createInbox, rotateHook, removeInbox, inboxInfo, listEvents } from './capture-client.js';

/* Form that collects "keep my history" interest. Empty = the line stays hidden. */
const GAP_WAITLIST_URL = (globalThis.PC_CONFIG && globalThis.PC_CONFIG.waitlistUrl) || '';

const $ = (id) => document.getElementById(id);
/* Everything that comes out of a user's file goes through this before innerHTML. */
const esc = (s) => window.escapeHtml(String(s ?? ''));

const state = {
  slots: null, trades: null, tradesSkipped: 0,
  alertsAll: null, alertsSkipped: 0,
  names: [], selectedNames: new Set(),
  barSec: null, offsetSec: null, entriesOnly: false,
  /* True once the user picks a time zone by hand; detection then leaves it alone
     until a new trades file is loaded. */
  offsetManual: false,
  /* Whether the alerts log has a message column at all. */
  hasMessage: true,
  /* { key, buy, sell } once the user confirms a mapping (the sample confirms its own).
     A new alerts file clears it: its key and values are the user's to confirm again. */
  direction: null,
};

/* One entry per input file: its parser, DOM ids, and the labels for manual column mapping. */
const FILES = {
  alerts: {
    ids: { drop: 'gapAlertsDrop', file: 'gapAlertsFile', status: 'gapAlertsStatus', err: 'gapAlertsErr', map: 'gapAlertsMap' },
    parse: parseAlerts,
    labels: { time: 'trigger time', name: 'alert name' },
    csv: null, text: null, overrides: {}, mapFields: [], sample: false, saved: false,
    /* Set when the alerts were captured by PineCheck's server instead of exported from
       TradingView: { since, loadedAt, arrivalTimed, gaps }, times in seconds. Null for a file. */
    capture: null,
  },
  trades: {
    ids: { drop: 'gapTradesDrop', file: 'gapTradesFile', status: 'gapTradesStatus', err: 'gapTradesErr', map: 'gapTradesMap' },
    parse: parseTrades,
    labels: { tradeNo: 'trade number', type: 'type (entry / exit)', time: 'date and time' },
    csv: null, text: null, overrides: {}, mapFields: [], sample: false, saved: false,
    /* Set when the trades were exported from Pine via live capture instead of a dropped CSV:
       { run, receivedAt, s, sym, tf, fi, d, closedCount, openCount }. Null for a file. */
    capture: null,
  },
};

let lastReport = null;
let lastMeta = null;

/* ---------- inputs ---------- */

function selectedAlerts() {
  return state.alertsAll ? state.alertsAll.filter((a) => state.selectedNames.has(a.name)) : [];
}

function getMatchInputs() {
  const alerts = selectedAlerts();
  if (!state.slots || !state.slots.length || !state.alertsAll || !alerts.length) return null;
  if (!state.barSec || state.offsetSec === null) return null;
  /* alerts: every selected alert (the message audit reads them all). compared: those inside the
     live window, which starts after any alert TradingView probably cut at 100 triggers.
     Captured alerts never went through TradingView's log, so nothing was cut at 100, and the
     record runs up to the moment they were loaded, not only to the last alert. */
  const cap = FILES.alerts.capture;
  const w = cap ? liveWindow(alerts, state.alertsAll, Infinity) : liveWindow(alerts, state.alertsAll);
  return {
    slots: state.slots, trades: state.trades, alerts, compared: w.compared,
    barSec: state.barSec, offsetSec: state.offsetSec, entriesOnly: state.entriesOnly,
    windowStart: w.windowStart, windowEnd: cap ? Math.max(w.windowEnd, cap.loadedAt) : w.windowEnd,
    capped: w.capped, alertsBeforeWindow: w.alertsBeforeWindow,
    alertNames: [...state.selectedNames],
  };
}

/* Any input change invalidates the report on screen. */
function inputsChanged() {
  $('gapOut').hidden = true;
  $('gapCompareBtn').disabled = !getMatchInputs();
}

function setStatus(key, text, ok) {
  const el = $(FILES[key].ids.status);
  el.textContent = text;
  el.classList.toggle('gap-ok', !!ok);
}

function clearParsed(key) {
  if (key === 'alerts') {
    state.alertsAll = null; state.names = []; state.selectedNames = new Set();
    $('gapAlertPicker').hidden = true;
  } else {
    state.slots = null; state.trades = null;
  }
}

/* The two lines under the panel that describe TradingView's log. They are replaced while the
   alerts in the slot are captured ones, which that log never held. */
const LOG_GHOST_LINE = 'A ghost means no alert was logged for that backtest signal. The log cannot show whether the alert was active at that moment.';
const LOG_LIMIT_LINE = 'Only the last 30 days and the last 100 triggers per alert are available.';
function renderLimitLines() {
  const c = FILES.alerts.capture;
  if ($('gapLimitGhost')) $('gapLimitGhost').textContent = c ? CAPTURE_GHOST_LINE : LOG_GHOST_LINE;
  if ($('gapLimitLog')) $('gapLimitLog').textContent = c ? captureLimitLine(c.since, fmtUtc) : LOG_LIMIT_LINE;
}

function loadText(key, text, sample = false, saved = false, capture = null) {
  const f = FILES[key];
  $(f.ids.err).textContent = '';
  f.csv = null; f.overrides = {}; f.mapFields = []; f.sample = sample; f.saved = saved;
  /* Any new alerts or trades text replaces the record of how the old one was captured. */
  if (key === 'alerts') { f.capture = capture; renderLimitLines(); slotGen += 1; }
  if (key === 'trades') { f.capture = capture; tradesSlotGen += 1; }
  /* Kept so the report can be saved: a saved report is its two files plus settings. */
  f.text = text;
  $(f.ids.map).hidden = true;
  if (key === 'trades') state.offsetManual = false;
  if (key === 'alerts') state.direction = null;
  clearParsed(key);
  try {
    const csv = parseCsv(text);
    if (!csv.headers.length || !csv.rows.length) throw new Error('This file has no data rows.');
    f.csv = csv;
  } catch (e) {
    $(f.ids.err).textContent = e instanceof RangeError ? 'This file has more than 50,000 rows.' : e.message;
    setStatus(key, 'Drop a file here or click to browse', false);
    inputsChanged();
    renderOnboard();
    return;
  }
  applyFile(key);
  renderOnboard();
}

function applyFile(key) {
  const f = FILES[key];
  const r = f.parse(f.csv, f.overrides);
  if (!r.ok) {
    for (const field of r.missing) if (!f.mapFields.includes(field)) f.mapFields.push(field);
    clearParsed(key);
    setStatus(key, 'Columns not recognised. Map them below.', false);
  } else if (!(key === 'alerts' ? r.alerts : r.slots).length) {
    /* Parsed, but nothing usable: say so instead of offering Compare on an empty set. */
    clearParsed(key);
    $(f.ids.err).textContent = 'No readable rows in this file: every row has an unreadable date or type.';
    setStatus(key, 'Drop a file here or click to browse', false);
  } else {
    const skipped = r.skipped;
    const read = f.csv.rows.length - skipped;
    const rowsWord = (n) => n + (n === 1 ? ' row' : ' rows');
    const sourceTag = f.sample ? ' (sample data)'
      : f.saved ? ' (saved report)'
        : f.capture
          ? (key === 'alerts' ? ' (captured alerts)' : ' (from Pine' + (f.capture.sym ? ' · ' + f.capture.sym : '') + (f.capture.tf ? ' · ' + f.capture.tf : '') + ')')
          : '';
    setStatus(key, rowsWord(read) + ' read' + (skipped ? ', ' + rowsWord(skipped) + ' skipped (unreadable date or type)' : '') + sourceTag, true);
    if (key === 'alerts') {
      state.alertsAll = r.alerts; state.alertsSkipped = skipped;
      state.hasMessage = r.hasMessage;
      state.names = alertNames(r.alerts);
      state.selectedNames = new Set(state.names.length === 1 ? [state.names[0].name] : []);
      renderPicker();
    } else {
      state.slots = r.slots; state.trades = r.trades; state.tradesSkipped = skipped;
      state.pnlColumn = r.columns.pnl ?? null;
      const pineBar = f.capture ? tfToBarSec(f.capture.tf) : null;
      state.barSec = pineBar || inferBarSeconds(r.slots);
      $('gapBarSel').value = state.barSec ? String(state.barSec) : '';
      if (f.capture) {
        /* Pine strategy.closedtrades.*_time() is always UTC UNIX time, so the offset is known UTC+0. */
        state.offsetSec = 0;
        state.offsetManual = true;
        $('gapOffsetSel').value = '0';
        $('gapOffsetNote').textContent = 'UTC (from Pine)';
        $('gapOffsetNote').className = 'gap-note gap-ok';
      }
    }
  }
  renderMapping(key);
  autoOffset();
  inputsChanged();
}

function renderMapping(key) {
  const f = FILES[key];
  const box = $(f.ids.map);
  if (!f.mapFields.length) { box.hidden = true; box.innerHTML = ''; return; }
  const options = (field) => '<option value="">Choose…</option>' + f.csv.headers.map((h, i) =>
    '<option value="' + i + '"' + (f.overrides[field] === i ? ' selected' : '') + '>' + esc(h || '(column ' + (i + 1) + ')') + '</option>').join('');
  box.innerHTML = '<span class="gap-map-title">Some columns were not recognised. Pick the column for each field.</span>'
    + f.mapFields.map((field) =>
      '<div class="st-field"><label for="gapMap_' + key + '_' + field + '">' + esc(f.labels[field] || field) + '</label>'
      + '<select id="gapMap_' + key + '_' + field + '" data-field="' + field + '">' + options(field) + '</select></div>').join('');
  box.hidden = false;
}

function renderPicker() {
  const box = $('gapAlertPicker');
  box.innerHTML = '<legend>Which alerts belong to this strategy?</legend>' + state.names.map((n, i) =>
    '<label><input type="checkbox" data-idx="' + i + '"' + (state.selectedNames.has(n.name) ? ' checked' : '') + '> '
    + esc(n.name || '(no name)')
    + ' <span>· ' + n.count + ' triggers' + (n.tickers.length ? ' · ' + esc(n.tickers.join(', ')) : '') + '</span></label>').join('');
  box.hidden = false;
}

/* Re-detect the trades file's time zone whenever the data it depends on changes. */
function autoOffset() {
  if (state.offsetManual) return;
  const note = $('gapOffsetNote');
  const alerts = selectedAlerts();
  if (!state.slots || !alerts.length || !state.barSec) { note.textContent = ''; note.className = 'gap-note'; return; }
  const d = detectOffset(state.slots, alerts, state.barSec);
  if (d.offsetSec === null) {
    state.offsetSec = null;
    $('gapOffsetSel').value = '';
    note.textContent = 'Could not detect the time zone of the trades file — choose it.';
    note.className = 'gap-note gap-err';
  } else {
    state.offsetSec = d.offsetSec;
    $('gapOffsetSel').value = String(d.offsetSec);
    note.textContent = 'detected';
    note.className = 'gap-note gap-ok';
  }
}

/* Demo for a visitor with no export files: the samples go through the same path as a
   dropped file, then the strategy's alert is ticked and the comparison runs. */
function loadSamples() {
  if (inSnapshot()) closeSnapshot(true);
  $('gapRouteNote').textContent = '';
  loadText('trades', SAMPLE_TRADES_CSV, true);
  loadText('alerts', SAMPLE_ALERTS_CSV, true);
  /* The sample's alerts send {"action":"buy"|"sell"}: ours, so known (ruling R-5). */
  state.direction = { key: 'action', buy: 'buy', sell: 'sell' };
  state.selectedNames = new Set([SAMPLE_ALERT_NAME]);
  renderPicker();
  autoOffset();
  inputsChanged();
  compare();
}

const FILE_LABEL = { trades: 'a List of trades', alerts: 'an Alerts log' };

/* One sentence per file that did not simply land where it was dropped. */
function routeNote(route, zone, name, other) {
  if (route.why === 'classified') {
    return route.slot === zone ? '' : name + ' looked like ' + FILE_LABEL[route.slot] + ', so it went to the ' + route.slot + ' slot.';
  }
  if (route.why === 'pair') {
    return name + ' was not recognised. It went to the ' + route.slot + ' slot because the other file took the ' + other + ' slot.';
  }
  if (route.why === 'same') return name + ' also looks like ' + FILE_LABEL[other] + ', so it was not loaded.';
  if (route.why === 'unknown') {
    /* With a zone, two unrecognised files arrived together and cannot be told apart. */
    return name + ' was not recognised as either file. ' + (zone ? 'Two unrecognised files cannot be told apart: add them one at a time.' : 'Drop it on its own slot.');
  }
  return '';
}

/* Up to two files, from a drop anywhere on the panel or from either file picker. Each is
   read here in the page, classified by its header row and loaded into its slot. zone is
   the slot the drop landed on (or the picker used), null for a drop elsewhere. */
async function takeFiles(files, zone) {
  if (inSnapshot()) closeSnapshot(true);
  const picked = files.slice(0, 2);
  if (!picked.length) return;
  const texts = await Promise.all(picked.map((f) => f.text()));
  const kinds = texts.map((text) => {
    const nl = text.indexOf('\n');
    try { return classifyCsv(parseCsv(nl === -1 ? text : text.slice(0, nl)).headers); } catch (e) { return null; }
  });
  const routes = routeFiles(kinds, zone);
  const notes = [];
  routes.forEach((r, i) => {
    if (r.slot) loadText(r.slot, texts[i]);
    const otherRoute = routes[1 - i];
    const note = routeNote(r, zone, picked[i].name || 'This file', otherRoute ? otherRoute.slot : null);
    if (note) notes.push(note);
  });
  if (files.length > 2) notes.push('Only the first two files were read.');
  /* Never hidden (an empty note takes no space): a live region must be rendered before its
     text changes, or the change is not announced. */
  $('gapRouteNote').textContent = notes.join(' ');
}

/* True once per browser, for a visitor who has never entered the app. localStorage can
   throw (blocked storage, some private modes): then nothing can be remembered, so the
   automatic sample is skipped rather than shown on every visit. */
function firstVisit() {
  try {
    if (localStorage.getItem('pc.seenSample')) return false;
    localStorage.setItem('pc.seenSample', '1');
    return !localStorage.getItem('preflight-profile');
  } catch (e) { return false; }
}

function wireDrop(key) {
  const f = FILES[key];
  const zone = $(f.ids.drop);
  const input = $(f.ids.file);
  zone.addEventListener('click', (e) => { if (e.target !== input) input.click(); });
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  /* The drop itself is handled once, on the panel; a zone only shows which slot is under the pointer. */
  zone.addEventListener('dragover', () => zone.classList.add('is-over'));
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  input.addEventListener('change', () => { takeFiles([...input.files], key); input.value = ''; });
  $(f.ids.map).addEventListener('change', (e) => {
    const field = e.target.getAttribute('data-field');
    if (!field) return;
    if (e.target.value === '') delete f.overrides[field]; else f.overrides[field] = Number(e.target.value);
    applyFile(key);
  });
}

/* ---------- report ---------- */

const pct = (x) => (x * 100).toFixed(1) + '%';
const card = (label, value, sub) => '<div class="stat-card"><div class="gap-card-k">' + label + '</div><div class="gap-card-v">' + value
  + '</div>' + (sub ? '<div class="gap-card-sub">' + sub + '</div>' : '') + '</div>';

function causesHtml(report, captured = false) {
  if (report.ghost + report.phantom + report.duplicates + (report.invalidJson || 0) === 0) return '';
  const head = '<div class="gap-h">Likely causes in your script</div>';
  const code = ($('codeInput') ? $('codeInput').value : '').trim();
  /* Not about the script, so it shows with or without one. */
  const exitHint = selectCauses(report, []).exitHint ? '<div class="st-note gap-exit-hint">' + esc(EXIT_HINT) + '</div>' : '';
  if (!code) {
    return head + exitHint + '<details class="gap-paste" id="gapPaste"><summary>Paste your script to see which lines can cause this gap</summary>'
      + '<textarea id="gapPasteText" class="gap-paste-text ltr" rows="12" spellcheck="false" aria-label="Your Pine Script"></textarea>'
      + '<button class="btn small primary" id="gapPasteBtn" type="button">Find causes</button></details>';
  }
  const findings = window.runAllChecks(code);
  const model = window.scriptModel(code);
  const causes = selectCauses(report, findings, model, state.barSec);
  const row = (f, why) => '<div class="gap-cause"><span class="gap-cause-id">' + esc(f.ruleId) + '</span>'
    + '<span class="gap-cause-title">' + esc(f.title) + '</span>'
    + (f.line ? '<button class="btn small" data-gap-line="' + Number(f.line) + '">Line ' + Number(f.line) + '</button>' : '')
    + (why ? '<span class="gap-cause-why">' + esc(why) + '</span>' : '')
    + '</div>';
  let html = head;
  if (!causes.groups.length) {
    html += '<div class="st-note">No rule in your script explains this gap. Check the non-code causes:</div>'
      + '<ul class="gap-list">' + [...NON_CODE_CAUSES, ...(captured ? [CAPTURE_NON_CODE_CAUSE] : [])].map((c) => '<li>' + c + '</li>').join('') + '</ul>';
  }
  for (const g of causes.groups) {
    html += '<div class="gap-group-h">Can explain your ' + g.count + ' ' + SYMPTOM_TITLE[g.symptom][g.count === 1 ? 0 : 1] + '</div>'
      + g.items.map((i) => row(i.finding, i.why)).join('');
  }
  if (causes.notCause.length) {
    html += '<div class="gap-group-h">Found in your script, set aside for this report</div>'
      + causes.notCause.map((f) => row(f, '')).join('')
      + '<div class="st-note gap-barclose-note">' + esc(BAR_CLOSE_NOTE) + '</div>';
  }
  return html + exitHint;
}

/* Two lanes, backtest over live. Mouse-only by design: the table below is the keyboard
   and screen-reader route to every row, and the strip carries a spoken summary. */
const MARK_ORDER = { matched: 0, duplicate: 1, 'wrong-side': 1, ghost: 2, phantom: 2 };
/* fmtMark returns a whole time label, zone included: a snapshot with dates hidden passes an
   elapsed-time formatter, so no "UTC" is printed next to a time that is not one. */
const utcMark = (t) => fmtUtc(t).slice(0, 16) + ' UTC';
function timelineHtml(report, fmtMark = utcMark, captured = false) {
  const m = timelineMarks(report.rows);
  if (!m.backtest.length && !m.live.length) return '';
  const n = (lane, status) => lane.filter((k) => k.status === status).length;
  const label = 'Timeline: ' + m.backtest.length + ' backtest signals, ' + n(m.backtest, 'ghost') + ' ' + GHOST_WORDS[captured ? 'capture' : 'file'].aria + '; '
    + m.live.length + ' live alerts, ' + n(m.live, 'phantom') + ' not in the backtest.';
  const marks = (lane, y) => [...lane].sort((a, b) => (MARK_ORDER[a.status] ?? 0) - (MARK_ORDER[b.status] ?? 0)).map((k) => {
    const r = report.rows[k.row];
    const what = r.kind === 'alert' ? 'alert' : 'trade ' + r.tradeNos.map(Number).join(', ');
    return '<rect class="gap-mk gap-mk-' + esc(k.status) + '" data-row="' + Number(k.row) + '" x="' + (k.x * 996).toFixed(1)
      + '" y="' + y + '" width="4" height="20"><title>' + esc(fmtMark(k.t)) + ' · ' + esc(k.status) + ' · ' + what + '</title></rect>';
  }).join('');
  return '<div class="gap-tl">'
    + '<div class="gap-tl-lanes" aria-hidden="true"><span>Backtest</span><span>Live</span></div>'
    + '<svg class="gap-timeline" role="img" aria-label="' + label + '" viewBox="0 0 1000 64" preserveAspectRatio="none">'
    + '<rect class="gap-tl-lane" x="0" y="4" width="1000" height="24"></rect><rect class="gap-tl-lane" x="0" y="36" width="1000" height="24"></rect>'
    + marks(m.backtest, 6) + marks(m.live, 38) + '</svg>'
    + '<div class="gap-tl-axis" aria-hidden="true"><span>' + esc(fmtMark(m.start)) + '</span><span>' + esc(fmtMark(m.end)) + '</span></div>'
    + '</div>';
}

/* Each chip counts the rows its filter shows; an empty filter cannot be picked. */
function filterChipsHtml(report) {
  const c = statusCounts(report.rows);
  /* Wrong side is a chip only once a direction mapping is applied. */
  return ['all', 'ghost', 'phantom', 'duplicate', 'wrong-side'].filter((f) => f !== 'wrong-side' || report.wrongSide !== null).map((f) =>
    '<button class="btn ghost small" data-gap-filter="' + f + '" aria-pressed="' + (f === 'all') + '"' + (c[f] === 0 ? ' disabled' : '') + '>'
    + (f === 'wrong-side' ? 'Wrong side' : f[0].toUpperCase() + f.slice(1)) + ' <span class="gap-count">' + c[f] + '</span></button>').join('');
}

/* What the selected alerts sent, and the side each one traded. The mapping is the user's
   to confirm: a suggestion only fills the fields. */
function payloadHtml(report, p) {
  let html = '<div class="gap-h">Alert messages</div><div class="gap-payload">';
  if (!p.hasMessage) {
    html += '<div class="st-note">This Alerts log has no message column, so what the alerts sent cannot be checked.</div>';
  } else {
    const a = p.audit;
    html += '<div class="st-note">' + plural(a.total, 'selected alert', 'selected alerts') + ': ' + a.json + ' JSON, '
      + a.notJson + ' not JSON' + (a.empty ? ', ' + a.empty + ' empty' : '') + '.</div>';
    if (a.json && a.notJson) {
      html += '<div class="st-note gap-warn">' + plural(a.notJson, 'message is', 'messages are') + ' not JSON while the rest are. '
        + 'A webhook that expects JSON rejects ' + (a.notJson === 1 ? 'it' : 'them') + '.</div>';
    }
    if (a.tickerOutliers.length) {
      html += '<div class="st-note gap-warn">' + a.tickerOutliers.map((o) => plural(o.count, 'alert', 'alerts') + ' went to ' + esc(o.ticker)).join(', ')
        + ', not ' + esc(a.tickers[0].ticker) + '.</div>';
    } else if (a.tickers.length > 1) {
      /* A tie: no ticker is the expected one, so none is called the odd one out. */
      html += '<div class="st-note gap-warn">Alerts went to ' + a.tickers.length + ' tickers: '
        + a.tickers.map((o) => esc(o.ticker) + ' (' + o.count + ')').join(', ') + '.</div>';
    }
    if (a.keys.length) {
      html += '<ul class="gap-list gap-keys">' + a.keys.map((k) => '<li><code>' + esc(k.key) + '</code> in ' + k.count + ': '
        + k.values.map(esc).join(', ') + '</li>').join('') + '</ul>';
    }
    if (!a.keys.length) {
      html += '<div class="st-note">' + (a.json ? 'These JSON messages carry no keys' : a.notJson ? 'These messages are plain text' : 'These messages are empty')
        + ', so the side of each order cannot be read from them.</div>';
    } else if (!p.sidesKnown) {
      html += '<div class="st-note">The List of trades does not say long or short, so the side of each alert cannot be checked against it.</div>';
    } else {
      const d = state.direction || p.suggestion || { key: a.keys[0].key, buy: '', sell: '' };
      /* The applied key stays listed even if these messages lack it, so the form shows what was used. */
      const keyNames = a.keys.map((k) => k.key);
      if (!keyNames.includes(d.key)) keyNames.unshift(d.key);
      html += '<div class="gap-dir"><label>Key <select id="gapDirKey">' + keyNames.map((k) => '<option value="' + esc(k) + '"'
        + (k === d.key ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select></label>'
        + '<label>Buy value <input id="gapDirBuy" type="text" value="' + esc(d.buy) + '"></label>'
        + '<label>Sell value <input id="gapDirSell" type="text" value="' + esc(d.sell) + '"></label>'
        + '<button class="btn small primary" id="gapDirBtn" type="button">Check direction</button>'
        + (state.direction ? '<button class="btn small ghost" id="gapDirClear" type="button">Stop checking</button>' : '')
        + '</div><div class="gap-note gap-err" id="gapDirErr" role="status"></div>';
      let result;
      if (!state.direction) {
        result = p.suggestion ? 'Suggested from your messages. Check the values, then press Check direction.' : 'Pick the key that carries the order side, and its two values.';
      } else if (report.directionJudged === 0) {
        /* Nothing was judged: say so, instead of a 0 that reads as a pass. */
        result = 'This mapping checked no signal: no matched alert sent ' + esc(state.direction.key) + ' as ' + esc(state.direction.buy)
          + ' or ' + esc(state.direction.sell) + ' on a bar whose trades say long or short.';
      } else if (report.wrongSide) {
        result = plural(report.directionJudged, 'signal', 'signals') + ' checked: ' + plural(report.wrongSide, 'fired', 'fired')
          + ' on time but sent the other side. Filter by Wrong side to see ' + (report.wrongSide === 1 ? 'it' : 'them') + '.';
      } else {
        result = plural(report.directionJudged, 'signal', 'signals') + ' checked: none sent the other side.';
      }
      html += '<div class="st-note" id="gapDirResult" role="status">' + result + '</div>';
    }
  }
  return html + '<div class="st-note">' + (p && p.captured && p.fromPine
    ? 'Saving a report keeps the captured alerts and the Pine backtest trades, including these messages, in this browser.'
    : p && p.captured
      ? 'Saving a report keeps the captured alerts and the List of trades, including these messages, in this browser.'
      : p && p.fromPine
        ? 'Saving a report keeps the Alerts log and the Pine backtest trades, including these messages, in this browser.'
        : 'Saving a report keeps both files, including these messages, in this browser.') + '</div></div>';
}

/* The pasted script becomes the Check editor's script, so Check, the causes here and
   every "Line N" jump all read the same text. Only the causes block re-renders. */
function pasteScript() {
  const text = $('gapPasteText').value;
  if (!text.trim()) return;
  const code = $('codeInput');
  code.value = text;
  window.updateMeta();
  window.updateHighlight();
  if (lastReport) $('gapCauses').innerHTML = causesHtml(lastReport, !!(lastMeta && lastMeta.capture));
}

/* The report in parts, so a shared snapshot can render the same verdict, cards, notes, timeline
   and table. Values from rows are escaped or forced to numbers: in a snapshot they come from a link. */
function verdictHtml(report, captured = false) {
  const tone = report.verdict === 'clean' ? ' good' : (report.verdict === 'significant' || report.verdict === 'severe') ? ' bad' : '';
  return '<div class="verdict-box' + tone + '"><b>' + esc(VERDICT_TEXT[report.verdict] || '') + '.</b> '
    + Number(report.matched) + ' of ' + (Number(report.matched) + Number(report.ghost)) + ' backtest signals fired live'
    + (report.wrongSide ? ' (' + Number(report.wrongSide) + ' of them on the wrong side)' : '') + '. '
    + Number(report.ghost) + ' ' + GHOST_WORDS[captured ? 'capture' : 'file'].verdict + ', ' + Number(report.phantom) + ' fired live and are missing from the backtest.'
    + (report.verdict === 'insufficient' ? ' Fewer than ' + THRESHOLDS.minSlots + ' signals in the live window — treat this as a preview.' : '')
    + '</div>';
}

function cardsHtml(report, meta) {
  const snap = meta.snapshot || null;
  let pnlCard = '';
  if (report.ghostPnl !== null) {
    pnlCard = card('Ghost P&amp;L', report.ghostPnl.toFixed(2),
      (report.ghostPnlShare === null ? '' : pct(report.ghostPnlShare) + ' of net · ') + GHOST_WORDS[meta.capture ? 'capture' : 'file'].pnl);
  } else if (snap && snap.hasPnl) {
    /* The sender hid the amount; the share of net still travels. */
    pnlCard = card('Ghost P&amp;L share', report.ghostPnlShare === null ? '—' : pct(report.ghostPnlShare),
      'of net · amount hidden by the sender' + (report.ghostPnlShare === null ? ' · net P&amp;L of the compared trades was 0 or less' : ''));
  }
  return '<div class="gap-cards">'
    + card('Match rate', report.matchRate === null ? '—' : pct(report.matchRate))
    + card('Ghost signals', Number(report.ghost), GHOST_WORDS[meta.capture ? 'capture' : 'file'].card
      + (report.ghostExits ? ' · ' + Number(report.ghostExits) + (report.ghostExits === 1 ? ' exit' : ' exits') + ' among them' : ''))
    + card('Phantom alerts', Number(report.phantom), 'fired, not in backtest')
    + card('Duplicate alerts', Number(report.duplicates))
    + (report.wrongSide === null ? '' : card('Wrong side', Number(report.wrongSide), 'alert sent the other side · counted as matched by time'))
    + pnlCard
    + card('Median delay', fmtDelay(report.delay ? report.delay.p50 : null), esc(delaySub(report.delay)))
    + '</div>';
}

function notesHtml(report, meta) {
  let html = '';
  /* Names come from the user's file (or a link), so every note is escaped. */
  const notes = truncationNotes(meta.capped || [], meta.windowStart).map(esc);
  const fall = (n, noun) => n + ' ' + noun + (n === 1 ? ' falls' : 's fall');
  const before = Number(meta.alertsBeforeWindow) || 0;
  if (before) notes.push(fall(before, 'alert') + ' before the live window and ' + (before === 1 ? 'was' : 'were') + ' not compared.');
  /* Captured alerts: signals left out because PineCheck was not recording get their own
     notes, one per gap, and are not counted again in the general line. */
  const capm = meta.capture || null;
  const btCap = meta.tradesCapture || null;
  const outside = Number(report.outsideWindow) - (capm ? Number(capm.total) || 0 : 0);
  if (outside > 0) notes.push(fall(outside, 'backtest signal') + ' outside the live window and ' + (outside === 1 ? 'was' : 'were') + ' not compared.');
  if (capm) {
    /* In the report itself, and so in the print: what a ghost means here, and what else can be behind one. */
    notes.unshift(esc(CAPTURE_GHOST_LINE + ' ' + CAPTURE_GHOST_NOTE));
    notes.push(...gapNotes(capm.gaps, capm.left, fmtUtc).map(esc));
    if (capm.moreRefusals) notes.push(esc(REFUSAL_LIST_FULL_NOTE));
    notes.push('A report from captured alerts cannot be shared as a snapshot link yet.');
  }
  if (btCap) {
    notes.push(...backtestNotes(btCap).map(esc));
    if (!capm) notes.push('A report from Pine-exported trades cannot be shared as a snapshot link yet.');
  }
  if (report.ignored) notes.push(Number(report.ignored) + (report.ignored === 1 ? ' exit alert' : ' exit alerts') + ' ignored (entries-only mode).');
  if (report.alertsOutside) notes.push(fall(Number(report.alertsOutside), 'alert') + ' outside the backtest\'s date range and ' + (report.alertsOutside === 1 ? 'was' : 'were') + ' not compared.');
  if (notes.length) html += '<div class="st-note">' + notes.join('<br>') + '</div>';
  /* What the delay figures measure, and when a large or negative one is not lag. */
  let dNotes = delayNotes(report.delay);
  if (capm && dNotes.length) {
    /* No Alerts log file was used, so the definition that names one would not be true. */
    dNotes = dNotes.map((n) => (n === DELAY_DEF ? CAPTURE_DELAY_DEF : n));
    if (btCap) dNotes = dNotes.map((n) => (n === CAPTURE_DELAY_DEF ? BT_DELAY_DEF_CAPTURE : n));
    const arrival = arrivalNote(Number(capm.arrivalTimed) || 0);
    if (arrival) dNotes.push(arrival);
  } else if (btCap && dNotes.length) {
    dNotes = dNotes.map((n) => (n === DELAY_DEF ? BT_DELAY_DEF_FILE : n));
  }
  if (dNotes.length) html += '<div class="st-note gap-delay-note">' + dNotes.map(esc).join('<br>') + '</div>';
  return html;
}

function tableHtml(report, fmtCell = fmtUtc, timeHead = 'Time (UTC)') {
  return '<div class="st-table-wrap"><table class="st-table"><thead><tr>'
    + '<th>' + esc(timeHead) + '</th><th>Kind</th><th>Trade #</th><th>Status</th><th>Alerts</th><th>Delay</th></tr></thead><tbody>'
    + report.rows.map((r, i) => '<tr data-row="' + i + '" data-status="' + esc(r.status) + '"><td>' + esc(fmtCell(r.t)) + '</td><td>' + esc(r.kind) + '</td><td>'
      + (r.tradeNos.length ? r.tradeNos.map(Number).join(', ') : '—') + '</td><td><span class="gap-pill gap-status-' + esc(r.status) + '">' + esc(r.status) + '</span></td><td>'
      + Number(r.alerts) + '</td><td>' + fmtDelay(r.delaySec) + '</td></tr>').join('')
    + '</tbody></table></div>';
}

function reportHtml(report, meta) {
  /* Shown only when printing: the same facts as the copied summary's header. */
  let html = '<div class="gap-print-head"><b>PineCheck Reality Gap</b>'
    + 'Window (UTC): ' + fmtUtc(meta.windowStart) + ' – ' + fmtUtc(meta.windowEnd) + '<br>'
    + 'Alerts compared: ' + esc(meta.alertNames.join(', ')) + '<br>'
    + '<span class="gap-print-gen"></span></div>';
  if (meta.sample) html += '<div class="gap-sample-banner" role="note">Sample data. Drop your own two files to replace it.</div>';
  html += verdictHtml(report, !!meta.capture);

  /* Not for captured alerts: PineCheck is already keeping those. */
  if (GAP_WAITLIST_URL && !meta.capture) {
    html += '<div class="gap-waitlist"><a href="' + esc(GAP_WAITLIST_URL) + '" target="_blank" rel="noopener">'
      + 'TradingView deletes alert triggers older than ' + LOG_RETENTION_DAYS + ' days. Want PineCheck to keep them?</a></div>';
  }

  html += cardsHtml(report, meta);
  html += notesHtml(report, meta);
  html += reminderHtml(meta);

  html += timelineHtml(report, utcMark, !!meta.capture);

  html += '<div id="gapCauses">' + causesHtml(report, !!meta.capture) + '</div>';

  html += '<div id="gapPayload">' + payloadHtml(report, meta.payload) + '</div>';

  const noShare = !!(meta.capture || meta.tradesCapture);
  html += '<div class="gap-filters" role="group" aria-label="Filter events">'
    + filterChipsHtml(report)
    + '<span class="gap-spacer"></span>'
    + (meta.perf ? '<button class="btn ghost small" id="gapPerfBtn">Check this edge</button>' : '')
    + (noShare ? '' : '<button class="btn ghost small" id="gapShareBtn" type="button" aria-expanded="false" aria-controls="gapSharePanel">Share snapshot</button>')
    + '<button class="btn ghost small" id="gapSaveBtn">Save report</button>'
    + '<button class="btn ghost small" id="gapPrintBtn">Print report</button>'
    + '<button class="btn ghost small" id="gapCopyBtn">Copy summary</button></div>';
  if (!noShare) html += '<div id="gapSharePanel" class="gap-share" hidden>' + sharePanelHtml() + '</div>';

  html += tableHtml(report);
  return html;
}

/* ---------- shared snapshots: the sender ---------- */

function sharePanelHtml() {
  const box = (id, label) => '<label><input type="checkbox" id="' + id + '" checked> ' + label + '</label>';
  return '<div class="gap-h">Share this report as a link</div>'
    + box('gapShareNames', 'Hide alert names')
    + box('gapSharePnl', 'Hide P&amp;L amounts')
    + box('gapShareTime', 'Hide dates and times (show time since the first event)')
    + '<p class="st-note">The link carries the counts, the event table and the report settings. It never carries your files, alert messages, the Ticker column or your script. Alert names, if you show them, go in exactly as you wrote them, and a name can contain a ticker.</p>'
    + '<p class="st-note">With dates hidden, the link still holds the time between events and the trade numbers.</p>'
    + "<p class=\"st-note\">Anyone who has the link can read what is in it, and so can your clipboard history, your browser's synced history and any app you paste it into. Browsers do not send the part of a link after # to a web server, so PineCheck's server never receives the report.</p>"
    + '<button class="btn small primary" id="gapShareCopy" type="button">Copy link</button>'
    + '<p class="gap-note" id="gapShareNote" role="status"></p>'
    + '<input type="text" id="gapShareLink" readonly aria-label="Snapshot link" hidden>';
}

/* The sender's own URL never changes: a reload must not turn their live report into a snapshot. */
async function copySnapshot() {
  const note = $('gapShareNote');
  const field = $('gapShareLink');
  field.hidden = true;
  if (!lastReport || !lastMeta) return;
  const redact = { names: $('gapShareNames').checked, pnl: $('gapSharePnl').checked, time: $('gapShareTime').checked };
  let r;
  try {
    r = await encodeSnapshot(lastReport, lastMeta, { redact, baseUrl: location.origin + location.pathname });
  } catch (e) {
    r = { ok: false, reason: 'invalid' };
  }
  const n = (x) => x.toLocaleString('en-US');
  if (!r.ok) {
    note.textContent = r.reason === 'too-long'
      ? 'This report is too long for a link: ' + n(r.length) + ' characters, and the limit is ' + n(SNAP_MAX_CHARS) + '. Use Print report instead.'
        + (r.compressed === false ? ' This browser cannot compress the link, which makes it longer.' : '')
      : r.reason === 'names'
        ? 'An alert name is too long or has characters a link cannot carry. Tick Hide alert names and copy again.'
        : 'This report cannot be shared as a link.';
    return;
  }
  try {
    await navigator.clipboard.writeText(r.url);
    note.textContent = 'Link copied. It is ' + n(r.length) + ' characters long.';
  } catch (e) {
    note.textContent = 'Copying was blocked. Select the link below and copy it.';
    field.value = r.url;
    field.hidden = false;
    field.select();
  }
}

/* ---------- shared snapshots: the recipient ---------- */

const SNAP_ERROR = {
  'too-long': 'This snapshot link is longer than 8,000 characters, so it was not opened.',
  'too-large': 'This snapshot link holds more data than a snapshot can, so it was not opened.',
  damaged: 'This snapshot link is damaged or incomplete, so it could not be opened. Ask for the link again.',
  unsupported: 'This browser cannot open compressed snapshot links. Open it in a current version of Chrome, Edge, Firefox or Safari.',
  newer: 'This snapshot was made by a newer version of PineCheck. Reload the page and open the link again.',
};
const SNAP_CLOSE = '<button class="btn ghost small" id="gapSnapClose" type="button">Close snapshot and use your own files</button>';

/* Every open, close, file drop, sample load or other hash bumps the token and cancels the
   pending decode, so a late result never covers the user's own work. */
let snapToken = 0;
let snapAbort = null;
/* A pending decode, a snapshot on screen, or the error a bad link left: all are closed by
   the user's own next step. */
const inSnapshot = () => !!snapAbort || !$('gapSnap').hidden;

function closeSnapshot(clearHash) {
  snapToken++;
  if (snapAbort) { snapAbort.abort(); snapAbort = null; }
  $('panel-reality').classList.remove('is-snapshot');
  const box = $('gapSnap');
  box.hidden = true;
  box.innerHTML = '';
  if (clearHash && location.hash.startsWith('#snap=')) history.replaceState(null, '', location.pathname + location.search);
}

const andList = (items) => (items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + (items.length > 2 ? ',' : '') + ' and ' + items[items.length - 1]);

/* Everything that came from the link is escaped or a number; verdict, status and kind were
   validated against closed tables and the figures recomputed from the rows. */
function snapshotHtml(report, meta) {
  const snap = meta.snapshot;
  const timeHidden = snap.timeHidden;
  /* Hidden and shown follow the sender's boxes; P&L only counts when the report has any. */
  const hidden = [];
  const shown = [];
  (snap.redact.names ? hidden : shown).push('alert names');
  if (snap.hasPnl) (snap.redact.pnl ? hidden : shown).push('P&amp;L amounts');
  (timeHidden ? hidden : shown).push(timeHidden ? 'dates and times, shown as time since the first event' : 'dates and times');
  /* Each name from the link sits in its own chip, so a name cannot close a quote and pass off
     its own words as PineCheck's. */
  const chips = (list) => '<span class="gap-snap-names">' + list.map((x) => '<code>' + esc(x) + '</code>').join(' ') + '</span>';
  let html = '<div class="gap-snap-head" role="note"><h2 id="gapSnapTitle" class="gap-h" tabindex="-1">Shared Reality snapshot</h2>'
    + "<p>This report was computed in the sender's browser and was not verified by PineCheck. Anyone can edit a link, so treat these numbers as the sender's claim.</p>"
    + '<p>A snapshot carries the report only: no files, no alert messages and no script. It cannot be compared again, cannot look for causes in a script, cannot check alert messages or direction, cannot be saved to your Library, and cannot be sent to Performance with Check this edge.</p>'
    + '<p>' + (hidden.length ? 'Hidden by the sender: ' + andList(hidden) + '.' : 'The sender chose to show ' + andList(shown) + '.')
    + (snap.hasPnl ? '' : ' This report has no P&amp;L amounts.') + '</p>'
    + '<p>Alerts compared, as the sender named them: ' + (meta.alertNames ? chips(meta.alertNames)
      : plural(Number(meta.alertCount), 'alert', 'alerts') + ' (names hidden by the sender)') + '</p>'
    + (meta.cappedCount ? "<p>Probably cut by TradingView's 100-trigger limit: "
      + (meta.cappedNames ? chips(meta.cappedNames) : plural(Number(meta.cappedCount), 'alert', 'alerts')) + '</p>' : '')
    + '<p>Settings: Bar size ' + fmtBar(meta.barSec) + (timeHidden ? '' : ' · Trades file time zone ' + fmtOffset(meta.offsetSec))
    + ' · Entries only ' + (meta.entriesOnly ? 'on' : 'off') + '</p>'
    + '<p>Window: ' + (timeHidden ? fmtElapsed(meta.windowStart) + ' – ' + fmtElapsed(meta.windowEnd) + ' after the first event'
      : fmtUtc(meta.windowStart) + ' – ' + fmtUtc(meta.windowEnd) + ' UTC') + '</p>'
    + '<span class="gap-print-gen"></span>'
    + SNAP_CLOSE + '</div>';
  html += verdictHtml(report);
  html += cardsHtml(report, meta);
  html += notesHtml(report, { capped: [], windowStart: meta.windowStart, alertsBeforeWindow: meta.alertsBeforeWindow });
  html += timelineHtml(report, timeHidden ? fmtElapsed : utcMark);
  html += '<div class="gap-filters" role="group" aria-label="Filter events">' + filterChipsHtml(report)
    + '<span class="gap-spacer"></span><button class="btn ghost small" id="gapSnapPrint" type="button">Print report</button></div>';
  html += tableHtml(report, timeHidden ? fmtElapsed : fmtUtc, timeHidden ? 'Time since first event' : 'Time (UTC)');
  return html;
}

async function openSnapshotFromHash() {
  slotGen += 1;
  tradesSlotGen += 1;
  const text = location.hash;
  closeSnapshot(false);
  const token = ++snapToken;
  const ctrl = new AbortController();
  snapAbort = ctrl;
  const panel = $('panel-reality');
  const box = $('gapSnap');
  panel.classList.add('is-snapshot');
  box.hidden = false;
  box.innerHTML = '<p class="st-note" role="status">Opening snapshot…</p>';
  window.activateTab('reality');
  let res;
  try { res = await decodeSnapshot(text, globalThis, ctrl.signal); } catch (e) { res = { ok: false, reason: 'damaged' }; }
  if (token !== snapToken || location.hash !== text) return;
  snapAbort = null;
  if (!res.ok && res.reason === 'cancelled') return;
  let html = null;
  if (res.ok) { try { html = snapshotHtml(res.report, res.meta); } catch (e) { html = null; } }
  if (html === null) {
    /* Nothing from the link is shown; the user's own inputs stay in reach. */
    panel.classList.remove('is-snapshot');
    box.innerHTML = '<div class="gap-snap-head"><p class="gap-err" role="alert">' + (SNAP_ERROR[res.ok ? 'damaged' : res.reason] || SNAP_ERROR.damaged) + '</p>' + SNAP_CLOSE + '</div>';
    return;
  }
  box.innerHTML = html;
  $('gapSnapTitle').focus();
}

function onSnapClick(e) {
  const root = $('gapSnap');
  if (e.target.closest('#gapSnapClose')) {
    closeSnapshot(true);
    $('gapSampleBtn').focus();
    return;
  }
  if (e.target.closest('#gapSnapPrint')) {
    const gen = root.querySelector('.gap-print-gen');
    if (gen) gen.textContent = 'Generated ' + fmtUtc(Math.floor(Date.now() / 1000)) + ' UTC';
    window.print();
    return;
  }
  const mark = e.target.closest('rect[data-row]');
  if (mark) {
    const tr = root.querySelector('tbody tr[data-row="' + Number(mark.getAttribute('data-row')) + '"]');
    if (!tr) return;
    if (tr.hidden) root.querySelector('[data-gap-filter="all"]').click();
    tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  const filterBtn = e.target.closest('[data-gap-filter]');
  if (filterBtn) {
    const want = filterBtn.getAttribute('data-gap-filter');
    for (const b of root.querySelectorAll('[data-gap-filter]')) b.setAttribute('aria-pressed', String(b === filterBtn));
    for (const tr of root.querySelectorAll('tbody tr')) tr.hidden = want !== 'all' && tr.getAttribute('data-status') !== want;
  }
}

function compare() {
  const inp = getMatchInputs();
  if (!inp) return;
  const match = matchSlots(inp.slots, inp.compared, {
    offsetSec: inp.offsetSec, tolSec: Math.max(60, inp.barSec),
    windowStart: inp.windowStart, windowEnd: inp.windowEnd, entriesOnly: inp.entriesOnly,
  });
  /* Captured alerts: a signal with no alert is a ghost only if PineCheck was recording then.
     The times it was not are known, so those signals are left out instead of accused. */
  const capInfo = FILES.alerts.capture;
  let captureMeta = null;
  if (capInfo) {
    const tol = Math.max(60, inp.barSec);
    const gaps = capInfo.gaps.filter((g) => g.to >= inp.windowStart - tol && g.from <= inp.windowEnd + tol);
    const marked = markUnrecorded(inp.slots, match.status, gaps, inp.offsetSec, tol);
    match.status = marked.status;
    captureMeta = { since: capInfo.since, loadedAt: capInfo.loadedAt, arrivalTimed: capInfo.arrivalTimed, gaps, left: marked.left, total: marked.total, moreRefusals: !!capInfo.moreRefusals };
  }
  const report = buildReport(inp.slots, inp.trades, inp.compared, match, inp.offsetSec, state.direction);
  report.entriesOnly = inp.entriesOnly;

  /* Build the markup first and only then reveal it, so a failure here can
     never leave an older report on screen. */
  let html;
  if (report.matched + report.ghost === 0) {
    const day = (t) => fmtUtc(t).slice(0, 16);
    lastReport = null;
    html = captureMeta && captureMeta.total > 0
      ? '<div class="verdict-box">Every backtest signal in the window falls in a time PineCheck was not recording, so there is nothing to compare.</div>'
        + '<div class="st-note">' + gapNotes(captureMeta.gaps, captureMeta.left, fmtUtc).map(esc).join('<br>') + '</div>'
      : '<div class="verdict-box">' + (capInfo ? 'The captured alerts and the List of trades do not overlap in time.' : 'These two files do not overlap in time.') + ' Alerts: '
      + day(inp.compared[0].t) + ' – ' + day(inp.compared[inp.compared.length - 1].t) + ' UTC. Backtest: '
      + day(inp.slots[0].t - inp.offsetSec) + ' – ' + day(inp.slots[inp.slots.length - 1].t - inp.offsetSec) + ' UTC.</div>';
  } else {
    const btCap = FILES.trades.capture ? { ...FILES.trades.capture } : null;
    lastReport = report;
    lastMeta = {
      alertNames: inp.alertNames, barSec: inp.barSec, offsetSec: inp.offsetSec, windowStart: inp.windowStart, windowEnd: inp.windowEnd,
      sample: FILES.trades.sample && FILES.alerts.sample,
      entriesOnly: inp.entriesOnly, capped: inp.capped, alertsBeforeWindow: inp.alertsBeforeWindow,
      capture: captureMeta,
      tradesCapture: btCap,
    };
    /* Recomputed on every compare, so a reopened saved report is judged against today.
       Captured alerts need no reminder to export a log again. */
    const nowSec = Math.floor(Date.now() / 1000);
    lastMeta.reminder = lastMeta.sample || captureMeta ? null : { plan: reminderPlan(inp.alerts, inp.windowEnd, nowSec), nowSec };
    const stats = tradeStats(inp.trades, match.status);
    lastMeta.perf = stats ? { stats, pnlColumn: state.pnlColumn, sample: FILES.trades.sample, captured: !!captureMeta, fromPine: !!btCap } : null;
    /* Selected alerts only: another alert's messages say nothing about this strategy. */
    lastMeta.payload = {
      captured: !!captureMeta,
      fromPine: !!btCap,
      audit: auditPayloads(inp.alerts),
      suggestion: suggestDirection(inp.alerts),
      hasMessage: state.hasMessage,
      sidesKnown: inp.slots.some((s) => s.sides.length && s.sides.every((x) => x !== null)),
    };
    html = reportHtml(report, lastMeta);
  }
  const out = $('gapOut');
  out.innerHTML = html;
  out.hidden = false;
}

/* ---------- saved reports ---------- */

/* Nothing is written unless the whole report fits; the button says why when it does not. */
function saveReport(btn) {
  if (!lastReport || !lastMeta) return;
  const flash = (text) => { btn.textContent = text; setTimeout(() => { btn.textContent = 'Save report'; }, 1800); };
  const entry = {
    name: lastMeta.alertNames.join(', ') + ' · ' + fmtUtc(lastMeta.windowStart).slice(0, 10),
    savedAt: new Date().toISOString(),
    verdict: lastReport.verdict,
    matchRate: lastReport.matchRate,
    sample: FILES.trades.sample && FILES.alerts.sample,
    inputs: {
      tradesText: FILES.trades.text, alertsText: FILES.alerts.text,
      tradesOverrides: { ...FILES.trades.overrides }, alertsOverrides: { ...FILES.alerts.overrides },
      selectedNames: [...state.selectedNames],
      barSec: state.barSec, offsetSec: state.offsetSec, offsetManual: state.offsetManual, entriesOnly: state.entriesOnly,
      direction: state.direction,
      /* Captured alerts: the times with no record, so the reopened report leaves out the same
         signals. No key, id or address is part of it. */
      capture: FILES.alerts.capture ? { since: FILES.alerts.capture.since, loadedAt: FILES.alerts.capture.loadedAt, arrivalTimed: FILES.alerts.capture.arrivalTimed, gaps: FILES.alerts.capture.gaps, moreRefusals: !!FILES.alerts.capture.moreRefusals } : null,
      tradesCapture: FILES.trades.capture ? { ...FILES.trades.capture } : null,
    },
  };
  const s = serializeReport(entry);
  if (!s.ok) { flash(s.reason === 'too-large' ? 'Too large to save (over 1 MB)' : 'This report cannot be saved'); return; }
  try {
    localStorage.setItem(s.key, s.json);
  } catch (e) {
    flash('Storage full: delete a saved report');
    return;
  }
  flash('Saved');
  renderSavedReports();
}

/* Reopening runs the same path as dropping the two files, so a saved report is always
   what a fresh upload of the same files would show. */
function openReport(key) {
  if (inSnapshot()) closeSnapshot(true);
  let entry = null;
  try { entry = parseReport(localStorage.getItem(key)); } catch (e) { entry = null; }
  if (!entry) { renderSavedReports(); return; }
  /* A note about an earlier drop would name files that are no longer loaded. */
  $('gapRouteNote').textContent = '';
  const i = entry.inputs;
  const restore = (k, text, overrides) => {
    loadText(k, text, entry.sample, !entry.sample, k === 'alerts' ? i.capture || null : i.tradesCapture || null);
    if (Object.keys(overrides).length) { FILES[k].overrides = { ...overrides }; applyFile(k); }
  };
  restore('trades', i.tradesText, i.tradesOverrides);
  restore('alerts', i.alertsText, i.alertsOverrides);
  state.selectedNames = new Set(i.selectedNames.filter((n) => state.names.some((x) => x.name === n)));
  if (state.alertsAll) renderPicker();
  state.barSec = i.barSec;
  $('gapBarSel').value = String(i.barSec);
  state.entriesOnly = i.entriesOnly;
  $('gapEntriesOnly').checked = i.entriesOnly;
  /* Reports saved before stage 6 have no direction: they open as not checked. */
  state.direction = i.direction ?? null;
  state.offsetManual = i.offsetManual;
  if (i.offsetManual) {
    state.offsetSec = i.offsetSec;
    $('gapOffsetSel').value = String(i.offsetSec);
    $('gapOffsetNote').textContent = '';
    $('gapOffsetNote').className = 'gap-note';
  } else {
    autoOffset();
  }
  inputsChanged();
  compare();
  window.activateTab('reality');
}

function savedAtText(iso) {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? '' : fmtUtc(Math.floor(ms / 1000)).slice(0, 16) + ' UTC';
}

function renderSavedReports() {
  const box = $('libReports');
  if (!box) return;
  let items = [];
  try { items = listReports(localStorage); } catch (e) { items = []; }
  box.innerHTML = '<div class="lib-reports-h">Saved reports</div>' + (items.length
    ? '<div class="lib-reports">' + items.map(({ key, entry }) => '<div class="lib-report">'
      + '<span class="lib-report-name">' + esc(entry.name) + '</span>'
      + '<span class="lib-report-date">' + esc(savedAtText(entry.savedAt)) + '</span>'
      + '<span class="gap-pill gap-verdict-' + esc(entry.verdict) + '">' + esc(VERDICT_TEXT[entry.verdict] || entry.verdict) + '</span>'
      + '<span class="lib-report-rate">' + (entry.matchRate === null ? '—' : pct(entry.matchRate)) + '</span>'
      + '<span class="lib-report-actions"><button class="btn small" data-report-open="' + esc(key) + '">Open</button>'
      + '<button class="btn small ghost" data-report-del="' + esc(key) + '">Delete</button></span></div>').join('') + '</div>'
    : '<div class="lib-reports-empty">Reports you save in the Reality tab appear here.</div>');
}

function onLibReportsClick(e) {
  const open = e.target.closest('[data-report-open]');
  if (open) { openReport(open.getAttribute('data-report-open')); return; }
  const del = e.target.closest('[data-report-del]');
  if (del) {
    try { deleteReport(localStorage, del.getAttribute('data-report-del')); } catch (err) { /* storage blocked: the list below shows what is still there */ }
    renderSavedReports();
  }
}

/* ---------- the backtest's own trade list, into the Performance tab ---------- */

const money = (v) => v.toFixed(2);
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

function perfRealHtml(perf, capital) {
  const { all, kept, ghostNos, outside, noPnl } = perf.stats;
  const row = (label, f) => '<tr><td>' + label + '</td><td>' + f(all) + '</td><td>' + f(kept) + '</td></tr>';
  const notes = [];
  notes.push(ghostNos.length
    ? 'Without ghost trades leaves out ' + plural(ghostNos.length, 'trade', 'trades') + ' ' + GHOST_WORDS[perf.captured ? 'capture' : 'file'].perf + ' (trade #' + ghostNos.join(', #') + ').'
    : 'No trade\'s entry was a ghost, so both columns are the same.');
  if (outside) notes.push(plural(outside, 'trade', 'trades') + (perf.captured ? ' opened outside the live window, or in a time PineCheck was not recording, ' : ' opened outside the live window ') + (outside === 1 ? 'stays' : 'stay') + ' in both columns: nothing says whether ' + (outside === 1 ? 'it' : 'they') + ' would have fired.');
  if (noPnl) notes.push(plural(noPnl, 'trade has', 'trades have') + ' no P&amp;L in the file and ' + (noPnl === 1 ? 'is' : 'are') + ' left out.');
  notes.push('Removing ghost trades does not reproduce what live did; phantom alerts have no P&amp;L in the backtest.');
  return '<div class="perf-real-h">' + (perf.sample ? 'From the sample List of trades' : perf.fromPine ? 'From your Pine backtest' : 'From your List of trades') + '</div>'
    + '<div class="st-table-wrap"><table class="st-table perf-real-table"><thead><tr><th></th>'
    + '<th>Backtest, all trades</th><th>Backtest without ghost trades</th></tr></thead><tbody>'
    + row('Trades', (s) => s.count)
    + row('Win rate', (s) => s.winRate.toFixed(1) + '%')
    + row('Average win', (s) => money(s.avgWin))
    + row('Average loss', (s) => money(s.avgLoss))
    + row('Expectancy per trade', (s) => money(s.expectancy))
    + row('Net P&amp;L', (s) => money(s.net))
    + row('Max drawdown, in trade order', (s) => money(s.maxDrawdown))
    + '</tbody></table></div>'
    + '<p class="st-note">' + notes.join('<br>') + '</p>'
    + '<div class="field perf-capital"><label for="perfCapital">Starting capital (optional, for drawdown as a share)</label>'
    + '<input type="number" id="perfCapital" min="0" step="1" placeholder="10000" value="' + esc(capital) + '"></div>';
}

/* Fills the four Performance fields from all trades and names where they came from. The
   break-even check runs only when there is both a win and a loss to compare. */
function sendToPerformance() {
  const perf = lastMeta && lastMeta.perf;
  if (!perf) return;
  const { all } = perf.stats;
  const prevCapital = $('perfCapital') ? $('perfCapital').value : '';
  /* Two decimals for ordinary amounts; three significant digits below 1, so a crypto average
     of 0.004 does not become 0 and fail the check it was sent to. */
  const amount = (v) => (Math.abs(v) >= 1 || v === 0 ? +v.toFixed(2) : +v.toPrecision(3));
  $('trades').value = all.count;
  $('winRate').value = +all.winRate.toFixed(1);
  $('avgWin').value = amount(all.avgWin);
  $('avgLoss').value = amount(all.avgLoss);
  window.__perfSource = { trades: all.pnls.map((pnl) => ({ pnl })), sample: perf.sample };
  const chip = $('perfAutoChip');
  chip.style.display = 'inline-flex';
  chip.textContent = 'Filled from ' + (perf.sample ? 'the sample List of trades' : perf.fromPine ? 'your Pine backtest' : 'your List of trades') + ' · ' + plural(all.count, 'trade', 'trades')
    + (perf.pnlColumn ? ' · P&L column: ' + perf.pnlColumn : '');
  const box = $('perfReal');
  box.innerHTML = perfRealHtml(perf, prevCapital);
  box.hidden = false;
  if (all.avgLoss > 0 && all.avgWin > 0) {
    $('calcBtn').click();
  } else {
    $('calcOut').style.display = 'none';
    $('calcErr').textContent = !(all.avgWin > 0)
      ? 'No trade in this file is a win, so there is no average win for the break-even check.'
      : all.wins === all.count
        ? 'Every trade in this file is a win, so there is no average loss for the break-even check.'
        : 'No trade in this file lost money (the rest broke even), so there is no average loss for the break-even check.';
  }
  window.activateTab('performance');
}

/* ---------- export reminder ---------- */

/* When to export the log again, and a calendar file for it while there is still time.
   Not shown on the sample; recomputed on every compare. */
function reminderHtml(meta) {
  if (!meta.reminder) return '';
  const { plan, nowSec } = meta.reminder;
  const copy = reminderCopy(plan, meta.windowEnd, nowSec);
  return '<div class="gap-reminder st-note" id="gapReminder"><p>' + esc(copy.text) + '</p>'
    + (copy.button
      ? '<button class="btn ghost small" id="gapIcsBtn" type="button">Add reminder to calendar (.ics)</button>'
        + '<span class="gap-note gap-ics-sub">' + esc(copy.sub) + '</span>'
      : '')
    + '<span id="gapIcsNote" class="gap-note" role="status"></span></div>';
}

/* The file is built here and saved by the user's own click; nothing leaves the browser. */
function downloadReminder() {
  const note = $('gapIcsNote');
  if (!lastMeta || !lastMeta.reminder) return;
  try {
    const { plan } = lastMeta.reminder;
    const uid = (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID()
      : Array.from({ length: 4 }, () => Math.floor(Math.random() * 0x100000000).toString(16)).join('')) + '@pinecheck';
    const text = buildIcs({ uid, nowSec: Math.floor(Date.now() / 1000), date: plan.remindOn, summary: ICS_SUMMARY, description: icsDescription(plan) });
    const file = 'pinecheck-export-reminder-' + plan.remindOn + '.ics';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    note.textContent = 'Calendar file ready: ' + file + '. Open it to add the event.';
  } catch (e) {
    note.textContent = 'This browser could not make the file.';
  }
}

/* The report is redrawn, which destroys the focused button: put focus back on the mapper so a
   keyboard user stays in place. The result line is a status region and is announced. */
function rerunDirection() {
  compare();
  $('gapPayload').scrollIntoView({ block: 'nearest' });
  if ($('gapDirBtn')) $('gapDirBtn').focus();
}

function onOutClick(e) {
  const saveBtn = e.target.closest('#gapSaveBtn');
  if (saveBtn) { saveReport(saveBtn); return; }

  if (e.target.closest('#gapPerfBtn')) { sendToPerformance(); return; }

  if (e.target.closest('#gapIcsBtn')) { downloadReminder(); return; }

  const shareBtn = e.target.closest('#gapShareBtn');
  if (shareBtn) {
    const panel = $('gapSharePanel');
    panel.hidden = !panel.hidden;
    shareBtn.setAttribute('aria-expanded', String(!panel.hidden));
    return;
  }
  if (e.target.closest('#gapShareCopy')) { copySnapshot(); return; }

  if (e.target.closest('#gapDirBtn')) {
    const d = { key: $('gapDirKey').value, buy: $('gapDirBuy').value.trim(), sell: $('gapDirSell').value.trim() };
    if (!d.key || !d.buy || !d.sell) { $('gapDirErr').textContent = 'Fill in a buy value and a sell value.'; return; }
    if (d.buy.toLowerCase() === d.sell.toLowerCase()) { $('gapDirErr').textContent = 'The buy and sell values must differ.'; return; }
    if (!selectedAlerts().some((a) => alertAction(a.message, d) !== null)) {
      $('gapDirErr').textContent = 'No selected alert sent ' + d.key + ' as ' + d.buy + ' or ' + d.sell + '. Check the values against the list above.';
      return;
    }
    state.direction = d;
    rerunDirection();
    return;
  }
  if (e.target.closest('#gapDirClear')) {
    state.direction = null;
    rerunDirection();
    return;
  }

  if (e.target.closest('#gapPrintBtn')) {
    const gen = $('gapOut').querySelector('.gap-print-gen');
    if (gen) gen.textContent = 'Generated ' + fmtUtc(Math.floor(Date.now() / 1000)) + ' UTC';
    window.print();
    return;
  }

  const lineBtn = e.target.closest('[data-gap-line]');
  if (lineBtn) { window.jumpToLine(Number(lineBtn.getAttribute('data-gap-line'))); return; }

  if (e.target.closest('#gapPasteBtn')) { pasteScript(); return; }

  const mark = e.target.closest('rect[data-row]');
  if (mark) {
    const tr = $('gapOut').querySelector('tbody tr[data-row="' + mark.getAttribute('data-row') + '"]');
    if (!tr) return;
    if (tr.hidden) $('gapOut').querySelector('[data-gap-filter="all"]').click();
    tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
    tr.classList.remove('gap-row-flash');
    void tr.offsetWidth; /* restart the flash when the same row is clicked twice */
    tr.classList.add('gap-row-flash');
    setTimeout(() => tr.classList.remove('gap-row-flash'), 2000);
    return;
  }

  const filterBtn = e.target.closest('[data-gap-filter]');
  if (filterBtn) {
    const want = filterBtn.getAttribute('data-gap-filter');
    for (const b of $('gapOut').querySelectorAll('[data-gap-filter]')) b.setAttribute('aria-pressed', String(b === filterBtn));
    for (const tr of $('gapOut').querySelectorAll('tbody tr')) tr.hidden = want !== 'all' && tr.getAttribute('data-status') !== want;
    return;
  }

  const copyBtn = e.target.closest('#gapCopyBtn');
  if (copyBtn && lastReport) {
    const flash = (text) => { copyBtn.textContent = text; setTimeout(() => { copyBtn.textContent = 'Copy summary'; }, 1500); };
    navigator.clipboard.writeText(summaryText(lastReport, lastMeta)).then(() => flash('Copied'), () => flash('Copy failed'));
  }
}

/* ---------- init ---------- */

/* ---------- live capture (stage 8, Part B) ----------
   Shown only when the site names a capture server (PC_CONFIG.captureUrl). Nothing is asked of
   that server, and the stored code is not read, until the block is opened. The connection
   code holds the inbox's two ids; it lives in this browser's storage only and is never put
   in a URL, a saved report or a link. */
const CAP_STORE = 'pc.capture';
const DEFAULT_ALERT_NAME = 'My strategy';
const cap = { code: null, stored: false, label: DEFAULT_ALERT_NAME, btDays: DEFAULT_LOOKBACK_DAYS, btOpen: false, btRuns: [], btSelected: '', view: 'consent', info: null, note: '', confirm: null, showCode: false, busy: false, read: false };
/* Bumped whenever a slot is filled or a snapshot is opened, so an answer from the
   capture server that comes back late is not loaded over what the user did meanwhile. */
let slotGen = 0;
let tradesSlotGen = 0;

function capRead() {
  try {
    const v = JSON.parse(localStorage.getItem(CAP_STORE) || 'null');
    if (v && parseCode(v.code)) {
      cap.code = v.code;
      cap.stored = true;
      if (typeof v.label === 'string' && v.label.trim()) cap.label = v.label.slice(0, 100);
      if (Number.isInteger(v.btDays) && v.btDays >= 0 && v.btDays <= 3650) cap.btDays = v.btDays;
    }
  } catch (e) { /* storage is blocked or holds something else: start without a code */ }
}
/* True when the code is in this browser's storage. When it is not, the block says so. */
function capWrite() {
  try {
    if (cap.code) localStorage.setItem(CAP_STORE, JSON.stringify({ code: cap.code, label: cap.label, btDays: cap.btDays }));
    else localStorage.removeItem(CAP_STORE);
    cap.stored = !!cap.code;
  } catch (e) {
    cap.stored = false;
  }
  return cap.stored;
}
const capIds = () => parseCode(cap.code);
const capLabel = () => cap.label.trim() || DEFAULT_ALERT_NAME;
const capNotStored = () => (cap.code && !cap.stored ? ' ' + STORAGE_FAILED_TEXT : '');
const capBtSnippet = () => pineExportSnippet({ name: capLabel(), lookbackDays: cap.btDays });

function capBodyHtml() {
  const row = (inner) => '<div class="gap-capture-row">' + inner + '</div>';
  const btn = (id, text, cls = 'ghost') => '<button class="btn ' + cls + ' small" id="' + id + '" type="button"' + (cap.busy ? ' disabled' : '') + '>' + text + '</button>';
  const codeOut = '<input type="text" class="gap-capture-code" id="gapCapCodeOut" readonly aria-label="Your capture code" value="' + esc(cap.code || '') + '">';
  if (cap.view === 'consent') {
    return '<p class="st-note">' + esc(CONSENT_TEXT) + '</p>'
      + row(btn('gapCapStart', 'Start capturing', 'primary') + btn('gapCapHave', 'I have a code'));
  }
  if (cap.view === 'paste') {
    return '<div class="st-field"><label for="gapCapCode">Your capture code</label><input type="text" id="gapCapCode" autocomplete="off" spellcheck="false"></div>'
      + row(btn('gapCapConnect', 'Connect', 'primary') + btn('gapCapBack', 'Back'));
  }
  if (cap.view === 'created') {
    return '<p class="st-note">' + esc(SAVE_CODE_TEXT + capNotStored()) + '</p>' + codeOut
      + row(btn('gapCapCopyCode', 'Copy code') + btn('gapCapSaved', 'I saved it', 'primary'));
  }
  if (cap.view === 'gone') {
    /* The code stays, on screen and in storage, until the user removes it. */
    return '<p class="st-note">' + esc(GONE_TEXT) + '</p>' + codeOut
      + row(btn('gapCapRetry', 'Try again', 'primary') + btn('gapCapCopyCode', 'Copy code') + btn('gapCapForget', 'Forget this code'));
  }

  /* active */
  let html = '<p class="gap-note gap-capture-beta">' + esc(CAPTURE_BETA_LINE) + '</p>'
    + '<div class="st-field"><label for="gapCapUrl">Webhook address</label><input type="text" id="gapCapUrl" readonly value="' + esc(hookUrl(captureBase(), capIds().hookId)) + '"></div>'
    + row(btn('gapCapCopyUrl', 'Copy address'))
    + '<ol class="gap-capture-steps">' + CAPTURE_STEPS.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>'
    + '<p class="gap-note">' + esc(CAPTURE_STEPS_NOTE) + '</p>'
    + '<div class="st-field"><label for="gapCapName">Name of your alert</label><input type="text" id="gapCapName" maxlength="100" autocomplete="off" spellcheck="false" aria-describedby="gapCapNameHint" value="' + esc(cap.label) + '"></div>'
    + '<p class="gap-note" id="gapCapNameHint">' + esc(NAME_HINT) + '</p>'
    + '<div class="st-field"><label for="gapCapMsg">Message for the alert</label><textarea id="gapCapMsg" readonly rows="4" spellcheck="false">' + esc(hookTemplate(capLabel())) + '</textarea></div>'
    + row(btn('gapCapCopyMsg', 'Copy message'))
    + '<p class="st-note" id="gapCapCount">' + esc(cap.info
      ? inboxLine(cap.info.count, Math.floor(cap.info.createdAt / 1000), fmtUtc) + (cap.info.count === 0 ? ' ' + EMPTY_INBOX_NOTE : '')
      : cap.busy ? 'Checking the inbox…' : '') + '</p>';
  if (cap.btRuns.length > 1) {
    html += '<div class="st-field"><label for="gapCapBtRun">Backtest snapshot in inbox</label><select id="gapCapBtRun">'
      + cap.btRuns.map((run) => '<option value="' + esc(run.id) + '"' + (run.id === cap.btSelected ? ' selected' : '') + '>' + esc(backtestRunLabel(run, fmtUtc)) + '</option>').join('')
      + '</select></div>';
  }
  if (cap.confirm) {
    html += '<p class="st-note gap-capture-warn">' + esc(cap.confirm === 'rotate' ? NEW_ADDRESS_WARNING : DELETE_WARNING) + '</p>'
      + row(btn('gapCapYes', cap.confirm === 'rotate' ? 'Yes, make a new address' : 'Yes, delete everything', 'primary') + btn('gapCapNo', 'Cancel'));
  } else {
    html += row(btn('gapCapLoad', 'Load captured alerts', 'primary') + btn('gapCapLoadBt', 'Load backtest from Pine')
      + btn('gapCapRefresh', 'Refresh') + btn('gapCapRotate', 'New address')
      + btn('gapCapDelete', 'Delete everything') + btn('gapCapShow', cap.showCode ? 'Hide my code' : 'Show my code'));
  }
  if (cap.showCode) html += codeOut + row(btn('gapCapCopyCode', 'Copy code'));

  /* Stage 8, Part C: optional Pine v6 snippet to export backtest trades to the same inbox. */
  html += '<details class="gap-capture-bt" id="gapCapBtDetails"' + (cap.btOpen ? ' open' : '') + '>'
    + '<summary>Export backtest from Pine (beta) — skip the List of trades CSV</summary>'
    + '<p class="gap-note gap-capture-beta">' + esc(BT_BETA_LINE) + '</p>'
    + '<p class="st-note">' + esc(BT_TIMING_NOTE) + '</p>'
    + '<p class="st-note">' + esc(BT_PRIVACY_NOTE) + '</p>'
    + '<div class="st-field gap-capture-days"><label for="gapCapBtDays">Export last N days (0 = all trades)</label>'
    + '<input type="number" id="gapCapBtDays" min="0" max="3650" step="1" value="' + Number(cap.btDays) + '"></div>'
    + '<div class="st-field"><label for="gapCapBtCode">Pine Script v6 block to paste at the bottom of your strategy</label>'
    + '<textarea id="gapCapBtCode" readonly rows="8" spellcheck="false">' + esc(capBtSnippet()) + '</textarea></div>'
    + row(btn('gapCapCopyBt', 'Copy Pine snippet'))
    + '<ol class="gap-capture-steps">' + BT_STEPS.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>'
    + '</details>';
  return html;
}
/* The status line is one element that stays in the page, so a screen reader hears each new
   text. The rest is rebuilt, and focus is put back where it was (or on the block itself). */
function capSay(text) {
  cap.note = text;
  $('gapCapNote').textContent = text;
}
function capRender(focusId = null) {
  const body = $('gapCaptureBody');
  const active = document.activeElement;
  const want = focusId || (active && body.contains(active) ? active.id : null);
  body.innerHTML = capBodyHtml();
  $('gapCapNote').textContent = cap.note;
  renderOnboard();
  if (want === null) return;
  const again = want ? $(want) : null;
  (again && body.contains(again) && !again.disabled ? again : body).focus();
}

/* First-run checklist: leads with Backtest from Pine above the manual CSV path. It stays
   until dismissed, or until the user's own trades (not the sample) reach the Trades slot. */
const ONBOARD_STORE = 'pinecheck.gapOnboard';
function onboardState() {
  try { return JSON.parse(localStorage.getItem(ONBOARD_STORE) || '{}') || {}; } catch (e) { return {}; }
}
function onboardWrite(st) {
  try { localStorage.setItem(ONBOARD_STORE, JSON.stringify(st)); } catch (e) { /* storage blocked: the card simply returns next visit */ }
}
function renderOnboard() {
  const card = $('gapOnboard');
  if (!card) return;
  const st = onboardState();
  const ownTrades = !!FILES.trades.capture || !!(FILES.trades.text && !FILES.trades.sample);
  const show = !!captureBase() && !st.x && !ownTrades;
  card.hidden = !show;
  if (!show) return;
  const s3 = !!FILES.trades.capture;
  const s2 = s3 || cap.btRuns.length > 0;
  const s1 = !!st.s1 || s2;
  $('gapObStep1').classList.toggle('done', s1);
  $('gapObStep2').classList.toggle('done', s2);
  $('gapObStep3').classList.toggle('done', s3);
}

/* The server was not reached (status 0) or answered with an error. "Your code is kept" is
   said only when this browser holds, and stored, one. */
const capTrouble = (r) => (r.status === 429 ? 'Too many requests. Try again in ' + (r.retryAfter || 60) + ' seconds.'
  : (r.status === 0 ? OFFLINE_TEXT : SERVER_ERROR_TEXT) + (cap.code && cap.stored ? CODE_KEPT_TEXT : ''));

/* What a refused request means for the block. A 404 for the read key says only that the
   server has no such inbox right now. That can be the server's own fault, so the code is
   kept; the user removes it with "Forget this code". */
function capFail(r) {
  if (r.status === 404) { cap.info = null; cap.showCode = false; cap.confirm = null; cap.btRuns = []; cap.btSelected = ''; cap.view = 'gone'; return; }
  cap.note = capTrouble(r);
}
/* One request at a time; the buttons are disabled while it runs. */
async function capDo(fn) {
  if (cap.busy) return;
  const body = $('gapCaptureBody');
  const from = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
  cap.busy = true; cap.note = '';
  capRender();
  try { await fn(); } finally {
    cap.busy = false;
    /* The block may have been closed while the request ran: then nothing is drawn. */
    if (!$('gapCapturePanel').hidden) capRender(from);
  }
}

async function capRefresh() {
  const r = await inboxInfo(capIds().readKey);
  if (r.ok) { cap.info = { count: r.count, createdAt: r.createdAt }; cap.view = 'active'; } else capFail(r);
}
async function capStart() {
  const r = await createInbox();
  const code = r.status === 201 && r.data ? makeCode(r.data.hookId, r.data.readKey) : '';
  if (parseCode(code)) { cap.code = code; cap.info = null; cap.btRuns = []; cap.btSelected = ''; capWrite(); cap.view = 'created'; return; }
  cap.note = r.status === 429 || r.status === 503 ? NOROOM_TEXT : capTrouble(r);
}
async function capConnect(text) {
  const ids = parseCode(text);
  if (!ids) { cap.note = 'That is not a PineCheck capture code.'; return; }
  const r = await inboxInfo(ids.readKey);
  if (r.ok) {
    cap.code = makeCode(ids.hookId, ids.readKey); cap.info = { count: r.count, createdAt: r.createdAt };
    cap.btRuns = []; cap.btSelected = '';
    capWrite();
    cap.view = 'active';
    cap.note = CONNECT_ADDRESS_NOTE + capNotStored();
    return;
  }
  cap.note = r.status === 404 ? GONE_TEXT : capTrouble(r);
}
/* Captured alerts enter the Alerts slot as the same CSV text a dropped log would be, with a
   note of when the server was not recording. Backtest chunks (pc:"bt1") are separated out
   so they never pollute live alerts. */
async function capLoadAlerts() {
  const gen = slotGen;
  const r = await listEvents(capIds().readKey);
  if (!r.ok) { capFail(r); return; }
  cap.info = { count: r.events.length, createdAt: r.createdAt };
  const { alertEvents, backtestEvents } = splitInboxEvents(r.events);
  const { runs } = assembleBacktestRuns(backtestEvents);
  cap.btRuns = runs;
  if (runs.length && !runs.some((x) => x.id === cap.btSelected)) cap.btSelected = (runs.find((x) => x.complete) || runs[0]).id;
  if (gen !== slotGen) { cap.note = 'The Alerts slot changed while the alerts were loading, so they were not loaded. Press Load captured alerts again.'; return; }
  if (!alertEvents.length) {
    cap.note = backtestEvents.length
      ? 'This inbox holds a Pine backtest export, but no live alerts yet. Press Load backtest from Pine to load the trades.'
      : NO_ALERTS_TEXT;
    return;
  }
  if (inSnapshot()) closeSnapshot(true);
  $('gapRouteNote').textContent = '';
  loadText('alerts', eventsToCsv(alertEvents, capLabel()), false, false, {
    since: Math.floor(r.createdAt / 1000),
    loadedAt: Math.floor(Date.now() / 1000),
    arrivalTimed: alertEvents.filter((e) => eventTime(e).by === 'arrival').length,
    gaps: captureGaps(r.outages, r.rejected, r.createdAt),
    moreRefusals: r.rejected.length >= 100,
  });
  cap.note = alertEvents.length + (alertEvents.length === 1 ? ' alert' : ' alerts') + ' loaded into the Alerts slot.'
    + (state.slots ? '' : (runs.some((x) => x.complete) ? ' Press Load backtest from Pine or add your List of trades to compare.' : ' Add your List of trades to compare.'));
}
/* Pine-exported backtest chunks enter the Trades slot as standard List-of-trades CSV text
   with UTC timestamps, so the existing parser and matcher handle them identically to a file. */
async function capLoadBacktest() {
  const gen = tradesSlotGen;
  const r = await listEvents(capIds().readKey);
  if (!r.ok) { capFail(r); return; }
  cap.info = { count: r.events.length, createdAt: r.createdAt };
  const { backtestEvents } = splitInboxEvents(r.events);
  const { runs } = assembleBacktestRuns(backtestEvents);
  cap.btRuns = runs;
  if (gen !== tradesSlotGen) { cap.note = 'The Trades slot changed while the backtest was loading, so it was not loaded. Press Load backtest from Pine again.'; return; }
  if (!runs.length) { cap.btSelected = ''; cap.note = NO_BACKTEST_TEXT; return; }
  const picked = runs.find((x) => x.id === cap.btSelected) || runs.find((x) => x.complete) || runs[0];
  cap.btSelected = picked.id;
  if (!picked.complete) { cap.note = incompleteRunText(picked); return; }
  if (picked.closedTrades.length === 0 && picked.openTrades.length === 0) {
    cap.note = 'Pine exported 0 closed trades for this lookback window. Increase Export last N days (or set it to 0 for all trades) and restart the alert.';
    return;
  }
  if (inSnapshot()) closeSnapshot(true);
  $('gapRouteNote').textContent = '';
  loadText('trades', runToTradesCsv(picked), false, false, {
    run: picked.run,
    receivedAt: picked.receivedAt,
    s: picked.s,
    sym: picked.sym,
    tf: picked.tf,
    fi: picked.fi,
    d: picked.d,
    closedCount: picked.closedTrades.length,
    openCount: picked.openTrades.length,
  });
  const closedTxt = picked.closedTrades.length + (picked.closedTrades.length === 1 ? ' closed trade' : ' closed trades');
  const openTxt = picked.openTrades.length ? ' and ' + picked.openTrades.length + (picked.openTrades.length === 1 ? ' open entry' : ' open entries') : '';
  cap.note = closedTxt + openTxt + ' loaded from Pine into the Trades slot.'
    + (state.alertsAll ? '' : ' Load captured alerts or drop an Alerts log to compare.');
}
async function capRotate() {
  const ids = capIds();
  const r = await rotateHook(ids.readKey);
  const code = r.ok && r.data ? makeCode(r.data.hookId, ids.readKey) : '';
  if (parseCode(code)) {
    /* The code holds the address, so it has changed too: it is shown, to be saved again. */
    cap.code = code; capWrite(); cap.showCode = true;
    cap.note = CODE_CHANGED_TEXT + capNotStored();
    return;
  }
  if (r.status === 404) { capFail(r); return; }
  /* No answer, or one that could not be read: the server may have changed the address anyway. */
  cap.note = r.status === 0 || r.ok ? ROTATE_UNSURE_TEXT : capTrouble(r);
}
async function capDelete() {
  const r = await removeInbox(capIds().readKey);
  /* Only a 204 is the server saying it deleted the inbox. */
  if (r.status !== 204) { capFail(r); return; }
  cap.code = null; cap.info = null; cap.showCode = false; cap.btRuns = []; cap.btSelected = '';
  capWrite();
  cap.view = 'consent';
  cap.note = "Deleted. PineCheck's server no longer holds this inbox or its alerts." + (FILES.alerts.capture || FILES.trades.capture ? ' Data already loaded in this tab stays here until you load something else.' : '');
}
function capForget() {
  cap.code = null; cap.info = null; cap.showCode = false; cap.confirm = null; cap.btRuns = []; cap.btSelected = '';
  capWrite();
  cap.view = 'consent';
  cap.note = 'The code was removed from this browser. Nothing was changed on the server.';
  capRender();
}
async function capCopy(text, what) {
  try { await navigator.clipboard.writeText(text); capSay(what + ' copied.'); } catch (e) { capSay('Copying was blocked. Select the text and copy it.'); }
}

function onCaptureClick(e) {
  const b = e.target.closest ? e.target.closest('button') : null;
  if (!b || b.disabled) return;
  const show = (view) => { cap.view = view; cap.note = ''; cap.confirm = null; capRender(); };
  switch (b.id) {
    case 'gapCapStart': capDo(capStart); break;
    case 'gapCapHave': show('paste'); break;
    case 'gapCapBack': show('consent'); break;
    case 'gapCapConnect': { const text = $('gapCapCode').value; capDo(() => capConnect(text)); break; }
    case 'gapCapSaved': cap.view = 'active'; capDo(capRefresh); break;
    case 'gapCapRetry': capDo(capRefresh); break;
    case 'gapCapForget': capForget(); break;
    case 'gapCapCopyCode': capCopy(cap.code, 'Code'); break;
    case 'gapCapCopyUrl': capCopy($('gapCapUrl').value, 'Address'); break;
    case 'gapCapCopyMsg': capCopy($('gapCapMsg').value, 'Message'); break;
    case 'gapCapCopyBt': capCopy($('gapCapBtCode').value, 'Pine snippet'); break;
    case 'gapCapLoad': capDo(capLoadAlerts); break;
    case 'gapCapLoadBt': capDo(capLoadBacktest); break;
    case 'gapCapRefresh': capDo(capRefresh); break;
    case 'gapCapRotate': cap.confirm = 'rotate'; cap.note = ''; capRender('gapCapYes'); break;
    case 'gapCapDelete': cap.confirm = 'delete'; cap.note = ''; capRender('gapCapYes'); break;
    case 'gapCapNo': { const back = cap.confirm === 'rotate' ? 'gapCapRotate' : 'gapCapDelete'; cap.confirm = null; capRender(back); break; }
    case 'gapCapYes': { const what = cap.confirm; cap.confirm = null; capDo(what === 'rotate' ? capRotate : capDelete); break; }
    case 'gapCapShow': cap.showCode = !cap.showCode; capRender('gapCapShow'); break;
    default: break;
  }
}

function initCapture() {
  if (!captureBase() || !$('gapCapture')) return;
  $('gapCapture').hidden = false;
  const openBtn = $('gapCaptureOpen');
  const panel = $('gapCapturePanel');
  openBtn.addEventListener('click', () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    openBtn.setAttribute('aria-expanded', String(opening));
    if (!opening) {
      /* Closed: neither the address nor the code stays in the page. */
      cap.showCode = false; cap.confirm = null; cap.note = '';
      $('gapCaptureBody').innerHTML = '';
      $('gapCapNote').textContent = '';
      return;
    }
    /* Storage is read, and the server asked, only from here on. */
    if (!cap.read) { cap.read = true; capRead(); cap.view = cap.code ? 'active' : 'consent'; }
    capRender();
    if (cap.code && cap.view !== 'created' && !cap.info) capDo(capRefresh);
  });
  panel.addEventListener('click', onCaptureClick);
  /* Typing a name or lookback updates the templates in place; a re-render would take the focus away. */
  panel.addEventListener('input', (e) => {
    if (e.target.id === 'gapCapName') {
      cap.label = e.target.value.slice(0, 100);
      capWrite();
      if ($('gapCapMsg')) $('gapCapMsg').value = hookTemplate(capLabel());
      if ($('gapCapBtCode')) $('gapCapBtCode').value = capBtSnippet();
    } else if (e.target.id === 'gapCapBtDays') {
      const n = Math.floor(Number(e.target.value));
      cap.btDays = Number.isFinite(n) && n >= 0 ? Math.min(n, 3650) : DEFAULT_LOOKBACK_DAYS;
      capWrite();
      if ($('gapCapBtCode')) $('gapCapBtCode').value = capBtSnippet();
    }
  });
  panel.addEventListener('change', (e) => {
    if (e.target.id === 'gapCapBtRun') cap.btSelected = e.target.value;
  });
  panel.addEventListener('toggle', (e) => {
    if (e.target.id === 'gapCapBtDetails') cap.btOpen = e.target.open;
  }, true);
}

function init() {
  if (!$('panel-reality')) return;
  initCapture();
  renderOnboard();

  /* The checklist CTA opens the capture block with the Pine snippet section unfolded. */
  if ($('gapOnboardGo')) $('gapOnboardGo').addEventListener('click', () => {
    cap.btOpen = true;
    if ($('gapCapturePanel').hidden) $('gapCaptureOpen').click();
    else capRender();
    $('gapCapture').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  if ($('gapOnboardX')) $('gapOnboardX').addEventListener('click', () => {
    const st = onboardState();
    st.x = true;
    onboardWrite(st);
    renderOnboard();
  });

  $('gapBarSel').innerHTML = '<option value="">Choose…</option>'
    + TIMEFRAMES.map((s) => '<option value="' + s + '">' + fmtBar(s) + '</option>').join('');
  let offsets = '<option value="">Choose…</option>';
  for (let off = -43200; off <= 50400; off += 1800) offsets += '<option value="' + off + '">' + fmtOffset(off) + '</option>';
  $('gapOffsetSel').innerHTML = offsets;

  wireDrop('alerts');
  wireDrop('trades');

  /* Files can be dropped anywhere on the panel; where they land only matters for a file
     whose headers are not recognised. */
  const panel = $('panel-reality');
  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const dragDone = () => {
    panel.classList.remove('is-dragging');
    for (const k of Object.keys(FILES)) $(FILES[k].ids.drop).classList.remove('is-over');
  };
  $('panel-reality').addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    panel.classList.add('is-dragging');
  });
  $('panel-reality').addEventListener('dragleave', (e) => { if (!panel.contains(e.relatedTarget)) dragDone(); });
  $('panel-reality').addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const zone = e.target.closest ? e.target.closest('.gap-drop') : null;
    dragDone();
    takeFiles([...e.dataTransfer.files], zone ? Object.keys(FILES).find((k) => FILES[k].ids.drop === zone.id) : null);
  });

  $('gapAlertPicker').addEventListener('change', (e) => {
    const idx = e.target.getAttribute('data-idx');
    if (idx === null) return;
    const name = state.names[Number(idx)].name;
    if (e.target.checked) state.selectedNames.add(name); else state.selectedNames.delete(name);
    /* A mapping was confirmed for the messages that were selected; other alerts may use other keys. */
    state.direction = null;
    autoOffset();
    inputsChanged();
  });
  $('gapBarSel').addEventListener('change', (e) => {
    state.barSec = e.target.value === '' ? null : Number(e.target.value);
    autoOffset();
    inputsChanged();
  });
  $('gapOffsetSel').addEventListener('change', (e) => {
    state.offsetSec = e.target.value === '' ? null : Number(e.target.value);
    state.offsetManual = e.target.value !== '';
    $('gapOffsetNote').textContent = '';
    $('gapOffsetNote').className = 'gap-note';
    inputsChanged();
  });
  $('gapEntriesOnly').addEventListener('change', (e) => { state.entriesOnly = e.target.checked; inputsChanged(); });
  $('gapCompareBtn').addEventListener('click', compare);
  $('gapSampleBtn').addEventListener('click', loadSamples);
  $('gapOut').addEventListener('click', onOutClick);

  if ($('libReports')) {
    $('libReports').addEventListener('click', onLibReportsClick);
    if ($('refreshLibBtn')) $('refreshLibBtn').addEventListener('click', renderSavedReports);
    renderSavedReports();
  }

  /* The sample report is the first thing a new visitor sees, and what a #sample link opens. */
  window.gapLoadSamples = loadSamples;
  const wantsSample = () => location.hash === '#sample';
  /* A #snap= link opens a read-only snapshot: never the sample, and pc.seenSample is left alone. */
  const wantsSnap = () => location.hash.startsWith('#snap=');
  $('gapSnap').addEventListener('click', onSnapClick);
  window.addEventListener('hashchange', () => {
    if (wantsSnap()) { openSnapshotFromHash(); return; }
    if (inSnapshot()) closeSnapshot(false);
    if (!wantsSample()) return;
    loadSamples();
    window.activateTab('reality');
  });
  if (wantsSnap()) openSnapshotFromHash();
  else {
    const first = firstVisit();
    if (wantsSample() || first) loadSamples();
  }
}

init();
