// In-process cache of compiled vm.Script, keyed by K = H(finalSource + normalized
// compile options). Reuse is behavior-safe: vm.Script is context-independent, so
// script.runInContext(freshCtx) evaluates the compiled code in that specific
// context with no state shared through the Script object. Each boot STILL creates
// its own vm.createContext; only compilation is reused, never context/state.
//
// Opt out (baseline behavior) with env FROSTHOLD_VM_CACHE=0.
import vm from 'node:vm';
import crypto from 'node:crypto';

const CACHE = new Map();
const STATS = { hits: 0, compiles: 0, bypassed: 0 };
const DISABLED = process.env.FROSTHOLD_VM_CACHE === '0';

// Stable key fragment from scalar compile options. Function-valued or object-valued
// options (e.g. importModuleDynamically) cannot be hashed by value, so we treat the
// site as non-cacheable and bypass, rather than risk a wrong cache hit that would
// silently change diagnostics/stack traces.
function keyFragment(opts) {
  if (opts == null) return '';
  const parts = [];
  for (const k of Object.keys(opts).sort()) {
    const v = opts[k];
    const t = typeof v;
    if (t === 'function' || t === 'object') return null; // unhashable -> not cacheable
    parts.push(k + '=' + String(v));
  }
  return parts.join('\u0001');
}

export function compileScript(source, opts) {
  if (DISABLED) { STATS.compiles++; return new vm.Script(source, opts); }
  const frag = keyFragment(opts);
  if (frag === null) { STATS.bypassed++; return new vm.Script(source, opts); }
  const key = crypto.createHash('sha256').update(source).update('\u0002').update(frag).digest('hex');
  const hit = CACHE.get(key);
  if (hit !== undefined) { STATS.hits++; return hit; }
  const script = new vm.Script(source, opts);
  CACHE.set(key, script);
  STATS.compiles++;
  return script;
}

export function vmCacheStats() {
  return { size: CACHE.size, hits: STATS.hits, compiles: STATS.compiles, bypassed: STATS.bypassed, disabled: DISABLED };
}
