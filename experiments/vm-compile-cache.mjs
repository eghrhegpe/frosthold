// In-process cache of compiled vm.Script, keyed by K = H(source, compile options).
// Reuse is behavior-safe: vm.Script is context-independent, so script.runInContext(freshCtx)
// evaluates the compiled code in that specific context with no state shared through the
// Script object. Each boot STILL creates its own vm.createContext; only compilation is reused.
//
// Key encoding is typed + length-prefixed (no separator-only framing): numbers vs strings
// cannot collide, and option values containing separators cannot forge an equal key. Source
// content itself is hashed, so a source change yields a new key (no stale reuse). Function /
// object / symbol option values are not hashable by value, so the site is treated as
// non-cacheable and bypassed rather than risking a wrong hit.
//
// Env: FROSTHOLD_VM_CACHE=0 disables the cache (baseline). FROSTHOLD_VM_CACHE_MAX=N caps the
// number of cached entries (default: unbounded; no eviction/LRU this round — observability only).
import vm from 'node:vm';
import crypto from 'node:crypto';

const CACHE = new Map(); // key -> { script, bytes }
const STATS = { hits: 0, compiles: 0, bypassed: 0, bytes: 0 };
const DISABLED = process.env.FROSTHOLD_VM_CACHE === '0';
const MAX_ENTRIES = (() => { const n = parseInt(process.env.FROSTHOLD_VM_CACHE_MAX, 10); return Number.isFinite(n) && n > 0 ? n : Infinity; })();

// Length-prefixed typed framing: write len then value for every variable-length field.
function put(h, tag, s) { h.update(tag); h.update(String(s.length)); h.update(s); }

function keyOf(source, opts) {
  if (typeof source !== 'string') return null;
  const h = crypto.createHash('sha256');
  put(h, 'S', source);
  if (opts != null && typeof opts === 'object') {
    for (const k of Object.keys(opts).sort()) {
      const v = opts[k];
      const t = typeof v;
      if (t === 'function' || t === 'object' || t === 'symbol') return null; // unhashable -> bypass
      h.update('O');
      put(h, 'K', k);
      put(h, 'T', t);          // encodes the value's type: 1 (number) != "1" (string)
      put(h, 'V', String(v));
    }
  }
  return h.digest('hex');
}

export function compileScript(source, opts) {
  if (DISABLED) { STATS.compiles++; return new vm.Script(source, opts); }
  const key = keyOf(source, opts);
  if (key === null) { STATS.bypassed++; return new vm.Script(source, opts); }
  const hit = CACHE.get(key);
  if (hit !== undefined) { STATS.hits++; return hit.script; }
  const script = new vm.Script(source, opts); // compile first; a throw leaves the cache untouched
  const bytes = typeof source === 'string' ? source.length : 0;
  if (CACHE.size < MAX_ENTRIES) { CACHE.set(key, { script, bytes }); STATS.bytes += bytes; }
  STATS.compiles++;
  return script;
}

export function vmCacheStats() {
  return { size: CACHE.size, maxEntries: (MAX_ENTRIES === Infinity ? null : MAX_ENTRIES),
    hits: STATS.hits, compiles: STATS.compiles, bypassed: STATS.bypassed,
    approxCachedSourceBytes: STATS.bytes, disabled: DISABLED };
}
