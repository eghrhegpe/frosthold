# R4：首次派工候选的共享事实、工位空间索引与保序剪枝

分支：`exp/perf-r4-2027-01-02`
起点：`c0c19163396237f3c26a5cd97cedc9c457913af5`（origin/main，已含 R3）
日期：2027-01-02

## 1. 问题与剖析

R3 把 1000 人 / 128×128 / raised / 2s 的首 tick 从约 135s 降到约 14.5s，但首 tick 仍高于 5s 研究目标。R4 只处理“派工候选/入口事实的重复计算”，不改寻路算法、经济规则、岗位排序或派工副作用。

在 `c0c1916` 上用探针临时增加嵌套计时（仅新增 `r4Profile`、`jobPruneStats` 输出，不改既有字段），raised 场景的改前证据如下。嵌套计时存在包含关系，不能相加：

| 指标 | 改前实测 |
|---|---:|
| firstTickMs | 15,515.4 |
| totalMs | 17,122.2 |
| `productionQueue` / `assignProduction` | 975 / 975；fail 172 |
| `reachableApproach` 总调用 | 39,166 |
| 其中候选数组长度为 0 的调用 | 33,970 |
| 非空候选输入 / R3 分量剪掉 goals | 20,659 / 4,335 |
| R3 剪后提前 null | 4,222 |
| `buildingApproach` 调用 / null | 38,717 / 38,192 |
| `lumberApproach` 调用 | 400 |
| `workSpots` 调用 / 计时 | 39,166 / 2,018.6ms |
| `buildingAccessCells` 调用 | 0（合成压测建筑没有 `accessPoints`） |

剖析结论：

1. 每个失败岗位仍会重复构造全体村民工位集合；`workSpots(v)` 本身约 2.0s，且旧 `freeStation` 会对每个入口格再扫一遍全部工位。
2. 39,166 次 reachable 调用中有 33,970 次是空候选。大量旧路径在工位全部被占、入口几何为空或入口不可走时仍进入 Dijkstra 包装。
3. 合成压测的主要建筑（lumber、woodcutter、mine、blacksmith、bakery 等）走 legacy `siteApproach/buildingLegacyApproach`，没有声明 `accessPoints`。因此只优化 `buildingAccessChoose` 不会命中主路径；R4 必须同时覆盖 legacy farm/plot/site 的工位判定。
4. `productionCandidates(region)` 已在 dispatch tick cache 中 memo，`productionQueue` 调用只有 975 次；R4 没有再建第二套岗位板，也没有重排岗位。真正的热点是岗位尝试中的入口/工位事实，而不是岗位候选排序本身。
5. raised 首 tick 剩余成本仍包括 lumber/forestry 扫描、实际 Dijkstra 与未归因的模拟/GC/CPU 时间；R4 后 wall time 只小幅下降，不能把调用次数下降夸大成首 tick 达标。

## 2. 实现内容

### 2.1 R4 开关与统计

`src/12c-building-buffers.js` 新增：

- `p2.jobPrune.setDisabled(bool)` / `setPruneDisabled(bool)` / `isDisabled()`
- `p2.jobPrune.resetStats()` / `stats()`
- 统计：`calls`、`legacyCalls`、`noAccessCells`、`noStartCell`、`inputCells`、`terrainRejected`、`componentRejected`、`stationRejected`、`eligibleCells`、`earlyNull`、`reachableCalls`、`reachableNull`、`reachableSuccess`、`stationChecks`、`stationBlocked`。

默认启用 R4；`p2.jobPrune.setDisabled(true)` 后，`assignProduction` 对所有建筑回到原 `buildingApproach` / `lumberApproach` 分支，legacy 入口也回到原始 `freeStation(workSpots(v), ...)`。R3 开关独立保留；关闭 R4 不等于关闭 R3 的连通分量剪枝，因为 R3 已是合并基线。

### 2.2 入口几何共享缓存

`src/10b-building-access.js`：

- `buildingAccessCells` 用 `WeakMap<building, {signature, points, byPurpose}>` 缓存按用途过滤后的入口。
- 签名包含 `x/z/rot/GRID_W/GRID_H` 和当前 `buildingDefs[type].accessPoints` 数组引用。
- 缓存只保存纯几何和 role/penalty 派生结果；不缓存 walkable、连通分量、实时工位、路径成本或村民状态。
- `buildingAccessChoose` 改用 `dispatchStationFree`，其余过滤、`extraCostOf=preferencePenalty` 和 `reachableApproach` 调用不变。

### 2.3 工位空间索引与单次派工批次

`src/40-pathfinding.js`：

- 抽出 `workStationPoint(w)`，严格保留原状态谓词：
  - 当前工位：`working`、`building`、`clearingSite`、`workingRock`、`workingRoad`，使用村民当前坐标；
  - 在途工位：`toWork`、`toBuild`、`toRock`、`toSite` 且有 path，使用 `path.at(-1)`。
- `workSpots(v)` 仍按原顺序遍历全体村民并排除 `v`。
- 新增 3×3 空间桶和界外点列表。`stationFreeFor(x,z,v)` 只检查查询格周围桶内的工位；距离判定仍是严格 `< 0.55²`，边界相等算空闲；owner 为 `v` 的点忽略，因此 recall 村民不会被自己的旧工位挡住。
- 索引只在单次同步 `assignProduction` 批次内复用：
  - `beginWorkStationBatch()` 建批次并清空旧索引；
  - `finally endWorkStationBatch()` 清空；
  - 批次外（测试、诊断、游戏 API 直接调用、road/rock 等其他入口）始终走原始 `freeStation(workSpots(v))`，避免漏掉未经 `sendVillager/releaseVillager` 钩子的外部状态写入。
- 已知写入/失效点：
  - `sendVillager`：清空索引；
  - `releaseVillager`：清空索引；`interruptTask` 内部调用 `releaseVillager`，因此成功召回也会失效；
  - `moveAlongPath` 到达工位终点：清空索引；
  - `invalidateWalkConnectivity`（R3 拓扑/读档/换图等失效入口）同时清空索引。

### 2.4 legacy 入口提前过滤空候选

`siteApproach`、plot、farm 的候选构造改为：

- 仍使用原 footprint、邻接方向、`grid.build===b` 豁免、`walkable` 和 farm 的 stop 偏移；
- 工位判定统一走 `dispatchStationFree`；
- 候选集合为空时直接 `return null`，不再进入空 goals 的 Dijkstra 包装。

这只省略“必然返回 null”的搜索调用，不改变候选顺序、候选坐标、stop 坐标、`reachableApproach` 参数或返回对象。

### 2.5 声明式 accessPoints 建筑的保序快路径

`src/40-pathfinding.js` 新增：

- `workerStartComponent(v)`：按原逻辑 `nearestWalkableCell` 取起点，再读 R3 分量。
- `buildingWorkerEntryFacts(b, conn)`：按 R3 连通分量 generation 缓存每个入口的 `passable/component`。
- `buildingWorkerApproachPruned(b,v,startInfo)`：
  1. 保持 `buildingAccessCells(b,'worker')` 的原顺序；
  2. 逐格过滤不可走、与村民起点不同分量、被其他村民占用的入口；
  3. 剩余候选按原顺序复制，保留 `preferencePenalty/penalty`；
  4. 调用原 `reachableApproach(v,candidates,null,null,extraCostOf)`；
  5. 成功后补回原 `accessPreferencePenalty/accessPenalty/accessScore`。

该快路径只用于 `site===null` 的生产 worker 入口；清石队等 `site!==null` 穿自家未完工 footprint 的调用仍走原函数和 R3 特例。

`src/45-villager-ai.js` 的 `assignProduction`：

- `tried.add(job)` 的时机不变；
- lumber 仍走 `lumberApproach`；
- 只有 `pruneEnabled && buildingAccessHasDef(job)` 走新快路径；
- 其余所有建筑仍走原 `buildingApproach`，并计 `legacyCalls`；
- recall 中断、`sendVillager` 成功/失败、`job.workers.push`、bed/farmPost/post 设置、`jobs.length && !recall` 时的 `retryAt=gameTime+2` 与 `lastBlockReason` 均未改。

岗位类别、满员、停产/缺料/积压、role cap、农田床位、region 上限、fixedPosts、autoFarm、skip/tried 等仍在 `productionCandidates/productionQueueImpl` 中，R4 没有移动这些过滤，也没有只检查最近 N 栋建筑。

## 3. 保序与副作用证明

新增 `tests/job-candidate-prune.mjs`，用相同种子的两个独立世界分别关闭/开启 R4，逐字段比较：

- `assignProduction` 返回值；
- `gameTime`、村民坐标/tx/tz/state/path/job/bed/post/farmPost/retryAt/lastBlockReason/interrupt；
- `job.workers`；
- `tried` 集合；
- 建筑 active/progress/staffLimit/millGrain/inputs/workers。

覆盖：

1. mill 可达且工位空闲；
2. 全部入口被其他村民占用；
3. 满员；
4. 暂停/停产；
5. woodcutter 缺料；
6. 水墙造成跨分量；
7. recall 时 v 自身工位豁免；
8. tried/skip；
9. fixedPosts；
10. autoFarm/farmPost；
11. 水墙→桥→拆桥→读档；
12. R4 开关统计。

12/12 通过。该测试同时验证 R4 关闭时的 legacy oracle 与默认开启时的结果一致。

## 4. 基准

全部命令使用 `flock /tmp/frosthold-perf-bench.lock -c "..."` 串行。改前基线在 `c0c1916` 上、当前工作树仅含探针/API 埋点时运行；改后在最终源码与 `node build.mjs` 后运行。

### 4.1 1000 人 / 128×128 / raised / 2s

| 指标 | before | after（主运行） | 变化 |
|---|---:|---:|---:|
| firstTickMs | 15,515.4 | 15,188.7 | -2.1% |
| totalMs | 17,122.2 | 16,926.0 | -1.1% |
| perTickMs | 428.054 | 423.149 | -1.1% |
| p95TickMs | 78.382 | 88.150 | +12.5%（运行波动） |
| 第 2 秒 ms | 751.1 | 816.5 | +8.7%（运行波动） |
| `reachableApproach` | 39,166 | 5,196 | -86.7% |
| 空候选 reachable | 33,970 | 0 | 提前过滤 |
| `workSpots` 调用 | 39,166 | 1,351 | -96.6% |
| `workSpots` 计时 | 2,018.6ms | 210.8ms | -89.6% |
| station 检查/阻挡 | 无空间索引统计 | 284,461 / 278,883 | 98.04% 检查命中占用 |
| `productionQueue` / `assignProduction` | 975 / 975 | 975 / 975 | 不变 |
| assign fail | 172 | 172 | 不变 |
| saveDigest | `54d4e2ae632a705e` | `54d4e2ae632a705e` | 一致 |

R4 入口快路径统计为 `calls=0`、`legacyCalls=38,595`：合成 raised 压测中的生产建筑主要是 legacy 类型，没有 `accessPoints`。因此本次实际收益来自 legacy site/farm/plot 的工位空间查询、空候选提前返回，以及单次派工批次内复用工位索引；不是声明式入口快路径命中。

另一次串行复跑为 firstTick 14,595.5ms、total 16,320.3ms、第 2 秒 831.7ms、digest 仍为 `54d4e2ae632a705e`，说明首 tick 约 14.6–15.2s，仍未达到 ≤5s。

### 4.2 1000 人 / 128×128 / default / completeAll=1 / 2s

| 指标 | before | after（主运行） | 复跑 after |
|---|---:|---:|---:|
| firstTickMs | 6,589.5 | 7,172.5 | 6,629.2 |
| totalMs | 8,955.2 | 9,823.1 | 9,189.4 |
| perTickMs | 223.881 | 245.579 | 229.736 |
| p95TickMs | 127.424 | 127.801 | 130.732 |
| 第 2 秒 ms | 1,201.7 | 1,328.8 | 1,280.2 |
| `reachableApproach` | 424 | 424 | 424 |
| `findPath` | 437 | 437 | 437 |
| `productionQueue` / `assignProduction` | 28,588 / 28,588 | 28,588 / 28,588 | 28,588 / 28,588 |
| assign fail | 28,344 | 28,344 | 28,344 |
| saveDigest | `5186ef0aedebe234` | `5186ef0aedebe234` | `5186ef0aedebe234` |

主运行的 +8.8% 落在并行机器负载波动范围内；串行复跑首 tick 仅 +0.6%、total +2.6%，且所有模拟计数和摘要逐位一致。R4 空间索引在该场景只产生 1,072 次 station 检查、85 次阻挡，没有可测的 wall-time 收益。

### 4.3 500 人 / 64×64 / default / 30s

| 指标 | before | after（主运行） | 复跑 after |
|---|---:|---:|---:|
| firstTickMs | 749.5 | 902.4 | 793.4 |
| totalMs | 13,817.5 | 14,971.8 | 14,187.6 |
| perTickMs | 23.029 | 24.953 | 23.646 |
| p95TickMs | 29.594 | 33.803 | 30.852 |
| 末秒 ms | 885.1 | 875.8 | 871.9 |
| `reachableApproach` | 358 | 358 | 358 |
| `findPath` | 1,137 | 1,137 | 1,137 |
| `productionQueue` / `assignProduction` | 20,838 / 20,838 | 20,838 / 20,838 | 20,838 / 20,838 |
| assign fail | 20,621 | 20,621 | 20,621 |
| saveDigest | `229e0d18a65894b7` | `229e0d18a65894b7` | `229e0d18a65894b7` |

复跑总耗时 +2.7%、首 tick +5.9%，仍在负载噪声区间；末秒没有回退。该场景的主要成本是 30 秒模拟的持续 tick 与仓储/物流查询，而不是首 tick 派工搜索。

### 4.4 夹具

JSON 与日志位于：

```text
experiments/fixtures/perf-r4-2027-01-02/
```

包括三组 before/after 主运行、default 与 500/raised 的串行复跑，以及改前剖析 `profile-before.json`。

## 5. 测试命令与结果

```bash
node build.mjs
node tests/job-candidate-prune.mjs
node tests/dispatch-cache-parity.mjs
node tests/reachability-connectivity.mjs
node tests/path-priority.mjs
node tests/building-access.mjs
node tests/production-facts.mjs
node tests/core.mjs
node tools/test-plan.mjs quick
```

结果：

- `job-candidate-prune.mjs`：12/12 passed。
- `dispatch-cache-parity.mjs`：OK。
- `reachability-connectivity.mjs`：6/6 passed。
- `path-priority.mjs`：3/3 passed。
- `building-access.mjs`：8/8 passed。
- `production-facts.mjs`：7/7 passed。
- `core.mjs`：523/523 passed（421 个全新 sim）。
- `tools/test-plan.mjs quick`：退出码非 0，但失败项均在基线 `c0c1916` 复现，且与 R4 改动无关：
  - `tests/housing-info.mjs`、`tests/stone-road.mjs`、`experiments/stone-road-strategy-experiment.mjs` 仍启动已删除的 V1 `legacyMaterialFixture`；
  - `experiments/access-point-selftest.mjs` 的 “B with open front” 在基线同样失败；正式契约 `tests/building-access.mjs` 8/8 通过；
  - `node tests/core.mjs --lesson30` 在基线同样失败：`experiments/first-30.mjs:86` 期望 0 个失败、实际 7。

R4 新增测试刻意使用两个同种子世界逐字段对拍，而不是只比较最终 digest；这覆盖了 `tried`、`retryAt`、`lastBlockReason`、workers、path 和建筑状态等可观察副作用。

## 6. 风险与未解决项

1. **首 tick 目标未达成。** raised 场景仍约 14.6–15.2s。调用次数下降没有等比例转化为 wall time，剩余热点需要下一轮用真实 CPU profile 或分段计时继续定位；当前嵌套计时器只能证明 reachable/building/lumber 区间重叠，不能作为互斥成本拆分。
2. **legacy 建筑占主要压测。** `buildingWorkerApproachPruned` 的 `calls=0` 不是剪枝逻辑无效，而是合成地图没有 `accessPoints`。真实 mill/ bakery 等入口的声明式快路径仍需在包含这些建筑的场景中补充基准与命中率证据。
3. **工位索引的外部写入。** 已覆盖 send/release/到达/拓扑失效，并把批次外查询退回原始扫描；若未来出现不经过这些钩子的村民状态或 path 终点写入，应在该写入点失效，或继续保持“批次外不使用索引”的保守模式。
4. **动态拓扑与 lane。** 连通分量继续由 R3 epoch 失效；工位索引随拓扑失效一起清空。读档、换图、建/拆/修桥、清石/开地等路径仍由 R3 测试和 R4 拓扑序列测试覆盖。
5. **site 特例。** R4 worker 快路径只用于 `site===null`；清石队穿自家未完工 footprint 时仍走原 `siteApproach` 与 R3 特例，避免错误使用公共分量/工位剪枝。
6. **并行代理与基准噪声。** 其他 worktree 的 R1/R2/R6 代理可能同时使用 CPU；`flock` 只串行本仓库基准锁，不能消除整机负载。default/500 的小幅差异已用串行复跑和相同 digest 交叉确认。
7. **既有 quick 失败。** V1 材料夹具、access selftest 和 lesson30 的失败在 R4 起点已存在；未在本分支修改这些无关契约。
