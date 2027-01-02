# R6 大规模性能验收矩阵：全量结果

- 执行日期：2027-01-02
- 工作树：`/home/user/frosthold/_worktrees/perf-r6`
- 执行基线：`b84e7e24f3d8dd1932d3973c7fcebcf00b71cf76`
- 固定 seed：`77`
- 模拟步长：`0.05s`（20 ticks/s）
- 矩阵产物：
  - `experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz`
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
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz \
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

## 11. 最终验收矩阵（R1–R5 + 冬季经济修复，`d46d898`）

- 执行日期：2027-01-02（矩阵产物时间戳为 UTC 2027-01-01 21:31）
- 分支：`exp/perf-r6-final-2027-01-02`
- HEAD / `origin/main`：`d46d8984708b9eeec57038cd3d23bb208d503a25`
- 包含：R1–R5 性能优化、R6 夹具、`3d6f48b` 冬季燃料门控/建筑入口保护。
- 构建：`node build.mjs` 成功，HTML SHA-256 前缀 `f17f37c3c76d`。
- 输出：
  - `experiments/fixtures/perf-r6-2027-01-02/matrix-final.json.gz`
  - `experiments/fixtures/perf-r6-2027-01-02/matrix-final.md`
  - `experiments/fixtures/perf-r6-2027-01-02/runs-final/S1.json` … `S8.json`
- 上一轮 R1–R4 阶段的 `matrix.json/matrix.md/runs/` 保持不变。
- 九个条目均 `exitCode=0`；每个子进程仍由 `flock -x /tmp/frosthold-perf-bench.lock` 串行。锁等待、启动/构建和机器其他负载会影响墙钟；下表 `总耗时` 是探针或 R6 runner 记录的模拟总耗时，矩阵 JSON 另保留包含进程启动/安装和锁等待的子进程墙钟。

> **摘要口径：**`3d6f48b` 是冬季燃料门控与建筑入口保护的经济规则修复，预期可能改变经济行为和部分存档摘要。本轮 R6 合成矩阵的 9 个 digest 恰好与 R1–R4 阶段表相同，只能说明这些合成场景的最终存档摘要未观察到变化，不能替代冬季燃料/建筑入口专项测试，也不能把 R1–R5 当成无经济行为变化的纯性能提交。R5 自身的 500 人 `completeAll=0` 专用基准 digest 为 `229e0d18a65894b7`；它与 R6 S3 的 `completeAll=1` 摘要 `32efa71de2492756` 不是同一 workload，不能直接比较。

### 11.1 最终全量结果

| 场景 | 总耗时 | 首 tick | 平均 tick | p95 | 末秒平均 tick | 关键查询/行为计数 | digest |
|---|---:|---:|---:|---:|---:|---|---|
| S1 稳态城镇 36²/32/default/360s | 9,280.9ms | 67.7ms | 1.289ms | 1.813ms | 1.526ms | `offerPickup=7,691`；`taskOffers=179,262`；`offerProductionTask=171,570`；`storageRoom=402`；`storageCanStoreLot=67`；`reservedFood=0` | `336c6aa12af68556` |
| S2 中型城镇 64²/200/default/30s | 4,499.1ms | 305.5ms | 7.498ms | 10.001ms | 7.045ms | `offerPickup=4,205`；`hasRoom=625`；`storageCanStoreLot=572`；`storageRoom=2,860`；`reservedFood=0`；R5 `checks=810,122/skipped=715,871/legacy=0` | `4e7039a1d5acb9eb` |
| S3 空闲派工 64²/500/default/30s，`completeAll=1` | 13,307.5ms | 809.1ms | 22.179ms | 28.855ms | 22.415ms | `offerPickup=10,665`；`hasRoom=16,718`；`storageCanStoreLot=10,687`；`storageRoom=106,870`；`productionQueue=211,823`、`assignProductionFail=211,629`；R5 `checks=1,905,557/skipped=1,683,043/legacy=0` | `32efa71de2492756` |
| S4 长期物资 64²/500/default/90s | 37,534.6ms | 782.7ms | 20.853ms | 29.656ms | 22.870ms | `offerPickup=32,656`；`hasRoom=183,677`；`storageCanStoreLot=99,225`；`storageRoom=992,250`；`productionQueue=670,982`、`fail=670,587`；R5 `checks=6,037,083/skipped=5,333,414/legacy=0` | `e7b8d05a19847f4a` |
| S5a 大地图完成建筑 128²/1000/default/30s | 33,875.4ms | 6,847.3ms | 56.459ms | 66.406ms | 39.440ms | `offerPickup=21,321`；`hasRoom=17`；`productionQueue=426,374`、`fail=426,122`；`incompleteBuildings=0`；R5 `checks=3,836,342/skipped=3,388,599/legacy=0` | `ce134f4456fe718e` |
| S5b 大地图保留未完成建筑 128²/1000/default/30s | 21,372.2ms | 6,505.8ms | 35.620ms | 47.331ms | 25.605ms | `offerPickup=21,284`；`hasRoom=17`；`productionQueue=42,124`、`fail=41,872`；`incompleteBuildings=1`；R5 `checks=378,093/skipped=314,636/legacy=0` | `5d7bd74a0d0ad823` |
| S6 全员就业 128²/1000/raised/30s，`completeAll=0` | 33,072.3ms | 14,510.7ms | 55.121ms | 56.712ms | 34.495ms | `offerPickup=2,254`；`hasRoom=35`；`productionQueue=3,109`、`fail=2,278`；`reachableApproach=19,997`；`incompleteBuildings=1`；R5 `checks=24,632/skipped=19,220/legacy=0` | `559d25a91995bea2` |
| S7 高密度森林 64²/500/default/90s | 55,950.2ms | 310.3ms | 31.083ms | 51.838ms | 30.758ms | `offerPickup=33,693`；`hasRoomFalse=40,943`；`storageCanStoreLotFalse=24,261`；`storageRoom=242,610`；`findPath=2,881`；`reservedFood=0` | `99959acbba5eb9cf` |
| S8 真实搬运 64²/500/default/30s | 17,000.6ms | 5,899.2ms | 28.334ms | 44.453ms | 26.736ms | `claim=529/1000`、`deliver=53`、`stillGround=947`、`inTransit=476`、`carriedNow=76`；`offerPickup=529`；`reserveLot=615`；`finishLot=115`；`pickupRoute=1,123`；`findPath=1,123`；`storageCanStoreLot=397,767`；`storageRoom=403,586`；`hasRoom=396,767` | `ec6d11f1fe7875b9` |

S5b/S6 的 `incompleteBuildings` 仍都只有 **1**；S5a 为 0。当前 `seedBuild` 基本直接完成建筑，`completeAll=0` 只保留初始前沿/未完成对象，因此矩阵仍只能覆盖“单个未完成对象”的调度成本，**不能代表大量建筑在同一窗口集中收尾**。

### 11.2 S7 森林终态

注入参数与上一轮一致：

```text
target=5200
forestCells=4038
eligibleCells=4038
oneTreeCells=2876
twoTreeCells=1162
```

90s 结束时：

```text
treeRecordCount=5526
removedTrees=326
liveTrees=5200（未进入 removed 状态的非移除树记录）
```

`forest.removedTrees=0` 是注入阶段摘要；`final.removedTrees=326` 是模拟结束后的世界统计。`treeRecordCount` 是追加式记录总数，不能直接当活树数；`liveTrees=5200` 是过滤已移除记录后的口径，期间有采伐以及恢复/新记录追加，也不等于“初始 5200 棵全部未被采伐”。若验收要求严格的成熟可采伐树，还需增加 `state==='mature'`、树龄或可采伐集合统计。

### 11.3 S8 认领、携带与交付证据

最终轮继续使用近仓选址、每 tick 前回收尚未 claim/携带/处于搬运链的居民，以及运行时仓容提升到 20,000 的实验夹具。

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
pickedUpEver=129
carrySamples=129
```

终态 `final.groundLots=971`，其中注入批次仍在地面 `injectedGroundLots=947`；其余地面批次来自城镇正常状态。居民状态为 `toPickup=400`、`return=100`，说明 30s 结束时仍有大量真实搬运链在运行。

调用包装中：

```text
offerPickup=529
reserveLot=615
finishLot=115
pickupRoute=1123
findPath=1123
storageCanStoreLot=397767
storageRoom=403586
storageGlobalRoomForLot=398825
storageLocalRoom=403639
hasRoom=396767
```

`finishLot=115` 与交付事件数 53 不相等，因为该包装还覆盖其他完成/释放路径；交付结论以 53 条 `deliver` 事件、`deliveredAmount=0.53` 和终态批次状态为准。首次交付约在 19.9s。S8 证明真实认领、寻路、携带、返回和入库链路成立，但 30s 窗口内仍只有 53/1000 批完成交付，吞吐受真实移动、路径距离、仓库前拥堵和搬运居民数量限制。

最终轮 S8 的仓储可存性/容量包装计数显著高于 R1–R4 阶段（`storageCanStoreLot` 9,546→397,767，`storageRoom` 15,365→403,586），但 `reservedFood` 外层扫描仍为 0，且 claim/deliver 结果与上一轮相同。现有证据不能把该增长解释为 `reservedFood` 回退；它更像是搬运候选反复评估可存性/容量的新热点或包装口径变化，需要独立 profile 与缓存命中分析。

### 11.4 与 R1–R4 阶段及 R5 专用基准对比

单轮墙钟受并发代理、锁等待和机器负载影响，以下只作为同机串行趋势，不替代多轮中位数。

| 场景/指标 | R1–R4 阶段 `b84e7e2` | 最终 `d46d898` | 观察 |
|---|---:|---:|---|
| S1 总耗时 / 末秒 | 17,960.7ms / 5.081ms | 9,280.9ms / 1.526ms | R5 公共事实后 `offerPickup` 343,025→7,691、`taskOffers` 514,596→179,262；单轮墙钟改善幅度需多轮确认。 |
| S3 总耗时 / 末秒 | 12,583.1ms / 21.675ms | 13,307.5ms / 22.415ms | 墙钟略有升高，处于单轮噪声/负载范围；R5 已把 `offerPickup` 423,439→10,665，并消除 mill/road/residential-fuel 空扫描。 |
| S4 总耗时 / 末秒 | 35,871.3ms / 20.105ms | 37,534.6ms / 22.870ms | 同上，不能据此认定 R5 回归；生产个人过滤和失败重试仍是主要成本。 |
| S5a 总耗时 / 末秒 | 31,464.5ms / 41.870ms | 33,875.4ms / 39.440ms | 末秒略有改善，但仍远高于 25ms 目标。 |
| S5b 总耗时 / 末秒 | 20,359.9ms / 20.385ms | 21,372.2ms / 25.605ms | 末秒升高；`completeAll=0` 仍只有 1 个未完成建筑，不能外推集中收尾。 |
| S6 总耗时 / 末秒 | 33,188.7ms / 36.455ms | 33,072.3ms / 34.495ms | 基本持平；raised 首 tick 仍约 14.5s。 |
| S7 总耗时 / 末秒 | 55,518.1ms / 34.880ms | 55,950.2ms / 30.758ms | 总耗时持平，末秒改善；`offerPickup` 1,381,592→33,693。 |
| S8 总耗时 / 末秒 | 16,154.3ms / 25.866ms | 17,000.6ms / 26.736ms | 搬运移动/路径主导；仓储容量包装计数异常升高，需剖析。 |

R5 文档中的同提交专用基准（500 人、64²、default、30s、未显式 `completeAll=1`，因此 `incompleteBuildings=1`）：

- 总耗时 `8,569.5ms → 8,244.0ms`（-3.8%）。
- 末秒 `399.9ms/20 ticks → 358.7ms/20 ticks`，即 `19.995ms/tick → 17.935ms/tick`。
- 首 tick `783.9ms → 781.6ms`，平均 `14.282ms → 13.740ms`，p95 `25.132ms → 23.164ms`。
- digest 前后均为 `229e0d18a65894b7`；`assignIdle attempts/failed/assigned=20,852/20,568/284` 不变。
- R5 统计 `checks=186,595`、`skipped=155,227`、`legacyCalls=0`；普通 haul 空仓容重试仍有 `10,463` 次 `pickupRetry`。

R5 raised 专用 2s 基准：首 tick `14,690.1ms → 13,667.5ms`，总耗时 `16,190.3ms → 15,191.0ms`，digest 均为 `54d4e2ae632a705e`；`reachableApproach=5,196`、`findPath=91`、派工成功/失败数不变，`offerPickup=1,123→148`。

### 11.5 用户研究目标逐条判定

| 目标 | 最终判定 | 实测与口径 |
|---|---|---|
| 500 人末秒平均 tick ≤15ms | **未达成** | R6 矩阵 S3（`completeAll=1`）为 **22.415ms/tick**；R5 专用 500 人 default 30s（`completeAll=0`、1 个未完成建筑）为 **17.935ms/tick**。两个口径都未过线。 |
| 500 人 30s 总耗时 ≤9s | **矩阵口径未达成；R5 专用口径达成** | R6 S3 `completeAll=1` 为 **13,307.5ms**；同一 `d46d898` 上 R5 专用 `completeAll=0` 基准为 **8,244.0ms**。两者初始建筑完成状态和空闲/生产分布不同，不能互相替代；验收目标需要明确采用哪一种 workload。 |
| 1000 人 default 末秒 ≤25ms | **未达成** | S5a（128²、`completeAll=1`、30s）为 **39.440ms/tick**。S5b=25.605ms 也仍略高于 25ms，且 `completeAll=0` 且只有 1 个未完成建筑，不能替代 S5a。 |
| 1000 人 raised 末秒 ≤20ms | **未达成** | S6 为 **34.495ms/tick**。 |
| raised 首 tick ≤5s | **未达成** | R6 S6 首 tick **14,510.7ms**；R5 专用 raised 2s 首 tick **13,667.5ms**。R3/R4 的数量级改善没有变成目标值。 |
| `reservedFood` 实际扫描量降 95%+ | **达成（R1/R2 结构证据 + 最终矩阵外层为 0）** | R1 估算批次元素访问约 1.55 亿→1.28–1.69 万；R2 外层 `reservedFood` 入口 2,154,845→0（-100%），`storageRoom` 1,958,950→65,760（-96.64%），`granaries` 784,496→601。最终 S1–S8 外层 `reservedFood` 计数均为 0。 |
| 缓存开关/共享事实对拍持续通过 | **达成（专项测试口径）** | R5 新增 `tests/idle-task-availability.mjs` 15/15 通过；记录的 `core` 为 **523/523 passed**，并包含 dispatch cache parity、storage facts、reserved-food aggregate 等专项测试。最终矩阵中 R5 `legacyCalls=0`。矩阵本身只跑缓存开启路径，开关关闭对拍以 R5 测试和既有缓存测试为准。 |
| S7 注入约 5200 棵树 | **达成（夹具目标）** | 注入 5,200；结束时非移除树记录 5,200、采伐/移除记录 326、`treeRecordCount=5,526`。 |
| S8 真实认领/搬运/交付 | **达成（有限 30s 窗口）** | 529 次 claim 成功、129 个携带样本、53 个注入批次交付、0.53 食物量；终态 476 个 worker 处于搬运链，471 批未认领。 |

### 11.6 剩余瓶颈、风险与下一步

1. **500 人稳态末秒仍未到 15ms。** R5 已消除公共空扫描和拾取冷却期重复入口；R5 文档与本轮数据共同指向剩余成本：production 个人候选过滤、距离/可达性/工位判断、必要的 haul 路由与 retry 写入。不能用扩大全局跳过覆盖“有候选但个人路径失败”的类别，因为这些路径仍可能写 `retryAt`、`lastBlockReason`、`tried`、`pickupRetry`、`site.workers` 或触发预留。
2. **raised 首 tick 仍在 13.7–14.5s 量级。** R3/R4/R5 没有把它压到 5s；R5 剖析显示首 tick 主要成本仍在生产岗位的个人过滤、路径/工位尝试，而不是已共享的磨坊、道路、采暖、补料扫描。下一步需要分段 CPU profile，确认是岗位候选、路径连通、工位预留、建筑入口保护还是首次经济状态初始化。
3. **S8 仓储可存性计数异常升高。** 最终轮 `storageCanStoreLot=397,767`、`storageRoom=403,586`，明显高于 R1–R4 阶段；虽然外层 `reservedFood=0` 且交付结果未变，但这是新的待剖析信号。应先确认计数是否包含每 tick 重复容量评估、R5 缓存失效粒度变化，或 `3d6f48b` 入口/燃料路径带来的额外检查。
4. **“建筑集中收尾”仍未被真实覆盖。** S5b/S6 的 `incompleteBuildings` 都是 1。需要专用夹具批量构造近完工建筑，再测集中完工、入口保护、补料和岗位释放，否则不能把单建筑收尾结果外推到大规模施工收尾。
5. **S8 的吞吐阈值仍缺少长窗口结论。** 30s 只交付 53/1000；若目标是千批搬运吞吐，应延长窗口、增加卸货点/仓库前容量并统计往返路径、排队和交付速率。当前结果证明链路真实，但不证明千批在 30s 内可完成。
6. **单轮矩阵仍不能替代中位数。** 本轮虽有 `flock`，但机器只有 4 CPU 且其他代理可能在锁外运行；墙钟差异中的若干百分点不能解释为回归或优化。严格阈值验收建议每场景至少 3 轮，报告中位数、区间和锁等待时长。
7. **经济修复与性能摘要需要分开验收。** `3d6f48b` 的冬季燃料门禁和入口封堵有独立经济/建筑测试；本轮 R6 合成场景未触发显著冬季燃料差异，digest 相同不代表经济规则无变化。后续性能对拍应固定季节、库存、燃料和建筑入口状态，或直接使用 R5 与冬季修复各自的 before/after 文档。

### 11.7 最终轮复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-r6
git fetch origin
git checkout -b exp/perf-r6-final-2027-01-02 origin/main
node build.mjs

# 保留 R1–R4 阶段的 runs/，最终轮子进程写入 runs-final/
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix-final.json.gz \
  --md-out=experiments/fixtures/perf-r6-2027-01-02/matrix-final.md \
  --run-dir=experiments/fixtures/perf-r6-2027-01-02/runs-final
```

`--run-dir` 是本轮为隔离新旧子场景 JSON 增加的 R6 编排器参数；不传时仍默认写入矩阵输出同级的 `runs/`。矩阵内部继续逐场景使用 `flock`，不要在矩阵外再套同一把锁。
