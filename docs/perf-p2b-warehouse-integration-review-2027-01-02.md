# P2b：工业堆场 V1 协调复查与仓储 N 扩展测量

- 日期：2027-01-02
- 工作树：`/home/user/frosthold/_worktrees/perf-p2b`
- 分支：`exp/perf-p2b-2027-01-02`
- 基线：`f34482f`（含工业堆场 V1 `bcc93ea`、`520cb5d` 与 P2 合并 `53bc8af`）
- 边界：**只诊断、只做实验插桩，不改 `src/`**；脚本与原始 JSON 均在 `experiments/`。
- 关联文档：`docs/perf-p2-s8-dirty-audit-2027-01-02.md`（P2/P3 主体结论与工业接入条件 §7）。

> 本轮把“工业堆场是否破坏统一仓储事实/失效契约”从 P2 的**事前约束**推进到了**已合入 V1 的代码复查 + 实测**。结论是：物资契约、写失效方向和测试覆盖基本合规，但 V1 仍有一套**未进入 `storageFacts()`/`granaries()` 的并行工业库存、预留、容量、来源选择与站台枚举**；它不是粮食算法的逐行复制，但在“统一仓储事实源、按 key/版本失效、无 O(L) 逐仓扫描”这三条上尚未满足 P2 协调要求。P2 已确认的 S8 异常根因在 `f34482f` 上原样复现；工业堆场在**工业批次**认领路径上确实随仓数线性放大预留扫描与首秒耗时，而食物批次不经过仓库查询。

---

## 1. 一句话结论

1. **S8 无仓库回归与 P2 一致**：`storageCanStoreLot=396,767`、`hasRoom=396,767`、`activeClear=1,345`，digest `79c448593552711e`。异常仍是 R5 高并发认领下 `reserveLot`/`reserveFoodStore` 全局 clear 后 `pickupEligibleLots`/`storageCanStoreLot`/`hasRoom` 全量重建，不是仓库数量或冬季门控。
2. **工业批次的仓数斜率真实存在**：空地同口径夹具中，每仓在认领路由时计算 `industrialWarehouseRoom`，其内部 `industrialWarehouseReservedTotal` 对全部 `groundLots` 线性扫描。N=0/5/10/20 的预留扫描迭代为 0 / 259.5 万 / 558.2 万 / **1,187.6 万**；`reservedTotal` 自身包含耗时约 0 / 1.65 / 3.61 / **7.63 秒**（30 模拟秒、500 人、1000 个 wood 批次）。
3. **食物 S8 不经过仓库容量/预留查询**：`industrialWarehouseSlots('grain'/'food')` 为假，N=20 时 `room/reservedTotal` 仍为 0；但加入障碍物后出现独立的寻路/重路由次数上升（`findPath/pickupRoute` 500→1500，且 N≥5 后不再随 N 增长），这是拓扑/路线问题，不是仓储事实扫描。
4. **合规判定：部分合规、需在仓储核心改动前协调**。V1 复用了 `markDispatchDirty`、`reachableApproach`、`buildingAccessBoundaryCells`、`freeStation`、`workSpots`、`depotGeometry`、`buildingApproach`，并在 `reserveLot`/`finishLot`/`stockpileApproach`/`foodDeliveryApproach` 内做**分支扩展**而非另写粮食主链；但它新增了并行的 `industrialWarehouseRoom/Stored/Reserved/Stats/Total` 账和 `industrialPickSource/DepotApproach/StopApproach` 来源/站台选择，且这些读函数**没有 tick memo、没有进入 `storageFacts`**。所有工业写都有 dirty，但 dirty 仍是整表 clear，不能消除这些无 memo 读函数的重复 O(L)。
5. **本轮不建议合入任何“仓库专属快捷路径”**。可先做的无新契约风险措施只有：把 `accept/kind` 过滤移到 `room` 扫描之前、给工业预留做按 store/kind 的增量索引或 tick 内 memo；这些都属于仓储核心查询/缓存改动，按用户要求必须与 P2/P3 的局部失效/版本方案一起评审，本轮仅给原型建议，未改 `src/`。

---

## 2. 复现方式

所有重跑使用项目锁（acceptance-matrix 自带子进程锁时不额外套外层锁）：

```bash
cd /home/user/frosthold/_worktrees/perf-p2b
node build.mjs

# 食物 S8 回归（64² / 500 人 / 1000 地面粮批 / 30s）
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p2b-warehouse-scale.mjs \
   --kind=food --warehouses=0 --seconds=30 \
   --out=experiments/fixtures/perf-p2b-2027-01-02/s8-food-n0.json"

# 密集压力镇 + 真实完工 warehouse（seedBuild，3×3，progress=1）
for n in 0 1 5 10; do
  flock /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/p2b-warehouse-scale.mjs \
     --kind=wood --warehouses=$n --town=pressure --seconds=30 \
     --out=experiments/fixtures/perf-p2b-2027-01-02/wood-n$n.json"
done

# 空地人口夹具：500 人 + 1000 wood/ore/stone 批，用于 N=20 斜率
for n in 0 5 10 20; do
  flock /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/p2b-warehouse-scale.mjs \
     --kind=wood --warehouses=$n --town=sparse --seconds=30 \
     --out=experiments/fixtures/perf-p2b-2027-01-02/wood-sparse-n$n.json"
done

# 物资类型覆盖与“食物不经过仓库”对照
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p2b-warehouse-scale.mjs --kind=ore   --warehouses=10 --town=sparse --seconds=30 \
   --out=experiments/fixtures/perf-p2b-2027-01-02/wood-sparse-ore-n10.json"
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p2b-warehouse-scale.mjs --kind=stone --warehouses=10 --town=sparse --seconds=30 \
   --out=experiments/fixtures/perf-p2b-2027-01-02/wood-sparse-stone-n10.json"
for n in 0 5 10 20; do
  flock /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/p2b-warehouse-scale.mjs --kind=food --warehouses=$n --town=sparse --seconds=30 \
     --out=experiments/fixtures/perf-p2b-2027-01-02/wood-sparse-food-n$n.json"
done
```

- 脚本：`experiments/perf/p2b-warehouse-scale.mjs`
- 原始 JSON：`experiments/fixtures/perf-p2b-2027-01-02/*.json`（指标、逐秒、dispatch stats、digest 全量保留；仅不保存千条运行时 lot 对象数组，批次由同一脚本确定性复现）
- 控制台日志：`experiments/fixtures/perf-p2b-2027-01-02/logs/`
- 聚合表：`experiments/fixtures/perf-p2b-2027-01-02/summary.json`
- 稳态：复用 P2 审计脚本，`steady-500-f34482f.json`。

脚本只通过 `bootGame({sourcePatch})` 在内存产物上包装函数并在 `industrialWarehouseReservedTotal/ReservedByKind` 的循环处计数；不修改 `src/`，不产生 patch 文件。

---

## 3. S8 食物回归（f34482f）

### 3.1 口径

与 P2 相同：`makeBootSource({size:64, storageCapacity:20000})` + `buildPressureTown(500,'default',{resources:'none'})` + `completeAllBuildings` + `forceIdleHaulWorkers` + `createInjectedLots(1000,0.01)`，每 tick `reassertUnassignedHaulWorkers`，跑 600 tick。

### 3.2 结果

| 指标 | P2 旧基线（4e9e7e8，自有计数） | f34482f 复跑 |
|---|---:|---:|
| `storageCanStoreLot` | 396,767（R6 包装口径约 397,767） | **396,767** |
| `hasRoom` | 396,767 | **396,767** |
| `pickupEligibleLots` 入口 | 约 1,300 量级 | **1,306** |
| dirty 调用 | — | **3,115** |
| active clear（缓存非空时整表 clear） | 1,345 | **1,345** |
| clear 来源 | reserveLot / reserveFoodStore 为主 | reserveLot **615**、reserveFoodStore **529**、leaveLot **115**、offerBuildingInputLot **86** |
| memo miss | 约 80.5 万 | **805,364** |
| 首 tick 墙钟 | 约 9.5s 量级 | **9,487ms** |
| 30s 模拟步进总耗时 | — | **23,905ms**（末秒均值 33.6ms/tick） |
| save digest | P2 同口径 `79c448593552711e` | **`79c448593552711e`** |

结论：**P2 根因在最新 main 上没有被后续 P4–P6 合并改变**。每次成功认领的“入口 `reserveLot` 清表 + `reserveFoodStore` 落库预留再清表”仍把同一 tick 内的 `storageCanStoreLot/hasRoom/pickupEligible` memo 打掉；下一居民在 R5 共享空闲板上重新扫描千批地面物。

### 3.3 500 人稳态（无注入批、30s）

`steady-500-f34482f.json`：

- 600 tick，步进总耗时 **13,057ms**，首 tick 621ms，avg 21.8ms，p95 31.0ms，末秒 26.7ms。
- dirty **977** 次，其中 active clear **181** 次；clear 来源：dropGoods 81、reserveLot 45、releaseVillager 21、collectLot.carry 14、finishLot 9、offerBuildingInputLot 6、toolWear 1。
- `storageCanStoreLot=9,803`、`storageRoom=98,030`、`hasRoom=14,084`、`pickupEligibleLots=23,101`（其中真正全量扫描 658 次）。
- memo hit **1,477,264** / miss **45,454**（命中率约 97.0%）；miss 集中在 `storageFacts`、`reservedFoodAggregate`、`millGrainTotal`、`buildingInputTotal:flour`、`inputEntries:*`、`heatingFuelSupply` 等全局/建筑 key。
- 工业 `industrialWarehouse.bindDestination` 39 次 dirty，但都发生在 tick 只读缓存已结束的作用域外（`noopBySource` 39），与 P2 观察到的“外层派工缓存与具体认领写作用域不同”一致；这不等于漏失效，因为缓存本就已置 null。

稳态没有 S8 的千批并发认领爆发，R5 仍保持净收益；P2 的结论“问题在首秒突发、不在稳态持续开销”继续成立。

---

## 4. 工业堆场 V1 合规复查

### 4.1 规则对照

用户规则（P2 补充要求）：

> 新增仓储类型只能扩展物资契约与仓储事实数据源（如 `storageFacts()`/`granaries()`/仓储候选表），**不得复制仓储查询、`storageCanStoreLot`/`hasRoom`/`reserveLot`/`finishLot`/`stockpileApproach` 等物流算法**，不得成为独立子系统；所有容量/预留/在途/失效点必须走现有统一失效钩子。

| 检查项 | V1 实现（`src/26-industrial-warehouse.js` 等） | 判定 |
|---|---|---|
| 物资契约扩展 | `INDUSTRIAL_WAREHOUSE_KINDS=['wood','stone','ore']`、`industrialWarehouseSlots(kind)`（26:14-18）；`reserveLot`/`finishLot`/`foodDeliveryApproach`/`stockpileApproach` 按该谓词分支 | **合规（契约层）**：食物仍走 `foodKind`，工业物资不进粮食容量/面粉/磨坊链。 |
| 容量/预留/在途 | 独立 `b.storage`、`b.accept`、`industrialWarehouseReservedTotal/ByKind/Room`、`l.reserved`、`l.store` | **部分合规/并行账**：语义正确且写后 dirty，但没有进入 `storageFacts`/`reservedFoodAggregate` 或统一 store 事实模型。 |
| `storageCanStoreLot`/`hasRoom` | 工业批次在 `hasRoomScan` 中走非食物早退（`src/42-harvest.js:223-232`），不调用粮食容量；仓容在 `stockpileApproach`/`industrialBindDestination`/`finishLot` 内单独判定 | **未复制粮食函数**，但另建了一套“能不能入库”的 room 判定与预留扣减。 |
| `reserveLot`/`finishLot` | 没有新写一套认领/交付主函数；在既有 `reserveLot`（42:267-304）和 `finishLot`（42:70-124 工业入库段）中加分支 | **合规（扩展点）**，但分支内调用独立 room/add/bind。 |
| `stockpileApproach` | 没有复制整个函数；在 `src/40-pathfinding.js:474` 的同一函数内加工业候选循环（中央 ring + 固定/启用仓库边界格） | **形式合规、语义并行**：站台枚举、容量过滤、可达性仍在同一入口，但仓库候选与粮食 granary/barn 候选是两套循环。 |
| 来源选择/建筑补料 | `industrialPickSource`（26:203）、`industrialSourceApproach`（195）、`industrialInputSupplyAmount`（253）、`12c:399-438` 工业分支 | **并行算法**：与 `offerBuildingInputSupply` 的来源遍历/建筑输入选择并列，复用了路径原语但有独立的来源成本/容量口径。 |
| 失效钩子 | add/take/spend/bind/demolish/accept/afterLoad 共 8 个 `markDispatchDirty`（26:104/116/126/152/247/289/335/405）；拆除另走 `demolishBuilding.groundLots/removed` 与 `invalidateWalkConnectivity`（30:294、327、332） | **方向合规**，但全部是全局整表 clear，且工业读函数没有 memo。 |
| 存档/读档 | `p2.afterLoad` 归一化并 dirty（26:403-405）；拆除回中央、在途解绑（272-289） | 有专门处理；本轮只做代码审查，未做存档负控自动化之外的扩展。 |
| 测试 | `tests/industrial-warehouse.mjs` **7/7 通过**（定义/合法建造/开关、路由/容量/部分入库/过滤/在途、输入完整性、施工扣料、拆除释放/存档、竞争与拆除回退） | 回归通过。 |

### 4.2 并行/复制的查询与扫描点清单

以下均为静态定位（`src/26-industrial-warehouse.js`，除非另注）：

| 函数 | 行 | 复杂度/数据来源 | 与粮食统一模型的关系 |
|---|---:|---|---|
| `industrialWarehouses()` | 40 | 每次 `buildings.filter(type==='warehouse' && progress>=1)`，**无 memo**；被 room/total/stock/spend/demolish/UI/路径反复调用 | 对应 `granariesScan()`（35-hud.js:46），但后者也只是 filter；两者不共享候选表。 |
| `industrialWarehouseActive()` | 43 | 再 filter `active!==false` | 对应粮食候选的 active/progress 过滤。 |
| `industrialWarehouseStored(b,kind)` | 51 | normalize 后读 `b.storage[kind]`；每次 normalize 有写默认值副作用 | 对应 `storedFoodScan`/`storedFlourScan`，但按三物资循环。 |
| `industrialWarehouseStoredTotal(b)` | 56 | 对 wood/stone/ore 调 3 次 `stored` | 对应单仓粮食库存聚合；`industrialWarehouseRoom` 每次都会经过它。 |
| `industrialWarehouseReservedTotal(b,except)` | **63** | **对全部 `groundLots` 线性扫描**，过滤 `l.store===b`、工业 kind、非 dest/mill、`reserved>0` | 对应 `reservedFoodScan`/`reservedFoodCounts` 的按仓预留聚合；但未进入 `storageFacts.byStore` 或 tick memo。 |
| `industrialWarehouseReservedByKind(b)` | 73 | 再对全部 `groundLots` 线性扫描，分 wood/stone/ore 累加 | 仅 HUD/详情使用（35-hud.js:283-287、520cb5d），不在认领热路径，但同样 O(L)。 |
| `industrialWarehouseRoom(b,kind,except,opts)` | 82 | `capacity - StoredTotal - ReservedTotal`；一次 room 内含 3 次 stored + 1 次全 lot 扫描 | 对应 `storageLocalRoom`（35-hud.js:139）。后者在 tick 内读 `storageFacts().byStore` Map；工业 room 没有等价事实缓存。 |
| `industrialWarehouseTotal(kind)` / `industrialStockTotal(kind)` | 88/95 | 每仓 `stored`，且 `industrialStockTotal` 还包含中央 `resources[kind]` | 对应粮食全局库存；HUD 每次刷新调用（35-hud.js:196）。 |
| `industrialWarehouseStats()` | 299 | 对每个仓调 `ReservedTotal`，并额外用 `groundLots.reduce` 分物资统计 | 管理面板聚合，O(N·L)，非 tick 热路径但会被详情刷新放大。 |
| `industrialApproachSpots(v)` | 163 | 枚举工作位/其他搬运者终点 | 与 `stockpileApproach` 内 `workSpots(v)` + 其他 worker path 终点的逻辑同源。 |
| `industrialDepotApproach(v)` | 170 | 中央 ring/depot 候选与可达性 | 与 `stockpileApproach` 中央环段（40:491-507）重复几何口径。 |
| `industrialWarehouseStopApproach(v,b)` | 185 | 单仓边界格 + `reachableApproach`；用于 `toSupply` 重路由回原仓 | 与 `stockpileApproach` 工业分支的固定仓回退（40:513-521）是同一问题的两个入口。 |
| `industrialSourceApproach(v,store)` | 195 | 对单源做 `buildingApproach`/`siteApproach`/可达判断 | 建筑补料来源路线成本的一部分。 |
| `industrialPickSource(v,dest,kind,amount,opts)` | 203 | 遍历中央 + 每个仓库，逐源算 approach 并比较成本；`maxAmount`/库存/预留 | 与 `offerBuildingInputSupply` 的来源枚举和 `supplyCandidates` 是并行选择器；复用路径原语，但候选集、成本、容量口径独立。 |
| `industrialBindDestination(lot,store)` | 237 | 调 `industrialWarehouseRoom` 决定 `reserved`，然后 dirty | 对应 `reserveFoodStore`（42:228）：粮食是 `storageRoom` + `markDirty`；工业是 `industrialWarehouseRoom` + dirty。 |
| `stockpileApproach` 工业分支 | 40:481-525 | 每仓：`industrialWarehouseAccepts`（normalize）→ `industrialWarehouseRoom`（O(L)）→ `buildingAccessBoundaryCells` → `freeStation`，最后统一 `reachableApproach` | 与粮食 granary/barn 候选循环（40:526-550）并列；即使中央候选已可达，候选构造阶段仍会扫全部仓库。 |
| `12c` 建筑输入工业分支 | 12c:361、376、399、411-413、437-438、486 | `industrialStockTotal`、`industrialSpendCentralFirst`、`industrialInputSupplyAmount`、`industrialPickSource`、`industrialWarehouseTake` | 建筑补料/施工消耗链；与粮食 `buildingInputTotal` 等 memo 分离，写后通过 `buildingConsumeInput`/`offerBuildingInputLot` dirty。 |
| `16-resource-policy.js` | 7、16、22、26、31、38-59 | wood 可用量、中央优先支出、施工预留；交付回库时再次 `industrialWarehouseRoom` 与 `industrialWarehouseAdd` | 木材策略已聚合，但仓库 room 仍是 O(L)；属于资源策略与仓储事实的耦合点。 |
| `45-villager-ai.js` | 777-788 | 施工取木时 `industrialStockTotal`/`reservedWood`/`industrialPickSource` | 与 `12c` 的建筑输入选择是两条补料入口，需保持同一失效语义。 |
| `47-production-targets.js` | 13 | 矿石统计 `industrialWarehouseTotal('ore')` | 只读统计，无 memo。 |
| `35-hud.js` | 196、281-287 | HUD 库存/在途/剩余容量；详情逐仓 `ReservedTotal` + `ReservedByKind` | 非模拟热路径，但玩家打开面板时 O(N·L)。 |

**关键关系**：

- `storageFacts()`（35-hud.js:130）当前只由 `buildStorageFacts`（35-hud.js:81 起）构建，候选来自 `granariesScan()`（35-hud.js:46，仅 granary/barn），库存为 `foodStock/flourStock`、预留为粮食 `reservedFoodScan`。**warehouse 不在其中**。
- `storageCanStoreLot`/`hasRoom`（42:210、223）的非食物早退意味着：wood/stone/ore 认领不会走粮食容量；这是正确的物资隔离，但也意味着 P2 为粮食做的 memo 失效分析不能直接覆盖工业 room/reserved。
- `industrialWarehouseRoom` 等函数没有 `memoDispatchRead`；即使 tick 内没有 dirty，同一居民/同一 tick 重复路由、建筑补料、HUD 刷新也会重复 O(L)。

### 4.3 失效契约审查

V1 的工业写点：

- `industrialWarehouse.add`（26:104）、`takeCentral`（116）、`take`（126）、`spend`（152）、`bindDestination`（247）、`demolish`（289）、`warehouse.accept`（335）、`afterLoad`（405）。
- 交付入库 `finishLot` 在进入工业分支前已有 `markDispatchDirty('finishLot')`（42:71）；认领 `reserveLot` 各分支末尾有 `reserveLot.worker`（42:274/280/289/298/303）；拆除在 `30-bootstrap-input.js:294` 调 `industrialWarehouseOnDemolish`，随后 `demolishBuilding.groundLots`（327 附近）与 `demolishBuilding.removed`（332）、`invalidateWalkConnectivity`（333）。

静态未发现“工业库存/预留/开关变化完全不 dirty”的直写；`industrialWarehouseNormalize` 的默认值补齐不产生容量/预留变化，且建仓/读档路径另有 dirty。

但有三个契约风险：

1. **整表 clear 是唯一粒度**：一次 `bindDestination`/`add` 会清掉所有食物、建筑输入、生产候选 memo；P2 已证明这是 S8 首秒放大的机制。工业仓库数量增加后，认领/交付频率上升，会把全局 clear 的成本也带高。
2. **工业读函数不在缓存内**：dirty 只决定“何时清空”，不会给 `industrialWarehouseRoom/ReservedTotal/PickSource` 提供缓存。P2 的按 key/版本失效如果只覆盖粮食 key，工业仍会在每次调用时全量扫 lot。
3. **两条失效缓存相互独立**：`markDispatchDirty` 清 `_dispatchReadCache`，但 `invalidateDispatchForestWork()`（12c:66）只置空 `_dispatchForestWorkCache`；树/岩石/地形变化走专门钩子（如 `00-scene.js`、`45-villager-ai.js:35`、`invalidateWalkConnectivity`）。当前仓库拆除/建造有拓扑失效，但后续若把仓库接入通用“仓储版本”，必须同时登记拓扑版本，避免移动/拆除后仍用旧站台可达性。

---

## 5. N 个完工堆场的扩展测量

### 5.1 注入方法与限制

- 仓库通过真实 `sim.seedBuild('warehouse', wx, wz)` 放置：3×3、`progress=1`、`industrialWarehouseNormalize` 初始化容量 60 与三接收开关，并执行 footprint/连通性失效。
- 放置器要求：3×3 格无建筑/水/岩石，且外围至少一个边界格与议事厅连通（BFS 可达），仓库中心间距≥8。
- 工业批次使用 `sim.groundLots.push({kind:'wood'|'ore'|'stone', amount:5, since:gameTime-10,...})`，不设 `foodKind`；`forceIdleHaulWorkers` + 每 tick `reassertUnassignedHaulWorkers` 使其进入 R5 空闲搬运板。
- 每个仓库的预留扫描迭代数由 `industrialWarehouseReservedTotal` 循环内插桩得到；墙钟为函数自身 inclusive 计时（`room` 包含 `storedTotal`+`reservedTotal`，与 `stockpileApproach` 存在嵌套，**不可相加**）。

**密集 S8 镇的 N=20 注入限制**：`buildPressureTown(500)` 以 2×2 建筑、3 格步长铺满 64²，连续 3×3 空位极少；间距约束下实际最多合法放置 **10** 个仓库。请求 N=20 时放置器返回 `placed=10`，因此 `wood-n20.json` 与 `wood-n10.json` 数值/digest 完全相同，这不是 N=20 结果，而是“N=20 在该夹具无法合法注入”的明确记录。

为得到完整斜率，另加 `--town=sparse`：仅保留议事厅、补满 500 人、1000 个工业批。它**不是 S8 密集镇**（无建筑输入/岗位/粮仓/道路），只用于隔离“工业认领→仓库 room/预留扫描”的 N 斜率；密集镇 N=0/1/5/10 作为 S8 口径补充。

### 5.2 密集 S8 压力镇：wood 批次

| N | 放置 | 首 tick ms | 30s 步进 ms | 末秒 ms/tick | `room` 调用 | `reservedTotal` 调用 | groundLots 迭代 | reserved 自身 ms | `stockpileApproach` ms | bind | add 入账 | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 0 | 4,206 | 9,519 | 14.1 | 0 | 0 | 0 | 0 | 1,138 | 486 | 0 | `dfb10063783f9566` |
| 1 | 1 | 4,739 | 11,309 | 12.9 | 497 | 497 | 511,307 | 339 | 1,557 | 485 | 0 | `5a4b686e3407b250` |
| 5 | 5 | 8,114 | 14,235 | 14.6 | 2,494 | 2,494 | 2,565,665 | 1,658 | 2,774 | 486 | 2 | `e5548b18d20e7bb0` |
| 10 | 10 | 14,835 | 24,596 | 11.3 | 5,562 | 5,562 | 5,697,789 | 3,736 | 4,945 | 540 | 21 | `cc4db3d95ecb3609` |
| 20* | 10 | 14,326 | 24,426 | 11.2 | 5,562 | 5,562 | 5,697,789 | 3,639 | 4,829 | 540 | 21 | `cc4db3d95ecb3609` |

\* 请求 20，实际仅能合法放置 10；该行等同 N=10 复测。

说明：

- 每次工业认领路由在 `stockpileApproach` 中枚举所有启用仓库；即使中央堆场候选已可达，候选构造仍先为每个仓库计算 room。N=10 时约 5,562 次 room、569.8 万次 lot 迭代。
- `add` 入账很少（N=10 仅 21）不是仓库容量问题：实验把仓库放在远离中央的贪心最远点，而中央环位/中央库存仍优先被 `reachableApproach` 选中；大量批次在 30s 内仍处于搬运/在途。因此本轮主要验证**查询扫描斜率**，没有压满仓库容量与并发入库完成率。

### 5.3 空地人口夹具：N=0/5/10/20 干净斜率

| N | 首 tick ms | 总步进 ms | 末秒 ms/tick | room | reserved 调用 | lot 迭代 | reserved ms | room ms | stockpile ms | bind | add | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 3,930 | 8,246 | 9.4 | 0 | 0 | 0 | 0 | 0 | 1,860 | 500 | 0 | `a3b57e772b29057f` |
| 5 | 9,692 | 14,511 | 12.2 | 2,595 | 2,595 | 2,594,905 | 1,645 | 1,703 | 3,361 | 505 | 5 | `b3029133e16382ff` |
| 10 | 10,842 | 17,505 | 24.8 | 5,591 | 5,591 | 5,581,562 | 3,609 | 3,732 | 5,327 | 539 | 39 | `48c6fa0c797a7a43` |
| 20 | 13,829 | 22,008 | 29.4 | 11,943 | 11,943 | **11,876,043** | **7,627** | 7,877 | 9,147 | 577 | 78 | `bc034121dee5701b` |

- N=20 时 `reservedTotal` 自身约 **7.63s**，占 30s 步进总墙钟 22.0s 的 **34.7%**；`stockpileApproach` inclusive 9.15s 包含该段与路径/候选构造，不能与 7.63s 相加。
- 每认领约枚举 N 个仓：N=20 时 11,943 次 room / 577 次 bind ≈ 20.7 仓/次。
- 扫描迭代随 N 近似线性（N=5→10→20：259 万→558 万→1,188 万），前提是 `groundLots` 仍约千批；批次交付后 L 下降，末秒成本回落/变化，因此不要把首秒斜率外推为稳态每秒成本。
- 同一 N=10 下 `ore`、`stone` 与 `wood` 的 room/扫描/bind 计数完全相同（`5,591 / 5,581,562 / 539`），digest 仅因物资类型不同而变化（`12539955…`、`2e6537fc…`）。这符合 `industrialWarehouseSlots` 三类型同构的实现；本轮未单独压测 stone/ore 的建筑输入配方链。

### 5.4 食物批次不经过仓库：N=0/5/10/20 对照

空地夹具、1000 个 grain 批：

| N | 首 tick ms | 总步进 ms | storageCan/hasRoom | active clear | room/reserved | findPath | pickupRoute | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 8,078 | 12,149 | 376,250 / 376,250 | 1,000 | 0 / 0 | 500 | 500 | `6d68d7a2178aed40` |
| 5 | 13,534 | 17,708 | 376,250 / 376,250 | 1,000 | 0 / 0 | 1,500 | 1,500 | `ffd3c7cf810a0ed9` |
| 10 | 13,555 | 17,810 | 376,250 / 376,250 | 1,000 | 0 / 0 | 1,500 | 1,500 | `69d85071d668e6c2` |
| 20 | 13,612 | 17,867 | 376,250 / 376,250 | 1,000 | 0 / 0 | 1,500 | 1,500 | `3e84d95713552e8e` |
| 20 复测 | 13,448 | 17,581 | 376,250 / 376,250 | 1,000 | 0 / 0 | 1,500 | 1,500 | `3e84d95713552e8e` |

解读：

- 食物路径的 `industrialWarehouseRoom/ReservedTotal` 始终为 0；`storageCanStoreLot`、`hasRoom`、clear 次数与 N 无关（均为 376,250 / 1,000）。因此“仓库数量放大 S8 食物仓储查询”在当前实现下**不成立**；若未来让仓库接收食物，必须重新做这组对照。
- 但 N≥5 后首 tick 墙钟稳定高出约 5s，且 `findPath/pickupRoute` 从 500 升到 1,500，N=5/10/20 不再随仓数增长。被包装的仓储函数耗时几乎不变（`pickupEligibleLots≈5.35–5.52s`、`hasRoom≈4.66–4.82s`、`storageCan≈3.10–3.24s`）。这更像**新增 3×3 障碍/初始布局导致的寻路重试或路线重算**，而不是仓库容量扫描。该现象在 P2b 未做路径专项 profile，不能归因为仓储算法；列入未决风险。
- 密集镇 N=0 的食物结果（§3.2）才是 S8 原口径；空地食物夹具没有 granary/barn，`storageCan` 只走中央 null 候选，数值不能与 396,767 直接比较。

---

## 6. P3：dirty 失效传播与 tick cache 审计更新

### 6.1 生命周期（`src/12c-building-buffers.js`）

- `withTickDispatchCache`（118-124）：进入时新建 `_dispatchReadCache` 与 `_dispatchForestWorkCache`，`finally` 置 null；`stepVillagersImpl` 外层（`45-villager-ai.js:963`）每 tick 包裹。缓存**不跨 tick**。
- `withDispatchReadCache`（51-60）：独立只读作用域；若外层 tick cache 存在则复用，否则自建并在结束置 null。用于 `offerBuildingInputSupplyImpl`（12c:496）和 `productionQueueImpl`（45:391）。
- `markDispatchDirty`（128-136）：无条件 `dirtyCalls++`；仅当 `_dispatchReadCache` 非空时 `clear()` 并记 `dirtyActiveCalls/clearsBySource`。
- `memoDispatchRead`（168 起）：cache 关闭或无 map 时直接执行；否则 hit/miss 并回填。
- 独立拓扑/森林缓存：`invalidateWalkConnectivity`（40:93）、`invalidateDispatchForestWork`（12c:66）。

### 6.2 全部 `markDispatchDirty` 来源分布

共 **52 处调用、14 个文件**（按匹配行数；同一函数多分支会重复计数）：

| 文件 | 次数 | 典型来源 |
|---|---:|---|
| `src/42-harvest.js` | 13 | `reserveLot` 入口与 5 个 `reserveLot.worker` 分支、`reserveFoodStore`、`finishLot`、`leaveLot`、`dropGoods`、`collectLot.carry`、`hasRoom.clearMill`、`foodDeliveryApproach.clearMill` |
| `src/26-industrial-warehouse.js` | 8 | add/takeCentral/take/spend/bind/demolish/accept/afterLoad |
| `src/13-p2-food-types.js` | 6 | food.add/consume、flour.add/consume、foodKindMigration、consumeKind |
| `src/12c-building-buffers.js` | 5 | `offerBuildingInputLot`、`offerBuildingInputLot.pushed`、`buildingConsumeInput`（及统计/reset） |
| `src/60-persistence-loop.js` | 3 | loadGroundLots.replace/bindings、afterLoad |
| `src/49-economy.js` | 3 | millGrind、offerMillSupply.pushed/cancel |
| `src/45-villager-ai.js` | 3 | releaseVillager、buildingComplete、（岗位/任务相关） |
| `src/16-resource-policy.js` | 3 | woodPolicy.reserve/deliver/spend |
| `src/62-game-snapshot.js` | 2 | snapshotRuntimeLots.fields/worker |
| `src/30-bootstrap-input.js` | 2 | demolishBuilding.groundLots/removed |
| `src/12-p2-tools.js` | 2 | toolWear、mineRockCache |
| `src/61-game-api.js` | 1 | gameApi.setActive |
| `src/23-trade.js` | 1 | trade |
| `src/10-defs-buildings.js` | 1 | finishBuildingUpgrade |

S8 实测 active clear 来源（f34482f，30s）：`reserveLot` 615、`reserveFoodStore` 529、`leaveLot` 115、`offerBuildingInputLot` 86。clear 时仍在表内的 key 主要是 `storageFacts:v1`、`reservedFoodAggregate:v1`、`millGrainTotal:v1`、`buildingInputTotal:flour`、`inputEntries:*`、`fuelCoverTarget` 等（P2 原始事件已保留在 `perf-p2` 分支/文档）。

### 6.3 常见整表清空写路径

- **认领/预留**：`reserveLot` 入口、每个物资分支末尾 `reserveLot.worker`、`reserveFoodStore`、工业 `industrialBindDestination`。
- **交付/回收/丢弃**：`finishLot`、`leaveLot`、`dropGoods`、`collectLot.carry`。
- **建筑输入**：`offerBuildingInputLot(.pushed)`、`buildingConsumeInput`、木材/工业 `spend/take`、`food.add/consume`。
- **岗位/生产/拆除/读档**：`releaseVillager`、`buildingComplete`、`finishBuildingUpgrade`、拆除、贸易、读档恢复。

### 6.4 可疑/需继续验证点（本轮不认定为缺陷）

1. `industrialWarehouse.bindDestination` 等写在 tick 缓存外时只累计 dirty、不 clear（稳态 39 次 noop）。这是当前作用域语义，不是漏失效；但如果未来把工业查询改成跨 tick 缓存，必须重新核对这些调用是否在缓存存活期内。
2. `industrialWarehouseReservedTotal` 的 `except` 参数用于排除“当前正在计算 room 的 lot”，但 `industrialWarehouseRoom` 在 `industrialBindDestination` 中传入当前 lot，而 `l.reserved` 可能尚未写入；该顺序依赖调用方，后续做增量索引时必须保持“先算 room（排除自己）→ 写 reserved → dirty”的事务顺序。
3. 仓库关闭接收（`accept=false`）只阻止新入库，已在途/已预留仍可入库；`finishLot` 用 `respectAccept:false, ignoreActive:true` 计算允许量（42:113-118）。这一正确性由 `tests/industrial-warehouse.mjs` 覆盖，但局部失效改造不能把“关闭接收”误实现成清空在途预留。
4. `markDispatchDirty` 不处理 `_dispatchForestWorkCache`；目前森林变化有独立钩子。若仓库/地形操作新增改变森林状态的路径，必须补 `invalidateDispatchForestWork` 或统一拓扑版本。
5. 食物 S8 中仓库数不影响 `storageFacts`，但这是因为仓库不存食物；一旦未来仓库接收食物或共享容量，`storageFacts.byStore` 必须纳入，且 clear key 要包含对应 store 版本，不能只靠全局 clear。

---

## 7. 不引入新快捷路径的防放大评估

用户要求：根因确认后评估“按 key 局部失效/按物资或仓储版本”，但本轮只诊断/原型，不改 `src/`。

### 7.1 可先验证的低风险原型（仍属仓储核心，需协调）

1. **过滤顺序前移**：`stockpileApproach` 工业分支当前对每个启用仓先算 `industrialWarehouseRoom`（O(L)），之后才由 `room+eps<need` 跳过。可先做 `accepts/kind/active` 与 `need` 的廉价过滤，再算 room。收益是关闭接收/不匹配物资的仓不扫 lot；对“全部开启且有容量”的 N=20 场景收益有限，因为仍要算 room。
2. **按 store+kind 的预留增量索引**：`reserveLot` 绑定/`finishLot` 部分入库/`leaveLot`/`dropGoods`/拆除时，增量维护 `reservedByStoreKind`（或保留每 lot 的 store/kind/reserved 并在绑定/交付时更新），替代每次 `groundLots.filter`。这是 O(1) 写、O(1) 读，但必须处理部分交付、取消、拆除回退、读档重建与 `except` 自身排除。
3. **工业事实 tick memo**：`industrialWarehouseRoom/StoredTotal/ReservedTotal` 进入现有 `memoDispatchRead`，key 带 store id、kind、lot 代/预留版本；同一 tick 内多居民路由共享。它不改变失效语义，但必须和 P2 的局部失效一起设计，避免 `reserveLot` 后旧 room 被命中。
4. **仓储候选分版本**：把“仓列表/accept/拓扑版本”与“每仓容量/预留版本”拆开。仓库增删、accept 切换、拆除只推进候选/拓扑版本；认领预留只推进对应 store+kind 版本；食物粮食 key 不被木材认领整表清掉。P2 文档 §6/§7 已给出依赖图与负控清单，本轮不重复展开。

### 7.2 不建议本轮做的事

- 不新增绕过 `markDispatchDirty`/统一预留扣减的“仓库快捷入库/快捷预留”。
- 不把工业 `resources[wood/stone/ore]` 与 `b.storage` 做成两个可各自扣减的总账；中央优先支出与仓库支出必须保持同一守恒和失效。
- 不把 P2 已否定的全局加权优先级、固定建筑优先级或跨物资全局容量重启。
- 不在 N=20 注入受限的密集 S8 上宣称“生产环境 20 仓无问题”；P6 W0–W5 应使用可合法放置的真实仓库与工业批次，并补满仓/关闭接收/部分交付/拆除/读档负控。

---

## 8. 工业堆场接入条件（P2/P3 协调更新）

P2 文档 §7 的接入条件仍然有效；结合 V1 已合入的事实，更新为：

1. **物资契约**：继续只通过 `industrialWarehouseSlots(kind)`/物资类型扩展；仓库不得成为食物、面粉、工具等既有物资的隐式容量来源，除非显式扩展 `storageFacts` 与全局占用口径并补 S8 回归。
2. **仓储事实源**：新仓应作为 `storageFacts()` 的一个 store 维度（建议字段：`storeId/type/kinds/capacity/stored(kind)/reserved(kind,except)/accepts(kind)/progress/active/topologyVersion`），而不是长期维护独立的 `industrialWarehouseRoom` 全量扫描。V1 当前可作为独立领域模型存在，但在 P2 局部失效/版本方案落地前，**不得再在其旁新增第二套仓储查询、预留索引或快捷入库路径**。
3. **统一失效**：所有容量、预留、在途、交付、取消、拆除、accept、读档变化必须经过 `markDispatchDirty`；若改为按 key/版本失效，必须把工业 store、kind、lot、建筑输入与拓扑版本注册进同一依赖图。局部失效后，`industrialWarehouse.bindDestination` 的 clear 范围应从“所有食物/建筑 key”收窄到该 lot、该 store/kind 的 room/预留与必要候选板。
4. **物流算法复用边界**：可复用 `reachableApproach`、`buildingAccessBoundaryCells`、`freeStation`、`workSpots`、`depotGeometry`、`buildingApproach`；但 `industrialPickSource`、`industrialDepotApproach`、`industrialWarehouseStopApproach` 与 `stockpileApproach` 的候选构造应逐步收敛为共享的“仓储候选+到达成本”接口，避免中央环位、仓库边界位、固定仓回退三套口径漂移。
5. **验证门槛**：P6 W0–W5 必须覆盖 N=0/1/5/10/20 真实完工仓（密集镇放不下时使用独立地图/稀疏夹具并明确标注），分别制造空仓、满仓、关闭接收、部分交付、在途取消、拆除回中央、读档恢复、工业物资与食物混存；记录 `storageFacts`、`storageCanStoreLot`、`storageRoom`、`industrialWarehouseRoom/ReservedTotal`、`pickupEligibleLots`、`reachableApproach`、`findPath`、dirty/clear 与首秒/末秒耗时。任何仓库接入新快捷路径前，需对拍 digest、交付量、预留守恒与失效负控。

---

## 9. 未解决风险与本轮限制

1. **N=20 密集 S8 无法合法注入**：压力镇 2×2 建筑+3 步长使连续 3×3 空位不足；N=20 的斜率来自稀疏人口夹具，不能等同密集 S8 镇的建筑输入/道路/岗位成本。
2. **仓库实际交付率低**：实验仓库被放在贪心最远点，中央堆场在路径成本上更优；本轮主要压出查询 O(L)，未压满“20 仓满容量+并发入库+部分预留”的写路径。
3. **食物加仓后的寻路异常未定位**：N≥5 时 `findPath/pickupRoute` 500→1500、首 tick 约 +5s，但仓储查询为 0；需独立路径/拓扑 profile（可能是障碍绕行、首 tick 重试或放置距离），不能归因于 `storageFacts`。
4. **墙钟含移动与寻路**：`reservedMs/roomMs/stockpileMs` 是嵌套 inclusive 计时，不能相加；总耗时还受 workers 数量、批次距离、路径重试影响。
5. **稳态样本仅 30s**：500 人稳态无大量地面批，不能外推到长时间经营、仓库满仓/拆除/读档后的跨 tick 成本。
6. **未做 src 修改与性能合入**：所有结论来自实验插桩；局部失效、预留增量索引、工业事实 memo、候选过滤前移均为待评审原型方向，需在 P2/P3 方案确认后另起实现与 TDD 对拍。
7. **测试范围**：本轮实跑 `tests/industrial-warehouse.mjs` 7/7 通过；未在本分支重跑完整 `tests/core.mjs`（P2 合并基线已由整合者验证，且本轮无 src 改动）。

---

## 10. 提交与产物

- 脚本：`experiments/perf/p2b-warehouse-scale.mjs`
- 原始数据：`experiments/fixtures/perf-p2b-2027-01-02/`（每个场景一个 JSON，`logs/` 保存控制台输出，`summary.json` 为聚合）
- 稳态：`experiments/fixtures/perf-p2b-2027-01-02/steady-500-f34482f.json`
- 文档：`docs/perf-p2b-warehouse-integration-review-2027-01-02.md`
- 提交：分支 `exp/perf-p2b-2027-01-02` 的 HEAD（提交 SHA 以 `git rev-parse HEAD` 为准；仅提交本任务文件，不 push、不动 main/他人 worktree）。
