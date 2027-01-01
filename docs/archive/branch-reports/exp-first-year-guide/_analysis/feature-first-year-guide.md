# P0-3 首年目标序列 + 卡点提示 + 事件时间线评估

**一句话结论：推荐进入下一轮，按“纯派生当前目标/卡点卡片”做 S 级最小实现；真正的历史事件时间线不要在本卡内伪造，建议只做近 61 秒库存拐点与累计交付，持久事件流等 P0-1 或独立环形日志。**

## ① 新增/替换什么

### 1. 落点与函数

只在总览页增加一张“当前目标”只读卡片；不新增建筑、不自动建造、不改数值、不写存档。

- 渲染位置：`src/70-pages.js:19-24` 的 `activePage==='overview'` 分支。建议插入在 `lowFood/lowFirewood` 之后、`statGrid` 之前，或放在 `p2.overviewExtraHtml()` 之后；使用现有 `.pageSection` + `.listCard` + `.tag`/`data-mode`/`data-action` 样式，不新增 `.statCard`。
- 纯派生函数建议放在 `src/70-pages.js` 顶部、`renderPage()` 之前：

```js
function goalState(s) {
  // s 由 renderPage 从当前全局状态组装，函数内不读全局、不修改状态、不写 localStorage。
  // 返回：
  // {
  //   phase: 'prepare' | 'harvest' | 'winter' | 'growth' | 'maintenance',
  //   steps: [{ id, label, status: 'done'|'active'|'waiting'|'blocked', detail, action? }],
  //   blockers: [{ id, level, title, detail, action? }],
  //   timeline: [{ kind, label, time }]
  // }
}
```

调用形状：

```js
const guide = goalState({
  year, seasonIndex, seasonTime, gameTime,
  villagers, buildings, resources, deliveries, groundLots,
  popCap, totalGrain, workingMills, activeHaulers,
  haulTarget, builderTarget, p2
});
```

`renderPage()` 只负责把 `guide.steps/blockers` 拼成 HTML。这样 Node 测试可直接调用 `goalState(s)` 做状态矩阵断言，不依赖浏览器渲染。

### 2. 首年序列：按“当前卡点”动态排序，而不是锁死线性教程

建议四步，状态由现有事实派生：

| 步骤 | 完成/进行中判定（只读派生） | 备注 |
|---|---|---|
| 备冬柴 | 冬季剩余消耗 `pop*max(0,90-seasonTime)*0.012`；秋季可按完整冬季 `pop*90*0.012` 做保守预警。`deliveries.firewood>0` 表示已实际交付过木柴。 | 初始 30 木柴是启动储备，不应强制玩家立刻建劈柴场；只有库存低于预估消耗、或冬季已耗尽时才升级为 blocker。消耗公式见 `src/50-world-step.js:26-28`。 |
| 磨粮/保口粮 | 原粮 `totalGrain()`、口粮 `resources.food`、水磨 `workingMills()`、水磨缓冲 `millGrain`；`resources.food<20` 沿用现有低粮阈值。 | 议事厅可小批量手磨（`src/49-economy.js:35-53`、`src/49-economy.js:98-104`），文案不能说“没有水磨就完全不能磨粮”。 |
| 住房/人口 | `popCap()`、`villagers.length`、食物≥20、`p2.wellbeing.allowsGrowth()`；已完工民居数由 `b.type==='house' && b.progress>=1` 统计。 | 初始容量不是 0；只有容量满、即将满，或增长条件失败时才提示建房。人口增长条件见 `src/50-world-step.js:36-39`。 |
| 工具/搬运（次级） | 工具岗位 `p2.tools.posts()`、库存 `resources.tools`、铁矿 `resources.ore`；待运地面物资 `groundLots`、空闲居民、`activeHaulers()`、`haulTarget`。 | 没有待运物或没有缺岗时不报警，避免“idle 偏高”本身变成骚扰。 |

“已完成”优先使用单调累计事实，避免库存被消耗后里程碑反复横跳：

- 劈柴交付过：`deliveries.firewood>0`（`src/10-defs-buildings.js:4`、`src/60-persistence-loop.js:2`）。
- 水磨已建成：存在 `progress>=1` 的 `mill`；若要证明“磨过粮”，当前没有独立加工交付计数，不能可靠声称“已完成加工”。
- 住房已建成：存在已完工 `house`。
- 进入第二年：`year>1` 或春季 `seasonIndex===0 && year>=2`。这只能证明“进入第二年”，不能证明“零减员过冬”；减员原因仍需 P0-1。

若一定要把“首年教程已完成”持久化，最少只需一个布尔/时间戳字段，例如 `resources.guideFirstYearDone` 或独立 `guide = { firstYearDoneAt }`，并在 `src/60-persistence-loop.js:2-8` 的保存/读档与 `p2.afterLoad` 中回填。**但本方案默认不新增存档字段**：当前卡片每次从建筑、库存、累计交付和季节派生；只有“玩家手动关闭教程”或“需要跨档保留完成时间”时才值得加。

### 3. 卡点判定规则表

阈值尽量复用现有公式和常量，避免 UI 另造一套经济数值。

| 卡点 | 判定式（建议） | 文案 | 可执行动作 |
|---|---|---|---|
| 冬季缺柴 | `seasonIndex===3 && firewood < pop*max(0,90-seasonTime)*0.012`；或秋季 `seasonIndex===2 && firewood < pop*90*0.012` 且无足够劈柴产出/木材。已有冬季 0 柴告警仍保留在 `src/70-pages.js:22`、`src/35-hud.js:39`。 | “冬季木柴只够约 X 秒/不足 X，居民取暖会下降。” | 有未完工劈柴场：`data-action="page:build"`；否则 `data-mode="woodcutter"`。也可 `data-inspect` 定位已有劈柴场。 |
| 原粮积压、加工不足 | `totalGrain() >= 12 && workingMills().length===0`；或有磨坊但在岗数低于 `jobLimit(b)`、`millGrain`/在途原粮积压。`totalGrain()` 见 `src/35-hud.js:14`，`workingMills()` 见 `src/49-economy.js:11-14`。 | “原粮 X 已积压；议事厅只能小批量手磨，建议建水磨并安排磨工。” | 无磨坊：`data-mode="mill"`；已有磨坊：`data-action="page:build"`，再用现有 `staff:<idx>:+` 加人。 |
| 住房卡住人口 | `villagers.length>=popCap()` 且 `resources.food>=20 && p2.wellbeing.allowsGrowth()`；或 `popCap()-villagers.length<=2` 且增长条件已满足。容量公式见 `src/35-hud.js:1`。 | “住房容量已满/只剩 X 个位置，新居民无法加入；建造民居可增加 3 个容量。” | `data-mode="house"`；若正在建房，`data-action="page:build"` 或 `data-inspect` 定位工地。 |
| 工具不足 | `posts=p2.tools.posts()`；`posts>0 && resources.tools<posts`。若 `resources.ore<2` 优先引导采矿，否则若没有铁匠铺优先引导锻造；若有铺无人则去岗位页。公式见 `src/12-p2-tools.js:36-55`。 | “工具 X/Y，产出效率会降到约 65%；先补铁矿或安排铁匠。” | 缺矿：`data-mode="mine"`；有矿无铁匠铺：`data-mode="blacksmith"`；有铺无人：`data-action="page:build"`。 |
| 搬运/待运积压 | `groundLots.filter(l=>!l.worker).length>0` 且存在 `readyWorker(v)&&v.state==='idle'`；或工地等待材料数 `waitingMaterials>0`（现有计算在 `src/70-pages.js:38`）。`activeHaulers()` 见 `src/42-harvest.js:131-132`。 | “X 批物资等待搬运，Y 名居民空闲；可提高搬运目标或去居民页改派。” | `data-action="haulers:1"`；或 `data-action="page:people"`。仅在确有待运/待料时出现。 |
| 口粮不足（并行提示） | `resources.food<20`，沿用 `src/70-pages.js:21`。 | “口粮低于 20，人口增长暂停。” | 有农田/采集小屋：`data-action="page:build"`；否则 `data-mode="gather"` 或农田规划。 |

按钮不需要新事件系统：`data-mode` 已由总览页点击代理处理并关闭面板、进入放置模式（`src/70-pages.js:58-60`）；`data-action="page:build"`、`haulers:1`、`staff:<idx>:+` 也已在 `src/70-pages.js:64` 绑定。

### 4. 事件时间线：v1 不伪造历史

现有可用于“时间线”的只有：

- 当前年/季/季内时间：`year/seasonIndex/seasonTime`，`src/50-world-step.js:19-23`。
- 累计交付：`deliveries.food/wood/stone/firewood/tools/ore`，`src/10-defs-buildings.js:4`、`src/60-persistence-loop.js:2`。
- 近 61 个游戏秒库存采样：`ledger`，`src/49-economy.js:1-9`。它只在当前运行期保留，读档后清空，且不是事件账本。
- 建筑当前状态、材料交付进度、工人状态；建筑没有完工时间戳，`src/10-defs-buildings.js:48`、`src/60-persistence-loop.js:2`。
- `message()` 是 3.2 秒临时状态条，不保存历史，`src/30-bootstrap-input.js:12`。

因此 v1 建议叫“首年进展/近期变化”，而不是完整事件时间线：

```js
function guideTimeline(s) {
  // 1) 当前季节与剩余时间；
  // 2) 从 ledger 检测近 61 秒阈值穿越，如 food<20、firewood 耗尽、rawGrain>=12；
  // 3) 展示累计交付与当前在建工程；
  // 4) 不输出“某时减员/破门/断粮”等没有时间戳和因果记录的事件。
}
```

若产品确实要跨存档的事件时间线，最小方案是新增一个封顶 30 条的 `guideEvents` 数组（仅 `{gameTime, season, kind, text}`），在季节切换、建筑完工、粮食/木柴阈值穿越等位置写入；但它与 P0-1 事件账本职责重叠，建议只做内存环形缓冲，或等 P0-1 统一持久化。**不能把 `ledger` 曲线说成“事件时间线”。**

### 5. 不破坏的现有断言

- 总览页原有 6 张 `.statCard` 由 S23 精确断言，见 `tests/scenarios/s23_wellbeing.py:14-54`。新卡片必须使用 `.pageSection/.listCard`，不要新增 `.statCard`。
- S18 只筛选 `#pageContent .pageSection` 中 `textContent.trim().startsWith('中央堆场')` 的唯一行，见 `tests/audit.py:697-716`。不要改写“中央堆场 · 已入库 …”整句，也不要把它拆成多个以“中央堆场”开头的 section。
- S20/S21/S22 是把所有 `.pageSection` 文本映射后做包含判断，见 `tests/scenarios/s20_tools.py:167`、`tests/scenarios/s21_foodtypes.py:34`、`tests/scenarios/s22_hunter.py:180`；新增 section 通常安全，但不能删除或改写原有关键词。
- `golden.json` 主要来自 Node 模拟数值；本方案不改模拟、存档字段、常量或交付逻辑，预期无 golden diff。仍需以实际 `node tests/core.mjs` 为准。
- 静态检索未发现对总览页 `.pageSection` 总数的等值断言；但本任务预算禁止运行 `audit.py`，浏览器场景合入前必须补跑。

## ② 对“深度”的影响

引导不会替玩家决策：它只显示“当前瓶颈 + 一个可执行入口”，不自动选址、不自动分配、不扣资源、不强制建造顺序。文案应避免“必须建磨坊”这种绝对指令；例如原粮积压但玩家正在扩田时，可以显示为警告和可选动作。

线性序列的风险是把多解法压成单一答案。建议把“劈柴—磨粮—建房”做成**季节性并行检查项**，而不是前置解锁：

- 春季：开田、备木柴、观察粮食。
- 夏/秋：抢收、搬运、磨坊加工、必要时建房。
- 冬季：柴和口粮消耗；住房与工具/搬运作为持续瓶颈。
- 任一条件满足后，对应步骤从“待办”变为“当前正常/已交付”，但不锁定其他建筑。

首年序列完成后不应弹出“通关”。接续内容应自然切换为持续经营检查：

1. 粮食品类与仓储容量（已有 P2-2、粮仓/搬运）。
2. 工具损耗、铁矿与铁匠链（已有 P2-1）。
3. 闲置原因、搬运队列与岗位调度（P0-2）。
4. 住房容量、人口增长、家庭/住户语义（P1/P2 后续）。
5. 贸易/过剩资源出口（P3 方向）。

如果首年卡片在第二年仍长期占满顶部，应允许折叠或在 `year>1` 后降为一行“持续经营提示”，避免新手期结束后变成噪声。

## ③ 对“易操作”的影响

新玩家不看文档时，应能在总览页直接看到“现在缺什么、点哪个按钮解决”。每个告警必须满足：

- 有明确资源/人口/队列数字；
- 有一个可点控件；
- 点击后要么进入对应建造模式，要么跳到对应管理页，要么直接调整搬运/岗位目标；
- 若资源不足，沿用现有放置失败提示，不制造“按钮点了没反应”。

可直接落地的例子：

1. **缺柴**：“冬季木柴不足，预计还能撑 X 秒” → 点“建劈柴场”进入放置模式；已有劈柴场时改为“去调整岗位/定位”。
2. **原粮积压**：“X 原粮等待加工，议事厅手磨较慢” → 点“建水磨”；已有水磨时跳建筑页加工位。
3. **住房满**：“人口已达容量，食物和健康满足增长条件” → 点“建民居”。
4. **工具不足**：“工具 X/Y，产出下降” → 按资源链显示“去采矿/建铁匠铺/安排铁匠”。
5. **搬运拥堵**：“X 批物资待运，Y 人空闲” → 点“增加搬运目标”或跳居民页。

移动端 390px 下必须复用现有纵向卡片、按钮换行和 `#pagePanel` 滚动容器（`src/template.html:30-33`），不要新增固定宽度横向表格。告警卡片应单列；主按钮与次要按钮使用现有 `.pageActions`/`.listCard` 布局。本轮未做浏览器真机检查，不能声称移动端已验证。

## ④ 对“写实”的影响

**基本无写实机制变化，属于纯 UI 解释层。** 它不新增柴耗、粮耗、工具损耗、人口增长或建筑效果，只把已有公式的输入、剩余时间和积压量翻译成玩家语言。

唯一需要谨慎的是“预计可撑多久”：

- 冬季柴耗是 `pop * 0.012/秒`（`src/50-world-step.js:28`），但实际生产、搬运、库存和建筑完工都会改变结果；文案应写“按当前人口和冬季消耗估算”，不要承诺精确剩余时间。
- 磨坊规则受 `millGrain`、在途原粮、搬运和岗位影响，不能只看 `totalGrain()` 就断言“磨坊停工”。应区分“库存有原粮但尚未送到磨坊”“磨坊有粮但缺工”“磨坊空转”。
- 住房提示不能说成“民居已绑定家庭”；当前只有容量，没有住户关系。文案应是“增加容量/允许新居民加入”，避免暗示真实家庭入住。

若后续把“卡点”接到 P0-1 的缺柴健康下降、断粮减员、破门事件，它才从解释层升级为可归因的过程反馈；本功能本身不产生新的硬后果。

## ⑤ 成本、风险与结论

### 量级与影响面

- 建议量级：**S（当前状态卡片）到 M（若含跨档事件时间线/新存档字段/自动化场景）**。
- 最小实现：约 1 个源文件 `src/70-pages.js`，新增纯函数、卡片 HTML 和少量样式；可复用现有 class，不改 `template.html`。
- 若做完整时间线：可能再改 `src/30-bootstrap-input.js`（消息/事件钩子）、`src/50-world-step.js`（季节/减员事件）或新增 `src/71-first-year-guide.js`，并增加存档字段与 `p2.afterLoad` 迁移。
- 测试：建议新增独立场景 `tests/scenarios/s24_first_year_guide.py`（audit 自动发现），覆盖状态矩阵和按钮动作；不需要改 `golden.json`。本评估按预算未运行 audit.py/浏览器。

### 主要风险

1. **误报/骚扰**：把 idle、初始木柴、临时原粮库存都当成危机。必须要求“有积压/缺岗/冬季/增长被卡”等条件，并允许折叠。
2. **假事件时间线**：`ledger` 只有近 61 秒且不持久化；若 UI 写成“历史事件”会误导。
3. **破坏精确 DOM 断言**：不能加 `.statCard`、不能改中央堆场整句、不能删除现有 section 关键词。
4. **移动端溢出/按钮不可点**：390px 下长文案和多按钮需要换行；需真机抽帧审查。
5. **目标完成后失效**：首年结束仍按新手教程显示会显得幼稚；需要降为持续经营检查或可关闭。
6. **与 P0-1/P0-2 重复**：缺柴、断粮、减员原因和 idle 原因最终应由事件账本/调度诊断承担；本卡只做聚合入口，不抢 P0-1/P0-2 的因果实现。

### 推荐结论

**推荐进入下一轮，但先做“只读当前目标 + 可执行动作”的 S 版，不做持久事件账本。** 它直接回应“新玩家不知道劈柴、过冬、磨粮、建房”的可感知问题，且不改数值、不碰核心契约、存档兼容成本低。完整事件时间线建议拆成 P0-1 的事件账本或独立环形日志，避免在引导卡里维护第二套事实源。

### 可复算验收判据

1. **初始渲染**：新档打开总览页，页面仍为 6 张 `.statCard`，S23 的健康/幸福卡片文案不变；“中央堆场”section 仍唯一且文本前缀/尾缀不变；`node tests/core.mjs` 通过。
2. **缺柴矩阵**：构造 `seasonIndex=3`、`villagers.length=5`、`firewood=0`，`goalState` 必须返回 `firewood` blocker，且动作是 `data-mode="woodcutter"` 或跳建造页；把木柴补到当前冬季消耗以上后 blocker 消失。
3. **磨粮矩阵**：`totalGrain()>=12` 且无可用水磨时返回磨粮 blocker 和 `data-mode="mill"`；已有水磨但无人时，动作应跳建筑页或定位磨坊，而不是继续提示“建造磨坊”。
4. **住房/工具/搬运矩阵**：
   - 人口满且食物/健康满足增长条件时返回住房 blocker 和 `data-mode="house"`；
   - `tools<posts` 时按 `ore`/铁匠铺/岗位给出唯一主动作；
   - 有未搬运 `groundLots` 且有 idle 居民时返回搬运 blocker 和 `haulers:1`；无待运物时不得报警。
5. **操作闭环**：每个 blocker 的主按钮点击后要么进入对应放置模式（`body[data-build-mode]` 变化），要么切换到对应页面/调整目标；不存在无 `data-mode/data-action/data-inspect` 的死按钮。
6. **存档与移动端**：旧档无新字段可正常加载；390px 宽度下卡片无横向滚动、按钮可点；实际浏览器抽帧审查保留截图。
7. **首年之后**：进入第二年或玩家手动折叠后，卡片降级为持续经营提示，不阻断游戏、不自动建造、不改变任何资源数值。

## 原型记录

**未做原型。** 原因：本轮优先交付设计与可复算判据；当前最有价值的是先固定纯函数输入/阈值和“不伪造事件历史”的边界，若直接写 60 行卡片，容易把未持久化的 `ledger` 包装成时间线，或在未跑浏览器时制造假完成状态。下一轮可按上述 `goalState(s)` 与现有 `data-mode/data-action` 代理做最小实现。

## 证据引用

- `docs/frosthold-vs-banished-analysis.md:145-146`：进阶成长/可玩性缺少目标、事件与反馈；建议首年目标、卡点、事件日志。
- `docs/frosthold-vs-banished-analysis.md:214`：第 10 条建议“首年目标序列 + 上下文高亮 + 事件日志”，文案只解释当前卡点。
- `docs/frosthold-vs-banished-analysis.md:228`：P0-3 验收口径为第一个冬季前理解劈柴/磨粮/建房、每个告警对应操作、截图留档。
- `_analysis/part-f-gap-analysis.md:145-149`：新手引导、失败归因和首年目标的差距；建议脚本化目标、toast/高亮、事件日志。
- `_analysis/part-f-gap-analysis.md:215-217`：首年目标序列、上下文高亮、事件日志的替代方案。
- `_analysis/part-f-gap-analysis.md:233`：P0-3 量级 S–M 与真人/脚本走查判据。
- `src/70-pages.js:3-6`：总览页状态与页面名。
- `src/70-pages.js:18-24`：总览页容量、低粮/低柴告警、6 张统计卡、库存与 P2 扩展行渲染。
- `src/70-pages.js:38`：居民页 idle、搬运目标、待料工地等待等现有派生量。
- `src/70-pages.js:58-64`：`data-mode`、`data-action`、`data-inspect` 的现有点击代理。
- `src/70-pages.js:66`：总览页每秒重渲染，只读派生卡片可随状态刷新。
- `src/35-hud.js:1-14`：人口容量、食物上限、原粮总量。
- `src/35-hud.js:19-39`：HUD 刷新与冬季 0 柴 `body[data-firewood-low]` 状态。
- `src/template.html:12-13`：顶部资源条与持久狼群告警容器。
- `src/template.html:30-33`：总览页面板与 `#pageContent` 容器。
- `src/30-bootstrap-input.js:12-13`：临时 `message()` 与 `setMode()` 放置模式切换。
- `src/49-economy.js:1-9`：近 61 秒经济采样 `ledger`，不是持久事件账本。
- `src/49-economy.js:11-14`：可用水磨统计。
- `src/49-economy.js:35-53`：议事厅/水磨磨粮逻辑。
- `src/49-economy.js:98-104`：磨坊/议事厅岗位的现有 `jobLimit` 条件。
- `src/12-p2-tools.js:36-55`：工具岗位、上限、产出倍率。
- `src/42-harvest.js:131-132`：搬运目标与 `activeHaulers()`。
- `src/50-world-step.js:23-28`：季节切换消息、冬季食物与木柴消耗公式。
- `src/50-world-step.js:36-42`：住房容量、食物/健康增长条件、狼群破门与资源损失。
- `src/10-defs-buildings.js:3-4`：建筑成本/岗位、初始资源与累计交付。
- `src/60-persistence-loop.js:2-8`：当前存档字段与读档回填；本方案不新增字段时无需迁移。
- `tests/audit.py:697-716`：S18 对唯一“中央堆场”section 文本的断言。
- `tests/scenarios/s23_wellbeing.py:14-54`：S23 对恰好 6 张 `.statCard`、健康/幸福文案及原四卡的断言。
- `tests/scenarios/s20_tools.py:167`、`tests/scenarios/s21_foodtypes.py:34`、`tests/scenarios/s22_hunter.py:180`：通过 `.pageSection` 文本包含关系验证新功能时的回归面。
