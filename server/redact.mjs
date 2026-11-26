// R8-15: bot integrations put their secret in the alert message. Before a JSON message is
// stored, the value of any key whose name looks like a secret is replaced, at every level
// this module checks. The rule is by substring of the key name; the docs list the substrings.
//
// A message with such a key is stored re-written: its numbers and spacing can change (a long
// integer loses digits, 0.10 becomes 0.1). A message without one is stored byte for byte.
export const REMOVED = '[removed by PineCheck]';
/* A message too deep or too large to check cannot be called clean, so it is not stored. */
export const UNCHECKED = '[message removed by PineCheck: too deep or too large to check for secrets]';
const SECRET_KEY = /pass|pwd|secret|token|api[-_]?key|^key$|auth|signature|license|webhook/i;
const MAX_DEPTH = 8;
const MAX_NODES = 5000;
const BOM = String.fromCharCode(0xfeff);

export function redactSecrets(body) {
  const text = String(body ?? '');
  let value;
  try { value = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text); } catch { return body; }
  if (value === null || typeof value !== 'object') return body;
  let changed = false, nodes = 0, unchecked = false;
  /* A stack, not recursion: the depth of a hostile message is not this function's stack. */
  const stack = [[value, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (++nodes > MAX_NODES) { unchecked = true; break; }
    const keys = Array.isArray(node) ? node.keys() : Object.keys(node);
    for (const key of keys) {
      if (!Array.isArray(node) && SECRET_KEY.test(key)) { node[key] = REMOVED; changed = true; continue; }
      const child = node[key];
      if (child === null || typeof child !== 'object') continue;
      if (depth + 1 > MAX_DEPTH) { unchecked = true; break; }
      stack.push([child, depth + 1]);
    }
    if (unchecked) break;
  }
  if (unchecked) return UNCHECKED;
  if (!changed) return body;
  try { return JSON.stringify(value); } catch { return UNCHECKED; }
}
