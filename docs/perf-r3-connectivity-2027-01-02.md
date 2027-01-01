# R3：reachableApproach 连通分量剪枝

日期：2027-01-02  
分支：`exp/perf-r3-2027-01-02`  
起点：`origin/main` = `ff971e2`

## 1. 问题

`reachableApproach` 是多目标 Dijkstra：对每个候选格做通行过滤，再从起点搜索，直到所有可接受目标被访问或启发式上界终止。

在 1000 人、128×128、全员就业的首 tick 压力场景中，探针记录到：

- `reachableApproach` 39,166 次；
- `findPath` 仅 91 次；
- 改前首 tick 135,012.3 ms，总耗时 136,394.2 ms。

其中大量调用的候选位于起点不可达的水、岩、未完工建筑或被巷道规则阻挡的格子。原实现仍会进入 Dijkstra，直到起点分量搜索结束；这些候选不可能被接受，也不会产生 path/pathCost。

R3 只在 **`site === null`** 的普通可达性调用中，于 Dijkstra 前按四邻接连通分量过滤候选。`site !== null` 的清石/施工队穿自家未完工 footprint 特例保持原实现。

## 2. 实现

### 2.1 分量标签

在 `src/40-pathfinding.js` 增加懒计算的 `Int32Array(GRID_W * GRID_H)`：

- 不可走格标签为 `0`；
- 可走分量从 `1` 开始；
- 四邻接 BFS；
- 通行判定直接复用 `walkable()` / `walkBlockReason()`，不另写一套地形规则。

缓存包含：

```js
{
  labels, width, height, gameTime, epoch,
  componentCount, walkableCells, largestCells, largestComponentRatio
}
```

`ensureWalkConnectivity()` 在以下情况重建：

1. 网格尺寸变化；
2. `gameTime` 变化；
3. 显式失效计数器 `walkConnectivityEpoch` 变化。

`gameTime` 作为跨 tick 的保守 generation：即使漏掉某个跨 tick 的外部写入，下一次模拟推进后也不会继续复用旧标签。同一 tick 内的已知拓扑写入则由显式 `invalidateWalkConnectivity(reason)` 立即失效。

### 2.2 保序剪枝

`reachableApproach` 现在是薄包装：

```js
reachableApproach(v, candidates, site, accept, extraCostOf)
```

- `site !== null`：直接走旧实现；
- `p2.reachability.isDisabled()` 为真：走旧实现；
- 否则走 `reachableApproachPruned()`。

剪枝发生在候选去重、`nearestWalkableCell` 起点计算之后，Dijkstra 之前：

```js
const startComponent = connectivity.labels[startKey];
for (const goalKey of goals.keys()) {
  if (connectivity.labels[goalKey] !== startComponent) {
    goals.delete(goalKey);
    pruned++;
  }
}
if (!goals.size) {
  earlyNullAfterPrune++;
  return null;
}
```

只删除不可达 goal，不改变：

- 候选遍历和 `Map` 去重顺序；
- 剩余 goal 的插入顺序；
- Dijkstra 堆顺序、邻居扩展、代价和提前终止条件；
- `accept` 回调顺序；
- `extraCostOf` 校验、评分和最终选中对象；
- 返回对象中的 `path`、`pathCost`、候选字段和 `x/z` 覆盖。

若所有候选都在别的分量，在进入 Dijkstra 前返回 `null`。旧实现对这些目标本来也不可能到达，因此返回值等价；`accept` 不会被调用，因为没有任何目标被弹出。

### 2.3 旧实现开关

旧函数完整保留为 `reachableApproachLegacy()`。新增测试开关：

```js
p2.reachability.setPruneDisabled(true | false)
p2.reachability.isDisabled()
p2.reachability.invalidate()
p2.reachability.stats()
p2.reachability.resetStats()
```

默认启用新剪枝；关闭后所有 `site === null` 调用走旧 Dijkstra。`site !== null` 无论开关如何都走旧实现，因为其通行图会随 `site` 改变。

统计字段：

```text
calls
siteCalls
legacyCalls
candidateInputs
candidateGoals
prunedGoals
earlyNullAfterPrune
componentBuilds
invalidations
lastComponentCount
lastWalkableCells
lastLargestComponentCells
lastLargestComponentRatio
```

其中 `candidateInputs` 是进入候选循环的原始输入数；`candidateGoals` 是通过 `passable` 且取得 tile 的候选数；`prunedGoals` 按候选输入出现次数统计，不是唯一格数。

## 3. 通行状态审计与失效挂点

`walkBlockReason(x,z)` 当前只依赖：

1. 越界；
2. `grid[k].type === 'rock'`；
3. `grid[k].type === 'water' && !t.bridge`；
4. `t.build && !buildingLane(t)`。

`buildingLane(t)` 又依赖：

- `t.build`；
- `b.progress >= 1`；
- `buildingDefs[b.type].walkCost`；
- `b.type`、`b.rot`、`b.x`、`b.z`；
- `meshOffset(b.type,b.rot)`；
- `def.layout`。

`road`、`roadStone`、`roadSite`、`roadPaidWood`、`roadUpgrade` 不直接出现在 `walkBlockReason` 中；它们影响道路速度/施工状态，但不改变基础通行图。水面上的 `bridge` 是例外，因此桥完工和拆桥必须失效。

| 写入点 | 写入字段/状态 | 失效处理 |
|---|---|---|
| `src/00-scene.js` `removeBoulder()` | `type: rock -> grass`，并清理岩石任务 | `invalidateWalkConnectivity('removeBoulder')` |
| `src/10-defs-buildings.js` `placeBuilding()` | 施工 footprint 的 `t.build=b`，此时 `progress=0` | `invalidateWalkConnectivity('placeBuilding')` |
| `src/30-bootstrap-input.js` `seedBuild()` | 初始/种子建筑 `t.build=b`，`progress=1` | `invalidateWalkConnectivity('seedBuild')` |
| `src/30-bootstrap-input.js` 旋转按钮 | 先清旧 footprint 的 `build`，再写新 footprint；`b.rot` 改变 lane 布局 | `invalidateWalkConnectivity('rotateBuilding')` |
| `src/30-bootstrap-input.js` `demolishBuildingCore()` | `t.build=null`，建筑移除 | `invalidateWalkConnectivity('demolishBuilding')` |
| `src/45-villager-ai.js` 施工完成分支 | `b.progress` 达到 1，`buildingLane()` 从 false/特殊状态切到完成态 | `invalidateWalkConnectivity('buildingComplete')` |
| `src/31-placement.js` `finishRoadTile()` | 水面桥 `t.bridge=true`；陆地道路标记也统一失效（陆地道路本身不影响通行，但成本/状态写入集中在此） | `invalidateWalkConnectivity('finishRoadTile')` |
| `src/31-placement.js` `removeRoadTile()` | `t.road=false`、`t.bridge=false`、`delete t.roadStone` | `invalidateWalkConnectivity('removeRoadTile')` |
| `src/60-persistence-loop.js` `loadOnce()` 开头 | 岩石重置、建筑/道路/桥等恢复前的旧图 | `invalidateWalkConnectivity('loadReset')` |
| `src/60-persistence-loop.js` 正常恢复完成 | 建筑、道路、桥、岩石、进度全部恢复 | `invalidateWalkConnectivity('loadApplied')` 与 `loadRestored` |
| `src/60-persistence-loop.js` 读档失败 catch | 半恢复状态不可作为有效缓存 | `invalidateWalkConnectivity('loadFailed')` |
| `src/60-persistence-loop.js` 失败回滚 | 回滚岩石/地形并恢复读档前状态 | `invalidateWalkConnectivity('loadRollback')` |

### 3.1 审计后确认不需要额外失效的写入

- `src/00-frontier-layout.js` 把 `forest` 改为 `grass`：两者都不在 `walkBlockReason` 的阻挡集合中，连通分量不变。
- 树木、树桩、树苗、`removedForest`：`walkBlockReason` 不检查树木；清树不改变四邻接通行图。
- `t.roadSite`、`t.roadUpgrade`、道路施工进度：施工中道路尚未成为可通行桥，且这些字段不被 `walkBlockReason` 读取。
- 普通陆地道路的 `t.road` / `t.roadStone`：当前 `walkBlockReason` 不据此阻挡；道路成本仍由 `travelCost()` 处理，R3 不修改成本。
- `b.progress` 的非完成增长：`buildingLane()` 只在 `progress >= 1` 时改变，因此只在完成分支失效。
- 建筑升级：当前升级不改 `b.type`/`b.rot`，且建筑已完成、`buildingLane()` 已在完工时按 `walkCost/layout` 计算；`upgradeProgress` 不参与 `walkBlockReason`。

### 3.2 保守兜底与已知边界

`gameTime` 变化会使缓存重建，因此游戏循环中跨 tick 发生、但没有显式挂点的写入不会跨 tick 复用旧分量。

仍存在一个理论边界：同一 `gameTime` 内，测试或外部脚本绕过全部生产函数直接修改 `grid[k].type/bridge/build` 或 `b.progress`，且没有调用 `invalidateWalkConnectivity()`。生产代码的已知拓扑入口均已挂失效；测试可显式调用：

```js
sim.invalidateWalkConnectivity('test-external-mutation');
```

`p2.reachability.invalidate()` 是同一入口的测试开关。

## 4. 对拍测试

新增：

```text
tests/reachability-connectivity.mjs
```

覆盖：

1. 随机水、岩、桥、建筑、越界格与重复候选；
2. 随机起点，以及带/不带 `accept`、`extraCostOf` 的组合；
3. 显式水墙：右侧候选被剪、全部不可达时提前 `null`；
4. 真实 `finishRoadTile()` 架桥、`removeRoadTile()` 拆桥；
5. 真实 `removeBoulder()` 清石；
6. `placeBuilding()` 施工占用、真实 `stepWorld()` 完工、`demolishBuildingCore()` 拆除；
7. 保存/读档后恢复水墙与桥状态；
8. `site !== null` 的穿自家工地特例绕过剪枝；
9. 开关、统计字段和默认值。

每个随机场景都分别运行新实现与 `setPruneDisabled(true)` 的旧实现，逐点比较：

- `path`；
- `pathCost`；
- 选中候选的 `x/z/key/id/store/extra`；
- `null`；
- `accept` 回调收到的目标顺序。

运行命令：

```bash
node build.mjs
node tests/reachability-connectivity.mjs
node tests/path-priority.mjs
node tests/dispatch-cache-parity.mjs
node tests/building-access.mjs
node tests/scale.mjs
node tests/core.mjs
```

本工作树实测结果：

```text
reachability connectivity: 6 tests passed
PATH-PRIORITY 3/3
DISPATCH-CACHE-PARITY OK
BUILDING-ACCESS-CONTRACTS 8/8
scale.mjs: exit 0
CORE SUMMARY: 523/523 passed; booted 421 fresh sims
```

## 5. 基准

统一串行命令：

```bash
flock /tmp/frosthold-perf-bench.lock -c "node build.mjs && \
node experiments/perf/idle-retry-probe.mjs \
  --pops=1000 --seconds=2 --staff=raised --size=128 \
  --out=experiments/fixtures/perf-r3-2027-01-02/after-1000-128-raised-2s.json"
```

改前/改后使用同一组参数；探针额外输出 `reachabilityStats`。改前探针没有该统计字段，因此改前剪枝数记为“未采集（旧实现不剪枝）”，外部 `reachableApproach/findPath` 计数仍可直接比较。

### 5.1 1000 人 / 128² / raised / 2s

| 指标 | 改前 | 改后 |
|---|---:|---:|
| firstTickMs | 135,012.3 | 14,458.0 |
| totalMs | 136,394.2 | 15,865.1 |
| perTickMs（40 ticks 平均） | 3,409.855 | 396.628 |
| p95TickMs | 66.614 | 68.389 |
| 第 1 秒桶 ms | 135,756.2 | 15,205.4 |
| 第 2 秒桶 ms | 638.0 | 659.7 |
| reachableApproach | 39,166 | 39,166 |
| findPath | 91 | 91 |
| saveDigest | `54d4e2ae632a705e` | `54d4e2ae632a705e` |

改后剪枝统计：

```json
{
  "calls": 39166,
  "siteCalls": 0,
  "legacyCalls": 0,
  "candidateInputs": 20659,
  "candidateGoals": 20659,
  "prunedGoals": 4335,
  "earlyNullAfterPrune": 4222,
  "componentBuilds": 9,
  "invalidations": 552,
  "lastComponentCount": 13,
  "lastWalkableCells": 13085,
  "lastLargestComponentCells": 13071,
  "lastLargestComponentRatio": 0.9989300726022162
}
```

按候选输入出现次数计算，剪枝率为 `4335 / 20659 = 20.98%`；提前返回 `null` 为 `4222 / 39166` 次 reachable 调用。注意 `candidateInputs` 只统计非空候选循环中的输入，空候选列表不进入该分母。

### 5.2 1000 人 / 128² / default / completeAll=1 / 2s

| 指标 | 改前 | 改后 |
|---|---:|---:|
| firstTickMs | 6,795.6 | 6,450.6 |
| totalMs | 9,315.0 | 8,688.3 |
| perTickMs | 232.875 | 217.207 |
| p95TickMs | 146.421 | 108.627 |
| 第 1 秒桶 ms | 8,028.8 | 7,549.7 |
| 第 2 秒桶 ms | 1,286.2 | 1,138.6 |
| reachableApproach | 424 | 424 |
| findPath | 437 | 437 |
| saveDigest | `5186ef0aedebe234` | `5186ef0aedebe234` |

改后剪枝统计：

```json
{
  "calls": 424,
  "candidateInputs": 3911,
  "candidateGoals": 3911,
  "prunedGoals": 37,
  "earlyNullAfterPrune": 0,
  "componentBuilds": 10,
  "lastComponentCount": 13,
  "lastWalkableCells": 13085,
  "lastLargestComponentCells": 13071,
  "lastLargestComponentRatio": 0.9989300726022162
}
```

剪枝率 `37 / 3911 = 0.95%`。

### 5.3 500 人 / 64² / default / 30s

| 指标 | 改前 | 改后 |
|---|---:|---:|
| firstTickMs | 758.9 | 733.9 |
| totalMs | 13,895.8 | 14,062.8 |
| perTickMs | 23.160 | 23.438 |
| p95TickMs | 27.996 | 28.597 |
| reachableApproach | 358 | 358 |
| findPath | 1,137 | 1,137 |
| saveDigest | `229e0d18a65894b7` | `229e0d18a65894b7` |

改后剪枝统计：

```json
{
  "calls": 358,
  "candidateInputs": 3560,
  "candidateGoals": 3560,
  "prunedGoals": 20,
  "earlyNullAfterPrune": 0,
  "componentBuilds": 112,
  "lastComponentCount": 5,
  "lastWalkableCells": 2664,
  "lastLargestComponentCells": 2658,
  "lastLargestComponentRatio": 0.9977477477477478
}
```

剪枝率 `20 / 3560 = 0.56%`。总耗时约高 1.2%，属于单次运行噪声；稳态 p95 也基本持平，没有出现回退。

### 5.4 如何理解“几乎单一连通分量”

128² 压力地图的最后一次标签统计为 13 个分量、13,085 个可走格，最大分量 13,071 格，占可走格的 `99.893%`；64² 场景也有 `99.775%` 集中在最大分量。

因此本优化不是“地图被切成大量区域”的结构性收益。raised 场景的收益来自大量重复候选调用命中少量不可达孤立格/特殊占用格：候选输入按出现次数统计，4,335 次 goal 被剪、4,222 次调用可直接提前 `null`，避免首 tick 对完整起点分量反复跑 Dijkstra。稳态每秒耗时没有明显下降，也符合“首 tick 一次性大量失败搜索”的特征。

## 6. 风险与边界

1. **site 特例**：`site !== null` 时施工队可穿过自家未完工 footprint，通行图随 site 变化。R3 不做分量剪枝，直接保留旧实现；测试覆盖。
2. **动态 lane**：`buildingLane()` 只在完工后改变，因此完成分支必须失效；旋转改变布局，也已失效。升级不改 canonical type/rot，当前不需要额外挂点。
3. **直接外部写状态**：若测试/调试代码绕过全部生产函数直接改 tile 或 `b.progress`，需调用 `p2.reachability.invalidate()`；`gameTime` 跨 tick 会自动重建，但同一 tick 内的裸写不会被时间变化发现。
4. **候选去重与副作用**：剪枝只删除不可能到达的 goal，不改变 Map 顺序、accept 调用顺序或 extraCostOf 评分。新增随机对拍和既有路径/调度/建筑入口测试均通过。
5. **统计口径**：`prunedGoals` 是候选输入出现次数，不是唯一格数；同一不可达格可能被多个村民、多个候选对象重复统计。
6. **基准噪声**：每组仅串行跑一次；500 人 30 秒场景改后总耗时高约 1.2%，p95 差异在噪声范围内。raised 的首 tick 大幅改善与相同 saveDigest、相同调用计数、核心 523 项测试通过相互印证，但仍建议后续用多轮基准确认绝对值。

## 7. 复现

```bash
cd /home/user/frosthold/_worktrees/perf-r3
node build.mjs

node tests/reachability-connectivity.mjs
node tests/path-priority.mjs
node tests/dispatch-cache-parity.mjs
node tests/building-access.mjs
node tests/core.mjs

flock /tmp/frosthold-perf-bench.lock -c 'node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=2 --staff=raised --size=128 --out=experiments/fixtures/perf-r3-2027-01-02/after-1000-128-raised-2s.json'
```

改前/改后 JSON 与运行日志保存在：

```text
experiments/fixtures/perf-r3-2027-01-02/
```
