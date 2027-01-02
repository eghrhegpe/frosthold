# P2-B：认领板局部失效与容量余量复核（2027-01-02）

## 问题与目标

P2 的 S8 审计显示 `pickupEligibleLots` 共享板在每个居民认领成功后都会被
`reserveLot` / `reserveFoodStore` 触发的 `markDispatchDirty` 整表清除，下一名
居民重新扫描 `groundLots` 并对每个食物批次调用 `hasRoom -> storageCanStoreLot`，
造成 `storageCanStoreLot` 扫描从约 0.8 万暴涨到约 35 万（S8 500 人夹具）。

本提交不改变仓储查询、预留扣减、认领交付算法，也不合并 tick 内失效时序，
只做两件事：

1. **白名单 dirty 保留认领板**：仅 `reserveLot`、`reserveLot.worker`、
   `reserveFoodStore`、`industrialWarehouse.bindDestination` 四个“单批次认领/预留”
   写点保留 `pickupEligible:*` 共享板；其余 dirty 来源仍整表清空。
2. **共享板增量移除 + 保守容量复核**：认领成功后从各共享板移除当前批次；
   食物预留落账后复核板上剩余食物批次是否仍能入库。满足保守余量条件则保留板，
   否则删除该板，下一查询走原完整扫描；因此最坏行为回退旧实现，不会陈旧。

## 代码改动

- `src/12c-building-buffers.js`
  - `markDispatchDirty(source)`：新增 `DISPATCH_PICKUP_BOARD_PRESERVE_SOURCES`
    白名单；命中时仅删除非 `pickupEligible:` 键，其余来源仍 `clear()`。
  - 新增 `_pickupBoardMeta` WeakMap（只记录板来源元数据，不改变返回值形状）。
- `src/42-harvest.js`
  - `pickupEligibleLots`：板构建时记录元数据；命中缓存仍由原 `memoDispatchRead` 处理。
  - `pickupBoardStillEligible(board)`：保守充分条件：
    - 板上每个食物批次的 `storageGlobalRoomForLot(l) >= lotDeliveryNeed(l)`；
    - 且至少一座未停用仓（含中央堆场）的 `storageLocalRoom(store,null)` >=
      板上最大单批需求。
    两条同时满足才认为整板未认领食物批次仍合格。
  - `pickupBoardsAfterCapacityChange()`：食物预留后逐板复核，不满足则删键重建。
  - `pickupBoardsRemoveLot(l)`：认领成功后新建过滤数组替换缓存值，保留元数据。
  - `reserveFoodStore` / `reserveLot`：`reserveLot` 食物分支先完成 `l.worker = v`
    再复核，因为 `reservedFoodAggregate` 只统计已认领批次；复核发生在
    `markDispatchDirty('reserveLot.worker')` 之后，避免读到旧代仓储事实。
  - 新增 `reserveLotFoodPending`，避免 `reserveLot` 内部 `reserveFoodStore` 用
    “尚未计入聚合”的中间态白做一次容量复核。
- `experiments/perf/p2-s8-dirty-audit.mjs`
  - 同步插桩锚点以匹配新 `markDispatchDirty` 与 `pickupEligibleLots`；
    保留来源不算整体 clear（`onClear` 仅在真正整表清空时触发）。

## 测试

新增 `tests/pickup-board-local-invalidation.mjs`（6 项，缓存开启 vs 缓存关闭旧扫描
oracle 逐步对拍）：

1. 认领争抢：连续 3 名居民认领食物，共享板只构建 1 次，状态与 oracle 一致。
2. 仓容余量不足：中央堆场 + 粮仓各只剩 1 格，前两次认领后板必须失效重建，
   第三名居民不能认领，`eligible` 为空。
3. 取消认领：`leaveLot` 清除 worker/store/reserved 且板失效，可重新认领。
4. 交付完成：`finishLot` 写入食物，旧板不残留。
5. 拆除与读档：`demolishBuildingCore` 与 `save/load` 后按新状态重建。
6. 退款/入库 dirty 负控：非白名单来源更新容量后必须丢弃旧板。

回归（`perf-b` 分支，基线 `754e808`）：

- `tests/pickup-board-local-invalidation.mjs`：6/6
- `tests/idle-task-availability.mjs`：15 checks
- `tests/dispatch-cache-parity.mjs`：OK
- `tests/storage-facts-shared.mjs`：11/11
- `tests/industrial-warehouse.mjs`：passed
- `tests/warehouse-reserved-index.mjs`：4/4
- `tests/warehouse-prototype.mjs`：passed
- `tests/reserved-food-aggregate.mjs`：6/6
- `tests/production-facts.mjs`：7/7
- `tests/building-access.mjs`：9/9
- `tests/core.mjs`：523/524（唯一失败仍是基线遗留 `T12.9 market 的通用小屋是显式注册`，与性能无关）

## S8 前后实测（同一台机器、同种子、flock 串行、基线 `754e808`）

命令：

```bash
node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=default --out=...
```

| 指标（S8：seed77 / 500 人 / 64² / 1000 注入批次 / 30s） | 基线 `754e808` | B 局部失效 | 变化 |
|---|---:|---:|---:|
| 存档摘要 `saveDigest` | `cbb41750b65639ad` | `cbb41750b65639ad` | 一致 |
| 总模拟耗时 | 26,611.82 ms | **18,949.88 ms** | **-28.8%** |
| 首 tick 耗时 | 13,244.09 ms | 7,650.90 ms | -42.2% |
| 平均 tick | 44.353 ms | 31.583 ms | -28.8% |
| p95 tick | 65.81 ms | 62.83 ms | -4.5% |
| `pickupEligible` 板重建扫描次数 | 926 | **96** | 约 9.6 倍减少 |
| `pickupEligible` 扫描耗时 | 8,153.79 ms | 556.16 ms | 约 14.7 倍减少 |
| `hasRoom` 调用 | 351,169 | 21,127 | 约 16.6 倍减少 |
| `storageCanStoreLot` 调用 | 353,296 | **23,254** | 约 15.2 倍减少 |
| `storageRoom` 调用 | 358,290 | 28,248 | 约 12.7 倍减少 |
| `memoMisses` | 726,240 | 64,628 | 约 11.2 倍减少 |
| `storageFacts` 重建次数（`memoMissByKey['storageFacts:v1']`） | 1,083 | 1,118 | +35（复核成本，仍远小于扫描收益） |

说明：审计里的 `activeClears` 在基线为 1,120、B 为 1,580，它统计的是“缓存非空时
收到的 dirty 次数”；B 白名单保留认领板后缓存更常保持非空，因此该计数不能当作
整表清空次数。真正的重建次数与扫描元素数看 `eligibleMissScans`、
`storageCanStoreLot`、`storageRoom` 与 `memoMisses`。

原始夹具：

- `experiments/fixtures/perf-b-2027-01-02/s8-baseline-754e808.json.gz`
- `experiments/fixtures/perf-b-2027-01-02/s8-b-local-board-754e808.json.gz`
- `experiments/fixtures/perf-b-2027-01-02/s8-summary.json`

## 风险与边界

- **白名单契约**：以后新增会改变 `groundLots` 认领/仓容的写点，默认走整表清空；
  若想加入白名单，必须确保它只做单批次认领/预留，并补齐对应的板移除/容量复核。
  不能把 `leaveLot`、`finishLot`、`food.add`、`food.consume`、拆除、读档等来源
  加入保留白名单。
- **容量复核是充分非必要条件**：余量不足时会多删板重建（回退旧性能但语义不变）；
  当前 S8 中 96 次重建里包含少量容量不足/板形状变化触发的重建。
- **独立发现（基线已有，未在本提交修复）**：直接调用 `p2.food.add` 时，它先
  `markDispatchDirty('food.add')` 再在函数内查询缓存仓容，最后更新品类账本；
  若调用方之间没有后续 dirty，当前 tick 的 `storageFacts` 可能仍缓存旧库存。
  基线 `754e808` 同样可复现该现象；正常 `finishLot` 路径末尾还有 `leaveLot` dirty
  清退。本提交的负控测试通过显式补一次落账后 dirty 验证共享板失效。后续若治理
  `p2.food.add` 时序，应单独做实验与对拍，不在本次性能提交中改变经济写入顺序。
