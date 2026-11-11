/**
 * Reality Gap unit tests (zero-dependency, Node >= 18).
 * Run:  node --test tests/gap.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, resolveColumns, parseTime, parseNumber } from '../site/gap/csv.js';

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
