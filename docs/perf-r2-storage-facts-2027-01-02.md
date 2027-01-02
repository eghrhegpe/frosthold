# R2：共享仓储容量事实与可搬运货物候选

- 分支：`exp/perf-r2-2027-01-02`
- 起点：`93b74ac`（R1 `87ce0a6`/`7bb4c5a`、R3 `c0c1916`、R6 夹具 `93b74ac` 之后）
- 实现提交：`05c5191`（实现 + 测试 + 测试钩子）
- 文档/夹具提交：见最终分支历史
- 范围：仓储容量查询、按批次容量判断、磨坊原粮/面粉输入占用、可搬运货物排序与 backlog。未改经济公式、岗位优先级、世界生成、探针既有统计字段。

## 1. 问题与重复因子

R1 已把 `reservedFood` 从每次调用扫描 `groundLots` 改为同一 dirty 代内的聚合，但仓储查询链仍有大量重复：

```text
offerPickup 候选循环
└─ hasRoom(lot)
   └─ storageCanStoreLot(lot)
      ├─ granaries()                         // 每仓都重新 filter buildings
      └─ storageLotEligibility(lot)(store)
         └─ storageRoom(store, lot)
            ├─ storageLocalRoom(store, lot)
            │  ├─ storedFood(store)
            │  ├─ storedFlour(store)
            │  └─ reservedFood(store, lot)   // R1 聚合命中，但仍有 wrapper/Map/参数判断
            └─ storageGlobalRoomForLot(lot)
               ├─ foodCap()                  // granaries + capacity reduce
               ├─ storageGlobalUsed(lot)
               │  ├─ buildingInputTotal('flour')
               │  ├─ millGrainTotal()
               │  └─ reservedFood(undefined, lot)
               └─ rawGrain millOutputHeadroom
```

设一次查询中有 `L` 个待判定地面批次、`G` 个完工粮仓/谷仓、`P` 个居民：

- 旧实现最坏约为 `L × G` 次 `storageRoom`，每次又重复计算全局占用、面粉输入、磨坊原粮、`foodCap` 和预留口径。
- `granaries()`、`storedFood()`、`storedFlour()` 在旧实现里各自 filter/reduce；`storageCanStoreLot` 对同一批次的重复调用没有按批次身份记忆。
- 居民级 `offerPickup` 循环还会重复排序、重复计算 backlog。排序本身是稳定排序，但每个居民、每个候选轮次都复制并排序一次 `groundLots`。

500 人/64²/30s/default 起点实测中，仓储查询入口仍达到：

| 函数 | 起点调用次数 |
|---|---:|
| `storageRoom` | 1,958,950 |
| `storageLocalRoom` | 1,958,950 |
| `storageGlobalRoomForLot` | 195,895 |
| `storageCanStoreLot` | 195,895 |
| `hasRoom` | 195,982 |
| `granaries` | 784,496 |
| `reservedFood`（探针 wrapper 计数） | 2,154,845 |

R1 后 `reservedFood` 的全量扫描已经被 `reservedFoodAggregate` 收敛；上述 2,154,845 是函数入口计数，不等于 215 万次 `groundLots` reduce。R2 进一步消除这些入口的重复事实计算。

## 2. 共享事实结构

### 2.1 `storageFacts()`

新增 `storageFacts:v1`，在同一个 dispatch dirty 代内只构建一次：

```js
{
  granaries,
  capacityTotal,
  foodStockTotal,
  flourStockTotal,
  depotFood,
  depotFlour,
  depotReserved,
  depotBase,
  undefinedBase,
  byStore,              // Map<建筑对象, {capacity, food, flour, reserved, base, active}>
  flourInput,
  millGrain,
  globalReserved,
  globalUsed,
}
```

`buildStorageFacts()` 按 `granariesScan()` 的原顺序遍历完工粮仓/谷仓，每个建筑的容量、库存、预留和本地基数一次算完；中央堆场与全局占用也在同一遍中累计。

关键口径：

- 建筑 `store`：使用该建筑自己的 `foodStock`、`flourStock`、容量和 `reservedFood(store)`。
- `store === null`：中央堆场。物理库存仍用“全局资源库存减去各仓库存”，但预留只匹配 `l.store === null`。
- `store === undefined`：旧实现的中央物理库存口径同样是“全局资源库存减去各仓库存”，但预留匹配全部 `l.store`，因此单独保存 `undefinedBase`，不能复用 `null` 的 `depotBase`。
- `globalUsed` 保留原累加顺序：

```js
resources.food +
(resources.flour || 0) +
buildingInputTotal('flour') +
millGrainTotal() +
globalReserved
```

`storageLocalRoom(store, except)` 的返回为：

```text
对应 base + except 自身当前贡献
```

其中只有当 `except` 满足 R1 的计入条件（`l.worker && !l.mill && l.foodKind`）且归属当前 `store` 时，才把 `except.reserved` 加回。

`storageGlobalUsed(except)` 与本地相反：全局占用需要减去当前批次自身预留：

```text
facts.globalUsed - exceptOwnReserved(except, undefined)
```

`storageGlobalRoomForLot(lot)` 仍保留原粮批次的 `millOutputHeadroom`：

```text
capacityTotal - storageGlobalUsed(lot) - (lot.kind === 'rawGrain' ? headroom : 0)
```

`storageRoom` 保留两个旧语义：

1. `store.active === false` 直接返回 `0`；
2. 外部传入 `globalRoomForQuery` 时仍调用该 callback，不把外部闭包结果永久缓存。

若查询引用了已拆除、未完工或不在当前 `granaries()` 中的建筑，`storageFacts.byStore` 找不到该对象时回退 `storageLocalRoomScan`，避免把失效建筑误当成中央堆场。

### 2.2 库存、粮仓和磨坊事实

以下入口也接入同一 dirty 代：

- `granaries()`：返回 `storageFacts().granaries`；
- `foodCap()`：返回 `capacityTotal`；
- `storedFood(store)` / `storedFlour(store)`：建筑命中事实表时直接取 `food/flour`，中央口径取 `depotFood/depotFlour`；
- `millGrainTotal()`：`millGrainTotal:v1`；
- `storageCanStoreLot(lot)`：按地面批次对象的 `dispatchArrayId(lot)` 记忆；
- `hasRoom(l)`：同样按批次身份记忆。

`storageCanStoreLotScan` 与 `hasRoomScan` 保留为 oracle。`hasRoom` 的短路顺序、`l.mill` 删除副作用和删除前的 `markDispatchDirty('hasRoom.clearMill')` 没有改变。

### 2.3 可搬运候选板

`offerPickup` 保持为薄包装，实际顺序仍在 `offerPickupScan`：

- 共享稳定排序结果 `pickupQueue(lots)`，key 为地面批次数组身份；
- 共享 `foodLotBacklog()`；
- 共享按批次缓存的 `storageCanStoreLot` / `hasRoom`；
- 居民级状态不共享：`tried`、`pickupRetry`、`urgent` 延迟、`foodOnly`、`pickupRoute`、`reserveLot` 结果均仍按原居民循环执行。

没有把 `tried.add(l)` 提前到共享候选板构建阶段，也没有把 `hasRoom(l)` 提前到每个居民的 `tried.add` 之前。原因是旧实现中 `tried.add` 与 `hasRoom` 的相对顺序、`hasRoom` 删除 `l.mill` 的副作用以及失败重试状态都属于可观察行为；共享只复用纯结果和排序，不改变居民尝试序列。

### 2.4 认领时的最终复验

候选缓存只用于筛选，不能替代认领时的容量检查。

`reserveLot(v, l, path)` 在 `sendVillager` 成功后、设置 `v.lot/l.worker` 前调用 `reserveFoodStore(l, destination.store ?? null)`。`reserveFoodStore` 重新执行：

```js
l.store = store;
l.reserved = Math.min(l.amount, storageRoom(store, l));
markDispatchDirty('reserveFoodStore');
```

因此同一 tick 内前一个居民刚预留的容量会通过 dirty 代失效并进入下一次 `storageRoom` 计算。测试覆盖：

- 两个居民争抢最后 10 单位本地容量，分别预留 8 和 2，第三批为 0；
- 全局面粉输入占用导致全局容量不足时的争抢；
- 多仓独立容量，避免 A 仓预留污染 B 仓。

## 3. 缓存关闭与 oracle

缓存作用域由现有 `withTickDispatchCache` 提供。以下情况全部回退原扫描实现：

- `p2.dispatchCache.setDisabled(true)`；
- 当前没有活动 tick dispatch cache 作用域；
- 测试直接调用 `*Scan` 函数。

保留的旧实现包括：

- `storageLocalRoomScan`
- `storageGlobalUsedScan`
- `storageGlobalRoomForLotScan`
- `storageRoomScan`
- `storageCanStoreLotScan`
- `hasRoomScan`
- `millGrainTotalScan`
- `granariesScan`
- `storedFoodScan`
- `storedFlourScan`
- `foodCapScan`
- `pickupQueueScan`
- `foodLotBacklogScan`
- `offerPickupScan`

R2 没有建立跨 tick 永久索引；所有事实都随 `markDispatchDirty` 清空。

## 4. 写入点审计

审计覆盖 `l.reserved/l.worker/l.store/l.mill/l.foodKind/l.amount/l.carry`、`resources.food/flour`、`foodStock/flourStock`、建筑增删/完工/暂停、地面批次增删、读档与拆除。

| 写入点 | 失效处理 |
|---|---|
| `reserveFoodStore` 改 `l.store/l.reserved` | 赋值后 `markDispatchDirty('reserveFoodStore')` |
| `reserveLot` 改 `l.worker` | 入口和 worker 赋值后均标记 |
| `leaveLot` 删 `worker/store/reserved` | R2 补 `markDispatchDirty('leaveLot')` |
| `collectLot` 改 `v.carry` | R2 补 `markDispatchDirty('collectLot.carry')`；`foodLotBacklog` 的“已抱起”判断依赖它 |
| `finishLot` 移除批次、改库存/预留 | 入口已有标记，`p2.food.add/consume`、`p2.flour.add/consume` 也会标记 |
| `dropGoods` push 批次、释放居民 | 入口 `dropGoods`，`releaseVillager/leaveLot` 再标记 |
| `offerMillSupply` / `offerBuildingInput` 创建并 push 批次、扣资源、预留 | `reserveLot`、资源 consume、push 前标记；取消时 splice 前也标记 |
| `foodDeliveryApproach` 清 `l.dest/l.mill` | 删除前已有 `foodDeliveryApproach.clearMill` 等标记 |
| `hasRoom` 清 `l.mill` | 删除前 `markDispatchDirty('hasRoom.clearMill')` |
| 粮食加工迁移改 `l.foodKind` | 迁移后 `markDispatchDirty('foodKind.migrated')` |
| `p2.food.add/consume/consumeKind`、`p2.flour.add/consume` | 库存与资源写入前后的既有 dirty 标记 |
| 建筑完工、拆除、暂停/恢复 | 完工和拆除已有标记；R2 在建筑真正从 `buildings` 过滤后补 `demolishBuilding.removed`，并在 `gameApi.setActive` 改 `b.active` 后补 `gameApi.setActive` |
| 读档/快照恢复 | 批次数组、字段和建筑恢复完成后统一 `markDispatchDirty('loadGroundLots')` / `loadSnapshot` 等 |
| 拆除核心建筑删除关联批次 store/reserved | 拆除入口、批次移除和建筑移除均有标记 |

`l.amount` 的主要变化发生在 `p2.food.add/consume`、`finishLot`、磨坊供应取消和交付结算路径；这些路径均有资源写入或批次移除标记。`clearDropFootprint` 只改批次坐标，不改变容量、库存、预留、排序键或候选资格，因此不需要清仓储事实。

## 5. 测试

新增 `tests/storage-facts-shared.mjs`，10 个 check：

1. 固定枚举：`undefined/null/建筑/未知 store`、自身/他人预留、未认领、磨坊批次、非食物、`rawGrain` slack、停用仓。
2. 300 组随机状态：缓存开启时对拍 local/globalUsed/globalRoom/storageRoom/外部 global callback/canStore，且事实表每代只构建一次。
3. 120 组随机状态：关闭缓存后全部走 scan。
4. 库存、暂停、完工/未完工、面粉输入、预留、`v.carry` 变化的 dirty 失效。
5. `hasRoom` 短路、工具分支、`delete l.mill` 副作用和失效标记。
6. `offerPickup` 新旧顺序、`tried`、`pickupRetry`、`foodOnly`、urgent 延迟、成功返回。
7. 同 tick 多居民共享候选队列，但各自 `tried/retry/route`。
8. 最后仓容争抢：不超卖、不双预留。
9. 全局面粉输入占用争抢。
10. 多仓独立容量。

运行结果：

```text
node build.mjs
# 87 modules，frosthold-threejs.html 约 1,100,185 bytes

node tests/storage-facts-shared.mjs
# STORAGE-FACTS-SHARED OK: 10/10 checks

node tests/reserved-food-aggregate.mjs
# RESERVED-FOOD-AGGREGATE OK: 6/6 checks

node tests/dispatch-cache-parity.mjs
# DISPATCH-CACHE-PARITY OK

node tests/reachability-connectivity.mjs
# reachability connectivity: 6 tests passed

node tests/building-access.mjs
# BUILDING-ACCESS-CONTRACTS 8/8

node tests/production-facts.mjs
# PRODUCTION FACTS CONTRACTS 7/7 passed

node tests/core.mjs
# 523 PASS，exit 0
```

`node tools/test-plan.mjs quick` 退出码为 1。失败组为：

- `housing-info`：`legacyMaterialFixture` 已移除；
- `stone-road` / `stone-road-strategy-experiment`：同样的旧材料夹具错误；
- `challenge-contract` 的 `core.mjs --lesson30`：初始 `resources.stone` 断言失败；
- `building-access` 中的 `experiments/access-point-selftest.mjs`：`B with open front should end on a front tile, got 7,6`。

以上在干净 `93b74ac` 临时 worktree 中复现：housing/stone/lesson30 均失败，access selftest 同样失败，因此不是 R2 回归。`economy-quick` 在并行 quick 计划中被标记失败，但日志没有业务断言错误；单独连续运行 3 次 `node tests/balance-contracts.mjs` 均为 `BALANCE-CONTRACTS 10/10`。

## 6. 基准

所有命令均通过同一把串行锁：

```bash
flock /tmp/frosthold-perf-bench.lock -c "..."
```

改前在 R2 起点 `93b74ac` 实测；改后为 R2 最终代码。夹具位于 `experiments/fixtures/perf-r2-2027-01-02/`。

### 6.1 500 人 / 64² / 30s / default

命令：

```bash
node experiments/perf/idle-retry-probe.mjs \
  --pops=500 --seconds=30 --staff=default --size=64 \
  --out=experiments/fixtures/perf-r2-2027-01-02/before-500-30s.json

node experiments/perf/idle-retry-probe.mjs \
  --pops=500 --seconds=30 --staff=default --size=64 \
  --out=experiments/fixtures/perf-r2-2027-01-02/after-500-30s.json
```

| 指标 | 改前 | 改后 | 变化 |
|---|---:|---:|---:|
| `totalMs` | 14,216.9 | 8,358.6 | **-41.2%** |
| `perTickMs` | 23.695 | 13.931 | **-41.2%** |
| `p95TickMs` | 28.471 | 23.956 | -15.9% |
| 末秒耗时（第 30 秒） | 914.8 | 385.5 | **-57.9%** |
| 末态 `groundLots` | 100 | 100 | 相同 |
| `saveDigest` | `229e0d18a65894b7` | `229e0d18a65894b7` | 相同 |

查询入口计数：

| 函数 | 改前 | 改后 | 变化 |
|---|---:|---:|---:|
| `storageRoom` | 1,958,950 | 65,760 | -96.64% |
| `storageLocalRoom` | 1,958,950 | 65,760 | -96.64% |
| `storageGlobalRoomForLot` | 195,895 | 6,576 | -96.64% |
| `storageCanStoreLot` | 195,895 | 6,576 | -96.64% |
| `hasRoom`（外层调用） | 195,982 | 195,982 | 0% |
| `granaries` | 784,496 | 601 | -99.92% |
| `reservedFood`（外层 wrapper） | 2,154,845 | 0 | -100% |

`hasRoom` 外层调用次数没有下降，是因为每个居民仍按原顺序进入候选过滤；下降的是重复执行的 `hasRoomScan`、`storageCanStoreLotScan` 和后续仓储链。改后 `memoMissByKey` 中：

- `storageFacts:v1`：347 次构建；
- `reservedFoodAggregate:v1`：347 次构建；
- `millGrainTotal:v1`：347 次构建；
- `pickupQueue:*`：224 次构建；
- `storageCanStoreLot:*` 实际 miss 合计：5,494；
- `hasRoom:*` 实际 miss 合计：5,574；
- `memoHits=482,827`，`memoMisses=22,462`，`dirtyCalls=1,092`。

改前 `reservedFoodAggregate:v1` 已由 R1 构建 235 次。按探针每秒快照的平均地面批次 54.3 估算：

- 旧函数入口口径：2,154,845 × 54.3 ≈ **1.17 亿次批次元素检查**；但 R1 聚合缓存命中时不会真的逐批 reduce，因此这是“未命中 R1 缓存的朴素上界”。
- R1 实际聚合扫描约为 235 × 54.3 ≈ **1.28 万批次元素**。
- R2 实际共享事实/聚合构建约为 347 × 54.3 ≈ **1.88 万批次元素**。R2 构建次数略多，主要来自补全的暂停/拆除/抱起等失效点；单次构建后的仓储查询从数百万 wrapper 调用降为 O(1) 事实读取。

R1 时代文档记录的 500 人摘要为 `32efa71de2492756`。R2 分支已包含 R3 连通分量剪枝和 R6 验收夹具，本分支起点实测摘要为 `229e0d18a65894b7`；R2 改前/改后逐位相同。

### 6.2 100/300/1000 注入批次

命令：

```bash
for N in 100 300 1000; do
  flock /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/r6-scenario-runner.mjs --scenario=S8 --size=64 --pops=500 --seconds=30 --lots=$N --out=experiments/fixtures/perf-r2-2027-01-02/{before,after}-lots-$N.json"
done
```

实际执行时 before/after 分开跑，JSON 已落盘。

| 注入批次 | 阶段 | totalMs | avgTick | p95 | 末秒均值 | groundLots | saveDigest |
|---:|---|---:|---:|---:|---:|---:|---|
| 100 | before | 13,360.32 | 22.267 | 33.710 | 26.718 | 177 | `dd6b00921a07b26b` |
| 100 | after | 12,913.18 | 21.522 | 29.820 | 25.395 | 177 | `dd6b00921a07b26b` |
| 300 | before | 10,827.07 | 18.045 | 25.763 | 23.586 | 369 | `0b7c95edf7cbe937` |
| 300 | after | 10,504.90 | 17.508 | 24.394 | 23.894 | 369 | `0b7c95edf7cbe937` |
| 1000 | before | 11,692.27 | 19.487 | 25.059 | 13.524 | 1,072 | `e4fdc3f53516fed8` |
| 1000 | after | 11,670.33 | 19.451 | 25.843 | 13.322 | 1,072 | `e4fdc3f53516fed8` |

查询与认领/搬运计数（after；before 的 `storageRoom/local/global/can/has/offerPickup` 与 after 基本一致）：

| N | offerPickup | reserveLot | pickupRoute | finishLot | storageRoom | storageLocalRoom | globalRoom | canStore | hasRoom |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 226,752 | 257 | 171 | 80 | 1,922 | 1,933 | 653 | 371 | 347 |
| 300 | 2,892 | 454 | 329 | 85 | 4,674 | 4,687 | 1,632 | 956 | 702 |
| 1000 | 857 | 523 | 386 | 81 | 9,681 | 9,693 | 5,928 | 5,094 | 4,141 |

R6 结果中 `reservedFood` 外层 wrapper 在 R2 后为 0，因为 `storageFacts` 直接使用 `reservedFoodAggregate()`，不再逐仓调用外层 `reservedFood()`；旧版对应计数为 2,621 / 6,334 / 15,633。

认领真实性：

- 100 档：`claimedEver=100`、`claimantCount=100`，并有 171 次 `pickupRoute`、257 次 `reserveLot`、80 次 `finishLot`。
- 300 档：`claimedEver=300`、`claimantCount=300`，329 次 route、454 次 reserve、85 次 finish。
- 1000 档：`claimedEver=386`、`claimantCount=386`，386 次 route、523 次 reserve、81 次 finish；其余批次在 30 秒窗口内尚未完成路径/搬运。

需要注意：R6 S8 的 `lotStats.deliveredEver=0`、`pickedUpEver` 仅 0/6/6，说明该场景主要压力在批次生成、居民认领、路径与候选查询，而不是高吞吐入库交付。因此三档总耗时没有出现 500 人默认场景那样的显著下降：仓储查询绝对次数只有数千次，路径、移动、任务调度和世界生成占主导；100/300 档约有 3% 的改善，1000 档在机器噪声内。R6 runner 没有导出 dispatch memo miss 明细，所以这三档不强行报告事实表构建次数。

## 7. 风险与未覆盖点

1. **失效点审计仍是人工 + 测试覆盖**：已核对当前源码中的库存、批次、建筑、暂停、读档和搬运字段；若未来新增直接写 `foodStock/resources.food/l.worker/v.carry` 的路径，需要继续补 `markDispatchDirty`。
2. **缓存作用域外不跨 tick**：无 tick cache 或显式关闭时全部走原 scan；这是有意保留的安全回退。
3. **外部 globalRoom callback 不记忆**：`storageRoom(store, except, globalRoomForQuery)` 保留每次调用 callback 的旧语义，避免外部闭包持有可变状态时读到陈旧全局余量。
4. **候选板没有预过滤 `l.worker` 或预跑 `hasRoom`**：这是为了保持 `tried.add`、`hasRoom` 短路和 `delete l.mill` 副作用的原始时序；实际收益来自排序、backlog、按批次容量结果和共享事实。
5. **R6 大规模注入不是交付吞吐夹具**：1000 档 30 秒内大量批次仍在路径/等待，不能据此推断“1000 批已搬运完成”。
6. **基准噪声**：命令使用 flock 串行，但其他并行代理可能占用 CPU；R6 首 tick/世界生成耗时较大，因此 100/300/1000 的小幅差异应视为同量级，而不是严格回归或精确收益。
7. **未改并行 R4 文件**：R2 未修改 `src/45-villager-ai.js`、`src/10b-building-access.js`、`src/40-pathfinding.js` 的寻路/可达性逻辑；`offerPickup` 的居民级循环仍在原文件调用方，R2 只替换其内部共享计算。

## 8. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-r1
git fetch origin
git checkout -b exp/perf-r2-2027-01-02 origin/main
node build.mjs

node tests/storage-facts-shared.mjs
node tests/reserved-food-aggregate.mjs
node tests/dispatch-cache-parity.mjs
node tests/reachability-connectivity.mjs
node tests/building-access.mjs
node tests/production-facts.mjs
node tests/core.mjs

flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=30 --staff=default --size=64 --out=experiments/fixtures/perf-r2-2027-01-02/after-500-30s.json"

for N in 100 300 1000; do
  flock /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/r6-scenario-runner.mjs --scenario=S8 --size=64 --pops=500 --seconds=30 --lots=$N --out=experiments/fixtures/perf-r2-2027-01-02/after-lots-$N.json"
done
```
