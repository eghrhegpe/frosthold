# 04 物资守恒与状态机只读盘点 + 狩猎独立配方扩展（2027-01-01）

## 结论
通用守恒规则能替代“逐产业配方/物资守恒”断言，但不能替代行为与状态机测试（`verify_*.mjs` 10 个文件约 3.2k 行、344 个 `check` 覆盖住房/家庭/学校/早霜/市集/贸易/岗位元数据/事件目录等）。不引入统一守恒框架，保持 `economy-conservation.mjs` 与 `material-conservation.mjs` 两份互补测试独立。

## 已有实现（避免重造）
- `experiments/economy-accounting.mjs`：从原始字段独立构造 9 资源（food/flour/firewood/tools/clothes/wood/ore/leather/stone）快照，不读 `p2.flour.total()` 或生产统计聚合；独立常量配方 oracle `expectedRecipe` 原先覆盖 `woodcutter/blacksmith/tailor/bakery/mine/stonePit` 6 个岗位，并带地下石源单格递减校验。
- `tests/economy-conservation.mjs`：EC4 独立配方正负控（注入超产/偷扣被拒）；EC3 五年逐 tick 守恒、批次引用、施工在途/携带、仓储分区、`foodTypes` 投影、年末存读档守恒。
- `tests/material-conservation.mjs`：木材/矿石/皮革独立快照与施工清障/完工/拆除回收/未完工工地/`finishLot`/读档守恒。
- 发现 `tests/economy-conservation.mjs` 顶部口径注释仍写旧的生产聚合 `p2.flour.total()` / `buildingInputTotal()`，与实际 `snap()` 实现不符；已改成原始字段口径说明。

## 缺口与边界
- EC3 长期模拟中非 exact 岗位仍使用 `addEvent(ev, r.expected ?? r.actual)`：守恒测试抓搬运/重复入账/存读档泄漏，但抓不到这些岗位自身产量算错。
- 剩余可做固定配方独立 oracle 的岗位评估：
  - `hunter`：`work()` 产出 `food=2.5*p2.yieldMult`、`leather=food/2.5`，在鹿群可用时是精确固定配方；本次新增。
  - `gather`/`mill`/农田：产出受采集余量、磨坊 batch/原料余量、作物与倍率影响，不适合直接套 `expectedRecipe(type, ok, multiplier)` 常量表；暂不强行纳入，避免制造假精确。
- `material-conservation.mjs` MC1.1~1.3 与 EC4 精确配方在 woodcutter/blacksmith/tailor 上有重叠；按既定经验保留两份互补测试，不合并。

## 本次改动
1. `experiments/economy-accounting.mjs`
   - `EXACT_JOBS` 增加 `hunter`。
   - `expectedRecipe('hunter', ok, multiplier)`：成功时 `food = 2.5*multiplier`、`leather = 1*multiplier`（按 6 位小数对齐 `diffSnap`）。
   - `observeJob` 对 `hunter` 取 `sim.p2.yieldMult(v,b)` 作为前置倍率契约（不读产出批次）；`woodcutter/mine` 仍用 `p2.nonToolYieldMult`，其余固定 1。
2. `tests/economy-conservation.mjs`
   - 修正顶部口径注释。
   - EC4 增加 `hunter` 正例（成功产出与独立常量一致）与负控（`injectExtraDropForTest('hunter', .5)` 必须 `!matched`）。

## 验证结果
- `node tests/economy-conservation.mjs --quick`：`ECONOMY-CONSERVATION-QUICK: 70/70 passed`（含新增 EC4 recipe hunter、EC4 negative 狩猎额外产0.5肉被独立配方拒绝）。
- `node tests/economy-conservation.mjs`（全量五年）：`76/77 passed`；唯一失败为 **基线已存在** 的 `EC3.3`（干净基线同样 `74/75` 失败）：最新远端主线 `49b2fef` 改用共享鹿群狩猎状态后，五年夹具中 `hunter` 未被实际派工（`byType` 无 hunter）；与本次改动无关，本次新增的 hunter 配方正例/负控在 EC4 快速层通过。`EC3.2` 守恒、`EC3.7` 独立 oracle 均通过（`recipeBad=0`）。
- `node tests/balance-contracts.mjs`：`BALANCE-CONTRACTS 6/6` 通过；`node tests/labor-ledger.mjs`：通过（无 recipeFailures/unknown）。

## 风险
- 全量五年测试当前在本地/干净基线共有 EC3.3 失败，需要单独处理鹿群派工覆盖，不应把本提交当作 economy-full 已绿。
- `hunter` 正向精确断言依赖夹具中存在可猎鹿群；若未来世界初始化变化导致无鹿群，EC4 hunter 会成为显式失败而不是静默跳过。
