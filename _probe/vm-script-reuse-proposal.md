# Proposal (DRAFT): reuse compiled game module via `Map<K, vm.Script>`

Status: draft — design only, no implementation. Independent of the d-logistics
anchor-drift issue. Target: a separate branch, a separate commit, one concern.

## 1. Problem (measured, read-only probe `vmcount.mjs`)
The full ~1.14 MB game module is recompiled from scratch on **every boot**:
`new vm.Script(source + '\n' + HOOK, ...)` runs inside `bootGame()`, not at
module scope. The probe found `scripts == contexts` in every process, i.e. one
full compile per boot.

Evidence (this run, read-only, no timing):
- **architecture-isolation** (single process): 20 compiles over 20 boots;
  source sha `923a76da` (len 1,144,902) repeated 17x, sha `a8c55399` 3x
  => ~18 identical-source repeats.
- **economy-quick** (all 22 node processes): Σcompiles = **292** = Σboots;
  ΣdistinctSourceSha = 24 => **268 intra-process identical-source repeats**.
  The same sha `923a76da` also recurs across processes (extra, not counted).
- Source is ~1.14 MB in all cases; the compiled `Script` is byte-for-byte the
  same work repeated when the sha matches.

## 2. Root cause / call sites (two, not one)
1. `experiments/game-api.mjs:263` — used by architecture-isolation and most
   economy-quick files. Source = module-level `gameSrc` (`:8`), or
   `instrumentLaborSource(gameSrc)` when `options.ledger` (`:250`), plus a
   constant `HOOK`.
2. `tests/economy-conservation.mjs:139` — a second, independent `vm.Script`
   site with its own extracted source (different sha, len ~1,133,906).

The optimization must cover **both**.

## 3. Proposed change
Hoist compilation to a per-process cache keyed by a composite key:

```
K = H(source, compileOptions)
const scriptCache = new Map();
function compile(src, opts) {
  const k = sha256(src + "\u0000" + stableOptionsKey(opts)); // filename etc.
  let s = scriptCache.get(k);
  if (!s) { s = new vm.Script(src, opts); scriptCache.set(k, s); }
  return s;
}
// boot: create a fresh context each boot, reuse the compiled script
const ctx = vm.createContext(sandbox);
compile(source + "\n" + HOOK, { filename: "tianyuan-game-module.js" }).runInContext(ctx);
```

Key = `H(source, compile options)`, not `H(source)` alone: differing `filename`
or compile options change diagnostics/stack traces and must not be collapsed.
Distinct source-patch variants yield distinct K and legitimately compile
separately (that is correct work, not waste).

## 4. Why this is behavior-safe (and the check that proves it)
`vm.Script` is context-independent: compile once, then `runInContext(freshCtx)`
for each boot. Each boot still gets its own context, so game state stays
isolated exactly as today. The change replaces "parse+compile every boot" with
"parse+compile once, evaluate N times" — same evaluation, same context isolation.

Required verification (NOT yet done — must gate the commit):
- Determinism parity: run the affected suites with and without the cache and
  assert identical results/golden/state hashes (economy-conservation, first30,
  architecture-isolation are the natural sentinels).
- Confirm `bootGame` never relies on a freshly-parsed script identity (e.g. no
  per-boot reliance on `Script` object identity; only on `runInContext` output).

## 5. Projected effect (from measured counts)
- Per-process compiles drop from `num_boots` to `num_distinct_sources`:
  - architecture-isolation: 20 → 2 (distinct shas).
  - economy-conservation: 49 → 1; tool-career-contracts 25 → 1; etc.
- economy-quick whole-suite compiles: **292 → ~24** (Σdistinct across procs).
- This is compile/CPU work removed; wall-time gain depends on contention and
  must be re-measured contention-robustly (CPU-seconds + a co-run busy-loop
  control), not raw wall.

## 6. Honest limitations
- `Map<K, vm.Script>` fixes **intra-process** recompile only. The 22 separate
  node processes of economy-quick still each pay their first compile (the ~24
  floor). Collapsing that residual needs a different lever (consolidate the
  suite into fewer processes, or a persistent V8 code cache), which is a larger,
  separate decision — NOT part of this change.
- Memory: cache holds the few distinct compiled scripts per process (~1.14 MB
  each × distinct count, small since distinctSourceSha is low) — bounded, but
  worth a note.

## 7. Rollout
- Separate branch off `main`, separate commit: this change only.
- Keep the `vm.Script` call-count probe to compare before/after
  (`scripts` should fall from Σboots toward Σdistinct).
- Gate on determinism parity (item 4). No test-expectation changes, no
  parallelism, no behavior change expected.
- Deferred, out of scope: economy-quick process consolidation; d-logistics
  `labor probe anchor changed` anchor drift (separate bug).

## 8. Decision to confirm before implementation
- Is the intra-process-only scope acceptable as step 1 (given it leaves the
  22-process cold floor for a later decision)?
- Do we require determinism-parity across economy-conservation + first30 +
  architecture-isolation as the merge gate?
