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
| `tests/forest-food-capacity.mjs` | 14/14（每树 0.75、每林格 2；FC8–FC14 覆盖默认鹿群/历史林猎兼容） |
| `tests/test-plan.mjs` | 39/39（保留 `forest-food-capacity` 14/14 校验） |
| `tests/core.mjs` | **524/524**（178.2s，426 次 boot；包含 T6.4a/T6.4/T9.2/T9.5） |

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

“每栋民居 3 床”在源码有 3 套独立表达：

- `src/35-hud.js`：`popCap(){return 5 + houses * 3}` 字面量
- `src/20-villagers.js`：`HALL_BEDS=5, HOUSE_BEDS=3`
- `src/22-family.js`：`FAMILY_HOUSE_CAP = 3`
- 外加 `src/10-defs-buildings.js` / `src/11-p2-hooks.js` 的“人口上限 +3”文案。

第一次容量 3→4 变异实验（只改 3 个行为常量）实测新增 12 项失败：`verify_housing_r3` 5 项、`verify_family_r4` 3 项、`core` 4 项（含 T6.2 golden 轨迹漂移和 T10.3 容量门控）。

### 解决

- `src/10-defs-buildings.js` 顶部单点定义 `const HALL_BEDS=5, HOUSE_BEDS=3;`；民居/石基住宅描述改为插值生成。
- `src/20-villagers.js` 删除重复常量；`src/22-family.js` 的 `FAMILY_HOUSE_CAP = HOUSE_BEDS`；`src/35-hud.js` 的 `popCap()` 改用 `HALL_BEDS + houses * HOUSE_BEDS`；`src/11-p2-hooks.js` 石基短描述改用 `HOUSE_BEDS`。
- `BALANCE.beds = { hall: 5, house: 3, dorm: 4 }`；B7 校验初始 `popCap`、家庭 `houseCap/dormCap`、两类住宅描述，以及建 1~2 栋民居后的容量。
- 测试参数化：`tests/core.mjs` 的“重开恢复床位”、房屋预算文案（`+N 人`/安家粮/年耗粮）、T10.3 容量门控均按 `BALANCE.beds` 与公式推导；`tests/verify_housing_r3.mjs`、`tests/verify_family_r4.mjs` 的容量/总床位期望改读 `BALANCE.beds`，旧档迁移夹具跟随当前契约。
- 修复 `verify_family_r4` R4.6/R4.7 的夹具隔离：显式设置 `s.resources.tools = 20`，避免默认 `tools=0` 把宿舍幸福基线从 85 拉到 65（此前规则组 R4.7 期望 61 实际 41 的既有失败）。
- `tools/test-plan.mjs` 与 `tests/test-plan.mjs` 的 `balance-contracts` 严格校验从 6/6 升到 7/7。

### 结果

正常值构建（83 modules）后：

| 测试 | 结果 |
| --- | --- |
| `tests/balance-contracts.mjs` | 7/7（B7 通过） |
| `tests/verify_housing_r3.mjs` | 40/40 |
| `tests/verify_family_r4.mjs` | 44/44 |
| rules 组其余 8 个脚本 | 全通过 |
| 其他聚焦契约测试 | 全部通过（同前） |
| `tests/economy-conservation.mjs --quick` | 68/68 |
| `tests/economy-conservation.mjs`（完整） | 75/75 |
| `tests/test-plan.mjs` | 38/38 |
| `tests/core.mjs --serial-core` | 521/524（仅基线既有 T6.4a/T6.4/T9.5 失败） |

第二次同一口径变异（只改单点 `HOUSE_BEDS=4` + 契约 `BALANCE.beds.house=4` 后重建）：

- `balance-contracts` 7/7、`verify_housing_r3` 40/40、`verify_family_r4` 44/44
- `core --serial-core` 520/524：新增失败只剩 **T6.2 golden 轨迹漂移** 1 项，其余 3 项是原有基线失败
- 对比第一次变异的 12 项新增失败，降到 1 项（有意保留的模拟快照）

### 复现与审查风险

```bash
cd /home/user/frosthold/_worktrees/ui-quick-wins
node build.mjs
node tests/balance-contracts.mjs
node tests/verify_housing_r3.mjs
node tests/verify_family_r4.mjs
node tests/test-plan.mjs
node tests/core.mjs --serial-core
```

- 改床位只需要同时改 `src/10-defs-buildings.js` 的 `HOUSE_BEDS` 和 `tests/balance-contracts.mjs` 的 `BALANCE.beds.house`；其余源码和测试由单点/契约推导。
- **家庭语义风险**：`FAMILY_HOUSE_CAP` 现在等于 `HOUSE_BEDS`，但 `FAMILY_MAX_CHILDREN=1` 意味着家庭户仍最多 2 成人+1 儿童=3 人；若把床位升到 4，家庭模式下第 4 张床不会被家庭户使用，需单独审查是否允许二孩或保留空床。
- **Golden 必须人工确认**：T6.2 golden 不是硬编码容量断言，而是整段确定性模拟快照；容量变化会改变人口轨迹，必须根据设计意图重录，不能自动改写期望。
- `experiments/r10-economic-snapshot.mjs` 仍有历史报告用的“床位常量=3/5”快照校验，未接入 `tools/test-matrix.json`；改容量时该报告需要同步更新并重生成 `docs/r10-economic-snapshot.md`。
