# P2/P3：S8 仓储查询异常升高与 dirty 失效传播审计（2027-01-02）

- 分支：`exp/perf-p2-2027-01-02`（起点 main `4e9e7e8`，`node build.mjs` 后 87 modules）
- 工作树：`/home/user/frosthold/_worktrees/perf-p2`
- 隔离工作树（detached，仅实验）：`/home/user/frosthold/_worktrees/perf-p2-stage`（`071e26d`）、`/home/user/frosthold/_worktrees/perf-p2-final`（`d46d898`）
- 范围：**只诊断 + 实验插桩，未改 `src/` 任何生产逻辑**。插桩仅存在于 `experiments/perf/*.mjs` 运行时注入的内存产物，以及 `experiments/` 下的脚本/JSON；原型补丁未合入。
- 关联：`docs/perf-r1-r6-summary-2027-01-02.md` §4/§5.4、`experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz`、`matrix-final.json`。

---

## 0. 一句话结论

S8 中 `storageCanStoreLot 9,546→397,767`、`storageRoom 15,365→403,586` **不是仓储容量不足或仓储数量增加**，而是 R5 共享空闲事实板在“开局首秒 500 人并发认领 + 千批次地面粮”的极端夹具下，被认领写路径的**整表代失效（`markDispatchDirty` 清空整个 tick 只读 memo Map）**反复打掉，导致每个空闲居民的 `pickupEligibleLots` 在首秒被重建约 885 次、每次全表扫描未认领批次并对每个候选调 `hasRoom→storageCanStoreLot→storageRoom`。R5 关闭（或回到 R1–R4 提交 `071e26d`）后这些计数回到 ~1.1k/8.5k/14.4k，且 **save digest、认领 529、交付 53、路径 1,123 等经济结果四版完全一致**，说明这是查询路径放大，不是行为变化。

但该结论**不能外推为“R5 整体错误”**：在 500 人稳态（产出后仓储逐渐饱和）中 R5 的共享板 30 秒只重建 658 次、memo 命中 147 万次，仍是净收益方向；S8 是“高并发认领 + 强制 haul + 千批粮食 + 极短 30s”的爆发夹具，失效粒度（全局 Map.clear）与共享板重建成本在该形态下不匹配。

`3d6f48b`（冬季燃料门控）已排除为主因：它是 `071e26d` 的祖先，S8 为春季开局、30s 远小于 90s 季节切换、`resources=none`、建筑补料供给为 0，门控不触发；`071e26d..d46d898` 之间 `src/` 唯一提交就是 R5（`d46d898 perf: share idle task availability facts`），而 `4e9e7e8` 相对 `d46d898` 仅文档提交，`git diff d46d898 4e9e7e8 -- src/` 为空。

---

## 1. 可复现命令

所有基准串行，重跑一律套 `flock /tmp/frosthold-perf-bench.lock -c "..."`（acceptance-matrix 自带子进程锁，不要再套外层）。

```bash
cd /home/user/frosthold/_worktrees/perf-p2
node build.mjs

FX=$PWD/experiments/fixtures/perf-p2-2027-01-02

# R5 开（= main 4e9e7e8；与 d46d898 的 src 完全相同）
flock /tmp/frosthold-perf-bench.lock -c \
 "node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=default \
  --out=$FX/s8-4e9e7e8-default.json"

# R5 关（p2.idleTaskFacts.setDisabled(true)）
flock /tmp/frosthold-perf-bench.lock -c \
 "node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=r5off \
  --out=$FX/s8-4e9e7e8-r5off.json"

# 500 人稳态（压力经营，30s）
flock /tmp/frosthold-perf-bench.lock -c \
 "node experiments/perf/p2-s8-dirty-audit.mjs --scenario=steady --mode=default \
  --seconds=30 --out=$FX/steady-500-default.json"

# 仓储事实源数量斜率微探针（不跑 600 tick）
flock /tmp/frosthold-perf-bench.lock -c \
 "node experiments/perf/p2-storage-scale-probe.mjs \
  --out=$FX/storage-scale.json"
```

旧提交隔离（脚本需同步到 detached 工作树；旧提交无 R5，只跑 default，R5 锚点缺失时自动跳过）：

```bash
cp experiments/perf/p2-s8-dirty-audit.mjs /home/user/frosthold/_worktrees/perf-p2-stage/experiments/perf/
(cd /home/user/frosthold/_worktrees/perf-p2-stage && node build.mjs)
flock /tmp/frosthold-perf-bench.lock -c \
 "cd /home/user/frosthold/_worktrees/perf-p2-stage && \
  node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=default \
  --out=$FX/s8-071e26d-default.json"

cp experiments/perf/p2-s8-dirty-audit.mjs /home/user/frosthold/_worktrees/perf-p2-final/experiments/perf/
(cd /home/user/frosthold/_worktrees/perf-p2-final && node build.mjs)
flock /tmp/frosthold-perf-bench.lock -c \
 "cd /home/user/frosthold/_worktrees/perf-p2-final && \
  node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=default \
  --out=$FX/s8-d46d898-default.json"
```

每个 JSON 顶层含 `command`、`gitHead`、`saveDigest`、`metrics`、`perTick`（600 行）、`metrics.perSecond`、`callsCumulative/queriesCumulative`、`dispatchCacheStats`、`audit`（dirty/clear/key 聚合/memo 计时）、`rebuild`（扫描组合、逐 key miss/self/inclusive 计时）、`dirty`（事件环形样本）、`lots/final`。stdout 摘要在 `logs/*.log`。

S8 口径（沿用 `experiments/perf/r6-scenario-runner.mjs` / `r6-fixture-lib.mjs`）：seed 77、64²、500 人、30s、dt=0.05（600 tick）、1000 个 `kind=food/foodKind=grain` 地面批次（amount 0.01）、fixture granary/barn 容量 20000、`resources=none`、`forceIdleHaulWorkers` 且每 tick `reassertUnassignedHaulWorkers`。

> 口径注意：本脚本的 `storageCanStoreLot/storageRoom/hasRoom` 由**自有函数入口计数器**（`globalThis.__p2Audit`）统计，包含 memo 命中之外的全部调用；r6 包装器的 `S.calls` 键在本 vm 插桩版本中未写入（见 §9），因此文档以自有计数 + R6 矩阵原始数互校。两口径固定相差约 1,000（夹具初始化阶段的逐批次仓储探测，本脚本在注入后清零），不影响 tick 内结论。

---

## 2. 四版隔离结果（S8，30s）

save digest 四版均为 `79c448593552711e`（本脚本未写 r6 的 `lot._r6Carried`，故与矩阵 `ec6d11f1fe7875b9` 不同；四版之间严格可比）。终态一致：groundLots 971（注入 947）、inTransit 476、stillGround 947、认领 529、交付 53、`villagerStates.toPickup=400/return=100`。

| 配置 | HEAD/提交 | 墙钟 totalMs（插桩） | 首 tick ms（插桩） | offerPickup | reserveLot | finishLot | hasRoom 调用 | storageCanStoreLot | storageRoom | eligible 调用/实际扫描 | memo miss/hit | dirty 调用/活跃 clear |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| R5 开（default） | `4e9e7e8` | 27,774 | 11,544 | 529 | 615 | 115 | **389,344** | **396,767** | **402,586** | **1,306 / 1,000** | 805,364 / 1,641,818 | 3,115 / **1,345** |
| R5 关（`setDisabled(true)`） | `4e9e7e8` | 17,827 | 5,561 | 1,191 | 615 | 115 | 1,123 | 8,546 | 14,365 | 0 / 0 | 27,922 / 476,483 | 3,115 / 1,345 |
| R1–R4 阶段提交（无 R5） | `071e26d` | 19,266 | 6,228 | 1,191 | 615 | 115 | 1,123 | 8,546 | 14,365 | 0 / 0 | 27,307 / 476,674 | 3,115 / 1,345 |
| R5 最终提交 | `d46d898` | 28,195 | 11,905 | 529 | 615 | 115 | 389,344 | 396,767 | 402,586 | 1,306 / 1,000 | 805,364 / 1,641,818 | 3,115 / 1,345 |

\* `071e26d` 首秒 `offerPickup` 为 1,076（整轮 1,191）；R5 关 `4e9e7e8` 与 `071e26d` 累计均为 1,191。R5 开为 529，方向一致。

与无插桩 R6 矩阵（`perf-main` 的 `experiments/fixtures/perf-r6-2027-01-02/`）对照：

| 指标 | R1–R4 `b84e7e2`（矩阵） | R1–R5+3d6f48b `d46d898`（matrix-final） |
|---|---:|---:|
| totalMs（干净墙钟，单次） | 16,154.3 | 17,000.6 |
| firstTickMs | 5,247.7 | 5,899.2 |
| 末秒 ms | 25.87 | 26.74 |
| storageCanStoreLot | 9,546 | **397,767** |
| storageRoom | 15,365 | **403,586** |
| storageGlobalRoomForLot | 10,604 | 398,825 |
| storageLocalRoom | 15,418 | 403,639 |
| hasRoom | 8,546 | 396,767 |
| offerPickup | 1,191 | 529 |
| reserveLot / finishLot | 615 / 115 | 615 / 115 |

> 插桩会显著放大绝对墙钟（每次 memo/hasRoom 进出都做 `performance.now` 与 Map 记账），**净性能结论以无插桩矩阵为准**：S8 总墙钟约 +0.85s、首 tick 约 +0.65s，末秒基本持平；本脚本的墙钟仅用于同机同插桩口径下的相对比较，且单次运行受机器负载影响（R5-off 17.8s 与旧 worktree 19.3s 的差即负载抖动），不应作为精确耗时。

### 逐秒分布（R5 开，自有计数；20 tick/秒）

成本高度集中在开局爆发，第 2–12 秒几乎为零，第 13 秒起是延迟批次到期后的第二小波（规模远小于首秒）：

| 秒 | ms | storageCan | storageRoom | hasRoom | eligible 调用/扫描 | memo miss | 活跃 clear | offerPickup | reserve |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 15,579 | 329,509 | 334,063 | 328,509 | 1,076 / 885 | 678,935 | 1,000 | 414 | 500 |
| 2–12 | ~160–530/秒 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 13 | 212 | 586 | 597 | 586 | 2 / 1 | 1,212 | 3 | 1 | 1 |
| 16 | 304 | 1,746 | 1,779 | 1,746 | 6 / 3 | 3,611 | 8 | 3 | 3 |
| 21 | 425 | 3,422 | 3,477 | 2,850 | 10 / 5 | 5,913 | 16 | 5 | 5 |
| 24 | 677 | 6,531 | 6,652 | 5,984 | 22 / 11 | 12,410 | 32 | 11 | 11 |
| 26 | 888 | 8,350 | 8,515 | 7,830 | 30 / 15 | 16,272 | 45 | 15 | 15 |
| 28 | 733 | 5,982 | 6,114 | 5,982 | 24 / 12 | 12,472 | 37 | 12 | 12 |
| 30 | 761 | 6,688 | 6,820 | 5,730 | 24 / 12 | 11,973 | 36 | 12 | 12 |

首 tick（t=0.05）单 tick 即 11,544ms（插桩）、storageCan 248,384、eligible 扫描 635、活跃 clear 750；第 2 tick 1,922ms、40,238 次。R5 关首秒 storageCan 仅 1,822、room 6,376、hasRoom 822、eligible 扫描 0。

---

## 3. 失效传播与重建成本（假设验证）

### 3.1 失效来源（`markDispatchDirty`）

S8 全程 `dirtyCalls=3,115`，但只有当 `_dispatchReadCache.size>0` 时才真正 `clear()`（`dirtyActiveCalls=1,345`）。`dispatchCacheStats` 与自有 `audit` 一致：

| source | dirty 调用 | 实际 clear | 说明 |
|---|---:|---:|---|
| `reserveLot`（42-harvest.js:232，进入认领即清） | 615 | **615** | 认领路由入口，先于 `sendVillager` |
| `reserveFoodStore`（42-harvest.js:207，成功落 store/预留后再清） | 529 | **529** | 每次成功粮食认领的第二次整表失效 |
| `leaveLot`（42-harvest.js:55，完成/离开） | 115 | 115 | |
| `offerBuildingInputLot`（12c:392，建筑补料推送） | 86 | 86 | |
| `offerBuildingInputLot.pushed`（12c:438） | 86 | 0（clear 时缓存已空） | 第二次推送脏标记 |
| `reserveLot.worker`（42:238/246） | 615 | 0 | 入口已清，多为 noop |
| `collectLot.carry`（42:64） | 215 | 0 | 缓存已空 |
| `food.consume`（13-food:128） | 600 | 0 | 同上 |
| `food.add`（13-food:108） | 53 | 0 | |
| `woodPolicy.spend`（16:15） | 86 | 0 | |
| `finishLot`（42:71） | 115 | 0 | 与 leaveLot 成对，后者已清 |

即：**首秒每个成功认领序列产生 2 次真实整表 clear**（`reserveLot` 入口 + `reserveFoodStore`），529 次成功认领 ≈ 1,058 次；加上 86 次建筑补料、115 次离开，构成 1,345 次活跃失效。`reserveLot` 有 615 次（含 86 次最终因寻路失败未到 `reserveFoodStore` 的尝试）。

### 3.2 每次 clear 实际清掉的 key

`clearedKeysBySource` 聚合（归一化仅把数字替换为 `#`；源码真实 key 名见下）：

- **`reserveLot`（615 次 clear，跨 2,139 个不同 key 实例）**：典型为
  `inputEntries:blacksmith|`、`inputEntries:woodcutter|`、`inputEntries:gather|`、`inputEntries:lumber|`、`inputEntries:mine|`、`inputEntries:mill|` 等全部建筑类型输入表，以及 `fuelCoverTarget`、`fuelReserveGate`、`heatingFuelSupply`、`supplyCandidates:<id>:<urgent>`、`productionCandidates:<id>` 等。
- **`reserveFoodStore`（529 次 clear，每次仅 4 个 key 仍在表内）**：`reservedFoodAggregate:v1`、`buildingInputTotal:flour`、`millGrainTotal:v1`、`storageFacts:v1`。原因是 `reserveLot` 入口已整表清空，同步路由过程中只重新填充了这一批与粮食预留/仓储相关的 memo，落库后第二次 clear 只删掉这些。
- **`leaveLot`（115 次，6 个 key）**：各建筑 `inputEntries:*`、`reservedFoodAggregate:v1`、`buildingInputTotal:flour`、`millGrainTotal:v1`、`storageFacts:v1`。
- **`offerBuildingInputLot`（86 次，38 个 key）**：`activeBakeryExists`、`buildingInputTotal:flour`、`pendingFlourAmount`、`flourPipeline`、`millGrainPipeline`、`flourCommitte*`、`readyGrainFood`、`bakeryPendingBread` 等面粉/烘焙链路事实。

全局 memo miss 归一化 Top（R5 开）：`storageCanStoreLot:#` 389,344、`hasRoom:#` 389,344、`buildingInputTotal:flour` 1,197、`reservedFoodAggregate:v1` 1,197、`millGrainTotal:v1` 1,197、`storageFacts:v1` 1,197、`supplyCandidates:#:#` 1,086、`pickupEligible:#:#:#` 1,000、`inputEntries:woodcutter|` 731、`inputEntries:blacksmith|` 709。

> 注意：`storageFacts:v1` 等全局聚合的 miss 数 1,197 与 active clear 1,345 不是一一对应（部分 clear 发生在这些 key 尚未重建时；且 `storageFacts` 在同一 tick 内被多个查询共享）。

### 3.3 重建对象、扫描长度与耗时

R5 共享板路径（`idleTaskPublicEmpty` 的 `food`/`urgent` 分支，45-villager-ai.js:855-864；以及 `offerPickupScan` 的共享板分支）在每个空闲居民的 `chooseIdleTask` 中调用 `pickupEligibleLots(board.lots, urgent, foodOnly)`。`pickupEligibleLots`（42-harvest.js:278）按 `pickupEligible:<arrayId>:<urgent>:<foodOnly>` memo，内部 `pickupEligibleLotsScan`（42:267）先取 `pickupQueue`，再逐 lot：

```js
if (foodOnly && !l.foodKind) continue;
if (l.worker) continue;                       // 已认领：在 hasRoom 之前跳过
if (urgent && gameTime-l.since < delay) continue;
if (!hasRoom(l)) continue;
```

S8 实测（`rebuild.eligibleByCombo`）：

| 组合 | 重建扫描次数 | 输入批次迭代 | 其中已认领 worker 跳过 | 通过（hasRoom 为真） | 耗时（插桩 inclusive） |
|---|---:|---:|---:|---:|---:|
| urgent（`u`） | 586 | 628,025 | 181,681 | 60,835 | 1,674ms |
| 普通 foodOnly（`''`） | 414 | 449,604 | 121,095 | 328,509 | 7,608ms |
| 合计 | **1,000** | **1,077,629** | 302,776 | **389,344** | **9,281ms** |

- 物资类型几乎全是 `grain`（urgent 583,847 + 普通 414,000 次输入），另有少量 `wood`（约 8 万次输入）。
- `hasRoom` 结果 **389,344 次全部为 true、false=0**。这与“容量不足”相反：fixture 容量 20000、每批 0.01，中央 depot 270 在首秒预留累计仅约 5.3，首个仓储候选（`null` 中央仓）即满足，`.some` 早停；成本来自**逐 lot 的 memo 失效后重算与 `granariesScan()` 过滤**，不是容量拒绝。
- 插桩计时（含嵌套、`performance.now` 开销，**只作相对结构证据，非净耗时**）：全部 memo 重建 `totalSelfMs=12,388`、`totalInclusiveMs=23,803`；Top self：`hasRoom` 3,441ms、`storageCanStoreLot` 3,155ms、`pickupEligible` 2,599ms、`supplyCandidates` 1,504ms、`productionCandidates` 617ms。
- 无插桩矩阵的干净墙钟差仅约 +0.85s（总）/ +0.65s（首 tick），说明插桩把“80 万次 memo 进出 + 每 tick 记账”的常数放大了；真实生产占比需要无插桩采样（见 §9）。

### 3.4 假设确认/否定（带边界）

**确认（在 S8 首秒爆发形态下）：**

1. 认领写路径（`reserveLot` 入口 + 成功后 `reserveFoodStore`）在 tick 只读缓存存活时执行整表 `clear()`；缓存代际被频繁打掉。
2. R5 的空闲判定/haul 共享板在缓存失效后，对下一个空闲居民重新执行 `pickupEligibleLots`，且该 memo 键不含“已认领集合”的增量信息，只能全表扫描；首秒约 885 次扫描、约 108 万次批次迭代、38.9 万次 `hasRoom`。
3. `storageCanStoreLot` 的放大是该扫描链的下游：每次 `hasRoom` 对粮食批次调用 `storageCanStoreLot`，其 memo 键是 `storageCanStoreLot:<lotId>`，随整表 clear 全部失效；`storageCanStoreLotScan`（42:176）还直接调用未 memo 的 `granariesScan()`（对全部 ~280 个建筑过滤），并对候选仓储 `.some` 调 `storageRoom`。S8 因中央仓早停，`storageRoom≈storageCan`（402,586 vs 396,767），多出的约 5.8k 来自 `stockpileApproach`/`food.add` 等直接仓储查询（未做调用方栈逐一归因）。

**否定/需要收窄的部分：**

1. **不是“每次认领都全表扫描”**：实际是首秒约 529 次成功认领、86 次建筑补料，在约 1–2 个 tick 内产生约 1,000 次 eligible 重建；第 2–12 秒因 `pickupRetry`/urgent delay 与无未认领可运批次，扫描为 0；第 13 秒后延迟批次到期只有第二小波（每秒 1–30 次扫描）。
2. **不是“仓储容量/仓储数量问题”**：S8 容量充裕、`hasRoom` 全 true、`reserveFail=0`、`initialRoomTrue=1000`；仓储源数量固定为 9（5 granary+4 barn）+中央 null。
3. **不能外推 R5 整体有害**：500 人稳态（`steady-500-default.json`，30s）active clear 仅 181、eligible 扫描 658、`hasRoom` 14,084、memo 命中 1,477,254；R5 报告的稳态收益（`hasRoom 195,982→9,562` 量级）在本脚本口径下方向一致。S8 是“千批同刻 + 强制 haul + 认领突发”的特殊压力，R5 共享板把“每居民独立冷却/早退”的低成本路径换成“共享事实 + 全局失效”，在失效频率高于板复用频率时反向放大。
4. `3d6f48b` 不是主因（见 §2）；冬季门控在本夹具不触发。

---

## 4. 500 人稳态的 P3 旁证

`steady-500-default.json`（压力经营，30s，终态 501 人、food≈1e6、flour≈1e6、groundLots 79）：

- dirty 938、**活跃 clear 181**（来源：`dropGoods` 81、`reserveLot` 45、`releaseVillager` 21、`collectLot.carry` 14、`finishLot` 9、`offerBuildingInputLot` 6、`offerBuildingInputLot.pushed` 4、`toolWear` 1）。
- eligible 调用 23,101 次但**实际扫描仅 658 次**（其余命中 `pickupEligible` memo）；`hasRoom` 14,084、`storageCanStoreLot` 9,803、`storageRoom` **98,030**、memo miss 45,454 / hit 1,477,254。
- 后半段仓储饱和后，逐秒 `storageRoom` 从 ~300 升到约 10,000，而 `storageCanStoreLot` 约为其 1/10（如第 30 秒 9,970 vs 997）。这与 §5 的最坏情形一致：中央仓无余量时 `storageCanStoreLotScan` 的 `.some` 会扫过全部 9 个仓储源，每个 lot 约产生 N 次 `storageRoom`。

稳态说明：R5 板在低认领并发下 memo 命中率极高；真正需要治理的是**失效粒度**与**仓储饱和时的逐仓枚举**，而不是 R5 共享板本身。

---

## 5. 仓储数量（含未来工业堆场）放大点与 N 斜率探针

### 5.1 代码级复杂度（当前 N=9 仓 + 中央 null，B≈280 建筑，L≈1000 批次）

| 查询/重建 | 复杂度（单 tick 缓存命中时） | 无 tick 缓存/只读作用域时 | 随 N 仓储源放大? |
|---|---|---|---|
| `storageFacts()` / `buildStorageFacts`（35-hud.js:81） | 每次 dirty 代重建一次：`O(N)` 仓 + `reservedFoodAggregate()` 的 `O(L)` 批次；仓内 `storedFoodScan(b)` 对具体仓是 O(1) | 无 `_dispatchReadCache` 时每次调用都全量构建 | 线性 N，但 S8 固定 L=1000 的预留聚合常是更大项；N≤20 时探针未分离出干净斜率（见 5.2） |
| `granaries()`（35-hud.js:47） | 读 `storageFacts().granaries`，O(1) | `granariesScan()` 对全部 buildings `filter`，**O(B)** | 不随 N（随 B），但每个 `storageCan` miss 都经 `granariesScan` 的路径会重复 O(B) |
| `storageCanStoreLotScan`（42:176） | `[null,...granariesScan()].some(...)`；**每次 lot miss 先做 O(B) 过滤**，再对候选仓调 `storageRoom`；中央有余量时首个 null 早停（≈1 次 room）；中央/目标仓满或物资不匹配时最坏扫 `N+1` 个 | 同左，且 `storageRoom` 内的 global/local scan 可能再扫 L/B | **是，最坏 O(B+N)**；早停时不随 N |
| `storageRoom(store,except,globalRoomForQuery)`（35-hud.js:185） | 具体仓：`storageLocalRoom` 走 `facts.byStore` Map O(1)，`storageGlobalRoomForLot` 走 facts O(1)；不自带 memo | 无缓存时 `storageLocalRoomScan`（具体仓 O(1)）+ `storageGlobalRoomForLotScan`，后者经 `storageGlobalUsedScan`/`reservedFoodScan` 可能 O(L)，`foodCapScan` 再 O(B+N) | 有缓存时单次 O(1)，但调用次数随 `.some` 枚举的仓数 N 放大；无缓存时常数项还含 L/B |
| `food.add` / `flour.add`（13-food-types.js:108/187） | `for dest of [null,...granaries()]` 逐仓 `storageRoom`+`storageGlobalLeft`；facts 命中时 O(N) 次 Map 读 | 无缓存时每仓 `storageRoom` 重算 global/used，O(N·L) 级（见探针） | **是，O(N)**；S8 仅 53 次 add 不显著，稳态/批量入库时放大 |
| `pickupEligibleLotsScan`（42:267） | O(L) 遍历；每个未认领且过 delay 的候选调 `hasRoom`→`storageCan`（最坏 O(B+N)）；worker/delay 提前 continue 可减少 room 调用 | 同左且无 per-lot memo | 扫描长度随 L，**N 只通过每个候选的仓储枚举常数与 facts 重建频率间接放大**；真正的乘法是 L·(B+N) |
| `reservedFoodAggregate`（42:150） | O(L)，随 `storageFacts` 一起失效 | 每次 `reservedFoodScan` 可能 O(L) | 不随 N（随 L），但按 store 分桶 Map 随 N |

关键机理：`storageCanStoreLotScan` 用的是**未 memo 的 `granariesScan()`**，而 `storageRoom` 的 global 余量在 `storageLotEligibility` 内用 `roomForQuery` 闭包只算一次（42:172），所以“每 lot 多仓”的主要成本是候选枚举与逐仓 local 判定，而不是每仓重算全局；但 `food.add` 的多仓循环没有这个共享 global 闭包（13-food:113），在无 tick 缓存作用域下会重复全局扫描。

### 5.2 N=0/1/5/10/20 新增仓储源微探针

脚本：`experiments/perf/p2-storage-scale-probe.mjs`；原始结果：`storage-scale.json`。方法：S8 夹具启动后 clone 真实 granary（容量 20000），不跑 600 tick；在无 tick dispatch 缓存作用域下，分别对“全满（全局+各仓无余量，强制 `.some` 扫完）”和“全空（中央 270 余量，null 早停）”测量 200 次 `storageFacts`、2000 次 `granariesScan`、5000 次 `storageCanStoreLot`、500 次 `food.add(0.01)`。

| 新增 N | 总仓数 | 模式 | facts µs/次 | granariesScan µs/次 | storageCan µs/lot | food.add µs/次 |
|---:|---:|---|---:|---:|---:|---:|
| 0 | 9 | 全满 | 131.5 | 2.53 | 77.9 | 1,068.5 |
| 0 | 9 | 全空（早停） | 122.4 | 0.80 | 56.1 | 107.5 |
| 1 | 10 | 全满 | 136.2 | 3.71 | 88.1 | 1,312.9 |
| 1 | 10 | 全空 | 134.6 | 2.56 | 68.4 | 126.3 |
| 5 | 14 | 全满 | 128.7 | 2.35 | 95.8 | 1,818.5 |
| 5 | 14 | 全空 | 129.0 | 2.35 | 70.3 | 169.7 |
| 10 | 19 | 全满 | 244.5* | 2.46 | 107.8 | 2,511.4 |
| 10 | 19 | 全空 | 132.7 | 2.54 | 73.1 | 133.0 |
| 20 | 29 | 全满 | 137.3 | 2.79 | 129.5 | 3,993.8 |
| 20 | 29 | 全空 | 140.3 | 2.79 | 77.8 | 142.8 |

\* 10 仓这一行 facts 244µs 为单次抖动（其余 N 均 122–140µs）；固定 L=1000 的预留聚合主导，N≤20 的线性斜率被淹没，**不能据此声称 facts 已线性增长**。

可确认的斜率：

- **全满（无早停）时 `storageCan` 随 N 近似线性上升**：9→29 仓，77.9→129.5µs/lot（约 +1.7µs/仓，无缓存口径）；全空早停时 56→78µs 基本不随 N（差异为噪声/B 过滤）。
- **`food.add` 无缓存循环在该微探针里随 N 近似线性且绝对量级大**（1.07→3.99ms/次），原因是无 tick 缓存时每个 `storageRoom` 都重算 `storageGlobalUsedScan`（含 `reservedFoodScan` 等），即 O(N·L)。**注意：这是“缓存关闭/无 tick 作用域”的最差口径**；正常 `finishLot→food.add` 发生在 tick 内，`storageFacts` 已 memo，每仓是 Map O(1)，真实斜率应是小幅线性而不是毫秒级。P6 必须在 tick 内、且 `storageFacts` 命中/失效两种状态下复测。
- `granariesScan`（O(B)）在 B≈280 下约 2.5µs，N 增加不改变其量级，但它在每个 `storageCan` miss 上被重复调用，是固定的 O(B) 开销。

### 5.3 给 P6 W0–W5 夹具的验证清单

建议 W0–W5 至少覆盖：N=0/1/5/10/20 个**真实可入库仓储**（不是仅改容量常量），并分别制造：(a) 中央仓有余量（早停）、(b) 中央满、目标物资仓满（强制扫全部 N）、(c) 粮食/面粉/木材/工具多物资混存（验证物资分版本收益）、(d) 高并发认领突发（复刻 S8）与稳态低认领。每次记录：`storageFacts` 重建次数与耗时、`granariesScan` 调用、`storageCanStoreLot`/`storageRoom` 调用与每 lot 枚举仓数、`pickupEligible` 扫描次数/输入 lot 数、`reservedFoodAggregate`/`storageGlobalUsed` 重建、active clear 与按来源 clear、totalMs/firstTick/末秒、saveDigest。W0 为当前 9 仓基线；W5（20 个新源）应能直接检验 §5.1 的 O(N) 与 O(B+N) 模型，而不是只看总容量。

---

## 6. 防放大方案评估（本轮只评估，不合入 `src/`）

在根因确认后，存在不引入新仓储快捷路径的候选方向；均需独立实验 + 旧实现对拍 + 负控，且涉及核心契约，按既定偏好**本轮不授权合入**。

### 6.1 按 lot / 受影响仓储的局部失效（替代整表 `clear()`）

- 现状：`markDispatchDirty` 一旦缓存非空就清空整个 `_dispatchReadCache`（12c:132-135），认领一次打掉所有建筑输入、燃料、供给、生产、仓储、批次板 memo。
- 设想：认领/交付/丢弃时，只失效该 lot 的 `hasRoom:<id>`、`storageCanStoreLot:<id>`、`pickupQueue`/`pickupEligible` 板（若板成员变化）以及该 store 的 `storageFacts`/`reservedFoodAggregate` 分片；未受影响建筑的 `inputEntries`、`fuelCoverTarget` 等保留。
- 正确性难点（必须先有依赖图与对拍）：
  1. `reserveLot` 入口尚未确定目标 store，但会改变 `l.worker`、`pickupEligible` 成员与 `pickupQueue`；`reserveFoodStore` 才确定 `l.store/l.reserved`，影响 `storageFacts`、`reservedFoodAggregate`、`storageGlobalUsed`、`buildingInputTotal:flour`、`millGrainTotal`、`foodLotBacklog` 等全局聚合。
  2. 多仓/磨坊/建筑输入/拆除/在途预留共享同一全局占用，按 store 分片时必须保证跨 store 的 `globalUsed` 与 `reserved` 一致；`storageExceptOwnReserved` 的“自身预留加回”语义不能被局部失效破坏。
  3. `pickupEligible` 是按 `arrayId + urgent + foodOnly` 的整块 memo，且 `urgent` delay、`foodOnly`、`tried`（每居民局部）耦合；只删单 lot key 后，板内其他 lot 的 delay 到期/过 delay 仍需按代或时间戳正确过期。
  4. 必须覆盖：认领失败（`sendVillager` 失败）回滚、`leaveLot`/`finishLot`/`dropGoods`/`collectLot.carry`/`food.add`/`flour.add`/`trade`/拆除/读档恢复等所有写路径，任一漏失效即旧仓储事实。
- 预期收益：S8 爆发期把“每次认领清全表 + 下一居民全量扫”降为 O(受影响 lot/store)；但全局聚合（reserved/storageFacts）在每次成功认领仍要更新，若只做 per-lot 而不做聚合分片，收益主要在建筑/燃料等无关 key，仓储链仍有 O(L) 聚合成本。
- 验证方式：在实验分支用“旧整表 clear 实现 vs 新局部失效”对拍，跨多种子/规模/经营阶段比较完整存档序列化、认领/交付/库存/路径计数与 saveDigest；加入“故意漏失效”的变异负控，确认测试能抓到旧值。

### 6.2 按物资 / 仓储 / 拓扑分版本

- 物资维度：`pickupEligible` 当前只分 `urgent/foodOnly`，粮食与面粉/木材/工具在同一批次队列与 `storageCan` 链上；可把 key 细化为物资类（`grain/flour/wood/...`）或在板内按类分桶，使建筑补料/磨坊/木材写操作只失效对应物资的板与仓储聚合。注意：食物与面粉共享容量与全局占用（`storageGlobalUsed` 同时计 `food`、`flour`、`buildingInputTotal:flour`、`millGrainTotal`），**不能物理拆成互不相关的容量账**，只能做查询版本/分片，容量扣减顺序与 `food.add` 多仓分配必须保持不变。
- 仓储维度：`storageFacts` 已按 store 建 `byStore` Map，但全局 `capacityTotal/globalUsed/depotBase` 是单版本；可演进为“每 store 版本 + 全局占用版本”，认领/交付只推进相关 store 与全局版本。工业堆场/新仓储类型可复用该事实源，而不是复制算法（见 §7）。
- 拓扑维度：`invalidateWalkConnectivity`（40:93）已经是独立 epoch（清 walk 缓存 + `resetWorkStationIndex`），**不**清 dispatch 资源 memo；这是正确的解耦方向。拓扑写（放置/旋转/修路/移石/拆除/完工）只应让寻路与工位索引失效，不应顺带清空仓储/批次板，除非该写操作同时改变建筑输入或库存（拆除走 `markDispatchDirty`，完工走 `buildingComplete` 双重失效）。
- 预期收益：降低无关物资/建筑类型的连带重建；S8 中粮食认领仍会使 `storageFacts`/`reservedFood` 等粮食相关聚合失效，分版本对“全建筑类型 inputEntries/fuel”的清除收益大于对粮食主链的收益。

### 6.3 认领后板增量维护（替代重建）

- 现状：R5 共享板在每次全局 clear 后被下一居民整体重建；`pickupEligibleLotsScan` 对 `l.worker` 跳过，但已认领 lot 仍需先进入 `pickupQueue` 并执行过滤。
- 设想：认领成功时从共享板增量移除该 lot（或维护 `claimedSet` 与板版本），交付/丢弃/释放时按规则重新加入；延迟到期用时间戳惰性提升，而不是整板重建。
- 正确性难点：板在 tick 内被多个居民共享，`tried` 是每居民局部集合不能进共享状态；认领失败、居民中断、`leaveLot`、紧急优先级变化、批次 delay 到期、`foodLotBacklog` 阈值变化都要与增量集合一致；需要与 §6.1 的失效依赖一起设计，并保证多居民同 tick 认领的竞态结果与当前全量扫描一致。
- 收益：S8 首秒 1,000 次扫描/108 万迭代可降到“每次认领 O(1) 板移除 + 必要的时间惰性检查”；稳态本就只有 658 次扫描，增量方案收益小，且增加状态一致性风险，优先级低于失效粒度治理。

### 6.4 低风险但需实验确认的折中（不改变经济规则）

- 批量失效合并（coalesce）：一个 tick 内多次认领只在 tick 末尾统一推进一次代际/重建，而不是每次 `reserveFoodStore` 都清；但当前 memo 是 tick 内同步读，合并必须保证同 tick 后续居民读到最新预留（`reserveFoodStore` 已显式清缓存就是为了这一点），需严格证明延迟失效不会让同 tick 路由超卖。
- R5 自适应：仅在“单 tick 认领/失效密度高且板复用率低”的爆发形态回退到旧的每居民冷却路径（S8 已显示旧路径在该形态更便宜），稳态仍用共享板。这是策略分支，需对照多场景确认不改变认领结果（digest 已证明开关本身不改结果，但自适应阈值会改变调度时序，属于核心调度契约，需独立实验与确认）。

**本轮建议（仅诊断结论）**：优先做“失效依赖图 + 按 lot/store 局部失效或版本分片”的对拍原型（§6.1/6.2），用 S8 爆发与 500 稳态双夹具衡量 miss/clear/墙钟；板增量（§6.3）作为第二步。任何方案都不得改生产配方、岗位优先级、经济平衡或正式世界生成规则，且合入前需保留旧实现 oracle、缓存开关对拍与负控。

---

## 7. 工业堆场（warehouse/新仓储类型）接入条件

用户明确：工业堆场可独立开发，但**仓储核心查询/缓存失效的修改必须与 P2/P3 协调后合入**；在 P2 失效粒度方案验证前，不把堆场接入新的仓储快捷路径。

### 7.1 允许做的扩展（只扩事实源与契约）

新增仓储类型（如 `warehouse`/工业堆场）时，只能：

1. 扩展物资契约：`storageCapacity`（35-hud.js:37）的类型分支、`granariesScan`（35-hud.js:46）的类型白名单、`buildStorageFacts`（35-hud.js:81）的 `byStore`/容量/库存/预留读取，以及 `storageLocalRoom`、`storageGlobalRoomForLot`、`food.add`/`flour.add` 的多仓枚举、`reserveFoodStore` 的 `l.store` 语义、`stockpileApproach` 的候选仓储来源、HUD/存档序列化。
2. 以**新增数据源**方式进入现有 `storageFacts()`/`granaries()`/仓储候选表（建议带物资类型、容量、预留、在途、所属建筑/拓扑版本等字段），并复用同一套 `markDispatchDirty` 失效钩子与 `storageFacts:v1`/`reservedFoodAggregate:v1` 等 key 的版本升级。
3. 若堆场只服务特定物资（如木材/矿石/半成品），通过物资维度的事实分片/候选过滤接入，而不是另建一套容量账。

### 7.2 禁止做的事

- **不得复制** `storageCanStoreLot`/`hasRoom`/`storageRoom`/`reserveLot`/`finishLot`/`stockpileApproach`/`pickupEligibleLots` 等物流算法，不得形成独立于统一仓储事实与预留/在途模型的子系统或并行缓存。
- 不得在 P2 局部失效/版本方案落地前，为堆场引入独立的“快捷入库/快捷预留”绕过 `markDispatchDirty`、`reserveFoodStore` 或统一容量扣减。
- 不得让堆场的写入（入库、出库、预留、交付、丢弃、拆除、升级、物资转换）走无失效的直写；所有容量、预留、在途、建筑输入、批次状态变化都必须经过现有统一失效点（S8 已证明“认领入口 + 落库预留”两次 clear 是正确性关键，新增类型必须保持等价的失效覆盖）。
- 不得改变跨物资共享容量与全局占用的扣减顺序；堆场若有独立容量，应作为 `storageFacts` 的一个 store 维度，而不是让全局 `foodCap/storageGlobalUsed` 与堆场账不一致。

### 7.3 接入前必须满足的验证（含 S8 风险回归）

- 用 §5.3 的 W0–W5 夹具证明 N 个堆场下 `storageFacts`、`storageCan` 多仓枚举、`food.add` 多仓循环、`pickupEligible` 重建的斜率符合模型；饱和与早停两种状态都要测。
- 跑 S8（千批粮食 + 高并发认领）与 500 稳态，确认新增类型不增加错误的整表 clear 频率、不改变认领/交付/digest；新增堆场的认领、预留、交付、拆除、读档恢复、HUD 容量显示有专门负控。
- 若 P2 选择局部失效/分版本，堆场必须在同一依赖图内注册其 store/物资/拓扑版本，避免“新类型漏失效”。
- 协调边界：堆场业务开发可以先在独立分支扩展数据模型与 UI，但**仓储核心查询与失效钩子的合入需等 P2/P3 方案经对拍确认**；未确认前仅允许实验 patch（放 `experiments/`，标注未合入）。

---

## 8. P3：失效钩子与 tick cache 生命周期审计

### 8.1 tick 只读缓存生命周期（`src/12c-building-buffers.js`）

- `withTickDispatchCache(fn)`（12c:118-124）：进入时 `_dispatchReadCache=new Map()`、`_dispatchForestWorkCache=new Map()`，`finally` 置 null。`stepVillagers`（45-villager-ai.js:959-962）在每个模拟 tick 外层包裹；因此缓存**不跨 tick**，玩家操作/读档等 tick 外写入发生时 map 通常为 null，`markDispatchDirty` 只累计 `dirtyCalls` 而不 clear。
- `withDispatchReadCache(fn)`（12c:51-60）：独立只读作用域；若外层 tick 缓存已存在则复用（嵌套安全），否则自建 Map 并在结束时置 null。用于 `offerBuildingInputSupplyImpl`（12c:490）与 `productionQueueImpl`（45:391）。
- `markDispatchDirty(source)`（12c:128-136）：无条件 `dirtyCalls++`；**仅当 `_dispatchReadCache` 非空时 `clear()` 并记 `dirtyActiveCalls`/`clearsBySource`**。这是“写即整表代失效”的核心，粒度为全局而非 key。
- `memoDispatchRead(key,fn)`（12c:168-180）：缓存关闭或无 map 时直接执行；否则按 key 记 hit/miss 并回填。
- 统计出口：`p2.dispatchCache.stats()/resetStats()/setDisabled()`（12c:139-141）。R6 脚本的 `cacheStats` 默认为空的原因是 `resetStats` 只在显式调用时清零、且 `idle-retry-probe` 等场景可能未读取；本脚本通过自有 `__p2Audit` 与每 tick 快照取得完整计数。

### 8.2 `markDispatchDirty` 全部调用点（当前 `perf-p2` 工作树）

| 文件:行 | source / 触发 | 影响（实际 clear 条件） |
|---|---|---|
| 10-defs-buildings.js:69 | `finishBuildingUpgrade` | 建筑升级完成 |
| 12-p2-tools.js:42 | `mineRockCache`（同时自有 `_mineRockCache.clear()`） | 采石缓存；12:206 `toolWear` 工具损耗 |
| 12c-building-buffers.js:366 | `buildingConsumeInput` | 建筑消耗输入 |
| 12c-building-buffers.js:392 | `offerBuildingInputLot` | 建筑补料推送（S8 86 次活跃 clear） |
| 12c-building-buffers.js:438 | `offerBuildingInputLot.pushed` | 推送后二次失效（S8 多为 noop） |
| 13-p2-food-types.js:108/128/143/187/202/245 | `food.add`/`food.consume`/`food.consumeKind`/`flour.add`/`flour.consume`/`foodKindMigration` | 食物/面粉库存与品类迁移 |
| 16-resource-policy.js:15/31/38 | `woodPolicy.spend/reserve/deliver` | 木材政策 |
| 23-trade.js:205 | `trade`（先 dirty 再改交易资源） | 贸易 |
| 30-bootstrap-input.js:317/326 | `demolishBuilding.groundLots` / `.removed` | 拆除清地面批次与建筑 |
| 42-harvest.js:55/64/71/193/207/218/232/238/246/325 | `leaveLot`/`collectLot.carry`/`finishLot`/`hasRoom.clearMill`/`reserveFoodStore`/`foodDeliveryApproach.clearMill`/`reserveLot`/`reserveLot.worker`(×2)/`dropGoods` | 批次认领、预留、交付、丢弃、磨坊状态 |
| 45-villager-ai.js:687 | `releaseVillager`（先 resetWorkStationIndex，再 dirty，再 roleCounts） | 释放居民（稳态 21 次 clear） |
| 45-villager-ai.js:1086 | `buildingComplete`（同时 walk 失效 + roleCounts） | 建筑完工 |
| 49-economy.js:157/163/189 | `offerMillSupply.cancel/pushed`、`millGrind`（磨坊磨粮扣 grain） | 磨坊供给与加工 |
| 60-persistence-loop.js:281/354/414 | `loadGroundLots.replace/bindings/afterLoad` | 读档批次重建 |
| 61-game-api.js:623 | `gameApi.setActive` | 建筑激活切换 |
| 62-game-snapshot.js:154/193 | `snapshotRuntimeLots.fields/worker` | 快照恢复批次字段/认领关系 |

直写核查：食物/面粉/木材/贸易均在变更前或同函数内 dirty；`finishLot`（42:71）在修改 `l.dest.inputs`、`l.millGrain` 等之前先 dirty；拆除在过滤建筑前后两次 dirty；`49-economy.js` 的 `resources` 赋值多为读取/UI 或经 `food.add`/`woodPolicy`/`millGrind`。未发现明显绕过统一钩子的食物库存直写（非食物 key 的 `resources[k]=` 如工具/石头等另有 `toolWear`/UI 路径，未逐一审计）。

### 8.3 其他独立失效钩子

- **拓扑/可达性**：`invalidateWalkConnectivity(reason)` 定义于 `40-pathfinding.js:93`，递增 walk epoch、清 walk 缓存并 `resetWorkStationIndex`；**不清理 `_dispatchReadCache`**。调用点：`00-scene.js:127`（移石）、`10-defs-buildings.js:335`（放置）、`30-bootstrap-input.js:10/251/326`（seed/旋转/拆除）、`31-placement.js:218/254`（道路完成/移除）、`45-villager-ai.js:1086`（完工，另有 `markDispatchDirty`）、`60-persistence-loop.js:304/383/414/456`（读档/回滚）。
- **森林工作缓存**：`invalidateDispatchForestWork()`（12c:66）只置空 `_dispatchForestWorkCache`；调用点 `00-scene.js:289`（砍树移除）、`45-villager-ai.js:35`（树桩/树苗变化）。
- **岗位计数**：`invalidateDispatchRoleCounts()`（12c:125-127）只 `delete('productionRoleCounts')`；调用点 `11-p2-hooks.js:92`（finishReturn）、`40-pathfinding.js:813`、`45-villager-ai.js:687/999/1002/1012/1086/1097`。
- **工位索引**：`resetWorkStationIndex`（40:97 定义；40:321/325/814、45:582/687）与 `_spotsVersion`（20:198；31:219/237/255、60:383）。
- **矿脉**：`invalidateMineRockCache`（12-p2-tools.js:42）在清自有缓存后调 `markDispatchDirty('mineRockCache')`。

### 8.4 可疑/需人工确认（非已确认缺陷）

1. **拓扑写不连带资源 memo 的边界**：放置/旋转/修路/移石只清 walk，不清 dispatch。当前安全的前提是这些操作都发生在 tick 外（玩家操作/初始化/读档），而 tick map 每步结束即 null。**若未来在模拟 tick 内新增拓扑写入且该拓扑影响建筑输入候选、仓储可达性或 `stockpileApproach`，必须额外 `markDispatchDirty`**（拆除与完工已显式双失效，可作为范式）。建议在拓扑写入口加“是否处于 tick 内”的开发期断言或审计日志。
2. **仅清 roleCounts 的岗位/状态路径**：`45-villager-ai.js:999/1002/1012/1097`、`11-p2-hooks.js:92`、`40:813` 在释放/中断/交付完成时只 `invalidateDispatchRoleCounts`，不做整表 dirty。`releaseVillager`（687）则是完整 dirty。若 `productionCandidates`/`supplyCandidates`/`inputEntries` 的 memo 读取了居民的 `job/worker/deliveryWorkers/state` 占用（而不仅是建筑自身字段），这些路径可能让候选表读到旧占用。需人工核对这些 memo 的依赖字段，并用“居民在途/岗位变化 + 建筑输入候选”的对拍负控确认；本轮没有证据证明存在陈旧值，不把它定性为 bug。
3. **冗余 dirty 调用**：`reserveLot.worker`、`collectLot.carry`、`food.consume`、`finishLot`、`offerBuildingInputLot.pushed` 等在缓存已空时仍计入 `dirtyCalls`（S8 合计约 1,800+ noop）。不影响正确性，但会让“失效来源频率”统计被高估；建议未来区分“尝试失效”与“实际 clear”（本脚本已分别记录），或在调用点避免重复标记。
4. **`storageRoom` 无 memo**：它依赖的 `storageFacts` 有 memo，但 `storageRoom` 本身每次调用都执行 `Math.min` 与两次 facts 读取；在仓储饱和的稳态逐 lot 枚举中（§4）这是 N 倍调用的一部分。是否给 `storageRoom` 加按 `(store,except,globalVersion)` 的 memo，需要与 `except.reserved` 自身加回语义一起评估，不能简单按 store 缓存（except 不同会返回不同预留）。
5. **tick 外 HUD/面板刷新**：`refreshHUD`/`refreshInspect` 调 `storageRoom`（35-hud.js:222）等；无 tick 缓存时走 Scan 兜底（可能 O(L)/O(B)）。无头基准不渲染 HUD，真实玩家面板打开时的频率与成本未在本轮量化，建议 P3 补一次带 HUD/面板的浏览器性能采样。

---

## 9. 未解决风险与测量局限

1. **净墙钟/占比**：本脚本插桩使绝对耗时膨胀（S8 27.8s vs 无插桩矩阵 17.0s），`rebuild.self/inclusive` 含嵌套计时器开销，只能证明调用结构与相对量级，不能直接当作生产 CPU 占比。需要无插桩、每配置 ≥3 次中位数的矩阵复跑（建议复用 acceptance-matrix，flock 串行），并可用 `--prof`/CPU profile 采样确认 `storageCanStoreLotScan` 的 `granariesScan` 过滤占比。
2. **r6 包装计数接线**：本环境中 `sim.hasRoom.__r6Wrapped===true`、`storageCanStoreLot` 同样被包装，但 `S.calls.hasRoom/storageCanStoreLot` 未增长（疑似 vm 全局词法绑定与 `count()` 闭包 S 的解析差异或早期 return）；已改用自有入口计数器，且与矩阵 r6 数固定差约 1,000（初始化阶段，本脚本注入后 reset）。若后续要逐 tick 对齐矩阵口径，建议直接在 r6-fixture-lib 的 `count()` 内加 `console.error` 诊断，或统一走 `p2.__p2Audit`。
3. **`storageRoom` 约 5.8k 非 `storageCan` 直接调用未做调用方栈归因**；稳态“约 10×”来自逐秒 `storageRoom/storageCan` 比值，强相关但非逐调用栈证据。
4. **`3d6f48b` 排除是场景相关**：冬季门控在春季、30s、`resources=none`、补料为 0 的 S8 不触发；不代表它在冬季/有燃料需求场景无成本。
5. **N 斜率微探针的口径**：无 tick dispatch 缓存、合成 store、全满极端状态；`food.add` 的 O(N·L) 放大在真实 tick 内会被 `storageFacts` memo 显著降低。N≤20 时 facts 构建的 N 斜率被固定 O(L=1000) 淹没，需 P6 W 夹具在不同 L 与 N 下复测；探针未测真实建筑网格/寻路/渲染影响。
6. **局部失效/分版本/板增量均未实现**：§6 方案是评估，不是已验证修复；任何 key 粒度调整都有陈旧预留/超卖/漏失效风险，必须旧实现对拍 + 变异负控 + 多存档种子，且不得改变经济结果。
7. **P3 岗位类仅“可疑”**：§8.4-2 未确认存在陈旧缓存；在依赖字段核对与对拍前不应按缺陷修改。
8. 本轮未改 `src/`、未跑 `node tests/core.mjs` 等回归（无生产改动，仅新增实验脚本）；提交前 `node --check` 已通过，建议整合者按既有流程跑全量测试与 build。

---

## 10. 改动清单与产物

- 新增实验脚本（未触碰 `src/`）：
  - `experiments/perf/p2-s8-dirty-audit.mjs`：S8/稳态逐 tick + 逐秒计数、dirty/clear 来源与被清 key、memo hit/miss 与归一化 key、eligible 扫描组合/长度/物资、hasRoom/storageCan/storageRoom 入口计数、嵌套计时、dirty 事件环形样本、saveDigest 与命令记录；支持 `--mode=default|r5off`、`--scenario=S8|steady`、`--seconds/--pops/--size/--seed/--lots/--out`。
  - `experiments/perf/p2-storage-scale-probe.mjs`：N 仓储源斜率微探针（§5.2）。
- 原始数据：`experiments/fixtures/perf-p2-2027-01-02/`
  - `s8-4e9e7e8-default.json`、`s8-4e9e7e8-r5off.json`、`s8-071e26d-default.json`、`s8-d46d898-default.json`
  - `steady-500-default.json`、`storage-scale.json`
  - `logs/*.log`（stdout 摘要；首次运行与重跑日志并存）
- 文档：`docs/perf-p2-s8-dirty-audit-2027-01-02.md`（本文件）。
- 隔离 worktree 中复制的同名脚本为 detached 实验副本，未提交到其分支；不影响 `main` 与他人 worktree。

### 提交与复现

- 提交分支：`exp/perf-p2-2027-01-02`（不 push）。
- 复现入口：见 §1；所有命令在仓库根 `/home/user/frosthold/_worktrees/perf-p2`，串行使用 `flock /tmp/frosthold-perf-bench.lock`。
- 结论入口：§0 摘要、§2 隔离表、§3 假设证据、§5 工业堆场与 N 斜率、§6 方案评估、§7 堆场接入条件、§8 P3 审计、§9 风险。
