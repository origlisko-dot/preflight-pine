// R8-15: bot integrations put their secret in the alert message. Before a JSON message is
// stored, the value of any top-level key whose name looks like a secret is replaced.
// The rule is by substring of the key name; the docs list the substrings.
export const REMOVED = '[removed by PineCheck]';
const SECRET_KEY = /pass|secret|token|api[-_]?key|auth|signature/i;

/* Returns the message unchanged, byte for byte, unless it is a JSON object with such a key. */
export function redactSecrets(body) {
  let value;
  try { value = JSON.parse(body); } catch { return body; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return body;
  let changed = false;
  for (const key of Object.keys(value)) {
    if (SECRET_KEY.test(key)) { value[key] = REMOVED; changed = true; }
  }
  return changed ? JSON.stringify(value) : body;
}
