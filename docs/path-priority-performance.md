# Grid A* frontier and search storage

## Profile and scope

Real GameAPI fixed replay, native 0.05s ticks, no economy or AI policy changes.
On source `0524b92fd977de067cdb55b0cf96f209c894e641`:
- Strict seed11, the existing Arena-v1 recorded accepted/rejected player actions and exact advance times, full first year: CPU profiler sampled stepWorld 3141ms; forageLeft 331ms, A* negligible. Node headless renderer is not a browser performance measurement.
- Existing real native seed77 twelve-year warehouse fixture (32 people, 59 buildings, 32 plots), 60s: instrumented step time 4415ms, stepVillagers 3888ms (88%), findPath 1022 calls/1354ms (30.7%), forestryCandidates 316 calls/359ms (8.1%), productionTargets 1482 calls/321ms (7.3%). reachableApproach Dijkstra only 43.6ms, so it is unchanged.

## Competing A* implementations

The sorted reference is captured in the test from the exact old function. The
first candidate replaced only the stable sort with a FIFO tie-break min-heap.
Its path probe was faster, but **whole simulation was not**. Three strict full
year ordered pairs (old,new ms): (2860,2913), (1689,1618), (1597,1794).
Three 95s midgame pairs: (6279,6037), (5157,6738), (4586,5495).
Thus the heap alone is not the promoted optimization. Full snapshots were
nevertheless equal throughout; regression cost is a negative performance
result, not an economic change.

The promoted second candidate also replaces each path's Map/Set search storage
with grid-sized, freshly initialized numeric arrays. Costs stay Float64,
predecessors use cell indices, and closed nodes use Uint8. The insertion
sequence, directional order, strict relaxation, heuristic, road weights,
walkability, duplicate frontier nodes and route reconstruction remain the
same. No global route cache, invalidation protocol, or different travel rule.

Initial short candidate check: exact 732 path comparisons (three sizes, both
before and after actually paving stone roads), 45s strict replay and 15s saved
world replay. Small short measurements varied; neither demonstrates a speedup.
Then actual native seed77, two independent cold-boot A/B and B/A pairs, 60s
(1200 ticks) each, same source base and fixture:

| Order | sorted reference (ms) | heap + grid arrays (ms) | change |
|---|---:|---:|---:|
| A then B | 3162.05 | 2813.10 | -11.0% |
| B then A | 3931.47 | 2813.20 | -28.4% |

Each pair: five complete GameSnapshot state+runtime comparisons, all exact;
actual t4380, 32 people, 259.7555555556969 food, health85. Timed intervals
include GameAPI advances/actions only, exclude boot, snapshot capture and
comparison. These are headless measurements on one machine, not a promise of
the same multiplier in every village or browser. CPU/GC timing varies.

Source base and evidence hashes:
- actual source base: `0524b92fd977de067cdb55b0cf96f209c894e641`
- final candidate path source SHA256: `04e1ad83e1b3b241774b55c977a51f30dc1c9e358795dd5ca1bfdea674dc7ca6`
- tested final candidate built HTML SHA256 (before integration): `e0468e4701fe8b460fd49fe27ab27fac5c37ab4176678e4884b2f8bc29b81f3a`
- original sorted function SHA256: `d26d304a946e3af79ba73d2651bdf5ea391c34750f70513a304aae4a06361079`
- real seed77 saved-world fixture SHA256: `ded97f5494a7923ba353ade1e2d2f397754b6c7c1c7c900f194240a708e9a0ff`
- fixed strict action trace SHA256: `32a9621fc21ea9c64b479ded408434f035e83f4da427bf90b962e34a8617432c`

## Reproduce

```sh
node build.mjs
node tests/path-priority.mjs              # short functional contract
node tests/path-priority.mjs --probe      # two 60s A/B pairs
node tests/path-priority.mjs --benchmark  # longer full-year + 95s x 3 pairs, manual only
```

The reference is substituted via the existing in-memory experiment source hook
before boot. Different fresh strict world IDs are normalized only for
cross-run comparing; the same saved-world ID is compared directly. All
receipt objects and all checkpoint state/runtime fields must match (not only
food/time or a hash). The stone-road route fixture has an explicit test-only
stone budget; it isn't used in either real-world simulation. No invented
resources, cities, or alternative player strategies in the measured traces.
