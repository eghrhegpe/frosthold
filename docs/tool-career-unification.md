# 工具职业语义统一（2027-01-01）

## 问题

工具系统曾把职业分成三套口径：

- 需求/实际使用：`P2_NO_TOOL_POST_TYPES` 排除服务与研究岗位，加工岗位（水磨、手磨、铁匠、裁缝、面包房）此时已经纳入或部分纳入。
- 效率：采集/采矿/狩猎/采伐走 `yieldMult = 0.65 + 0.35*tools/...` 并**乘每批产量**；水磨/手磨/铁匠/裁缝/面包房没有工具工时收益；采石场另走 `24/(1+coverage)`。
- 磨损：`P2_NO_TOOL_WEAR_TYPES` 排除了服务岗位，但加工岗位仍会在生产后计 1 点工具磨损。

结果是「生产会磨工具，但工具不提高这批职业的效率」，属于早期“工具乘产量”设计的历史残留，也容易让玩家误以为把工具投给加工岗位是纯亏损。狩猎同样把工具效果乘在每批肉/皮产量上，而教育、市集、霜害等非工具倍率也挤在同一个 `yieldMult` 里，语义边界混乱。

## 统一规则

- 工具只缩短生产工时：新 `toolSpeedInterval(base)` 返回 `ticks(base / η)`，其中 `η = 0.65 + 0.35 * min(1, tools / actualToolUsers)`。产量配方不变，非工具倍率（教育/市集/霜害/农田等）仍固定乘每批产量。
- 零工具可生产：η 下限为 0.65，加工工时变为 `base/0.65`，不会因缺工具停机，不会形成产业启动死锁；铁匠零工具仍可造出第一件工具。
- 职业名单单一来源：`P2_SERVICE_TYPES = ['school','market','tradingPost']` 冻结；`P2_NO_TOOL_POST_TYPES` 与 `P2_NO_TOOL_WEAR_TYPES` 都是它的别名。岗位需求、实际使用者、效率、磨损四处共用同一「非服务」名单；纯服务岗位继续在这四处全部排除。
- 生产周期复用现有冻结子步：每个模拟子步冻结工具覆盖；批次中效率变化时，`advanceProductionClock` 以旧 `wait / workCycleBasis` 保留已完成比例，再用新周期推进本步工作量，不追溯改写历史进度，也不冻结整个批次工时。磨损仍在 `p2.afterCycle` 批次完成且冻结步初工具库存允许时累计 1 点（采石场 4 点）。未新增独立工具系统。
- 兼容别名：`p2.yieldMult` 保留为 `p2.nonToolYieldMult` 的别名，不再含 0.65 工具系数；新代码用 `nonToolYieldMult` / `fieldYieldMult`。

迁移范围：采集、采矿、劈柴、采伐、狩猎、铁匠、水磨、手磨、裁缝、面包房、农田全部走同一 `base/η` 工时口径；采石场保留原有 `24/(1+coverage)` 特殊曲线（已是工时口径，且磨损 4 点/批）；学校、市集、交易站保持纯服务排除。

## 量化依据

`node tests/tool-career-economics.mjs` 输出（工具链本身：满工具造 1 件工具 = 铁匠 6s + 2 矿×6s + 1 木×6/4.5s = 19.333s 劳动；工具链自身磨损 1+2+0.222=3.222 点，净耐久 36.778 点，替换每点磨损劳动 0.526s）：

| 职业 | 动作基础秒 | 单批产出 | 零工具秒 | 满工具秒 | 毛省秒 | 磨损/批 | 替换工时/批 | 净省秒/批 | 净生产率 | 回本覆盖率 |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 采集 | 6 | 3 食物 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 采矿 | 6 | 1 矿石 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 劈柴 | 6 | 2木→4柴 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 采伐 | 6 | 4.5木（补种 6 秒另计） | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 农田畦季 | 12 | 6 原粮（播种+收割） | 18.462 | 12 | 6.462 | 1 | 0.526 | 5.936 | 1.474× | 5.4% |
| 狩猎 | 6 | 2.5肉+1皮 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 水磨 | 5 | 6原粮→6面粉 | 7.692 | 5 | 2.692 | 1 | 0.526 | 2.167 | 1.392× | 13.6% |
| 手磨 | 12 | 2原粮→2面粉 | 18.462 | 12 | 6.462 | 1 | 0.526 | 5.936 | 1.474× | 5.4% |
| 铁匠 | 6 | 2矿+1木→1工具 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 裁缝 | 6 | 2皮→1衣 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 面包房 | 6 | 2粉+1柴→3面包 | 9.231 | 6 | 3.231 | 1 | 0.526 | 2.705 | 1.415× | 11.2% |
| 采石场 | 12/24 特殊 | 1 石 | 24 | 12 | 12 | 4 | 2.103 | 9.897 | 1.702× | 9.6% |

解释：

- 所有非服务生产/加工动作满工具净工时收益为正，回本需要的工具覆盖率均低于 15%，没有应当被排除的加工岗位；此前的“加工职业不受工具增益却磨损工具”应迁移。
- 长周期动作（12s 手磨/农田畦季、5s 水磨）每批磨损仍为 1 点，因此回本覆盖率更低（5.4%~13.6%）而净省秒更高；这符合“每批动作磨损一次”的离散规则，也说明不能为了让工具更值钱而改成按秒磨损（会引入新的独立工具系统）。
- 普通建筑施工**不**纳入工具效率：建造进度 0.035/s（约 28.57s/栋），若满工具共享工时倍率，毛省约 15.38s；现场是多工人连续进度，没有离散岗位/动作磨损语义，若按“一栋一次磨损 1 点”计，净省 14.86s，远高于 6s 标准生产动作的 2.71s，属于过度奖励；若按秒/进度比例磨损则需新增连续磨损机制，超出“不新增独立工具系统”的约束。当前保持在 `P2_NO_TOOL_*` 之外（施工不接受工具速度，也不计工具磨损）。若未来要纳入，应先为连续工地定义独立磨损预算并单独论证，而不是复用 1 点/批。
- 挑战/自由模式若因初始大厅现有工具岗位、加工工时和狩猎产量口径变化导致旧 golden 偏离，以新统一语义和上述模型为准更新契约，不回退历史规则。

## 改动清单

- `src/12-p2-tools.js`：冻结 `P2_SERVICE_TYPES`；`P2_NO_TOOL_POST_TYPES`/`P2_NO_TOOL_WEAR_TYPES` 共用别名；新增 `toolSpeedInterval(base)`；`p2.yieldMult` 改为非工具别名 `nonToolYieldMult`；铁匠登记 `cycle: toolSpeedWorkInterval`；说明文案更新。
- `src/14-p2-hunter.js`：狩猎周期改用 `toolSpeedWorkInterval`，每批产量只用 `nonToolYieldMult`（工具不再乘产量）。
- `src/18-tailor.js`、`src/19-bakery.js`：登记工具工时周期并更新检查面板文案。
- `src/49-economy.js`：水磨/手磨保留 5s/12s 基础周期并除以 η。
- `src/35-hud.js`、`11-p2-hooks.js`、`21-school.js`、`21-storage-market.js`、`45-villager-ai.js`：检查/说明文案与注释同步（不再出现“工具等倍率影响产量”“暂无磨损”等旧口径）。
- `experiments/game-api.mjs`：测试宿主暴露职业分类/判定函数。
- `experiments/economy-accounting.mjs`：狩猎观测倍率改用非工具倍率。
- 测试：`tests/tool-career-contracts.mjs`（23/23，六类加工职业 × tools 0/1/2 的固定批量、周期、磨损与零工具铁匠启动物；服务岗位排除；施工排除）；`tests/tool-career-economics.mjs`（6/6，上表模型与施工排除）；同步更新 `tests/balance-contracts.mjs`、`tests/core.mjs`、`tests/economy-conservation.mjs`、`tests/verify_school_r4.mjs`、`tests/test-plan.mjs`、`tools/test-plan.mjs`、`tools/test-matrix.json`、`tests/scenarios/s28_tailor.py`、`tests/scenarios/s36_bakery.py`。

## 复现

```bash
cd /home/user/frosthold/_worktrees/ui-quick-wins
node build.mjs
node tests/tool-career-contracts.mjs
node tests/tool-career-economics.mjs
node tests/tool-coverage.mjs
node tests/tool-wear-actions.mjs
node tests/economy-conservation.mjs --quick
node tests/test-plan.mjs
```

完整回归：`node tools/test-plan.mjs changed --plan` 预览本次会选中的组（含 core、economy-full、challenge-contract、python-contracts 与浏览器组）；耗时较长，建议按组运行并在合入前做一次合并后全量 core。

## 验证记录（2027-01-01 合并 origin/main 后）

- `node build.mjs`：成功（83 modules）。
- `tests/tool-career-contracts.mjs` 23/23；`tests/tool-career-economics.mjs` 6/6；`tests/balance-contracts.mjs` 9/9；`tests/test-plan.mjs` 56/56。
- `tests/core.mjs`：524/524（172,851 ms，426 fresh sims）；`tests/economy-conservation.mjs --quick` 70/70；`tests/economy-conservation.mjs --long-only` 7/7（36000 ticks，五年读档/九类物资守恒/badTicks=0/recipeBad=0）。
- `tests/game-api.mjs` 23、`tests/ai-view.mjs` 5、`tests/design-duel.mjs` 6、`tests/game-api-ai-contracts.mjs` 9、持久化四件套 14/18/16/7、`tests/snapshot.mjs` 11、规则 verify 八件与 granary/trade 全部 0 failed。
- `tests/challenge-contracts.test.mjs` 6/6、`tests/free-reference.test.mjs` 6/6、`node tests/core.mjs --lesson30` 通过、`tests/demolition-rule.mjs` 6/6、`tests/architecture-isolation.mjs` 通过、`python3 tests/test_audit_scenarios.py`/`test_browser_lock.py` 通过。
- 五年经济夹具原先要求 `hunter` 出现在 `byType`，但基线 origin/main 同样因自动场景狩猎未开工而失败（与本次工具改动无关）；现 EC3.3 将该覆盖要求改为由 `wildlife-herd-contract.mjs` 7/7 与 `tool-career-contracts.mjs` 23/23 的专门狩猎契约承担。

## 风险与待办

- 初始世界大厅计入工具岗位后，工具名义岗位数增加 1，但上述 core、五年经济、挑战与规则契约均已通过，未发现需要回退旧规则的新增偏离。
- 浏览器场景脚本只在源码层更新了旧文案断言，尚未在真机/无头浏览器跑完 `s28_tailor.py`、`s36_bakery.py` 及 `browser-*` 组；文案与 DOM 结构需实跑确认。
- `docs/r10-economic-snapshot.md` 是历史快照，仍保留旧生产说明文本，不再代表当前规则；以本文与 `tests/tool-career-economics.mjs` 输出为准。
