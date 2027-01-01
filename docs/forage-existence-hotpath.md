# Avoid constructing an unlimited forage ticket for a Boolean probe

A short CPU profile of `ca9e3a750c5cb7abd14d560bb8a9dfd3a5cf8fb5`, seed 37, two legal building actions (gather and woodcutter) and 180 real game seconds (3,600 top-level ticks) produced 2,649 samples at 500 µs. `productionQueue` accounted for 473 inclusive samples, `forageLeft` 170 and `forageQuotaParts` 142; `forageUsedByCell` itself had 63 samples. In contrast the two pathfinding entry functions had only 28 self samples together. The immediate target is the Boolean scheduler probe rather than a riskier routing change.

Previously `forageLeft` generated the entire unlimited shared-tree-and-cell ticket, decorated every part with hut/season, and discarded everything except the existence Boolean. Before the first positive part, the old ticket algorithm cannot have changed its local cell totals. Thus existence is exactly whether any currently live, unoccupied, in-range tree has both individual and cell capacity above the same `1e-7` threshold. The new probe skips individually depleted trees and computes the existing shared cell totals only when a candidate survives that first check. It returns on the first positive amount. Seasonal ledger initialization, tree filtering, historical/felled tree entries in the shared cell aggregate, actual ticket order and all debit/production rules are unchanged. No new persistent or invalidation-dependent cache is introduced.

## Evidence

`node tests/forage-existence.mjs` compares the probe to the unmodified full ticket function, including its ledger side effects: three map seeds and 1,440 deterministic site/ledger comparisons, missing and old season state, fractional thresholds, dead-tree historical cell use, real shared debit, season change and snapshot rollback. The actual result is 5/5.

`node experiments/forage-existence-benchmark.mjs --baseline=/path/to/built/baseline-worktree` runs a bounded real A/B with the same unmodified native root and legal actions across old/new. All 30 complete snapshot comparisons matched; the six 180-second runs all ended with food 75.3 and the same exact-snapshot digest `2c9d8979`. This is equivalent behavior, not an economy-balance experiment. The digest includes world identity and will vary on newly generated roots; comparison always checks full state, not only the digest.

Wall time for actual `advance` only, three alternating pairs (ms, boot/snapshot observation excluded): old 1389.54 / 2354.48 / 2381.19; new 1418.37 / 2005.91 / 1403.89. The host timings varied considerably and the first pair is slightly slower, so do not claim a stable whole-game speedup from these runs.

The isolated query-only benchmark executes the equivalent unlimited-ticket predicate and the new predicate on the same real map and identical synthetic ledgers (warm-up, three alternating trials of 5,000 probes per arm). Results below are median wall times, with exact Boolean counts equal in every trial:

| Ledger | Old | New | Query ratio |
|---|---:|---:|---:|
| Fresh | 59.53 ms | 10.35 ms | 5.75× |
| Partially used | 917.29 ms | 847.00 ms | 1.08× |
| Exhausted | 931.11 ms | 46.68 ms | 19.95× |

The query fixture measures only availability computation, not game simulation or economic production. The actual whole-world A/B uses legal actions with no resource injection. No five-year/full-core execution or golden changes were undertaken.
