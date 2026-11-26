// Caps and retention of the capture server (stage 8 spec, R8-6 and R8-8).
// Every number the docs and the consent text quote lives here.
export const CONFIG = Object.freeze({
  maxBodyBytes: 64 * 1024,          // one alert message
  maxUrlChars: 2048,
  maxEvents: 5000,                  // per inbox
  maxInboxBytes: 3_000_000,         // per inbox, on disk
  alertsPerMinute: 60,              // per inbox
  newInboxesPerHourPerAddress: 5,
  newInboxesPerDay: 50,             // all addresses together
  maxInboxes: 300,                  // lowered at start so that all inboxes fit in half the volume
  retentionDays: 90,                // an event older than this is deleted by the sweep
  emptyInboxDays: 7,                // an inbox that never got an alert
  idleInboxDays: 120,               // no alert and no read
  heartbeatMs: 10_000,
  outageMs: 20_000,                 // a stop longer than this is recorded as an outage
  pageEvents: 1000,                 // one answer of GET /api/capture/events
  pageBytes: 1_000_000,
  headersTimeoutMs: 5000,
  requestTimeoutMs: 10_000,
});
