# exp/p1-port 交接：把 P1 研究成果迁到最新 main

分支 `exp/p1-port`，起点 `origin/main@0d0ffaf`；已合入 `origin/main@84d6b61`（`a2a6df9`），并于 `4cc72c6` 合入后续 `origin/main@fe45ecb` 后推送进 main。后续身份完整性修复、第二种作物豆类与下一阶段设计见 `docs/world-entity-identity-and-crop2-handover.md` 与 `docs/world-entities-phase-design.md`。旧研究分支 `exp/freeplay-p1@5857688` 只作参考，未整体合并，也未用旧 golden 覆盖新基线。

## 改动清单

### 1. 存档与资源守恒（最高优先）— `60-persistence-loop.js`、`42-harvest.js`、`30-bootstrap-input.js`、`49-economy.js`
- 问题：读档重建建筑时用 `id:Math.random()`，村民只重绑 `post/farmPost`，`v.job`/`v.lot` 仍指向旧对象；旧批次引用会让交付重复或丢失，采伐令牌也会在存读后重置。
- 解决：
  - `save()` 写入建筑稳定 `id`、`forestCutTokens`、`forestCutClock`；`load()` 恢复原 `id`，令牌夹在 `0..10` 并恢复时钟。
  - 新增 `groundLotId()` 全局批次序号；三处创建地面批次（`dropGoods`、拆磨坊余粮、运原粮进磨）写入 `id`，旧档批次补 id 并同步序号。
  - 读档阶段 3：`v.job` 按建筑 id（回退 type,x,z）重绑到新建筑，找不到或未完工则清 job/state/treeId/planting/bed；`v.bed` 不属于新 plot region 则置空；`v.lot` 按批次 id（回退 kind,since,x,z,amount）重绑并恢复 worker/reserved/store，找不到则清 lot/carry 并回 idle。
- 测试证据：
  - `P1-PORT 120 s 内每秒存读一次，木材产出不超过正常游玩（+4 容差）`：正常 48，每秒存读 48。
  - `P1-PORT 建筑 ID 与采伐令牌跨存读稳定`：花光令牌后连续存读 6 次仍为 0、不回满；建筑 id 保持有限数。
  - `P1-PORT 地面批次存读`：批次 id 唯一且保持，村民 `v.lot` 指向新世界里的同一批次对象。

### 2. 林业空间资源模型 — `45-villager-ai.js`
- 问题：旧实现用“所有重叠护林小屋剩余配额的最小值”做全局保守保护，两座只有少量重叠的小屋会互相锁死。
- 解决：
  - 以具体树木 ID 为预留单位：`forestReservedIds()` 收集在途采伐树；`forestTreeAllowed(treeId)` 只检查**真正覆盖该树**的护林小屋，并分别校验 `S_h \ (reserved ∪ {树})` 的成树数 >= 储备线。
  - `forestryPlan()` 输出允许采伐集合（令牌 >=1 时才放行）；`lumberApproach` 过滤候选并保留已认领树，领取新树时扣令牌。
  - 令牌预算 `forestCutBudget/forestCutSpend` 按成熟树数量与 6 季成熟周期恢复；默认参数安全。
- 测试证据：
  - `P1-PORT 部分重叠/分布不均`：B 到储备线不锁死 A 的专属树；重叠树仍按覆盖它的小屋校验；B 增加到 7 棵后重叠树恢复。
  - `P1-PORT 完整重叠规划`：8 棵成树 → 1 棵在途 → 2 棵在途，allowedCuts 依次 8 → 7 → 0。
  - 储备线 7 棵可再砍、6 棵不可；同树已在途时不再放行。

### 3. 粮食预测接入统一准入 — `46-scenario-engine.js`、`35-hud.js`
- 问题：旧 P1 只预测作物成熟时间，但成熟不等于可食用；且不能另造第二套人口准入。
- 解决：
  - `fieldHarvestForecast()` 逐床统计成熟/在长/晚播与预计原粮产量、成熟 ETA。
  - `foodArrivalSchedule()` 把到账链拆成：原粮库存/磨机内原粮 → 收割+搬运（+18 s） → 磨坊批量/周期（有水磨 6/5 s，无磨手磨 2/12 s） → 成品搬运（+6 s）。
  - `foodOutlook(food,pop)` 按季节分段模拟消耗，预测窗口 `max(180, nextArrival+30)`（无到账 360 s），给出整个窗口最低库存 `minStock`、`safe`、`nextArrival`、`expectedEdible`；不是只看终点。
  - 统一入口 `admissionPlan()` 在原现金约束之后调用 `foodOutlook`，不安全则拒绝并给出原因；`growthFoodHorizon/growthFoodSafe` 委托同一 `foodOutlook`。没有新增场景开关，T28 两场景返回结构严格一致。
- 测试证据：
  - 成熟作物到账：手磨 60 s、水磨 29 s；有活跃水磨时比手磨更早到账。
  - `foodOutlook(3,5).safe===false` 且 minStock 0（虽然随后有收成，但到账前已经断粮）；80 粮安全。
  - `admissionPlan(1)`：无在地作物时 50 粮拒绝增员（原因“新居民安家后口粮撑不到下一批可食用收成”），60 粮放行。

### 4. 长期经营策略实验 — `tests/core.mjs --strategy`、`docs/strategy-curves.json`
- 命令：`node tests/core.mjs --strategy --years=5,10 --write=docs/strategy-curves.json
node tools/build-viewer.mjs && python3 tests/building_geometry.py
python3 tests/test_building_baseline.py && python3 tests/building_composition.py`
- 六条策略：`baseline`（无操作）、`forage`（林业+采集+柴火）、`agri`（林业+农业+水磨）、`expansion`（农业+人口扩张，2 民居+2 采集+水磨+农田）、`mixed`（采集+柴火+水磨+矿+铁匠+狩猎+粮仓+3 民居）、`overexpand`（只造 5 座民居、不扩食物）。
- 约束：不注入免费粮食、不强制消耗木材、不自动救济；建造经 `buildSeqBlockReason` 解锁检查并真实支付石料/口粮/木材（`placeBuilding(...,false,true)`），一次只建一座等完工。本表已在合入 `origin/main@8079476` 后重跑；`84d6b61` 未改运行时，曲线保持不变。

### 5. 集成验收
- `node build.mjs && node tests/core.mjs`（同步 `84d6b61` 后）：**372/372 passed**（154 fresh sims，约 45 s，含 main 新增 T31–T34 生产目标测试）。
- `node tests/core.mjs --update-golden` 在新基线上更新 `tests/golden.json`（T6.2 旧基准来自 0d0ffaf，林业配额与粮食预测会改变 3 年脚本结果，属于预期改动）；随后复跑 372/372。
- `node tests/budget.mjs`：**3/3 hard gates passed**；仅源码/HTML 体积 WARN（非阻断）。
- `python3 tests/check_align.py frosthold-threejs.html`：**31 ok, 0 bad, pageerrors: []**。
- `python3 tests/audit.py frosthold-threejs.html s33 s34`：**23/25 passed**；2 个失败均为 `__frost-report` 404 控制台噪声，在未改动的 `origin/main@0d0ffaf` 上同样失败（已对照）。
- `node tests/core.mjs --first30`（seed 11）：`pop 20 / tools 6 / toolTime 1172 / food 146.9 / wood 480 / won true`，与 main 基线逐项一致。
- 建筑几何审计（合并 `84d6b61` 后）：`tools/building_geometry_audit.py bakery --self-test` PASS（含共面分离/接触/退化、3D SAT、逐屋面构件对称性、0.32 屋顶偏移、四向世界占地）；`tests/building_geometry.py` **1 项本地几何审查 + 4 个世界朝向全部 PASS**（中心偏差 0、6 个屋面构件、屋面与烟囱/烤炉碰撞 0、占地 3×3）；`tests/test_building_baseline.py` 22 张 PNG SHA-256 全部一致；`tests/building_composition.py` PASS（944 tri / 79 mesh）。
- `docs/strategy-curves.json` 在 `84d6b61` 同步后与 `86c7e83` 逐字节一致（本次只改几何审计脚本/docs/tests，未改 `src/`、`tests/core.mjs`、`tests/golden.json`）。
- 已知既有问题（非本次引入）：`node tests/core.mjs --first30 --all` 在 `origin/main@0d0ffaf` 上同样断言失败（seed 后续 `dry+cold+lost` 为 2），未在本次范围修复。

## 经济曲线结果（seed 12345，单位游戏秒/资源）

| 策略 | 年 | 终局人口 | 峰值人口 | 最低口粮 | 终局口粮 | 终局木材 | 终局柴火 | 终局工具 | 阶段 | 民居 | 可持续 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline 无操作 | 5 | 5 | 5 | 9.5 | 27.75 | 400 | 0 | 17 | 1 | 0 | true（已接近断粮） |
| baseline 无操作 | 10 | 3 | 5 | 0 | 4.62 | 852 | 0 | 13 | 1 | 0 | false（饥荒减员，因果正常） |
| forage 林业+采集 | 5 | 5 | 5 | 86 | 266.75 | 359 | 5 | 12 | 2 | 0 | true |
| forage 林业+采集 | 10 | 5 | 5 | 86 | 259.73 | 810.2 | 5.72 | 4 | 2 | 0 | true（工具磨损待补） |
| agri 林业+农业+水磨 | 5 | 5 | 5 | 86 | 266.75 | 349 | 5 | 13 | 3 | 0 | true |
| agri 林业+农业+水磨 | 10 | 5 | 5 | 86 | 261.53 | 800.23 | 5.72 | 4 | 3 | 0 | true（工具磨损待补） |
| expansion 农业+人口扩张 | 5 | 11 | 11 | 86 | 265.98 | 289 | 10.32 | 11 | 3 | 2 | true |
| expansion 农业+人口扩张 | 10 | 11 | 11 | 86 | 255.95 | 667.02 | 11.77 | 0 | 3 | 2 | true（工具耗尽，需补工业） |
| mixed 混合产业 | 5 | 14 | 14 | 86 | 342.23 | 130 | 7.08 | 29 | 4 | 3 | true |
| mixed 混合产业 | 10 | 14 | 14 | 86 | 369.18 | 544 | 7.48 | 30 | 4 | 3 | true |
| overexpand 只扩住房 | 5 | 5 | 8 | 0 | 1.35 | 259 | 0 | 17 | 2 | 5 | false（饥荒减员、15 空床） |
| overexpand 只扩住房 | 10 | 5 | 8 | 0 | 0 | 711 | 0 | 13 | 2 | 5 | false（解释:不扩食物） |

要点：
- 无操作基线 10 年终局 3 人、口粮 4.62、柴火 0；这是经营模拟的因果结果，不作为 bug 或通过“救济”修复。
- 采集/农业 5→10 年可维持 5 人、口粮安全，但工具从 20 磨损到 4，说明纯农牧尚未形成工具闭环。
- 人口扩张把人口从 5 提到 11，累计口粮入库从农业 804 提到 1261（10 年 +57%），但 10 年工具耗尽到 0：新增人口贡献了净产出，同时暴露需要工业产能。
- 混合产业 14 人、阶段 4、工具 30（有铁匠产出）、口粮 369.18，是唯一 10 年仍保持工具与燃料正库存的策略（合入 Phase 4 生产目标后重跑，5 年口粮 342.23、工具 29，10 年关键结论不变）。
- 过度扩张（5 座民居、不扩食物）峰值 8 人、最终跌回 5 人、口粮归零、柴火归零、15 张空床，与“只扩住房不扩食物”的操作完全可解释。

## 剩余风险与审查重点
1. **粮食预测偏乐观的假设**：`fieldHarvestForecast` 按定义产量算，未乘工具/工人效率系数，未扣霜害；`foodArrivalSchedule` 假定有活跃水磨就有加工能力（未检查磨工是否在岗/是否被别的任务占用）；未预测采集/狩猎未来食物。这些会让准入判定比实际略宽松，后续若要严格应把工人效率和磨工覆盖纳入。
2. **预测窗口是单段到账**：`horizon` 只延伸到“最早到账 +30 s”；如果有多批到账但第一批后第二批间隔超过窗口，目前不会把后续多批全部纳入窗口（admission 每次用当前快照，问题不大，但报告里要明确）。
3. **林业预留/令牌边界**：预留按 `v.treeId` 与 `v.job.type==='lumber'` 识别；若村民在采伐途中被打断，树 ID 预留自动释放，但已扣令牌不退回（偏保守、不会刷资源）。`forestTreeAllowed` 每次候选都遍历同屋圈内树，属于 O(候选×树×屋)，当前规模可接受，更大森林可缓存。
4. **存档重绑回退键**：`v.job` 回退 `type,x,z`，`v.lot` 回退 `kind,since,x,z,amount`；正常新档都用稳定 id，只有极旧档缺 id 时才走回退，理论上同位置同时间同量批次可能碰撞，但旧档本身无更好身份可用。
5. **策略实验是研究脚本，不进入默认 372 项回归**：它每次重跑约 2.5 分钟（12 个 5/10 年运行），所以放在 `--strategy` 门控下；如需进 CI 可只保留 1 年快速烟雾版或在夜间跑。
6. **既有基线问题**：`--first30 --all` 与 s34 的 `__frost-report` 404 在 `origin/main@0d0ffaf` 上已存在，本次未动；合并前需决定是否另开修复。

## 可复现运行方式（给明天的自己）
```bash
cd /home/user/frosthold/_worktrees/p1-port
node build.mjs
node tests/core.mjs                         # 372/372
node tests/budget.mjs                        # 3/3 hard gates
python3 tests/check_align.py frosthold-threejs.html
node tests/core.mjs --first30                # 五年挑战 seed 11 基准
node tests/core.mjs --strategy --years=5,10 --write=docs/strategy-curves.json
node tools/build-viewer.mjs && python3 tests/building_geometry.py
python3 tests/test_building_baseline.py && python3 tests/building_composition.py
# 可选浏览器审计（s34 已知 2 个 404 噪声，与 main 相同）
python3 tests/audit.py frosthold-threejs.html s33 s34
```
当前分支仅提交、推送 `exp/p1-port`（含 `origin/main@84d6b61` 合并），是否合入 main 由用户验收后决定。
