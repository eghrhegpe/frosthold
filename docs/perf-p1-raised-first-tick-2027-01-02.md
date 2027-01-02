# P1：1000 人 / 128² / raised / seed77 首 tick 真实 CPU Profile

日期：2027-01-02  
分支：`exp/perf-p1-2027-01-02`  
起点：`4e9e7e8`（`main`，R1–R6 已合入）  
构建产物 SHA-256：`f17f37c3c76db0c083fb737848a5b10003f597ac545b2dc48eb44a90c32025ff`（本地 `frosthold-threejs.html`，不入库）

## 1. 结论先行

首 tick 的 13.7–14.5s 量级可复现：无采样的同口径运行约 **14.65–15.29s**，Inspector 采样墙钟为 **16.18s**。CPU profile 的采样总量是 **16,262.2ms / 54,567 samples**，不能把它直接当作无采样墙钟。

当前缓存开启时，首 tick 的主要独占成本不是 `productionQueue` 排序、也不是 `markDispatchDirty`，而是**首次集中派工中的多目标寻路/入口可达性搜索**：

- 最近识别边界归因中，`reachable_dijkstra` 为 **10,126.3ms，占采样总量 62.3%**。
- 第二块是林业候选/资格扫描 `forestry_scan`：**3,208.4ms，19.7%**。
- 工位占用、工位索引和 `workSpots` 合计约 **792.3ms，4.9%**（最近边界分区，三项不重复相加）。
- `production_queue` 最近边界 **285.4ms，1.8%**；`productionQueueImpl` 自身 **130.6ms，0.8%**。
- `markDispatchDirty` 自身采样约 **0.0ms**；缓存 memo 自身 **72.8ms**，`loadCounts` 自身 **0.3ms**、inclusive **160.0ms**。岗位认领确实造成角色计数失效，但在首 tick 不是主要耗时。
- GC 为 **863.4ms，5.3%**。

缓存关闭后首 tick 升至 **77.109s**，但 digest 与开启缓存的单 tick 完全一致（`86d126b81842dd05`）。注意 `--cache-off` 同时关闭了 dispatch read cache、forest work cache、spatial/yield buckets，因此这是“整个实验缓存开关”的联合影响，不能全部归因于 memo 读取。

本轮只诊断，未修改 `src/` 生产代码，也未改经济规则、生产配方、岗位优先级。候选优化只列方案，未合入。

## 2. 环境、夹具与复现命令

### 2.1 环境

- Node：`v22.24.0`
- 平台：Linux x64；4 vCPU；`Intel(R) Xeon(R) Platinum 8457C`
- 场景：`pops=1000`、`size=128`、`staff=raised`、`seed=77`、`completeAll=0`
- 建镇：沿用 `experiments/perf/idle-retry-probe.mjs` 的 `buildTown`（非 R6 压力库存版 `buildPressureTown`），人口 1000、建筑 552 栋；`raised` 下每个生产岗位槽位为 8。
- 初始库存：`food=1e6`、`wood=1e4`、`stone=1e4`、`tools=100`、`firewood=1e4`；没有额外的 `rawGrain/flour` 压力库存。
- 首 tick 定义：setup 完成并重置计数器后，第一次 `sim.stepWorld(0.05)`。

建镇构成：

| 类型 | 数量 |
|---|---:|
| house | 334 |
| gather | 67 |
| lumber | 50 |
| woodcutter | 34 |
| mine | 25 |
| blacksmith | 23 |
| mill / bakery | 1 / 1 |
| granary / barn | 10 / 7 |

### 2.2 串行锁与等待

所有重基准均通过：

```bash
flock -x /tmp/frosthold-perf-bench.lock -c '...'
```

脚本内部不记录锁等待。用 shell 外层墙钟减脚本内部 `boot+setup+sim` 估算：

| 运行 | 外层墙钟 | 脚本内部合计 | 估算等锁/其他 |
|---|---:|---:|---:|
| profile，40 ticks | 21.88s | 21.40s | ~0.5s |
| no-profile，40 ticks | 20.60s | 20.10s | ~0.5s |
| first5 | 18.56s | 18.22s | ~0.3s |
| enabled，1 tick | 184.71s | 18.52s | ~166s |
| cache-off，1 tick | 215.05s | 80.58s | ~134s |

因此单 tick 缓存开关的 wall time 比较只在锁内进程时间口径下成立；两个长时间运行的外层等待主要来自其他代理占用同一把全局基准锁。

### 2.3 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-p1
node build.mjs

# 采样首 tick；profile 只在第一次 stepWorld 前后开关
flock -x /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/p1-first-tick-profile.mjs \
  --profile=experiments/fixtures/perf-p1-2027-01-02/first-tick.cpuprofile \
  --out=experiments/fixtures/perf-p1-2027-01-02/run-profile.json \
  --label=profile --seconds=2'

# 无采样对照：同样跑 2s / 40 ticks
flock -x /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/p1-first-tick-profile.mjs \
  --out=experiments/fixtures/perf-p1-2027-01-02/run-no-profile.json \
  --label=no-profile --seconds=2'

# 前 5 tick 调用计数（修正缓存快照引用后的版本）
flock -x /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/p1-first-tick-profile.mjs \
  --ticks=5 \
  --out=experiments/fixtures/perf-p1-2027-01-02/run-first5.json \
  --label=first5'

# 单 tick 缓存开启/关闭 digest 对拍；关闭缓存约 77s
flock -x /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/p1-first-tick-profile.mjs \
  --ticks=1 \
  --out=experiments/fixtures/perf-p1-2027-01-02/run-enabled-tick1.json \
  --label=enabled-tick1'

flock -x /tmp/frosthold-perf-bench.lock -c 'timeout 540 node experiments/perf/p1-first-tick-profile.mjs \
  --cache-off --ticks=1 \
  --out=experiments/fixtures/perf-p1-2027-01-02/run-cache-off.json \
  --label=cache-off'

# 解析原始 profile
node experiments/perf/summarize-cpu-profile.mjs \
  --profile=experiments/fixtures/perf-p1-2027-01-02/first-tick.cpuprofile \
  --out=experiments/fixtures/perf-p1-2027-01-02/first-tick-summary.json \
  --analysis-out=experiments/fixtures/perf-p1-2027-01-02/first-tick-analysis.json

# 已有缓存 parity
node tests/dispatch-cache-parity.mjs
```

产物：

| 文件 | 说明 |
|---|---|
| `first-tick.cpuprofile` | Inspector 原始 CPU profile，586,064B |
| `first-tick-summary.json` | 模块/self/inclusive/调用方/热点栈汇总 |
| `first-tick-analysis.json` | 扩展后的阶段归因、最近边界、完整热点栈 |
| `run-profile.json` | 采样运行的 boot/setup/tick、计数器、digest |
| `run-no-profile.json` | 无采样 40 ticks 对照 |
| `run-first5.json` | 前 5 tick 逐 tick 计数与缓存 delta |
| `run-enabled-tick1.json` | 单 tick 缓存开启 |
| `run-cache-off.json` | 单 tick 缓存关闭 |
| `logs/` | 各次命令外层墙钟日志 |

## 3. 分段耗时与 saveDigest

| 运行 | boot | setup | 首 tick | 后续 | digest |
|---|---:|---:|---:|---|---|
| profile，40 ticks | 2556.7ms | 907.3ms | **16175.4ms** | 总模拟 17934.9ms | `54d4e2ae632a705e` |
| no-profile，40 ticks | 2578.6ms | 899.6ms | **14908.1ms** | 总模拟 16618.1ms | `54d4e2ae632a705e` |
| first5 | 2506.9ms | 877.2ms | **14647.7ms** | 5 tick 总 14838.8ms | `974d7e8273f3d8ec` |
| enabled，1 tick | 2399.7ms | 824.4ms | **15291.1ms** | — | `86d126b81842dd05` |
| cache-off，1 tick | 2591.5ms | 883.3ms | **77109.0ms** | — | `86d126b81842dd05` |

40 ticks 的 profile/no-profile digest 相同，说明采样器只影响计时，不改变模拟状态。单 tick 缓存开/关 digest 也相同。`974d...` 是 5 ticks 后的存档摘要，不能与 1 tick 或 40 ticks 摘要直接比较。

前 5 tick 墙钟：

| tick | ms | 说明 |
|---:|---:|---|
| 1 | 14647.709 | 首次集中派工 |
| 2 | 59.493 | 无新的 idle 派工/寻路，仅资源消费 dirty |
| 3 | 56.930 | 同上 |
| 4 | 38.134 | 同上 |
| 5 | 36.511 | 同上 |

## 4. CPU profile 汇总

采样间隔设为 200µs；`timeDeltas` 合计 16,262.151ms，Inspector 报告区间 16,263.845ms。以下百分比均以 **16,262.2ms** 为分母。

### 4.1 按源码模块

| 模块 | self ms | 占比 |
|---|---:|---:|
| `40-pathfinding.js` | 11064.3 | 68.0% |
| `45-villager-ai.js` | 3306.1 | 20.3% |
| 追加实验 hook/GC 等 | 917.0 | 5.6% |
| `00-scene.js` | 445.5 | 2.7% |
| `12c-building-buffers.js` | 125.4 | 0.8% |
| `10-defs-buildings.js` | 112.5 | 0.7% |

### 4.2 函数 self Top

| self ms | 占比 | 函数 | 模块 |
|---:|---:|---|---|
| 6230.6 | 38.3% | `reachableApproachPruned` | `40-pathfinding.js` |
| 1842.1 | 11.3% | `passable` | `40-pathfinding.js` |
| 1367.3 | 8.4% | `walkable` | `40-pathfinding.js` |
| 993.6 | 6.1% | `forestRange` | `45-villager-ai.js` |
| 937.7 | 5.8% | `forestTreeAllowed` | `45-villager-ai.js` |
| 863.4 | 5.3% | GC | profile native |
| 436.6 | 2.7% | `treeRecord` | `00-scene.js` |
| 340.9 | 2.1% | `reachableApproach` | `40-pathfinding.js` |
| 319.0 | 2.0% | `stationFreeFor` | `40-pathfinding.js` |
| 306.9 | 1.9% | `forestTarget` | `45-villager-ai.js` |
| 296.0 | 1.8% | `forestLand` | `45-villager-ai.js` |
| 257.4 | 1.6% | 匿名调用/回调 | `45-villager-ai.js` |
| 221.4 | 1.4% | `ensureWorkStationIndex` | `40-pathfinding.js` |
| 148.4 | 0.9% | `workSpots` | `40-pathfinding.js` |
| 130.6 | 0.8% | `productionQueueImpl` | `45-villager-ai.js` |
| 129.7 | 0.8% | `walkBlockReason` | `40-pathfinding.js` |
| 119.1 | 0.7% | `forestryPlan` | `45-villager-ai.js` |
| 104.9 | 0.6% | `siteApproach` | `40-pathfinding.js` |
| 80.5 | 0.5% | `travelCost` | `40-pathfinding.js` |
| 72.8 | 0.4% | `memoDispatchRead` | `12c-building-buffers.js` |

`passable`、`walkable` 等是 `reachableApproachPruned` 的子调用；它们的 self 时间不能与父函数 self 相加。

### 4.3 最近识别边界归因（互斥采样分区）

这里把每个采样从叶子向根遇到的第一个已识别阶段作为边界；未识别的 V8/native/回调时间归 `unmatched`。它用于定位成本区域，不等于严格的调用树独占拆分。

| 最近边界 | ms | 占比 |
|---|---:|---:|
| `reachable_dijkstra` | 10126.3 | 62.3% |
| `forestry_scan` | 3208.4 | 19.7% |
| GC | 863.4 | 5.3% |
| `station_free` | 398.8 | 2.5% |
| `production_queue` | 285.4 | 1.8% |
| `workstation_index` | 236.6 | 1.5% |
| `building_approach` | 178.7 | 1.1% |
| `production_role_counts` | 160.0 | 1.0% |
| `work_spots` | 156.9 | 1.0% |
| `assign_idle` | 143.4 | 0.9% |
| `idle_task_offer` | 105.7 | 0.6% |
| unmatched | 87.8 | 0.5% |
| `step_villagers` | 81.6 | 0.5% |
| `production_candidates` | 70.0 | 0.4% |
| `send_villager` | 64.7 | 0.4% |
| `lumber_approach` | 43.9 | 0.3% |
| `assign_production` | 35.2 | 0.2% |
| `step_world_without_villagers` | 14.4 | 0.1% |
| 其他 | <2 | <0.1% |

### 4.4 Inclusive 覆盖（可重叠，不能相加）

| 调用栈阶段 | inclusive ms | 占采样 |
|---|---:|---:|
| `stepWorld` | 15310.8 | 94.1% |
| `stepVillagers` / `stepVillagersImpl` | 15296.4 / 15282.5 | 94.1% / 94.0% |
| `assignIdle` | 15174.2 | 93.3% |
| idle task offers（任意 taskOffer 帧） | 14938.0 | 91.9% |
| `assignProduction` | 13971.6 | 85.9% |
| `reachableApproach` | 10128.3 | 62.3% |
| `lumberApproach` | 7640.8 | 47.0% |
| `buildingApproach`（含 legacy/site） | 6659.1 | 41.0% |
| `forestryPlan` | 3074.2 | 18.9% |
| `forestTreeAllowed` | 2944.8 | 18.1% |
| `forestRange` | 2033.1 | 12.5% |
| `dispatchStationFree` | 699.0 | 4.3% |
| `productionQueue` | 446.0 | 2.7% |
| `stationFreeFor` | 547.5 | 3.4% |
| `ensureWorkStationIndex` | 228.5 | 1.4% |
| `workSpots` | 156.9 | 1.0% |
| `loadCounts` | 160.0 | 1.0% |
| `sendVillager` | 110.2 | 0.7% |
| `productionCandidates` | 76.8 | 0.5% |
| `memoDispatchRead` | 344.6 | 2.1% |

`assignProduction` 的 inclusive 很高，是因为它包含队列、林业、寻路、工位、发送等子调用；不能解读成 `assignProduction` 自身消耗 13.97s。其 self 只有 **26.0ms**。

## 5. 关键调用计数

### 5.1 首 tick 派工主链

| 计数 | 数值 |
|---|---:|
| `stepWorld` / `stepVillagers` | 1 / 1 |
| `assignIdle` 调用 / 成功 / 失败 | 1000 / 852 / 148 |
| `productionCandidates` 调用 / 返回候选总数 | 1950 / 247650 |
| `productionQueue` 调用 / 非空 / 输出 jobs | 975 / 975 / 92644 |
| 队列候选循环迭代 | 123825 |
| 排序比较器调用 | 470035 |
| `jobPriority` 调用 | 92644 |
| `assignProduction` 调用 / 成功 / 失败 | 975 / 803 / 172 |
| `sendVillager` 调用 / 成功 / 失败 | 856 / 856 / 0 |
| `job.workers.push(v)` 绑定 | 803 |
| `v.bed` / `v.farmPost` / `v.post` 新增 | 0 / 0 / 0 |

执行的 task offer：

| offer | 调用 | 成功 | 失败 |
|---|---:|---:|---:|
| `production` | 975 | 803 | 172 |
| `haul` | 148 | 0 | 148 |
| `refill` | 24 | 24 | 0 |
| `supply` | 24 | 24 | 0 |
| `construction` | 1 | 1 | 0 |

`idleTaskFacts` 另记录：`checks=5564`、`skipped=4392`、`pickupEmptyScans=148`、`pickupEmptyRetry=148`。这些是前置事实跳过/空扫，不是 `assignIdle` 失败 148 次的同一计数。

首 tick 结束状态：`toWork=803`、`idle=148`、`toPickup=22`、`return=26`、`toBuild=1`。

### 5.2 寻路、入口与工位

| 指标 | 首 tick |
|---|---:|
| `reachableApproach` 调用 | 5174 |
| 输入候选 / 去重后 goals | 20508 / 20508 |
| 连通分量剪枝 goals | 4329 |
| 剪枝后提前返回 null | 4222 |
| 成功 / 失败 | 952 / 4222 |
| `buildingApproach` 调用 / 成功 / null | 38695 / 503 / 38192 |
| `buildingWorkerApproachPruned` | 0 |
| `buildingAccessCells` | 0 |
| `jobPrune.calls` / `legacyCalls` | 0 / 38595 |
| `workSpots` 调用 / 返回点总数 | 1187 / 460095 |
| `dispatchStationFree` 调用 / 通过 / 阻挡 | 285200 / 6279 / 278921 |
| `ensureWorkStationIndex` self | 221.4ms（inclusive 228.5ms） |
| `resetWorkStationIndex` 计数 / self | 2806 / 8.1ms |

`buildingWorkerApproachPruned=0`、`buildingAccessCells=0` 表示本场景首 tick 没有进入声明式建筑入口剪枝路径；实际走的是 legacy `buildingApproach → siteApproach/buildingLegacyApproach`。这不是“入口过滤失效”，而是当前建筑定义/岗位类型在该夹具下没有命中 R4 的 access-point 分支。

林业侧：

| 指标 | 数值 |
|---|---:|
| `lumberApproach` | 400（探针观察到 400 次均返回 route） |
| `forestryCandidates` / `forestryPlan` | 400 / 400 |
| `forestTreeAllowed` inclusive | 2944.8ms |
| `forestRange` inclusive | 2033.1ms |
| `forestryPlan` inclusive | 3074.2ms |
| `forestryScan` 最近边界 | 3208.4ms |

### 5.3 缓存、dirty 与岗位绑定失效

首 tick 缓存统计（p2 权威对象，reset 后）：

| 指标 | 数值 |
|---|---:|
| `dirtyCalls` | 243 |
| `dirtyActiveCalls`（活动 cache 存在时 clear） | 96 |
| `memoHits` | 31090 |
| `memoMisses` | 2576 |
| `tickCaches` | 1 |
| `markDispatchDirty` 全局包装计数 | 243 |

dirty 来源：

| source | 次数 |
|---|---:|
| `offerBuildingInputLot` | 48 |
| `reserveLot` | 48 |
| `reserveLot.worker` | 48 |
| `offerBuildingInputLot.pushed` | 48 |
| `woodPolicy.spend` | 46 |
| `food.consume` | 1 |
| `collectLot.carry` | 4 |

活动缓存清除来源：`offerBuildingInputLot=48`、`reserveLot=48`。

关键 memo miss：

| key | miss | hit |
|---|---:|---:|
| `productionRoleCounts` | 828 | 147 |
| `inputEntries:blacksmith|` | 95 | 5967 |
| `inputEntries:lumber|` | 49 | 2401 |
| `inputEntries:gather|` | 49 | 3234 |
| `heatingFuelSupply` / `fuelReserveGate` | 51 | 3337 / 3337 |
| `productionCandidates:3` | 25 | 1925 |
| `productionToolTarget` | 49 | 50 |

岗位绑定相关：

- `sendVillager` 856 次，每次内部执行 `invalidateDispatchRoleCounts()` 与 `resetWorkStationIndex('sendVillager')`。
- `invalidateDispatchRoleCounts` 探针计数 **856**；`productionRoleCounts` miss **828**、hit 147。
- `resetWorkStationIndex` 总计 **2806**：包含 `sendVillager`、`beginWorkStationBatch`、`endWorkStationBatch` 等路径。
- `job.workers.push(v)` 803 次。
- CPU 成本：`invalidateDispatchRoleCounts` self **0.8ms**；`loadCounts` self **0.3ms**、inclusive **160.0ms**；`sendVillager` self **9.2ms**、inclusive **110.2ms**；`resetWorkStationIndex` self **8.1ms**，但索引重建 `ensureWorkStationIndex` self **221.4ms**。

因此“岗位认领使共享事实失效”在调用量上成立（856 次角色计数失效、828 次重建），但在当前首 tick 的 CPU 时间中只占约 1% 的角色计数重建，不是 14.9s 的主因。工位索引反复 reset/重建约 0.24s self，也不是最大头；但它和 `stationFreeFor`、`workSpots` 合计约 0.8s，值得作为次级优化观察。

## 6. 热点栈（采样时间最高的根→叶路径）

以下为 `first-tick-analysis.json` 中前 10 个完整栈，帧只显示最后 9 层：

| ms / 占比 | 调用栈（末段） |
|---:|---|
| 3087.1 / 19.0% | `assignProduction > buildingApproach > buildingLegacyApproach > siteApproach > reachableApproach > reachableApproachPruned` |
| 2663.1 / 16.4% | `production > assignProduction > lumberApproach > reachableApproach > reachableApproachPruned` |
| 972.5 / 6.0% | `lumberApproach > forestryPlan > forestTreeAllowed > forestRange` |
| 937.7 / 5.8% | `chooseIdleTask > production > assignProduction > lumberApproach > forestryPlan > forestTreeAllowed` |
| 920.4 / 5.7% | `siteApproach > reachableApproachPruned > passable` |
| 863.4 / 5.3% | `(root) > (garbage collector)` |
| 788.8 / 4.9% | `lumberApproach > reachableApproachPruned > passable` |
| 658.1 / 4.0% | `siteApproach > reachableApproachPruned > passable > walkable` |
| 572.4 / 3.5% | `lumberApproach > reachableApproachPruned > passable > walkable` |
| 435.2 / 2.7% | `forestTreeAllowed > forestRange > forestTarget > treeRecord` |

两条最大业务栈分别是：

1. 建筑 site/legacy 入口搜索 → 多目标 Dijkstra；
2. 伐木任务的树目标搜索、林业资格判断 → 多目标 Dijkstra。

## 7. 对题目中几个候选解释的回答

### 7.1 `productionQueue` 逐候选打分/排序

首 tick 有 1950 次 `productionCandidates`，返回 247,650 个公共候选；975 次队列构建，输出 92,644 个 jobs，循环体执行 123,825 次，比较器 470,035 次，`jobPriority` 92,644 次。

但 CPU 上：

- `productionQueueImpl` self **130.6ms / 0.8%**，inclusive **413.4ms / 2.5%**；
- `productionQueue` wrapper self **0.8ms**，inclusive **446.0ms / 2.7%**；
- `productionCandidates` self **0.8ms**，inclusive **76.8ms**；
- `jobPriority` self/inclusive约 **3.3ms**；
- `Array.sort` 没有独立 JS 帧 self（V8 原生排序时间归并到调用方/原生采样），比较次数只能作为工作量证据，不能当作独立耗时。

结论：**排序和候选过滤是高频操作，但不足以解释 14.9s。**

### 7.2 `reachableApproach` 入口搜索

5174 次调用、20,508 个 goal；4329 个 goal 被连通分量剪枝，4222 次在剪枝后提前返回 null，952 次成功。`reachableApproachPruned` self **6230.6ms / 38.3%**，`reachableApproach` inclusive **10128.3ms / 62.3%**。

注意：4222 次 early-null 已避免 Dijkstra 扩展；剩余成本主要在成功/accept 拒绝后的实际搜索、`passable/walkable/travelCost` 以及相关原生 Map/属性访问。当前 profile 不能把“每个 goal 的平均 Dijkstra 成本”直接按调用次数线性外推，因为失败路径、目标数量和 accept 回调差异很大。

### 7.3 工位与入口过滤

工位检查非常频繁：285,200 次 `stationFreeFor` 检查，其中 278,921 次被占用阻挡。`workSpots` 1187 次、累计返回 460,095 个点。

但时间量级为：

- `stationFreeFor` self **319.0ms**；
- `dispatchStationFree` inclusive **699.0ms**；
- `ensureWorkStationIndex` self **221.4ms**；
- `workSpots` self **148.4ms**；
- 最近边界合计约 **792.3ms / 4.9%**。

声明式入口剪枝在本场景为 0 次进入；不能把它解释成当前主瓶颈。

### 7.4 `markDispatchDirty` 与绑定初始化

`markDispatchDirty` 自身采样约 0ms；活动 cache clear 96 次，主要来自 lot/reserve 写入。岗位成功绑定走 `sendVillager`：856 次、`job.workers.push` 803 次，同时 856 次直接使 `productionRoleCounts` 失效、828 次重建。

`loadCounts` inclusive 160ms，`sendVillager` inclusive 110ms，`resetWorkStationIndex` self 8.1ms。结论是：**共享事实失效和绑定初始化有真实调用量，但在首 tick 只占约 1% 量级，不是 14.9s 的主要解释。**

### 7.5 缓存开关

开启缓存：首 tick 约 14.65–15.29s，memo hit 31,090、miss 2,576。  
关闭缓存：首 tick **77.109s**，memo/tick cache 统计为 0，`dirtyActiveCalls=0`，但 `dirtyCalls` 仍为 243；digest 与开启时一致。

这说明现有缓存对重复资源/输入/角色事实扫描有显著保护。但关闭开关同时关闭 spatial/yield/forest work 等缓存，不能把 62s 增量全算到 `memoDispatchRead`。

## 8. 根因排序

1. **首次大规模派工的多目标可达性搜索（约 62% 最近边界）**：建筑入口和伐木树目标都进入 Dijkstra；即使连通分量剪枝已生效，成功路径/accept 后继续搜索仍有高成本。
2. **林业候选与资格判断（约 20% 最近边界）**：`forestRange/forestTreeAllowed/forestTarget/forestLand` 重复扫描树和建筑覆盖关系；`matureByHut` 只在单次 `forestryPlan` 内复用，跨 lumber 调用仍重复计算。
3. **工位查询和索引重建（约 5%）**：28.5 万次工位阻挡检查、46 万个 workSpot 返回点，加上 2806 次 reset/重建；成本真实但低于寻路和林业。
4. **GC/分配（5.3%）**：92,644 个 queue job、123,825 次候选迭代和对象展开产生分配压力；当前没有独立分配 profile，不能进一步拆分。
5. **队列排序/候选构建（约 2%）**：调用量高但 self/inclusive 不支持“排序是主因”。
6. **dirty/role invalidation/绑定初始化（约 1% 或更低）**：调用量高，但 CPU 时间小；不应在没有证据时优先改失效策略。

## 9. 最小修复候选与风险

本轮未改 `src/`，也未做独立原型补丁。以下仅为待验证方向；任何改变路径选择、林业资格、岗位顺序或缓存契约的改动，都应先做实验原型、same-seed digest/parity 和历史缺陷回放，再决定是否合入。

### 候选 A：伐木工位判定空间化/前置过滤

当前 `treeStation` 对每个候选树的 32 个角度调用 `freeStation(spots,x,z)`，而 `spots` 由 `workSpots(v)` 全量扫描生成。可考虑复用 R4 的 `stationFreeFor` 空间桶，或在不改变 0.55 距离阈值、32 角度、距离选择和 owner 忽略规则的前提下做等价查询。

- 预期收益：未知；当前 `freeStation` 独立 self 较小，内联循环时间可能归并在 `treeStation`/reachability accept 中，必须用原型 profile 实测。
- 风险：工位距离、角度遍历顺序、owner 自身忽略和 `ap.path` 末点改写都属于路径结果语义；只做性能优化不能改变选中的树/工位/路径。
- 验证：same-seed digest、`dispatch-cache-parity`、派工路径/工位视觉或抽帧审查、失败负控。

### 候选 B：林业覆盖与成熟度按版本/预留状态复用

`forestTreeAllowed` 对每棵候选树遍历所有 lumber 建筑并调用 `forestRange`；`matureByHut` 只在一次 `forestryPlan` 内缓存。可在同一同步派工批次内按建筑几何版本、树状态、reserved 版本和建筑 active/options 做安全缓存，或把建筑覆盖关系预计算成空间索引。

- 预期收益：若重复扫描确实如 profile 所示，可能覆盖林业约 3.2s 最近边界中的一部分；但需要原型证明缓存命中与失效开销。
- 风险：采伐预留、树桩/新树、建筑完工/停用、森林开关、季节/种子状态变化都会使覆盖或成熟度失效；错误缓存会改变可砍树集合和岗位分配。
- 验证：缓存开/关 digest 对拍、历史林业缺陷回放、定向变异（预留/完工/关闭采伐/树移除）。

### 候选 C：减少 `sendVillager`/批次结束的冗余工位 reset

`sendVillager` 每次 reset，`assignProduction` 的 `finally` 又结束批次；下一次 `assignProduction` 开始时 `beginWorkStationBatch` 再 reset。首 tick 有 2806 次 reset、803 次成功绑定。

- 预期收益：当前 `ensureWorkStationIndex` self 221ms、reset 8ms，量级约 0.2–0.3s；即使完全消除部分重复 reset，也远小于寻路/林业。
- 风险：工位索引必须在 send/release/拓扑变化时立即失效；跨批次复用可能漏掉外部状态写入。用户已明确要求动态观测只作证据、不替代保守闭包，因此不建议仅凭 profile 直接删 reset。

### 候选 D：角色计数失效批处理

856 次 `invalidateDispatchRoleCounts`、828 次 miss、`loadCounts` inclusive 160ms。可以探索在单个同步派工批次结束后统一重建，但角色计数可能影响同一 tick 后续 queue 顺序和岗位选择。

- 预期收益：约 0.1–0.2s 量级，且可能改变派工顺序。
- 风险：高；这是核心调度契约，不应为了小收益改变同 tick 可见性。需要独立实验和确认，不建议本轮进入生产链。

### 不建议本轮做的事

- 不建议为了降低排序次数改变 `productionQueue` 优先级、候选过滤或岗位顺序；当前 profile 不支持它是瓶颈。
- 不建议关闭 dispatch cache；缓存关闭后单 tick 77s 且 digest 相同，说明缓存仍有明确工程收益。
- 不建议把 `markDispatchDirty` 计数高直接当成性能问题；其 self 接近 0，且 dirty 是正确性失效机制。

## 10. 未解决风险

1. **采样口径**：200µs CPU profile 是采样估计；V8 原生 `Map`/数组/属性访问的时间可能归到最近 JS 调用帧，不能把 self 当作硬件级独占时间。
2. **只覆盖首 tick**：首 tick 后 36–60ms/tick；稳态派工、搬运、林业和容量压力不在本 profile 结论内。
3. **缓存关闭是联合开关**：`--cache-off` 同时关闭 spatial/yield/forest work 等机制，77.109s 不能只归因于 memo。
4. **锁等待未由脚本精确记录**：长运行的外层墙钟包含其他代理争用；进程内 boot/setup/tick 更适合比较。
5. **digest 与模拟时长相关**：1/5/40 ticks 的 digest 不同是正常的；比较必须使用相同 tick 数和相同存档截断规则。
6. **候选优化收益未实测**：A/B/C/D 均未做原型，不能承诺具体加速比；尤其 A/B 涉及路径与林业语义，需要 parity、变异和真机视觉审查。
7. **本地构建产物不入库**：`frosthold-threejs.html` 已按仓库约定忽略；复现前需运行 `node build.mjs`。

## 11. 可复现产物索引

- 原始 profile：`experiments/fixtures/perf-p1-2027-01-02/first-tick.cpuprofile`
- 解析结果：`experiments/fixtures/perf-p1-2027-01-02/first-tick-summary.json`
- 阶段/栈分析：`experiments/fixtures/perf-p1-2027-01-02/first-tick-analysis.json`
- 采样运行：`experiments/fixtures/perf-p1-2027-01-02/run-profile.json`
- 无采样对照：`experiments/fixtures/perf-p1-2027-01-02/run-no-profile.json`
- 前 5 tick：`experiments/fixtures/perf-p1-2027-01-02/run-first5.json`
- 单 tick 缓存对拍：`run-enabled-tick1.json`、`run-cache-off.json`
- 实验脚本：`experiments/perf/p1-first-tick-profile.mjs`
- 解析器扩展：`experiments/perf/summarize-cpu-profile.mjs`
