# 教程、五年挑战、自动经营策略与回归测试解耦

## 问题

旧实现把四件事绑在同一份固定日程上：

- `src/51-lesson-plans.js` 的 `lessonPlans` 用 `at` 秒数写死教学步骤，`lessonOrder()` 既当教学下单入口，又被 `experiments/first-30.mjs` 当作五年挑战自动经营脚本。
- 挑战结算、诊断 `lessonAdvice()` 直接读写 `lesson.skipped/lateWater/stallSince`，挑战成绩与教学步骤互相污染。
- 改一条教学步骤（例如 water）会改变三地图五年挑战模拟，迫使重录 `tests/challenge_golden.json`。
- 旧脚本绕过 GameAPI：`lessonOrder()` 直接调用 `placeBuilding()`，而正式 `GameAPI.build` 会校验建造阶段锁；所以旧基线在“没建水磨/粮仓”时仍能建矿场、铁匠铺。

## 解决方法

1. **教程变成条件驱动的提示目录**（`src/51-lesson-plans.js`）
   - 每个目标有 `category / done(ctx) / priority(ctx)`，没有 `at` 秒数。
   - 分类：粮食安全、住房、冬季取暖、工具生产、产业解锁、经营知识。
   - `tutorialState` 独立保存 `enabled/skipped/known/stallSince`；`lessonPending()` 每次按当前世界状态排序返回，`lessonNextStop()` 只是 `gameTime + 60` 检查点。
   - `src/68-lesson-ui.js` 按当前建议/条件展示卡片与提示，不再读 `p.at` 或挑战 `lesson.skipped`。
   - 知识目标 `winter_check` 通过 `tutorialMarkKnown()` 标记。

2. **五年挑战独立定义**（`src/48-first-30.js`）
   - `CHALLENGE_SPEC`：`five-year-village`，`durationYears: 5`，`timeLimitSeconds: 1800`，初始条件与目标谓词 `settle`（pop≥14）、`stable`。
   - `challengeEvaluate({pop, stable})` 纯函数结算；`lessonGoals()` 只委托它。
   - 挑战任务账本只记录挑战统计（年账、霜损、水磨统计），不再调用 `lessonWatch()`，不读写教程状态。

3. **自动经营策略独立**（`experiments/policy.mjs`）
   - `HISTORICAL_SCHEDULE` + `createHistoricalSchedulePolicy(variant)` 是历史固定日程基准策略。
   - 只通过 `GameAPI.observe/legalActions/sites/clearingSites/execute` 行动；不 import 教程、不读 `lessonPending/lessonOrder/lessonPlanDone`。
   - 为遵守阶段锁，历史策略在可选步骤中显式建 `granary + mill` 解锁矿场/铁匠铺；这是策略选择，不是教程或挑战规则。

4. **GameAPI 补齐独立操作面**（`src/61-game-api.js`）
   - `clearingSites(tool, limit)` 与 `execute({type:'clearCells', tool, cells})`：通过正式清障报价/任务下单，不送资源。
   - `GameAPI.tutorial`：`enabled / goals() / pending() / advice() / setEnabled() / setGoalCopy() / setGoalPriority() / setGoalEnabled() / reset()`（用于隔离验证与只读诊断）。
   - `GameAPI.challenge`：`active / spec / evaluate() / current()`。

5. **测试契约重构**
   - `tests/core.mjs --lesson30` / `experiments/first-30.mjs::contracts()`：验证条件目标、独立挑战谓词、共享世界/存档、采石实际交付。
   - `tests/architecture-isolation.mjs`：固定种子+固定玩家命令比较完整观察状态与存档，验证教程关闭/改文案/改优先级/移除 water 目标、挑战附加、策略运行均不改变核心模拟。
   - `node tests/architecture-isolation.mjs --full`：三地图跑完整五年挑战，并断言与 `tests/challenge_golden.json` 逐字段一致；证明改 water 教学步骤不再重录 golden。
   - `tools/test-matrix.json` 增加 `architecture-isolation` 分组与路径规则。

## 实际结果

- `node build.mjs`：82 模块，构建成功。
- `node tests/core.mjs --parallel-core`：**526/526 passed**（424 个新模拟，约 140 秒）。
- `node tests/architecture-isolation.mjs`：8 项断言全过（教程关闭/文案/优先级/移除 water、挑战谓词、策略独立性）。
- `node tests/architecture-isolation.mjs --full`：seed 11/3/19 在“禁用 water 教学目标+改文案+改优先级”下均与 `challenge_golden.json` 逐字段一致。
- `python3 tests/first30_browser.py`：通过。
- `python3 tests/audit.py frosthold-threejs.html s24 s33 s34 s36 s45`：**44/44 passed**（含合并主线后的统一拆除场景）。

### 新挑战基线（因为策略改走合法 GameAPI，不是因为教程改动）

| seed | pop | tools | toolTime | food | grain | won | challenge |
|---|---:|---:|---:|---:|---:|---|---|
| 11 | 20 | 9 | 1585 | 146.17 | 52.83 | true | true |
| 3 | 20 | 6 | 1673 | 135.18 | 39.11 | true | true |
| 19 | 20 | 5 | 1679 | 137.97 | 40.05 | true | true |

基线有两次重录：第一次是旧基线 tools=29 来自 `lessonOrder()` 绕过 GameAPI 阶段锁，新策略遵守玩家真实可用的合法动作，必须自建粮仓+水磨解锁分工阶段；第二次是合并主线 `cb43e79/4f2efa6/0ff1ae6/fa19f07` 的工具/燃料/面粉自动需求修复后，同一策略产出的工具数与粮木库存自然变化（并非教程/策略改动）。本轮没有修改经济配方、产量、初始资源或季节参数。

## 后续收敛（2027-01-01 已完成）

1. **阶段锁已移除**：建造阶段表与 `buildStage` 已删除，全部建筑开放；自由经营与五年挑战共用 GameAPI 真实合法性规则（资源、物理选址、功能禁用）。没有水磨也能建矿场/铁匠铺并产出工具。
2. **教程主动状态已入档**：`tutorial:{enabled,skipped,known}` 随存档保存；粮仓/水磨/人口等世界事实仍由 `done(ctx)` 从世界派生，不重复保存。教程修改/关闭不影响世界模拟。
3. **产业推导接管知识目标**：工具产业由现有 recipe 自动建图并反向推导瓶颈，教程 `tool_advice` 动态触发；详见 [industry-dependency.md](industry-dependency.md)。

## 需要重点审查（历史记录）

- 策略里的 granary/water 是历史基准策略选择：它让旧实验仍能产出工具；不是教程要求，也不影响玩家其他通关路线。

## 复现方式

```bash
node build.mjs
node tests/core.mjs --lesson30
node tests/architecture-isolation.mjs
node tests/architecture-isolation.mjs --full      # 三真实地图两臂各完整五年，同版配对；不读旧 golden
node tests/core.mjs --parallel-core              # 约 2m20s，526/526
python3 tests/first30_browser.py
python3 tests/audit.py frosthold-threejs.html s24 s33 s34 s36 s45
```

### 后续契约：同版本架构隔离，而非历史产量门禁

`--full` 保留原 seed 11/3/19 与每臂 36,000 个实际 0.05 秒步进，但将历史数值对照改为当前源码同一策略的两条独立真入口：正常教程与 water 关闭/文案/优先级变体。旧调用 `search:'?first30'` 意外省略地图 seed（实际世界全为 719），现在使用默认带 seed 的入口并检查原生存档 world.seed、不同 world.id。逐项比真实命令及结果、5 秒样本轨迹、最终完整观察与原生存档（仅除世界独立 ID、真实保存时间、故意改变的教程字段；两臂挑战账本也比较）及原始成绩行。历史 golden 仍由 `tests/core.mjs --challenge-replay` 显式核验。短模式仍保留原 190s 固定命令、240s 策略与自由/挑战入口测试，并加实际付费建造分叉负控。完整两臂增加三次五年运行，仅显式 `--full` 执行。
