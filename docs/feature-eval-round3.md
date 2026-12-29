# 机制审议 Round 3：共享逻辑去重/整合演练 + 下一组机制（改·完善·不动）

> 2026-12-29 · 并发 6 个子代理；**全部提交可运行原型**；**未合并任何分支、未改主工作区生产代码**。
> 统一基点：`feat/first-year-slice@71aa271`（main 仍 `1bcc564`）。每个方向独立 worktree `_worktrees\r3-<slug>` + 分支 `exp/r3-<slug>`。
> 五问固定为：Q1 现状核实（行号+实测）/ Q2 判断：**改 · 完善 · 不动** / Q3 共享接入与冲突 / Q4 原型与验证 / Q5 风险与验收。
> 上一轮（`docs/feature-eval-round2.md`）教训：只交设计不交码会被驳回；且"避开共享文件"不是解法——共享文件冲突说明**要先去重/完善共享逻辑**。本轮 A、B 两个方向就是干这个的。
> 组织者已对 6 个分支各自独立复跑 `node tests\core.mjs`：**全部 132/132 passed**（shared-hooks 202.5s〔并行负载〕、整合 35.0s、住房 31.1s、健康 30.9s、口粮 31.3s、工具皮革 32.0s）；浏览器场景未重跑（用子代理报告，见 §4 边界）。

---

## 0. 一页结论

**6 个方向全部交出了可运行原型并各自通过 core 132/132 + 目标浏览器子集（除既有 flaky S23.3 与旧基线漂移）。**

| # | 方向 | 分支 / commit | 机制判断 | 原型落点（净改动） | 关键验证 |
|---|---|---|---|---|---|
| A | 共享接入层去重 | `exp/r3-shared-hooks` / `7a28d42` | **改**（onStep 有序订阅 + afterLoad 字段回填），其余 YAGNI | 新 `src/11b-p2-shared.js`(72) + 迁移 14/15/17（src 净 +71，文档 +207） | build 207,954 B；core 132/132；s24 8/8×2；独立边界脚本 11/11（抓出并修了一个 ensure 闭包捕获旧 `resources` 的 bug） |
| B | Round 2 五原型整合演练 | `exp/r3-integration` / `98c05ef`（+ cherry-pick 4e80753/c63ebcc/ecc8690/61ff6e5/c6b4b1f） | **整合可行**：零源码文本冲突，仅 2 处小修 | `17` 账本新文案 +13；`s25_yearbook_feedback.py→s26_…`；整合报告 287 行 | build 24 模块 231,273 B；core 132/132；s23–s26 连续 27/29（S23.3 已知 flaky；S26.6 浏览器抖动，空闲复跑 8/8） |
| C | 住房入住语义（P1-1） | `exp/r3-house-occupancy` / `24ea800` | **完善**（不换语义、不做家庭/生育） | 6 个 src 文件净 +97/−11（20/30/35/60/70/10）+ 新 `tests/verify_housing_r3.mjs`(277) | build 210,200 B；core 132/132；守恒脚本 28/28；s24 12/12；s23 4/5（S23.3 基线 flaky）；真机截图核对；golden 12 键零影响 |
| D | 健康/幸福与缺柴硬后果（P0-1b） | `exp/r3-wellbeing` / `d0b4803` | 反馈**完善**（已做）；机制**要改但先实验**（缺柴硬后果默认不进生产） | 新 `src/18-wellbeing-diagnostic.js`(75) + `experiments/wellbeing/cold-threshold-probe.mjs`(246) | build 207,735 B；core 132/132；s24 8/8；12 seed × 5 场景探针：**缺柴+工具只到幸福 50；缺柴+无工具恰好 30，严格 `<30` 不触发摸鱼**；缺柴+无工具+破门=10→13.8s 摸鱼；断粮 100s 死 2 人 |
| E | 口粮/食物链（四品类→营养→健康） | `exp/r3-food-chain` / `e2326e4` | **完善**（只读诊断，已做）；数值改动不默认 | 新 `src/18-food-diagnostic.js`(133) + `s26_food_chain_diag.py`(102) + `experiments/food/rationing_probe.mjs`(96) | build 22 模块 210,440 B；core 132/132；s26 6/6、s24 8/8；探针：**消耗顺序不改变总可撑时间**；单一谷物 100 份营养均值封顶 0.25（健康目标≈55）；清零瞬间 EMA 仍 75% vs 即时 0%（滞后被暴露） |
| F | 工具链 与 皮革/衣物出口（P2-1） | `exp/r3-tools-leather` / `6ea6ffe` | 工具链**完善**（只补台账）；皮革**改**（裁缝铺窄版原型，默认关） | 新 `src/18-tailor.js`(105) + `50-world-step.js` +9/−1 + `12-p2-tools.js` +3/−1 | build 210,254 B；core 132/132（T6.2/T9.5/T10 过）；s24 8/8；s20/s23 与干净基线同失败（旧漂移+flaky）；真机截图见 `_worktrees\r3-tools-leather\_analysis\r3-tailor-{world,overview}.png`（未提交） |

**建议的下一步顺序（先把共享逻辑与整合做对，再谈机制）**：

1. **合 `exp/r3-integration`（98c05ef，含 Round 2 五原型）为 `feat/round2-slice` 的基线**（已有可运行整合分支 + 132/132 + 27/29）。
2. **合 `exp/r3-shared-hooks`（7a28d42）** 提供 `p2.onStep / p2.onLoad / p2.ensureResource / p2.ensureDelivery`；把 `17b`、`19` 改接 `onStep`（shared-hooks 文档 §3.2 给了精确改法），17 号账本文案冲突按整合版 17 合并（两者都改 17，需手工/rebase）；再补 `p2.registerLedgerType` 事件目录（P1）。
3. **依次叠 C/D/E/F 四个机制原型**：`24ea800`（住房，触 10/20/30/35/60/70）→ `e2326e4`（口粮诊断 + **s26 撞号须改 s27**，因整合分支已占 s25/s26）→ `d0b4803`（福祉诊断）→ `6ea6ffe`（裁缝铺，触 12/50）。每步 build + core 132/132 + 浏览器子集复验；预计真实冲突点只有几处（见 §3）。
4. **测试底座先修两件**（独立小卡）：① S23.3 根因已定位（测试只设 `health` 不设 `nutritionRate`，读档加载窗口真实帧以 4/s 漂向目标 85；应同步 nutritionRate 或冻结后再断言）；② `audit.discover_scenarios()` 撞号由 WARN 改为非零退出，并加"文件名前缀=内部标签前缀"检查。
5. **共享化的第二批**（有真实冲突后再投入）：`eventLog` 统一目录 + "每个 type 有 label/detail" 检查；overview 行 `data-overview-line="<id>"` 分区（实时横幅 vs 历史流水解耦）；`goalState()` 同时输出 blocker 的解除谓词供 17b 复用；`afterLoad` 加 order/版本号；hotkeys 在模态打开时屏蔽；村民姓名改稳定 id（现在按下标，减员/重排会漂移）；`living-visuals` 真机抽帧验收。

**本轮明确"不动/不做"**：缺柴硬后果不直接改默认数值（先多 seed 标定 + flag 默认关）；四品类消耗顺序不改、不给食物加"多样性/加工惩罚"默认改；`popCap()` 公式/家庭/生育/年龄/逐人需求不动；工具数值/幸福健康公式不动；衣物耐久/羊毛/逐人穿衣不做；`#status` 消息总线、body 模态管理器、`declineStep` 再包装判定 YAGNI（shared-hooks 结论）。

---

## 1. 统一矩阵

| 方向 | 分支 / commit | 原型（可运行） | 结论（改 · 完善 · 不动） | 主要收益 | 成本 | 风险 / 冲突 |
|---|---|---|---|---|---|---|
| **A 共享接入层** `r3-shared-hooks` | `exp/r3-shared-hooks` / `7a28d42`（基点 71aa271） | `src/11b-p2-shared.js`（72）：`p2.onStep(fn)` 有序观察者（异常隔离、先跑基础再观察者）、`p2.onLoad(fn)`、`p2.ensureResource(key, default|factory|fn)` / `ensureDelivery`（getter 取当前绑定，修复 load 整体替换后闭包捕获旧对象）；14/15/17 迁移 | **改**：有序 step 订阅 + 字段默认/读档回填；**完善（暂不做）**：一次性 marker schema、overview id+优先级、账本 type 文案注册表、场景编号去重；**不动**：`#status` 消息总线、body 模态管理器、`declineStep` 包装 | 把 17/17b/19 的"文件名序 + 先调 orig"隐式链变成显式注册；把 12/14/15/17 重复的 `null/有限性 + afterLoad` 收敛成 1 个助手；load 后字段默认与校验一致 | src 净 +71 行 + 文档 207 行；独立边界脚本 11/11 | 中低：onStep 会吞单观察者异常（仅 console.error）；NaN 校验变严；17 改动与整合版 17 冲突；17b/19 迁移不在本分支（文档给精确片段）；未跑全量 audit |
| **B 整合演练** `r3-integration` | `exp/r3-integration` / `98c05ef` + 5 cherry-pick（`4e80753` `c63ebcc` `ecc8690` `61ff6e5` `c6b4b1f`） | 完整可运行整合分支：快捷键 + 村民姓名/点行 + `18-living-fx` + `19-almanac` + `17b-yearbook` + 账本文案修复 + `s26_yearbook_feedback.py`（原 s25 改号） | **整合可行**：5 提交零源码文本冲突（仅 3 个 `_analysis/*.md` modify/delete，保留 theirs）；2 处必需小修：17 补 `frost_warning/merchant_*` 文案（措辞避开横幅独有句「畦作物仍在地里」防撞 s25.2c）、s25 撞号改 s26 | 第一个"Round 2 全部原型同屏"的可运行分支（24 模块 231,273 B）；实测包装链顺序 15→17→17b→19；暴露 7 条共享逻辑问题（P1×2/P2×3/P3×2）与各原型返工点 | 已产出：+325/−25（17 补齐 +13、测试改名、报告 287 行） | S23.3 在整合分支连续跑稳定超容差（57–58 vs 56.2 ±0.2，已知 flaky 根因已定位）；S26.6 连跑第 5 个新 context goto 超时（SwiftShader 负载抖动，空闲复跑 8/8、原 feb44eb 也 8/8）；`goalState` 与 17b 两套解除口径；`overview` 一行一 section 靠全文子串区分实时/历史 |
| **C 住房入住** `r3-house-occupancy` | `exp/r3-house-occupancy` / `24ea800`（基点 71aa271） | 6 个 src 文件净 +97/−11：`20-villagers.js` +92（`occupants`/`homeHouseKey`/`assignHome/releaseHome/reassignDisplacedHomes/migrateHousingOccupancy`）、`35-hud.js` +10（`growthBlockReason()` 三态 + HUD title）、`30-bootstrap-input.js` +6（拆房改派/检查卡）、`60-persistence-loop.js` +4（`homeHouses[]`+`occupants` 白名单）、`70-pages.js` +5（人口卡"已入住 n/容量 m"、民居行、住房卡点明细、健康横幅）、`10-defs-buildings.js` 1 行；新 `tests/verify_housing_r3.mjs`(277) 28/28 | **完善**：给现有的"容量数字 + 全局增长计时"补最小入住账与三态增长原因（housing/food/health）；**不换语义**、不引入家庭/生育/年龄/逐人需求；文案"入住床位 / 已入住 n/容量 m"，不写"一户一屋" | 玩家第一次能看到"住哪、几号床满没满、为什么没增长"（总览人口卡、住房卡点明细、HUD title、检查卡"入住 3/3（已满）"）；拆房/减员/读档床位守恒；旧档推断归属标注 `homeHousesInferred` | 已落：+97/−11 代码 + 277 行守恒脚本 + 191 行文档 | 中：`popCap` 公式/阈值/20s 计时/rnd/golden 12 键均未动；S23.3 既有 flaky；旧档超员截断是既有行为；坐标为 house key（无搬迁）；`homeHouseKey` 只记账不驱动回家动画；居民页逐人住所/移动端 390px 待验；10/30/60/70 与整合分支（烟囱/快捷键/姓名/目标卡）有交叠需 rebase 验证 |
| **D 健康/幸福** `r3-wellbeing` | `exp/r3-wellbeing` / `d0b4803`（基点 71aa271） | `src/18-wellbeing-diagnostic.js`（75）：经 `p2.pages.overviewLines` 输出当前→目标的福祉原因分解（四品类营养、断粮/温暖/工具/破门加减项、增长/减员/摸鱼状态、冬季柴尽规则）；`experiments/wellbeing/cold-threshold-probe.mjs`（246）：vm 载入构建产物做 12 seed × 5 场景逐 tick 探针 + 7 断言 | **反馈完善：要做（已做）**；**机制改动 P0-1b：要改但独立实验 + 多 seed 标定 + flag 默认关**（当前缺柴没有硬后果：目标幸福 −25 在无工具时恰为 30，严格 `<30` 不成立）；**不动**：营养/健康公式现有阈值 | 把隐藏数值变成可读的"为什么健康/幸福是 85/50/30"；探针给出可复算阈值表，证明只有"缺柴+无工具+破门"才触发摸鱼（13.8s 到 9s 工隔），断粮 100s 才减员 2 人 | src +75、实验 +246、文档 217 | 低：只读，不改 70/15/50/rnd/golden/存档；未新增 `.statCard`；P0-1b 完整经济局 ≥20 seed 实验未做；诊断文案"缺柴无硬后果"只对当前 commit 成立；S23.3 根因已给修复建议但未改测试；390px 未抽帧 |
| **E 口粮/食物链** `r3-food-chain` | `exp/r3-food-chain` / `e2326e4`（基点 71aa271） | `src/18-food-diagnostic.js`（133）：总览追加「口粮诊断」行（可撑秒/季、平滑营养率+四类即时覆盖、最缺品类及来源、原粮加工瓶颈提示、断粮态），暴露 `p2.food.diagnostic(Line)`；`experiments/food/rationing_probe.mjs`（96）纯数值探针；`tests/scenarios/s26_food_chain_diag.py`（102，6 项） | **完善**：缺口不可见 + EMA 滞后（已做只读诊断）；**不改**：消耗顺序（"存量最多优先"实测会均化三个正库存品类、保留稀缺项，任务猜测的"水果 0 也照样吃"不成立）；**未来要改**（默认不做）：按品类配给/多样性进健康公式/加工损耗，会破 core T9.6/T9.4 与 s21/s23/s24 文案时序，须 flag+新测试 | 实测开局（pop5 夏）：0.090/秒、86 口粮约撑 955 秒（10.6 季）、平滑 75%/即时 100/100/100/0、最缺水果；暴露"断粮瞬间 EMA 仍 75%"的滞后；单一谷物 100 份营养均值封顶 0.25→健康目标≈55 | 新文件 +133+96+102+251，既有 src 零修改 | 低：只追加总览行，不碰模拟/存档/rnd/golden；s26 与整合分支 s26_yearbook 撞号（整合时须改 s27）；长诊断行未做 390px 截图；可撑时间为稳态外推不含增长/狼袭一次性支出（文案已注明）；s21/s22/s23 旧失败已在干净 71aa271 原样复现 |
| **F 工具/皮革** `r3-tools-leather` | `exp/r3-tools-leather` / `6ea6ffe`（基点 71aa271） | `src/18-tailor.js`（105）：裁缝铺 wood25/2×2/1 岗/6s，2 皮→1 衣（`dropGoods` 通用入账）、`clothesCoverage()`、`clothesFuelMult()`（k=0.30 未标定）、两条总览台账行、afterLoad 回填 `clothes/deliveries.clothes/leatherUsed`；`50-world-step.js` +9/−1（仅 `clothes>0` 时乘冬柴系数，否则原表达式逐位不变）；`12-p2-tools.js` +3/−1（`p2ToolPosts` 排除 tailor） | **工具链＝完善**（矿→铁→锻→磨损→连续倍率/幸福/目标卡点闭环已成立，缺"累计入库+磨损进度"归因台账）；**皮革＝改**（窄版裁缝铺原型，默认关）；旅商（未合入的 events-almanac）是年度口粮出口，不替代冬季缓冲，二者是竞争用途 | 皮革从"只产不耗"变成可选的冬季柴耗缓冲（20 皮→10 衣，冬耗 1.2→0.84 实测）；真机截图确认裁缝铺外观、建造条「🧥 裁缝铺 · 25木」、无 page error | src +105 +9/−1 +3/−1 +文档 192 | 中低：k=0.30 未标定；衣物无耐久/上限（`clothes≥人口` 后封顶，皮革长期仍可能饱和）；成衣搬运视觉回退 stone 货箱（无专属资产）；`leatherUsed` 新单调字段随 resources 存档；旅商合入后需统一"2 皮→12 粮 vs 2 皮→1 衣/减柴"；未新增裁缝浏览器场景；s20/s23 与基线同失败（旧漂移+flaky） |

---

## 2. 逐项摘要

### 2.1 A 共享接入层（`exp/r3-shared-hooks` / `7a28d42`）

- **现状核实**：`p2.wellbeingStep` 被 17/17b/19 三次链式猴子补丁，顺序只由文件名（`17` < `17b` < `19`）和"必须先调 orig"的隐式约定决定；`12/14/15/17` 各自重复 `null/Number.isFinite + afterLoad`；`message()` 单 `#status` 竞争；`overviewLines` push/unshift/手动 splice；17b 模态挂 body；19 新账本 type 无细节文案；`audit.discover_scenarios()` 撞号只 WARN 并静默忽略后者。以上均核实行号。
- **判断**：落地两条真实重复——**① 有序 step 订阅 `p2.onStep(fn)`**（异常隔离、基础先行、观察者按注册序）；**② 字段默认/读档回填 `p2.onLoad` + `p2.ensureResource/ensureDelivery`**（数值按 `Number.isFinite`、数组 `Array.isArray`、对象工厂；内部 getter 每次取当前绑定，因为 `load()` 是整对象替换 `resources`）；同时提供 `clamp`/营养重建等业务迁移的保留路径（14/15/17 已迁）。**暂不做**：一次性 marker schema、overview `{id,priority}`、`registerLedgerType`、场景编号报错增强（等真实冲突出现再投入）；**YAGNI**：`#status` 消息总线、body 模态管理器、`declineStep` 单观察者包装。
- **验证**：build 22 模块 207,954 B；core 132/132（45.5s，组织者复核 132/132）；s24 8/8 两次（含存档逐字保留、旧档 eventLog 回填、无 pageerror）；独立助手边界脚本 11/11，抓到并修复了一个真实缺陷：`ensure` 的 fill 闭包最初捕获旧 `resources`，load 整体替换后会写到废弃对象 → 改 getter。
- **整合**：先合本提交（旧链式包装仍兼容，17b/19 暂不迁移也不坏），再把 17b/19 rebase 后改注册 `onStep`/`ensure`（文档 §3.2 给精确片段）；17 号与整合分支都改 `17-causal-ledger.js`，需手工合并（文本冲突点之一）。

### 2.2 B 整合演练（`exp/r3-integration` / `98c05ef`）

- **事实**：五个 Round 2 提交按 快捷键 → 村民 → 生活视觉 → 事件年鉴 → 年度回顾 顺序 cherry-pick，**无源码文本冲突**；`src/70-pages.js` 由 git 自动三方合并（村民姓名/点行在居民页与点击委托，首年目标在总览 `renderPage`，互不覆盖；s24/s26 验证共存）；三个 `_analysis/*.md` 的 modify/delete 因 71aa271 树里不跟踪 `_analysis/`，保留 theirs 后继续。
- **两处必需修复**：① `17-causal-ledger.js` +13 行补 `frost_warning / merchant_offer / merchant_trade / merchant_decline` 的 label、成本键映射与明细，且**刻意避开** s25.2c 断言用来判断"入冬横幅摘除"的独有句「畦作物仍在地里」（账本历史行入冬后仍保留，必须措辞分离，实测 s25.2c 通过）；② `s25_yearbook_feedback.py` → `s26_yearbook_feedback.py`（内部 25 处 S25 标签同步 S26，无逻辑改动）。
- **验证**：build 24 模块 231,273 B（顺序 17 < 17b < 18-living-fx < 19 < 20）；core 132/132（39,782 ms，组织者复核 132/132 35.0s）；s23–s26 一次连续进程 27/29：s24 8/8、s25 10/10；**S23.3** 为已知 flaky（加载后真实帧 health EMA 漂移 57–58 vs 56.2±0.2）；**s26** 在连续跑第 5 个新 context（S26.6）goto 60s 超时（WinError 10053），空闲隔离复跑 8/8、原始 feb44eb 归档同用例也 8/8，判定为 SwiftShader/浏览器资源抖动而非整合回归。
- **暴露的共享逻辑问题（按优先级）**：
  - **P1** 多原型共用 `p2.wellbeingStep` 包装链无注册契约（→ shared-hooks `onStep`；并建议显式 season/year 事件）。
  - **P1** 事件 type/文案/成本键/cause 分散在 17/19/17b 三处，新增类型三处都要改（本次就出现 19 补 label 而 17 明细空）→ 集中事件目录 + "每个 type 有 label+detail"检查。
  - **P2** 总览"一行一个 pageSection"，实时公告与历史流水靠全文子串区分（s25.2c 的脆弱耦合）→ `data-overview-line="<id>"`/分区容器。
  - **P2** `goalState()` 与 17b 的"卡点真解除"是两套业务口径 → goalState 同时输出解除谓词，反馈层订阅 `active→cleared` 边沿。
  - **P2** `afterLoad` 多注册者无版本与优先级 → order + 迁移版本号 + 共享测试模板。
  - **P3** 场景撞号仅 WARN、内部标签与文件名前缀可漂移 → 撞号改非零退出 + 一致性检查。
  - **P3** 浏览器测试时序/资源稳定性（S23.3 真实墙钟窗口；s26 连续新 context goto 重试；导航失败与断言失败分开统计）。
- **各原型返工/确认点**：hotkeys 未屏蔽模态打开时的快捷键、数字键绑定 DOM 顺序会被 `addBuildButton` 前插打乱（建议按 `data-build` 映射）；村民姓名按下标派生会随减员/重排漂移（建议 `v.id` 稳定种子）；living-visuals 的 hall 烟囱/水车轮需真机抽帧 + 96 人规模 FPS；almanac 成交回滚只覆盖部分分支、模态与公告同屏窗口、`merchant` 换货与裁缝铺抢皮革；yearbook 与 goalState 统一口径、移动端遮罩；所有 `wellbeingStep` 包装的 catch 会静默吞异常，建议上报 `window.__frost.errors` 或 console.error。

### 2.3 C 住房入住（`exp/r3-house-occupancy` / `24ea800`）

- **Q1 现状**：容量 `popCap = 议事厅 5 + 每完工民居 3`（`35-hud.js`）；增长走 `50-world-step.js` 20s 计时 + 食物/健康门；村民只有出生点 `homeX/homeZ`，无入住关系；拆房有容量守卫（`30-bootstrap-input.js` 原逻辑，容量 < 人口则禁拆）；`save()` 不序列化村民，`resources` 整对象入档；玩家只能看到"人口 5/5"，看不到"为什么不增长、住哪栋"。
- **Q2 判断：完善**，不换语义。床位模型：议事厅 5 + 每完工民居 3；`occupants` 计数 + 村民 `homeHouseKey`；`assignHome/releaseHome/reassignDisplacedHomes/migrateHousingOccupancy`；`growthBlockReason()` 三态 housing/food/health（顺序同 50 短路）接到 HUD `title`、总览人口卡"已入住 n/容量 m"、住房卡点明细、新增健康横幅；**未新增 `.statCard`**（仍 6 张）。
- **存档/对账**：`homeHouses[]` 与建筑 `occupants` 入白名单；`p2.afterLoad` 旧档回填——无字段/长度不符时按"议事厅先 5、民居按存档顺序每栋 ≤3"推断并置 `resources.homeHousesInferred`（UI 标"旧档推断归属"，幂等）；减员 `removeLastVillager()` 释放床位；拆房原容量守卫逐字保留、守卫通过、建筑移除后把被拆居民改派到剩余空床。`popCap`、阈值、20s 计时、rnd 消耗均未变 → **golden 12 键无影响**。
- **验证**：build 210,200 B；core 132/132（组织者复核 132/132 31.1s）；独立守恒脚本 28/28（分配/释放/拆房改派/存档往返/旧档三推断/增长三态）；浏览器 s24 **12/12**；s23 4/5（唯一失败 S23.3，已在干净 71aa271 复现 57.8 vs 56.2，根因是 `nutritionRate` 未同步 + 读档加载窗口）；真机 Chromium 1280×800 截图核对总览/检查卡/民居行 + `#pop.title`，零 pageerror。
- **遗留**：S23.3 既有 flaky；旧档超员人口读档被 `min(population,popCap)` 截断（既有行为）；坐标为 house key（未来支持搬迁需迁移）；`homeHouseKey` 只记账不驱动回家动画；居民页逐人住所、窄屏 390px、检查卡与左侧页板重叠（既有布局）待办。

### 2.4 D 健康/幸福（`exp/r3-wellbeing` / `d0b4803`）

- **Q1 现状（关键结论）**：缺柴的"硬后果"当前**并不存在**——冬季柴尽只把幸福温暖项由 +10 改为 −25；**冷 + 无工具时目标幸福恰好 30，判定是严格 `<30`，孤立缺柴不触发摸鱼、不影响健康/减员**；健康目标 = 40 + 60×营养平均满足率 − 断粮40（0–100）；健康 `<50` 阻断增长、`≤25` 每 40s 流失 1 人（至少留 1）；幸福 `<30` 工作间隔 6→9s；两标量 4 点/秒向目标漂移。玩家看不到"为什么健康/幸福是这个值"。
- **探针实测（12 seed 完全一致，隔离标量场景无 seed 方差）**：有柴+工具 健康 100/幸福 85/不摸鱼/5→5 人；柴尽+工具 健康 100/幸福 50/不摸鱼；柴尽+无工具 健康 100/幸福 **30**/不摸鱼（严格小于不成立）；柴尽+无工具+破门 健康 100/幸福 10/首次 <30 在 13.8s/间隔 9s/5→5 人；断粮 100s 健康 0/5→3 人（两次减员）。
- **Q2 判断**：反馈完善 = **要做，已交只读原因分解**（`src/18-wellbeing-diagnostic.js` 75 行经 `overviewLines` 输出当前→目标、四品类营养、断粮/温暖/工具/破门加减项、增长/减员/摸鱼状态、冬季柴尽规则提示；不改 70/15/50/rnd/golden/存档、无 `.statCard`）；机制改动 P0-1b = **要改但独立实验 + 多 seed 标定 + flag 默认关**（挂 `p2.onStep`/wellbeingStep 包装链、冷应激累加器、阈值未标定；完整经济局 ≥20 seed 建/不建劈柴场跨 2–3 冬对照留作下一张卡，文档 §4.3 给了设计）。
- **验证**：build 22 模块 207,735 B；core 132/132（42.5s，组织者复核 132/132 30.9s）；s24 8/8；s23 4/5（S23.3 在移除本原型后基线同样失败 57.8 vs 56.2；根因=测试保存前未同步 `nutritionRate`，读档后约 0.3–0.5s 以速度 1 推进 EMA≈[1,1,1,0] 向目标 85 漂移）；另跑 s19/s20–s22 确认新增行不破坏前缀过滤（其失败为旧基线漂移：中央堆场→全村库存、采矿/狩猎选点时序）；真机三态文本/零 pageerror 已测（临时截图已删）。

### 2.5 E 口粮/食物链（`exp/r3-food-chain` / `e2326e4`）

- **Q1 现状**：`resources.food` 总库存 + 非枚举 `foodTypes{grain,vegetable,protein,fruit}` 守恒；产出来源（农田/采集/狩猎/磨坊·生食），`kindFor(v)` 按岗位定品类；消耗优先扣存量最多的品类；`p2NutritionCoverage` 各类存量/(人口×0.5) clamp 0..1 → EMA 20s → 四类平均 → 健康目标 = 40+60×平均 − 断粮40；磨坊把原粮加工（`50`/`45`）；旧档 `afterLoad` 全记 vegetable；总览有「食物构成」行。玩家看不到：口粮还能撑多久、营养满足率是多少、最缺哪个品类、原粮是否在积压等加工。
- **Q2 判断**：**完善（已做）**——只读「口粮诊断」行：可撑秒/季、平滑营养率 + 四类即时覆盖、最缺品类及产出来源、原粮加工瓶颈提示、断粮态；暴露 `p2.food.diagnostic(Line)`。**不改（有证据）**——探针证明总可撑时间与消耗顺序无关；"存量最多优先"会均化三个正库存品类、保留稀缺项，"水果 0 也照样吃"的猜测不成立（0 存量无粮可扣）；单一谷物 100 份仍把营养均值封顶 0.25（健康目标≈55），真正缺口是产出结构/多样性，且被 0.5/人饱和阈值 + 20s EMA 掩盖。**未来要改需独立实验**：按品类配给/多样性进健康公式/加工损耗，会破 core T9.6、T9.4、s21.5、s23.1 精确文案、s24.5 时序，须 flag + 新测试，本轮默认不开启。
- **实测**：开局 pop5 夏：0.090/秒、86.0 约撑 955 秒（10.6 季）、平滑 75%/即时 100/100/100/0、最缺水果；清零瞬间即时全 0 而 EMA 仍 75%（滞后并列呈现，诊断同时暴露隐藏滞后）。
- **验证**：build 22 模块（+7,009 B）210,440 B；core 132/132（47.1s，组织者复核 132/132 31.3s）；s26_food_chain_diag 6/6、s24 8/8；s23 4/5、s21 4/6、s22 0/2 已在干净 71aa271 原样复现（旧文案「中央堆场→全村库存」、s21.4 时序、s22 森林点为空、S23.3 flake），非本原型引入。
- **遗留**：s26 与整合分支 `s26_yearbook_feedback.py` 撞号 → 整合时须改 `s27_…`；诊断行长文本 390px 未截；两个营养口径（平滑/即时）需真机可用性确认；可撑时间是稳态外推、不含增长/狼袭一次性支出（文案已注明）。

### 2.6 F 工具/皮革（`exp/r3-tools-leather` / `6ea6ffe`）

- **Q1 现状**：`resources.tools` 初始 20、岗位持续磨损、铁矿石→铁匠铺→工具（`12-p2-tools.js`），工具耗尽 → 幸福 −15 / 连续倍率 / 目标卡点（`70:36-38`）；缺口是"累计入库 + 磨损进度"归因（磨损静默、交付卡硬编码不含 tools/ore）。皮革：狩猎小屋 6s 产 2.5 蛋白 + 1 皮革（`14:15`），`42:77-80` 侧挂入账，**全仓无消费，只产不耗**。
- **Q2 判断**：工具链 **完善**（不改成新机制、不动数值，只补只读台账）；皮革 **改**——按 Round 1 路径 a 做默认关闭的裁缝铺窄版；旅商（未合入 events-almanac）是年度口粮出口，不替代冬季缓冲，二者是**竞争用途**而非重复（建议后续统一平衡：2 皮→12 粮 vs 2 皮→1 衣/减柴）。刻意不动：幸福/健康（15）、goalState 芯片（70，保 s24 四芯片/6 卡）、T9.5、golden、rnd、衣物磨损/羊毛/逐人穿衣。
- **原型**：`src/18-tailor.js` 105 行——裁缝铺 `{cost:{wood:25},w:2,d:2,jobs:1}` 6s、`p2.jobs.tailor.work`：`leather>=2` → `leather-=2` → `dropGoods(v,b,'clothes',1)` 走通用入账、`clothesCoverage()`、`clothesFuelMult()`（k=0.30 未标定）、两条总览台账行（衣物 + 工具/皮革累计）、`afterLoad` 回填 `clothes/deliveries.clothes/leatherUsed`、`addBuildButton('tailor',…)`；`50-world-step.js` +9/−1（仅 `clothes>0` 且函数存在时乘冬柴耗系数，否则逐位不变）；`12-p2-tools.js` +3/−1（`p2ToolPosts` 排除 tailor——固定配方不调 yieldMult，与铁匠铺同构）。
- **验证**：build 22 模块 210,254 B；core 132/132（44.1s，组织者复核 132/132 32.0s，T6.2 golden、T9.5、T10.1/T10.2 全过）；临时守恒脚本（已删）：20 皮→10 衣、在途 0、冬耗 1.2→0.84、存档/旧档回填全过；真机截图核对裁缝铺体块、建造条「🧥 裁缝铺 · 25木」、无 page error（`_analysis/r3-tailor-{world,overview}.png`，未提交）；浏览器 s24 8/8；s23 4/5、s20 4/7 与干净 71aa271 基线完全一致（S23.3 flake；S20.2/20.3 采样时序、S20.4 旧文案）。
- **遗留**：k=0.30 未标定；衣物无耐久/上限（`clothes≥人口` 后封顶，皮革长期仍可能饱和）；成衣搬运视觉回退 stone 货箱（无专属资产）；`leatherUsed` 新单调字段随 resources 存档（未来加耐久需迁移）；未新增裁缝浏览器场景（避免触发全量 audit，建议正式化时补 sNN）。

---

## 3. 分支与复现 / 下一步整合注意

| 分支 | 基点 | commit | 改动摘要 | 复现（worktree 内） |
|---|---|---|---|---|
| `exp/r3-shared-hooks` | 71aa271 | `7a28d42` | 新 `src/11b-p2-shared.js`；`14/15/17` 迁移；`_analysis/shared-layer-r3.md` | `node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s24`（子代理：207,954 B；132/132 45.5s；s24 8/8×2；组织者复核 core 132/132） |
| `exp/r3-integration` | 71aa271 | `98c05ef`（+ 5 个 cherry-pick：`4e80753` `c63ebcc` `ecc8690` `61ff6e5` `c6b4b1f`） | Round 2 五原型 + 17 文案 + s25→s26 + 整合报告 | `node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s23 s24 s25 s26`（24 模块 231,273 B；132/132 39.8s；27/29，见 §2.2；组织者复核 core 132/132） |
| `exp/r3-house-occupancy` | 71aa271 | `24ea800` | 6 个 src 文件 +97/−11；新 `tests/verify_housing_r3.mjs`；文档 | `node build.mjs; node tests\core.mjs; node tests\verify_housing_r3.mjs; py -3 tests\audit.py frosthold-threejs.html s23 s24`（210,200 B；132/132；28/28；s24 12/12；s23 4/5；组织者复核 core 132/132） |
| `exp/r3-wellbeing` | 71aa271 | `d0b4803` | `src/18-wellbeing-diagnostic.js`、`experiments/wellbeing/cold-threshold-probe.mjs`、文档 | `node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s23 s24`（207,735 B；132/132；s24 8/8；s23 4/5；组织者复核 core 132/132） |
| `exp/r3-food-chain` | 71aa271 | `e2326e4` | `src/18-food-diagnostic.js`、`experiments/food/rationing_probe.mjs`、`tests/scenarios/s26_food_chain_diag.py`、文档 | `node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s26 s24`（210,440 B；132/132；s26 6/6、s24 8/8；组织者复核 core 132/132） |
| `exp/r3-tools-leather` | 71aa271 | `6ea6ffe` | `src/18-tailor.js`、`12` +3/−1、`50` +9/−1、文档（截图 2 张未提交） | `node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s24 s23 s20`（210,254 B；132/132；s24 8/8；组织者复核 core 132/132） |

**整合顺序（组织者建议，全部在隔离 worktree 里做，不 push）**：
1. 以 `exp/r3-integration` 起 `feat/round2-slice` 或新整合 worktree；先 cherry-pick `7a28d42`（shared-hooks）——预计与整合版 `17-causal-ledger.js` 有文本冲突（两边都改 17：整合 +13 账本文案、shared-hooks 迁移到 `onStep`/`ensure`），手工取并集；再把 `17b/19` 改接 `p2.onStep`/`ensureResource`（shared-hooks 文档 §3.2 有精确片段）。core + s24/s25/s26 复验。
2. 依次叠 `24ea800`（住房：触 `10-defs-buildings`/`30-bootstrap-input`/`60-persistence-loop`/`70-pages`，与整合分支的 `18-living-fx` 改 10/60、hotkeys 改 30、villager 改 70 有交叠——预计自动合并或小冲突，需逐段核对并跑 s24≈6 卡断言 + `verify_housing_r3.mjs`）、`e2326e4`（口粮诊断：**`s26_food_chain_diag.py` 必须改 `s27_…`**，因整合分支已用 s25/s26；新文件与其它 `18-*` 不撞全名）、`d0b4803`（福祉诊断，只加新文件）、`6ea6ffe`（裁缝铺：触 `12-p2-tools`/`50-world-step`，与现有分支不冲突；但需与 `19-almanac` 旅商统一皮革用途/平衡）。
3. 每步后跑 `node build.mjs` + `node tests\core.mjs`（132/132）+ 对应浏览器子集（s23/s24/s25/s26/s27 或新场景）。
4. `exp/r3-tools-leather` 的两张真机截图是未跟踪文件（`_analysis/r3-tailor-*.png`），正式化时如需留档再 `git add`。

**新文件名/场景编号现状（避免再撞）**：
- 所有 `18-*.js` 全名互不相同，可共存且字典序确定：`17-causal-ledger` → `17b-feedback-yearbook` → `18-food-diagnostic` → `18-living-fx` → `18-tailor` → `18-wellbeing-diagnostic` → `19-almanac` → `20-villagers`；`11b-p2-shared` 在 11 与 12 之间。
- 场景：`s25_almanac.py`（整合分支）、`s26_yearbook_feedback.py`（整合分支）、`s26_food_chain_diag.py`（food-chain）→ **改 s27**；其余 r3 分支未新增场景。
- 改动交叠文件清单（需重点核对的）：`17-causal-ledger.js`（整合 vs shared-hooks）；`10-defs-buildings.js`、`60-persistence-loop.js`、`70-pages.js`、`30-bootstrap-input.js`（整合 vs 住房）；`12-p2-tools.js`、`50-world-step.js`（工具皮革）；`14/15`（shared-hooks 已改，其余分支只加新文件）。

---

## 4. 评估边界与观察

- **组织者复核**：6 个分支逐一独立复跑 `node tests\core.mjs` → 全部 **132/132**（shared-hooks 202.5s 为并行跑批负载，其它 31–35s）。浏览器场景未由组织者重跑（用子代理结果）；尚未做"整合分支 + r3 四机制原型全部叠加"的二次整合演练（下轮再做）。
- **已知测试底座问题（非本轮引入，建议单独修）**：
  - **S23.3 flaky**：三个独立子代理复现同一现象——测试直接改 `resources.health=56.2` 却未同步 `nutritionRate`（EMA≈[1,1,1,0]，健康目标≈85），`open_game()` 在 `gameSpeed=0` 设置前有约 0.3–0.5s 真实加载窗口，4 点/秒漂移到 57.8–58.4 vs 容差 ±0.2；`happiness`/`lastBreachAt` 精确。建议测试侧同步 `nutritionRate` 或在跳转前/首帧冻结，或改用固定步长 `fast()` 断言——**不要当持久化缺字段修**。
  - **旧基线浏览器断言漂移（71aa271 上亦存在）**：s21.1 仍匹配旧文案「中央堆场」（现已「全村库存」）、s21.4 采集投递时序、s22 0/2（森林点为空）、s20 4/7（选址几何/采样窗口/旧文案）、s19 旧横幅文案——多个子代理在干净 `first-year-slice@71aa271` 上原样复现；不要顺手修。
  - **s26 连续场景的浏览器抖动**：整合分支一次连续跑 s23–s26 时 S26.6 第 5 个新 context goto 60s 超时；空闲隔离复跑 8/8，且原始 feb44eb 归档同用例也 8/8。建议 audit 的 goto/新 context 加有限重试、导航失败与断言失败分开统计。
  - **场景编号静默忽略**：`discover_scenarios()` 撞号只 WARN。本轮已出现 s25（almanac vs yearbook）与 s26（yearbook vs food-chain）两次撞号 → 建议改为非零退出并检查内部标签前缀。
- **子代理耗时**（未再设 8 分钟硬预算）：shared-hooks ≈11.4 min、food-chain ≈13.9 min、integration ≈17.6 min、wellbeing ≈18.1 min、house-occupancy ≈22.0 min、tools-leather ≈26.1 min（均含读码 + 写原型 + build/core/浏览器子集与互斥锁排队）。
- **未做/留给后续**：全量 `audit.py` 未跑（旧基线漂移不修）；`tests/shots.py` 真机抽帧只做了 tools-leather 的裁缝铺（截图未提交）与 house-occupancy 的总览/检查卡核对（临时截图已删），其余视觉（烟囱、水车轮、年回顾模态、390px 总览长诊断行）仍需真机审查；缺柴硬后果、四品类多样性/加工惩罚、衣物耐久、家庭/年龄/逐人需求均未进生产默认；`experiments/wellbeing` 与 `experiments/food` 的探针只做了隔离标量场景，尚未跑完整经济局多 seed。
