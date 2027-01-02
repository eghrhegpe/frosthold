# 农业集约化实验原型：水井 + 夏季单畦灌溉

日期：2027-01-02
分支：`exp/irrigation-prototype-2027-01-02`
性质：可运行原型 + 一份合法存档对照实验。半径、成本、产量倍率均为实验默认值，尚未承诺为正式平衡。

## 问题

土地稀缺后，继续提高粮食总产不能只靠开荒。水井如果做成固定职业，会多出一个全年岗位；本原型把水井做成农民在夏季使用的共享生产设施：不建水资源库存，不设固定水井工人，水井只给半径内农田提供“可灌溉资格”，由现有农民在作物生长期逐畦投入一次灌溉。

## 实现

- 水井：`1×1`，成本 `wood:2, stone:4`，`jobs:0`；半径 3 格欧氏距离；完工、启用且未拆除才有效。多井覆盖不叠加；停用/拆除不撤销已完成灌溉收益。
- 农事动作统一由 `fieldAction(b, bed)` 判定：`harvest` → `sow` → `irrigate`。`irrigate` 仅在夏季、未成熟、未灌溉且有有效水井覆盖时出现。
- 作物批次 `sown[bed]` 增加 `irrigated` 标记；旧档缺省视为 `false`。灌溉完成只改标记，不生成物资批次。
- 夏季自动编制复用 `farmPhase/farmPendingBeds/farmWindowSec/fieldJobsAtSpeed`：按每畦剩余成熟时间与剩余季节窗口累计需求；大麦 90 秒成熟、豆类 72 秒。
- 执行器绑定 `v.farmAction` 与 `v.cropBatchId`：动作变化（成熟抢占、水井失效等）立即释放，不把未完成灌溉工时继承成收割工时。存档与生产周期恢复校验该绑定。
- 收获在清除 `sown[bed]` 前读取 `crop.irrigated`，乘以 `1.5` 后再乘现有 `p2.fieldYieldMult`（已含教育、市集、霜害）。`fieldHarvestForecast` 同源乘灌溉倍率。
- 工时与磨损复用 `farmActionDuration`、工具覆盖与连续磨损，灌溉标准工时 12 秒（满覆盖）/20 秒（徒手），与播收同一口径。

改动文件：

| 文件 | 内容 |
| --- | --- |
| `src/16-irrigation.js`（新增） | 水井定义、覆盖与倍率查询、建造目录/按钮、`p2.irrigation` 测试接口 |
| `src/buildings/civic/well.js`（新增） | 水井 1×1 模型 |
| `src/16-fields.js` | `fieldAction`、夏季编制与工时、`farmCalendar` 导出 |
| `src/45-villager-ai.js` | 农田动作/批次绑定、执行与恢复、收获读取 `irrigated` |
| `src/46-scenario-engine.js` | 收获预测同源乘灌溉倍率 |
| `src/62-game-snapshot.js` | 快照保存 `farmAction` / `cropBatchId` |
| `src/31-site-inspector.js` / `35-hud.js` / `33-build-advice.js` | 水井检查面板、描述与建造提示 |
| `src/69-mobile-tools.js` / `61-game-api.js` | 移动端食物建造组与 GameAPI 建筑枚举 |
| `tests/agriculture-irrigation.mjs`（新增） | 11 条灌溉原型测试 |
| `tests/core.mjs` / `tools/test-matrix.json` | 注册模型清单、把新测试纳入 `fields` 组 |
| `experiments/irrigation-seasonal-labor.mjs`（新增） | 本次合法存档对照实验脚本 |
| `experiments/fixtures/irrigation-seasonal-2027-01-02.json` | 原始结果（逐季工时、收获事件、水井完成、夏季每 15 秒采样） |

## 存档对照实验

- 输入：`experiments/fixtures/warehouse-fixture-seed77-12y.json`（seed 77，32 人、32 畦、第 13 年春开始，木 192/石 10/工具 20，初始 `toolWear=32`）。
- 方法：从同一存档分别 boot 四个臂，只通过公开 GameAPI 执行合法操作：切换 `farmReserve`；在 `(-2,7)`、`(-2,-3)` 用 `build well` 建两口井（覆盖 15/32 畦，消耗 4 木 4 石/口）。不注入资源。
- 运行：每 `0.05s` 步进，跑满 360 秒（第 13 年春 → 第 14 年春初），结果确定性可复现。

### 总览

| 臂 | 固定农职 | 水井 | 秋收块数 | 秋收总量 | 其中灌溉块/产量 | 年末粮仓 grain | 粮仓 Δ | 完工水井 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline_no_wells_farm_off | 关 | 0 | 32 | 256 | 0 / 0 | 159.0 | — | 0 |
| wells_farm_off | 关 | 2 | 31 | 308 | 15 / 180 | 212.5 | +53.5 | 2 |
| baseline_no_wells_farm_on | 开 | 0 | 31 | 248 | 0 / 0 | 153.6 | — | 0 |
| wells_farm_on | 开 | 2 | 31 | 298 | 14 / 162 | 205.1 | +51.5 | 2 |

- 未开固定农职：秋收总量 256 → 308（+52，+20.3%）；粮仓 grain 159.0 → 212.5（+53.5）。灌溉的 15 畦按每畦 8→12 恰好增加 60；同时比基准少收 1 畦（少 8），所以总增量是 +52。也就是说，井本身有效，但夏季多出的灌溉任务让一块田错过了秋收窗口的机会成本是真实存在的。
- 开固定农职：248 → 298（+50，+20.2%）；粮仓 grain 153.6 → 205.1（+51.5）。其中 1 块已灌溉大麦在秋末（seasonTime 86.95）只收 6（理论 12），`fieldYieldMult` 的霜害因子把它减半；这不是灌溉倍率问题，但说明晚收会把作物送进霜害窗口。
- 两个有井臂都实际完成了 2 口井（施工人秒：farm_off 春 28.7→114.5，farm_on 春 28.7→107.5）；木材/石料按建筑成本真实扣减：木 192→241/242（期间有林业收入），石 10→2。
- 32 畦没有新增占地，也没有新增固定岗位。

### 夏季（90 秒）劳动分布（人秒）

| 臂 | 灌溉任务 | 磨粉 | 搬运 | 生产 | 闲置 | 春播 | 收获 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline_no_wells_farm_off | 0 | 24.2 | 1320.6 | 766.8 | 768.3 | 0 | 0 |
| wells_farm_off | 252.8 | 39.4 | 1424.3 | 793.0 | 370.5 | 0 | 0 |
| baseline_no_wells_farm_on | 0 | 22.1 | 1356.0 | 689.6 | 812.3 | 0.1 | 0 |
| wells_farm_on | 219.9 | 20.2 | 1587.9 | 760.4 | 291.5 | 0.1 | 0 |

- 灌溉列包含到岗/作业期间绑定 `fieldAction='irrigate'` 的人秒；实际完成 15/14 畦（每畦 12 秒作业=180/168 人秒，其余为到岗与等待）。
- 夏季“闲置”在有井臂明显下降（farm_off 768.3→370.5；farm_on 812.3→291.5），说明这块劳动空档确实被灌溉吸收；同期生产/搬运有小幅波动，未观察到其他产业被大规模挤占。
- 夏季采样（每 15 秒，`wells_farm_off`）：水井 2 口完工后，灌溉块数 0→4→9→12→14；`wells_farm_on` 为 0→1→4→7→10→13，第 84.9 秒左右还有 1 块未灌完，最终收获 14 块。

### 连续工具磨损

- 全工作总磨损点：farm_off 180.47→203.61（+23.14，+12.8%）；farm_on 184.11→200.03（+15.92，+8.6%）。
- 农事相关磨损：farm_off 85.34→104.58（+19.24，+22.5%）；farm_on 83.90→102.09（+18.19，+21.7%）。
- 拆到动作：15 畦灌溉单独增加 20.00 磨损点（每畦 12 秒≈1.333 点，与满覆盖工具口径一致）；14 畦灌溉为 18.67 点。按单块被灌溉农田看，播种+收割约 2.667 点，加入灌溉后约 4.0 点，正好接近 +50%；全系统总磨损增幅被非农工作和工具覆盖波动摊薄，不能用全系统总数替代同覆盖率比较。

## 复现

```bash
cd /home/user/frontier-tool-model
node tests/agriculture-irrigation.mjs
node experiments/irrigation-seasonal-labor.mjs
# 输出 experiments/fixtures/irrigation-seasonal-2027-01-02.json
node build.mjs
```

实验只依赖本地 Node 22，无浏览器、无网络。`experiments/irrigation-seasonal-labor.mjs` 内的 `instrumentSource` 仅为实验注入收获事件探针，锚点找不到会 fail closed，不进入 `src/`。

## 本次测试

已通过（2027-01-02 本轮实跑，已合并 `origin/main` 的 `47078d2` 并重新 `node build.mjs`）：

- `tests/core.mjs`：531/531 passed（431 fresh sims；先重建 `frosthold-threejs.html` 后运行）
- `tests/agriculture-irrigation.mjs`：11 passed
- `tests/balance-contracts.mjs`：12/12
- `tests/r10-farm-impl.test.mjs`：25 passed
- `tests/seasonal-field-handoff.mjs`：通过
- `tests/fixed-farm-option.mjs`：通过
- `tests/snapshot.mjs`：11 passed
- `tests/game-api.mjs`：23 passed
- `tests/tool-wear-actions.mjs`：12/12
- `tests/architecture-isolation.mjs`：通过
- `tests/food-forecast.mjs`：4/4
- 同一工作区还实跑通过：`tests/tool-coverage.mjs` 12/12、`tests/tool-career-contracts.mjs` 23/23、`tests/production-facts.mjs` 8/8、`tests/persistence-robustness.mjs` 14/14、`tests/building-access.mjs` 11/11、`tests/farm-calendar-quote.mjs`、`tests/ui-copy-contract.mjs`。

已知与本原型无关且已在 `origin/main`（`47078d2`）单独复现的失败：

- `tests/persistence-farm-plan.mjs` 0/7：测试 `bootGame(seed,{tutorial:false})` 期望 9 块 starter plots，但当前 strict frontier 开局只有议事厅蓝图、0 块田。
- `tests/site-work.mjs`：第二段 `placeBuilding('house',...)` 返回 false；该段未设初始木材，strict frontier 默认 wood=0。
- 这两个文件不在 `tools/test-matrix.json` 的 `fields` 组合门禁内；在干净 origin/main worktree 重建 HTML 后同样失败。

## 重点审查位置

1. `src/45-villager-ai.js` 的 `farmAction/cropBatchId` 懒绑定与释放：旧夹具 `farmAction==null` 时首次绑定，之后动作变化必须释放；这是避免豆类中途成熟把灌溉工时转成收割工时的关键。
2. `src/16-fields.js` 的 `farmSummerLaborNeed`：逐畦按剩余成熟/剩余季节期限累计工时并夹在 `[1, pending]`；大麦/豆类混种时的口径需要继续用真实存档验证。
3. `src/45-villager-ai.js` 收获分支：读取 `irrigated` 必须发生在清空 `b.sown[v.bed]` 之前；`fieldHarvestForecast` 与真实收获保持同源。
4. 水井覆盖只看欧氏距离与完工/启用/未拆除，不考虑取水路径/水井工人/多井叠加；这是第一版有意抽象。
5. 存档恢复：`62-game-snapshot.js` 与 `capture/restoreProductionCycle` 都保存了农田动作/批次绑定；旧档没有这些字段时按未灌溉处理。

## 未解决风险与下一步

- **参数未定**：成本 `wood 2/stone 4`、半径 3、倍率 1.5、标准工时复用 12 秒都是原型默认值；本次 32 人/32 畦存档里 2 口井只覆盖 15/32 畦，粮仓 grain 增加约 51.5~53.5（约 +33% 存量），但这是局部覆盖结果，不能外推为正式平衡结论。
- **秋收窗口与霜害**：farm_off 有 1 畦未收，farm_on 有 1 块灌溉大麦受霜害从 12 降到 6；需要更大样本验证“夏季灌溉是否把秋收推进霜害窗口”。
- **工具磨损口径**：全系统总磨损受非农工作与工具覆盖波动影响；应按“同覆盖率、单块被灌溉农田”报告，不要用全系统总数直接推断 +50%。
- **夏季其他产业挤占**：本轮 summer 生产/搬运有小幅变化，未看到大规模挤占；但 32 人存档不足以证明 77/89 人高密度存档下同样安全。
- **固定农职开关**：本轮两臂都实际运行，farm_on 与 farm_off 的灌溉完成数（14 vs 15）差异说明派工细节仍受季节日历影响；后续要在 `legal-growth-50-100`（89 畦）与 `legal-growth-77-highdensity`（97 畦）复算石料约束下的合法井数。
- **视觉验证**：本轮未跑浏览器点击建造与水井模型截图（仓库没有现成截图脚本）；`well.js` 仅通过注册表/模型测试，未做真机外观审查。
- 尚未将 `docs/agriculture-irrigation-prototype-2027-01-02.md` 登记进 `docs/research-index.json`；是否把水井默认接入主游戏目录也尚未和用户确认（当前已作为默认可建建筑接入）。
