# Economy conservation: remove duplicate short execution

The short transactions and five-year integration check have different purposes and independent fixtures. Keep every existing assertion, every intentional fault injection, and the complete 36,000-step / five-save-load EC3 run. The previous `full` and `release` plans ran the EC short transactions twice: once through `economy-quick` and again before EC3 through `economy-full`. The other scripts in `economy-quick` are not covered by EC3 and remain selected. Material conservation remains separate.

| Entry | Executes |
| --- | --- |
| `node tests/economy-conservation.mjs --quick` | EC1/2/4/5/6/7, 70 short checks in the audited revision |
| `node tests/economy-conservation.mjs --long-only` | EC3, seven assertions, fresh five-year world |
| `node tests/economy-conservation.mjs` | Both partitions, as before |
| `node tests/economy-conservation.mjs --plan` (optionally with one partition flag) | Only reports dispatcher selection, no world starts |
| `npm run test:full` / `npm run test:release` | Quick group (including all other short commands), then the long supplement, exactly once each |

If incrementally selected, the long supplement requires the short group as well. Their command signatures, input hashes and receipts are separate: an older combined EC invocation or a short receipt alone cannot satisfy the new long supplement. The result guard checks executed phase identity, expected positive assertion counts and uniqueness, and 36,000 actual top-level step calls plus five attempted year-end save/load pairs in EC3. The original EC3 assertions still check the actual save/load results and conservation. A failed or shortened phase is not green. No simulation state is shared between phases or across fixtures.

## Targeted evidence

Isolated source baseline `d314bdaad88b754802add384d2708c8e0325f161`, same built production HTML, same command `node tests/economy-conservation.mjs --quick`:

- Before: 70/70, measured 8.49 s wall.
- After: 70/70, measured 6.41 s wall; 42 fresh VM worlds counted in the short partition.
- All 70 PASS lines and all 27 actual EC4 transaction receipt lines were byte-identical.
- Verified quick/full/release and changed-selection plans, including unknown-file conservative expansion; missing, duplicate, wrong-phase and shortened evidence negative controls. No long simulation was run for this refactor.

The duplicate removal avoids one 42-boot short execution (observed cost about 6–9 seconds in these two single runs) whenever both groups run cold or reuse is disabled. This is not a measured full-suite speedup; timing varies with load, and the long test's historical planning estimate is deliberately left conservative. The seven long checks and their 36,000 iteration body were not weakened; only the dispatcher and actual counters changed. The current revision's full five-year outcome has not been verified here. Earlier reports of EC3.3 coverage failures remain independent.
