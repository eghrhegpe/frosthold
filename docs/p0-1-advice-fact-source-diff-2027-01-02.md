# P0-1 统一建议事实源 — Diff 报告（2027-01-02）

- **分支**：`p0-1-advice-fact-source`（基于 `4ceb3f4`，独立于 main 提交，等确认后合并）
- **任务书**：标题 / 行动 / 前置 / 危险度 / 可行性一律派生自同一个决策对象（`buildSeqAdvice()` 的产出）；不动狼群、人口准入、经济参数。
- **范围**：纯建议链改动 —— `33 → 52 → 61`；规则、经济、模拟逻辑零改动。

## 一、改动清单

### `src/33-build-advice.js`（决策对象补全）
- `buildSpringInfo()` 新增 `missed` 字段：无耕地且剩余不足 `BUILD_ADVICE_SPRING_LEAD`（40s，施工+播种最低预算）时置真，hint 明确宣告「今年春播窗口已错过（剩 X 秒，不足 40 秒施工+播种）：明年春季再建耕地播种。」——不再暗示还能抢种。
- `buildSeqAdvice()` 每条建议补 4 个统一字段：
  - `goal`（`BUILD_ADVICE_GOALS` 映射：first_food / spring_sowing / food_security / housing / defense / fuel / wood / expansion / wait）
  - `deadline`（春播/口粮类目标给出剩余秒数，否则 null）
  - `feasible`（phase==='build'）
  - `blockedReason`（prepare→`resources_shortage`；wait→`construction_in_progress`/`sowing_in_progress`/`delivery_pending`；build→null）

### `src/52-lesson-diagnostics.js`（标题跟随真实瓶颈）
- 「春播窗口」标题只在 `goal==='spring_sowing'`（建耕地/等待播种本身就是瓶颈）时出现；其余瓶颈用自己的行动标题（`建X`/`筹备：X`），春播倒计时降级为附注。**同一决策对象，不再张冠李戴。**
- 新增「今年春播已错过」分支：标题宣告错过，note 给出真实可执行的下一项建议，等级 warn。不存在过期标题、不存在无法执行的文案。
- 删除非执行文本：「暂停下一次入住」「少接人」「减少入住」→ 改为「先抢运即食口粮」「先留林地采食，下一次春播再补田」。
- 修复标点：「播种。。」双句号。

### `src/61-game-api.js`（透出统一字段）
- `gameApiAdvice()` 透传 `goal / deadline / feasible / blockedReason`，与 `title / action / phase` 同源。消费方（68 课程 UI、35 HUD、审计 agent）可全部改读这四个字段，不再自己判断局势。

### `tests/zero-start.mjs`
- 原「pending-plot 时断言 title==='春播窗口' 且 id!=='spring-plot'」是在钉死 bug 行为（标题说春播、行动是劈柴场）。改为断言：标题含「劈柴场」、note 保留春播倒计时、`goal==='fuel'`、`blockedReason===null`。20/20 通过。

### `experiments/fixtures/new-player-survival-loop.json`（证据更新）
- 在 4ceb3f4 + 本分支工作区重新生成 21-run witness（`source.head=4ceb3f4`，`srcDirty: true` 记录生成时改动未提交）。变化全部集中在 advice 的 title/note/level 文本与经济不变的 danger/warn 分布，见下表。

## 二、回归对比（21-run 证据）

| 项 | 修复前（main@8bd3700 witness） | 修复后（本分支 witness） | 结论 |
|---|---|---|---|
| 21 个 run 的经济里程碑（开耕/首收/首饭/入冬存活/结束秒数） | 基线 | 逐一相同 | **经济不变 ✅** |
| 袭击 / 事件 / 死亡 / mins / 快照 | 基线 | 相同 | **模拟不变 ✅** |
| card-1s / optimal-opening 里程碑 | 基线 | 相同 | ✅ |
| note-wait-meal 路由 danger↔warn 分布 | 基线 | 仅 warn/danger 比例重排 | 任务书预期内 ✅ |
| `springTitleNonPlot`（瓶颈非春播却挂春播标题） | 每个春播前 run 多条 | 全部归零 | **根因消除 ✅** |
| `reduceOccupancy` 类不可执行建议 | 210s 内多次 | 0 | ✅ |
| 错过窗口宣告 | 无（继续给抢种文案） | 「今年春播已错过」+ 真实下一动作 | ✅ |

快速测试套件（test-plan）：EXIT=0，23 组全过。

## 三、已知既有问题（非本分支引入，已在改动前用 `git stash` 基线证实）

1. `tests/arena.mjs` 单跑偶发 F3 世界 `raw.frontierLayout.selectedCamp` 为 null 崩溃——上游既有、间歇性；全量 quick 中该组通过。
2. `experiments/opening-advice-check.mjs` 6/10 通过——上游漂移（main 上就如此），非本分支回归。

## 四、复现与合并

```bash
# 本分支验证（已完成，勿重复全量）：
node tests/test-plan.mjs          # EXIT=0, 23 组
node experiments/new-player-survival-loop.mjs --check-evidence   # witness schema 校验

# 合并后建议（不阻塞）：
node experiments/new-player-survival-loop.mjs   # 在干净 HEAD 上重生成 witness（消除 srcDirty:true 记录）
```

- 合并确认后由发起方 merge；本分支不自动合入 main。
- `_analysis/p0-1-play-2027-01-02/` 截图来自另一并行会话，未纳入本分支提交。
