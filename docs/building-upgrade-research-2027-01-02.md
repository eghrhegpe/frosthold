# 建筑升级机制研究：铁匠铺补料、护林树位、裁缝冬季作用（2027-01-02）

范围：本轮**只做代码审查、契约探针与受控实验，不修改正式生产规则**。研究分支已变基到最新 `origin/main`（`f4c274d`）。全部数据在 `ca7ae1d` 重跑；`f4c274d` 新增的石路默认不启用，已校验 P5/P10/P30 快照恢复 digest 一致（`69577ff6`/`5b1892a1`/`09a0e7dc`）且铁匠铺 demo 120s 指标与 `ca7ae1d` 逐字节一致，因此沿用这批结果；若启用石路规则需重新跑基准，新增内容仅在 `docs/` 与 `experiments/`。

## 结论先行

| 议题 | 结论 | 建议动作 |
| --- | --- | --- |
| 分料架铁匠铺 | 免费把普通铁匠铺 `refill` 从 2矿/1木 调到 4矿/2木，在 supply 充足时单件工具补料效率已与付费升级接近（seed11 23.2s vs 22.5s/件）；付费升级还额外消耗 2 石 + 施工时间，且本轮的 8 年数据里工具交付反而少于普通/免费物流（seed11 21 vs 25/27）。 | 保留为实验性物流升级观察；在基础物流规则做决定前不继续加同类升级。先抽 `buildingRefillAmount(b,key)` 并决定补料批量归基础物流还是升级能力。 |
| 铁匠铺配方/批次/缓存 | 四参数 `need/batch/refill/capacity` 已分离；但 `buildingInputEntries` 目前令 `need = spec.batch`，直接把 `batch` 调大就会连带抬高开工门槛。 | 保留 `need` 与 `batch` 独立字段；补全用户建议的四类测试（并发补料不超容、多楼抢矿、完整循环仍 2矿1木、真实派工趟数下降）。 |
| 护林苗床 6→8 | 现行采伐令牌周期随成熟树数缩短，6→8 在现行令牌下 +16%~24%；把令牌周期固定回基础 6 树位口径后增益只剩 0~0.5%，去令牌后 0~2.4%。 | 暂不作为升级落地；先解决令牌额度本身对 6 树位的压制，再评估真实生态承载收益。 |
| 裁缝铺/成衣 | 成衣唯一现有效果是冬季取暖柴耗 ×(1−0.30×覆盖率)，不影响健康、幸福、温暖标记或户外劳动速度。按 25 木造价，11 人满覆盖单靠节柴约 56 年回本。 | 暂时只保留外观；不提高 `k`；若要研究冬季户外劳动/寒冷健康，应独立设计暴露模型。 |
| 升级存放与三级建筑 | 当前是每种建筑硬编码返回一个升级，没有 tier 链，也没有“自动判断”。 | 用声明式升级表/链描述，不做运行时自动 tier；“自动”只用于 UI 从瓶颈诊断派生提示。 |
| 实验效率与复用 | 实测 P10 冷重放约 34.2s，而快照恢复约 39.5ms；从 P10 快照分叉 1 年约 10.6s。8 变体场景外推节省约 67.2%（含一次建快照）~76.6%（快照已缓存）。已加入内容指纹缓存与 JSON 自动生成报告。 | 已建 `experiments/harness/`（快照、runner、指纹缓存、报告生成器）与 P5/P10/P30 快照，详见 `docs/economy-experiment-harness.md`。 |

---

## 一、铁匠铺：三方对照与 batch/need 耦合

### 1. 当前实现事实

- 生产配方：`2 铁矿 + 1 木材 → 1 工具`（`src/12-p2-tools.js`）。
- `BUILDING_BUFFERS.blacksmith`：矿石 `batch=2, capacity=8, outputWait=2`；木柴/燃料槽 `batch=1`（`fuel`），`capacity=2, need=1`（v2）。
- `buildingInputEntries(type, variant)` 当前返回：
  - `need: spec.batch`（`need` 与 `batch` 耦合点）
  - `batch: spec.batch`
  - `capacity: spec.capacity`
  - `refill` 默认等于 `batch`，普通铁匠铺 2/1，分料架升级 4/2。
- `buildingInputReady(b,key,entry.need)` 与 `jobLimit()` 以 `need` 决定能否开工；`offerBuildingInputLot/Supply` 以 `refill` 发料。
- 重复点：`offerBuildingInputLot()` 与 `offerBuildingInputSupply()` 各算一次补料量与库存不足回退。未在本轮修改生产代码。

### 2. 实验设计：三个尺度/三臂

脚本：`experiments/smithy-refill-control.mjs`（观测钩子只记录批次，不改规则）。

- `base`：现行普通铁匠铺，补料 2矿/1木，容量 8/2。
- `logistics`：通过内存 `sourcePatch` 去掉 `buildingUpgradeRefill` 的变体条件，让**未升级、不付费**的普通铁匠铺同样单次补料 4矿/2木。
- `upgrade`：保留现行规则，通过正式 GameAPI `upgradeBlacksmith` 花 2 石升级（施工完成约 39s；不同 seed 约 1140~1304s 完成）。
- 口径：`historicalFrontierFixture` v2，seed 11/23/37，5 年与 8 年各一份；每秒采样；所有经营动作走公开 GameAPI；数据在 `experiments/fixtures/upgrade-research-2027-01-02/smithy-control/`（5年）与 `smithy-control-8y/`（8年）。

### 3. 实测结果（8 年，`dTools` 为期间自产工具累计，`finalTools` 为期末库存）

<!-- AUTO:smithy-8y-table:START -->
| seed | 臂 | 铁矿趟数（批次构成） | 木材趟数（批次构成） | 补料装载工时(s) | 累计工具 dTools | 期末工具库存 | 升级完成 t(s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | base | 27（2×27） | 28（1×28） | 1011 | 27 | 17 | — |
| 11 | logistics | 15（2×5, 4×10） | 16（1×5, 2×11） | 580.7 | 25 | 17 | — |
| 11 | upgrade | 13（2×5, 4×8） | 14（1×6, 2×8） | 473.15 | 21 | 10 | 1274 |
| 23 | base | 25（2×25）（1 在途） | 26（1×26）（1 在途） | 651.15 | 24 | 13 | — |
| 23 | logistics | 27（2×25, 4×2） | 28（1×27, 2×1） | 724.85 | 27 | 16 | — |
| 23 | upgrade | 25（2×25）（2 在途） | 25（1×25）（2 在途） | 615 | 24 | 13 | 1140 |
| 37 | base | 26（2×26）（1 在途） | 27（1×27）（1 在途） | 656.25 | 26 | 17 | — |
| 37 | logistics | 24（2×21, 4×3） | 26（1×24, 2×2） | 664.65 | 27 | 19 | — |
| 37 | upgrade | 23（2×23） | 21（1×19, 2×2） | 563 | 22 | 13 | 1182 |
<!-- AUTO:smithy-8y-table:END -->

5 年结果趋势一致（`smithy-control/`）：

<!-- AUTO:smithy-5y-table:START -->
| seed | 臂 | 铁矿趟数（批次构成） | 木材趟数（批次构成） | 补料装载工时(s) | 累计工具 dTools | 期末工具库存 | 升级完成 t(s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | base | 14（2×14）（2 在途） | 14（1×14）（2 在途） | 572.85 | 13 | 11 | — |
| 11 | logistics | 8（4×8）（2 在途） | 10（1×4, 2×6）（2 在途） | 343.05 | 16 | 14 | — |
| 11 | upgrade | 9（2×1, 4×8）（1 在途） | 11（1×4, 2×7）（1 在途） | 352.95 | 16 | 14 | 1274 |
| 23 | base | 16（2×16） | 16（1×16） | 354.4 | 15 | 12 | — |
| 23 | logistics | 13（2×11, 4×2） | 16（1×15, 2×1） | 287.35 | 15 | 13 | — |
| 23 | upgrade | 15（2×15） | 16（1×16） | 349 | 15 | 13 | 1140 |
| 37 | base | 16（2×16） | 17（1×17） | 320 | 16 | 14 | — |
| 37 | logistics | 14（2×12, 4×2） | 16（1×15, 2×1） | 320.65 | 16 | 14 | — |
| 37 | upgrade | 17（2×17） | 16（1×14, 2×2） | 340.05 | 16 | 14 | 1182 |
<!-- AUTO:smithy-5y-table:END -->

### 4. 解读

1. **供应相对充足时（seed11）**：普通铁匠铺免费改成 4/2 后，8 年铁矿趟数 27→15、补料装载工时 1011→580.7s（−42.6%），但 dTools 27→25；付费升级 13 趟 / 473.15s（−53.2%），dTools 21。按每件工具摊补料装载工时：base 约 37.4s/件、logistics 约 23.2s/件、upgrade 约 22.5s/件——免费物流已经拿到几乎相同的单件补料效率（差约 3%），付费升级却减少了工具交付，不能证明是更好的投资。
2. **供应偏紧时（seed23/37）**：`logistics` 的 4 矿批次只有 2/2 次，`upgrade` 的 4 矿批次为 0（seed23、seed37 全部退化成 2 矿，因库存不足）。seed23 装载工时为 base 651.15 / logistics 724.85 / upgrade 615s，对应 dTools 24/27/24；seed37 为 656.25/664.65/563s，对应 dTools 26/27/22。upgrade 在 seed37 装载较低但少产 4~5 件工具，按单件约 25.6s，反而差于 base 25.2s 与 logistics 24.6s；说明升级既不能稳定兑现合批，还可能因 2 石与施工时机扰动经营。
3. **理想 50% 趟数下降只在原料持续充足时成立**：实测 seed11 铁矿趟数下降 44%~52%，但按工具交付归一后免费物流≈付费升级；`supplyLoadedSec` 的绝对下降不等于净劳动收益，必须扣除少产工具与施工成本。之前 1.05 年回收期估算不适用于这些实测口径，不能作为定价依据。
4. **本质判断**：当前分料架升级是把 `refill` 这个基础物流参数锁在付费变体后；普通铁匠铺免费拿到同一参数后，单件补料效率与工具交付没有稳定劣势，甚至更好。若基础物流规则未来允许更大的补料批，这款升级会失去独立价值。建议在基础物流层决定 `refill` 归属前，保留升级仅作实验性变体，不再复制同类升级。

### 5. 契约探针结果

脚本：`experiments/smithy-refill-contracts.mjs`，输出 `experiments/fixtures/upgrade-research-2027-01-02/smithy-refill-contracts.log`。

- **A 双搬运工并发**：两名搬运工各领 4 矿领出 8，在途+本地达容量 8，第三人返回 `null`；交付后本地 8，再补返回 `null`。木槽已有 1 木时只能补 1 木，不会凑成 2 满批超容。
- **B 完整生产消耗**：`p2.jobs.blacksmith.work` 每件工具实际消耗 2 矿 + 1 木；4 矿 2 木可做 2 件；3 矿 1 木仍可开工并剩 1 矿。
- **C 多铁匠铺竞争有限矿石**：升级（rack）+ 普通两座，库存 6 矿，经真实 `offerBuildingInputSupply`：rack 先取 4，plain 取 2，合计 6 不超发，rack≤4、plain>0（普通楼未被饿死）。
- **D batch/need 耦合**：当前 `batch=2, need=2, refill=4, cap=8`，3 矿 1 木时 `jobLimit=1`；朴素 `sourcePatch` 把 buffers `batch` 2→4（不加 refill 分离）会变成 `batch=4, need=4`，3 矿时 `jobLimit=0`。证明只需改基础批次就会连带动到开工门槛。

### 6. 建议（不本轮改生产规则）

- 抽出公共 `buildingRefillAmount(b, key)`，让 `offerBuildingInputLot` / `offerBuildingInputSupply` 的路由、数量与回退共用一处。
- `need`（每炉开工需求）与 `batch`（基础批次）尽早独立配置，`need` 由配方派生，而不是等于 `batch`。
- 将上面四类契约补进 `tests/smithy-upgrade.mjs`（本轮只在 `experiments/`，未动 `tests/`）。
- 分料架定价 2 石之前，先用快照 harness 跑多 seed 的“供给充足/偏紧”两组，观察 `loadedSec` 与工具交付差异；如果改为基础物流免费支持大 batch，则移除或重做该升级能力。

---

## 二、护林苗床 6→8 树位研究

### 1. 现状规则事实（源码）

- `src/00-scene.js`：`MANAGED_FOREST_SLOT_CAP=6`，`managedForestSlotCap()` 在实体材料模式下返回 6（旧模式 1）；`treeCapacity = max(originalTreeCount + grid.length, grid.length * 6)`。
- `plantedTreeSlot(cell,species)`：要求 `forestLand`、本格 `occupied.length < cap` 且 `history.length < cap`、全图 `treePositions.length < treeCapacity`；在 9 个偏移中选离历史记录最远的位置；优先复用 `state==='removed'` 的旧记录（保持 id/位置，不新增记录）；新记录为 `state='sapling', growLeft=saplingSeasons, planted=true`。
- `forestTask(b,id,...)`：对空地格（id<0）统计该格非 removed 树数，达到当前 `managedForestSlotCap()` 就拒绝补种；树桩/成熟树走正 id，不经过空地 cap 判断。
- 伐木令牌（`src/45-villager-ai.js`）：`forestCutBudget` / `forestryPlan` 的周期 = `forestRegrowSeconds / forestMatureIn(b)`，而 `forestMatureIn` 统计该护林小屋半径内非 removed、非 stump 的树数。树位变多 → 成熟树变多 → 令牌周期变短 → 单位时间允许采伐量增加。
- 拆除：`demolishBuildingCore` 只清建筑输入、释放村民、退木材、清 grid.build/网格，不触碰 `treePositions`；建屋时 `clearForestCells(fresh)` 会清掉占地格已有树。

### 2. 契约探针结果

脚本：`experiments/forestry-seedling-yard-contracts.mjs`，输出 `experiments/fixtures/upgrade-research-2027-01-02/forestry-seedling-yard-contracts.log`。

- **种植上限**：cap=8 的合成林场中同一格可新增第 7、8 号独立记录（id 130–137，sapling / growLeft=6 / planted=true），使用 9 个偏移中的 8 个；第 9 个补种返回 `null`；`forestTask` 对已满格拒绝空地补种；建筑占用格 `plantedTreeSlot=null`。
- **旧树复用**：天然成熟树 `removeTreeInstance` 后同格补种复用原 id/位置，不增加记录数；cap=6 时第 7 个空位返回 `null`。
- **重叠覆盖**：两座护林小屋相距 2.2（高重叠），A 覆盖 60 格、B 覆盖 56 格，共享 41 格，并集 75 格；共享格占 A 的 68.3%、B 的 73.2%。当前每格占用是全村格级计数，不区分是哪座楼；若未来只升级一座楼，必须明确重叠格上限口径，否则会出现共享覆盖格自动获益/免费搭车。
- **拆除建筑**：含 stump+sapling 共 138 条树木记录，拆除前后 `serializeTreeRecords` 完全一致，树状态不变，只清空建筑格。注意：建屋时已被 `clearForestCells` 清掉的占地树不会在拆屋后恢复。
- **存档**：8 树位（同一格 8 棵 sapling）保存/重载后记录数 138、格内 8 棵一致；用 cap=6 客户端读同一存档仍保留全部 8 条记录（读档只校验全局 `d.trees.length <= treeCapacity`，无逐格上限检查）；stump 补种走正 id，绕过空地 cap 判断。

### 3. 密度/令牌实验

脚本：`experiments/forestry-seedling-density-probe.mjs`，12 格合成林场、seed37、只留护林、5 年、1s 步进；数据 `experiments/fixtures/upgrade-research-2027-01-02/forestry-seedling-density-5y.json`。

三臂：`base6` 初始 6/上限 6；`grow8` 初始 6/上限 8（自然长到 8）；`prefill8` 初始 8/上限 8。
令牌模式：`current` 现行（周期=regrow/当前成熟数，reserve6 burst2）；`fixed6` 周期固定按基础 6 树位口径（12×6=72 成熟树）；`no_token` 不限额。

<!-- AUTO:forestry-table:START -->
| 护林员 | 密度臂 | current 5年木（相对 base6） | fixed6 木（相对 base6） | no_token 木（相对 base6） | current 令牌空等(人秒) |
| --- | --- | --- | --- | --- | --- |
| 2 | base6 | 135（+0%） | 181（+34.1%） | 181（+34.1%） | 705 |
| 2 | grow8 | 157（+16.3%） | 182（+34.8%） | 182（+34.8%） | 209 |
| 2 | prefill8 | 176（+30.4%） | 190（+40.7%） | 190（+40.7%） | 201 |
| 3 | base6 | 134（+0%） | 209（+56%） | 208（+55.2%） | 2221 |
| 3 | grow8 | 166（+23.9%） | 209（+56%） | 213（+59%） | 1397 |
| 3 | prefill8 | 180（+34.3%） | 219（+63.4%） | 222（+65.7%） | 1200 |
<!-- AUTO:forestry-table:END -->

解读：

1. 现行令牌下 6→8 有 +16%~24% 木材（相对 base6 current），但把令牌周期固定回基础 6 口径（`fixed6`）后 `grow8` 相对 `base6` 只有 0~0.6%（2、3 护林员），去掉令牌后 0~2.4%。**密植增量主要来自成熟树数变多导致令牌周期缩短，即绕过人工采伐额度，而不是每棵树生长更快或生态承载力提升。**
2. 现有 6 树位本身被令牌严重掐住：2 护林员 current 135 → fixed6 181（+34%），3 护林员 134 → 209（+56%），令牌空等 705/2221 人秒。先修令牌口径的收益远大于 6→8。
3. `prefill8` 在 fixed6 下还能 +5%（2 护林员）/ +4.8%（3 护林员），且 current 下 +30%~34%，说明初始已有 8 棵成熟树能带来一点库存缓冲；但这不是“升级带来的生态承载力”，且大量收益仍来自令牌周期放水。

### 4. 若未来实现 6→8 的条件建议

1. **先定令牌政策**：要么令牌按建筑/固定额度（基础 6 树位口径）与树位脱钩，要么明确新树位如何线性提高采伐额度并做多 seed 基准；否则 8 树位只是把采伐上限漏洞放大。
2. **逐格容量归属**：建议 `cellCap(cell) = max(被覆盖格子的活跃护林小屋的 managedForestSlotCap())`，与当前“任一覆盖楼判断”的精神一致；需在文档/UI 明示：升级楼与普通楼重叠覆盖的格子也会升到 8，若不想免费搭车，则采用树记录加 `ownerBuildingId`、普通楼每格仍限 6 的显式配额方案的二选一。
3. **全局与存档**：`treeCapacity` 若支持 8 树位应改为 `grid.length*8`（或按 `forestLand` 格实际上限求和）；读档仍保留旧档超量树；cap6 降级读档只限制新空地补种，不删已有超量树。
4. **拆除与占格**：保持“已有树木不因拆屋消失”；同时记录建屋清占地树不可恢复的事实。`stump` 补种绕过空地 cap 的行为需要明确是否也要受新树位上限约束（当前绕过）。
5. **必须补的测试**：重叠覆盖双楼（一升一未升）、拆屋/重建、8 树位存档往返、cap6 读 8 树位档、stump 补种上限、令牌周期在 6/8 下的一致性。

---

## 三、裁缝铺与成衣的冬季作用（只保留外观）

### 1. 现状接线事实

- `src/18-tailor.js`：裁缝铺造价 `P2_TAILOR_WOOD_COST=25` 木材（注意旧草案的 7 木已过时）；配方 2 皮革 → 1 成衣；覆盖系数 `k=0.30`；成衣覆盖率=`clamp(clothes/pop,0,1)`；冬季柴耗倍率 `1 - 0.30×coverage`；成衣+在途 ≥ 人口时停产。
- `src/50-world-step.js`：冬季住宅热负荷 `rate × heatMult × dt`，先烧住宅本地柴垛 `b.inputs.firewood`，不足部分从全村库存兜底；无家可归者按 `0.012/s/人 × heatMult`。`heatMult` 只在 `clothes>0` 时启用。
- `src/15-p2-wellbeing.js`：`warm = !winter || firewoodHousingStock()>0`；幸福 `70 + (warm?10:-25) + (有工具?5:-15) - (breach?20:0)`；健康只由营养/饥饿驱动（`40 + 60×effectiveNutrition - (starving?40:0)`）；`p2WorkInterval` 只看幸福，不区分季节/成衣。
- `45-villager-ai.js` / `49-economy.js` 中与 winter 有关的只有秋季收田提前调度和口粮消耗率，没有冬季户外劳动速度惩罚，也没有成衣相关接线。

### 2. 冬季实机探针

脚本：`experiments/tailor/clothes-winter-role-probe.mjs`，数据 `experiments/fixtures/upgrade-research-2027-01-02/tailor-clothes-winter-role.json`。
真实冬季夹具（seed37 存档改冬季，防火食物充足，5 人口，89s）。口径注意：必须用住房供暖总池 `p2.housingHeat.stock()`（全村库存 + 住宅/议事厅本地柴垛）；只看 `resources.firewood` 会漏掉议事厅完工时搬运进本地柴垛的 4 柴，误判比例（这是本轮实际踩到并修正的坑）。

<!-- AUTO:tailor-arms-table:START -->
| 方案 | clothes | 冬季柴耗（供暖总池） | 与裸穿比 | 健康变化 | 幸福变化 | warm |
| --- | --- | --- | --- | --- | --- | --- |
| 裸穿 | 0 | 5.34 | 1 | 85→54.825 | 85→65 | true |
| 半覆盖 | 2 | 4.699 | 0.88 | 85→54.825 | 85→65 | true |
| 满覆盖 | 5 | 3.738 | 0.7 | 85→54.825 | 85→65 | true |
| 零柴裸穿 | 0 | 0 | — | 85→54.825 | 85→30 | false |
| 零柴满覆盖 | 5 | 0 | — | 85→54.825 | 85→30 | false |
<!-- AUTO:tailor-arms-table:END -->

结论：成衣当前只降低取暖柴耗，满覆盖精确省 30%，半覆盖按覆盖率线性；不改变健康、不改变幸福、断柴时也不能把 `warm` 变 true；不改变劳动速度。夹具中健康从 85→54.825 是营养品类单一（仅谷物）导致的营养目标下降，与成衣无关。

### 3. 节柴回本测算（按现价 25 木）

满覆盖每人每冬省 `90 × 0.012 × 0.30 = 0.324` 柴（8 柴=1 木）：

<!-- AUTO:tailor-payback-table:START -->
| 人口 | 每冬省柴 | 折木 | 25 木造价单靠节柴回本年数（未计人工） |
| --- | --- | --- | --- |
| 5 | 1.62 | 0.203 | 123.5 年 |
| 11 | 3.564 | 0.446 | 56.1 年 |
| 20 | 6.48 | 0.81 | 30.9 年 |
<!-- AUTO:tailor-payback-table:END -->

旧草案“7 木裁缝铺 11 人约 15.7 年”已不适用；正式常量是 25 木，且未计皮革（每件 2 皮革）与人工。仅靠节柴回本极慢。

### 4. 建议

- 劈柴场与裁缝铺暂时只保留外观，**不急于提高节柴倍率**；提高 `k` 只会用数值掩盖成衣缺少玩法作用的问题。
- 若未来要研究衣物对冬季户外劳动、寒冷健康、供暖的作用，建议独立设计“暴露模型”（例如按户外工作时长/季节/是否有住宅供暖与成衣覆盖计算寒冷暴露，再影响健康恢复或情绪），不要直接塞进现有健康公式或幸福公式，也不要与取暖柴耗倍率混为一谈；上线前应像本轮一样用真实冬季夹具+快照 harness 做量化验证。

---

## 四、升级存放方式与“三级建筑”自动化

当前源码只有按建筑类型硬编码的单个升级查询（如 `buildingUpgrade(b)` 对 house/granary/blacksmith 返回对应升级），`buildingUpgradeActions` 从它派生一个列表；**没有 tier 字段、升级链、自动判断**。

建议：

1. **声明式静态升级表**：每种升级一个数据对象，包含 `id/type/tier/requires/variant/cost/refill/mods/label/desc`，由统一函数从表派生 `buildingUpgradeActions`、HUD 标题、GameAPI observe 标签、存档 variant 校验与测试矩阵。避免每种建筑再写一套 if。
2. **不做运行时“自动 tier”**：升级是玩家显式选择（`upgradeHouse/Granary/Blacksmith`），tier 只是数据中的有序节点；不要把“是否升级/能否升三级”交给运行时启发式自动决策，否则难以写契约测试、难以解释、也不符合“每个升级有不同购买理由”。所谓“自动判断”最多是 UI/建议层根据 `observe/explain` 的建筑瓶颈生成提示，不改变规则。
3. **三级建筑**：只有当二级变体已经提供独立于基础机制的新能力（而不是数值膨胀或基础缺陷补丁）时，才在链表中加入 tier3；同一 type 多个升级时，用明确前置 `requires` + `building.variant`（或 `upgradeId`）与迁移函数。先定义扩展点与表结构即可，本轮不实现三级数据。
4. **单点规则与回归**：抽出 `buildingRefillAmount(b,key)`；新增表级不变量测试（唯一 id、合法 type、cost 合法、无循环前置、variant 可读档）；每个变体保留契约测试，经济价值判断迁到快照 harness 扫描，而不是复制多年全历史脚本。

---

## 五、未解决风险与后续

- 本轮未修改任何生产源码/构建规则；上述建议未落地。
- 铁匠铺实验只有 3 个 seed/单条历史策略；缺少“供给持续充足”的受控场景，后续应在 P30 快照上做 supply-normalized 对照。
- 护林 6→8 的重叠格归属和全局 treeCapacity 只是设计建议，未实现；`stump` 补种绕过空地 cap 需要产品确认。
- 裁缝成衣目前只有外观与冬季节柴系数；户外劳动/寒冷健康仍是空白机制，未设计数值。
- **实验提速基础设施已经落地并实测**，见 `docs/economy-experiment-harness.md`；P50 承压快照因现有历史日程策略 7 年内到不了 30+ 人口，暂留接口未伪造。
- 实验结果缓存按内容指纹复用；`docs/economy-experiment-harness.md` 与主报告表格由 `experiments/harness/report.mjs` 从 JSON 自动生成（`--check` 防漂移）。旧 5 个研究脚本本身尚未接入 runner/cache，仅其数据自动汇表。

## 六、复现

```bash
# 在仓库根目录（研究分支）
node build.mjs

# 1) 铁匠铺三方对照（5年 / 8年）
for seed in 11 23 37; do
  for arm in base logistics upgrade; do
    node experiments/smithy-refill-control.mjs --arm=$arm --seed=$seed --years=5 \
      --out=experiments/fixtures/upgrade-research-2027-01-02/smithy-control/$arm-seed$seed.json
    node experiments/smithy-refill-control.mjs --arm=$arm --seed=$seed --years=8 \
      --out=experiments/fixtures/upgrade-research-2027-01-02/smithy-control-8y/$arm-seed$seed.json
  done
done

# 2) 铁匠铺契约探针
node experiments/smithy-refill-contracts.mjs \
  > experiments/fixtures/upgrade-research-2027-01-02/smithy-refill-contracts.log

# 3) 护林密度与树位契约
node experiments/forestry-seedling-density-probe.mjs --years=5 \
  --out=experiments/fixtures/upgrade-research-2027-01-02/forestry-seedling-density-5y.json
node experiments/forestry-seedling-yard-contracts.mjs \
  > experiments/fixtures/upgrade-research-2027-01-02/forestry-seedling-yard-contracts.log

# 4) 裁缝冬季角色探针
node experiments/tailor/clothes-winter-role-probe.mjs \
  --out=experiments/fixtures/upgrade-research-2027-01-02/tailor-clothes-winter-role.json
```

注意：5 个研究脚本全量重跑（含 18 份 5/8 年铁匠铺数据）串行约 15 分钟级；本轮在 4 核上用 3 路并行重跑约 10 分钟内。日常调参请改用 `experiments/harness/` 的快照分叉与指纹缓存；文档表格用 `node experiments/harness/report.mjs` 自动同步。
