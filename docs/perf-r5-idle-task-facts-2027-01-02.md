# R5：空闲居民反复派工的共享公共无任务事实

- 分支：`exp/perf-r5-2027-01-02`
- 起点：`origin/main` = `b84e7e24f3d8dd1932d3973c7fcebcf00b71cf76`（R1–R4 已合入）
- 工作树：`/home/user/frosthold/_worktrees/perf-r3`
- 日期：2027-01-02

## 1. 结论

R5 只把**当前 dispatch tick 内对所有居民相同、且跳过不会改变居民状态或跨 tick 调度时机的公共空扫描**收敛为共享事实；没有延长重试间隔、降低派工频率、修改任务优先级、抢占顺序、秋收召回或 recruit 语义。

500 人 / 64² / default / 30s 的实测变化：

- 总耗时 `8569.5ms → 8244.0ms`（-3.8%）。
- 末秒 `399.9ms/20 ticks → 358.7ms/20 ticks`，平均 `19.995ms → 17.935ms/tick`。
- `saveDigest` 仍为 `229e0d18a65894b7`。
- `assignIdle attempts/failed/assigned` 仍为 `20852/20568/284`。
- `offerPickup` 调用 `41446 → 10503`；`hasRoom` 查询 `195982 → 9562`；建筑补料扫描 `offerBuildingInputSupply` `41472 → 26`。
- R5 统计：`checks=186595`、`skipped=155227`、`legacyCalls=0`；普通 haul 空仓容重试仍写了 `10463` 次 `pickupRetry`。

1000 人 / 128² / raised / 2s 的对照：

- 首 tick `14690.1ms → 13667.5ms`，总耗时 `16190.3ms → 15191.0ms`。
- `saveDigest` 仍为 `54d4e2ae632a705e`。
- `reachableApproach` 仍为 `5196`，`findPath` 仍为 `91`，派工成功/失败数不变。
- `offerPickup` `1123 → 148`，建筑补料 `1171 → 48`，磨坊/道路/采暖入口扫描归零。

**未达到 500 人末秒平均 ≤15ms 的目标**：最终仍约 `17.94ms/tick`，且末秒存在世界模拟噪声。剩余成本集中在 production 的个人候选过滤、距离/可达性/工位判断，以及少量普通 haul 路由与重试写入；R5 没有把“有候选但居民个人路径失败”的类别整体跳过，因为这些路径仍可能写 `retryAt`、`lastBlockReason`、`tried`、`pickupRetry`、`site.workers` 或触发预留。

## 2. 测量方法

所有基准均串行执行：

```bash
flock /tmp/frosthold-perf-bench.lock -c "node experiments/perf/idle-retry-probe.mjs \
  --pops=500 --seconds=30 --staff=default --size=64 \
  --out=experiments/fixtures/perf-r5-2027-01-02/<name>.json"
```

R5 给探针增加了两个只读测量字段，未改变既有字段语义：

- `stats.taskMs`：包装 `taskOffers[key]` 的同步墙钟耗时；只统计真正进入旧 offer 函数的调用。被 R5 公共事实提前跳过的类别不会进入该计时。
- `idleTaskFactsStats`：R5 开关、跳过类别、共享拾取板命中与 `pickupRetry` 写入计数。

测量文件：

- `before-500-64-default-30s.json` / `before-500.log`
- `profile-before-500.json` / `profile-before-500.log`：同一基线的任务级耗时剖析；该轮整机负载较高，总耗时 `8996.3ms`，只用于类别占比，不替代正式 before。
- `final-after-500-64-default-30s.json` / `final-after-500.log`
- `after-500-shared-facts-only.json`：加入拾取冷却/食物/urgent 选择器短路前的中间结果，保留用于区分两阶段改动。
- `before-1000-128-raised-2s.json`、`final-after-1000-128-raised-2s.json`
- `test-commands-final.log`、`test-plan-quick-final.log`

## 3. 改前失败原因分布

500 人 / 64² / default / 30s 正式基线：`assignIdle` 尝试 `20852` 次、失败 `20568` 次、成功 `284` 次。

任务调用与失败数（正式 before JSON）：

| 任务 | 调用 | 失败 | 成功 | 剖析轮 taskMs |
|---|---:|---:|---:|---:|
| construction | 20852 | 20851 | 1 | 79.50ms |
| mill | 20851 | 20851 | 0 | 99.41ms |
| refill | 20851 | 20838 | 13 | 352.40ms |
| urgent | 20838 | 20838 | 0 | 198.73ms |
| production | 20838 | 20621 | 217 | 1430.31ms |
| supply | 20621 | 20608 | 13 | 186.83ms |
| haul | 20608 | 20568 | 40 | 148.06ms |
| road | 20568 | 20568 | 0 | 38.75ms |
| heating | 20568 | 20568 | 0 | 45.38ms |

其他关键计数：

- `offerBuildingInputSupply=41472`，其中失败 `41446`。
- `offerPickup=41446`。
- `offerResidentialFuelSupply=20568`、`offerRoadJob=20568`、`offerMillSupply=20851`。
- `hasRoom=195982`、`storageRoom/storageLocalRoom=65760`、`storageCanStoreLot=6576`、`granaries=601`。
- `productionQueue=assignProduction=20838`；`productionQueueNonEmpty=217`。
- `reachableApproach=358`、`findPath=1137`。

这些数字说明：失败的不只是“没有任务”的类别。production 有 217 次队列非空且成功，另有大量居民在个人候选过滤、路径、工位或可达性阶段失败；因此 R5 不能把所有 production 失败全局跳过。R5 只处理可证明与居民无关的公共空板，以及旧函数入口处已经存在的个人冷却早退。

## 4. 共享事实与剪枝规则

所有共享板均位于现有 dispatch tick cache 中，通过 `memoDispatchRead` 构建；`markDispatchDirty` 清空整个 read cache。没有新增第二套派工系统，也没有改变 `productionCandidates` 的排序和 `assignProduction` 的控制流。

### 4.1 公共候选板

| 事实 | 共享内容 | 仍按居民处理的部分 |
|---|---|---|
| `buildingInputSupplyCandidates(targets, urgent)` | 建筑完工/启用/输入缓存类型、`buildingWantsInputSupply`、库存+在途、批次容量、订单量、全局可承接量；保留原 memo key 与 urgent 区分 | `tried`、距离排序、`offerBuildingInputLot`、路径与实际预留 |
| `residentialFuelCandidates(homes)` | 季节、住宅/入住/热负荷、目标柴量、本地库存+在途、批次容量、全局输入容量 | `tried`、fill/距离排序、`buildingApproach`、实际取柴 |
| `millSupplyGlobalReady()` | `flourBufferTarget()>0 && millableGrain()>0 && flourCommitted()<flourBufferTarget()` | `workingMills`、磨坊本地缓冲、粮源批次、路径和预留仍逐居民执行 |
| `pickupEligibleLots(lots, urgent, foodOnly)` | 食物类型、已认领、urgent 延迟、`hasRoom` 等共享过滤；保持原扫描顺序 | 同一 dispatch tick 内前序居民的新认领、本居民 `tried`、`pickupRoute`、`reserveLot` |
| `constructionPublicEmpty(board)` | 无可开挖树/岩、无可 clear/construct 的未完工站点，且没有可承运工地 | 有任一对象时不跳过；站点工人状态、资源策略、仓库来源和 `offerSiteSupply` 副作用全部保留 |
| `idleProductionRegionEmpty(region)` | 复用 R4 `productionCandidates(region).length===0` | 非空时仍进入原 `assignProduction`，保留 rank/距离/插入顺序和 R4 快速路径 |

`constructionPublicEmpty` 有两个被测试和仓库实验纠正的边界：

1. 可开挖树的原条件是 `q.trees || q.t.type==='rock'`，不是把树判成岩石。
2. 承运判断不能额外要求 `resources.wood>0`，也不能因为站点已有工人就跳过：仓库实验补丁会把仓库木材纳入 `woodPolicy.deliverable`，且已有施工工人的站点仍可能需要承运。最终对所有 `board.sites` 调用 `needsCarrier(site,index)`，与主施工循环的 `site.workers.length` 跳过条件分开。

### 4.2 `chooseIdleTask` 的类别短路

R5 开启时，`chooseIdleTask` 在原 `taskOffers[key]` 调用前检查：

- `construction`：`constructionPublicEmpty(board)`。
- `production` / `grain` / `field`：对应公共生产区域为空。`field` 队列使用 `fieldGroup(v.farmPost)`；秋季自动农职特例仍使用原 `board.fields`。
- `refill` / `supply`：对应 urgent/非 urgent 建筑补料板为空。
- `mill`：全局磨坊条件不满足，或 `workingMills(board.mills)` 为空。
- `heating`：住宅柴垛候选板为空。
- `road`：`roadJobs.length===0`。
- `food`：处于 `pickupRetry` 冷却期，或 foodOnly 共享拾取板为空。当前 `workerTasks`/`farmerTasks` 不含 `food`，该事实用于直接 foodOnly 调用和保留的 relief 入口，因此基准 `byKey` 中不出现 `food`。
- `urgent`：处于 `pickupRetry` 冷却期，或 urgent 共享拾取板为空。
- `haul`：没有地面批次，或处于 `pickupRetry` 冷却期。

`haul` 有一个刻意保留的例外：**即使共享 eligible 板为空，只要不在 `pickupRetry` 冷却期，也不能在选择器层直接跳过**。旧实现会在扫描结束后写：

```js
if (!urgent && !foodOnly) v.pickupRetry = gameTime + 1;
```

R5 仍调用原 `offerPickupScan`，由它写回完全相同的 `pickupRetry`，并额外统计 `pickupEmptyRetry`。只有旧函数第一行的早退条件 `gameTime < v.pickupRetry` 可以安全短路；该路径在写 `pickupRetry`、`tried` 或路由之前返回，R5 不改变这个时间戳。

### 4.3 副作用等价性

以下状态没有被“公共空”判断提前改写：

- 普通 haul 无候选时的 `v.pickupRetry=gameTime+1`。
- `assignProduction` 仅在 `jobs.length && !recall` 时设置 `v.retryAt` / `v.lastBlockReason`；jobs 为空时原实现不写。
- 实际尝试前的 `tried.add(job)` / `tried.add(lot)`。
- construction 中临时加入/过滤 `site.workers`，以及 `offerSiteSupply` 可能写入的 retry/block reason。
- `recruit` 对 `v.post` 的修改。
- fixedPosts、autoFarm、秋季 field 优先和 farmPost 身份保留。
- `assignIdle` 成功后的 `lastClaim`、`retryAt=0`、`lastBlockReason=''`，以及失败后的 `.5s` 施工重试。

共享拾取板在构建时排除了 `l.worker`，但逐居民循环仍动态检查 `l.worker`，避免同一 dispatch tick 内前一个居民已经 `reserveLot` 后，后一个居民继续路由。`hasRoom` 过滤掉的批次不会进入 `tried`；这些批次对当前居民本来也无法路由，且 `tried` 是单次 `chooseIdleTask` 的局部集合，不持久化。新增测试通过同种子双世界逐字段比较村民快照、世界快照和选择器返回值覆盖这一点。

### 4.4 失效与生命周期

- 所有共享事实都在 dispatch tick cache 内；`withTickDispatchCache` 为每个 dispatch tick 创建缓存。
- `dropGoods`、`reserveLot`、`releaseVillager`、`buildingComplete`、地面批次读档替换/绑定/恢复等路径继续调用 `markDispatchDirty`，清空缓存。
- 新货物落地、批次被认领或放回、岗位释放、建筑完工、补料需求/在途变化、道路任务变化、读档或快照恢复后，下一 tick 或同 tick 后续操作会重新构建事实。
- 季节变化发生在世界推进阶段；缓存不跨 tick 存活。同 tick 内若有批次/建筑状态变化，仍由既有 `markDispatchDirty` 负责失效。
- R5 开关为 `p2.idleTaskFacts.setDisabled(true)`；关闭时 `chooseIdleTask` 增加 `legacyCalls` 计数并完全走旧 `taskOffers`，旧 `offerPickupScan` 循环也保留原实现。

## 5. 测试与对拍

新增 `tests/idle-task-availability.mjs`，最终 **15/15 checks**，覆盖：

- 无建筑/货物/道路/非采暖季的公共空。
- 磨坊全局条件、工作磨坊为空。
- refill/supply 公共补料板为空。
- 无仓容食物批次仍写普通 haul `pickupRetry`；urgent/foodOnly 不写。
- 已认领批次、urgent 延迟、foodOnly 过滤。
- 选择器层 food/urgent 空板跳过，而普通 haul 保留 retry。
- `pickupRetry` 冷却期内所有拾取入口早退。
- 可搬运批次真实认领。
- dispatch tick 缓存与 `markDispatchDirty` 即时失效。
- 新货物落地后数 tick 响应序列与旧实现一致。
- 道路任务出现后事实翻转。
- fixedPosts 失效岗位、autoFarm 无田/无可收岗位。
- R5 统计与关闭开关。

最终关键命令：

```bash
node build.mjs
node tests/idle-task-availability.mjs       # 15/15
node tests/job-candidate-prune.mjs         # 12/12
node tests/storage-facts-shared.mjs        # 11/11
node tests/reserved-food-aggregate.mjs     # 6/6
node tests/dispatch-cache-parity.mjs
node tests/reachability-connectivity.mjs   # 6/6
node tests/production-facts.mjs            # 7/7
node tests/path-priority.mjs
node tests/building-access.mjs
node tests/warehouse-prototype.mjs
node tests/core.mjs                        # 523/523
```

`node tools/test-plan.mjs quick` 退出码为 1；失败项与 R4 验收时记录的既有问题一致：

- `tests/housing-info.mjs` / stone-road 相关：启动已删除的 V1 `legacyMaterialFixture`。
- `experiments/access-point-selftest.mjs`：`B with open front` 自测失败；正式 `tests/building-access.mjs` 通过。
- `tests/core.mjs --lesson30`：expected 0 failures、实际 7；普通 `core.mjs` 523/523。
- quick runner 把 `tests/balance-contracts.mjs` 标为 FAIL，但直接运行 `node tests/balance-contracts.mjs` 退出码 0、`BALANCE-CONTRACTS 10/10`。该 runner 状态判定差异未在 R5 中修改，也不是本次源码改动造成。

## 6. 基准结果

### 6.1 500 人 / 64² / default / 30s

| 指标 | before `b84e7e2` | R5 final | 变化 |
|---|---:|---:|---:|
| firstTickMs | 783.9 | 781.6 | -2.3（噪声） |
| totalMs | 8569.5 | 8244.0 | -325.5（-3.8%） |
| perTickMs | 14.282 | 13.740 | -0.542 |
| p95TickMs | 25.132 | 23.164 | -1.968 |
| 末秒 ms / ticks | 399.9 / 20 | 358.7 / 20 | -41.2 |
| 末秒平均 ms/tick | 19.995 | 17.935 | -2.060 |
| saveDigest | `229e0d18a65894b7` | `229e0d18a65894b7` | 一致 |
| assignIdle attempts/failed/assigned | 20852 / 20568 / 284 | 20852 / 20568 / 284 | 一致 |
| productionQueue / assignProduction | 20838 / 20838 | 20838 / 20838 | 一致 |
| production fail / nonEmpty | 20621 / 217 | 20621 / 217 | 一致 |
| offerPickup | 41446 | 10503 | -74.7% |
| offerBuildingInputSupply | 41472 | 26 | -99.94% |
| offerResidentialFuelSupply / RoadJob / MillSupply | 20568 / 20568 / 20851 | 0 / 0 / 0 | 公共空跳过 |
| hasRoom | 195982 | 9562 | -95.1% |
| reachableApproach / findPath | 358 / 1137 | 358 / 1137 | 一致 |

R5 final 统计：

```json
{
  "checks": 186595,
  "skipped": 155227,
  "legacyCalls": 0,
  "pickupEmptyScans": 10463,
  "pickupEmptyRetry": 10463,
  "byKey": {
    "construction": 20851,
    "mill": 20851,
    "refill": 20838,
    "urgent": 20838,
    "supply": 20608,
    "road": 20568,
    "heating": 20568,
    "haul": 10105
  }
}
```

真正进入 offer 包装的任务墙钟（final，仅这些调用）：

- production `999.30ms`
- refill `101.09ms`
- supply `83.10ms`
- haul `76.64ms`
- construction `6.74ms`

### 6.2 1000 人 / 128² / raised / 2s

| 指标 | before `b84e7e2` | R5 final | 变化 |
|---|---:|---:|---:|
| firstTickMs | 14690.1 | 13667.5 | -1022.6（-7.0%） |
| totalMs | 16190.3 | 15191.0 | -999.3（-6.2%） |
| perTickMs | 404.757 | 379.776 | -24.981 |
| p95TickMs | 72.455 | 75.737 | +3.282（整机噪声） |
| 末秒 ms / ticks | 671.4 / 20 | 705.8 / 20 | +34.4（噪声） |
| saveDigest | `54d4e2ae632a705e` | `54d4e2ae632a705e` | 一致 |
| attempts/failed/assigned | 1000 / 148 / 852 | 1000 / 148 / 852 | 一致 |
| production calls/fail/ok | 975 / 172 / 803 | 975 / 172 / 803 | 一致 |
| offerPickup | 1123 | 148 | -86.8% |
| offerBuildingInputSupply | 1171 | 48 | -95.9% |
| reachableApproach / findPath | 5196 / 91 | 5196 / 91 | 一致 |

R5 final 统计：

```json
{
  "checks": 5564,
  "skipped": 4392,
  "legacyCalls": 0,
  "pickupEmptyScans": 148,
  "pickupEmptyRetry": 148,
  "byKey": {
    "construction": 999,
    "mill": 999,
    "refill": 975,
    "urgent": 975,
    "supply": 148,
    "road": 148,
    "heating": 148
  }
}
```

final 任务包装墙钟中 production 为 `12474.21ms`，refill/supply 分别约 `430.10ms`、`428.84ms`。这说明首 tick 的主要成本仍是生产岗位的个人过滤与路径/工位尝试，而不是已被共享事实消除的空磨坊、道路、采暖、补料扫描。

## 7. 改动文件

- `src/12c-building-buffers.js`
  - 新增 `p2.idleTaskFacts` 开关/统计。
  - 抽出 `buildingInputSupplyCandidates`、`residentialFuelCandidates`。
- `src/42-harvest.js`
  - 抽出 `pickupEligibleLotsScan` / `pickupEligibleLots`。
  - R5 开启时使用共享拾取板，同时保留同 tick 动态 `l.worker`、居民 `tried`、路由、预留和普通 haul retry 写入。
- `src/45-villager-ai.js`
  - 新增 `idleProductionRegionEmpty`、`constructionPublicEmpty`、`idleTaskPublicEmpty`。
  - `chooseIdleTask` 按原队列顺序做公共空/冷却短路；`assignProduction` 控制流与副作用未改。
- `src/49-economy.js`
  - 新增 `millSupplyGlobalReady`，`offerMillSupply` 复用该全局条件。
- `experiments/game-api.mjs`
  - 暴露 R5 测试/诊断函数。
- `experiments/perf/idle-retry-probe.mjs`
  - 新增 `taskMs` 与 `idleTaskFactsStats` 输出，未改既有字段语义。
- `tests/idle-task-availability.mjs`
  - 新增 15 个对拍/缓存/失效/副作用测试。
- `experiments/fixtures/perf-r5-2027-01-02/`
  - before/after 基准、剖析、测试日志。

## 8. 未解决风险与下一步

1. **500 人末秒仍未到 ≤15ms**：最终约 `17.94ms/tick`，且末秒受整机负载和随机调度影响。R5 已消除公共空扫描和拾取冷却期的重复入口，但 production 个人候选、路径、工位/可达性仍占主要成本。
2. **不能用扩大全局跳过覆盖“有候选但路径失败”的类别**：construction、supply、production、haul 的个人失败可能写 retry、block reason、tried、site.workers 或触发预留/中断；本分支只跳过可证明无副作用的入口。
3. **拾取共享板的 `tried` 差异是局部集合差异**：无仓容批次不会被路由，但同 tick 后续 haul 仍需经过自己的 `tried`；现有端到端双世界对拍覆盖最终状态，但若未来有新任务复用同一 lot 且允许绕过 `hasRoom`，需要重新审查该前提。
4. **基准为单轮串行结果**：R6 代理共用 `flock`，但机器其他负载仍会影响末秒和 p95；摘要逐位一致与调用计数不变提供了语义证据，性能幅度应视为量级而非精确回归。
5. 未在 R5 跑 1000 人 default/completeAll=1；该摘要不能由本次 raised 场景外推。
