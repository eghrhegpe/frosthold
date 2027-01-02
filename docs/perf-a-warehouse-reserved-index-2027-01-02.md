# A：工业堆场在途预留持久聚合索引（2027-01-02）

## 问题
`industrialWarehouseReservedTotal(b, except)` 在每次仓库容量/剩余空间查询时遍历整个 `groundLots`。W4 实测（当前 main `25bb3ec`，500 人/64²/1000 批/20 个真实仓库/20 秒）：
- `reservedCalls = 11,836`，`reservedMs = 148.36 ms`（复跑 144.92 ms）
- 包装探针按 `groundLots.length` 统计约 `11,865,016` 元素/轮，接近 `O(Q·L)`

## 实现（仅分支 `exp/perf-ab-storage-cache-2027-01-02`，未合入 main）
- `src/26-industrial-warehouse.js`：新增 `industrialReservedIndex` 持久聚合，按仓库对象维护 `{total, byKind, lots}`，另维护全仓 `warehouseByKind`。
  - 写入点增量维护：`industrialBindDestination`、`leaveLot`、`finishLot`（仓库失效/磨坊解除绑定分支）、`reserveFoodStore`；更新前先按旧字段扣减，更新后按新字段加入。
  - 批量改写/读档失效：`industrialWarehouseOnDemolish`、`demolishBuildingCore`、`loadOnce` 的 `loadGroundLots.replace`/`bindings`/补丁恢复、`restoreRuntimeSnapshot`；下次查询时懒重建。
  - `industrialWarehouseReservedTotal` / `industrialWarehouseReservedByKind` / `industrialWarehouseStats().reservedByKind` 改读索引；`reservedTotal` 仅在 `except` 确实属于该仓聚合 `lots` 时扣除，保持旧扫描 `l === except` 语义。缓存关闭（R5 off）时仍走同一索引，不依赖 tick memo。
  - `industrialWarehouses()` 保持直接过滤 `buildings`：该函数常位于写点之前（`industrialBindDestination` 成员判断），避免触发整份 `storageFacts` 构建后被 `markDispatchDirty` 立刻清空。
- `src/35-hud.js`：`buildStorageFacts()` 暴露 `industrialWarehouses` / `industrialByStore` / `industrialReservedByStore` / `industrialStoredByKind` / `industrialWarehouseByKind`；工业预留读持久索引，`buildReservedFoodAggregate()` 恢复原食物口径，不再在每次食物缓存重建时重扫工业批次。
- `src/42-harvest.js`、`src/60-persistence-loop.js`、`src/62-game-snapshot.js`、`src/30-bootstrap-input.js`：上述写点/读档/拆除/快照失效钩子。
- `experiments/game-api.mjs`：仅测试 API 暴露索引/leaveLot 辅助函数，便于新建对拍测试。
- 未修改经济平衡、生产配方、岗位优先级、派工顺序、仓储算法或存档格式。

## 测试
运行于 `/home/user/frosthold/_worktrees/perf-ab`（`node build.mjs` 通过）：
- 新增 `tests/warehouse-reserved-index.mjs` 4/4：固定枚举（共享仓/多仓/排除异常/非工业物资/磨坊/目标批次/零预留）、随机 500 轮逐位对拍（缓存开/关）、增量写入/失效后无残留、缓存关闭仍读索引且不写 tick 统计、`leaveLot` 扣减。
- `tests/industrial-warehouse.mjs` 7/7；`tests/warehouse-prototype.mjs` 通过（含 t=30/60/150/300 全存档 digest 对拍）；`tests/storage-facts-shared.mjs` 11/11；`tests/reserved-food-aggregate.mjs` 6/6；`tests/dispatch-cache-parity.mjs` 通过；`tests/idle-task-availability.mjs` 15 项通过；`tests/production-facts.mjs` 7/7；`tests/building-access.mjs` 9/9。
- W4 存档 digest：`25bb3ec` 为 `e1724c8d332c0916`；最新 `fb87348` 构建下 main 与 A 均为 `70b84c62775bd7f6`（终态仓库 stats 完全一致：storedTotal 84 / reserved 920 / room 196，reservedByKind 374/270/276）。
- S8 食物回归：digest `cbb41750b65639ad` 一致；dirty active clears 均为 1120；memo hits 1,554,189→1,568,546，misses 725,896→726,240（`storageFacts` 新增工业只读字段带来的小量差异）。
- W0 无仓回归：digest 均为 `7b0291a2bd3819b9`。
- 最新 `fb87348` 构建复跑：S8 main/A digest 均为 `cbb41750b65639ad`、dirty active clears 均为 1120；`tests/core.mjs` 523/524，唯一失败 `T12.9 market 的通用小屋是显式注册` 为最新 main 自身 `8b0f1e4` 移除 market generic 注册后遗留的旧断言，A 未修改 market/建筑模型。

## 基准（当前 origin/main `fb87348` vs A，单轮，flock 串行）
注意：归档的 P6b W 数据来自 `e991036` 旧世界（treeRecordCount 1555）；当前 origin/main `fb87348` 世界生成为 5153 棵树，因此 P6b W digest 不能直接当作当前基线，本表使用了当前 main 重跑并重新构建 HTML 的 W4 基线（在 `25bb3ec` 旧构建上 W4 digest 为 `e1724c8d332c0916`，升级到 `fb87348` 源码后为 `70b84c62775bd7f6`）。

| 指标（W4，fb87348 最新构建） | main 基线 | A 持久索引 |
|---|---:|---:|
| reservedCalls | 11,836 | 11,836 |
| reservedMs | 155.98 | 36.75 |
| roomCalls | 11,716 | 11,716 |
| roomMs | 253.36 | 139.36 |
| factBuilds | 560 | 560 |
| factBuildMs | 88.1 | 111.7 |
| saveDigest | 70b84c62775bd7f6 | 70b84c62775bd7f6 |
| 总墙钟 totalMs | 41,532 | 40,851 |

结论：在最新 `fb87348` 构建上，预留/剩余容量查询耗时稳定下降（reserved 约 -76%，room 约 -45%，合计约 -233 ms/轮），W4 总墙钟 41,532→40,851 ms（约 -0.7 s，仍在单轮噪声范围内，但方向一致），且终态仓库 stats 与 saveDigest 完全一致；S8 食物回归 digest 一致（需在最新构建复跑确认）。A 可进入 main，随后与 B/C 按依赖顺序继续验证。

## 证据
- `experiments/fixtures/perf-ab-2027-01-02/w4-baseline-fb87348.json` / `w4-A-fb87348.json`（最新 main）；`w4-baseline-fresh.json` / `w4-baseline-fresh-r2.json` / `w4-A-persistent.json`（25bb3ec 旧构建）
- `experiments/fixtures/perf-ab-2027-01-02/s8-baseline-summary.json` / `s8-A-summary.json`
- `experiments/fixtures/perf-ab-2027-01-02/w0-baseline.json` / `w0-A.json`
- 复跑命令：
  ```
  cd /home/user/frosthold/_worktrees/perf-ab
  node build.mjs
  node tests/warehouse-reserved-index.mjs
  flock -x /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/w-real-warehouse-probe.mjs --point=W4 --out=/tmp/w4.json'
  ```

## 未解决风险
- `industrialReservedIndex` 是持久状态：所有会修改工业批次 `store/reserved`、或批量替换 `groundLots` 的路径必须继续调用扣减/加入/失效；当前已审计并接入已知路径，`tests/industrial-warehouse.mjs`、`warehouse-prototype` 全存档 digest 与 W4 对拍通过，但后续新增写点需遵守同一契约。
- `reservedTotal` 采用“聚合总数 - except 预留”可能产生理论上的浮点 1 ULP 差异（当前 W4/S8 与现有测试 digest 未出现差异；测试使用二进制精确值验证）。
- 无缓存作用域的读取改为走索引（不再线性扫描）；若索引被遗漏失效，错误会直接暴露在结果而非退化，需依赖测试与负控。
- W4 单轮总墙钟约 -0.7 s，仍受运行波动影响；500–1000 人 W5 仅作专项验收，不再作为日常门槛，按交接文档分层规则执行。
