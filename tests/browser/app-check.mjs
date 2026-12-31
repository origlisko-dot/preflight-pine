// The installable app and its service worker, in a real Chrome (headless). Stage 8, Part A.
//
//   node tests/browser/app-check.mjs
//
// Not part of `npm test`: it needs Chrome (set CHROME to its path if it is not in the default
// Windows place) and `npx serve`. It serves a COPY of site/, checks the app online, stops the
// server ("no network") and checks it offline, starts it again with one changed and one deleted
// file, and last replaces the worker with docs/recovery/sw-kill-switch.js. Nothing in the repo is
// changed; the copy and the browser profile are made under the system temp folder (a short path:
// a deep one breaks Chrome's Cache Storage on Windows) and removed.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, rmSync, writeFileSync, appendFileSync, mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..');
const SITE = join(REPO, 'site');
const SHOTS = join(tmpdir(), 'pc-shots');
const COPY = join(tmpdir(), 'pc-site-' + process.pid);
const PORT = 4175, CDP = 9335;
const BASE = 'http://127.0.0.1:' + PORT;
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = '') => { results.push(pass); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')); };

/* ---------- server ---------- */
let server = null;
async function up() { try { const r = await fetch(BASE + '/', { redirect: 'manual' }); return r.status === 200; } catch { return false; } }
/* The repo pins `serve` in package.json, so the copy under node_modules is exactly what the
   site runs on and starts in a second. Without it (dependencies not installed), the npx cache
   is tried and then npx itself, which asks the npm registry before it starts and can take most
   of a minute. */
function serveCommand(dir, port) {
  const local = join(REPO, 'node_modules', 'serve', 'build', 'main.js');
  if (existsSync(local)) return { cmd: process.execPath, args: [local, dir, '-l', String(port)], shell: false };
  const cache = join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx');
  try {
    for (const d of readdirSync(cache)) {
      const main = join(cache, d, 'node_modules', 'serve', 'build', 'main.js');
      if (existsSync(main)) return { cmd: process.execPath, args: [main, dir, '-l', String(port)], shell: false };
    }
  } catch { /* no cache: fall back to npx */ }
  return { cmd: 'npx', args: ['--yes', 'serve', '"' + dir + '"', '-l', String(port)], shell: true };
}
async function startServer() {
  const c = serveCommand(COPY, PORT);
  server = spawn(c.cmd, c.args, { shell: c.shell, stdio: 'ignore', detached: process.platform !== 'win32' });
  for (let i = 0; i < 240; i++) { if (await up()) return; await sleep(500); }
  throw new Error('server did not start');
}
async function stopServer() {
  if (!server) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-server.pid, 'SIGTERM'); } catch { try { server.kill('SIGTERM'); } catch {} }
  server = null;
  for (let i = 0; i < 50; i++) { if (!(await up())) return; await sleep(200); }
  throw new Error('server did not stop');
}

/* ---------- chrome ---------- */
const profile = join(tmpdir(), 'pcsw-' + process.pid);
mkdirSync(profile, { recursive: true });
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
async function cdpJson(path, method = 'GET') {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch('http://127.0.0.1:' + CDP + path, { method }); return await r.json(); } catch { await sleep(200); }
  }
  throw new Error('chrome did not start');
}
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const events = [];
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg); };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return new Promise((res) => { ws.onopen = () => res({ send, events, close: () => ws.close() }); });
}
const OFFERS = "window.__offers = 0; window.addEventListener('beforeinstallprompt', (e) => { if (!e.__fake) { window.__offers++; if (window.__holdReal) e.stopImmediatePropagation(); } }, true);";
const CLIP = "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });";
async function open(url, { width = 1280, height = 900, wait = 1800, holdReal = false } = {}) {
  const t = await cdpJson('/json/new?about:blank', 'PUT');
  const c = await connect(t.webSocketDebuggerUrl);
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Network.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: (holdReal ? 'window.__holdReal = true;' : '') + OFFERS + CLIP });
  await c.send('Page.navigate', { url });
  await sleep(wait);
  return c;
}
async function ev(c, body) {
  const r = await c.send('Runtime.evaluate', { expression: '(async () => { ' + body + ' })()', awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) return { __error: (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text };
  return r.result && r.result.result ? r.result.result.value : undefined;
}
async function waitFor(c, body, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await ev(c, body); if (v && !v.__error) return v; await sleep(300); }
  return v;
}
const hostsOf = (c) => [...new Set(c.events.filter((e) => e.method === 'Network.requestWillBeSent').map((e) => { try { return new URL(e.params.request.url).host; } catch { return ''; } }).filter(Boolean))].sort();
const errorsOf = (c) => c.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description) || e.params.exceptionDetails.text);
async function shot(c, file) { const s = await c.send('Page.captureScreenshot', { format: 'png' }); mkdirSync(SHOTS, { recursive: true }); writeFileSync(join(SHOTS, file), Buffer.from(s.result.data, 'base64')); console.log('     screenshot: ' + join(SHOTS, file)); }
const TEXT = "return document.body.innerText.replace(/\\s+/g, ' ');";
const SAMPLE_OK = "const t = document.body.innerText; return t.includes('Severe gap') && t.includes('76.9%');";

try {
  cpSync(SITE, COPY, { recursive: true });
  writeFileSync(join(COPY, 'probe.js'), 'window.__probe = 1;\n');
  await startServer();
  await cdpJson('/json/version');

  /* ================= phase 1: online ================= */
  console.log('--- online');
  const a = await open(BASE + '/');
  const controlled = await waitFor(a, 'return !!(navigator.serviceWorker && navigator.serviceWorker.controller);');
  check('the worker installs and takes control on the first visit', controlled === true, JSON.stringify(controlled));
  const kept = await waitFor(a, "const c = await caches.open('pinecheck-shell-v1'); const k = (await c.keys()).map((r) => new URL(r.url).pathname); return k.length >= 20 ? k.sort() : null;");
  const shell = ['/', '/config.js', '/manifest.webmanifest', '/vendor/lightweight-charts-5.2.0.js', '/gap/ui.js', '/gap/report.js', '/gap/store.js', '/gap/capture.js', '/gap/capture-client.js'];
  check('the app shell is kept (20 files)', Array.isArray(kept) && shell.every((p) => kept.includes(p)), Array.isArray(kept) ? kept.length + ' kept' : JSON.stringify(kept));
  const hosts = hostsOf(a);
  check('A7 hosts contacted are this site and the font hosts only', hosts.every((h) => ['127.0.0.1:' + PORT, 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(h)), hosts.join(', '));
  const manifest = await a.send('Page.getAppManifest');
  check('A1 Chrome reads the manifest without errors', manifest.result && manifest.result.errors.length === 0 && /manifest\.webmanifest$/.test(manifest.result.url), JSON.stringify(manifest.result && manifest.result.errors));
  const inst = await a.send('Page.getInstallabilityErrors');
  console.log('     installability errors reported by Chrome: ' + JSON.stringify(inst.result && inst.result.installabilityErrors));
  const probe = await ev(a, "const r = await fetch('/probe.js'); return r.status;");
  check('probe file fetched online', probe === 200, String(probe));
  console.log('     real install offers fired by Chrome on this page: ' + JSON.stringify(await ev(a, 'return { offers: window.__offers, entryHidden: document.getElementById("installBtn").hidden };')));
  const codeUrl = await ev(a, "return location.origin + '/#code=' + encodeCodeForUrl('//@version=6\\nstrategy(\"x\")\\nplot(close)\\n');");
  check('errors on the app page: none', errorsOf(a).length === 0, errorsOf(a).join(' | '));

  const b = await open(BASE + '/docs.html');
  const docsOn = await ev(b, "return { path: location.pathname, ctl: !!navigator.serviceWorker.controller, has: document.body.innerText.includes('Install as an app') };");
  check('A4 a .html link still lands on its page, under the worker', docsOn.path === '/docs' && docsOn.ctl && docsOn.has, JSON.stringify(docsOn));

  const s1 = await open(BASE + '/#sample', { wait: 2500 });
  check('A5 #sample shows the sample report online', (await waitFor(s1, SAMPLE_OK)) === true);
  const noChip = await ev(s1, "const e = new Event('beforeinstallprompt', { cancelable: true }); e.__fake = true; e.prompt = async () => {}; window.dispatchEvent(e); return { prevented: e.defaultPrevented, chip: document.getElementById('profileChipWrap').classList.contains('show') };");
  check('a visitor with no profile chip keeps the browser own install promotion', noChip.prevented === false && noChip.chip === false, JSON.stringify(noChip));
  await ev(s1, "document.getElementById('gapShareBtn').click(); return 1;");
  await ev(s1, "document.getElementById('gapShareCopy').click(); return 1;");
  const snapUrl = await waitFor(s1, 'return window.__copied || null;');
  check('a snapshot link was made', typeof snapUrl === 'string' && snapUrl.includes('#snap='), String(snapUrl).slice(0, 60));
  const sn1 = await open(snapUrl, { wait: 2500 });
  const snapOn = await waitFor(sn1, "const el = document.getElementById('gapSnap'); return !el.hidden && el.innerText.includes('Severe gap');");
  check('A5 #snap= opens the read-only report online', snapOn === true, JSON.stringify(snapOn));
  const cd1 = await open(codeUrl, { wait: 2500 });
  const codeOn = await waitFor(cd1, "return !document.getElementById('statusBanner').classList.contains('idle') && document.getElementById('codeInput').value.includes('strategy(');");
  check('A5 #code= opens Check with findings online', codeOn === true, JSON.stringify(codeOn));
  for (const c of [b, s1, sn1, cd1]) c.close();

  /* install entry, at both widths */
  for (const width of [1280, 375]) {
    const p = await open(BASE + '/', { width, height: width < 768 ? 812 : 900, holdReal: true });
    await ev(p, "document.getElementById('quickEntryBtn').click(); return 1;");
    await sleep(900);
    const before = await ev(p, "return document.getElementById('installBtn').hidden;");
    await ev(p, "const e = new Event('beforeinstallprompt', { cancelable: true }); e.__fake = true; e.prompt = async () => { window.__prompted = (window.__prompted || 0) + 1; }; window.dispatchEvent(e); window.__prevented = e.defaultPrevented; return 1;");
    await ev(p, "document.getElementById('profileChip').click(); return 1;");
    await sleep(400);
    const shown = await ev(p, "const b = document.getElementById('installBtn'); const r = b.getBoundingClientRect(); return { hidden: b.hidden, display: getComputedStyle(b).display, inView: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, text: b.innerText.trim(), prevented: window.__prevented, overflowX: document.documentElement.scrollWidth > innerWidth };");
    await shot(p, 'a6-install-' + width + '.png');
    await ev(p, "document.getElementById('installBtn').click(); return 1;");
    await sleep(200);
    const afterClick = await ev(p, "return { prompted: window.__prompted, hidden: document.getElementById('installBtn').hidden, focus: document.activeElement && document.activeElement.id };");
    await ev(p, "const e = new Event('beforeinstallprompt', { cancelable: true }); e.__fake = true; e.prompt = async () => {}; window.dispatchEvent(e); return 1;");
    const again = await ev(p, "return document.getElementById('installBtn').hidden;");
    await ev(p, "window.dispatchEvent(new Event('appinstalled')); return 1;");
    const installed = await ev(p, "return document.getElementById('installBtn').hidden;");
    check('A6 @' + width + ' install entry: hidden, shown on offer, prompts once, hidden when installed',
      before === true && shown.hidden === false && shown.display !== 'none' && shown.inView && shown.text === 'Install app' && shown.prevented === true && !shown.overflowX
      && afterClick.prompted === 1 && afterClick.hidden === true && afterClick.focus === 'profileChip' && again === false && installed === true,
      JSON.stringify({ before, shown, afterClick, again, installed }));
    check('errors @' + width + ': none', errorsOf(p).length === 0, errorsOf(p).join(' | '));
    p.close();
  }

  /* ================= phase 2: no network ================= */
  console.log('--- offline (server stopped)');
  await stopServer();
  const s2 = await open(BASE + '/#sample', { wait: 2500 });
  check('A3 #sample reloads with no network and shows the sample report', (await waitFor(s2, SAMPLE_OK)) === true, JSON.stringify(await ev(s2, 'return document.title;')));
  check('errors offline on the app: none', errorsOf(s2).length === 0, errorsOf(s2).join(' | '));
  const never = await ev(s2, "try { const r = await fetch('/gap/never.js'); return 'answered ' + r.status; } catch (e) { return 'network error'; }");
  check('offline, a file that was never kept fails as a network error', never === 'network error', String(never));
  const sn2 = await open(snapUrl, { wait: 2500 });
  check('A5 #snap= opens with no network', (await waitFor(sn2, "const el = document.getElementById('gapSnap'); return !el.hidden && el.innerText.includes('Severe gap');")) === true);
  const cd2 = await open(codeUrl, { wait: 2500 });
  check('A5 #code= opens with no network', (await waitFor(cd2, "return !document.getElementById('statusBanner').classList.contains('idle') && document.getElementById('codeInput').value.includes('strategy(');")) === true);
  for (const path of ['/docs', '/docs.html']) {
    const d = await open(BASE + path);
    const t = await ev(d, TEXT);
    check('A3 ' + path + ', visited once, opens offline as the docs', typeof t === 'string' && t.includes('Install as an app') && !t.includes('PineCheck is offline'), String(t).slice(0, 70));
    d.close();
  }
  const ix = await open(BASE + '/index.html', { wait: 2200 });
  check('offline /index.html opens the app', (await ev(ix, "return !!document.getElementById('gapSnap');")) === true);
  ix.close();
  for (const width of [1280, 375]) {
    const pr = await open(BASE + '/pricing', { width, height: width < 768 ? 812 : 900 });
    const t = await ev(pr, TEXT);
    const isApp = await ev(pr, "return !!document.getElementById('gapSnap');");
    check('A3 @' + width + ' /pricing, never visited, shows the offline notice and not the app', typeof t === 'string' && t.includes('PineCheck is offline. This page was not saved on this device.') && isApp === false, String(t).slice(0, 90));
    await shot(pr, 'a3-offline-' + width + '.png');
    pr.close();
  }
  for (const c of [s2, sn2, cd2]) c.close();

  /* ================= phase 3: back online, one file changed, one deleted ================= */
  console.log('--- online again (config.js changed, probe.js deleted)');
  appendFileSync(join(COPY, 'config.js'), "\nwindow.__fresh = 'v2';\n");
  rmSync(join(COPY, 'probe.js'));
  await startServer();
  const f = await open(BASE + '/', { wait: 2200 });
  check('A4 a changed file is served fresh on the next load', (await ev(f, 'return window.__fresh;')) === 'v2');
  const gone = await ev(f, "const c = await caches.open('pinecheck-shell-v1'); const had = !!(await c.match('/probe.js')); const r = await fetch('/probe.js'); return { had, status: r.status };");
  check('A4 a deleted file answers 404 although an old copy is kept', gone && gone.had === true && gone.status === 404, JSON.stringify(gone));
  console.log('--- recovery: docs/recovery/sw-kill-switch.js replaces the worker');
  writeFileSync(join(COPY, 'sw.js'), readFileSync(join(REPO, 'docs', 'recovery', 'sw-kill-switch.js'), 'utf8'));
  const ixPath = join(COPY, 'index.html');
  const ixText = readFileSync(ixPath, 'utf8');
  check('the copy of index.html had the register call to remove', ixText.includes("navigator.serviceWorker.register('sw.js')"));
  writeFileSync(ixPath, ixText.replace("navigator.serviceWorker.register('sw.js')", 'Promise.resolve()'));
  const k1 = await open(BASE + '/', { wait: 4000 });
  const cleared = await waitFor(k1, "const r = await navigator.serviceWorker.getRegistration(); const names = (await caches.keys()).filter((n) => n.startsWith('pinecheck-')); return !r && names.length === 0 ? 'cleared' : null;", 120000);
  /* No call to update(): the browser's own check is what a real visitor gets. Chrome runs it once
     the old worker has been idle for a while, so this can take most of a minute. */
  check('the kill switch removes the worker and its caches after one visit', cleared === 'cleared', JSON.stringify(cleared));
  if (cleared !== 'cleared') {
    console.log('     diagnosis: ' + JSON.stringify(await ev(k1, "const r = await navigator.serviceWorker.getRegistration(); const served = (await (await fetch('/sw.js', { cache: 'no-store' })).text()).slice(0, 60); let upd = 'ok'; try { await r.update(); } catch (e) { upd = String(e); } await new Promise((x) => setTimeout(x, 4000)); const r2 = await navigator.serviceWorker.getRegistration(); return { served, upd, stillRegistered: !!r2, active: r2 && r2.active && r2.active.state, installing: !!(r2 && r2.installing), waiting: !!(r2 && r2.waiting), caches: await caches.keys() };")));
  }
  const k2 = await open(BASE + '/#sample', { wait: 2500 });
  const afterKill = await ev(k2, "return { ctl: !!navigator.serviceWorker.controller, reg: !!(await navigator.serviceWorker.getRegistration()), ok: document.body.innerText.includes('Severe gap') };");
  check('after the kill switch the app loads from the server with no worker', afterKill.ctl === false && afterKill.reg === false && afterKill.ok === true, JSON.stringify(afterKill));
  k1.close(); k2.close();
  f.close(); a.close();
} catch (e) {
  check('script ran to the end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' / ') : String(e));
} finally {
  try { await stopServer(); } catch {}
  chrome.kill();
  await sleep(500);
  try { rmSync(COPY, { recursive: true, force: true }); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
console.log('\n' + results.filter(Boolean).length + ' of ' + results.length + ' checks passed');
process.exit(results.every(Boolean) ? 0 : 1);
