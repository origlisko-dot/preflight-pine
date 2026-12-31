// Live capture, end to end, in a real Chrome (headless). Stage 8 spec line B15.
//
//   node tests/browser/capture-check.mjs
//
// Not part of `npm test`: it needs Chrome (set CHROME to its path if it is not in the default
// Windows place) and `npx serve`. It serves a COPY of site/ with captureUrl filled in, runs the
// capture server in this process with a clock it moves (so the sample's alerts can be delivered
// at their own times), and drives the Live capture block like a user. Nothing in the repo is
// changed; the copy, the storage folder and the browser profile are made under the system temp
// folder (a short path: a deep one breaks Chrome's Cache Storage on Windows) and removed.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, rmSync, writeFileSync, readFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(join(REPO, p)).href);
const { createStore } = await imp('server/store.mjs');
const { createServer } = await imp('server/server.mjs');
const { parseCsv } = await imp('site/gap/csv.js');
const { parseAlerts } = await imp('site/gap/parse-alerts.js');
const { parseTrades } = await imp('site/gap/parse-trades.js');
const { SAMPLE_ALERTS_CSV, SAMPLE_TRADES_CSV } = await imp('site/gap/samples.js');

const COPY = join(tmpdir(), 'pc-site-' + process.pid);
const DATA = join(tmpdir(), 'pc-cap-' + process.pid);
const SHOTS = process.env.SHOTS_DIR || join(tmpdir(), 'pc-shots');
const SITE_PORT = 4176, CDP = 9336;
const SITE = 'http://127.0.0.1:' + SITE_PORT;
const CHROME = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : existsSync('/usr/local/bin/google-chrome') ? '/usr/local/bin/google-chrome' : 'google-chrome');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = '') => { results.push(pass); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + String(detail).slice(0, 260) + ']' : '')); };

/* ---------- capture server, in this process ---------- */
const sample = parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts.filter((a) => a.name === 'Trend Rider');
const clock = { t: sample[0].t * 1000 - 3_600_000 };
const logs = [];
mkdirSync(DATA, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
const store = createStore({ dir: DATA, now: () => clock.t, log: (l) => logs.push(String(l)) });
await store.init();
let capServer = createServer({ store, now: () => clock.t, siteOrigins: [SITE], trustProxy: false, log: (l) => logs.push(String(l)) });
await new Promise((r) => capServer.listen(0, '127.0.0.1', r));
const CAP_PORT = capServer.address().port;
const CAP = 'http://127.0.0.1:' + CAP_PORT;
const CAP_HOST = '127.0.0.1:' + CAP_PORT;
const stopCapture = async () => { capServer.closeAllConnections(); await new Promise((r) => capServer.close(r)); };

/* ---------- site ---------- */
let server = null;
async function up() { try { const r = await fetch(SITE + '/', { redirect: 'manual' }); return r.status === 200; } catch { return false; } }
/* The repo pins `serve` in package.json, so the copy under node_modules is exactly what the
   site runs on and starts in a second. Without it (dependencies not installed), the npx cache
   is tried and then npx itself, which asks the npm registry before it starts and can take most
   of a minute. */
function serveCommand(dir, port) {
  const local = join(REPO, 'node_modules', 'serve', 'build', 'main.js');
  if (existsSync(local)) return { cmd: process.execPath, args: [local, dir, '-l', String(port)], shell: false };
  const cache = process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx')
    : join(process.env.HOME || '', '.npm', '_npx');
  try {
    for (const d of readdirSync(cache)) {
      const main = join(cache, d, 'node_modules', 'serve', 'build', 'main.js');
      if (existsSync(main)) return { cmd: process.execPath, args: [main, dir, '-l', String(port)], shell: false };
    }
  } catch { /* no cache: fall back to npx */ }
  return process.platform === 'win32'
    ? { cmd: 'npx', args: ['--yes', 'serve', '"' + dir + '"', '-l', String(port)], shell: true }
    : { cmd: 'npx', args: ['--yes', 'serve', dir, '-l', String(port)], shell: false };
}
async function startSite() {
  const c = serveCommand(COPY, SITE_PORT);
  server = spawn(c.cmd, c.args, { shell: c.shell, stdio: 'ignore', detached: process.platform !== 'win32' });
  for (let i = 0; i < 240; i++) { if (await up()) return; await sleep(500); }
  throw new Error('site did not start');
}
function stopSite() {
  if (!server) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-server.pid, 'SIGTERM'); } catch { try { server.kill('SIGTERM'); } catch {} }
  server = null;
}

/* ---------- chrome ---------- */
const profile = join(tmpdir(), 'pc-prof-' + process.pid);
mkdirSync(profile, { recursive: true });
const chromeArgs = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP, '--user-data-dir=' + profile];
if (process.platform === 'linux') chromeArgs.push('--no-sandbox', '--disable-dev-shm-usage');
chromeArgs.push('about:blank');
const chrome = spawn(CHROME, chromeArgs, { stdio: 'ignore' });
async function cdpJson(path, method = 'GET') {
  for (let i = 0; i < 50; i++) { try { const r = await fetch('http://127.0.0.1:' + CDP + path, { method }); return await r.json(); } catch { await sleep(200); } }
  throw new Error('chrome did not start');
}
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const events = [];
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg); };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return new Promise((res) => { ws.onopen = () => res({ send, events, close: () => ws.close() }); });
}
const PRELOAD = "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });";
async function open(url, { width = 1280, height = 900, wait = 2200 } = {}) {
  const t = await cdpJson('/json/new?about:blank', 'PUT');
  const c = await connect(t.webSocketDebuggerUrl);
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Network.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: PRELOAD });
  await c.send('Page.navigate', { url });
  await sleep(wait);
  return c;
}
async function ev(c, body) {
  const r = await c.send('Runtime.evaluate', { expression: '(async () => { ' + body + ' })()', awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) return { __error: (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text };
  return r.result && r.result.result ? r.result.result.value : undefined;
}
async function waitFor(c, body, ms = 12000) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { v = await ev(c, body); if (v && !v.__error) return v; await sleep(250); }
  return v;
}
const reqs = (c) => c.events.filter((e) => e.method === 'Network.requestWillBeSent').map((e) => e.params.request);
const toCapture = (c) => reqs(c).filter((r) => { try { return new URL(r.url).host === CAP_HOST; } catch { return false; } });
const errorsOf = (c) => c.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description) || e.params.exceptionDetails.text);
async function shot(c, file) { const s = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); writeFileSync(join(SHOTS, file), Buffer.from(s.result.data, 'base64')); console.log('     screenshot: ' + join(SHOTS, file)); }
const click = (c, id) => ev(c, "const b = document.getElementById('" + id + "'); if (!b) return 'missing'; b.focus(); b.click(); return 'ok';");
const panelText = (c) => ev(c, "return document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' ');");
const idle = (c) => waitFor(c, "return !document.querySelector('#gapCapturePanel button[disabled]');");
const focusId = (c) => ev(c, 'return document.activeElement ? document.activeElement.id : null;');
const iso = (sec) => new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
const deliver = (hookUrl, body, ct = 'application/json') => fetch(hookUrl, { method: 'POST', headers: { 'Content-Type': ct }, body }).then((r) => r.status);

try {
  cpSync(join(REPO, 'site'), COPY, { recursive: true });
  const cfg = join(COPY, 'config.js');
  const cfgText = readFileSync(cfg, 'utf8');
  /* The site may already name the live server; the copy always points at the one in this
     process, so the check never reaches the real one. */
  const local = cfgText.replace(/captureUrl: '[^']*'/, "captureUrl: '" + CAP + "'");
  if (!local.includes("captureUrl: '" + CAP + "'")) throw new Error('config.js has no captureUrl line to point at the local capture server');
  writeFileSync(cfg, local);
  check('the copy of config.js points at the capture server in this process', readFileSync(cfg, 'utf8').includes("captureUrl: '" + CAP + "'"));
  await startSite();
  await cdpJson('/json/version');

  /* ---------- 1. nothing is asked before the block is opened ---------- */
  const a = await open(SITE + '/');
  await click(a, 'quickEntryBtn');
  await sleep(800);
  const before = await ev(a, "const w = document.getElementById('gapCapture'); return { shown: !w.hidden, panelHidden: document.getElementById('gapCapturePanel').hidden, stored: localStorage.getItem('pc.capture') };");
  check('the block is offered, closed', before.shown === true && before.panelHidden === true && before.stored === null, JSON.stringify(before));
  check('no request to the capture server before the block is opened', toCapture(a).length === 0, toCapture(a).map((r) => r.method + ' ' + r.url).join(', '));
  await click(a, 'gapCaptureOpen');
  await sleep(500);
  const consent = await panelText(a);
  check('opened with no code: the consent text, and still no request', consent.includes('Live capture keeps your alerts') && consent.includes('Your files and scripts are still never uploaded.')
    && consent.includes('is deleted after 30 days in which it was not opened or read') && consent.includes('Start capturing') && toCapture(a).length === 0, consent.slice(0, 80));

  /* ---------- 2. start, save the code ---------- */
  await click(a, 'gapCapStart');
  const created = await waitFor(a, "const t = document.getElementById('gapCapturePanel').innerText; const i = document.getElementById('gapCapCodeOut'); return i && /^pc1\\.[0-9a-f]{32}\\.[0-9a-f]{32}$/.test(i.value) && t.includes('Save this code.') ? i.value : null;");
  check('Start capturing shows the code and the warning to save it', typeof created === 'string', String(created).slice(0, 12));
  const code = created;
  await click(a, 'gapCapCopyCode');
  const copied = await waitFor(a, "return window.__copied ? { text: window.__copied, focus: document.activeElement && document.activeElement.id, note: document.getElementById('gapCapNote').innerText } : null;");
  check('Copy code copies the code, says so in the status line, and keeps the focus on the button', copied && copied.text === code && copied.focus === 'gapCapCopyCode' && copied.note === 'Code copied.', JSON.stringify(copied).slice(0, 120));
  await click(a, 'gapCapSaved');
  await idle(a);
  const active = await ev(a, "return { url: document.getElementById('gapCapUrl').value, msg: document.getElementById('gapCapMsg').value, text: document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' '), stored: JSON.parse(localStorage.getItem('pc.capture')).code, href: location.href, focusIn: document.getElementById('gapCapturePanel').contains(document.activeElement) };");
  const hookUrl = active.url;
  check('the active view: webhook address, the steps, the name hint, the message, what the inbox holds', new RegExp('^' + CAP.replace(/[.]/g, '\\.') + '/hook/[0-9a-f]{32}$').test(hookUrl)
    && active.text.includes('Beta. Built to TradingView') && active.text.includes('0 alerts held. Inbox opened') && active.text.includes('is deleted after 30 days') && active.text.includes('Webhook status column')
    && active.text.includes('Give each alert that uses this address its own name') && JSON.parse(active.msg.replace(/\{\{[^}]+\}\}/g, 'x')).name === 'My strategy' && active.stored === code, active.text.slice(0, 120));
  check('focus stays inside the block when it is rebuilt', active.focusIn === true);
  check('the code is in this browser storage only, not in the address', !active.href.includes(code.slice(4, 20)) && !active.href.includes('pc1.'), active.href);
  await ev(a, "const i = document.getElementById('gapCapName'); i.focus(); i.value = 'Trend Rider '; i.dispatchEvent(new Event('input', { bubbles: true })); return 1;");
  const named = await ev(a, "return { msg: document.getElementById('gapCapMsg').value, value: document.getElementById('gapCapName').value, focus: document.activeElement.id, label: JSON.parse(localStorage.getItem('pc.capture')).label };");
  check('typing the alert name updates the message in place and keeps what was typed', named.msg.startsWith('{"name":"Trend Rider","ticker":"{{ticker}}"') && named.value === 'Trend Rider ' && named.focus === 'gapCapName', JSON.stringify(named).slice(0, 140));

  /* ---------- 3. TradingView delivers (simulated at the sample's own times) ---------- */
  const codes = [];
  for (const al of sample) {
    clock.t = al.t * 1000 + 700;
    codes.push(await deliver(hookUrl, JSON.stringify({ name: al.name, ticker: al.ticker, ...JSON.parse(al.message), timenow: iso(al.t) })));
  }
  clock.t += 60_000;
  codes.push(await deliver(hookUrl, '<img src=x onerror="window.__xss=1"> plain text alert', 'text/plain'));
  check('13 simulated deliveries were stored (12 JSON as application/json, 1 as text/plain)', codes.every((c) => c === 200), codes.join(','));
  await click(a, 'gapCapRefresh');
  await idle(a);
  check('Refresh shows what the inbox holds, and returns the focus to the button', (await panelText(a)).includes('13 alerts held. Inbox opened') && (await focusId(a)) === 'gapCapRefresh', (await panelText(a)).slice(-160));

  /* ---------- 4. load, add the trades file, compare ---------- */
  await ev(a, "const m = await import('/gap/samples.js'); const dt = new DataTransfer(); dt.items.add(new File([m.SAMPLE_TRADES_CSV], 'trades.csv', { type: 'text/csv' })); const i = document.getElementById('gapTradesFile'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1;");
  await sleep(600);
  await click(a, 'gapCapLoad');
  await idle(a);
  const loaded = await ev(a, "return { status: document.getElementById('gapAlertsStatus').innerText, picker: document.getElementById('gapAlertPicker').innerText.replace(/\\s+/g, ' '), note: document.getElementById('gapCapNote').innerText, limit: document.getElementById('gapLimitLog').innerText, ghost: document.getElementById('gapLimitGhost').innerText, xss: window.__xss === undefined, imgs: document.querySelectorAll('#panel-reality img').length };");
  check('Load captured alerts fills the Alerts slot through the normal path', /13 rows read \(captured alerts\)/.test(loaded.status) && loaded.picker.includes('Trend Rider') && loaded.picker.includes('13 triggers') && loaded.picker.includes('BTCUSDT') && loaded.note.includes('13 alerts loaded'), JSON.stringify(loaded).slice(0, 240));
  check('the lines about TradingView log are replaced for captured alerts', loaded.limit.startsWith('Captured by PineCheck since ') && loaded.limit.endsWith('Kept for up to 90 days, up to 5,000 alerts.') && loaded.ghost.startsWith('A ghost means PineCheck received no alert'), loaded.limit);
  check('a message that is markup shows as text', loaded.xss === true && loaded.imgs === 0);
  await click(a, 'gapCompareBtn');
  const report = await waitFor(a, "const o = document.getElementById('gapOut'); if (o.hidden) return null; const t = o.innerText.replace(/\\s+/g, ' '); return { severe: t.includes('Severe gap'), rate: t.includes('76.9%'), fired: t.includes('10 of 12 backtest signals fired live'), cut: t.includes('TradingView keeps'), reminder: !!document.getElementById('gapReminder'), waitlist: !!o.querySelector('.gap-waitlist'), delayDef: t.includes('fire time TradingView wrote into the alert'), oldDef: t.includes('in neither file'), neverFired: t.includes('never fired'), noAlert: t.includes('2 brought no alert to PineCheck'), status: t.includes('Webhook status column'), share: !!document.getElementById('gapShareBtn'), noShareSaid: t.includes('cannot be shared as a snapshot link yet'), xss: window.__xss === undefined, imgs: o.querySelectorAll('img').length };");
  check('B12 in the browser: the captured sample alerts give the sample report', report && report.severe && report.rate && report.fired, JSON.stringify(report));
  check('B13 no 100-trigger note, no export reminder, no waitlist line, the capture delay wording', report && !report.cut && !report.reminder && !report.waitlist && report.delayDef && !report.oldDef, JSON.stringify(report));
  check('a ghost is worded as "no alert received", with the note on failed deliveries, and never as "never fired"', report && !report.neverFired && report.noAlert && report.status, JSON.stringify(report));
  check('Share snapshot is not offered for a captured report, and the report says so', report && !report.share && report.noShareSaid);
  check('with the markup alert compared, nothing runs and no image is made', report && report.xss === true && report.imgs === 0);
  await shot(a, 'capture-report-1280.png');

  /* a saved report keeps the capture record and reopens without the server */
  await click(a, 'gapSaveBtn');
  await sleep(500);
  const saved = await ev(a, "const k = Object.keys(localStorage).find((x) => x.startsWith('pine-reports:')); const e = JSON.parse(localStorage.getItem(k)); return { capture: e.inputs.capture, leak: JSON.stringify(e).includes('" + code.slice(4, 36) + "') || JSON.stringify(e).includes('" + code.slice(37) + "') };");
  check('a saved report carries when it was captured and its gaps, and no id or key', saved.capture && Number.isFinite(saved.capture.since) && Array.isArray(saved.capture.gaps) && saved.leak === false, JSON.stringify(saved).slice(0, 160));

  /* ---------- 4b. Stage 8 Part C: Backtest from Pine (zero CSV files dropped) ---------- */
  await ev(a, "const d = document.getElementById('gapCapBtDetails'); d.open = true; d.dispatchEvent(new Event('toggle')); return 1;");
  await sleep(250);
  await ev(a, "const i = document.getElementById('gapCapBtDays'); i.focus(); i.value = '95'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1;");
  const btUi = await ev(a, "return { code: document.getElementById('gapCapBtCode').value, daysFocus: document.activeElement && document.activeElement.id, text: document.getElementById('gapCapBtDetails').innerText.replace(/\\s+/g, ' ') };");
  check('Stage 8C: Backtest from Pine section shows snippet, beta notice, timing and privacy copy', btUi.code.includes('strategy.closedtrades.first_index')
    && btUi.code.includes('alert(_pcMsg, alert.freq_once_per_bar_close)') && btUi.text.includes('first realtime bar close')
    && btUi.text.includes('never your script source') && btUi.daysFocus === 'gapCapBtDays', btUi.text.slice(0, 140));
  await click(a, 'gapCapCopyBt');
  const btCopied = await waitFor(a, "return window.__copied && window.__copied.includes('PineCheck Backtest Export') ? document.getElementById('gapCapNote').innerText : null;");
  check('Stage 8C: Copy Pine snippet copies the block and announces it', btCopied === 'Pine snippet copied.', String(btCopied));

  /* Deliver the 6 sample trades as 2 pc:"bt1" chunks + 1 duplicate 5xx retry into the same inbox */
  const parsedSampleTrades = parseTrades(parseCsv(SAMPLE_TRADES_CSV));
  const btTuples = parsedSampleTrades.trades.map((tr) => {
    const en = parsedSampleTrades.slots[tr.entrySlot];
    const ex = parsedSampleTrades.slots[tr.exitSlot];
    return `${tr.no},${en.sides[0] === 'short' ? -1 : 1},${en.t - 10800},${ex.t - 10800},${tr.pnl}`;
  });
  const btRunTs = sample[sample.length - 1].t + 3600;
  clock.t += 10_000;
  const btCodes = [
    await deliver(hookUrl, JSON.stringify({ pc: 'bt1', s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT', run: btRunTs, i: 1, n: 2, tot: 6, fi: 0, d: 95, r: btTuples.slice(0, 3).join(';') })),
    await deliver(hookUrl, JSON.stringify({ pc: 'bt1', s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT', run: btRunTs, i: 2, n: 2, tot: 6, fi: 0, d: 95, r: btTuples.slice(3).join(';') })),
    await deliver(hookUrl, JSON.stringify({ pc: 'bt1', s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT', run: btRunTs, i: 2, n: 2, tot: 6, fi: 0, d: 95, r: btTuples.slice(3).join(';') })),
  ];
  check('Stage 8C: 3 backtest webhook chunks (2 unique + 1 retry) stored in the same inbox', btCodes.every((c) => c === 200), btCodes.join(','));

  await click(a, 'gapCapLoadBt');
  await idle(a);
  await click(a, 'gapCapLoad');
  await idle(a);
  const btLoaded = await ev(a, "return { tradesStatus: document.getElementById('gapTradesStatus').innerText, alertsStatus: document.getElementById('gapAlertsStatus').innerText, offset: document.getElementById('gapOffsetSel').value, offsetNote: document.getElementById('gapOffsetNote').innerText, bar: document.getElementById('gapBarSel').value };");
  check('Stage 8C: Load backtest from Pine fills Trades slot (UTC+0, 1h bar) while alerts ignore bt1 chunks', /12 rows read \(from Pine · BTCUSDT · 60\)/.test(btLoaded.tradesStatus)
    && /13 rows read \(captured alerts\)/.test(btLoaded.alertsStatus) && btLoaded.offset === '0'
    && btLoaded.offsetNote === 'UTC (from Pine)' && btLoaded.bar === '3600', JSON.stringify(btLoaded));

  await click(a, 'gapCompareBtn');
  const btReport = await waitFor(a, "const o = document.getElementById('gapOut'); if (o.hidden) return null; const t = o.innerText.replace(/\\s+/g, ' '); return { severe: t.includes('Severe gap'), rate: t.includes('76.9%'), fired: t.includes('10 of 12 backtest signals fired live'), lookback: t.includes('last 95 days'), delayPine: t.includes('time exported from Pine') };");
  check('Stage 8C: Pine backtest + captured alerts give the exact sample report with zero CSV files', btReport && btReport.severe && btReport.rate && btReport.fired && btReport.lookback && btReport.delayPine, JSON.stringify(btReport));
  await ev(a, 'window.scrollTo(0, 0); return 1;');
  await sleep(150);
  await shot(a, 'stage8-part-c-ui.png');

  /* what the page sent to the capture server: only '{}' or nothing, never a file */
  const sent = toCapture(a);
  const bodies = [...new Set(sent.map((r) => r.postData || ''))];
  check('requests to the capture server carry no file: the only body ever sent is {}', bodies.every((b) => b === '' || b === '{}') && sent.every((r) => !r.url.includes('pc1.') && !/[?&](key|code)=/.test(r.url)), bodies.join(' | ') + ' in ' + sent.length + ' requests');
  check('no page error so far', errorsOf(a).length === 0, errorsOf(a).join(' | '));

  /* ---------- 5. new address ---------- */
  await click(a, 'gapCapRotate');
  await sleep(300);
  check('New address asks first, with the warning, and moves the focus to the answer', (await panelText(a)).includes('The old address stops working at once. Every alert that uses it must be edited.') && (await focusId(a)) === 'gapCapYes');
  await click(a, 'gapCapYes');
  await idle(a);
  const rotated = await ev(a, "return { url: document.getElementById('gapCapUrl').value, note: document.getElementById('gapCapNote').innerText, stored: JSON.parse(localStorage.getItem('pc.capture')).code, shown: document.getElementById('gapCapCodeOut') && document.getElementById('gapCapCodeOut').value };");
  const newCode = rotated.stored;
  check('a new address is shown and stored; the read key is the same', rotated.url !== hookUrl && /\/hook\/[0-9a-f]{32}$/.test(rotated.url) && newCode.slice(37) === code.slice(37) && newCode !== code, rotated.url);
  check('the block says the code changed, and shows the new one to be saved again', rotated.note.includes('Your code changed with the address: save the new one.') && rotated.shown === newCode, rotated.note);
  check('the old address is dead and the new one works', (await deliver(hookUrl, '{"x":1}')) === 404 && (await deliver(rotated.url, '{"name":"Trend Rider","action":"buy"}')) === 200);

  /* closing the block leaves neither the address nor the code in the page */
  await click(a, 'gapCaptureOpen');
  await sleep(300);
  const closed = await ev(a, "return { html: document.getElementById('gapCaptureBody').innerHTML, note: document.getElementById('gapCapNote').innerText, page: document.documentElement.innerHTML.includes('" + newCode.slice(37) + "') };");
  check('closing the block empties it: no address and no code stay in the page', closed.html === '' && closed.note === '' && closed.page === false, JSON.stringify(closed).slice(0, 100));

  /* ---------- 6. the same inbox from a second device (375 px, storage cleared) ---------- */
  const m = await open(SITE + '/', { width: 375, height: 812 });
  await ev(m, "localStorage.removeItem('pc.capture'); return 1;");
  await ev(m, 'location.reload(); return 1;');
  await sleep(2200);
  await click(m, 'gapCaptureOpen');
  await sleep(400);
  await click(m, 'gapCapHave');
  await sleep(300);
  await ev(m, "document.getElementById('gapCapCode').value = 'pc1.nonsense'; return 1;");
  await click(m, 'gapCapConnect');
  await idle(m);
  check('a wrong code is refused without asking the server', (await panelText(m)).includes('That is not a PineCheck capture code.') && toCapture(m).length === 0);
  await ev(m, "document.getElementById('gapCapCode').value = '" + newCode + "'; return 1;");
  await click(m, 'gapCapConnect');
  await idle(m);
  const second = await ev(m, "const p = document.getElementById('gapCapturePanel'); return { text: p.innerText.replace(/\\s+/g, ' '), url: document.getElementById('gapCapUrl') && document.getElementById('gapCapUrl').value, overflow: document.documentElement.scrollWidth > innerWidth, wide: [...p.querySelectorAll('input, textarea, button')].some((el) => el.getBoundingClientRect().right > innerWidth + 1) };");
  check('@375 the pasted code opens the same inbox, with its address and what it holds', second.url === rotated.url && second.text.includes('17 alerts held. Inbox opened') && !second.overflow && !second.wide, JSON.stringify(second).slice(0, 200));
  check('after Connect the block says the address comes from the code', second.text.includes('This is the address saved in your code.'));
  await shot(m, 'capture-block-375.png');
  check('no page error @375', errorsOf(m).length === 0, errorsOf(m).join(' | '));

  /* ---------- 7. a 404 does not erase the code ---------- */
  /* The server "loses" the inbox the way a skipped folder would: restarted on an empty folder. */
  await stopCapture();
  const EMPTY = join(tmpdir(), 'pc-cap-empty-' + process.pid);
  mkdirSync(EMPTY, { recursive: true });
  const blank = createStore({ dir: EMPTY, now: () => clock.t });
  await blank.init();
  capServer = createServer({ store: blank, now: () => clock.t, siteOrigins: [SITE], trustProxy: false });
  await new Promise((r) => capServer.listen(CAP_PORT, '127.0.0.1', r));
  await click(m, 'gapCapRefresh');
  await idle(m);
  const lost = await ev(m, "return { text: document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' '), stored: localStorage.getItem('pc.capture'), shown: document.getElementById('gapCapCodeOut') && document.getElementById('gapCapCodeOut').value };");
  check('when the server has no inbox for the code, the code is kept and shown, and nothing says it was deleted', lost.stored !== null && JSON.parse(lost.stored).code === newCode && lost.shown === newCode
    && lost.text.includes("PineCheck's server has no inbox for this code right now.") && !lost.text.includes('no longer exists'), lost.text.slice(0, 120));
  /* the real server comes back: the same code works again */
  await stopCapture();
  capServer = createServer({ store, now: () => clock.t, siteOrigins: [SITE], trustProxy: false, log: (l) => logs.push(String(l)) });
  await new Promise((r) => capServer.listen(CAP_PORT, '127.0.0.1', r));
  blank.close();
  await click(m, 'gapCapRetry');
  await idle(m);
  check('Try again finds the inbox once the server has it back', (await panelText(m)).includes('17 alerts held. Inbox opened'), (await panelText(m)).slice(-120));

  /* ---------- 8. delete everything ---------- */
  await click(m, 'gapCapDelete');
  await sleep(300);
  check('Delete everything asks first', (await panelText(m)).includes('It cannot be undone.'));
  await click(m, 'gapCapYes');
  await idle(m);
  const deleted = await ev(m, "return { text: document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' '), stored: localStorage.getItem('pc.capture') };");
  check('after delete: the consent view again, the code forgotten', deleted.text.includes('Deleted. PineCheck') && deleted.text.includes('Start capturing') && deleted.stored === null, deleted.text.slice(-120));
  check('nothing of the inbox is left on the server disk', store.inboxes === 0 && (await deliver(rotated.url, '{}')) === 404);
  await ev(m, "localStorage.setItem('pc.capture', JSON.stringify({ code: '" + newCode + "', label: 'Trend Rider' })); location.reload(); return 1;");
  await sleep(2200);
  await click(m, 'gapCaptureOpen');
  await idle(m);
  const gone = await waitFor(m, "const t = document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' '); return t.includes('has no inbox for this code right now') ? { text: t, stored: localStorage.getItem('pc.capture') } : null;");
  check('a stored code whose inbox was deleted: the same plain state, and only "Forget this code" removes it', gone && gone.stored !== null && gone.text.includes('Forget this code'), JSON.stringify(gone).slice(0, 140));
  await click(m, 'gapCapForget');
  await sleep(300);
  const forgot = await ev(m, "return { text: document.getElementById('gapCapturePanel').innerText.replace(/\\s+/g, ' '), stored: localStorage.getItem('pc.capture') };");
  check('Forget this code removes it from the browser and leads back to the consent text', forgot.stored === null && forgot.text.includes('Live capture keeps your alerts') && forgot.text.includes('Nothing was changed on the server.'), forgot.text.slice(-90));

  /* ---------- 9. the server cannot be reached ---------- */
  await stopCapture();
  await click(m, 'gapCapStart');
  await idle(m);
  const down = await panelText(m);
  check('with the capture server down: a plain message, no "Your code is kept" when there is none, and the app keeps working', down.includes('cannot be reached right now.') && !down.includes('Your code is kept') && errorsOf(m).length === 0, down.slice(-120));

  const logged = logs.join('\n');
  check('the capture server log holds no id, key or message', !logged.includes(code.slice(4, 36)) && !logged.includes(code.slice(37)) && !logged.includes('onerror') && !logged.includes('Trend Rider'), logged.slice(0, 200));
  a.close(); m.close();
} catch (e) {
  check('script ran to the end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' / ') : String(e));
} finally {
  stopSite();
  try { capServer.closeAllConnections(); capServer.close(); } catch {}
  store.close();
  chrome.kill();
  await sleep(600);
  for (const d of [COPY, DATA, profile, join(tmpdir(), 'pc-cap-empty-' + process.pid)]) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
console.log('\n' + results.filter(Boolean).length + ' of ' + results.length + ' checks passed');
process.exit(results.every(Boolean) ? 0 : 1);
