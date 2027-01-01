# 自由经营重构 P0-1 ~ P1-4 交接说明（分支 `exp/freeplay-p0`）

> 基于 `origin/main`（合并了 4c99174 建筑注册表单一路由重构）。目标：修复试玩/源码审查里最扎眼的四条体验问题——护林小屋同楼两套默认、林业「只种不砍/砍光干等」、建议不看生存与口粮预测、人口增长不看收获周期。

## 改了什么

| 编号 | 问题 | 落点 | 行为变化 |
|---|---|---|---|
| P0-1 | 开局 `seedBuild` 的护林小屋没写采伐/补种默认，手建 `placeBuilding` 写死 `{forestCut:true,forestPlant:!first30}`，同一栋楼两套行为 | `src/10-defs-buildings.js` `buildingRuntimeDefaults(type)`；`src/30-bootstrap-input.js` `seedBuild`；`src/60-persistence-loop.js` `restoreForestOptions` | 自由经营开局护林小屋默认「采伐+补种」；五年挑战仍只采伐；缺字段的更老存档读档回到当前默认 |
| P0-2 | 种/砍同开时永远先补种（树桩池优先 + 空位最近），工人只种不砍；只采伐则 2 分钟砍空半径 24 棵后全员闲置 | `src/45-villager-ai.js` `forestryPlan/forestCutBudget/forestCutSpend`；`src/30-bootstrap-input.js` `refreshForestInspect` 帮助文案 | 半径内始终保留 `p2.forestry.reserve`（默认 6）棵成树；按 6 季成材（540 s ÷ 当前半径成树数）发放采伐令牌（可连采 `burst`=2）；补种仍优先回填刚砍的树桩；`p2.forestry` 可在控制台调参（测试把 reserve 置 0 跑旧占位语义）。五年挑战 `lesson` 下保持旧采伐行为（有自己的护林叙事） |
| P0-3 | 建议只按阶段顺序推建筑；口粮低只出一行警告；缺柴要靠总览页卡点 | `src/70-pages.js` `foodForecast/foodForecastFor/growthPolicy` + `goalState` 新 `food` 卡点；`src/33-build-sequence.js` `buildSeqAdvice/buildSeqWarn` | 预测：用 `foodHorizon()`（与每日口粮同一费率）算到吃空秒数，与 `lessonCropEta()` 的下一茬成熟时间比（无在长作物看 180 s）。生存卡点优先于阶段目标：`food`→采集小屋、`firewood`→劈柴场；之后才是阶段候选，最后才是住房/工具等发展卡点。口粮 ≥20 但预测会断档时 HUD 多一行「口粮吃紧：约 N 秒后耗尽（P 人）」 |
| P1-4 | 自由经营涨人只看 `food>=20 && health>=50`，不看下茬与冬季 | `src/70-pages.js` `growthPolicy`；`src/48-first-30.js` `welcomePlan`；`src/50-world-step.js` popTimer 分支 | 统一入口 `growthPolicy({request,horizon,minFood})`：空床 + 健康 + 安家后余粮下限（自由经营 20；first30 仍 12+一秋）；自由经营额外要求扣掉 10 粮后按预测撑得到下茬成熟。first30 走 `horizon:false`，规则与文案不变 |

## 怎么复现验证

在仓库任意 worktree（本分支）根目录，Windows PowerShell / Linux 均可：

```bash
node build.mjs                                   # 生成不入库的 frosthold-threejs.html
node tests/core.mjs                              # 数值/规则核心测试（含新增 T12.8~T12.10、T12.3m~o、T10.3p）
node tests/budget.mjs                            # 体积/构建一致性/场景编号硬门禁
python3 tests/forester_browser.py                # 护林面板预览 + 四开关组合 + 存档字段（浏览器）
python3 tests/audit.py frosthold-threejs.html s33 s34   # 阶段规则/生存建议 HUD（浏览器）
python3 tests/first30_browser.py                 # 五年挑战仍可通关（输出 won: True）
```

`tests/golden.json` 已随 P0-1/P0-2、P1-4 有意识更新两次（`node tests/core.mjs --update-golden`）：脚本化 3 年运行里木材/森林/口粮/人口时机随默认采伐行为变化，属预期。

## 本次实测结果（合并 4c99174 后）

- `node tests/core.mjs`：**310/310 通过**（131 个新 sim）。
- `node tests/budget.mjs`：**3/3 硬门禁通过**（2 条体积 WARN 为参考阈值提示）。
- `tests/forester_browser.py`：通过；`audit.py ... s33` 全过；`audit.py ... s34` 9/11（S33/S34 功能断言全过，仅 S34.6/S34.8「无 console error」失败：合并进来的上游 3098461 新增了 `/__frost-report` 上报请求，静态测试服务器回 404，在 origin/main 基线同样 9/11 复现）；`first30_browser.py`：`won: True, challenge: True`。
- T12.9 数值：自由经营默认护林 600 s 木 **28 → 60 → 104**（两段都有净增），半径成树最低 6 棵，树苗持续在长。
- 已知**既有**失败（在 `origin/main` 4c99174 同样复现，与本次改动无关）：`s23/s24/s26/s30` 浏览器场景因总览页 statCards/当前目标 DOM 选择器过期而失败；`experiments/first-30.mjs`（`--first30` 研究脚本）在 `runCampaign` 第 158 行断言失败；`tests/inspect_browser.py` 的 `checkDetails` 也是旧脚本。均不在本次范围，未改动。

## 未解决风险 / 下一步

- **节奏与手感**：轮伐令牌按「成树数」给速率，早期木产约 0.13~0.18 木/秒，比旧版 2 分钟薅光 112 木慢；需要真机玩一轮确认是否可接受（要快可建第二座护林小屋或调 `p2.forestry`）。
- **令牌状态不存档**：`b.forestCutTokens/forestCutClock` 是运行时字段，读档/刷新后按满槽重来（不写存档契约，避免存档格式变更）；若后续做存档版本迁移可顺手落盘。
- **口粮预测的「下茬」**：田里没种东西时只按 180 s 看储备；自由经营不自动补种的地块，预测不会假设未来会播种。未来若恢复自动农事/轮作，可把 `foodForecast` 的 horizon 换成下一播种窗。
- **P2/P3 未做**：狼袭接入建议/阶段、年册非模态、存档版本单入口迁移、双模式规则表化（`first30` 散落 24 处）、`45-villager-ai.js`/`70-pages.js`/`22-family.js` 大文件拆分。
- 试玩评估见会话目录 `frosthold-试玩与设计评估-20261231.md`。
