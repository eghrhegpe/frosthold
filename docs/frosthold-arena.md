# Frosthold Arena A · experimental resident player protocol

Arena is a Node JSON Lines harness for the actual built game and public GameAPI. It is not another simulator, does not change production rules, and does not provide a planning algorithm. A lives in one real strict (material v2, frontier v1) opening, with five citizens, zero stocks and no completed starter buildings, roads or fields. The public GameAPI itself exposes existing tutorial advice and frontier layout information; Arena does not add strategy hints. B (look-ahead) and C (rule policies) are separate players, not hidden helpers in A.

    node build.mjs
    node experiments/arena.mjs --ledger=/tmp/my-arena.json

Send one JSON object per stdin line; receive one JSON object per stdout line. The host chooses the optional ledger path, not the player. Each message has a string or integer id (correlation, not an idempotency key) and an op. Engine diagnostics go to stderr. One live initialization per process; ordinary bad requests are rejected without replaying/resetting the world.

| op | fields / result |
|---|---|
| init | seed unsigned integer; strict initial observation |
| observe | default compact, mode:"full" for original observe |
| legal | options:{types:["build","clearCells"],sites:false,siteLimit:3} (action types, not building names) |
| sites | building:"gather",limit:8; world build coordinates and rotation |
| clearingSites | tool:"fell" / "quarry" / "clearLand",limit:8; grid coordinates and true current mature-wood/stone quote |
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
