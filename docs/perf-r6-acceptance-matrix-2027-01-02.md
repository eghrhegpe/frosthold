# R6 大规模性能验收矩阵：全量结果

- 执行日期：2027-01-02
- 工作树：`/home/user/frosthold/_worktrees/perf-r6`
- 执行基线：`b84e7e24f3d8dd1932d3973c7fcebcf00b71cf76`
- 固定 seed：`77`
- 模拟步长：`0.05s`（20 ticks/s）
- 矩阵产物：
  - `experiments/fixtures/perf-r6-2027-01-02/matrix.json`
  - `experiments/fixtures/perf-r6-2027-01-02/matrix.md`
  - `experiments/fixtures/perf-r6-2027-01-02/runs/S*.json`
  - `experiments/fixtures/perf-r6-2027-01-02/before-ff971e2/S1.json|S7.json|S8.json`

本轮只新增/修改 R6 自己的夹具、矩阵编排和文档；未改 `src/`，未改 `idle-retry-probe.mjs` 等已有共享脚本。

## 1. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-r6
node build.mjs

# 全量：编排器为每个场景加 flock，不要再在外层套同一把锁
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json \
  --md-out=experiments/fixtures/perf-r6-2027-01-02/matrix.md

# 子集
node experiments/perf/acceptance-matrix.mjs --scenarios=S3,S5a,S5b,S6,S8

# 极小冒烟
node experiments/perf/acceptance-matrix.mjs --smoke \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json
```

每个子进程的完整 `flock` 命令、参数和输出路径都写入 `matrix.json` 的 `lockedCommand`。机器上另有代理使用 `/tmp/frosthold-perf-bench.lock`，等待锁是预期行为；本轮未跳过锁。

## 2. 全量矩阵结果

下表为单次串行运行。`总耗时` 是子进程 wall time，包含等待锁后的模拟时间；`首 tick`、平均/p95、末秒平均 tick 均来自探针或 R6 runner 的 `performance.now()` 统计。

| 场景 | 地图/人口/staff/completeAll | 时长 | 总耗时 | 首 tick | 平均 tick | p95 | 末秒平均 tick | saveDigest |
|---|---|---:|---:|---:|---:|---:|---:|---|
| S1 稳态经营城镇 | 36² / 32 / default / 1 | 360s | 17,960.7ms | 67.5ms | 2.495ms | 4.928ms | 5.081ms | `336c6aa12af68556` |
| S2 中型城镇 | 64² / 200 / default / 1 | 30s | 4,095.8ms | 290.3ms | 6.826ms | 9.565ms | 6.355ms | `4e7039a1d5acb9eb` |
| S3 空闲派工压力 | 64² / 500 / default / 1 | 30s | 12,583.1ms | 807.7ms | 20.972ms | 29.059ms | 21.675ms | `32efa71de2492756` |
| S4 长期物资积累 | 64² / 500 / default / 1 | 90s | 35,871.3ms | 810.3ms | 19.928ms | 30.015ms | 20.105ms | `e7b8d05a19847f4a` |
| S5a 大地图已完成 | 128² / 1000 / default / 1 | 30s | 31,464.5ms | 6,645.2ms | 52.441ms | 60.295ms | 41.870ms | `ce134f4456fe718e` |
| S5b 大地图保留未完成建筑 | 128² / 1000 / default / 0 | 30s | 20,359.9ms | 6,797.5ms | 33.933ms | 42.640ms | 20.385ms | `5d7bd74a0d0ad823` |
| S6 全员就业压力 | 128² / 1000 / raised / 0 | 30s | 33,188.7ms | 14,298.7ms | 55.314ms | 58.537ms | 36.455ms | `559d25a91995bea2` |
| S7 高密度森林 | 64² / 500 / default / 1 | 90s | 55,518.1ms | 328.4ms | 30.843ms | 53.500ms | 34.880ms | `99959acbba5eb9cf` |
| S8 真实搬运批次 | 64² / 500 / default / 1 | 30s | 16,154.3ms | 5,247.7ms | 26.924ms | 43.207ms | 25.866ms | `ec6d11f1fe7875b9` |

九个执行条目的子进程耗时合计约 **243.2s**，不含矩阵编排器自身开销和锁等待之外的额外操作。

人口为初始值。S1/S2/S3/S4/S5/S6 结束时分别为 36/201/501/504/1001/1001，包含正常出生；因此“32/200/500/1000 人”应理解为初始人口口径。

## 3. 关键查询与行为计数

以下计数来自各场景真实函数包装；`reservedFood=0` 是 R1/R2 后的外层入口口径，不代表底层没有仓储事实读取。

| 场景 | offerPickup | hasRoom 成功/失败 | storageCanStoreLot 成功/失败 | storageRoom | 其他关键计数 |
|---|---:|---:|---:|---:|---|
| S1 | 343,025 | 103/0 | 65/0 | 399 | `pickupRoute=48`、`findPath=683`、`taskOffers=514,596`、`offerProductionTask=171,570` |
| S2 | 180,022 | 9,596/0 | 572/0 | 2,860 | `productionQueue=90,044`、`assignProduction=90,044`、`offerBuildingInputSupply=180,024` |
| S3 | 423,439 | 189,481/0 | 10,687/0 | 106,870 | `productionQueue=211,823`、`assignProductionFail=211,629`、`offerBuildingInputSupply=423,465`、`offerMillSupply=211,836` |
| S4 | 1,341,556 | 1,532,083/0 | 99,225/0 | 992,250 | `productionQueue=670,982`、`assignProductionFail=670,587`、`offerBuildingInputSupply=1,341,587` |
| S5a | 852,472 | 17/0 | 0/0 | 0 | `productionQueue=426,374`、`assignProductionFail=426,122`、`offerBuildingInputSupply=852,520` |
| S5b | 83,972 | 16/0 | 0/0 | 0 | `productionQueue=42,124`、`assignProductionFail=41,872`、`offerBuildingInputSupply=84,020` |
| S6 | 5,363 | 33/0 | 0/0 | 0 | `productionQueue=3,109`、`assignProductionFail=2,278`、`offerBuildingInputSupply=5,411` |
| S7 | 1,381,592 | 361,086/361,086 | 24,261/24,261 | 242,610 | `findPath=2,881`、`taskOffers=2,072,760`、`offerProductionTask=691,166` |
| S8 | 1,191 | 8,546/0 | 9,546/0 | 15,365 | `pickupRoute=1,123`、`findPath=1,123`、`storageGlobalRoomForLot=10,604`、`storageLocalRoom=15,418` |

S5a/S5b/S6 的仓储查询接近 0，是因为合成城镇的主要失败路径发生在岗位/建筑输入供给判定，而不是食物 lot 仓储判定。S3/S4 的高 `offerBuildingInputSupply`、`productionQueue` 和 `assignProductionFail` 是下一轮派工热点的直接证据。

## 4. S7 森林夹具

### 方案来源

全仓和全部 git refs 未找到权威的“F 方案”：

- `git grep -n -E 'F方案|方案 F|5200'` 未发现森林密度方案定义。
- `git log --all -S'5200'` 只命中无关 CSV 数值等文本。
- 森林调研分支 `exp/forest-generation-survey`（`af91d52`）只有 A/B/C/D 四种静态布局，没有 F。

因此使用任务允许的确定性实验夹具：在 seed 77 的 64² 世界生成后、建城前，对非水、非建筑格按 `(x,z,seed)` 哈希排序，先每格放 1 棵成熟树，再给哈希靠前的格子加第 2 棵；同时把选中格标记为 `forest`。该注入只存在于实验进程的 source patch/运行时数组，不修改正式世界生成规则。

### 实测

```text
target=5200
injectedLiveTrees=5200
forestCells=4038
eligibleCells=4038
oneTreeCells=2876
twoTreeCells=1162
```

90s 模拟结束时：

```text
removedTrees=326
treeRecordCount=5526
activeTreeRecords=5200
```

`treeRecords` 是追加式/保留采伐记录的数组，`treeRecordCount` 不等于活树数；夹具终态按“未进入 `removedForest` 且 `state !== 'removed'`”过滤，得到 5,200 条非移除记录。期间存在采伐、林业恢复/新记录追加，因此该数是“当前非移除树记录”口径，不是“初始成熟树仍全部存活”。若报告需要严格的成熟树数量，应再增加 `state==='mature'` 终态统计。

S7 与 `ff971e2` 同夹具对照：

| 指标 | ff971e2 | b84e7e2 | 变化 |
|---|---:|---:|---:|
| 总耗时 | 64,364.8ms | 55,518.1ms | -13.7% |
| 首 tick | 309.8ms | 328.4ms | +6.0% |
| 平均 tick | 35.758ms | 30.843ms | -13.7% |
| p95 | 66.952ms | 53.500ms | -20.1% |
| 末秒平均 tick | 41.987ms | 34.880ms | -16.9% |
| `storageRoom` | 3,630,170 | 242,610 | -93.3% |
| `storageCanStoreLot` | 363,017 | 24,261 | -93.3% |
| `reservedFood` 外层入口 | 3,993,187 | 0 | -100% |
| saveDigest | `99959acbba5eb9cf` | `99959acbba5eb9cf` | 一致 |

## 5. S8 真实搬运证据

### 注入与容量

S8 先构造 64²、500 人城镇，清空食物库存，将未在搬运途中的居民置为 idle/haul；随后在靠近粮仓/畜棚的可行走格创建 1,000 个唯一地面批次：

```text
kind=food
foodKind=grain
amount=0.01
source=acceptance-r6-ground-batch
_r6Injected=true
```

运行时把粮仓/畜棚容量常量提升到 20,000，避免测试被无仓容截断。批次位置按到最近粮仓/畜棚的距离排序，而不是使用地图左上角开始的行优先顺序。

初版夹具按行优先选位，前 1,000 个可行格可能位于远离仓库的地图边缘，30s 内几乎没有交付。该现象属于**夹具选址/搬运窗口问题**，不是仓储容量失败或生产规则回归。修正为近仓确定性选址，并在每个 tick 前只回收尚未 claim、尚未携带、不在 `toPickup/return/toSupply/toSite` 的居民后，全量出现真实交付。

### 30s 全量统计

```text
created=1000
initialRoomTrue=1000/1000
reserveAttempts=529
reserveSuccess=529
reserveFail=0
claimedEver=529
deliveredEver=53
deliveredAmount=0.53
stillGround=947
inTransit=476
carriedNow=76
unclaimed=471
claimantCount=476
carryObservedLots=129
```

调用计数：

```text
offerPickup=1191
reserveLot=615
finishLot=115
pickupRoute=1123
findPath=1123
storageCanStoreLot=9546
storageRoom=15365
storageGlobalRoomForLot=10604
storageLocalRoom=15418
```

其中：

- 529 次成功 claim 均有真实 `reserveLot` 路径；`claimantCount=476` 是去重居民数，因为同一居民完成一次搬运后可再次认领。
- 53 个注入批次进入 `finishLot` 并交付，交付量合计 0.53。
- 终态仍有 947 个注入批次在地面：476 个已有 worker 且处于搬运/寻路链，471 个尚未被认领。
- `carryObservedLots=129` 是逐 tick 扫描到 `worker.carry` 的去重批次样本数；它不是独立的 pickup 事件计数。
- 第一次交付发生在约 19.9s，说明首批居民的寻路、到达、拾取、返回和入库链路真实跑通，但 30s 窗口内受 500 人搬运吞吐、路径距离和仓库前拥堵限制，不可能交付全部 1,000 批。

S8 与 `ff971e2` 同夹具对照：

| 指标 | ff971e2 | b84e7e2 | 变化 |
|---|---:|---:|---:|
| 总耗时 | 15,661.8ms | 16,154.3ms | +3.1% |
| 首 tick | 5,059.0ms | 5,247.7ms | +3.7% |
| 平均 tick | 26.103ms | 26.924ms | +3.1% |
| p95 | 39.984ms | 43.207ms | +8.1% |
| 末秒平均 tick | 25.548ms | 25.866ms | +1.2% |
| `reservedFood` 外层入口 | 26,075 | 0 | -100% |
| saveDigest | `ec6d11f1fe7875b9` | `ec6d11f1fe7875b9` | 一致 |

S8 的墙钟没有获得明显收益，是因为该场景的主要成本是真实移动、寻路和搬运吞吐，而不是食物仓储扫描；R1/R2 的缓存收益在这条短搬运链上不是瓶颈。

## 6. 与改造前基线和 R1–R4 的对照

### 6.1 同夹具 `ff971e2` 对照

R6 夹具文件在 `ff971e2` 不存在；本轮在独立 detached worktree 中复制当前三个 R6 文件、`node build.mjs` 后跑 S1/S7/S8。S8 使用修正后的近仓选址版本。

| 场景 | 指标 | ff971e2 | b84e7e2 | 结论 |
|---|---|---:|---:|---|
| S1 | 总耗时 | 18,454.5ms | 17,960.7ms | 约 -2.7%，单轮噪声范围内 |
| S1 | 末秒平均 tick | 5.113ms | 5.081ms | 基本持平 |
| S1 | `reservedFood` | 640 | 0 | 外层入口归零 |
| S1 | digest | `336c6aa12af68556` | `336c6aa12af68556` | 一致 |
| S7 | 总耗时 | 64,364.8ms | 55,518.1ms | -13.7% |
| S7 | 末秒平均 tick | 41.987ms | 34.880ms | -16.9% |
| S7 | `storageRoom` | 3,630,170 | 242,610 | -93.3% |
| S7 | `reservedFood` | 3,993,187 | 0 | 外层入口归零 |
| S7 | digest | `99959acbba5eb9cf` | `99959acbba5eb9cf` | 一致 |
| S8 | 总耗时 | 15,661.8ms | 16,154.3ms | 约 +3.1%，噪声/搬运路径主导 |
| S8 | 末秒平均 tick | 25.548ms | 25.866ms | 基本持平 |
| S8 | `reservedFood` | 26,075 | 0 | 外层入口归零 |
| S8 | 认领/交付 | 529/53 | 529/53 | 行为一致 |
| S8 | digest | `ec6d11f1fe7875b9` | `ec6d11f1fe7875b9` | 一致 |

### 6.2 已记录的 R1–R4 基线

R1/R2 的 500 人、64²、30s、default 记录：

- R1：`reservedFood` 函数入口仍为 2,154,845 次，但聚合构建仅 235 次、聚合命中 2,142,708 次；估算批次元素访问从约 1.55 亿降到约 1.28–1.69 万。
- R2：`storageRoom` 从 1,958,950 降到 65,760（-96.64%），`storageLocalRoom` 同步下降，`granaries` 从 784,496 降到 601（-99.92%），`reservedFood` 外层 wrapper 从 2,154,845 降到 0；末秒从 914.8ms 降到 385.5ms。
- R3：1000 人、128²、raised、2s 首 tick 从约 135,012.3ms 降到 14,458.0ms；`saveDigest=54d4e2ae632a705e`。
- R4：同一 raised 2s 场景首 tick 约 14.6–15.2s、总耗时约 16.3–17.1s；default 1000 人、128²、completeAll=1、2s 首 tick 约 6.6–7.2s，摘要 `5186ef0aedebe234`；500 人 30s 首 tick 约 0.75–0.90s、总耗时约 13.8–15.0s、摘要 `229e0d18a65894b7`。

本轮 b84 全量 S3 的摘要为 `32efa71de2492756`，与 R4 文档记录的 `229e0d18a65894b7` 不一致。b84 已包含 R1–R4 之后的其他主线提交，因此不能把该差异归因于 R1–R4，也不能在未做同 commit 对拍时宣称“逐位一致”。R1–R4 各自文档中在对应提交上的摘要一致性仍然成立。

S5a/S6 的历史摘要 `5186ef0aedebe234`、`54d4e2ae632a705e` 来自 **2s** 模拟；本轮是 **30s**，模拟状态和 digest 天然不同，不能直接比较摘要。可比较的是首 tick 量级：

| 场景 | 历史首 tick | 本轮 30s 首 tick |
|---|---:|---:|
| 1000 default completeAll=1 | R4：6,589.5–7,172.5ms | 6,645.2ms |
| 1000 raised completeAll=0 | R4：14,595.5–15,515.4ms | 14,298.7ms |

## 7. 用户研究目标逐条判定

| 目标 | 判定 | 实测 |
|---|---|---|
| 500 人末秒平均 tick ≤15ms | **未达成** | S3=21.675ms、S4=20.105ms、S7=34.880ms、S8=25.866ms。S2 为 200 人场景，6.355ms 不替代 500 人结论。 |
| 500 人 30s 总耗时 ≤9s | **未达成** | S3=12,583.1ms。单轮串行且机器可能有非锁内负载，不能据此给出多轮中位数，但本次实测未过线。 |
| 1000 人 default 末秒 ≤25ms | **未达成（completeAll=1）** | S5a=41.870ms。S5b=20.385ms 虽然过线，但它是 `completeAll=0` 且岗位/建筑供给路径不同，不能替代 S5a。 |
| 1000 人 raised 末秒 ≤20ms | **未达成** | S6=36.455ms。 |
| raised 首 tick ≤5s | **未达成** | S6=14,298.7ms；R3/R4 后仍约 14.6–15.2s，本轮没有质变。 |
| `reservedFood` 扫描量下降 95%+ | **达成（R1/R2 结构性证据）** | R1 估算元素访问约 1.55 亿→1.28–1.69 万；R2 外层 `reservedFood` 入口 2,154,845→0。本轮 S3/S4/S5/S6/S7/S8 外层计数均为 0。 |
| 大地图首 tick 不出现数量级回退 | **基本达成，但未到目标** | default 1000 人首 tick 约 6.6s，raised 约 14.3s；相对 ff971e2 raised 135s 是数量级改善，但仍高于 5s。 |
| S8 证明真实认领/搬运/交付 | **达成（有限窗口）** | 529 次成功 claim、129 个携带样本批次、53 次注入批次交付、476 个 worker 仍在搬运链；不是只创建死对象。 |
| S7 注入约 5200 棵树 | **达成** | 注入 5,200 棵；结束时非移除树记录 5,200，另记录采伐 326 和新增/恢复记录 326。 |

## 8. 新瓶颈、风险与后续建议

1. **派工失败重试仍是稳态主成本。** S3 有 423,439 次 `offerBuildingInputSupply`、211,823 次 `productionQueue`，其中 211,629 次 `assignProductionFail`；S4 分别达到 1,341,587、670,982、670,587。S5a 也有 852,520 次供给查询和 426,374 次岗位队列尝试。下一轮应优先做失败候选的 dirty 代缓存、岗位供给事实和退避/重试预算，而不是继续压缩仓储读取。
2. **raised 首 tick 仍未过 5s。** R3 的不可达候选剪枝和 R4 的工位事实复用把 135s 降到约 14–15s，但没有达到目标；剩余成本需要真实 CPU profile 或分段计时，不能只凭调用次数推断。
3. **“建筑集中收尾”口径覆盖不足。** S5b 与 S6 的 `incompleteBuildings` 都只有 1，原因是当前 `seedBuild` 基本直接完成建筑，`completeAll=0` 主要保留初始前沿厅。矩阵只能证明“保留单个未完成对象”的开销，不能证明大量建筑在同一窗口集中收尾的成本。后续应新增“近完工建筑批量存在、统一收尾”的专用夹具。
4. **S8 的吞吐受真实移动和拥堵限制。** 30s 内仅 53/1000 批完成交付，不代表批次系统失效；但若研究目标是千批吞吐，需要延长模拟时间、增加仓库/卸货点或测量往返路径与仓库前排队，不能把 1000 个对象的创建数当作搬运性能结论。
5. **S7 的树数口径需要更严格。** 当前终态 `liveTrees` 是“未移除记录”，可能包含 sapling/恢复记录。若报告目标是成熟可采伐树，应额外统计 `state==='mature'`、`ageSeasons` 和当前可采伐集合。
6. **单轮墙钟不能替代中位数。** 虽然所有子进程使用同一把 `flock`，机器仍有其他代理和系统负载；本轮适合记录趋势和结构计数，严格的验收阈值建议后续每场景至少 3 轮并报告中位数/区间。
7. **摘要跨提交/跨时长不可直接比较。** 30s 与 2s 的 digest 不同是预期；b84 相对 R1–R4 文档基线还包含后续主线提交。若要验证 R1–R4 的逐位等价，应在对应 commit 上用同参数、同时长复跑，或使用已有测试/对拍产物。
8. **origin 在执行期间前进。** 本轮开始时工作树位于 b84；执行中远端 `origin/main` 又有新提交。未 fetch/rebase/merge/push，提交仍基于 b84；后续重跑应先在最新 main 上重新 `node build.mjs`。

## 9. S1 测量边界

S1 不是“法律建造、人口自然增长、季节作物和完整经济循环”的验收。它使用 36²、32 初始人口、4 粮仓/2 畜棚和有限初始物资，测量完成态城镇在 360s 内的长时调度、查询、库存和 digest 稳定性。

本轮结束时初始 32 人增长到 36 人，`food=99.27`、`rawGrain=0`、`flour=0`，`groundLots=0`。S1 与 ff971e2 的 digest 完全一致，说明该合成稳态夹具在 R1–R4 后的状态轨迹未发生逐位变化；但它不覆盖法律建造、季节产量、建筑拆除/升级或长期经济平衡。

## 10. 冒烟历史

首次夹具开发时的极小冒烟为 1s、最多 32 人，S8 为 32 批；当时 S8 只有 17 批被认领、交付为 0。该结果仅用于验证脚本和输出结构，不能作为全量搬运结论。修正近仓选址和未出发居民回收后，全量 S8 已产生 53 次真实交付。

冒烟产物保留在：

```text
experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json
experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.md
```
