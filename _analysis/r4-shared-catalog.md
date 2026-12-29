# Round 4：共享 step 订阅收口与事件账本目录

- 日期：2026-12-29
- 基线：`origin/main` @ `c6fd003`（Round 2/3 已整合）
- Worktree：`_worktrees/r4-shared-catalog`
- 分支：`exp/r4-shared-catalog`
- 范围：迁移 17b/19 到 `p2.onStep`，收敛账本事件类型目录，新增独立验证脚本；不改模拟数值、随机流、golden、`REPORT.md` 或浏览器场景。

## 1. 结论

17、17b、19 的主世界推进观察现在都通过 `p2.onStep` 注册；文件加载顺序仍为 **15 漂移 → 17 账本边沿 → 17b 年度反馈 → 19 年鉴 tick**。17b/19 不再保存并重新赋值 `p2.wellbeingStep`，因此后续 Phase 3 增加观察者时不会再被链式包装顺序或漏调原函数影响。

事件文案从 17 的 if/else 链和 19 的 `Object.assign(P2_LEDGER_LABELS, ...)` 收敛为可枚举目录：

- `p2.ledgerTypes`：`type -> { label, detail }`
- `p2.ledgerCauses`：cause 中文映射
- `p2.ledgerCostNames`：成本键中文映射
- `p2.ledgerLabels`：旧全局 `P2_LEDGER_LABELS` 的兼容镜像
- `p2.ledgerTypeLabel(type)` / `p2.ledgerDetail(ev)`
- `p2.registerLedgerType(type, { label, detail, costNames, causeLabels })`

未知类型仍回退为原始 `type`；没有目录明细时保持历史空明细，若事件自带 `ev.detail` 则作为可选结构化兜底。

## 2. 具体改法

### 2.1 `src/11b-p2-shared.js`：本轮不需要扩展能力

已核对：

- `p2.onStep(fn)` 按注册顺序执行，`p2.stepHooks` 可被测试读取；
- dispatcher 已隔离单个订阅异常；
- 观察者可直接读取模块级 `year`、`seasonIndex`、`seasonTime`、`gameTime` 等快照。

因此没有新增 season/year 事件总线。当前需求只是“在 step 中读季节/年份变化”，全局快照已足够；显式 `seasonChange/yearChange` 发射属于更大的事件契约，等 Phase 3 有多个真实消费者时再做，避免本轮扩大契约。仅更新注释，明确 17b/19 已迁移、注册顺序和未来扩展点。

`p2.wellbeing.declineStep` 仍是 17 独占的独立钩子；它不是 `wellbeingStep` 链，且没有第二个观察者，本轮不造第二套订阅。

### 2.2 `src/17-causal-ledger.js`：目录化 label/detail/cause/cost

原来的 `P2_LEDGER_LABELS`、`P2_LEDGER_COST_NAMES`、`p2LedgerText()` 内 cause 表和 13 个 if/else 明细分支，改为：

```js
const P2_LEDGER_CAUSE_LABELS = { ... };
const P2_LEDGER_COST_NAMES = { ... };
const P2_LEDGER_TYPES = {
  winter_start: { label: '入冬', detail: ev => `...` },
  // ...
  frost_warning: { label: '早霜预警', detail: ev => `秋末 ${ev.amount ?? 0} 畦作物待收（约剩 ${ev.secondsLeft ?? 0} 秒）` },
  merchant_trade: { label: '行商换货', detail: ev => `${p2LedgerCostName(ev.costKey)} -${ev.cost ?? 0} · 口粮 +${ev.amount ?? 0}` },
  // ...
};
```

`p2LedgerText(ev)` 现在只负责：

1. `label = p2LedgerTypeLabel(ev.type)`；
2. 季节前缀；
3. `extra = p2LedgerDetail(ev)`；
4. 拼接原有格式。

文案逐字保留，包括：

- `秋末 N 畦作物待收（约剩 S 秒）`；
- `N 项换货待决`；
- `皮革/工具 -cost · 口粮 +amount`；
- `婉拒行商，本季不再提示`。

实时横幅仍使用独有句子「畦作物仍在地里」；账本历史行继续使用「秋末 N 畦作物待收」，所以 s25.2c 判断横幅摘除时不会被历史事件行干扰。

`P2_LEDGER_LABELS` 保留为从目录生成的兼容对象；`p2.registerLedgerType()` 注册新类型时会同步更新它。注册 API 还允许合并 `costNames` 和 `causeLabels`。

### 2.3 `src/17b-feedback-yearbook.js`：移除链式包装

旧代码：

```js
const ybFbOrigWellbeing = p2.wellbeingStep;
p2.wellbeingStep = function(dt) {
  ybFbOrigWellbeing(dt);
  // 年份边沿、0.5s 卡点检查
};
```

改为：

```js
p2.onStep(function() {
  try {
    // 原年份边沿与节流检查；不再手动调用前一层。
  } catch (e) { /* 保留反馈层局部隔离 */ }
});
```

注册发生在 17 之后、19 之前，因此入春边沿和卡点轮询的执行位置不变。`resources.yearbookShownYear`、模块缓存、`afterLoad` 对齐、保存与模态逻辑均未改。

### 2.4 `src/19-almanac.js`：移除 label 覆盖和链式包装

旧代码有两处耦合：

```js
Object.assign(P2_LEDGER_LABELS, { frost_warning, merchant_offer, ... });
const _almanacWellbeingStep = p2.wellbeingStep;
p2.wellbeingStep = function(dt) {
  _almanacWellbeingStep(dt);
  almanacTick();
};
```

现在：

- 四个事件的 label/detail 已在 17 的目录中集中维护，19 只产生结构化字段和实时公告；
- `p2.onStep(almanacTick)` 注册为最后一个 step observer；
- 早霜去重、行商 offer、成交/婉拒、存档清理、总览行增删、点击委托均未改。

### 2.5 `tests/verify_event_catalog.mjs`：独立验证

新增 Node 脚本，不修改 `tests/core.mjs`。它做四层检查：

1. **静态写入扫描**：遍历 `src/*.js`，解析 `p2LedgerPush(...)` 与 `almanacPushLedger(...)` 第一个参数中的字符串类型；`almanacPushLedger(type, ...)` 这类转发变量单独识别，真实字面量由调用点覆盖。
2. **运行时目录检查**：用与 `tests/core.mjs` 相同的惰性 DOM/THREE stub 在 vm 中执行真实构建产物，枚举 `p2.ledgerTypes`，对每个类型检查非空 label/detail、完整账本文本、旧 label 镜像、成本/原因映射、注册 API 和未知类型兜底。
3. **实际写入路径**：对 13 个已知类型调用 `p2LedgerPush()` 并渲染，确认没有 `undefined`/`NaN`。
4. **订阅契约**：读取 `p2.stepHooks`，用函数源码特征确认 15→17→17b→19；包装每个 hook 计数，确认一次 dispatcher 中每个 observer 恰好执行一次；注册抛错 observer 和后续 marker，确认异常隔离；源码扫描确认 17/17b/19 不再赋值 `p2.wellbeingStep`，且都调用 `p2.onStep`。

## 3. 验证结果

### 3.1 构建与独立脚本

```text
node build.mjs
→ built frosthold-threejs.html: 32 modules, 315774 bytes
```

```text
node tests/verify_event_catalog.mjs
Event catalog verification: 119 passed, 0 failed
```

脚本输出覆盖：

- 13 个静态扫描类型与 13 个目录类型；
- 每类 label/detail/账本文本；
- 成本键 `leather/tools`、原因映射；
- 未知类型原始 label、空 detail、`ev.detail` 兜底；
- `registerLedgerType` 合并与非法 type 报错；
- 15→17→17b→19 顺序、单次执行、异常隔离；
- 17/17b/19 无 `p2.wellbeingStep =` 链式赋值。

### 3.2 core 回归

```text
node tests/core.mjs
CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 42577 ms total
```

T0.1 确认构建产物与 `src/*.js` 同步；T6.2 golden 脚本轨迹仍通过，说明模拟数值、随机流和账本事件时序未变。

### 3.3 浏览器子集

命令：

```bash
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s24 s25 s26
```

首次连续运行：

- **s24：8/8 通过**。账本顺序 `winter_start < firewood_empty_winter < food_empty < health_critical < villager_left`、人口 5→4、存档/旧档回填、6 张 `.statCard` 均保持。
- **s25：10/10 通过**。早霜去重、入冬摘除实时横幅且账本历史保留「秋末 … 畦作物待收」、行商成交/婉拒、存档与旧档回填均通过。
- **s26：S26.1–S26.5 通过**；S26.6 新开 browser context 时 `Page.goto` 60s 超时，场景进程崩溃，未进入 S26.6b/S26.7。

随后进行了两次隔离复跑（第一次排队约 240s，第二次排队约 90s；期间仍有视觉审计和其他 worktree 审计）：

- S26.1–S26.5 每次均通过，年度模态、marker、存档/旧档对齐均正常；
- 两次都仍在 S26.6 的全新 browser context 导航阶段超时，未进入 S26.6 的游戏断言。

三次运行的失败点完全相同：`Page.goto` 等待 `load` 60s 超时，伴随本地 HTTP 服务端 `BrokenPipeError`（浏览器取消请求后的连接关闭）。当时机器上有其他 worktree 的 `audit.py s28/s29`、视觉审计和多个 Chromium/SwiftShader 进程；没有 pageerror。结合 Round 2 报告中相同的连续 context/资源抖动，判定为当前共享云主机的浏览器启动/资源竞争，而非本提交的账本或订阅改动。S26.6 的目标解除逻辑未改，且 17b 注册顺序与年度边沿已由 S26.2–S26.5 和 Node 订阅顺序测试覆盖。

> 整合者在无并行浏览器任务的空闲机器上建议再执行一次：
>
> ```bash
> FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s26
> ```

## 4. 风险与整合注意

1. **异常语义按共享层契约变化（低，预期内）**：旧 19 外层包装没有 try/catch，若 `almanacTick()` 自身抛错会向上传播；现在 dispatcher 会记录 `console.error` 并继续后续 observer/主循环。正常路径无变化，且 `almanacPushLedger()` 本就隔离账本写入异常。
2. **目录明细渲染也做了隔离（低）**：未来某个 `detail(ev)` 抛错时，`p2LedgerText()` 回退到 `ev.detail` 或空明细，不再让总览行整体崩溃；错误会进 console。
3. **未知事件不是自动产生明细（低）**：未知 type 的 label 仍回退原始字符串，默认 detail 为空。若生产者需要自定义明细，应注册目录或在事件对象上提供 `detail` 字段。
4. **17 的 declineStep 未迁移（低）**：它是人口增减钩子，不是 `p2.wellbeingStep` 链；当前只有 17 包装者。若后续第二个 decline observer 出现，再按同样方式抽 `p2.onDeclineStep`。
5. **s26 浏览器环境抖动（中，测试基础设施）**：本次云主机并行浏览器任务较多，S26.6 在组合跑和两次隔离复跑中均卡在导航。合并前最好在无其他 audit 的机器复跑 s26；若仍稳定复现，应按 Round 2 报告给 `Page.goto`/新 context 增加有限重试，并把导航超时与业务断言失败分开统计。
6. **未触碰范围**：未改 `tests/core.mjs`、`tests/golden.json`、`REPORT.md`、`frosthold-threejs.html`（构建产物本就不入库）、模拟数值、rnd、季节时长、存档结构；未改 17 以外的数值路径。

## 5. 复现方式

```bash
cd /home/user/frosthold/_worktrees/r4-shared-catalog
node build.mjs
node tests/core.mjs
node tests/verify_event_catalog.mjs
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s24 s25 s26
```

## 6. 本提交文件

- `src/11b-p2-shared.js`（注释/契约说明）
- `src/17-causal-ledger.js`（事件目录、注册 API、文本渲染收敛）
- `src/17b-feedback-yearbook.js`（迁移到 `p2.onStep`）
- `src/19-almanac.js`（迁移到 `p2.onStep`，移除 label 覆盖）
- `tests/verify_event_catalog.mjs`（新增）
- `_analysis/r4-shared-catalog.md`（本文）
