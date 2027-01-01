# 测试方向 02：硬编码与参数化实施记录

## 问题

Frosthold 的测试把三类知识混在了一起：

- **平衡参数**：单批采集 3 粮、基础作业 6 秒、工具磨损阈值 40、建筑缓存批大小/容量。
- **机制规则**：工具有无不影响单批产量；工具覆盖提高速度；工具耗尽后保留磨损余数但不扣成负数。
- **完整场景**：采集、寻路、运输、建造、交付。

旧 T9.2 用一个测试同时验证以上全部内容，并等待 3×40 次交付来检查磨损；在基线 `0976e33` 上旧 T9.2 本身已经失败（它在长循环夹具里出现 `carryWithTool:1`、`c40a:34` 等不稳定结果）。同时，修改任一平衡数值都会迫使机制测试跟着改。

## 解决

1. **测试侧单一平衡契约**：新增 `tests/balance-contracts.mjs`。
   - `BALANCE` 集中冻结平衡值：作业周期、工具磨损阈值、工具容量下限、采集产量、采集/矿场/劈柴场/铁匠铺配方、10 类建筑缓存表规格。
   - `TOOL_RULE` 单独保存机制系数：`noToolMult=0.65`、`fullSpan=0.35`。
   - 主入口 `verifyBalanceContracts()` 用 B1–B7 把生产配置与契约对齐（B7 覆盖住房床位常量与文案）；这是允许在每次调平衡时更新的配置契约测试。
2. **机制测试从契约取输入，用独立公式推导期望**
   - `gather-speed`、`work-progress`、`lumber-speed`、`mine-speed`、`woodcutter-speed`、`tool-coverage`、`tool-wear-actions`、`economy-conservation` 改用 `BALANCE` / `TOOL_RULE` 里的平衡输入和工具公式；不再散落写死 3/6/40/39/19/20/68 等期望。
   - 仍保留少量局部场景常量：例如 `lumber-speed` 的橡树/松树出材 4/5 因为 `bootGame` 没有暴露 `treeSpecies`，暂未纳入契约。
3. **`tests/core.mjs` 重点拆分**
   - T9.2：改为三个独立新局夹具（无工具、1 工具且 `wear=limit-1`、零工具且 `wear=limit-1`），各等待一个采集返回 + 一次交付；只断言单批产量一致、阈值扣 1 工具、零工具保留磨损余数。删除了 120 次交付循环和建造等待。
   - T10.1：改为表驱动，共 79 组 `(posts, tools)` 样本，用独立公式检查连续性、单调性、饱和与 `max(capFloor, posts)`。
   - T56.1：去掉 40 次 `afterCycle` 循环，直接设置 `toolWear` 到阈值前一点，检查一次磨损以及铁匠批次、补位、双入库数量。
   - T62.1–62.5：建筑缓存表、面包房/裁缝铺/劈柴场夹具改读 `BALANCE.buffers`；T62.5 的“全村+本地+在途”三批总账使用契约批大小构造。
4. **选测矩阵同步**
   - `tools/test-matrix.json`：`economy-quick` 新增 `node tests/balance-contracts.mjs`，并增加 `^tests/balance-contracts\.mjs$` 映射，避免未知测试扩大选测。
   - `tools/test-plan.mjs` / `tests/test-plan.mjs`：为平衡契约增加严格 `resultOK`（必须 `BALANCE-CONTRACTS 7/7` 且 B1–B7 全在），并把过期的 `tool-coverage` 7/7 校验同步为当前 12/12。
5. **不改变游戏生产规则**：只修改测试与测试矩阵；`src/` 未动，构建产物不入库。合并远端 `5052a72` 时仅补了 `tests/core.mjs` 土地工具预检对新 UI 数据结构的兼容（`quickItems('land')` 不再携带内联 `actions`，改由浏览器场景覆盖“打开土地工具”按钮）。

## 实际结果

在 `0976e33` 构建的 `frosthold-threejs.html` 上：

| 测试 | 结果 |
| --- | --- |
| `tests/balance-contracts.mjs` | 7/7 |
| `tests/gather-speed.mjs` | 11/11 |
| `tests/work-progress.mjs` | 8/8 |
| `tests/lumber-speed.mjs` | 12/12 |
| `tests/mine-speed.mjs` | 10/10 |
| `tests/woodcutter-speed.mjs` | 10/10 |
| `tests/tool-wear-actions.mjs` | 12/12 |
| `tests/tool-coverage.mjs` | 12/12（0.84s） |
| `tests/economy-conservation.mjs --quick` | 68/68（1.9s） |
| `tests/economy-conservation.mjs`（完整） | 75/75 |
| `tests/test-plan.mjs` | 38/38 |
| `tests/core.mjs --serial-core` | **521/524**（约 190s，426 次 boot） |

合并最新主干 `5052a72` 后的原始复跑：上述聚焦测试全部通过，完整 `economy-conservation` 通过，`core --serial-core` 为 **521/524**（185.6s，426 次 boot），失败项是 T6.4a、T6.4 五年挑战、T9.5 狩猎小屋；在 `0976e33` 基线复跑为 **520/524**（旧 T9.2 还额外失败）。方向 02 本身把旧 T9.2 修到通过，未改生产规则。

### 合并后的根因修复（2027-01-01）

后续定位到三项失败来自 `924e979` 的林食单格上限（每树 0.75、每林格 1）：它未验证长期平衡，导致五年挑战种子 11 从 `pop 20 / won true / dry 0` 退化为 `pop 17 / won false / dry 56.35`。按 `docs/forest-food-capacity.md` 恢复并校准林食单格上限为每树 0.75、每林格 2（0.75/1 会破坏五年挑战），三个挑战种子均通过后更新 challenge golden；T9.5 夹具在每个观测批次前清空本季共享账本，只验证狩猎配方、夏冬一致与清林停产；T10.5 继续验证共享额度。合并后重建并回归：

| 测试 | 合并后结果 |
| --- | --- |
| `tests/balance-contracts.mjs` | 6/6 |
| `tests/gather-speed.mjs` | 11/11 |
| `tests/forest-food-visibility.mjs` | 4/4 |
| `tests/forest-food-capacity.mjs` | 7/7（每树 0.75、每林格 2，共享额度/陈旧票据/旧档） |
| `tests/wildlife-herd-contract.mjs` | 7/7（FC8–FC14 鹿群/栖息地/历史林猎兼容，已去重） |
| `tests/test-plan.mjs` | 40/40（含 `forest-food-capacity` 14/14 与挑战证据契约校验） |
| `tests/core.mjs` | **524/524**（180.4s，426 次 boot；含 T6.4a/T6.4 当前生存契约与历史参考、T9.2/T9.5/T10.5） |

`core.mjs` 的总耗时与基线相当，未测到加速；本改动的收益是删除 120 次交付循环、扩大 T10.1 组合覆盖、让调平衡不再被迫改机制测试，并恢复了被未验证林食上限破坏的挑战基线。

## 复现

```bash
cd /home/user/frosthold
node build.mjs                    # 修改 src 后需要；仅改 tests/tools 可跳过
node tests/balance-contracts.mjs
node tests/tool-coverage.mjs
node tests/gather-speed.mjs
node tests/work-progress.mjs
node tests/lumber-speed.mjs
node tests/mine-speed.mjs
node tests/woodcutter-speed.mjs
node tests/tool-wear-actions.mjs
node tests/economy-conservation.mjs --quick
node tests/test-plan.mjs
node tests/core.mjs
```

## 需要重点审查的位置与未解决风险

- `tests/core.mjs` T9.2/T10.1/T56.1/T62.x：改动集中在这些块；T9.2 用三个新局换取干净夹具（boot 数从 424 增到 426），但不再依赖前一局残留的工人状态。
- `tests/core.mjs` T10.1 只验证 `planMult()` 计划效率公式；真实执行、冻结覆盖与交付边界的测试仍在 `tests/tool-coverage.mjs`，不要把它当执行覆盖率测试。
- T9.5 夹具主动清空本季林食账本，只验证完整批次配方与清林停产；共享额度耗尽/部分批次由 T10.5 和 `tests/forest-food-visibility.mjs` 覆盖。
- 林食单格上限保留为每树 0.75、每林格 2；调整额度前必须先满足 `docs/forest-food-capacity.md` 中的三挑战种子与完整 core 门槛，不能只重录 golden。
- `tests/core.mjs` 土地工具预检：跟随远端新 UI 只检查图标/标签/计数/说明文案，不再检查已移除的 `actions` 字段；按钮行为由 `tests/scenarios/s45_unified_demolish.py` 浏览器场景验收。
- `treeSpecies` 出材、树苗季节长度仍未纳入 `BALANCE`；若后续要集中这些值，需要先通过公开 sim 读取或新增契约导出，不应直接猜。
- `src/12-p2-tools.js` 顶部注释仍写工具倍率“只乘产出”，与实际“只影响速度”不一致；生产代码本轮冻结，未改。

## 补充：住房床位单点化与契约测试

### 问题

“每栋民居 3 床”原先在源码有 3 套独立表达：

- `src/35-hud.js`：`popCap(){return 5 + houses * 3}` 字面量
- `src/20-villagers.js`：`HALL_BEDS=5, HOUSE_BEDS=3`
- `src/22-family.js`：`FAMILY_HOUSE_CAP = 3`
- 外加 `src/10-defs-buildings.js` / `src/11-p2-hooks.js` 的“人口上限 +3”文案。

第一次容量 3→4 变异实验（只改 3 个行为常量）实测新增 12 项失败：`verify_housing_r3` 5 项、`verify_family_r4` 3 项、`core` 4 项（含 T6.2 golden 轨迹漂移和 T10.3 容量门控）。这说明当时是“源码副本 × 测试副本”的线性放大，不是指数级；但每改一次平衡值都要人工追着测试改。

### 解决（合并 origin/main a9f66b9 之后）

远端已经先把住宅升级做成每栋容量模型（`house.beds=3`、`stoneHouse.beds=5`、`houseCapacity(b)` 按 `b.variant` 解析、`popCap(){return totalBeds()}`、`houseBeds()` 逐栋求和、升级施工状态与 `tests/house-upgrade.mjs`）。本次合并保留该架构，并在其上补齐单点与测试解耦：

- `src/10-defs-buildings.js`：保留每栋 `beds`、`houseCapacity(b)` 与石基改造逻辑；新增 `buildingDefs.house.desc` 由 `beds` 生成，石基描述继续由 `stoneHouse.beds` 生成，不再手写“+3/+5”。
- `src/20-villagers.js`：保留 `HALL_BEDS=5` 和 `HOUSE_BEDS=buildingDefs.house.beds` 作为派生别名；`houseBeds/assignHome/migrateHousingOccupancy` 全部按每栋 `houseCapacity(b)` 计床位（木屋 3、石基 5）。
- `src/22-family.js`：`FAMILY_HOUSE_CAP = HOUSE_BEDS`，与民居定义同源（不再单独写 3）；远端统一准入/家庭逻辑保留。
- `src/35-hud.js`：`popCap()` 使用 `totalBeds()`；`src/11-p2-hooks.js` 石基短描述直接复用生成后的 `buildingDefs.stoneHouse.desc`。
- `src/70-pages.js`：修复总览页住宅列表仍用 `HOUSE_BEDS` 显示石基住宅容量的遗漏，改为 `houseCapacity(b)`。
- `tests/balance-contracts.mjs`：`BALANCE.beds = { hall: 5, house: 3, stone: 5, dorm: 4 }`；B7 校验定义、描述、初始/木屋/石基变体/石基+木屋混合容量。
- 测试参数化：`tests/core.mjs` 的“重开恢复床位”、房屋预算文案（`+N 人`/安家粮/年耗粮）、T10.3 容量门控均按 `BALANCE.beds` 与公式推导；`tests/verify_housing_r3.mjs`、`tests/verify_family_r4.mjs` 的容量/总床位期望改读 `BALANCE.beds`；远端新增的 `tests/house-upgrade.mjs` 也改读 `BALANCE.beds`（原写死 8/10/13/5）。旧档迁移夹具跟随当前契约。
- 修复 `verify_family_r4` R4.6/R4.7 的夹具隔离：显式设置 `s.resources.tools = 20`，避免默认 `tools=0` 把宿舍幸福基线从 85 拉到 65。
- `tools/test-plan.mjs` 与 `tests/test-plan.mjs` 的 `balance-contracts` 严格校验保持 7/7（B1–B7）。

### 结果

正常值构建（83 modules）后：

| 测试 | 结果 |
| --- | --- |
| `tests/balance-contracts.mjs` | 7/7（B7 通过） |
| `tests/verify_housing_r3.mjs` | 40/40 |
| `tests/verify_family_r4.mjs` | 44/44 |
| `tests/house-upgrade.mjs` | 通过 |
| `tests/economy-conservation.mjs --quick` | 70/70 |
| `tests/economy-conservation.mjs`（完整） | 76/77（EC3.3 既有场景覆盖失败，见风险） |
| `tests/test-plan.mjs` | 40/40 |
| `tests/challenge-contracts.test.mjs` | 6/6 |
| `tests/core.mjs --serial-core` | 524/524（约 187 秒） |

合并后同一口径变异（只改 `src/10-defs-buildings.js` 中 `house.beds` 3→4，并同步契约 `BALANCE.beds.house=4`，石基仍 5，重建后）：

- `balance-contracts` 7/7、`verify_housing_r3` 40/40、`verify_family_r4` 44/44、`house-upgrade` 通过
- `core --serial-core` 522/524（干净基线 524/524）：新增失败为 **T6.2**（三年确定性模拟 golden 快照，人口轨迹变化）与 **T6.4a**（无人值守挑战策略五年生存结果随人口轨迹变化），不是容量断言
- 对比第一次变异的 12 项新增失败，降到 2 项需要人工审阅的玩法基线；没有单元/集成容量测试再因床位变化而失败
- 该变异在合并 `origin/main`（含 ea84b51 的挑战契约拆分）之后复测；此前一版结果（T6.2 + T6.4a + T6.4 三项）中的 T6.4 历史 golden 已被远端改为独立契约

### 复现与审查风险

```bash
cd /home/user/frosthold/_worktrees/ui-quick-wins
node build.mjs
node tests/balance-contracts.mjs
node tests/verify_housing_r3.mjs
node tests/verify_family_r4.mjs
node tests/house-upgrade.mjs
node tests/test-plan.mjs
node tests/economy-conservation.mjs --quick
node tests/core.mjs --serial-core
```

- 改木屋/石基床位只需改 `src/10-defs-buildings.js` 中对应 `beds` 与 `tests/balance-contracts.mjs` 的 `BALANCE.beds.house/stone`；其余容量逻辑与测试由每栋解析/契约推导。
- **家庭语义风险（未改）**：`22-family.js` 的 `familyPopCap/familyHouseBeds/familyTotalBeds` 仍按 `familyCompletedHouses().length * FAMILY_HOUSE_CAP` 汇总，而 `FAMILY_HOUSE_CAP` 跟随木屋床位 3；家庭模式下石基住宅的 5 床物理容量仍被按每户 3 床计，且 `FAMILY_MAX_CHILDREN=1` 使家庭户最多 3 人、多出的 2 床闲置。这是远端既有家庭模型语义，本次没有改动；若要家庭模式也吃满 5 床，需要单独设计多户/多人入住规则并用 `houseCapacity(b)` 汇总。
- **Golden 必须人工确认**：T6.2 是整段确定性模拟 golden 快照，T6.4a 是五年无人值守挑战策略结果；容量变化会改变人口轨迹与结局，必须根据设计意图人工确认后决定是否重录，不能自动改写期望。
- **合并后既有失败**：完整 `tests/economy-conservation.mjs` 为 76/77，EC3.3 因覆盖场景未出现狩猎调用（`byType` 无 `hunter`）失败；在 `origin/main`（a9f66b9）原样基线上实测结果相同（76/77、同一失败），不是本次床位改造引入；快速档 70/70 与 core 524/524 均通过。
- `experiments/r10-economic-snapshot.mjs` 仍有历史报告用的“床位常量=3/5”快照校验，未接入 `tools/test-matrix.json`；改容量时该报告需要同步更新并重生成 `docs/r10-economic-snapshot.md`。
- 远端新增的 `tests/house-upgrade.mjs` 目前未接入 `tools/test-matrix.json` / test-plan 默认套件；本次已手工运行通过并参数化，建议后续接入选测矩阵。

## 补充：下一批相似硬编码审计（2027-01-01，仅隔离实验）

在床位改造合并且同步 `origin/main` 后，对同类“改一个平衡值 → 多处源码副本/文案/测试断言跟着改”的风险做只读审计，并在独立临时 worktree 里做单点变异测量（不改主分支生产代码）：

| 候选 | 源码位置/重复情况 | 实测单点变异 | 结论 |
| --- | --- | --- | --- |
| **仓容**（堆场 270 / 粮仓 120 / 仓库 30） | `src/35-hud.js` 三个 `const`，但 `src/10-defs-buildings.js`、`src/11-p2-hooks.js`、`src/21-storage-market.js` 在描述/短文案/按钮页重复写 120/+30；测试 `tests/core.mjs` 约 19 处、`verify_market_r4.mjs` 约 20 处、`verify_market_r5.mjs` 约 19 处出现相关字面量 | 隔离 worktree 只改 `granaryCapacity=120→150`，重建后 `core --serial-core` **519/524（5 项失败）**：Food uses closer granary、Occupied storage cannot be demolished、Autumn batch reserves/credited、T51.1；`verify_market_r4/r5` 另有大量 270/300/120/30 断言会失败；`test-plan`/`house-upgrade`/`verify_family_r4` 不受影响 | **最接近床位问题，优先做**：在 `buildingDefs.granary/barn` 增加单点容量字段，派生 `granaryCapacity/barnCapacity/storageCapacity` 和所有描述；`BALANCE.storage` 增加 `{depot,granary,barn}`；把 core 与 market r4/r5 的容量期望改由契约/初始快照推导 |
| **住宅取暖**（木屋 0.036/s、议事厅 0.06/s、宿舍 0.048/s、保温系数、冬季 90s 与柴垛容量） | `buildingDefs` 单点定义基础热负荷，但 `dorm.heatBase=0.048` 在 `50-world-step.js` 另写；`BALANCE` 无取暖契约；测试 `core T8/T64`、`heating-fuel`、`verify_housing_r3 R10.8`、`house-upgrade` 写死 0.036/0.06/0.012/5.4/6/4/4/6 等 | 隔离 worktree 只改 `house.heatBase=0.036→0.05`，重建后 `verify_housing_r3` 2 项失败、`house-upgrade` 1 项失败（`capacity(house)===4`）、`core --serial-core` 523/524（T64.1 柴垛容量 6/4/4/6 失败）；`heating-fuel` 未失败是因为只改了木屋、未改议事厅 0.06 | **第二优先**：增加 `BALANCE.heat`（各住宅 `heatBase/insulation` 或至少 `winterSeconds`）并让 T64/heating-fuel/house-upgrade 由公式推导容量与库存期望；同时保持 T8 的“按热负荷扣柴”语义测试独立 |
| **建筑造价与相关文案** | 实际造价在 `buildingDefs.*.cost` 有多处分模块定义；`src/12-p2-tools.js`、`12b-stone.js`、`18-tailor.js`、`19-bakery.js`、`21-school.js`、`21-storage-market.js`、`22-family.js`、`23-trade.js`、`49-economy.js`、`69-mobile-tools.js`、`70-pages.js` 等约 18 个源码文件、56 行硬编码“20 木/30 木/12 石”等按钮与文案；测试 `core T46/T57`、`verify_school_r4`、`verify_trade_r5` 等写死具体造价 | 未跑变异（范围偏大） | 造价本体已有单点，主要风险是文案与断言重复；建议先把按钮/CTA/建筑短描述改为从 `buildingDefs.cost` 生成，再按需参数化 3~4 个建筑定义测试 |
| **市集覆盖/加成**（半径 8、产出 +5%、营养 +5%） | `21-storage-market.js` 顶部常量单点，但同文件描述/生产说明重复写“半径 8/5%”；测试 `verify_market_r4` 写死 1.05/8 格边界 | 未跑变异 | 规模较小，可在做仓容时顺手把描述改为插值；测试改读契约或 `marketCoverage()` 暴露的 radius |
| **食物/季节/农田节奏**（rationRate 0.035/0.018、季长 90、成熟 90 等） | `GRAIN_PROCESS`、`FARM_SEASON_SECONDS`、`cropDefinitions` 已是源码单点；但 `core T9.6/T10.4`、`r10-farm-impl.test.mjs` 等硬编码 0.035/90，且大量 golden/五年挑战快照随人口与季节轨迹变化 | 未跑变异 | 更多属于确定性模拟基线与玩法快照，改造收益低于仓容/取暖，且必须人工确认 golden，不建议作为下一刀 |
| **家庭/宿舍参数**（宿舍 12%/户、幸福上限 24、配对 6s、生育 14s、家庭儿童上限 1） | `22-family.js` 顶部一组常量；`BALANCE` 目前只覆盖 `dorm` 床位；`verify_family_r4`/`verify_people_r5` 写死 61/73、12/24 等 | 未跑变异 | 若后续触发家庭平衡调整再做契约；涉及玩法语义，改动前需要单独确认 |

审计结论：**下一刀建议做“仓容”**，结构与床位最像（生产常量 + 描述副本 + 多个独立测试写死 270/120/30/300/390），而且已有可复现的变异数字作为验收基线；取暖作为第二个小步紧随其后。

## 测试去重扫描

针对重复测试新增只读扫描标准：`node tools/dedupe-scan.mjs`（`npm run test:dupes`），判定级别、复核流程和归属规则见 `docs/test-dedup-standard.md`。当前已识别声明扫描 `blocking=0`（仅标题身份冲突阻断）；同文件/跨文件回调体重复和相似度只报 `REVIEW`，不自动删除，也不代表语义重复。`tests/test-plan.mjs` 增加对应契约校验（46/46）。

## 仓储容量单点化与平衡契约（2027-01-01）

### 改动

- **生产配置单点**：`src/10-defs-buildings.js` 为 `granary` / `barn` 增加 `storageCapacity`（120 / 30），粮仓与仓库的长描述由该字段生成；仓库描述从“食物上限与中央堆场可用空间 +30”修正为“新增独立食物仓，增加全村总仓容 +30”，不再声称扩中央堆场本身。合并 `origin/main` 的“粮仓原地扩容至高架粮仓（+50%）”并行功能时，保留该升级链路：粮仓变体容量仍由同一定义 `granaryCapacity` 经 `granaryCapacityFor(variant)` 派生（120→180），没有另写容量副本。
- **文案派生**：`src/11-p2-hooks.js` 的建造短描述、`src/21-storage-market.js` 的仓库页新行说明、检视面板/仓容计算全部从定义或 `storageCapacity()` 派生；`src/35-hud.js` 的 `granaryCapacity/barnCapacity` 改为定义别名，`depotFoodCapacity=270` 保留为中央堆场唯一聚落配置。
- **边界语义**：`storageCapacity(b)` 只认 `barn`（`buildingDefs.barn.storageCapacity`）与 `granary`（基础容量或升级变体，由 `granaryCapacityFor` 派生），未知/缺失类型返回 `0`（原实现会对任意非 barn 类型回退粮仓容量）；已核对全部调用方只传 `granary/barn/null`，`tests/verify_market_r4.mjs` R4.1e 锁定该边界。
- **独立测试契约**：`tests/balance-contracts.mjs` 新增冻结的 `BALANCE.storage = { depot: 270, granary: 120, barn: 30 }`，新增 **B9** 检查生产定义、`foodCap()` 总容量（仅完工仓计入）、仓库/粮仓用户可见描述与建造页说明一致；`tests/test-plan.mjs` / `tools/test-plan.mjs` 的平衡收据同步为 **9/9、B1–B9**。
- **测试重构**：
  - `tests/core.mjs` 引入 `const STORAGE = BALANCE.storage`，把仓容断言、满仓/临界夹具（T9.6、T10.4、T35–T39、T51.1、T55.1、T58.1、T62.2、T62.12、旅商回滚 T52.1/T52.2 等）改为由独立契约与局部场景输入推导；历史档迁移 T47 等固定存档夹具保持原值，不机械替换。
  - `tests/verify_market_r4.mjs` 的 270/300/30/214 等推导改为契约值 + 场景初始库存；`tests/verify_market_r5.mjs` 的 lot 入库测试改为 **容量-1 / 等于容量 / 容量+1 / 超量批次** 四档边界（barn 与 granary 各跑），并保留旧档超存不丢失、缺失 barn 存量不重分摊、拆除守卫、检视面板仓容等独立机制。
  - 非仓容数字（如 `baseFood=200`、桶/面粉加工批量、固定旧档快照）保留为场景输入或机制数值，不冒充契约。

### 验证结果（当前主线基线 + 本次改动）

| 测试 | 结果 |
| --- | --- |
| `tests/balance-contracts.mjs` | 9/9（B9 通过） |
| `tests/verify_market_r4.mjs` | 28/28 |
| `tests/verify_market_r5.mjs` | 29/29 |
| `tests/test-plan.mjs` | 49/49（合并远端新增测试后） |
| `tests/granary-upgrade.mjs` | 通过（120 → 180；并行合并功能回归） |
| `tests/economy-conservation.mjs --quick` | 70/70 |
| `tests/material-conservation.mjs` | 27/27 |
| `tests/persistence-farm-plan.mjs` | 7/7（合并远端测试） |
| `tests/core.mjs --serial-core` | 524/524（合并后实测 341 秒，与 3 个变异并行；单跑约 220 秒） |
| `tests/economy-conservation.mjs`（完整） | 76/77（既有 EC3.3：覆盖场景无 hunter 调用，与本次改动无关） |

### 隔离单点变异（两阶段，均使用独立 `/tmp` worktree；以下为合并 `origin/main` 后 `7f245cd` 基线复测）

| 变异 | 仅改生产配置 | 同步 `BALANCE.storage` 后 |
| --- | --- | --- |
| 粮仓 120 → 150 | `BALANCE-CONTRACTS 8/9`：B9 失败（granary definition capacity 150 !== 120），独立契约识别未认可参数变化 | balance 9/9、r4 28/28、r5 29/29、granary-upgrade 通过（150 → 225，变体仍随基础容量派生）、core 524/524 |
| 仓库 30 → 45 | `BALANCE-CONTRACTS 8/9`：B9 失败（barn definition capacity 45 !== 30） | balance 9/9、r4 28/28、r5 29/29、granary-upgrade 通过（120 → 180）、core 524/524 |
| 中央堆场 270 → 300 | `BALANCE-CONTRACTS 8/9`：B9 失败（initial depot only capacity 300 !== 270） | 首次 core 522/524（T52.1/T52.2 仍用固定 195 面粉隐含“剩余 10 < 交易 12”），把 T52 夹具改为 `STORAGE.depot - (5+50) - 10 - 2`（保持剩余 2 < 12 的机制条件）后合并基线 **core 524/524**；balance 9/9、r4 28/28、r5 29/29、granary-upgrade 通过 |

- 三组变异在当前默认模拟轨迹上均无 golden/T6 失败；**这不代表改仓容不会改变经营结果**：当玩法开始大量建造粮仓/仓库时仍需单独评估经济平衡与历史 golden，不自动重录。
- 本轮只改仓容配置/契约/测试，不改默认容量（270/120/30）、建筑造价、生产配方、仓储玩法、运输系统，也不新增配置框架；住宅取暖作为下一项独立任务。

### 复现

```bash
cd /home/user/frosthold/_worktrees/ui-quick-wins
node build.mjs
node tests/balance-contracts.mjs       # 9/9
node tests/verify_market_r4.mjs        # 28/28
node tests/verify_market_r5.mjs        # 29/29
node tests/test-plan.mjs               # 49/49
node tests/economy-conservation.mjs --quick  # 70/70
node tests/material-conservation.mjs   # 27/27
node tests/core.mjs --serial-core      # 524/524，约 3–4 分钟
```

单点变异复现：在临时 worktree 修改 `src/10-defs-buildings.js` 的 `granary/barn.storageCapacity` 或 `src/35-hud.js` 的 `depotFoodCapacity` → `node build.mjs` → `node tests/balance-contracts.mjs` 应出现 B9 失败；再只同步 `tests/balance-contracts.mjs` 的 `BALANCE.storage` 对应字段并重跑上述仓储/核心测试即可验证其余机制断言无需改动。

### 未解决风险

- `depotFoodCapacity` 仍是 `35-hud.js` 中的单点聚落常量，没有归入 `buildingDefs`（它不是建筑）；由 `BALANCE.storage.depot` 的 B9 独立校验，后续若做存档/多聚落配置需再决定归属。
- `tests/verify_market_r4.mjs` / `tests/verify_market_r5.mjs` 仍未接入默认 `tools/test-matrix.json` 选测矩阵（沿用历史状态），本次没有扩展测试基础设施；建议后续单独接入（远端已把 `tests/granary-upgrade.mjs` 接入）。
- 并行合入的粮仓扩容比例仍写作 `granaryUpgrade.capacityBonusPct=50` 且 `tests/granary-upgrade.mjs` 按 `base*1.5` 动态校验；若后续调整扩容比例，需要把该比例纳入新的平衡契约（本轮未改远端升级功能）。
- `docs/r10-economic-snapshot.md` 中的仓库/粮仓说明仍是旧文案快照，未重新生成。
- 完整 `tests/economy-conservation.mjs` 的 EC3.3 失败是既有场景覆盖问题（未出现 hunter 调用），不是本轮回归。
