# 任务调度正确性审计、跨产业漏斗与测试基础设施收口（2027-01-02）

基于主线 `74e2284` 的 A/B/C 三个专项：A 食物交付可行性缓存依赖审计与“失败转成功”定向测试；B 工业/施工/补料/采集合法存档任务漏斗与热点优化；C 测试计划 orphan、快照恢复差异与 CPU slot 锁等待诊断。所有生产行为改动均以同一 20 秒窗口快照 SHA/状态摘要一致作对拍，不扩大缓存生命周期、不重写寻路堆、不新增调度框架、不运行多年经营实验。

## A. `foodPickupApproachAvailable` 缓存依赖与定向测试

原实现只按 `foodPickupApproach:<lot.id>` 缓存布尔结果，但 `stockpileApproach({x,z,lot})` 还会读取其他村民的工位/在途占位与地形连通性。这些状态不一定写批次或仓容，因此同一 `withTickDispatchCache` 作用域内的旧 `false` 可能在“仓容释放 / 仓储完工 / 站位或拓扑释放”后仍被复用，导致村民跳过已可行任务。

修复（`src/40-pathfinding.js`、`src/42-harvest.js`、`src/45-villager-ai.js`）：

- 新增 `workStationStateEpoch`，缓存键改为 `foodPickupApproach:<lot.id>:<workStationStateEpoch>`。
- 纪元只在可能让“不可交付→可交付”的释放/变化点递增：`invalidateWalkConnectivity`（道路/建筑/地形拓扑）、`arriveStation`（路径终点到实际站位的小幅位移）、`sendVillager` 中 `workCrowdPoint` 从旧占位点移走/消失（`noteWorkCrowdPointChange`）、`workingRoad` 完工回到 idle、`toSupply` 到达后退出路径占位。只新增占位不递增（只会让结果更严格，旧 `true` 仍由最终认领拒绝）。
- 容量、批次认领、仓储完工等写点继续经 `markDispatchDirty` 清空 dispatch 读缓存；`releaseVillager` 自身调用 `markDispatchDirty`，无需额外依赖纪元。
- `reserveLot()` 内的最终实时 `stockpileApproach` 校验完整保留，缓存只用于 `pickupRoute` 前的预筛。

新增 3 条定向检查（`tests/pickup-board-local-invalidation.mjs`，9/9 通过）：

1. 同一 tick 缓存作用域内，满仓（`b.foodStock=120`、`sim.resources.food=390`）不可认领；释放 1 粮并 `markDispatchDirty('capacity-test-release')` 后恢复可行。
2. 固定到在建粮仓的批次初始失败；`b.progress=1` + `markDispatchDirty('buildingComplete')` 后恢复可行。
3. 水格封住交付站位时返回 false；打通一格并 `invalidateWalkConnectivity('open-test-lot')` 后同一作用域内恢复 true。

审计观察（未改生产语义）：`stockpileApproach` 在无空闲候选或 `depotEligible` 回退时会直接走 `geom.depot` / 仓库共享边界兜底，绕过 `freeStation` 过滤，因此“站位被占”本身不一定返回 null；测试改用可稳定复现的仓储完工释放。剩余风险：若后续新增不走 `sendVillager` / `arriveStation` / `releaseVillager` 的直接工作状态退出路径，需要对应补纪元递增；已覆盖本轮 F3 与 77 人存档中实际出现的转移类型。

## B. 跨产业任务漏斗与热路径优化

`experiments/perf/f3-task-funnel.mjs` 扩展为通用只读漏斗：自动读取存档 seed、非 F3 存档默认不套 `makeF3SourcePatch`（支持 `--f3=0/1`、`--map=`）、新增 `--profile=<path>` CPU profile、`--probe=off` 无探针计时、新增 `depotGuardState/depotComputeSignature/heatingHeatFacts/heatingHomeReachable` 与 `construction/siteSupply/supply` 入口探针；修复统计读取为 `sim.p2.*`（此前正文 `typeof p2` 导致 dispatch/idle 统计为 null），并修正 `taskOffers.construction` 直接捕获旧函数引用导致的漏计。

### 合法存档 1：`warehouse-fixture-seed77-12y.json`（22×22，seed77，t=4320，32 人，59 建筑）

20 秒窗口（探针开启）：`advanceMs≈781`；`offerPickup` 84 次 / 15 成功，`pickupRoute` 369、`findPath` 389（35 真）、`reserveLot` 16/16、`offerConstruction` 2 次 / 2 成功、`offerSiteSupply` 1/1、`offerBuildingInputSupply` 26 次 / 1 成功、`productionCandidates` 105、`forestryCandidates` 57、`lumberApproach` 48（5 成功）。CPU profile 顶层自耗时 `findPath 126ms / stepVillagersImpl 98.9ms / walkable 23.7ms`，无单一压倒性热点，未实施进一步优化。

### 合法存档 2：`legal-growth-50-100/final-save.json`（22×22，seed2027，t=15480，77 人）

探针 + CPU profile 发现强热点：`heatingHeatFacts → heatingHomeReachable → depotGuardState → depotComputeSignature`。优化前探针 20 秒统计 `heatingHeatFacts` 执行体 4,859 次，内部 `heatingHomeReachable` 13,700 次，每次都调用 `depotGuardState`/`depotComputeSignature`，仅签名就耗约 1,330.6ms（占推进 3,175ms 的 ~42%）。

最小生产优化（`src/49-economy.js`）：`heatingHomeReachable(b, guardProvider)` 支持注入连通块提供者；`heatingHeatFacts()` 在一次逐屋统计循环内惰性创建 `getDepotGuard()`，整次循环只调用一次 `depotGuardState()` 并复用（循环内建筑/地形只读，不新增跨 tick 缓存，不改变现有 `heatingHeatFacts` 的 `memoDispatchRead` 生命周期）。

效果（同一存档 20 秒）：

- 探针对照：`guardCalls 13,700 → 548`（−96%），`guardMs 1,389.8 → 63.6`，`depotComputeSignature` 耗时 1,330.6 → 59.7ms，`advanceMs 3,175 → 1,897ms`。
- 无探针三次重复（同一新版漏斗 `--probe=off`，基线来自 `74e2284` 临时 worktree）：基线 3,050 / 2,995 / 2,863ms，中位 **2,995ms**；优化后 1,728 / 1,672 / 1,705ms，中位 **1,705ms**（−43.1%，约 1.76×）。
- 全部 6 次（基线 3 + 优化 3）标准化快照 SHA 均为 `69dba4659810267675cdd5ad68360822d79902212fc5ae2d6394b2842983df84`，状态摘要均为 `20a0a5c9dd8256271bd70c6271ad4c101e1c46cdef688de213be34c2ae72c5c3`，行为等价。
- seed77 存档无探针三次重复：基线中位 719ms（705/719/731），优化后中位 719ms（719/703/726），快照 `f26a0b59…` / 摘要 `363a0247…` 一致，无回退。
- F3 存档无探针三次复验：快照 `75e02b7c…` / 摘要 `e8cb0e2e…` 与历史报告一致；基线 worktree 中位 1,739ms，最终版中位 1,761ms（+1.3%，与运行噪声同量级）。早期把所有 `resetWorkStationIndex` 都视为失效的版本曾使 F3 预检查 13,001→15,178、中位约 1,807ms（+3.9%）；改为仅追踪真实 crowd point 移除/位移后恢复。

## C. 测试基础设施收口

1. **孤儿测试登记**：`tools/test-matrix.json` 的 `production-facts` 组加入 `node tests/workshop-production-utilization.mjs`（独立运行约 1.1s，退出 0，覆盖 mill/woodcutter/tailor/blacksmith/bakery），`tests/test-plan.mjs` 的 orphan 断言消失。
2. **快照恢复差异（`production-target-projection`）**：`P30-industry.seed37.snapshot.json` 读档后 `state.watchTierVersion`（旧档按旧哨塔时代迁移）与当前捕获视图不同。`src/62-game-snapshot.js` 的 `gameSnapshotCompare.comparable()` 在规范化 `terrainVersion` 之外补 `watchTierVersion:2` 缺省规范化，保留建筑 variant 的真实迁移差异；恢复比较通过。随后暴露出 oracle `independentFullTargets` 仍优先 `fuelCoverTarget()` 而生产优先 `fuelReserveGate()` 的浮点差（15.12 vs 15.120000000000001），已将 oracle 对齐。`tests/production-target-projection.mjs` 通过 `TARGET-PROJECTION 3/3`（约 325ms 失败原因消除）。
3. **CPU slot 锁等待与异常退出释放**：
   - 共享锁目录残留其他临时 sandbox 主机名（`vefaas-…-sandbox`）的旧 `slot-N.lock`，原 `tryAcquireLock` 对 `cur.host !== os.hostname()` 永不回收，满槽后无限等待。
   - `tools/shared-cache.mjs` 增加异主机锁租约 `FROSTHOLD_FOREIGN_LOCK_TTL_MS`（默认 30 分钟，按锁文件 mtime 年龄），超时在同主机/异主机都走 `withReapLock` 二次校验后回收；同主机仍用 PID liveness。`describeLock` 增加 `hostMatches/ageMs`，异主机 `alive:null`、按 host/TTL 判定 stale；`acquireCpuBudget/Sync` 返回 `lockPaths/heartbeat()`，超时错误携带 `code:'CPU_BUDGET_TIMEOUT'`、`waitMs`、`holders`。
   - `tools/cpu-budget-exec.mjs`：获取失败写 `FROSTHOLD_CPU_META_FILE`（`timeout:true,error,holders`）、stderr 输出 `CPU WAIT FAILED {...}`、退出 75；获取成功后异步 spawn 子命令，运行中定时刷新锁 mtime（`FROSTHOLD_CPU_HEARTBEAT_MS` 默认 15s），结束后写 `{requested,weight,slots,waitMs,execMs,status}`。
   - `tools/test-plan.mjs` 区分 `cpuWaitMs` 与实际执行 `execMs`（超时 execMs=0），记录 `wrapperElapsedMs`，新增 `cpu-budget-timeout` 警告；同时把若干过期的结果守卫（heating-fuel 10/10、building-access 11/11、forestry-managed-slots 7/7、wildlife-herd-contract 8/8、workshop-production-utilization 输出形状）同步到测试实际摘要，避免“测试已通过但计划仍判失败”。
4. **缓存开关对拍测试的过期断言**：`tests/storage-facts-shared.mjs` 原期望首次 `offerPickup` 路由到无交付站位的食物批次 2；加入食物交付预检查后该候选会在寻路前被跳过（tried 仍记录 2、3），实际路由木料批次 1。已更新期望为当前正确语义，11/11 通过。

## 已运行验证

| 命令 / 套件 | 结果 |
|---|---|
| `node build.mjs` | 成功（92 modules，约 1.25MB） |
| `node tests/core.mjs` | 526/526 passed |
| `node tests/test-plan.mjs` | 68/68 passed |
| `node tests/pickup-board-local-invalidation.mjs` | 9/9 passed（含 3 条新增失败→成功定向） |
| `node tests/production-target-projection.mjs` | 3/3 passed |
| `node tests/cpu-budget.test.mjs` | 8/8 passed（含异主机租约回收/新鲜阻断开/超时 holder 诊断） |
| `node tests/storage-facts-shared.mjs` | 11/11 checks |
| `node tests/dispatch-cache-parity.mjs` | 通过（缓存开关逐检查点对拍） |
| `node tests/heating-fuel.mjs` | 10/10 |
| `node tests/idle-task-availability.mjs` | 15 checks 通过 |
| `node tests/workshop-production-utilization.mjs` | 退出 0 |
| `node tests/snapshot-feedback.mjs` | 1/1 |
| `node tools/test-plan.mjs quick` | 22/23 组通过；仅 `production-facts` 因既有 PF3 断言失败（下文），`cpuWaitMs=0`、`queueWaitMs=218ms`，CPU slot 正常回收/释放 |

`tools/test-plan.mjs quick` 完整运行后，锁等待与执行耗时已分开记录（例如每组输出 `... 1110ms`，有等待时附带 `(cpu wait Xms)`）；此前 `building-access` / `workshop-production-utilization` / `heating-fuel` / `forestry-managed-slots` / `wildlife-herd-contract` 均是脚本退出 0 但被过期结果守卫误判失败，现已修正。`production-facts.mjs` 的 PF3（`x.stop.stock` 实际 5.4 vs 期望 8）在基线 `74e2284` 临时 worktree 同样失败，属既有测试/语义期望问题，不在本轮三专项改动内。

## 复现

```bash
node build.mjs
node tests/pickup-board-local-invalidation.mjs
node tests/production-target-projection.mjs
node tests/cpu-budget.test.mjs
node tests/test-plan.mjs

# B 组漏斗与无探针计时（seed77 / seed2027）
node experiments/perf/f3-task-funnel.mjs \
  --fixture=experiments/fixtures/warehouse-fixture-seed77-12y.json \
  --seconds=20 --memo=shared --probe=off --out=/tmp/w77.json
node experiments/perf/f3-task-funnel.mjs \
  --fixture=experiments/fixtures/legal-growth-50-100/final-save.json \
  --seconds=20 --memo=shared --probe=off --out=/tmp/lg.json
node experiments/perf/f3-task-funnel.mjs \
  --fixture=experiments/fixtures/legal-growth-50-100/final-save.json \
  --seconds=20 --memo=shared \
  --profile=experiments/fixtures/perf-task-funnel/seed2027-legalgrowth50-20s.cpuprofile \
  --out=experiments/fixtures/perf-task-funnel/seed2027-legalgrowth50-20s.json
node experiments/perf/summarize-cpu-profile.mjs \
  --profile=experiments/fixtures/perf-task-funnel/seed2027-legalgrowth50-20s.cpuprofile \
  --out=experiments/fixtures/perf-task-funnel/seed2027-legalgrowth50-20s.profile.json

# 对照基线（74e2284）
git worktree add --detach /tmp/fh-base74 74e2284
cp experiments/perf/f3-task-funnel.mjs /tmp/fh-base74/experiments/perf/f3-task-funnel.mjs
(cd /tmp/fh-base74 && node build.mjs && node experiments/perf/f3-task-funnel.mjs \
  --fixture=experiments/fixtures/legal-growth-50-100/final-save.json \
  --seconds=20 --memo=shared --probe=off --out=/tmp/base.json)
```

## 未解决风险

- `tests/production-facts.mjs` PF3 在 `74e2284` 同样失败（`x.stop.stock` 5.4 vs 8），属于既有测试期望/生产口径问题，本轮未擅自修改。
- 本轮未运行 `node tools/test-plan.mjs full`（完整套件包含长时浏览器/经营实验）；`quick` 只验证了 23 个短组。`tests/test-plan.mjs` 的 `historical` 自测仍选中既有提交历史样本，未覆盖本轮新提交（尚未提交）。
- 优化前 `seed2027-legalgrowth50-20s.cpuprofile` 已被优化后 profile 覆盖；优化前数字（guardCalls 13,700、sigMs 1,330.6、advance 3,175ms）来自探针输出与日志记录，仅有数值证据，未保留旧 cpuprofile 文件。
- `workStationStateEpoch` 采用保守失效，且只覆盖已识别写点；若未来新增直接改 `v.state/v.path` 而不经 `sendVillager` / `arriveStation` / `releaseVillager` / `markDispatchDirty` 的工作状态退出路径，需同步审计。缓存 `true` 始终由 `reserveLot` 最终校验兜底，主要剩余风险是缓存 `false` 漏失效导致跳过可行任务。
- 异主机锁租约依赖锁 mtime 心跳；若持锁进程所在主机时钟异常或心跳被长时间挂起（>30 分钟）可能被误回收。已通过 `FROSTHOLD_FOREIGN_LOCK_TTL_MS` 可调，同主机 PID 检查不受影响。
