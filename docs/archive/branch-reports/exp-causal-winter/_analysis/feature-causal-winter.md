# P0-1 候选功能评估：事件账本 + 可归因的冬季压力

> 分支 `exp/causal-winter`（main HEAD `1bcc564`）。仅静态阅读 + 设计；未改任何 src/tests/docs。
> 一句话结论：**值得进入下一轮，但建议拆成两步——P0-1a「只读事件账本」（S、纯新增、不动数值，可直接进生产链）与 P0-1b「缺柴硬后果」（M、先独立实验+多 seed 标定，因触及健康/人口契约与 core 数值断言）；本轮不建议直接做减员硬惩罚。**

---

## ① 具体新增/替换什么

### 1.1 数据结构（新增，内存 + 存档双写）

在 `resources.eventLog`（数组，环形上限建议 100 条）上存事件。存档 `save()` 已整体序列化 `resources`（`src/60-persistence-loop.js:2`），读档 `resources=d.resources`（`src/60-persistence-loop.js:3`），因此**无需改存档结构与 save/load 代码**；旧档缺字段时读取处用 `(resources.eventLog||[])` 兜底，或在 `p2.afterLoad`（`src/11-p2-hooks.js:91`）回填 `[]`。

```js
// 统一字段：t=gameTime；year/season 由现有 seasonIndex/year 派生；
// type 见下表；cause 为机器可读原因码；snapshot 为事件发生后（或当步）的全局库存。
{ id, t, year, season, type, cause,
  pop, food, firewood, health, happiness,
  // 可选：foodKind、amount、breachSeconds、stressSeconds、detail(中文文案)
}
```

事件类型与建议 push 点（**只观测、不改现有结算**）：

| type / cause | 触发位置（现有代码） | 触发条件（边沿触发，防每 tick 刷屏） |
|---|---|---|
| `winter_start` | `src/50-world-step.js:22-23`（季末 `seasonIndex===3` 分支，冬季消耗在 :27-28） | 每年入冬一次；记录当时 food/firewood/pop |
| `food_empty` / `food_short` | 消耗统一入口 `p2.food.consume`（`src/11-p2-hooks.js:69-72`，2.2 实现在 `src/13-p2-food-types.js`）；调用点：日常 `50:27`、增长扣粮 `50:39`、狼袭 `50:42` | 实际扣除 `took===0` 且请求量>0（断粮）；或 food 跨 `<20` 阈值（与 HUD 低粮一致，`src/35-hud.js:39`）。建议给 `consume(amt, reason)` 加**可选第三参**（`'daily'|'growth'|'raid'`），不传行为不变 |
| `firewood_empty_winter` | 冬季扣柴 `50:28`（`Math.max(0, firewood - pop*dt*.012)`）；温暖判定 `src/15-p2-wellbeing.js:60` | 冬季且 `firewood<=0` 边沿；建议加"持续缺柴 N 秒"摘要事件，而不是每步一条 |
| `health_critical` | 健康漂移 `15:78`（目标公式 `15:66`，断粮 −40） | 健康下穿 `P2_HEALTH_DECLINE_MAX=25`（`15:24`）边沿；恢复到 25 以上再允许下一次 |
| `villager_left` | `src/15-p2-wellbeing.js:95` `removeLastVillager()`（函数本体 `src/20-villagers.js:77`），紧接 `:96` message | 减员发生时 push；`cause` 固定为 `'health_low'`（当前唯一减员路径），snapshot 带 food/firewood/health/lastBreachAt，形成"断粮/缺柴→健康≤25 持续 40s→离队"的归因链 |
| `raid_breach` | `src/50-world-step.js:42`（`p2.food.consume(12)` + `lastBreachAt` + message）；`lastBreachAt` 写入在同句 | 破门抢粮时 push（含 amount=12、当时库存）；`lastBreachAt` 已被幸福目标读取（`15:62,67`，120s 窗口 `15:19`），无需新定时器 |
| `villager_grew`（可选） | `50:39` `spawnVillager()` 后 | 增长成功/失败原因（满员/缺粮/健康不足）可作为 P1-1 先做，本卡只记成功事件 |

账本只追加、不改任何资源与人口状态；`message()`（`src/30-bootstrap-input.js:12`，3.2s 临时条）保持不变，账本是**持久时间线**，二者不互相替代。

### 1.2 显示位置

- **总览页**：`src/70-pages.js:24` 的 `content.innerHTML` 中，`p2.overviewExtraHtml()`（钩子定义 `src/11-p2-hooks.js:98`，`overviewLines` 数组 `:88`）之后/之前插入"事件时间线"。最干净的做法是新模块 `p2.pages.overviewLines.push(()=>html)`，**不改 70 的现有模板**；显示最近 5–8 条，新→旧，按 severity 着色，每条一行"第 N 年冬 · 木柴耗尽（余 0）· 人口 5 / 粮 3.2 / 健康 41"。
- **居民页**（`src/70-pages.js:6` pageNames `people`，渲染自 `:38` 起）：可放"最近离队/减员"小卡，仅在有 `villager_left` 时出现；本卡可只做总览，居民页作为 P0-3 时间线统一入口，避免一次改两处。
- **HUD**：`src/35-hud.js:39` 已有 `body[data-firewood-low]` 告警与低粮 dataset；账本不替代告警，只在告警之外提供"为什么、何时、当时多少"。
- 事件流采样可复用经济曲线的内存环形缓冲模式（`src/49-economy.js:3-9`，61 点、刷新即清空），但**账本要进存档**（经济曲线不进存档，见 `49:1` 注释）。

### 1.3 "冬季压力硬后果"挂在哪一步、什么形式（P0-1b，本轮只给建议不实现）

现状：冬季食物消耗 ×约 1.94（`50:27`，`0.018→0.035`）；柴按总人口扣（`50:28`）；**无柴的唯一后果是幸福目标 −25**（`15:60` warm 判定、`:67` 幸福公式），健康公式只受营养率与断粮影响（`15:66`），不直接受取暖影响；健康≤25 每 40s 减 1 人（`15:89-98`）。

建议：

1. 在 `50:28` 扣柴之后、`p2.wellbeingStep(dt)`（`50:29`）之前/之内，加一个**全局聚合的"缺柴持续时间"压力累加器**（如 `resources.coldStress`，仅冬季且 firewood≤0 时增长、有柴或非冬季衰减），把它作为**健康目标的一个可标定修正项**或独立的慢速健康流失速率，而不是逐人冻伤、也不是立即减员。
2. 形式优先选"健康目标下移/流失加速 + 事件账本记录"，不选"冬季直接死人"：当前默认局第 5 年冬粮 0、健康 30.4，尚未到 25 流失线（分析 `docs/frosthold-vs-banished-analysis.md:85`），直接硬减员会让首次冬季过于随机；且健康公式与减员节奏被 `tests/core.mjs` 多处断言锁定（如 `:1685-1709` 健康目标、`:1834-1847` 减员触发）。
3. **阈值全部标注"需多 seed 标定"**：缺柴持续秒数、健康修正幅度、是否触发停工（幸福<30 已有 6→9s 工作间隔，`15:81`、`p2WorkInterval :81`）都应是命名常量并支持实验开关；在 ≥20 seed ×（建/不建劈柴场）对照与真人试玩完成前，不宣称平衡结论（分析文档 E01、`part-f-gap-analysis.md:231`）。
4. 若标定后仍不足以形成决策张力，再按 P3-1 评估最小个体"取暖/取粮"状态（`part-f-gap-analysis.md:259`），不在本卡提前做。

### 1.4 明确不改的东西

- 不新增 `rnd()` 调用、不改随机序列与固定种子（`15:14` 已有此约定）；账本只在既有分支上记录。
- 不改任何现有常量、消耗率、季节时长、人口节奏、`popCap`、食物四品类守恒（`sum(foodTypes)===resources.food`，`11:39-43`）、 deliveries 累计与仓储上限。
- 不改 `golden.json`：T6.2 只比较 12 个显式键（`tests/core.mjs:972-980`：t/season/food/wood/stone/pop/buildings/deliveries/removedForest/clearedRock/roads/villagerStates），**不含 resources 全量与 eventLog**；但仍须跑一遍确认。
- 不改存档版本/迁移机制之外的东西；不把经济 61 点曲线持久化（那是另一个决策）。

---

## ② 对「深度」的影响

新增的是**失败归因与可回溯的决策反馈**，不是新资源链：

- 玩家能把"第 3 年冬人口从 5 掉到 4"解释成一条链：`入冬柴存量 X → 柴耗尽（Y 秒）→ 健康持续低于 25 → 40s 减员计时 → 离队`，并在同一时间线看到狼袭抢粮/断粮是否同时发生（当前这些贡献混在健康 EMA 与告警里，`docs/frosthold-vs-banished-analysis.md:178` 传导链 1）。
- 具体动作闭环：看到"柴耗尽"事件 + 总览已有文案"请建造劈柴场或保留木材"（`70:22`）→ 玩家补建劈柴场（15 木材，`src/10-defs-buildings.js:82`）、调工人优先级/固定农职（`49:56-63`、`70:38` 一带）、或提前伐木囤柴；账本让"补劈柴场是否有效"可被前后对照（事件频率/冬季健康斜率）。
- 可衍生的权衡：木材在劈柴、铁匠、建造间竞争（`45:397` 劈柴消耗、`10:82` 造价），账本的"缺柴"与"工具 0"事件可让玩家识别木材被哪条链吃掉（当前 `wood 0.1/tools 0` 只能靠累计交付猜，分析 `docs:102`、`part-f:79`）。
- **边界**：账本本身不增加新决策维度；它把已存在但不可见的因果（缺柴→幸福/健康）变成可操作信号。真正的"硬后果"（1.3）才会提高失败代价与抉择张力，且需标定。

## ③ 对「易操作」的影响

- 新手：事件文案直接给"缺什么、什么时候、当时多少、该做什么"，比只看数字掉和 3.2s 消失的 `message()`（`30:12`）更可学习；与 P0-3 的首年目标/卡点提示天然共用同一时间线，避免两个系统各弹一套提示。
- 老手：可做局后复盘（哪次破门/断粮/缺柴导致减员），但当前事件只有全局标量，无法定位"哪座房/哪个村民/哪批搬运"，深度有限；这是刻意的最小实现。
- **信息噪声风险（主要成本）**：若每 tick 断粮/缺柴都 push，账本会被刷屏并稀释关键事件。必须边沿触发 + 同类合并（"持续缺柴 120s"一条摘要）+ 环形上限 + 总览只显最近 5–8 条。UI 成本低：复用现有 `.listCard`/`.pageSection` 样式与 `p2.overviewLines` 钩子，约 1 个渲染函数；不需要新页面、新路由或图标系统。

## ④ 对「写实」的影响

- 可解释性提升：冬季耗粮/耗柴、破门抢粮、健康流失从"无时间戳的标量漂移"变成带年份季节与库存快照的过程记录；`lastBreachAt`（`15:7`）、营养 EMA（`15:70-75`）等已有时间语义第一次能被玩家回溯。
- 仍不写实的部分（本卡不解决）：取暖与进食仍是按总人口的全局速率（`50:27-28`），无逐人取粮/回家取暖、无住房—住户关系（`homeX/homeZ` 只写不读，分析 `docs:178`）；柴消耗不区分房屋/居民数与建筑类型；缺柴目前**不导致冻伤、停工或减员**（`15:60,67` 仅幸福 −25，`part-f:112-116`）；狼不伤人、不毁建筑（`50:41-42`）；无疾病/早霜等随机事件。P0-1b 的聚合压力是"更可解释的标量过程"，不是个体模拟；逐人代理留待 P3-1 证据充分时。

## ⑤ 成本 / 风险 / 是否值得做

- **量级**：
  - P0-1a 只读账本：**S**。建议新增 1 个文件（如 `src/17-causal-ledger.js`，避开已占用的 `16-fields.js`），约 80–120 行（含事件去重、环形缓冲、overview 渲染、afterLoad 回填）；可选在 `50:27/28/42`、`15:95` 加 4–6 处单行 `p2.ledger?.record(...)` 调用，或纯包装 `p2.food.consume` / `p2.wellbeingStep` / `p2.wellbeing.declineStep` 实现零侵入（见原型记录）。
  - P0-1b 硬后果：**M**。跨 `50`/`15`/`70`/`60` 或新 `16/17` 模块 + 多 seed 批跑 + 新场景（`tests/scenarios/` 自动发现）+ 可能的 balance 常量外置（P1-3）；改健康目标/减员节奏会触及 `tests/core.mjs:1685-1709、1834-1847` 的显式数值断言，需单独评审与 golden/数值锁确认。
- **受影响文件**：1a 预计 1 新增 + 0–4 个共享文件小改（`50`、`15`、`70`，可能 `60` 无需改）；1b 另加平衡实验脚本（本评估按禁令未新建）。
- **golden/T6.2**：账本字段不进入 T6.2 的 12 个快照键（`core.mjs:972-980`），且纯观测不改轨迹，预期 golden 不变；但 `resources` 新增键若被其他存档全量深比较测试捕获，需在实施时全量跑 `node tests/core.mjs` 核实（本轮未跑）。
- **对 132 条 core 断言**：1a 不改数值/rnd/公式，理论上零行为差异；风险点是包装 `p2.food.consume`/`declineStep` 时的 this 绑定、重复注册（文件被二次加载）、以及事件数组占用存档大小。1b 有真实断言风险，必须先实验后合入（用户既定偏好：改变核心契约的改动先独立实验并等确认）。
- **结论：推荐进入下一轮，先做 P0-1a**。它以 S 成本把"失败可归因"的反馈层补齐，且不碰平衡与数值锁；P0-1b 作为独立实验卡，用 ≥20 seed × 有/无劈柴场对照和真人试玩决定硬后果形式与阈值，不与账本耦合上线。若下一轮排期紧张，1a 也可与 P0-3 时间线合并实施（同一 UI 出口）。

### 可复算验收判据（实施后）

1. **确定性与回归**：固定种子脚本局连跑两次，`eventLog` 逐条一致（t/type/cause/snapshot）；`node build.mjs && node tests/core.mjs` 全绿、T6.2 golden 无 diff、断言数不减少（当前基线 132，以实际输出为准）。
2. **边沿去重**：构造"冬季柴=0 持续一整季"，`firewood_empty_winter` 仅 1 条（或按合并规则产生有限摘要），不随每 tick 增长；事件 `t` 单调、`year/season` 与 `gameTime` 一致，snapshot 的 pop/food/firewood/health 与该步 `resources` 相等。
3. **归因链顺序**：在测试场景中强制 `food=0`、`firewood=0`、`health≤25` 并推进 40s，日志按 `food_empty/firewood_empty → health_critical → villager_left` 出现，且 `villager_left` 条数等于 `removeLastVillager` 实际调用次数（当前至少保留 1 人，`15:91`）。
4. **存档往返**：产生事件后 `save()`→`load()`，`resources.eventLog` 保留且上限 100；旧存档（无该字段）读档不报错、总览显示空状态；存档字节增量可接受（单条 <200B，100 条约 20KB 上限）。
5. **UI 与无 DOM 写模拟**：总览页渲染最近 N 条且不报错；`stepWorld` 内不新增 DOM 写入（沿用 `50:45` 注释的 10Hz 渲染约束）；真机/截图抽帧确认 390px 宽度下不溢出（配合 P0-3）。
6. **标定（仅 P0-1b，多 seed，不在本卡执行）**：≥20 局"不建劈柴场"vs"建劈柴场"，首个冬季缺柴时长、健康下降斜率、减员/离队率分布有显著且可复现差异；阈值与"是否减员"在报告中标注 seed 数与置信口径，禁止用单次 5 年结果宣称难度（`part-f-gap-analysis.md:231`、E01）。

---

## 原型记录

**未做原型。** 原因：8 分钟硬预算优先保证设计文档与 5 问判据完整；改动点已明确为"新增 1 个 `src/17-causal-ledger.js`（包装 `p2.food.consume`/`p2.wellbeingStep`/`p2.wellbeing.declineStep` + 注册 `p2.pages.overviewLines`）"，纯观测、不碰数值，留待下一轮按 P0-1a 实施并跑 `node build.mjs; node tests/core.mjs`。本轮未修改任何 src 文件，`git status` 仅本 md。

---

## 证据引用（文件:行号）

- 冬季食物/木柴消耗与季节切换：`src/50-world-step.js:19-28`；耗粮 `:27`（冬 `0.035`/常 `0.018`）、耗柴 `:28`（`pop*dt*.012`）、冬季消息 `:23`。
- 增长/减员/狼袭：`50:39`（增长门槛与扣 10 粮）、`:40`（`p2.wellbeing.declineStep`）、`:41`（首袭 150s/后续 190s）、`:42`（破门扣 12 粮、`lastBreachAt`、clearRaid）。
- 健康/幸福目标与漂移：`src/15-p2-wellbeing.js:3-14`（契约注释）、`:15-25`（常量，含 `P2_HEALTH_DECLINE_MAX=25`、`P2_DECLINE_INTERVAL=40`）、`:50-69`（warm `:60`、starving `:63`、health `:66`、happiness `:67`、breach `:62`）、`:70-80`（EMA 与漂移）、`:88-98`（减员计时、`removeLastVillager()` 与 message `:96`）、`:100-103`（p2 接线）、`:105-112`（afterLoad 回填）。
- 减员函数本体：`src/20-villagers.js:77`（`removeLastVillager`）。
- 统一食物入口与钩子：`src/11-p2-hooks.js:61-98`（`p2.food.consume` `:69-72`、`p2.wellbeingStep` `:68`、`p2.pages.overviewLines` `:88`、`p2.overviewExtraHtml` `:98`、`p2.afterLoad` `:91`）；食物品类实现 `src/13-p2-food-types.js`。
- HUD/总览/居民页：`src/35-hud.js:39`（低粮/缺柴 dataset）；`src/70-pages.js:6`（页面名）、`:21-24`（低粮/缺柴横幅与总览模板、`p2.overviewExtraHtml()`）、`:38` 起（居民页）。
- 经济内存账本对照：`src/49-economy.js:1-9`（61 点、不持久化）。
- 存档：`src/60-persistence-loop.js:2`（`resources` 整体入 save）、`:3`（`resources=d.resources`、旧档 firewood 回填 `:8`）。
- 初始库存与劈柴场：`src/10-defs-buildings.js:4`（food86/wood72/firewood30）、`:82`（劈柴场 15 木材、冬季取暖文案）。
- 测试锁：`tests/core.mjs:941-999`（T6 脚本局与 golden 12 键 `:972-980`、逐键比较 `:993-997`）；健康断言 `:1685-1709`；减员断言 `:1834-1847`；存档场景 `tests/scenarios/s23_wellbeing.py:98-120`。
- 分析依据：`docs/frosthold-vs-banished-analysis.md:81-88`（4.2 单次实测）、`:131-146`（§6 生存段）、`:176-195`（§8.1 链1、§8.2 根因）、`:222-226`（§10 P0-1 与判据）、`:255`（"可归因的第一个冬天"）；`_analysis/part-f-gap-analysis.md:16-32`（§0）、`:107-116`（§1.7）、`:153` 起（§2 传导链）、`:231`（§4 P0-1）、`:259`（P3-1 边界）、`:264`（垂直切片）。
