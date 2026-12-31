# 场景配置（Scenario）Phase 1：统一模拟引擎上的场景剧本（2026-12-31 已评审并合入 main）

> **Phase 1 定位（评审结论）**：SCENARIO 是「场景声明」，不是完整的规则引擎。本次只完成第一层——
> 把隐含在代码里的场景差异显式化；`forageQuota`、`challengeDispatch` 仍连着旧挑战实现，
> `scheduled` 移民的实际执行仍挂在教学习账本的 `lessonRollover`，两种场景还没有达到「相同参数下全机制等价」。
> 后续按第 2–5 阶段逐个把规则分叉换成同一套可参数化机制；**不要继续向 `rules` 追加布尔开关**。

## 原则

原版《放逐之城》的难度选项只改「开局条件 / 气候 / 灾害 / 地形 / 种子」，从不换第二套人口或采伐算法。
Frosthold 的 `?first30`（五年挑战）在复刻过程中逐渐把挑战节奏写进了模拟规则：`!lesson` / `lesson ? … : …`
散落在换季、搬运、林业、采集、仓储、派工里，于是自由经营和五年挑战越走越像两款游戏。

本分支把入口统一成一份 **SCENARIO 配置**（`src/00-scenario.js`）：

- 场景只声明：**起始条件**（`starting`）、**接纳居民的事件调度**（`immigration.mode`：`growth` 自然增长 / `scheduled` 夏末配额）、
  **事件开关**（`events.raids`）、**引导与账本开关**（`rules.*`）。
- 模拟公式只有一份：口粮消耗（`0.018/0.035` 每秒每人）、建筑造价、产出、住房容量、健康/幸福、采伐/补种、
  建造施工、狼袭防御结算。`immigration.mode==='scheduled'` 也只是「什么时候接纳居民」的调度策略，
  仍走同一个 `spawnVillager()`、同一份扣 10 口粮与日常消耗规则。
- 旧代码里 `first30` 布尔量保留为 `SCENARIO_ID==='five-year'` 的别名（`saveSlot` 也来自配置），供暂时未切的 UI 文案使用。

```js
// src/00-scenario.js 摘要
free:      { immigration:{mode:'growth'},    events:{raids:true},  rules:{buildSequence:true,  yearbook:true, fixedPosts:true,  forageQuota:false, ...} }
five-year: { immigration:{mode:'scheduled'}, events:{raids:false}, rules:{buildSequence:false, yearbook:false,fixedPosts:false, forageQuota:true,  ...} }
```

## 本次已从 `lesson/first30` 分支迁到 SCENARIO 的行为

| 原先写法 | 现在 | 归类 |
|---|---|---|
| `50-world-step` 仅 `lesson` 做季节边界切分 `if(lesson&&seasonTime+dt>90+1e-8)` | **所有场景统一**：一次 `stepWorld` 不跨季节，跨边界按「到季末余量 + 剩余」递归，到 90 s 末尾统一 `advanceSeason()` | 规则统一（自由经营旧实现因浮点累积会晚一拍换季） |
| `50-world-step` 增长条件 `!lesson && …` | `SCENARIO.immigration.mode==='growth' && …` | 移民调度 |
| `50-world-step` `if(!lesson)raidTimer-=dt; if(!lesson&&raidTimer<=0…)` | `SCENARIO.events.raids` | 事件开关 |
| `42-harvest` 仅 `lesson` 把口粮批次排到搬运队列最前 | **所有场景统一**：口粮批次优先 | 规则统一 |
| `45-villager-ai` `regularForageLeft` 的 `if(lesson)return 0`、gather 候选 `lesson?gatherForestOk:regularForageLeft`、`if(lesson)v.forage=null`、`if(lesson&&gather/hunter)v.forage=…`、`if(lesson&&gather/hunter)lessonForage` | `SCENARIO.rules.forageQuota` | 待统一的规则分叉（见下） |
| `45-villager-ai` `!lesson||!lessonProtected(id)` | `SCENARIO.rules.protectForageTrees` | 场景限制 |
| `45-villager-ai` `workOptions.posts && !lesson`（2 处） | `SCENARIO.rules.fixedPosts` | 功能开关 |
| `45-villager-ai` `if(lesson&&!lessonJobOpen(b,v))…`（2 处） | `SCENARIO.rules.challengeDispatch` | 待统一的规则分叉（派工策略） |
| `45-villager-ai` `if(!lesson&&resources.autoFarm&&v.farmPost&&canInterrupt…)` | `SCENARIO.rules.autoFarmHarvest` | 待统一（五年挑战打开了 autoFarm 却跳过中断抢收） |
| `60-persistence-loop` `if(lesson)resources.autoFarm=true`、`workOptions.posts=!lesson&&…` | `SCENARIO.starting.defaultAutoFarm`、`SCENARIO.rules.fixedPosts` | 起始条件 / 功能开关 |
| `35-hud` `storageRoom` 的 `first30&&…?12:0` | `SCENARIO.rules.depotRawGrainBuffer` | 待统一的仓储规则分叉 |
| `33-build-sequence` `buildSeqActive=()=>!first30&&…` | `SCENARIO.rules.buildSequence` | 引导开关 |
| `17b-feedback-yearbook` `if(typeof lesson==='undefined'||!lesson)` | `SCENARIO.rules.yearbook` | 引导开关 |
| `22-family` `if(…lesson)return` | `SCENARIO.rules.family` | 功能开关 |
| `30-bootstrap-input` `starterFieldX=first30?-4:-5`、护林小屋 `seedBuild` 位置、`seedStarterRoads` 跳过 | `SCENARIO.starting.challengeLayout` | 起始条件 |
| `10-defs-buildings` `if(first30){ house/gather 说明改写 }` | `SCENARIO.rules.challengeCatalogText` | 文案 |

## Phase 2/3 已完成（分支 exp/scenario-phase2）

- **统一人口接纳**（`src/46-scenario-engine.js`）：`admissionPlan`（空床/健康≥50/留下至少 12 粮并够吃一秋）+ `admitVillagers`（扣 10 粮、`spawnVillager`、`readyAt=+30`）。
  `immigration.mode` 只决定何时调用：`growth` 由 `stepWorld` 定时检查，`scheduled` 由 `advanceSeason` 在换季进入 `arrivalSeason`（2=夏末）时调用 `scheduledAdmission()`，不依赖 `lesson` 是否存在。
  `lesson.quota/quotaYear` 改为 `scenarioRun` 的访问器；`lessonRollover` 只剩账本，接人结果由 `lessonRecordAdmission` 记录。
- **统一公共林食账本**：`forageTicket/forageConsume/forageLeft/forageDebit` 一套算法；采集小屋与狩猎小屋共享每棵活树每季 1.5 的额度。
  五年挑战参数：单屋每季上限 9、首春禁采、派工预留票据（走进途中别人不能抢同一份额）、采集/狩猎保护屋旁 6 棵树；
  自由经营：无单屋上限、首季可采、不预留、不保护。五年挑战的账本仍存放在 `lesson.forestUsed/huts`（UI/测试兼容），
  自由经营持久化在 `resources.forestForage`（按季 key，读档保留）。`regularForage*` 变为这层账本的别名；`p2.jobs.gather/hunter.work` 统一走 `forageConsume`。
- **行为差异说明**：自由经营的狩猎小屋现在也从同一片林食额度扣（此前不扣树、无上限），采集不再对单次产量做 2 位小数取整；
  自由经营 golden 脚本不建采集/狩猎小屋，数值未变。五年挑战 `--first30` seed 11/3/19 输出与 main(365cc67) 逐字节一致。

## 审查修复（2026-12-31，合入 main 1b2165c 之后）

- 移民配额入档：`save()` 写入 `scenarioRun.immigration.{quota,quotaYear}`，`load()` 在预验证通过后的恢复阶段还原（旧档回退 `d.lesson.quota`）；
  `lesson.quota/quotaYear` 只是运行时兼容访问器，不负责持久化。
- 五年挑战林食账本：`forageSeasonState()` 不再持有独立 `forestForageState` 对象，按 `lesson.forestForageKey`（year*4+seasonIndex）判断跨季，
  直接返回 `{used:lesson.forestUsed,huts:lesson.huts}`；JSON 读档后引擎与 UI 仍是同一引用。
- 自然增长接入统一接纳：`stepWorld` 只保留 growth 的触发条件与 20 s 计时，到点后调用 `admissionPlan(1)+admitVillagers(plan)`；
  `scheduledAdmission()` 内部调用 `runScheduledAdmission()` 并记录 `lessonRecordAdmission`，删除旧入口 `lessonWelcome`。
- 测试：T22 改为同参数等价（临时对齐两场景林食政策后逐次结果一致）；新增 T26 配额存档、T27 挑战林食读档引用一致、
  T28 同参数狩猎/准入等价、T29 growth/scheduled 共用接纳、T30 派工预留不超额/被伐树票据不出资源/首春禁采。核心 356/356。

## Phase 4 已完成（分支 exp/scenario-phase4）

- 新增 `src/47-production-targets.js`：`productionTargets()` 把场景政策翻译成统一库存缺口：
  - `firewood.{stock,target}`：自由经营按已入住住宅热负荷（housingHeatRate×90，不取整）；五年挑战按人数预算 `ceil(人数×0.012×季节时长+4)`（含当年计划入住名额、冬季按剩余时长）。
  - `tools.{demand,orderDemand,target,stock}`：`policies.production.toolTarget='cap'`（自由经营补满工具岗位容量）或 `'order'`（五年挑战按玩家订单件数，扣已交+在途）。
  - `ore.{stock,target}`：为剩余工具需求备 2 矿/件。
- 统一岗位开关 `productionJobOpen()`：木柴（目标缺口、手动 stopAt 优先、只对已下的明确工具订单预留 1 木/件）、矿场（矿石缺口）、铁匠铺（工具缺口+矿/木齐备+未满容）；`productionQueue` 与作业中检查共用。
- 作业中 `productionJobStopped()`：目标完成即退岗；已下明确工具订单且原料被预留/不足时也退岗（与旧 `lessonJobOpen` 一致）；自由经营无订单时原料暂缺保留岗位等待下一周期，避免来回退岗（保持 T11 木材预留语义）。
- 删除 `SCENARIO.policies.labor.challengeDispatch` 与 `lessonJobOpen` 的独立逻辑；`lessonFuelTarget/lessonToolNeed/lessonJobOpen` 变为生产目标的读取别名（教学 UI/诊断/测试继续可用）。
- **两道木柴停产线的职责分工**（审查后明确并锁定）：
  - 建筑级物理停产线 `fuelCoverTarget/stockReached`（住宅热负荷口径）→ `jobLimit(b)=0`，**阻止新的村民被派入木柴岗位**；自由经营的派工燃料目标与之一致。
  - 场景生产目标 `productionJobStopped(b)`（自由经营=同口径；五年挑战=人数预算 `ceil(人数×0.012×季节时长+4)`）→ **约束已有岗位的村民是否继续劈柴**。当物理目标低于场景目标（五年挑战通常如此，如供热物理目标 5.4、人数预算目标 10）时，库存到物理目标后新派工停止，但在岗村民会继续工作到场景目标才退岗。两道线各司其职、不强行合并，五年挑战数值基线因此不变；T33 固定这一边界。
- `productionJobOpen/productionJobStopped` 先按 `b.type` 分流，只有 `woodcutter/mine/blacksmith` 才计算 `productionTargets()`，农田/采集/护林等其它岗位直接返回（T34 验证不触发目标扫描）。
- `productionJobStopped()` 的原料不足退岗仅针对已下明确工具订单（`orderDemand>0`）的木材预留/铁矿/木材缺口；自由经营无订单时原料暂缺保留岗位等待下一周期，匹配 T11.6b 木材预留语义。
- T32 逐项覆盖：订单/矿石/木柴公式；木柴开工/木材不足退岗/目标达到退岗；矿场开工/矿石达标退岗/订单交齐归零退岗；铁匠铺开工/铁矿不足退岗/木材不足退岗/订单完成退岗。
- 测试：新增 T31（自由经营工具/矿石/木柴目标与停产）、T32（五年挑战订单口径与统一退岗）；核心 358/358，五年挑战 `--first30` seed 11/3/19 与基线一致，自由经营 golden 未变。

## Phase 5A 已完成：仓储容量策略显式化（分支 exp/scenario-phase5）

- `SCENARIO.policies.storage` 显式声明两个不同性质的参数（不再有第三处硬编码 `rawSlack=12`）：
  - `depotRawGrainBuffer`（**场景策略**）：中央堆场为成品口粮交付保留的容量，只限制在中央堆场（`store===null`）预留 `rawGrain`；自由经营 0、五年挑战 12。
  - `millOutputHeadroom`（**生产链容量要求**，两场景同为 12）：为磨坊成品保留的全局容量余量，限制任何地点 `rawGrain` 的预留。数值契约 `waterBatch(6) × waterOutputWait(2) = 12`，由 T35 断言；它不是场景差异，将来调磨坊批次时需同步维护该参数与契约测试。
- `storageRoom()` 只把两个数值改为从 `SCENARIO.policies.storage` 读取，容量公式、批次生命周期、存档格式、默认行为均未改。
- 新增 T35–T39：
  - T35：契约与两个参数各自影响的边界（`depotRawGrainBuffer` 只卡中央堆场原粮、不卡成品；`millOutputHeadroom` 独立影响全局原粮上限）。
  - T36：独立账本推导——成品、仓储原粮、磨坊机内、去磨坊在途、已预留批次各只计一次容量，不重复计数。
  - T37：取消搬运只释放一次（重复 `leaveLot` 幂等）；部分交付余量原地保留且预留清空；完整交付后批次移除且交付只累计一次。
  - T38：原粮+磨坊机内占满除 `millOutputHeadroom` 外的容量后，原粮不可再预留；磨出的 6 成品可预留并完成入库，总占用不超仓容。
  - T39：临时对齐两场景 `storage` 政策后仓储容量行为逐项一致；默认差异仅由 `depotRawGrainBuffer` 解释。
- 未在本轮修改：`finishLot()` 对停用/拆除仓库在途交付的异常处理。**独立待办**：建筑停用或拆除时，在途原粮不能进入不可用仓库（正常链路依赖预留时仓容保证，本轮不新增改道/重派机制）。

## Phase 5B 已完成：固定农职秋收召回安全判定统一

- 在 `45-villager-ai.js` 抽出 `harvestRecallAllowed(v)`：统一判断场景政策 `SCENARIO.policies.labor.autoFarmHarvest`、玩家开关 `resources.autoFarm`、长期岗位身份 `v.farmPost` 与当前任务是否可安全中断 `canInterrupt(v,'harvest')`。
- `stepVillagers` 的成熟作物扫描（`cropStage===4`）、`assignProduction(v,ripe,true)`、`interruptTask/releaseVillager` 的释放与重新派工均保持原实现；`canInterrupt` 与 `interruptTask` 的安全语义未改。
- 默认值不变：自由经营 `autoFarmHarvest=true`、`defaultAutoFarm=false`；五年挑战 `autoFarmHarvest=false`、`defaultAutoFarm=true`。这是 Phase 1 从旧 `!lesson` 保留的兼容参数，不是新玩法规则；五年挑战启用抢收属于后续难度标定决策，不在 Phase 5 内。
- 验收语义（不新增任务记忆）：`farmPost` 是长期农职身份，`job` 是当前临时任务；抢收释放临时 `job` 不等于失去 `farmPost`，抢收后固定农职保留、可继续参与同田区田务或重新进入普通派工队列；不保证回到原施工/采矿/送料任务。
- 新增 T40–T44：T40 成熟作物触发抢收；T41 未成熟不触发；T42 `canInterrupt('harvest')` 逐状态矩阵（六类帮工状态可中断；携带货物、`return/toSite`、`toWork/working`、`idle/toPickup` 均不可；无农职或关闭固定农职也不允许）；T43 抢收后 `farmPost` 保留并继续收割同组下一块成熟田（验证重新参与田务，不要求恢复原帮工任务）；T44 临时对齐政策后两场景行为一致、默认差异仅由 `autoFarmHarvest` 解释。
- 验证：核心 371/371；预算 3/3；对齐 31/31；五年挑战 seed 11/3/19 与自由经营 golden 均未变。

## Phase 5.5 已完成：清除模拟引擎残留的场景隐性分叉（分支 exp/scenario-phase55）

按独立提交逐项迁移（不 squash），每项新增契约/行为测试，默认难度、golden 与五年挑战 seed 11/3/19 基线保持不变：

1. **5.5-1 伐木场默认补种/采伐规划参数化** — `policies.forestry.defaultPlant`（自由经营 `true`、五年挑战 `false`）控制新建筑默认值；读档缺少 `forestPlant` 时按场景默认迁移，显式玩家选择优先。P1 移植合入后新增的 `forestryPlan()` 中 `typeof lesson` 分叉一并显式化为 `policies.forestry.cutPlan`（自由经营 `'spatial'`、五年挑战 `'legacy'`，保留五年挑战原林业基线；`legacy` 是否退场留给后续单独决策）。
2. **5.5-2 工具订单迁入运行时状态** — 统一订单状态为 `scenarioRun.toolOrder`，`setToolOrder()` 写入；`47-production-targets.js` 直接读取，`lesson.order` 仅保留为兼容访问器；UI、存档与旧档 `lesson.order` 迁移同步。自由经营无 `lesson` 对象也可按订单生产工具。
3. **5.5-3 林木保护拆为政策 + 运行状态** — `policies.forage.protectForageTrees` 决定机制是否启用，`scenarioRun.protectForage` 保存玩家当前开关；`lessonProtected()` 不再依赖教学对象，`lesson.protect` 保留兼容访问器，旧档从 `lesson.protect` 迁移。覆盖自由经营 policy=true 且无 `lesson` 时空引用检查。
4. **5.5-4 林食票据跨季生命周期统一** — 票据带 `seasonKey = year*4+seasonIndex`；`advanceSeason()` 在换季时对所有场景调用 `resetForageTickets()` 释放村民旧票据；`forageSeasonState/forageTicket/forageConsume` 忽略过期票据并按当前季重新计量，旧票不占新季额度；换季前后存档读档不重复扣额度。
5. **5.5-5 教学救济与空闲重试节奏参数化** — `policies.labor.teachingRelief` 与 `policies.labor.idleRetryInterval`（自由经营 `false/0`、五年挑战 `true/0.5`），`scenarioRun.helpUntil` 迁移运行时截止时间，`lesson.helpUntil` 保留兼容访问器；同参数对齐时两场景救济优先级与重试节奏一致。
6. **Phase 6 等价测试底座（独立提交）** — 新增 `tests/equivalence.mjs` 与 T59a–T59d：从自由经营与 `?first30` 两个入口分别启动，装载同一份规范化存档 S（保留开局清障地形，统一资源/建筑/道路/时间/随机种子），深度套用同一份政策 P（`COMMON_POLICY`）并关闭狼袭；建立规范化投影，用逻辑 ID 表达 `lot.worker/store/mill`、`v.job/post/farmPost`、建筑工人、林食账本与树木槽位等关系，不依赖对象引用或对象键插入顺序。T52a 校验 S 投影一致；T52b 同 S/P/E 运行 180 s（跨两次换季、强制工具订单、关闭保护、设置救济截止）各检查点投影一致；T52c 换季点存读后继续运行仍一致；T52d 注入岗位/农职/建筑工人/林食账本差异验证 diff 能定位到具体路径。

**相关但未在 5.5 改动的结构差异**：`forageSeasonState()` 仍按是否存在 `lesson` 选择持久化位置（`lesson.forestUsed/huts` 或 `resources.forestForage`），行为与有效账本已统一，等价投影按有效账本比较；是否把存储位置也统一留待后续评估。

## Phase 6 长期运行验证（`--longrun`）

- 新增 `tests/longrun.mjs`，入口为 `node tests/core.mjs --longrun [--years=1,5,10] [--seed=12345] [--only=1,5,10]`，报告 T62 short（1 年）/ medium（5 年）/ long（10 年）。
- 每组成对启动自由经营与 `?first30` 两个入口，套用同一规范化存档 S、同一 `COMMON_POLICY` 与同一种子，开局以相同位置/顺序建造 `gather/woodcutter/mill/house×2/granary`，每年春初向统一移民队列发 1 个名额。
- 逐 tick 检查：资源有限/非负与容量上限、`foodTypes` 与口粮合计、`deliveries` 只增、木材预留/批次/施工材料/携带账本、村民状态/位置/卡死、`v.job/post/farmPost/lot` 与 `lot.worker/store/mill`、建筑工人引用；冬季 `food/firewood` 不得见底；连续 idle 与“有岗位但长期无工人”各设 360 s 阈值。
- 每 10 s 及每年末比较两入口规范化投影；每年末做保存→读取循环，检查引用全部重绑到当前对象、两入口读回后投影一致，并继续下一年验证读档后的状态迁移。
- 长跑额外发现并修正投影口径：自由经营会把上一季 `resources.forestForage` 留到下次采集懒重置，而五年挑战在换季时立即清空 `lesson` 账本；`projectSimulation` 现在按当前 `year*4+seasonIndex` 判定，过期账本统一投影为空账本，不再把存储时机差异误报为行为分叉。

## 仍然存在的分叉 / 下一步要统一的

1. ~~采集/狩猎产量规则~~（Phase 3 已统一为公共林食账本）。
3. ~~**固定农职秋收中断**~~（Phase 5B 已统一为 `harvestRecallAllowed(v)`；默认五年挑战仍为 `autoFarmHarvest=false`，属显式场景参数与兼容基线，后续是否开启另行标定）。
4. ~~**仓储预留**~~（Phase 5A 已显式化为 `storage.depotRawGrainBuffer` + `storage.millOutputHeadroom`，T35–T39 覆盖）。
5. **教学账本钩子**（`lessonTick/lessonRollover/lessonReceipt/lessonCheckStop/lessonAdd`）只统计/只引导，保留在 `48-first-30.js` 里；**教学救济任务**已参数化为 `policies.labor.teachingRelief` + `scenarioRun.helpUntil`，**空闲重试节奏**已参数化为 `policies.labor.idleRetryInterval`（Phase 5.5-5）。
7. **纯 UI/预览**：`68-lesson-ui.js`、`70-pages.js`、`51/52-lesson-*.js`、`31-placement/32-map-input` 的 `lessonMark/lessonRoutePreview`、`69-mobile-tools`、`49-economy` 的入口按钮，继续用 `lesson` 对象是否存在判断，不涉及模拟规则。

## 验证与影响

```bash
cd /home/user/frosthold/_worktrees/play-main    # 分支 exp/scenario-config
node build.mjs
node tests/core.mjs                      # 317/317（新增 T21a–T21d：场景配置字段、跨季统一边界、五年挑战关狼袭）
node tests/budget.mjs                    # 3/3 硬门禁
node tests/core.mjs --first30            # 五年挑战 seed 11：pop 20 / tools 6 / toolTime 1172 / food 146.9 / wood 480，与改造前逐字节一致
```

- 五年挑战行为保持：`--first30` 在 seed 11/3/19 上与改造前的 main（e9ec95a）输出完全一致（已用临时 worktree 对比）。
- 自由经营 golden（`tests/golden.json`）变化：`season` 3→0（t=1080 正好是第 12 个 90 s 边界，统一后在当步换季，旧实现因浮点累积晚一拍）、`removedForest` 82→81；其余指标不变。
- 另注意到：已合入的「护林小屋默认轮伐」同样作用于五年挑战，使 `--first30 --seed=3` 的 `lost`（霜损）从 1 变 4（seed 11 不变）；这正是规则统一后需要重新标定挑战数值的例子。

## 评审后的目标结构（Phase 2 起逐步落位）

配置按职责分区，模拟引擎只读「政策参数/事件」，不读场景 id：

- `starting`：本局开局条件（布局、人口、物资）
- `environment`：气候、事件开关（如 `events.raids`）
- `policies`：模拟系统如何运行（`immigration.mode`、`forage.*`、`forestry.*`、`labor.*`、`storage.*`）
- `features`：功能是否启用（`family`、`buildSequence`、`yearbook`）
- `guidance`：如何指导玩家（文案/建议/挑战计划）

实施路线：
1. **Phase 1（已完成，本文件）**：场景声明 + 差异清单。
2. **Phase 2**：统一人口接纳策略 `admissionPolicy()`（粮食校验、床位校验、健康校验、`spawnVillager()`），
   `scheduled` 调度由引擎按场景事件触发，`lessonWelcome` 只留教学记录。
3. **Phase 3**：公共林食账本——采集/狩猎共用一棵树/一季的资源额度，每屋上限、首春禁采、共享池都是参数；删掉 `lessonForage/forageTicket` 平行实现。
4. **Phase 4**：派工目标统一（工具订单/柴火需求 → 生产目标/自动停产）。
5. **Phase 5**：仓储预留、秋收中断改为显式策略。
6. **Phase 6**：五年/十年压力测试 + 同参数等价测试 `F_free(x,p)=F_challenge(x,p)`。

## 未做 / 风险

- main 已含 Phase 1/2/3（09d0f6a）；Phase 4（原始提交 773487a + 审查修订提交）已按审查意见完成小幅修订并合入 main，保留原始提交未 squash。审查修订：岗位类型前置分流、两道停产线职责文档化 + T33 边界、T32 原料不足逐项拆分 + T34 非生产岗位不计算目标；核心 360/360、预算 3/3、对齐 31/31、五年挑战 seed 11/3/19 与修订前逐字节一致。剩余过渡项：`depotRawGrainBuffer`、`autoFarmHarvest`（Phase 5）。
- 未改 `48-first-30.js` 内部（票据账本、rollover 接人、派工 gate 仍在原处），只是把调用点从 `lesson` 换成 `SCENARIO` 配置，行为等价。
- `--lesson30` 与 `--first30 --all` 在改造前就失败（`--lesson30` 报错、`--all` 对 seed 3/19 的 `lost` 断言失败），本次未修。
- 测试：Phase 2/3 新增 T22（同参数林食等价）、T23（无 lesson 时 scheduled 移民）、T24（采集/狩猎共享林食账本）、T25（跨季存档不重复换季）、T26–T30（配额存档/挑战林食读档/同参数准入狩猎/共用接纳/林食边界），核心 356/356。


> 2026-12-31：场景入口模块前移为 `src/00-scenario.js`，以在生成地图前解析世界种子与存档世界身份。基础世界架构（确定性世界创建、空间占用表、世界身份/存档）见 `docs/world-foundation.md`；本文列出的挑战专属规则与入口初始化分叉仍待下一阶段按该文档计划统一。
