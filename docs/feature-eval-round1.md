# 功能评估 Round 1：5 个候选功能 × 统一矩阵

> 2026-12-29 · 只读评估 + 隔离分支原型；**未合并任何分支、未改主工作区生产代码**。基线：main @ `1bcc564`。
> 每个候选一个子代理、一个 worktree（`D:\GameDev\projects\frosthold\_worktrees\<slug>`）、一个分支（`exp/<slug>`）；约 8 分钟硬预算；固定回答 5 问；产物 `_analysis/feature-<slug>.md` 提交在各自分支（主工作区未跟踪的 `_analysis/` 与 `docs/frosthold-vs-banished-analysis.md` 由子代理只读引用，不在任何分支里）。
> 证据与口径以 `docs/frosthold-vs-banished-analysis.md` 与 `_analysis/part-f-gap-analysis.md` 为准；本文件只汇总评估结论，不含新的平衡结论。

---

## 0. 一页结论

**5 个候选全部值得留在盘子里，但只有 1 个做了最小原型（`exp/granary-radius`，只读埋点 17 行，core 132/132 通过），其余 4 个按硬预算交了设计 + 可复算验收判据（未做原型）。**

**下一轮建议（按投入产出与风险排序）**：
1. **`exp/first-year-guide`（P0-3，S）** — 纯派生"当前目标 + 可执行卡点"卡片，零数值风险、直接补"易操作"最大缺口，**建议第一个做**。
2. **`exp/causal-winter` 的 P0-1a（S）** — 只读事件账本（新文件 ~80–120 行，不改数值/rnd），与 1 共用总览页 UI 出口，组成"可归因的第一个冬天"的反馈层。**P0-1b 缺柴硬后果分开做独立实验**（M，触健康/减员断言）。
3. **`exp/granary-radius` 的只读统计 + 半径观测（S，原型已跑通）** — 已有 17 行埋点与 core 全绿证据；**距离系数乘进 `consume()` 暂缓**（语义错误：会让"粮仓远 → 吃得更少"）。
4. **`exp/house-occupancy` 最小闭环（小 M）** — 床位/入住关系 + 三态增长原因 + 旧档迁移，不引入家庭/生育/年龄。
5. **`exp/leather-clothes` 路径 a 窄版（S–M，有条件）** — 裁缝铺 + 全局衣物覆盖率，只接冬季减柴/温暖修正；**无磨损/无第二出口时只是自动清库存**，若 P0-1b 与贸易出口排期在前则让位。

**明确不进下一轮主线**：P0-1b 缺柴硬后果（需 ≥20 seed 对照 + 真人试玩）、P1-2 距离系数进消耗（核心契约变更）、leather 路径 b 无开关全局被动转化（撞 T9.5 皮革逐次入库断言）、任何逐人穿衣/家庭/生育实现。

---

## 1. 统一矩阵

| 候选（来源 P 项） | 分支 / commit | 原型 | 深度 | 易操作 | 写实 | 成本 | 风险 | 结论 |
|---|---|---|---|---|---|---|---|---|
| **P0-1 事件账本 + 可归因冬季压力** `causal-winter` | `exp/causal-winter` / `887a034` | 未做（md 123 行） | **中**：账本本身只是可见性，不增决策维度；P0-1b 硬后果才提高失败代价与张力 | **中**：把"数字掉"变成"第 N 年冬·柴耗尽·余 0"时间线，可与 P0-3 共用出口；必须边沿触发+同类合并防刷屏 | **中**：标量漂移→带时间戳/库存快照的过程记录；进食/取暖仍是全局速率 | **P0-1a S**（新 1 文件 80–120 行，零侵入包装 `p2.food.consume`/`wellbeingStep`/`declineStep`）；**P0-1b M** | 1a 低（T6.2 只快照 12 键，不含 resources 全量）；1b 中高（触 `core.mjs:1685-1709/1834-1847` 健康/减员断言） | **推荐下一轮：先做 1a 只读账本；1b 做独立实验卡，多 seed 标定后再定阈值** |
| **P0-3 首年目标序列 + 卡点提示** `first-year-guide` | `exp/first-year-guide` / `55c0d7d` | 未做（md 227 行） | **低**：不替玩家决策（只显示当前瓶颈 + 一个可执行入口）；须做成季节性并行检查而非线性锁步 | **高**：每条卡点带 `data-mode`/`data-action` 已有按钮代理；缺柴/原粮积压/住房满/工具不足/搬运积压/口粮<20 六类规则 + 动作 | **无**：纯 UI 解释层，不改任何公式 | **S**（1 个文件 `src/70-pages.js` + 纯函数 `goalState(s)`，不新增存档字段） | 低：不得新增 `.statCard`（S23 精确断言 6 张）、不得改写"中央堆场"整句（S18）、不伪造历史（`ledger` 只是近 61 秒且不持久化） | **推荐下一轮（最先做）** |
| **P1-1 住房入住语义** `house-occupancy` | `exp/house-occupancy` / `f9aa5a7` | 未做（md 232 行） | **低**：可解释性 + 拆房/减员/读档账目正确性；不产生"新屋建哪"的空间深度 | **中高**：直接回答"为什么不增长"（满员/缺粮/健康<50 三态原因码 + 总览横幅）；仅加 `occupants` 不改文案会打折 | **中**：从"全局容量数字"到"每栋 n/3 床位 + 村民归属"最小关联；非一户一屋、无家庭/生育/年龄 | **小 M**（80–140 行代码 + 60–100 行测试；`20/30/35/50/60/70` 六个文件 + core 断言） | 中：旧档迁移是顺序回填启发式（须标注"推断归属"）；`homeHouses` 必须显式入存档（不随 villagers 序列化）；拆房规则需定"容量保护 vs 有入住即禁拆" | **推荐下一轮（小 M）** |
| **P1-2 最近粮仓/服务半径 + 搬运吞吐** `granary-radius` | `exp/granary-radius` / `839a484` | **已做**：仅改 `src/42-harvest.js`（+17/−1 行，只读埋点：拾取时刻、`foodHaulStats`、`recordFoodHaulEnd`、`p2.haulStats`）；`node build.mjs` 成功 192,103 B；**`core 132/132 passed, 30404 ms`** | **中低**：只读统计 + 半径圈是诊断增强；深度成立前提是布局变化能通过吞吐/仓容产生可见后果。**系数乘 `consume()` 语义错误**（粮仓远→消耗变少） | **中**：总览只加一行"近 60 秒入库 X · 平均搬运 Y 秒 · 在途 Z 批"，细节进经济页/选中粮仓面板；不常驻半径圈 | **低中**：生产→入库物流首次可量化；仍全局扣粮、无逐人取粮/个人库存 | **只读 S**（已原型）；半径观测 S–M；距离系数 M | 只读低（不改数值，T6.2/T9.3/T9.6 均不触）；系数中高（会动断粮时刻与各仓 `foodStock` 分布） | **推荐下一轮：只做"只读吞吐统计 + 半径/最近仓观测"；距离系数/履约惩罚暂缓，需受控布局对照+多 seed** |
| **P2-1 皮革→衣物全局配方** `leather-clothes` | `exp/leather-clothes` / `d9f2538` | 未做（md 150 行） | **低（条件中）**：无磨损/无第二出口 = 自动清库存，不是资源取舍；加磨损或贸易出口后才成为产能规划 | **高**：与铁匠铺同构——建建筑 + 自动 1 岗 + 总览覆盖率；不做逐人穿衣/开关 | **中**：狩猎→皮革→裁缝周期 2 皮→1 衣→冬季减柴/温暖修正；健康公式无温度项，"更健康"要等 P0-1b | **S–M**：路径 a 新切片文件 120–160 行（仿 `12-p2-tools.js`）+ `50:28` 或 `15:60-67` 一行效果 + 追加断言；**不碰** 10/42/45/60/70/11 结构 | 中：路径 b 无开关自动消耗撞 T9.5 逐次入库断言（`core.mjs:1651`）；效果挂共享行、与并行切片写域冲突；默认 `clothes=0` 时 golden 不红 | **有条件进入下一轮：路径 a 窄版（先只接冬季减柴/温暖修正）；若 P0-1b 与贸易出口优先则观察/让位** |

---

## 2. 逐项摘要（设计落点、关键判断、验收判据要点）

### 2.1 P0-1 事件账本 + 可归因冬季压力（`exp/causal-winter`）

- **落点**：`resources.eventLog`（环形 100 条，随 `resources` 自动入档、旧档 `||[]` 兜底）；结构 `{id,t,year,season,type,cause,pop,food,firewood,health,happiness}`；push 点 = 入冬 `50:22-23`、断粮/低粮（`p2.food.consume` 加可选第三参 `reason`）、冬季柴 0 边沿 `50:28`、健康下穿 25 `15:78`、减员 `15:95`（`removeLastVillager` 在 `20:77`）、破门 `50:42`。显示：`p2.pages.overviewLines.push(...)` 插入总览最近 5–8 条，不改 70 现有模板。
- **拆两步**：P0-1a 只读账本（S，不碰数值/rnd/守恒/golden 12 键）；P0-1b 缺柴硬后果 = 新增 `resources.coldStress` 聚合累加器 + 健康目标/流失修正（M，阈值标"需多 seed 标定"，不建议直接减员）。
- **核心判断**：账本不增加新决策维度，它把既有的"缺柴→幸福 −25""断粮→健康→减员"变成可回溯信号；真正的代价与张力来自 1b，且必须先实验后合入。

### 2.2 P0-3 首年目标 + 卡点提示（`exp/first-year-guide`）

- **落点**：`src/70-pages.js:19-24` 总览页插入只读卡片；纯函数 `goalState(s) → {phase, steps[], blockers[], timeline[]}`（不读全局、不写 localStorage、不新增存档字段）；卡点表：冬季缺柴（`firewood < pop*剩余冬季秒*0.012`）、原粮积压无磨坊（`totalGrain()>=12 && workingMills().length===0`）、住房满（`villagers.length>=popCap()` 且食物≥20、健康≥50）、工具不足（`tools<posts`）、搬运积压（`groundLots` 有未指派批次且存在 idle）、口粮<20。动作全部复用已有 `data-mode` / `data-action` / `data-inspect`。
- **核心判断**：v1 不做"事件时间线"——现有只有 61 秒内存 `ledger` 与累计 `deliveries`，不能伪装成历史事件；完整时间线并到 P0-1 账本。首年之后降级为持续经营检查/可折叠，避免变成噪声。
- **必须避开的断言**：不得新增 `.statCard`（S23 断言恰好 6 张）；不得改写"中央堆场 · 已入库 …"整句（S18）；不改现有 section 关键词。

### 2.3 P1-1 住房入住语义（`exp/house-occupancy`）

- **落点**：民居建筑对象 `occupants` 计数 + 村民 `homeHouseKey`（不要复用 `homeX/homeZ`，那是出生点）；`20-villagers.js` 加 `houseKey/housingSlots/assignHome/releaseHome/reassignDisplacedHomes`，`spawnVillager()` 末尾分配（议事厅 5 名额 + 每完工民居 3 床，入住最少→最近→x/z 稳定排序）；`removeLastVillager()` 内释放；`30-bootstrap-input.js:168-192` 拆房保留 T4.5 容量保护 + 容量足够时改派；`popCap()` 公式不变；`save()` 增 `homeHouses: villagers.map(v=>v.homeHouseKey||null)` 白名单 + `occupants`，`load()` 后按 key 对账，旧档无 `homeHouses` 时"先填议事厅 5 → 按存档建筑顺序每栋 ≤3"回填且不删人；`growthBlockReason()` 三态（housing/food/health）供总览横幅与 HUD title。
- **核心判断**：可解释性补丁，不是家庭/生育/年龄；文案统一叫"入住床位/入住人数"，不写"一户一屋"。

### 2.4 P1-2 最近粮仓/服务半径 + 搬运吞吐（`exp/granary-radius`，**含已验证原型**）

- **原型**：`src/42-harvest.js` 新增拾取时刻 `foodPickupAt`、在途 `pickups/active/peakActive`、`recordFoodHaulEnd()` 累计 `deliveries/amount/seconds`、挂 `p2.haulStats`（不入 `resources`/存档）；`node build.mjs` → 192,103 B；`node tests/core.mjs` → **132/132 passed; 30404 ms**。
- **下一步**：半径可视化（选中/放置预览时用真实可达格，复用 `reachableApproach()` 多目标 Dijkstra 并缓存）+ 总览一行吞吐汇总 + 经济页明细；距离系数/履约率暂缓——若做必须默认 1/feature flag，且健康用"实际履约率"而非只看 `resources.food`，否则语义错乱。
- **核心判断**：只加统计与半径圈能增强诊断，但深度需要布局变化在吞吐/积压上有可复算响应；否则仍是仪表盘。

### 2.5 P2-1 皮革→衣物（`exp/leather-clothes`）

- **落点（路径 a 轻量版）**：新 P2 切片文件（编号取 `src/` 未占用号，拼接在 `11` 之后、`20` 之前；`build.mjs` 若显式清单需加一行）：`Object.assign(buildingDefs,{tailor:{label:'裁缝铺',cost:{wood:25},w:2,d:2,jobs:1}})`、`p2.jobs.tailor.work`（`leather>=2` → `leather-=2` → `dropGoods(v,b,'clothes',1)`，走 `42:63-75` 通用入账）、`resources.clothes` + 派生 `p2.clothesCoverage()`、`afterLoad` 回填 0、总览 `overviewLines` 一行、`addBuildButton('tailor')`；效果先后可选：**① 冬季柴耗 `50:28 × (1−k·coverage)`（推荐先做，k 0.3–0.5 未标定）**；② `warm`/幸福 `15:60,67` 加 coverage。默认 `clothes=0` 时行为逐位不变，不改 golden。
- **核心判断**：做到"皮革有出口"；要成为真正取舍需衣物磨损/上限 + 贸易等第二出口（P2-4）。路径 b 被动转化不用。
- **既有规划对齐**：`docs/phase1-contracts.md:75`、`docs/banished-remake-plan.md:21,256` 已有裁缝铺/衣物契约。

---

## 3. 分支与可复现命令

| 分支 | commit | 改动 | 复现 / 查看 |
|---|---|---|---|
| `exp/causal-winter` | `887a034` | 仅 `_analysis/feature-causal-winter.md`（+123） | `git -C _worktrees\causal-winter show --stat HEAD`；读 `_worktrees\causal-winter\_analysis\feature-causal-winter.md` |
| `exp/first-year-guide` | `55c0d7d` | 仅 `_analysis/feature-first-year-guide.md`（+227） | `git -C _worktrees\first-year-guide show --stat HEAD`；读 `_worktrees\first-year-guide\_analysis\feature-first-year-guide.md` |
| `exp/house-occupancy` | `f9aa5a7` | 仅 `_analysis/feature-house-occupancy.md`（+232） | `git -C _worktrees\house-occupancy show --stat HEAD`；读 `_worktrees\house-occupancy\_analysis\feature-house-occupancy.md` |
| `exp/granary-radius` | `839a484` | `src/42-harvest.js`（+17/−1，只读埋点）+ `_analysis/feature-granary-radius.md`（+176） | `git -C _worktrees\granary-radius show --stat HEAD`；`cd _worktrees\granary-radius; node build.mjs; node tests\core.mjs`（子代理运行 132/132、30,404 ms；组织者复跑 132/132、30,232 ms） |
| `exp/leather-clothes` | `d9f2538` | 仅 `_analysis/feature-leather-clothes.md`（+150） | `git -C _worktrees\leather-clothes show --stat HEAD`；读 `_worktrees\leather-clothes\_analysis\feature-leather-clothes.md` |

**清理 / 后续实现时**：
- 不合并：分支全部保留在 `_worktrees\`（gitignored），main 仍为 `1bcc564`，主工作区未跟踪的 `_analysis/` 与 `docs/frosthold-vs-banished-analysis.md` 未被任何分支触碰（`git status --short` 只显示这些未跟踪项）。
- 进入下一轮实现时，按 `git checkout -b feat/<slug> main` 后从对应 `exp/<slug>` cherry-pick 仅原型文件或照 md 重写；**不要直接 merge**——`exp/granary-radius` 的 `src/42-harvest.js` 原型是只读埋点，可先 cherry-pick 再补齐 UI/断言。
- 共享写入面提醒（若下一轮并行）：`src/50-world-step.js`（1b 压力、距离系数、衣物减柴）、`src/15-p2-wellbeing.js`（1b 健康/温暖、衣物温暖）、`src/70-pages.js`（P0-3 卡片、P1-1 横幅/住房列表、P0-1 账本、P1-2 吞吐汇总）是冲突高发区，**应由整合者按"先 P0-3 + P0-1a → 再 P1-2 只读 → 再 P1-1 → 最后 P2-1 窄版"顺序串行合并**，不要五个同时并改这三个文件。

---

## 4. 评估本身的边界与观察

- **本轮没有跑**：多 seed 批量、长时（10 年/500 人）模拟、浏览器/`audit.py`/`profile.py`、`core.mjs` 在 4 个未做原型的分支上（无 src 改动，无需运行）；仅 `exp/granary-radius` 跑了一次 `node build.mjs; node tests\core.mjs`（132/132，30,404 ms，构建 192,103 B）。
- **"深度"列是设计判断，不是已验证体验**：真人试玩、浏览器抽帧、移动端 390px 均未做（除 granary-radius 的只读埋点外，其余为设计与判据）。按用户偏好，凡改变核心契约（进食/人口/存档/golden 锁定）的条目——P0-1b、P1-2 系数、P1-1 迁移字段、P2-1 效果挂行——须先独立实验/场景验收再进生产链。
- **子代理耗时**：5 个并发，单个约 3–6 分钟（causal-winter ≈3.1 min、first-year-guide ≈4.0 min、leather-clothes ≈4.3 min、granary-radius ≈5.4 min、house-occupancy ≈6.1 min），均未出现长跑/超时；预算与"固定 5 问 + 固定输出路径 + 禁止长模拟"的提示词约束一致。
- **主工作区另有一个未跟踪文件 `docs/first-30-minutes.html`**（"霜林领地 · 五年粮账"规划页，非本轮 5 个子代理产物，未触碰）。