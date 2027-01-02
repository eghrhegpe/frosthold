# AI 试玩 Frosthold：实测记录与改进建议

这次没有先写方案，而是先让 AI 以普通玩家的身份真实打了一把五年挑战：所有操作都走公开 GameAPI（不注入资源、不改生产规则、不读内部状态），并在真实浏览器里原样重放同一个动作账本、截图核对终局。下面先给出这一局的结果，再列从这一局里量出来的问题，最后是已经落地的独立实验改动和需要产品确认的核心契约改动。

## 1. 这一把怎么打的

- 模式：五年挑战（`?new=1&seed=11&first30=1`），游戏内 1800 秒。
- 决策周期：每 10 秒看一次状态、只在满足条件时下单；判断规则写在 `experiments/ai-play-review.mjs`，不是固定时间表。
- 无头 Node 跑完整一局约 25 秒（约 70 倍实时），最终在浏览器里按动作时点重放，游戏内终局完全一致：

| 项目 | Node GameAPI | 浏览器重放 |
| --- | --- | --- |
| 终局时间 | 1800 秒（第 6 年春） | 1800 秒 |
| 人口 | 20 / 20 | 20 / 20 |
| 口粮 / 木材 / 木柴 | 247.46 / 56 / 13.43 | 247.46 / 56 / 13.43 |
| 工具库存 | 9 | 9 |
| 挑战 | `{won:true, challenge:true}`，`stable:true` | 同左 |
| 页面报错 | — | 0 |

开局和终局的真实游戏画面（`tests/harness.py` 同款无头 Chromium 截图）：

![开局](ai-play/01-start.png)

![终局：五年结算，20 人达成；工具 11/6；水磨 12/16 未达](ai-play/04-end.png)

过程截图：`ai-play/02-mid.png`（第二年秋，8/8 人、30 格田已开）、`ai-play/03-year5.png`（第五年春，20/20 人）。

### 多个种子都试了

同一套 23–30 步的策略（`experiments/ai-play-review.mjs`）在 5 个种子上全部 `20/20` 人、挑战与 20 人成就双达成：

| 种子 | 人口 | 口粮 | 木材 | 木柴 | 工具 | 动作数 / 10 秒 tick 数 | 动作重放一致 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | 20/20 | 247.46 | 56 | 13.43 | 9 | 23 / 202 | 是 |
| 23 | 20/20 | 126.66 | 196 | 16.99 | 10 | 25 / 204 | 是 |
| 37 | 20/20 | 168.74 | 154 | 14.23 | 5 | 30 / 209 | 是 |
| 5 | 20/20 | 57.43 | 136 | 13.37 | 7 | 27 / 206 | 是 |
| 12345 | 20/20 | 267.46 | 118 | 17.11 | 10 | 25 / 204 | 是 |

## 2. 从这一局实测出来的问题

### 2.1 观察带宽：`observe()` 平均 48KB/次，30 分钟一局 9.5MB

- t=0 时 `observe()` 的 JSON 是 9,568 字节，其中 7,571 字节是 `buildings[].fieldCells`：9 栋单格耕地每栋都内嵌整片 9 格坐标。
- 终盘 30 格田、20 人时涨到 73,109 字节；整局 202 次观察合计 9,993,998 字节。按约 4 字符/token 粗算，LLM 每步要吞约 1.2 万–1.8 万 token，打一局 30 分钟要 250 万 token。
- 只读公共 API 派生的压缩视图 `experiments/ai-view.mjs` 在 t=0 是 1,491 字节（6.4×），39 格田时 1,492 对 28,964 字节（19.4×），整局平均 2.9–3.1KB（约 16×），且保留了全部决策字段；4 条契约测试见 `tests/ai-view.mjs`。

结论：不是模型不会玩，是给它的“屏幕”太大且大量重复。核心契约里值得考虑增加 summary 观察档（或默认去掉重复 `fieldCells`，按需展开）。

### 2.2 动作目录：`legalActions` 从 111 涨到 349 条，且漏了关键动作

- t=0 有 111 条动作描述、15.5KB；终盘 345–349 条。大头是每栋耕地/建筑重复列出的管理描述。
- `clearCells`（采石/砍树/清地）可以执行但不在 `legalActions` 目录里，必须另外调用 `clearingSites(tool)` 才知道；`buildArea`（批量扩田）也不在目录；道路铺设完全不在 GameAPI（`src/61-game-api.js` 无 road/pave 入口）。
- 实际后果：只读 `legalActions` 的 AI 永远发现不了“采石→水磨/矿场/铁匠铺”这条产业链。这次能建出水磨、矿场、铁匠铺、面包房，是因为策略显式调用了 `clearingSites('quarry')` 并执行 `clearCells`。
- 压缩后的动作摘要（`compactLegalActions`）从 15.5KB 降到 4.7KB（3.3×），且 build 行的 `allowed/reasons/cost/shortage` 与原始逐项相等（AV4）。

紧凑行动目录的 `builds[].effects` 使用稀疏表示：仅省略数值为 0 的 `jobs`、`beds`、`annualFoodDemandDelta`。可用 `expandBuildEffects(row.effects)` 恢复全部默认值；其他字段（包括未知效果）、实际非零收益与扩地坐标保留。原始 GameAPI 不变。AV4 同时核验 JSON 字符长度和 UTF-8 字节数；这不是模型 token 数或运行时间。

### 2.3 没有状态版本号，按时间缓存 `legalActions` 会被旧目录坑

- `observe().time` 在同一游戏时刻内不会随动作变化。第一版策略按 `time` 缓存动作目录：t=0 先下单民居后，缓存里民居仍显示 `allowed:true`，连续执行 16 次被拒（“可用木材还差 22”）。
- GameAPI 内部有状态指纹缓存，但没有把版本暴露给调用方。现在的策略只能在每次 `execute` 后手动作废旧缓存（改完后 5 个种子均为 0 次拒绝）。
- 建议：在 `observe()` 里加 `revision/stateToken`，或在文档明确“每次 execute 后动作目录视为失效”。

### 2.4 挑战目标和账本不可见：AI 全程看不到自己差多少

- `GameAPI.challenge.current()` 只有 4 个字段：`startYear / years / result / stable`；`challenge.spec` 只给静态规则和三个奖励谓词的键名（`pop20/tools6/water16`）。
- UI 年账和结算页展示的内容 API 里都没有：本局终局页面写着“收 636 原粮、磨出 12 面粉、烤出 0 面包、林食 273、断粮 0 秒、缺柴 0 秒、新工具入库 11/6、水磨 90 秒内送回面粉 12/16（未达）”。AI 在局中看不到 `bestWater=12`，也不知道目标线是 16；这一项差 4 面粉没拿到，属于“不是打不到，是看不见”。
- 界面侧 `src/52-lesson-diagnostics.js` 有很关键的“有粮等人搬：有 3 粮或面粉待取，最久已等 134 秒”诊断（第五年春截图里就出现了），但 `GameAPI.explain()` 只包含 growth/food/firewood/tool/storage/建筑 blocker/短窗口入库预警，不包含这类挑战诊断。
- 结论：AI 能“赢”，但没法解释自己为什么赢/输在哪一项，也无法在局中修正。建议把每年/每季账本与当前奖励进度并入 `observe()` 或新增 `challenge.state()`。

### 2.5 清障队列不可见，会导致重复排队

- `observe()` 没有清障任务（`excavations`/`clearing`）字段；排了采石任务后 `clearingSites('quarry')` 仍会返回同一批岩石点。
- 第一版试玩因此在 t=0 连点两次，排队采 15 块岩石（实际只需 8 块），浪费劳力；本版只能用脚本内本地计数 `quarryQueued` 抵消，跨进程/存档后本地计数会丢。
- 建议：`observe()` 增加在途清障任务（工具、格子、进度、人数），或 `clearingSites` 返回 `queued/available`。

### 2.6 现有搜索器与真实目标脱节

实跑 `node experiments/beam-search.mjs --width 2 --depth 3 --interval 60 --seed 11`：

- 10.5 秒展开 35 次，选出 `[build house, build gather, build gather]`，终局停在 180 秒：8 人、粮 42.45、木 11。
- 它的候选动作只有 `type:'build'` 且每种建筑只取 1 个点位，不含 `clearCells/buildArea/管理动作`；评分是 180 秒后的库存加权（人口×20 等），没有第五年稳定、断粮/断柴、工具、水磨这类目标或约束，也不建模建造成本的预留。
- 也就是说，给 Beam/MCTS 更多预算只会更精确地优化一个和挑战目标不一致的短期分数。第一步应该是把目标函数和候选动作对齐，而不是加搜索量。

### 2.7 强支配策略：删掉整条工业链照样 20 人通关

把策略削到只剩“初始护林小屋 + 采集小屋 + 劈柴场 + 5 栋民居 + 30 格田”（不建水磨/矿场/铁匠铺/面包房/粮仓/第二护林），其它节奏不变：

| 种子 | 人口 | 口粮 | 木材 | 工具 | 挑战 |
| --- | --- | --- | --- | --- | --- |
| 11 | 20/20 | 249.39 | 184 | 0 | `won:true, challenge:true, stable:true` |
| 23 | 20/20 | 124.81 | 262 | 0 | 同上 |
| 37 | 20/20 | 244.75 | 228 | 0 | 同上 |

再删掉采集小屋（只留 30 田 + 木柴 + 5 民居，seed 11）就失败：19/20 人、`won:false, stable:false`。也就是说本挑战的必要最优集合只有 5 项；水磨、工具、面包房对通关没有影响，这一局里建的面包房到结算时“烤出 0 面包”，水磨奖励还差 4 面粉。

与此同时整局 202 个 10 秒 tick 里只有 23 次真实动作（5 个种子合计约 86–89% 的 tick 在等待），狼群每年抢 12 粮相对于 636 原粮收成影响很小。**所以当前“让 AI 玩得更好”的瓶颈不是算力或搜索，而是目标与压力不足**：AI 的最优解就是背 5 步口诀，五个种子轨迹近乎同构。

## 3. 让 AI 更会“玩”（玩家侧）的优先级

按“实测收益 / 改动成本”排序：

1. **观察分层**：`observe({detail:'summary'|'full'})` 或默认去掉重复 `fieldCells`，保留区域摘要；`ai-view.mjs` 已给出可直接复用的字段形状（压缩 6–19×）。
2. **目标与账本可见**：把 `lesson.annual/season` 的 `minPop/dry/cold/raw/water/forest/bread/tools/bestWater` 与 `bonusPredicates` 当前值通过 `challenge.state()` 暴露；把界面诊断（如“有粮等人搬”）并入 `explain()`。
3. **动作目录完整**：`legalActions` 纳入 `clearCells`（含 tool、可用点位数、在途数）与 `buildArea` 摘要；道路 API 要么补齐要么在目录里显式标注“不可用/未开放”。同时提供 `revision` 防止缓存过期。
4. **在途/队列可见**：清障任务、仓外待运、年账里的“仓外待运 3”这类信息应出现在 `observe()`，而不是只画在 UI 上。
5. **预测与事件推进**：`foodOutlook.horizon` 只有 360 秒；可提供 `advanceUntil(interesting)` 或 `nextEvent()` 返回下一次风险/完工/年结，减少约 86–89% 的空转 tick。
6. **低成本反事实**：`src/62-game-snapshot.js` 已有快照/恢复（现有搜索验证 restore 可用），但不在 GameAPI/CLI 暴露；如果 AI 能在同一局面 `fork → 试行动作 → 对比目标分`，策略搜索和调试都会容易很多。
7. **目标分/复盘**：每局结束返回结构化成绩（挑战结果 + 三项奖励 + 各项数值 + 关键事件时间线），AI 才能做迭代学习，而不是只看 `won/challenge`。

## 4. 让 AI 更会“玩这个游戏”（设计/共同玩）的优先级

1. **让工业链进入通关/评分条件**：现在 20 人通关不需要任何工具/水磨/面包房。可把三项可选成就纳入星级或通关门槛，让“先粮还是先工具”成为真实取舍。
2. **增加必须应对的压力与差异**：狼群抢 12 粮影响太小；可加霜冻/疫病/价格波动/工人偏好等，让不同种子改变最优路线，而不是同一套 5 步口诀通吃。
3. **把游戏做成可实验系统**：公开情景参数与种子列表；提供固定接口让 AI 批量跑“策略 × 种子”的对照并输出报告（本仓库已有 `experiments/` 传统）。本报告的 `ai-play-review.mjs --verify` 已能做“同种子动作账本重放一致”的底验。
4. **让 AI 能设计玩法迭代**：用快照分支做“对拍实验”（改一个参数/加一个目标，跑 5 个种子对比决策密度、等待占比、失败指令数、成就完成率），用数据而不是主观判断决定是否改。
5. **保留公平边界**：AI 只使用公开合法动作；本实验没有注入资源、没有跳阶段、没有改规则。真机重放时唯一的 UI 摩擦是每年结算弹层（`button[data-yb-close]`“继续经营”）会挡住画面，需要点击关闭（或由 API 驱动跳过）。

## 5. 本次改动清单

- `experiments/ai-view.mjs`（新）：`compactView(api)`、`compactLegalActions(api)`、`viewStats(api)`，只读公开 GameAPI；CLI `--stats` / `--check`。
- `experiments/ai-play-review.mjs`（新）：五年挑战 AI 试玩脚本（使用压缩视图做决策），记录观察体积、动作目录规模、耗时、年度轨迹；`--seeds=...`、`--verify`（全新世界按动作时点重放并核对终局）、`--out=...`。
- `tests/ai-view.mjs`（新）：4 条契约测试（字段保真/去重、扩田后压缩比、施工状态反映、动作目录等价）。
- `tools/test-matrix.json`：新增 `ai-view|ai-play-review|tests/ai-view` 规则映射到 `api` 组，并把 `tests/ai-view.mjs` 加入 `api` 组命令。
- `docs/ai-play-analysis.md` 与 `docs/ai-play/*.png`（本文与 4 张试玩截图）。
- 未改 `src/`：上述核心契约改动（observe 分层、challenge state、legalActions 补全、revision 等）都涉及 AI 公共契约，按“讨论中的建议不等于实施授权”先留作待确认项，本分支只做独立实验与测试。

### 复现方式（假设明天什么都不懂）

```bash
cd /home/user/frosthold
git fetch origin
# 本分支：exp/ai-play-analysis
node build.mjs                                  # 生成 frosthold-threejs.html
node tests/ai-view.mjs                          # 4/4 passed
node experiments/ai-view.mjs --check            # 打印压缩比并自检
node experiments/ai-play-review.mjs --seeds=11,23,37   # 每种子约 25–30 秒
node experiments/ai-play-review.mjs --seed=11 --verify # 再跑一次同账本重放核对（约 1 分钟）
node tests/game-api.mjs                         # 23 passed（本次跑过，约 43 秒）
node tests/test-plan.mjs                        # TEST PLAN CONTRACTS 35/35 passed
```

浏览器截图重放脚本在会话目录 `frosthold-play/browser_play.py`（依赖 `tests/harness.py` 的 serve/launch），它把 seed=11 的动作账本在 1440×900 的页面里原样执行，遇到年结弹层点 `button[data-yb-close]` 关闭，然后截 `01-start/02-mid/03-year5/04-end.png`；页面报错 0 条，终局与 Node 完全一致。

## 6. 测试结果（本次提交前实跑）

- `node tests/ai-view.mjs`：`AI VIEW TESTS 4/4 passed`
- `node experiments/ai-view.mjs --check`：`AI-VIEW CHECK OK`
- `node experiments/ai-play-review.mjs --seed=11 --verify`：seed=11，23 个动作重放，`verify.ok=true`（pop=20，food=247.46，挑战结果一致）
- `node tests/game-api.mjs`：`GAME-API: 23 passed`
- `node tests/test-plan.mjs`：`TEST PLAN CONTRACTS 35/35 passed`
- 5 种子人工重放核对：`verify-replay.mjs` 全部 `same final true`

## 7. 需要重点审查的位置与风险

- **`ai-view.mjs` 有意丢弃了 `fieldCells` 与单格耕地明细**：对“每格种什么/每块地状态”这类需要，要回退到完整 `observe()` 或扩展 `compactView`，不能把压缩视图当作完整替代。
- **`ai-play-review.mjs` 里的策略是手写启发式，不是通用 AI**：它用来证明“游戏可被当前 API 打通”和暴露 API 摩擦，不代表 AI 玩法上限；阈值（40 粮、25 木等）只是这一局的经验参数。
- **`tools/test-matrix.json` 把 `tests/ai-view.mjs` 加进了 `api` 组**：api 组运行时间约增加 1 秒；若未来想把试验性测试与核心 api 组分离，可再拆独立组。
- **未解决核心契约问题（待确认后才进生产链）**：observe 体积与 summary 档、challenge 账本/奖励可见、legalActions 缺 `clearCells/buildArea`、无 revision、清障队列不可见、`explain()` 缺年账诊断、道路不在 GameAPI、GameSnapshot 未暴露 CLI/API。以上仅记录实测证据与建议，没有改 `src/`。
- **浏览器截图复现依赖年结弹层关闭**：直接 `GameAPI.advance` 跨年时，页面仍会保留“第 N 年回顾”弹层，需要点击 `button[data-yb-close]`；这本身就是 AI 通过 UI 玩时会遇到的摩擦，后续可考虑教学/年结弹层在无头或 API 推进时自动标记已读。
- **数值环境**：耗时为本机无头 Node/Chromium 结果（4 核），不同机器会有浮动；截图 1440×900。
