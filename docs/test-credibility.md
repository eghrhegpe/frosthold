# Frosthold 测试可信度升级

目标不是增加更多断言，而是让测试对游戏规则有独立证明力：契约证明规则是什么，行为证明操作结果，不变量证明任何状态都不能违反底线，性质证明一类输入下公式恒成立，回归基线证明已验收玩法没有意外漂移。五类测试不能互相替代。

## 已落地（Phase T1）

- **T32 独立期望公式**：五年挑战木柴目标不再与 `lessonFuelTarget()` 比较（它只是 `productionTargets()` 的包装），改为从 `SCENARIO.policies.production.fuel` 与当前人口/季节手工推导，同时覆盖春季与冬季剩余时长。
- **Golden 双向键比较**：`compareGolden` 递归比较对象键集合与数组下标；运行结果新增字段、缺失字段、值变化都会报叶子级 diff。T6.3 用合成输入验证比较器本身。
- **五年挑战黄金基线**：`tests/challenge_golden.json` 保存 seed 11/3/19 完整 5 年结果，`core.mjs` T6.4 自动跑三组并逐字段比对；仅显式 `--update-challenge-golden` 时更新。精确基线用于挑战平衡/胜负回归，不是设计参数来源。
- **资源账本不变量**：
  - 资源数值有限且非负（food/wood/stone/firewood/ore/tools/rawGrain/leather/clothes 中存在者）；
  - foodTypes 四项之和与 `resources.food` 一致（容差 0.02）；
  - `deliveries` 任意键只增不减；
  - 木材预留账本：`woodPolicy.available()`、`reservedWood()`、玩家保留均为非负有限，且承诺+保留 ≤ 库存；
  - 地面批次 `amount` 非负、`reserved` 不超过批次量、批次与认领村民互相引用一致；
  - 工地 `materialsDelivered + materialsInTransit ≤ materialsRequired`；
  - 村民携带量非负。
- **批次一次性结算跟踪**：`trackSettlements()` 包装 `finishLot`，每次普通批次结算校验“交付账本增量 = 批次减少量（含皮革拆分）”；移除的批次不能被再次结算；部分结算时剩余量必须留在 `groundLots`。T5/T6 要求至少发生一次结算且零错误。
- **T10.2 存档往返**：改为新开同种子世界读入存档，比对持久状态投影（资源、交付、时间、建筑、批次、地块、人口/安家时间/岗位），并验证再次存读档除 `savedAt` 外逐字段幂等；读档瞬态认领不参与比较。

## 资源流转模型（断言前的所有权约定）

| 账户 | 字段 | 说明 |
|---|---|---|
| 自由库存 | `resources.*` | 已入库且可花费的资源；木材对外可用额还要扣保留与承诺 |
| 玩家保留 | `resources.woodReserve` | 只限制玩家花费，紧急支出可绕过 |
| 工地承诺 | `building.materialsInTransit` / `materialsDelivered` / `materialsRequired` | 运输中已从自由木材扣除但未交付；交付后进入工地已交付，不再回库存（拆除按规则退款） |
| 地面/在途批次 | `groundLots[*].amount`、`reserved`、`worker`、村民 `carry/carryAmount` | 批次是实物；`finishLot` 时按实际入库量 `gain` 冲减 `amount` 并累加 `deliveries` |
| 累计交付 | `deliveries.*` | 只增不减；读档不补发离线收益；用于订单/统计，不能与库存重复相加 |
| 消耗/转化 | 生产输入、取暖、口粮、工具磨损 | 生产配方：2 矿 + 1 木 → 1 工具；木柴 2 木 → 4 柴；原粮经手磨/水磨转口粮 |

允许撤销的转移：`cancelDelivery` 将携带中的工地木材退回自由库存并扣减工地 `materialsInTransit`；拆除/取消任务按既有规则退款。任何撤销必须同时减少源账户、增加目标账户，且不能重复退款。

## 已落地（Phase T2）

- **T45 生产目标性质测试**：固定随机种子 500+500 组输入，验证自由经营/五年挑战下库存↑缺口不增、在途↑缺口不增、缺口非负、矿石=2×缺口、已交付与在途各只抵扣一次、冬季剩余时长单调。失败会打印对应输入样本。
- **T34 行为探针**：用“调用 `productionTargets` 即抛错”的探针替换精确调用次数断言；农田/采集/护林不触发，矿场/铁匠铺必须依赖生产目标，未来加缓存不会误报。
- **建筑测试分层**：`tests/building_parts.py` 不再断言组合网格数恰好 13，只要求六个组合部件全部挂载且各有可视网格；`tests/building_composition.py` 不再把 944 三角/79 网格作为正确性条件，改为有效模型、四向旋转几何统计一致、占地与高度轮廓；外观 PNG 哈希由 `test_building_baseline.py` 独立回归；空间碰撞/连接由 `tests/building_geometry.py` 的离线三角面 SAT 审查负责。

## 已落地（Phase T3 第一批）

- **测试侧只读账户快照**：`captureAccountProjection()` 汇总库存、`foodTypes`、粮仓 `foodStock/rawGrain`、机内原粮、地面批次、交付累计，只用于事件级对账，不参与运行时经济计算。
- **T46.1 共享容量多仓入账**：修复 `p2.food.add` 在多仓循环中重复使用未扣本次 `gain` 的全局余量，并统一扣除原粮/机内原粮/在途预留；修复前同一输入可让 `food+rawGrain+millGrain` 超过 `foodCap`（390 容量入至 410），修复后精确停在共享余量 40。
- **T47.1 / T47.2 口粮回滚原子性**：旅商/贸易站部分入账失败时按操作前快照恢复四个 `foodTypes` 与各粮仓 `foodStock`，再退输入资源；修复前旅商会把 10 蔬菜回滚成 10 谷物，贸易站会退款皮革却留下部分口粮。
- **T48.1 / T48.2 水磨完整转化**：分段验证粮仓或中央堆场原粮 → 去磨坊批次 → 机内原粮 → 成品地面批次 → `foodTypes.grain` 与 `deliveries.food`，逐笔对账，且内部供料不误增 `deliveries.rawGrain`。
- **T49.1 / T49.2 磨坊拆除与在途原粮**：验证机内原粮拆回地面原粮批次、在途原粮批次改判普通原粮入库，不丢失也不重复。
- **T50.1 手磨完整转化与部分交付**：验证原粮扣减、成品地面批次、容量不足时部分入库与余量保留后再入账。

## 后续（Phase T3）

- UI 文案契约集中管理，与玩法状态断言分离（T12.3 系列逐字文案断言改为独立文案契约/快照）。
- 若需要，再把 `building_parts.py` 的静态“建筑→零件”清单改为自动发现，只保留“共享零件被多栋建筑复用”的约束。
