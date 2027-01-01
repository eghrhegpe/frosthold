# Wide-map depot reachability proof

This change is independent of the tree geometry index. It does not replace
the placement guard, weaken legality, alter the world dimension validator, or
change the actual transport route. Width <=31 keeps the old row bitset
implementation; complex hall topology always uses the old exact full-label
oracle.

For width >31, a multi-source BFS begins at the currently unblocked depot
cells in the original village component, ignoring the proposed building's
stamped footprint. If every surviving hall-neighbor anchor is reached, every
component adjacent to the hall contains at least one depot cell. Whichever
component is largest under the old rule therefore retains depot access.
If not all anchors are reached, fall back to the old full-label predicate
(which compares true component sizes, not just local connectivity). If all
anchors are removed, preserve the old no-adjacency/no-prediction result.
The scratch visited array is reused and cleared only for visited cells, before
the exact fallback can overwrite its queue. No result is cached across
candidate queries.

## Independent guard study

On `a4dc738a30cb36eaa73dffa9228f2bb3ed84a73a`, a separate in-memory candidate
matched the full ordered cold plot query, including original result order:

| grid | original wall ms | local proof wall ms | ratio |
|---|---:|---:|---:|
| 32² | 86.65 | 31.47 | 2.75× |
| 33² | 75.20 | 43.13 | 1.74× |
| 36² | 171.39 | 74.07 | 2.31× |
| 64²* | 690.69 | 111.83 | 6.18× |
| 128²* | 4965.32 | 337.07 | 14.73× |

The study also compared 8200 random/controlled block fixtures against the
exact oracle, including 254 actual rejects, complex hall conditions,
all-anchors-blocked and all-depot-blocked. It forced the local proof on all
widths in the existing tests/depot-ring.mjs D1–D12, all passed. The formal
implementation keeps the small-width branch unchanged.

## Combined actual gather placement

The [tree space report](forest-space-performance.md) already measured one
full strict seed11 first-season trajectory, then the authoritative gather
site query at 128². With this guard **and** that tree index, one additional
same-scenario integrated cold query takes 1591.84ms wall / 1980.13ms CPU.
Historic original was 38775.08ms; tree-only 5850.81ms. This is a combined
24.4× measured wall improvement in one cold query, not a frame-rate claim.
There are still 16,192 forest queries and 17,264 canPlace checks, no disabled
guard. All 16,008 candidate coordinates and ordering match:

`8b026ac1f1af260027841787325912659f240f6c8294bc2fc04d080be67f278c`

Actual final state: five residents, wood6, food5.75, health54.5, no changed
initialization/provisioning. The combined follow-up matched the historic
candidate-order hash and final reported values, not a fresh paired full
snapshot replay of that earlier 128 world. New paired whole-world native
tests and exact original-guard checks remain independent.

`* `64/128 are research-only with the existing VM size-validation override.
Production stays 18–36; do not proclaim browser support or change saved world
dimensions based on headless timing. Tested combined HTML SHA256:
`dcd183fa766d7bfd39cae382a152b4be0917596775c759bc7beeafea3ac09bcc`;
candidate guard source SHA256:
`69cf061fe4934fae4c827c196b499e3404b62036885c0c420058b00e82bdd1e3`.

```sh
node build.mjs
node tests/depot-wide-guard.mjs
node tests/depot-ring.mjs
timeout 40s node experiments/forest-space-performance.mjs --size=128 --index-only
```

The new native contracts validate full ordered plot lists on 32×32, 33×34 and
36×35; 300 additional explicit block projections against the full oracle; a
distant single-corridor choke rejecting on a wide-world mechanism fixture;
and scratch clearing. No economic, path-cache, population scheduler, or
warehouse policy changes in this commit.

After integration on `ee0d95e09d27f3812139295e1224156cc9925609`, the new
critical-delivery-cell overlay uses the same `depotSealedAfter` predicate for
one stamped cell at a time; no new depot or hall anchors are introduced.
The wide native test now compares the entire overlay list with the original
full-label reference and confirms the wide single-corridor choke is included.
The existing depot-critical and access-point selftests also pass. The historical
128 timing above remains tied to its earlier exact built source, not this
later concurrent integration.
