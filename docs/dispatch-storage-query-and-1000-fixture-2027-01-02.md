# 派工缓存失效、仓储查询计数与 1000 人 128² 夹具检查（2027-01-02）

按后续反馈，先不继续改派工算法，而是给探针和缓存加轻量统计，测清 30 秒漂移来源；同时修复 1000 人夹具并做首次有效测量。

## 1. 新增统计入口

- `src/12c-building-buffers.js`：`p2.dispatchCache.resetStats()` / `stats()` 返回可选统计（未 reset 时 `_dispatchCacheStats=null`，不增加计数开销）：
  - `dirtyBySource`：按调用来源记录 `markDispatchDirty` 次数；
  - `dirtyActiveCalls` / `clearsBySource`：仅在 tick 缓存活动且非空时真正清空缓存的次数和来源；
  - `memoHits` / `memoMisses` 及按 key 的命中/未命中数；
  - `tickCaches`。
- 给主要写入点补来源标签：`food.add/consume/consumeKind`、`flour.add/consume`、`finishLot`、`reserveLot`、`dropGoods`、`releaseVillager`、`offerBuildingInputLot`、`buildingConsumeInput`、`millGrind`、`trade`、`toolWear`、木料策略、建筑完工/升级等。
- `experiments/perf/idle-retry-probe.mjs`：
  - 新增 `--size=N`（默认 64；启动时同步替换 `WORLD_MAX_SIZE` 与 search 的 `size`），用于 128×128 夹具；
  - 探针只在测量期间计数：`storageCanStoreLot`、`storageRoom`、`storageLocalRoom`、`storageGlobalRoomForLot`、`reservedFood`、`granaries`、`hasRoom`、`offerPickup`、`assignIdle` 尝试/失败；
  - 输出 `cacheStats`、`perTickStats`（total/avg/max/p95）和 `perSecondQueries`（每秒地面批次数与查询数）。

## 2. 500 人 30 秒默认岗位：先证伪“全局失效是主因”

单次运行（当前环境；摘要与上一轮一致 `32efa71de2492756`，总耗时 15,922.8ms，平均 26.5ms/tick，p95 28.3ms，末秒 806ms/20 tick ≈ 40.3ms/tick；与上一轮 16.6s/末秒 889ms 的差异在单次测量波动内）：

缓存统计（600 ticks）：

| 指标 | 数值 |
| --- | ---: |
| `markDispatchDirty` 总调用 | 917（1.53/tick，max 77） |
| 其中 `food.consume` | 601（每 tick 1 次，tick 缓存外） |
| 真正清空活动 tick 缓存 `dirtyActiveCalls` | 204（0.34/tick） |
| 活动清空来源 | `reserveLot` 63、`dropGoods` 77、`offerBuildingInputLot` 26、`releaseVillager` 20、`finishLot` 17、`toolWear` 1 |
| 读缓存命中 / 未命中 | 1,510,812 / 23,464（未命中率 1.53%） |

判断：`markDispatchDirty()` 调用总数看似多，但 601 次 `food.consume` 发生在 tick 缓存外，不产生清空；活动期真正清空只有 204 次（约每 3 tick 一次），命中率 98.5%。各 key 的未命中数约 776（600 ticks + 约 176 次因清空重建），说明缓存生命周期本身是每 tick 重建，全局失效不是 30 秒漂移的主要矛盾；按资源拆分版本号的收益会远小于先处理仓储查询。

## 3. 真正的 30 秒漂移来源：仓储容量查询随地面批次重复膨胀

同一次 500 人 30 秒运行（365 idle、终态 87 groundLots、280 建筑、9 仓储建筑即 10 个入库候选含中央堆场）：

| 查询/计数（30 秒合计） | 次数 | 每 tick 平均 | 单 tick 峰值 |
| --- | ---: | ---: | ---: |
| `hasRoom` 货物候选检查 | 189,481 | 315.8 | 14,254 |
| `storageCanStoreLot` | 189,405 | 315.7 | 14,254 |
| `storageRoom` | 1,894,050 | 3,156.8 | 142,540 |
| `storageLocalRoom` | 1,894,050 | 3,156.8 | 142,540 |
| `reservedFood` | 2,083,455 | 3,472.4 | 156,794 |
| `granaries()` | 758,997 | 1,265.0 | 57,019 |
| `offerPickup` 调用 | 423,439 | 705.7 | 836 |
| `assignIdle` 尝试 / 失败 | 211,836 / 211,579 | 353.1 / 352.6 | 500 / 366 |

逐秒查询与地面批次数量直接相关：

| 游戏秒 | groundLots | 该秒 `hasRoom` | 该秒 `storageRoom` | 该秒 `reservedFood` | 该秒耗时 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 26 | 0 | 0 | 0 | 1153（含首 tick） |
| 5 | 26 | 0 | 0 | 0 | 287 |
| 8 | 31 | 1,072 | 10,720 | 11,792 | 342 |
| 10 | 36 | 2,148 | 21,460 | 23,606 | 498 |
| 15 | 54 | 6,489 | 64,800 | 71,280 | 502 |
| 20 | 65 | 8,548 | 85,440 | 93,984 | 558 |
| 25 | 75 | 11,255 | 112,530 | 123,783 | 712 |
| 30 | 87 | 16,261 | 162,550 | 178,805 | 806 |

原因：每个候选批次 `hasRoom(l)` -> `storageCanStoreLot(l)` 枚举 10 个入库目标；每个目标 `storageRoom` -> `storageLocalRoom` -> `reservedFood(store,l)` 又线性扫描全部地面批次（未认领的粮/面粉/肉预留）。单 tick 最坏是 365 idle 各自在 `offerPickup` 重试中触发候选循环，形成近似 `idle × 候选批次 × 仓位数 × 全部批次` 的重复扫描。窗口从第 8 秒开始大量取货批次出现，耗时从约 300ms/秒升至约 800ms/秒，对应查询量增长而非缓存命中率下降。

下一步建议（尚未实施）：先按公共事实/个人决策拆 `reservedFood` 与仓储余量查询，优先消除“同 tick、同 store、同 except-lot”的重复扫描和 `storageCanStoreLot` 内层重复；保持缓存关闭对拍通过后再优化。

## 4. 1000 人夹具修复与首测

现有 64×64 探针把住宅优先放入 3 步长 2×2 网格，1000 人需要 334 栋住宅，占满 64² 可用格位，岗位建筑全放不下；该夹具结果无效。

### 128×128 夹具结果（全部放置成功）

新增 `--size=128` 后（seed 77、552 建筑全部放置，无 `limited`）：

- 组成：334 住宅、67 采集、50 伐木、34 劈柴、25 矿、23 铁匠、1 水磨、1 面包房、10 粮仓、7 谷仓；默认岗位 318，`--staff=raised` 时每岗 8 槽。
- 默认岗位 1000 人、`--completeAll=1`、2 游戏秒：
  - 总 8,282.9ms，首 tick 6,187ms，第 2 秒 1,072.1ms（约 53.6ms/tick），p95 105.6ms；
  - 终态 pop 1000、idle 708、toWork 244、return 36、toPickup 12、groundLots 48；assigned 292、失败 28,320/28,612 尝试；摘要 `5186ef0aedebe234`。
- 全员就业（`--staff=raised`，沿用此前不加 `--completeAll=1` 的口径）1000 人、2 游戏秒：
  - 总 130,076.5ms，首 tick **128,680.5ms**，第 2 秒 665.2ms（约 33.3ms/tick），p95 67.0ms；
  - 终态 idle 148、working 803、return 26、toPickup 22、toBuild 1；assigned 852/1000 尝试；
  - 首 tick 异常来自 `reachableApproach` 调用 **39,166 次**（`findPath` 仅 91 次）：975 个居民各有非空 production job 列表，`assignProduction` 在约 803 个岗位候选间逐个做可达性检查；128×128 地图上单次 BFS 成本更高，乘出 128 秒。默认岗位因只有 318 个空岗位、244 个候选队列很快命中，首 tick 仅 6.2 秒。
  - 注意该 raised 运行未加 completeAll，首 tick 还包含建筑收尾；即使如此，39k 次可达查询是明确的新热点，也说明“`reachableApproach` 只占 5.8%”只适用于 500 人 64² 默认岗位，不能外推到 1000 人 128² 全员就业。

## 5. 结论与边界

- 30 秒漂移的主因有实测证据指向仓储容量查询（`hasRoom`/`storageCanStoreLot`/`storageRoom`/`reservedFood`）随批次增长，而非 `markDispatchDirty` 全局清空；先不动缓存拆分。
- 1000 人需要 128×128 地图才放得下当前住宅/岗位数量；64×64 只适合高密度/小规模压力，不应继续用旧 1000 人夹具数字。
- 1000 人默认岗位第 2 秒已 53.6ms/tick，超过 50ms 实时预算；全员就业首 tick 128 秒暴露 `reachableApproach` 候选数量 × 地图大小的缩放问题。均是单次测量，未做多轮统计。
- 缓存开关对拍测试仍通过（`DISPATCH-CACHE-PARITY OK`）；统计默认关闭，不改变无统计时的存档摘要（30 秒默认仍 `32efa71de2492756`）。
