# Exact forest spatial ranges and cold placement

Measured on production source `a4dc738a30cb36eaa73dffa9228f2bb3ed84a73a`
(src tree `35083cb9636f1b22dab2b5feb8f1f2589be01926`). The only candidate
production change is in `src/48-first-30.js`. Existing forestry-candidate
window optimization and depot-ring predicate are retained as-is.

## Mechanism and invariants

Previously the cold `forestTrees({x,z})` used every tree position to construct
a distance list, then filtered and sorted it. The per-hut WeakMap did not help
cold placement's thousands of distinct hypothetical sites. Now a lazy shared
geometry index has integer world-coordinate rows and columns, each with stable
array positions of matching tree records. It holds only geometry and rebuilds
once per existing `forestPositionsVersion`, not per query. Each query visits
the radius bounding square plus one conservative cell on each edge and applies
the unchanged `Math.hypot(...) <= 4.5` test, followed by distance and original
array index order to preserve ties exactly. Non-numeric/extreme queries retain
the original complete scan. The index is on actual trunk coordinates, not
necessarily the recorded terrain cell (old saves allow finite off-cell
coordinates). This preserves old imported positions as well.

The index includes **all** historical records, including felled trees and
saplings. The existing final live filter still checks removedForest and actual
current building occupation every call. New/reused slots and both old/new
record restores advance the existing geometry version; grow/fell/occupancy
changes need no geometric rebuild. Repacking render slots does not reorder
records. No additional ledger, saved fields, RNG calls or production rule
changes; food remains shared per tree and cell, with the old ticket ordering.

## Native A/B

One old→new pair per map, same real source except the old full-tree
`forestTrees` is substituted in the research VM before boot; same strict
seed11 startup, actual camp order, three connected legal wood-clear cells,
1,800 0.05s ticks through t90. No gifted resources or altered forest capacity.
Then cold authoritative gather siteScan, compare **all** legal rotations/centers
in output order, warm public GameAPI.sites and all actual action receipts and
six complete snapshots (only independent fresh world identity normalized).
64/128 are research-only by overriding the size validator in memory. The
normal production size range stays 18–36. Neither test proves browser
performance or a viable enlarged settlement.

| size | tree records | ordered legal gather sites | old→index cold wall ms | old→index CPU ms | forestTrees inclusive wall ms | cold queries/checks |
|---|---:|---:|---:|---:|---:|---:|
| 22² | 118 | 351 | 23.69→16.21 | 47.36→28.41 | 11.86→6.19 | 411/635 |
| 36² | 397 | 1124 | 238.78→80.31 | 316.88→176.31 | 171.68→25.81 | 1228/1564 |
| 64²* | 1468 | 3852 | 2145.62→541.44 | 2273.83→735.98 | 1687.21→137.87 | 4020/4580 |
| 128²* | 6243 | 16008 | 38775.08→5850.81 | 38638.20→6405.44 | 31680.63→559.53 | 16192/17264 |

Measured cold wall improvements: 1.46×, 2.97×, 3.96×, 6.63× respectively.
128 forest-query inclusive speedup 56.6×; unchanged full placement guard and
other work now dominate. All candidate lists and their exact order, actions,
and six snapshot comparisons per dimension were equal. Each arm ended five
residents, health54.5. The optimized cold placement scans rebuilt the geometry
index zero times (already initialized by the actual opening); same-position
warm result stays cached by the existing GameAPI signature. Single pair
measurements vary by VM/GC, not a universal speed ratio.

Source/build evidence:
- candidate source SHA256
  `2d131dc1b019bd96c356a666e84ef6eec7d1ca8115c9e45087e2da5b38523ef9`
- tested HTML SHA256
  `af35e6fe3227bef3d27e5abf03d4f43c4024d4145ed2e1cb48fc0a39ee717d9f`
- reference function SHA256
  `b1244bc6ec1b21f46418b3812fb89209e6bf9cf88730af35a3674539a966933f`

Ordered list SHA256, both reference and index:
- 22: `67a792aab881e92fa6477e744950643ca797ce37367399d2781f37f96fbd376a`
- 36: `23eceb8006d0716be3b818215ff2ed190bd317edf97001d66e6bcb1468b31510`
- 64: `4c3d3011d996ad5dbf7c36dc406de22b6cfaf04ea3c2079c12940ef331055b78`
- 128: `8b026ac1f1af260027841787325912659f240f6c8294bc2fc04d080be67f278c`

## Reproduction and tests

```sh
node build.mjs
node tests/forest-space-index.mjs
for size in 22 36 64; do
  timeout 50s node experiments/forest-space-performance.mjs --size=$size || break
done
# One optional exploratory pair only, always with a time bound:
timeout 110s node experiments/forest-space-performance.mjs --size=128
```

Functional tests compare all ordinary cells and placement centers at 22/36,
fractional/extreme queries, deliberately off-cell/off-map imported records,
exact-radius inclusion and original stable tie ordering. They also verify
live building footprint and removal, actual slot reuse/append, growth,
repack, native cold load, exact GameSnapshot and legacy in-process restore
with duplicated old planted-cell list, and fresh world reset. Direct local
state-control steps are labeled mechanism fixtures; genuine strict replay
evidence comes from the separate actual simulation experiment.
