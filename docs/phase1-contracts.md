# Phase 1 数据与验证契约草案

> 配套 `docs/banished-remake-plan.md`（下称"规划书"）第 3 节 Phase 1/2。本文只定契约（字段名、数值草案、状态流转、测试编号），不改任何源码/测试；数值以"草案"标记，落地切片时如调整须在提交信息里写明。
>
> 依据的现状源码：`src/10-defs-buildings.js`、`src/25-stockpile.js`、`src/35-hud.js`、`src/45-villager-ai.js`、`src/50-world-step.js`、`src/60-persistence-loop.js`、`src/70-pages.js`、`src/template.html`、`tests/core.mjs`（`HOOK`/`__sim`）、`tests/audit.py`（`SCENARIOS`）。

---

## 1. 资源数据契约表

全局对象：`resources`、`deliveries`（均在 `src/10-defs-buildings.js` 第 3 行初始化，整对象被 `save()` 直接序列化）。

| 字段 | 现状/规划 | 初始值 | 上限 / 消耗规则 | 显示位置 | 存档兼容（`load()`） |
|---|---|---|---|---|---|
| `resources.food` | 现有 | `86` | 产出受 `foodCap()` 限制（`src/35-hud.js`：`150+120×完工farm`）；每人 `0.018/s`，冬季 `0.035/s`（`stepWorld`）；扩张 15、狼袭破门 12、新居民 10 | 顶栏 `#food`；总览页 statCard 与"中央堆场"行 | `d.resources` 整体替换；缺字段时需 `??=` |
| `resources.wood` | 现有 | `72` | 无上限；建筑成本、道路 2/格、`placeBuilding` 用 `reservedWood()` 扣除在建工地预留 | 顶栏 `#wood`；总览页 | 同上；`load()` 会对未完成工地 `materialsInTransit` 回补 `resources.wood` |
| `resources.stone` | 现有 | `28` | 无上限；哨塔 10、清障 +1、开凿 +5 | 顶栏 `#stone`；总览页 | 同上 |
| `deliveries.food/wood/stone` | 现有 | `0` | 只增不减（`tests/core.mjs` 不变量 `deliveriesDown` 守此约束），仅由 `return` 到达堆场/清障时累加 | 总览页"实际交付累计" | `deliveries=d.deliveries||deliveries`；新增子键用 `??=0` |
| `resources.firewood` | Phase 1.1 新增 | `0`（草案；见问题 Q1） | 上限 `firewoodCap()`：草案 `100`（P3 仓库再叠加，见 Q1）；冬季每人 `0.012/s`（规划书示例值，`stepWorld` 中 `winter` 分支扣减，`Math.max(0,…)` 防负）；非冬季不消耗 | 顶栏新增 `<b id="firewood">`（`template.html` `.resources` 内）；总览页 statCard + "中央堆场"行 | `load()`：`resources.firewood ??= 0; deliveries.firewood ??= 0;` 缺省后旧存档可直接读，不迁移 |
| `deliveries.firewood` | Phase 1.1 新增 | `0` | 只增不减；仅 `return` 且 `v.carry==='firewood'` 时累加 | 总览页"实际交付累计" | 同上 `??=` |

补充约定：
- `#firewood` 低柴态沿用 `#food` 模式：`refreshHUD()` 中 `resources.firewood<阈值`（草案：冬季且 `<5`，或任意季节 `<5`，见 Q2）时设 `dataset.low='1'`；CSS 复用 `#food[data-low="1"]` 的红色规则，写成 `#food[data-low="1"],#firewood[data-low="1"]`。
- 规划书 1.1 验收提到 `document.body.dataset.firewoodLow`：建议在 `refreshHUD()` 同步写 `document.body.dataset.firewoodLow = low ? '1' : ''`（无低柴时 `delete`），供 audit 与 core 的 stub 断言。
- `syncStockpile()`（`src/25-stockpile.js`）当前遍历 `['wood','food','stone']` 且只建了 3 个 `InstancedMesh`；Phase 1 契约：`firewood` 暂不新增堆场实例（避免改变 draw calls 基线），只加 HUD/总览数字；如后续要画柴堆需走独立切片并接受 `profile.py` 基线变化。
- `save()`/`load()` 的离线结算（`netFood`）只算食物，**不**为 `firewood` 生成离线产出或扣减；离线期间木柴保持原值（与木材"离线不凭空生成"同一原则）。

---

## 2. 建筑定义契约表

`buildingDefs` 字段固定为 `{label,cost,w,d,desc,jobs}`；`placeBuilding` 只读取 `cost.wood/stone/food`，`materialsRequired=def.cost.wood||0`（工地配送只运木材）。**Phase 1/2 新建筑成本只允许用 `wood`、`stone`（或 `food`），不得引入"用 firewood/ore 当建造成本"**，否则要同步改 `placeBuilding` 的扣费与 `assignIdle` 的配送逻辑。

### 2.1 现有 5 种（照抄 `src/10-defs-buildings.js`）

| id | label | cost | w×d | jobs | 备注 |
|---|---|---|---|---|---|
| `house` | 民居 | wood 25 | 2×2 | 0 | 完工后 `popCap()+3`（`src/35-hud.js`） |
| `farm` | 农田 | wood 20 | 3×3 | 2 | 6 s 周期，`6×SEASON_YIELD[seasonIndex]` 食物（`SEASON_YIELD=[0.8,1.3,1.2,0.3]`），计入 `foodCap()` |
| `lumber` | 伐木场 | wood 30 | 2×2 | 2 | 放置需 2.8 格内有森林；`nearestJob` 额外要求 4.8 格内有未伐树；6 s 周期产 4 木（同时 `fellNearestTree`） |
| `watch` | 哨塔 | wood 35, stone 10 | 2×2 | 0 | 9 格内自动射击，3 dps |
| `hall` | 议事厅 | `{}` | 3×3 | 0 | 不可拆除 |

### 2.2 Phase 1/2 规划新增（草案，成本/周期与现有 10–35 木、6 s 风格对齐）

| id | label | cost | w×d | jobs | 周期 | 投入→产出（每次完工） | 放置限制（`canPlace` 追加） | 切片 |
|---|---|---|---|---|---|---|---|---|
| `woodcutter` | 劈柴场 | wood 15 | 2×2 | 1 | 6 s | 2 wood → 4 firewood（开工时库存 wood<2 则空转并 `message` 提示） | 无（任意可建地块） | 1.1 |
| `gather` | 采集小屋 | wood 10 | 2×2 | 1 | 6 s | 无投入 → 3 food × 季节系数草案 `[1,1,1,0.6]`（见 Q3） | 以建筑中心为圆心半径 4 格内 ≥3 个 `type==='forest'` 且未被 `removedForest` 移除的树 | 1.3 |
| `mine` | 矿场 | wood 20, stone 10 | 2×2 | 1 | 6 s | 无投入 → 1 ore（不消耗岩石地块，草案；见 Q4） | 半径 2 格内存在 `type==='rock'` 地块 | 2.1 |
| `blacksmith` | 铁匠铺 | wood 25, stone 10 | 2×2 | 1 | 6 s | 2 ore + 1 wood → 1 tool | 无 | 2.1 |
| `hunter` | 狩猎小屋 | wood 15 | 2×2 | 1 | 6 s | 无投入 → 2.5 protein + 1 leather | 同 `gather` 的森林邻接规则（半径 4 格 ≥3 棵树） | 2.4 |
| `school` | 学校 | wood 30, stone 10 | 3×3 | 1 | — | 无直接产出；16 岁以下儿童入学，毕业 `educated=true` | 无 | 3.1 |
| `tailor` | 裁缝铺 | wood 25 | 2×2 | 1 | 6 s | 2 leather 或 2 wool → 1 clothes | 无 | 3.3 |
| `barn` | 仓库 | wood 30, stone 10 | 3×3 | 0 | — | 无产出；提高资源上限（`firewoodCap()/foodCap()` 等，见 Q1） | 无 | 3.4 |
| `market` | 市集 | wood 30, stone 15 | 3×3 | 1 | — | 半径 8 格内居民可取多品类食物，影响 `health/foodCap` 覆盖统计 | 无 | 3.4 |

通用约束：
- `makeBuilding(type,…)`（`src/10-defs-buildings.js`）目前只对 `farm`、`watch` 分支建模，其余都落入 `else` 通用小屋；Phase 1.4 需为 `woodcutter`、`gather` 各加一个 `else if` 体块分支，且**不得**改变现有 5 种的分支顺序与几何参数（避免截图基线变化）。
- 新建筑都必须能在 `placeBuilding` 的 `builtings.push(b)` 对象结构下工作（`workers/deliveryWorkers/staffLimit/...`），拆除退款规则维持 `30-bootstrap-input.js` 现状：未完工退 `materialsDelivered`，完工退 `Math.floor(cost.wood*0.35)`（新建筑自动继承，不写特例）。
- 建造条 `#buildbar`（`src/template.html`）新增按钮：`<button data-build="woodcutter">🪓 劈柴场 · 15木</button>`、`<button data-build="gather">🍄 采集小屋 · 10木</button>`；`src/70-pages.js` 的 `build` 页"新建建筑"列表 `[['house',…],…]` 需同步追加行。

---

## 3. 村民状态机契约

现状（`src/45-villager-ai.js` `stepVillagers`）：`VALID_STATES`（`tests/core.mjs`）= `idle / toWork / working / toBuild / building / clearingSite / toSupply / toSite / return / toRock / workingRock`，全部由 `sendVillager(v,x,z,state,job)` 切换；`v.carry` 取值 `null | 'food' | 'wood' | 'stone'`，`v.carryAmount` 为携带量。

### 3.1 扩展到 `firewood` 的最小改动点（只列函数/变量名）

| 位置 | 现状 | Phase 1 契约 |
|---|---|---|
| `stepVillagers` → `working` 分支 | `if(v.job.type==='lumber'&&!fellNearestTree(...))`，否则 `v.carry = v.job.type==='farm'?'food':'wood'`，`v.carryAmount = …` | 改为按 `v.job.type` 分派：`farm`→`food`（`6*SEASON_YIELD[seasonIndex]`）；`lumber`→`wood` 4；`woodcutter`→先判 `resources.wood>=2`，成立则 `resources.wood-=2`、`v.carry='firewood'`、`v.carryAmount=4`，不成立则 `v.wait=0`、保留岗位、`message('劈柴场缺少原木…')`、不进入 `return` |
| `stepVillagers` → `return` 分支 | `food` 受 `foodCap()` 钳制；`wood` 硬编码 `+=4`；`stone` 读 `v.carryAmount||5` | 新增 `else if(v.carry==='firewood'){const amt=v.carryAmount||4;const gain=Math.min(amt,Math.max(0,firewoodCap()-resources.firewood));resources.firewood+=gain;deliveries.firewood=(deliveries.firewood||0)+gain}`；入账发生在"到达堆场（`sendVillager(v,1.8,1.8,'return',v.job)` 路径走完）"这一 tick，之后清 `carry/carryAmount/cargo.visible` 并解绑 `v.job` |
| `working` 完工时 `cargo` 可见性 | 只切 `cargo.children[0..2]`（0 原木、1 粮袋、2 石块） | 契约：`firewood` 复用 `cargo.children[0]`（原木模型代表柴捆），不新增实例；若要做独立柴捆模型另开表现层切片 |
| `nearestJob`（`src/45-villager-ai.js`） | `if(b.type==='farm'||b.type==='lumber')` | 抽为共享派生判断（建议函数名 `isProductiveType(type)`，放在 `10-defs-buildings.js` 以便 `45` 与 `70` 共用），白名单扩展为 `['farm','lumber','woodcutter','gather', …]`；`lumber` 的 4.8 格树检查保留，`gather`/`hunter` 可选加同款树检查（与 `canPlace` 一致即可） |
| `70-pages.js` → `build` 页 `productive` | `['farm','lumber'].includes(b.type)`，文案 `b.type==='farm'?…:'消耗附近有限树木…'` | 改用 `isProductiveType(b.type)`，并为 `woodcutter`/`gather` 补专属说明文案（`woodcutter`："2 原木 → 4 木柴"） |
| `70-pages.js` → `people` 页 | `staffed` 过滤 `b.type==='farm'||b.type==='lumber'`；`assigned` 过滤 `['farm','lumber'].includes(v.job.type)` | 两处都改用 `isProductiveType`；`states` 映射表无新状态（`working`/`return` 复用） |
| `70-pages.js` → `overview` 页 | statCard 4 张、堆场行、交付累计行 | 堆场行追加 `${Math.floor(resources.firewood)} 木柴`；交付累计追加 `木柴 ${Math.round((deliveries.firewood||0)*10)/10}`；低柴红条与 `#food` 低粮条同款结构 |
| `35-hud.js` → `refreshHUD` | 更新 `#food/#wood/#stone/#pop`，`#food` 低粮标记 | 增加 `$('firewood')` 更新与 `#firewood` 低柴标记 + `document.body.dataset.firewoodLow` |
| `50-world-step.js` → `stepWorld` | `winter` 只加食物消耗 | `const winter=seasonIndex===3;` 之后增加 `if(winter) resources.firewood=Math.max(0,resources.firewood-Math.max(0,villagers.length)*dt*0.012)`（无柴时的惩罚另见 Q2，必须在同一处判定并用同一个 `winter` 变量） |
| `60-persistence-loop.js` → `load` | `resources=d.resources||resources; deliveries=d.deliveries||deliveries;` | 其后补 `resources.firewood??=0; deliveries.firewood??=0;`（若加 `firewoodCap` 相关字段同理 `??=`）；`save()` 无需改（整对象序列化） |
| `tests/core.mjs` `HOOK` / `makeInvariantChecker` | 不变量只检查 `['food','wood','stone']`；`VALID_STATES` 已含 11 态 | 后续切片（非本文件）应把 `firewood` 加入不变量有限/非负检查与 `deliveriesDown` 检查、上限 `≤firewoodCap()`；若 `new type` 复用既有状态则 `VALID_STATES` 不改 |

---

## 4. 验证契约

### 4.1 core（`tests/core.mjs`）编号

现有编号：T0.1 构建一致性、T1.1–T1.4、T2.1–T2.5、T3.1–T3.3、T4.1–T4.6、T5.1–T5.3、T6.1–T6.2、T7.1，共 25 项。规划新增：

| 切片 | core 编号 | 断言要点 |
|---|---|---|
| 1.1 木柴 + 劈柴场 | `T8.1` | 免费放置 `woodcutter`（`placeBuilding(...,true)`）、`fast(60)` 后 `resources.firewood>0` 且同期 `wood` 相对无劈柴场对照组净减少 `2×完成周期数`（注意 lumber 也在产木，断言用 `deliveries.firewood>0` + 守恒式或先停 lumber） |
| 1.1 木柴上限/非负 | `T8.2` | `resources.firewood` 在长跑后 `0≤v≤firewoodCap()`、`deliveries.firewood` 单调不减；`resources.firewood=0` 时 `stepWorld` 不产生负值 |
| 1.2 冬季消耗 | `T8.3` | `seasonIndex=3`、5 居民、无劈柴场，`fast(10)` 后 `firewood` 下降约 `5×0.012×10=0.6`（容差 0.05）；非冬季 `firewood` 不因时间下降 |
| 1.3 采集小屋 | `T8.4` | `canPlace('gather',…)` 在森林旁为 `true`、在半径 4 格无树（或树<3）的荒地为 `false`；放置并 `fast` 后 `deliveries.food` 增加、单次 `carryAmount` 符合季节系数（春/夏/秋 3，冬 1.8） |
| 1.4 存档兼容 | `T8.5` | 手工构造不含 `firewood` 的旧存档对象写入 `localStorage` 后调用 `load()`，`resources.firewood===0`、`deliveries.firewood===0` 且无异常 |
| 2.1 工具链 | `T9.1 / T9.2` | 规划书已定名：无工具产能下降、铁匠铺后恢复；工具损耗 |
| 2.2 食物品类 | `T9.3` | 规划书已定名：品类和≈总食物 |
| 2.3 健康/幸福 | `T9.4` | 规划书已定名 |
| 2.4 狩猎小屋 | `T9.5` | 规划书已定名：产 protein + leather |

### 4.2 audit（`tests/audit.py` `SCENARIOS`）编号

**现状冲突必须先记一笔**：`s16` 已被 `scenario_seasonhint`（总览页当季提示）占用，规划书 1.2 写的"s16 冬季低柴"与 5.1 的"s16 当季提示"其实是同一编号；`s17` 又被 3.4 的市集占用。契约：**新场景编号从当前最大号之后顺延，并在 `SCENARIOS` 字典登记**，落地时以 `tests/audit.py` 实际的 `SCENARIOS` 键为准，不要覆盖已有 `s16`。

| 切片 | 建议 audit 场景 | 断言要点 |
|---|---|---|
| 1.1/1.2 冬季低柴 | 新增 `s17`（`scenario_firewood`） | `gameSpeed=0`；切 `seasonIndex=3`、`resources.firewood=0`、`refreshHUD()`、`renderPage()` 后：`#firewood[data-low="1"]` 存在且计算色为低柴红、`document.body.dataset.firewoodLow==='1'`、总览页出现"木柴告急"红条；设 `resources.firewood=40` 后标记与红条消失、无 page error |
| 1.4 建造条与模型 | 扩展 `s3`/`s9`（或新增 `s18`） | `#buildbar [data-build="woodcutter"]`、`[data-build="gather"]` 存在；点击进入放置模式；`placeBuilding` 成功后 `buildings` 数量 +1；`build` 页列表出现两项；截图人工看模型 |
| 2.4 狩猎小屋/2.x | 顺延 `s19` 起 | 按切片落地时登记 |
| 3.4 市集/仓库 | 顺延（规划书写 s17，实际按登记号） | `foodCap`/覆盖居民数变化 |

### 4.3 "应否改 golden"判断规则（`tests/golden.json`，T6 `scriptedRun`）

1. **纯新增字段/建筑且不进入 `scriptedRun` 行动序列** → 不应改 golden 数值。但若在 `golden` 对象里新增 `firewood/deliveries.firewood` 字段，属于 schema 变化，需单独一次 `node tests\core.mjs --update-golden` 并确认除新字段外所有旧字段 diff 为空。
2. **会改变既有模拟路径的规则**（典型：1.2 若做"冬季无柴→食物消耗加倍"）→ 3 年脚本必然经过冬季、`food` 会变，属**有意数值变更**：只允许在对应切片的单独提交里更新 golden，提交信息写明"golden 有意更新：food/deliveries 因无柴惩罚变化"，并在 PR 说明里贴 diff；不得和其他无关切片混在同一次 golden 更新里。
3. **禁止用 `--update-golden` 掩盖回归**：若 diff 出现在 `wood/stone/pop/buildings/villagerStates/removedForest/roads/owned` 等与本次切片无关的字段，先当 bug 查。
4. 任何切片不得新增 `stepWorld`/`stepVillagers` 默认路径上的 `rnd()` 调用；新玩法若需随机，必须走独立分支且仅在对应建筑/状态激活时调用，并在切片提交信息里声明"rnd 调用序列是否变化"。
5. `tests/core.mjs` 的 `makeInvariantChecker` 在加 `firewood` 不变量前，T5 fuzz 里新建筑类型不应被随机加入 `types` 数组，避免 fuzz 行为漂移；加入须与不变量扩展同提交。

---

## 5. 待确认问题清单（实现前拍板）

1. **Q1 木柴上限与仓库挂钩方式**：`firewoodCap()` 草案是固定 100，P3 的 `barn` 再加多少（每座 +100？还是按比例 +50%）？旧存档读入时若 `firewood>新上限` 是否像 `food` 一样钳制（`demolish` 已有 `spoiled` 先例）？初始 `firewood` 给 0（逼玩家造劈柴场）还是给 20（第 1 年冬天不至于立刻告警）？
2. **Q2 冬季无柴的后果**：规划书 1.2 写"先做告警 + 食物消耗加倍惩罚，冻死减员放 1.2"——"食物消耗加倍"是仅作用于 `stepWorld` 的 `0.035→0.07`，还是在 `winter` 分支另加一份 `villagers.length*dt*0.035`？惩罚判定用"库存 `firewood<=0`"还是"本 tick 实际扣不到柴"？低柴告警阈值取固定 5，还是按人口算（如 `villagers.length*0.5`）？**此问题直接决定 T6 golden 是否要更新（见 4.3 规则 2）。**
3. **Q3 采集小屋季节系数**：规划书写"不受季节系数（或冬 0.6）"。草案取 `[1,1,1,0.6]`（冬季 1.8 食物/周期，略高于农田冬季 1.5）；另一种是全年恒定 3。选哪个？是否需要独立常量 `GATHER_YIELD` 而非复用 `SEASON_YIELD`（避免改 `SEASON_YIELD` 波及农田与 s16 文案断言）？
4. **Q4 矿场是否消耗地表岩石**：`mine` 每次产出 `ore` 是否要 `removeBoulder` 掉一个岩石地块（资源枯竭，与现有"碎石不会再生"一致），还是像 `lumber` 只查附近树、不删地块，只在外围无岩石时停产？另：`ore/tools/leather/clothes` 初期是否全部无上限，还是 `tools` 也设上限并显示在顶栏（顶栏宽度 5→8 项在移动端 `@media(max-width:520px)` 会挤）？
5. **Q5 工具损耗速度基准**：规划书 2.1 写"工具缓慢损耗"，需要定一个可写进 T9.2 的基准：例如每完成 20 个生产周期消耗 1 工具（按工人数还是按建筑数计）？无工具效率 ×0.65 是否作用于 `woodcutter/gather/blacksmith` 全部生产岗位（含 `farm/lumber`）还是仅新建筑？
6. **Q6 新建筑 HUD/顶栏与性能基线**：顶栏最终资源项数（加 `firewood` 后 5 项 + 人口 = 6 格，是否在 `520px` 宽度下换行或隐藏图标）？`profile.py` 的 draw-call 基线（当前 82）在加入采集小屋/劈柴场新模型后允许的浮动范围是多少（是否以"仍 ≤100"作为 Phase 1 通过线）？`gather/woodcutter` 的树检测半径 4 格用切比雪夫距离还是欧氏距离（现有 `canPlace` 对 lumber 用的是欧氏 `<2.8`）？