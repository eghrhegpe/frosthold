# 功能感评估：目标达成反馈 + 第一年回顾（里程碑/年终总结）

> 2026-12-29 · 只读评估（未做代码原型）。基点：`feat/first-year-slice` @ `71aa271`，
> 评估分支 `exp/milestones-yearbook`（worktree `_worktrees/milestones-yearbook`）。
> 方法：读 `docs/first-year-slice.md`、`src/17-causal-ledger.js`、`src/70-pages.js`（`goalState/goalGuideHtml/renderPage`）、
> `src/50-world-step.js`、`src/60-persistence-loop.js`、`src/30-bootstrap-input.js`（`message`）、
> `src/35-hud.js`（`refreshHUD`）、`src/12-p2-tools.js`、`tests/core.mjs`（T6.2）、`tests/scenarios/s24_first_year.py`，
> 并对照 `docs/feature-eval-round1.md` 与 `docs/frosthold-vs-banished-analysis.md`（P1-4/P2-5）。
> 硬预算 8 分钟：未跑 `node build.mjs`/`core.mjs`/浏览器审计（**本分支无 src 改动**，基线 `71aa271` 的 132/132 与 s24 8/8 由 first-year-slice 契约记录）。

---

## Q1 功能感增量：玩家具体会看到/点到/感受到什么

当前 first-year-slice 把"为什么卡住"讲清楚了（4 个步骤芯片 + 5 类卡点按钮），但**目标从"未完成"变"完成"时没有任何庆祝或确认**：芯片只是静默换 ✓，卡点卡片静默消失；`message()` 状态行只在建筑完工、新居民、狼袭等事件上触发，且文案是"建筑施工完成"，不是"你解决了原粮积压"。玩家的反馈闭环停在"看到问题"，没有"问题被我解决"的正反馈。

三个具体瞬间（按价值/成本排序）：

1. **入春第一张「第 1 年回顾」卡（可感知强度：高；工作量 M，约 120–180 行）**
   第一个冬天结束、春播开始时，屏幕中央弹一张可关闭的年度结算：人口、口粮、木柴、完工建筑数、本年新增/离开居民、账本大事（断柴/断粮/狼袭/新居民等）、下一年目标。玩家第一次得到"我这一年做成了什么、损失了什么"的汇总，而不是只在总览页看六个实时数字。这是 Banished 类经营游戏"年度节奏"的最小替代（原版无年度报告，但有季节循环与人口/资源的年度对比），也是天然的截图/分享时刻。
   - 数据全部现成：`villagers.length`、`resources.food/firewood`、`buildings.filter(b=>b.progress>=1).length`；
     增减与大事从 `resources.eventLog` 按 `e.year===刚结束的年` 过滤（`villager_grew/villager_left` 带 `amount`，其余类型有 `p2LedgerText()`）。
   - 注意年份口径：`50-world-step.js:20-21` 在 `seasonIndex` 3→0 时先 `seasonIndex=0` 再 `year++`，所以入春瞬间新 `year=N`，**回顾的是 `N-1` 年**（第 1 个冬天结束时 `year` 从 1 变 2，弹"第 1 年回顾"）。

2. **卡点解除的一句正反馈（可感知强度：中；工作量 S，约 40–80 行）**
   水磨开始加工、工具补齐、住房腾出床位、积压物资被搬走时，对应卡点从列表消失的瞬间，用现有 `message()` 给一句结果导向文案，例如"原粮积压已缓解：水磨开始加工"、"工具已配齐，产出倍率恢复"。区别于现在的"水磨建造完成"（完工 ≠ 瓶颈解除：水磨可能缺工、缺原粮），反馈挂在**卡点条件真正消失**的边沿上。
   - 必须做去抖与季节过滤：`goalState()` 的 `firewood` 步骤在春夏 `need=0` 时天然为 done，秋季又会重新 active（`70-pages.js:23`），若每次翻转都弹会变成噪声；建议只对 `grain/housing/tools/haul` 四类稳定卡点做"曾 active 持续 ≥数秒 → 消失"的边沿，或直接用业务条件（`workingMills().length>0`、`tools>=posts`、`pop<cap`、待运批次清零）的持续态判定。

3. **一次性里程碑 toast（可感知强度：中；工作量 S–M，约 60–100 行；成就墙/持久画廊为 L，本轮不做）**
   首座水磨、首件自产铁器、首次击退狼群、人口到 8、首座粮仓，各给一次命名提示（"里程碑：第一座水磨运转"）。其中：
   - 首磨/首仓/人口 8 可纯派生：`buildings.some(b=>b.type==='mill'&&b.progress>=1)`、granary 同理、`villagers.length>=8`。
   - **首件铁器不能用 `resources.tools>0`**：`resources.tools` 初始就是 20（`12-p2-tools.js:23`）且会被消耗（`12-p2-tools.js:116` 每次生产 -1）。正确信号是只增不减的 `deliveries.tools>0`（`12-p2-tools.js:6,26`），或"铁匠铺完工且首次交付工具"。
   - **首次击退狼群当前无任何持久计数**：击杀分支只在 `50-world-step.js:10` 调 `clearRaid()` + `message('哨塔击退了狼群…')`，破门分支在 `:42` 也调 `clearRaid()`。需要包装 `clearRaid`（进入前判断 `raid&&raid.hp<=0`）或包装 `message` 文案来识别；要跨 reload 不重复，需一个持久计数器（见 Q3/Q4），否则只保证当次会话不重复。
   - 已有文案重叠：民居完工（`45-villager-ai.js:356`）、新居民（`50-world-step.js:39`）、击退狼（`50:10`）都已有 `message()`。里程碑 toast 的增量是**命名/成就语义 + 去重**，不是再弹一条同质消息；建议同屏多条时用队列或至少冷却，避免 3.2s 单行 `#status` 互相覆盖（`30-bootstrap-input.js:12`）。

**工作量汇总**：仅"回顾卡 + 卡点解除"最小垂直切片约 S–M（新文件 ~100–140 行 + 可选 CSS ~30 行 + 浏览器场景 ~150–250 行）；加 5 个里程碑 toast 为 M；做成可回看的成就墙/历年统计页为 L，不建议本轮。

---

## Q2 契合与冲突：与现有系统、Round 1 已评内容的衔接

### 契合点（可直接复用的既有机制）

- **`goalState()` 是纯派生、无状态、无存档**（`70-pages.js:12-51`）：卡点解除检测只需在模拟侧保存"上一次卡点 id 集合"做 diff，不新增判断口径，不复制公式。
- **事件账本已是边沿触发 + 持久化 + 旧档回填的成熟范式**（`17-causal-ledger.js`）：`resources.eventLog` 随 `resources` 整体存档（`60-persistence-loop.js:2` 的 `resources` 字段），`p2.afterLoad` 对齐边沿状态（`17:109-116`）。年度回顾的"本年大事"直接消费它；里程碑/年度去重可照同一套"模块级边沿变量 + afterLoad 对齐"模式。
- **入春边沿可观察而无需改 `50-world-step.js`**：季节推进与 `year++` 在 `50:19-23`，但 `p2.wellbeingStep(dt)` 在 `50:29` 被调用，且 17 已经把它包了一层（`17:78-98`）。新模块按文件名排在 17 之后（如 `18-feedback-yearbook.js`），再包一层即可链式调用，在 `year` 变化时触发。
- **`message()` 是现成的全局反馈出口**，写 `#status`、3.2s 自动淡出（`30:12`）。已核实 `refreshHUD()`（`35-hud.js:19-39`）只更新各数字节点与 `inspectText`，**不写 `#status`**；`renderPage()` 每秒只在页面面板打开时重绘 `#pageContent`（`70:116`），而 `#status` 在 `#pageContent` 之外，toast 不会被每秒重绘冲掉。
- **年度数据的其余来源都是全局标量/只增计数器**：`year/seasonIndex/villagers/resources/buildings/deliveries`，无需新实体。
- **根因报告本来就把这件事列成待办**：`frosthold-vs-banished-analysis.md:145` P1-4"轻量里程碑序列（首个无减员冬天、人口阶段、稳定磨坊/工具链、首次贸易）…里程碑可存档/读档并有断言"（M）；`:246` P2-5"建筑/村民状态反馈"；`:255` 把 P0-1+P0-2+P0-3 定义为"可归因的第一个冬天"，并要求"恢复反馈"。本评估是 P0-3 落地后的自然收尾，不是新方向。

### 冲突与边界

- **与 Round 1 矩阵的衔接**：Round 1 已把 P0-3（goalState，S，最先做）和 P0-1a（eventLog，S）列为推荐项；在 `feat/first-year-slice` 上两者都已实现（`docs/first-year-slice.md`）。本轮不重复评估"该不该做引导/账本"，只回答"引导之后的正反馈与年度结算"。Round 1 提到的 house-occupancy（P1-1，床位/入住三态）若后续合入，会让年度卡的"新居民/离开原因"更准，但**不阻塞**本切片：当前 `villager_grew/villager_left` 已带人口快照。
- **不要把 `goal_done`/`blocker_cleared` 塞进 `eventLog` 主环形（建议，非禁止）**：
  1. 账本定位是"故障/压力因果"，9 类事件全是负面或人口变动（`17:16-20`），总览"最近事件"行按告警文案渲染（`17:36-51,119-123`）；混入"目标完成"会稀释告警语义，且 s24 对"最近事件"行的断言是前缀级（`s24_first_year.py:53,201`），新增类型若出现在最近 3 条可能改变测试可见文本。
  2. 目标步骤随季节来回翻转（备冬柴秋缺春满），若记录需按"每年度每步骤一次"额外去重，而环形只有 100 条，首年之后的正面事件还可能把真正的故障事件挤掉。
  3. 一次性里程碑本就是"成就"语义，与因果时间线不同。**建议**：年度大事仍读 eventLog；goal 解除只走即时 toast（不落账）；若产品坚持统一时间线，再给 eventLog 加 `goal_done/goal_cleared` 类型，并在总览行过滤只显示压力类、补 s24 断言。
- **s23/s24 断言红线**：
  - s23/s24 用 `document.querySelectorAll('#pageContent .statCard').length` 断言恰好 6 张（`s24_first_year.py:40,58`）。年度模态必须挂在 `#pageContent` **之外**（body 直接子节点的 fixed overlay），且不要在总览模板里新增 `.statCard`；模态内若用卡片样式请换类名（如 `yb-stat`）。
  - s24 断言总览存在以"当前目标"/"最近事件"开头的 section、4 个芯片文案、旧档无 `eventLog` 时回填"暂无"（`:52-58,201-203`）。不要改 `goalState/goalGuideHtml` 的现有字符串与 `17` 的标签表。
- **golden 与确定性**：T6.2 只快照 12 个键（`tests/core.mjs:972-980`：t/season/food/wood/stone/pop/buildings/deliveries/removedForest/clearedRock/roads/villagerStates），**不比较 `resources` 全量**，所以新增 `resources.yearbookShownYear` 一类标量不会动 golden；但边沿包装必须只读、不修改 `resources/year/seasonIndex/rnd`，且 `message()` 的 setTimeout 不影响模拟状态（现有代码已大量使用）。注意 T0.1：改了 src 必须 `node build.mjs`，否则 core 直接报"html is stale"（`core.mjs:140-145`）。
- **存档结构**：`save()` 显式列举字段，但 `resources` 是整对象写入（`60:2`），新键自动落盘；`load()` 用 `resources=d.resources||resources`（`60:3`），旧档缺键时 `afterLoad` 兜底。不建议为此改存档白名单或做建筑/村民迁移。
- **不碰 `50-world-step.js` 共享行与 `rnd()`**：入春、狼袭、增长都在该文件；本方案只在 `p2.wellbeingStep` 外层和可选的 `clearRaid` 外层做观察，数值与随机序列不变。这与 first-year-slice 已采用的"50 仅多传 reason 标签"约束一致。

---

## Q3 实现路径：文件、行数、触发点、最小切片

### 推荐文件改动（MVP：年度回顾 + 卡点解除 toast）

1. **新增 `src/18-feedback-yearbook.js`**（`build.mjs:28-36` 自动按文件名拼入，无需改清单；文件末尾必须有换行，否则 T0.1/构建一致性报错），预计 **110–160 行**：
   - `p2.afterLoad.push(...)`：初始化 `fbLastYear=year`、`fbPrevBlockers`、`fbMilestoneSeen`（从当前派生状态填充，读档不补弹、不重复 toast）；`resources.yearbookShownYear` 缺省时对齐为当前 `year`（旧档不补历史年度回顾）。
   - 包装 `p2.wellbeingStep`（链式包在 17 的包装之外）：
     - 检测 `year` 增加（等价于入春）：`completedYear=year-1`；若 `resources.yearbookShownYear!==completedYear`（或内存边沿未消费），组装年度数据并弹出模态；写 `resources.yearbookShownYear=completedYear` 并调用一次全局 `save()`（`save` 是函数声明，运行时已定义；不写也有 5s 自动存档）。
     - 每 ~0.5 游戏秒（用 `gameTime` 节流，避免每 0.05s tick 调 `goalState`）计算 `goalState()` 的 blocker id 集合与步骤状态，做 diff；仅对稳定卡点的"active 持续后消失"调 `message()`。
   - 年度数据纯函数 `yearbookStats(y)`：人口/食物/木柴/完工建筑数；`eventLog.filter(e=>e.year===y)` 汇总 `villager_grew/villager_left` 的 `amount`、事件文本复用 `p2LedgerText`；下一年目标直接取 `goalState()` 的 steps/blockers 数据（展示用，不必复用 `goalGuideHtml` 的外层 section 文案，避免与 s24 前缀耦合）。
   - 模态：惰性创建一个 `div#yearbookModal`（fixed 全屏遮罩 + 卡片 + 关闭按钮），`display:none` 时 `pointer-events:none`，绝不插入 `#pageContent`；关闭只隐藏。样式可内联在 JS 里（保持"只改 1 个 src 文件"），或追加 `src/ui/base.css` 约 25–35 行（第二个文件）。
2. **里程碑（可作为同文件第二批，约 +50–80 行）**：`fbMilestones()` 纯派生表（`mill`/`deliveries.tools>0`/`pop>=8`/`granary`/可选退狼），afterLoad 初始化已达成集合，新达成走 `message()` 或轻量 toast 队列。退狼若要跨 reload 去重，新增一个 `resources.raidDefended`（或 `firstRaidDefendedAt`）并在包装 `clearRaid` 时写入；否则仅会话内去重。
3. **新增浏览器场景 `tests/scenarios/s25_yearbook_feedback.py`**（audit 自动发现 `s<N>_*.py`，约 150–220 行）：
   - 快进到冬季末尾（直接置 `seasonIndex=3;seasonTime=89` 再 `stepWorld` 若干次，或用现有 fast 入口）断言 `#yearbookModal` 出现、年份/数字与 `resources` 一致、eventLog 大事渲染；
   - 关闭后同一春天不再弹；`reload` 后不重复弹（marker/afterLoad 对齐）；
   - 构造"原粮积压→水磨运转"或"工具不足→tools 补齐"，断言卡点解除 toast（`#status` 文本）出现且只出现一次；
   - 回归：`#pageContent .statCard` 仍为 6、当前目标/最近事件行不变（s23/s24）。
4. **不改动**：`src/50-world-step.js`、`src/17-causal-ledger.js`、`src/70-pages.js`（MVP 内）、`src/60-persistence-loop.js`（`resources` 整对象已覆盖新键）、`tests/golden.json`、`REPORT.md`、`rnd()`。若选择 CSS 独立文件或持久化退狼计数，需在 `docs/first-year-slice.md` 或新契约小节补一行（`yearbookShownYear` 为可选单整数、旧档 `||` 兜底）。

**最小可行切片（建议先做）**：只做"入春年度回顾模态 + 原粮/工具两类稳定卡点解除 toast"，不做里程碑表、不做成就墙、不做年度历史页。预计净增 ~120–150 行（单新文件）+ 一个 s25 场景。

---

## Q4 风险

1. **确定性 / golden**：观察代码不得修改任何模拟状态、不调 `rnd()`、不新增每 tick 随机。T6.2 只比 12 个键（`core.mjs:972-980`），但 T0.1 要求构建产物与 src 一致——实现后必须 `node build.mjs` 再跑 `node tests/core.mjs`（基线 132/132，约 32s）。`message()` 的定时器在 Node 测试里已被现有代码反复使用，无新增进程挂起风险（若新代码直接用 `setTimeout` 做 toast 队列需确认 core 的 stub 行为，优先沿用 `message()`）。
2. **存档迁移与 reload 重复弹窗**：
   - 无持久 marker 时，靠 afterLoad 把边沿变量对齐到当前 `year/season`（17 的做法），读档不会补弹；但"入春 tick 已发生、模态未关、5s 自动存档尚未触发"的极小窗口内关页面，下次加载因边沿已对齐而**漏弹**（不重复）。
   - 若要求"必达"，用 `resources.yearbookShownYear`：触发时立即写并 `save()`。旧档无此键时 afterLoad 初始化为当前 `year`（不补往年回顾）。该键随 `resources` 自动落盘，不需要改 save 白名单。
   - 模态"关闭"与"已展示"要区分：marker 在**弹出时**写（而非关闭时），避免玩家不关弹窗就退出导致重复弹；代价是未阅读也标记已读，可接受（或关闭时写，配合 5s 自动存档）。
3. **renderPage 重绘冲掉 UI / 模态拦截点击**：模态必须在 `#pageContent` 外、且 `display:none` 时 `pointer-events:none`（或 `visibility:hidden`），否则每秒 `innerHTML` 重绘会销毁模态，隐藏态也不能挡住地图点击。`#status` 已确认不被 HUD 刷新覆盖，但 `message()` 3.2s 后会淡出，连续里程碑会互相覆盖——多条同时达成时要么队列，要么接受"只显示最后一条"。
4. **移动端/390px**：模态用 `position:fixed;inset:0;overflow-y:auto`、`max-height:85vh`、大关闭按钮；复用现有 `src/ui/mobile.css` 的断点（`@media (max-width:…)` 已有 `#raidAlert` 适配，`:116`）。年度卡内容在窄屏纵向堆叠，不新增横向表格。
5. **模拟继续运行的体验问题（需产品决策，不建议擅自改）**：项目当前没有暂停按钮（`gameSpeed` 仅 1/2/3，`30:13` 附近）。年度模态弹出时世界仍在跑，玩家可能在阅读时断粮/被狼袭。可选方案是"模态打开期间临时 `gameSpeed=0`、关闭恢复原速度"（渲染循环 `60:23` 按 `gameSpeed` 累加，置 0 即暂停；不改数值、golden 走 `stepWorld` 直调不受影响），但这改变浏览器实时行为，属于交互契约调整，建议先做独立浏览器验证或作为可选项，MVP 可先不暂停（模态可快速关闭，且入春通常是安全窗口）。
6. **性能**：`goalState()` 每次调用会 `filter` 建筑/村民/地面批次并多次求 `popCap/workingMills/posts`；不要每 0.05s tick 调，按 `gameTime` 每 0.5–1s 节流（真实时间 10Hz HUD 循环也可挂接，但 `60:23` 的 HUD 循环里目前不做页面逻辑，保持在模拟侧节流更稳）。eventLog 最多 100 条，年度过滤很轻。
7. **范围膨胀 / 年度统计缺口**：eventLog 是环形 100 条，第 2 年以后"当年大事"可能被挤出（尤其频繁断粮/狼袭时）；"新居民/离开"依赖账本边沿，若某类事件在旧档缺失则年度汇总为 0 而非错误。若产品要"历年回顾/年度对比/成就墙"，应另立 `resources.yearSummaries`（每年一份聚合快照）或成就注册表——这是新存档结构与迁移，应单独评估，不塞进本切片。MVP 明确只保证第 1 年（事件量小、环形不会溢出）。
8. **与 s24/旧审计的兼容**：s24 之外的浏览器全量审计基线本就有 29 项旧文案漂移（first-year-slice 契约已记录），不要修；本切片只跑 `s23/s24/s25` 与 core。新模态若在测试截图时默认可见会污染截图，必须默认隐藏、仅边沿触发。
9. **重复反馈噪声**：建筑完工、人口增长、狼袭已有 `message()`；卡点解除 toast 要与这些文案错开（报"瓶颈/加工链恢复"而非"建筑完工"），并对同一卡点加冷却，避免玩家反复拆建时刷屏。无音频系统，本轮不做声音（根因报告 P2-5 的 WebAudio 可另立）。

---

## Q5 结论

**有条件值得做，且建议作为 `feat/first-year-slice` 的第一个反馈收尾切片（MVP）**：它把已落地的"目标/卡点"从静态清单升级为"解决有回响、跨年有结算"，全部数据可从 `resources` + `eventLog` + 全局标量派生，不改数值、不碰 `rnd()` 与 `50-world-step.js` 共享行、不碰 golden 与 s23/s24 断言；唯一可选的存档字段是一个整数 `resources.yearbookShownYear`（旧档 afterLoad 对齐，可不加）。条件是：模态挂在 `#pageContent` 外、边沿状态 afterLoad 对齐、卡点 toast 做季节/冷却去抖、真机 390px 与 reload 不重复弹窗经浏览器场景验证；"模态打开时暂停模拟"和"里程碑持久成就表/历年汇总"作为独立决策，不进 MVP。

**最小垂直切片（一句话目标）**：
> 第一个冬天结束、入春的瞬间，弹一次「第 1 年回顾」卡（人口/口粮/木柴/完工建筑/新增与离开/账本大事/下一年目标），并在水磨或工具卡点首次解除时用现有 `#status` 给一条不重复的正反馈；仅新增 `src/18-feedback-yearbook.js`（+可选 CSS）与 `tests/scenarios/s25_yearbook_feedback.py`，不修改 50/rnd/存档结构/golden。

**验收方式**：
- `node build.mjs; node tests/core.mjs` → 132/132；
- `py -3 tests\audit.py frosthold-threejs.html s25 s24 s23` → 新场景全过、s24 8/8、s23 仍恰好 6 张 `#pageContent .statCard`；
- 浏览器实测（fast ≤60 游戏秒或直接置 `seasonTime`）：入春弹一次、关闭后不重弹、reload 不重复；卡点解除 toast 只出现一次；390px 窄屏可滚动关闭；
- 若加 `yearbookShownYear`：旧档（无该键）加载不补弹、不报错；
- 里程碑第二批（首磨/首铁/人口 8/首仓/退狼）按 Q3 派生表接入，退狼跨 reload 去重需先定是否加持久计数器。

**未做原型的说明**：本任务硬预算约 8 分钟，且核心疑点（包装 `p2.wellbeingStep` 观察年份、`resources` 整对象存档、T6.2 键子集、`#status` 不被重绘冲掉）均已通过读码与 first-year-slice 在 `71aa271` 的已验证实现（132/132、s24 8/8）确认；年度模态的真实视觉/暂停行为需浏览器截图与 s25 验证，留给实现分支。

---

## 6. 原型实现与验证（2026-12-29 追加，应驳回“只交设计”后补做）

已在本分支落地可运行 MVP，**只新增 2 个文件、未改任何既有 src/测试/golden**：

| 文件 | 行数 | 内容 |
| --- | --- | --- |
| `src/17b-feedback-yearbook.js`（新） | 212 | 入春年度回顾模态 + 4 类稳定卡点首次解除 toast |
| `tests/scenarios/s25_yearbook_feedback.py`（新） | 149 | 8 项浏览器检查（弹窗/去重/旧档/工具 toast/火柴负向/无报错） |

### 触发点与实现口径

- **入春回顾**：链式再包 `p2.wellbeingStep`（17 已包一层；文件名 `17b-` 保证排在 `17-` 之后、`18/19` 预留名之前）。在 `seasonIndex===0 && year>prevYear` 边沿取 `completedYear=year-1`，组装人口/口粮/木柴/完工建筑/新增与离开（`eventLog` 按 `e.year===completedYear` 过滤，`amount` 求和）/本年大事（复用 `p2LedgerText` 并去掉重复的“第 N 年·季节”前缀）/下一年目标（`goalState()` 的 chips）。
- **去重 marker**：`resources.yearbookShownYear` 记“最近已弹的入春后新年份”，触发时写入并立即 `save()`；模块内 `ybFbShownYear` 双保险。`p2.afterLoad` 中旧档缺字段时**对齐为当前 `year`、不补往年**；读档后 `ybFbLastYear=year`，不会因 year 边沿重复弹。
- **卡点解除 toast**：每 0.5 游戏秒（`gameTime` 节流）调一次 `goalState()` 做 active id diff；仅 `grain/housing/tools/haul` 四类，且必须再通过业务条件确认（水磨在运转 / 住房容量真的增加且 pop<cap / 工具数≥岗位数 / 未指派地面批次清零），避免粮食被消耗、人口离开等“假解除”。`firewood` 按要求不做 toast；每类每会话首次解除只弹一次，`afterLoad` 时已满足解除条件的 id 直接标记已触发（读档不补 toast）。
- **模态**：惰性创建，`document.body` 直挂（在 `#pageContent` 之外，`renderPage` 每秒 `innerHTML` 不会清掉）；默认 `display:none`（无遮罩、不可点），类名全部 `yb-*`，**未使用 `.statCard`**；关闭按钮与点遮罩均可关，窄屏 3 列网格 + 滚动。
- 全程只读：不写 `eventLog`、不调 `rnd()`、不改数值/存档结构（`yearbookShownYear` 随 `resources` 整对象自动落盘）、不改 `50-world-step.js` 与 `17-causal-ledger.js`。反馈层整体包 try/catch，异常不影响模拟主循环。

### 实测结果（Windows / py -3 + playwright，浏览器锁排队）

- `node build.mjs`：**22 modules，213,305 B**，T0.1 构建一致性 PASS。
- `node tests/core.mjs`：**132/132 PASS**（53 个 fresh sim；T6.2 golden 未变，脚本 3 年跑中两次入春均安全走过模态分支，Node DOM 桩无异常）。
- `py -3 tests\audit.py frosthold-threejs.html s25`：**8/8 PASS**。覆盖：初始无模态且仍 6 张 `.statCard`/当前目标在；冬→春弹「第 1 年回顾」5 个统计块且 `yearbookShownYear=2`（实测事件列表含“入冬/冬季断柴”）；关闭后同春不重弹；save+reload 不重弹；删 marker 的旧档对齐当前年不补弹；工具不足→补齐后 `#status` 出现“目标达成：工具已配齐…”；秋缺柴不产生目标 toast；跨 4 个页面无 pageerror。
- `py -3 tests\audit.py ... s24`：**8/8 PASS**（当前目标 4 芯片、6 statCard、最近事件、账本边沿与旧档回填均未受影响）。
- `s23`：4/5，唯一 FAIL 为 **S23.3**（保存 health=56.2，reload 后实测 57.0/58.0，容差 ±0.2）。读码确认是**加载后真实时钟漂移**：`open_game` 等待期间游戏仍按变速运行、健康 EMA 继续向目标漂移，`lastBreachAt` 与 happiness 均精确保持；本改动只在入春边沿只读观察并写一个整数 marker，不推进模拟、不改健康/幸福公式。任务 hint 已注明“S23.3 偶发”，且 S23.4（定点 85、容差 ±1.5）PASS；属基线时序抖动，未在本切片修复。

### 剩余项（本 MVP 明确不做）

- 成就/里程碑 toast（首磨、首铁、人口 8、首仓、退狼）与成就墙/历年统计页：按原评估留第二批；“首件铁器”信号应使用只增的 `deliveries.tools`（`resources.tools` 初始 20 且会损耗），“首次退狼”需包装 `clearRaid` 或加持久计数。
- 模态弹出时世界仍在运行（当前无暂停/暂停变速）；是否在弹窗期间临时 `gameSpeed=0` 属交互契约调整，需独立确认，未做。
- 年度大事受 `eventLog` 环形 100 条限制，多年后可能被挤出；长期历年汇总需新增年度聚合字段，另立迁移。
- 未做 390px 真机截图/视觉审查（仅 CSS 断点与 Playwright 桌面视口验证）；建议实现合入前补一张移动端截图。
