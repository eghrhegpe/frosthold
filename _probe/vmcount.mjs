// vmcount.mjs — READ-ONLY vm.Script compile-call counter (ESM preload via --import).
// Wraps vm.Script (compile) and vm.createContext (boot marker) to COUNT ONLY.
// It does NOT time, does NOT cache, does NOT change execution semantics:
//   CountedScript extends the original vm.Script and delegates construction to
//   super(src, opts) unchanged; runInContext/runInNewContext come from the base
//   class, so a counted Script behaves identically to a real vm.Script.
// Emit goes to stderr via process._rawDebug on exit, one line: "VMCOUNT {json}".
//
// Design note (for the future vm.Script-reuse optimization proposal): the cache
// key must be K = H(source, compile options), NOT just H(source). This probe
// reports both distinctSourceSha (by H(source)) and distinctCompileKey (by
// H(source + filename + scalar compile opts)) so a same-source-different-options
// case is visible instead of silently collapsed. Distinct source-patch variants
// keep distinct keys and legitimately compile separately.
//
// Usage (run from the MAIN workspace, which has the built frosthold-threejs.html;
// the clean worktree lacks that build artifact and bootGame would ENOENT):
//   node --import file:///D:/GameDev/projects/frosthold/_worktrees/perf-hotspots/_probe/vmcount.mjs <script.mjs> [args]
// See README.md in this folder for the minimal repro commands and captured numbers.
import vm from 'node:vm';
import crypto from 'node:crypto';

const OrigScript = vm.Script;
const OrigCtx = vm.createContext;

const SCRIPTS = []; // one entry per `new vm.Script(...)`
let CTX = 0;        // vm.createContext count (~ bootGame invocations; a per-process boot ordinal)
let SEQ = 0;        // monotonic compile ordinal within this process

const sha = (s) => { try { return crypto.createHash('sha256').update(typeof s === 'string' ? s : '').digest('hex'); } catch { return 'na'; } };

// Stable, option-order-independent key over the *observable* compile options.
function optKey(opts) {
  if (!opts || typeof opts !== 'object') return '';
  const keys = Object.keys(opts).filter(k => typeof opts[k] !== 'function').sort();
  return keys.map(k => `${k}=${String(opts[k])}`).join(',');
}
const compileKey = (src, opts) => sha((typeof src === 'string' ? src : '') + '\u0000' + optKey(opts));

function site() {
  const st = (new Error().stack || '').split('\n');
  const f = st.find(l => !/node:|vmcount|at new /i.test(l) && /\.m?js/.test(l));
  return (f || '?').trim();
}

class CountedScript extends OrigScript {
  constructor(src, opts) {
    super(src, opts); // identical construction semantics
    SCRIPTS.push({
      seq: ++SEQ,
      boot: CTX,                       // boot ordinal this compile belongs to (createContexts seen so far)
      len: typeof src === 'string' ? src.length : -1,
      sha: sha(src),                   // H(source)
      opts: optKey(opts),              // serialized compile options
      key: compileKey(src, opts),      // K = H(source, options)
      filename: (opts && opts.filename) || null,
      site: site(),
    });
  }
}
vm.Script = CountedScript;
vm.createContext = function (...a) { CTX++; return OrigCtx.apply(this, a); };

function dump() {
  const byKey = {}, bySha = {};
  for (const r of SCRIPTS) {
    (byKey[r.key] = byKey[r.key] || { count: 0, len: r.len, sha: r.sha.slice(0, 12), opts: r.opts, filename: r.filename, sites: [] });
    byKey[r.key].count++;
    if (byKey[r.key].sites.length < 3 && !byKey[r.key].sites.includes(r.site)) byKey[r.key].sites.push(r.site);
    bySha[r.sha.slice(0, 12)] = (bySha[r.sha.slice(0, 12)] || 0) + 1;
  }
  process._rawDebug('VMCOUNT ' + JSON.stringify({
    pid: process.pid,
    scripts: SCRIPTS.length,
    contexts: CTX,
    distinctSourceSha: Object.keys(bySha).length,
    distinctCompileKey: Object.keys(byKey).length,
    byShaCounts: bySha,
    byKey,
  }));
}
process.on('exit', () => { try { dump(); } catch (e) { process._rawDebug('VMCOUNT_ERR ' + e); } });
