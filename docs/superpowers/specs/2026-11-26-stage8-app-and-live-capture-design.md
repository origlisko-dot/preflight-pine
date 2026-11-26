# Stage 8: an installable app and live capture (spec and task list)

Branch `feature/stage8-app-and-capture`, off `main` at `efc8336`. Asked for by the owner on
2026-11-26: "in the end this should be an interface we can also turn into a phone app", then
"Plan stage 8". Research behind it: TradingView has no public data API; scraping, browser
extensions and its MCP server are barred by its terms for an app other people use; a phone shell
solves nothing by itself, because the blocker on a phone is getting the two CSV files.

This is the second version of this spec. The first was read by an independent reviewer who found
19 problems (4 critical, all in Part B). Each is answered here; the largest change is R8-3.

## Goal

1. **Part A, installable app.** PineCheck installs from the browser on a phone or desktop and
   opens offline after one online visit. Same code, no store, no server.
2. **Part B, live capture.** From the moment a user adds PineCheck's webhook address to a
   TradingView alert, the alerts PineCheck's server receives are kept for up to 90 days, up to
   5,000 per inbox. For those alerts the Alerts log export is not needed. Capture has nothing
   from before it was set up.
3. **Part C, backtest from Pine (outline only).** A generated Pine snippet sends the strategy's
   own trade list, so the List of trades export is not needed either. Not built in this stage.

Each part ships on its own, with its own merge question. A is small and client-only. B adds the
product's first server and changes the privacy promise, so it has owner gates.

## Constraints

- Unchanged: English-only UI; every claim on screen literally true; never "caused", "PDF report",
  "PDF export", "Upgrade to Pro"; test first; no push or merge without the owner's approval.
- A user who never opens live capture gets today's product: the app makes no request to the
  capture server. Files (the two CSVs, scripts, saved reports) are never uploaded, with or
  without capture.
- Live capture is opt-in, says what it stores before it starts, and can be deleted by the user.
- No accounts, no email addresses, no analytics. No new third party: the capture server runs at
  Railway, which already hosts the site.
- The app name never includes "TradingView" (trademark).

## T0, urgent and independent of this stage: Railway stops reading `railway.json` on 2026-12-01

Railway's docs: "Config as Code is deprecated" and existing files "stop being read on 2026-12-01
(hard cutoff)". The live site's start command, builder and restart policy live in `railway.json`
today. The running deployment keeps running; "the next deploy is what stops reading the old
file", so the risk arrives with the first push after that date, whatever it contains.
`package.json` has a `start` script with the same command, so the site probably comes up anyway,
but with a different builder and nothing verified.

T0 (needs the owner in the Railway dashboard, or the Railway CLI with his sign-in; neither is
available to the builder today):
1. Read the service's current settings: Root Directory, Config File path, Start Command, builder.
   (The repo has two files, `railway.json` and `site/railway.json`; only one is in use.)
2. Put the same start command, builder and restart policy in the service settings, following
   Railway's "Migrating from config as code" steps in their order (clear the Config File path
   before deleting the file).
3. Delete the unused config files, push, and check the live site: `/`, `/docs`, `/gap/ui.js`,
   one `.html` redirect.

T0 is done before any stage 8 merge, and before 2026-12-01 if any push is planned after it.

## Verified facts

| Fact | Source |
|---|---|
| TradingView webhooks: paid plan and two-factor sign-in; set per alert; POST from four published addresses; 3 s timeout; resent only after a 5xx (not 504), 5 s apart, up to 3 times; a valid-JSON message is sent as `application/json`, anything else as `text/plain`; no custom headers; realtime bars only. | TradingView help pages (earlier research). |
| TradingView's help page warns against putting sign-in details or passwords in a webhook message. | Reviewer, same page. |
| Railway: a service with a volume has "a small amount of downtime" on every redeploy, cannot have replicas, and has one volume; default volume 0.5 GB (Free/Trial), 5 GB (Hobby), 50 GB (Pro); mounted at run time as root. | docs.railway.com/reference/volumes |
| Railway: watch paths are per service; a push that changes no matching file "will skip creating a new deployment". | docs.railway.com/guides/build-configuration |
| Railway passes the client address in `X-Real-IP`. `X-Forwarded-For` is not listed. | Railway public-networking specs |
| Railway keeps an HTTP log per request with path, source address and user agent, for 7 days (Hobby) or 30 (Pro). | docs.railway.com/guides/logs |
| Railway's healthcheck is used at deploy time only. A sleeping (serverless) service may answer its first request with 502. | Railway healthcheck and serverless pages |
| The sample: 12 backtest signals; the sample log has 14 rows, 12 named "Trend Rider" (BTCUSDT) and 2 "Other alert". With Trend Rider: Severe gap, 76.9%, 10 matched, 2 ghosts, 1 phantom, 1 duplicate. | `tests/gap.test.mjs:163-216, 366` |
| `site/gap/csv.js` opens a quote anywhere in a field; fully quoted fields round-trip commas, quotes and line breaks. `parseTime` reads `2026-10-05T07:00:02Z` and rejects epoch milliseconds. | Reviewer's runs |
| `limits.js` treats 100 or more triggers of one alert as cut by TradingView, moves the window and builds an "export again" reminder. The verdict needs 10 signals. | `site/gap/limits.js:36-59`, `report.js` |

## Owner gates (things only the owner can do)

| # | Gate | Blocks |
|---|---|---|
| P-0 | Approving Part B of this spec is the decision to build a capture server before the waitlist has shown demand (the roadmap had it after). | All of Part B. |
| P-1 | Railway: create a second service in the same project from the same repo, start command `node server/server.mjs`, Node 20.10 or newer, watch paths `server/**`, healthcheck `/healthz`, serverless off; attach a volume with backups off; set `CAPTURE_DIR`, `SITE_ORIGINS`, `TRUST_PROXY=1`. Read off the plan's volume size and log retention. | Deploying the capture server. |
| P-2 | A TradingView account on a paid plan with two-factor sign-in: create one alert with the webhook address and confirm it arrives. | Removing the beta line (R8-13); all of Part C. |
| P-3 | Approve the privacy wording as a diff (section B-5). | Switching capture on in the site. |
| P-4 | Decide whether capture stays free. | Nothing now; it ships as a free beta with caps. |
| P-5 | Decide whether the site and the capture server get a permanent domain. | Nothing; see R8-16. |

## Rulings

| # | Ruling | Why | Cost if wrong |
|---|---|---|---|
| R8-1 | Three parts in the order A, B, C. B ships in two deploys: the server alone (the site does not know it exists), then the client. | A needs nothing from anyone. The server can be proven live before any user can reach it. | None. |
| R8-2 | Capture is built before waitlist evidence only if the owner says so (P-0). Accounts and billing still wait. | The owner's quoted request does not say it; the roadmap says the opposite. | None. |
| R8-3 | The capture server is a **second Railway service** with its own address. The site's service and `npx serve` are not touched in this stage. | A volume forces downtime on every redeploy, and the site redeploys on every push. A bug in a new server must not be able to take the site down. With watch paths the capture service redeploys only when `server/` changes, so it has few gaps. No hand-written static file server is needed. | One more service to create and pay for (expected to be a few dollars a month; the real number is on Railway's usage page). Requests cross origins, so the server needs CORS rules. |
| R8-4 | Storage is JSON Lines files on the volume, one folder per inbox. No database, no dependencies. | Small per-user data; works on any Node 18+; testable with a temp folder. | Slow reads if an inbox grows; capped. |
| R8-5 | No accounts. An inbox has a hook id (in the webhook address; lets someone add alerts) and a read key (sent in an `Authorization` header; lets someone read and delete). Each is 32 hex characters of randomness; the server stores only their SHA-256. The **connection code** holds both (`pc1.<hookId>.<readKey>`), is never put in a URL, and is the only way back to an inbox. The read key cannot be changed. | TradingView cannot send headers, so the write secret must be in the URL and the read secret must not be. A second device needs the address as well as the key. | A lost code loses the inbox. A leaked webhook address lets someone add alerts or fill the inbox; it does not let them read anything. |
| R8-6 | Stored per alert: the message, its content type and the time it arrived. PineCheck's server does not store addresses or browser details. Railway, the host, keeps its own request log (address, browser, path, time) for the days its plan states. A daily sweep deletes events older than 90 days, inboxes that have never received an alert and were not opened or read for 30 days, and inboxes with no alert and no read for 120 days. "Delete everything" removes the inbox folder at once. | The least data that makes the report work, stated without hiding the host's log. | A long live history needs a longer retention later. |
| R8-7 | The service worker is network-first with the rules in Part A. | Every push is live at once; a cache-first worker would serve old code. | The app does not start faster, only offline. |
| R8-8 | Caps, all in one constants file: message 64 KB; URL 2,048 characters; per inbox 5,000 events and 3 MB, 60 alerts a minute, 30 deliveries in flight and 30 reads a minute; 5 new inboxes a day per address; 50 new inboxes a day in total (counted apart from the per-address table, so a flood of addresses cannot push it out); 300 inboxes in total, lowered at boot so that inboxes × 3 MB is at most half the volume. The address is `X-Real-IP` when `TRUST_PROXY=1`, else the socket address; IPv6 is counted per /64. | Payments do not exist; caps bound cost and abuse, and the disk can never fill. | A heavy user hits a cap and is told so. Without accounts the caps only raise the price: someone determined can take all 300 slots (5 a day per address, each kept alive by one delivery and one read). The log says when creation is refused. |
| R8-9 | Part B replaces the Alerts log only, and only from setup onward. The List of trades is still a file. | The backtest side needs Part C. | On a phone the report still needs one file from a computer. |
| R8-10 | The server answers 200 only after the alert is stored, 503 when it cannot store (TradingView resends after a 5xx), and never drops "duplicates". | A resend and a real duplicate are the same bytes, and a duplicate is exactly what the report must show. | After an outage one alert can appear twice; the docs say so. |
| R8-11 | Captured alerts enter the Reality tab as Alerts-log CSV text through the existing path, marked `source: 'capture'`. For that source (section B-4): no 100-trigger rule, no export reminder, the window ends when the alerts were loaded, capture wording replaces the lines about TradingView's log, and the waitlist line is hidden. | One parsing and matching path, already tested, without printing statements that are false for a captured log. | A missed line prints a false sentence; the acceptance cases pin each. |
| R8-12 | The server records what it missed: a heartbeat every 10 s; at boot the gap since the last heartbeat is written as an outage, and so is a heartbeat that comes more than 3 s late (the process was not answering, and TradingView gives up after 3 s). Each inbox keeps refused alerts as windows of `{reason, from, to, n}` (reasons `rate`, `cap`, `size`, `io`; a refusal within 5 minutes extends the last window of its reason; at most 100 windows; dropped after 90 days). A report from captured alerts leaves out backtest signals that fall in such a gap, and prints one note per gap. | Otherwise PineCheck's own downtime or a full inbox is reported as "never fired". One span from the first refusal ever to the last would hide every signal in between. | A stop shorter than 20 s is not recorded, and neither is a crash loop whose every cycle is shorter than that. |
| R8-13 | Until P-2 passes, the capture block says: "Beta. Built to TradingView's published webhook format and not yet tested against a live TradingView alert." | It is true. | None. |
| R8-14 | Requests to the capture server live in one new module, `site/gap/capture-client.js`. It talks only to the address in `PC_CONFIG.captureUrl`, never sends a file, and is not called until the user opens the capture block. `sw.js` fetches same-origin files only. Anchors enforce both. | Keeps "your files are never uploaded" checkable. | None. |
| R8-15 | The consent text says not to send a message that holds a password, token or bot secret. Before storing a JSON message, the server replaces the value of any key matching `/pass|pwd|secret|token|api[-_]?key|^key$|auth|signature|license|webhook/i` with `"[removed by PineCheck]"`, at every level it checks (8 levels, 5,000 values); a message deeper or larger than that cannot be called clean and is stored as a notice instead. The docs say so. Plain-text messages are stored as sent. | Bot integrations put their secret in the message, often inside a list of commands; it would sit on disk for 90 days and be shown on screen. | A secret under an unusual key name, or in plain text, is stored. A message that has such a key is stored re-written, so its numbers and spacing can change. |
| R8-16 | Addresses are permanent. Installed apps, saved reports and the connection code belong to the site's address; every webhook address pasted into TradingView belongs to the capture server's. A custom domain is added beside the Railway address, never instead of it. The manifest carries `"id": "/"`. | Changing an address strands everything tied to it. | None. |
| R8-17 | Not in this stage: store apps, Android share-target, push notifications, broker connections, accounts, a "send a test alert" button, marking which events came from TradingView's four addresses, asking the browser for persistent storage, replacing or pinning `npx serve`. | Each needs a device, an account or a check that cannot be done here, or would make a part less safe to ship alone. | None. |

## Part A: installable app

- `site/manifest.webmanifest`: `id` "/", name "PineCheck", short name, `start_url` and `scope`
  "/", `display` "standalone", colours from the existing tokens, icons 192, 512 and a maskable
  512. `site/icons/`: those PNGs and a 180 px apple-touch icon, rendered once from the existing
  mark and committed. `index.html` gains the manifest link, `theme-color` and the apple-touch icon.
- `site/sw.js`, registered from `index.html` only, over http(s) only:
  - Install: cache `/`, `config.js`, every module reachable from `gap/ui.js`, the manifest and
    `vendor/lightweight-charts-5.2.0.js`; then `skipWaiting()`. Activate: delete other caches,
    `clients.claim()`.
  - Handles same-origin GET only. Fetches with `cache: 'no-cache'`. **Any response is returned
    as it is.** Only a response with status 200 and type `basic` is stored, keyed by path
    without the query string. Redirects are passed through untouched and not stored.
  - "Failure" means the fetch rejected (no network). Then: answer from the cache by path; if
    missing, by the clean form of the path (`.html` removed, `/index` as `/`); if the request is
    a navigation and still missing, answer a short plain page: "PineCheck is offline. This page
    was not saved on this device." Only the path `/` falls back to the cached app.
  - Any exception inside the handler falls back to a plain `fetch`.
  - Recovery, written in the docs for the builder: a bad worker is replaced by deploying an
    `sw.js` that unregisters itself and deletes its caches.
- "Install app" in the profile menu, shown after the browser fires `beforeinstallprompt`, hidden
  after `appinstalled`. The docs explain the browser's own install button and iPhone ("Share,
  then Add to Home Screen").
- Docs, one short section: the app opens offline after one online visit; offline it uses the
  system font; on iPhone the installed app keeps its own storage, so reports saved in Safari are
  not in it, and it must be opened once while online.

Acceptance (headless Chrome, 1280 and 375 px):
- A1 The manifest has `id`, `name`, `start_url`, `scope`, `display` and the three icons, and each
  PNG has the stated size.
- A2 An anchor: the precache list equals `/`, `config.js`, the import graph of `gap/ui.js`, the
  manifest and the chart library.
- A3 After one online visit, `/#sample` reloads with the network off and shows the sample report
  (Severe gap, 76.9%). `/docs`, visited once, opens offline as the docs. `/pricing`, never
  visited, shows the offline page, not the app.
- A4 Online, a changed file is served fresh on the next load. A missing file answers 404, not an
  old copy. A click on a `.html` link still lands on its page.
- A5 `#code=`, `#sample` and `#snap=` links behave as before.
- A6 The install entry is hidden until `beforeinstallprompt` and after `appinstalled`.
- A7 The set of hosts the app contacts is the same as before.

## Part B: live capture

### B-1. Server (`server/`, zero dependencies, Node 18+)

`server/config.mjs` (constants of R8-8), `server/store.mjs` (files, clock injected),
`server/server.mjs` (`node:http`, routes). Listens on `0.0.0.0:$PORT`. It serves no files.

| Route | Answer |
|---|---|
| `GET /healthz` | 200 `ok`. Touches no file. |
| `GET /api/capture/status` | 200 `{enabled, retentionDays, maxEvents, maxBytes}`. `enabled` is false when `CAPTURE_DIR` is unset or not writable. |
| `POST /api/capture/inboxes` | Needs an `Origin` listed in `SITE_ORIGINS` and `Content-Type: application/json`, else 403. 201 `{hookId, readKey}`. 429 with `Retry-After` over a rate; 503 `{error:"full"}` at the total cap. |
| `POST /hook/:hookId` | Decided from memory before the body is read: 404 for a malformed or unknown id, 429 over the inbox's rate or caps, 503 when 30 of its deliveries are already in flight or the store is off. Then 413 over 64 KB, counted on the stream. 503 if the append fails. Otherwise 200 `ok`, after the line is flushed to disk. Every refusal but the 404 is counted under R8-12. Other methods: 405 with `Allow: POST`. |
| `GET /api/capture/events?after=SEQ` | `Authorization: Bearer <readKey>`. 401 without a well-formed header, 404 for an unknown key, 429 with `Retry-After` over 30 reads a minute. 200 `{events:[{seq,t,ct,body}], next, more, count, createdAt, rejected:[{reason,from,to,n}], outages:[{from,to}]}`, at most 1,000 events or 1 MB. An event past 90 days is never in the answer, also between sweeps. |
| `POST /api/capture/rotate` | Bearer. 200 `{hookId}`; the old id answers 404 from then on. |
| `DELETE /api/capture/inbox` | Bearer. 204; the folder is gone. |
| anything else | 404. |

- Every answer: `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, JSON or `text/plain`. Nothing from a request is echoed back.
- CORS: `/api/capture/*` answers `Access-Control-Allow-Origin` only for an origin in
  `SITE_ORIGINS`, with `Vary: Origin`, headers `Authorization, Content-Type`, no credentials;
  `OPTIONS` answers 204. `/hook/*` sends no CORS header.
- Limits: `headersTimeout` 5 s, `requestTimeout` 10 s. Ids are checked against
  `/^[0-9a-f]{32}$/` before hashing and never used in a file path. The stored content type is
  cut to 100 characters. Invalid UTF-8 is stored with replacement characters; the docs say so.
- No request can end the process: the handler is wrapped and answers 500.
- Logs: one line at boot (caps, enabled or not), one per sweep (counts), errors by code. Never a
  message, an id, a key or an address.

### B-2. Store

```
CAPTURE_DIR/
  alive            epoch ms, rewritten every 10 s
  outages.jsonl    {from, to}
  inboxes/<sha256(readKey)>/
    meta.json      {v:1, hookHash, createdAt, lastEventAt, lastReadAt, nextSeq, rejected}
    events.jsonl   {seq, t, ct, body}     t = epoch ms on arrival
```

- At boot: read every `meta.json` into two maps (hook hash and read hash to folder); count each
  inbox's events and bytes; set `nextSeq` to the larger of the stored value and the last line's
  `seq` + 1; if `alive` is more than 20 s old, append the outage; run the sweep.
- One queue per inbox runs, in order: cap check, append, `meta.json` update (temp file, then
  rename). The sweep and delete use the same queue. `lastReadAt` is written at most once a day.
- `rejected` is the list of windows of R8-12.
- The sweep runs at boot and once a day (R8-6); events are removed by rewriting to a temp file
  and renaming.
- Written after the security review (15 findings, none critical; all but the first's root cause
  fixed): Node 20.10 or newer is required, because an older Node ignores the `flush` option and
  would answer 200 before the alert is on disk; the server refuses to start below it. Temp files
  are flushed before the rename. At start an inbox is deleted only when it has neither a meta
  file nor an alert; one that holds alerts but cannot be read is skipped and logged, never
  deleted, and its address answers 404 until a person repairs it. One bad inbox does not stop
  the others. `seq` and the time of the last alert are rebuilt from the events file. A failed
  append is cut back, so the next line starts clean. A failed delete or "New address" changes
  nothing.
- Changed after the review of the client: the empty-inbox rule was 7 days from creation whatever the
  owner did. A strategy that does not trade for a week would have lost its inbox under the first
  alert it was waiting for. It is now 30 days, and a read counts as use.
- Considered and not adopted: deleting inboxes that were never read after 7 days. A scripted
  attacker adds one read; a real user whose first read failed would lose their alerts.

Acceptance (`tests/server.test.mjs`, node:test, temp folder, ephemeral port, injected clock):
- B1 Create, post, list, rotate, delete give the codes above; after delete no file remains.
- B2 A wrong key reads nothing (404). A request from an unlisted origin gets no CORS header;
  creation from it gets 403.
- B3 Over-size, over-rate and over-cap deliveries get their codes, store nothing and are counted
  in `rejected`. 50 deliveries at once, 10 below the cap, store exactly 10.
- B4 1,000 malformed URLs, headers and bodies, then `/healthz` still answers 200.
- B5 Stop for more than 20 s, start: `outages` holds the window.
- B6 With the clock moved: events past 90 days are gone, an empty 7-day-old inbox is gone,
  nothing else is.
- B7 `{"passphrase":"x","action":"buy"}` is stored without "x"; a plain-text body is unchanged.
- B8 With an unwritable folder: status says disabled and `/hook` answers 503.
- B9 The output captured during B1 to B7 contains no message, id, key or address.
- B10 `npm test` runs this file too.

### B-3. Client

`site/gap/capture.js`, pure:
- `eventsToCsv(events, label) -> string`. Header `Time,Name,Ticker,Description`. Every field
  quoted, quotes doubled. Time is `YYYY-MM-DDTHH:mm:ssZ`: from the message's `timenow` when
  `parseTime` reads it and it is within 86,400 s of `t`, else from `t`. Name is the message's
  `name` when it is a non-empty string of at most 100 characters, else `label`. Ticker is the
  message's `ticker` when it is a string, else empty. Description is the message.
- `hookTemplate(name) -> string`: one line of JSON with every placeholder in quotes:
  `name`, `"ticker":"{{ticker}}"`, `"action":"{{strategy.order.action}}"`,
  `"id":"{{strategy.order.id}}"`, `"price":"{{strategy.order.price}}"`,
  `"contracts":"{{strategy.order.contracts}}"`, `"position":"{{strategy.market_position}}"`,
  `"bar":"{{time}}"`, `"timenow":"{{timenow}}"`.
- `captureGaps(outages, rejected, createdAt) -> [{from, to, reason}]`, merged and sorted.
- `makeCode(hookId, readKey)`, `parseCode(text)`.

`site/gap/capture-client.js` (R8-14): `status`, `createInbox`, `listEvents`, `rotate`,
`removeInbox`.

The block sits next to the Alerts slot and exists only when `PC_CONFIG.captureUrl` is set. One
inbox per browser; the code and the label are kept in this browser's storage.

| State | What the user sees |
|---|---|
| Closed | A "Live capture (beta)" button. No request has been made. |
| Opened, no code | The consent text, "Start capturing", and "I have a code". |
| Just created | The code, "Save this code. It is the only way back to your captured alerts, and anyone who has it can read and delete them.", and a "Copy code" button; the rest appears after "I saved it". |
| Active | The beta line (R8-13); the webhook address with a copy button; the three steps; the message with a copy button; "N alerts captured since <date>"; "Load captured alerts"; "New address"; "Delete everything"; "Show my code". |
| Key unknown (404) | The code is **kept**, in storage and on screen: a 404 can be the server's own fault (an inbox it skipped at start, storage that is missing). "PineCheck's server has no inbox for this code right now. ..." with **Try again**, **Copy code** and **Forget this code**; only the last removes it. "Deleted" is said only after a 204. |
| Server off or unreachable | "PineCheck's capture server cannot be reached right now. Your code is kept." |
| No room (429 or 503 on create) | "No new inboxes can be opened right now. Try again later." |

Consent text: "Live capture keeps your alerts, so you do not need the Alerts log export for
them. If you turn it on, TradingView sends each alert's message to PineCheck's server, hosted at
Railway. PineCheck stores the message, its type and the time it arrived, for up to 90 days and up
to 5,000 alerts, and you can delete them at any time. Your files and scripts are still never
uploaded. Capture starts now: it has nothing from before you set it up. Do not send a message
that contains a password, a token or a bot secret."

Steps (wording checked against TradingView's help page when built): "1. In TradingView, create or
edit the alert for your strategy. 2. Under Notifications, turn on Webhook URL and paste the
address. 3. Replace the Message with the text below. TradingView needs a paid plan and two-factor
sign-in for webhooks. Its alert log has a Webhook status column that shows whether each one was
delivered."

"New address" asks first: "The old address stops working at once. Every alert that uses it must
be edited."

### B-4. What changes in the Reality tab for `source: 'capture'`

1. `liveWindow` runs with no trigger cap: no "TradingView keeps 100 per alert" note and no
   alerts dropped by that rule. No reminder is built.
2. The window ends at the time the alerts were loaded, not at the last alert.
3. Backtest signals whose match window overlaps a gap (R8-12) are left out of the comparison,
   like signals outside the window. One note per gap, at most five, then "and N more":
   "PineCheck's server was not receiving from <time> to <time>. <N> backtest signals in that time
   are left out." For a full or rate-limited inbox: "PineCheck turned away <N> alerts from <time>
   to <time> (<reason>)."
4. The line "Only the last 30 days and the last 100 triggers per alert are available." shows for
   a file only. For capture: "Captured by PineCheck since <date>. Kept for 90 days, up to 5,000
   alerts."
5. When any compared alert is timed by its arrival (no `timenow` in its message), the delay
   definition adds: "Some alerts carry no fire time, so their delay is measured to the moment
   PineCheck's server received them."
6. The "Want PineCheck to keep them?" waitlist line is hidden.
7. The source is saved with a saved report, which reopens without the server. A `#snap=` link
   gains no message, key or address.

Acceptance:
- B11 Messages holding commas, quotes, line breaks and `<img onerror=...>` survive
  `eventsToCsv` and the parser unchanged, and show as text.
- B12 The sample's 12 Trend Rider rows as events (each `t` at the row's time, each message with
  `name`, `ticker` and `timenow`) plus the sample List of trades give the sample report: Severe
  gap, 76.9%, 10 matched, 2 ghosts, 1 phantom, 1 duplicate.
- B13 150 captured alerts of one name and 5 of another: no truncation note, none left out, no
  reminder.
- B14 A gap covering one signal: that signal is not a ghost and one note names the window.
- B15 Headless, local site and local capture server, 1280 and 375 px: no request to the capture
  address before the block is opened; start, save the code, simulated deliveries (JSON as
  `application/json`, text as `text/plain`), load, report; new address kills the old one; delete;
  paste the code in a fresh profile; the 404 state; no page error.
- B16 With `captureUrl` empty: no block, no new host contacted, all suites as before.

Changed after the independent review of the client (14 findings, none critical):

- A report from captured alerts never says a signal "never fired". PineCheck knows only that no
  alert arrived, so the verdict says "brought no alert to PineCheck", the cards "no alert
  received", and the notes say what else can be behind it (an old or mistyped address, a failed
  delivery) and point to TradingView's Webhook status column.
- "New address" changes the code, because the code holds the address: the block shows the new
  code and says to save it. After a request for a new address that got no answer it says the
  address may have changed. After a pasted code it says the address shown is the one saved in
  the code.
- Every alert copied from the block had the same default name, so two alerts on one address
  were compared as one: the name field now says to give each alert its own name.
- The status line of the block is one element that stays in the page (a live region), and
  focus is put back after the block is rebuilt. Closing the block empties it.
- A request has a 15 s limit. An answer that comes back after the Alerts slot was filled by
  something else is not loaded over it. Times in a server answer that no date can be made of
  are refused.
- A captured report is not offered as a snapshot link: the link cannot carry its notes yet.
- A report with more than 500 gaps could be saved and then not read back: at most 500 are kept,
  and a report that would not be read back is not written.
- Considered and not adopted yet: letting the server return the current webhook address to the
  holder of the read key, so that the code is the read key alone and can never go stale. It
  means storing the hook id in clear on the server's disk, which R8-5 chose not to do.
- Both browser checks are in the repo: `tests/browser/app-check.mjs` and
  `tests/browser/capture-check.mjs`. They need Chrome and are not part of `npm test`.

### B-5. Privacy copy (gate P-3)

Rule: the commit that sets `captureUrl` in `site/config.js` carries all of this copy, so the pages
never describe a feature that is off, and never deny one that is on.

- Each page gains once: "Live capture is optional. If you turn it on, TradingView sends your
  alerts to PineCheck's server at Railway. PineCheck keeps up to 5,000 of them per inbox for up
  to 90 days, or until you delete them."
- Blanket lines are narrowed to what stays true, that files and scripts are never uploaded and
  that checks and reports run in the browser. Found at `efc8336` (to be searched again when
  built): `index.html:1256`; `docs.html:243, 556, 564, 576`; `home.html:7, 11, 673, 967, 1004,
  1027, 1177`; `pricing.html:280, 318`; `login.html:7, 11, 237`; `demo.html:379`;
  `site/README.md` ("no backend").
- "Coming next: a live history archive and drift alerts. Not available yet." is reworded on the
  pages that carry it, since capture is a first part of it.
- Docs, Privacy: what is stored (the message, its type, the time it arrived); what PineCheck
  does not store (your address, your browser); that Railway keeps its own request log for N days
  (N from P-1); where; for how long, including the 7-day and 120-day rules; how to delete; that
  anyone with the webhook address can add alerts or fill the inbox, and anyone with the code can
  read and delete them; the key names whose values are removed (R8-15); that one alert can
  appear twice after an outage (R8-10); that alerts sent while the server was down are lost and
  the report says when.
- An anchor fails if `captureUrl` is set and any page still carries a listed blanket phrase or
  lacks the capture sentence.

## Part C: backtest from Pine (outline, not built here)

PineCheck generates a block the user pastes into their strategy. On the first live bar it sends
the strategy's closed trades to the same inbox in chunks; the app turns them into a List of
trades. Before any code: every function name and limit is checked against the v6 reference, and
the owner compiles and runs it in TradingView (P-2). It gets its own spec after Part B is live.

## Tasks

Each task: failing test or anchor first, then code, then all suites, then a commit.

- T0 Railway settings moved off `railway.json` (owner, section above).
- T1 Icons and manifest (A1). T2 Service worker and registration (A2, A4). T3 Install entry and
  docs (A6). T4 Headless checks A3, A5, A7. T5 Review of Part A, then its merge question.
- T6 `server/config.mjs` and `server/store.mjs` (B3, B5, B6, B7, B8). T7 Routes, limits, CORS,
  logs (B1, B2, B4, B9, B10). T8 Security review of the server and fixes. T9 Gates P-0 and P-1,
  then the merge question for the server alone; after deploy, a live check with one throwaway
  inbox that is deleted at the end.
- T10 `capture.js` (B11, B12). T11 `source: 'capture'` in the Reality tab (B13, B14). T12
  `capture-client.js`, the block and its states. T13 Privacy copy, docs and anchors, with
  `captureUrl` still empty (B16). T14 Headless end to end (B15). T15 Review and fixes. T16 Gate
  P-3, then the merge question that sets `captureUrl`.
- Later, outside these tasks: P-2 removes the beta line.

## Review focus

- The receiver: a 10 MB body, a slow body, 1,000 inbox creations from one address and from many
  IPv6 addresses in one /64, a full disk, two deliveries at the same instant at the cap, an id or
  key that is almost right, a client-sent `X-Real-IP`.
- Secrets: do the hook id, the read key or the code reach a log, an address bar, a cache, a
  saved report, a `#snap=` link or a `Referer`?
- The service worker: an old copy after a deploy, a stored 404, a `.html` link, `#snap=` and
  `#code=` offline, an update while a report is on screen, a worker that throws.
- The claim: can any request carry a file or a script? Does any page say nothing leaves the
  browser while capture is on, or describe capture while it is off?
- False sentences on captured data: every note and definition the Reality tab can print, read
  once with a captured log in mind.
- A message that is markup, 64 KB on one line, invalid UTF-8, or JSON whose `name` is full of
  commas, quotes and line breaks.

## Not verified (each has an owner or a moment)

- Whether Railway overwrites a client-sent `X-Real-IP` (P-1: the per-address limit is tried with
  a forged header). The daily total is the backstop either way.
- Whether a Railway address stays the same for the life of a service, and whether the plan in
  use runs volume backups by default (P-1).
- How long a redeploy with a volume takes, and whether TradingView's resends bridge it (P-1,
  P-2).
- Whether one TradingView alert accepts a second webhook address, and the exact names in its
  alert dialog (P-2).
- Whether TradingView's phone app can set a webhook address (P-2).
- Part C: Pine v6 `strategy.closedtrades.*` names and message size limits.
- This second version of the spec, including R8-3, has not had its own independent read.
