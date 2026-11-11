/**
 * Reality Gap unit tests (zero-dependency, Node >= 18).
 * Run:  node --test tests/gap.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, resolveColumns, parseTime, parseNumber } from '../site/gap/csv.js';
import { parseTrades } from '../site/gap/parse-trades.js';
import { parseAlerts, alertNames } from '../site/gap/parse-alerts.js';

const fx = (n) => readFileSync(new URL('./fixtures/gap/' + n, import.meta.url), 'utf8');

/* ---------- csv.js ---------- */

test('parseCsv: BOM, semicolon delimiter, CRLF, empty lines', () => {
  const r = parseCsv('﻿Time;Name\r\n2026-10-05 07:00:02;A\r\n\r\n2026-10-05 08:00:00;B\r\n');
  assert.deepEqual(r.headers, ['Time', 'Name']);
  assert.deepEqual(r.rows, [['2026-10-05 07:00:02', 'A'], ['2026-10-05 08:00:00', 'B']]);
});

test('parseCsv: quoted field with JSON, commas and a newline', () => {
  const r = parseCsv('Name,Description\n"Trend Rider","{""action"":""buy"",\n""qty"":1}"\n');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0][1], '{"action":"buy",\n"qty":1}');
});

test('parseCsv: empty text', () => {
  assert.deepEqual(parseCsv(''), { headers: [], rows: [] });
});

test('resolveColumns: alias with currency suffix, missing field, override', () => {
  const aliases = { price: ['price'], time: ['date/time'], pnl: ['net p&l'] };
  const a = resolveColumns(['Trade #', 'Price USDT', 'Date/Time'], aliases, ['price', 'time', 'pnl']);
  assert.deepEqual(a.map, { price: 1, time: 2 });
  assert.deepEqual(a.missing, ['pnl']);
  const b = resolveColumns(['x', 'y'], aliases, ['price'], { price: 1 });
  assert.deepEqual(b, { map: { price: 1 }, missing: [] });
});

test('parseTime: accepted and rejected formats', () => {
  assert.equal(parseTime('2026-10-05 07:00'), 1791183600);
  assert.equal(parseTime('2026-10-05 07:00:02'), 1791183602);
  assert.equal(parseTime('2026-10-05T10:00:00+03:00'), 1791183600);
  assert.equal(parseTime('2026-10-05T07:00:00Z'), 1791183600);
  assert.ok(Number.isNaN(parseTime('Oct 05, 2026, 10:00')));
  assert.ok(Number.isNaN(parseTime('')));
});

test('parseNumber: currency, thousands, unicode minus', () => {
  assert.equal(parseNumber('−1,234.50 USDT'), -1234.5);
  assert.equal(parseNumber('120'), 120);
  assert.ok(Number.isNaN(parseNumber('')));
});

/* ---------- parse-trades.js / parse-alerts.js ---------- */

test('parseTrades: sample file', () => {
  const r = parseTrades(parseCsv(fx('trades-sample.csv')));
  assert.equal(r.ok, true);
  assert.equal(r.slots.length, 12);
  assert.equal(r.trades.length, 6);
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.slots[0], { t: parseTime('2026-10-05 10:00'), rows: 1, kinds: ['entry'], tradeNos: [1] });
  assert.deepEqual(r.trades[2], { no: 3, entrySlot: 4, exitSlot: 5, pnl: 200 });
});

test('parseTrades: reversal rows share one slot; open trade has no exit', () => {
  const r = parseTrades(parseCsv(
    'Trade #,Type,Date/Time,Net P&L\n1,Entry long,2026-10-05 10:00,\n1,Exit long,2026-10-05 12:00,50\n2,Entry short,2026-10-05 12:00,\n'));
  assert.equal(r.slots.length, 2);
  assert.deepEqual(r.slots[1].kinds, ['exit', 'entry']);
  assert.equal(r.slots[1].rows, 2);
  assert.deepEqual(r.trades[1], { no: 2, entrySlot: 1, exitSlot: null, pnl: null });
});

test('parseTrades: bad date and unknown type are skipped and counted; P&L formats', () => {
  const r = parseTrades(parseCsv(
    'Trade #,Type,Date/Time,Profit\n1,Entry long,"Oct 05, 2026, 10:00",\n1,Exit long,2026-10-05 12:00,"−1,234.50 USDT"\n2,Margin call,2026-10-05 13:00,\n'));
  assert.equal(r.skipped, 2);
  assert.equal(r.trades[0].pnl, -1234.5);
});

test('parseTrades: an alerts file is rejected with the missing fields', () => {
  const r = parseTrades(parseCsv(fx('alerts-sample.csv')));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['tradeNo', 'type', 'time']);
});

test('parseAlerts + alertNames: sample file', () => {
  const r = parseAlerts(parseCsv(fx('alerts-sample.csv')));
  assert.equal(r.ok, true);
  assert.equal(r.alerts.length, 14);
  assert.equal(r.alerts[0].message, '{"action":"buy"}');
  assert.deepEqual(alertNames(r.alerts), [
    { name: 'Trend Rider', count: 12, tickers: ['BTCUSDT'] },
    { name: 'Other alert', count: 2, tickers: ['ETHUSDT'] },
  ]);
});

test('resolveColumns: an earlier alias beats an earlier header', () => {
  const r = resolveColumns(['Date created', 'Time triggering'], { time: ['time', 'date'] }, ['time']);
  assert.deepEqual(r.map, { time: 1 });
});
