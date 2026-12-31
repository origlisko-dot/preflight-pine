#!/usr/bin/env node
/**
 * PineCheck regression anchors (zero-dependency, Node >= 18).
 *
 * Run:  node tests/regression.mjs
 *
 * Guards the invariants documented in CHECKPOINT.md:
 *   1. Engine defines exactly 45 unique rule IDs (S, R, A, T families).
 *   2. Buggy example produces exactly 14 findings (7 errors / 3 warnings / 4 info).
 *   3. No stale rule counts (29/36/38/41/44 "checks"/"rules") anywhere on the site.
 *   4. Every HTML page starts with <!DOCTYPE html> (corruption guard).
 *   5. No leftover bilingual marketing claims (product is English-only).
 *   6. docs.html category cards (S/R/A/T) show the engine's real per-family counts.
 *   7. S2 actually fires on a duplicate //@version tag (and not on one in a string).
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
if (ruleIds.size === 45) ok(`45 unique rule IDs (${[...ruleIds].sort().join(', ')})`);
else fail(`expected 45 unique rule IDs, found ${ruleIds.size}: ${[...ruleIds].sort().join(', ')}`);

/* ---------- 2. Engine execution: buggy example => 14 findings ---------- */
console.log('[2] Buggy-example anchor (engine executed in sandbox)');
/* The evaluated page script, kept for later sections that call its functions. */
let engine = null;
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
  engine = sandbox;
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

  // S2: a second //@version line is a comment, so the rule must look at the raw
  // lines — comment-masked text never contains the tag.
  const hasS2 = (src) => sandbox.runAllChecks(src).some((i) => i.ruleId === 'S2');
  if (hasS2('//@version=6\n//@version=5\nindicator("Dup", overlay = true)\nplot(close)\n')) ok('S2 fires on a duplicate //@version tag');
  else fail('S2 did not fire on a script with two //@version tags');
  if (!hasS2('//@version=6\nindicator("Str", overlay = true)\nlabelText = "//@version=5"\nplot(close)\n')) ok('S2 ignores //@version inside a string literal');
  else fail('S2 fired on //@version inside a string literal');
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
  /* 44 was the count until R9 (stage 7): any form of it left on a page is stale. */
  const stale44 = text.match(/\b44(?:\s+|-)(?:static\s+(?:code\s+)?|deterministic\s+(?:static\s+)?|known\s+)?(?:rules?|checks?)\b|\/44\b|>44<|\b44\s+(?:הבדיקות|הכללים|בדיקות|בעיות)/gi);
  if (stale44) fail(`${f}: stale count 44: ${[...new Set(stale44)].join(', ')}`);

  /* ---------- 4. DOCTYPE / corruption guard ---------- */
  if (!/^\s*<!doctype html/i.test(text)) fail(`${f}: missing <!DOCTYPE html> at top (corruption?)`);

  /* ---------- 5. Bilingual marketing claims ---------- */
  const bilingual = text.match(/fully bilingual|languages, RTL|bilingual UI|bilingual EN\/HE/gi);
  if (bilingual) fail(`${f}: leftover bilingual claim: ${bilingual.join(', ')}`);

  /* ---------- 9. Features that do not exist must not be advertised ---------- */
  const phantomFeature = text.match(/PDF report|PDF export|multi-seed|robustness run/gi);
  if (phantomFeature) fail(`${f}: advertises a feature that does not exist: ${[...new Set(phantomFeature)].join(', ')}`);
}

/* ---------- 10. The app makes no CDN request for regular visitors ---------- */
const staticCdn = indexHtml.match(/<script[^>]*\ssrc="https:\/\/unpkg\.com[^"]*"/g);
if (staticCdn) fail(`index.html: ${staticCdn.length} static <script> tag(s) load from unpkg.com`);
if (failures.length === 0) ok(`${htmlFiles.length} pages: no stale counts, valid DOCTYPE, no bilingual claims`);

/* ---------- 6. Docs category cards match the engine ---------- */
console.log('[4] Docs category counts vs engine');
const docsHtml = readFileSync(join(SITE, 'docs.html'), 'utf8');
for (const family of ['S', 'R', 'A', 'T']) {
  const engineCount = [...ruleIds].filter((id) => id[0] === family).length;
  const card = docsHtml.match(new RegExp(`<h4>${family} — [^<]*</h4>\\s*<div class="big">(\\d+)</div>`));
  if (!card) fail(`docs.html: category card for ${family} not found`);
  else if (Number(card[1]) === engineCount) ok(`docs card ${family}: ${card[1]}`);
  else fail(`docs.html: card ${family} shows ${card[1]}, engine defines ${engineCount}`);
}
const docRules = (docsHtml.match(/<div class="rule">/g) || []).length;
if (docRules === ruleIds.size) ok(`docs list one row per rule (${docRules})`);
else fail(`docs.html lists ${docRules} rule rows, the engine defines ${ruleIds.size}`);

/* ---------- 8. Reality Gap tab is wired ---------- */
console.log('[5] Reality Gap tab');
for (const needle of ['id="panel-reality"', 'id="dockTabReality"', 'src="gap/ui.js"']) {
  if (indexHtml.includes(needle)) ok(`index.html contains ${needle}`);
  else fail(`index.html is missing ${needle}`);
}

/* ---------- 9. Navigation: Reality first, approximating tools behind Labs ---------- */
console.log('[6] Navigation and Labs');
{
  const nav = (indexHtml.match(/<nav class="topnav"[\s\S]*?<\/nav>/) || [''])[0];
  const order = [...nav.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]).join(',');
  if (order === 'reality,validator,performance,library') ok('tab bar order is reality, validator, performance, library');
  else fail(`tab bar order is "${order}"`);

  if (nav.includes('id="dockLabs"') && nav.indexOf('id="dockLabs"') > nav.indexOf('data-tab="library"')) ok('Labs button follows Library in the bar');
  else fail('Labs button is missing from the bar or not after Library');

  const menu = (indexHtml.match(/<div class="labs-menu"[\s\S]*?<\/div>/) || [''])[0];
  const items = [...menu.matchAll(/id="(dockTab[A-Za-z]+)"[^>]*data-tab="([a-z]+)"/g)].map((m) => m[1] + ':' + m[2]).join(',');
  if (items === 'dockTabTester:tester,dockTabChart:chart,dockTabPatterns:patterns') ok('Labs menu holds Tester, Chart, Patterns');
  else fail(`Labs menu items are "${items}"`);

  const tag = (id) => (indexHtml.match(new RegExp('<section[^>]*id="' + id + '"[^>]*>')) || [''])[0];
  if (tag('panel-reality') && !/\shidden[\s>]/.test(tag('panel-reality'))) ok('Reality panel is the one shown on load');
  else fail('Reality panel is hidden on load');
  if (/\shidden[\s>]/.test(tag('panel-validator'))) ok('Check panel is hidden on load');
  else fail('Check panel is not hidden on load');

  const labsLine = "Labs: PineCheck's own approximation of your script, not TradingView's results.";
  const n = indexHtml.split(labsLine).length - 1;
  if (n === 3) ok('Labs line appears on the three Labs panels');
  else fail(`Labs line appears ${n} times, expected 3`);

  const shareLoader = (indexHtml.match(/\(function loadFromShareLinkIfPresent\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (shareLoader.includes("activateTab('validator')")) ok('a #code= share link opens on Check');
  else fail('a #code= share link no longer opens on Check');

  /* The bar scrolls sideways when it does not fit; Labs is last, so it must stay pinned. */
  if (/\.topnav #dockLabs\{[^}]*position:sticky/.test(indexHtml)) ok('Labs button stays pinned when the bar is clipped');
  else fail('Labs button can scroll out of view when the bar is clipped');

  const mover = (indexHtml.match(/function moveDockIndicator\(\)\{[\s\S]*?\n\}/) || [''])[0];
  if (mover.includes('dock.scrollLeft')) ok('tab indicator accounts for a scrolled bar');
  else fail('tab indicator ignores the scroll position of the bar');

  /* On a phone the chip's text would leave room for one tab only; the avatar stays. */
  const phoneRule = (indexHtml.match(/@media \(max-width:700px\)\{ \.dock-label\{display:none;\}[^\n]*/) || [''])[0];
  if (/#profileChipText\{[^}]*clip-path/.test(phoneRule)) ok('profile chip collapses to its avatar on a phone');
  else fail('profile chip text still takes bar space on a phone');

  /* The profile chip stops click propagation, so a bubble-phase listener never sees it. */
  const labsWiring = (indexHtml.match(/\(function wireLabsMenu\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (/document\.addEventListener\('click', \(e\) => \{[^}]*closeLabsMenu\(false\);\s*\}, true\);/.test(labsWiring)) ok('Labs menu closes on any outside click (capture phase)');
  else fail('Labs menu outside-click listener is not in the capture phase');
}

console.log('[7] Review follow-ups');
{
  const nav = (indexHtml.match(/<nav class="topnav"[\s\S]*?<\/nav>/) || [''])[0];
  const unnamed = [...nav.matchAll(/<button class="dock-btn[^"]*" id="([A-Za-z]+)"[^>]*>/g)]
    .filter((m) => !/\saria-label="[^"]+"/.test(m[0])).map((m) => m[1]);
  if (!unnamed.length) ok('every bar button keeps a name when its label is hidden');
  else fail(`bar buttons without aria-label: ${unnamed.join(', ')}`);

  const tagRe = /<section class="tab-panel"[^>]*>/g;
  const tags = [...indexHtml.matchAll(tagRe)];
  const panels = tags.map((m, i) => ({
    id: (m[0].match(/id="([^"]+)"/) || [])[1],
    hidden: /\shidden[\s>]/.test(m[0]),
    body: indexHtml.slice(m.index, i + 1 < tags.length ? tags[i + 1].index : undefined),
  }));
  const labsLine = "Labs: PineCheck's own approximation of your script, not TradingView's results.";
  const wrong = panels.filter((p) => (p.body.split(labsLine).length - 1) !== (['panel-tester', 'panel-chart', 'panel-patterns'].includes(p.id) ? 1 : 0));
  if (!wrong.length) ok('Labs line sits once on each Labs panel and nowhere else');
  else fail(`Labs line misplaced on: ${wrong.map((p) => p.id).join(', ')}`);

  const shown = panels.filter((p) => !p.hidden).map((p) => p.id);
  const activeBtn = (nav.match(/<button class="dock-btn active"[^>]*>/) || [''])[0];
  const activeTab = (activeBtn.match(/data-tab="([a-z]+)"/) || [])[1];
  if (shown.length === 1 && shown[0] === 'panel-' + activeTab && /aria-selected="true"/.test(activeBtn)) ok('the button marked active on load matches the one visible panel');
  else fail(`on load: visible ${shown.join(',')} vs active button "${activeTab}"`);

  const loader = (indexHtml.match(/\(function loadFromShareLinkIfPresent\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  const iAct = loader.indexOf("activateTab('validator')");
  const iIf = loader.indexOf('if (decoded)');
  if (iAct !== -1 && iIf !== -1 && iAct < iIf) ok('any #code= link opens on Check, even one that does not decode');
  else fail('a #code= link that does not decode no longer opens on Check');
  if (/id="shareLinkNote"[^>]*hidden/.test(indexHtml) && /shareLinkNote[\s\S]{0,80}hidden = false/.test(loader)) ok('a damaged share link says so');
  else fail('a damaged share link gives no hint');

  const labsWiring = (indexHtml.match(/\(function wireLabsMenu\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  const keydown = (labsWiring.match(/btn\.addEventListener\('keydown'[\s\S]*?\n {2}\}\);/) || [''])[0];
  if (keydown && !/'Enter'|' '/.test(keydown) && /e\.detail === 0/.test(labsWiring)) ok('Space and Enter open Labs through click, not keydown (Firefox keyup)');
  else fail('Labs still opens on Space/Enter keydown, which Firefox follows with a click on keyup');

  if (docsHtml.includes('open the Tester tab (under Labs)')) ok('docs point to Tester under Labs');
  else fail('docs still send readers to a Tester tab in the bar');

  const uiJs = readFileSync(join(SITE, 'gap', 'ui.js'), 'utf8');
  const autoOff = (uiJs.match(/function autoOffset\(\) \{[\s\S]*?\n\}/) || [''])[0];
  const loadTxt = (uiJs.match(/function loadText\([\s\S]*?\n\}/) || [''])[0];
  if (/^\s*if \(state\.offsetManual\) return;/m.test(autoOff)
    && /if \(key === 'trades'\) state\.offsetManual = false;/.test(loadTxt)
    && /state\.offsetManual = e\.target\.value !== '';/.test(uiJs)) ok('a hand-picked time zone survives re-detection until a new trades file');
  else fail('manual time zone wiring in gap/ui.js changed');
}

/* ---------- 11. Reality report v2 (stage 4) ---------- */
console.log('[8] Reality report v2');
{
  const gapUi = readFileSync(join(SITE, 'gap', 'ui.js'), 'utf8');

  /* RG-1: timeline strip */
  if (/from '\.\/timeline\.js'/.test(gapUi) && /class="gap-timeline" role="img" aria-label="/.test(gapUi)) ok('the report draws a timeline strip with an accessible summary');
  else fail('timeline strip missing, or it has no role="img" summary');
  if (/\.gap-timeline\b/.test(indexHtml)) ok('timeline strip is styled');
  else fail('no .gap-timeline CSS in index.html');

  /* RG-2: chip counts and row tint */
  const chips = (gapUi.match(/function filterChipsHtml\([\s\S]*?\n\}/) || [''])[0];
  if (/statusCounts\(/.test(chips) && /disabled/.test(chips)) ok('filter chips show counts and disable an empty filter');
  else fail('filter chips do not use statusCounts or never disable an empty filter');
  const tinted = ['ghost', 'phantom', 'duplicate'].filter((s) => !new RegExp('tr\\[data-status="' + s + '"\\]').test(indexHtml));
  if (!tinted.length) ok('ghost, phantom and duplicate rows are tinted');
  else fail('no row tint for: ' + tinted.join(', '));

  /* RG-3: paste a script without leaving Reality */
  const paste = (gapUi.match(/function pasteScript\([\s\S]*?\n\}/) || [''])[0];
  if (/id="gapPasteText"/.test(gapUi) && /codeInput[\s\S]*\.value = text[\s\S]*updateMeta\(\)[\s\S]*updateHighlight\(\)/.test(paste) && /if \(!text\.trim\(\)\) return;/.test(paste)) ok('a script pasted in Reality goes to the Check editor and refreshes it');
  else fail('the Reality paste box is missing, skips updateMeta/updateHighlight, or acts on an empty paste');

  /* RG-4: saved reports */
  const loadTxt = (gapUi.match(/function loadText\([\s\S]*?\n\}/) || [''])[0];
  const save = (gapUi.match(/function saveReport\([\s\S]*?\n\}/) || [''])[0];
  if (/from '\.\/store\.js'/.test(gapUi) && /f\.text = text;/.test(loadTxt)) ok('the Reality tab keeps each file\'s text so a report can be saved');
  else fail('gap/ui.js does not import store.js or does not keep the loaded file text');
  if (/catch[\s\S]*Storage full: delete a saved report/.test(save) && /too-large|Too large to save/.test(save)) ok('a report that cannot be stored whole says so');
  else fail('saveReport does not report a full storage or an oversized report');
  if (/<div[^>]*id="libReports"/.test(indexHtml) && /#refreshLibBtn|'refreshLibBtn'/.test(gapUi)) ok('the Library lists saved reports and Refresh re-reads them');
  else fail('no #libReports section in the Library, or Refresh does not re-render it');

  /* RG-5: print layout */
  const at = indexHtml.indexOf('@media print');
  const printCss = at === -1 ? '' : indexHtml.slice(at, at + 4000).replace(/\s+/g, '');
  const needs = ['.topnav', 'thead{display:table-header-group', 'break-inside:avoid', 'tr[hidden]{display:table-row'];
  const missing = needs.filter((s) => !printCss.includes(s));
  if (at !== -1 && !missing.length) ok('the report prints without the bar, with every row and a repeated header');
  else fail('print CSS missing or incomplete: ' + (at === -1 ? '@media print' : missing.join(', ')));
  /* The print layout belongs to the Reality report only: on any other tab, printing must
     work as it did before stage 4 instead of hiding every panel. */
  const scope = 'html:has(#panel-reality:not([hidden]))';
  const iScope = printCss.indexOf(scope);
  const iHide = printCss.indexOf('.wrap>*:not(#panel-reality)');
  if (iScope !== -1 && iHide > iScope) ok('the print layout applies only while the Reality tab is open');
  else fail('the print layout hides other tabs even when Reality is not the open tab');
  if (/window\.print\(\)/.test(gapUi) && /id="gapPrintBtn"/.test(gapUi) && /class="gap-print-head"/.test(gapUi)) ok('a Print report button and a print-only header exist');
  else fail('no Print report button or print-only header in gap/ui.js');
  if (docsHtml.includes('Save report') && docsHtml.includes('Print report')) ok('docs explain saving and printing a report');
  else fail('docs do not mention Save report / Print report');
}

/* ---------- 12. Marketing site: share image, shared layer, honest pricing ---------- */
console.log('[9] Marketing pages');
{
  const OG_URL = 'https://preflight-pine-production.up.railway.app/og/pinecheck-og.png';
  const png = readFileSync(join(SITE, 'og', 'pinecheck-og.png'));
  const isPng = png.slice(1, 4).toString('latin1') === 'PNG';
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (isPng && w === 1200 && h === 630) ok('share image is a 1200x630 PNG');
  else fail(`site/og/pinecheck-og.png is not a 1200x630 PNG (${isPng ? w + 'x' + h : 'not a PNG'})`);

  for (const f of htmlFiles) {
    const head = (readFileSync(join(SITE, f), 'utf8').match(/<head>[\s\S]*?<\/head>/i) || [''])[0];
    const missing = [
      `<meta property="og:image" content="${OG_URL}">`,
      `<meta name="twitter:image" content="${OG_URL}">`,
      '<meta name="twitter:card" content="summary_large_image">',
    ].filter((tag) => !head.includes(tag));
    if (missing.length) fail(`${f}: share meta missing: ${missing.join(' ')}`);
  }
  ok(`${htmlFiles.length} pages point og:image and twitter:image at the share image`);

  const marketing = ['home.html', 'pricing.html', 'docs.html', 'login.html'];
  for (const f of marketing) {
    const text = readFileSync(join(SITE, f), 'utf8');
    if (!text.includes('<link rel="stylesheet" href="assets/site.css">')) fail(`${f}: does not load assets/site.css`);
    if (!/class="skip-link"/.test(text)) fail(`${f}: no skip link`);
    /* Payments do not exist yet: nothing may suggest a purchase is possible today. */
    const buy = text.match(/Join Pro|Upgrade to Pro|cancel anytime|no commitment|Broker-grade/gi);
    if (buy) fail(`${f}: suggests a purchase or overclaims: ${[...new Set(buy)].join(', ')}`);
    const wl = text.match(/const WAITLIST_URL = ([^;]+);/);
    if (wl && wl[1].trim() !== "(window.PC_CONFIG && window.PC_CONFIG.waitlistUrl) || ''") fail(`${f}: WAITLIST_URL is not read from config.js`);
  }
  ok('marketing pages load the shared layer, have a skip link, and make no purchase claim');

  const homeText = readFileSync(join(SITE, 'home.html'), 'utf8');
  /* The hero ledger is built from the app's sample files; keep it in step with them. */
  if (/10 of 12 backtest signals fired live/.test(homeText) && /76\.9%/.test(homeText) && /Severe gap/.test(homeText)) ok('home hero shows the sample report figures (10 of 12, 76.9%, Severe gap)');
  else fail('home hero no longer shows the sample report figures');
  const tourPanels = (homeText.match(/class="surf-panel[^"]*" data-surf="\d"/g) || []).length;
  const tourTabs = (homeText.match(/class="surf-tab[^"]*" role="tab"/g) || []).length;
  if (tourPanels === tourTabs && tourTabs === 4) ok('home tour has one panel per tab (4)');
  else fail(`home tour has ${tourTabs} tabs and ${tourPanels} panels`);
}

/* ---------- 13. Stage 5: app UX ---------- */
console.log('[10] Stage 5: app UX');
{
  const gapUi = readFileSync(join(SITE, 'gap', 'ui.js'), 'utf8');
  let configJs = '';
  try { configJs = readFileSync(join(SITE, 'config.js'), 'utf8'); } catch { configJs = ''; }

  /* UX-4: the top-bar button must not imply that Pro can be bought today */
  if (!/Upgrade to Pro|שדרוג ל-Pro/.test(indexHtml)) ok('the app never says "Upgrade to Pro"');
  else fail('index.html still says "Upgrade to Pro"');
  const proTag = (indexHtml.match(/<a [^>]*id="proBtn"[^>]*>/) || [''])[0];
  if (/aria-label="Pricing"/.test(proTag)) ok('the top-bar Pricing button has an accessible name');
  else fail('#proBtn has no aria-label="Pricing"');
  if (/window\.PC_CONFIG\s*=\s*Object\.freeze\(\{\s*waitlistUrl:/.test(configJs) && /<script src="config\.js"><\/script>/.test(indexHtml)) ok('one shared waitlist setting in site/config.js, loaded by the app');
  else fail('site/config.js with PC_CONFIG.waitlistUrl is missing or not loaded by index.html');
  if (/const GAP_WAITLIST_URL = \(globalThis\.PC_CONFIG && globalThis\.PC_CONFIG\.waitlistUrl\) \|\| '';/.test(gapUi)) ok('the Reality tab reads the shared waitlist setting');
  else fail('GAP_WAITLIST_URL does not read PC_CONFIG.waitlistUrl');
  const proScript = (indexHtml.match(/const b = document\.getElementById\('proBtn'\);[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (/waitlistUrl/.test(proScript) && /Join waitlist/.test(proScript) && /class="pro-label"/.test(proScript) && /setAttribute\('aria-label'/.test(proScript)) ok('the button switches to "Join waitlist" when a form is set, and keeps a hideable label and a name in the Pro-demo state');
  else fail('the proBtn script lacks the waitlist branch, a .pro-label in the Pro-demo state, or an aria-label');

  /* UX-1 / UX-2: the bar fits at 375 px and does not scroll at 701-999 px */
  const tablet = (indexHtml.match(/@media \(max-width:999px\)\{[^\n]*/) || [''])[0];
  const iTablet = indexHtml.indexOf('@media (max-width:999px){');
  const iPhone = indexHtml.indexOf('@media (max-width:700px){ .dock-label{display:none;}');
  const tabletNeeds = ['.brand-word{display:none', '.brand-badge{display:none', '.pro-cta .pro-label{display:none', '#profileChipText{', 'clip-path:inset(50%)', '.dock-btn{padding:8px 10px'];
  const tabletMissing = tabletNeeds.filter((s) => !tablet.includes(s));
  if (iTablet !== -1 && iTablet < iPhone && !tabletMissing.length) ok('701-999 px: tab labels stay, the wordmark, Pricing label and chip text step aside');
  else fail('the 999px bar rule is missing, below the phone rule, or lacks: ' + tabletMissing.join(', '));
  const phone = (indexHtml.match(/@media \(max-width:700px\)\{ \.dock-label\{display:none;\}[^\n]*/) || [''])[0];
  if (/\.bar-divider\{display:none;?\}/.test(phone) && /\.topbar-inner\{gap:8px;padding:10px 12px;?\}/.test(phone) && /\.dock-btn\{padding:8px 9px;?\}/.test(phone)) ok('375 px: the bar drops its dividers and tightens so all five buttons fit');
  else fail('the phone bar rule does not drop the dividers or tighten gaps and button padding');

  /* UX-5a: visible keyboard focus */
  const focusRule = (indexHtml.match(/\n {2}button:focus-visible,[^{]*\{/) || [''])[0];
  const focusMissing = ['select:focus-visible', 'summary:focus-visible', 'a:focus-visible', '[tabindex]'].filter((s) => !focusRule.includes(s));
  if (focusRule && !focusMissing.length) ok('buttons, fields, selects, summaries, links and tabindex elements share one focus ring');
  else fail('the shared focus ring misses: ' + (focusRule ? focusMissing.join(', ') : 'the rule itself'));
  if (!/\.symbol-input:focus\{[^}]*outline:none/.test(indexHtml)) ok('no field removes its focus outline without a replacement');
  else fail('.symbol-input:focus still sets outline:none');
  if (/\.flyout-menu\{[^}]*visibility:hidden/.test(indexHtml) && /\.flyout-menu\.open\{[^}]*visibility:visible/.test(indexHtml)) ok('a closed flyout menu cannot take keyboard focus');
  else fail('a closed .flyout-menu is only transparent, so its links stay in the Tab order');

  /* UX-5b: WCAG AA contrast of report text on its surfaces, computed from the :root tokens */
  const root = (indexHtml.match(/:root\{([\s\S]*?)\n {2}\}/) || ['', ''])[1];
  const tok = (name) => (root.match(new RegExp('--' + name + ':\\s*([^;]+);')) || [])[1];
  /* Strict: a token in any other format must fail the check, not slip through as NaN. */
  const hex = (h) => { if (!/^#[0-9a-f]{6}$/i.test(String(h || '').trim())) throw new Error('not #RRGGBB: ' + h); return [1, 3, 5].map((i) => parseInt(h.trim().slice(i, i + 2), 16)); };
  const over = (top, a, base) => top.map((c, i) => c * a + base[i] * (1 - a));
  const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const white = [255, 255, 255];
  const lows = [];
  try {
    const panel = over(white, 0.045, hex(tok('bg-1')));            /* .glass top stop over --bg-1 */
    const card = over(white, 0.065, panel);                         /* .stat-card: --glass-strong on the panel */
    const dropHover = over(hex(tok('gold')), 0.14, panel);           /* .gap-drop:hover: --gold-dim on the panel */
    for (const t of ['text', 'text-dim', 'text-faint', 'pass', 'warn', 'error']) {
      for (const [sName, s] of [['panel', panel], ['card', card], ['drop-hover', dropHover]]) {
        const r = ratio(hex(tok(t)), s);
        if (!Number.isFinite(r) || r < 4.5) lows.push(`--${t} on ${sName} ${Number.isFinite(r) ? r.toFixed(2) : 'unreadable'}`);
      }
    }
  } catch (e) { lows.push(e.message); }
  if (!lows.length) ok('report text tokens meet WCAG AA (4.5:1) on panel, card and hovered drop zone');
  else fail('below WCAG AA: ' + lows.join('; '));

  /* UX-6: the chart library is a separate file, loaded on first use */
  let vendor = '';
  try { vendor = readFileSync(join(SITE, 'vendor', 'lightweight-charts-5.2.0.js'), 'utf8'); } catch { vendor = ''; }
  if (!/@license/.test(indexHtml) && !/window\.LightweightCharts=/.test(indexHtml) && /@license[\s\S]*Apache License 2\.0/.test(vendor) && /window\.LightweightCharts=/.test(vendor)) ok('the chart library lives in site/vendor/ with its licence, not inline');
  else fail('the chart library is still inline, or site/vendor/lightweight-charts-5.2.0.js is missing or lost its licence');
  if (!/<script[^>]+src="vendor\/lightweight-charts/.test(indexHtml) && /function ensureCharts\(\)[\s\S]{0,600}'vendor\/lightweight-charts-5\.2\.0\.js'/.test(indexHtml)) ok('the library is requested by ensureCharts(), never by a static script tag');
  else fail('no ensureCharts() loader, or a static <script src> still loads the library on every visit');
  const guards = indexHtml.match(/if \(typeof LightweightCharts === 'undefined'\)\{/g) || [];
  const waits = indexHtml.match(/if \(typeof LightweightCharts === 'undefined'\)\{\s*if \(chartsLater\(/g) || [];
  if (guards.length === 4 && waits.length === 4) ok('all four chart consumers wait for the library before showing an error');
  else fail(`chart consumers that do not wait for the library: ${guards.length - waits.length} of ${guards.length}`);

  /* Review fixes (stage 5) */
  const later = (indexHtml.match(/function chartsLater\([\s\S]*?\n\}/) || [''])[0];
  const panelArgs = indexHtml.match(/chartsLater\(\(\) => [a-zA-Z]+\([^)]*\), 'panel-(chart|tester|patterns)'\)/g) || [];
  if (/MutationObserver/.test(later) && /\.hidden/.test(later) && panelArgs.length === 4) ok('a chart that loads while its panel is hidden waits for the panel to show before drawing');
  else fail('chartsLater can draw into a hidden panel (no visibility wait, or a consumer does not name its panel)');
  const flyout = (indexHtml.match(/\(function wireFlyout\([\s\S]*?\n\}\)\(/) || [''])[0];
  if (/Escape[\s\S]{0,500}menu\.contains\(document\.activeElement\)[\s\S]{0,120}trigger\.focus\(\)/.test(flyout)) ok('Escape in a flyout menu returns focus to its button');
  else fail('Escape in a flyout menu leaves focus on an item that is about to become hidden');
  const narrow = (indexHtml.match(/@media \(max-width:374px\)\{[^\n]*/) || [''])[0];
  if (/\.topbar-inner\{gap:6px;padding:10px 10px;?\}/.test(narrow) && /\.dock-btn\{padding:8px 8px;?\}/.test(narrow)) ok('360 px phones: one more tightening step keeps the bar from scrolling');
  else fail('no 374px step for 360 px phones');
}

/* ---------- 13. Stage 6: Reality, next five features ---------- */
console.log('[10] Stage 6: Reality next');
{
  const gapUi = readFileSync(join(SITE, 'gap', 'ui.js'), 'utf8');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* Causes: the execution model is read from strategy() */
  const model = engine && typeof engine.scriptModel === 'function' ? engine.scriptModel : null;
  if (!model) fail('scriptModel(code) is not defined beside runAllChecks');
  else {
    const head = '//@version=6\n';
    const none = { isStrategy: false, everyTick: null, onFills: null, pooc: null, pyramiding: null };
    const cases = [
      ['a default strategy calculates on bar close', head + 'strategy("X", overlay = true)\n',
        { isStrategy: true, everyTick: false, onFills: false, pooc: false, pyramiding: 0, haOnly: false }],
      ['named arguments are read, across lines', head + 'strategy("X",\n     calc_on_every_tick = true,\n     pyramiding = 3, process_orders_on_close=true)\n',
        { isStrategy: true, everyTick: true, onFills: false, pooc: true, pyramiding: 3, haOnly: false }],
      ['a flag that is not a literal is unknown', head + 'useTicks = input.bool(false)\nstrategy("X", calc_on_every_tick = useTicks, calc_on_order_fills = true)\n',
        { isStrategy: true, everyTick: null, onFills: true, pooc: false, pyramiding: 0, haOnly: false }],
      ['an indicator is not a strategy', head + 'indicator("X")\nplot(close)\n', none],
      ['a strategy() inside a comment or string is ignored', head + '// strategy("old", calc_on_every_tick = true)\nindicator("X strategy(")\n', none],
      ['many positional arguments leave the flags unknown', head + 'strategy("X", "x", true, format.price, 2, scale.right, 5, true, true)\n',
        { isStrategy: true, everyTick: null, onFills: null, pooc: false, pyramiding: null, haOnly: false }],
      ['string arguments count as positional (review C11)', head + 'strategy("My strategy", "MS", true, format.price, 2, scale.right, 1, true)\n',
        { isStrategy: true, everyTick: null, onFills: null, pooc: false, pyramiding: null, haOnly: false }],
      ['Heikin-Ashi alone is flagged haOnly', head + 'strategy("X")\nha = ticker.heikinashi(syminfo.tickerid)\n',
        { isStrategy: true, everyTick: false, onFills: false, pooc: false, pyramiding: 0, haOnly: true }],
      ['Heikin-Ashi with Renko is not haOnly', head + 'strategy("X")\nha = ticker.heikinashi(syminfo.tickerid)\nrk = ticker.renko(syminfo.tickerid, "ATR", 10)\n',
        { isStrategy: true, everyTick: false, onFills: false, pooc: false, pyramiding: 0, haOnly: false }],
      ['no entry point', head + 'plot(close)\n', null],
      ['a strategy( that never closes', head + 'strategy("X", overlay = true\n', null],
    ];
    const bad = cases.filter(([, src, want]) => !same(model(src), want)).map(([name, src]) => name + ' -> ' + JSON.stringify(model(src)));
    if (!bad.length) ok('scriptModel reads the execution model in ' + cases.length + ' cases');
    else fail('scriptModel: ' + bad.join('; '));
  }
  const causes = (gapUi.match(/function causesHtml\([\s\S]*?\n\}/) || [''])[0];
  if (/window\.scriptModel\(code\)/.test(causes) && /selectCauses\(report, [^)]*model(?:, state\.barSec)?\)/.test(causes)) ok('the report passes the script model (and the bar size) to cause selection');
  else fail('causesHtml does not pass scriptModel(code) to selectCauses');
  if (/Can explain your /.test(causes) && /BAR_CLOSE_NOTE/.test(causes) && /EXIT_HINT/.test(causes)) ok('causes are grouped by what the report saw, with the bar-close note and the exit hint');
  else fail('causesHtml lacks the "Can explain your" groups, the bar-close note or the exit hint');
  if (!/\bcaused\b/i.test(gapUi)) ok('the Reality tab never says "caused"');
  else fail('gap/ui.js says "caused"');

  /* One drop zone: files anywhere on the panel, each routed by its headers */
  const take = (gapUi.match(/async function takeFiles\([\s\S]*?\n\}/) || [''])[0];
  if (/from '\.\/classify\.js'/.test(gapUi) && /classifyCsv\(/.test(take) && /routeFiles\(/.test(take)) ok('dropped files are classified by their headers and routed to a slot');
  else fail('gap/ui.js has no takeFiles() that uses classifyCsv and routeFiles');
  if (/\$\('panel-reality'\)\.addEventListener\('drop'/.test(gapUi) && !/files\[0\]/.test(gapUi)) ok('a drop anywhere on the Reality panel is read, and more than the first file');
  else fail('no panel-wide drop listener, or only files[0] is read');
  /* Never hidden: a live region that is display:none when its text changes is not announced (review C27). */
  if (/<p[^>]*id="gapRouteNote"[^>]*role="status"/.test(indexHtml) && !/id="gapRouteNote"[^>]*hidden/.test(indexHtml)
    && !/gapRouteNote'\)\.hidden/.test(gapUi) && !/box\.hidden/.test(take) && /gapRouteNote/.test(take)) ok('routing is announced in a status line that is never hidden');
  else fail('no #gapRouteNote status line, it is hidden, or takeFiles never writes to it');
  if ((indexHtml.match(/<input type="file" id="gap(Alerts|Trades)File"[^>]*\smultiple/g) || []).length === 2) ok('each file picker accepts both files at once');
  else fail('the Reality file pickers do not accept multiple files');

  /* Export guide: the same steps as the docs, nothing more specific */
  const guide = (indexHtml.match(/<details class="gap-export"[\s\S]*?<\/details>/) || [''])[0];
  const steps = [...guide.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].trim());
  const loose = steps.filter((s) => !docsHtml.includes(s));
  if (guide && steps.length === 2 && !loose.length && /href="docs\.html#reality"/.test(guide)) ok('the export guide repeats the two docs steps and links to the docs');
  else fail('export guide missing, not two steps, not linked to docs.html#reality, or says more than the docs: ' + loose.join(' | '));
  const printAt = indexHtml.indexOf('@media print');
  const printBlock = printAt === -1 ? '' : indexHtml.slice(printAt, printAt + 4000);
  if (/\.gap-export/.test(printBlock) && /\.gap-route-note/.test(printBlock)) ok('the export guide and the routing note stay out of the printed report');
  else fail('the print rules do not hide .gap-export and .gap-route-note');

  /* Sample report first, and links that carry their own destination */
  const deep = (indexHtml.match(/const DEEP_LINK = [^\n]*/) || [''])[0];
  const splashInit = (indexHtml.match(/\(function initSplash\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (/code=/.test(deep) && /sample/.test(deep) && /gap/.test(deep) && /DEEP_LINK/.test(splashInit) && !/saveProfile|enterApp/.test(splashInit)) ok('#code=, #sample and #gap links skip the splash without saving a profile');
  else fail('initSplash does not skip the splash for #code=, #sample and #gap, or it saves a profile for a link visitor');
  const banner = 'Sample data. Drop your own two files to replace it.';
  if (gapUi.includes(banner) && /\.gap-sample-banner\{/.test(indexHtml)) ok('a sample report says it is sample data');
  else fail('no "' + banner + '" banner on a sample report');
  const seen = (gapUi.match(/function firstVisit\(\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/try \{[\s\S]*pc\.seenSample[\s\S]*\} catch/.test(seen) && /catch \(e\) \{ return false; \}/.test(seen) && /preflight-profile/.test(seen)) ok('the automatic sample shows once, only to a new visitor, and never when storage is blocked');
  else fail('firstVisit() does not guard pc.seenSample with try/catch, or does not skip returning users');
  if (/window\.gapLoadSamples = loadSamples;/.test(gapUi) && /addEventListener\('hashchange'/.test(gapUi) && /location\.hash === '#sample'/.test(gapUi)) ok('#sample loads the sample report, on load and on a later hash change');
  else fail('gap/ui.js does not export gapLoadSamples or does not react to #sample');
  const shareLoad = (indexHtml.match(/\(function loadFromShareLinkIfPresent\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (/if \(decoded\)\{[\s\S]*sharedScriptLoaded = true;/.test(shareLoad) && /if \(sharedScriptLoaded\) runBtn\.click\(\);/.test(indexHtml)
    && indexHtml.indexOf('if (sharedScriptLoaded) runBtn.click();') > indexHtml.indexOf("runBtn.addEventListener('click'")) ok('a shared script is checked on arrival, after the Run handler exists');
  else fail('a #code= link still needs a press on Run');
  if (!/Coverage tab|טאב "כיסוי"/.test(indexHtml) && /href="docs\.html#limits"/.test(indexHtml)) ok('the clean-result note points to the docs, not to a tab that does not exist');
  else fail('the clean-result note still points to a Coverage tab');
  const claim = /example script[^.<]{0,80}(sample files|sample report|sample data)|(sample files|sample report|sample data)[^.<]{0,80}(from|by) the example script/i;
  if (!claim.test(indexHtml) && !claim.test(gapUi)) ok('no copy ties the example script to the sample files');
  else fail('some copy links the example script to the sample files');

  /* Task 4: the real trade list goes into Performance */
  if (/id="gapPerfBtn"/.test(gapUi) && /tradeStats\(/.test(gapUi) && /window\.__perfSource = \{/.test(gapUi)) ok('a report with P&L offers "Check this edge" and hands its trades to Performance');
  else fail('gap/ui.js has no #gapPerfBtn, does not call tradeStats(), or does not set window.__perfSource');
  if (/<div id="perfReal"[^>]*hidden><\/div>/.test(indexHtml)) ok('Performance has a #perfReal box, hidden until a trade list is sent');
  else fail('no hidden #perfReal box in the Performance panel');
  const caveat = 'Removing ghost trades does not reproduce what live did; phantom alerts have no P&amp;L in the backtest.';
  if (gapUi.includes(caveat) && gapUi.includes('Backtest, all trades') && gapUi.includes('Backtest without ghost trades')) ok('the two-column table is labelled as the spec rules and carries its caveat');
  else fail('the Performance table misses its column labels or the caveat "' + caveat + '"');
  const edge = (indexHtml.match(/function renderEdgeFlags\(input\)\{[\s\S]*?\n\}/) || [''])[0];
  if (edge.includes('window.__perfSource') && edge.indexOf('window.__perfSource') < edge.indexOf('__stGetLast')) ok('the Monte Carlo box reads the trade list before the Strategy Tester run');
  else fail('renderEdgeFlags does not prefer window.__perfSource over __stGetLast');
  const autofill = (indexHtml.match(/function stAutofillPerf\(\)\{[\s\S]*?\n  \}/) || [''])[0];
  if (/window\.__perfSource = null;/.test(autofill)) ok('a Strategy Tester fill replaces the trade list as the Monte Carlo source');
  else fail('stAutofillPerf does not clear window.__perfSource');
  if (/\['trades', 'winRate', 'avgWin', 'avgLoss'\]\.forEach[\s\S]{0,200}addEventListener\('input'[\s\S]{0,200}__perfSource = null/.test(indexHtml)) ok('typing your own numbers drops the trade list as the Monte Carlo source');
  else fail('editing a Performance field by hand leaves the trade list as the Monte Carlo source');

  /* Task 5: payload and direction audit */
  if (/auditPayloads\(inp\.alerts\)/.test(gapUi) && !/auditPayloads\(state\.alertsAll\)/.test(gapUi)) ok('the payload audit reads only the selected alerts');
  else fail('the payload audit does not run on the selected alerts (inp.alerts)');
  const storeNote = 'Saving a report keeps both files, including these messages, in this browser.';
  if (gapUi.includes(storeNote)) ok('the Payload block carries the storage note');
  else fail('no storage note "' + storeNote + '" in the Payload block');
  if (/id="gapDirBtn"/.test(gapUi) && /suggestDirection\(/.test(gapUi) && /buildReport\([^)]*state\.direction\)/.test(gapUi)) ok('the direction mapper is offered, prefilled, and its mapping reaches buildReport');
  else fail('no Check direction button, no suggested mapping, or buildReport is not given state.direction');
  const samplesFn = (gapUi.match(/function loadSamples\(\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/state\.direction = \{ key: 'action', buy: 'buy', sell: 'sell' \}/.test(samplesFn)) ok('the sample confirms its own direction mapping (ruling R-5)');
  else fail('loadSamples does not apply the sample\'s own mapping');
  if (/direction: state\.direction/.test(gapUi) && /i\.direction \?\? null/.test(gapUi)) ok('a saved report keeps its direction, and an older one opens as not checked');
  else fail('saveReport/openReport do not carry direction, or an older report would not open');
  if (/\['all', 'ghost', 'phantom', 'duplicate', 'wrong-side'\]/.test(gapUi) && /'wrong-side': 1/.test(gapUi)) ok('the filter chips and the timeline know wrong-side');
  else fail('filter chips or MARK_ORDER miss wrong-side');
  if (/\.gap-status-wrong-side/.test(indexHtml) && /\.gap-mk-wrong-side/.test(indexHtml) && /tr\[data-status="wrong-side"\]/.test(indexHtml)) ok('wrong-side has its pill, row and timeline colour');
  else fail('no CSS for wrong-side');
  if (/counted as matched by time/.test(gapUi) && /on the wrong side/.test(gapUi)) ok('the card and the verdict sentence say a wrong-side signal still counts as matched (ruling R-4)');
  else fail('the wrong-side card or verdict sentence is missing');

  /* Stage 6 review fixes (UI) */
  const picker = (gapUi.match(/\$\('gapAlertPicker'\)\.addEventListener\('change'[\s\S]*?\n  \}\);/) || [''])[0];
  if (/state\.direction = null;/.test(picker)) ok('changing the alert selection drops the direction mapping (review C7)');
  else fail('the alert picker keeps a direction mapping made for other messages');
  if (/directionJudged === 0/.test(gapUi) && /checked no signal/.test(gapUi) && /alertAction\(/.test(gapUi)) ok('a mapping that judges nothing says so, and Check direction refuses values no message sends (review C2/C8/C13/C21)');
  else fail('a mapping that judged nothing still reads as a pass, or Check direction accepts values no message sends');
  if (/No trade in this file lost money/.test(gapUi) && /all\.wins === all\.count/.test(gapUi)) ok('a file with breakeven trades is not called "every trade is a win" (review C1/C16/C20)');
  else fail('sendToPerformance still says every trade is a win when some broke even');
  if (/toPrecision\(/.test((gapUi.match(/function sendToPerformance\(\) \{[\s\S]*?\n\}/) || [''])[0])) ok('small averages are not rounded to 0 before the break-even check (review C28)');
  else fail('sendToPerformance rounds small averages to 0');
  if (/These messages are empty/.test(gapUi)) ok('empty messages are not called plain text (review C5/C18/C24)');
  else fail('empty messages are still described as plain text');
  if (/Alerts went to ' \+ a\.tickers\.length \+ ' tickers/.test(gapUi)) ok('a ticker tie is reported without naming an outlier (review C6)');
  else fail('no wording for a tie between tickers');
  if (/Max drawdown, in trade order/.test(gapUi) && !/in file order/.test(gapUi)) ok('the drawdown row names the order it uses (review C17)');
  else fail('the drawdown row still says "in file order"');
  if (/--wrong:#/.test(indexHtml) && /\.gap-mk-wrong-side\{fill:var\(--wrong\)/.test(indexHtml) && /--wrong:#[0-9A-Fa-f]{6};background:#fff/.test(indexHtml)) ok('wrong-side has its own colour, also in print (review C23)');
  else fail('wrong-side still shares the brand green, or has no print colour');
  if (/#perfAutoChip\{[^}]*white-space:normal/.test(indexHtml) && /\.gap-keys\{[^}]*overflow-wrap:anywhere/.test(indexHtml)) ok('the Performance chip and long payload values wrap on a phone (review C25/C29)');
  else fail('the chip or payload values are still clipped at 375 px');
  const autofill2 = (indexHtml.match(/function stAutofillPerf\(\)\{[\s\S]*?\n  \}/) || [''])[0];
  if (/calcOut'\)\.style\.display = 'none'/.test(autofill2) && /calcErr'\)\.textContent = ''/.test(autofill2)) ok('a Strategy Tester fill clears results left from the trade list (review C9)');
  else fail('stAutofillPerf leaves older results or errors on screen');
  if (/\$\('gapDirBtn'\)\.focus\(\)/.test(gapUi) && /id="gapDirResult" role="status"/.test(gapUi)) ok('Check direction keeps focus on the mapper and announces the result (review C26)');
  else fail('Check direction drops focus or does not announce its result');
  const openFn = (gapUi.match(/function openReport\(key\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/gapRouteNote/.test(openFn)) ok('opening a saved report clears the routing note (review C10)');
  else fail('openReport leaves an older routing note on screen');
  if (/add them one at a time/.test(gapUi)) ok('two unrecognised files picked on a slot get a note that fits (review C19)');
  else fail('two unrecognised files on a slot are told to drop on their own slot');
  if (/report\.invalidJson/.test((gapUi.match(/function causesHtml\(report, captured = false\) \{[\s\S]*?\n\}/) || [''])[0])) ok('the causes block shows for broken JSON even with no ghost or phantom');
  else fail('causesHtml hides the A3/A6 group when nothing else is wrong');

  /* The docs describe what stage 6 added, in the app's own words */
  const reality = (docsHtml.match(/<section class="sec" id="reality">[\s\S]*?<\/section>/) || [''])[0];
  const edgeDoc = (docsHtml.match(/<section class="sec" id="edge">[\s\S]*?<\/section>/) || [''])[0];
  const docLines = [
    [reality, 'anywhere on the Reality tab', 'drop anywhere'],
    [reality, 'recognised by its column headers', 'routing by headers'],
    [reality, '#sample', 'the sample link'],
    [reality, 'Can explain your', 'grouped causes'],
    [reality, 'calculates once per bar close', 'the bar-close note'],
    [reality, 'My alert fires on entries only', 'the exit hint'],
    [reality, 'Wrong side', 'the wrong-side status'],
    [reality, 'Check direction', 'the direction mapper'],
    [reality, 'Saving a report keeps both files, including these messages, in this browser.', 'the storage note'],
    [edgeDoc, 'Check this edge', 'Check this edge'],
    [edgeDoc, 'Backtest without ghost trades', 'the second column'],
    [edgeDoc, 'Removing ghost trades does not reproduce what live did; phantom alerts have no P&amp;L in the backtest.', 'the caveat'],
    [edgeDoc, 'Starting capital', 'the capital field'],
  ];
  const missingDoc = docLines.filter(([sec, s]) => !sec.includes(s)).map(([, , what]) => what);
  if (!missingDoc.length && !/\bcaused?\b/i.test(reality.replace(/can cause/g, ''))) ok('docs.html describes every stage 6 feature (' + docLines.length + ' lines)');
  else fail('docs.html does not describe: ' + missingDoc.join(', '));
  if (/shared check link opens on the Check tab and runs the check/.test(docsHtml)) ok('docs say a shared link runs the check on arrival');
  else fail('docs do not say a shared link runs the check');

  /* Found during the stage 6 browser check: each gutter number is a block span inside a
     white-space:pre gutter, so a "\n" after it added a blank row and the numbers and issue
     dots drifted one row further from their code line on every line. */
  const gutter = (indexHtml.match(/function renderGutter\(\)\{[\s\S]*?\n\}/) || [''])[0];
  if (gutter && !/'<\/span>\\n'/.test(gutter) && /\.code-gutter \.gl\{display:block;/.test(indexHtml)) ok('each gutter number sits on its own code line (no newline after a block span)');
  else fail('renderGutter puts a newline after each block span, so line numbers drift from the code');
}

/* ---------- [11] Stage 7: Reality depth ---------- */
console.log('[11] Stage 7: Reality depth');
{
  const gapUi = readFileSync(join(SITE, 'gap', 'ui.js'), 'utf8');

  /* Task 1: delay distribution */
  if (/card\('Median delay', fmtDelay\(report\.delay \? report\.delay\.p50 : null\), (?:esc\()?delaySub\(report\.delay\)\)?\)/.test(gapUi)
    && /delayNotes\(report\.delay\)/.test(gapUi) && /fmtDelay\(r\.delaySec\)/.test(gapUi) && !/\bsecs\(/.test(gapUi)) ok('the median-delay card shows the spread, the notes explain it, and the table uses the same format');
  else fail('the delay card, notes or table do not use delayStats/fmtDelay');
  if (!/latency/i.test(gapUi)) ok('the Reality tab never calls a delay "latency"');
  else fail('gap/ui.js says "latency"');

  /* Task 2: TradingView's limits, the live window, the export reminder */
  const limits = await import(new URL('../site/gap/limits.js', import.meta.url));
  const limitLine = 'Only the last ' + limits.LOG_RETENTION_DAYS + ' days and the last ' + limits.TRIGGERS_PER_ALERT + ' triggers per alert are available.';
  /* With live capture the docs name the exported log, since captured alerts have other limits. */
  const docsLimitLine = 'In an exported Alerts log only the last ' + limits.LOG_RETENTION_DAYS + ' days and the last ' + limits.TRIGGERS_PER_ALERT + ' triggers per alert are available.';
  if (indexHtml.includes(limitLine) && docsHtml.includes(docsLimitLine)) ok('the app and the docs state the log limits from the same constants');
  else fail('index.html no longer says "' + limitLine + '", or docs.html no longer says "' + docsLimitLine + '"');
  const getInputs = (gapUi.match(/function getMatchInputs\(\) \{[\s\S]*?\n\}/) || [''])[0];
  const cmp = (gapUi.match(/function compare\(\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/liveWindow\(/.test(getInputs) && /matchSlots\(inp\.slots, inp\.compared/.test(cmp) && /buildReport\(inp\.slots, inp\.trades, inp\.compared/.test(cmp)
    && /auditPayloads\(inp\.alerts\)/.test(cmp)) ok('matching uses the live window; the message audit still reads every selected alert');
  else fail('getMatchInputs/compare do not use liveWindow and inp.compared, or the audit lost inp.alerts');
  if (/truncationNotes\(/.test(gapUi) && /before the live window/.test(gapUi)) ok('the report names alerts probably cut by the 100-trigger limit');
  else fail('no truncation note or before-window note in the report');
  if (/'text\/calendar;charset=utf-8'/.test(gapUi) && /id="gapIcsBtn"/.test(gapUi) && /id="gapIcsNote"[^>]*role="status"|role="status"[^>]*id="gapIcsNote"/.test(gapUi)
    && !/\bfetch\(|XMLHttpRequest|sendBeacon/.test(gapUi)) ok('the reminder is a calendar file made in the browser; nothing is sent');
  else fail('the reminder button, its status line or its Blob type is missing, or ui.js makes a network call');
  /* Stage 8: captured alerts were never in TradingView's log, so they get no reminder either. */
  if (/lastMeta\.reminder = lastMeta\.sample \|\| captureMeta \? null/.test(cmp)) ok('the sample report, and a report from captured alerts, show no export reminder');
  else fail('the sample report or a report from captured alerts would show an export reminder');
  if (/TradingView deletes alert triggers older than ' \+ LOG_RETENTION_DAYS \+ ' days\. Want PineCheck to keep them\?/.test(gapUi) && !/deletes this log after 30 days/.test(gapUi)) ok('the waitlist line says what TradingView deletes');
  else fail('the waitlist line still says TradingView deletes the whole log');
  if (/\.gap-reminder/.test((indexHtml.match(/@media print[\s\S]*?\n  \}/) || [''])[0]) || /:is\([^)]*\.gap-reminder[^)]*\)\{display:none !important;\}/.test(indexHtml)) ok('the reminder is not printed');
  else fail('the print rules do not hide .gap-reminder');

  /* Task 3: R9, request.security on another timeframe without [1] */
  if (!engine) fail('engine sandbox not available for R9');
  else {
    const head = '//@version=6\nindicator("t")\n';
    const r9 = (src) => engine.runAllChecks(head + src).filter((i) => i.ruleId === 'R9');
    const S = 'syminfo.tickerid';
    const positives = [
      ['a literal "D"', `x = request.security(${S}, "D", close)`, 3],
      ['lookahead_off', `x = request.security(${S}, "60", close, lookahead = barmerge.lookahead_off)`, 3],
      ['positional gaps_off', `x = request.security(${S}, "D", close, barmerge.gaps_off)`, 3],
      ['a partly offset expression', `x = request.security(${S}, "D", close[1] + close)`, 3],
      ['a half-offset tuple', `[h, l] = request.security(${S}, "D", [high[1], low])`, 3],
      ['named arguments', `x = request.security(symbol = ${S}, timeframe = "D", expression = close)`, 3],
      ['a multiline call', `x = request.security(${S},\n     "D",\n     close)`, 3],
      ['an inline input', `x = request.security(${S}, input.timeframe("240", "HTF"), close)`, 3],
      ['an input variable', `tf = input.timeframe("240", "HTF")\nx = request.security(${S}, tf, close)`, 4],
      ['an input defaulting to the chart', `tf = input.timeframe("", "HTF")\nx = request.security(${S}, tf, close)`, 4],
      ['a ternary timeframe', `x = request.security(${S}, timeframe.isintraday ? "D" : "W", close)`, 3],
      ['a string variable', `string tf = "W"\nx = request.security(${S}, tf, close)`, 4],
    ];
    const badPos = positives.filter(([, src, line]) => { const f = r9(src); return f.length !== 1 || f[0].line !== line; }).map(([n, src]) => n + ' -> ' + JSON.stringify(r9(src).map((f) => f.line)));
    if (!badPos.length) ok('R9 fires once, on the call line, in ' + positives.length + ' cases');
    else fail('R9 positives: ' + badPos.join('; '));
    const negatives = [
      ['close[1]', `x = request.security(${S}, "D", close[1])`],
      ['an offset call', `x = request.security(${S}, "D", ta.sma(close, 5)[1])`],
      ['an offset inside a call', `x = request.security(${S}, "D", ta.sma(close[1], 5))`],
      ['close[1] * 2', `x = request.security(${S}, "D", close[1] * 2)`],
      ['close[1] - close[2]', `x = request.security(${S}, "D", close[1] - close[2])`],
      ['an offset tuple', `[h, l] = request.security(${S}, "D", [high[1], low[1]])`],
      ['lookahead_on (R1)', `x = request.security(${S}, "D", close, lookahead = barmerge.lookahead_on)`],
      ['positional lookahead_on', `x = request.security(${S}, "D", close, barmerge.gaps_off, barmerge.lookahead_on)`],
      ['a variable lookahead', `x = request.security(${S}, "D", close, lookahead = la)`],
      ['gaps_on', `x = request.security(${S}, "D", close, gaps = barmerge.gaps_on)`],
      ['the chart timeframe ""', `x = request.security(${S}, "", close)`],
      ['timeframe.period', `x = request.security(${S}, timeframe.period, close)`],
      ['timeframe.main_period', `x = request.security(${S}, timeframe.main_period, close)`],
      ['a variable holding timeframe.period', `tf = timeframe.period\nx = request.security(${S}, tf, close)`],
      ['a reassigned variable', `var tf = "D"\nif bar_index > 5\n    tf := "W"\nx = request.security(${S}, tf, close)`],
      ['a function parameter', `f(tf) => request.security(${S}, tf, close)\nx = f("D")`],
      ['request.security_lower_tf', `x = request.security_lower_tf(${S}, "1", close)`],
      ['a comment', `// x = request.security(${S}, "D", close)\nplot(close)`],
    ];
    const badNeg = negatives.filter(([, src]) => r9(src).length).map(([n]) => n);
    if (!badNeg.length) ok('R9 stays silent in ' + negatives.length + ' safe or unknowable cases');
    else fail('R9 fires on: ' + badNeg.join(', '));
    const r1 = engine.runAllChecks(head + `x = request.security(${S}, "D", close, lookahead = barmerge.lookahead_on)`);
    if (r1.filter((i) => i.ruleId === 'R1').length === 1 && !r1.some((i) => i.ruleId === 'R9')) ok('lookahead_on is R1\'s case alone');
    else fail('lookahead_on does not give exactly one R1 and no R9');
    const one = r9(`x = request.security(${S}, "D", close)`)[0] || {};
    const varF = r9(`string tf = "W"\nx = request.security(${S}, tf, close)`)[0] || {};
    if (one.severity === 'warning' && one.category === 'repaint'
      && one.title === 'request.security without [1]: repaints if this timeframe is higher than the chart'
      && /This call reads timeframe "D" with lookahead off/.test(one.detail) && /If this timeframe is higher than the chart/.test(one.detail)
      && !/\bcaused\b/i.test(one.detail) && /close\[1\], lookahead = barmerge\.lookahead_on/.test(one.fix)
      && one.tfSec === 86400 && /timeframe "W"/.test(varF.detail) && varF.tfSec === 604800) ok('R9 is a conditional warning with the safe pattern as its fix, and knows its timeframe');
    else fail('R9 title, detail, fix, severity or tfSec is wrong: ' + JSON.stringify({ s: one.severity, t: one.title, tf: one.tfSec, w: varF.tfSec }));
    const inEmpty = r9(`tf = input.timeframe("", "HTF")\nx = request.security(${S}, tf, close)`)[0] || {};
    if (/its default is the chart's own/.test(inEmpty.detail || '') && inEmpty.tfSec === null) ok('an input defaulting to the chart says so and has no known timeframe');
    else fail('the input("") R9 detail or tfSec is wrong');
    /* Review fixes: an un-offset series anywhere fires; an offset call wrapped in arithmetic does not */
    const morePos = [`x = request.security(${S}, "D", close > close[1])`, `x = request.security(${S}, "D", close + close[1])`,
      `x = request.security(${S}, "D", ta.rsi(close, 14) - ta.rsi(close, 14)[1])`];
    const moreNeg = [`x = request.security(${S}, "D", ta.sma(close, 5)[1] * 2)`, `x = request.security(${S}, "D", math.round(ta.sma(close, 5)[1]))`,
      `x = request.security(${S}, "D", ta.rsi(close, 14)[1] / 100)`, `x = request.security(${S}, "D", ta.ema(close, 20)[1] > ta.ema(close, 50)[1] ? 1 : 0)`,
      `x = request.security(${S}, "D", close[barstate.isrealtime ? 1 : 0])`,
      `tf = "D"\nf(tf) => request.security(${S}, tf, close)\nv = f("5")`];
    const posBad = morePos.filter((src) => r9(src).length !== 1);
    const negBad = moreNeg.filter((src) => r9(src).length);
    if (!posBad.length && !negBad.length) ok('R9 judges every built-in series, sees offsets inside calls, and skips a shadowed parameter');
    else fail('R9 offset/parameter cases wrong: misses ' + posBad.length + ', false ' + negBad.map((x) => x.split('", ')[1] || x).join(' ; '));
    const commented = r9(`tf = "1" // one minute\nx = request.security(${S}, tf, close)`)[0] || {};
    const namedDef = r9(`tf = input.timeframe(title = "HTF", defval = "D")\nx = request.security(${S}, tf, close)`)[0] || {};
    const inp240 = r9(`x = request.security(${S}, input.timeframe("240", "HTF"), close)`)[0] || {};
    if (/timeframe "1"/.test(commented.detail || '') && commented.tfSec === 60 && /default "D"/.test(namedDef.detail || '') && inp240.tfSec === null) ok('R9 reads a commented literal and a named defval; an input keeps no fixed timeframe');
    else fail('R9 comment/defval/input tfSec wrong: ' + JSON.stringify([commented.tfSec, (namedDef.detail || '').slice(0, 60), inp240.tfSec]));
    const cm = indexHtml.match(/const CLEAN_EXAMPLE\s*=([\s\S]*?';)(?=\s*\r?\n)/);
    const cleanSrc = cm ? vm.runInContext('(' + cm[1].replace(/;$/, '') + ')', engine, { timeout: 5000 }) : '';
    const cleanR9 = !cleanSrc || engine.runAllChecks(cleanSrc).some((i) => i.ruleId === 'R9');
    if (!cleanR9) ok('the clean example has no R9');
    else fail('the clean example fires R9');
  }
  /* Task 4a: every value from a row is escaped or a number before it reaches markup */
  const tableFn = (gapUi.match(/function tableHtml\(report[\s\S]*?\n\}/) || [''])[0];
  const tlFn = (gapUi.match(/function timelineHtml\(report[\s\S]*?\n\}/) || [''])[0];
  if (/esc\(r\.kind\)/.test(tableFn) && (tableFn.match(/esc\(r\.status\)/g) || []).length >= 3 && /r\.tradeNos\.map\(Number\)/.test(tableFn)
    && /Number\(r\.alerts\)/.test(tableFn) && /esc\(k\.status\)/.test(tlFn) && /r\.tradeNos\.map\(Number\)/.test(tlFn)
    && !/r\.tradeNos\.join/.test(tableFn + tlFn)) ok('the event table and timeline escape every row value');
  else fail('tableHtml/timelineHtml put a row value into markup without esc() or Number()');
  /* Stage 8 added `captured` to two of them: a report from captured alerts words a ghost differently. A snapshot never passes it. */
  if (/function verdictHtml\(report, captured = false\)/.test(gapUi) && /function cardsHtml\(report, meta\)/.test(gapUi) && /function notesHtml\(report, meta\)/.test(gapUi)
    && /function tableHtml\(report, fmtCell = fmtUtc, timeHead = 'Time \(UTC\)'\)/.test(gapUi) && /function timelineHtml\(report, fmtMark = utcMark, captured = false\)/.test(gapUi)) ok('the report is built from parts a snapshot can reuse');
  else fail('reportHtml is not split into verdict, cards, notes, table and timeline parts');

  /* Task 4: shared snapshot links */
  const shareJs = readFileSync(join(SITE, 'gap', 'share.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  if (!/\bfetch\(|XMLHttpRequest|sendBeacon|\bdocument\.|\bwindow\.|localStorage|\bBuffer\b/.test(shareJs)) ok('share.js is pure: no DOM, no network, no storage');
  else fail('share.js reaches the DOM, the network, storage or Buffer');
  if (/const DEEP_LINK = \/\^#\(\?:code=\.\+\|snap=\.\+\|sample\|gap\)\$\//.test(indexHtml) && /<div id="gapOut" hidden><\/div>\s*<div id="gapSnap" hidden><\/div>/.test(indexHtml)) ok('a #snap= link skips the splash and has its own container');
  else fail('DEEP_LINK does not include snap=, or #gapSnap is missing after #gapOut');
  const sender = [
    'Share this report as a link', 'Hide alert names', 'Hide P&amp;L amounts', 'Hide dates and times (show time since the first event)',
    'The link carries the counts, the event table and the report settings. It never carries your files, alert messages, the Ticker column or your script. Alert names, if you show them, go in exactly as you wrote them, and a name can contain a ticker.',
    'With dates hidden, the link still holds the time between events and the trade numbers.',
    "Anyone who has the link can read what is in it, and so can your clipboard history, your browser's synced history and any app you paste it into. Browsers do not send the part of a link after # to a web server, so PineCheck's server never receives the report.",
  ];
  const missingSender = sender.filter((s) => !gapUi.includes(s));
  if (!missingSender.length && /id="gapShareBtn"[^>]*aria-expanded="false"[^>]*aria-controls="gapSharePanel"/.test(gapUi) && /id="gapShareNote"[^>]*role="status"/.test(gapUi)
    && /encodeSnapshot\(lastReport, lastMeta, \{ redact, baseUrl: location\.origin \+ location\.pathname \}\)/.test(gapUi)) ok('the share panel says what a link carries and who can read it');
  else fail('share panel copy or wiring missing: ' + missingSender.join(' | ').slice(0, 200));
  const recipient = [
    "This report was computed in the sender's browser and was not verified by PineCheck. Anyone can edit a link, so treat these numbers as the sender's claim.",
    'It cannot be compared again, cannot look for causes in a script, cannot check alert messages or direction, cannot be saved to your Library, and cannot be sent to Performance with Check this edge.',
    'This snapshot link is longer than 8,000 characters, so it was not opened.',
    'This snapshot link holds more data than a snapshot can, so it was not opened.',
    'This snapshot link is damaged or incomplete, so it could not be opened. Ask for the link again.',
    'This browser cannot open compressed snapshot links. Open it in a current version of Chrome, Edge, Firefox or Safari.',
    'This snapshot was made by a newer version of PineCheck. Reload the page and open the link again.',
    'Close snapshot and use your own files',
  ];
  const missingRecipient = recipient.filter((s) => !gapUi.includes(s));
  if (!missingRecipient.length) ok('a snapshot says it is the sender\'s claim, what it cannot do, and why it did not open');
  else fail('snapshot view copy missing: ' + missingRecipient.join(' | ').slice(0, 200));
  const initFn = (gapUi.match(/function init\(\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/wantsSnap\(\)/.test(initFn) && /if \(wantsSnap\(\)\) openSnapshotFromHash\(\);\s*else \{/.test(initFn) && /AbortController/.test(gapUi) && /snapToken/.test(gapUi)
    && !/location\.hash\s*=\s*['"]#snap/.test(gapUi) && !/replaceState\([^)]*snap/.test(gapUi)) ok('a snapshot never loads the sample, cancels a stale decode, and never writes a #snap= URL');
  else fail('init/openSnapshotFromHash do not guard the sample, the token or the sender URL');
  if (/:is\(#gapOut, ?#gapSnap\)|#gapSnap/.test((indexHtml.match(/@media print[\s\S]*?\n  \}/) || [''])[0]) && /#panel-reality\.is-snapshot/.test(indexHtml)) ok('a snapshot prints like a report and hides the file inputs');
  else fail('no print or is-snapshot CSS for #gapSnap');
  if (/id="privacy-snapshots"/.test(docsHtml) && /not verified by PineCheck/.test(docsHtml) && /8,000 characters/.test(docsHtml) && /after the #/.test(docsHtml)
    && /(?:<b>)?Share snapshot(?:<\/b>)? copies a read-only link to this report; see <a href="#privacy">Privacy<\/a>\./.test(docsHtml)) ok('the privacy docs describe snapshot links');
  else fail('docs.html lacks the snapshot privacy paragraph or the #reality line');

  /* Review fixes in the snapshot view */
  const snapFn = (gapUi.match(/function snapshotHtml\(report, meta\) \{[\s\S]*?\n\}/) || [''])[0];
  if (/class="gap-snap-names"/.test(snapFn) && !/\\u201c|“/.test(snapFn)) ok('names from a link render as separate chips, so they cannot fake PineCheck text');
  else fail('snapshot names are still joined inside curly quotes');
  if (/The sender chose to show ' \+ andList\(shown\)/.test(snapFn) && /no P&amp;L amounts/.test(snapFn)) ok('the snapshot says what was shown and when a report has no P&L');
  else fail('the snapshot P&L sentence can claim P&L amounts were shown');
  if (/const inSnapshot = \(\) => !!snapAbort \|\| !\$\('gapSnap'\)\.hidden/.test(gapUi)) ok('a failed snapshot link is closed by a file drop, the sample or another hash');
  else fail('inSnapshot ignores a visible snapshot error');

  /* Task 5: docs describe the delay figures, the 100-trigger note and the reminder */
  const realityDoc = (docsHtml.match(/<section class="sec" id="reality">[\s\S]*?<\/section>/) || [''])[0];
  const s7docs = [
    ["TradingView's fire time", 'the delay definition'], ['9 in 10', 'the delay spread'], ['not always lag', 'the bar-open caveat'],
    ['oldest kept trigger', 'the truncation note'], ['calendar file (.ics)', 'the export reminder'], ['21:00 UTC', 'the cleanup time'],
  ].filter(([s]) => !realityDoc.includes(s)).map(([, what]) => what);
  if (!s7docs.length && !/between a signal's bar and its alert/.test(realityDoc)) ok('the Reality docs describe the delay figures, the 100-trigger note and the reminder');
  else fail('docs #reality does not describe: ' + s7docs.join(', ') + (/between a signal's bar and its alert/.test(realityDoc) ? ' (old median-delay line still there)' : ''));

  const edge = (indexHtml.match(/function renderEdgeFlags\(input\)\{[\s\S]*?\n\}/) || [''])[0];
  if (/can differ from live/.test(edge) && !/looks better than live/.test(edge) && /if a request\.security timeframe is higher than the chart/.test(edge)) ok('the Edge repaint flag says a backtest can differ from live, and conditions R9');
  else fail('the Edge repaint flag still says "looks better than live", or does not condition R9');
}

/* ---------- [12] Stage 8: installable app ---------- */
console.log('[12] Stage 8: installable app');
{
  let swJs = '';
  try { swJs = readFileSync(join(SITE, 'sw.js'), 'utf8'); } catch { swJs = ''; }
  const swCode = swJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  /* The worker's behaviour is tested in tests/sw.test.mjs. These anchors pin how it is wired in. */
  if (/if \(window\.parent === window && 'serviceWorker' in navigator && \/\^https\?:\$\/\.test\(location\.protocol\)\)[\s\S]{0,200}try \{ navigator\.serviceWorker\.register\('sw\.js'\)\.catch\(\(\) => \{\}\); \} catch/.test(indexHtml)) ok('the app registers sw.js only over http(s), never inside a frame, and a refusal cannot throw');
  else fail('index.html does not register sw.js behind the http(s), frame and try/catch guards');

  if (/<meta name="apple-mobile-web-app-title" content="PineCheck">/.test(indexHtml)) ok('the Home Screen label on iPhone is "PineCheck"');
  else fail('index.html has no apple-mobile-web-app-title');

  let killSwitch = '';
  try { killSwitch = readFileSync(join(SITE, '..', 'docs', 'recovery', 'sw-kill-switch.js'), 'utf8'); } catch { killSwitch = ''; }
  if (/docs\/recovery\/sw-kill-switch\.js/.test(swJs) && /skipWaiting\(\)/.test(killSwitch) && /registration\.unregister\(\)/.test(killSwitch) && /caches\.delete/.test(killSwitch)
    && /remove the registration/i.test(killSwitch)) ok('sw.js points to a complete recovery worker in docs/recovery');
  else fail('the recovery worker is missing or incomplete, or sw.js does not point to it');

  const others = ['home.html', 'pricing.html', 'docs.html', 'login.html', 'demo.html']
    .filter((f) => /serviceWorker|rel="manifest"/.test(readFileSync(join(SITE, f), 'utf8')));
  if (!others.length) ok('only the app registers the worker and links the manifest');
  else fail('a page other than the app registers a worker or links the manifest: ' + others.join(', '));

  if (swJs && !/https?:\/\//.test(swCode) && !/importScripts/.test(swCode)) ok('the service worker names no other host and imports nothing');
  else fail('sw.js is missing, names another host or imports a script');

  /* Install entry: hidden until the browser offers an install, hidden again once installed. */
  const install = (indexHtml.match(/\(function initInstall\(\)\{[\s\S]*?\n\}\)\(\);/) || [''])[0];
  if (/<button class="flyout-item" id="installBtn" type="button" role="menuitem" hidden>/.test(indexHtml)
    && /\.flyout-item\[hidden\]\{display:none;\}/.test(indexHtml)
    && /addEventListener\('beforeinstallprompt'[\s\S]*?btn\.hidden = false/.test(install)
    && /addEventListener\('appinstalled'[\s\S]*?btn\.hidden = true/.test(install)
    && /\.prompt\(\)/.test(install)) ok('"Install app" is hidden until the browser offers it and after the app is installed');
  else fail('the install entry is missing, starts visible, or does not follow beforeinstallprompt / appinstalled');

  /* A visitor with no profile chip cannot reach our entry, so the browser's own promotion is
     left alone for them. Focus goes back to the menu button before the entry hides itself. */
  if (/if \(profileChipWrap\.classList\.contains\('show'\)\) e\.preventDefault\(\);/.test(install) && !/^\s*e\.preventDefault\(\);/m.test(install)
    && /document\.getElementById\('profileChip'\)\.focus\(\);[\s\S]{0,80}btn\.hidden = true/.test(install)) ok('the browser\'s own install promotion is held back only when ours can be reached, and focus is not dropped');
  else fail('initInstall cancels the browser\'s promotion for everyone, or drops keyboard focus when the entry hides');

  /* Docs: how to install, and what offline does and does not cover. */
  const installDoc = (docsHtml.match(/<section class="sec" id="install">[\s\S]*?<\/section>/) || [''])[0];
  const missing = [
    ['Add to Home Screen', 'the iPhone steps'], ['Install app', 'the menu entry'], ['<b>Add to home screen</b>, then <b>Install</b>', 'both Android steps'],
    ['Open the app first', 'that the steps work from the app, not from the guide'], ['Chrome, Edge or Safari', 'which browsers can install'],
    ['for as long as the browser keeps it', 'that the offline copy is not forever'], ['after seven days', 'when Safari deletes the copy'],
    ['every file is checked against it', 'that online use is never stale'], ['only when the server cannot be reached', 'when the saved copy is used'],
    ['keeps its own storage', 'the iPhone storage note'], ['no app store', 'that no store is involved'],
  ].filter(([s]) => !installDoc.includes(s)).map(([, what]) => what);
  const untrue = ['always the latest version', 'every file comes from the server', 'only when there is no network', 'opens without a network after one visit'].filter((s) => installDoc.includes(s));
  if (!missing.length && !untrue.length && /<a href="#install"/.test(docsHtml)) ok('the docs explain installing and offline use, without the sentences that were not literally true');
  else fail('docs #install is missing, does not cover: ' + (missing.join(', ') || 'nothing') + ', or still says: ' + (untrue.join(' | ') || 'nothing'));

  let rootPkg = {};
  try { rootPkg = JSON.parse(readFileSync(join(SITE, '..', 'package.json'), 'utf8')); } catch { rootPkg = {}; }
  if (/tests\/sw\.test\.mjs/.test((rootPkg.scripts || {}).test || '')) ok('npm test runs the service worker tests');
  else fail('package.json "test" does not run tests/sw.test.mjs');
}

/* ---------- [13] Stage 8: capture server ---------- */
console.log('[13] Stage 8: capture server');
{
  /* Behaviour is tested in tests/server.test.mjs. These anchors pin what a test cannot see. */
  const SERVER = join(SITE, '..', 'server');
  let files = [];
  try { files = readdirSync(SERVER).filter((f) => f.endsWith('.mjs')); } catch { files = []; }
  const foreign = [];
  for (const f of files) {
    const text = readFileSync(join(SERVER, f), 'utf8');
    for (const m of text.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)) if (!/^(node:|\.\/)/.test(m[1])) foreign.push(f + ' imports ' + m[1]);
    if (/\brequire\(|\bimport\(/.test(text)) foreign.push(f + ' loads a module at run time');
  }
  let rootPkg = {};
  try { rootPkg = JSON.parse(readFileSync(join(SITE, '..', 'package.json'), 'utf8')); } catch { rootPkg = {}; }
  /* The site pins its static file server so a deploy does not download it at startup (the 502
     of §11i). That is a site dependency: the capture server itself still has none. */
  const deps = Object.keys(rootPkg.dependencies || {});
  if (files.length >= 5 && !foreign.length && deps.every((d) => d === 'serve')) ok('the capture server has no dependencies: every import is a Node built-in or its own file');
  else fail('the capture server is missing or has a dependency: ' + (foreign.join(', ') || (deps.some((d) => d !== 'serve') ? 'package.json lists dependencies beyond the site static server: ' + deps.join(', ') : 'server/ has fewer than 5 modules')));

  /* The server refuses to start below Node 20.10 (the flush option). The host should not pick one. */
  if (/^>=\s*20\.10(\.0)?$/.test(String((rootPkg.engines || {}).node || '').trim())) ok('package.json asks the host for Node 20.10 or newer');
  else fail('package.json has no "engines": {"node": ">=20.10"}, so a host may start the capture server on a Node that ignores flush');
  if (/tests\/server\.test\.mjs/.test((rootPkg.scripts || {}).test || '')) ok('npm test runs the capture server tests');
  else fail('package.json "test" does not run tests/server.test.mjs');

  /* The 502 during deploys (§11i): `npx --yes serve` downloaded the static server at startup,
     and traffic reached the new process before it listened. The start command must run the
     pinned copy that was installed at build time. */
  const startCmd = (rootPkg.scripts || {}).start || '';
  if (/^\d+\.\d+\.\d+$/.test((rootPkg.dependencies || {}).serve || '') && /^serve site /.test(startCmd) && !/\bnpx\b/.test(startCmd)) ok('the site static server is pinned and installed at build time, so startup downloads nothing');
  else fail('package.json must pin an exact "serve" version in dependencies and start with it ("serve site ..."), not with npx: ' + startCmd);

  /* The server reads nothing from site/, and the site's start command does not start it. */
  const serverText = files.map((f) => readFileSync(join(SERVER, f), 'utf8')).join('\n');
  if (files.length && !/['"`][^'"`]*\bsite\//.test(serverText) && !/server\/server\.mjs/.test((rootPkg.scripts || {}).start || '')) ok('the capture server serves no site file, and the site\'s start command does not start it');
  else fail('the capture server touches site/, or package.json "start" now starts it');
}

/* ---------- [14] Stage 8: live capture in the app ---------- */
console.log('[14] Stage 8: live capture in the app');
{
  const GAP = join(SITE, 'gap');
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const mods = readdirSync(GAP).filter((f) => f.endsWith('.js'));
  const code = Object.fromEntries(mods.map((f) => [f, strip(readFileSync(join(GAP, f), 'utf8'))]));
  let configJs = '';
  try { configJs = readFileSync(join(SITE, 'config.js'), 'utf8'); } catch { configJs = ''; }
  const captureUrl = (configJs.match(/captureUrl:\s*'([^']*)'/) || [null, null])[1];

  /* R8-14: one module sends requests, to one address, and never a file. */
  const senders = mods.filter((f) => /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(code[f]));
  const client = code['capture-client.js'] || '';
  if (senders.join() === 'capture-client.js' && /fetch\(captureBase\(\) \+ path,/.test(client) && (client.match(/\bfetch\(/g) || []).length === 1
    && !/https?:\/\//.test(client) && !/FormData|\.text\(\)|File\b|Blob\b|alertsText|tradesText/.test(client)
    && /credentials: 'omit'/.test(client) && /referrerPolicy: 'no-referrer'/.test(client)) ok('only capture-client.js sends requests: one fetch, to the capture address, with no cookie, no referrer and no file');
  else fail('a gap module other than capture-client.js sends a request, or capture-client.js can reach another address or carry a file: ' + (senders.join(', ') || 'no sender found'));

  /* The block does not exist, and nothing is asked, unless the site names a capture server
     and the user opens the block. */
  const gapUi = code['ui.js'] || '';
  const initCap = (gapUi.match(/function initCapture\(\) \{[\s\S]*?\n\}/) || [''])[0];
  /* Every call that reaches the server, or reads the stored code, must sit in a place that runs
     only after the block was opened: inside a cap* function or the click handler, and inside
     initCapture only after the line that returns when the block is being closed. The function
     a call sits in is the nearest `function` that starts a line above it. */
  const lines = gapUi.split(/\r?\n/);
  const misplaced = [];
  let owner = '(module top)';
  let afterOpen = false;
  for (const line of lines) {
    const def = line.match(/^(?:async )?function (\w+)\(/);
    if (def) { owner = def[1]; afterOpen = false; }
    else if (/^\S/.test(line) && !/^[})]/.test(line)) { owner = '(module top)'; }
    if (owner === 'initCapture' && /if \(!opening\) \{/.test(line)) afterOpen = 'in-close';
    if (owner === 'initCapture' && afterOpen === 'in-close' && /^\s+return;/.test(line)) afterOpen = true;
    const calls = line.match(/\b(inboxInfo|listEvents|createInbox|rotateHook|removeInbox|capRead|capDo)\(/g) || [];
    for (const c of calls) {
      const name = c.slice(0, -1);
      if (def && def[1] === name) continue; /* its own definition */
      const fine = /^cap[A-Z]/.test(owner) || owner === 'onCaptureClick' || (owner === 'initCapture' && afterOpen === true);
      if (!fine) misplaced.push(name + ' in ' + owner);
    }
  }
  if (/<div class="gap-capture" id="gapCapture" hidden>/.test(indexHtml) && /<div class="gap-capture-panel" id="gapCapturePanel" hidden>/.test(indexHtml)
    && /if \(!captureBase\(\) \|\| !\$\('gapCapture'\)\) return;/.test(initCap)
    && !misplaced.length && /capRead\(\)/.test(initCap) && /capDo\(capRefresh\)/.test(initCap)
    && (gapUi.match(/localStorage\.getItem\(CAP_STORE/g) || []).length === 1 && /function capRead\(\) \{[\s\S]*?localStorage\.getItem\(CAP_STORE/.test(gapUi)) ok('the capture block is hidden without a capture address, and reads storage and asks the server only when it is opened');
  else fail('the capture block can show without a capture address, or reads its code or asks the server before it is opened: ' + (misplaced.join(', ') || 'see initCapture'));

  /* The status line is one element that stays in the page; the part that is rebuilt is beside it. */
  if (/<div id="gapCaptureBody" tabindex="-1"><\/div>\s*<p class="gap-note gap-capture-note" id="gapCapNote" role="status"><\/p>/.test(indexHtml)
    && /function capSay\(text\) \{[\s\S]*?\$\('gapCapNote'\)\.textContent = text;/.test(gapUi) && !/id="gapCapNote"/.test(gapUi)) ok('the capture status line is a live region that is not rebuilt with the block');
  else fail('the capture status line is rebuilt with the block, so a screen reader does not hear it');

  /* A 404 is not proof that the inbox is gone: the code is cleared only by the user, or after a 204. */
  const failFn = (gapUi.match(/function capFail\(r\) \{[\s\S]*?\n\}/) || [''])[0];
  const delFn = (gapUi.match(/async function capDelete\(\) \{[\s\S]*?\n\}/) || [''])[0];
  if (failFn && !/cap\.code = null|capWrite\(\)/.test(failFn) && /if \(r\.status !== 204\) \{ capFail\(r\); return; \}/.test(delFn)
    && /function capForget\(\) \{[\s\S]*?cap\.code = null/.test(gapUi)) ok('a 404 keeps the stored code, and "Deleted" is said only after the server said so');
  else fail('a 404 erases the stored code, or "Deleted" is said without a 204');

  /* A report from captured alerts or Pine-exported trades cannot be shared as a link: the link could not carry its notes. */
  if (/const noShare = !!\(meta\.capture \|\| meta\.tradesCapture\);/.test(gapUi)
    && /\(noShare \? '' : '<button class="btn ghost small" id="gapShareBtn"/.test(gapUi)
    && /if \(!noShare\) html \+= '<div id="gapSharePanel"/.test(gapUi)) ok('Share snapshot is not offered for a report from captured alerts or Pine-exported trades');
  else fail('a report from captured alerts or Pine-exported trades can be shared as a snapshot that drops its capture notes');

  /* The code never reaches a URL, a saved report or a snapshot link. */
  const shareJs = code['share.js'] || '';
  const saveFn = (gapUi.match(/function saveReport\(btn\) \{[\s\S]*?\n\}/) || [''])[0];
  if (!/cap\.code|readKey|hookId|capIds/.test(shareJs + saveFn) && !/location\.(hash|href|search)[^;\n]*cap\.code|history\.[a-zA-Z]+\([^)]*cap\.code/.test(gapUi)) ok('the connection code is not written into a saved report, a snapshot link or the address bar');
  else fail('the connection code can reach a saved report, a snapshot link or a URL');

  /* What changes for captured alerts (spec B-4). */
  const b4 = [
    [/cap \? liveWindow\(alerts, state\.alertsAll, Infinity\)/, 'no 100-trigger rule'],
    [/windowEnd: cap \? Math\.max\(w\.windowEnd, cap\.loadedAt\)/, 'the window runs to the load'],
    [/markUnrecorded\(inp\.slots, match\.status, gaps, inp\.offsetSec, tol\)/, 'signals in a gap are left out'],
    [/if \(GAP_WAITLIST_URL && !meta\.capture\)/, 'no waitlist line'],
    [/n === DELAY_DEF \? CAPTURE_DELAY_DEF : n/, 'the delay definition'],
    [/c \? captureLimitLine\(c\.since, fmtUtc\) : LOG_LIMIT_LINE/, 'the limits line'],
    [/c \? CAPTURE_GHOST_LINE : LOG_GHOST_LINE/, 'the ghost line'],
  ].filter(([re]) => !re.test(gapUi)).map(([, what]) => what);
  if (!b4.length && /<span id="gapLimitLog">Only the last 30 days and the last 100 triggers per alert are available\.<\/span>/.test(indexHtml)
    && /const LOG_LIMIT_LINE = 'Only the last 30 days and the last 100 triggers per alert are available\.';/.test(gapUi)) ok('captured alerts get their own rules and wording, and a dropped file keeps the old ones');
  else fail('the Reality tab treats captured alerts like an exported log: ' + (b4.join(', ') || 'the limits line in the page and in ui.js differ'));

  /* B-5: the pages never deny a feature that is on, and never describe one that is off. */
  const pages = ['index.html', 'home.html', 'pricing.html', 'docs.html', 'login.html', 'demo.html'];
  const SENTENCE = 'Live capture is optional.';
  const BLANKET = [/Everything runs in your browser/i, /Nothing is uploaded\./, /nothing is ever uploaded/i, /no server upload/i, /never uploaded to a server/i, /there is no server component/i, /runs entirely in your browser/i, /No account, no upload/i,
    /It all runs in your browser/i, /and it never leaves your browser/i, /Coming next: a live history archive and drift alerts\. Not available yet\./, /"Only the last 30 days and the last 100 triggers per alert are available\."/, /no backend/i];
  const text = Object.fromEntries(pages.map((f) => [f, readFileSync(join(SITE, f), 'utf8')]));
  /* The README is checked for the phrases too; it does not need the capture sentence. */
  try { text['README.md'] = readFileSync(join(SITE, 'README.md'), 'utf8'); pages.push('README.md'); } catch { /* no README */ }
  if (captureUrl === '') {
    const early = pages.filter((f) => text[f].includes(SENTENCE));
    if (!early.length) ok('capture is switched off, and no page describes it');
    else fail('a page describes live capture while captureUrl is empty: ' + early.join(', '));
  } else if (typeof captureUrl === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(captureUrl)) {
    const silent = pages.filter((f) => f !== 'demo.html' && f !== 'README.md' && !text[f].includes(SENTENCE));
    const denying = pages.flatMap((f) => BLANKET.filter((re) => re.test(text[f])).map((re) => f + ' ' + re));
    if (!silent.length && !denying.length) ok('capture is switched on, and every page says so and none denies it');
    else fail('capture is switched on but ' + (silent.length ? 'these pages do not mention it: ' + silent.join(', ') + '. ' : '') + (denying.length ? 'These lines deny it: ' + denying.join('; ') : ''));
  } else {
    fail('config.js has no captureUrl, or it is not a bare https address: ' + captureUrl);
  }

  /* Stage 8, Part C: Backtest from Pine stays inside the single capture client and docs match. */
  const btMod = code['backtest-capture.js'] || '';
  const docsText = text['docs.html'] || '';
  if (btMod && /splitInboxEvents\(/.test(gapUi) && /async function capLoadBacktest\(/.test(gapUi)
    && docsText.includes('id="backtest-from-pine"') && docsText.includes('never your script source')) ok('Backtest from Pine (Stage 8C) is wired through the existing capture inbox and documented');
  else fail('Backtest from Pine wiring or docs (#backtest-from-pine / privacy note) is incomplete');
}

/* ---------- summary ---------- */
console.log('');
if (failures.length) {
  console.error(`FAIL: ${failures.length} regression(s).`);
  process.exit(1);
} else {
  console.log('PASS: all regression anchors hold.');
}
