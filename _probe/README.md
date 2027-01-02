# vmcount probe (read-only compile-call counter)

Purpose: measure **how many times the whole ~1.14 MB game module is recompiled**
by `new vm.Script(...)`, to decide whether hoisting `vm.Script` to a reusable
module-level cache (`Map<K, vm.Script>`) is worth an independent optimization.

This probe **counts only**. No timing, no caching, no production-code change.
`CountedScript extends vm.Script` and delegates `super(src, opts)` unchanged;
`runInContext`/`runInNewContext` come from the base class, so counted scripts
behave identically to real ones (verified: `runInContext` still returns the
correct value under the probe). Output is one stderr line `VMCOUNT {json}` per
process, keyed by PID.

## Run from the MAIN workspace
The clean worktree lacks the built `frosthold-threejs.html` (a build artifact,
untracked), so `game-api.mjs` would ENOENT there. Run the suites from the primary
checkout (which has the HTML); compile counts are structural and identical.

```
node --import file:///D:/GameDev/projects/frosthold/_worktrees/perf-hotspots/_probe/vmcount.mjs <script.mjs> [args]
```
(Use the LONG path `C:/Users/zhujieling11/...` for the probe URL too if you move
it into temp — the `ZHUJIE~1` short name breaks the `file://` URL.)

## Minimal repro
```
cd /d D:\GameDev\projects\frosthold
# architecture-isolation (single process): expect scripts == contexts, few distinct sources
node --import file:///D:/GameDev/projects/frosthold/_worktrees/perf-hotspots/_probe/vmcount.mjs tests\architecture-isolation.mjs

# economy-quick = 22 separate node commands; loop them and sum scripts / distinctSourceSha
# (matrix group "economy-quick"; each is a distinct PID). Ignore wall time — not a benchmark.
```

## Captured numbers (read-only evidence, this run)
Invariants observed: `scripts == contexts` in every process => **one full
`vm.Script` compile per boot** (game-api.mjs:263; economy-conservation.mjs:139).

- architecture-isolation: 20 compiles over 20 boots; sha `923a76da` len 1,144,902
  repeated 17x, sha `a8c55399` repeated 3x => ~18 identical-source repeats.
- economy-quick (all 22 processes): sum(scripts) = **292** = sum(boots);
  sum(distinctSourceSha) = 24 => **268 intra-process identical-source repeats**;
  cross-process duplicate of the same sha is additional. Two vm.Script sites
  (game-api:263 x 21 procs, economy-conservation.mjs:139 x 1).

## Cache-key design note (for the optimization, not this probe's job)
The reuse cache key must be `K = H(source, compile options)`, not `H(source)`
alone — differing `filename`/compile options change stack traces and diagnostics.
The probe already emits both `distinctSourceSha` and `distinctCompileKey`; if the
latter is greater, same-source-different-options is present and must not be
collapsed. Distinct source-patch variants yield distinct keys and legitimately
compile separately.

## Deferred (separate issue, not perf)
`experiments/d-logistics-batch-experiment.mjs` aborts with
`AssertionError: labor probe anchor changed: actual harvest source` before any
vm.Script compile — its in-memory patch anchor has drifted from the current
build. Its per-variant compile count is not observable until that anchor is
fixed. Kept OUT of this optimization proposal.
