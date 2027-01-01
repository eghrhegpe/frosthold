# Phase 1 数据与验证契约

> 配套 `docs/banished-remake-plan.md`（下称"规划书"）第 3 节 Phase 1/2。本文记录字段名、已落地数值、状态流转与回归编号；状态标记为 **已落地 ✅**、**部分**、**待做 ⏳**。
>
> 依据代码：`src/10-defs-buildings.js`、`src/11-p2-hooks.js`、`src/12-p2-tools.js`、`src/13-p2-food-types.js`、`src/14-p2-hunter.js`、`src/15-p2-wellbeing.js`、`src/25-stockpile.js`、`src/30-bootstrap-input.js`、`src/35-hud.js`、`src/45-villager-ai.js`、`src/50-world-step.js`、`src/60-persistence-loop.js`、`src/70-pages.js`、`src/template.html`、`tests/core.mjs`、`tests/audit.py`、`tests/scenarios/s*.py`。**本文与代码的差异以代码为准；改契约请同步改本文与对应回归。**

| 切片 | 状态 | 摘要 |
|---|---|---|
| 1.1 木柴资源与劈柴场 | **已落地 ✅** | `T8.1` / `T8.2`、audit `s18` |
| 1.2 冬季取暖与告警 | **已落地 ✅** | HUD 顶栏低柴变红（`s18`）+ 总览页低柴红色提示条（`s19`）；冬季耗柴 `T8.2` |
| 1.3 采集小屋 | **已落地 ✅** | `T8.3`（audit `s3` / `s9` 仍绿，无新增专项断言） |
| 1.4 模型与建造条打磨 | **待做 ⏳** | 劈柴场/采集小屋已有基础体块与按钮；专项 UI 断言、截图视觉验收与打磨待做 |

---

## 1. 资源数据契约表 **已落地 ✅（1.1 / 1.2）**

全局对象：`resources`、`deliveries`（`src/10-defs-buildings.js` 第 3 行初始化，整对象被 `save()` 序列化）。

| 字段 | 现状 | 初始值 | 上限 / 消耗规则 | 显示位置 | 存档兼容（`load()`） |
|---|---|---|---|---|---|
| `resources.food` | 现有 | `86` | 产出受 `foodCap()` 限制（`150+120×完工farm`）；每人 `0.018/s`，冬季 `0.035/s`；扩张 15、狼袭破门 12、新居民 10 | 顶栏 `#food`；总览页 statCard 与"中央堆场"行 | `d.resources` 整体替换；食物上限沿用 `foodCap()` |
| `resources.wood` | 现有 | `72` | 无上限；建筑成本、道路 2/格、`placeBuilding` 用 `reservedWood()` 扣除在建工地预留 | 顶栏 `#wood`；总览页 | 同上；`load()` 会对未完成工地 `materialsInTransit` 回补 `resources.wood` |
| `resources.stone` | 现有 | `28` | 无上限；哨塔 10、清障 +1、开凿 +5 | 顶栏 `#stone`；总览页 | 同上 |
| `deliveries.food/wood/stone` | 现有 | `0` | 只增不减（`tests/core.mjs` 不变量 `deliveriesDown` 守此约束），仅由 `return` 到达堆场/清障时累加 | 总览页"实际交付累计" | `deliveries=d.deliveries||deliveries` |
| `resources.firewood` | Phase 1.1 新增，**已落地 ✅** | `30` | **当前无上限**（`firewoodCap()` 尚未实现）；冬季每人 `0.012/s`（`stepWorld` 的 `winter` 分支，`Math.max(0,…)` 防负）；非冬季不消耗；当前无柴不产生额外惩罚 | 顶栏 `<b id="firewood">30</b>`（`template.html` `.resources` 内）；总览页"中央堆场"行与"实际交付累计"行（无独立 statCard） | `resources=d.resources||resources` 后，`resources.firewood==null` 时置为 `30` |
| `deliveries.firewood` | Phase 1.1 新增，**已落地 ✅** | `0` | 只增不减；仅在 `return` 且 `v.carry==='firewood'` 时累加；拆除时退回的柴不入交付累计 | 总览页"实际交付累计" | `deliveries=d.deliveries||deliveries` 后，`deliveries.firewood==null` 时置为 `0` |

补充约定（均为当前实现）：
- 低柴判定在 `refreshHUD()`（`src/35-hud.js`）：`seasonIndex===3 && (resources.firewood??0)<=0` → `document.body.dataset.firewoodLow='1'`；否则 `delete bodyEl.dataset.firewoodLow`。夏季 `0`、冬季正数（如 `1`）均不告警。
- CSS 用 `body[data-firewood-low="1"] #firewood{color:#ff6b5e;text-shadow:0 0 8px rgba(255,80,60,.6)}`，`#firewood` 带 `transition:color .25s,text-shadow .25s`；不使用 `#firewood[data-low="1"]`。
- 总览页"中央堆场"行格式：`中央堆场 · 已入库 W 木材 / F 食物 / S 石料 / C 木柴`；"实际交付累计"行追加 `木柴 <deliveries.firewood 保留 1 位>`。
- `syncStockpile()`（`src/25-stockpile.js`）仍只遍历 `['wood','food','stone']`，`firewood` 不新增堆场实例，只显示数字。
- `save()`/`load()` 的离线结算（`netFood`）只算食物，不为 `firewood` 生成离线产出或扣减；离线期间木柴保持原值。
- 总览页低柴红色提示条：**已落地 ✅**（`src/70-pages.js` → `overview` 的 `lowFirewood` 分支，条件同 HUD：`seasonIndex===3 && (resources.firewood??0)<=0`；内联红底 `#b91c1c` 白字，文案「⚠ 木柴耗尽：冬季居民取暖受影响，请建造劈柴场或保留木材。」；非冬季或 `firewood>0` 时不渲染。回归 audit `s19`）。

---

## 2. 建筑定义契约表 **已落地 ✅（现有 5 种 + 1.1/1.3）；待做 ⏳（2.x/3.x）**

`buildingDefs` 字段固定为 `{label,cost,w,d,desc,jobs}`；`placeBuilding` 只读取 `cost.wood/stone/food`，`materialsRequired=def.cost.wood||0`（工地配送只运木材）。新建筑成本仍只允许用 `wood`、`stone`（或 `food`）。

### 2.1 现有 5 种 **已落地 ✅**

| id | label | cost | w×d | jobs | 备注 |
|---|---|---|---|---|---|
| `house` | 民居 | wood 25 | 2×2 | 0 | 完工后 `popCap()+3`（`src/35-hud.js`） |
| `farm` | 农田 | wood 20 | 3×3 | 2 | 6 s 周期，`6×SEASON_YIELD[seasonIndex]` 食物（`SEASON_YIELD=[0.8,1.3,1.2,0.3]`），计入 `foodCap()` |
| `lumber` | 伐木场 | wood 30 | 2×2 | 2 | 放置需占地任一格 2.8 格内有森林；`nearestJob` 额外要求 4.8 格内有未伐树；6 s 周期产 4 木（同时 `fellNearestTree`） |
| `watch` | 哨塔 | wood 35, stone 10 | 2×2 | 0 | 9 格内自动射击，3 dps |
| `hall` | 议事厅 | `{}` | 3×3 | 0 | 不可拆除 |

### 2.2 Phase 1 已落地新增 **已落地 ✅（1.1 / 1.3）**

| id | label | cost | w×d | jobs | 周期 | 投入→产出（每次完工） | 放置 / 岗位规则 | 实现与回归 |
|---|---|---|---|---|---|---|---|---|
| `woodcutter` | 劈柴场 | wood 15 | 2×2 | 1 | 6 s | 2 wood → 4 firewood；开工时库存 wood<2 则留在原地、下一 tick 重试，不进入 `return`、不释放岗位、不额外提示 | `canPlace` 无额外限制（任意可建地块） | `10-defs-buildings.js`、`45-villager-ai.js`；`T8.1` / `T8.2`、`s18` |
| `gather` | 采集小屋 | wood 10 | 2×2 | 1 | 6 s | 无投入 → 3 food；四季恒定 3，不乘 `SEASON_YIELD` | `canPlace`：以放置点 `(x,z)` 为圆心、欧氏距离 `<=4.5` 内，`type==='forest' && !t.build` 的地块 `>=3`；`nearestJob`：同半径内至少有 1 棵活树（`treePositions` 中未进 `removedForest`）；`working` 每周期再判活树，不满足则退出岗位回 `idle` 并提示，满足则产 3 食物 | `10-defs-buildings.js`、`45-villager-ai.js`、`70-pages.js`、`template.html`；`T8.3` |

入口与页面（当前实现）：
- 建造条 `#buildbar`（`src/template.html`）：`<button data-build="woodcutter">🔥 劈柴场 · 15木</button>`、`<button data-build="gather">🧺 采集小屋 · 10木</button>`。
- `src/70-pages.js` 建造页"新建建筑"列表已含 `woodcutter` 与 `gather` 两行，放置按钮分别为 `data-mode="woodcutter"` / `data-mode="gather"`。
- 生产建筑白名单：建造页 `productive`、生产管理行、人员页 `staffed` / `assigned` 均手工扩为 `['farm','lumber','woodcutter','gather']`；**没有**抽 `isProductiveType()` 共享函数。采集小屋的生产说明为"每 6 秒采集 3 食物并运回堆场（不受季节影响）"。
- `makeBuilding` 已为 `woodcutter`（劈柴墩、斧、木堆、小棚）与 `gather`（茅草棚、晾架、浆果丛、篮子）加基础体块；切片 1.4 的视觉打磨、专项 UI 断言与截图验收仍 **待做 ⏳**。
- 新建筑自动继承 `placeBuilding` 的占地清障/工地配送与拆除退款规则：未完工退 `materialsDelivered`，完工退 `Math.floor(cost.wood*0.35)`，不写特例。

### 2.3 Phase 2/3 规划新增 **多数已落地；3.1/3.2 仍为默认关闭的实验原型**

| id | label | cost | w×d | jobs | 周期 | 投入→产出（每次完工） | 放置限制（`canPlace` 追加） | 切片 |
|---|---|---|---|---|---|---|---|---|
| `mine` | 矿场 | wood 20, stone 10 | 2×2 | 1 | 6 s | 无投入 → 1 ore（是否消耗岩石地块见 Q7） | 半径 2 格内存在 `type==='rock'` 地块 | 2.1 |
| `blacksmith` | 铁匠铺 | wood 25, stone 10 | 2×2 | 1 | 6 s | 2 ore + 1 wood → 1 tool | 无 | 2.1 |
| `hunter` | 狩猎小屋 | wood 15 | 2×2 | 1 | 6 s | 无投入 → 2.5 protein + 1 leather | 同 `gather` 的森林邻接规则（半径内 ≥3 棵树） | 2.4 |
| `school` | 学校 | wood 30, stone 10 | 3×3 | 1 | — | 无直接产出；16 岁以下儿童入学，毕业 `educated=true`（实验默认关，`p2.peopleEnable()`） | 无 | 3.1 |
| `tailor` | 裁缝铺 | wood 25 | 2×2 | 1 | 6 s | 2 leather 或 2 wool → 1 clothes | 无 | 3.3 |
| `barn` | 仓库 | wood 30, stone 10 | 3×3 | 0 | — | 无产出；提高资源上限（是否含木柴见 Q1） | 无 | 3.4 |
| `market` | 市集 | wood 25, stone 5 | 3×3 | 1 | — | 半径 8 格内在岗覆盖居民 `yieldMult ×1.05`，总览统计覆盖人数（生产切片；多品类配送仍待做） | 无 | 3.4 |

> **R4 实现口径（2026-12-29，以代码与实测为准）**
> - 已落地：`mine` / `blacksmith` / `hunter`、`tailor`（2 皮→1 衣，满覆盖冬柴 ×0.70，s28）、`barn`（实际为 30 容量独立食物仓，不是资源上限；见 `_analysis/r4-market.md`）、`market`（成本 25 木 5 石，半径 8 内覆盖居民产量 ×1.05，s29）。
> - 实验默认关：`school` / `dorm` / 家庭统一用 `p2.peopleEnable()`（或新开局 `?family=1` / `?people=1`；见 `_analysis/r4-school.md`、`_analysis/r4-family.md`）。
> - R5 更新（2026-12-29）：学校与家庭已合并为单一「人」实验开关 `p2.peopleEnable()` / `resources.peopleExperiment`（旧 `p2.schoolEnable()`、`p2.familySetEnabled()`、`?family=1` 与旧档键保留兼容），年龄以 `v.age` 为唯一真源；`market` 多品类收益为 `营养分发 +0.05 × 覆盖比例 × 有库存品类数/4`，barn 拆除时有食物存量会像粮仓一样拦截；早霜 `frost_warning` 的实际减产/覆盖保温为默认关实验（`p2.frostEnable()`）、贸易站 `tradingPost` 复用旅商/账本（未建站时默认行为不变）。
> - R6 更新（2026-12-30）：退休旧运行性别名 `p2.school*` / `p2.family*` / `p2.peopleIsChild` 与顶层 `p2.frostEnable` 等，统一为 `p2.people` 与 `p2.frost`；旧存档键 `schoolExperiment` / `familyExperiment` 仅读档迁移并清理，存档只写 `peopleExperiment`。人口谓词拆分为 `isMinor` / `isAdult` / `isEducated` / `canWork`（毕业未成年人可上岗但不可配对）。学校/市集/贸易站的工具岗位与磨损排除集中到 `12-p2-tools.js`，删除多层包装；预算门禁只保留体积、构建一致性与场景冲突检查。
> - R7 更新（2026-12-30）：家庭成长继承（16 岁子女退出父母家庭、成为可配对成人并入住新民居）与空民居吸引流民家庭迁入已落地（`src/22-family.js`，`verify_family_r4` R7.1–R7.4）；`p2.yieldMult` 改为工具×教育×市集×早霜显式乘算，删除函数包装/恢复链；粮食仓储把磨坊输入/在途计入容量并给原粮留一批磨坊产出余量，修复满仓时「粮仓全是原粮→磨坊成品无位可入→无人磨粮」死锁（`tests/core.mjs` T10.4）。`barn` 木柴/石料上限与流民/地形其它项仍待做。
> - R8 更新（2026-12-30）：磨坊连续加工修复（`src/49-economy.js`：普通模式磨坊工人可在有另一名空闲村民接运时留在磨坊连续加工，`jobLimit(mill)` 允许地面保留 1 批成品、第 2 批才锁岗）。实验脚本 `experiments/r7-economy.mjs` 现按实际人秒统计食物链劳动（含搬运）、按秒采样磨坊状态/可达性/仓储，并让 `plots-*` 两臂都启用 `peopleEnable`（仅 `educated` 为自变量）；`plots-100` 改为只报告贪心布局实测值，不再断言全局不可行。R8 仅用实验开关验证「未成年不能上岗 / 2 年成年」政策，不改生产契约；采集共享承载力仍为待拍板项。
> - R9 更新（2026-12-30）：正式采集改为共享树干季节承载力（`src/45-villager-ai.js`：每棵活树每季可供 1.5 粮（现行已升级为每树 0.75、每林格 2，见 `docs/forest-food-capacity.md`），多座小屋按距离共享、按 year*4+season 重置，当季已采量记在 `resources.forestForage`，同季读档不重置；教学关保留自己的每屋 9 粮配额；不再只是有树就无限产粮）。人口规则按建议调整：2 个游戏年（720s/12 分钟）成年、未成年一律不得上岗（毕业只影响成年后的 20% 产量）；家庭/成长/教育仍由 `peopleEnable()` 开关接入，默认开关迁移待定。口粮诊断新增地面待运原粮与磨坊「加工/等原粮/等工人/成品积压」只读提示（`src/18-food-diagnostic.js`）；实验脚本统一各场景人口政策、消除岗位+搬运重复人秒并让 blocked_output 与生产阈值 2 一致。


---

## 3. 村民状态机契约 **已落地 ✅（1.1 / 1.3 分支）；后续资源待做 ⏳**

现状（`src/45-villager-ai.js` `stepVillagers`）：`VALID_STATES`（`tests/core.mjs`）= `idle / toWork / working / toBuild / building / clearingSite / toSupply / toSite / return / toRock / workingRock`，全部由 `sendVillager(v,x,z,state,job)` 切换；`v.carry` 取值 `null | 'food' | 'wood' | 'stone' | 'firewood'`，`v.carryAmount` 为携带量。

### 3.1 岗位分配、工作与返程 **已落地 ✅（1.1 / 1.3）**

- `nearestJob(v)`：仅考虑 `progress>=1` 且 `active!==false` 的 `farm/lumber/woodcutter/gather`，在岗数小于 `min(def.jobs, b.staffLimit??def.jobs)` 才入选。`lumber` 要求 4.8 格内有活树；`gather` 要求 `gatherForestOk(b)`（4.5 格内有未进 `removedForest` 的活树）。按优先级降序、再按距离升序选第一座。
- `working` 分支每 `v.wait>=6` 结算一次：
  - `woodcutter`：`resources.wood>=2` 时扣 2、置 `v.carry='firewood'`、`v.carryAmount=4`、显示 `v.cargo.children[0]` 并 `sendVillager(v,1.8,1.8,'return',v.job)`；无路可回时退回 2 木材并清空携带。木材不足 2 时保持 `working`、下一 tick 重试，不进入 `return`、不释放岗位。
  - `gather`：先判 `gatherForestOk(v.job)`。不满足则把自己移出 `job.workers`、`v.job=null`、`v.state='idle'`，提示"采集小屋附近的森林已被砍光，请保留森林或迁建。"；满足则置 `v.carry='food'`、`v.carryAmount=3`（不含季节系数）、显示 `v.cargo.children[1]` 并返程。
  - `farm`：`v.carry='food'`，`v.carryAmount=+(6*SEASON_YIELD[seasonIndex]).toFixed(2)`。
  - `lumber`：`fellNearestTree` 失败则释放岗位回 `idle` 并提示；成功则携带 4 木返程。
- `return` 分支：
  - `firewood`：`resources.firewood += v.carryAmount||4`（当前无上限），`deliveries.firewood += 同额`，提示"木柴已运抵堆场。"。
  - `food`：受 `foodCap()` 钳制；`wood`：`+4`；`stone`：`v.carryAmount||5`。随后清空 `carry/carryAmount/cargo.visible`，解除 `job`，状态回 `idle`。
- 拆除/释放联动：`src/30-bootstrap-input.js` 在建筑被移除时，若居民正携带 `firewood` 且 `carryAmount>0`，把这部分 `firewood` 退回 `resources.firewood`（不计入 `deliveries.firewood`）。
- 不新增状态：`woodcutter` 与 `gather` 复用既有 `toWork / working / return / idle`。

### 3.2 HUD、总览与持久化联动 **已落地 ✅（1.1 / 1.2 / 1.3）**

| 位置 | 当前实现 / 状态 |
|---|---|
| `35-hud.js` → `refreshHUD` | 更新 `#firewood` 文本为 `Math.floor(resources.firewood??0)`；按 `seasonIndex===3 && firewood<=0` 写/删 `body.dataset.firewoodLow`。**已落地 ✅** |
| `70-pages.js` → `overview` | "中央堆场"行含 `… / N 木柴`；"实际交付累计"行含 `木柴 N`；冬季且 `firewood<=0` 时渲染低柴红色提示条（`lowFirewood`，`#b91c1c` 底），非冬季或有柴时消失。**已落地 ✅**（`s19`） |
| `70-pages.js` → `build` / `people` | `woodcutter`、`gather` 已进入新建列表、生产管理、人员页 `staffed/assigned` 白名单，并有专属说明文案。**已落地 ✅** |
| `50-world-step.js` → `stepWorld` | `const winter=seasonIndex===3;` 后执行 `if(winter) resources.firewood=Math.max(0,resources.firewood-villagers.length*dt*.012)`；无额外告警消息或惩罚。**已落地 ✅** |
| `60-persistence-loop.js` → `load` | 缺省 `resources.firewood` 回填 `30`，缺省 `deliveries.firewood` 回填 `0`；`save()` 整对象序列化无需改。**已落地 ✅** |

---

## 4. 验证契约 **已落地 ✅（core T8.1–T8.3、audit s18/s19；2.x 见规划书 s20–s23）**

### 4.1 core（`tests/core.mjs`）编号 **已落地 ✅（T8.1–T8.3）；其余待做 ⏳**

原有 T0.1、T1.1–T1.4、T2.1–T2.5、T3.1–T3.3、T4.1–T4.6、T5.1–T5.3、T6.1–T6.2、T7.1（共 25 项），现新增 3 项：

| 切片 | core 编号 | 状态 | 断言要点（以实际代码为准） |
|---|---|---|---|
| 1.1 劈柴场 | `T8.1` | **已落地 ✅** | 关停初始伐木场、设 `wood=200`，免费放置 `woodcutter` 并 `fast(200)` 至完工；切到夏季避免耗柴，量取"第 1 次交付到第 3 次交付"两个周期：`firewoodAfter>30`、`dFire>=8`、`dFire%4≈0`、`dWood≈dFire/2`（容差 0.001）。 |
| 1.1/1.2 冬季耗柴 | `T8.2` | **已落地 ✅** | `seasonIndex=3`、`fast(10,0.05)`，耗柴量约 `pop×10×0.012`（容差 0.01）；切回夏季再 `fast(10)`，木柴不变。 |
| 1.3 采集小屋 | `T8.3` | **已落地 ✅** | 关停农田/伐木场/劈柴场；荒地（4.5 格内未占用森林 <3）`canPlace('gather',…)===false`，森林旁（≥3）为 `true`；免费放置后 `fast(140,0.05)` 完工且 `deliveries.food` 增加；切到冬季再跑到一次返程，断言 `carryAmount===3` 且 `deliveries.food` 增加；随后清光小屋 4.5 格内所有活树并 `fast(12,0.05)`，断言所有居民都不再挂 `gather` 岗位。 |
| 1.2 旧存档兼容 / 1.4 等 | 顺延（`T8.4+`，待定） | **待做 ⏳** | 落地时再登记；不要复用 `T8.3`。 |
| 2.1 工具链 | `T9.1 / T9.2` | **已落地 ✅** | 矿场/铁匠铺链与工具倍率/损耗。 |
| 2.2 食物品类 | `T9.3 / T9.6` | **已落地 ✅** | 品类契约与优先消耗。 |
| 2.3 健康/幸福 | `T9.4` | **已落地 ✅** | `health`/`happiness` 0–100、目标与 4 点/秒漂移、幸福 <30 时工作间隔 6→9 秒。 |
| 2.4 狩猎小屋 | `T9.5` | **已落地 ✅** | protein + leather，森林砍光停产。 |

### 4.2 audit（`tests/audit.py` + `tests/scenarios/s*.py`）编号 **已落地 ✅（s18 / s19 / s20 / s21 / s22 / s23；1.4 待做 ⏳）**

编号现状：`s16` 已被 `scenario_seasonhint`（总览页当季提示）占用，`s17` 已被 `scenario_farmhint`（总览页农田当季预计收获）占用；`s18`（`scenario_firewoodhud`，`audit.py` 内）冬季低柴 HUD，`s19_lowfire.py` 总览页低柴红条，`s20_tools.py` / `s21_foodtypes.py` / `s22_hunter.py` / `s23_wellbeing.py` 为 Phase 2 的 2.1 / 2.2 / 2.4 / 2.3。新场景从 `s24` 起顺延，不要覆盖已有键。

| 切片 | audit 场景 | 状态 | 断言要点（以实际代码为准） |
|---|---|---|---|
| 1.1/1.2 冬季低柴 HUD | `s18`（`scenario_firewoodhud`，`audit.py` 内） | **已落地 ✅** | S18.1 总览页"中央堆场"为唯一 `.pageSection` 且含当前木柴数与 `木柴` 单位；S18.2 冬季 `firewood=0` → `body[data-firewood-low="1"]`、`#firewood` 文本 `0` 且计算色 `rgb(255,107,94)`；S18.3 冬季补到 `30` 属性移除、颜色回基线；S18.4 再次冬季 `0` 告警后切非冬季并保持 `0` → 告警解除、颜色恢复；S18.5 无 page error。 |
| 1.2 总览页低柴红条 | `s19`（`s19_lowfire.py`） | **已落地 ✅** | S19.1 冬季 `firewood=0` 显示精确红条文案（`rgb(185,28,28)`）且不显示低食物条；S19.2 非冬季保持 `firewood=0` 红条消失；S19.3 冬季 `firewood=1` 不显示；S19.4 无 page error。 |
| 1.4 建造条与模型 | 扩展 `s3` / `s9` 或新增场景 | **待做 ⏳** | 两个按钮与基础体块已在；待补 `#buildbar [data-build="woodcutter"]` / `[data-build="gather"]`、点击进入放置模式、放置成功、建造页列表等专项断言及截图人工看图。 |
| 1.3 采集小屋 | 无新增专项场景 | **已落地 ✅（仅 core T8.3）** | 现有 `s3` / `s9` 保持通过；若补 UI 回归按 1.4 一并登记。 |
| 2.1/2.2/2.3/2.4 | `s20` / `s21` / `s22` / `s23` | **已落地 ✅** | 矿场/铁匠铺、食物四品类、狩猎小屋、健康与幸福；详见 `docs/banished-remake-plan.md` Phase 2。 |
| 3.4 市集/仓库 | 顺延（按登记号） | **待做 ⏳** | `foodCap`/覆盖居民数变化。 |

### 4.3 golden 与随机序列规则 **约束有效 ✅**

`tests/golden.json` 当前不含 `firewood` / `deliveries.firewood`，`scriptedRun` 默认行动序列也不含 `woodcutter` / `gather`。

1. 纯新增字段/建筑且不进入 `scriptedRun` 行动序列 → 不应改 golden 数值。若在 `golden` 对象里新增 `firewood/deliveries.firewood` 字段，属于 schema 变化，需单独一次 `node tests\core.mjs --update-golden` 并确认除新字段外所有旧字段 diff 为空。
2. 会改变既有模拟路径的规则（典型：1.2 若做"冬季无柴→食物消耗加倍"或减员/降心情）→ 3 年脚本必然经过冬季、`food` 等会变，属**有意数值变更**：只允许在对应切片的单独提交里更新 golden，提交信息写明变化原因，并在 PR 说明里贴 diff；不得和其他无关切片混在同一次 golden 更新里。
3. 禁止用 `--update-golden` 掩盖回归：若 diff 出现在 `wood/stone/pop/buildings/villagerStates/removedForest/roads/owned` 等与本次切片无关的字段，先当 bug 查。
4. 任何切片不得新增 `stepWorld`/`stepVillagers` 默认路径上的 `rnd()` 调用；新玩法若需随机，必须走独立分支且仅在对应建筑/状态激活时调用，并在切片提交信息里声明"rnd 调用序列是否变化"。
5. `makeInvariantChecker` 已检查 `['food','wood','stone','firewood']` 的有限/非负与 `deliveriesDown`，但只对 `food` 检查 `foodCap()`；`T5` fuzz 的 `types` 仍为 `['house','farm','lumber','watch','farm','house']`。加入 `woodcutter` / `gather` 到 fuzz 时须与相应不变量扩展同提交。

---

## 5. 开放问题清单（拍板状态） **部分已定 ✅ / 部分待定 ⏳**

1. **Q1 木柴初始值与上限/仓库挂钩**：
   - 初始 `resources.firewood=30`、旧存档缺省回填 `30`：**已定（如有变更需改契约）**。
   - 是否设置木柴上限、是否与仓库 `barn` 挂钩：**仍未定 ⏳**；当前实现无上限、无 `firewoodCap()`。
2. **Q2 冬季无柴的当前行为**：
   - 仅 `seasonIndex===3 && firewood<=0` 时触发 HUD 低柴；正数不告警、非冬季不告警；当前无柴只告警，不减员、不降心情、不追加食物消耗惩罚：**已定（如有变更需改契约）**。
   - 是否新增"无柴减员 / 降心情 / 食物惩罚"及具体数值：**仍未定 ⏳**；一旦新增须按 4.3 规则 2 单独处理 golden。
3. **Q3 采集小屋季节系数**：R9 起普通模式四季仍按 `3 food/6 s` 产出上限，但受共享林食季节承载力约束（现行每树 0.75、每林格 2 粮；历史 R9 为每树 1.5 粮）；不乘 `SEASON_YIELD`。教学独立配额已删除。
4. **Q4 1.2 总览页低柴红色提示条**：阈值（是否沿用 `<=0`）、文案、是否仅在冬季显示，以及放在 `lowFood` 前还是后：**仍未定 ⏳**（当前未实现）。
5. **Q5 工具损耗速度基准**：规划书 2.1 写"工具缓慢损耗"，需定可写进 `T9.2` 的基准（如每完成 N 个生产周期消耗 1 工具，按工人数还是建筑数）；无工具效率 ×0.65 是否作用于全部生产岗位：**仍未定 ⏳**。
6. **Q6 矿场是否消耗地表岩石与资源上限**：`mine` 每次产出 `ore` 是否 `removeBoulder` 掉岩石地块，还是仅在周围无岩石时停产；`ore/tools/leather/clothes` 是否设上限、`tools` 是否上顶栏：**仍未定 ⏳**。
7. **Q7 采集小屋距离判定**：`canPlace` 以放置点为圆心、欧氏距离 `<=4.5` 计 `type==='forest' && !t.build` 且 `>=3`；`nearestJob`/`working` 以同半径至少 1 棵活树判定停产：**已定（如有变更需改契约）**。
8. **Q8 顶栏与性能基线**：加 `firewood` 后顶栏为食物/木材/石料/木柴/人口 5 项，响应式排版是否还需调整；`profile.py` 的 draw-call / 内存基线在 1.4 模型打磨后的允许范围：**仍未定 ⏳**。

---

本文与代码的差异以代码为准；改契约请同步改本文与对应回归。