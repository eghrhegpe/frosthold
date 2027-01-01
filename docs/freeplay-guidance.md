# 自由经营引导修正（2026-12-31，分支 exp/freeplay-guidance）

依据试玩评估报告里「只做三件事」的三项优先改动，都在自由经营（非 `?first30`、非 people/family 模式）生效：

## 1. 建议按钮优先级（当前 `src/33-build-advice.js`）

> 2027-01-01 更新：阶段锁已移除，以下「阶段候选」描述为历史记录；当前建议队列由 `BUILD_ADVICE_ORDER` 与缺口/警示组成，不再是建筑解锁条件。

**问题**：只点阶段卡金色按钮的开局，337 秒内把 4 个阶段推完并花光 100 木（民居 25 → 采集小屋 10 → 粮仓 20 → 矿场 20 → 铁匠铺 25），随后卡在禁用的「建市集·还差 25」；秋冬季缺口柴时也从不建议劈柴场；建议的建筑付不起时按钮只是灰着，没有下一步。

**改法**：
- `buildSeqAdviceOptions(s)` 把候选排成有序队列：
  1. **秋/冬缺柴且未建劈柴场**（`goalState().blockers` 里的 `firewood` 且带 `data-mode`）排最前；
  2. 阶段候选（`advance.of` 优先，其次本阶段解锁，只取未建成的）；
  3. 其余已解锁的发展类卡点（住房、工具等，沿用原顺序，仍排在阶段候选之后，不改 T12.3/T12.3a 的契约）。
- `buildSeqAdvice(s)` 取队列里**第一个付得起**的（`buildingShortage(cost)` 为空；零成本的耕地/农田不算“下一步”，否则木料一断只会推耕地）；全都付不起就保留队首，HUD 原样写出缺口并禁用按钮。
- 春/夏不触发柴火卡点，建议仍从阶段候选开始。

## 2. 林业默认可持续（`src/45-villager-ai.js`、`src/60-persistence-loop.js`、`src/30-bootstrap-input.js`、`src/68-lesson-ui.js`）

**问题**：护林小屋默认只采伐（`plant` 默认关），完全不操作时 2 分钟砍光半径内 24 棵树（木 28→112），工人永久停工；而「种植树木」按钮旁边的帮助写「可种植 0 处」（按当前开关算候选），玩家会以为附近没地方种。

**改法**：
- `forestOptions(b)` 默认 `{cut:true, plant:true}`；存档里显式的 `forestCut/forestPlant=false` 仍尊重。
- `lumberApproach` 的作业池从 `自身 → 种植 → 采伐` 改为 **`自身 → 成熟树采伐 → 树桩补种 → 空地新树位`**（先砍后种：不会一口气种满整圈空地而让成树闲着）。
- `restoreForestOptions(b)`：旧档只有 `forestMode` 时按原映射（0 采伐 / 1 种植园 / 2 轮伐）；新档没有字段时恢复为两开关都开。
- `refreshForestInspect` 帮助文案按「两开关都打开」的潜力显示（与 HUD tooltip 一致），两个开关都关时才显示「采伐和种植均已关闭」。
- `?first30` 课件提示 `timber` 文案改为「采伐与种植默认都开：先砍后补种，幼苗六季成材」。

**实测走势**（`node` 探针，自由经营默认档）：0–140 s 砍完 24 棵（木 28→112，与改前一致）；140–510 s 连续补种树桩 21 棵 + 空地 47 棵（木维持 112 不动）；约 690 s 起第一批幼苗成材恢复采伐，其后木 112→420（t=1410），进入「砍一批 → 补种 → 6 季后再砍」的循环，工人不再永久停工。

## 3. 人口增长口粮门槛（`src/35-hud.js`、`src/50-world-step.js`）

**问题**：原门槛只有「空床 + 口粮 ≥20 + 健康 ≥50」，民居一完工 5→8 在 60 秒内完成，只看眼前 20 粮不看能否吃到下茬收获（R10 汇总里的秋季缺粮链）。

**改法**：
- `growthFoodHorizon()`：有在长作物（`lessonCropEta().eta` 有限）时取 `eta + 45 秒`（收获/搬运/磨制缓冲）；看不到在长作物（冬、未播种或不种地）时不假设秋季一定有收成，取一整年 360 秒。
- `growthFoodSafe()`：用 `foodHorizon(horizon, 存粮−10, 人数+1)` 核对还能不能撑满 horizon 秒（跨季按冬 0.035 / 其它 0.018 累计）；不计未入库收成、采集、狩猎。
- `50-world-step` 的增长条件、`growthBlockReason()` 都加这条门槛；`growthBlockReason` 新增/沿用 `code:'food'`，文案「存粮撑不到下茬收获：当前 X，新增 1 人要先扣 10 口粮，并撑过约 H 秒（约需 N 食物，含收获/搬运缓冲）」。
- `?first30` 与 people/family 模式（`familyGrowthTick`）不受影响。

## 平衡影响（T6 golden 已按有意改动更新）

`tests/golden.json`（3 年脚本 `scriptedRun`，t=1080）：

| 指标 | 旧 | 新 |
|---|---|---|
| 木 | 56 | 280 |
| 累计木材交付 | 146 | 370 |
| 人口 | 4 | 5 |
| 口粮 | 10.13 | 1.93 |
| removedForest | 57 | 82 |

木材大幅增加来自林业默认轮伐（脚本里后段的民居/护林小屋/民居多建成）；口粮偏低是脚本本来不建食物生产建筑、新增人口多一张嘴的结果。

## 测试与验证

```bash
cd /home/user/frosthold/_worktrees/play-main     # 或合并后的仓库根
node build.mjs
node tests/core.mjs                               # 300/300（含新增 T20a–T20j；--update-golden 可重写 golden.json）
node tests/budget.mjs                             # 3/3 hard gates + 2 size WARN
for f in tests/verify_*.mjs; do node "$f"; done   # verify_school_r4 的 R4.4c/d 在基线 main 上也失败（预先存在）
python3 tests/audit.py frosthold-threejs.html s33 s34   # 25/25
```

- 新增断言（`tests/core.mjs` T20a–T20j）：秋冬季劈柴场卡点排在阶段候选前、春夏不触发、付不起时改给付得起的阶段候选、全付不起时保留队首且 HUD 禁用；默认两开关都开、旧档 `forestMode` 0/1/2 迁移、新档缺省、显式关闭尊重；秋季无作物口粮 55 时增长暂停并给出原因、口粮 900 时恢复增长。
- 适配的既有夹具（均因“默认种植开启”“新增口粮门槛”改变了场景前提）：
  - `tests/posts.mjs`：T19「最后一棵树」「采伐区耗尽」「岗位循环」三处先 `setForestOption(yard,'plant',false)`，把场景限定为只采伐；
  - `tests/core.mjs`「Only the selected producer stops at its stock threshold」：先关 `forestPlant`（种植开着时停产线只停采伐、仍补种）；
  - `tests/core.mjs`「Lumberjacks cut only their own nearby trunk」：只统计采伐中的工人，补种完成（树桩/新树位入库）不算采伐；
  - `tests/core.mjs` T12.3h：口粮 50→500，先过增长门槛才能测到健康阻断。

## 已知风险 / 待观察

- 增长门槛按「撑到下茬收获」而不是全年收支：春季有作物在长时，只要存粮够撑到收获，一座民居仍可能在春天连进 3 人（浏览器复测 62→123 s 5→8）；真实存活依赖同时建采集小屋/耕地。要更保守可以把 horizon 统一拉到 360 秒，但会明显压低中期人口节奏，未做。
- 劈柴场卡点仍沿用 `goalState()` 的阈值（秋按整冬储备、冬按本冬剩余）。试玩中「柴 12 vs 8 人过冬需 8.6」时不会提前提示劈柴场，铁匠铺仍会被建议并耗木，直到入秋柴火跌破需求才改口——阈值本身没改。
- 林业轮伐期约 6 季（~9 分钟）空档内木料不增长（维持存量），是否过长需要真人试玩校准。
- 旧档里如果 `forestPlant` 显式为 false（当年手动开过关掉），读档仍保持关闭；没有一键「恢复默认轮伐」的入口（只能手工点开种植）。
