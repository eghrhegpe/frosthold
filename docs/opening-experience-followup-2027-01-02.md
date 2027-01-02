# 前 30 分钟经营体验校准：三阶段落地与后续研究（2027-01-02）

> 基线 `29ebbdf83c5a4f0453f14743f50802d9f7ea3bb9`（含第一阶段修复 `009698e`）。所有数字可由文末命令重生成。
> 本文覆盖用户拍板的三件事：①修复免费采集营地推荐并统一建议（已合入主线）；②挑战初始条件与目标重新校准（先纠正口径、诊断瓶颈，**不改正式规则与数值**）；③狼群固定偷取 12 粮独立研究（**只研究，不改正式规则**）。

## 0. 结论速览

| 项 | 状态 | 关键结果 |
| --- | --- | --- |
| 第一阶段：共享瓶颈建议 + 免费采集营地可推荐 + 春播窗口/关窗换挡 | **已合入 main**（`009698e` → 合并 `29ebbdf`） | 5 种子 × 360s × 2 路径 10/10 通过；`zero-start` 17/17、`s33+s34` 23/23、`core` 524/524 |
| 正式初始资源核对 | **已核实，知识文档有误已修正** | 新世界默认 `frontierVersion=1` → **严格零库存**（自由经营、挑战、实验 `bootGame` 三处一致）；只有历史夹具 `frontierVersion=0` 是 7 木/86 粮/12 柴 + 11 栋起点建筑；`CHALLENGE_SPEC.initial` 的 28 木/86 粮/12 柴是**无引用死字段**；`docs/research-current.md` 第 22 行旧说法「正式新局 28 木/86 粮/12 柴」与源码不符，已在本文同步修正 |
| 第二阶段：8 人天花板诊断 | **已定位，不是硬上限** | P1 策略自设约束（民居要求 `food≥36 && outlookSafe`、耕地上限 6）+ 真实约束（春播播种能力、安家持粮门槛 ≈74–82 粮）。放宽策略后 E4 单种子到 9 人（`E4_follow` seed88）；仍无 14 人证据 |
| 第三阶段：狼群研究 | **只研究，未改规则** | 现行不是「无条件偷 12」而是「最多 12，不足清空」；回放中 5 人村年损占口粮 56.8%、14 人村 20.3%；主要伤害是「破门清空库存→断粮窗口」而非数值本身；已有破门前约 25 秒可见预警；建议后续优先研究早期可操作防御，再考虑有限缩放 |

---

## 1. 第一阶段（已合入）：让建议说清「现在该做什么」

### 问题
- `buildSeqAffordable(type)` 用 `wood > 0` 门槛判断可负担，导致**免费采集营地（`cost={0}`）永远不可推荐**；零库存开局 HUD、GameAPI、诊断建议三处不一致，且不能按真实需求重复推荐同类建筑（如第二块耕地、第二座民居）。
- 春播窗口（春季 90 秒）只在少数分支提示，窗口关闭后建议不换挡，新玩家容易错过整年收成。

### 解决
- `src/33-build-advice.js`：`buildSeqAffordable` 改为 `!buildingShortage(cost)`；建议选项统一由瓶颈规则推导（免费营地 → 缺柴 → 春播窗 → 床位 → 起步链 → 春播补耕地 → 其余未建 → 其余卡点）；新增 `buildSpringInfo()` 统计 `sowable/readyPlots/pendingPlots` 并生成倒计时 hint（含豆类 72 秒成熟提醒、无耕地提醒、施工中提醒）；建议对象带 `shortage/prerequisite/hint/springLeft/action`；`buildingShortage` 文案给出前置行动；民居改为「床位满 && 议事厅完成 && 无在建民居」即推荐，可重复推荐；`spring-plot-more` 仅在 `!outlookSafe && readyPlots>=1 && sowable===0 && pendingPlots===0` 时提示。
- `src/52-lesson-diagnostics.js`：`lessonAdvice()` 顶部共享 `buildSeqAdvice()`；免费营地与春播倒计时作为最高优先级；删去旧的只在 `spring-plot` 才提示的分支。
- `src/61-game-api.js`：`gameApiAdvice()` 透传 `id/building/action/shortage/prerequisite/hint`；`api.tutorial.advice()` 直接返回它，与 `observe().diagnostics.advice` 深等。
- 测试：`tests/ui-copy-contract.mjs`、`tests/zero-start.mjs`（+4 条开局建议契约）、`tests/scenarios/s33_build_sequence.py`、`s34_stage_warn.py`（两份基线原本就因旧文案失败，已改为共享瓶颈语义）。

### 结果
- `experiments/opening-advice-check.mjs`：5 种子（11/23/37/88/5）× 360s × 两条路径（`follow` / `window-close`）**10/10 通过**，输出 `experiments/fixtures/opening-advice-check-2027-01-02.json`。
- 回归：`core.mjs --parallel-core` 524/524、`zero-start.mjs` 17/17、`python3 tests/audit.py frosthold-threejs.html s33 s34` 23/23。其余基线失败项（`ai-view`、`production-target-projection`、部分旧浏览器场景）与本次改动无关，基线与本分支失败一致。

### 重点审查位置
- `src/33-build-advice.js` 中 `spring-plot-more` 的条件与 `buildSpringInfo()` 的口径（`sowable` 只统计当季可播的已完成耕地）。
- `docs/research-current.md` 第 22、98 行的正式开局描述改动（28 木→实际零库存；legacy 为 7 木）。

---

## 2. 上一轮报告口径纠正

用 `experiments/opening-followup-2027-01-02.mjs --phase=audit` 从旧夹具直接复核（输出 `fixtures/opening-followup-2027-01-02/audit.json`），并已同步改回 `docs/opening-experience-calibration-2027-01-02.md`：

| 项 | 旧报告 | 复核结果 |
| --- | --- | --- |
| E4 首座民居 | 首年 249–444s 全部完成 | 实际 248.5–444s；其中 **3/5**（416.5/441/444s）已跨入第 2 年（第 1 年 = 0–360s） |
| C 首座民居 | 610–1434s 区段含 D | C 实为 **610–1386s**；D 为 961.5–1434s |
| E4 5 年终局人口 | 声称 pop≥8 为 5/5 | 实际 `[7,8,8,8,8]` 均值 **7.8**，≥8 为 **4/5**（唯一 5/5 的是 `tools≥6`） |
| 挑战 `tools6` | 8/15（B 1/5） | 实为 **10/15**（B 2/5、C 3/5、E4 5/5） |
| 挑战 `water16` | 15/15（笔误） | **0/15**（无人建水磨） |
| E4 断粮时长 | full 119s；挑战最多 2s，混为同口径 | full 整局逐 0.5s 累计最长 **118.5s**；挑战 `history.dry` 是**年结分年值**（seed5 y3=92.45/y4=25.45、seed37 y3=42.2/y4=44.8、seed88 y3=65.25/y4=39.85、seed11 y4=2.05、seed23 0），两者不能互换 |
| 正式初始资源 | 摘要说正式开局 28 木/86 粮/12 柴 | 见下节：**正式新世界是零库存**；28/86/12 只在无引用的 `CHALLENGE_SPEC.initial` |

---

## 3. 正式开局资源核对（三处入口）

| 入口 | 实际初始资源 | 依据 |
| --- | --- | --- |
| 自由经营新局 `?new=1`（默认 `frontierVersion=1`） | 木 0、粮 0、柴 0（严格零库存） | `src/10-defs-buildings.js:213`：`strictFrontierEnabled()` 为真时 wood/food/firewood 全 0；`src/00-scenario.js:210` 默认 `frontierVersion=1` |
| 挑战模式 `first30=1` | 同上，严格零库存；`lesson.initial` 不写回资源 | 挑战仅附加目标层，不调用 `CHALLENGE_SPEC.initial` |
| 实验 `bootGame(seed,{challenge:true})` / `bootGame(seed)` | 同上，严格零库存 | 同一初始化路径；`experiments/opening-followup…audit` 已读回 |
| 历史夹具 `bootGame(seed,{historicalFrontierFixture:true})`（`frontierVersion=0`） | **7 木、86 粮、12 柴** + 11 栋起步建筑（hall + 9 plot + lumber） | `10-defs-buildings.js:213` 非严格分支；`tests/` 专用，不是正式开局 |
| `CHALLENGE_SPEC.initial` | `{wood:28, food:86, firewood:12}` — **无任何引用** | `grep -rn "CHALLENGE_SPEC.initial\|spec.initial" src/` 无消费点 |

结论：零库存开局研究（`4fd5c2a` / `ce96482`）**就是当前正式新世界的开局**，不是脱离生产的反事实；`docs/research-current.md` 原先写的「正式新局 28 木/86 粮/12 柴」是过时错误（疑似把死字段当成规则），本提交一并修正为「默认零库存；legacy/历史夹具 7 木 86 粮 12 柴；`CHALLENGE_SPEC.initial` 无引用」。

---

## 4. 第二阶段：8 人天花板是策略上限，不是游戏上限

### 4.1 卡在哪里（`--phase=stalls`，输出 `stalls.json`）

对旧 `full-1800s` 每 30s 采样：E4 五种子空床时长 **1121–1357s**（占 62–75% 时间），`growthBlock=food` 累计 1062–1327s，远大于 `housing`（442–678s）。B/C/E3 类似。

- 3 个种子期末 `growthBlock=food` 且 `lastWait` 为「当前没有瓶颈行动」；2 个种子 `growthBlock=housing` 但 P1 要求 `outlookSafe` 才建民居，同样停在「当前没有瓶颈行动」。
- 即：**不是没床，也不是没配方能建，而是 P1 脚本玩家自己设了停手条件**。

### 4.2 P1 规则里哪些是策略自设上限

对照 `experiments/opening-followup-2027-01-02.mjs` 内嵌的合法策略动作：

| 约束 | 类型 | 说明 |
| --- | --- | --- |
| 民居仅当 `food≥36 && outlookSafe` 才建 | 策略自设 | 真实门槛只有 `growthBlock==='housing'` 与健康约束 |
| 耕地目标上限 6 块；且 `outlookUnsafe` 时每春只 +1，要求 `sown>=plots.length && springT<=60` | 策略自设 + 真实操作约束 | 上限 6 是策略写的；春季 60 秒前播完则是真实时间约束 |
| 第二采集营地要 `pop≥9` 或鸡生蛋之后 | 策略自设 | 真实规则无此人口门槛 |

### 4.3 放宽策略后的对照（`--phase=sim --until=1800`，输出 `sim.json`，每臂 5 种子）

三臂共用 P1 原始早期节奏，仅放宽上述自设约束（`plotsCap 6→10`；`gb==='housing' && health>=50` 即建民居；第二营地 `pop≥9` 或「gb=food 且耕地见顶」，`g2` 臂进一步放宽到 `pop≥6`）：

| 臂 | 期末人口（按种子 11/23/37/88/5） | 均值 | 工具 | 耕地 | 采集营地 | 断粮秒数 | 最低健康 | 末段等待原因 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E4_follow | 8,8,7,**9**,7 | 7.8 | 10–13（均 11.2） | 3–5 | 1,1,1,2,1 | 0,0,69.5,0,55 | 40.3–55 | 全部 `food`，无瓶颈行动 |
| E4_follow_g2 | 7,8,7,8,6 | 7.2 | 12–14（均 13.0） | 3–4 | 全 2 | 18.5,0,0,0,71.5 | 40.8–55 | — |
| B_follow | 7,8,6,8,7 | 7.2 | 8–10（均 9.2） | 2–4 | 全 1 | 66,22.5,115.5,87.5,69.5 | 1.2–40 | — |
| （对照）P1 原始 E4 | 7,8,8,8,8 | 7.8 | 11–13 | — | 1–2 | 最长 118.5 | — | — |
| （对照）P1 原始 B | 8,8,8,7,8 | 7.8 | 2–5（均 3.6） | — | — | 最长 49.5 | — | — |

读法：
- **9 人可达**（`E4_follow` seed88：2 采集营地 + 5 耕地 + 13 工具），说明生产代码没有 8 人硬上限，也说明「8 人是合理挑战目标」不成立。
- 放宽策略并没有换来人口持续增长：所有运行仍停在 6–9 人，空床 1225–1577s。剩余约束是真实的：① `growthBlock=food` 的安家持粮门槛（seed11 文案直接给出「需约 82 食物（含安家费用）」）；② 春播窗口内 5–8 个劳动力播不完更多耕地（等待项中大量「等待在建 plot」）；③ 粮食年产出/劳动力不足。`g2` 臂把资源堆到更多营地与工具（工具均值 13.0），人口反而更低，是「重投资未转化为口粮」的信号。
- 三臂都没有建水磨/面包房（P1 与 follow 策略都不尝试），所以**不能据此判断 14 人不可达**，也不能判断水磨/面包房无效；只能说「当前这类脚本玩家的上限约 7–9 人」。
- 「当前没有瓶颈行动」仍是末期高频状态：P1-follow 看到 `gb=food` 且耕地已到自设上限、无在建食物建筑时就不会行动。真实玩家可以继续加田/采集/水磨，这是后续更强策略要覆盖的空白。

### 4.4 挑战目标重校准提案（不改规则，等拍板）

不建议直接把 `settle` 从 14 改成 8（E4/B/C 在 1800s 对 ≥8 的区分度很低：B 4/5、C 5/5、E4 4/5），也不建议把水磨写进必经目标。建议按能力分三层，数值等更强策略跑出可行曲线后再定：

| 层次 | 目标方向 | 现有可测字段 |
| --- | --- | --- |
| 生存 | 无人口流失、完成越冬（不饿死／不冻死） | `lesson.history` 的 `minPop/lost/dry/cold` |
| 发展 | 人口增长、粮食供给可持续（不再出现整局累计断粮） | `end.pop`、`history.dry`、年度需求 vs 储备 |
| 进阶 | 工具实际使用覆盖与可持续供给、工业产出、稳定储备 | 现仅有 `tools` 库存；「使用覆盖率」需先扩 GameAPI 只读快照，属后续研究 |

`CHALLENGE_SPEC.initial` 若要保留，应改为实际被 `bootGame` 消费的单一来源，或直接删除并在规格里写明「初始资源由世界初始化决定」；这属于规则修改，需要另立实验与确认。

---

## 5. 第三阶段：狼群固定 12 粮独立研究（未改规则）

输出：`experiments/fixtures/wolf-raid-study-2027-01-02.json`（脚本 `experiments/wolf-raid-study-2027-01-02.mjs`）。

### 5.1 源码事实

| 事实 | 位置／数值 |
| --- | --- |
| 首次袭击计时、间隔 | `raidTimer=150`（`src/10-defs-buildings.js:163`）；`src/50-world-step.js:141-142` 每 **190s** 生成一次 |
| 破门时间 | 狼从西侧 `x=-(HALF_W-1)` 生成，速度 0.35/s，走到议事厅 `d<1.2`：首次破门 **t≈175.14s**（出生后 25.14s） |
| 掠夺 | `p2.food.consume(12,'raid')`（`src/13-p2-food-types.js:125`）只扣 `min(12, 现有食物)` → **已有可掠夺库存上限**，库存不足时清零，不是无条件-12 |
| 预警 | 已有：生成时 `message('警告：狼群自西侧逼近聚落！')` + `src/35-hud.js:231` 距离/受创百分比警报（破门前约 25.1s 出现） |
| 防御 | 早期唯一手段是哨塔（9 木 + 5 石）；狼在哨塔 9 格射程内停留 5.33s 即被击杀。首杀 t≈158.19s，**早于首次破门 175.14s** → 有塔即零破门 |

### 5.2 相对经济负担（解析模型：年需求 8×人口，首年 1 次破门、稳定期 1.89 次/年）

| 人口 | 年需求 | 现行固定 12：年损 | 占需求 | 有限缩放候选 `clamp(round(1.2×pop),6,24)`：年损 | 占需求 | 纯比例 `2.4×pop`：占需求 |
| --- | --- | --- | --- | --- | --- | --- |
| 5 | 40 | 22.74 | **56.8%** | 11.37 | 28.4% | 56.8% |
| 8 | 64 | 22.74 | 35.5% | 18.95 | 29.6% | 56.3% |
| 14 | 112 | 22.74 | 20.3% | 32.21 | 28.8% | 57.5% |
| 20 | 160 | 22.74 | 14.2% | 45.47 | 28.4% | 56.8% |
| 32 | 256 | 22.74 | 8.9% | 45.47 | 17.8% | 57.0% |
| 50 | 400 | 22.74 | 5.7% | 45.47 | 11.4% | 56.8% |

- 纯比例缩放会让负担占比恒定在 ~57%（与 5 人现状一样重），扩张带来的防御成长感被抵消，**不推荐**。
- 有限缩放把 5 人村的负担从 56.8% 降到 28.4%，并保留大村随人口增长防御收益递增的曲线（32 人以上被上限制约，占比下降）。

### 5.3 事件回放（不重跑模拟，仅对旧夹具同一批破门事件换算扣粮；结果文件 `events`）

| 夹具臂 | 破门次数 | 现行固定 12：总扣粮 / 扣后粮=0 次数 | 有限缩放：总扣粮 / 归零次数 |
| --- | --- | --- | --- |
| full B | 10 | 83.9 / **7** | 54.4 / 4 |
| full C | 10 | 118.8 / 1 | 60 / 0 |
| full D_beans | 10 | 119.8 / 2 | 60 / 0 |
| full E3 | 10 | 120 / 0 | 60 / 0 |
| full E4 | 7 | 84 / 0 | 42 / 0 |
| screen A（零库存） | 5 | 0 / 5（每次库存为 0，实际扣 0） | 0 / 5 |
| screen B | 5 | 58.9 / 2 | 30 / 0 |
| screen B_delay60 / 90 / 150 | 5 | 48.2 / **5**；35.8 / **5**；7.7 / **5** | 分别 30/0、30/0、7.7/5 |
| screen C | 5 | 58.8 / 1 | 30 / 0 |
| screen D_barley / D_beans | 5 | 58.7 / 3；59.8 / 2 | 30 / 0 |
| screen E1–E4 | 5 | 60 / 0 | 30 / 0 |

关键观察：
- 所有记录到的破门都发生在 **t<400s、人口 5**（之后哨塔拦截）；所以「年损 22.74」只代表无塔且不补塔的稳定态。
- 现行规则下真正的痛点不是 12 这个数字，而是**小村库存常低于 12 → 一破门就清零**：B 臂 10 次破门有 7 次直接归零；把开局延后 60/90/150 秒的 B_delay 臂 5/5 次归零（越晚建粮越浅）。零库存 A 臂反而是扣 0，但本来就已断粮。
- 有限缩放能把归零次数明显压低（B 7→4、delay 5→0），但**回放只换算扣粮，不重算断粮→健康→人口的下游**；是否会带来真实恢复改善，需要下一轮真实模拟实验。
- 已有可见预警（约 25 秒）和唯一防御哨塔；早期真正缺的是**可负担、可操作的防御选择**（哨塔 9 木 5 石对开局偏贵），而不是再加更多提示。

### 5.4 研究结论（未改规则）

1. 保持固定 12 作为正式规则暂不动（用户已定「只研究，不修改」）。
2. 下一轮若要实验，优先做「完整再模拟」的三臂对照：现行固定 12 / 有限缩放 / 有限缩放 + 更便宜或分阶段的早期防御；观察指标是断粮窗口、最低健康、人口流失、首次哨塔时间，而不是只看扣粮。
3. 纯人口比例缩放不建议；若做缩放，用上界有限的曲线并保留预警。

---

## 6. 复现命令

```bash
cd /home/user/frosthold/_worktrees/opening-fix   # 或任意检出 29ebbdf 的 main 工作树
node build.mjs

# 第一阶段验证（已合入）
node tests/zero-start.mjs
node experiments/opening-advice-check.mjs --out=experiments/fixtures/opening-advice-check-2027-01-02.json
python3 tests/audit.py frosthold-threejs.html s33 s34   # 需跨 worktree 浏览器锁

# 第二阶段
node experiments/opening-followup-2027-01-02.mjs --phase=audit  --out=experiments/fixtures/opening-followup-2027-01-02/audit.json
node experiments/opening-followup-2027-01-02.mjs --phase=stalls --out=experiments/fixtures/opening-followup-2027-01-02/stalls.json
node experiments/opening-followup-2027-01-02.mjs --phase=sim    --arms=E4_follow,E4_follow_g2,B_follow --until=1800 \
  --out=experiments/fixtures/opening-followup-2027-01-02/sim.json   # 约 15s/trial × 15

# 第三阶段
node experiments/wolf-raid-study-2027-01-02.mjs --out=experiments/fixtures/wolf-raid-study-2027-01-02.json

# 知识索引校验
node tools/research-index-check.mjs
```

## 7. 未解决风险与待拍板

- 挑战目标与新初始资源方案尚未拍板：本轮只给三层次方向与证据，不锁人口 8/14、不强制水磨、不改 `bootGame` 初始资源。
- `sim` 的策略仍是脚本化玩家（P1-follow），不是强 AI；「7–9 人」是其上限而非游戏上限，14 人可达性需要更强的合法策略（加田、采集、水磨/面包房）单独验证。
- 狼群有限缩放只做了事件回放换算，没有重跑下游（断粮/健康/人口/防御建设），不能当作已验证修复。
- `CHALLENGE_SPEC.initial` 与新世界初始化存在双重来源，属于潜在规则漂移风险；是否删除或接线需另立改动。
- 浏览器既有失败（s24/s26/s13/s18/s30 等）与本次无关，未处理。
