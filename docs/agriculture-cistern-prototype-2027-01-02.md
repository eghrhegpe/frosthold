# 农业集约化实验原型 2：水井原地升级为蓄水井

日期：2027-01-02
正式保留基线：`5317719`（用户 2027-01-02 确认正式保留蓄水井升级，4 石升级成本暂不调整；后续外观与索引提交基于 `origin/main` `3b12eca`）
分支：`exp/irrigation-cistern-2027-01-02`
性质：已正式保留的生产实现 + 32 人合法存档四臂对照。半径 5 格、升级 4 石固定为本轮基线参数；四臂数值仅来自 seed77 单存档，不承诺普适最优。

## 问题

上一轮水井原型验证了“水井提供可灌溉资格、现有农民夏季逐畦灌溉、作物批次标记 ×1.5 产量”。本轮要回答：不增加新建筑类型的前提下，让普通水井原地升级为 `1×1`、零固定岗位、服务半径 `3 → 5` 的蓄水井，是否能复用现有升级与变体机制，并观察它与“多建一口普通水井”在成本、占地、覆盖、灌溉劳动和秋收上的差别。

本轮范围严格限制为：**不做水渠、提水设施、水资源库存、新的产量倍率**；灌溉工时、工具磨损公式、作物产量倍率（已灌溉 ×1.5）均保持不变。

## 实现

- 新增蓄水井升级：`upgradeWell`，标签「蓄水井」，变体 `well/cistern`（`upgradeOnly`，不可直接建造），成本 `4 石`，占地仍 `1×1`，固定岗位仍 `0`。
- 水井覆盖半径不再读全局常量：`irrigationRadiusFor(well)` 对普通水井返回 `3`，对 `well/cistern` 返回 `5`；`wellCoversField` 使用该半径。`IRRIGATION_RADIUS=3` 仍保留为一级半径/理论常量，`p2.irrigation` 新增 `storageRadius:5`、`upgradeCost:{stone:4}`、`upgrade`、`irrigationRadiusFor`。
- 复用既有升级流程：`buildingUpgrades.well` 与 `buildingUpgradeActions` 注册；`buildingUpgrade(b)` 对水井按 `b.variant` 判断（普通井可升级，蓄水井不可再升级）；`buildingUpgradeEffect/Rows` 增加“灌溉半径 3 → 5 格（灌溉工时与产量倍率不变）”。
- 升级期间：`finishBuildingUpgrade` 完工前旧建筑仍是普通水井，继续提供半径 3 覆盖；完工后同一建筑改为 `variant='cistern'`，立即启用半径 5，不新建建筑、不换 ID、不换占地。
- 停用/拆除：`irrigationYieldMult` 只看作物批次 `crop.irrigated===true`；升级、停用或拆除水井都不会清除已完成的灌溉标记。
- 外观：`src/buildings/civic/well.js` 新增 `storageWellModel`，为低矮石砌蓄水槽（降低池壁、扩大水面、连续低石压顶、前侧石砌出水口与槽内可见水），后侧横梁增加圆柱形辘轳、深色绳索卷、垂绳与悬在水面上的木桶；与普通水井（圆井圈+双木柱+坡屋顶）一眼可分，也不再像带城垛的防御建筑。模型在 1×1 占地内（四向包围盒 ≤ 0.48 格、最高 0.75 格），预览器 332 三角面 vs 普通井 144 三角面。
- 检查面板/HUD/建造提示改按当前水井半径查询；建造卡片说明可花 4 石升级为蓄水井、半径扩大到 5 格。
- 独立建筑预览器补充 `well` 基础定义与 `cistern` 变体（只读展示，不入游戏注册表），新增截图与 smoke 校验。

改动文件：

| 文件 | 内容 |
| --- | --- |
| `src/10-defs-buildings.js` | `WELL_CISTERN_VARIANT`、水井升级判定、半径 3→5 的升级效果/表格 |
| `src/16-irrigation.js` | 蓄水井升级定义与变体注册、`irrigationRadiusFor`、覆盖查询改用等级半径、描述与 `p2.irrigation` 导出 |
| `src/buildings/civic/well.js` | `storageWellModel` 石砌蓄水槽外观与变体分支 |
| `src/31-site-inspector.js` / `src/35-hud.js` / `src/33-build-advice.js` | 水井检查/HUD/建造事实按当前半径显示并标识蓄水井 |
| `tools/building-viewer/app.js` / `tests/building_viewer.py` | 预览器补充 well 定义与 cistern 变体、smoke 校验 |
| `tests/agriculture-cistern.mjs`（新增） | 8 条蓄水井原型测试（C1–C8） |
| `tools/test-matrix.json` | `fields` 组加入新测试（seconds 32→33，覆盖项补充蓄水井） |
| `experiments/irrigation-cistern-schemes.mjs`（新增） | 32 人合法存档四臂全年对照脚本 |
| `experiments/fixtures/irrigation-cistern-2027-01-02.json` | 原始结果（逐季工时、收获事件、升级采样、覆盖日志） |
| `docs/assets/agriculture-cistern-2027-01-02/` | 普通水井/蓄水井预览器截图与并排对比图（最新低池壁+辘轳版） |
| `docs/agriculture-cistern-prototype-2027-01-02.md`（本文） | 说明、实验、复现与交接 |

## 正式保留结论

- **正式保留**：普通水井 → 蓄水井原地升级进入生产主线，升级成本维持 **4 石**，半径 3→5、1×1、零固定岗位、灌溉工时/工具磨损/×1.5 产量倍率不变。`5317719` 登记为正式水井升级基线；四臂实验原始结果保留在 `experiments/fixtures/irrigation-cistern-2027-01-02.json` 与研究索引。
- **玩家价值来自生产组织方式变化，而非单纯数值加成**：同为 8 石投入，蓄水井在 seed77 对照中实际覆盖 15→19 畦（+26.7%）、建设劳动 107.5→85.9 人秒（−20.1%）、井占地 2→1 格（−50%）、秋收 316→326（+10 粮）；同时把春播/秋收峰值劳动转移到夏季窗口，减少开垦新地需求。该结论为单存档条件性证据，不外推为所有布局的固定收益。
- **后续节奏**：不再专门花时间调整蓄水井数值，未来在正常经营实验中顺便积累不同布局/人口的数据；提水水车、水渠、肥料设施留待 F4 河道地图集成后按路线研究。GA16、GA20、SN9 与选测耗时漂移作为独立基线问题处理，不与水井平衡混合。

## 存档对照实验

- 输入：`experiments/fixtures/warehouse-fixture-seed77-12y.json`（seed 77，32 人、32 畦、第 13 年春开始，木 192/石 10/工具 20，`toolWear=32`）。
- 方法：从同一存档分别 boot 四个臂，只通过公开 GameAPI 执行合法操作；默认工作选项不变（`farmReserve` 关闭）。不注入资源、不改初始库存。
- 三方案 + 无井对照：
  - `no_well`：不建井（对照）。
  - `single_well`：在 `(-2,7)` 建 1 口普通水井。
  - `upgraded_cistern`：同一位置建 1 口普通水井，等其完工后调用 `upgradeWell` 原地升级为蓄水井。
  - `two_wells`：在 `(-2,7)`、`(-2,-3)` 各建 1 口普通水井。
- 运行：每 `0.05s` 步进，跑满 360 秒（第 13 年春 → 第 14 年春初）；确定性可复现。合并最新 `origin/main`（含 `86db467` 市集搬运手推车改动）后重新跑过，本轮四臂数字与合并前一致；数值随上游劳动力 AI 变化，以 JSON 为准。

### 总览（实际结果）

| 方案 | 名义成本 | 实际立即扣石 | 井占地 | 夏季开始覆盖畦 | 夏季完成灌溉畦 | 秋收总量 | 秋收 Δ vs 无井 | 年末 grain | grain Δ | 完工/升级 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 无井对照 | 0 | 0 | 0 | 0 | 0 | 256 | 0 | 180.1 | 0 | — |
| 普通水井（1 口） | 2 木 + 4 石 | 4 | 1 | 9 | 8 | 272 | +16 | 195.6 | +15.5 | 春 37.5s 完工 |
| 升级蓄水井（1 口） | 2 木 + 8 石 | 8 | 1 | 19 | 19 | 326 | +70 | 252.0 | +71.9 | 春 37.5s 建井，春 66.1s 升级完工；半径 5 |
| 增建普通井（2 口） | 4 木 + 8 石 | 8 | 2 | 15 | 15 | 316 | +60 | 240.1 | +60.0 | 春 35.2s / 61.5s 先后完工；各半径 3 |

说明：

- `grain` 为年末（第 14 年春初）粮仓原粮；秋收总量按收获事件累加。普通井臂与蓄水井臂的秋收单畦产量分别精确符合 `12 = 8 × 1.5`（灌溉）和 `8`（未灌溉）。
- 名义木耗按建筑定义计（每口井 2 木）；木料在建造流程中作为工地材料配送，不在 API 下单瞬间从 `resources.wood` 直接扣除，所以脚本的“立即扣石”列只统计真实即时的石料变化（4 / 8 / 8），木耗由成本定义与工地材料需求记录。石料开始 10，三方案分别剩 6 / 2 / 2，未出现石料收入干扰。
- 同一 32 畦存档的既有农田集中在 `x∈[-3,1], z∈[-2,6]`，因此半径 5 的实际覆盖是 19 畦，不是理想连续耕地的理论 80 畦；普通井在同位置覆盖 9 畦。
- 普通井单井臂出现出勤波动：夏季末只播种 31 畦、秋季只收获 30 畦（覆盖田 27 未收获，另有 1 块非覆盖田未收）；这块地不是被井阻挡（增建两井臂在同一位置建井仍收满 32 畦）。因此它的 +16 不是纯覆盖收益，按已收畦均产看：普通井 272/30=9.07，蓄水井 326/32=10.19，两井 316/32=9.875，无井 256/32=8.0。
- 蓄水井 vs 增建第二口井（同为 8 石）：**少 2 木、少占 1 格地、春施工少 21.6 人秒（85.9 vs 107.5），换来多覆盖 4 畦（19 vs 15）、秋收多 10 粮、年末 grain 多 11.9**。代价是夏季灌溉劳动从 218.35 增至 271.95 人秒（+53.6，因为多灌 4 畦），以及工具磨损上升（见下）。

### 升级过程（蓄水井臂）

- 普通井于 `t=4357.45` 完工（春季开始后 37.45 秒），同刻合法 `upgradeWell` 开始；`t=4386.10` 完工（春季开始后 66.10 秒），施工耗时 **28.65 秒**，与新建一口井的施工人秒增量一致。
- 施工期间每 5 秒采样：`radius=3`、`coveredFields=9`、`coveredBeds=9`，证明升级期间维持一级覆盖；完工瞬间 `radius=5`，覆盖变为 19 畦。
- 夏季于 `t=4410.00` 开始，升级在夏季前约 23.9 秒完成，因此本季完整享受半径 5。升级期间覆盖日志、采样和施工后状态都写入结果 JSON。

### 春季施工与夏季劳动（人秒）

| 方案 | 春季施工 | 夏季灌溉 | 夏季磨粉 | 夏季搬运 | 夏季生产 | 夏季闲置 | 夏季总人秒 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 无井对照 | 28.65 | 0 | 54.85 | 1640.25 | 1088.4 | 96.5 | 2880 |
| 普通水井（1 口） | 57.3 | 107.5 | 35.65 | 1463.15 | 1090.35 | 183.3 | 2880 |
| 升级蓄水井 | 85.9 | 271.95 | 20.2 | 1401.9 | 1038.65 | 147.3 | 2880 |
| 增建普通井（2 口） | 107.5 | 218.35 | 15.15 | 1566.35 | 968.6 | 111.55 | 2880 |

- 全季总人秒固定为 32 人 × 90 秒 = 2880；灌溉不是免费吸收闲置：蓄水井臂夏季灌溉 271.95 人秒，约占夏季总劳动 9.4%，通过压缩磨粉、搬运、生产与闲置完成。
- 覆盖 19 畦、每畦标准灌溉 12 秒 = 228 人秒纯作业，其余约 44 人秒为到岗/等待；实际完成 19/19 覆盖畦。

### 工具磨损（点）

| 方案 | 全工作总磨损 | Δ vs 无井 | `field:irrigate` 磨损 | 灌溉畦数 |
| --- | ---: | ---: | ---: | ---: |
| 无井对照 | 255.28 | 0 | 0 | 0 |
| 普通水井（1 口） | 261.60 | +6.32 | 10.67 | 8 |
| 升级蓄水井 | 280.38 | +25.10 | 25.33 | 19 |
| 增建普通井（2 口） | 267.46 | +12.18 | 20.00 | 15 |

- 灌溉单独磨损约每畦 1.333 点（12 秒作业），蓄水井多灌 4 畦因此比两井臂多约 5.33 点农事磨损；总磨损差值还包含其他工作分配波动，不能只用总额比较工具消耗。
- 本轮没有改动灌溉工时、工具覆盖公式或产量倍率；19 畦较 15 畦更耗灌溉劳动与工具，是“更多覆盖”的直接代价。

## 复现与交接

```bash
cd /home/user/frontier-tool-model
node build.mjs
node tests/agriculture-cistern.mjs
node tools/research-index-check.mjs
node experiments/irrigation-cistern-schemes.mjs
# 输出 experiments/fixtures/irrigation-cistern-2027-01-02.json

# 外观预览（需本地 Playwright）
node tools/build-viewer.mjs
python3 tests/building_viewer.py
python3 tests/building_viewer.py --shot well docs/assets/agriculture-cistern-2027-01-02/well-base.png
python3 tests/building_viewer.py --shot well --variant cistern docs/assets/agriculture-cistern-2027-01-02/well-cistern.png
```

- 实验只依赖本地 Node 22，无浏览器、无网络；`experiments/irrigation-cistern-schemes.mjs` 的 `sourcePatch` 仅注入收获事件探针，锚点找不到会 fail closed，不进入 `src/`。
- 测试文件 `tests/agriculture-cistern.mjs` 覆盖：C1 定义/变体/半径/成本/常量；C2 3 格边界与 4~5 格仅蓄水井覆盖、未完工/停用/移除无效；C3 升级元数据 3→5 与工时/产量不变；C4 GameAPI 合法升级扣 4 石、施工期半径 3、完工半径 5 且不新建建筑；C5 石料不足/未完工/停用/已升级/直接建变体拒绝；C6 施工中存档读档恢复升级进度并继续完工；C7 升级/停用/拆除不撤销已完成灌溉且农田动作仍走原执行器；C8 变体模型入口与 `makeBuilding` 身份。

## 本次测试结果

已通过：

- `node tests/agriculture-cistern.mjs`：**8/8 passed**
- `node tests/core.mjs`：**530/531 passed**（432 fresh sims，约 136 秒；唯一失败 `T9.1` 已在 `origin/main` `3b12eca` 独立 worktree 复现同样失败，属上游矿场有限储量提交的既有失败，本轮不修）
- `node tests/core.mjs --fields`：通过（上一轮记录）
- `tests/agriculture-irrigation.mjs`：11 passed
- `tests/seasonal-field-handoff.mjs`、`tests/r10-farm-impl.test.mjs`、`tests/architecture-isolation.mjs`、`tests/tool-wear-actions.mjs`、`tests/food-forecast.mjs`：通过
- `tests/balance-contracts.mjs`：12/12；`tests/dense-building-upgrades.mjs`：OK
- `tests/building-access.mjs`：11/11；`tests/persistence-building-id.mjs`：18/18；`tests/ui-copy-contract.mjs`：通过
- `python3 tests/building_viewer.py`：**VIEWER SMOKE: PASS**（well 渲染通过；well/cistern 变体校验通过）
- `node tools/research-index-check.mjs`：**RESEARCH-INDEX CHECK OK**（entries=60，commits=60，inputs=36，outputs=101，warnings=0；含 `agriculture-cistern-well-upgrade`）
- 最新外观复查（`origin/main` `3b12eca` 之上，`node build.mjs && node tools/build-viewer.mjs`）：普通井 12 mesh / 144 tris；蓄水井 23 mesh / 332 tris（最高 0.75 格）；四向几何包围盒均在 ±0.48 内，无溢出，无页面错误；`well-cistern.png` 与并排图 `well-vs-cistern.png` 已重生成。

基线既有失败（GA16/GA20、SN9 已在最终合并后重跑确认；`T9.1` 已在 `3b12eca` 基线 worktree 复现；`persistence-farm-plan`/`site-work` 沿用上一轮基线复现记录；均非本轮引入）：

- `tests/core.mjs`：`T9.1` 失败（530/531）——`origin/main` `3b12eca` 合并后即失败（`oreGain:7`、`cleared:0`），与本轮蓄水井改动无关。
- `tests/game-api.mjs`：GA16、GA20 失败（21 passed）——与上一轮报告一致。
- `tests/snapshot.mjs`：SN9 失败（10 passed）——测试前提不满足，与上一轮一致。
- `tests/persistence-farm-plan.mjs` 0/7、`tests/site-work.mjs` 第二段失败（均不在 `fields` 门禁内）——与上一轮一致。
- `tests/test-plan.mjs`：`src/16-fields.js` 选测秒数上限检查失败；在 `origin/main` 原矩阵为 155 > 140，本轮加入蓄水井测试后将 `fields` seconds 调为 33，变为 156 > 140。该上限是之前多个 fields/rules/browser 组估算累积后的既有漂移，本轮不修改该治理阈值。

## 重点审查位置

1. `src/10-defs-buildings.js` 的 `buildingUpgrade` 对 `well` 的特判：必须在 `houseVariant` 之前返回，否则 `variant` 会让升级判定提前返回 `null`；普通井可升级、蓄水井不可再次升级。
2. `src/16-irrigation.js` 的 `irrigationRadiusFor`：只对 `type==='well' && variant==='cistern'` 返回 5；其他任何变体/未完工/停用都回落到 3/无效，避免旧存档或未知变体误获半径 5。
3. `finishBuildingUpgrade` 复用：升级期间 `b.variant` 保持未定义、`b.upgradeProgress` 增加；完成时重建模型并切换 variant。存档恢复 `normalizeSavedBuilding` 会校验 `upgradeProgress` 与升级资格。
4. `buildingUpgradeEffect/Rows` 的 well 分支必须在通用民居床位文案之前，否则 UI/API 会把蓄水井显示成床位升级。
5. 预览器 `tools/building-viewer/app.js` 的 `well` 补充定义与 `cistern` 变体只服务预览器；游戏内真实定义仍唯一来自 `16-irrigation.js`。

## 未解决风险与下一步

- **结论条件性（单存档）**：4 石成本、半径 5 与收益差只来自 seed77 32 人单份存档；`two_wells` 与 `upgraded_cistern` 的 15 vs 19 畦依赖该存档农田分布，不能直接外推为普遍最优。该项已按用户决定正式保留、4 石暂不调整，未来只在正常经营实验中顺带记录不同布局/人口/季节劳动数据，不再专门追加复测调参。
- **单井臂播种/收获波动**：单井臂 31 播/30 收是真实模拟结果，不是井阻挡；原始四臂记录保留，不据此修改平衡。
- **正式保留后的观察项**：4 石升级成本暂不调整；未来正常经营实验顺带记录不同农田布局、人口规模与季节劳动分配，不专门追加蓄水井平衡试验。
- **明确延后**：提水水车（12→8 秒为候选）、水渠连通网络、肥料设施、水资源库存和新的产量倍率均未实现；水渠的四邻域/曼哈顿距离 2 方案留待 F4 河道地图正式接入后再研究。
- **外观可继续打磨但不阻塞**：本轮已按反馈降低池壁、扩大水面、增加石砌出水口与辘轳/绳索/木桶；后续美术细节不改变 1×1 占地和灌溉规则。
