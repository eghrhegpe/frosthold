# 农业集约化实验原型：水井 + 夏季单畦灌溉

日期：2027-01-02
分支：`exp/irrigation-prototype-2027-01-02`（已合并 `origin/main` 的 `47078d2`、`caaaf75`）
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
- 运行：每 `0.05s` 步进，跑满 360 秒（第 13 年春 → 第 14 年春初），结果确定性可复现。以下是合并最新 `origin/main` 后重新运行的数据；数值随上游劳动力 AI 变化，以 JSON 为准。

### 总览

| 臂 | 固定农职 | 水井 | 秋收块数 | 秋收总量 | 其中灌溉块/产量 | 年末粮仓 grain | 粮仓 Δ | 完工水井 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline_no_wells_farm_off | 关 | 0 | 32 | 256 | 0 / 0 | 180.1 | — | 0 |
| wells_farm_off | 关 | 2 | 32 | 316 | 15 / 180 | 240.1 | +60.0 | 2 |
| baseline_no_wells_farm_on | 开 | 0 | 31 | 244 | 0 / 0 | 166.4 | — | 0 |
| wells_farm_on | 开 | 2 | 31 | 304 | 14 / 168 | 222.2 | +55.8 | 2 |

- 未开固定农职：秋收 256 → 316（+60，+23.4%）；粮仓 grain 180.1 → 240.1（+60.0）。15 块灌溉农田按每畦 8→12 增加 60，32 畦全部收完，没有出现上一轮的漏收。
- 开固定农职：244 → 304（+60，+24.6%）；粮仓 grain 166.4 → 222.2（+55.8）。基准 31 畦中有 1 块未灌溉大麦在秋末受霜害只收 4（理论 8），有井臂 31 畦全部收完（其中 14 畦灌溉，168=14×12，其余 17 畦×8=136）。总增量 60 = 灌溉增益 56 + 基准霜害少收 4；不能把 60 全算成灌溉，但灌溉确实把 14 块田的产量稳定提高到了 12。
- 两个有井臂都实际完成了 2 口井（春施工人秒 28.7→107.5，均 +78.8）；木材/石料按建筑成本真实扣减：石 10→2，木 192→255/250（期间有林业收入）。
- 32 畦没有新增占地，也没有新增固定岗位。

### 夏季（90 秒）劳动分布（人秒）

| 臂 | 灌溉任务 | 磨粉 | 搬运 | 生产 | 闲置 | 春播 | 收获 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline_no_wells_farm_off | 0 | 54.8 | 1640.2 | 1088.4 | 96.5 | 0 | 0 |
| wells_farm_off | 218.4 | 15.2 | 1566.3 | 968.6 | 111.5 | 0 | 0 |
| baseline_no_wells_farm_on | 0 | 16.6 | 1653.4 | 978.9 | 231.1 | 0 | 0 |
| wells_farm_on | 212.3 | 51.8 | 1511.7 | 1021.6 | 82.4 | 0 | 0 |

- 灌溉列包含到岗/作业期间绑定 `fieldAction='irrigate'` 的人秒；实际完成 15/14 畦（每畦 12 秒作业=180/168 人秒，其余为到岗与等待）。
- 固定农职关闭时夏季本来只有 96.5 秒闲置，灌溉不是“免费吸收闲置”，而是明显重排了其他工作：生产 1088.4→968.6、搬运 1640.2→1566.3，闲置反升到 111.5；即农民把夏季可支配时间从其他产业挪给了灌溉，没有看到总量大幅挤占。
- 固定农职开启时空档更明显：闲置 231.1→82.4，灌溉 212.3，生产 978.9→1021.6、搬运 1653.4→1511.7。此臂更接近“夏季季节性任务填补农闲”的预期。
- 夏季采样（每 15 秒，`wells_farm_off`）：水井 2 口完工后，灌溉块数 0→5→10→13→14→15；`wells_farm_on` 为 0→1→5→8→11→13，至采样结束仍在推进，秋季收获 14 块。

### 连续工具磨损

- 全工作总磨损点：farm_off 255.28→267.46（+12.18，+4.8%）；farm_on 252.36→261.50（+9.14，+3.6%）。
- 农事相关磨损：farm_off 85.27→104.86（+19.59，+23.0%）；farm_on 83.00→102.18（+19.18，+23.1%）。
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

（以下按合并顺序记录；`caaaf75` 是合并后上游 main 的最新提交。）

已通过：

- 合并 `47078d2` 后：`tests/core.mjs` **531/531 passed**（431 fresh sims）；`tests/game-api.mjs` 23/23；`tests/snapshot.mjs` 11/11；本原型测试 11/11。当时还通过：`tests/balance-contracts.mjs` 12/12、`tests/r10-farm-impl.test.mjs` 25 passed、`tests/seasonal-field-handoff.mjs`、`tests/fixed-farm-option.mjs`、`tests/tool-wear-actions.mjs` 12/12、`tests/architecture-isolation.mjs`、`tests/food-forecast.mjs` 4/4、`tests/tool-coverage.mjs` 12/12、`tests/tool-career-contracts.mjs` 23/23、`tests/production-facts.mjs` 8/8、`tests/persistence-robustness.mjs` 14/14、`tests/building-access.mjs` 11/11、`tests/farm-calendar-quote.mjs`、`tests/ui-copy-contract.mjs`。
- 合并 `caaaf75` 后：`tests/agriculture-irrigation.mjs` **11 passed**；`tests/seasonal-field-handoff.mjs`、`tests/fixed-farm-option.mjs`、`tests/architecture-isolation.mjs`、`tests/balance-contracts.mjs`、`tests/r10-farm-impl.test.mjs`、`tests/tool-wear-actions.mjs`、`tests/food-forecast.mjs` **全部通过**；`node build.mjs` 成功。
- 四臂实验在 `caaaf75` 后重跑得到本文表格（数据已更新）。

`caaaf75` 合入后，在**干净 `origin/main` worktree 重建 HTML 后同样复现**的既有失败（与本原型无关，已逐一在基线确认）：

- `tests/core.mjs`：合并 `47078d2` 时 531/531；合入 `caaaf75` 后在 T15 `interruptionReplay` 抛 `expected one working and one incoming lumberjack`，干净 `origin/main` + `node build.mjs` 后 `node tests/core.mjs --only=T15` 同样报错。因为该错误在 T15 处抛出，后续用例未在本轮执行到。
- `tests/game-api.mjs`：21 passed（with failures），GA20 在干净 `origin/main` 上同样抛 `Cannot read properties of undefined (reading 'selectedCamp')`。
- `tests/snapshot.mjs`：10 passed（with failures），SN9 在干净 `origin/main` 上同样失败（测试前提：分支应改变岩石/石料状态）。
- `tests/persistence-farm-plan.mjs` 0/7（`bootGame(seed,{tutorial:false})` 期望 9 块 starter plots，但 strict frontier 只有 0 块田）与 `tests/site-work.mjs` 第二段 `placeBuilding('house')` 返回 false，已在更早的 `origin/main` 基线重建 HTML 后同样复现。两者不在 `tools/test-matrix.json` 的 `fields` 门禁内。

## 重点审查位置

1. `src/45-villager-ai.js` 的 `farmAction/cropBatchId` 懒绑定与释放：旧夹具 `farmAction==null` 时首次绑定，之后动作变化必须释放；这是避免豆类中途成熟把灌溉工时转成收割工时的关键。
2. `src/16-fields.js` 的 `farmSummerLaborNeed`：逐畦按剩余成熟/剩余季节期限累计工时并夹在 `[1, pending]`；大麦/豆类混种时的口径需要继续用真实存档验证。
3. `src/45-villager-ai.js` 收获分支：读取 `irrigated` 必须发生在清空 `b.sown[v.bed]` 之前；`fieldHarvestForecast` 与真实收获保持同源。
4. 水井覆盖只看欧氏距离与完工/启用/未拆除，不考虑取水路径/水井工人/多井叠加；这是第一版有意抽象。
5. 存档恢复：`62-game-snapshot.js` 与 `capture/restoreProductionCycle` 都保存了农田动作/批次绑定；旧档没有这些字段时按未灌溉处理。

## 未解决风险与下一步

- **参数未定**：成本 `wood 2/stone 4`、半径 3、倍率 1.5、标准工时复用 12 秒都是原型默认值；本次 32 人/32 畦存档里 2 口井覆盖 15/32 畦，粮仓 grain 增加约 55.8~60.0，但这是局部覆盖结果，不能外推为正式平衡结论。
- **霜害/晚收**：基准 farm_on 有 1 块未灌溉大麦在秋末受霜害只收 4（理论 8）；有井臂这轮没有霜害事件，但上一轮（合并 `caaaf75` 前）曾出现 1 块灌溉大麦被霜害减半（12→6）。需要更大样本验证“夏季灌溉是否把秋收推进霜害窗口”。
- **工具磨损口径**：全系统总磨损受非农工作与工具覆盖波动影响；应按“同覆盖率、单块被灌溉农田”报告，不要用全系统总数直接推断 +50%。
- **夏季其他产业挤占**：farm_off 的闲置只有 96.5 秒，灌溉明显挤占了生产/搬运时间；farm_on 闲置较多、更接近填补农闲。32 人存档不足以证明 77/89 人高密度存档下同样安全。
- **固定农职开关**：farm_on 与 farm_off 的灌溉完成数（14 vs 15）仍受派工细节影响；后续要在 `legal-growth-50-100`（89 畦，石 4 只能建 1 口井）与 `legal-growth-77-highdensity`（97 畦，石 0 暂不能合法建井）复算石料约束下的可行方案。
- **视觉验证**：本轮未跑浏览器点击建造与水井模型截图（仓库没有现成截图脚本）；`well.js` 仅通过注册表/模型测试，未做真机外观审查。
- 尚未将本文档登记进 `docs/research-index.json`；是否把水井默认接入主游戏目录也尚未和用户确认（当前已作为默认可建建筑接入）。
