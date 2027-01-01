# Failed-route A* cache research (2027-01-02)

**Not enabled in production.** Research source injection only; normal `src` and generated product are unchanged. A negative-route cache is worth testing because a particular settled world repeatedly requests disconnected routes, but a cached failure must expire whenever path connectivity or endpoint snapping could change.

## Reproduction (historical base only)

The research files live on a subsequent main, but the candidate targets the independently checked historical runtime **6e6f73492e37534d0faa00a298a6be7f5ede2d13**. The source patch remains exactly the original 16-anchor experiment. The script checks the measured built HTML SHA256 and refuses newer binaries before simulation.

From a checkout containing these research files, create a separate historical worktree and copy only the research files from the current research commit:

```sh
research=$(git rev-parse HEAD)
base=6e6f73492e37534d0faa00a298a6be7f5ede2d13
dir="$(mktemp -d)/frosthold-negative-cache"
git worktree add --detach "$dir" "$base"
for name in path-negative-cache-patch.mjs path-negative-cache.mjs path-negative-cache-study.md; do
  git show "$research:experiments/$name" > "$dir/experiments/$name"
done
cd "$dir"
node build.mjs
node experiments/path-negative-cache.mjs --short # exactly one real saved-world A/B pair, 20s each
node experiments/path-negative-cache.mjs         # original 3x AB/BA + controlled topology/restore probes
```

The later `ee0d95e` runtime was rebuilt and checked for textual anchor compatibility only: **15/16** unique anchors still match, but the `finishRoadTile` non-stone completion anchor is gone after new branch logic for road upgrades/paid materials. The original patch correctly refuses to apply. No latest-main simulation, performance, or mutation validation was claimed, and no anchor was relaxed or altered to fit the changed code.

Existing fixture `experiments/fixtures/warehouse-fixture-seed77-12y.json` (115906 bytes, SHA256 `ded97f5494a7923ba353ade1e2d2f397754b6c7c1c7c900f194240a708e9a0ff`). Fresh native reload in each arm; 32 residents, 59 buildings, t4320.00000000695→4340.000000007023. Both arms run the actual built game via `bootGame` and `api.advance(20)`, 400 actual ticks; only candidate has `sourcePatch`. Compare **full** `GameSnapshot` after each arm, not selected counters. Controlled topology probes directly construct barriers/initial stock solely to exercise actual native mutators; they are not ordinary legal zero-stock gameplay or an economic experiment.

## Scope and earlier measured evidence

The initiating agent's original diagnostics on `4ea35d9`: 323 `findPath` requests, 300 empty, one exact topology epoch over 20s; 33 distinct raw directed cell pairs with 290 repeat requests, or 31 after nearest-walkable endpoint normalization with 292 repeat requests. A full-map walkability/travel-cost/stone-road signature was used for that diagnostic only, at a reported 255.95199ms cost. This potential duplicate count is **not** the candidate's realized hit count.

Candidate on `a4dc738`: cache only the empty result after full A* exhaustion, keyed by *snapped directed* `start*size+target`, FIFO Set bound 128. No positive route objects, path costs, temporary worker stations, or multi-target results are stored. 16 exact unique source anchors cover insertion and mutation invalidation, including rock clearing, construction placement/completion, initial seeded construction, roads, demolish, rotate/upgrade, native load and rollback, snapshot restore. Cache suspended during nested load/rollback/restore, invalidated on entry and exit. Source patch fails on a missing/duplicate anchor rather than skipping it.

| Historical `a4dc738` pair | order | base wall ms | candidate wall ms | full snapshot |
|---|---|---:|---:|---|
| 0 | AB | 966.601539 | 1018.622461 | equal |
| 1 | BA | 807.383723 | 670.207227 | equal |
| 2 | AB | 782.003558 | 640.237883 | equal |

Historical median 807.384→670.207ms (−17.0%), but the first pair was slower and CPU contention/warm-up influences this small set. All pairs digest `83ed82eb`, each candidate hits 286, misses 37 (23 successes, 14 empty), inserts 14, clears 28: 88.5% actual hit. The original agent reported controlled tests passed for water barrier/bridge open/remove, same-topology stone-road invalidation, actual plot construction closing path then completion at t7.5 opening lane, unfinished plot demolition, natural rock (16,1) clearing and nearest snapping (15,1)→(16,1), actual UI rotate, snapshot/native load, failed wrong-seed load rollback equal to original digest `6ebd0857`, and fresh-world empty cache. These were historical `a4dc738` runs, not rerun as a full suite on latest main in this handoff.

## Latest-main short recheck

Base `6e6f73492e37534d0faa00a298a6be7f5ede2d13`, tree `121a585f68d50714b99432e6f664fe968e5e5b63`, built HTML SHA256 `af35e6fe3227bef3d27e5abf03d4f43c4024d4145ed2e1cb48fc0a39ee717d9f`. Both experiment modules passed syntax check, all 16 unique patch anchors passed on the actual built source, and one `--short` pair completed successfully:

| current arm | actual wall ms | full digest | pop | cache stats |
|---|---:|---|---:|---|
| base | 915.567166 | `83ed82eb` | 32 | not enabled |
| candidate | 962.832210 | `83ed82eb` | 32 | hit 286 / miss 37 / insert 14 / clear 28 |

Full `snapshot.compare` equal. Latest single pair is **5.2% slower**, not an independent confirmation of the historical median acceleration. No full topology suite, multi-year run, or browser test was rerun here. The repeat rate is reproducible on this one saved state; a broad benefit is not yet established. Future topology mutators must be explicitly tracked; never use these results as production deployment approval. Keep this candidate experimental until robust invalidation and representative repeated performance gates pass.
