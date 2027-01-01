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
