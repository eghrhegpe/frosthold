# 模拟引擎 CPU 热点与铁匠铺补料批次退化因果研究（2027-01-02）

本轮结束实验 harness 基础设施开发，转入两个独立问题，复用既有快照、`experiments/warehouse-experiment.mjs`、实验补丁与观测机制：

- **A：模拟引擎 CPU 性能**——在 wh60、seed77、1 年推进上采集真实 Node CPU profile，并用不改生产源码的内存原型验证一个无语义变化的优化机会。
- **B：铁匠铺补料瓶颈**——在真实 P30-industry seed37 快照上做只读观测，解释升级分料架（`sortingRack`，矿石补料上限 2→4、木材 1→2）后，为什么矿石实际仍按 2 搬运、木材仍按 1 搬运。

**边界声明**：本轮没有修改 `src/` 或生产规则；A 的优化只存在于实验进程内存补丁，B 的探针只包装/读取现有函数与状态。下文所有数值均来自实际运行，不使用历史缓存耗时作为性能证据。

产物目录：`experiments/fixtures/perf-refill-2027-01-02/`。

### 版本进展（与并行主线汇合）

- 初始基线 profile 与 `pathHeap` 原型对照在 `dd7a0ca` 上完成。
- 研究进行期间，`origin/main` 已并行合入 `3e9bf4a perf(pathfinding): use stable A* heap and dense grid search storage`（稳定堆 + 稠密数组存储）与 `4ea35d9 fix(production): stop charging work time while readiness is blocked`（修正就绪阻塞时仍扣工作时间的语义）。本分支已 fast-forward 到 `4ea35d9`，并在最新主线上重跑了 A 基线/profile 与 B 探针。
- 因此：`src/40-pathfinding.js` 已包含稳定堆与稠密网格存储，本报告的 `experiments/perf/path-heap-patch.mjs` 在 `4ea35d9` 上自动成为 no-op（仅保留作为 `dd7a0ca` 上单变量对照证据）；最新主线数据见 A 的「主线 4ea35d9 现状」。

---

## A. 模拟引擎 CPU 热点（wh60 seed77 1 年）

### 复现命令

```bash
cd /home/user/frosthold
node build.mjs   # 或进入已构建的 worktree

# 基线（带 CPU profiler）
node --cpu-prof --cpu-prof-dir=/tmp/wh60-prof --cpu-prof-name=wh60.cpuprofile \
  experiments/warehouse-experiment.mjs \
  --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json \
  --years=1 --arms=wh60 \
  --out=experiments/fixtures/perf-refill-2027-01-02/wh60-seed77-1y.json

# 模块归类汇总
node experiments/perf/summarize-cpu-profile.mjs \
  --profile=/tmp/wh60-prof/wh60.cpuprofile \
  --out=experiments/fixtures/perf-refill-2027-01-02/wh60-profile-summary.json

# 无 profiler 实测：基线 vs 路径堆原型（顺序执行，避免并行争抢 CPU）
node experiments/warehouse-experiment.mjs --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json --years=1 --arms=wh60 \
  --out=experiments/fixtures/perf-refill-2027-01-02/wh60-base-noprof.json
node experiments/warehouse-experiment.mjs --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json --years=1 --arms=wh60 --opt=pathHeap \
  --out=experiments/fixtures/perf-refill-2027-01-02/wh60-heap-noprof.json
```

### 1. 基线 CPU profile（`dd7a0ca`，1 年 = 360s 模拟，32 人口最终）

profile 总计：2610 nodes / 15063 samples / 采样跨度 16.80s。内置模块行号通过 `tools/src-modules.mjs` 的模块拼接顺序映射回 `src/*.js`（见 `experiments/perf/summarize-cpu-profile.mjs`）。

#### 自耗时最多的源码模块（基线 profile）

> 术语说明：下表 24.4% 是 `40-pathfinding.js` **整个模块的自耗时占比**，不是 `findPath` 单函数占比。同一 profile 中 `findPath` 自耗时 3089.9ms（18.4%）、inclusive 3607.5ms（21.5%）；后续引用需区分「模块 vs 函数」与「自耗时 vs inclusive」。

| 分类 | 自耗时 ms | 占比 | 说明 |
| --- | ---: | ---: | --- |
| `40-pathfinding.js` 寻路 | 4106.2 | 24.4% | `findPath` 3089.9ms、`reachableApproach` 278.9ms、`walkable` 243.4ms、`moveAlongPath` 232.0ms 等 |
| `45-villager-ai.js` 村民 AI | 3718.8 | 22.1% | `stepVillagers` 1831.9ms，`forestRange` 398.7ms、`forestTask` 173.4ms 等 |
| `12c-building-buffers.js` 库存/缓冲 | 839.3 | 5.0% | `buildingInputTotal` 260.5ms、`firewoodHousingStock` 202.4ms、`buildingInputEntries` 119.9ms、`buildingInputStock` 117.9ms |
| `50-world-step.js` | 745.8 | 4.4% | `stepWorld` 自耗时 662.6ms |
| `49-economy.js` 经济目标 | 737.6 | 4.4% | 生产/补给目标判定 |
| `16-fields.js` 农田/床铺 | 635.0 | 3.8% | 含 `syncBeds` 等 |
| `20-villagers.js` 渲染同步 | 623.4 | 3.7% | `syncVillagerInstance` 319.6ms、`commitVillagerInstances` 156.5ms |
| 实验 ledger 观测 | 594.2 | 3.5% | `experiments/labor-ledger.mjs` + `building-labor-ledger.mjs` |
| `12-p2-tools.js` + `17-causal-ledger.js` | 502.4 | 3.0% | `p2ToolPosts` 200.2ms、`oreSupplyState` 114.9ms 等 |
| `00-scene.js` + `10-defs-buildings.js` | 501.1 | 3.0% | 场景/定义相关 |
| GC | 434.2 | 2.6% | |
| 实验补丁/钩子 | 346.6 | 2.1% | 构建产物尾部追加的实验观测代码 |
| headless stub（`experiments/game-api.mjs`） | 343.3 | 2.0% | Proxy/状态复制 `get`/`set` 等 |
| `61-game-api.js` | 271.8 | 1.6% | Game API 观测/动作接口 |

#### 关键函数 inclusive 时间（基线 profile）

| 函数 | inclusive ms | 说明 |
| --- | ---: | --- |
| `gameApiExecute` | 14636.9 | 根动作入口，基本覆盖整个推进 |
| `stepWorld` | 14565.5 | 世界推进 |
| `stepVillagers` | 12016.4 | 占 `stepWorld` 约 82.5%，是最大子树 |
| `findPath` | 3607.5 | 每次补料/伐木/往返都重新寻路 |
| `gameApiObserve` | 1229.4 | 观测/状态读取（每 5s 一次循环调用 + 动作返回） |
| `productionTargets` | 954.1 | 每 tick 重算生产目标 |
| `productionQueue` | 876.3 | 每 tick 重算生产队列/岗位需求 |
| `offerBuildingInputSupply` | 873.3 | 每 tick 对候选建筑逐个筛选补料目标 |
| `forestRange` | 654.0 | 伐木/林业候选扫描 |
| `p2ToolPosts` | 468.6 | 工具岗位/上限计算 |
| `syncVillagerInstance` | 438.1 | 视觉实例同步 |
| `reachableApproach` | 401.6 | 建筑/堆场接近点寻路 |
| `firewoodProcessingReserve` | 269.7 | 木柴预留计算 |
| `buildingInputTotal` | 260.5 | 全建筑输入缓存汇总 |
| `oreSupplyState` | 246.0 | 矿石供给/承诺量计算 |
| `firewoodHousingStock` | 234.5 | 取暖柴库存统计 |
| `commitVillagerInstances` | 201.8 | 视觉实例提交 |
| `offerBuildingInputLot` | 119.8 | 实际创建补料批 |
| `gameSnapshotClone` | 75.0 | 状态快照复制 |

#### 热点解释（结合源码）

1. **寻路占 24.4%**：`40-pathfinding.js` 的 `findPath` 与 `reachableApproach` 在每轮循环里执行 `open.sort((a,b)=>a.f-b.f); open.shift()`。开放表每次扩张节点就整体排序，复杂度退化为高常数 O(n² log n) 级别；且每次补料/搬运动作会重新调用寻路，没有跨任务缓存。`moveAlongPath` 只占 1.4%，说明主要成本在"找路"而非"走路"。
2. **村民 AI 占 22.1%**：`stepVillagers` 自耗时 10.9%，内部反复构建候选任务/筛选目的地；`forestRange` 等候选扫描在每次决策时重算。
3. **每 tick 全局建筑扫描**：`buildingInputTotal`、`buildingInputEntries`、`firewoodHousingStock`、`firewoodProcessingReserve`、`oreSupplyState`、`productionTargets`、`productionQueue`、`p2ToolPosts` 都属于"为了一个建筑/一次判断，遍历全部建筑或全部输入缓存"，合计约 5.0% + 4.4% + 3.0% 等，且与 `offerBuildingInputSupply` 的 873ms inclusive 共振（B 方向在同一 300s 观测到 36,440 次 `offerBuildingInputSupply` 候选扫描，12 个村民）。
4. **实验观测开销不可忽略但可控**：ledger 2.2%+1.3%、探针/补丁约 2.1%、headless stub 2.0%，合计约 7% 左右；真实游戏无这些包装时 CPU 分布会按比例更集中于寻路/村民 AI，但本 profile 的排序用于找优化候选仍成立。
5. **`gameApiObserve` 1.23s（约 7.3%）**：实验推进循环每 5s 调用一次 `observe()` 做状态采样；真实游戏不需要每分钟级全量快照，不应把它当作游戏运行时热点，但实验吞吐可以关注。

### 3. 主线 `4ea35d9` 现状（重跑验证）

在合入 `3e9bf4a` + `4ea35d9` 的最新主线重新构建后，同一 wh60 seed77 快照/1 年运行重跑（顺序执行单次）：

| 指标 | `dd7a0ca` 基线 | `4ea35d9` 主线 | 说明 |
| --- | ---: | ---: | --- |
| `phaseMs.advance` | 16170 ms | **13257 ms** | 比旧基线 −2913ms（−18.0%），但含 `4ea35d9` 语义修正，不是纯性能对照 |
| `phaseMs.total` | 16447 ms | **13504 ms** | |
| 进程外测墙钟 | 16846 ms | **13893 ms** | |
| `findPath` inclusive（profile） | 3607.5 ms | **1733.5 ms** | 约 −52% |
| `stepVillagers` inclusive（profile） | 12016.4 ms | **9855.3 ms** | |
| 年末状态（pop/food/wood/tools/firewood） | 32 / 334.89 / 188 / 19 / 16.41 | **32 / 328.39 / 191 / 18 / 24.41** | 结果确有变化，来自 `4ea35d9` 的语义修正；不能把全部加速归因于寻路 |

最新主线 CPU profile（采样 14.48s，13017 samples；自耗时分类）：

| 分类 | 自耗时 ms | 占比 |
| --- | ---: | ---: |
| `45-villager-ai.js` 村民 AI | 3543.7 | 24.5% |
| `40-pathfinding.js` 寻路 | 2212.4 | 15.3% |
| `12c-building-buffers.js` | 767.3 | 5.3% |
| `50-world-step.js` | 729.0 | 5.0% |
| `16-fields.js` | 698.1 | 4.8% |
| `20-villagers.js` 渲染同步 | 633.4 | 4.4% |
| 实验 ledger 观测 | 618.6 | 4.3% |
| `49-economy.js` | 574.8 | 4.0% |
| `12-p2-tools.js` + `17-causal-ledger.js` | 471.9 | 3.3% |
| `00-scene.js` + `10-defs-buildings.js` | 446.5 | 3.1% |
| headless stub | 400.4 | 2.8% |
| GC | 291.1 | 2.0% |

最新主线的自耗时 Top：`stepVillagers` 1827.9ms（12.6%）、`findPath` 1475.3ms（10.2%）、匿名函数 704.2ms、`stepWorld` 662.8ms、`forestRange` 334.3ms、`syncVillagerInstance` 302.7ms、GC 291.1ms、`reachableApproach` 278.8ms、`moveAlongPath` 259.7ms、`buildingInputTotal` 241.4ms、`p2ToolPosts` 207.4ms、`firewoodHousingStock` 206.8ms、`productionTargets` 185.6ms、`commitVillagerInstances` 166.5ms。inclusive：`productionTargets` 892.8ms、`offerBuildingInputSupply` 816.6ms、`productionQueue` 745.4ms、`forestRange` 562.7ms。

**汇合后的性能结论**：寻路不再是一家独大（24.4%→15.3%），**村民 AI（24.5%）与每 tick 全量目标/补给扫描成为下一梯队**：`productionTargets`、`offerBuildingInputSupply`、`productionQueue` 的 inclusive 分别为 892.8/816.6/745.4ms（约占采样 6.2%/5.6%/5.2%，彼此可能存在调用嵌套，不直接相加当独立耗时）；`stepVillagers` 自耗时 12.6% 仍是单函数最大热点。`--opt=pathHeap` 在 `4ea35d9` 上因 `pathHeapPatch` 检测到 `pathOpenQueue` 已是 no-op，仅用于旧版本对照；重跑旧版隔离对照需在 `dd7a0ca` 基线（如独立 worktree）执行。

---

## B. 铁匠铺 4 矿搬运能力为何退化为 2 矿

### 复现命令

```bash
node experiments/smithy/refill-bottleneck-probe.mjs
# 输出：experiments/fixtures/perf-refill-2027-01-02/refill-bottleneck-real.json
```

探针只读：`experimentPatch` 包装 `offerBuildingInputSupply`、`offerBuildingInputLot`、`finishLot` 记录决策现场，不修改任何生产规则或构建产物。包含两部分：

1. **真实 P30-industry seed37 快照**：初始时间 1317.6s，通过正式 Game API 动作 `upgradeBlacksmith` 升级目标铁匠铺（完成于 1357.6s，`variant=sortingRack`），继续推进 300s 到 1617.6s；记录全部候选调用计数、15 次补料批决策、17 次交付。
2. **隔离夹具（micro，同一已升级 `sortingRack` 铁匠铺）**：固定其他条件，单独改变一个变量，验证约束分离。

### 1. 实际调用链（源码核对）

- **任务调度**：`src/45-villager-ai.js` 的 `chooseIdleTask` 按顺序生成候选：construction → mill → **补料 `offerBuildingInputSupply(..., urgent=true)`** → urgent → production → **常规补给 `offerBuildingInputSupply(..., urgent=false)`** → haul → road → heating。`publishTasks` 的 supply 候选列表包含除磨坊外所有有输入缓存的建筑。
- **候选筛选**：`src/12c-building-buffers.js` 的 `offerBuildingInputSupply` 对每个目标先查 `buildingWantsInputSupply`（成品满/无员工/工具目标已满足/角色或工具上限等会拒收）；`urgent=true` 时若 `local + incoming >= need` 直接跳过；`room < batch` 跳过；再计算 `orderAmount = min(refill, room, woodcutterOrderNeed)`，并用全局资源/预留检查 `buildingCanTakeGlobalInput`（全局可用不足整批 refill 时回退到 `batch`）。
- **领料**：`offerBuildingInputLot` 计算 `amount = min(refill, room, ...)`；若全局可用不足以覆盖 `amount`，且 `amount > batch` 且能取 batch，则把 `amount` 降为 `batch`；随后 `stockpileApproach`/`buildingApproach` 选源点、`reserveLot` 预留，创建地面批次并扣减全局库存。
- **目的地容量**：`buildingInputRoom = capacity − local − incoming`；`buildingInputIncoming` 遍历 `groundLots` 汇总在途量。**在途量也算占用容量**（R/F 约束来源）。
- **交付**：`src/42-harvest.js` 的 `finishLot` 把物资交入目的地 `inputs`；本轮 15 次决策中可关联的 15 次新交付 `waitSec` 约 10.95~20.2s（中位数 13.1s），`distSourceToDest` 约 3.81~6.04 格（多数 5.7~6.04 格）；最慢的一次在途 20.2s。
- **消耗**：`src/12-p2-tools.js` 铁匠铺工作循环 `toolSpeedWorkInterval` 每周期消耗 2 ore + 1 wood 产出 1 tool，要求本地缓冲 `buildingInputReady`；补给不足就原地等。矿场 `work` 每周期产出 **1 ore**，与铁匠铺消耗同一周期基准。

### 2. 真实 P30 升级运行结果

- 升级完成后共 **13 次** 补料决策（另有升级前 2 次），全部由 `sortingRack` 铁匠铺产生：
  - `byKey={wood:8, ore:7}`（升级后 wood 7、ore 6），`amounts={'wood:1':8, 'ore:2':7}`；
  - `byReason={claimed:2, room_limited:7, supply_fallback_batch:6}`；
  - **升级后没有任何一次领料超过 2**：矿石全部 2、木材全部 1。
- **矿石（升级后 6 次）**：全部 `amount=2`、`reason=supply_fallback_batch`；`refill=4`、`batch=2`、`room=6` 或 `8`、`local=0` 或 `2`、**全局 `stock` 每次恰好为 2**。也就是说：
  - 容量 C=4、room F≥6、需求 D 正常（wants=true），真正卡住的是**供应端全局可用库存 S=2 < refill 4**；代码按回退规则只领 `batch=2`。
  - 其中 4 次是 `urgent=true`（本地 0、在途 0、room 8，急件也本应领 4），仍因 S=2 回退到 2；2 次是 `urgent=false`（本地已有 2 仍做常规储备，room 6），同样 S=2 限制。说明不是调度时机或需求不足，而是上游可领取量本身就不足。
  - 上游结构解释：矿场单周期产出 1 ore，铁匠铺单周期消耗 2 ore，二者周期基准同为 `toolSpeedWorkInterval`；在无额外产出加成时，单个矿场满负荷的供给速率也只有单个铁匠铺消耗速率的一半左右。且铁匠铺本地低于 `need=2` 就会触发补料，矿石库存刚累积到 2 就被整批领走，因此全局库存长期在 0→2 之间摆动，永远攒不出 4。
- **木材（升级后 7 次）**：全部 `amount=1`、`reason=room_limited`；`refill=2`、`local`/`incoming` 合计 1、`room=1`（只有 1 次 local=0/incoming=1、其余 local=1/incoming=0），`stock` 充足（33~52）。原因不是上游缺木，而是铁匠铺木材缓冲 `capacity=2`，在"本地 1 在途 0"或"本地 0 在途 1"时只剩 1 格空间，`refill=2` 只能领 1。由于铁匠铺每周期消耗 1 木，木材槽几乎一直在 0/1 附近摆动，room 往往只有 1。升级虽把 wood refill 提到 2，但受容量 F 截断，实际交付仍是 1。
- **交付侧验证**：`finishLot` 记录的 17 次交付全部为 ore 2 / wood 1；不存在"领了 4 矿但只交付 2"的丢失，瓶颈发生在**领料数量决策**，不是运输损耗。
- **调度开销旁证**（最新主线 `4ea35d9` 重跑结果与 `dd7a0ca` 一致）：300s 内 `offerBuildingInputSupply` 被调用 **36,440 次**（12 个村民、4,671 个不同时间点、urgent 18,299 次、supply 18,141 次，每次平均检查约 2 个缓存条目）；与 A 方向 profile 中 `offerBuildingInputSupply` inclusive 873ms、`productionTargets`/`productionQueue` 900ms+ 的全量重复扫描一致。

### 3. 隔离夹具：把约束逐项分离（`micro`）

| 夹具 | 预设 | 实际结果 | 说明 |
| --- | --- | --- | --- |
| `C-available_supply_full_refill` | S=20，local=0，incoming=0，room=8 | **amount=4** | 供应/容量/需求都足时，4 矿能力本身工作正常 |
| `S-supply_3_between_batch2_and_refill4` | S=3，local=0，room=8 | **amount=2** | 全局可用 3 不足 4，但够 batch 2 → 回退 2（离散整批回退，不取连续值 3） |
| `R-intransit_4_plus_local2_room2` | local=2，incoming=4，room=2，S=16 | **amount=2** | 在途 4 已占容量，可用房间只剩 2；R/F 共同限制 |
| `F-room_2_due_to_local6` | local=6，room=2，S=20 | **amount=2** | 本地缓冲占满，仅剩 2 格 |
| `D-demand_already_met_tools_cap` | S=20，local=0，room=8，tools=1000（工具上限） | **amount=0，`wants_supply_false`** | 目标/成品已满，需求 D 关闭 |
| `D-urgent_has_need_skips_refill` | local=2，S=20，room=6，`urgent=true` | **amount=0，`urgent_need_already_met`** | 已够开工，急件补料任务跳过 |
| `D-supply_nonurgent_local2_claims_full` | local=2，S=20，room=6，`urgent=false` | **amount=4** | 同一状态下，常规补给任务会领满 4；证明调度时机/任务类型会影响是否补料及批量 |

### 4. 约束模型与可复用产业知识

结合代码与实测，一次补料实际领取量**不是**连续最小函数，而是带整批回退的离散函数。记：

- \(b\)：基础批量（铁匠铺矿石 2、木材 1）；
- \(r\)：升级补料量（分料架矿石 4、木材 2）；
- \(S\)：全局可用库存（供应端）；
- \(F\)：目的地剩余容量 `capacity − local − incoming`（在途也占容量）；
- \(M = \min(r, F)\)。

在其他准入条件满足时（\(D/R\) 准入：建筑想补料、非急件已够开工跳过、\(F \ge b\)、全局/预留检查允许等）：

\[
Q =
\begin{cases}
M & S \ge M \quad\text{且}\quad M \ge b \\
b & b \le S < M \quad\text{且}\quad M \ge b \\
0 & \text{其他情况（如 } S < b \text{ 或准入失败）}
\end{cases}
\]

也就是说，全局库存 3 时矿石基础批量 2、\(M=4\)，实际领取是 **2** 而非连续取值 3；分料架需要 \(S \ge 4\) 且 \(F \ge 4\) 才真正领到 4 矿。`Q=min(C,S,D,F,R)` 只能作为「多约束共同上限」的直觉表达，不能替代上面的离散回退规则。

| 变量 | 含义 | 本轮实测来源 |
| --- | --- | --- |
| \(b\) / \(r\) | 基础批量 / 升级补料量：矿石 2→4，木材 1→2 | `blacksmithUpgrade.refill` / `buildingUpgradeRefill` |
| \(S\) | 全局可领取库存（供应端） | 本次矿石恒为 2，直接导致 4→2 回退 |
| \(D\) | 目的地需求/生产目标/工具上限；`urgent` 时本地已达开工需求即跳过 | `buildingWantsInputSupply`、急件 `have>=need` 跳过；micro 两条 D 夹具 |
| \(F\) | 目的地剩余存储空间 `capacity − local − incoming` | 木材槽 capacity=2、在途也计容；木材恒为 room=1 → 1；矿石 room 6→8 充足 |
| \(R\) | 预留/其他任务/调度时机（急件 vs 常规补给） | 同状态 urgent 跳过、non-urgent 领 4；在途占用属 F/R 边界；提供准入/时机判定 |

**本轮可复用的结论：**

1. **提高运输容量不等于提高实际运输批量**：分料架把 C 从 2 提到 4，但上游可领取量 S 仍为 2 时，实际 Q 仍为 2；提高倍率本身不改变每次搬运量。
2. **在本次 300s P30 观察窗内，分料架升级没有改变任何一次领料量**（升级后 13 次全部为 1 木/2 矿，与升级前一致）。这解释了为什么升级收益容易被误判为"无感"或只能靠免费物流改善：C 提升了，但被 S（矿石）和 F（木材槽容量）分别截断。
3. **木材问题不是供应问题，而是缓冲容量问题**：铁匠铺 fuel wood 槽 capacity=2、消耗 1/周期；`refill=2` 在 room=1 时只能取 1。提升 wood refill 数值无效，若要单次多运木材，必须提高缓冲容量（或改变补料策略允许覆盖在途/预留），否则永远被 room=1 限制。
4. **矿石问题不是容量/寻路/需求问题，而是上游产出批量与补料节奏问题**：矿场每周期 1 ore vs 铁匠铺每周期 2 ore、铁匠铺低于 2 即触发补料，使全局矿石库存被"到 2 就取走"。要兑现 4 矿搬运能力，需要让上游攒得出 4（例如提高矿场单批产出/多矿并行/改变补料阈值或批次策略），否则 C=4 无法被触发。
5. **调度时机是可独立控制的一级变量**：同样的 local=2 / stock=20 / room=6 状态，`urgent=true` 的补料会跳过，而常规 `supply` 会领满 4。这属于"急件补料 vs 常规储备"策略选择，不应与容量/供应参数混为一谈。
6. 以上结论来自**固定供需的短周期观测 + 7 个单变量夹具**，解释了"为什么 4 矿退化为 2 矿"的因果链；至于 8 年长期经营中升级的经济价值，应由后续正式/半正式长期实验在确认上述机制后再评估。**尚未据此修改任何生产规则或升级数值。**

### 5. 对设计的候选含义（仅建议，未实施）

- **分料架升级**（`blacksmithUpgrade` 当前 `refill:{ore:4,wood:2}`）：若要让升级可感知，需要至少命中一个当前真正的瓶颈：
  - 矿石方向：调整矿场产出批量/矿石库存策略，或把升级改为"减少往返/提高矿石缓冲/改变补料阈值"等能突破 S/F 的收益；单加 refill 上限在此场景被 S 截断。
  - 木材方向：若想一次补 2 木，需把铁匠铺 wood 缓冲容量从 2 提高（或允许在途覆盖），否则 `refill=2` 被 room=1 截断。
  - 或者重新定义升级收益为与搬运量无关的效果（如配方/工时/容量），避免"升级描述是 4 矿、实际永远 2 矿"的体验落差。
- **调度与 CPU 的公共优化候选**：`offerBuildingInputSupply` 每 tick 对所有补给建筑反复筛选（300s 36,440 次调用），且 A profile 显示 `productionTargets`/`productionQueue`/`buildingInputTotal` 等全建筑重算占显著耗时。可研究"按空闲村民/按建筑脏标记触发候选筛选"或缓存供给快照，但需先证明不改变任务选择顺序和语义（本轮未改任何调度规则）。
- **补料探针的复用**：`experiments/smithy/refill-bottleneck-probe.mjs` 可作为后续矿山/水磨/面包房/仓库/粮仓补料瓶颈分析模板（只读包装决策点，输出每次 Q 与五类约束），无需再搭新框架。

---

## 未解决风险与边界

- A 的 profile 含实验 ledger/探针/headless stub 开销（约 7%），真实游戏运行时占比会不同；模块排序仍可作为优化候选，但绝对耗时不能直接外推到浏览器。
- `pathHeap` 在 `dd7a0ca` 上只在这一个快照/种子/一年窗口做了一次无 profiler 对照（语义 JSON 全等 + advance −10.7%）；主线 `3e9bf4a` 已以正式实现 + `tests/path-priority.mjs` 落下同类优化，本轮未再独立审查其实现细节。
- 主线 `4ea35d9` 改变了生产就绪阻塞时的工时语义，因此 `dd7a0ca` 基线结果与 `4ea35d9` 年终状态不同；两者之间的加速（−18.0%）混合了寻路优化与语义修正，不能当作纯优化收益引用。
- B 的真实运行只有 P30-industry seed37 一个快照/300s 窗口和 15 次补料决策；上游矿场供给速率解释与 8 年长期表现仍需在更多 seed / 更长窗口（含多矿、仓库、冷冻季）复核；本轮不声称长期经济结论。
- 所有改动仅在 `experiments/` 与 `docs/`，`src/` 未动；未改变 Ironworks/分料架生产规则。

## 数据与脚本索引

| 文件 | 用途 |
| --- | --- |
| `experiments/perf/path-heap-patch.mjs` | 寻路开放表最小堆内存补丁（仅实验） |
| `experiments/warehouse-experiment.mjs` | 增加可选 `--opt=pathHeap`（实验 flag） |
| `experiments/perf/summarize-cpu-profile.mjs` | CPU profile 模块归类与关键函数汇总 |
| `experiments/smithy/refill-bottleneck-probe.mjs` | 铁匠铺补料只读探针（真实 P30 + 7 个隔离夹具） |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-seed77-1y.json` | 基线 wh60 1 年结果与 phaseMs |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-base-noprof.json` | 基线无 profiler 实测结果 |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-heap-noprof.json` | `pathHeap` 原型无 profiler 实测结果 |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-profile-summary.json` | 基线 CPU profile 模块/函数汇总 |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-heap-profile-summary.json` | `pathHeap` 原型（`dd7a0ca`）CPU profile 汇总 |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-main-4ea35d9-noprof.json` | 最新主线 `4ea35d9` 无 profiler 实测结果 |
| `experiments/fixtures/perf-refill-2027-01-02/wh60-main-4ea35d9-profile-summary.json` | 最新主线 `4ea35d9` CPU profile 汇总 |
| `experiments/fixtures/perf-refill-2027-01-02/refill-bottleneck-real.json` | B 真实补料决策 15 条 + 交付 17 条 + 7 个 micro 夹具 |
