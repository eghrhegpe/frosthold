# Round 5 报告：收口 + 两个世界切片 + 信息降噪 + 防臃肿门禁（2026-12-29）

## 思路（为什么这样折腾）
- **主线清晰**：核心生存循环（Phase 1–2）已稳；Phase 3「人」不再并排堆学校/家庭两套实验，而是合流成一套 `people` 实验；Phase 4 只选复用既有事件/账本的两个切片（贸易站复用旅商，早霜复用 `frost_warning`），不新造系统。
- **反臃肿四原则**：① 能补完旧切片就不新开（market 补全优先于新仓储系统）；② 新系统必须复用共享钩子/事件目录（`p2.onStep`、`p2.ledgerTypes`、`p2.jobs`、`p2.buildings`）；③ UI 默认收拢，长诊断进折叠区；④ 所有增长过预算门禁 `tests/budget.mjs`，每轮可量化。
- **结论**：R5 确实让构建变大（364 KB → 412 KB，+13%），但所有新增能力都有测试与默认关闭保护；预算门禁已把「继续膨胀」变成红灯，R6 应优先做精简/合并或转正取舍，而不是继续堆模块。

## 6 个并行工作包（全部合并进 main）
| 分支 / 原 commit | 交付 |
|---|---|
| `exp/r5-people-unify` a3ead06 | 学校+家庭合流为单一 Phase 3「人」实验：`resources.peopleExperiment` / `p2.peopleEnable()`（默认关）；`v.age` 唯一真源、`ageStage` 派生；旧 `schoolEnable/familySetEnabled` 与旧档键保留兼容；出生孩子 age=0 进学校；`verify_people_r5` 39 项，旧 school 37 / family 40 / housing 28 全过 |
| `exp/r5-market-complete` b7f578a | Phase 3.4 补全：`13` 食物 lot 容量消除 120 硬编码改用 `storageCapacity()`；barn 拆除存量守卫（同粮仓）；market 多品类营养加成 `0.05×覆盖比例×库存品类/4`（原始 `nutrition` EMA 不变，默认无市集严格 0）；`verify_market_r5` 23 项、`s29` 11→17 项；木/石无上限经代码确认不臆造 |
| `exp/r5-ui-quiet` 2cc6103 | 总览降噪：口粮/福祉诊断默认折叠进 `<details>`（摘要可见、展开保留原文），折叠状态仅内存不写存档；裁缝/仓储保留紧凑单行；6 张 statCard 前置、目标 chips 在首屏；新增 `s30_ui_quiet` 21 项 |
| `exp/r5-trade` 50589ac | Phase 4.1 贸易站原型：`src/23-trade.js`、`tradingPost` 3×3 35木15石 1岗；复用了 `19-almanac` 旅商会话与 `merchant_trade/offer/decline` 账本类型（未新增类型）；多批固定报价，未建贸易站时默认旅商与 golden 不变；`verify_trade_r5` 28 项、`s31_trade` 8 项 |
| `exp/r5-frost` 3f72a2b | Phase 4.3 早霜实验原型（默认关 `p2.frostEnable()`）：复用 `frost_warning` 预警，秋末 86s 固定时序降霜，未覆盖在田作物 `frostLoss=0.5` 减产，预警期可 1 木/畦覆盖保温；新增 `frost_damage`/`frost_cover` 类型并登记目录；`verify_frost_r5` 28 项（catalog 133）、`s32_frost` 8 项 |
| `exp/r5-budget` bfba7a9 | 防臃肿体检 `tools/bloat-report.mjs` + 门禁 `tests/budget.mjs`（模块/src/HTML/p2 键/场景编号与标签），`_analysis/bloat-r5.md` 基线报告与精简候选 |

整合期间组织者修复：`overviewExtraHtml()` 过滤空总览行（贸易站未建不渲染空 section）；`verify_market_r4/r5` 总览行纯文本剥 `<span class="overview-ledger">`（UI 降噪新增的包裹标签）；R5 预算阈值按新基线更新（模块 ≤40 / src ≤410KB / HTML ≤435KB / p2 键 ≤70）。

## 最终验证（云主机 `/home/user/frosthold`，main `84d3560` + 预算更新提交）
```bash
node build.mjs                       # 37 modules, 411,723 B
node tests/core.mjs                  # 132/132 passed（53 sims，35s）
node tests/verify_people_r5.mjs      # 39/39
node tests/verify_school_r4.mjs      # 37/37
node tests/verify_family_r4.mjs      # 40/40
node tests/verify_housing_r3.mjs     # 28/28
node tests/verify_market_r4.mjs      # 27/27
node tests/verify_market_r5.mjs      # 23/23
node tests/verify_trade_r5.mjs       # 28/28
node tests/verify_frost_r5.mjs       # 28/28
node tests/verify_event_catalog.mjs  # 133/133
python3 tests/test_audit_scenarios.py # 10 OK
python3 tests/test_browser_lock.py   # 6 OK
python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29 s30 s31 s32
# SUMMARY: 99/99 passed (90.0s)
python3 tests/first30_browser.py --route all
# near pop20 food62.9 won True challenge True；late/far/hand/noland 与 R4 一致
node tests/budget.mjs                # BUDGET SUMMARY: 6/6 passed
```

## 防臃肿基线（真实数字）
- R4：35 modules / src 339,761 B / HTML 364,197 B / p2 键 48 / 场景 11
- R5：37 modules / src 386,395 B / HTML 411,723 B / p2 键 64 / 场景 14
- 增量：HTML +47.5 KB（+13.0%），主要来自 `23-trade.js` 17.6 KB、`24-frost.js` 10.4 KB、`22-family.js`（29.4 KB）、`21-school.js`（20.7 KB）以及 UI/市场/people 接线。
- 预算阈值：模块 ≤40、src ≤410,000 B、HTML ≤435,000 B、p2 键 ≤70（余量 6–9%）。**R6 若再触线，先精简/合并旧模块或退休实验分支，不继续无条件上调。**

## 未解决风险 / 下一步
1. **people 开关语义**：`schoolEnable()` 现在也会装家庭 hooks、`familySetEnabled(true)` 也会装学校 hooks（统一状态）；旧测试已适配，但若产品要分开开关需重新设计。毕业但未成年者 `educated` 可上岗、不可配对，是否「毕业即成年」待定；旧家庭超龄儿童仍留 children 计数。
2. **贸易站**：报价是固定原型值，无货币/动态价/运输链；营业条件目前是「完工且未暂停」，不分岗位人数；单站会话。
3. **早霜**：固定秋末 86s 时序与 50% 损失/1 木每畦均未标定；覆盖是全局一键；概率化早霜/成熟延迟/温室未做。
4. **UI 折叠**：仅口粮/福祉两块默认折叠，贸易站面板与台账行仍为单行；未重跑 R4 29 张视觉审查截图，R5 新 UI 建议下一轮补真机截图。
5. **预算**：p2 根键 48→64 增长明显，主要来自 people 兼容别名与 trade/frost 门面；建议 R6 收敛分组并评估退休旧别名。
