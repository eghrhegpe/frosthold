# 500 人调度重复查询与只读投影缓存（V2 材料口径，2027-01-02）

## 结论

500 人承压时的主要瓶颈不是 `buildingInputIncoming` 的在途批次扫描，而是**每 tick 每个空闲居民反复执行全量生产/补料查询**，并在每次查询里重复计算木柴/建筑输入投影与矿石岩点。

本轮只做了两件事：

1. 把 `productionQueue` / `offerBuildingInputSupply` 一次只读扫描内不变的投影结果做成**调用内缓存**（不跨调用、不落盘），并给 `p2MineHasRock` 增加按坐标缓存及明确失效。
2. 用测试夹具验证：尝试次数/任务分布不变、完整存档摘要一致，再比较实际墙钟耗时。

在不改变调度规则和存档内容的前提下，V2 材料经济基线（`3600bcc`，合成 64×64 承压世界）实测：

| 场景 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 默认岗位 500 人，全部建筑完工，0.5 秒（10 tick） | 66,545.5 ms | 9,501.3 ms（合并 `037fc91` 后） | **−85.7%** |
| 全员就业 500 人，2 秒 | 13,315.0 ms | 6,721.6 ms | **−49.5%** |
| 全员就业 500 人，2 秒首次 tick | 12,365.8 ms | 5,761.8 ms | **−53.4%** |
| 全员就业 500 人，30 秒 | 48,103.3 ms | 24,170.5 ms（合并后） | **−49.8%** |
| 全员就业 500 人，30 秒首次 tick | 12,230.4 ms | 5,420.7 ms | **−55.7%** |
| 全员就业 500 人，30 秒 p95 tick | 93.32 ms | 46.40 ms | **−50.3%** |

所有配对运行 `saveDigest` 完全一致：默认完工场景 `fbcef735a54283db`，500 人 30 秒场景 `b5bea41b6c623f7c`，全员 2 秒场景 `1b86b8475b09d776`。这说明缓存没有改变最终模拟状态；但它是单次墙钟测量，不是 ABBA 统计，且合成承压世界不代表合法经济可持续性。

真实 V2 快照 `wh60-seed77-1y`（32 人、1 年）输出字段完全一致，耗时 13,555 → 13,548 ms（−0.1%）：低人口场景本来就没有大量空闲重试，收益主要来自高人口/高重复查询压力。

## 问题：空闲重试计算了什么

默认岗位 500 人、建筑全部完工、只推进 0.5 秒游戏时间（10 tick）时，探针记录：

- 空闲派工尝试 **3,641 次**，成功 151 次，失败 **3,490 次**；终态 500 人中 **349 人处于 idle**。
- 任务尝试：construction 3,641、mill 3,641、refill 3,641、urgent 3,628、production 3,628、supply 3,503、haul 3,490、road 3,490、heating 3,490。
- `productionQueue` 调用 3,628 次，非空仅 125 次；`offerBuildingInputSupply` 调用 7,144 次，失败 7,118 次。
- `buildingWantsInputSupply` 调用 214,320 次，其中 false 121,448 次。

基线 CPU profile（`docs/scale-pressure-and-query-hotspots-2027-01-02.md` 同源探针，采样 56.6 秒）：

- `stepVillagers` inclusive 56,085.8 ms，占 stepWorld 56,142.6 ms 的绝大部分。
- `offerBuildingInputSupply` inclusive 32,257.1 ms，`productionQueue` inclusive 23,220.1 ms（inclusive 之间有重叠，不能相加）。
- 自耗时最高：`firewoodProcessingReserve` 9,956.5 ms（17.6%）、`firewoodHousingStock` 6,551.3 ms（11.6%）、`resolveBuilding` 6,313.3 ms（11.1%）、`buildingInputEntries` 4,416.9 ms（7.8%）、`residentialHeatSpec` 4,084.6 ms（7.2%）。
- `buildingInputIncoming` inclusive 仅 **34.2 ms（0.06%）**。

根因是：`productionQueue` 对每栋生产建筑检查岗位上限/生产目标时会反复调用 `woodcutterAutoStopTarget → fuelCoverTarget + firewoodProcessingReserve`；而 `firewoodProcessingReserve` 每次遍历全村建筑并重建 `buildingInputEntries`。同一 tick 内 349 个空闲居民的扫描结果几乎完全相同，却重复计算了几百遍。`p2MineHasRock` 则在每次矿场岗位检查时用 `grid.some` 扫描整张地图（每次查询数万次岩石距离判断）。

## 解决：调用内只读投影缓存

改动都在查询路径，不改生产规则：

- `src/12c-building-buffers.js`
  - 增加 `withDispatchReadCache` / `memoDispatchRead`：缓存只在一次同步的 `productionQueue` 或 `offerBuildingInputSupply` 调用期间存在，`finally` 清空，不跨调用、不落盘。
  - `buildingInputEntries(type, variant)` 在扫描内按类型/变体缓存（返回的数组在调用内只读，调用方不得修改）。
  - `offerBuildingInputSupply` 拆成只读扫描实现 + 缓存作用域包装。
- `src/45-villager-ai.js`：`productionQueue` 外层加同样的调用内作用域（内部主体改名为 `productionQueueImpl`，函数签名与调用者不变）。
- `src/49-economy.js`：`heatingFuelSupply`、`fuelCoverTarget`、`firewoodProcessingReserve` 接入 `memoDispatchRead`。
- `src/12-p2-tools.js`：`p2MineHasRock(x,z)` 增加 `Map` 缓存；`invalidateMineRockCache()` 在岩石变化时清空。
- 失效点：`removeBoulder`、`loadOnce` 读写档开始、`loadWithRollback` 回滚恢复岩石后、每次 `stepWorld` 开始。最后一条保证测试或外部直接改 `grid[].type` 后下一 tick 一定重新计算。

### 为什么不是全局缓存或事件驱动架构

- 没有把木柴/输入投影缓存跨 tick 保留；它们依赖库存、季节、建筑进度与在途批次，跨 tick 缓存需要维护一组容易漏掉的状态版本，不值得。
- `p2MineHasRock` 是纯布尔地形查询，依赖面只有 `grid` 岩石格和 `clearedRock`，适合按坐标长期缓存，但仍保留每 tick 清空兜底。
- 没有改 `buildingInputIncoming`、`groundLots`、任务选择或派工语义。

## 在途数量增量索引：正确但当前不值得进生产

`experiments/perf/incoming-index-patch.mjs` 实现了从 `groundLots` 派生的 `byBuilding` + `totals` 索引（不持久化，读档重建），并断言：

- `verifyBad=null`，与原始线性扫描逐项一致；
- 500 人默认完工 0.5 秒 `saveDigest` 与基线一致；
- 但该场景只有 26 个 `groundLots`，耗时 66,545.5 → 66,938.5 ms（**+0.6%**，缓存维护成本大于扫描成本）。

结合 `buildingInputIncoming` 仅占 0.06% 的 profile，这一轮不把它合入生产。它仍保留在实验目录，等物流批次数量真正增长（大规模运输网络）再重新评估。

## 空闲重试的补充：退避只是上限对照，不是生产方案

`experiments/perf/idle-backoff-patch.mjs` 给派工失败后的 `retryAt` 加 2 秒延迟。与木柴缓存组合后在静态 0.5 秒场景降到 2,921.5 ms（比基线 −95.6%），摘要仍一致；尝试次数从 3,641 降到 500，349 次失败被延迟。

但该场景 0.5 秒内没有新任务出现，不能证明新任务延迟语义：真实游戏里岗位释放、原料送达、建筑完工都可能需要村民立刻响应，统一延迟 2 秒会直接改变玩法手感。因此**没有合入生产**。下一步应做的是按失败原因分类的事件唤醒（岗位释放/完工/交付/道路变化/工位释放），而不是所有空闲村民统一冷却。

## 失败任务与验证边界

- `tests/core.mjs`：527/527 通过（约 168 秒，425 个新世界）。
- `node tools/test-plan.mjs quick`：仅 `challenge-contract node tests/core.mjs --lesson30` 失败；失败断言在 `experiments/first-30.mjs:86`：`resources.stone === 0` 实际为 28。
  - 该测试默认使用 `tests/core.mjs` 的历史 **material v1** 夹具（`legacyCoreFixture`），与本次 V2 调度优化无关；在未修改的 `3600bcc` 源码重建后同样复现 `28 !== 0`。
  - 后续性能线不重复追这条 V1 用例，除非改动 legacy 路径；也不为它重跑整轮世界。
- 合成压力探针现在输出并强制校验 `materialVersion === 2`（`scale-pressure.mjs`、`idle-retry-probe.mjs`；`warehouse-experiment.mjs` 对 V2 fixture 断言）。旧基线夹具文件生成于加字段之前，但探针确认启动的是 V2 新世界。
- **未完成的研究线**：`reachableApproach` 堆优化与不可达查询消除、seed11 矿石断供合法百人经营、森林/仓储优势图与 64² 静态规划。本轮没有开展，也没有用合成承压数据替代合法经济结论。

## 验证流程改进（给下一轮六线并行）

1. **先声明口径再跑**：输出里写清 `materialVersion`、提交哈希、fixture/快照和是否合成承压；V2 性能线不碰 legacy v1 夹具的失败，除非改 legacy 路径。
2. **性能只用短承压快照**：同一状态、同一 tick 步长，对比耗时 + 热点调用次数 + `saveDigest`；不跑多年合法经营，不用“500 人能经营五年”作为性能验收。
3. **合并与测试按层做**：每条线先在自己分支做针对性探针/单测，集成时统一 build 一次；全量 core/浏览器 audit 只在集成提交跑一次，避免每条线重复合并、重复长跑。
4. **区分不变调用与语义变化**：调用内只读缓存只要摘要一致就能收敛；退避、事件驱动、任务选择规则改动必须另做动态任务延迟实验，不能拿静态场景摘要一致冒充语义等价。

## 复现

工作树：`/home/user/frosthold/_worktrees/scale-idle-index`，分支 `exp/scale-idle-index-2027-01-02`。基线 `3600bcc`；生产优化提交 `e4d622b`；合并 `origin/main` `037fc91` 的合并提交 `ba4cb19`。

```bash
cd /home/user/frosthold/_worktrees/scale-idle-index
node build.mjs

# 合成 V2 承压：默认岗位全部完工 0.5s
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=0.5 --staff=default --completeAll=1 --out=/tmp/idle-default-complete.json
# 合成 V2 承压：全员就业 2s / 30s
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=2 --staff=raised --out=/tmp/idle-raised-2s.json
node experiments/perf/scale-pressure.mjs --pops=500 --seconds=30 --out=/tmp/scale-500-30.json

# 真实 V2 快照 wh60 1 年
node experiments/warehouse-experiment.mjs --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json --years=1 --arms=wh60 --out=/tmp/wh60-1y.json

# 需要 CPU profile 时（首 tick 后采样稳态）
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=0.5 --staff=default --completeAll=1 --profileSteady=/tmp/idle.cpuprofile --out=/tmp/idle-profile-run.json
node experiments/perf/summarize-cpu-profile.mjs --profile=/tmp/idle.cpuprofile --out=/tmp/idle-summary.json

# 集成检查（只做一次；不要为每条线重复跑）
node tests/core.mjs
```

夹具目录：`experiments/fixtures/scale-idle-index-2027-01-02/`，包含上表全部基线与优化后 JSON、profile 汇总、在途索引对照和退避对照。
