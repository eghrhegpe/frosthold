# Frosthold Arena A · experimental resident player protocol

Arena is a Node JSON Lines harness for the actual built game and public GameAPI. It is not another simulator, does not change production rules, and does not provide a planning algorithm. A lives in one real strict (material v2, frontier v1) opening, with five citizens, zero stocks and no completed starter buildings, roads or fields. The public GameAPI itself exposes existing tutorial advice and frontier layout information; Arena does not add strategy hints. B (look-ahead) and C (rule policies) are separate players, not hidden helpers in A.

    node build.mjs
    node experiments/arena.mjs --ledger=/tmp/my-arena.json

Send one JSON object per stdin line; receive one JSON object per stdout line. The host chooses the optional ledger path, not the player. Each message has a string or integer id (correlation, not an idempotency key) and an op. Engine diagnostics go to stderr. One live initialization per process; ordinary bad requests are rejected without replaying/resetting the world.

| op | fields / result |
|---|---|
| init | seed unsigned integer; strict initial observation |
| observe | default compact v2; mode:"legacy" for old Arena projection, mode:"full" for original GameAPI.observe, mode:"detail" for raw plus full explanation |
| legal | options:{types:["build","clearCells"],sites:false,siteLimit:3} (action types, not building names) |
| sites | building:"gather",limit:8; world build coordinates and rotation |
| clearingSites | tool:"fell" / "quarry" / "clearLand",limit:8; grid coordinates and true current mature-wood/stone quote; optional forageImpact:true |
| clearingQuote | tool:"fell" / "quarry" / "clearLand", cells:[{x,z},…]; exact current batch quote, duplicate or blocked cells not counted |
| roadPath | from:{x,z},to:{x,z}; real route quote |
| explain | optional target:{building:"gather"} or {buildingId:2} |
| execute | action: one documented GameAPI action; use separate advance for time |
| batch | actions: up to 64 non-time actions. Sequential, stop on first rejected action. Successful prefix persists; unexecuted tail not replayed. A compound buildArea retains its real sub-results. |
| advance | seconds positive .05-second multiples, max3600; optional until and chunkTicks |
| finish | terminal public observation, metrics and trusted exact replay verification |

Examples of until = {"kind":"buildingComplete","buildingId":2}, {"kind":"delivery","resource":"wood"}, {"kind":"season"}, {"kind":"population"}, or {"kind":"risk","resource":"health","atOrBelow":40}. These observe a real completed building, actual cumulative deliveries (not speculative output or a stock increase masked by simultaneous spending), a season/population change, or a sampled threshold crossing. No prediction or rewind; the player cannot access the underlying simulator, raw saves, internal checkpoints, future states or source transforms. Advancement is a bounded sequence of genuine GameAPI.advance calls. Default event sampling is <=1s, with chunkTicks:1 for exact native ticks. Transient risk crossings between samples may be missed. The public wood summary is separate from physical central stock: it exposes constructionReserved, playerReserved and available directly from the same material policy used by build. First food delivery is observed every .05s until it occurs; post-first-food zero-stock seconds are a sampled estimate, not precise famine consumption accounting.

The host records each player's request and public response, accepted actions and attempted actions (with actual receipts, elapsed time and successful prefix), source revision/build/runner hashes, public initial state and terminal result. Only after finish, the trusted ledger also includes the original initial and final checkpoint, never in public responses. At finish it restores the actual initial complete GameSnapshot in a separate trusted verifier, checks exact identity, replays attempted real actions, compares each receipt and compares the complete terminal snapshot. It independently invokes the original CLI accepted-action replay helper on a fresh world, omitting ONLY the random independent world instance ID from that comparison. The host never uses replay to make a player's decision. The historical cold CLI can independently use init --tutorial=off to match this mode; existing CLI sessions retain their original default.

    node tests/arena.mjs
    node tools/test-plan.mjs changed --plan --base=<previous revision>

The short AR contracts run real GameAPI activity, preserve invalid-action no-side-effects and partial sequencing, compare event-chunked and single fixed advance snapshots, run actual old CLI subprocesses, and exercise modern/legacy road payment/quote/refund. This is a functional integration and technical efficiency comparison, not a model score or claim that the opening is solvable without deficit. A pure LLM episode is recorded separately; no historical golden is regenerated.

## Recorded independent player A, seed 11

One fresh-context model player chose every submitted query/action while receiving only present public observations relayed by the host operator. It did not read source or prior experiment results, and had no sandbox, restore, fork or forward-simulation access. The relay preserved real player requests and did not execute alternative actions. The player's actual model/effort identity was not self-verifiable; do not present its result as a comparative benchmark between named models.

The genuine strict opening proceeded through first camp, manual mature-tree clearance, fishing, a real failed woodcutter order caused by outstanding building commitments, successful woodcutter construction and a priority change. The player chose its own stopping events. It completed t=360 (second spring), not an annual forecast or five-year challenge.

| Actual metric | Value |
|---|---:|
| Population at t=360 | 5/5 |
| First food deposited | 19.75s |
| Health at first deposit / at end | 40 / 84.8 |
| Cumulative food delivered / final storage | 68 / 19.75 |
| First wolf breach t175.2, actual reported stolen | 10.2 (not full 12) |
| First-food-afterward sampled zero-stock time | 2s (1s sampling, not exact daily famine account) |
| Firewood delivered / housing available after winter | 16 / 10.6 |
| Winter heat actual inventory balance | 8 + 8 - 10.6 = 5.4 |
| Cumulative wood delivered / final central wood | 16 / 7 |
| Tools / stone | 0 / 0 |
| Live boot / real native ticks | 1 / 7200 |
| Native non-time successful / rejected | 8 / 1 |
| Player queries / observation calls | 13 / 23 |
| Actual protocol bytes returned incl terminal proof | 119,952 |
| Engine time before finish / with exact verifier | 3.10s / 6.33s |

Survival does not imply no hunger: the zero-stock opening had an unavoidable first delivery delay, and the wolf caused a second food-empty event. The player retained all five residents, winter heat was covered, the winter 90-second sampled food <=0.5 stop never fired, and no first tool was attempted. The end-of-year food outlook remained unsafe (the advisory is a horizon forecast, not an achieved survival proof). No fine-grained daily consumption or exact in-year minimum food after the first meal is asserted.

Real initial GameSnapshot restore was equal, all 745 native attempts (744 successful including 736 advancement chunks) reissued with exact receipts, final state and runtime had zero differences, and the exact SHA-256 of the repeated terminal snapshot was 7dbefe3a555062d3995df06630b7f3ecddd63dbf59636ad7e6e6a1a4473f91aa. Original CLI accepted actions independently gave zero differences with only random world instance ID omitted. That verification did not choose or change actions.

The source is bound in experiments/fixtures/arena-v1.json: historical main b054bd194d37c844dc90a9606665928b4134a5bd with solely the public road quote correction during the play, exact source tree fcce119a263693ff57161e42c5e87a8dc2c02a52 and runner SHA c146aeb96096d6cf33d2ba0b2e18400584c4b754a28daca0425e82ebd4b861ca. The initial Arena protocol commit has that exact runner. The later malformed-query/audit, available-wood and live woodcutter recipe diagnostic fixes were not shown to this player mid-run; its old rejected order and old warning text are genuine evidence, not replayed/revised history. The compact fixture contains all 35 actual requests, genuine non-time receipts, public state checkpoints, hashes, and exact verification receipt. The historical full log was 543,499 bytes; it is not a golden or checked into Git.

The independent same-seven-command technical benchmark used actual subprocesses. One resident run 1.53s including extra trusted two-boot verification, vs actual cold CLI 4.19s (7 boots, 1,311 replay ticks vs 417 native live ticks). On this small world the aggregate projected vs raw observation bytes (30,818 vs 31,153) are nearly equal, and A's growing camp even made its projection larger than the raw sum; no false compression claim. Efficiency comes primarily from resident state and skipping repeated historic replay, not changing simulation fidelity. No C policy claim or B planning result is made, and model deliberation/relay overhead is intentionally not attributed to engine performance.

## Observation v2 (default) · deterministic and versioned

The player no longer receives two copies of lengthy hints, the complete production target tree, or the entire frontier placement plan on every turn. Compact v2 is a pure deterministic projection of one real public GameAPI.observeAndExplain pair. There is no model-generated summary, hidden simulation query, guessed field, delta history, or implicit truncation of buildings and tasks. The response's observationSchema identifies the format; the compact object also has schemaVersion:2. The underlying action protocol remains 1, and play-cli's existing compactStatus is unchanged.

For a resident session, omit the flag or use --view=compact. Set --view=legacy to restore the previous Arena *default projection* (not the original play-cli interface). The per-request observe modes compact, legacy, full and detail work regardless of the session default. Unknown explicit modes reject without advancing the world.

### Read the numbers correctly

- Times are simulated seconds, the D economy year is 360s and each season 90s. seasonRemainingSeconds is a derived display value, not a forecast. population.count/cap/ready, health and happiness are direct public values; growthBlock is the actual code (its full human-readable reason is available on demand).
- resources.food is total edible stock, already including grain and bread. Do not add those categories again; flour is not edible food. All resource quantities retain the public API's existing precision and units. Wood and stone in the strict v2 opening each use one physical resource unit. The same displayed central inventory is not necessarily available for another order: use wood.central/constructionReserved/playerReserved/available, plus a real build quote. Stone, food and other resource keys are the public inventory, not a fictitious universally unreserved pool.
- needs exposes the existing stock-only cross-season coverage in seconds, annual demand, and the separate forward foodOutlook (safe, minStock, expectedEdible, nextArrival, horizon). A low-stock or projected-unsafe warning is not equivalent to an observed hunger event. The rounded display may show 0 even for a tiny positive stock; use the actual receipt/stop event or full observation rather than asserting exact famine from that number.
- firewood.global is central stock; housingStock is the public housing-fuel pool (including eligible local and directed in-transit fuel), winterTarget is the current actual housing heat target, and shortfall is that pool's deficit. productionStock is the separately computed production-supply view, which can include unbound pending firewood. Never sum these overlapping totals.
- Each real building remains present with id, world placement coordinate/rotation, actual progress/complete/active/priority, staffLimit (configured), maxJobs (actual building capacity under current model), jobLimit (present effective limit), and crew (actual assignments). Incomplete construction includes actual status, phase and material requirement/delivered/inTransit/remaining, plus pending site-clear details. Field identity/crop/sown/fallow/manual, upgrades, forestry settings and applicable seasonal forage/fish/hunt capacity remain present. Completed generic status prose is not repeated when the actual staffing fields already describe it.
- arrivals is the most recent observed delivery window. received is the actual public annualized deposit rate multiplied by the source window duration / 360, rounded to two decimal places for reading. It is neither current inventory nor a future rate guarantee. Exact source annualized metrics remain in full/detail.
- Issues are grouped by original severity with original code and building ID where present. Full prose, affected input resource/true cause, and detailed production targets are available from explain/detail. No global issue does NOT mean no blocker: the original global explanation deliberately excludes ordinary waiting/paused/clearing reasons. A real individual building explanation remains definitive. recentEvents retains the last four event time/type/cause/amount; full mode returns the existing complete public event window (not the entire hidden lifetime history).
- frontierCampAvailable and frontierCampSite preserve the public first-camp entitlement and selected suggested placement, not guaranteed build permission. Full/detail retains the whole publicly exposed frontier layout plan. Use sites/clearingSites/roadPath/legal/explain for genuine action quotes and spatial candidates; legal.options.types filters **action** names (e.g. build, setStaff), not building types. Buildings use world coordinates; clearing/roads use map-cell coordinates. A geometrical site is not payment proof; an explain location's area stats do not independently prove its legality.

### Exact machine input record and replay boundary

The host writes an optional terminal ledger format frosthold-arena-v2 / ledgerVersion:2. Each nonblank request frame is read as actual bytes (LF, CRLF or EOF), including malformed JSON/UTF-8; it receives a sequence number independent of the request ID. Valid UTF-8 is stored verbatim, invalid UTF-8 losslessly in base64. The response is serialized once, hashed with the actual final LF, and the exact same text is written to stdout. Parsed request/response fields are cross-checked against stored raw bytes by the trusted verifier. Byte/SHA are UTF-8 transport measurements, not tokenizer counts. Blank framing is ignored. Programmatic dispatch is explicitly labeled as synthesized JSONL, never represented as externally sent raw input.

The ledger records source tree, built HTML SHA, runner and dependency SHA, Node version, compact schema, every wire line and full native attempt count/receipt; each request boundary has the exact whole-world state SHA and an independent-comparison SHA that omits only random world instance ID. Terminal finish supplies the trusted original initial and final full checkpoints in the host-owned log only, never in the player's protocol. Finish verifies each prior request boundary and actual attempted action receipt, and separately checks the original accepted-only CLI replay.

    node build.mjs
    node experiments/arena.mjs --ledger=/tmp/terminal.json
    node experiments/arena-replay.mjs --ledger=/tmp/terminal.json

The separate offline replay verifier validates exact stored bytes, order, count, source/runner/dependency hashes and checkpoint SHA, restores only the recorded original t0 checkpoint in a fresh trusted host, repeats every historical request, and compares all public response fields and complete checkpoints. Only finish engine/wall timing measurements may differ; original wire remains unchanged in the archive. An optional gzip input is losslessly decoded. Use the exact recorded source tree and compiled HTML/runner hashes; a later different tree is rejected rather than silently reinterpreting old evidence. The observed pre-v2 snapshot omission of the yearbook feedback deduplication set (intermediate t68.75 haul-clear divergence despite equal final outcomes) has a genuine red/green native regression. Older snapshots missing the new optional field can load but cannot retroactively attest the unknown prior deduplication Set.

This records exact **engine output**, not whatever a relay/operator chose to send to an external model. Model exposure is explicitly marked not attested. A real future model adapter would need to capture the actual transmitted task/context/response excerpts as its own public-messages record, without private system content or reasoning. Reissuing fixed observed decisions verifies the environment, not that another stochastic model will make those decisions. The previously recorded independent-A fixture contains a compact extract and observed decisions, not all original model-visible text, and is kept unchanged.

### Actual A/B observation measurements, one fixed year, no model rerun

    node experiments/arena-observation-evidence.mjs --ledger-dir=/tmp/arena-observe-ledgers --archive-dir=/tmp/arena-observe-archive --out=/tmp/arena-observe-report.json

This script issues the same 35 request objects from the published v1 fixture to two native worlds of the same CURRENT source, re-encoding the request JSON (not pretending to reconstruct the historical wire). Only the chosen observation projection differs. Each trusted verification and each independent current world starts with the identical strict seed11 opening. The explicit full-observation request in the original action list remains full in both arms, and all 12 non-observation responses are unchanged.

| Measured UTF-8 quantity | old Arena | compact v2 | saving |
|---|---:|---:|---:|
| Paired observation encoding, all 23 states | 105,520 B | 53,086 B | 49.69% |
| Actually delivered observation objects (incl. full request) | 105,589 B | 54,922 B | 47.99% |
| Whole JSONL response lines (incl. all queries, receipts, terminal proof) | 123,021 B | 72,441 B | 41.11% |

Original public raw observation aggregate was 101,231 B. The new default is approximately half the old encoding; we intentionally retain important fields rather than truncate to meet a byte quota. Both arms computed all projections, persisted exact ledgers and ran trusted replay; wall times 11.26s and 13.54s do NOT prove a CPU reduction. No model or token-usage measurement was performed.

All 35 request-boundary simulation hashes agreed (only independent random world instance ID normalized), all 745 actual attempted gameplay receipts/744 accepted actions agreed, 1,610 common public-field checks agreed, and both full initial/final snapshots matched. Terminal remains t360, 5 residents, 84.8 health, 19.75 edible food, 7 wood and housing fuel 10.6; deliveries 68 food,16 wood,16 fuel. Historical public terminal metrics and non-time receipts agree, but no historical exact checkpoint bytes or model messages are fabricated.

The actual compact terminal wire archive was independently replayed: 35/35 stable public responses and 35/35 exact full checkpoint hashes, 34/35 raw output line SHAs (only finish timing differed), final SHA 8527b25d1fe771f5abc69147dff71054e1e688b654717be514abbcc28e42d2d9, zero differences.

Evidence in experiments/fixtures/arena-observation-v2.json contains measurements, actual source hashes and replay receipt. arena-observation-v2-legacy.json.gz and arena-observation-v2-compact.json.gz are the genuine lossless CURRENT terminal ledgers (approximately 120 KB combined). They preserve exact original input/output frames and trusted checkpoints, are not the old independent player's LLM prompt, and can be verified at the recorded source/content revision:

    node experiments/arena-replay.mjs --ledger=experiments/fixtures/arena-observation-v2-compact.json.gz

The short test suite checks gzip/JSON content hashes, exact wire integrity and archived A/B parity without rerunning the year. The original historical fixture is not a balance golden and has not been rewritten.

If a sibling subsequently changes production source, the newest main will (correctly) reject exact execution replay of these historical ledgers. Archive integrity can still be checked by tests/arena.mjs. To reproduce execution at the recorded content, use a separate local checkout of historical main 548f188213d42c739780e2313b61d5fa8dd9cad6 and take ONLY src/62-game-snapshot.js from the published Arena snapshot fix plus the Arena runner/projection/replay files and these fixtures from the published Arena v2 commit. Commit that temporary local source tree (do not push); git rev-parse HEAD:src must equal f32cdf73b71973a09f5e06f07c71c4cd24369d87. Build the HTML, then run the archive verifier against that tree. It additionally checks actual built-HTML and runner/dependency SHA values; expected hashes are in the evidence JSON. No new gameplay behavior is inferred for sibling commits not run in the recorded experiment.

### Clearing quote ecology

Opt-in `clearingSites` ecology and `clearingQuote` use mature-wood yields and
the current season's actual shared forest quota rules. `wood` is the current
yield estimate if the order clears, not delivered stock; `treeCount` includes
saplings, which yield no wood. `forageImpact` measures the union of completed,
active gatherers' forest ranges (not a sum across huts), so overlapping huts
and duplicate coordinates are not counted twice. `seasonCapacityLoss` is the
change to the theoretical current-season quota; `seasonRemainingLoss` also
honors the shared ledger's existing debits, including for felled trees. Zero
does not include potential future buildings or project future fruit deliveries.

Batch `clearingQuote` also returns `laborImpact`: remaining units and pure
work person-seconds for already queued orders versus the quoted addition.
One unit represents one tree (including a sapling) or one unit of remaining
surface stone; progress reduces only the current unit. The lower bound uses
normal happiness and full tools. The current-speed estimate holds current
happiness/tool coverage fixed, even if the order may later change it. Neither
number includes walking, unloading, dispatch, waiting or parallelism.

`workers` partitions ready residents into immediate idle, already clearing
(includes approach), active food production/approach, food hauling, and other.
`queueExceedsIdleNow` compares unclaimed queued and quoted cells to that idle
snapshot, not to the future schedule. The stock-only context covers at most 30
seconds of current-season consumption and assumes no deliveries. Both actual
food workers displaced and foregone deliveries remain unknown.

In the second Sol seed 11 opening at t19.75, the actual chosen five cells
had zero current forest-quota loss, yet nine trees meant at least 54 pure
person-seconds (90 at current speed), one idle worker, and three residents
making or moving food. With no deliveries, stocks were 1 versus 2.67 needed
over the next 30 seconds. This explains the contract's separate resource and
labor fields; it does not infer that a particular harvest or delivery will fail.
