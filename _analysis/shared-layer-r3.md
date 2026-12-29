# Round 3 机制审议：共享接入层去重与完善

- 基点：`feat/first-year-slice` @ `71aa271`（`main` 停在 `1bcc564`）
- 分支/worktree：`exp/r3-shared-hooks` → `_worktrees/r3-shared-hooks`
- 日期：2026-12-29
- 范围：只做「共享接入层」的盘点 + 一个可运行的最小抽取原型；不改默认数值、rnd、golden、`REPORT.md`，不新增 `.statCard`。

---

## Q1 现状核实（代码事实，均在 71aa271 上核对）

### 1.1 世界推进钩子：链式猴子补丁，顺序只由文件名决定

- `src/11-p2-hooks.js` 定义 `p2.wellbeingStep=(dt)=>{}`，并注释「50 在耗粮、耗柴之后调用」；`p2.afterLoad=[]`。
- `src/15-p2-wellbeing.js` 顶层 `p2.wellbeingStep=p2WellbeingStep`（健康/幸福漂移），并挂 `p2.wellbeing.declineStep`。
- `src/17-causal-ledger.js` 先 `const p2LedgerWellbeingStep=p2.wellbeingStep`，再整体重赋值 `p2.wellbeingStep=function(dt){ p2LedgerWellbeingStep(dt); …边沿检测… }`；`declineStep` 同样包一层。
- 两个未合入原型在 17 之后继续包：
  - `exp/milestones-yearbook`（`src/17b-feedback-yearbook.js`）：`const ybFbOrigWellbeing=p2.wellbeingStep; p2.wellbeingStep=function(dt){ ybFbOrigWellbeing(dt); … }`。
  - `exp/events-almanac`（`src/19-almanac.js`）：`const _almanacWellbeingStep=p2.wellbeingStep; p2.wellbeingStep=function(dt){ _almanacWellbeingStep(dt); almanacTick(); }`。
- 实际执行顺序 = 文件名排序（15→17→17b→19）。每层都必须手动保存并调用原函数；任何一层抛错都会中断其后所有观察者，且没有统一错误隔离。`p2.wellbeing.declineStep` 目前只有 17 一个包装者。

### 1.2 读档回填：每个切片各写一套「null/有限性 + afterLoad」

- 新开局默认值写在文件顶层（`resources.x ??= dft` 或直接赋值），旧存档在 `p2.afterLoad.push` 里再判一次。
- 已核实的重复形态：
  - `12-p2-tools.js`：`ore/tools/toolWear` 与 `deliveries.ore/tools` 的 `==null||!Number.isFinite`，随后 `Math.max`/`clamp` 业务钳制。
  - `13-p2-food-types.js`：`afterLoad` 调 `syncFoodTypes()` 并处理粮仓存量分配（有业务逻辑，非纯缺省）。
  - `14-p2-hunter.js`：`resources.leather` 与 `deliveries.leather` 顶层 `??0`，`afterLoad` 再做有限性判空。
  - `15-p2-wellbeing.js`：`health/happiness/lastBreachAt` 顶层 `??`，`afterLoad` 再判有限性 + clamp + `p2NutritionInit()`。
  - `17-causal-ledger.js`：顶层 `Array.isArray` 兜底 `eventLog`，`afterLoad` 里 `p2LedgerLog()` 再兜底，并做边沿状态对齐。
  - `17b`：`resources.yearbookShownYear` 整数持久化 + 模块内 `ybFbShownYear` 双份缓存，`afterLoad` 对齐到当前 `year`（不补弹往年）。
  - `19-almanac`：`resources.almanac={fired,nextId,offer}` 的逐字段补全（`almanacEnsureState`），`afterLoad` 清过期 `offer` 并 `almanacSyncLine()`。
- `60-persistence-loop.js`：`resources=d.resources||resources`、`deliveries=d.deliveries||deliveries` 整体替换绑定，随后 `p2.afterLoad.forEach(fn=>fn())`；**单条迁移抛错会中断后续迁移**（无 try/catch）。

### 1.3 公告 / 总览行 / 模态 / 文案注册表 / 场景编号

- 消息：`30-bootstrap-input.js` 的 `message()` 把文本写进单个 `#status`，3.2s 后清 `recent` class；全仓约 50+ 处直接调用，覆盖建造、运输、季节、狼袭、人口、交易等。
- 总览附加行：`p2.pages.overviewLines` 是函数数组；17 用 `unshift`（最近事件），12/13/14 用 `push`，19 动态 `unshift`/`splice` 自维护显隐（无公告时不留空 `pageSection`）。`70-pages.js` 的 `overviewExtraHtml()` 统一包成 `<div class="pageSection">`。
- 模态：17b 惰性创建遮罩并挂 `document.body`（`#pageContent` 之外，避免被 `renderPage` 的 innerHTML 清掉），类名统一 `yb-*`，不使用 `.statCard`；19 的公告则是总览页内联卡片，没有独立模态。
- 账本类型文案：17 维护 `P2_LEDGER_LABELS`（9 个 type）+ `p2LedgerText()` 内的 cause 映射与逐 type 细节分支；19 直接 `Object.assign(P2_LEDGER_LABELS,{frost_warning,merchant_offer,merchant_trade,merchant_decline})`。新 type 若没有细节分支，账本行只显示中文 label 或原始 type（细节为空）。
- 场景注册：`tests/audit.py` 的 `discover_scenarios()` 按数字前缀（`s(\d+)`）注册，**同一前缀第二个文件会打印 `WARN ... ignored` 并静默跳过**。当前基点只有 `s24_first_year.py`；17b 与 19 两个原型都新增 `s25_*.py`（`s25_yearbook_feedback.py` / `s25_almanac.py`），合并时必有一个被忽略。
- 工程细节：`src/*.js` 混合 CRLF/LF（11/14/15/17/50/70 为纯 LF，60 为混合）；`build.mjs` 读入后把 CRLF 归一为 LF 拼接、再按模板行尾输出；`tests/core.mjs` 的 T0.1 会把构建产物与 `src/*.js` 归一后比对，改源码必须重新 `node build.mjs`。

---

## Q2 判断：哪些「改」、哪些「完善」、哪些「不动」

| 候选 | 结论 | 理由 |
|---|---|---|
| 有序 step 订阅/注册（替代链式猴子补丁） | **改（本轮已做）** | 17→17b→19 已形成三层隐式包装，顺序靠字典序、互不可见，且无异常隔离。一个 `p2.onStep` 就能让后两个原型改为「注册观察者」，并保持旧包装兼容。 |
| `afterLoad` 默认值/回填助手（resources/deliveries） | **改（本轮已做）** | 5 个现有文件 + 17b/19 都在重复「判空/有限性 + 注册读档」；收敛为 `ensureResource/ensureDelivery`，但**只收敛纯缺省/类型校验**，clamp、库存分配、边沿对齐等业务迁移仍留在各自 `afterLoad`。 |
| 统一一次性/去重字段命名与 schema 校验 | **完善（本轮只做一半）** | 字段形状校验（数组/普通对象/数值）由 ensure 覆盖；但「持久 marker + 模块内存缓存 + 读档对齐」在 yearbook（年份阈值）与 almanac（`fired` 表 + 待决 offer）里语义不同，抽通用 once-key 总线属于过度抽象。先立命名约定（见 Q3），等 17b/19 合入后再评估是否需要 `p2.once`。 |
| 统一公告/消息总线（`#status` 竞争、优先级、去重） | **不动（YAGNI）** | 50+ 个 `message()` 多为用户操作的即时反馈，3.2s 自动清是刻意设计；真正的并发覆盖很少（季节提示 vs 狼袭等），且消息时序被 s23/s24 等浏览器断言与 HUD 测试间接约束。优先级/去重总线会改变提示时序与 golden 轨迹，收益不确定。等出现可复现的「重要提示被瞬时提示冲掉」具体 bug 时，再做**增量式** `p2.announce({priority,dedupeKey,ttl})`，不替换 `message()`。 |
| overview 展示优先级/去重 | **完善（建议合并期做，本轮不动）** | 当前 `unshift/push` + 19 自删行能工作，但 17b/19 都可能动态增删行，且无统一 id 去重与空段折叠。建议合并时把条目改成 `{id,priority,render}` 注册（见 Q3），而非现在重排。 |
| eventLog type→文案注册表 | **完善（小，建议随 19 合入做）** | label 已可被 19 `Object.assign` 覆盖；真正缺的是**细节文案函数**注册（`frost_warning`/`merchant_*` 的 amount/secondsLeft 等）。本轮不提前建空注册表（base 里没有外部 type 消费者，属 YAGNI），在 Q3 给出 10 行级精确改法，19 合入时顺手接入。 |
| 模态层（body overlay 管理器） | **不动（YAGNI）** | 目前仅 yearbook 一个全局模态；惰性创建、唯一 id、点遮罩关闭、`yb-*` 样式已足够。等出现第二个全局模态（如交易/设置）需要堆叠、ESC、焦点管理时再抽 `p2.modal`。注意任何新模态仍须挂 body 且不得在 `#pageContent` 内使用 `.statCard`（s24 断言恰 6 张）。 |
| 场景编号分配规则（s25 静默忽略） | **完善（建议单独小提交）** | 这是测试基建问题，与共享层正交；本轮不扩大改动面。建议合并 17b/19 时直接错开编号（s25/s26），或让 `discover_scenarios` 对同前缀注册 `s25:<stem>` 并在汇总里显式列出可用名；至少把「WARN ignored」升级为非零退出/显眼报错，避免漏跑。 |

---

## Q3 共享接入盘点与去重方案

### 3.1 本轮落地的两个能力（`src/11b-p2-shared.js`，字典序在 11 之后、12 之前）

**A. 有序 tick 订阅 `p2.onStep(fn)`**

- `p2.stepHooks=[]`；`p2.onStep(fn)` 按注册顺序入列并返回 fn。
- 11b 把 `p2.wellbeingStep` 替换为 dispatcher：依次执行，单条抛错 `console.error` 后继续。
- 注册顺序 = 文件名顺序：15 先注册漂移，17 后注册账本观察，与旧「15 内层、17 外层」调用顺序一致。
- 兼容：dispatcher 本身仍是普通函数，17b/19 现有的 `const orig=p2.wellbeingStep; p2.wellbeingStep=...` 包装**不需要立即改也能跑**；新代码建议直接用 `onStep`。
- `p2.wellbeing.declineStep` 只有 17 一个观察者，保持直接包装，不造第二套订阅。

**B. 读档字段回填 `p2.ensureResource / p2.ensureDelivery` + `p2.onLoad`**

- `p2.ensureResource(key, fallback, isValid?)` / `p2.ensureDelivery(...)`：立即补当前会话默认值，并通过 `p2.onLoad` 注册读档后重填。
- `isValid` 可传 `Number.isFinite`（数值）、`Array.isArray`（数组）；不传时按 fallback 类型推断（数组/普通对象/非空标量）。
- 对象/数组默认值传**工厂函数**（`()=>[]`），避免同一引用被多局/多次读档共享并原地 mutate。
- `p2.onLoad(fn)` 是带 try/catch 的 `p2.afterLoad` 注册；单条迁移失败不再中断后续迁移。
- 关键实现细节：fill 闭包通过 **getter 每次取 `resources`/`deliveries` 绑定**，而不是在注册时捕获对象引用——`load()` 会整体替换 `resources`，捕获旧对象会把回填写进废弃对象（该问题由独立边界测试抓到并修复）。
- 本轮迁移：
  - 15：`health/happiness/lastBreachAt` 改用 `ensureResource(...,Number.isFinite)`；原 afterLoad 只保留 clamp 与 `p2NutritionInit()`（fill 注册更早，先填后钳）。
  - 14：`leather` 的 resources/deliveries 改用两个 ensure，删除重复 afterLoad。
  - 17：`eventLog` 改用 `ensureResource('eventLog',()=>[],Array.isArray)`，删除顶层三元与 afterLoad 里冗余的 `p2LedgerLog()` 兜底；边沿对齐逻辑保留。
- 不迁移：12 的 clamp/上限、13 的 `syncFoodTypes` 与粮仓分配、15 的 clamp/营养重建——这些是业务迁移，不是纯缺省。

### 3.2 给 17b / 19 的精确迁移改法（合并时使用，本轮未改这两个原型分支）

17b（`17b-feedback-yearbook.js`）：

```js
// 旧：const ybFbOrigWellbeing=p2.wellbeingStep;
//     p2.wellbeingStep=function(dt){ ybFbOrigWellbeing(dt); … };
p2.onStep(function(){
  // 原函数体（去掉 ybFbOrigWellbeing(dt) 调用）；异常已由 dispatcher 隔离，
  // 内部 try/catch 可保留也可精简。
});
```

持久 marker 可保留「资源字段 + 模块缓存」双写，但缺省回填一行即可：

```js
p2.ensureResource('yearbookShownYear', year, Number.isFinite);
// afterLoad 里仍需做：ybFbShownYear=resources.yearbookShownYear; 边沿状态 reset —— 这是业务对齐，保留。
```

19（`19-almanac.js`）：

```js
// almanacEnsureState 的纯形状补全：
p2.ensureResource('almanac', ()=>({fired:{},nextId:0,offer:null}),
  v=>v&&typeof v==='object'&&!Array.isArray(v));
// 旧的 wellbeing 链改为 p2.onStep(almanacTick)；
// afterLoad 里的「过期 offer 清理 + almanacSyncLine()」是业务迁移，保留（可改用 p2.onLoad）。
```

### 3.3 建议的命名与注册表约定（不强制现在改）

- 一次性/边沿状态：持久字段统一 `resources.<feature>ShownAt`（年份阈值）或 `resources.<feature>.fired`（键表）；模块内缓存只做同会话去重，读档后以 resources 为准重新对齐，不在读档时补记历史（避免流水漂移，见 19 现有注释）。
- 账本细节文案（19 合入时）：在 17 暴露一个小注册表，而不是继续扩大 `p2LedgerText` 的 if 链：

```js
// 11b 或 17 内：
p2.ledgerLabels = p2.ledgerLabels || {};
p2.ledgerDetails = p2.ledgerDetails || {};
p2.registerLedgerType = function(type, label, detailFn){
  if(label) p2.ledgerLabels[type]=label;
  if(typeof detailFn==='function') p2.ledgerDetails[type]=detailFn;
};
// p2LedgerText 末尾：if(!extra && p2.ledgerDetails[ev.type]) extra=p2.ledgerDetails[ev.type](ev)||'';
```

  19 即可 `p2.registerLedgerType('frost_warning','早霜预警',ev=>`${ev.amount} 畦仍在地里…`)`，不必改 17 的分支。本轮因 base 无外部消费者、且 19 尚未合入，未实现该注册表（YAGNI）。
- overview 条目（17b/19 都合入时）：把 `overviewLines` 从纯函数数组升级为 `{id,priority,render}` 注册，按 id 去重、按 priority 排序、render 返回空串时不输出 `pageSection`，替代 19 的 `indexOf/splice` 自维护。

### 3.4 场景编号

- 现状：`tests/audit.py:776-815` 同数字前缀只保留第一个文件，第二个 `WARN ... ignored`。
- 建议：合并时把两个 `s25` 错开（如 almanac=`s25`、yearbook=`s26`，或按实际提交顺序），并把 discover 的重复注册从静默 WARN 改为显式失败/非零退出，或支持 `s25:<stem>` 形式的唯一名。此项为测试基建独立改动，未包含在本提交。

---

## Q4 原型与验证

### 4.1 改动清单（提交 `exp/r3-shared-hooks`，基点 71aa271）

| 文件 | 净变化 | 内容 |
|---|---|---|
| `src/11b-p2-shared.js`（新增） | +72 | `onStep`/`onLoad`/`ensureResource`/`ensureDelivery`；文件末尾有换行，字典序位于 11 与 12 之间。 |
| `src/14-p2-hunter.js` | +4 / −8 | leather 双对象改用 ensure；删除重复 afterLoad。 |
| `src/15-p2-wellbeing.js` | +8 / −7 | 三个数值字段改用 ensure；漂移改 `p2.onStep`；afterLoad 只留 clamp/营养重建。 |
| `src/17-causal-ledger.js` | +8 / −6 | eventLog 改用 ensure；账本观察改 `p2.onStep`；删除冗余 `p2LedgerLog()` 兜底。 |
| `_analysis/shared-layer-r3.md`（新增） | 本文档 | 五节审议记录。 |

合计 src 净 +71 行（新增 72；跟踪文件 +20/−21）。所有改动文件保持原 LF 行尾，未做整文件 CRLF 归一。

### 4.2 验证结果（均在本 worktree 实跑）

- `node build.mjs`：成功，22 个模块（新增 `11b-p2-shared.js`），产物 `frosthold-threejs.html` **207,954 字节**（产物不入库）。
- `node tests/core.mjs`：**132/132 passed**（两次：36.0s、45.5s；boot 53 sims）。
- `py -3 tests/audit.py frosthold-threejs.html s24`：**8/8 passed，0 failed**（两次；第二次为 getter 修复后复跑）。覆盖：
  - S24.1 目标 chips、恰 6 张 `.statCard`、最近事件空态；
  - S24.2/3/4 三类卡点与按钮；
  - S24.5 事件顺序 `winter_start < firewood_empty_winter < food_empty < health_critical < villager_left`、人口 5→4、完整事件结构；
  - S24.6a 存档/读档 eventLog 逐字保留；S24.6b 旧档缺 eventLog 回填 `[]` 并渲染空态；
  - S24.7 无页面错误。
- 额外独立边界脚本（临时文件，未入库）：11/11 通过——数值 null/NaN 回填、合法值保留、数组工厂不共享引用、嵌套对象默认、deliveries、**load 整体替换 resources 后回填到新对象**、afterLoad 注册顺序、onLoad 异常隔离、onStep 顺序与异常隔离、旧 `p2.wellbeingStep` 包装仍兼容。
- 未跑全量 audit：基线存在 29 项已知旧断言漂移（项目约定不修），本次只按要求跑 s24 浏览器子集。

### 4.3 复现方式

```powershell
cd D:\GameDev\projects\frosthold\_worktrees\r3-shared-hooks
node build.mjs
node tests\core.mjs
py -3 tests\audit.py frosthold-threejs.html s24
```

### 4.4 明确未做

- 未改任何默认数值、`rnd()`、季节时长、人口/食物公式；未改 `golden.json`、`REPORT.md`、`docs/phase1-contracts.md`。
- 未新增 `.statCard`，未改 `#pageContent` 结构。
- 未修改 17b/19 原型 worktree（只读参考）；未合并、未 push。

---

## Q5 风险与整合顺序

### 5.1 风险

1. **订阅异常语义变化（低）**：旧链式包装中，内层漂移抛错会中断外层账本观察并向上抛；dispatcher 现在隔离单个订阅并 `console.error`。正常路径无差异（core 132/132、s24 8/8），但未来若某观察者依赖「抛错即停模拟」的行为，会被吞掉。已在 11b 注释说明；建议后续把关键核心钩子（如 15 漂移）与纯观察钩子在注册上区分，但当前无必要。
2. **NaN 校验变严（极低）**：15/14 新开局路径原来只判 `null/undefined`，现在 `Number.isFinite` 会把 NaN 也重置为默认。现有模拟不产生 NaN（core 不变量断言覆盖），读档路径原本就做有限性检查，因此实际行为只在「存档被手工写坏成 NaN」时更健壮。
3. **afterLoad 注册顺序（低，已核对）**：ensure 的回填回调在文件顶层注册，早于同文件后面的 clamp/业务回调，保证「先填后钳」。12/13 未迁移，其顺序不变；14 删除的 afterLoad 与顶层 ensure 语义等价。
4. **合并冲突面（中）**：17b 与 19 都改 `p2.wellbeingStep` 链并各加 afterLoad；若先合 11b，两者改为 `onStep` 后不再有同一行包装冲突，但仍可能在 overview 顺序、`s25` 文件名上冲突。17b/19 均不改 70 的 `goalState/goalGuideHtml`，与本提交对 15/17 的改动无文本重叠（17b 基于 71aa271，17 文件被本提交修改，合入时需 rebase 其包装段）。
5. **浏览器互斥锁**：s24 运行时遇到跨 worktree 浏览器锁排队（日志可见），属预期；不影响结果。
6. **未覆盖项**：本分支没有 17b/19 的实际浏览器验证（它们仍是独立 exp 分支）；overview 动态增删行、yearbook 模态的真机视觉未在本轮截图审查（本轮未新增 UI）。

### 5.2 建议整合顺序

1. 先合本提交（共享层 + 14/15/17 迁移）。`p2.wellbeingStep` 仍是可包装函数，**即使 17b/19 暂不迁移也不会坏**，可降低整合耦合。
2. 再分别 rebase 17b、19：把 `wellbeingStep` 链改为 `p2.onStep`，marker/state 回填改用 ensure（Q3 片段），并按「先合者占 s25、后合者改 s26」或落地 audit 去重改进解决场景编号。
3. 19 合入时顺带加 `p2.registerLedgerType` 细节注册表；17b/19 都合入后再做 overview 条目 id/优先级化。
4. 每步合并后按项目约定统一 `node build.mjs` + `node tests\core.mjs` + 对应浏览器场景；golden 与 REPORT 由整合者统一处理。

### 5.3 遗留待决

- 消息总线、overview 优先级、模态管理器、场景编号报错增强：本轮判定为「完善/YAGNI」，是否投入取决于 17b/19 合并后的真实冲突与视觉审查结果。
- 17b/19 迁移后的全量浏览器回归与截图视觉审查，留待各自合并 PR。
