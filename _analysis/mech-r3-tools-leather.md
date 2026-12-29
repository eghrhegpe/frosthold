# Round 3 机制审议 F：工具/铁矿石/铁匠铺链 与 皮革/衣物出口（P2-1）

- 分支：`exp/r3-tools-leather`（`git worktree add -b exp/r3-tools-leather _worktrees/r3-tools-leather 71aa271`）
- 基点：`feat/first-year-slice` = `71aa271`（main `1bcc564` 之后未合入的 first-year slice）
- 范围：Q1 现状核实 → Q2「改 / 完善 / 不动」判断 → Q3 共享接入 → Q4 可运行原型与验证 → Q5 风险与验收。
- 结论一句话：**工具链「完善」（补归因可见性，不改公式）；皮革「改」——落一个默认关闭的裁缝铺窄版原型，把死库存接到可复算的冬季柴耗上，并顺手补工具/皮革的累计入库台账。**

> 行号除特别说明外，均为基点 `71aa271` 的原始行号；`src/50-world-step.js`、`src/12-p2-tools.js` 本轮有改动，改动后行号在 Q3 标注。

---

## Q1 现状核实

### 1.1 工具从哪来、怎么耗、耗尽/不足的后果

**来源（矿→铁→锻）**

- 初始/迁移：`resources.tools=20`、`resources.ore=0`、`resources.toolWear=0`、`deliveries.ore/tools=0`（`src/12-p2-tools.js:22-26`；读档回填 `:132-143`）。
- 常量：工具上限下限 `P2_TOOLS_CAP=30`（`:14`）；每 `P2_TOOL_WEAR_LIMIT=40` 个生产周期磨损 1 件（`:15`）；铁匠铺每周期耗 `2 ore + 1 wood`（`:16-17`）；无工具倍率下限 `P2_NO_TOOL_MULT=0.65`（`:18`）；矿场岩石半径 `2.0`（`:19`）。
- 矿场 `mine`：半径 2.0 内有岩石才能建/开工，每周期产 1 ore，岩石采尽退岗并提示（`:89-96`；放置规则 `:33-34`）。
- 铁匠铺 `blacksmith`：6 s 周期，开工条件为 `ore>=2 && wood>=1 && 工具库存+地面待运工具 < p2ToolCap()`；先扣 2 矿 1 木，再 `dropGoods(v,b,'tool',1)`（`:97-106`）。工具上限 `p2ToolCap=max(30, 需工具岗位数)`（`:48`）。
- 工具岗位数 `p2ToolPosts()`：已完工、未关闭、`p2.isJobType`、非 `blacksmith/hall/mill`、有 `groupHead` 的岗位，按 `min(maxJobs, staffLimit, def.jobs)` 计（`:37-46`）。
- 覆盖率倍率 `p2ToolMult()`：无岗位时 1；否则 `0.65 + 0.35*min(1, tools/posts)`（`:49-54`），并由 `p2.yieldMult` 全局生效（`:110`）。实际调用点：矿场 `:93`、狩猎 `src/14-p2-hunter.js:14`、劈柴 `src/45-villager-ai.js:397,401`、伐木 `:405`、农田作物 `:387`。

**消耗（只有磨损，没有“生产输入式”消耗）**

- 工具**不是**生产建筑的输入原料；唯一减少途径是 `p2.afterCycle`：每完成一个成功周期 `toolWear++`，满 40 清零并 `tools-1`（`src/12-p2-tools.js:111-118`）。
- `afterCycle` 由共享 AI 在 `p2.jobs` 工种 `work` 返回 true 后调用（`src/45-villager-ai.js:393-394`），内置工种在各自产出分支调用（`:388,398,401,406`）。注意：**铁匠铺自己的周期也会计磨损**（与 blacksmith 被排除出“需工具岗位”是两套口径，既有设计）。
- 工具入库时若已达上限，超出部分在 `finishLot` 被截断（`src/42-harvest.js:73`），且 `deliveries.tools` 只按实际入库量累加（`:76`）。

**不足/耗尽的后果（已有三层反馈）**

1. 产出倍率连续降到 0.65（`p2ToolMult`），不是 0/1 悬崖。
2. 幸福目标：`hasTools = tools>0`，幸福式 `+5 / -15`（`src/15-p2-wellbeing.js:61,67`）；幸福 <30 时工作间隔 6→9 s（`:81`、`src/45-villager-ai.js:369`）。
3. 目标卡：`posts>0 && tools<posts` 时出「工具不足」blocker，CTA 指向铁匠铺（`src/70-pages.js:36-38`），并在「工具够用」步骤芯片体现（`:48`）。

**玩家能否归因“工具为什么没了”？——部分能，关键过程不可见**

- 总览只有一行当前值：`矿冶与工具 · 铁矿石 X / 工具 Y/C`（`src/12-p2-tools.js:129`）。
- 「实际交付累计」卡是**硬编码**的 wood/food/stone/firewood（`src/70-pages.js:74`），**不含 `deliveries.tools`、`deliveries.ore`**；`toolWear` 磨损计数也不显示；磨损发生时**没有 message、不写 eventLog**（`src/17-causal-ledger.js` 只记录粮/柴/健康/人口/狼袭）。
- 经济页趋势 `flowKeys` 含 `tools/ore`（`src/49-economy.js:2`），但只是近 60 s 曲线，且要手动进经济页；`leather/clothes` 不在其中。
- 因此玩家能看到“现在少了、倍率掉了、目标卡提示去造”，但**无法区分**是「按 40 周期磨损」「铁匠铺产能/矿石不足」还是「入库时被上限截断」，也看不到累计造了多少、磨损走到第几格。这是“有机制、缺可归因反馈”，不是机制缺失。

### 1.2 皮革从哪来、到哪去

- 初始/迁移：`resources.leather`、`deliveries.leather` 缺省 0（`src/14-p2-hunter.js:3-4`、`afterLoad :42-45`）。
- 产出：狩猎小屋每 6 s 产 `2.5 protein + 1 leather`，皮革随工具倍率缩放（`src/14-p2-hunter.js:15`）；通过 `dropGoods(v,b,'hunter',food,leather)` 的第 5 参侧挂（`src/42-harvest.js:152-153`）。
- 入库走**特例**而非通用 `resources[key]`：搬运时 `v.carryLeather`（`src/42-harvest.js:49`），送达 `finishLot` 时 `resources.leather += l.leather; deliveries.leather += l.leather`（`:77-80`）。食物主量在 `:65` 走 `p2.food.add`。
- **本基点（71aa271）皮革没有任何消耗口**：全 `src/` grep `leather` 仅命中狩猎产出、侧挂搬运与总览显示（`src/14-p2-hunter.js`、`src/42-harvest.js`）。它无上限、无磨损、无贸易，持续堆积（Round1 静态实测单局曾到 118.2，见 `_worktrees/leather-clothes/_analysis/feature-leather-clothes.md` §①）。
- 总览只显示当前库存 `狩猎与皮革 · 皮革 X`（`src/14-p2-hunter.js:39`），不显示累计入库；`deliveries.leather` 不进硬编码交付卡。

> 与未合入分支的关系（不在本基点、不产生代码冲突）：`exp/events-almanac` 的 `src/19-almanac.js` 有旅商「2 皮革→12 口粮」（常量 `:17`、选项 `:63-66`、成交扣减 `:183`），且工具也可换粮（`:67-70`）；触发条件为第 2 年起秋初、每年一次、需手动点击。它是**季节性粮食出口**，不是冬季保暖/柴耗缓冲。

---

## Q2 判断：改 / 完善 / 不动

### 2.1 工具链：**完善（不改成新机制、不动数值）**

闭环已经成立：矿→铁→锻→工具→连续覆盖率→产出/幸福/目标卡，且有 core T10.1（连续倍率、铁匠铺不计岗位、上限随岗位增长）、T10.2（读档不补发磨损）与浏览器 s20 覆盖。本轮**不建议**改磨损速度（`P2_TOOL_WEAR_LIMIT=40`）、无工具倍率 `0.65`、幸福 `±5/−15`——这些在 `docs/phase1-contracts.md:163` 仍标“未定”，且改动会动 golden 脚本轨迹外的平衡口径与 s23/T9.4 锁定值，应留给专门标定轮。

本轮只做**只读归因完善**：在总览追加一行「工具/皮革台账」，把只增的累计入库、磨损进度、需岗/倍率、皮革累计与裁缝消耗摆出来（实现见 Q4）。不新增 `.statCard`（s24 锁定 6 张卡），不改既有「矿冶与工具」「狩猎与皮革」行的精确文案（s20/s22 按前缀/全文匹配）。

### 2.2 皮革/衣物：**改——落裁缝铺窄版可运行原型**，同时补台账

理由：

1. 基点皮革是**只产不耗的死库存**，且已有规划契约：`docs/phase1-contracts.md:75`「tailor 裁缝铺，wood25，2×2，1 岗，6s，2 leather 或 2 wool→1 clothes，无邻接，Phase 3.3」；`docs/banished-remake-plan.md:21,73,256`（衣物是“木柴缺口的缓冲层”，3.3 为 `clothes`+`tailor`，冬季耐寒阈值 +30%）。
2. Round1 设计稿（`_worktrees/leather-clothes/_analysis/feature-leather-clothes.md`）已论证**路径 a（建筑+全局覆盖率）**风险最低、可在单切片内完成；路径 b（无开关全局被动转化）会撞 T9.5 的逐次入库断言，且不可见不可控。本轮按路径 a 实现，**不做被动转化**，因此 T9.5 与 `deliveries` 只增口径不受影响。
3. 旅商不替代裁缝铺：旅商把皮革换成**即时口粮**、每年一次且需手动；裁缝铺把皮革换成**冬季柴耗缓冲**、可持续产能。两者并存时皮革形成“当下口粮 vs 冬季保暖”的真实竞争用途——这正是 Round1 §② 指出的“需要第二出口/竞争用途”。但旅商在独立未合入分支，本基点无贸易代码，本轮不实现贸易、也不替它做平衡。

**诚实边界（原型而非平衡结论）**：

- 衣物本轮**无磨损、无上限、无羊毛替代**。`clothes≥人口` 后覆盖率封顶 1，皮革需求会再次饱和——它解决的是“当前没有消耗口”，不是长期深度。持续需求要靠衣物耐久（仿 `toolWear`）、人口增长或竞争出口，属于后续标定。
- 效果只接**冬季柴耗**这一个可复算、可对照的量；`k=0.30` 明确标注**未标定**。当前缺柴没有冻伤/减员硬后果（P0-1 未落地），所以不声称“更健康/不易死”，也不改幸福公式。

### 2.3 明确不动

- 不改 `15-p2-wellbeing.js` 的温暖/幸福目标与健康公式（P2-2.3 写域，s23/T9.4 锁定；衣物对幸福的作用留待 P0-1 硬后果或专门平衡）。
- 不改 `70-pages.js` 的 `goalState()` 步骤/卡点（s24.1 锁定 4 个芯片、6 张 statCard；裁缝铺第一年引导可在平衡后再加）。
- 不做逐人穿衣、个人衣物库存、羊毛、衣物耐久、裁缝优先级/保留阈值（超本轮窄版范围）。
- 不改 `tests/golden.json`、`tests/core.mjs`、`tests/scenarios/*`（本轮不新增测试文件，避免被全量 audit 自动发现后卷入既有 29 项漂移）。

---

## Q3 共享接入：触碰点与不触碰点

新文件 `src/18-tailor.js`（编号 18 空闲；拼接顺序在 `17-causal-ledger.js` 之后、`20-villagers.js` 之前；`build.mjs` 按文件名 glob 排序，无需改清单）。

| 文件 | 是否改 | 接入方式 / 原因 |
|---|---|---|
| `src/10-defs-buildings.js` | 否 | `buildingDefs.tailor` 在 18 内 `Object.assign`；成本/占地/岗位走通用建造与材料配送（`10:48`），无邻接规则。 |
| `src/11-p2-hooks.js` | 否 | 只用既有钩子：`p2.jobs`、`p2.meshes`、`p2.pages.newBuild/productionTypes/productionDesc/overviewLines`、`p2.addBuildButton`、`p2.afterLoad`、`p2.clothesCoverage/FuelMult` 挂到 `p2`。 |
| `src/12-p2-tools.js` | **1 处**（+3/−1，含注释） | `p2ToolPosts` 的排除名单加 `'tailor'`：裁缝是固定配方（2 皮→1 衣），不调用 `p2.yieldMult`，按 `12:9-11` 文档定义不应计入“需工具岗位”；与 `blacksmith` 同构。无 tailor 建筑时岗位数与倍率逐位不变。其完工周期仍经全局 `afterCycle` 计磨损，与铁匠铺现状一致。 |
| `src/13-p2-food-types.js` | 否 | `clothes` 不进 `foodTypes`、不进食物守恒；与 ore/tools/leather 同为独立物理标量。 |
| `src/14-p2-hunter.js` | 否 | 皮革产出/侧挂/总览原样保留。 |
| `src/15-p2-wellbeing.js` | 否 | 刻意不接幸福/温暖；仅在冬季柴耗接线，降低与 2.3 写域和 s23 的耦合。 |
| `src/17-causal-ledger.js` | 否 | 不新增 eventLog 类型；皮革消耗/成衣产出/工具磨损都不写事件（账本目前只覆盖粮/柴/健康/人口/狼袭）。 |
| `src/42-harvest.js` | 否 | 成衣走 `finishLot` 通用 else 分支（`42:63-75`，非 food/rawGrain/tools）自动 `resources.clothes += gain; deliveries.clothes += gain`；皮革侧挂特例 `:77-80` 不动。成衣无工具式上限截断（`hasRoom` 对非 tool 恒真，`:96-103`）。 |
| `src/45-villager-ai.js` | 否 | `p2.jobs.tailor` 注册后自动招工、6 s 周期、`work` 返回 true 后调 `afterCycle`（`:393-394`）。 |
| `src/49-economy.js` | 否 | 不改 `flowKeys`（避免经济页图表键变化）；归因信息走总览文本行。 |
| `src/50-world-step.js` | **1 处**（+9/−1） | 原冬季柴耗 `if(winter)resources.firewood=Math.max(0,resources.firewood-villagers.length*dt*.012)`（原 `:28`）改为：**仅当 `resources.clothes>0` 且 `p2.clothesFuelMult` 存在时**乘覆盖率系数；否则执行与原来逐字相同的表达式。`clothes=0` 时走 else，IEEE 乘法都不发生，保证逐位不变。食物消耗 `:27`、`p2.wellbeingStep` `:29` 不变。 |
| `src/60-persistence-loop.js` | 否 | `resources`/`deliveries` 整体存档（`60:3`），读档后统一 `p2.afterLoad.forEach`（`:19`）；新字段由 18 的 afterLoad 回填，无需存档版本号。 |
| `src/70-pages.js` | 否 | 总览 `p2.overviewExtraHtml()` 已在「全村库存」行后渲染所有追加 section（`70:74` + `11:98`）；不改硬编码交付卡、不改 `goalState`。 |

- **afterLoad**：18 注册回填 `resources.clothes`、`deliveries.clothes`、`resources.leatherUsed`（缺省 0、非有限值重置、下限钳制）。
- **tick**：无新增每 tick 回调；燃料系数是在 `50` 既有冬季结算行内的纯函数调用，且只在冬季+有衣时生效。
- **eventLog**：不新增、不包装。
- **goalState**：不新增 blocker/芯片（避免动 s24 锁定的 4 步与 6 卡）；裁缝的可发现性由建造条按钮、建造页卡片、生产管理页岗位与总览行承担。

---

## Q4 原型与验证

### 4.1 实现内容（`src/18-tailor.js`，105 行，文件末尾换行）

- 常量：`P2_TAILOR_WOOD_COST=25`、`P2_TAILOR_LEATHER_COST=2`、`P2_TAILOR_CLOTHES_PER_CYCLE=1`、`P2_CLOTHES_FUEL_K=0.30`（**未标定**）。
- 状态：`resources.clothes`、`deliveries.clothes`、`resources.leatherUsed`（皮革累计消耗，单调；区别于只增的 `deliveries.leather` 入库）。
- 建筑：`buildingDefs.tailor={label:'裁缝铺',cost:{wood:25},w:2,d:2,jobs:1}`，无邻接；自定义体块（木屋+缝制桌+挂衣杆与两件成衣，复用 `mats.fur/wood/roof/dark`）。
- 工种：`p2.jobs.tailor.work` 皮革不足返回 false（原地等下一 tick）；否则扣 2 皮、`leatherUsed+=2`、`dropGoods(v,b,'clothes',1)`。
- 派生：`p2ClothesCoverage()=clamp(clothes/max(1,pop),0,1)`；`p2ClothesFuelMult()=1-0.30*coverage`，挂 `p2.clothesCoverage/FuelMult`。
- UI（全部追加）：建造条 `🧥 裁缝铺 · 25木`、建造页行、`productionTypes`、`productionDesc`；总览两行：
  - `衣物与裁缝 · 成衣 N 件（全员覆盖 P%）`；
  - `工具/皮革台账 · 工具累计入库 M（库存 N/C，磨损 W/40，需岗 P，倍率 η）；皮革累计入库 L（库存 l，裁缝消耗 U）`。
- 读档回填与钳制。

### 4.2 自动化验证（本机 Windows + Node/Python）

- `node build.mjs`：**22 modules，210,254 字节**（基点 21 modules / 203,431 字节；产物不入库）。
- `node tests/core.mjs`：**132/132 passed**，53 个 boot，约 44.1 s。其中：
  - T6.2 golden 仍只比对既有 12 键，`clothes/leatherUsed` 不进快照；
  - T9.5 皮革逐次入库与停猎窗口断言通过（路径 a 不建裁缝铺即不消耗皮革）；
  - T10.1 工具连续倍率/岗位/上限、T10.2 读档无磨损补发均通过。
- 临时守恒脚本（复制 core boot、**验证后已删除，未提交**）8 项全过：
  - 初始 `clothes/deliveries.clothes/leatherUsed=0`、覆盖率 0、燃料系数 1；
  - 建裁缝铺并给 20 皮：150 s 后 `leatherUsed=20`、`deliveries.clothes=10`，地面/在途成衣为 0，`cycles=used/2` 与“已交付+在途”守恒；`deliveries.leather` 不增（无狩猎）；
  - 冬季 20 s：无衣柴耗 `1.2`（=5 人×20×0.012），满覆盖 `clothes=999→coverage=1`、系数 0.7、柴耗 `0.84`（约 0.7×）；
  - 存档往返保留 `clothes=3/deliveries.clothes=2/leatherUsed=6`；删字段的旧档回填 0。
- 浏览器子集（`py -3 tests\audit.py frosthold-threejs.html s24`）：**S24 8/8 通过**（4 芯片、6 statCard、事件账本、卡点 CTA、存档往返、无 page error）。
- 浏览器 `s23`：**4/5**。唯一失败 S23.3（存档往返 health 58.6 vs 56.2）经在纯净 `first-year-slice` worktree（`71aa271`）复跑确认**基线同样失败**（58.4）：成因是 `open_game` 后、`gameSpeed=0` 生效前的少量实时帧让营养 EMA/健康继续漂移，与本轮冬季柴耗改动无关（该用例为夏季、不进冬季分支，且未改食物/健康代码）。
- 额外对照 `s20`：本轮 **4/7**，与纯净基线 **4/7 且同样 3 项失败**：
  - S20.2 找“空地拒建”点的扫描在当前地图返回 `noRock=None/farOk=False`（选址几何/时序）；
  - S20.3 按 `deliveries.tools` 边沿取样时，输入扣减与送达的时序导致 ore/wood 快照与断言的固定值不符（基线 dOre 甚至为 −6/−3，说明是采样窗口问题）；
  - S20.4 总览库存行断言前缀 `中央堆场`，而 `src/70-pages.js:74` 现为 `全村库存 · 已入库 …`（first-year slice 的文案改名，旧场景未同步）。
  - 三项均在本轮改动之前就存在，本轮未新增浏览器失败。
- 真机截图（Playwright，脚本为临时文件已删；PNG 仅本地证据、未提交）：
  - `_analysis/r3-tailor-world.png`：裁缝铺体块（红顶木屋+挂架）正常渲染，建造条末尾出现「🧥 裁缝铺 · 25木」，无报错、无布局重叠；
  - `_analysis/r3-tailor-overview.png`：总览与建造条；新增文本位于滚动面板下方（无头截图未滚动到底，文本正确性已由 s24 渲染无异常 + Node 直接调用行函数覆盖）。

### 4.3 改动清单（提交时显式 add）

| 文件 | 增/删 | 说明 |
|---|---|---|
| `src/18-tailor.js` | +105/−0（新文件） | 裁缝铺窄版原型 + 工具/皮革台账行 |
| `src/12-p2-tools.js` | +3/−1 | `p2ToolPosts` 排除 `tailor`（含 2 行注释） |
| `src/50-world-step.js` | +9/−1 | 冬季柴耗按成衣覆盖率条件乘系数，默认走原表达式 |
| `_analysis/mech-r3-tools-leather.md` | 新增 | 本文件 |

未改：`tests/`、`tests/golden.json`、`docs/`、`build.mjs`、`src/70-pages.js`、`src/15-p2-wellbeing.js` 等。构建产物 `frosthold-threejs.html` 不入库。

---

## Q5 风险、验收与边界

### 5.1 风险

1. **平衡未标定**：`k=0.30` 是工程占位，不是平衡结论；满覆盖只减 30% 冬柴，且衣物无耐久，`clothes≥pop` 后效果封顶、皮革需求会饱和。需多 seed 对照局与冬季柴耗实测后再调，不能用单局宣称平衡。
2. **皮革仍可能二次堆积**：裁缝是“一次性产能”，没有磨损/人口增长驱动的持续需求；若旅商/羊毛/其他皮革用途不落地，长期仍是只产不耗的变体。本轮用 `leatherUsed` 让消耗可观测，但不制造持续需求。
3. **在途与视觉**：成衣是普通 `kind='clothes'` 批次，`dropShape` 回退为 `stone` 外观（与 ore/tool 相同），搬运 cargo 也显示为石料；功能正确但视觉上不是衣物。后续可加独立布料货箱/背篓外观（需碰 `42-harvest.js` 与 `syncDrops`）。
4. **存档字段**：`clothes/deliveries.clothes/leatherUsed` 随 `resources/deliveries` 整体存档，旧档 afterLoad 回填；无存档版本号。若未来加衣物耐久/上限，需要迁移与钳制。
5. **共享写域**：`50-world-step.js` 与 `12-p2-tools.js` 是多代理共享文件；本轮改动均为默认关闭的条件分支/名单追加，整合者合并时需保留“`clothes=0` 走原表达式”和 tailor 排除注释。`15-p2-wellbeing.js`、`70-pages.js` 刻意未碰，避免与 2.3/first-year-guide 写域冲突。
6. **既有浏览器漂移**：s20 的 3 项、s23.3 的实时帧漂移在 `71aa271` 基线已存在，本轮未修（任务要求不跑全量 audit、不修旧漂移）；它们不影响 core 132/132 与 s24 8/8。

### 5.2 与既有设计/分支的关系

- **Round1 `leather-clothes`（`exp/leather-clothes`，从 main `1bcc564`）**：本原型落地其推荐的路径 a（裁缝建筑+全局覆盖率+冬季柴耗），并按本轮要求额外加了工具/皮革累计台账与 `leatherUsed` 消耗计数；没有做它列为“可选”的衣物磨损、羊毛、逐人穿衣。Round1 担心的路径 b 撞 T9.5 问题被规避：裁缝铺不建、不自动转化时，皮革库存与逐次入库断言完全不受影响（T9.5 已过）。
- **events-almanac 旅商（`exp/events-almanac`，未合入）**：旅商是“2 皮革→12 口粮”的年度手动季节性贸易，裁缝是持续的冬季缓冲；两者**竞争同一皮革**但不重复，合入后会形成“换粮 vs 制衣”的取舍。本基点不含旅商，故无直接代码冲突；若两条分支都合入，需在同一平衡轮校准汇率（当前 2 皮=12 粮 与 2 皮=1 衣、衣减柴 30% 的价值需对照），并确认 `resources.leather` 的扣减在两处都有库存校验（旅商 `:183` 直接扣，裁缝在 `work` 内先校验）。
- **契约位置**：实现对齐 `docs/phase1-contracts.md:75`（wood25/2×2/1 岗/6s/2 皮→1 衣/无邻接/Phase 3.3）与 `docs/banished-remake-plan.md:256`，但“耐寒阈值+30%/冻伤减员”依赖尚未落地的 P0-1 缺柴硬后果，本轮以可复算的柴耗系数作为前置代理，不声称冻伤效果。

### 5.3 建议验收判据（后续正式化时）

1. 守恒：`leatherUsed/2 === deliveries.clothes + 地面+在途成衣`；`deliveries.leather` 只增不减；不开工/皮革不足时不扣皮、不产衣。
2. 覆盖：`clothesCoverage` 单调、`clothes≥pop` 封顶 1；旧档缺字段回填 0 且存档往返不丢、不为负。
3. 冬季对照：固定 seed/布局下，同人口同冬长，有衣组柴耗按 `(1-k·cov)` 下降且随覆盖单调；`clothes=0` 时与基线逐位一致（core 132/132、T6.2、T9.5）。
4. 无新增死资源：成衣有可观测去向（当前为冬季柴耗减免；后续需耐久或第二出口）；总览/经济页能看到累计入库与消耗，不破坏 s22/s20 前缀匹配。
5. 真机：390 px 窄屏总览不溢出、建造条可点、裁缝体块与成衣货箱可辨识；本轮仅做了桌面无头截图，窄屏与成衣专属外观留待正式场景（建议新增 `tests/scenarios/s25_tailor.py` 并纳入 audit 自动发现）。

### 5.4 交付状态

- 仅在 `exp/r3-tools-leather` worktree 内提交显式文件；**未 push、未合并**。
- 提交 message 以 `exp: r3 工具皮革` 开头；commit hash 见 `git log -1`（本文件不内嵌自身 hash）。
- 未提交：构建产物 `frosthold-threejs.html`、本地截图 `_analysis/r3-*.png`（证据留存在 worktree，可随时删除）。
