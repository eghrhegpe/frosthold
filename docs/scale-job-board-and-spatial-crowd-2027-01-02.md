# 500 人派工任务板、tick 级投影缓存与人群空间桶（2027-01-02）

本实验在 **material V2** 新经济上继续上一阶段（`0f6d2c6`）的只读投影缓存工作，基线为最新主线 `1118107`。目标不是继续堆叠缓存命中率，而是减少两类重复工作：

- 同一 tick 内，349 名空闲居民各自重复计算与居民无关的生产岗位候选和补料资格；
- 每名空闲居民在 `yieldToTraffic` 中扫描全部 500 名居民，以及每名行走居民在 `moveAlongPath` 中扫描全部 500 名居民。

所有改动保持居民行为与经济规则不变；短承压快照和真实 V2 一年快照的终态摘要 / 输出字段与主线一致。

## 问题

上一阶段的 `withDispatchReadCache` / `memoDispatchRead` 只覆盖单次同步调用。合并主线 `1118107` 后复测：

- 默认岗位 500 人、全部建筑完工、0.5 秒承压：9,118.5ms，其中首次 tick 2,561.5ms；剩余 9 个 tick 平均 728.6ms/tick。
- 全员就业 500 人、2 秒承压：6,225.8ms，其中首次 tick 5,349ms，第 2 游戏秒 383.9ms。
- 真实 V2 `wh60` seed77 32 人 1 年：14,058ms。

默认岗位场景下每 tick 仍有 349 次派工失败，`productionQueue` 被调用 3,628 次、`offerBuildingInputSupply` 7,144 次；失败本身不产生状态变化，但每个居民仍走完整候选构建。人群移动函数中的全量村民循环则是随人口线性放大的第二热点。

## 解决方法

### 1. tick 级只读投影缓存与精确写失效

把缓存生命周期从单个查询扩展到整个 `stepVillagers` tick（`withTickDispatchCache`），并在缓存期间复用与居民无关的只读投影：

- `productionQueue` / `productionCandidates`：缓存 `jobLimit > 0`、岗位开放、森林/采集可用、非学校 `canAssign` 等候选；每个居民仍独立处理岗位限制、农田床位、`canAssign(b, v)`、可达性与距离排序。
- `productionRoleCounts` 角色快照：普通派工通过 `invalidateDispatchRoleCounts()` 单独失效，不因一次派工清空整个候选板；角色人数按当前存活村民实时口径计算并扣除居民自身。
- `offerBuildingInputSupply` 候选清单按“当前派工快照 + targets 数组 + urgent”缓存；`buildingInputTotal`、`buildingInputEntries`、`forestWork`、`p2ToolPosts`、`oreSupplyState`、`productionToolTarget`、`productionFirewoodTarget`、`productionBakeryTarget`、食物/面粉/面包房投影等按需缓存。
- 所有实际写入入口调用 `markDispatchDirty()`：`buildingConsumeInput`、`offerBuildingInputLot`、`finishLot` / `reserveLot` / `dropGoods`、`releaseVillager`、工具 `afterCycle` 扣减、`grindGrain` 扣 `millGrain` 后立即清空（避免 `millShouldStay` 读到刚被扣料的陈旧投影）、`woodPolicy.spend/withdrawForBuilding/cancelDelivery`、建筑完工/升级、`p2.food/p2.flour` 的 `add/consume` 等。
- 森林可工作判定改为复用 `forestCandidateIndex()` 的半径包围盒行索引扫描，不再遍历全部 `treePositions`；移除 `stepWorld` 每步无差别清空矿点缓存（岩石变化已由 `removeBoulder` 失效），避免候选构建前反复全图扫描。
- 保留 `Math.hypot` 与原始浮点运算顺序；早前尝试用 `Math.sqrt` 替代 `Math.hypot` 会让全员就业 2 秒摘要从 `1b86b8475b09d776` 变为 `071564daf219abfe`，已回退。

### 2. 空闲让路与人群分离的空间桶

- `yieldToTraffic` 只关心近距离、满足 `along ∈ [-0.18, 0.85)` 且 `|lateral| ≤ 0.47` 的行走居民。该区域最大欧氏距离 `sqrt(0.85² + 0.47²) ≈ 0.971 < 1`，因此按 1 格世界坐标单元分桶并查询 3×3 邻域即可精确覆盖所有候选，不会漏掉原循环会选中的居民。
- `moveAlongPath` 的分离循环只关心 `along ∈ [0, 0.72)` 且 `|side| ≤ 0.42` 的村民，最大距离 `sqrt(0.72² + 0.42²) ≈ 0.833 < 1`，同样使用 3×3 单元桶覆盖全部相关村民。
- 两个桶表在每 tick 开始时惰性构建并复用数组槽位（清空 used-key），`spawnVillager`、`yieldToTraffic` 侧移、`moveAlongPath` 位移后都会把移动者补进新单元桶。跨格留下的旧桶条目由实时状态检查过滤，重复命中因 `along >= nearest` 严格条件而幂等，不影响最终 `nearest` / `turn`。

### 3. 关键修正记录

- 不能按普通派工清空整个候选缓存，否则每个居民派工后都重建任务板；改为角色人数单 key 失效后，首次 tick 从约 7.36s 降到约 1.45s（前阶段口径）。
- 在 `moveAlongPath` 里给 500 人分离循环增加 `Math.abs` 早退反而使全员就业稳态从约 407ms 退化到约 780ms（本环境 V8 分支/内联行为异常），已移除，改用空间桶。
- `yieldToTraffic` 改为缓存行走者数组后仍会被 `sendVillager` 频繁失效并重建，最终改为增量维护的空间桶，避免“重建 500 人数组”本身成为新热点。

## 实际结果

测试口径：合成 64×64 承压场景，仅测 CPU 调度与计算，不包含浏览器渲染，也不代表合法经济可持续性；每个数字是单次墙钟测量，不是统计加速比。摘要为 `save()` 摘要（16 位）。

| 场景 | 指标 | 主线 `1118107` | 本分支 | 变化 |
| --- | --- | ---: | ---: | ---: |
| 默认岗位 500 人、全部建筑完工、0.5s | 总耗时 | 9,118.5ms | 891.4ms | -90.2% |
| 同上 | 首次 tick | 2,561.5ms | 699.2ms | -72.7% |
| 同上 | 去掉首次 tick 后平均 | 728.6ms/tick | 21.4ms/tick | -97.1% |
| 同上 | 摘要 | `fbcef735a54283db` | `fbcef735a54283db` | 一致 |
| 全员就业 500 人、2s（无 `completeAll`） | 总耗时 | 6,225.8ms | 1,931.1ms | -69.0% |
| 同上 | 首次 tick | 5,349.0ms | 1,387.6ms | -74.1% |
| 同上 | 第 2 游戏秒（20 ticks） | 383.9ms | 237.3ms | -38.2% |
| 同上 | p95 tick（40 ticks，首 tick 为 max） | 44.8ms | 22.5ms | -49.7% |
| 同上 | 摘要 | `1b86b8475b09d776` | `1b86b8475b09d776` | 一致 |
| 真实 V2 seed77 `wh60` 1 年、32 人 | 总耗时 | 14,058ms | 13,816ms | -1.7% |
| 同上 | 输出字段（去掉计时字段） | — | — | 完全一致 |

补充：本分支 1 秒默认岗位 profile 运行总耗时 1,125.4ms（首次 tick 707ms），稳定段约 22ms/tick。合成场景的派工尝试次数、成功/失败数和各类任务调用次数在优化前后完全相同（例如默认场景 3,641 次尝试、151 次成功、3,490 次失败，`productionQueue` 3,628 次）。

### 与上一阶段工程预算对照

| 指标 | 当前结果 | 上一阶段建议目标 | 状态 |
| --- | --- | --- | --- |
| 大量空闲居民稳态平均 tick（默认岗位，排除首次 tick） | 21.4ms | ≤25ms | 达标（稳态） |
| 全员就业稳态平均 tick（第 2 游戏秒） | 11.9ms/tick（2 秒总平均排除首次为 13.9ms） | ≤15ms | 达标（稳态） |
| 首次 tick（合成承压） | 699ms / 1,388ms | ≤200ms | 未达标 |
| 正式 32 人经营 | 13.8s vs 14.06s，输出一致 | 不退化 | 未退化 |

首次 tick 仍远高于 200ms：3,641 次派工尝试以及首轮候选板/桶表构建占据主要成本；它不代表正常经营帧耗时，但如果要追求 500 人真实开局或读档无卡顿，仍需继续拆分首轮派工与投影构建。

### 最终 profile 热点（默认岗位 500、1s，排除首 tick 后的采样汇总）

`stepVillagersImpl` 96.7ms、`yieldToTraffic` 58.5ms、探针 inspector `post` 53.6ms、`productionQueueImpl` 36.9ms、`reachableApproach` 27.6ms、`memoDispatchRead` 12.6ms、`moveAlongPath` 11.5ms。相比上一阶段，`p2MineHasRock`、`forestRange`、`flourBufferTarget` 已不在自耗前列；`moveAlongPath` 的 500 人分离循环已不再是主要热点。

## 验证

已通过的定向测试（合并 `1118107` 后）：

- `tests/forest-range-center.mjs`
- `tests/forest-space-index.mjs`
- `tests/forestry-managed-slots.mjs`
- `tests/production-readiness.mjs`
- `tests/production-facts.mjs`
- `tests/production-target-projection.mjs`
- `tests/building-access.mjs`
- `tests/warehouse-prototype.mjs`
- `tests/labor-ledger.mjs`
- `tests/material-entities.mjs`

主线基线上已存在、与本分支无关的失败（在 `/tmp` 临时 worktree 的 `1118107` 上复现相同错误，未纳入修复）：

- `tests/test-plan.mjs`：`experiments/material-price-model.mjs:46` 期望 `{wood:2, stone:3}`，实际 `{wood:8, stone:6}`。
- `tests/core.mjs --lesson30`：`experiments/first-30.mjs:86` 断言 `7 !== 0`（基线同为 7）。
- `tests/economy-conservation.mjs --quick`：`ReferenceError: entityMaterialsEnabled is not defined`（主线移除 V1 后遗留引用）。

## 需要重点审查的位置与未解决风险

1. **缓存失效覆盖面**：`markDispatchDirty()` 粗粒度全量清空安全但会牺牲命中率；`wh60` 1 年输出完全一致提供强证据，但还没有覆盖所有会直接写 `resources`、`groundLots`、`b.inputs`、食物/面粉账本或建筑状态的入口（市场/贸易等路径需继续审计）。`buildingConsumeInput`、`offerBuildingInputLot` 在失败分支前也会清空缓存，语义安全但可能影响命中率。
2. **森林重生长失效**：`removeTreeInstance` 和种植已调用 `invalidateDispatchForestWork()`；`clearRegrowth` 没有接入同一钩子，依赖 tick 边界清空，同 tick 内清林后短时间内可能读到旧的 `forestWork` 结果。
3. **空间桶不变量**：桶查询依赖 `|Δx| < 1` 与 `|Δz| < 1` 的 3×3 覆盖和“所有位置写入都通知桶”的约定。当前村民位置写入只有 `spawnVillager`、`yieldToTraffic` 侧移、`moveAlongPath` 三处，均已在测试摘要与真实快照上对拍；后续若新增传送/回滚/瞬移类移动，必须同步调用 `noteVillagerMoved`。
4. **初次 tick 与 `reachableApproach`**：主线 `43a9afe` 已共享可行走事实并堆化 `reachableApproach`，本阶段未继续改它；当前默认 500 profile 中它仍占 5.8%，首次 tick 仍高。
5. **单次测量**：所有耗时是单次运行，波动与共享机器负载可能影响绝对值；本报告只用于同机短承压对比，不作统计加速比结论。

## 复现

在仓库根目录（本分支已合并 `origin/main`）：

```bash
node build.mjs

# 默认岗位 500 人、全部建筑完工、0.5 秒
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=0.5 --staff=default --completeAll=1 --out=/tmp/jb-default.json

# 全员就业 500 人、2 秒（注意不要加 --completeAll=1）
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=2 --staff=raised --out=/tmp/jb-raised.json

# 真实 V2 一年快照
node experiments/warehouse-experiment.mjs --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json --years=1 --arms=wh60 --out=/tmp/jb-wh60.json

# 最终 profile（1 秒稳态）
node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=1 --staff=default --completeAll=1 --profileSteady=/tmp/jb.cpuprofile --out=/tmp/jb-s1.json
node experiments/perf/summarize-cpu-profile.mjs --profile=/tmp/jb.cpuprofile --out=/tmp/jb-summary.json
```

同口径基线可在 `1118107` 的干净工作树重复以上命令。证据夹具位于 `experiments/fixtures/scale-job-board-2027-01-02/`，包含基线与本分支的默认/全员/`wh60` 结果及 profile 汇总。
