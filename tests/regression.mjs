#!/usr/bin/env node
/**
 * PineCheck regression anchors (zero-dependency, Node >= 18).
 *
 * Run:  node tests/regression.mjs
 *
 * Guards the invariants documented in CHECKPOINT.md:
 *   1. Engine defines exactly 44 unique rule IDs (S, R, A, T families).
 *   2. Buggy example produces exactly 14 findings (7 errors / 3 warnings / 4 info).
 *   3. No stale rule counts (29/36/38/41 "checks") anywhere on the site.
 *   4. Every HTML page starts with <!DOCTYPE html> (corruption guard).
 *   5. No leftover bilingual marketing claims (product is English-only).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const failures = [];
const ok = (msg) => console.log('  ✓ ' + msg);
const fail = (msg) => { failures.push(msg); console.error('  ✗ ' + msg); };

const indexHtml = readFileSync(join(SITE, 'index.html'), 'utf8');

/* ---------- 1. Rule count ---------- */
console.log('[1] Engine rule IDs');
// Rule IDs live between the engine entry point and the examples block; each is
// the 4th argument of add(...) — always a quoted ID surrounded by commas.
const engineStart = indexHtml.indexOf('function runAllChecks');
const engineEnd = indexHtml.indexOf('const BUGGY_EXAMPLE');
if (engineStart === -1 || engineEnd === -1 || engineEnd < engineStart) {
  fail('could not locate engine region (runAllChecks .. BUGGY_EXAMPLE)');
}
const engineRegion = indexHtml.slice(Math.max(engineStart, 0), engineEnd > 0 ? engineEnd : undefined);
const ruleIds = new Set(
  [...engineRegion.matchAll(/,\s*'([SRAT]\d+)'\s*,/g)].map((m) => m[1])
);
if (ruleIds.size === 44) ok(`44 unique rule IDs (${[...ruleIds].sort().join(', ')})`);
else fail(`expected 44 unique rule IDs, found ${ruleIds.size}: ${[...ruleIds].sort().join(', ')}`);

/* ---------- 2. Engine execution: buggy example => 14 findings ---------- */
console.log('[2] Buggy-example anchor (engine executed in sandbox)');
try {
  // Absorb-everything stub: any property access or call returns another stub,
  // so top-level DOM wiring in the page script does not crash the sandbox.
  const makeStub = () => {
    const fn = function () { return stub; };
    const stub = new Proxy(fn, {
      get: (t, p) => {
        if (p === Symbol.toPrimitive) return () => '';
        if (p === 'toString') return () => '';
        if (p === Symbol.iterator) return function* () {};
        return stub;
      },
      set: () => true,
      apply: () => stub,
      construct: () => stub,
    });
    return stub;
  };
  const stub = makeStub();
  const sandbox = {
    // The page defines window.L(he,en); window is stubbed, so provide L directly.
    // Product is locked to English — always return the EN string.
    L: (he, en) => en,
    document: stub, window: stub, navigator: stub, location: stub,
    localStorage: stub, sessionStorage: stub, history: stub,
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => stub, getComputedStyle: () => stub,
    URL, URLSearchParams, JSON, Math, console: { log() {}, warn() {}, error() {} },
    performance: { now: () => 0 },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const scripts = [...indexHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const engineScript = scripts.find((s) => s.includes('function runAllChecks'));
  if (!engineScript) throw new Error('no inline <script> containing runAllChecks');
  try {
    vm.runInContext(engineScript, sandbox, { timeout: 15000 });
  } catch (e) {
    // Top-level page wiring may fail after the engine functions are defined —
    // acceptable as long as runAllChecks + the example made it into scope.
    if (typeof sandbox.runAllChecks !== 'function') throw e;
  }
  if (typeof sandbox.runAllChecks !== 'function') throw new Error('runAllChecks not defined after eval');
  if (typeof sandbox.BUGGY_EXAMPLE !== 'string') {
    // Function declarations hoist, but consts do not — if top-level DOM wiring
    // threw mid-block, re-eval just the BUGGY_EXAMPLE declaration.
    const m = engineScript.match(/const BUGGY_EXAMPLE\s*=[\s\S]*?';(?=\s*\r?\n)/);
    if (!m) throw new Error('BUGGY_EXAMPLE declaration not found in source');
    vm.runInContext('globalThis.BUGGY_EXAMPLE = ' + m[0].replace(/^const BUGGY_EXAMPLE\s*=/, ''), sandbox, { timeout: 5000 });
  }
  if (typeof sandbox.BUGGY_EXAMPLE !== 'string' || !sandbox.BUGGY_EXAMPLE.includes('@version')) throw new Error('BUGGY_EXAMPLE extraction failed');

  const issues = sandbox.runAllChecks(sandbox.BUGGY_EXAMPLE);
  const bySev = { error: 0, warning: 0, info: 0 };
  for (const it of issues) bySev[it.severity] = (bySev[it.severity] || 0) + 1;
  const sig = `${issues.length} findings (${bySev.error || 0} errors / ${bySev.warning || 0} warnings / ${bySev.info || 0} info)`;
  if (issues.length === 14 && bySev.error === 7 && bySev.warning === 3 && bySev.info === 4) ok(sig);
  else fail(`expected 14 (7/3/4), got ${sig}`);

  const clean = sandbox.runAllChecks('//@version=6\nindicator("Clean", overlay = true)\nplot(close)\n');
  // Clean sample must never produce errors; exact zero is asserted in-browser.
  const cleanErrors = clean.filter((i) => i.severity === 'error').length;
  if (cleanErrors === 0) ok(`clean sample: 0 errors (${clean.length} total findings)`);
  else fail(`clean sample produced ${cleanErrors} errors`);
} catch (e) {
  fail('engine execution failed: ' + e.message);
}

/* ---------- 3. Stale rule counts across the site ---------- */
console.log('[3] Stale counts / claims across site pages');
const htmlFiles = readdirSync(SITE).filter((f) => f.endsWith('.html'));
for (const f of htmlFiles) {
  const text = readFileSync(join(SITE, f), 'utf8');
  const stale = text.match(/\b(29|36|38|41)\s+(static\s+)?checks\b/gi);
  if (stale) fail(`${f}: stale rule count: ${stale.join(', ')}`);

  /* ---------- 4. DOCTYPE / corruption guard ---------- */
  if (!/^\s*<!doctype html/i.test(text)) fail(`${f}: missing <!DOCTYPE html> at top (corruption?)`);

  /* ---------- 5. Bilingual marketing claims ---------- */
  const bilingual = text.match(/fully bilingual|languages, RTL|bilingual UI/gi);
  if (bilingual) fail(`${f}: leftover bilingual claim: ${bilingual.join(', ')}`);
}
if (failures.length === 0) ok(`${htmlFiles.length} pages: no stale counts, valid DOCTYPE, no bilingual claims`);

/* ---------- summary ---------- */
console.log('');
if (failures.length) {
  console.error(`FAIL: ${failures.length} regression(s).`);
  process.exit(1);
} else {
  console.log('PASS: all regression anchors hold.');
}
