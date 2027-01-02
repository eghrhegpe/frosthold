# P5 独立实验：建筑/任务反向选人（任务先选人，方案 B）

- 日期：2027-01-02
- 基线：`main` `4e9e7e8`（R1–R6 总览见 `docs/perf-r1-r6-summary-2027-01-02.md`）
- 工作分支：`exp/perf-p5-2027-01-02`（本文件与脚本、原始 JSON 同提交；**不 push**）
- 代码：`experiments/perf/p5-reverse-selection.mjs`（对 `experiments/bidirectional-labor-match.mjs` 的**扩展副本**，原脚本与默认语义未改）
- 原始数据：`experiments/fixtures/perf-p5-2027-01-02/`（`E1-A.json`…`E3-B.json`、`scale-500-A/B.json`、`scale-1000-A/B.json`、`summary.json`、`economic.stderr.log`、`scale.stderr.log`）

> 本实验是**行为语义改变**（谁先被选中、何时上岗、retryAt 时序），**不是**严格行为等价优化。结论必须与 P1–P4、R1–R6 等"输出/时序不变"的性能工作分开报告。

---

## 1. 复用了什么、改了什么

先读了 `docs/bidirectional-labor-matching-2027-01-02.md` 与原脚本 `experiments/bidirectional-labor-match.mjs`。原有 A/B/C 内存注入框架、32 人合法存档夹具、E1–E3 场景定义都被复用，**没有重写第二套框架**，也没有改动原脚本。

在 `4e9e7e8` 上直接跑旧脚本时，两处 R4/R5 锚点已失效，做了**最小兼容修正**（仅存在于 P5 副本，`src/` 零改动）：

1. **R5 空闲任务公共事实门**：`chooseIdleTask` 在 R5 后有 `idleTaskPublicEmpty` 短路（`src/45-villager-ai.js`）。B 的生产批次插入点移到该门**之后**；公共事实为空与"每个居民的 `productionQueue` 为空"在该分支等价，其余 key 仍走 R5 行为。
2. **R4 岗位候选剪枝**：`__blmApproach` 镜像 `assignProduction`，当 `buildingWorkerApproachPruned` 开启且 `buildingAccessHasDef` 为真时使用 `buildingWorkerApproachPruned(job, v, v.__blmStartInfo)`，否则回退 legacy `buildingApproach`。

P5 新增的测量（均为只读探针/内存 patch）：

- 全局计数器：`assignIdle` 成功/失败、`productionQueue` 调用次数与返回行长度和/最大值、`productionCandidates` 外调用次数与候选长度和、`reachableApproach`/`findPath`/`buildingApproach`/`buildingWorkerApproachPruned`/`lumberApproach`/`forestCutSpend`/`reserveLot`、各 `taskOffers` key；首 tick 后可 `resetCounters()`。
- 经济循环：每秒 timeline（food/wood/firewood/ore/starts/idle/openFree）、`process.cpuUsage`、`hashSave(sim)` digest、契约完整性审计（重复 worker 成员、`v.job` 漂移、farmPost 区域不一致、working 无 job、结束时 retryPending）。
- 规模模式 `--mode=scale`：固定人口、64×64 合成地图、`staffLimit=2` 的劳动力富余夹具；先单独测首 tick，清零后再跑稳态窗口。
- 输出：每个单次运行一个 JSON，`summary.json` 由目录内全部单次 JSON **重建合并**（经济段与规模段分次运行也不会互相覆盖）。

**与旧文档数值不可直接比较的原因**：旧报告基于更早的经济提交；合并 R1–R5 与冬季燃料门控（`3d6f48b`）后，绝对产出/耗时变化较大（例如 E1 柴产出旧报告 48→32，本基线为 16→16）。本次只比较**同一基线内 A vs B 的方向与幅度**，不与旧绝对值混用。

---

## 2. 32 人合法存档：E1–E3，A 原版 vs B 任务先选人

夹具：`experiments/fixtures/warehouse-fixture-seed77-12y.json`（seed77，22×22，32 人，360 模拟秒；E1 farmCap=2；E2 加 gather3/lumber3；E3 再加 gather6/lumber6/mine3）。

### 2.1 行走与上岗

| 场景 | 上岗均距 A→B | 上岗次数 | 总行走 | 其中 commute | 空闲就绪均值 |
|---|---:|---:|---:|---:|---:|
| E1 | 4.33→3.95（**−8.8%**） | 110→107 | 8272.35→7929.50（**−4.1%**） | 1596.91→1442.41（**−9.7%**） | 5.99→6.96 |
| E2 | 6.68→6.68（0%） | 291→282 | 8936.79→9094.50（**+1.8%**） | 3731.64→3530.02（**−5.4%**） | 0.33→0.43 |
| E3 | 4.19→3.96（**−5.5%**） | 165→165 | 7726.85→7899.63（**+2.2%**） | 1581.87→1497.60（**−5.3%**） | 7.32→5.84 |

方向并不一致：**上岗通勤距离在三个场景都下降**，但总行走在 E2/E3 反而略增（搬运/其他行走抵消了上岗通勤的改善），上岗次数 E1/E2 减少、E3 持平。

### 2.2 产出与年末库存

| 场景 | 食物产出 | 木产出 | 柴产出 | 矿产出 | 年末食物 | 年末木 | 年末柴 | 年末工具 | 年末矿 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| E1 | 85.5→89.5（**+4.7%**） | 61→60 | 16→16 | 11→8（**−27.3%**） | 164.89→178.89（**+8.5%**） | 249→250 | 0→0 | 20→20 | 4→1 |
| E2 | 112.5→106.5（**−5.3%**） | 52→56（+7.7%） | 16→8（**−50%**） | 14→13 | 351.39→350.89（−0.1%） | 242→244 | 0→0 | 19→20 | 1→1 |
| E3 | 44.5→41.5（**−6.7%**） | 27→27 | 8→8 | 61→61 | 309.89→305.89（−1.3%） | 198→192 | 2.34→2.34 | 33→38 | 12→2 |

E1 收获畦完成率 10/12→12/12、收获量 80→96，是三个场景里唯一明确的食物改善；但同时矿石产出与年末矿石明显下滑。E2 柴产出腰斩、食物略降；E3 食物略降、工具年末库存增加但矿石库存下降。**没有一个场景在主要资源上全面占优，收益方向混合且幅度不大。**

### 2.3 计算成本与候选/路径量（32 人，全年累计）

| 场景 | `stepVillagers` 总耗时 A→B | resolver 耗时（B） | `productionQueue` 调用 A→B | `taskOffers.production` A→B | `reachableApproach` A→B | 路径失败 / retry 延迟（B） |
|---|---:|---:|---:|---:|---:|---:|
| E1 | 11808.18→12656.78 ms（**+7.2%**） | 0→1821.79 ms | 1610→11349 | 1530→0 | 2603→2905 | 3385 / 1398 |
| E2 | 6935.19→7058.73 ms（+1.8%） | 0→487.39 ms | 532→2260 | 437→0 | 1060→1029 | 418 / 104 |
| E3 | 23680.50→23054.01 ms（−2.7%） | 0→**12050.67 ms** | 1850→32511 | 1728→0 | 34111→28928 | 19695 / 1228 |

B 把生产岗位的逐居民 `taskOffer` 改成批次 resolver 后，`taskOffers.production` 归零（被批次接管），但 `productionQueue` 的**调用次数上升一个数量级**，E1/E3 还伴随大量路径失败与 `retryAt` 延迟。E3 的 resolver 累计 12.05s，是该场景 `stepVillagers` 耗时的主要增量来源（A 无批次 resolver）。E3 总 step 反而略降，是因为其居民驱动原路径的其他部分同时变化，**不能解读为 B 更快**。

### 2.4 事件序列与 digest

- 逐秒 timeline 首次出现分歧约在模拟时间 **t=4337–4355**（夹具起始约 4300），即第一个生产分配周期内，首条累计上岗数/资源序列就不同（例如 E2 在 t=4337 时累计上岗 26 vs 27）。
- 年末 `saveDigest`：E1 `81b7eb4762c360dc` vs `3691a0d8cc62f506`；E2 `84717fdc742c22d3` vs `2fd54990481c41f0`；E3 `98a8b88a5c0e7f35` vs `faff9ff4ac6ed5c3`。**A/B digest 不同是预期的行为差异，不是回归**；digest 用于证明同一臂可复现、以及跨臂确实发生了语义分叉。
- 可复现性：E1-A 以 `--verify-repeat=A` 重跑全年，digest 与全部结果 identical（见 `economic.stderr.log`：`repeat A/E1: identical`）。

### 2.5 契约完整性与伐木额度安全核查

三个场景 A/B 的完整性审计全部为 0：

- `duplicateWorkerMembership=0`（无重复 worker 成员）
- `workerJobDrift=0`（无 `v.job` 漂移）
- `farmPostRegionMismatch=0`（farmPost 区域一致）
- `workingWithoutJob=0`（无 working 却无岗位）

年末 `retryPending`：E1 12→23、E2 5→9、E3 20→20。这是**重试冷却时序变化**（B 改变了任务回退/`retryAt`），不是状态损坏；但说明 B 会让更多居民在窗口结束时处于待重试。

伐木额度：`forestCutSpend` 实际扣减次数 A/B 几乎相同——E1 63→62、E2 57→58、E3 27→29；`lumberApproach` 尝试次数 B 更高（E1 1812→2096、E2 365→411、E3 11905→9784），但多数命中已被认领的树，不会再次触发 `forestCutSpend`。**未观察到重复扣采伐额度、认领泄漏或物资重复认领。**

> 注意：旧方案 C（B + 同角色换岗）存在投机换岗重复触发 `lumberApproach`/扣额的理论风险；P5 按要求**省略 C**，不做换岗，因此本轮没有复现该风险面，但也不能据此替 C 背书。

---

## 3. 500/1000 人合成夹具：只评价计算复杂度

**不宣称任何经济结论。** 地图 64×64（`patchWorldSize`），固定人口（`immigration.mode='fixed'`），岗位/仓储建筑优先放置、房屋 best-effort，`staffLimit=2`，资源 1e6，用于构造"劳动力相对开放槽位富余"的压力（与旧 E5 的 0.4N 开放槽思路一致，但规模与地图不同）。

- 500 人：房屋 167 全部放置；岗位建筑 gather34/lumber25/woodcutter17/mine13/blacksmith12/mill1/bakery1/granary5/barn4，全部 `placed`。
- 1000 人：岗位建筑全部放置（gather67/lumber50/woodcutter34/mine25/blacksmith23/mill1/bakery1/granary10/barn7），房屋按 stride 上限仅放置 **98/334**（床位不足）。房屋不足不影响派工/路径 CPU 测量（安家为 best-effort），但属于已知夹具限制，不能用于居住/移民经济结论。
- 窗口：首 tick 单独测量（随后清零计数），稳态 10s = 200 ticks，`DT=0.05`，`stepWorld`。

### 3.1 冷启动首 tick（A 原版 / B 反向选人）

| 指标 | 500 A | 500 B | 1000 A | 1000 B |
|---|---:|---:|---:|---:|
| 墙钟 | 861.42 ms | **2199.58 ms** | 1871.98 ms | **12139.55 ms** |
| CPU user | 1185.95 ms | 2681.0 ms | 2260.56 ms | **12578.33 ms** |
| resolver 耗时 | 0（无批次） | **2102.55 ms** | 0（无批次） | **11987.31 ms** |
| `productionQueue` 外调用 | 498 | 53237 | 998 | 209031 |
| queue 行长度累加（含重复取数组） | 3,584 | **1,683,886** | 13,909 | **12,938,959** |
| queue 单次最大行数 | 59 | 59 | 117 | 117 |
| `productionCandidates` 外调用 | 996 | 53735 | 1996 | 210029 |
| 候选数组长度累加 | 58,764 | 3,170,365 | 233,532 | 24,573,393 |
| B 批次 enqueued / matched / 路径校验 / 路径失败 | — | 498 / 118 / 118 / 0 | — | 998 / 234 / 234 / 0 |

B 的成本集中在**首个生产分配 tick**：500 人时 resolver 占墙钟约 96%，1000 人时约 99%（11.99s/12.14s）。量级上，B 在每个任务报价上重复重建生产队列（`productionQueue` 调用与队列长度累加比 A 高约 100×–200×），并对每个命中候选做真实可达性校验。

口径限制（避免误读为严格 O(n²) 遍历）：

- R5 已对 `productionCandidates` 做 tick 内 memo（按 job+currentTick 缓存）。上表的"外调用次数"和"长度累加"是**包装器视角的重复访问/数组迭代量**，不等于底层候选过滤器的唯一扫描次数；但重复排序、取长度、可达性回调等成本是真实发生的，墙钟/CPU 是最终证据。
- B 的 `enqueued/matched/pathChecks` 是批次 resolver 专属计数；A 走逐居民 `assignIdle`，不经过该批处理统计，显示 0 是**统计口径**而非"没有派工"。
- 首 tick 路径失败为 0（合成地图开放、无阻隔），因此 32 人存档里的大量 `pathFails/retryDelayed` 没有在该平坦夹具上复现。

### 3.2 稳态 10s（200 ticks）

| 指标 | 500 A | 500 B | 1000 A | 1000 B |
|---|---:|---:|---:|---:|
| 墙钟 | 3635.09 ms | 3071.58 ms | 8178.33 ms | 6967.37 ms |
| 每 tick 墙钟 | 18.175 ms | 15.358 ms | 40.892 ms | 34.837 ms |
| `stepVillagers` | 3326.05 ms | 2768.27 ms | 7628.27 ms | 6395.75 ms |
| resolver 耗时 | 0 | 0 | 0 | 0 |
| 空闲就绪均值 / 最大 | 376 / 376 | 376 / 376 | 763.07 / 763 | 763.65 / 764 |
| retryPending 均值 | 0 | 73.32 | 0 | 148.20 |
| `productionQueue` 调用 | 75200 | 60536 | 152608 | 123084 |
| `assignIdle` 调用 | 75200 | 60536 | 152608 | 123084 |
| `taskOffers.production` | 75200 | **0** | 152608 | **0** |
| `reachableApproach` | 4 | 4 | 4 | 4 |
| `findPath` | 509 | 570 | 996 | 1120 |
| queueLenMax（稳态） | 0 | 0 | 0 | 0 |

稳态下岗位槽位在首 tick 后基本饱和（空闲积压 376/763 是"无开放生产槽"的劳动力富余，不是分配器卡住），B 的批次 resolver 不再触发（resolver≈0），`taskOffers.production` 被批次接管归零，`assignIdle`/`productionQueue` 调用数随之下降。

**但稳态墙钟略低不能直接记为 B 的算法收益**：B 同时改变了 `retryAt` 冷却（窗口内平均 73/148 个居民处于待重试）与空闲扫描频率，且岗位饱和后两者都接近"无新报价"的空转；这是时序/冷却与饱和共同作用的结果，需要在**岗位持续有空缺、报价持续产生**的稳态夹具上做受控对照（例如慢产出/高流失），才能区分"查询更少"与"扫描被冷却推迟"。本轮不做该扩展。

规模夹具完整性审计同样全 0（重复成员/漂移/farmPost/workingWithoutJob），稳态结束时 `retryPending=0`（冷却在窗口末已过期）。

---

## 4. 与 P1–P4 / R1–R6 的边界（重要）

- P5 改变的是**选择顺序与上岗时机**：任务侧先挑最近合格空闲居民、批次内分配，并改变 `retryAt` 与任务回退时序。A/B 年末 digest 不同、首周期事件序列不同，因此它**不是行为等价优化**，不满足 R1–R6 那种"同一存档、同一随机序列、输出与 digest 不变"的验收标准。
- P1–P4、R1–R6 的目标是在不改变经济行为与派工结果的前提下消除重复计算、优化单次计算、调整模拟窗口；P5 的任何数字都**不应并入**等价优化的性能收益账，也不应作为"已被验证更快"的合入证据。
- 与 P1 的分工：P1（`perf-p1` 分支）已对 1000 人 / 128² / raised 地图做首 tick Inspector profile（pathfinding 约占 68%）；R3/R4/R5 已覆盖 500/64 与 1000/128 的首 tick 与稳态。P5 用的是 **64²、`staffCap=2`、劳动力富余**的反向选人专属夹具，只回答"B 批次在冷启动的额外成本与候选量"，**不重复完整 profile**，也不声称覆盖 raised/128² 场景。

---

## 5. 结论：不进默认生产

1. **32 人合法存档上收益混合、方向不稳定**：上岗通勤距离一致下降（−5%～−9%），但总行走在 E2/E3 略升；食物/柴/矿/年末库存互有胜负（E1 食物+4.7% 但矿−27%，E2 柴−50%，E3 食物−6.7%），且 E3 全年 resolver 累计约 12s。没有可复现的、跨场景的净经济优势。
2. **规模夹具暴露冷启动复杂度风险**：500/1000 人首 tick resolver 分别约 2.1s/12.0s，队列/候选数组重复访问量高约两个数量级；在更大地图、更多岗位或更慢硬件上，首 tick 卡顿可能放大。稳态的轻微墙钟优势被 `retryAt` 冷却与岗位饱和混淆，不能当作稳定收益。
3. **契约层面本轮未发现破坏**：无重复 worker 成员、无 job 漂移、无 farmPost 错配、无 working 无 job、无重复采伐扣额/认领泄漏；E1-A 重跑 digest 一致。但 B 确实改变了 `retryAt` 与任务回退时序（结束时 retryPending 增加），并使 A/B digest 分叉——这属于**有意的行为变更**，需要单独的设计确认，不能借性能实验直接进默认派工。
4. **覆盖范围有限**：B 只接管 `productionQueue` 覆盖的生产岗位；搬运、施工、补料、磨坊/取暖供料仍是居民驱动路径。旧 E5（100 人合成）曾观察到距离/CPU 改善，但那是不同拓扑、规模与旧基线，不能外推到 500/1000，也不构成本轮合入理由。

**处置建议**：默认派工保持 A（居民驱动）。若未来要重新评估 B，前置条件至少包括：

- 候选预筛/队列构建的缓存与去重（当前 R5 memo 只覆盖底层 `productionCandidates`，每报价仍重建/排序队列），并在 500/1000、128²、raised 等更接近真实的地图上测首 tick；
- 在**岗位持续空缺**的稳态夹具上分离"查询减少"与"retryAt 冷却推迟扫描"的贡献；
- 更多合法种子/完整年份与搬运/施工/补料/供料链路的对照，确认食物、柴、矿、库存与任务时限不恶化；
- 若考虑 C（同角色换岗），必须单独验证投机换岗不会重复触发伐木额度扣减或认领泄漏（本轮按要求未测 C）。

在上述证据齐备并经设计确认前，**P5 结论为"不进默认生产"**。

---

## 6. 复现命令

在 worktree 根目录 `/home/user/frosthold/_worktrees/perf-p5`，先构建，再用基准锁串行（4 核机器，其他代理可能并行）：

```bash
cd /home/user/frosthold/_worktrees/perf-p5
node build.mjs

# 32 人合法存档 E1-E3，全年 360s，A/B，并对 E1-A 做一次重复一致性校验
flock /tmp/frosthold-perf-bench.lock -c "node experiments/perf/p5-reverse-selection.mjs \
  --mode=economic --seconds=360 --scenarios=E1,E2,E3 --arms=A,B \
  --verify-repeat=A \
  --outdir=experiments/fixtures/perf-p5-2027-01-02"

# 500/1000 合成规模夹具：首 tick + 10s 稳态
flock /tmp/frosthold-perf-bench.lock -c "node experiments/perf/p5-reverse-selection.mjs \
  --mode=scale --pops=500,1000 --seconds=10 \
  --outdir=experiments/fixtures/perf-p5-2027-01-02"
```

脚本参数：`--mode=economic|scale|all`、`--seconds`（经济为模拟秒；scale 为稳态窗口秒）、`--scenarios`、`--arms`、`--verify-repeat`、`--pops`、`--size`（默认 64）、`--staff-cap`（默认 2）、`--outdir`、`--snapshot`。

分次运行同一 `--outdir` 时，`summary.json` 会从目录内全部 `E*-*.json` 与 `scale-*.json` 重建，经济段与规模段互不覆盖；`repeat-E1-A.json` 保存重复一致性结果。

## 7. 未解决风险 / 限制

- 仅 32 人单合法存档（seed77）与两个合成规模点；经济结论不能外推到其他种子/人口/地图，也未覆盖完整年份之外的长期影响。
- 500/1000 夹具 `staffLimit=2`、资源 1e6、1000 人房屋仅 98 个，是刻意的劳动力富余/复杂度压力场景，不代表真实城镇的床位、资源与岗位配比；只用于计算复杂度。
- 稳态墙钟差异受 `retryAt` 冷却与岗位饱和混淆，未做"持续缺岗"受控稳态；B 的稳态收益尚未被干净证明。
- 未测 C（同角色换岗）；其潜在重复伐木扣额/认领风险仍是开放项。
- 未改 `src/`、经济配方、岗位优先级与既有测试；本分支只提交 `experiments/perf/p5-reverse-selection.mjs`、`experiments/fixtures/perf-p5-2027-01-02/` 与本文件。
