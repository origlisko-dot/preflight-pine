// Caps and retention of the capture server (stage 8 spec, R8-6 and R8-8).
// Every number the docs and the consent text quote lives here.
const DAY = 86_400_000;
export const CONFIG = Object.freeze({
  maxBodyBytes: 64 * 1024,          // one alert message
  maxUrlChars: 2048,
  maxEvents: 5000,                  // per inbox
  maxInboxBytes: 3_000_000,         // per inbox, on disk
  alertsPerMinute: 60,              // per inbox
  maxPending: 30,                   // deliveries of one inbox being read or written at once
  readsPerMinute: 30,               // per inbox
  newInboxesPerDayPerAddress: 5,
  newInboxesPerDay: 50,             // all addresses together
  maxInboxes: 300,                  // lowered at start so that all inboxes fit in half the volume
  limiterKeys: 10_000,              // addresses remembered by the rate limiter
  retentionDays: 90,                // an event older than this is never served, and is deleted by the sweep
  emptyInboxDays: 30,               // an inbox that never got an alert, counted from when it was opened or last read
  idleInboxDays: 120,               // no alert and no read
  sweepEveryMs: DAY,
  heartbeatMs: 10_000,
  /* A redeploy of this service takes about 6 s. Under the old 20 s line that window was never
     recorded, so an alert lost to it looked like any other alert that never arrived. */
  outageMs: 5_000,                  // a stop longer than this is recorded as an outage
  stallMs: 3000,                    // so is a heartbeat this late: TradingView gives up after 3 s
  rejectJoinMs: 300_000,            // refusals closer than this are one window
  maxRejectWindows: 100,            // per inbox
  pageEvents: 1000,                 // one answer of GET /api/capture/events
  pageBytes: 1_000_000,
  headersTimeoutMs: 5000,
  requestTimeoutMs: 10_000,
  socketTimeoutMs: 30_000,
  connectionsCheckingMs: 1000,      // how often the two timeouts above are enforced
});
