# 物流与建筑入口同类缺陷拓展审查（2027-01-02）

基线：`bf6e0be`（工业堆场矿石绕路修复）；已合并 `origin/main` 到 `3888c98` 后复跑门禁。
范围：只做源码审计、最小反例和现有合法存档诊断；不扩 64×64、不新增仓库/区域/订单机制、不改采集与生产规则。

## 问题与修复

### 1. 食物 `stockpileApproach` 缺少中央共享兜底比较（已修复）

`reachableApproach` 只把已声明的候选当作可达目标。食物的中央环位候选先用 `freeStation` 过滤：该函数只判断工位是否被其他村民占用，不判断格子上是否有建筑/水体；与此同时，远粮仓的可达候选会被加入。如果环位被建筑覆盖且唯一可走的环位又被村民占住，旧逻辑会把“环位存在空闲”误当成“中央可交付”，于是选择远粮仓而不比较中央共享兜底站位。

修复（`src/40-pathfinding.js`）：当 `free` 选中了某座粮仓且 `depotEligible` 为真时，再调用 `reachableApproach` 计算 `geom.depot` 共享兜底的路径成本；如果共享兜底成本不高于粮仓候选则返回共享兜底。无仓库候选/中央兜底不可达/无粮仓候选时保持原路径。

回归：`tests/industrial-warehouse.mjs` 新增 test 10（F3 32 人存档 + 合成占住可行走 plot 环位的村民 + 远粮仓）验证选中中央共享兜底（`store` 为空），而不是远粮仓。修复前旧逻辑在同夹具会选择远粮仓（对照已记录在测试说明中）。

### 2. 入口调用者审计结论

| 调用者 | 候选来源 | 占用/通行筛选 | 结论 |
| --- | --- | --- | --- |
| `buildingAccessChoose` | 建筑声明 `accessPoints` | 先过滤 `walkable`、再 `dispatchStationFree`，最后 `reachableApproach(..., penalty)` | 不可通行格不会进入候选；全部声明入口被占/不可达时返回 `null`，符合“无入口可用”的显式返回，无需共享兜底 |
| `buildingWorkerApproachPruned` | 同上 + 可达连通块剪枝 | 过滤连通块与 `stationFreeFor` | 与 `buildingAccessChoose` 同一占用口径；无同格覆盖问题（单建筑） |
| `siteApproach` | 工地入口边界 | `walkable` + `dispatchStationFree` | 不会把不可通行格送入寻路 |
| `buildingLegacyApproach`（无 accessPoints 旧建筑，含住宅/粮仓等） | 占地边界格 | `walkable` + `freeStation` | 边界格全部被占时返回 `null`；住宅 21 的历史封堵属于此类 |
| 农场 `stations` Map | 单农场边界 | 按格键合并 | 单建筑身份，不存在跨建筑覆盖 |
| `industrialWarehouseStopApproach` / `industrialDepotApproach` | 同一仓库/中央的站位 | free 优先，fallback 同店站位 | 只比较同一存储节点，不涉及“远仓 vs 中央”跨目标比较；未发现同类阻断兜底 |
| 食物 `stockpileApproach` | 中央环位 + 粮仓/谷仓 | `freeStation` + `stockpileRoom` | **本轮确认并修复**上述信息断层 |

### 3. 共享边界站位 Map 覆盖（最小反例，未证实造成错误）

`reachableApproach` 的 `goals` 为 `Map<gridKey, candidate>`，同一地图格只保留后写入候选。test 11 在 22×22 地图上放置两座相邻工业仓库（中心相距 4 格，中间共享一列边界格），并在共享边界格放置矿石批次：无论建筑顺序是否反转，都会绑定到一个合法、活跃、有容量的仓库，预留只记在该仓，物资守恒。该行为已用测试固定；现有证据不足以称为缺陷，不修改 `reachableApproach` 的候选键结构。

### 4. 在途货物生命周期（回归锁定）

`tests/industrial-warehouse.mjs` 新增：

- test 12：运输期间仓库暂停接收，已预留批次仍按 `ignoreActive` 入账（库存 2、总矿石守恒）；取消运输释放 `store/reserved` 且批次留在地面；运输途中拆除目标建筑时 `finishLot` 退回中央、释放村民，矿石守恒。
- test 13：运输途中拆除工业仓库，批次解绑、`finishLot` 退回中央，矿石守恒。

以上检查了暂停、关闭接收/取消、目标拆除、仓库拆除；运输者死亡在当前正式源码中没有“村民死亡/移除”机制，未构造不存在的死亡入口。

## 50 人合法存档逐屋供热诊断（只读）

诊断脚本：`experiments/diagnose-pop50-heating.mjs`；证据：`experiments/fixtures/food-growth-50/heating-gap-diagnose-2027-01-02.json`。
输入：`experiments/fixtures/food-growth-50/saves/pop50-reached-save-t5280.json`，推进到第 3 年冬季开始（t=5310，50 人、17 栋有人住宅），观测 90 秒冬季，步长 0.1 s。

冬季开始：

- 中央木柴 28、住宅本地 23.273、物理木柴合计 61.273；取暖可用池 59.273（含 8 单位已认领在途住宅柴批），整冬热需求 57.24。
- 三个劈柴场 `jobLimit=0`、`productionJobStopped=true`，原因均为 `stockReached`：取暖池 59.273 已高于剩余冬季需求门禁，因此整个冬季不再生产新木柴。
- 17 栋有人住宅中 13 栋是补料候选；4 个在途住宅柴批各 2 单位，分别送往住宅 36/41/76/88。

逐屋结果（0.1 s 观察口径：本地柴为 0 且中央柴为 0 时该步热需求记为未满足；不是引擎逐屋账本）：

| 住宅 | 边界格被占 | 从中心可达 | 入冬本地 | 在途 | 冬季需柴 | 观察未满足 | 年末本地 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1（议事厅，5 人） | 4/12 | 是 | 1.495 | 0 | 5.40 | 1.902 | 0 |
| 14 | 5/8 | 是 | 1.73 | 0 | 3.24 | 1.508 | 0 |
| **21** | **8/8** | **否** | **0** | **0** | **3.24** | **2.254** | **0** |
| 35 | 7/8 | 是 | 2.76 | 0 | 3.24 | 0.479 | 0 |
| 37 | 2/8 | 是 | 0.76 | 0 | 3.24 | 0.479 | 0 |
| 76 | 3/8 | 是 | 0 | 2 | 3.24 | 0.986 | 0 |
| 83 | 2/8 | 是 | 2.76 | 0 | 3.24 | 0.479 | 0 |
| 86 | 4/8 | 是 | 2.00 | 0 | 3.24 | 0.155 | 0.916 |

合计观察未满足 8.242 / 57.24 人·季热需求（14.4%）；年末中央木柴 0、住宅本地 8.288、物理木柴 12.288。

归因分层：

1. **确认的历史封堵（住宅 21）**：住宅 21（4,4）的 8 个占地边界格全部被其他建筑占用（木场 5、矿场 22、采集屋 2、磨坊 16、住宅 35），`buildingApproach(...,'input')` 恒为 `null`。它在补料候选中，但所有入口不可达，整个冬季无法本地补柴；观察未满足 2.254，占其热需求 3.24 的 69.6%。这是旧存档已有的封堵，不是新放置造成；现行放置保护不自动改写历史存档。
2. **总量表面足够但分布/时点失效**：整冬取暖池 59.273 > 需求 57.24，但池中包含分散在住宅本地和 4 个在途批次的木柴，中央只有 28。住宅优先烧本地柴，本地不足才从中央顺序兜底；一旦中央耗尽，仍有本地柴的住宅（如年末保留 0.916 的 86）不能反向支援已空柴垛的住宅。同时门禁按全池判断，劈柴场在冬季不再补充，进一步锁死时效。
3. **政策含义**：本轮不修改燃料规则。可验证的低成本玩家策略是给住宅预留足量本地柴（例如秋季末补满），以及避免把住宅放在被其他建筑四面围死的布局；若要自动缓解，应先讨论“封堵旧住宅能否重定位/入口修复提示”和“跨屋调剂是否破坏本地柴垛设计”，不能在诊断轮直接改规则。

## 仓储预留聚合

`origin/main` 的 `52385c1` 已实现按仓库对象持久维护的工业在途预留聚合索引（读档/批量改写失效重建，查询 O(1)），并有 `tests/warehouse-reserved-index.mjs`。本轮在合并前验证过一版 tick-memo 扫描，发现与上游持久索引重复后已丢弃，不重复造第二套缓存；最终以合并后上游索引及其测试为准。未在本轮重新跑 W4/W5 大性能夹具。

## 尚未完成 / 后续

- 生产地→仓库→消费地的完整链路人秒（入库/出库/空载/等待/实际消费）尚未在 32 人合法存档上重跑；本轮只完成源码与入口修复、生命周期测试与 50 人供热诊断。
- 当前 `src/` 没有“专职运输者”岗位定义；运输是普通居民按任务认领的搬运行为。因此“专职 vs 普通运输效率”需先定义可用角色，或改用任务类型/载荷/空载/等待指标做替代对照，不能直接比较不存在的岗位。

## 合并后测试结果

- `node build.mjs`：通过。
- `tests/industrial-warehouse.mjs`：13/13 通过（新增 test 10/11/12/13）。
- `tests/warehouse-prototype.mjs`：通过，无仓库完整存档摘要 4/4 与基线 match。
- `tests/warehouse-reserved-index.mjs`：上游持久预留索引 4/4 通过。
- `tests/building-access.mjs`：9/9；`tests/heating-fuel.mjs`：8/8；`tests/storage-facts-shared.mjs`：11/11；`tests/dispatch-cache-parity.mjs`：通过。
- `tests/core.mjs`：524/524 通过。合并上游 `8b0f1e4` 后，原 T12.9 仍断言 `getBuildingModel('market') === genericBuildingModel`，与新增的 `coveredStalls` 升级变体工厂冲突；已更新为检查 market 显式注册且登记 upgradeOnly 的 `coveredStalls` 变体，未改生产逻辑。
- `tests/material-conservation.mjs`：26/27；仅 MC5.3 既有基线失败（五年夹具 `clearedEvents=0`，守恒/存读档/批次引用检查均通过，与本轮改动无关）。
- 注：`tests/core.mjs` 与上述业务测试在合并后的 `5f0b639`+测试修订基线上运行。

## 复现

```bash
cd /home/user/frosthold/_worktrees/f4-convergence
node build.mjs
node tests/industrial-warehouse.mjs
node tests/warehouse-prototype.mjs
node tests/warehouse-reserved-index.mjs
node tests/core.mjs
node experiments/diagnose-pop50-heating.mjs --out=/tmp/heating.json
```
