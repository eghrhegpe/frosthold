# P1–P6 专项汇总与工业堆场 V1 协调复查（2027-01-02）

> 起点：`main` `4e9e7e8`（R1–R6 收口）。执行期间 `origin/main` 被并行分支推进：工业堆场 V1 `bcc93ea`、仓储详情修复 `520cb5d`、旧 V1 测试清理 `3e72205` / `c2d3985` 等。本专项所有分支已合并到最新 `main` 并推送；**P1–P6 未修改 `src/` 生产逻辑、经济规则/配方/岗位优先级**，仅提交文档、实验脚本、夹具与测试工具修正。工业堆场 V1 源码由并行分支合入，本专项只做 P2/P3 协调复查与实测，不直接改其生产代码。

## 1. P1：1000 人 / 128² / raised 首 tick CPU profile

- 报告：`docs/perf-p1-raised-first-tick-2027-01-02.md`
- 脚本：`experiments/perf/p1-first-tick-profile.mjs`、`experiments/perf/summarize-cpu-profile.mjs`
- 证据：`experiments/fixtures/perf-p1-2027-01-02/`（`first-tick.cpuprofile`、summary/analysis、run-*.json）
- 口径：seed77、1000 人、128²、`raised`（每岗位槽位 8）、552 栋建筑、`completeAll=0`，Inspector 仅在第一次 `stepWorld(0.05)` 前后采样。

### 结果（真正采样独占，非嵌套计时相加）

- 无采样首 tick：**14.65–15.29s**；采样运行首 tick 墙钟 16.18s，采样总量 16,262.2ms / 54,567 samples；40 tick 的 profile / no-profile saveDigest 均为 `54d4e2ae632a705e`；单 tick 缓存开/关 digest 均为 `86d126b81842dd05`。
- 最近边界归因（以采样总量为分母）：
  - **可达性/寻路 10,126.3ms（62.3%）**：其中 `lumberApproach` 与 `buildingApproach` 都会调用 `reachableApproach/Pruned`，所以 5,196 次调用虽然次数不算大，却是首 tick 的主导高开销部分；`reachableApproach` 5,174 次、20,508 goals，4,222 次剪枝后 early-null、952 次成功。
  - **林业候选与资格扫描 3,208.4ms（19.7%）**
  - 工位查询/索引/workSpots 约 792.3ms（4.9%）
  - `production_queue`（候选/排序）285.4ms（1.8%），`productionQueueImpl` self 130.6ms
  - GC 863.4ms（5.3%）
- 关键计数：`assignIdle` 1,000 次（成功 852 / 失败 148）；`productionQueue` 975 次，输出 92,644 jobs，候选循环 123,825、比较器 470,035；`assignProduction` 975 次（803 成功 / 172 失败）；`buildingApproach` 38,695 次仅 503 次成功；`lumberApproach` 400 次成功；`sendVillager` 856 次；`job.workers.push` 803 次。
- 缓存：dirty 243 次、活动 cache clear 96 次；memo hit 31,090 / miss 2,576；岗位绑定导致 `productionRoleCounts` 失效 856 次，但 `loadCounts` inclusive 仅约 160ms，不是首 tick 主因。
- 缓存关闭多子系统联合开关（dispatch read cache + forest work cache + spatial/yield buckets）会把首 tick 拉到 **77.109s**；digest 不变，但不能把增量全部归因于 dispatch memo。

### P1 结论

- 首 tick 不是“调用次数少所以便宜”：**剩余 5,196 次 `reachableApproach` 中的成功搜索与 400 次伐木入口/林业扫描**才是主要耗时；后续优先按 P4 的距离场/复用和 Dijkstra 实现优化方向验证，而不是继续扩大公共空候选跳过。
- 本轮不改生产代码；建议下一步优先验证：(1) 针对 forestry/伐木入口的缓存/批量查询复用；(2) Dijkstra 数据结构/复用（需见 P4 的严格对拍与净收益）；(3) 工位/入口过滤批处理。涉及派工结果或路径选择时必须独立实验并确认。

## 2. P2 + P3：S8 异常根因、dirty 失效传播审计

- 报告：`docs/perf-p2-s8-dirty-audit-2027-01-02.md`
- 脚本/证据：`experiments/perf/p2-s8-dirty-audit.mjs`、`p2-storage-scale-probe.mjs`、`experiments/fixtures/perf-p2-2027-01-02/`
- 工业堆场协调复查：`docs/perf-p2b-warehouse-integration-review-2027-01-02.md`、`experiments/perf/p2b-warehouse-scale.mjs`、`experiments/fixtures/perf-p2b-2027-01-02/`

### S8 异常（`storageCanStoreLot 9,546→397,767`、`storageRoom 15,365→403,586`）

**根因已证据闭环**：不是容量不足、不是仓储数量、也不是 `3d6f48b`；是首秒 500 人并发认领下，R5 的 `pickupEligibleLots` 共享空闲板在每次认领写入使整个 tick 只读 memo 表全局 `clear()` 后，对下一居民全量重建并对每个批次调用 `storageCanStoreLot/hasRoom`。

| 配置（同一 S8 口径，digest 均 `79c448593552711e`） | storageCanStoreLot | storageRoom | hasRoom | eligible 扫描 | active clear |
|---|---:|---:|---:|---:|---:|
| R5 开（`4e9e7e8`/`d46d898`/最新 main） | 396,767 | 402,586 | 389,344 | 1,000 次（1,306 次调用） | 1,345 |
| R5 关 / `071e26d`（R1–R4） | 8,546 | 14,365 | 1,123 | 0 | 1,345 |

- S8 共 3,115 次 dirty、1,345 次真实 clear；来源：`reserveLot` 615、`reserveFoodStore` 529、`leaveLot` 115、建筑补料 86。一次 `reserveLot` 清 2,139 个不同 key 实例；`reserveFoodStore` 清 `storageFacts`、`reservedFoodAggregate`、`buildingInputTotal:flour`、`millGrainTotal` 等。
- 重建成本：首秒 885 次 eligible 全表扫描、约 107.8 万批次迭代、38.9 万次 `hasRoom`（全为 true）；插桩 inclusive eligible 约 9.28s（插桩膨胀后墙钟 27.8s，**不是**净 CPU 占比）。第 2–12 秒归零，13 秒后延迟批次有第二小波。
- 假设确认但收窄：爆发期“认领→全局代失效→下一居民全表扫描”成立；不是每次认领都扫、也不是全程。稳态 500 人 30s 仅 658 次扫描 / 181 clear，memo 命中率约 97%，R5 仍是净收益方向，不能外推为 R5 错误。

### P3 审计结论

- 全仓 52 个 `markDispatchDirty` 调用、14 个文件；tick cache 生命周期由 `withTickDispatchCache` 包裹，`markDispatchDirty` 在活动 cache 内整表 clear；`invalidateWalkConnectivity` 独立 epoch、不清资源 memo，是正确解耦。
- 未发现明显绕过 dirty 的食物直写；**可疑未证实**：`src/45-villager-ai.js:999/1002/1012/1097`、`src/11-p2-hooks.js:92`、`src/40-pathfinding.js:813` 只清 roleCounts 不清 dispatch，若 candidate memo 读取 job/worker 占用需人工核对 + 负控。tick 外拓扑写依赖“tick map 每步置 null”保证安全，未来 tick 内拓扑写必须补 dirty。
- 防放大优先方向：**失效依赖图 + 按 lot/store/物资版本局部失效或聚合分片**，或认领后板增量移除；两者需旧实现对拍 + 漏失效负控，本轮不合入 `src/`。
- 仓储规模微探针（P2 `storage-scale.json`）：无早停时 `storageCan` 约 78→129µs/lot 随 N 线性（+1.7µs/仓）；`food.add` 在无 tick 缓存的最差口径呈 N·L 放大，tick 内 facts memo 后应降为 N 次 Map 读，需 P6 真实 tick 内复测。

### 工业堆场 V1 协调复查（P2b）

- **S8 食物异常在最新 main 原样复现**（396,767 / 1,345 clears / digest `79c448593552711e`）；根因不变。
- **合规判定：部分合规，需协调**。V1 复用 `markDispatchDirty`、`reachableApproach`、`buildingAccessBoundaryCells`、`freeStation`、`workSpots`、`depotGeometry`，并在既有 `reserveLot/finishLot/stockpileApproach/foodDeliveryApproach` 内分支扩展，8 个工业写点都有 dirty，`tests/industrial-warehouse.mjs` 7/7 通过。
- **但 V1 另建了未进入 `storageFacts()`/`granaries()` 的工业库存、预留、room、stats、source/approach 选择器**（`industrialWarehouses()` 线性扫描、`industrialWarehouseReservedTotal()` 逐仓扫描 `groundLots`、`industrialWarehouseRoom/Stored/Stats`、`industrialPickSource`、`industrialDepotApproach/industrialWarehouseStopApproach/industrialApproachSpots` 等）；这些读函数无 tick memo，且 dirty 仍整表 clear。V1 还没有成为 `storageFacts()` 的仓储事实数据源，存在独立子系统与 N·L 放大风险。
- 实测（500 人/1000 工业批稀疏夹具）：N=0/5/10/20 时 `industrialWarehouseRoom` 调用 0/2,595/5,591/11,943，`groundLots` 扫描迭代 0/259.5 万/558.2 万/1,187.6 万；N=20 `reservedTotal` 自身约 7.63s，占 30s 步进总墙钟 22.0s 约 34.7%。ore/stone N=10 与 wood 同构。**食物批次 N=20 对照中 `room/reservedTotal` 为 0**；但仓库障碍使 `findPath/pickupRoute` 500→1,500、首 tick +约 5s（N≥5 后不随 N），属独立寻路/拓扑重试现象，列为未决风险。
- 密集 S8 压力镇的 2×2 建筑网格无法合法放 20 个 3×3 仓库（最多 10），N=20 斜率使用同人口/批次稀疏空地夹具；仓库放置远且中央优先，实际入账较少，未压满仓并发入库。
- **接入条件（写入报告）**：新增仓储类型只能扩展 `storageCapacity/granariesScan/storageFacts byStore/物资契约/多仓枚举`，仓库作为统一仓储事实的 store/kind/预留/拓扑版本数据源；**禁止复制仓储查询、预留扣减、认领交付或站台算法，不得做独立快捷入库/绕过统一 dirty**；所有容量、预留、在途、拆除、accept、读档变化必须进入同一失效依赖图。建议与 P2 局部失效/版本方案一起评审（accept/kind 过滤前移、按 store+kind 增量预留索引、工业事实 tick memo 等只作低风险候选）。

## 3. P4：Dijkstra / 可达入口搜索复用与距离场实验

- 报告：`docs/perf-p4-distance-field-2027-01-02.md`
- 脚本：`experiments/perf/p4-distance-field.mjs`、`p4-query-shape.mjs`、`p4-real-timing.mjs`
- 证据：`experiments/fixtures/perf-p4-2027-01-02/`

- **源点距离场**：同起点 + 同拓扑（含 `walkConnectivityEpoch`/edge revision/gameTime）一次 Dijkstra 缓存 dist/came/rank/closed，按原邻居顺序、进入边代价、严格 `<` 松弛和 heap tie 复现选择；`site`、`accept`、非零 `extraCostOf`、R3 关闭、起点无效、异分量全候选等保守回退原函数。
- **随机对拍**：6000 次查询零失败（2549 plain 可缓存、3451 accept/extra/site 回退，独立对拍 5290 次非 site legacy）；逐字段 `x/z/path/pathCost/key/id/store/extra` 一致。128² 单场约 256 KiB，LRU128 约 32 MiB。
- **反向多目标场不满足严格等价**：1200 例中完全一致 564（47.0%），路径几何不一致 636（53.0%），多目标平局选错 19；原因是反向累加边权/浮点顺序与等代价 tie 不同。safe 模式全回退，只能做粗距离/可达性剪枝。
- **真实形状与配对计时（1000/128²/raised/2s）**：4,392 次调用，3,992 可缓存 plain，同 tick 仅 41 个起点键，理论命中 98.97%；但 3,625 个 null 经 R3 分量剪枝回退，实际场查询命中仅 326。LRU16 发生 306 次建场/61 命中/290 淘汰（抖动）；LRU128 两轮同进程配对：路径外层 8,966→5,232ms、9,015→4,853ms，模拟墙钟 15,345→11,511ms、15,188→10,722ms；第二轮 41 builds / 326 hits / 635ms 建场。
- **稳态 500/64²/20s**：仅 191 次调用，配对路径计时 350.8→341.3ms（建场 180ms 抵消收益），无确认净收益。
- **结论**：不建议现在把无条件源点场或反向场进默认生产；收益集中于集中首 tick，需先做“达到同起点重复阈值再建场”、精确 edge revision 审计、按活跃起点设置 LRU，以及对 `accept/extraCostOf` 单独证明。反向场不能替代逐字段一致的 tie-breaking。

## 4. P5：建筑/任务反向选人独立实验

- 报告：`docs/perf-p5-reverse-selection-2027-01-02.md`
- 脚本/证据：`experiments/perf/p5-reverse-selection.mjs`（复用 `experiments/bidirectional-labor-match.mjs` 框架与 32 人合法存档，未改原脚本/默认语义）、`experiments/fixtures/perf-p5-2027-01-02/`

- **32 人合法存档 E1–E3（seed77，360s，A 原版 vs B 任务先选人）**：上岗均距 E1 4.33→3.95（−8.8%）、E2 6.68 持平、E3 4.19→3.96（−5.5%）；commute 均下降，但总行走 E2/E3 反升 +1.8%/+2.2%。产出混合：E1 食物 +4.7%（年末食物 +8.5%）但矿 −27.3%；E2 食物 −5.3%、柴 −50%；E3 食物 −6.7%、矿持平。E3 resolver 累计 12.05s。首次事件分歧约 t=4337–4355，A/B digest 不同（预期语义分叉）；E1-A 重跑全年 identical。完整性审计重复 worker/job 漂移/farmPost/working 无 job 全 0；`forestCutSpend` A/B 基本一致（63/62、57/58、27/29），未见重复扣采伐额度/认领泄漏。
- **500/1000 合成夹具（64²、staffCap=2、劳动力富余，只评复杂度）**：冷启动首 tick 500 861→2,199ms（resolver 2,103ms，约 96%），1000 1,872→12,140ms（resolver 11,987ms，约 99%）；`productionQueue` 调用 498→53,237 / 998→209,031，队列长度累加 3.6k→1.68M / 13.9k→12.94M；B 路径失败 0。稳态 10s（岗位饱和、resolver≈0）墙钟略低，但受 `retryAt` 冷却/空转共同影响，不能记为算法收益。1000 人合成镇房屋仅 98/334，床位不足是夹具限制，不影响派工 CPU 结论。
- **结论**：B 改变“谁先被选/何时上岗/retryAt”的行为语义，**不是行为等价优化**；32 人经济方向混合、冷启动 resolver 代价大、破坏现有派工时序与 digest，**明确不进默认生产**；与 P1–P4、R1–R6 严格分开。

## 5. P6：验收夹具修复、三轮中位数、F3 森林、W0–W5

- 报告：`docs/perf-p6-fixtures-2027-01-02.md`、真实仓库补测 `docs/perf-p6b-real-warehouse-w-scale-2027-01-02.md`
- 脚本/证据：`experiments/perf/acceptance-matrix.mjs`、`r6-fixture-lib.mjs`、`r6-scenario-runner.mjs`、`idle-retry-probe.mjs`、`f3-wilderness-source.mjs`、`w-storage-scale-probe.mjs`、`w-real-warehouse-probe.mjs`、`experiments/fixtures/perf-p6-2027-01-02/`、`experiments/fixtures/perf-p6b-2027-01-02/`

### 5.1 S5b/S6 真实集中收尾夹具

- 新增默认关闭的 `--nearComplete=N`（别名 `--unfinished`）：把 N 栋真实成本建筑转成合法施工状态（`materialsRequired/materialsDelivered/materialsInTransit/progress/stage/obstacles/site/workers/deliveryWorkers`），通过现有施工流推进；`N=0` 不装额外探针，不改默认路径；默认 S5b 仍 `incompleteBuildings=1`、digest `5d7bd74a0d0ad823`（与旧 R6 一致）。
- 全量 64 栋三轮：S5b 顶层未完成 1→65（选中工地结束未完成 64），construction offer 71、site supply 成功 40、木材提取 40 次/150 木、在途 147、digest 三轮 `87b67e0e11b2a305`；S6 顶层 1→65，offer 84、site supply 54、木材提取 53 次/189 木、在途 147、digest `ef54c0b4f140cc85`。30s 内尾料仍在承运/在途，完成数为 0，证明夹具已真实触发补料/承运，不能表述为集中完工收益。

### 5.2 三轮中位数

- `acceptance-matrix.mjs` 新增 `--rounds=N`（默认 1），每轮独立子进程、记录 wall/lock wait/非锁/ sim total/first/p50/p95/末秒/digest 与中位数。`--smoke --rounds=3`（9 场景×3）全过；关键场景 S3/S5b/S6/S7 三轮：
  - S3：wall median 15,957ms，sim total 14,962ms，digest `32efa71de2492756`
  - S5b：wall 31,766ms，sim total 27,915ms，digest `87b67e0e11b2a305`
  - S6：wall 41,644ms，sim total 37,712ms，first tick 13,939.3ms，digest `ef54c0b4f140cc85`
  - S7：wall 58,692ms，sim total 57,207ms，first tick 5,923.6ms，digest `8ee7fd90c199559e`
- 未跑完整 9 行×3 轮（S7 单轮约 1 分钟、4 核并行下超 15 分钟预算），覆盖范围已注明；单轮波动不作稳定收益。

### 5.3 S7 改用 F3 森林研究

- 复用 `wilderness-generation-survey` 提交 `24f3c87` 的 `experiments/wilderness-variants.mjs`（复制为 `experiments/perf/f3-wilderness-source.mjs`，仅加出处注释），参数 `{scale:2.6, trans:0.40, outer:0.45, alphaNear:0.6, alphaOuter:1.0}`；删除自造“注入 5200 棵树”路径。
- 容量探针：64² 森林格 1,754/树 5,153，仅能放 72 栋；96² 森林格 4,058/树 12,065，仅能放 192 栋；128² 森林格 7,283/树 21,740，可放 280 栋。因此 S7 使用 seed77/128²/500 人/90s（同一 F3 参数，不悄悄回退树注入）。
- 90s 结果：请求 279 栋实际放置 279（含初始议事厅 280），人口约 504，未完成 0；建镇后森林格 7,283、树记录/成熟树 21,740；90s 末森林格 7,283、树记录 21,741、活跃/成熟 21,665，状态 mature 21,665/sapling 39/stump 37，移除森林 ID 76。不再把“未移除树记录数”称为成熟树存量。

### 5.4 W0–W5：两种仓储规模探针

**合成等价仓储事实（P6，主线当时无工业仓库；仅计算复杂度，不代表工业仓储经济收益）**：W0 500/1000 批/0 仓、W1 1、W2 5、W3 10、W4 20（64²/20s），W5 1000/2000 批/20 仓（96²/30s）。W0→W4 平均每次 `granariesScan` 元素 9→29，累计扫描元素约 344 万→1,243 万；W4 全候选 sweep 29 源/2.28ms；W5 6,411 万扫描元素、339.7 万 `storageRoom`、2,536 次 facts 重建（1,765.7ms）。全部单轮。

**真实工业堆场 V1（P6b，最新 main，GameAPI 合法放置 warehouse + 实验完成态；注入 wood/stone/ore 走真实 reserve/stockpile/finish 路径）**：

| 点 | N | 人口/批次/尺寸/窗口 | 进程内 elapsed / sim ms | first/p95/末秒 ms | 仓存/预留/剩余 | 认领成功/尝试 | 入库量/完成事件 | digest |
|---|---:|---|---:|---:|---|---:|---:|---:|
| W0 | 0 | 500/1000/64²/20s | 12,291 / 11,432 | 5,542/20.3/13.3 | 0/0/0 | 494/494 | 0/0 | `0cf53f9922320443` |
| W1 | 1 | 500/1000/64²/20s | 20,195 / 17,672 | 4,021/70.6/25.3 | 42/18/0 | 610/610 | 232/116 | `ebf1e3d23032acf7` |
| W2 | 5 | 500/1000/64²/20s | 23,841 / 15,687 | 4,819/48.9/31.7 | 102/198/0 | 582/582 | 180/90 | `bf3137e56b606b1d` |
| W3 | 10 | 500/1000/64²/20s | 36,560 / 20,637 | 8,463/59.3/23.6 | 88/512/0 | 557/557 | 126/63 | `e8cd185d61ce2775` |
| W4 | 20 | 500/1000/64²/20s | 61,156 / 33,146 | 17,362/81.9/20.7 | 76/988/136 | 550/550 | 112/56 | `7aea73e0041a1077` |
| W5 | 20 | 1000/2000/96²/30s | 563,811 / 359,939 | 173,076/698.0/476.6 | 342/858/0 | 1,236/1,236 | 492/246 | `cfe7d6b3509566a3` |

- 固定 500 人/1000 批 W0–W4 单轮最小二乘斜率：`industrialWarehouses()` 扫描 buildings 约 **+10,276.6 元素/N**；`industrialWarehouseReservedTotal()` 调用约 +593.3 次/N，groundLots 扫描约 **+594,768 元素/N**，reserved 耗时约 +6.79ms/N；`industrialWarehouseRoom()` 调用约 +587.3 次/N、耗时约 +11.39ms/N；显式 sweep W1 0.076→W4 1.470ms。
- W4 自然运行累计：reserved groundLots 扫描 11,949,223 元素/141.4ms；warehouseRoom 11,805 次/236.4ms；warehouse buildings 扫描 510,300 元素；storageFacts 重建 564 次/77.4ms。W5（混合规模点）reserved 扫描 51,605,329 元素、room 25,951 次/845.3ms、first tick 173s，不能把相对 W4 的增长全归因于 N。
- 工业批次下食物 `storageCanStoreLot`/食物版 `storageRoom`/`reservedFood` 均为 0（预期：独立分支）；`hasRoom` 大量调用但 false=0。W4/W5 dirty 主要来自 `reserveLot`、`reserveLot.worker`、`industrialWarehouse.bindDestination`，交付时 `finishLot/leaveLot/industrialWarehouse.add`。W0 无仓库时仍有 494 次 `industrialWarehouse.bindDestination` dirty（目标 central fallback），疑为可合并失效源，需 P3 动态观测确认。
- 真实仓库 W 仅单轮；W5 单轮外层约 9.6 分钟，未跑三轮中位数；强制完成态跳过施工劳动/木材交付，不能评价建设吞吐；批次为注入合成输出，不证明经济收益。

### 5.5 旧测试失败处理

- P6 修正了 `tools/test-plan.mjs` 中过期的 resultOK parser（balance 9/9→B1–B10/10/10；building-access 8/8→BA1–BA9/9/9；heating-fuel H1–H8/8/8）并同步 `tests/test-plan.mjs` 自测 67/67。
- 原记录的 V1 旧测试（`housing-info`、`stone-road`、`stone-road-strategy-experiment`、`access-point-selftest`、`core --lesson30`）随后由并行提交 `3e72205`/`c2d3985` 清理/修复；最终 main 上 `quick` 除 **`target-projection`（`tests/production-target-projection.mjs:30` snapshot compare）** 外全部通过。该失败在干净 `origin/main` 同样复现，是合并后基线既有问题，不是本专项引入；记录待对应负责人处理。
- 最终集成 main 验证：`node build.mjs` 通过（89 modules）；`core.mjs` **524/524**；`dispatch-cache-parity` OK；`reserved-food-aggregate` 6/6；`storage-facts-shared` 11/11；`reachability-connectivity` 6/6；`job-candidate-prune` 12/12；`idle-task-availability` 15/15；`industrial-warehouse` 7/7；`warehouse-prototype`、`production-facts` 7/7、`material-pricing` 6/6、`building-access` 9/9、`balance-contracts` 10/10、`heating-fuel` 8/8、`path-priority` 3/3、`test-plan` 67/67。

## 6. 合入与推送

- 已合入并推送 `origin/main` 的分支：`exp/perf-p1-2027-01-02`（`a2b05aa`）、`exp/perf-p2-2027-01-02`（`ec83819`）、`exp/perf-p4-2027-01-02`（`8670884`）、`exp/perf-p5-2027-01-02`（`e424278`）、`exp/perf-p6-2027-01-02`（`9ff5ac6`）、工业堆场复查 `exp/perf-p2b-2027-01-02`（`f564a51`）、`exp/perf-p6b-2027-01-02`（`e991036`）及本汇总。均为文档/实验脚本/夹具/测试工具，不改变生产经济/派工行为；缓存开关对拍与专项回归已跑。
- P1–P6 无生产代码收益项因此未新增生产性能改动；R1–R6 的既有开关（`p2.reachability`、`p2.jobPrune`、`p2.idleTaskFacts` 等）保持原默认与关闭对拍。

## 7. 未解决风险与下一步建议

1. **首 tick 14.5s**：P1 已定位 62.3% 在可达性/寻路（含 `lumberApproach`/`buildingApproach` 的 5,196 次 `reachableApproach`），19.7% 在林业候选/资格扫描。P4 源点距离场能解释部分集中首 tick 收益（LRU128 配对墙钟 15.2→10.7s），但稳态无收益、反向场不等价；下一步应针对**伐木/建筑入口的批量查询复用与 Dijkstra 单次实现**做更精确的等价优化实验，再谈生产合入。
2. **S8 根治**：R5 的全局 clear + `pickupEligibleLots` 全表重建在首秒爆发；需为 `dispatch` 建失效依赖图/局部版本（或板增量移除）并用旧实现对拍、漏失效负控验证后再改；不能简单关闭 R5（稳态仍有净收益）。
3. **工业堆场 V1 独立子系统风险**：`industrialWarehouseReservedTotal` 逐仓扫描 `groundLots`、`industrialWarehouses()` 线性扫描、独立来源/站台选择器导致 N 倍放大（W4/W5 已实测）；建议将工业库存/预留/容量/接收开关接入 `storageFacts` 的统一数据源与失效版本，禁止复制查询/物流算法，在 P2 局部失效方案确认前不要把它接入新的仓储快捷路径或把仓库当独立子系统扩展。
4. **P6 夹具局限**：S5b/S6 30s 内尾料仍未送达、完工 0，需要更长窗口/合法存档评价集中收尾完工吞吐；W 仅单轮（W5 特别长）且合成/强制完成态不证明经济；S7 用 128² 因 F3 严格避林后 64²/96² 放不下 500 人压力城镇。
5. **基线测试**：`tests/production-target-projection.mjs` 在最新干净 `origin/main` 失败，需对应负责人处理；本专项未改其语义。
6. **未证实项**：P3 列出的只清 roleCounts 不清 dispatch 的几处代码需人工核对 + 负控；W0 无仓库时 `industrialWarehouse.bindDestination` 仍 494 次 dirty 是否可合并；仓库障碍导致的 findPath/pickupRoute 首 tick +5s 现象尚未定位到路径/拓扑根因。
