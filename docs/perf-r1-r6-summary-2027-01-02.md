# Frosthold 大规模模拟性能专项 R1–R6 总览（2027-01-02）

本文件是 R1–R6 六轮专项的交接索引：改动清单、测试结果、前后指标、验收矩阵、未解决风险与复现方式。
每轮细节见对应分报告（开头列出）。

## 0. 一句话结论

- **R1–R2（物流查询路线）收益明确**：`reservedFood` 的实际批次扫描量下降约 99.9%，500 人 / 64² / 30s / default 场景总耗时 ≈14.2s → ≈8.4s，末秒 ≈915ms/秒 → ≈385ms/秒；仓储查询计数 `storageRoom` 1,958,950 → 65,760、`granaries()` 784,496 → 601。
- **R3（连通分量）单个场景收益巨大**：1000 人 / 128² / raised / 2s 首 tick ≈135s → ≈14.5s（剪枝前 `reachableApproach` 39,166 次、其中大量跨分量早退）。
- **R4（保序候选剪枝/工位索引）削减了调用次数但未转化为首 tick 墙钟**：`reachableApproach` 39,166 → 5,196、`workSpots` 39,166 → 1,351，但首 tick 仍 ≈14.6–15.2s，说明剩余成本在别处（见未解决风险）。
- **R5（空闲任务公共事实）压缩了无效搜索**：500 人 30s `offerPickup` 41,446 → 10,503、`offerBuildingInputSupply` 41,472 → 26、`hasRoom` 195,982 → 9,562；末秒 ≈20.0 → ≈17.9ms/tick（仍未达到 ≤15ms 目标）。
- **所有轮次保持行为一致**：各轮在各自基线上 saveDigest 逐位一致、缓存/剪枝开关对拍通过、`tests/core.mjs` 523/523 通过。
- **研究目标未全部达成**：500 人末秒 ≤15ms、1000 人各场景末秒、raised 首 tick ≤5s 均未达成；`reservedFood` 扫描下降 95%+ 已达成。详细对照见 §4。

## 1. 改动清单（按合入顺序）

| 轮次 | 提交（最终 main 历史） | 主要文件 | 说明 |
| --- | --- | --- | --- |
| R1 物资预留聚合 | `87ce0a6` 实现+测试，`7bb4c5a` 文档+夹具 | `src/42-harvest.js`（`reservedFoodScan` 保留为 oracle，`buildReservedFoodAggregate` 在 dirty 代内一次扫描累计 total/byStore，`reservedFood` 查询 = 聚合值 − except 自身）、`src/12c-building-buffers.js`、`src/13-p2-food-types.js`、`src/30-bootstrap-input.js`、`src/49-economy.js`、`src/60-persistence-loop.js`、`src/62-game-snapshot.js`、`experiments/game-api.mjs`、`tests/reserved-food-aggregate.mjs` | 补齐批次创建/认领/取消/拆除/读档/快照写入点的 `markDispatchDirty`；缓存关闭或无作用域时回退原扫描 |
| R3 连通分量剪枝 | `c0c1916` | `src/40-pathfinding.js`（连通分量标签 + 失效 epoch + `reachableApproachPruned`/`reachableApproachLegacy` 与 `p2.reachability` 开关/统计）、`src/00-scene.js`、`src/10-defs-buildings.js`、`src/30-bootstrap-input.js`、`src/31-placement.js`、`src/45-villager-ai.js`、`src/60-persistence-loop.js`、`experiments/game-api.mjs`、`experiments/perf/idle-retry-probe.mjs`、`tests/reachability-connectivity.mjs` | `site===null` 时先剔除与起点不同分量的候选再 Dijkstra；`site!==null`（清石穿工地）保守走旧实现；所有拓扑写入点调用 `invalidateWalkConnectivity` |
| R6 夹具（第一阶段） | `93b74ac` | `experiments/perf/acceptance-matrix.mjs`、`r6-fixture-lib.mjs`、`r6-scenario-runner.mjs`、`docs/perf-r6-acceptance-matrix-2027-01-02.md` | S1–S8 场景矩阵（9 行，S5 拆 completed/未完成两口径） |
| R4 岗位候选剪枝 | `48e0215` | `src/40-pathfinding.js`（工位状态点抽取、批次内 3×3 工位索引、`siteApproach`/farm/plot 空候选早退、声明式 `accessPoints` 保序入口剪枝）、`src/10b-building-access.js`（入口几何缓存）、`src/45-villager-ai.js`（assignProduction 批次包裹）、`src/12c-building-buffers.js`（`p2.jobPrune` 开关/统计）、`tests/job-candidate-prune.mjs` | 仅复用/加速候选与入口判定，不重排岗位；`tried.add`、`retryAt`/`lastBlockReason` 与原语义一致 |
| R2 共享仓储事实 | `469f0bf` 实现+测试，`02f56ca` 文档+夹具，`b84e7e2` 回退语义修复（主代理补） | `src/35-hud.js`（`storageFacts()` 共享粮仓清单/各仓容量库存预留基数/全局占用；保留 `*Scan` oracle）、`src/42-harvest.js`（`storageCanStoreLot`/`hasRoom` 按批次 id 缓存、`pickupQueue`/`foodLotBacklog`/`millGrainTotal` memo；`offerPickupScan` oracle）、`src/30-bootstrap-input.js`、`src/61-game-api.js`、`tests/storage-facts-shared.mjs`（11 checks，含争抢最后仓容与未完工 store 回退） | 最终认领仍在 `reserveLot→reserveFoodStore` 重新计算 `storageRoom(store,l)` 并立即 dirty；保留全局/本地容量区别、rawGrain slack、自身预留排除语义 |
| R6 阶段矩阵（R1–R4） | `071e26d` | `experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz|md`、`runs/`、`before-ff971e2/`、文档 | 9 行全量结果；S1/S7/S8 补跑 ff971e2 同夹具基线 |
| R5 空闲任务公共事实 | `d46d898` | `src/45-villager-ai.js`（`idleTaskPublicEmpty`/`constructionPublicEmpty`/`idleProductionRegionEmpty`，`chooseIdleTask` 按原队列顺序短路）、`src/12c-building-buffers.js`（`buildingInputSupplyCandidates`/`residentialFuelCandidates` 共享板）、`src/42-harvest.js`（`pickupEligibleLots`）、`src/49-economy.js`（`millSupplyGlobalReady`）、`tests/idle-task-availability.mjs`（15 checks） | 仅对“公共无候选且原实现无副作用”的类别跳过；普通 haul 仍走旧函数写 `pickupRetry`；开关 `p2.idleTaskFacts.setDisabled(true)` |
| R6 最终矩阵（R1–R5 + 3d6f48b） | `91cdfef` | `experiments/fixtures/perf-r6-2027-01-02/matrix-final.json.gz|md`、`runs-final/`、文档更新 | 最终基线 `d46d898`（含主线另行合入的经济修复 `3d6f48b`，摘要与阶段轮不同属预期） |

注：主分支在专项期间还有其它代理合入的研究/经济提交（`c087d58`、`9c46e29`、`3d6f48b` 等），与性能改动无文件冲突；`3d6f48b` 改了冬季燃料门控与建筑入口保护，会影响经济行为，因此最终矩阵摘要不与 R1–R4 阶段轮逐位比较（实测 9 场景摘要恰好一致，但不能据此宣称经济行为无变化）。

## 2. 测试结果（在合并后 main 上实际运行）

```text
node build.mjs                                  通过（87 modules）
node tests/reserved-food-aggregate.mjs          6/6
node tests/storage-facts-shared.mjs             11/11
node tests/reachability-connectivity.mjs        6/6
node tests/job-candidate-prune.mjs              12/12
node tests/idle-task-availability.mjs           15/15
node tests/dispatch-cache-parity.mjs            DISPATCH-CACHE-PARITY OK（缓存开/关各检查点对拍）
node tests/path-priority.mjs                    PATH-PRIORITY 3/3
node tests/building-access.mjs                  BUILDING-ACCESS-CONTRACTS 9/9
node tests/production-facts.mjs                 PRODUCTION FACTS CONTRACTS 7/7
node tests/core.mjs                             CORE SUMMARY: 523/523 passed; booted 421 fresh sims
```

已知既有失败（在干净 `ff971e2` / `9c46e29` 工作树上同样复现，不是本专项回归；本轮未扩大范围修复）：

- `node tools/test-plan.mjs quick` 中 `housing-info`、`stone-road`、`stone-road-strategy-experiment` 仍引用已删除的 V1 `legacyMaterialFixture`；`experiments/access-point-selftest.mjs` 断言失败；`node tests/core.mjs --lesson30` 初始石头断言失败（7 !== 0）；`economy-quick` 在 quick runner 并行环境下偶发失败，但 `node tests/balance-contracts.mjs` 单独运行 10/10、退出码 0。

## 3. 关键前后指标

### 3.1 R1（500 人 / 64² / 30s / default，flock 串行）

| 指标 | 改前 | 改后 |
| --- | ---: | ---: |
| `reservedFood` 调用 | 2,154,845 | 2,154,845 |
| 估算扫描元素（调用×平均批次数） | 155,011,560 | 0 |
| 聚合表构建次数（dirty 代） | — | 235（迭代约 16,905 次元素访问，降幅 >99.9%） |
| totalMs | 13,478.7 | 14,072.7（并行负载下噪声内，结构性扫描量下降确定） |
| saveDigest | `229e0d18a65894b7` | `229e0d18a65894b7` |

### 3.2 R2（同场景）

| 指标 | 改前 | 改后 |
| --- | ---: | ---: |
| totalMs | 14,216.9 | **8,358.6（-41.2%）** |
| perTickMs | 23.695 | 13.931 |
| p95TickMs | 28.471 | 23.956 |
| 末秒耗时 | 914.8ms | 385.5ms（-57.9%） |
| `storageRoom` / `storageLocalRoom` | 1,958,950 | 65,760 |
| `storageGlobalRoomForLot` / `storageCanStoreLot` | 195,895 | 6,576（外层调用；实际 miss 5,494） |
| `granaries()` | 784,496 | 601 |
| `reservedFood` 外层入口 | 2,154,845 | 0（聚合内用 `reservedFoodAggregate`，memo 347 次） |
| saveDigest | `229e0d18a65894b7` | `229e0d18a65894b7` |

100/300/1000 批次（R6 S8 夹具，30s）：总耗时 13,360→12,913 / 10,827→10,505 / 11,692→11,670 ms；真实认领 100/300/386、finishLot 80/85/81。该夹具 1000 批档里仓储查询绝对量小，收益被寻路/移动/世界生成噪声淹没。

### 3.3 R3（500/1000 人场景，flock 串行）

| 场景 | 指标 | 改前 | 改后 |
| --- | --- | ---: | ---: |
| 1000 / 128² / raised / 2s | firstTickMs | 135,012.3 | **14,458.0** |
| | totalMs | 136,394.2 | 15,865.1 |
| | reachableApproach / findPath | 39,166 / 91 | 39,166 / 91 |
| | saveDigest | `54d4e2ae632a705e` | 同 |
| 1000 / 128² / default / completeAll=1 / 2s | firstTickMs | 6,795.6 | 6,450.6 |
| | saveDigest | `5186ef0aedebe234` | 同 |
| 500 / 64² / default / 30s | totalMs | 13,895.8 | 14,062.8（噪声内） |
| | saveDigest | `229e0d18a65894b7` | 同 |

raised 场景剪枝统计：candidateGoals=20,659，prunedGoals=4,335（≈20.98%），earlyNullAfterPrune=4,222；分量数 13，最大分量占可走格 99.893%。

### 3.4 R4（同一基线上前后）

| 场景 | 指标 | 改前 | 改后 |
| --- | --- | ---: | ---: |
| 1000 / 128² / raised / 2s | reachableApproach | 39,166 | **5,196** |
| | 空候选调用 | 33,970 | 0 |
| | workSpots 调用 / 计时 | 39,166 / 2,018.6ms | 1,351 / 210.8ms |
| | firstTickMs | 15,515.4 | 15,188.7（复跑 14,595.5） |
| | saveDigest | `54d4e2ae632a705e` | 同 |
| 1000 / 128² / default / completeAll=1 / 2s | firstTickMs | 6,589.5 | 7,172.5（复跑 6,629.2，噪声内） |
| 500 / 64² / default / 30s | totalMs | 13,817.5 | 14,971.8（复跑 14,187.6，噪声内） |

### 3.5 R5（基线 b84e7e2，flock 串行）

| 场景 | 指标 | 改前 | 改后 |
| --- | --- | ---: | ---: |
| 500 / 64² / default / 30s | totalMs | 8,569.5 | 8,244.0 |
| | perTickMs | 14.282 | 13.740 |
| | p95TickMs | 25.132 | 23.164 |
| | 末秒平均 | 19.995ms/tick | **17.935ms/tick** |
| | `offerPickup` | 41,446 | 10,503 |
| | `offerBuildingInputSupply` | 41,472 | 26 |
| | `hasRoom` | 195,982 | 9,562 |
| | attempts / failed / assigned | 20,852 / 20,568 / 284 | 同 |
| | saveDigest | `229e0d18a65894b7` | 同 |
| 1000 / 128² / raised / 2s | firstTickMs | 14,690.1 | 13,667.5 |
| | saveDigest | `54d4e2ae632a705e` | 同 |

R5 统计：checks=186,595、skipped=155,227、legacyCalls=0、pickupEmptyRetry=10,463。

## 4. R6 最终验收矩阵（main `d46d898` = R1–R5 + 3d6f48b）

| 场景 | 总耗时 | 首 tick | 平均 tick | p95 | 末秒平均 | digest |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| S1 36² / 32 / default / 360s | 9,280.9ms | 67.7 | 1.289 | 1.813 | 1.526 | `336c6aa12af68556` |
| S2 64² / 200 / default / 30s | 4,499.1ms | 305.5 | 7.498 | 10.001 | 7.045 | `4e7039a1d5acb9eb` |
| S3 64² / 500 / default / 30s | 13,307.5ms | 809.1 | 22.179 | 28.855 | 22.415 | `32efa71de2492756` |
| S4 64² / 500 / default / 90s | 37,534.6ms | 782.7 | 20.853 | 29.656 | 22.870 | `e7b8d05a19847f4a` |
| S5a 128² / 1000 / default / completeAll=1 / 30s | 33,875.4ms | 6,847.3 | 56.459 | 66.406 | 39.440 | `ce134f4456fe718e` |
| S5b 128² / 1000 / default / completeAll=0 / 30s | 21,372.2ms | 6,505.8 | 35.620 | 47.331 | 25.605 | `5d7bd74a0d0ad823` |
| S6 128² / 1000 / raised / completeAll=0 / 30s | 33,072.3ms | 14,510.7 | 55.121 | 56.712 | 34.495 | `559d25a91995bea2` |
| S7 64² / 500 / default / 90s / 5200 树 | 55,950.2ms | 310.3 | 31.083 | 51.838 | 30.758 | `99959acbba5eb9cf` |
| S8 64² / 500 / default / 30s / 1000 批 | 17,000.6ms | 5,899.2 | 28.334 | 44.453 | 26.736 | `ec6d11f1fe7875b9` |

- S7：注入 5,200 棵活树（0% 偏差），90s 后 removedTrees=326；与 ff971e2 同夹具对比 total 64,364.8→55,518.1ms、末秒 41.987→34.880ms、`storageRoom` 3,630,170→242,610、`reservedFood` 外层入口 3,993,187→0、digest 一致。
- S8：created=1000、initialRoomTrue=1000/1000、reserveSuccess=529、claimedEver=529、deliveredEver=53（0.53 食物量）、stillGround=947、inTransit=476、carriedNow=76、unclaimed=471；pickupRoute/findPath=1,123；首次交付约 19.9s。30s 内未全部交付是真实移动/寻路/拥堵吞吐限制，不是死对象或仓容失败。
- S5b/S6 的 `incompleteBuildings` 仍只有 1（`seedBuild` 基本直接完成建筑），“大量建筑集中收尾”口径仍缺专门近完工批量夹具。

### 研究目标对照

| 目标 | 结果 | 实测 |
| --- | --- | --- |
| 500 人末秒平均 tick ≤15ms | 未达成 | R6 S3 `22.415ms`（completeAll=1）；R5 专用 completeAll=0 基准 `17.935ms` |
| 500 人 30s 总耗时 ≤9s | 分口径 | R6 S3 `13,307.5ms`（completeAll=1）未达成；R5 专用基准 `8,244.0ms` 达成（口径不同，不能互代） |
| 1000 人 default 末秒 ≤25ms | 未达成 | S5a `39.440ms`；S5b `25.605ms`（口径不同） |
| 1000 人 raised 末秒 ≤20ms | 未达成 | S6 `34.495ms` |
| 1000 人 raised 首 tick ≤5s | 未达成 | S6 `14,510.7ms`；R5 2s 专用 `13,667.5ms` |
| `reservedFood` 实际扫描量降 95%+ | 达成 | 约 1.55 亿 → 1.28–1.69 万；R2 起外层入口计数 0 |
| 缓存/共享事实开关对拍持续通过 | 达成（专项测试） | `dispatch-cache-parity`、各轮开关对拍测试通过；矩阵走默认开启路径 |

## 5. 未解决风险与下一步建议

1. **raised 1000 人首 tick 仍 ≈13.7–14.5s**：R3 把 135s 降到 14.5s，R4 只削减了 `reachableApproach`/`workSpots` 调用而未降墙钟，R5 仅小降。需要单独对首 tick 做分段 CPU profile（按阶段：worldgen/城镇构造、productionQueue 候选打分与排序、工位空闲过滤、入口/可达性、send/绑定），不要凭嵌套计时相加。
2. **500 人稳态仍在 18–22ms/tick**：剩余成本在 production 个人过滤、距离/可达性/工位与必要 retry；不能扩大到“有候选但个人路径失败”的全局跳过（会改变 `retryAt`/`lastBlockReason`/`tried`/`pickupRetry`/`site.workers`）。
3. **R1 浮点细微风险**：`sum(total) − except.reserved` 与原始跳过该项的 reduce 在极端非结合小数序列上可能差 1 ULP；已用二进制精确值随机测试 + 真实 30s 摘要 + core 523 验证，未发现实际差异；若要求任意小数严格逐位排除，需要按 `(store, except)` 缓存或额外排除表。
4. **S8 在最终轮 `storageCanStoreLot` 计数从 9,546 升到 397,767、`storageRoom` 15,365 → 403,586**：与 R2/R5 预期方向相反，尚未定位（可能是 3d6f48b 或 R5 改变了搬运/容量判定流，也可能是指标口径/夹具差异），需要独立剖析。
5. **夹具覆盖缺口**：S5b/S6 的“大量建筑集中收尾”未真正覆盖（incompleteBuildings=1）；S8 30s 内交付率仅 53/1000，需要更长窗口或更接近真实吞吐的夹具；“F方案”无权威定义，S7 使用等价 5200 棵活树的确定性注入；S7 的 liveTrees 是“未移除记录数”，不等同成熟树存量。
6. **测量噪声**：4 CPU 机器上多代理并行，各轮为单次串行测量，±数个百分点不能解释为稳定收益/回归；建议最终对每场景 ≥3 轮取中位数并报告锁等待时间。
7. **既有 quick 套件失败**：`housing-info`/`stone-road` 系列依赖已删除 V1 fixture、`access-point-selftest`、`core.mjs --lesson30` 初始石头断言，均为基线已存在，未在本专项修复。
8. **失效点依赖人工审计**：R1/R2/R3/R4/R5 都依赖 `markDispatchDirty` / `invalidateWalkConnectivity` / 批次开关的写入点完整；未来新增直接改 `reserved/worker/store/mill/foodKind/groundLots`、库存、`grid` 拓扑、村民状态/路径的路径时，需补对应失效钩子。

## 6. 复现与交接

所有命令在仓库根目录执行；构建产物 `frosthold-threejs.html` 不入库，先 `node build.mjs`。重基准请用 `flock /tmp/frosthold-perf-bench.lock -c "..."` 串行。

```bash
# 构建 + 专项全部单测
node build.mjs
node tests/reserved-food-aggregate.mjs
node tests/storage-facts-shared.mjs
node tests/reachability-connectivity.mjs
node tests/job-candidate-prune.mjs
node tests/idle-task-availability.mjs
node tests/dispatch-cache-parity.mjs
node tests/path-priority.mjs
node tests/building-access.mjs
node tests/production-facts.mjs
node tests/core.mjs

# 500 人 30s 空闲派工基准（默认口径）
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=30 --staff=default --size=64 --out=experiments/fixtures/perf-r6-2027-01-02/my-500-30s.json"

# 1000 人 128² 全员就业首 tick 基准
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=2 --staff=raised --size=128 --out=/tmp/my-1000-raised-2s.json"

# 完整验收矩阵（内部自带 flock；S1–S8，9 行，约 4–6 分钟模拟耗时）
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz \
  --md-out=experiments/fixtures/perf-r6-2027-01-02/matrix.md
```

逐轮报告与夹具：

- `docs/perf-r1-reserved-food-2027-01-02.md` + `experiments/fixtures/perf-r1-2027-01-02/`
- `docs/perf-r2-storage-facts-2027-01-02.md` + `experiments/fixtures/perf-r2-2027-01-02/`
- `docs/perf-r3-connectivity-2027-01-02.md` + `experiments/fixtures/perf-r3-2027-01-02/`
- `docs/perf-r4-job-candidate-prune-2027-01-02.md` + `experiments/fixtures/perf-r4-2027-01-02/`
- `docs/perf-r5-idle-task-facts-2027-01-02.md` + `experiments/fixtures/perf-r5-2027-01-02/`
- `docs/perf-r6-acceptance-matrix-2027-01-02.md` + `experiments/fixtures/perf-r6-2027-01-02/`
