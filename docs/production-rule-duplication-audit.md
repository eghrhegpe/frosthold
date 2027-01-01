# 生产业务规则重复审查（只读研究）

日期：2027-01-01。基线：`0aa5de2`。本轮只读检查调用链、入口分层和其它领域的规则副本；**未修改生产代码**，不扩展测试去重扫描器，不运行完整 Core/Browser。

## 一、拆除守卫调用链确认

### 入口与职责

| 入口 | 位置 | 当前判定来源 | 实际职责 |
| --- | --- | --- | --- |
| 建筑检视面板预检 | `src/31-site-inspector.js:101` | 手写 `blocked` + `$('siteToggle').disabled` | 仅预检并禁用拆除按钮：仓储库存、住宅剩余床位、议事厅 |
| 单栋拆除按钮 | `src/30-bootstrap-input.js:90-99` | `uiGameAction({type:'demolish'})` → GameAPI | 浏览器玩家动作入口 |
| GameAPI 合法动作目录 | `src/61-game-api.js:383-384` | `gameApiDemolishReason(b)` | 给 AI/CLI 列出 `allowed/reasons/reason`，稳定 code 为 `demolish_guard` |
| GameAPI 执行 | `src/61-game-api.js:583-590` | `gameApiDemolishReason` 预检 → `demolishSelected()` | 入口预检后仍走执行层 |
| 单栋执行 | `src/30-bootstrap-input.js:282-288` | `selected.type==='hall'` 早退 + `demolishBuildingCore` | 最终业务校验与 UI 消息 |
| 框选批量报价 | `src/31-placement.js:186-207` | `demolitionBlockReason(b,{houseLoss})` | 批量拆除预检查与退款估算，逐栋累计 `houseLoss` |
| 框选批量执行 | `src/31-placement.js:209-250` | `applyDemolishTiles` → `demolishBuildingCore(b)` | 逐栋重新校验后执行 |
| 最终状态转移 | `src/30-bootstrap-input.js:243-280` | `demolishBuildingCore` 内再次调用 `demolitionBlockReason` | 唯一的实际拆除修改：清空工作站/居民绑定、退回机内原料与携带木柴、退木材、移除建筑/网格占用、改派被拆民居居民 |

### 三处守卫的真实关系

1. **`src/30-bootstrap-input.js:227-233` `demolitionBlockReason(b,{houseLoss})`**：完整规则（空建筑、议事厅、已完工且启用的住宅容量、粮仓/仓库库存）。允许批量框选把已选住宅容量累计到 `houseLoss`，用于判断同一批拆两栋住宅是否会超过剩余床位。
2. **`src/61-game-api.js:350-356` `gameApiDemolishReason(b)`**：独立重写的同一规则，原因字符串逐字相同；没有 `houseLoss`（单栋动作不需要），住宅条件写成内联表达式，和 `isDemolishCapacityHouse` 等价。
3. **`src/31-site-inspector.js:101` 检视面板预检**：只覆盖仓储库存和“房屋可停用/剩余床位”复用 `siteToggle.disabled`，再叠加 `b.type==='hall'`。它不调用 `demolitionBlockReason`，是第三份规则副本；区别是仅控制按钮状态，不是授权依据。
4. **`src/30-bootstrap-input.js:283` `demolishSelected`**：额外 `selected.type==='hall'` 静默早退；属于第四处重复的 hall 例外，执行核心本身也会拦截。
5. **`src/31-placement.js:191`** 与 **`src/30-bootstrap-input.js:244`** 已复用 `demolitionBlockReason`；批量报价传递 `houseLoss`，最终执行会再次校验（合理分层）。
6. `src/61-game-api.js:350` 与 `src/30-bootstrap-input.js:227` 对单栋的检查条件、顺序和返回字符串一致；GameAPI 执行路径实际是“GameAPI 预检 + `demolishBuildingCore` 最终校验”双重校验，而 UI 单栋路径经过 GameAPI 再进核心。

### 结论

**确认存在独立业务规则副本，而非单纯分层。** 合理的分层应保留（预检/合法动作查询只做解释与提前拒绝，最终执行层必须校验），但两处完整规则和一处 UI 预检应共享一个判定谓词。当前如果以后给仓储增加独立种子库存，或修改住宅允许拆除条件，需要同时改 `demolitionBlockReason`、`gameApiDemolishReason`、`31-site-inspector.js` 预检（以及 `demolishSelected` 的 hall 早退），漏改任一入口就会出现“按钮禁用但 AI 允许”或“AI 拒绝但批量拆除允许”的不一致。

## 二、共享拆除判定实施（最小收敛）

已实施：继续以 `demolitionBlockReason(b,{houseLoss})` 作为唯一业务判定，不新增 `demolitionPrecondition`。`61-game-api.js` 删除 `gameApiDemolishReason` 并直接复用；`31-site-inspector.js` 拆除视图直接调用共享函数并保留原面板文案；`30-bootstrap-input.js` 的 `demolishSelected` 移除重复 hall 早退，由执行核心统一拦截（`demolishGuardMessage` 对议事厅仍保持静默）。以下保留原设计记录：

不引入通用规则引擎，只抽一个纯判定函数，保留现有 UI/GameAPI 接口和 reason 文本：

```js
// src/30-bootstrap-input.js（或紧邻 demolishBuildingCore 的同作用域函数）
function demolitionPrecondition(b, {houseLoss = 0} = {}) {
  if (!b) return {ok:false, code:'notFound', reason:'建筑不存在'};
  if (b.type === 'hall') return {ok:false, code:'hall', reason:'议事厅不能拆除'};
  if (isDemolishCapacityHouse(b) &&
      popCap() - houseCapacity(b) - houseLoss < villagers.length)
    return {ok:false, code:'resident_guard', reason:'这栋民居里还住着居民（先建好另一栋民居腾出容量）'};
  if (isStorageBuilding(b) && b.progress === 1 &&
      storedFood(b) + storedFlour(b) > 1e-6)
    return {ok:false, code:'storage_guard', reason:b.type === 'barn' ? '仓库仍有库存' : '粮仓仍有库存'};
  return {ok:true, code:'ok', reason:''};
}
function isStorageBuilding(b) { return !!b && (b.type === 'granary' || b.type === 'barn'); }
```

- `demolitionBlockReason(b, opts)` 保留为兼容包装，返回 `demolitionPrecondition(b, opts).reason`（批量报价、现有测试继续工作）。
- `gameApiDemolishReason(b)` 改为调用 `demolitionPrecondition(b).reason`，保持现有 `blocked` 错误和 `demolish_guard` 原因文本不变。
- `31-site-inspector.js` 预检调用同一谓词（仓储/住宅/hall 由谓词给出），只负责把 `blocked` 渲染文案并设置 disabled；不改变它作为 UI 预检的职责。
- `demolishSelected` 的 hall 早退可删除或保留为防御；`demolishBuildingCore` 继续执行最终 `demolitionPrecondition` 校验后再做唯一的状态转移。
- 不改变 GameAPI 动作 schema、`reason` 字符串、`reasons:['demolish_guard']`，也不改变批量拆除的 `houseLoss` 语义。

### 预期验证（实施后执行）

- 现有 `tests/core.mjs` L1205/L1210/L1215/L1225、`tests/verify_market_r4.mjs`、`tests/verify_market_r5.mjs` 全部原样保留；不删除、不改写断言。
- 复用上一轮 `/tmp` 隔离变异：M2（删除拆除守卫）仍应被 Core L1210 和 R5.2a/b/d 拦截；M1/M3/M4 仍分别被对应 Core/R4/R5 检查拦截，行为表与 `docs/test-storage-dedup-audit.md` 一致。
- 目标文件最小验证：`node tests/verify_market_r4.mjs`、`node tests/verify_market_r5.mjs`、`node tests/balance-contracts.mjs`；完整 Core 留给集成节点。

## 三、其它领域同类规则副本（只读扫描）

按“跨入口行为不一致的可能性 × 规则变更频率 × 漏改成本”排序：

| 风险排序 | 领域 | 已确认副本与位置 | 风险说明 |
| --- | --- | --- | --- |
| 1（已确认、低实施风险） | 拆除守卫 | 30-bootstrap `demolitionBlockReason`、61-game-api `gameApiDemolishReason`、31-site-inspector:101 预检、30-bootstrap:283 hall 早退 | 玩家 UI、AI 合法动作、批量拆除三入口；新增仓储库存类型时三处需同步，否则按钮/AI/批量行为不一致。可先收敛 |
| 2（高） | 人口增长准入 | 50-world-step:122 内联 `villagers.length<popCap() && food>=20 && growthFoodSafe() && allowsGrowth()`；35-hud:16 `growthBlockReason` 重写同一组条件与文案；22-family:338 `familyGrowthConditions` 使用独立常量 `FAMILY_FOOD_MIN=20` / `FAMILY_HEALTH_MIN=50`；46-scenario-engine:62 `admissionPlan` 再做空床/健康/口粮安全准入 | 调整粮食线或健康线要同步 3–4 处；实际生育/迁入判定和 UI/GameAPI 解释可能漂移，影响玩法核心 |
| 3（高） | 仓储剩余容量与交付资格 | 35-hud:44 `storageRoom` 计算 globalRoom；13-p2-food-types:112/189 `food.add`/`flour.add` 内联重复同一 globalRoom 公式；42-harvest:142 `hasRoom` 与 52-lesson-diagnostics:129 重复 `[null,...granaries()].some(storageRoom>=lotDeliveryNeed)`；40-pathfinding:119 与 19-bakery:36 各自变体 | 新增库存种类、调整在途预留/面粉余量或仓容时易漏改；可能导致工人前往无仓位、教程误报“仓位不够”或部分入库 |
| 4（中高） | 运输交付资格 | 42-harvest:137 `hasRoom`、40-pathfinding:119 `stockpileApproach`、52-lesson-diagnostics:123 各自判断食物批次是否有仓可收；`finishLot` 自身再按 `p2.food.add` 实际入库 | 与第 3 项重叠；寻路、派工、提示和结算四处规则可漂移，产生空跑或教程诊断不一致 |
| 5（中） | 生产开工/停工/解释 | 47-production-targets:54 `productionJobOpen` 与 :83 `productionJobStopped` 按建筑类型逐项重写条件（有意的开工/持续差异，但条件重复）；49-economy:337 `jobLimit`、61-game-api:138 `gameApiBuildingBlockers` 再推导停产线/输入/输出/磨坊条件 | 新增配方建筑或调整停产条件要改多处；通常有 `work()` 的最终检查兜底，不会立即错算库存，但会出现 AI/UI 解释与实际派工不一致 |
| 6（中低，解释风险） | 取暖热负荷 | 50-world-step:36 `buildingHeatRate`/`housingHeatRate` 是真实耗柴与全局目标；10-defs-buildings:52 `residentialFuelCapacity`、12c-building-buffers:276 `residentialFuelTarget` 算住宅目标；70-pages:43 `goalState` 仍用 `pop*90*.012` 与 `pop*remaining*.012` 估算 `winterNeed/winterLeft` | 页面备冬警告可能与实际住宅热负荷（保温、空屋、家庭宿舍、衣物系数）不一致；目前主要影响提示，不改真实耗柴 |
| 7（低） | 建造合法性 | 10-defs-buildings:175 `placeBlockReason` + :238 `buildingShortage` 是公共核心；GameAPI `gameApiBuildState`/execute 与 `placeBuilding` 都复用它们；但学校功能开关在 10-defs-buildings:255 与 61-game-api:363 各写一份 | 核心选址/成本判定已单源；新的功能门控若像学校这样复制到多处，会让 UI 预检与 AI 动作目录不一致 |
| 8（低） | 产业配方与需求 | 生产配方集中在 `buildingDefs.*.recipe`（分散在 12/14/18/19/45/49 文件但无平行数值副本）；`47-production-targets`/`jobLimit` 存在按类型 switch。年需求公式在 61-game-api:89 与 31-placement:411 重复；住房预算/页面估算有局部口径 | 当前配方值基本单一来源，主要维护成本是新增建筑需要多点接入，而非两条规则互相冲突；年度需求公式是较小重复，可后续收敛 |

## 四、建议顺序

1. 先实施拆除共享谓词（最小、已有 Core/R5 与 M2 变异证据、保留所有入口测试）。
2. 再评估人口增长准入单源化（影响最大，需先明确普通增长/家庭增长各自阈值和 `admissionPlan` 的真实准入角色，避免改变玩法）。
3. 仓储/运输的剩余容量与交付资格可以合并为一个纯查询 helper；不要改动 GameAPI schema，也不要为此新建框架。
4. 生产、取暖、建造、产业属于后续单领域审查；本轮不进行无依据的大规模重构。

仓储测试去重方向到此结束，不继续删测试。
