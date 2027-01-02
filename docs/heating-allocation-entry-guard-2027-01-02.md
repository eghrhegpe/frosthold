# 逐屋供热分配与入口保护修复（2027-01-02）

基于 `3a1d49d` 的 50 人供热缺口诊断，本提交做两件事：把住宅供热需求改为逐屋封顶，并把“新增建筑不得封死既有入口”的保护扩展到工地和明确诊断提示。未引入住宅间木柴调剂，未改动取暖消耗率、配方、产量、仓库容量，也未自动搬迁任何历史建筑。

## 问题

50 人合法存档 `pop50-reached-save-t5280.json` 入冬时全村物理木柴 61.273、热需求 57.24；旧口径 `heatingFuelSupply()` 把不同住宅的本地/在途木柴相加，再和全村需求比较，得到 59.273 的“可用池”。这隐含了“住宅间库存可以自由调剂”的假设：

- 住宅 A 本地柴超出自家需求的部分，被算去覆盖住宅 B 的缺口；实际上 A 的富余柴不能送到 B。
- 住宅 21 的 8/8 边界格已被其他建筑占满，入口不可达，但它的 3.24 仍计入生产目标；若只改逐屋封顶而不排除不可达住宅，反而可能驱动劈柴场无限增产。
- 旧放置保护只拦已完成建筑的入口封死，未覆盖在建工地。
- `tests/material-conservation.mjs` 的 MC5.3 五年夹具把 6 座建筑全部放在中央已清空区域，`obstacles` 全为 0，因此“施工清障事件 > 0”在该夹具中结构性无法满足；这是夹具前提过期，不是生产守恒缺陷。

## 解决方法

### A. 逐屋热需求与有效供应

在 `src/49-economy.js` 新增：

- `heatingHeatFacts()`：逐栋计算可达、有人、已完工住宅的剩余热需求 `D_i`；本地 + 在途木柴 `S_i + T_i` 最多抵扣本屋需求；公共木柴 `G`（中央 + 无 `dest` 的地面柴批）只补各屋缺口。入口不可达住宅计入 `unreachableNeed` 观测但不进入公共目标。冬季跳过 `active === false` 的住宅（与 `stepWorld` 实际耗柴对象一致）；非冬季保留旧整季规划口径，计入暂停的有人住宅。
- `heatingFuelSupply()`：返回逐屋封顶后的有效保障量，不再包含不可跨屋调剂的本地超额。
- `heatingFuelSpare()`：返回覆盖完可达住宅缺口后的公共盈余，供面包房等加工建筑取用；不再用“总池减预留”误判。
- `heatingProductionFacts(extra)`：把加工建筑木柴缓存 `firewoodProcessingReserve()` 合并进同一公共缺口，得到劈柴场自动线的 `target / supply / need`；`woodcutterAutoStopTarget()`、`stockReached()` 和 `woodcutterOrderNeed()` 三处共用同一口径。
- `fuelReserveGate()`：等于 `heatingHeatFacts().demand`（仅可达住宅 + 无家可归者需求），不再把封死住宅算作无限需求。

`src/12c-building-buffers.js` 中非住宅建筑取公共木柴改用 `heatingFuelSpare()`，住宅自身仍只检查中央物理库存；`src/47-production-targets.js`、`src/19-bakery.js`、`src/34-industry.js` 继续复用现有目标接口，无需另建燃料系统。

### B. 入口保护与历史封堵诊断

- `src/40-pathfinding.js`：
  - `approachSealReason()` 遍历所有未拆除建筑，包含 `progress < 1` 工地；仍然只拦截“本次放置导致原本可达的入口全部失去连接”，不强制临街、不规定唯一入口。
  - `approachWatchGroups()` 保留每个 purpose（作业/输入/输出/装卸/仓储）或旧建筑全部边界格的分组信息。
  - 新增 `buildingAccessBlockedGroups()` / `buildingServiceAccessBlocked()` / `buildingServiceAccessDiagnostic()`，按分组检查是否仍能走到议事厅主区域。
  - `siteExteriorAccessText()` 在连通格数为 0 时追加“入口被封死：请拆除或调整周围建筑恢复通道”。
- `src/10-defs-buildings.js`：`diagnoseWorldSpatialConflicts()` 追加 `building-access-blocked` 条目（含建筑编号与拆除/调整提示），只读扫描、不修改坐标、不自动拆除；HUD/总览沿用现有空间冲突提示。
- `src/61-game-api.js`：`gameApiBuildingBlockers()` 为已完成建筑追加 `accessBlocked` blocker。

## 实际结果

### 最小反例（零时间合成夹具）

- `tests/heating-fuel.mjs` H9：两栋可达住宅 + 议事厅，总需求 5.94；住宅 A 本地 4（超出需求 2.38）、B 本地 0，公共 0。逐屋封顶后有效供应 4.32，而非旧口径的 7；劈柴场保持开岗，直到中央补足 B 的缺口 1.62（`resources.firewood = 2`）才停下。
- H10：把住宅 B 的所有边界格封成水域并刷新连通性后，目标从 5.94 降为 4.32（仅可达住宅），中央为 0 时劈柴场停止而不是无限生产。
- H1–H8 更新为新口径后全部通过（例如 H4 有效供应上限 5.4 而不是 6）。
- `tests/building-access.mjs` BA10：历史单门被封死的民居产生 `building-access-blocked` 诊断和 GameAPI `accessBlocked` blocker，坐标/朝向/进度保持不变且不自动拆除；BA11：工地失去最后一条可达入口的放置同样被拒绝。
- `tests/material-conservation.mjs`：`house` 改用 `firstClearingSpot()` 放在有立木的合法占地；MC5.3 清障事件从 0 变为 2，27/27 通过，守恒 residual 仍为 0。

### 50 人合法存档冬季对照

同一保存、同一推进方式（`experiments/diagnose-pop50-heating.mjs`，900 步 × 0.1 s）：

| 指标 | 修复前 | 修复后 |
| --- | ---: | ---: |
| 入冬有效取暖目标 | 57.24 | 54.00（排除封死住宅 21 的 3.24） |
| 入冬有效供应/可用池 | 59.273 | 54.00 |
| 观察未满足热需求（0.1 s 观察口径） | 8.242 / 57.24（14.4%） | 4.641 / 57.24（8.1%） |
| 可达住宅未满足（排除住宅 21） | 5.988 | 2.387（−60.1%） |
| 住宅 21 未满足 | 2.254 | 2.254（旧档封堵仍在） |
| 年末中央木柴 | 0 | 0 |
| 年末住宅本地木柴 | 8.288 | 12.684 |
| 年末物理木柴 | 12.288 | 16.684 |
| 入冬 3 座劈柴场 | 全部 `stockReached` 停用 | 全部 `stockReached` 停用 |
| 冬季劈柴产出（woodcutter dropGoods） | 未单列 | 8 |
| 冬季中央木柴交付增量 | 未单列 | 8 |
| 冬季住宅补料任务成功提供次数 | 未单列 | 16 |
| 冬季住宅补料完成次数 / 柴量 | 未单列 | 20 次 / 40 柴 |
| 年末补料候选住宅数 | 未单列 | 0 |
| 年末劈柴场状态 | 未单列 | 均 `missingInput`（木材不足，未运行） |

同期 `building-access-blocked` 诊断在该存档中仅报告住宅 21，提示“入口被封死：建筑民居 #21 的入口都走不到……请拆除或调整周围建筑恢复通道（不自动迁移建筑）”。

修复后仍有 4.641 未满足：住宅 21 占 2.254，其余 2.387 来自可达住宅的本地柴时空分布/配送节奏；年末 3 座劈柴场因缺木材未运行。本轮没有通过增产或降耗来掩盖，但也没有把剩余 2.387 全归因于入口。

### 测试结果

合并最新 `origin/main`（`b4d4299`）后：

- `node tests/heating-fuel.mjs` → 10/10
- `node tests/building-access.mjs` → 11/11
- `node tests/material-conservation.mjs` → 27/27（MC5.3 `clearedEvents=2`）
- `node tests/industrial-warehouse.mjs`、`warehouse-prototype.mjs`、`warehouse-reserved-index.mjs`、`storage-facts-shared.mjs`、`dispatch-cache-parity.mjs`、`depot-ring.mjs` → 全部通过
- `node tests/core.mjs` → 524/524（116 s，合并后重跑）
- `node tools/research-index-check.mjs` → 40+ entries，warnings=0

## 需要重点审查的位置

1. `src/49-economy.js`：`heatingHeatFacts` 的冬季/非冬季住宅过滤、`heatingProductionFacts` 的公共缺口与加工储备合并、`heatingFuelSpare` 的盈余定义。
2. `src/12c-building-buffers.js`：`buildingCanTakeGlobalInput` / `buildingGlobalInputAvailable` 对非住宅取木柴改用 `heatingFuelSpare`。
3. `src/40-pathfinding.js`：`approachSealReason` 纳入在建工地；`buildingServiceAccessDiagnostic` 的分组与提示；`buildingAccessBlockedGroups` 对 `depotGuardState` 的依赖。
4. `src/10-defs-buildings.js` / `src/61-game-api.js`：历史封堵只读诊断和 blocker 的接入，确认不会影响新档空间冲突计数。
5. `tests/material-conservation.mjs`：`firstClearingSpot` 只改变夹具放置选址，不改变守恒断言。

## 未解决风险与边界

- 历史封堵住宅不会自动修复；在玩家调整住宅 21 周边建筑前，它仍会缺暖，但不会再驱动无限生产，并会在空间冲突/GameAPI 中显示修复提示。
- 50 人未满足热需求是 0.1 s 观察口径（某步开始时住宅本地与中央同时为空才记为未满足），不是引擎逐屋账本；修复后剩余 2.387 可达住宅缺口尚未逐屋归因到配送延迟、入口或派工。
- 在途木柴在入冬时计入目标住宅的 `T_i`；若运输途中入口被封堵，当前只会在诊断中提示，不会在加热统计中重新判定该批失效。
- 农田/连片 `plot/farm` 仍不进入 `approachWatchGroups`（避免对连片田地施加过严的逐格边界保护），矿场/护林小屋/采集/加工/仓储/住宅等按旧边界或声明 purpose 保护。
- 非冬季仍把暂停的有人住宅计入规划储备，以保持旧 `fuelCoverTarget` 行为与既有测试契约；冬季则跳过暂停住宅。两者差异需在后续规则评审中确认。
- 单存档、单种子结果，不能外推到 64×64 或更大人口；未重跑 W4/W5、大型人口实验或 64×64。

## 复现

```bash
node build.mjs
node tests/heating-fuel.mjs
node tests/building-access.mjs
node tests/material-conservation.mjs
node tests/core.mjs
node experiments/diagnose-pop50-heating.mjs \
  --out=experiments/fixtures/food-growth-50/heating-gap-diagnose-fix-2027-01-02.json
node tools/research-index-check.mjs
```

诊断脚本只读原始合法存档，不写回存档；`heating-gap-diagnose-2027-01-02.json` 是修复前证据，`heating-gap-diagnose-fix-2027-01-02.json` 是修复后证据。
