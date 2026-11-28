# Stage 8: the privacy copy that ships when live capture is switched on (owner gate P-3)

Nothing in this file is on the site yet. It is the wording the owner approves. The commit that
puts the capture server's address into `site/config.js` (`captureUrl`) applies all of it at
once; `tests/regression.mjs` section [14] fails if that commit leaves a page that still says
nothing is uploaded, or a page that does not mention capture. Until then the same section
fails if any page describes capture.

Line numbers are those of the branch `feature/stage8-capture-client`. They are searched again
when the copy is applied. Two rules for that commit:

- Many lines hold an older Hebrew text in the page and the English one in a `data-en`
  attribute. The site is English-only, but the Hebrew text is what a browser without
  JavaScript shows. Every line changed below gets the same English sentence in both places.
- The same commit adds anchors that pin each number in the new docs text (90 days, 5,000
  alerts, 3 MB, 64 KB, 60 a minute, 30 days, 120 days, 100 times) to `server/config.mjs`, and
  adds `site/README.md` and the phrases marked (new) below to the list the anchor checks.

## The sentence every page gains once

> Live capture is optional. If you turn it on, TradingView sends your alerts to PineCheck's
> server at Railway. PineCheck keeps up to 5,000 of them per inbox for up to 90 days, or until
> you delete them.

Where: the app, in the list under the Reality panel; home, in the FAQ answer below; pricing, in
the privacy line below; docs, in the Privacy section; login, after its one-line description.

## Lines that are narrowed to what stays true

What stays true with capture on: checks and reports run in the browser, and the two files, the
scripts and saved reports are never uploaded. What stops being true: "everything", "nothing is
uploaded", "no server", "two files" as the only way in.

| Where | Now | Proposed |
|---|---|---|
| `index.html:1279` | Export two files from TradingView and drop them anywhere on this panel, together or one at a time. Nothing is uploaded. | Export two files from TradingView and drop them anywhere on this panel, together or one at a time. Your files are not uploaded. |
| `home.html:7` and `:11`, `login.html:7` and `:11` (page descriptions) | ... Everything runs in your browser; your files never leave it. | ... Checks and reports run in your browser; your files never leave it. |
| `home.html:673` | 0 files uploaded: everything runs in your browser | 0 files uploaded: checks and reports run in your browser |
| `home.html:967` (FAQ) | No. Every check, backtest and saved script runs and persists locally on your machine — nothing is ever uploaded to a server. | No. Every check, backtest and saved script runs and persists locally on your machine, and your files and scripts are never uploaded. Live capture is optional. If you turn it on, ... (the sentence above) |
| `home.html:1004` | Free and private. No account, no upload, nothing to install. | Free and private. No account, no file upload, nothing you have to install. |
| `home.html:1027`, `pricing.html:318`, `docs.html:589`, `login.html:237` | ... Everything runs in your browser. | ... Checks and reports run in your browser. |
| `home.html:1177` (new) | ... It all runs in your browser. | ... The checks run in your browser. |
| `home.html:1178` | Your code never leaves the browser — checks, backtests and your library are stored locally only. No tracking, no server upload. | Your code never leaves the browser. Checks, backtests and your library are stored locally only. No tracking, and no file is uploaded. |
| `pricing.html:280` | Every check and every backtest runs in your browser. Your script and your data are never uploaded to a server. | Every check and every backtest runs in your browser. Your script and your files are never uploaded. Live capture is optional. If you turn it on, ... (the sentence above) |
| `demo.html:379` (new) | Free, and it never leaves your browser. | Free, and your script never leaves your browser. |
| `docs.html:244` | PineCheck runs entirely in your browser and never uploads your files or your code. | PineCheck's checks and reports run in your browser, and it never uploads your files or your code. |
| `docs.html:280` (new) | (the Reality tab) matches two files exported from TradingView ... | (the Reality tab) matches the List of trades exported from TradingView with your alerts: the exported Alerts log, or alerts PineCheck captured ... |
| `docs.html:323` (new) | Export reminder. The report says when to export the Alerts log again ... The sample report has no reminder. | Export reminder. A report made from an exported Alerts log says when to export it again ... The sample report, and a report from captured alerts, have no reminder. |
| `docs.html:331` (new) | Only the last 30 days and the last 100 triggers per alert are available. | In an exported Alerts log only the last 30 days and the last 100 triggers per alert are available. Captured alerts have PineCheck's own limits; see Live capture. |
| `docs.html:569` (Privacy) | ... there is no server upload and no tracking or advertising cookies. | ... your files and scripts are never uploaded, and there are no tracking or advertising cookies. (followed by the new paragraph below) |
| `docs.html:577` (FAQ) | Never. Everything runs locally in your browser; there is no server component to send code to. | Never. Your code is checked locally in your browser and is not sent anywhere. |
| `site/README.md:5` | static site — no backend, no build step. | static site with no build step. The optional live capture server is in `server/`. |
| `docs.html:552`, `home.html:949`, `pricing.html:261` | Coming next: a live history archive and drift alerts. Not available yet. | Live capture (beta) keeps your alerts for up to 90 days. Coming next: a longer history archive and drift alerts. Not available yet. |

## New: docs, Privacy section

> **Live capture.** Live capture is optional. If you turn it on, TradingView sends your alerts
> to PineCheck's server at Railway. PineCheck keeps up to 5,000 of them per inbox for up to 90
> days, or until you delete them.
>
> What is stored for each alert: its message, its content type and the time it arrived. What
> is stored for the inbox: when it was opened, when its last alert arrived, the day it was last
> read, and the times and counts of deliveries PineCheck turned away. PineCheck does not save
> your address or your browser to disk; when you open an inbox your address is held in memory
> for up to a day, to limit how many one address can open. Railway, the host, keeps its own log
> of every request for 7 days: address, browser, time and path, and the path of a webhook
> delivery contains your webhook address.
>
> An inbox that has received no alert is deleted after 30 days in which it was not opened or
> read. An inbox with no alert and no read for 120 days is deleted too. **Delete everything**
> in the Live capture block removes the inbox and its alerts from PineCheck's server at once.
>
> Anyone who has your webhook address can add alerts to your inbox, or fill it; they cannot read
> it. Anyone who has your capture code can read your alerts and delete them. Keep both private.
> **New address** replaces the webhook address, and with it the code. The code is kept in this
> browser's storage: clearing the browser's data removes the code from the browser, not the
> inbox from the server, so keep a copy of it.
>
> Before a JSON message is stored, PineCheck replaces the value of any field whose name contains
> pass, pwd, secret, token, apikey (also written api_key or api-key), auth, signature, license
> or webhook, or is exactly "key". A message that has such a field is stored re-written, so its
> numbers and spacing can change. A message too deep or too large to check is replaced by a
> notice, which counts as an alert. Plain-text messages are stored as sent, so do not put a
> password or a bot secret in one.
>
> Alerts sent while PineCheck's server was down, restarting or full are not captured. The
> report names the times PineCheck recorded: a stop longer than 20 seconds, a time it was too
> slow to answer, and the last 100 times it turned deliveries away. It leaves out the backtest
> signals in those times, so they are not counted as alerts that never arrived. A shorter stop,
> or a delivery to an old address, is not recorded by PineCheck; TradingView's alert log shows
> each delivery in its Webhook status column. After a stop one alert can also appear twice,
> because TradingView sends it again.

The 7 days are the log retention of the Railway plan in use. Read off at gate P-1 on 2026-11-29:
the workspace is on Hobby (Railway CLI, `workspace.plan`), and Railway's logs page lists 7 days
for Hobby (30 for Pro). If the plan changes, this number changes with it.

## New: docs, Reality section

> **Live capture (beta).** Instead of exporting the Alerts log, you can let PineCheck keep your
> alerts as they fire. Open **Live capture (beta)** on the Reality tab, press **Start
> capturing**, and save the code it shows: it is the only way back to your captured alerts.
> Then, in TradingView, turn on the webhook option of your alert, paste the address PineCheck
> shows as its URL, and put the message PineCheck shows in the alert's message. Give each alert
> that uses the address its own name. TradingView allows webhooks on its paid plans, with
> two-factor sign-in turned on. Its alert log has a Webhook status column that shows whether
> each alert was delivered.
>
> Capture starts with the first alert that arrives and has nothing from before. To compare,
> load your List of trades as usual and press **Load captured alerts**. The 30-day and
> 100-trigger limits of TradingView's log do not apply to captured alerts; PineCheck's own limits
> do: 90 days, 5,000 alerts and 3 MB per inbox, 64 KB per message, 60 alerts a minute. An inbox
> that has received no alert is deleted after 30 days in which it was not opened or read.
>
> In a report from captured alerts a ghost means PineCheck received no alert for that backtest
> signal. An alert can fire in TradingView and still not arrive: an old or mistyped webhook
> address, or a failed delivery. Such a report cannot be shared as a snapshot link yet.
>
> Beta: built to TradingView's published webhook format and not yet tested against a live
> TradingView alert.

The last line is removed after gate P-2.
