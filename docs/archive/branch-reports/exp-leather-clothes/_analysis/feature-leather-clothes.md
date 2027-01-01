# P2-1 候选评估：皮革→衣物全局配方（不做逐人穿衣）

> 分支 `exp/leather-clothes`（从 `main` 1bcc564 检出），仅读源码/文档 + 本文件。行号基于本 worktree。
> 结论性质：静态可核实的工程评估 + 待实验的平衡假设；未跑多 seed、未开浏览器、未跑 audit.py。

**一句话结论：值得做，但建议以「裁缝铺建筑 + 全局衣物覆盖率标量」落地（路径 a 的轻量版），先只接冬季减柴/温暖修正；它是"皮革出口"而非真正的新决策，除非补上衣物磨损/第二出口，否则玩家仍只是在自动清库存。若 P0-1 缺柴硬后果未落地，优先贸易出口或继续观察。**

---

## ① 新增/替换什么：两条路径的落点对比

### 现状契约（先对齐）

- 皮革产出：狩猎小屋每周期 `2.5 protein + 1 leather`，周期 6s（`src/14-p2-hunter.js:15`）；皮革作为**侧挂货物** `l.leather` 随食物批次搬运，送达时在 `finishLot` 单独入账（`src/42-harvest.js:77-80`），不走 `l.kind` 的通用 `resources[key]` 分支（`src/42-harvest.js:63-75`）。
- 初始/迁移：`resources.leather`、`deliveries.leather` 缺省 0（`src/14-p2-hunter.js:3-4,42-45`）；总览一行「狩猎与皮革 · 皮革 X」（`src/14-p2-hunter.js:39`）。
- 库存口径：`resources` 初始只有 food/wood/stone/firewood/rawGrain（`src/10-defs-buildings.js:4`），皮革是 P2 追加的**独立物理标量**；食物四品类（grain/vegetable/protein/fruit）是另一套守恒账（`src/11-p2-hooks.js:34-43`）。衣物**不应**并入 `foodTypes`。
- 冬季结算：食物 `villagers.length*dt*(冬?0.035:0.018)`（`src/50-world-step.js:27`）；柴 `winter ? villagers.length*dt*0.012 : 0`（`src/50-world-step.js:28`，**硬编码、无钩子**）；随后 `p2.wellbeingStep(dt)`（`src/50-world-step.js:29`）。
- 温暖/幸福目标：`warm = !winter || firewood>0`；幸福 = `70 + (warm?10:-25) + (tools?5:-15) - breach20`（`src/15-p2-wellbeing.js:59-68`）。**健康目标只由营养率与断粮决定，没有温度项**（`src/15-p2-wellbeing.js:66`）。
- 既有规划已留契约：`docs/phase1-contracts.md:75`「tailor 裁缝铺，wood25，2×2，1 岗，6s，2 leather 或 2 wool → 1 clothes，无邻接，Phase 3.3」；`docs/banished-remake-plan.md:256`「`clothes` 资源 + `tailor` 建筑（1 岗），2 皮革或 2 羊毛→1 衣物；冬季有衣居民耐寒阈值 +30%」；`docs/banished-remake-plan.md:21`「衣物提升抗寒阈值，让木柴缺口有缓冲层」。

### 路径 a（推荐）：新增「裁缝铺」，但效果用全局覆盖率标量

全部接线可在**一个新 P2 切片文件**内完成（编号取 `src/` 未占用号，拼接顺序须在 `11-p2-hooks.js` 之后、`20-` 之前；`build.mjs` 若为显式文件清单需同步加一行，实现时确认），模板就是铁匠铺 `src/12-p2-tools.js`：

| 关注点 | 落点（文件:行号 / 函数 / 字段） |
|---|---|
| 建筑定义 | `Object.assign(buildingDefs,{tailor:{label:'裁缝铺',cost:{wood:25},w:2,d:2,desc:…,jobs:1}})`，仿 `src/12-p2-tools.js:28-31`。无需改 `src/10-defs-buildings.js:3`。 |
| 岗位/周期 | `p2.jobs.tailor={canAssign:()=>true, work(v,b){…}}`，仿 `src/12-p2-tools.js:97-106`：开工条件 `resources.leather>=2`（可加 `resources.wood` 等，按契约为纯皮革）；先扣输入 `resources.leather-=2`，再 `dropGoods(v,b,'clothes',1)`。`p2.jobs` 注册后自动成为生产工种、自动招工、`work` 返回 true 后由共享层调 `p2.afterCycle`（`src/45-villager-ai.js:393-394`；钩子说明 `src/11-p2-hooks.js:17-28`）。 |
| 衣物入库 | `dropGoods(…,'clothes',…)` 后，通用 `finishLot` 分支 `resources['clothes']+=gain; deliveries.clothes+=gain` 自动生效（`src/42-harvest.js:63-75`），**不需要**像皮革那样特殊侧挂（`src/42-harvest.js:77-80` 是为 `carryLeather` 单列）。前提：`clothes` 不是 food/rawGrain/tools，走 else 分支；搬运/仓容按普通物资（非食物、无仓容上限，与 ore/leather 一致）。 |
| 库存字段 | `resources.clothes`（物理件数，下限 0、建议设上限，见②）+ `deliveries.clothes`（只增累计）。**不进 `foodTypes`**。派生覆盖率：`p2.clothesCoverage=()=>clamp((resources.clothes??0)/Math.max(1,villagers.length),0,1)`；若以后做耐久，另加 `resources.clothesWear`（仿 `toolWear`，`src/12-p2-tools.js:24,111-118`），本期可不做。 |
| 旧存档迁移 | 文件顶部 `resources.clothes=resources.clothes??0; deliveries.clothes=…??0`，并在 `p2.afterLoad` 内 `clamp`（仿 `src/12-p2-tools.js:132-143`、`src/14-p2-hunter.js:42-45`）。读档时 `resources` 被整体替换（`src/60-persistence-loop.js:3`），`p2.afterLoad` 在 `src/60-persistence-loop.js:19` 统一执行；**无需存档版本号**，缺字段即回填。 |
| 总览一行 | `p2.pages.overviewLines.push(()=>\`衣物 · 成衣 ${…}（覆盖 ${Math.round(coverage*100)}%）\`)`，仿 `src/14-p2-hunter.js:39`、`src/12-p2-tools.js:129`。渲染在 `src/70-pages.js:24` 的 `${p2.overviewExtraHtml()}`（`src/11-p2-hooks.js:98`），追加在「中央堆场」行之后，不改原行。 |
| 建造卡/按钮 | `p2.addBuildButton('tailor',…)`（`src/11-p2-hooks.js:97`）+ `p2.pages.newBuild.push([…])` + `productionTypes.push('tailor')` + `productionDesc.tailor`（仿 `src/12-p2-tools.js:122-128`）。岗位列表/在岗统计自动纳入（`src/70-pages.js:38`，依赖 `p2.isProductive`，`src/11-p2-hooks.js:95`）。 |
| 效果挂点（二选一或组合） | **(i) 减柴（推荐先做）**：在 `src/50-world-step.js:28` 冬季柴耗乘 `(1-k*coverage)`，建议 `k` 先取 0.3~0.5 做对照实验（**未标定，非平衡结论**）。默认 `clothes=0` 时乘法因子为 1，既有轨迹不变。**(ii) 温暖/幸福**：改 `src/15-p2-wellbeing.js:60,67`，把 `warm` 从"无柴即 false"放宽为 `warm = !winter || firewood>0 || coverage>0`，或在幸福式加 `+k*coverage`；默认 0 同样不变。健康式 `src/15-p2-wellbeing.js:66` 目前**无温度项**，"衣物更健康"在 P0-1 硬后果落地前没有直接落点（见④）。 |
| 测试 | 新增 core 断言（仿 T9.5，`tests/core.mjs:1593-1675`）与可选 audit 场景（`tests/scenarios/s23_tailor.py`，`audit.py` 自动发现）。实现时全量 `node build.mjs; node tests/core.mjs` 与 `python tests/audit.py`。 |

**为什么不必动 defs/岗位/UI/存档/审计的共享文件**：`12-p2-tools.js` 已证明建筑定义（`Object.assign`）、工种（`p2.jobs`）、按钮/建造页/总览（`p2.pages`/`addBuildButton`）、读档迁移（`afterLoad`）全部能从切片文件注册；`45` 的通用工种分支（`src/45-villager-ai.js:393-394`）和 `70` 的 hook 渲染已在。唯一可能碰的共享行是 `50:28`（减柴）或 `15:60-67`（幸福），各一行，且默认值下行为不变。注意 `15-p2-wellbeing.js` 是 P2-2.3 写域，多代理并行时该行需整合者统一合并（本分支是隔离 worktree，不影响，但评审要标注）。

### 路径 b（更小）：不新增建筑，议事厅内做全局手工缝制

- 复用议事厅：大厅周期 12s（`src/45-villager-ai.js:369`），且大厅在无岗位上限时会被退岗（`src/45-villager-ai.js:367`）；手磨原粮的批次/`millGrain` 结算在 `42-harvest.js:57-62` 一带。要在同一岗位上叠第二种配方，需要在大厅的加工分支里加皮革→衣物分支（输入校验、扣皮革、产出/批次），并处理"原粮与皮革两个队列"的优先级；这是对既有手磨状态机的侵入。
- 若做成**无工人的全局慢转化**（每 tick 按固定速率把皮革转成 `clothes`，挂在 `p2.wellbeingStep` 之类的每 tick 钩子），则：
  - 优点：不新增建筑、不碰岗位/UI/建造卡/审计，约 1 个新文件 + 效果一行，S 级。
  - 缺点 1（测试耦合，实测静态可见）：T9.5 对皮革有逐次入库断言——每次狩猎返程 `resources.leather` 增量≈1（`tests/core.mjs:1651`），停猎后 `fast(20)` 两窗口 `deliveries.leather` 增量严格为 0（`tests/core.mjs:1667-1674`）。`deliveries` 只增不减，停猎断言不受消耗影响；但**资源存量**断言 `resLeatherGain≈1`（同 `:1651`）会被任何在返程窗口内的自动扣减打破，除非转化速率慢到窗口内不可能触发，或加储备阈值/开关，并同步改 T9.5（属既有断言变更，需单独评审）。
  - 缺点 2（体验）：没有建筑、没有岗位、没有按钮，玩家看不到"缝制"过程，也无法控制；与"玩家做取舍"的目标相悖，更容易变成后台自动消化。
  - 缺点 3（语义）："议事厅手磨"是有工人、有周期、有批次的；纯被动速率与"手工缝制"不符，且不需要劳力，等于又一个全局标量。
- 可行的折中：路径 b 加一个**显式开关/储备阈值**（如 `resources.sewLeather` 玩家可切换，或皮革低于保留量不缝），默认关或阈值高于 T9.5 产量；但这引入新 UI 控件，省不掉操作成本，且开关默认值要保证 golden 与 T9.5 不变。

### 字段选型：`clothes` 物理件数 vs `clothesCoverage` 标量

- 推荐 **两者都要、但分工明确**：`resources.clothes`（可存档、可守恒、可被搬运/上限/磨损）+ 派生函数 `clothesCoverage()`（只读，供效果与 UI）。只存覆盖率标量会丢失"衣物是已生产物资"的过程感，也无法接磨损/贸易；只存件数不提供覆盖率会让"多少人有衣"的效果公式难写（需要在每个结算点除以人口）。
- 不进 `foodTypes`、不进食物守恒：四品类是食物专属（`src/11-p2-hooks.js:34-43`、`src/15-p2-wellbeing.js:20`），衣物是独立物理库存，与 ore/tools/leather 同类。
- 旧存档：缺省 `clothes=0`、`deliveries.clothes=0`，`afterLoad` 回填 + clamp；不需要迁移版本号（`src/60-persistence-loop.js:3,19`）。
- 总览：追加一行即可；`tests/scenarios/s22_hunter.py:183-187` 用 `startsWith('狩猎与皮革')` 定位行，追加新行不会破坏它；但任何"总览行数/中央堆场整行"的精确断言需在实现时全量跑 audit 确认（本次未跑 audit.py；grep `tests/audit.py` 未发现建筑/按钮数硬编码，但它是自动发现器，场景文件会被逐一执行）。

### golden / T6.2 / T1.1 / 审计风险

- `tests/golden.json` 只存固定键：`t/season/food/wood/stone/pop/buildings/deliveries{food,wood,stone}/removedForest/clearedRock/roads/villagerStates`（`tests/golden.json:1-40`），**没有 leather/clothes 键**；T6.2 只遍历 golden 现有键比对（`tests/core.mjs:991-997`），新增 `resources.clothes` 不会进入比对。
- 默认 3 年脚本局不建狩猎小屋/裁缝铺（golden `buildings` 列表 `tests/golden.json:8-25` 无 hunter/tailor），因此即便公式存在，`clothes=0` 时所有冬季柴/幸福/健康数值与 golden 完全一致。
- T1.1 只断言初始 11 个建筑实例（`tests/core.mjs:449`）；新增建筑定义不改变初始建筑数。
- 路径 a 不影响 T9.5：裁缝铺不建就不消耗皮革；只有路径 b 的自动全局消耗才会撞 T9.5 的资源增量断言（见上）。
- 审计：新建造按钮/建造页行是**追加**（`p2.addBuildButton`/`newBuild.push`），既有场景按按钮文本/前缀查找，理论上不红；但实现后必须跑 `python tests/audit.py` 与全部 `tests/scenarios/` 确认没有"按钮总数/建筑总数"断言（本次静态 grep 未在 `tests/core.mjs` 命中 `data-build` 计数，audit.py 未发现硬编码数量；不构成已验证）。
- 规避方案（若仍担心）：① 衣物效果默认关闭（`clothes=0` 且不新增默认建造），仅新场景显式触发；② 效果只作用于**新场景**，不改 `50:28` 既有冬季速率（用独立 `p2.winterFuelMult()` 并在新场景断言）；③ 不改 golden.json，不 update snapshot。

---

## ② 对「深度」的影响：是权衡，还是又一个自动消化死资源？

**现状没有"留多少皮革"的权衡**：皮革唯一去向是堆积（b1a 单次实测 118.2，`docs/frosthold-vs-banished-analysis.md` §4.4；`_analysis/part-f-gap-analysis.md` §1.4 引 `src/14:15`、`42:77-79`）。在没有其他皮革出口（贸易/订单/羊毛竞争）时，"留皮革做衣服 vs 出口"是伪选择——出口尚不存在，玩家只能让它继续堆。

本特性把皮革变成**有产能、有岗位、有季节窗口的加工链末端**，但要形成真实决策，还需要至少一个条件：

1. **衣物会损耗或有上限**（推荐）：参考工具每 40 周期磨损（`src/12-p2-tools.js:111-118`），衣物若在每个冬季后按比例损耗/或覆盖人口随增长而扩张，皮革就有持续需求，玩家要在"多建裁缝铺/多招人"和"别的用途"之间分配。若衣物不磨损且 `clothes≥pop` 后封顶，需求会消失，皮革重新堆积——只是堆积速度变慢，仍是"只产不耗"的变体（part-f §3 第 5 条：每个新系统必须有消耗口，`_analysis/part-f-gap-analysis.md:195-197`）。
2. **存在第二出口或竞争用途**：贸易/订单（P2-4）、羊毛等替代原料、或未来皮革用于其他建筑。否则"做衣服"是唯一选项，谈不上取舍。
3. **玩家能控制优先级/储备**：例如裁缝岗位优先级、皮革保留阈值；全自动时玩家的决策只剩"建不建、招几人"，与铁匠铺同构，属于**产能规划**而非资源分配权衡。

结论：**最小版本（不磨损、无第二出口、全自动）只解决"死资源有个出口"，不新增长期深度**；它的价值是把库存数字接到冬季结果上，而不是制造新的玩家选择。要兑现"皮革留多少"的权衡，需在同一轮或紧接的 P2-4 给皮革一个竞争出口（贸易），或给衣物加耐久/人口需求。

---

## ③ 对「易操作」的影响

- 路径 a：与铁匠铺/狩猎小屋完全相同的操作成本——建一座建筑、自动分配 1 个岗位（`jobs:1`），可在居民页调人数（`src/70-pages.js:38`）。**不需要逐人分配衣物、不需要穿衣开关、不需要按人操作**；全局覆盖率由库存自动计算。
- 路径 b：零建造、零岗位（若纯被动），但玩家也无法感知/控制；若要求大厅工人缝制，则仍需保证大厅有人（初始 1 岗），且与手磨抢同一岗位，可能在磨粮与缝衣之间产生静默等待。
- 建议：本期**不做**逐人穿衣 AI、不做个人衣物库存/家庭分配（part-f §1.4 明确"不需要个体穿衣 AI"，`_analysis/part-f-gap-analysis.md:83`；Banished 逐人代理属于 P3-1，`part-f` §3 第 1 条、§4 P3-1）。操作面只保留：建造 + 岗位 + 总览覆盖率；可选的"缝制优先"开关推迟到确有调度瓶颈反馈（P0-2）时再做。

---

## ④ 对「写实」的影响

能补上的过程感：狩猎 → 皮革入堆场 → 裁缝周期消耗 2 皮革产出成衣（`src/14:15` 到 `src/42:77-80` 到新工种）→ 总览可见覆盖率 → 冬季柴耗下降或缺柴时幸福不暴跌。这把"皮革堆 118 没处用"（`docs/frosthold-vs-banished-analysis.md` §4.4/§8.1 第 4 链）接到一个可复算的冬季缓冲上，方向与规划一致（`docs/banished-remake-plan.md:21,256`；`docs/phase1-contracts.md:75`）。

必须诚实的边界：

- 当前**缺柴没有硬后果**：冬季无柴只触发告警与幸福 −25（`src/15-p2-wellbeing.js:60,67`），不冻伤、不减员、不停工；健康公式不含温度（`src/15-p2-wellbeing.js:66`）。因此"衣物让居民更健康/更不容易死"在 P0-1（缺柴→可归因健康/减员，`docs/frosthold-vs-banished-analysis.md` §10 P0-1）落地前**无法被证明**；衣物实际只能影响幸福目标或柴耗数字。
- "省柴"可被直接复算：`50:28` 冬季柴耗率 × 覆盖率系数，对照组（有/无裁缝铺）在同人口、同冬季时长下的柴耗差可测。
- 衣物耐久、羊毛/兽皮分级、寒冷阈值、逐人保暖等 Banished 式写实属于后续；本期不做，也不建议用文案宣称"冻死/冻伤"。
- 玩家是否真能感知"皮改变了冬天"，需要真机截图/抽帧与对照局（用户既定验收要求），Node 守恒测试只能证明数字对，不能证明体验。

---

## ⑤ 成本/风险/是否值得做 + 可复算验收判据

**量级：S–M。**

- 最小闭环（路径 a：1 个新切片文件约 120–160 行 + `50:28` 或 `15:67` 一行效果 + core 追加断言）≈ **S**；参照 `src/12-p2-tools.js`（143 行）与 `src/14-p2-hunter.js`（46 行）的现成模板。
- 若含衣物磨损/上限、专属审计场景、平衡标定与多 seed 对照 ≈ **M**；若同时做羊毛/贸易出口则升 M–L，应拆卡。
- 受影响文件（写入面）：新增 1 个 `src/17-*.js`（编号实现时定）；可能 1 行 `src/50-world-step.js` 或 `src/15-p2-wellbeing.js`；测试 `tests/core.mjs` 追加（+可选 `tests/scenarios/s23_*.py`）。**不碰** `10/42/45/60/70/11` 的结构（均通过钩子/既有通用分支）。`build.mjs` 若显式列文件需加一行。
- 不碰 golden：默认 `clothes=0`、默认脚本局无裁缝铺，T6.2 比对键不含衣物（`tests/core.mjs:991-997`、`tests/golden.json`）。
- 主要风险：① 自动消耗撞 T9.5 皮革断言（路径 b 特有，路径 a 不建铺不消耗，规避）；② 效果挂 `50`/`15` 共享行，与并行切片写域冲突，需整合者合并；③ 无磨损/无第二出口导致需求饱和、皮革重新死堆；④ P0-1 未落地时"更健康"无因果，特性可能只是数字微调；⑤ 新增 audit 场景会被自动发现，需全量 `audit.py` + 浏览器截图（本评估未跑）。

**结论：有条件进入下一轮（推荐路径 a 的窄版），但不是"无条件做"。**
- 若目标只是"给皮革一个可复算的消耗口"，且接受先做减柴/温暖修正：**值得做，S 级**，按 P2-1 卡推进，先不做磨损与羊毛。
- 若 P0-1 缺柴硬后果、P2-4 贸易出口排期都在前面：**观察/让位**——衣物在当前软惩罚模型下的体验收益弱，且贸易出口能同时解决皮革与铁矿过剩（part-f §1.6 建议一个贸易站 + 固定汇率）。
- 不建议路径 b 的无开关全局被动转化：与 T9.5 断言耦合、不可控、不可见，且"手工缝制"语义需要岗位/工时。

**3–5 条可复算验收判据（实现后）：**

1. **皮革守恒与消耗**：裁缝铺开工并交付成衣后，`deliveries.leather` 只增不减、`resources.leather` 下降量与 `2×成衣交付数` 一致（在途/批次计入），`deliveries.clothes` 与 `resources.clothes` 之和满足"皮革投入=成衣产出+在途+损耗"；不开工/无皮革时不消耗、不产出。
2. **覆盖率单调与封顶**：`p2.clothesCoverage()` 在 `clothes` 增加时单调上升、`clothes≥pop` 时为 1；读旧档（无 clothes 字段）后为 0 且不报错，存档往返后 `clothes/deliveries.clothes` 不丢、不被 clamp 成负数。
3. **冬季效果对照**：固定种子/固定布局下，同人口、同冬季时长，有裁缝铺组的冬季柴耗（或无柴时幸福值）相对对照组有可复算差异，且差异随覆盖率单调；`clothes=0` 时 `50:28`/幸福目标与改动前逐位一致（golden 不红、T6.2 通过）。
4. **无新增死资源/不破坏既有断言**：成衣有明确去向（被消耗/磨损，或有上限与可观测的冬季收益），不出现第二个只产不耗的库存；`node tests/core.mjs` 全绿（含 T9.5、T6.2、T1.1），`python tests/audit.py` 全过，新增建造按钮/建造页行/总览行存在且不破坏 s22 前缀断言。
5. **操作与表现（真机）**：新档不看文档能完成"建裁缝铺→看到成衣与覆盖率→冬季看到柴耗/温暖变化"；390px 宽度总览不溢出，截图归档；不出现逐人穿衣 UI/个人衣物字段。
6. （可选，若做磨损）每 N 个冬季周期或按比例损耗成衣，损耗量可复算，且磨损速率使皮革需求在目标人口增长下持续存在——阈值需多 seed 标定，不得用单次局宣称平衡。

---

## 原型记录

**未做原型。** 原因（工程假设已记录）：本评估的最小可运行验证是"皮革自动→衣物 + 冬季修正"，但 (1) 自动消耗会在返程窗口内改变 T9.5 的 `resources.leather` 增量断言（`tests/core.mjs:1651`），需要加开关/储备阈值或改既有测试，8 分钟硬预算内无法稳妥完成；(2) 冬季柴耗在 `src/50-world-step.js:28` 硬编码、幸福目标在 `src/15-p2-wellbeing.js:60-68`，均无 hook，单文件 ≤60 行原型要么改第二文件，要么只能写一个没有消费者的 `clothes` 字段与覆盖率函数（不能证明皮革消耗闭环），属于死脚手架。故按任务约定只交设计与验收判据，未改动 `src/`，未跑 build/core（分支保持干净，提交仅含本文件）。

---

## 证据引用（文件:行号）

- 皮革产出/侧挂/总览/迁移：`src/14-p2-hunter.js:3-4,15,39,42-45`
- 皮革入库（通用 else 与 `l.leather` 特例）：`src/42-harvest.js:63-80`；`dropGoods` 签名 `src/42-harvest.js:152-153`
- 工具链模板（defs/jobs/输入扣减/磨损/UI/迁移）：`src/12-p2-tools.js:28-31,49-54,97-106,111-118,122-129,132-143`
- 初始建筑/资源/放置校验/建造实例化：`src/10-defs-buildings.js:3-4,36,48`
- 冬季食物/柴耗与 wellbeing 调用：`src/50-world-step.js:27-29`
- 温暖与幸福目标、健康无温度项、漂移、迁移：`src/15-p2-wellbeing.js:59-68,70-80,105-112`
- 工种调度/大厅 12s 周期/`p2.jobs` 调用：`src/45-villager-ai.js:366-369,393-394`
- 总览渲染与建筑卡/岗位：`src/70-pages.js:24,38`
- 存档整体替换与 afterLoad 执行：`src/60-persistence-loop.js:3,8,19`
- p2 钩子契约（jobs/food/pages/addBuildButton/overviewExtraHtml/isJobType）：`src/11-p2-hooks.js:17-43,45-55,61-98`
- golden 键集合与初始建筑断言：`tests/golden.json:1-40`；`tests/core.mjs:449,989-997`
- T9.5 皮革断言与停猎窗口：`tests/core.mjs:1593-1674`（关键 `:1651,1667-1674`）
- s22 总览前缀匹配：`tests/scenarios/s22_hunter.py:183-187`
- 既有裁缝契约：`docs/phase1-contracts.md:75`；`docs/banished-remake-plan.md:21,73,256`
- 分析结论：`docs/frosthold-vs-banished-analysis.md` §3 资源行、§4.4（皮革 118.2）、§6 经济、§10 P2-1；`_analysis/part-f-gap-analysis.md` §0、§1.4、§1.6、§3 第 5 条、§4 P2-1
