# P4 算法验证：源点距离场与反向批量场

日期：2027-01-02  
分支：`exp/perf-p4-2027-01-02`  
基线：`4e9e7e8`（`perf-main` / `main`）

本轮只在 `experiments/perf/`、`experiments/fixtures/perf-p4-2027-01-02/` 和本文档中验证；**没有修改 `src/`、生产调用方或既有测试语义**。实验通过 `sourcePatch` 风格的运行时注入包装原始函数，不把原型接入默认路径。

## 1. 生产语义与复用机会

`src/40-pathfinding.js` 中当前调用链是：

- `reachableApproach(v,candidates,site,accept,extraCostOf)`（`src/40-pathfinding.js:187`）维护调用/站点统计。
- `site !== null`，或 R3 剪枝开关被外部关闭时，直接进入 `reachableApproachLegacy`（`src/40-pathfinding.js:196`）。
- 否则进入 `reachableApproachPruned`（`src/40-pathfinding.js:233`）：
  1. 候选按 `cell key` 去重，重复 key 由后一个候选覆盖；
  2. 起点经 `nearestWalkableCell` 修正；
  3. 用 `ensureWalkConnectivity()` 的四邻接分量标签剔除异分量候选；
  4. 多目标 Dijkstra 按固定邻居顺序 `[东,西,南,北]` 松弛；
  5. 进入邻居格的边权是 `travelCost(grid[k])`；
  6. 等距不更新，依赖 `pathOpenQueue` 的插入顺序保持稳定 tie；
  7. 无 `extraCostOf` 时，第一次弹出合法目标即返回；有非负 `extraCostOf` 时继续搜索，并用 `best.score` 提前终止。

R3 的连通性缓存不是永久拓扑版本：`ensureWalkConnectivity()` 同时要求 `epoch` 和 `gameTime` 匹配（`src/40-pathfinding.js:136`）。`invalidateWalkConnectivity()` 会推进 epoch、清空连通缓存和 R4 工位索引；但 `stepWorld` 推进时间时也会保守重建（`src/40-pathfinding.js:66-70`、`93-99`、`136-140`）。因此“跨 tick 复用”不能只凭地图格子没变，还必须证明所有影响通行/边权的写入都已失效，并且跨 tick 期间没有依赖额外成本或过滤条件。

真实查询形状（见第 5 节）显示：1000 人 raised 场景的路径查询高度集中在首 tick/首派工，而 500 人 64² 稳态 20 秒只有 191 次调用。源点场的主要潜在收益是“同一 `start cell + 拓扑/时间 + 边权` 下，多组候选反复查询”，而不是减少稳态下的单次路径长度。

## 2. 原型 A：源点距离场缓存

实现位于 `experiments/perf/p4-distance-field.mjs` 的 `P4_RUNTIME_SOURCE`。

### 2.1 数据结构

每个源点场包含：

- `dist: Float64Array(N)`：到每个格子的最短进入代价，初值 `Infinity`；
- `came: Int32Array(N)`：最短路径父格，初值 `-1`；
- `rank: Int32Array(N)`：Dijkstra 实际 `pop` 顺序，未到达为 `-1`；
- `closed: Uint8Array(N)`：等价于原算法的 closed 标记；
- `startKey`、`topology`：缓存键和失效信息；
- `bytes = N * 16`：`dist` 8 字节 + `came` 4 字节 + `rank` 4 字节；`closed` 未计入该估算。

缓存使用 LRU `Map`，默认上限 16 个场；可通过 `globalThis.__p4MaxFields` 调整。128² 单场约 256 KiB（不含 `closed`、Map 键和对象头），LRU16 上限约 4 MiB；LRU128 约 32 MiB。

### 2.2 构建与查询

构建时完全复制原 Dijkstra 的关键顺序：

- 从 `nearestWalkableCell` 后的起点开始；
- 邻居顺序固定为东、西、南、北；
- `ng = n.g + travelCost(grid[k])`；
- 仅在严格 `<` 时更新；
- `pathOpenQueue('g')` 保留同成本插入顺序；
- 每弹出一个格子记录 `rank`。

查询时：

1. 先做候选归一化：`floor(p.x + HALF_W)`、`floor(p.z + HALF_H)`、`passable`、按 cell key 去重并保留最后候选的 `x/z` 与原始字段。
2. 起点不可走或无候选时回退原函数。
3. 用 R3 连通标签确认至少一个候选与起点同分量；若全部异分量，回退原函数，以保留原 R3 统计、提前 null 和对象副作用。
4. 从候选中选择 `rank` 最小的已到达目标。这里不能按候选 Map 插入顺序选择，因为原算法是在 Dijkstra 弹出目标时决定第一个合法目标；`rank` 正是对弹出顺序的记录。
5. 用 `came` 从目标反向重建路径，并返回 `{...candidate, path, pathCost}`。

### 2.3 缓存键与保守回退

严格模式的键为：

```text
GRID_W x GRID_H | e<walkConnectivityEpoch> | r<edgeRevision> | t<gameTime> | startKey
```

其中 `edgeRevision` 是实验包装器额外维护的版本，在 `invalidateWalkConnectivity()` 被调用时递增。默认包含 `gameTime`，因此不会跨 tick 复用；这是当前可证明安全的实验默认值。

另提供显式 `crossTick=true` 模式，去掉 `gameTime`。它只用于测量“假设所有道路、建筑、桥、旅行代价写入都有可靠失效钩子”时的理论命中率，**不能直接进入生产**：当前只包装了已知的 `invalidateWalkConnectivity`，尚未审计并覆盖所有直接修改 `grid`、道路、桥、建筑类型、旅行代价的写入点。

以下情况不使用距离场，直接调用捕获的原始 `reachableApproach`：

- `site !== null`：穿工地特例和 legacy 语义；
- 传入 `accept`：目标合法性和提前终止依赖回调；
- 传入非零 `extraCostOf`：最终选择是 `pathCost + extra` 的全局最优，而不是第一个弹出目标；
- R3 剪枝被禁用：需要回到 legacy/原入口语义；
- 无候选、起点无效、候选均不在同连通分量。

`extraCostOf` 非零时并非理论上永远不能缓存：距离场可以复用 `dist/came`，但必须对每个候选计算附加成本、维护 best score 和提前终止边界，并重新处理浮点容差。本轮没有实现这条扩展路径。

## 3. 原型 B：固定目标集反向距离场

反向场同样在 `p4-distance-field.mjs` 中实现，结构为：

- `dist`：从所有目标反向松弛得到的距离；
- `next`：朝目标方向的下一跳；
- `goalOf`：该格归属的多目标；
- `ambiguous`：反向松弛中出现等代价替代边的标记；
- `goalKeys/goalSet/goals`：候选集合与去重后的目标对象；
- `bytes = N * 17`：`dist` 8 + `next` 4 + `goalOf` 4 + `ambiguous` 1。

### 3.1 边权方向

前向边 `u -> v` 的代价是进入目标格 `v` 的 `travelCost(grid[v])`。因此反向从 `v` 松弛到前驱 `u` 时，当前节点 `v` 的进入代价仍然是 `travelCost(grid[v])`，不能改成 `travelCost(grid[u])`。

### 3.2 为什么不能作为当前算法的逐字段替代品

反向多源 Dijkstra 可以得到“到某个目标的最短距离”，但不能保证复现前向多目标 Dijkstra 的以下选择：

1. **等代价路径的父边/tie 顺序不同**：反向松弛的邻居访问方向、heap 插入顺序和前向不同，即使距离完全相同，路径几何也可能不同。
2. **多目标等距时选中的 goal 不同**：前向算法按起点到目标的弹出顺序决定候选；反向多源初始化和 `goalOf` 传播是另一套 tie 机制。
3. **浮点累加顺序不同**：反向距离沿相反方向累加。本轮输出前已按前向路径的进入格顺序重算 `pathCost`，但这只能修复“路径几何相同、仅累加顺序不同”的成本，不能修复路径或目标本身不同。
4. **候选集合变化**：反向场绑定固定候选集合；同一村民同一 tick 对不同任务类别的候选集通常不同，需要按候选集缓存，键的基数可能很高。
5. **`accept/extra/site` 仍需单独处理**。

因此 `queryReverseSafe()` 默认始终回退原始 `reachableApproach`；`experimental=true` 只允许在没有显式等代价反向边标记时输出原始反向结果，用于测量，不代表已证明等价。

## 4. 随机对拍

可重复脚本：

```bash
cd /home/user/frosthold/_worktrees/perf-p4
node build.mjs
node experiments/perf/p4-distance-field.mjs \
  --mode=random \
  --queries=6000 \
  --out=experiments/fixtures/perf-p4-2027-01-02/random-6000.json
```

随机夹具覆盖：

- 空地、水、岩石、桥；
- 道路、石路、不同旅行代价；
- 可走农田/耕地、建筑占用、巷道；
- 重复候选、越界候选、候选被占用；
- 起点不可走和边界；
- 多连通分量；
- `extraCostOf` 非负附加成本；
- `accept` 过滤；
- `site !== null` 穿工地；
- 随机地图拓扑和候选数量。

比较字段包括 `x`、`z`、完整 `path` 几何、严格相等的 `pathCost`、`key/id/store/extra`，以及 `null`。

### 4.1 结果

6000 次查询、150 张随机地图，无失败：

| 分类 | 数量 |
|---|---:|
| 总查询 | 6000 |
| 无 accept/extra 的 plain 查询（含 site） | 2549 |
| accept 或 extra 过滤查询 | 3451 |
| `site !== null` 查询 | 710 |
| 独立切换 R3 关闭后与 legacy 比较 | 5290 |
| P4 源点场缓存命中/未命中（含额外 legacy 对拍调用） | 2226 / 2226 |

说明：`site` 用例直接比较“P4 外层回退”和当前默认入口；不再在同一次测试序列中先跑默认、再切换 R3 开关，以避免 site 穿工地状态与连通标签重建相互污染。非 site 用例才独立把 R3 剪枝关闭，比较默认 `reachableApproach` 与 `reachableApproachLegacy`，并对纯 plain 查询额外比较 P4 场结果。

### 4.2 反向场分类

同一随机种子下另跑 1200 个固定候选集反向场：

| 反向原始结果 | 数量 | 占比 |
|---|---:|---:|
| 与前向结果完全一致 | 564 | 47.0% |
| 路径几何不一致 | 636 | 53.0% |
| 其中选中目标不一致 | 19 | 1.6% |
| 几何/目标相同、仅浮点累加差异（前向重算后） | 0 | 0.0% |
| safe 模式回退原算法 | 1200 | 100% |

部分路径差异样例保存在 `random-6000.json` 的 `reverseGeometryExamples`。这说明反向场最多适合“粗距离/可达性剪枝”，不能在没有额外 tie 规范化和逐路径校验的情况下替代当前返回对象。

## 5. 性能量化

### 5.1 合成微基准

命令：

```bash
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-distance-field.mjs --mode=bench --out=experiments/fixtures/perf-p4-2027-01-02/bench.json"
```

场景为 24 个随机起点，每个起点 20 组随机候选，2 轮；候选数 32–111，路径长度约 7.9（64²）/14.8（128²）。

| 地图 | 原始平均 | P4 平均（含建场/淘汰） | 首场构建中位 | 缓存查询中位 | 单场内存 |
|---|---:|---:|---:|---:|---:|
| 64² | 0.3388 ms/query | 0.2593 ms/query | 3.537 ms | 0.0073 ms | 64 KiB |
| 128² | 0.6229 ms/query | 1.0121 ms/query | 15.524 ms | 0.0084 ms | 256 KiB |

这里的“P4 平均”把每场首次构建和 LRU16 淘汰摊入。128² 下每个起点只有 20 组候选，而全图构建约 15.5ms，因此没有摊薄；缓存查询本身很快，但不能覆盖建场成本。LRU16 在 128² 最大约 4 MiB，实际抖动还会产生重复全图构建。

反向场构建中位：64² 约 6.687ms，128² 约 24.385ms；单场分别约 68 KiB、272 KiB。当前 safe 查询仍执行原算法，因此该查询耗时不代表反向场命中收益。

### 5.2 1000 人 / 128² / raised 首派工形状

采集命令：

```bash
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-query-shape.mjs --size=128 --pops=1000 --seconds=2 --staff=raised \
    --out=experiments/fixtures/perf-p4-2027-01-02/shape-1000-128-raised-2s.json"
```

结果：

| 指标 | 值 |
|---|---:|
| 总 `reachableApproach` 调用 | 4392 |
| 无 site/accept/extra/R3 关闭的可缓存查询 | 3992 |
| accept 回调查询 | 400 |
| 返回 null | 3625 |
| 连通性失效次数 | 552 |
| 严格 `gameTime + start` 起点键 | 41 |
| 严格理论命中 | 3951 / 3992（98.97%） |
| 跨 tick `epoch + start` 起点键 | 37 |
| 跨 tick 理论命中 | 3955 / 3992（99.07%） |
| 候选数 p50/p90/p95/max/avg | 1 / 1 / 3 / 8 / 1.235 |
| 路径长度 avg/max | 58.632 / 93 |
| 首秒调用 | 4389 |
| 第二秒调用 | 3 |

理论命中率高的原因是首 tick 大量村民集中在相同出生/派工起点，而不是长期稳态每 tick 重复。3625 次 null 中很多会在 R3 分量剪枝后提前返回，P4 为保持统计和语义也会回退原入口，因此“理论候选查询命中”不等于“实际场查询命中”。

LRU16 单跑出现明显抖动：306 次建场、61 次命中、290 次淘汰，建场总耗时约 4.87s；小 LRU 在 41 个交错起点下不成立。

LRU128 同进程配对 A/B（单轮，机器负载可能影响墙钟，只作实验证据）：

```bash
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-real-timing.mjs --mode=both --max-fields=128 \
    --size=128 --pops=1000 --seconds=2 --staff=raised \
    --out=experiments/fixtures/perf-p4-2027-01-02/real-timing-paired-1000-128.json"
```

| 计时口径 | baseline | P4 LRU128 |
|---|---:|---:|
| 模拟墙钟总耗时 | 15345.25 ms | 11511.00 ms |
| 首 tick 墙钟 | 13529.89 ms | 9643.81 ms |
| 平均 tick | 383.63 ms | 287.77 ms |
| 路径函数外层计时 | 8966.31 ms | 5232.18 ms（accept 外层 4420.50 + P4 包装 811.68） |
| P4 建场/场查询/内部 fallback | — | 699.60 / 6.49 / 23.49 ms |
| P4 场统计 | — | 3992 queries，3625 fallback，41 builds，326 hits，41 misses，0 evictions |

其中 accept 的 400 次仍走原路径，约 4.42s；P4 只优化无过滤、无附加成本、无 site 的部分。

第二轮同命令重复运行（`real-timing-paired-1000-128-run2.json`）结果为：

| 计时口径 | baseline | P4 LRU128 |
|---|---:|---:|
| 模拟墙钟总耗时 | 15187.53 ms | 10721.65 ms |
| 首 tick 墙钟 | 13414.80 ms | 9026.62 ms |
| 平均 tick | 379.69 ms | 268.04 ms |
| 路径函数外层计时 | 9014.84 ms | 4852.60 ms（accept 外层 4102.09 + P4 包装 750.51） |
| P4 建场/场查询/内部 fallback | — | 635.16 / 6.76 / 23.71 ms |
| P4 场统计 | — | 3992 queries，3625 fallback，41 builds，326 hits，41 misses，0 evictions |

两轮方向一致：在“首 tick 极端集中 + 足够大 LRU + 非 null 搜索占比高”的形状下，源点场有实测收益；但这不是所有 1000 人稳态的收益承诺，且墙钟仍受同机其他任务和计时包装影响，应在生产前以多轮独占基准和真实浏览器帧级审查复核。

### 5.3 500 人 / 64² / default 稳态

采集命令：

```bash
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-query-shape.mjs --size=64 --pops=500 --seconds=20 --staff=default \
    --out=experiments/fixtures/perf-p4-2027-01-02/shape-500-64-steady-20s.json"
```

| 指标 | 值 |
|---|---:|
| 总调用 | 191 |
| 可缓存 plain 查询 | 121 |
| accept 查询 | 70 |
| null | 6 |
| 连通性失效 | 279 |
| 严格同 tick 起点键/理论命中 | 48 / 73（60.33%） |
| 跨 epoch 起点键/理论命中 | 32 / 89（73.55%） |
| 候选数 avg/p95/max | 6.149 / 8 / 8 |
| 路径长度 avg/p95/max | 19.226 / 37.3 / 41 |
| 首秒调用 | 138 |

配对计时：

```bash
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-real-timing.mjs --mode=both --max-fields=64 \
    --size=64 --pops=500 --seconds=20 --staff=default \
    --out=experiments/fixtures/perf-p4-2027-01-02/real-timing-paired-500-64-steady.json"
```

| 计时口径 | baseline | P4 LRU64 |
|---|---:|---:|
| 模拟墙钟总耗时 | 8429.33 ms | 8224.37 ms |
| 首 tick 墙钟 | 689.12 ms | 622.43 ms |
| 平均 tick | 21.07 ms | 20.56 ms |
| 路径函数外层计时 | 350.81 ms | 341.35 ms（accept 外层 109.02 + P4 232.33） |
| P4 建场/场查询/内部 fallback | — | 180.12 / 1.79 / 0.06 ms |
| P4 场统计 | — | 121 queries，6 fallback，48 builds，67 hits，48 misses，0 evictions |

稳态下调用稀疏、路径较短、首 tick 后每秒多为个位数；48 次全图构建约 180ms，与原路径函数总计时同量级，没有可确认的净收益。

### 5.4 村民级同 tick 复用

`p4-query-shape.mjs` 尝试从 villager 对象读取稳定 id，但当前真实调用上下文没有取到可用 id，采集结果中 `sameVillagerSameTick.keys=0`。因此“同一村民同一 tick 对多类任务重复调用”尚未被真实数据直接证明；现有证据只能按 `start cell + gameTime` 聚合。

## 6. 接入条件与风险

### 6.1 不建议本轮直接进入生产

当前结论是：**算法原型在严格条件下语义等价，但默认生产接入的收益只在极端集中的首派工形状成立；普通稳态调用稀疏，全图构建和 LRU 抖动会抵消收益。** 不建议把无条件源点场缓存合入默认路径。

若后续进入生产，至少需要满足：

1. **只在高复用形状启用**：例如同一 `start + topology` 在一个模拟窗口内达到阈值后才构建，或采用增量/可恢复 Dijkstra，而不是每次未命中都全图扫描。
2. **精确失效**：建立网格通行性、道路/石路/桥、建筑占用、`travelCost`、尺寸和 epoch 的完整版本或变更钩子；未审计所有直接写 `grid` 的路径前，不能去掉 `gameTime` 保守失效。
3. **LRU 与内存上限**：按实际活跃起点和地图尺寸设容量；128² 单场约 256 KiB，LRU128 约 32 MiB，还未计入对象头和 Map 开销。
4. **保留 R3/R4 边界**：R3 分量剪枝、统计、early null、R4 工位索引和批次失效不能被缓存绕过；R4 已减少候选数量时，P4 的边际价值会进一步下降。
5. **过滤和附加成本回退**：`accept`、非零 `extraCostOf`、`site`、R3 disabled 继续走原函数；若要缓存这些场景，需要单独设计候选过滤/评分和提前终止证明。
6. **生产差分测试**：把 6000 次随机对拍固化为可重复测试或实验夹具，并增加拓扑变更、跨 tick、道路成本变更、候选增删、重复 key、浮点成本、R3 开关切换的负控。
7. **真实场景多轮基准**：单轮配对受机器负载影响，应在独占锁和多轮重复后再判断墙钟收益；同时监控建场耗时、命中率、淘汰率、失效次数和内存。

### 6.2 反向场风险

反向场不能保证逐字段等价，主要风险是等距父边、多目标选择、反向浮点累加和候选集绑定。它可以作为后续“固定目标集 + 多次源点查询 + 允许近似/粗剪枝”的独立方向，但在当前要求 `x,z,path,pathCost` 完全一致的派工语义下，不建议作为默认 `reachableApproach` 替代。

### 6.3 与 R3/R4 开关的关系

- R3 解决的是“异分量候选仍参与 Dijkstra”的候选剪枝和连通缓存；P4 不替代 R3，只在 R3 可用且候选全部在同分量时复用搜索结果。
- R4 解决的是工位占用扫描的批次缓存；它不缓存路径距离。P4 与 R4 可以共存，但 P4 必须在拓扑/工位状态变化或批次结束时保守失效。
- 若 R3 关闭、`site !== null`、传入 `accept/extraCostOf`，P4 原型均回退原入口，避免改变现有开关语义。

## 7. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-p4
node build.mjs

# 6000 次随机对拍 + 1200 次反向场分类
node experiments/perf/p4-distance-field.mjs \
  --mode=random \
  --queries=6000 \
  --out=experiments/fixtures/perf-p4-2027-01-02/random-6000.json

# 64²/128² 合成微基准
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-distance-field.mjs --mode=bench \
    --out=experiments/fixtures/perf-p4-2027-01-02/bench.json"

# 1000 人 raised 首派工查询形状
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-query-shape.mjs --size=128 --pops=1000 \
    --seconds=2 --staff=raised \
    --out=experiments/fixtures/perf-p4-2027-01-02/shape-1000-128-raised-2s.json"

# 1000 人 raised 同进程 A/B（LRU128）
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-real-timing.mjs --mode=both --max-fields=128 \
    --size=128 --pops=1000 --seconds=2 --staff=raised \
    --out=experiments/fixtures/perf-p4-2027-01-02/real-timing-paired-1000-128.json"

# 可选：重复一轮，检查同机负载下方向是否稳定
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-real-timing.mjs --mode=both --max-fields=128 \
    --size=128 --pops=1000 --seconds=2 --staff=raised \
    --out=experiments/fixtures/perf-p4-2027-01-02/real-timing-paired-1000-128-run2.json"

# 500 人 64² 稳态查询形状与 A/B
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-query-shape.mjs --size=64 --pops=500 \
    --seconds=20 --staff=default \
    --out=experiments/fixtures/perf-p4-2027-01-02/shape-500-64-steady-20s.json"

flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p4-real-timing.mjs --mode=both --max-fields=64 \
    --size=64 --pops=500 --seconds=20 --staff=default \
    --out=experiments/fixtures/perf-p4-2027-01-02/real-timing-paired-500-64-steady.json"
```

## 8. 结论

- **源点距离场**：严格缓存键、无 `accept/extra/site`、R3 开启且起点有效时，6000 次随机查询与默认/legacy 结果逐字段一致。
- **真实收益边界**：1000 人 raised 首 tick 有高度重复起点，LRU128 配对实验中可缓存路径查询部分明显下降；但 500 人稳态调用稀疏，全图构建成本基本抵消收益，LRU16 还会抖动。
- **反向距离场**：1200 例中仅 564 例与前向结果完全一致，存在路径几何和多目标 tie 差异；当前安全模式全部回退，不建议生产替代。
- **建议**：本轮不修改生产路径、不默认合入。若继续，优先做“达到重复阈值后再建场/增量 Dijkstra”和完整边权/拓扑失效审计，并用真实多轮 A/B 与负控测试决定是否进入生产。
