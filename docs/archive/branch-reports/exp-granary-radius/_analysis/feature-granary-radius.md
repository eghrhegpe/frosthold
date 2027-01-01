# P1-2「最近粮仓 / 服务半径聚合分配 + 搬运吞吐指标」评估

**一句话结论：建议进入下一轮，但先做“只读搬运吞吐 + 半径可视化/最近仓选择观测”；不建议现在把距离系数乘进全局口粮消耗，因为那会同时改动履约语义、健康/断粮曲线和 golden，且当前没有逐人取粮链路可承接。**

> 评估分支：`exp/granary-radius`（从 `main` HEAD `1bcc564` 检出）。本文件只记录设计与最小只读埋点；未改测试、文档、`REPORT.md` 或主工作区。

## ① 具体新增/替换什么

### 现状调用链

- 全局吃饭消耗在 `stepWorld()`：`src/50-world-step.js:25-29`，当前直接执行
  `p2.food.consume(villagers.length*dt*(winter?.035:.018))`；冬季木柴另在 `:28` 扣除。
- `p2.food.consume()` 在 `src/13-p2-food-types.js:85-99`：先 `syncFoodTypes()`，按 `granaries()` 顺序扣各仓 `foodStock`，再用 `deductFoodTypes()` 按品类存量最大优先扣，最后 `resources.food=foodTypesSum(t)`。
- 食物入库在 `p2.food.add()`：`src/13-p2-food-types.js:66-84`，按 `[null, ...granaries()]` 找仓容，并把实际入库量写入 `dest.foodStock`。
- 搬运目标与入库选择在 `src/42-harvest.js`：`collectLot()` 拾取（`:46-55`）、`finishLot()` 送达并 `p2.food.add()`（`:56-86`）、`reserveFoodStore()` 预留仓位（`:106-109`）、`foodDeliveryApproach()`/`stockpileApproach()` 找卸货点（`:110-125`、`src/40-pathfinding.js:115-142`）。
- 粮仓容量和中央堆场：`granaryCapacity=120`、`depotFoodCapacity=270`、`foodCap()=270+120*granaries().length`，见 `src/35-hud.js:1-8`。
- 搬运工调度：`haulTarget` 与 `activeHaulers()` 在 `src/42-harvest.js:133-147`；空闲工人在 `src/45-villager-ai.js:257-259` 先按目标搬运，随后仍有紧急拾取兜底。因此 `haulTarget` 目前是“优先补足目标”，不是硬搬运上限。

### 路径 A：纯聚合距离系数（不推荐作为第一步）

在 `src/50-world-step.js:27` 前计算一个 `granaryServiceFactor`，再把系数乘进需求量：

```js
const demand = villagers.length * dt * (winter ? .035 : .018);
p2.food.consume(demand * granaryServiceFactor());
```

距离口径建议：

1. **低成本聚合口径**：以已完工民居为居住锚点（没有民居时退化到议事厅/中央堆场或村民平均位置），用曼哈顿距离或道路权重距离到“最近可用食物仓”。`granaries()` 只含完工粮仓（`src/35-hud.js:5`），`null` 代表中央堆场，因此无粮仓时应退化到中央堆场；中央堆场也不可达或无食物时返回“不可计算/默认 1”，不要伪造惩罚。
2. **精确口径**：复用 `reachableApproach()` 的多目标 Dijkstra（`src/40-pathfinding.js:38-57`）计算实际可达路径成本，供选中粮仓的半径圈、放置预览和低频缓存使用。每 tick 对每栋民居跑 Dijkstra 不划算；应按建筑/道路变化失效缓存，或在 1 Hz 统计采样时计算。
3. **覆盖口径**：可同时给“人口加权平均最近距离”“被半径覆盖的民居比例”“无覆盖人口比例”。半径阈值和衰减曲线必须多 seed 标定；当前只能给实验区间，例如覆盖效率先在 `0.85–1.0` 扫描，**不能写成已验证平衡值**。

关键语义问题：**把系数乘进 `consume()` 会让“粮仓远”表现为食物消耗变少、库存反而更慢下降**。这不是可靠的“距离导致吃不到饭”。若要表达配送延迟，应区分：

- 理论需求 `demand`；
- 实际成功扣减 `took`（`consume()` 已返回，但 `src/50-world-step.js:27` 目前忽略返回值）；
- 履约率 `took/demand`；
- 未履约原因（库存不足、仓不可达、搬运/配送吞吐不足）。

若未来真的做距离惩罚，建议只作为独立实验开关/平衡常量，默认 `1`，并让健康/营养使用“实际履约率”而不是只看 `resources.food`。否则会出现“粮还在仓里，但全局消耗被系数降低、健康却可能因另一套公式变化”的归因混乱。

### 路径 B：服务半径分配 + 搬运吞吐统计（推荐先做）

分三层，且第一层不改变任何消耗数值：

1. **只读搬运吞吐（本轮原型已做最小埋点）**
   - 拾取时记录 `gameTime`；成功送达加工食物时累计批次、入库量和拾取→送达时长。
   - 已有可直接展示的量：待运批次、运输中批次（`src/70-pages.js:29`）、`activeHaulers()`/`haulTarget`（`src/70-pages.js:38`）、`deliveries.food`（`src/42-harvest.js:77`）。
   - 建议再补：平均搬运时长、最长/近期 P90、等待时长（地面批次 `since` 到拾取）、在途食物批次数、近 30/60 秒入库速率。
2. **最近仓/覆盖观测（不改库存归属）**
   - 半径可视化只在选中粮仓或放置预览时出现，使用真实可达格；HUD 现有粮仓检查文本在 `src/35-hud.js:19-23`，可扩成“最近民居/覆盖民居/平均路径成本”。
   - 经济页已有每秒采样的 `ledger` 与 `received`（`src/49-economy.js:4-9`、`105-134`），可计算滚动入库速率；无需新增持久化序列。
3. **分配规则实验（后置）**
   - 当前 `consume()` 按 `granaries()` 数组顺序扣仓（`src/13-p2-food-types.js:91-96`），不是按民居距离扣。若要做“最近仓优先分配”，应新增距离排序后的扣仓顺序，但这会改变各仓 `foodStock` 分布，进而影响后续 `storageRoom()`、入库预留和搬运路线；属于数值/状态行为变更，需要独立场景和 golden 评审。
   - 真正的“居民从仓里取饭回家”仍是 P3-1 的个体状态；本轮不做个人背包、家庭库存或逐人回家路径。

### 数据流、存档与守恒

- 只读统计流：`collectLot()`/`finishLot()` → 内存 `foodHaulStats` → 经济/总览页读取；不进入 `resources`、不进入 `save()`。现有存档是显式字段白名单（`src/60-persistence-loop.js:2`），所以本轮原型不会新增存档字段，读档后统计重置为当前运行窗口。
- 若后续要持久化滚动窗口，应在 `save()` 显式加 `haulStats`，在 `load()` 给默认值和旧档迁移；不要把统计对象塞进 `resources` 后依赖 `{...resources}` 的非枚举技巧。
- 守恒仍由 `syncFoodTypes()` 和 `consume()` 保证：任何真实食物变动都走 `p2.food.add/consume`，`resources.food=foodTypesSum(t)`（`src/13-p2-food-types.js:57-62`、`97-99`）。统计计数器只能读取，不能参与库存计算。
- 若系数进入生产代码，必须保留 `sum(foodTypes)===food`，并为饥饿、新居民、狼袭等不同 `consume()` 来源区分 `source`；不能让出生扣 10 或狼袭扣 12 被误当成饥饿履约。

## ② 对「深度」的影响

当前“摆哪”主要影响生产点到仓库的搬运路径，但玩家缺少距离、等待、在途和入库速率反馈，因此难以把“粮仓位置/数量/搬运工人数”转成可计算决策（`docs/frosthold-vs-banished-analysis.md:118-127`；`_analysis/part-f-gap-analysis.md:85-94`）。

可被玩家感知的反馈应是：

- 选中粮仓/放置时显示真实可达服务圈、覆盖民居数和平均距离；
- 总览或经济页显示“近 60 秒口粮入库速率、平均搬运时长、待运/在途批次、搬运工目标/实际”；
- 当仓库满、待运积压或搬运工饱和时，给出对应可执行提示（增仓、补搬运工、调整道路/位置）。

但要诚实区分：**只加统计和半径圈会增强诊断与空间规划反馈，不自动产生“粮仓远就饿死人”的深度。** 若玩家移动粮仓后平均搬运时长/积压没有可复算响应，或指标只在选中时短暂出现，它仍更像仪表盘。深度成立的条件是：布局变化通过搬运吞吐、仓容或后续履约率产生可见后果；若聚合系数只是让消耗变慢，反而可能制造错误因果。

## ③ 对「易操作」的影响

总览页已经较满（`src/70-pages.js:24`），建造页已有“待取/运输中”（`:29`），居民页已有搬运工目标（`:38`）。不建议再常驻一块复杂物流面板或让所有粮仓常显半径圈。

低噪声做法：

- 总览“实际交付累计”卡片只增加一行汇总，例如“近 60 秒入库 X · 平均搬运 Y 秒 · 在途 Z 批”；
- 详细曲线、等待时长、覆盖民居和距离分布放进经济页或粮仓检查面板；
- 半径圈仅在选中粮仓、放置粮仓或开启“物流覆盖”开关时显示；
- 告警只在可操作时出现：仓满、待运积压超过阈值、搬运工目标长期未补足；不把正常的短时移动标成警告。

指标命名必须是“口粮入库/搬运耗时”，不能在没有居民取食链路时写成“居民取食交付率”。后者应等 `demand/took` 履约统计和实际分发语义落地后再使用。

## ④ 对「写实」的影响

这是从“全局扣粮”向“空间/覆盖约束”靠近的一小步，但不是逐人吃饭模拟。

- 本轮仍保持：食物按总人口和季节速率全局消耗（`src/50-world-step.js:27`），居民没有回家取粮、个人库存或家庭库存。
- 半径、距离、搬运时长和吞吐只能解释“生产—入库”的物流效率；若再做需求履约率，也只是聚合层面的配送/可得性近似。
- 明确不做：逐人回家取粮、餐桌/家庭库存、市场商贩 AI、马车与货物体积、完整市场覆盖。这些属于 `_analysis/part-f-gap-analysis.md:199-201` 所述的更重方案，应在聚合方案经多 seed 与真机试玩验证仍无法归因后，再按 P3-1 单独立项。

## ⑤ 成本、风险、是否值得做

### 量级与受影响文件

- **只读搬运统计：S。** 本轮仅改 `src/42-harvest.js`，约 16 行新增/少量插入；不新增存档字段、不改数值。
- **半径缓存+可视化+最近仓分配观测：S–M。** 预计涉及 `src/40-pathfinding.js`（缓存/可达格）、渲染/选中交互（`src/30-bootstrap-input.js` 或对应场景文件）、`src/35-hud.js`、`src/49-economy.js`/`src/70-pages.js`，并需要缓存失效与场景测试。
- **距离系数/履约率进入消耗：M。** 至少涉及 `src/50-world-step.js`、`src/13-p2-food-types.js`、可能的平衡常量/存档迁移、健康与断粮测试；属于核心契约变更。

### golden 与测试风险

- T6.2 锁定 3 年脚本局的 `food`、`deliveries`、`villagerStates` 等字段（`tests/core.mjs:970-998`）。当前 T6 布局不建粮仓，但只要系数默认非 1，或最近仓扣减改变了有仓场景的库存分布、搬运时序、村民状态，就可能使 golden 失败。
- T9.3/T9.6 明确断言四品类守恒、优先扣品类和 `sum===food`（`tests/core.mjs:1417-1556`）。任何直接改 `resources.food`、绕过 `deductFoodTypes()` 或改变消耗金额的实现都会碰到这些断言。
- 本轮只读埋点不参与模拟数值，`node build.mjs` 与 `node tests/core.mjs` 均通过；没有更新 `tests/golden.json`。
- 若未来启用系数，应默认 `1` 或独立 feature flag，先跑固定种子场景与多 seed 分布；不得为了让 T6.2 变绿而直接改 golden。本任务预算内未跑多 seed，也未新建实验脚本。

### 结论

**推荐“进入下一轮”，但范围限定为：**

1. 先把搬运时长、在途/等待、入库速率和仓容/搬运工目标做成可读指标；
2. 再做与实际寻路一致的粮仓覆盖可视化和最近仓选择观测；
3. 距离系数/履约惩罚暂缓，直到有受控布局对照、多 seed 分布和健康/断粮归因方案，并通过独立实验确认。

若下一轮发现“粮仓位置/数量变化”不能让搬运时长、积压或入库速率产生可复算响应，或玩家仍无法理解瓶颈，则降级为“观察项”，不继续增加空间系数。

### 可复算验收判据（建议下一轮写成场景）

1. **数值安全**：同一固定种子和布局下，开启只读统计前后 `resources.food`、`foodTypes` 四项、`deliveries`、村民状态与 T6.2 golden 完全一致；`node build.mjs`、`node tests/core.mjs` 通过。
2. **搬运时长正确**：构造已知拾取时刻和送达时刻的食物批次，断言平均时长、批次数、入库量与 `deliveries.food` 一致；部分入库、原粮送磨、送达失败时不重复计数或把 `active` 减成负数。
3. **空间响应单调可解释**：在其他条件相同的受控布局中，把粮仓从远处移到生产/居住侧或增加粮仓后，实际路径成本、平均搬运时长/等待和在途批次应出现可复算变化；半径圈覆盖格与 Dijkstra 可达结果一致。
4. **容量/人力口径正确**：页面同时显示食物上限、各仓已存/预留/剩余、`activeHaulers()/haulTarget` 与待运批次；不得把 `haulTarget` 描述成硬上限（紧急兜底仍可搬运）。
5. **若做系数**：默认关闭或为 1；开启后 `sum(foodTypes)===food` 仍成立，需求/成功扣减/未履约原因可分别统计，T6.2/T9.x 的预期变更经评审并更新，多 seed 分布显示布局差异而非单次偶然。

## 原型记录

- **做了原型**：仅修改 `src/42-harvest.js`。
  - `collectLot()` 在实际拾取食物批次时写入 `foodPickupAt`，并增加 `pickups/active/peakActive`。
  - 新增 `recordFoodHaulEnd()`，在食物成功送达时累计 `deliveries/amount/seconds`；送磨或未产生口粮入库时只释放在途计数，不虚构送达时长。
  - 指标挂到 `p2.haulStats`，不写入 `resources`、`groundLots` 或存档。
- 构建：`node build.mjs` 成功，输出 `built frosthold-threejs.html: 20 modules ... 192103 bytes`。
- 回归尾部 3 行（长 JSON 截断）：

```text
PASS T10.2 a 2-hour-old save reloads byte-identical world state ...
PASS T10.3 growth is gated by health (>=50) and sustained famine sheds villagers ...
CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 30404 ms total
```

- 未做 UI 展示、未加测试断言、未做距离系数；原因是 8 分钟硬预算内优先保证数值安全和可提交的最小埋点，展示与场景断言应随下一轮功能卡完成。

## 证据引用

- `docs/frosthold-vs-banished-analysis.md:73-104`：人均消耗、经济曲线与加工/仓储瓶颈背景。
- `docs/frosthold-vs-banished-analysis.md:118-127`：物流/空间对比、全局扣粮导致布局后果弱、建议半径与吞吐统计。
- `docs/frosthold-vs-banished-analysis.md:230-236`：P1-2 原始范围、M 量级、半径/吞吐/可选系数与“不要求逐人回家取粮”。
- `_analysis/part-f-gap-analysis.md:29`：空间物流缺口与全局扣减。
- `_analysis/part-f-gap-analysis.md:85-94`：搬运链路、缺仓库→居民分发、吞吐与最近仓替代方案。
- `_analysis/part-f-gap-analysis.md:163-164`：加工/仓储/劳力/消耗传导链。
- `_analysis/part-f-gap-analysis.md:199-201`：完整市场/家庭库存过重，先做聚合半径、吞吐和容量/搬运工上限。
- `_analysis/part-f-gap-analysis.md:235-240`：P1-2 验收方向与 M 量级。
- `src/50-world-step.js:25-29`：全局口粮/木柴消耗调用点。
- `src/13-p2-food-types.js:42-63`：`syncFoodTypes()` 守恒与旧档迁移。
- `src/13-p2-food-types.js:66-99`：`p2.food.add/consume`、仓序、品类扣减和总和恢复。
- `src/42-harvest.js:46-55`：`collectLot()` 拾取时刻。
- `src/42-harvest.js:56-86`：`finishLot()` 送达、入库、`deliveries` 累计。
- `src/42-harvest.js:106-131`：仓位预留、食物卸货点选择和 `reserveLot()`。
- `src/42-harvest.js:133-153`：`haulTarget`、`activeHaulers()`、积压批次统计。
- `src/40-pathfinding.js:38-57`：多目标 Dijkstra/可达搜索。
- `src/40-pathfinding.js:115-142`：中央堆场与粮仓卸货候选、路径成本。
- `src/35-hud.js:1-23`：仓容、食物上限、粮仓检查文本。
- `src/49-economy.js:1-9`：每秒 `ledger` 与 `deliveries` 采样。
- `src/49-economy.js:105-134`：经济页现有库存/交付/曲线展示。
- `src/70-pages.js:24`：总览页现有食物、交付和告警密度。
- `src/70-pages.js:29`：待取/运输中批次展示。
- `src/70-pages.js:38`：居民页搬运工目标与实际人数。
- `src/45-villager-ai.js:257-259`：搬运目标之后仍有紧急拾取兜底。
- `src/60-persistence-loop.js:2-3`：存档显式字段与读档恢复。
- `tests/core.mjs:970-998`：T6.2 golden 字段和逐键比较。
- `tests/core.mjs:1417-1556`：T9.3/T9.6 食物四品类守恒、消耗顺序与精确数值断言。
