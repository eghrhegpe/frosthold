# Seed 11: what could the player know before spending?

Frozen gameplay and public protocol: `067fd873` (base `74e2284e`). Original model-play source: `eccf998d`. A strict zero-resource world, five residents, two simulated years, ten management actions. Read only the observations the game would legally expose; no game balance, admission, raid, allocation, resource or strategy changes.

## One trajectory, four queries

The 34 original requests were recovered verbatim from the recorded player interaction. Replaying those requests at their original source reproduced the observed 11 time boundaries, all management receipts and 1,106 accepted native actions in an independently booted world. The original private world instance ID is unrecoverable, so that cold checkpoint file is a **reconstruction**, not the original byte-exact ledger. The committed small baseline preserves the reconstructed normalized simulation hashes. The second run (the candidate) adds queries but makes *the same decisions*: at all 11 boundaries all public stores, population and health agree, and the full native snapshots agree after excluding only the fresh world ID and new per-source receipt telemetry. Read-only queries must leave the exact current snapshot unchanged. These are behavioral parity checks, not an evaluation of a new player.

| Decision/time | What the new public interface could tell the original player |
|---|---|
| First felling order, 19.75 s | Five selected cells yield 9 wood; active gathering area loses 2 food/season of capacity, including 2 still available this season. The later three-cell order at 360 s yields 6 wood without reducing either capacity. Shared hut coverage is not counted twice. |
| Spring, 74.75 s | Only 15.25 s of sowing remain. Even no-delay, best-case construction plus first sow costs 40.571 s for the 9-wood, two-bed farm and 15.333 s for a 1-wood plot. Neither can yield this year. At 360 s a new spring is open, but delivery, travel and staffing remain uncertain. |
| Watchtower, 442 s | The actual 9-wood candidate at (3,1) does not stop a fresh raid after completion: the wolf reaches the breach boundary with 8.65 HP. This is a deterministic route calculation, not a chance of success or a promise against a raid already in progress. |
| Food, 360 / 720 s | Stored food 22.02 / 39.02. Past 60 s, actual edible gathering + fishing receipts 11 + 5 / 9 + 6. Future 60 s conditional additional delivery 16 / 15, consumption 5.33 / 5.33; estimated *end* balance 32.68 / 48.68. The old 360 s reserves test is false at both points. |

### Why the two food statements are not contradictory

The unchanged long-horizon admission gate counts stocks and forecast deliveries of **already sown crops** (including their conversion), not unharvested forest or fish. In the no-farm run it is an honest reserve warning but a misleading standalone solvency forecast. Actual deposited receipts over the rolling observation window (at least ten seconds) and remaining, nonduplicated seasonal quota now give a separate, conditional short outlook. Its horizon never exceeds the current season, 60 seconds, or the sampled duration. A stopped source gets no projected new harvest. Pending batches, future raids, future quota renewals and future staffing decisions are not dividends. Positive predicted end balance does **not** prove uninterrupted meals: at 180 s there was zero food on hand despite a positive conditional end balance. This replay establishes what the player could know, not a forecast calibration curve or an improvement in policy performance.

## Reproduce

From the repository root, run `node build.mjs`, then `node experiments/decision-forecast-replay.mjs --require-unchanged`. The JSON includes per-boundary public measures, conservative and conditional results, query details and simulation hashes. Later intentional simulation changes may fail this comparison; inspect the pinned historical baseline instead of updating it. Use without `--require-unchanged` to record divergence. New-game strategy scores must be measured independently via public interfaces under the same source, scenario and horizon.
