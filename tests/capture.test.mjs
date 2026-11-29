// Stage 8, Part B: site/gap/capture.js. Pure helpers that turn captured webhook deliveries
// into the Alerts-log CSV text the Reality tab already reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsToCsv, eventTime, hookTemplate, hookUrl, captureGaps, markUnrecorded, makeCode, parseCode,
  gapNotes, captureLimitLine, arrivalNote, CAPTURE_DELAY_DEF, CONSENT_TEXT,
  CAPTURE_BETA_LINE, CAPTURE_STEPS, CAPTURE_STEPS_NOTE, SAVE_CODE_TEXT, NAME_HINT, GONE_TEXT, CODE_CHANGED_TEXT, ROTATE_UNSURE_TEXT,
  CONNECT_ADDRESS_NOTE, STORAGE_FAILED_TEXT, EMPTY_INBOX_NOTE, NO_ALERTS_TEXT, REFUSAL_LIST_FULL_NOTE, CAPTURE_GHOST_NOTE, CAPTURE_NON_CODE_CAUSE,
  GHOST_WORDS, inboxLine, isSaneMs } from '../site/gap/capture.js';
import { parseReport, serializeReport } from '../site/gap/store.js';
import { liveWindow } from '../site/gap/limits.js';
import { summaryText } from '../site/gap/report.js';
import { CONFIG } from '../server/config.mjs';
import { parseCsv } from '../site/gap/csv.js';
import { parseTrades } from '../site/gap/parse-trades.js';
import { parseAlerts } from '../site/gap/parse-alerts.js';
import { matchSlots } from '../site/gap/match.js';
import { buildReport } from '../site/gap/report.js';
import { suggestDirection, alertAction } from '../site/gap/payload.js';
import { SAMPLE_TRADES_CSV, SAMPLE_ALERTS_CSV } from '../site/gap/samples.js';
import { readFileSync } from 'node:fs';

const T = Date.UTC(2026, 10, 1, 12, 0, 5);
const ev = (seq, body, t = T, ct = 'application/json') => ({ seq, t, ct, body });
const back = (events, label = 'My inbox') => parseAlerts(parseCsv(eventsToCsv(events, label)));

test('eventsToCsv: the header and one quoted row per event, readable by the alerts parser', () => {
  const csv = eventsToCsv([ev(1, '{"name":"Trend Rider","ticker":"BTCUSDT","action":"buy","timenow":"2026-11-01T12:00:02Z"}')], 'My inbox');
  assert.equal(csv.split('\n')[0], 'Time,Name,Ticker,Description');
  assert.equal(csv.split('\n')[1], '"2026-11-01T12:00:02Z","Trend Rider","BTCUSDT","{""name"":""Trend Rider"",""ticker"":""BTCUSDT"",""action"":""buy"",""timenow"":""2026-11-01T12:00:02Z""}"');
  const r = back([ev(1, '{"name":"Trend Rider","ticker":"BTCUSDT","action":"buy","timenow":"2026-11-01T12:00:02Z"}')]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.alerts.map((a) => [a.t, a.name, a.ticker]), [[Date.UTC(2026, 10, 1, 12, 0, 2) / 1000, 'Trend Rider', 'BTCUSDT']]);
});

test('eventTime: the fire time when the message carries one near the arrival, else the arrival', () => {
  assert.deepEqual(eventTime(ev(1, '{"timenow":"2026-11-01T12:00:02Z"}')), { sec: Date.UTC(2026, 10, 1, 12, 0, 2) / 1000, by: 'fire' });
  assert.deepEqual(eventTime(ev(1, '{"timenow":"2026-10-30T12:00:02Z"}')), { sec: Math.floor(T / 1000), by: 'arrival' }, 'more than a day away from the arrival');
  assert.deepEqual(eventTime(ev(1, '{"timenow":"{{timenow}}"}')), { sec: Math.floor(T / 1000), by: 'arrival' }, 'a placeholder TradingView did not fill');
  assert.deepEqual(eventTime(ev(1, '{"timenow":1793534402000}')), { sec: Math.floor(T / 1000), by: 'arrival' }, 'not a string');
  assert.deepEqual(eventTime(ev(1, 'plain text 2026-11-01T12:00:02Z', T, 'text/plain')), { sec: Math.floor(T / 1000), by: 'arrival' });
  assert.deepEqual(eventTime(ev(1, '[1,2]')), { sec: Math.floor(T / 1000), by: 'arrival' });
});

test('eventsToCsv: name and ticker fall back; the label never lands in the Ticker column', () => {
  const r = back([
    ev(1, 'Order buy filled', T, 'text/plain'),
    ev(2, '{"name":"","ticker":5,"action":"sell"}', T + 1000),
    ev(3, '{"name":"' + 'n'.repeat(101) + '"}', T + 2000),
    ev(4, '{"name":"  Spaced  ","ticker":"ETHUSDT"}', T + 3000),
  ], 'My inbox');
  assert.deepEqual(r.alerts.map((a) => [a.name, a.ticker]), [['My inbox', ''], ['My inbox', ''], ['My inbox', ''], ['Spaced', 'ETHUSDT']]);
  assert.deepEqual(r.alerts.map((a) => a.t), [0, 1, 2, 3].map((i) => Math.floor(T / 1000) + i));
});

test('eventsToCsv: commas, quotes, line breaks and markup survive the round trip as text', () => {
  const bodies = ['say "hi, there" ok', 'line one\r\nline two\nline three', '<img src=x onerror=alert(1)>', '{"name":"A, \\"B\\"\\nC","ticker":"X,Y"}', 'ends with a quote"', '=SUM(A1:A9)', ''];
  const r = back(bodies.map((b, i) => ev(i + 1, b, T + i * 1000, 'text/plain')));
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 0);
  const got = r.alerts.map((a) => a.message);
  assert.deepEqual([got[0], got[2], got[3], got[4], got[5], got[6]], [bodies[0], bodies[2], bodies[3], bodies[4], bodies[5], '']);
  assert.match(got[1], /^line one\r?\nline two\nline three$/, 'line breaks stay inside the one field');
  assert.equal(r.alerts.length, bodies.length, 'no message split a row or was dropped');
  assert.equal(r.alerts[3].name, 'A, "B"\nC');
  assert.equal(r.alerts[3].ticker, 'X,Y');
});

test('eventsToCsv: nothing to show is still a readable file', () => {
  const r = parseAlerts(parseCsv(eventsToCsv([], 'x')));
  assert.equal(r.ok, true);
  assert.deepEqual(r.alerts, []);
});

/* B12: the sample's twelve Trend Rider alerts, delivered as webhooks, give the sample report. */
test('B12 the sample alerts as captured events give the sample report', () => {
  const sample = parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts.filter((a) => a.name === 'Trend Rider');
  assert.equal(sample.length, 12);
  const iso = (sec) => new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
  const events = sample.map((a, i) => ev(i + 1, JSON.stringify({ name: a.name, ticker: a.ticker, ...JSON.parse(a.message), timenow: iso(a.t) }), a.t * 1000 + 800));
  const captured = back(events, 'unused label').alerts;
  assert.deepEqual(captured.map((a) => [a.t, a.name, a.ticker]), sample.map((a) => [a.t, a.name, a.ticker]));

  const { slots, trades } = parseTrades(parseCsv(SAMPLE_TRADES_CSV));
  const o = { offsetSec: 10800, tolSec: 3600, windowStart: captured[0].t, windowEnd: captured.at(-1).t, entriesOnly: false };
  const report = buildReport(slots, trades, captured, matchSlots(slots, captured, o), 10800);
  assert.equal(report.verdict, 'severe');
  assert.deepEqual([report.matched, report.ghost, report.phantom, report.duplicates], [10, 2, 1, 1]);
  assert.equal((report.matchRate * 100).toFixed(1), '76.9');
});

test('hookTemplate: valid JSON whatever TradingView fills in, and the audit can read its direction', () => {
  const t = hookTemplate('Trend "Rider", v2');
  assert.ok(!t.includes('\n'), 'one line');
  for (const p of ['{{ticker}}', '{{strategy.order.action}}', '{{strategy.order.id}}', '{{strategy.order.price}}', '{{strategy.order.contracts}}', '{{strategy.market_position}}', '{{time}}', '{{timenow}}']) {
    assert.ok(t.includes('"' + p + '"'), p + ' sits inside quotes');
  }
  const fill = (action) => t.replace('{{ticker}}', 'BTCUSDT').replace('{{strategy.order.action}}', action).replace('{{strategy.order.id}}', 'Long').replace('{{strategy.order.price}}', '67123.5')
    .replace('{{strategy.order.contracts}}', '0.25').replace('{{strategy.market_position}}', 'long').replace('{{time}}', '2026-11-01T12:00:00Z').replace('{{timenow}}', '2026-11-01T12:00:02Z');
  const msg = JSON.parse(fill('buy'));
  assert.equal(msg.name, 'Trend "Rider", v2');
  assert.equal(msg.timenow, '2026-11-01T12:00:02Z');
  const alerts = back([ev(1, fill('buy')), ev(2, fill('sell'), T + 1000)]).alerts;
  assert.deepEqual(alerts.map((a) => a.name), ['Trend "Rider", v2', 'Trend "Rider", v2']);
  const direction = suggestDirection(alerts);
  assert.equal(direction.key, 'action');
  assert.deepEqual(alerts.map((a) => alertAction(a.message, direction)), ['buy', 'sell']);
});

test('hookUrl, makeCode and parseCode', () => {
  const hookId = 'a'.repeat(32), readKey = 'b'.repeat(32);
  assert.equal(hookUrl('https://capture.example/', hookId), 'https://capture.example/hook/' + hookId);
  assert.equal(hookUrl('https://capture.example', hookId), 'https://capture.example/hook/' + hookId);
  const code = makeCode(hookId, readKey);
  assert.equal(code, 'pc1.' + hookId + '.' + readKey);
  assert.deepEqual(parseCode('  ' + code + '\n'), { hookId, readKey });
  for (const bad of ['', 'pc1.' + hookId, 'pc2.' + hookId + '.' + readKey, 'pc1.' + hookId.toUpperCase() + '.' + readKey, code + '.x', 'https://x/#' + code, null, undefined]) assert.equal(parseCode(bad), null);
});

test('captureGaps: outages after the inbox was opened, and refusal windows, oldest first', () => {
  assert.deepEqual(captureGaps([], [], 1000), []);
  assert.deepEqual(captureGaps(undefined, undefined, 1000), []);
  const gaps = captureGaps(
    [{ from: 500_000, to: 900_000 }, { from: 2_000_000, to: 2_600_000 }, { from: 100, to: 400 }],
    [{ reason: 'cap', from: 5_000_000, to: 6_000_000, n: 7 }, { reason: 'rate', from: 1_000_000, to: 1_000_000, n: 2 }, { reason: 'size', from: 7_000_000, to: 7_000_500, n: 1 },
      { reason: 'io', from: 8_000_000, to: 8_000_000, n: 3 }, { reason: 'made-up', from: 1, to: 2, n: 1 }, null],
    600_000,
  );
  assert.deepEqual(gaps, [
    { from: 600, to: 900, reason: 'down', n: 0 },
    { from: 1000, to: 1000, reason: 'rate', n: 2 },
    { from: 2000, to: 2600, reason: 'down', n: 0 },
    { from: 5000, to: 6000, reason: 'full', n: 7 },
    { from: 7000, to: 7001, reason: 'size', n: 1 },
    { from: 8000, to: 8000, reason: 'error', n: 3 },
  ], 'in seconds, like every other time in the Reality tab; an outage is cut to the life of the inbox');
});

test('the notes for captured data say what happened, with the server\'s own numbers', () => {
  const fmt = (s) => 'T' + s;
  const down = { from: 600, to: 900, reason: 'down', n: 0 };
  assert.deepEqual(gapNotes([down], [2], fmt), ["PineCheck's server was down or not answering from T600 to T900 UTC. 2 backtest signals with no alert, within one bar of that time, are left out and not counted as never fired."]);
  assert.deepEqual(gapNotes([down], [1], fmt), ["PineCheck's server was down or not answering from T600 to T900 UTC. 1 backtest signal with no alert, within one bar of that time, is left out and not counted as never fired."]);
  assert.deepEqual(gapNotes([down], [0], fmt), ["PineCheck's server was down or not answering from T600 to T900 UTC. No further backtest signal is left out because of it."]);
  assert.deepEqual(gapNotes([{ from: 5000, to: 6000, reason: 'full', n: 7 }], [1], fmt),
    ['PineCheck turned away 7 deliveries from T5000 to T6000 UTC: the inbox was full. 1 backtest signal with no alert, within one bar of that time, is left out and not counted as never fired.']);
  assert.deepEqual(gapNotes([{ from: 1000, to: 1000, reason: 'rate', n: 1 }], [0], fmt),
    ['PineCheck turned away 1 delivery at T1000 UTC: more than ' + CONFIG.alertsPerMinute + ' arrived in a minute. No further backtest signal is left out because of it.']);
  assert.ok(gapNotes([{ from: 1, to: 2, reason: 'size', n: 2 }], [0], fmt)[0].includes(': over the ' + CONFIG.maxBodyBytes / 1024 + ' KB limit for one message.'));
  assert.ok(gapNotes([{ from: 1, to: 2, reason: 'error', n: 2 }], [0], fmt)[0].includes(': the server could not store what arrived.'));
  const many = Array.from({ length: 8 }, (_, i) => ({ from: i * 100, to: i * 100 + 5, reason: 'down', n: 0 }));
  const notes = gapNotes(many, many.map(() => 0), fmt);
  assert.equal(notes.length, 6);
  assert.equal(notes[5], 'And 3 more times with no record.');
  assert.deepEqual(gapNotes([], [], fmt), []);

  assert.equal(captureLimitLine(100, fmt), 'Captured by PineCheck since T100 UTC. Kept for up to ' + CONFIG.retentionDays + ' days, up to ' + CONFIG.maxEvents.toLocaleString('en-US') + ' alerts.');
  assert.equal(captureLimitLine(100, fmt), 'Captured by PineCheck since T100 UTC. Kept for up to 90 days, up to 5,000 alerts.');
  assert.equal(arrivalNote(0), '');
  assert.equal(arrivalNote(1), "1 captured alert carries no fire time, so its time is the moment PineCheck's server received it.");
  assert.equal(arrivalNote(3), "3 captured alerts carry no fire time, so their time is the moment PineCheck's server received them.");
  assert.ok(CAPTURE_DELAY_DEF.startsWith("Delay runs from each matched signal's time in the List of trades to the fire time"));
  assert.ok(!/Alerts log|neither file/.test(CAPTURE_DELAY_DEF), 'no sentence about a file that was not used');
  /* The consent text quotes the same numbers. */
  assert.ok(CONSENT_TEXT.includes('for up to ' + CONFIG.retentionDays + ' days and up to ' + CONFIG.maxEvents.toLocaleString('en-US') + ' alerts'));
  assert.ok(CONSENT_TEXT.includes('Your files and scripts are still never uploaded.'));
  assert.ok(CONSENT_TEXT.includes('Do not send a message that contains a password, a token or a bot secret.'));
  assert.ok(CONSENT_TEXT.includes('it has nothing from before you set it up'));
  assert.ok(CONSENT_TEXT.includes('Capture starts with the first alert that arrives') && !CONSENT_TEXT.includes('Capture starts now'), 'nothing is captured at the moment of consent');
  assert.ok(CONSENT_TEXT.includes('does not save your address or your browser to disk') && CONSENT_TEXT.includes('held in memory'), 'the address is in memory for the limit on new inboxes');
  assert.ok(CONSENT_TEXT.includes(EMPTY_INBOX_NOTE));
  assert.ok(!/TradingView (is|are) (a )?partner|official/i.test(CONSENT_TEXT));
});

test('a saved report keeps how its alerts were captured, and a damaged record is refused', () => {
  const entry = (capture) => ({ name: 'n', savedAt: '2026-11-26T10:00:00.000Z', verdict: 'severe', matchRate: 0.5, sample: false,
    inputs: { tradesText: 't', alertsText: 'a', tradesOverrides: {}, alertsOverrides: {}, selectedNames: ['x'], barSec: 3600, offsetSec: 0, offsetManual: false, entriesOnly: false, direction: null, ...(capture === undefined ? {} : { capture }) } });
  const good = { since: 1000, loadedAt: 2000, arrivalTimed: 1, gaps: [{ from: 1, to: 2, reason: 'down', n: 0 }] };
  assert.deepEqual(parseReport(JSON.stringify(entry(good))).inputs.capture, good);
  assert.ok(parseReport(JSON.stringify(entry(undefined))), 'a report saved before stage 8 still opens');
  assert.ok(parseReport(JSON.stringify(entry(null))));
  for (const bad of [{}, 'yes', { ...good, since: 'x' }, { ...good, gaps: 'none' }, { ...good, gaps: [{ from: 1, to: 2, reason: 5, n: 0 }] }, { ...good, arrivalTimed: -1 }, { ...good, gaps: Array.from({ length: 501 }, () => good.gaps[0]) }]) {
    assert.equal(parseReport(JSON.stringify(entry(bad))), null, JSON.stringify(bad).slice(0, 60));
  }
  /* What could not be read back is not written, so "Saved" is never said for a report that will not reappear. */
  assert.deepEqual(serializeReport(entry({ ...good, gaps: Array.from({ length: 501 }, () => good.gaps[0]) })), { ok: false, reason: 'invalid' });
  assert.equal(serializeReport(entry(good)).ok, true);
});

test('markUnrecorded: a ghost inside a gap is not called a ghost; everything else is untouched', () => {
  const slots = [10_000, 13_600, 17_200, 20_800].map((utc) => ({ t: utc + 10800 }));
  const status = ['ghost', 'matched', 'ghost', 'ghost'];
  const gaps = [{ from: 13_000, to: 13_700, reason: 'down', n: 0 }, { from: 17_250, to: 17_260, reason: 'full', n: 4 }];
  assert.deepEqual(markUnrecorded(slots, status, gaps, 10800, 60), { status: ['ghost', 'matched', 'outside', 'ghost'], left: [0, 1], total: 1 },
    'the matched signal beside the first gap stays matched');
  assert.deepEqual(status, ['ghost', 'matched', 'ghost', 'ghost'], 'the list it was given is not changed');
  assert.deepEqual(markUnrecorded(slots, status, gaps, 10800, 3600), { status: ['outside', 'matched', 'outside', 'outside'], left: [2, 1], total: 3 },
    'the window around a signal is the matcher\'s own tolerance; a signal is counted under the first gap it meets');
  assert.deepEqual(markUnrecorded(slots, status, [], 10800, 60), { status, left: [], total: 0 });
  assert.deepEqual(markUnrecorded(slots, ['outside', 'dropped', 'matched', 'matched'], gaps, 10800, 3600).total, 0, 'only a ghost is looked at');
});

/* B14: a gap that covers one of the sample's two ghost signals. */
test('B14 a signal that falls in a time with no record is left out, not counted as never fired', () => {
  const alerts = parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts.filter((a) => a.name === 'Trend Rider');
  const { slots, trades } = parseTrades(parseCsv(SAMPLE_TRADES_CSV));
  const o = { offsetSec: 10800, tolSec: 3600, windowStart: alerts[0].t, windowEnd: alerts.at(-1).t, entriesOnly: false };
  const match = matchSlots(slots, alerts, o);
  const ghostAt = match.status.indexOf('ghost');
  const utc = slots[ghostAt].t - 10800;
  const marked = markUnrecorded(slots, match.status, [{ from: utc - 5, to: utc + 20, reason: 'down', n: 0 }], 10800, 60);
  assert.equal(marked.total, 1);
  const report = buildReport(slots, trades, alerts, { ...match, status: marked.status }, 10800);
  assert.deepEqual([report.matched, report.ghost, report.outsideWindow], [10, 1, 1]);
});

test('copy of the block: each state says only what is known', () => {
  const fmt = (x) => 'T' + x;
  assert.equal(CAPTURE_BETA_LINE, "Beta. Built to TradingView's published webhook format and not yet tested against a live TradingView alert.");
  assert.equal(CAPTURE_STEPS.length, 3);
  assert.ok(CAPTURE_STEPS_NOTE.includes('Webhook status column'));
  assert.ok(SAVE_CODE_TEXT.includes('the only way back'));
  assert.ok(NAME_HINT.includes('its own name') && NAME_HINT.includes('compared as one'));
  /* A 404 can be the server's own fault (a folder it skipped, a volume not mounted). */
  assert.ok(GONE_TEXT.startsWith("PineCheck's server has no inbox for this code right now."));
  assert.ok(!/no longer exists|It was deleted/.test(GONE_TEXT));
  assert.ok(GONE_TEXT.includes('keep the code'));
  assert.ok(CODE_CHANGED_TEXT.includes('The old one no longer works') && CODE_CHANGED_TEXT.includes('Your code changed with the address'));
  assert.ok(ROTATE_UNSURE_TEXT.includes('may have changed'));
  assert.ok(CONNECT_ADDRESS_NOTE.includes('the address saved in your code'));
  assert.ok(STORAGE_FAILED_TEXT.includes('could not store your code'));
  assert.equal(EMPTY_INBOX_NOTE, 'An inbox that has received no alert is deleted after ' + CONFIG.emptyInboxDays + ' days in which it was not opened or read.');
  assert.equal(inboxLine(1, 100, fmt), '1 alert held. Inbox opened T100 UTC.');
  assert.equal(inboxLine(14, 100, fmt), '14 alerts held. Inbox opened T100 UTC.');
  assert.ok(NO_ALERTS_TEXT.startsWith('This inbox holds no alerts.'));
  assert.ok(REFUSAL_LIST_FULL_NOTE.includes(String(CONFIG.maxRejectWindows)));
  /* "Never fired" would claim more than PineCheck knows about a captured alert. */
  assert.equal(GHOST_WORDS.file.verdict, 'never fired');
  assert.ok(!/never fired/.test(JSON.stringify(GHOST_WORDS.capture)));
  assert.deepEqual(Object.keys(GHOST_WORDS.capture), Object.keys(GHOST_WORDS.file));
  assert.ok(CAPTURE_GHOST_NOTE.includes('Webhook status column') && CAPTURE_GHOST_NOTE.includes('still not arrive'));
  assert.ok(CAPTURE_NON_CODE_CAUSE.includes('did not reach PineCheck'));
  assert.deepEqual([isSaneMs(Date.now()), isSaneMs(0), isSaneMs(9e15), isSaneMs(-1), isSaneMs(NaN), isSaneMs('5')], [true, true, false, false, false, false]);
});

test('B13 captured alerts are not cut at 100 triggers', () => {
  const mk = (name, n, t0) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * 60, name, ticker: 'X', message: '' }));
  const all = [...mk('Other', 5, 0), ...mk('Trend Rider', 150, 1000)];
  const sel = all.filter((a) => a.name === 'Trend Rider');
  assert.equal(liveWindow(sel, all).capped.length, 1, 'a file with 150 triggers of one alert is taken as cut by TradingView');
  const w = liveWindow(sel, all, Infinity);
  assert.deepEqual([w.capped, w.alertsBeforeWindow, w.compared.length, w.windowStart], [[], 0, 150, 1000]);
});

test('the copied summary of a captured report does not name a fire time it does not have', () => {
  const alerts = parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts.filter((a) => a.name === 'Trend Rider');
  const { slots, trades } = parseTrades(parseCsv(SAMPLE_TRADES_CSV));
  const o = { offsetSec: 10800, tolSec: 3600, windowStart: alerts[0].t, windowEnd: alerts.at(-1).t, entriesOnly: false };
  const report = buildReport(slots, trades, alerts, matchSlots(slots, alerts, o), 10800);
  const meta = { alertNames: ['Trend Rider'], barSec: 3600, offsetSec: 10800, windowStart: o.windowStart, windowEnd: o.windowEnd };
  assert.ok(summaryText(report, meta).includes('Delay to TradingView fire time: median'));
  const fired = summaryText(report, { ...meta, capture: { arrivalTimed: 0 } });
  assert.ok(fired.includes('Delay to TradingView fire time: median') && fired.includes("Alerts: captured by PineCheck's server"));
  const arrived = summaryText(report, { ...meta, capture: { arrivalTimed: 2 } });
  assert.ok(arrived.includes("Delay to the alert's time: median") && !arrived.includes('TradingView fire time'));
  assert.ok(!summaryText(report, meta).includes('captured by PineCheck'));
});

/* The pages quote the server's limits as plain text. Each number below is built from
   server/config.mjs, so a changed limit fails here until the pages say the new one. */
const pageText = (f) => readFileSync(new URL('../site/' + f, import.meta.url), 'utf8')
  .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const thousands = (x) => x.toLocaleString('en-US');
const CAPTURE_SENTENCE = "Live capture is optional. If you turn it on, TradingView sends your alerts to PineCheck's server at Railway. PineCheck keeps up to "
  + thousands(CONFIG.maxEvents) + ' of them per inbox for up to ' + CONFIG.retentionDays + ' days, or until you delete them.';

test('every page that mentions live capture gives its limits as the server has them', () => {
  for (const f of ['index.html', 'home.html', 'pricing.html', 'docs.html', 'login.html']) {
    assert.ok(pageText(f).includes(CAPTURE_SENTENCE), f + ' does not carry the live capture sentence with the server limits');
  }
});

test('every number in the docs text about live capture is the server limit it names', () => {
  const docs = pageText('docs.html');
  const phrases = [
    'deleted after ' + CONFIG.emptyInboxDays + ' days in which it was not opened or read',
    'no alert and no read for ' + CONFIG.idleInboxDays + ' days',
    CONFIG.retentionDays + ' days, ' + thousands(CONFIG.maxEvents) + ' alerts and ' + CONFIG.maxInboxBytes / 1e6 + ' MB per inbox, '
      + CONFIG.maxBodyBytes / 1024 + ' KB per message, ' + CONFIG.alertsPerMinute + ' alerts a minute',
    'a stop longer than ' + CONFIG.outageMs / 1000 + ' seconds',
    'the last ' + CONFIG.maxRejectWindows + ' times it turned deliveries away',
    'keeps your alerts for up to ' + CONFIG.retentionDays + ' days',
  ];
  for (const p of phrases) assert.ok(docs.includes(p), 'docs.html does not say: ' + p);
});
