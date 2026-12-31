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

## 后续（Phase T2+）

- 生产目标性质测试（随机可复现输入：库存↑缺口不增、在途↑缺口不增、缺口非负、库存+在途达目标归零、订单需求不超过总需求、矿石=2×工具缺口）。
- T34 去白盒化：以“非生产岗位不触发生产目标计算”的行为/抛错探针替代精确调用次数。
- 建筑测试分层：几何结构/空间碰撞不变量与 PNG 外观基线分离，剥离对 944 三角/79 网格/组合网格数的正确性依赖。
- UI 文案契约集中管理，与玩法状态断言分离。
