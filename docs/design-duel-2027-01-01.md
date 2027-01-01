# 设计对拼：Frosthold × Motion Studio（2027-01-01）

> 假设说明（最优工程假设，记录在案）：本会话里的「对拼本项目设计 frosthold」按
> **拿本项目 Motion Studio 已被验证的设计方法（冻结输入/回执/单一事实源/独立复现/研究层收敛）来对拼 Frosthold 的当前设计，并用 Frosthold 自己的可实验底座跑出实测证据** 执行。
> 不改生产规则、不改 GameAPI 契约；所有实验只落在 `experiments/`、`tests/`、`docs/`。

计时器：17:21:36 开工（Asia/Shanghai）。17:25:37 对拍实验出结果（4 变体 × 3 种子，约 2 分 10 秒墙钟，4 并发）。

## 1. 重置前提：如果从零设计 Frosthold，会怎么做

现状（源码/文档事实）：

- Frosthold 是 83 个 `src/*.js` 切片按名拼接成单作用域的单文件游戏（`frosthold-threejs.html` 884 KB），规则事实来源是 `src/00-scenario.js` 的 `SCENARIO` 唯一基线与 `src/61-game-api.js` 的公开 **GameAPI**。
- 它已经拥有罕见的能力：`GameSnapshot` 结构化快照 `capture 5.16 ms / restore 3.21 ms`（相对动作账本重放约 1152×），可在**同一局中途 fork → 试走 → 对比**（`docs/phase-c-snapshot.md`）。
- 但设计决策仍主要靠文档与讨论：`docs/ai-play-analysis.md` 指出五年挑战存在 **5 步支配策略**（删掉整条工业链仍 20 人通关）、202 个 10 秒 tick 里只有 23 次真实动作（约 86–89% 空转）、目标/账本对 AI 不可见；它把「用快照分支做对拍实验」列为**建议**，尚未有可复跑的载体。

从零设计：把**设计假设本身变成可对拍的一等对象**。既然世界 3 ms 就能 fork，那么每个新机制/开关合入前都应默认产出一条可复现的「变体 × 种子 × 指标」对拍回执——差异是否大于种子间波动——而不是靠长文论证。这与 Motion Studio 把课程做成**冻结输入 + 回执 + 独立复现**是同一件事：Frosthold 的「课程」就是一次设计变更。

## 2. 核心追问（4 个直击本质的开放问题）

1. **证据格式**：fork 只要 3 ms，为什么设计结论还不是一条对拍回执？缺的不是算力，是一个最小载体（变体声明 / 种子矩阵 / 指标 / Δ）与判据（|Δ| 是否大于种子波动）。
2. **支配策略**：五年挑战的支配解是 5 步口诀时，工业链、狼群、鹿群、家庭这些机制是在**创造决策**还是**装饰**？能不能用一次对拍直接证伪其中几个？
3. **观测与动作接口**：AI 玩家的瓶颈是搜索还是「屏幕」？`observe()` 15.8 KB（压缩后 4.1 KB）、`legalActions` 349 条且漏 `clearCells`/`buildArea`/道路——公共契约不补，加搜索预算只是更精确地优化错的东西。
4. **治理边界**：测试治理已经冻结扩张（第三阶段只做证据质量），什么证据才配进默认门禁？对拍器本身不能变成新的治理系统——它只能是实验脚本 + 1 个秒级契约测试。

## 3. 解绑禁令

- **不把「改设计」等同于「改 `src/`」**：实验在 `experiments/` 里通过 `SCENARIO` 已有开关注入变体（`experiments/game-api.mjs` 新增 `variantPatch`，世界初始化前改 `SCENARIO`），生产规则与 GameAPI 契约零改动。
- **不被「单 HTML 共享作用域」束缚**：对拍器是独立 Node 脚本，和单文件交付不冲突；不拆单文件、不引入打包器。
- **不把讨论中的建议当实施授权**：`ai-play-analysis.md` 的契约建议（observe 分层、challenge state、legalActions 补全）仍留作待确认，本轮只做独立实验。
- **不新建治理系统**：不加测试组、不加缓存字段、不引新依赖；复用现有 `ai-play-review.mjs` 策略与 `game-api.mjs` 宿主，选测矩阵只把新文件登记进已有的 `api` 组。

## 4. 激发愿景

- **设计试衣间**：同一局中途 `GameSnapshot.capture()` → 两条设计分支各推进 300 秒 → 比决策密度/失败指令/目标完成。本轮先做了「整局 × 多种子」的最小版，中途 fork 版是下一步。
- **支配策略探测器**：逐条关掉一个设计系统，若胜率/人口/工具不变，则该系统当前对最优解**无决策价值**（本轮实测见下：鹿群、家庭对结果 Δ=0；狼群只改盈余不改通关）。
- **对拍回执**：每次机制合入前生成 `{variant, seeds, metrics, Δ, seedSpread, verdict}`，可像 Motion Studio 成品回执一样被审查与重放。
- **接口契约升级候选**（未授权改动）：`observe({detail:'summary'})`、`challenge.state()`、`legalActions` 补全与 `revision`。

## 5. 赋权行动：本轮验证了什么

### 5.1 新增/改动

| 文件 | 改动 | 说明 |
|---|---|---|
| `experiments/design-duel.mjs`（新） | 变体注册表 `VARIANTS`（baseline / no-raids / no-wildlife / no-family）、`applyVariant`、并行 worker 驱动、`summarize` 汇总 | 每个变体只改 `SCENARIO` 已有开关；`--variant --seed` 单 worker，默认模式 4 并发跑矩阵并输出 Δ vs baseline |
| `experiments/game-api.mjs` | 宿主 `bootGame` 支持 `options.variantPatch`（在 vm 源码中 `SCENARIO` 定义后、世界初始化前注入）；HOOK 暴露 `scenario` 只读引用 | 仅实验宿主，浏览器/生产代码不走这里 |
| `experiments/ai-play-review.mjs` | `playChallenge` 新增可选 `variantPatch` 透传 | 向后兼容，默认与旧行为一致 |
| `tests/design-duel.mjs`（新） | 6 条契约测试：默认值、各变体隔离性、互不串改、未知变体抛错、applyVariant 不改共享表 | 0.3 s，不跑整局模拟 |
| `tools/test-matrix.json` | 新文件登记进既有 `api` 组，`api` 组命令追加 `node tests/design-duel.mjs` | 不新增组/字段 |
| `docs/design-duel-2027-01-01.md`（新） | 本文件 | 结论 + 复现方式 |

### 5.2 实测：4 变体 × 3 种子（五年挑战，公开 GameAPI 策略）

命令：`node experiments/design-duel.mjs --seeds=11,23,37 --variants=baseline,no-raids,no-wildlife,no-family`

| 变体 | 种子 | 人口 | 口粮 | 工具 | 最佳水磨 | 水磨成就 | 动作数 | 拒绝 |
|---|---|---|---|---|---|---|---|---|
| baseline | 11 | 20 | 131.50 | 9 | 6.45 | ❌ | 20 | 0 |
| baseline | 23 | 20 | 92.58 | 10 | 12.00 | ❌ | 27 | 0 |
| baseline | 37 | 20 | 121.27 | 5 | 12.00 | ❌ | 27 | 0 |
| no-raids | 11 | 20 | 241.83 | 10 | 16.00 | ❌（线是 >16） | 23 | 0 |
| no-raids | 23 | 20 | 144.91 | 9 | 12.00 | ❌ | 28 | 0 |
| no-raids | 37 | 20 | 196.31 | 5 | 18.00 | ✅ | 27 | 0 |
| no-wildlife | 11 | 20 | 131.50 | 9 | 6.45 | ❌ | 20 | 0 |
| no-wildlife | 23 | 20 | 92.58 | 10 | 12.00 | ❌ | 27 | 0 |
| no-wildlife | 37 | 20 | 121.27 | 5 | 12.00 | ❌ | 27 | 0 |
| no-family | 11 | 20 | 131.50 | 9 | 6.45 | ❌ | 20 | 0 |
| no-family | 23 | 20 | 92.58 | 10 | 12.00 | ❌ | 27 | 0 |
| no-family | 37 | 20 | 121.27 | 5 | 12.00 | ❌ | 27 | 0 |

汇总（均值，Δ vs baseline）：

| 变体 | 通关 | 人口 | 口粮 | 最佳水磨 | 动作数 | Δ口粮 | Δ最佳水磨 |
|---|---|---|---|---|---|---|---|
| baseline | 3/3 | 20 | 115.12 | 10.15 | 24.67 | 0 | 0 |
| no-raids | 3/3 | 20 | 194.35 | 15.33 | 26.00 | **+79.23** | **+5.18** |
| no-wildlife | 3/3 | 20 | 115.12 | 10.15 | 24.67 | 0（逐种子完全相同） | 0 |
| no-family | 3/3 | 20 | 115.12 | 10.15 | 24.67 | 0（逐种子完全相同） | 0 |

## 6. 价值收敛（实测 vs 工程收益）

- **设计结论（真实体验侧）**：在当前支配策略下，**关闭鹿群（`features.wildlife`）与关闭家庭生育（`features.family`）对五年挑战的所有终局指标逐种子完全无影响（Δ=0）**；关闭狼群突袭只显著抬高口粮盈余（+79，约 +69%）并把水磨成就从 0/3 抬到 1/3（37 号种子 18.00 > 16），**三组全部 3/3 照常通关**。这为「机制是否创造决策」提供了可复现的第一份证据：狼群是数值摩擦、鹿群/家庭对最优解是装饰（至少对 `ai-play-review` 策略与这三颗种子如此）。
- **工程收益**：对拍器 1 个脚本 + 1 个 0.3 s 契约测试；整轮 12 局墙钟约 2 分 10 秒（4 并发，单局约 25–40 秒）；`src/` 零改动、GameAPI 契约零改动；选测矩阵只进已有 `api` 组（未新增组/缓存/字段）。

## 7. 未解决风险与下一步

- **统计力弱**：3 颗种子、单一 AI 策略（`ai-play-review`）；Δ=0 只说明该策略不触发这些系统，不代表系统对真实玩家无价值。下一步扩到 5 种子 + 不同开局策略，并报告种子波动带（min–max）而非只看均值。
- **只覆盖 `SCENARIO` 已有开关**：目标门槛、狼群伤害数值、工业链成就进通关条件等「规则数值」还不是开关；按「讨论建议≠实施授权」，这些需先确认契约或做成实验专用注入（不改生产）。
- **对拍器尚未做中途 fork**：本轮是整局重跑；下一步用 `GameSnapshot` 在同一决策点 fork 两个变体，把单次比较成本从 ~40 秒降到秒级。
- **`no-raids` 只测了三颗种子**：37 号种子触到水磨线是边界，不能外推为稳定结论。
- **`wins/challenge/stable` 口径**：worker 输出保留完整 `challenge` 对象（`result.won / result.challenge / stable / bonus / summary`），汇总已按此读取；若未来拆除挑战任务对象字段，需要同步 `summarize`。

## 8. 交接：明天什么都不懂也能复现

```bash
cd /home/user/frosthold
node build.mjs                                          # 生成 frosthold-threejs.html（不入库）
node tests/design-duel.mjs                              # 6/6 契约测试（约 0.3 秒）
node experiments/design-duel.mjs --list                 # 列出变体
node experiments/design-duel.mjs --seeds=11,23,37 \
  --variants=baseline,no-raids,no-wildlife,no-family \
  --out=/tmp/duel.json                                  # 约 2 分 10 秒，打印汇总表
node experiments/design-duel.mjs --variant=baseline --seed=11   # 单 worker，输出一行 __DUEL_RESULT__ JSON
node tools/test-plan.mjs changed --base=main --plan     # 看本次改动选中的测试组（约 161 秒，含浏览器）
node tests/test-plan.mjs                                # 测试计划契约（49/49）
```

查看单条 worker 结果：`node experiments/design-duel.mjs --variant=no-raids --seed=37` 输出 `__DUEL_RESULT__{...}`，含 `final / challenge / metrics / buildings`。
