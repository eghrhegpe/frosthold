# Fixed-population map-size probe (2027-01-02)

Measured real built runtime `4ea35d93ce33889364b06ce05d5495d126da2754`, tree `21268a2d1391e50c4dfd6bf457153d4597522bcd`, HTML SHA256 `8194726ad35710f20edcc7a3bbc54ac2a6cfe6e871ca51dcd9373ea7777817f3` and Node v24.24.0. One sequential process per size, seed 11. Timings are instrumented CPU/headless wall, not browser FPS; CPU includes process threads, JIT and GC, and single-run noise prevents a strong statistical runtime slope claim. Inclusive function timings overlap.

```sh
node build.mjs
for n in 22 36 64 128; do
  timeout 180s node experiments/map-scale-headless.mjs --size=$n
 done
```

The normal size validator accepts integer dimensions 18–36. Unmodified 64 and 128 requests each reported the explicit size error and initialized only a 22×22 fallback (not a large-world result). For these two experimental groups only, the script replaces the VM source's `WORLD_MAX_SIZE=36` with `128` before boot. It changes no economic/placement/actor rule and touches no production source. DOM/Three are test-host stubs; browser/UI/GPU support remains unverified.

## Genuine equal-action opening

Every actual-size world started with 5 people and zero stock. At t=0 the real once-free gather camp order used the world's generated recommended location. At t=20 the actual `clearCells/fell` command queued the first three legal reachable cells outside that camp's forest radius. The same policy and action count do **not** imply identical terrain or wood value; all three cells' delivered wood is accounted for. Each world ran exactly 1,800 actual 0.05s ticks (t=90), no housing, no injected stock, no modified labor. All ended with 5 people, health 54.5, no pending clearing. The generated topology changed between sizes even with the same seed.

| size | terrain cells | tree records / rock units | current depot reachable / walkable | camp site / season grain cap | clearing path cells | quoted/delivered wood | delivered food | end stock food |
|---|---:|---:|---:|---|---|---:|---:|---:|
| 22 | 484 | 118 / 28 | 408 / 408 | (2,3) / 17 | 9,8,7 | 4 / 4 | 13 | 6.76 |
| 36 | 1,296 | 397 / 131 | 1168 / 1168 | (3,2) / 15 | 7,8,11 | 6 / 6 | 12 | 5.62 |
| 64* | 4,096 | 1468 / 499 | 3790 / 3790 | (2,3) / 15 | 8,6,10 | 6 / 6 | 13 | 6.72 |
| 128* | 16,384 | 6243 / 1920 | 15366 / 15366 | (3,2) / 16 | 6,10,7 | 6 / 6 | 12 | 5.75 |

`*` unsupported size, validator-only experiment. Path length is a real route from depot to candidate cell, not asserted worker carrying mileage. Camp exterior walkable/reachable counts are respectively 8, 7, 8, 8. All generated the full five-station frontier layout. Renderer capacity values (tree/trunk slots) 2904, 7776, 24576, 98304; villager slots 96. Native snapshot succeeded in each VM: 23,618 / 73,540 / 266,365 / 1,130,970 bytes, respectively. This verifies save creation, not cold load in an unmodified browser.

## Timing (ms, rounded)

| size | world generation wall | boot wall / CPU | actual advance wall / CPU | 10 observes wall / CPU | plot cold / warm wall | gather cold / warm wall |
|---|---:|---:|---:|---:|---:|---:|
| 22 | 180 | 308 / 422 | 840 / 1248 | 33 / 46 | 16 / 0.18 | 75 / 0.22 |
| 36 | 238 | 361 / 474 | 916 / 1371 | 57 / 103 | 80 / 0.46 | 339 / 3.21 |
| 64* | 1272 | 1475 / 1826 | 1004 / 1697 | 96 / 129 | 378 / 1.87 | 1676 / 1.36 |
| 128* | 3895 | 4222 / 4483 | 927 / 1239 | 378 / 579 | 6796 / 9.40 | 42904 / 16.27 |

| size | plot cold CPU / canPlace calls | gather cold CPU / canPlace calls | gather forestTrees calls / inclusive wall | site counts plot / gather |
|---|---:|---:|---:|---:|
| 22 | 25 / 425 | 103 / 635 | 411 / 45 | 421 / 351 |
| 36 | 108 / 1237 | 503 / 1564 | 1228 / 231 | 1233 / 1124 |
| 64* | 648 / 4037 | 1803 / 4580 | 4020 / 1310 | 4033 / 3852 |
| 128* | 7153 / 16325 | 43026 / 17264 | 16192 / 34977 | 16321 / 16008 |

Warm exact repeated queries performed zero `canPlace` calls. The 128 gather cold scan completed within the command timeout but took >42s. The payload lengths of full observation at t=90 were 4687 / 4747 / 4830 / 4658 JSON characters (not a proportional grid dump); despite similar output size, query time grows. In the actual 90-second opening, sum of `stepVillagers` inclusive wall was 660 / 709 / 778 / 713 ms; `findPath + reachableApproach` inclusive was 16 / 18 / 16 / 17 ms; `productionQueue` inclusive was 36 / 25 / 35 / 27 ms. These near-center routes are not a long-distance logistics benchmark.

## Bottlenecks and next experiment

- World size alone did not dominate this opening's `stepWorld`; most actors remained near the center, population fixed at five. No conclusion about a large distant settlement or FPS.
- Cold placement does dominate. `gameApiSiteScan` visits every candidate; `depotSealedAfter` at width >31 calls `depotSealedLabeled`, a full-map component pass, per relevant candidate. The exact full-map predicate must remain authoritative. A multi-word bitset or batched placement proof can be evaluated against it, not a disabled guard.
- Gather legality invokes `forestHabitatCount` / `forestTrees` over global tree records for each candidate; the 128 scan spent 34.98 of 42.90s inside `forestTrees` alone. Spatial indexing of live tree records (stable ID/order, invalidated on growth, removal and occupancy changes) is a high-value independent candidate. This measurement does not implement it.
- Do not raise the production dimension gate merely because the headless 128 group completed: cold queries, initialization, native cold reload and actual browser rendering still need their own gates.
