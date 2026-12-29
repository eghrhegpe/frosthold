# Round 3 方向 B：Round 2 五原型整合冲突演练报告

- 日期：2026-12-29
- 仓库：`D:\GameDev\projects\frosthold`；独立 worktree：`_worktrees/r3-integration`
- 分支：`exp/r3-integration`，基点 `71aa271`（`feat/first-year-slice`），未 push、未合并 main
- 整合顺序：`caa4cf1`（快捷键）→ `5ab4438`（村民个体化）→ `f92b97d`（生活视觉）→ `bff2f00`（事件年鉴）→ `feb44eb`（年度回顾）
- 本报告只描述 worktree 内实际提交与验证结果；`golden.json`、`REPORT.md`、主工作区与其它 worktree 均未改动。

## 0. 结论速览

五个提交全部完成 cherry-pick，**没有需要人工裁决的源码文本冲突**：唯一的冲突是三个原型自带的 `_analysis/*.md` 评估文档在 `71aa271` 上处于“未跟踪/删除”状态（modify/delete），统一保留原型文档（`git add`）解决。`src/70-pages.js` 由 git 自动三方合并，首年目标与村民姓名/点行位于不同区域，合并后经 s24/s26 浏览器用例验证共存。

整合后补了两处必需的小修：

1. `17-causal-ledger.js` 的 `p2LedgerText` 补齐 `frost_warning / merchant_*` 的中文 label 与明细（19 号虽然用 `Object.assign` 补了 label，但明细为空，且账本独立加载时不完整）。
2. 测试撞号：`s25_yearbook_feedback.py` 改名为 `s26_yearbook_feedback.py`，内部 `S25.x` 标签同步改为 `S26.x`；`s25_almanac.py` 保留 s25。`audit.py` 无需改动（仅按文件名数字前缀注册，撞号时第二个被静默 WARN 忽略）。

验证：`node build.mjs` 成功（24 模块，231,273 字节）；`node tests/core.mjs` **132/132**（39,782 ms，53 个全新 sim）。浏览器子集 `s23 s24 s25 s26` 连续跑为 **27/29 通过**；两个失败均已隔离复跑定性（见 §3），不是整合引入的断言回归：

- `S23.3`：加载后真实时钟窗口内 health EMA 漂移（本机复跑 57.0 / 58.0，断言容差 ±0.2），任务已预告的已知时序脆弱点；happiness 与 `lastBreachAt` 精确保持，非持久化缺字段。
- `s26 crashed`：多场景连续进程中第 5 个全新浏览器上下文 `Page.goto` 60s 超时（`WinError 10053` 连接中止）；空闲隔离复跑 `s26` **8/8 通过**，原始 `feb44eb` 归档同用例也 **8/8 通过**，判定为连续 SwiftShader 负载下的浏览器启动/资源抖动。

---

## 1. 冲突文件 / 行表与解决方式

cherry-pick 后新提交 hash（`-x` 保留来源）：

| 顺序 | 来源 commit | 整合后 commit | 冲突情况 | 解决方式 |
|---|---|---|---|---|
| 1 | `caa4cf1` | `4e80753` | 无冲突，干净应用 | — |
| 2 | `5ab4438` | `c63ebcc` | `src/70-pages.js` 自动合并（无冲突标记） | 人工复核：两处改动在不同代码区，见下 |
| 3 | `f92b97d` | `ecc8690` | `_analysis/feature-living-visuals.md` **modify/delete**；`src/10-defs-buildings.js`、`src/18-living-fx.js`、`src/60-persistence-loop.js` 自动合并暂存 | `git add` 保留原型评估文档 |
| 4 | `bff2f00` | `61ff6e5` | `_analysis/feature-events-almanac.md` **modify/delete**；`src/19-almanac.js`、`tests/scenarios/s25_almanac.py` 干净新增 | `git add` 保留原型评估文档 |
| 5 | `feb44eb` | `c6b4b1f` | `_analysis/feature-milestones-yearbook.md` **modify/delete**；`src/17b-feedback-yearbook.js`、`tests/scenarios/s25_yearbook_feedback.py` 干净新增 | `git add` 保留原型评估文档 |

### 1.1 为什么三个 `_analysis/*.md` 报 modify/delete

`71aa271`（以及 `1bcc564`）的树里**没有跟踪任何 `_analysis/` 文件**（主工作区的 `_analysis/` 是未跟踪目录）。而 `f92b97d` 的父提交是 `f55d86c`（`exp: 评估 聚落视觉反馈`），该文档在原型分支上已存在、`f92b97d` 又修改了它；cherry-pick 三方合并的 base 含该文件、ours（`71aa271`）视为删除、theirs 修改，于是报 modify/delete。

这些是原型自己的评估记录，不是运行时代码；按“保留各原型行为/记录”的最小原则选择**接受 theirs**（`git add <doc>` 后 `cherry-pick --continue`）。未删除、未改写内容。

### 1.2 `src/70-pages.js` 自动合并复核（第 2 个提交）

自动合并把两部分并入同一文件，经逐段核对互不覆盖：

- 文件顶部（`pageNames` 之后）：村民个体化新增 `VILLAGER_SURNAMES / VILLAGER_GIVEN / villagerName()` 与 `VILLAGER_STATE_LABELS`。
- 居民页模板：`const states=VILLAGER_STATE_LABELS`；每行加 `data-villager="${i}"`、标题改为 `${villagerName(i)} · 居民${i+1}`。
- 点击委托：新增 `[data-villager]` 分支，填充 `#inspectTitle/#inspectText` 并定位。
- 首年切片的 `goalState()/goalGuideHtml()`（`renderPage` 总览分支）位于另一区域，未被改动；s24.1 与 s26.1 均验证「当前目标」四 chips、6 张 `.statCard` 仍在。

合并后全仓 grep 无 `<<<<<<< / ======= / >>>>>>>` 残留。

### 1.3 行尾

`src/17-causal-ledger.js` 与被改名的 `s26_yearbook_feedback.py` 在改动前均为**纯 LF**（CRLF=0），本次编辑按原行尾写入，未做整文件 CRLF/LF 规范化。其余 cherry-pick 文件由 git 按原 blob 保留。

---

## 2. 整合后实际改动的文件

### 2.1 五个 cherry-pick 带入的文件（已在各自提交中）

- `4e80753`：`src/30-bootstrap-input.js`（+20 快捷键）、`_analysis/feature-hotkeys-batch.md`
- `c63ebcc`：`src/70-pages.js`（净 +7/−3 级别：姓名、点行、状态表、点击委托）、`_analysis/feature-villager-identity.md`
- `ecc8690`：`src/18-living-fx.js`（新，96 行）、`src/60-persistence-loop.js`（+1/−1，每帧 `updateLivingFx(now,real)`）、`src/10-defs-buildings.js`（烟囱/水车 userData 标记，2 处）、`_analysis/feature-living-visuals.md`
- `61ff6e5`：`src/19-almanac.js`（新，220 行）、`tests/scenarios/s25_almanac.py`（220 行）、`_analysis/feature-events-almanac.md`
- `c6b4b1f`：`src/17b-feedback-yearbook.js`（新，212 行）、`tests/scenarios/s25_yearbook_feedback.py`（149 行）、`_analysis/feature-milestones-yearbook.md`

### 2.2 本次整合修复（工作区相对 `c6b4b1f` 的增量，将在整合提交中）

1. **`src/17-causal-ledger.js`（+13 行）**：
   - `P2_LEDGER_LABELS` 增加 `frost_warning / merchant_offer / merchant_trade / merchant_decline` 中文 label（`19-almanac.js:54-59` 已有一份相同的 `Object.assign`，这里在账本侧兜底，使账本独立加载/无头 core 也完整）。
   - 新增 `P2_LEDGER_COST_NAMES={leather:'皮革',tools:'工具'}`。
   - `p2LedgerText` 增加四个明细分支：
     - `frost_warning`：`秋末 N 畦作物待收（约剩 S 秒）`
     - `merchant_offer`：`N 项换货待决`
     - `merchant_trade`：`皮革/工具 -cost · 口粮 +amount`
     - `merchant_decline`：`婉拒行商，本季不再提示`
   - **措辞避让**：s25.2c 在入冬后断言所有 `pageSection` 不再含实时横幅独有句子「畦作物仍在地里」。账本「最近事件」历史行在入冬后仍保留，若明细复用该原句会误判横幅未摘除。因此账本措辞用「秋末 N 畦作物待收」，与横幅文案分离。实测 s25.2c 通过，历史行显示为：
     `早霜预警 · 第1年秋 · 秋末 1 畦作物待收（约剩 8 秒）`。

2. **测试改号 `tests/scenarios/s25_yearbook_feedback.py` → `tests/scenarios/s26_yearbook_feedback.py`**：
   - `git mv` 改名；文件内 25 处 `S25`（docstring、`check("S25.x …")` 名称、打印标题、注释里的交叉引用）同步替换为 `S26`，**无逻辑改动**。
   - 原因：`tests/audit.py` 的 `discover_scenarios()`（约 776–813 行）只按文件名数字前缀注册，`s25_almanac.py` 与 `s25_yearbook_feedback.py` 同时存在时，第二个打印 `WARN scenario s25 ... ignored: name already registered` 并被静默跳过。
   - 已确认 `audit.py` 不需要其它改动：注册只依赖 `^s(\d+)_.+\.py$` 前缀；全仓没有其它代码/脚本按旧文件名引用该测试（仅原型自己的 `_analysis/feature-milestones-yearbook.md` 历史记录里出现旧路径，按“历史文档不改写”保留）。

3. **`_analysis/round2-integration-report.md`（本文件，新增）**。

### 2.3 明确未改

- 未改 `golden.json`、`REPORT.md`、`tests/audit.py`、`tests/check_align.py`、`tests/core.mjs`。
- 未改 `50-world-step.js`、`60-persistence-loop.js` 的模拟数值；`17b/18/19/30/10` 保持 cherry-pick 原样。
- `node build.mjs` 产物 `frosthold-threejs.html` 与 `tests/_serve/` 均被 gitignore，未入库。

---

## 3. 测试输出摘要与失败判断

### 3.1 构建与单元测试

```
node build.mjs
→ built frosthold-threejs.html: 24 modules, 231273 bytes
  （顺序：…17-causal-ledger.js, 17b-feedback-yearbook.js, 18-living-fx.js,
    19-almanac.js, 20-villagers.js …；字典序即 17 < 17b < 18 < 19 < 20）

node tests/core.mjs
→ CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 39782 ms total
```

core 不引用 `p2LedgerText/eventLog`（grep 无命中），账本展示层补文案不影响 132 项数值/轨迹断言。

### 3.2 浏览器子集（一次连续进程：`s23 s24 s25 s26`）

命令（PowerShell，worktree 根）：

```powershell
py -3 tests\audit.py frosthold-threejs.html s23 s24 s25 s26
```

结果 **27 PASS / 2 FAIL（SUMMARY 27/29）**。场景注册日志确认 `s25 <- s25_almanac.py`、`s26 <- s26_yearbook_feedback.py` 均被发现，**无撞号 WARN**。

| 场景 | 结果 | 说明 |
|---|---|---|
| s23 wellbeing | 4/5 | 仅 S23.3 失败，见 3.3 |
| s24 first-year | **8/8** | 目标 chips、6 张 statCard、最近事件空态、柴火/原粮/住房卡点、账本边沿顺序与存档、旧档回填、无页面错误全部通过 |
| s25 almanac | **10/10** | 早霜去重/入冬摘除、行商成交/婉拒/不重弹、存档与旧档回填、无页面错误；账本新文案按预期出现且不污染横幅断言 |
| s26 yearbook | 5 项通过后场景崩溃 | S26.1–S26.5 通过；S26.6 新开 `b.new_context()` 时 goto 超时，S26.6/S26.6b/S26.7 未执行，见 3.4 |

组合影响专项核查（任务点名项）：

- **`.statCard` 恰 6**：S24.1、S25.1、S26.1 均断言 `==6` 通过。17b 模态用独立 `yb-*` 类且挂 `document.body`，不进 `#pageContent`，不增加 statCard。
- **s24 前缀/最近事件**：S24.1 仍为「最近事件 · 暂无…」；S24.5 边沿顺序 `winter_start < firewood_empty_winter < food_empty < health_critical < villager_left` 与 pop−1 保持。
- **yearbook 模态与 almanac 横幅同屏**：S25.2c→`fast(90)` 跨到入春 y2 时 17b 会弹年度模态，随后 S25.3 手动把季节拨到秋季并成交。模态在 `#pageContent` 之外，不影响 `_overview` 取 section/按钮；测试用 `element.click()`（DOM 点击，不做命中检测），S25.3a/b、S25.4 全过。真实玩家流程中模态需先关闭才会进入秋季，二者自然同屏窗口很短（见 §4 风险）。
- **包装链顺序**：实测 `15` 定义 `p2.wellbeingStep` → `17` 包一层（账本边沿）→ `17b` 再包（年度/卡点）→ `19` 最外层（年鉴 tick）。`18-living-fx` 不包装 wellbeingStep，只在渲染循环调 `updateLivingFx`。s24.5 账本顺序与 s26 弹模态均符合该顺序。

### 3.3 S23.3 失败定性：已知真实时钟漂移，非持久化缺陷

失败证据（连续组）：

```
FAIL S23.3 save + reload preserves resources.health / happiness / lastBreachAt
  {'health': 58.00000000000003, 'happiness': 65, 'lastBreachAt': 777.5}
```

隔离单跑 s23 复现：`health 57.000000000000014`，`happiness=65`、`lastBreachAt=777.5` 精确；S23.4 旧档回填、S23.5 无页面错误通过。

机理：`open_game()` 内 `page.goto` 后还要等 `#loading.hide` 再 `wait_for_timeout(300)`，而 `gameSpeed=0` 是在 `open_game` **返回之后**才设置；这段真实加载窗口里模拟以默认速度推进，health EMA 向实时营养目标移动，±0.2 的固定容差在本机 SwiftShader 调度下被突破（任务背景已预告“health 56.2→58、容差 0.2 的加载后真实时钟漂移，不是持久化缺字段”）。

判断：

- 保存/读档字段本身正确：`happiness` 与 `lastBreachAt` 两次都精确，S23.4 证明旧档回填路径正常。
- 五个原型均未改 health EMA、食物覆盖度计算、存档 schema 或 `gameSpeed` 初始化；`60` 号仅在渲染循环尾部追加纯视觉 `updateLivingFx`，不改变固定步长累加。
- 这是**既有测试时序脆弱性**（断言假设“读档后世界冻结”，但冻结发生在加载窗口之后）。本次按任务要求不修改该断言/核心契约；建议的根治方式见 §4 P2。

### 3.4 s26 崩溃定性：浏览器/资源瞬时抖动，隔离复跑通过

连续组与第二次隔离复跑均在 S26.6（全新 `b.new_context()` 后的第 5 个启动页面）报：

```
TimeoutError: Page.goto: Timeout 60000ms exceeded ... waiting until "load"
ConnectionAbortedError: [WinError 10053] 你的主机中的软件中止了一个已建立的连接。
```

第三次在机器空闲、且启动时曾排队等浏览器锁的情况下隔离复跑 `s26`：**S26.1–S26.7（含 S26.6 工具解除 toast、S26.6b 柴不 toast、S26.7 无错误）8/8 通过**。

旁证：把原始 `feb44eb` 用 `git archive` 解到本 worktree 临时目录（不触碰其它 worktree）构建并跑其 s25（同一份 new_context 用例），也是 **8/8 通过**。崩溃发生在文档 `load` 阶段、游戏逻辑尚未执行，且无 pageerror；判定为连续多个 SwiftShader 浏览器/上下文后的进程资源或本地 HTTP 连接抖动，**非本次整合代码缺陷**。`_probe_orig/` 临时目录已删除。

> 遗留：该抖动在“一次 audit 进程连续跑多个场景 + 每个场景多次 reload/新开 context”时更容易出现；若 CI 复现，建议按 §4 P2 给 goto/新上下文加有限重试并把“导航超时”与“断言失败”分开统计。

---

## 4. 组合后暴露的共享逻辑问题（按优先级）与原型返工点

### P1 — 多原型共用 `p2.wellbeingStep` 包装链，但没有注册契约

现状：`17`、`17b`、`19` 都是

```js
const orig = p2.wellbeingStep;
p2.wellbeingStep = function(dt){ orig(dt); /* 自己的边沿/tick */ };
```

执行顺序完全依赖文件名排序（`17→17b→19`）和“必须先调 orig”的隐式约定；`15-p2-wellbeing.js` 只定义了初始函数，`11-p2-hooks.js` 没有提供有序 hook 注册。新增一个包装（例如未来的 20 号之后的系统）若忘记 `orig(dt)`、或文件名字典序变化，会静默吞掉账本/年度/年鉴的边沿事件，且很难从单测发现。

**建议（shared-hooks 抽象）**：在 `11-p2-hooks.js` 提供 `p2.onStep(fn, {order})` 之类的有序注册，内部统一保证“先执行基础模拟、再按 order 跑观察者”，并在启动时校验包装链无重复/无断链；把“季节切换、年切换、tick 结束”做成显式事件发射（`p2.events.emit('seasonChange', …)`），让 17/17b/19 订阅同一变更，而不是各自比较 `year/seasonIndex` 快照。

### P1 — 事件类型、文案、成本键、cause 分散在多个文件，缺少统一目录

- `17` 持有 `P2_LEDGER_LABELS` 与本次新增的 `P2_LEDGER_COST_NAMES`；`19` 又 `Object.assign(P2_LEDGER_LABELS, …)`，`cause` 字符串（`early_frost`、`merchant`、`threshold` 等）在 17/19 各写一遍；`17b` 直接按 `e.type==='villager_grew'` 统计并复用 `p2LedgerText`。
- 新增事件类型时，生产者（19）、历史展示（17）、年度回顾（17b）三处都可能漏改。本次就出现“19 补了 label 但 17 的明细为空”的缺口。

**建议**：建一个集中的事件目录（如 `16-ledger-types.js` 或并入 `11`），`type → {label, detail(ev), costName?, cause}`，生产者只发类型与结构化字段，展示层（17 总览行、17b 年度卡）统一渲染；加一条 core/audit 检查：“`p2LedgerPush` 用到的每个 type 都有 label+detail 分支”。

### P2 — 总览页“一行一个 pageSection”，实时公告与历史流水靠全文子串区分

`p2.overviewExtraHtml()` 把每个 `overviewLines` 函数包成 `<div class="pageSection">`；17 用 `unshift` 常驻“最近事件”，19 用 `unshift/splice` 动态增删实时公告。s25.2c 只能用横幅独有短语「畦作物仍在地里」是否还存在来判断横幅摘除，而账本历史行永久保留同主题文字——本次必须刻意让两处措辞不同，属于脆弱耦合。

**建议**：给实时公告行与历史事件行加稳定 `data-overview-line="<id>"`（或分区容器：`#live-banner` 与 `#recent-events`），测试按 id/结构化数据断言，不依赖自然语言子串；`overviewLines` 支持显式 `{id, html, active}` 而不是函数数组 + 手动 splice。

### P2 — `goalState()` 与 17b 的“卡点真解除”判定是两套业务口径

`goalGuideHtml()` 从 `goalState()` 派生目标/卡点；17b 又自己实现 `ybFbResolver`（`workingMills()`、`p2.tools.posts()`、`groundLots`、`popCap()`）和 0.5s 轮询 diff。两套条件可能随迭代漂移（例如水磨“在运转”的判定、工具“配齐”的口径），且 17b 不写账本、只靠内存 `Set` 去重。

**建议**：让 `goalState()` 同时输出每个 blocker 的 `clear` 条件/解除版本号，反馈层只订阅 `active→cleared` 边沿并复用同一谓词；避免每 0.5 秒全量扫描建筑/地面。s26.6 当前用真实 `fast` 时序触发，也可改为直接驱动状态机的确定性单步。

### P2 — 读档迁移/afterLoad 多注册者无版本与优先级

17 对齐 `cold/sick` 边沿、17b 对齐 `yearbookShownYear` 与已解除集合、19 清理过期 `offer`，三者都挂 `p2.afterLoad`，执行顺序靠文件序（17→17b→19）。目前各自幂等、问题不大，但缺统一 `resources.schemaVersion` 与“读档不补记边沿事件”的共同约定（19 注释已自觉遵守，17 用状态对齐实现，17b 不补弹）。

**建议**：afterLoad 支持 `order` 与迁移版本号；把“旧档缺字段回填 + 边沿状态对齐 + 不追溯补弹/补记”写成共享 helper 与测试模板。

### P3 — 测试编号撞号仅 WARN，且内部标签与文件名前缀可漂移

`discover_scenarios()` 对重复数字前缀只打印 WARN 并忽略后者（本次 s25 撞车即被静默跳过）；改名后文件内 `S25.x` 也需要手工同步。

**建议**：撞号改为启动失败（非零退出）或显式 registry；加一个小检查：文件名前缀、文件内 docstring/`check` 标签前缀一致。本次已把 yearbook 统一为 s26/S26。

### P3 — 浏览器测试时序与资源稳定性

- S23.3 建议在 `open_game` 导航前用 Playwright `add_init_script` 预置 `window.__frost` 不可行（`__frost` 由页面注入），可改为：加载后立即 `gameSpeed=0` 的同时用 `page.evaluate` 在首次 `requestAnimationFrame` 前冻结，或把该断言改为固定步长 `fast()` 后再比对（与 s24.5 一致），消除真实墙钟窗口。
- s26 第 5 个 `new_context` 导航超时：goto 增加 1 次重试；audit 汇总把“浏览器/导航失败”与“业务断言失败”分开，避免误判为原型回归。
- 连续跑全量 audit 时建议保留跨 worktree 互斥锁（已存在）并在本机给 SwiftShader 预留更多内存/串行化场景。

### 各原型需要返工/确认的点

- **hotkeys-batch（`30-bootstrap-input.js`）**：当前只屏蔽 `input/textarea/contentEditable`；yearbook 模态、其它全屏 overlay 打开时按空格/数字仍会触发背景操作（Space 暂停、数字切建筑）。建议模态打开时统一拦截快捷键；数字键按 `#buildbar` 实际顺序映射，动态 `addBuildButton` 插入会改变前 10 个快捷键位置，建议改用 `data-build` 映射而非序号。
- **villager-identity（`70-pages.js`）**：姓名由数组下标 `i` 确定性生成（超过 256 人追加序号）。居民死亡/岗位重排导致数组位置变化时，同一居民的名字会漂移；建议在 `makeVillager` 时分配稳定 `v.id`/名字种子，展示按 id 取名。本次未发现与 `20-villagers.js`（纯 InstancedMesh 渲染层）重复。
- **living-visuals（`18-living-fx.js` + `10-defs-buildings.js`）**：烟囱锚点仅覆盖 `blacksmith/hall`，本次把 hall 烟囱从“仅 house”扩成 house+hall；烟口坐标是按几何手调的，**尚未做真机抽帧视觉审查**（用户偏好要求三维改动实际截图）。建议补 `tests/shots.py` 截图确认 hall 烟囱/水车旋转与粒子不穿模；每帧全量遍历建筑 + 64 粒子池在 96 人规模下需看 FPS（`document.body.dataset.fps`）。
- **events-almanac（`19-almanac.js`）**：
  - label 与 17 重复注册（本次已在 17 兜底，长期应按 P1 集中）。
  - 成交回滚只覆盖“粮仓满/库存不足”等分支；`p2.food.add` 部分入账的回滚路径建议补一个边界用例（s25 当前覆盖成功、婉拒、存档，未覆盖成交时容量不足的回滚）。
  - 玩家手动跨季节（测试里直接改 `seasonIndex/seasonTime`）会让年度模态与行商横幅同屏；真实流程因模态阻塞需先关闭，风险低，但建议“模态期间公告排队/延后”或模态关闭后再刷新公告。
- **milestones-yearbook（`17b-feedback-yearbook.js`）**：按 P2 与 `goalState` 统一解除口径；模态为 `position:fixed` 且挂 body，s26 已验证不影响 `#pageContent` 计数，但需真机确认移动端遮罩与滚动；年度事件只过滤 `resources.eventLog` 当年，外部类型文案本次已补齐。
- **整合本身**：`17b/19` 都在 `p2.wellbeingStep` 上做了 try/catch 兜底（17b 外层、19 仅 `almanacPushLedger` 内部），单原型异常不会拖垮主循环，但**错误会被静默吞掉**；建议开发期把被 catch 的异常上报到 `window.__frost.errors` 或 console.error，便于 audit 的 pageerror 之外发现逻辑问题。

---

## 5. 整合后场景编号与复现命令

### 5.1 编号安排（audit 自动发现，无撞号 WARN）

| 编号 | 文件 | 内容 |
|---|---|---|
| s23 | `tests/scenarios/s23_wellbeing.py` | 健康/幸福卡片、持久化、旧档回填（S23.3 时序脆弱，见 §3.3） |
| s24 | `tests/scenarios/s24_first_year.py` | 首年目标/卡点 + 因果账本（8 项全过） |
| s25 | `tests/scenarios/s25_almanac.py` | 早霜预警、旅商换货/婉拒、存档（10 项全过） |
| s26 | `tests/scenarios/s26_yearbook_feedback.py` | 年度回顾模态 + 卡点解除反馈（原 s25_yearbook 改名；隔离复跑 8/8） |

`tests/audit.py` 按文件名数字前缀注册；`s25` 现在唯一对应 almanac，yearbook 为 `s26`。

### 5.2 复现命令（PowerShell，worktree 根 `_worktrees/r3-integration`）

```powershell
# 1) 拼接单文件（产物不入库）
node build.mjs

# 2) 单元/确定性模拟基线
node tests/core.mjs

# 3) 浏览器子集（跨 worktree 互斥锁自动排队，可能数分钟）
py -3 tests\audit.py frosthold-threejs.html s23 s24 s25 s26

# 单独复跑某个场景（S23.3 时序、S26.6 浏览器抖动建议隔离重跑）
py -3 tests\audit.py frosthold-threejs.html s26
py -3 tests\audit.py frosthold-threejs.html s23
```

不跑全量 `audit.py`：`1bcc564` 基线本身有约 29 项旧断言漂移（任务背景已说明），与本次整合无关。

### 5.3 提交与边界

- 整合修复提交（本次）仅显式加入：
  - `src/17-causal-ledger.js`
  - `tests/scenarios/s26_yearbook_feedback.py`（由 `s25_yearbook_feedback.py` `git mv`）
  - `_analysis/round2-integration-report.md`
- 五个 cherry-pick 提交（`4e80753`、`c63ebcc`、`ecc8690`、`61ff6e5`、`c6b4b1f`）已在分支历史中。
- 未 `push`、未合并 main、未动 `golden.json`/`REPORT.md`/主工作区/其它 worktree；`frosthold-threejs.html` 与 `tests/_serve/` 不入库。

## 6. 遗留风险（收口）

1. **S23.3 在本机连续跑稳定失败（57.0/58.0 vs 56.2±0.2）**：根因是加载窗口内模拟未冻结的已知时序问题，非字段丢失；建议按 §4 P3 修测试冻结方式，而非放宽断言到掩盖真实漂移。
2. **s26 多场景连续进程的新上下文导航超时**：隔离与原始分支均通过，倾向环境/资源；若 CI 复现需加重试与错误分类。
3. **包装链与事件目录仍是隐式契约**：本次靠文件名序和人工复核保证，后续再加观察者/新事件类型时，建议先落 §4 P1/P2 的共享抽象与自动检查。
4. **视觉原型未做真机抽帧**：`18-living-fx` 的烟囱/水车对齐与性能需按项目惯例用 `tests/shots.py` 截图确认。
5. **村民姓名按数组下标生成**：死亡/重排后姓名漂移，建议改稳定 id。
