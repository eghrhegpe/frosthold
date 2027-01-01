# Map scale, population pressure, transport and the next regional boundary

Measured on native runtime `4ea35d93ce33889364b06ce05d5495d126da2754`
(src tree `41e92d15ed8aa14b344bd9abf8d4b4ea7a7a08ad`), with the
production-target candidate below. Headless Node/Three stub measurements are
not browser FPS or proven operating capacities. Separate the three axes rather
than treating grid size as a proxy for settlement size or distance.

## 1. Map area (fixed population 5)

See the independently reproducible [map-size probe](../experiments/map-scale-headless-results.md).
The actual 90-second strict opening used the same policy and real GameAPI
actions: one zero-cost gather camp, three legal wood-clear cells, no gifted
stock. All five survived each run.

| grid | 90s step wall/CPU (ms) | generation wall (ms) | 10 observes wall (ms) | cold plot sites (ms) | cold gather sites (ms) |
|---|---:|---:|---:|---:|---:|
| 22² | 840 / 1248 | 180 | 33 | 16 | 75 |
| 36² | 916 / 1371 | 238 | 57 | 80 | 339 |
| 64²* | 1004 / 1697 | 1272 | 96 | 378 | 1676 |
| 128²* | 927 / 1239 | 3895 | 378 | 6796 | 42904 |

*The current game accepts dimensions 18–36. Unmodified 64/128 requests fall back
to 22² with a size error. Those two arms only relax the size check in the
research VM; no production map-size change is included. The near-center five
actors do not exercise distant work. Pending expansion blockers include
browser input/rendering, cold-save reload, and cold placement. At 128² a gather
scan invokes forestTrees 16,192 times (34.98s); plot sites repeatedly launch a
global connected-component proof (depotSealedLabeled on width >31). Warm gather
query is just 16.27ms but does not solve cold placement.

## 2. Population axis (fixed 22², 29 buildings)

Real saved root `experiments/harness/snapshots/P30-industry.seed37.snapshot.json`
SHA256 `df41a36a3490c965fcff3d504e5104a894c9347eb57c10913d204a960a01073f`
(seed37, 12 actual residents). Additional residents are controlled pressure
fixtures via the real spawn function, no resource/industry injection; these
are **not** claims that 100 people can yet be supported by 29 buildings.
All runs use the real stepWorld, 100 ticks ×0.05 = 5 sim seconds. The
independent baseline survey measured the following wall ranges (ms):

| population | interval | chooseIdleTask calls | productionTargets calls |
|---|---:|---:|---:|
| 12 | 155–251 | 4 | 74 |
| 30 | 1060–1455 | 1059 | 4289 |
| 50 | 2690–3050 | — | 11497 |
| 100 | 7010–9490 | 7742 | 31021 |

The 100-resident arm actually had 80 idle residents; findPath only 98 calls /
10ms in the instrumented 5s interval. Renderer has 96 visible resident slots;
that is distinct from simulated population. No 200-resident result (stopped
the test rather than wait for an unnecessary long pressure run).

### Shipped candidate: read only the required production target

The scheduler formerly computed the total tool+ore+food+heating view repeatedly
even if only a smith's target mattered. Public `productionTargets()` remains
the same complete fact view. Internally, callers ask for only the projection
that they need. One tiny lazy memo is scoped to a single **read-only**
`productionQueue` enumeration or the candidate loop of
`offerBuildingInputSupply`. Assigning a worker, reserving/creating a lot and
the next actor/tick each compute fresh. No TTL, simulation skip, global cache
invalidation or altered assignment/priority/production rules.

Exact comparison to the old source in the existing native host; fixed
100 ticks and checkpoint after each 20, two pairs in A/B and B/A order.
Timing excludes boot, capture, compare and separate profiler:

| population | A/B wall old→new ms | B/A wall old→new ms | CPU A/B old→new ms | CPU B/A old→new ms |
|---|---:|---:|---:|---:|
| 12 | 194→135 | 128→181 | 295→224 | 201→278 |
| 30 | 1294→916 | 1262→844 | 1828→1440 | 1763→1397 |
| 100 | 10143→7269 | 13099→7247 | 12131→8684 | 14545→8256 |

30-person wall −29/−33%; 100-person wall −28/−45%; small 12-person
measurement varies (no stable improvement claimed). 100 still takes about
7.25 wall seconds for 5 simulation seconds, far from a proven large real-time
city. The individual state+runtime snapshot comparisons and all final resources
were exact. Every pressure arm kept its population. Profile-only comparison:

| population | idle attempts | full/partial target calls | tool post scans | ore scans | heating supply scans | bakery target scans |
|---|---:|---:|---:|---:|---:|---:|
| 12 | 4→4 | 74→74 | 179→169 | 74→64 | 83→9 | 74→0 |
| 30 | 1059→1059 | 4289→4289 | 6501→3330 | 4289→1118 | 9574→5285 | 4289→0 |
| 100 | 7742→7742 | 31021→31021 | 46599→23379 | 31021→7801 | 54271→23250 | 31021→0 |

This is elimination of unrelated/duplicate scans, **not** reduced assignment
frequency or free output. A larger future improvement would prove exact
event-based wakeup/invalidation of failed idle task queries rather than
sampling every idle actor, but that changes scheduling semantics unless
all state dependencies and same-tick claims are covered.

Reproduction (manual bounded benchmark, not part of default regression):
```sh
node build.mjs
node experiments/production-target-performance.mjs
# --short (12/30 only) or --large-only (100 only)
node tests/production-target-projection.mjs
```
The manual script uses the five defining modules from the named historical
source as A and current candidate as B, and keeps all other modules identical.
To reproduce the recorded result, choose a checkout with the recorded source
and candidate, rather than comparing across later behavior changes. Tested
candidate file SHA256s:

- 12c-building-buffers.js 45b4cd925755ad014ecdf19a95424de1c3dead174040fd5293e27785fffc2a36
- 19-bakery.js 7620393c631284726dfb74e27a8904373c3aa7bb853a48c7050e4502da5e6f70
- 45-villager-ai.js 66b4b5c4e4e7c250ec36a5ad5f383373aea5ca1a03bf84dd08b9d35454aa6271
- 47-production-targets.js 0fe5ae714e30270818b47a09651eec440415fe31939f1c0005c0d9a34b37aaa6
- 49-economy.js bddc7d2237cb28e74f082509ba63f67b578fe1c780173e6865c1a2766a9feb54

## 3. Transport distance and regional crossings

Independent mechanism tests on the same source, 36² seed37, five residents
(one controlled carrier), one genuine wood lot, actual reserveLot →
stepVillagers(0.05) → finishLot:

| route | path cells/cost | carrying time | total to delivery | delivered |
|---|---:|---:|---:|---:|
| near | 4 / 3 | 2.95s | 3.75s | 1 wood |
| distant | 35 / 34 | 31.50s | 32.30s | 1 wood |
| single bridge | 20 / 18.82 | — | 17.85s | 1 wood |

Controlled water barrier: removing the only bridge during carrying blocked
the trip, after 24.7 seconds released the carrier, and left the exact original
wood lot unclaimed, no deposit and no duplicate. This is a physical transport
fixture, not a settlement income forecast. Native route probes on size-relaxed
64²/128²: short path query ~0.132/0.095ms median, long route 2.311/14.431ms.
In the actual seed77 32-person/59-building saved settlement, 20s instrumented:
323 A* queries, only 31 distinct normalized endpoint pairs, 292 repeats
within one exact topology state; 300 queries returned empty paths.
A negative-result cache/topology components therefore deserve investigation,
but no cache is enabled here. Exact invalidation must include building lanes
and construction, clear/unclear rocks, demolition, bridge and wooden/stone
road cost changes, save and restore. Return fresh path objects because
walkingLane mutates route points. No stale routes or stale failures.

## 4. Expansion order: preserve semantics before enabling 64/128

1. Improve exact cold placement: multi-word/batched connected-component guard
   versus current global oracle, spatial tree queries with stable identity and
   order. Establish actual size/start/load/browser gates before raising
   WORLD_MAX_SIZE. Size 128 is not currently supported production.
2. Keep simulation world-wide and deterministic. Partition spatial lookups,
   not the authoritative timeline/economy; no off-screen simulated yield or
   free worker teleportation. A/B real state+runtime, fixed action sequences
   and seasons, including cross-area workers and pending deliveries.
3. Treat logistics as geography: currently there is one active industrial
   depot target; food/warehouse inventory has global aggregation semantics.
   Work on actual regional depots/physical routing must remain consistent
   with ongoing dedicated warehouse/access-point experiments, retaining
   distinct total vs physically available local stocks and identity of
   reserved/in-flight lots. Avoid fixed-distance tax or instant inter-region
   transfer. Probe deliberately scarce supply, bridge interruption, two
   regions sharing one warehouse, and save/restore mid-flight.
4. Expanding an existing save is a different migration from generating a new
   size: cell IDs use z*width+x and world coordinates depend on HALF_W/H.
   Persist/translate all spatial IDs, obstacles, roads, tree records,
   forestry/deposit/task references, units, routes and RNG together or reject
   safely; no naive width edit. Cross-region A* remains exact until a new
   hierarchy is proved behaviorally equivalent.

This commit changes only production target computation and adds measurement
and a short contract. It does not switch on larger worlds, alter industrial
storage, modify transport speeds, or claim a sustainable 100-person town.
