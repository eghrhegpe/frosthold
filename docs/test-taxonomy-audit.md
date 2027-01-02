# core 测试分层盘点（初筛）

- 来源：`tests/core.mjs --list`，静态标题 **468** 条；运行期循环展开断言更多。
- 分类规则为标题关键词初筛，下一步逐条人工确认；不是最终删并清单。
- `T6.1 / T6.2 / T6.4` 已改为默认 core 跳过，只有传 `--include-strategy` 才运行，独立长期实验见 `experiments/challenge-strategy-eval.mjs`。

| 分类 | 静态标题数 | 源码 boot( 调用点粗计 |
|---|---:|---:|
| L0-invariant | 92 | 81 |
| L1-economy-mechanic | 110 | 97 |
| L1-mechanism-other | 250 | 110 |
| L2-opening-capability | 1 | 0 |
| L3-strategy | 4 | 1 |
| historical-compat | 11 | 12 |

## 各分类样例

### L0-invariant
- Road work survives reload
- Reload links the original mining job to its plot
- Manual mining yields once and farming opens after reload
- Removing granary redirects a loaded carrier without losing its batch
- Load preserves growth and crop visibility
- Underground stock survives reload
- Load restores region cap and individual crops
- Reload preserves mill-bound grain without duplicate credits

### L1-economy-mechanic
- T8.2 冬季取暖按 0.012 柴/人·秒从住宅柴垛实体扣除（5 人=0.06/s，全村库存不动），夏季不耗柴
- T10.2 2 小时旧档跨世界读档后持久状态一致（资源/交付/时间/建筑/批次/地块），再次存读档幂等（无离线推进/无工具柴火磨损）
- T12.1 可直接建造的建筑行展示且入口只有 shortage 真实约束，没有仅限升级的石基住宅行或阶段锁定字段/API
- T12.6 旧档缺阶段字段正常读档，全部建筑行仍可选且无水磨不阻挡工具产业
- T12.8 注册表包含全部 24 个正式建筑类型（含面包房 bakery、渔夫小屋 fisher、工业堆场 warehouse 与水井 well 实验原型，无预览候选）
- T12.9 已无预览候选（bakery 已接入 buildingDefs，所有注册模型均可建造）
- T12.9 market 显式注册，默认变体保留通用小屋并登记 coveredStalls 升级变体（工厂不再等于 genericBuildingModel 本身）
- T12.9 已注册建筑 mill 正常产出（对照组）

### L1-mechanism-other
- T15
- T16
- Five winters: survival is independent of mill and smith
- Five winters: re-score archived winter independently of live population
- T0.1
- Shared plots reserve distinct beds and finish
- Nine residents: one farmer, full storage leaves eight idle
- Free capacity restarts hauling and one-worker field harvest during construction

### L2-opening-capability
- T63.7b 重置当前世界仍保留种子/身份，但新世界零库存不继承旧物资

### L3-strategy
- T6.1 equipped scripted 3-year run keeps every invariant
- T6.2 equipped scripted 3-year current complete evidence (ration and historical drift reported separately)
- T6.4a 指定无人值守自给策略：胜利、五年不断粮柴、真实工具与固定行动计划（非官方挑战额外门槛）
- T6.4 五年挑战 seed 11/3/19 完整实际证据与历史参考完整（数值差异另报）

### historical-compat
- Legacy surplus survives reload and blocks new deposits
- Rotated legacy farm migrates once with its plan, two crops and pending grain
- Migrated grain credited once
- Legacy quotas ignored on reload while granary stock survives
- Legacy rotation becomes two enabled switches and is no longer saved as a mode
- T12.11 旧别名 stoneHouse 归一化为 house+stone（legacyAlias=true）
- T12.12 旧档 type=stoneHouse 在读档边界迁移为 house+stone 并移除 legacy 字段
- T50b 旧档 challenge→lesson 字段兼容：挑战进度和真实建筑状态都读回，不重建地形

## 已落地的边界

- 经济参数集中到 `tests/balance-contracts.mjs` 的 `BALANCE.buildingCosts/upgrades/recipes`；B10 校验 23 项建筑成本与 2 项升级，B1 校验配方，机制测试/UI 文案/经济 oracle 均从同一份契约派生。
- 当前正式规则 fixture 使用 `materialVersion: 2`；V1 存档只保留明确拒绝/迁移用例。
- L3 运行不参与默认通过率，失败作为经营策略实验证据记录。

## 重构前后对照

| 指标 | 重构前 core | 默认 core 现在 |
|---|---:|---:|
| 运行期断言 | 527 | 523（4 项 L3 移出默认门禁） |
| fresh sim 启动 | 425 | 421 |
| 实测耗时 | 170.5~172.8 s | 87.6 s（其中 boot 8.8 s、其余 78.8 s） |

## 改动成本实测（隔离 worktree 单变量）

- 民居木材 7→6：只改 `src/10-defs-buildings.js` 与 `tests/balance-contracts.mjs` 两处；core 523/523、BALANCE-CONTRACTS 10/10、material-pricing 6/6 与 UI 文案断言通过。
- 劈柴配方 1木→8柴 改为 1木→9柴：只改 `src/45-villager-ai.js` 与 `tests/balance-contracts.mjs` 两处；core 523/523、BALANCE-CONTRACTS、material-pricing、economy-conservation 70/70、industry-graph、production-readiness 10/10 通过。
- 说明：这是默认 core 与直接契约测试链的成本；`tests/arena.mjs` 等历史实验仍保留旧文案快照，未计入默认门禁。

## 启动耗时实测

- 421 次 fresh sim 的完整 boot 合计 8.8 s，占总耗时约 10%；其余 78.8 s 主要在实际模拟推进与断言。
- 结论：只共享只读初始化夹具最多只能省下约 9 s 量级，下一步应优先缩短/复用高耗时模拟窗口，而不是大规模改造成本更高的测试框架。

- 已删除活跃测试工具里的恒真 `entityMaterialsEnabled:()=>true` shim 与经济 oracle 的 V1 配方分支；V2 是唯一运行口径。

