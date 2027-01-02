# F3 36×36 合法 32 人存档寻路 20 秒窗口对照（2027-01-02）

## 问题

36×36 F3 合法 32 人存档（`experiments/fixtures/wilderness/f3-mid719-32.json`，seed719，t=9150，1749 棵树）每模拟秒成本约 17.7 倍于 22×22 53 人存档，上一轮 CPU profile 显示 `findPath` 占 38.6% 自耗时、寻路/可达性合计约 68%。本轮先核对最新实现，再做固定 20 秒窗口的行为等价优化实验。

## 已核对的现有实现

- `src/40-pathfinding.js` 已具备：`pathOpenQueue` 稳定最小堆（`less` 按 `(score, order)` tie-break）、稠密网格 `Int32Array/Float64Array/Uint8Array` 的 `came/cost/closed`、`buildWalkConnectivity()` 四邻接连通分量缓存、`reachableApproachPruned` 分量预判、`invalidateWalkConnectivity()` 拓扑 epoch。
- 尚未具备：跨调用复用的搜索工作区/戳记数组、按拓扑 epoch 缓存的逐格通行性与移动成本查询、重复路径查询复用。当前 `findPath` 每次仍分配并填满 `came/cost/closed`，邻格循环每次都调用 `walkable → walkBlockReason → buildingLane` 和 `travelCost`。

## 本轮实验

脚本：`experiments/perf/f3-path-window.mjs`

- 固定窗口：同一合法 F3 32 人存档，`api.advance(20)`，seed719，`makeF3SourcePatch(36)`。
- 只读探针：包装 `findPath`、`pathOpenQueue`、`walkBlockReason`、`reachableApproach`，记录调用数、成功/空路径、路径总格数、开放表 push/pop、`findPath` 累计耗时。
- 候选补丁（仅内存实验，不改 `src/`/构建产物）：按 `walkConnectivityEpoch` 缓存逐格 `walkBlockReason==='' `和 `travelCost`（移动成本用 `Float64Array` 保持原数值），开放表、tie-break、邻居顺序、路径重建保持原样。

复现：

```bash
node experiments/perf/f3-path-window.mjs --variant=baseline \
  --out=experiments/fixtures/perf-f3-path-window/baseline.json
node experiments/perf/f3-path-window.mjs --variant=candidate \
  --out=experiments/fixtures/perf-f3-path-window/candidate.json
```

## 实际结果

| 指标 | baseline | candidate |
| --- | ---: | ---: |
| 总墙钟（含启动/快照） | 19.82 秒 | 18.41 秒 |
| `advance(20)` | 19.61 秒 | 18.19 秒 |
| `findPath` 调用 | 57,811 | 57,811 |
| `findPath` 成功 / 空路径 | 57,811 / 0 | 57,811 / 0 |
| 路径总格数 | 1,498,071 | 1,498,071 |
| 开放表 push / pop | 11,013,198 / 8,635,107 | 11,013,198 / 8,635,107 |
| 每次 `findPath` 平均 push / pop | 190.5 / 149.4 | 190.5 / 149.4 |
| `findPath` 累计耗时（探针口径） | 14,732.8 ms | 13,257.4 ms |
| `walkBlockReason` 调用 | 35,372,160 | 1,229,484（−96.5%） |
| 去掉 `savedAt` 的快照 SHA-256 | `06ac7084…` | `06ac7084…`（相同） |
| 状态摘要 SHA-256 | `e8cb0e2e…` | `e8cb0e2e…`（相同） |

结论：

1. **行为等价**：相同 20 秒推进后，探针全部计数一致（调用、成功/空路径、路径总格数、push/pop），且标准化快照哈希逐字节相同；该补丁不改变派工规则。
2. **收益有限**：通行性缓存把 `walkBlockReason` 调用砍掉 96.5%，但总推进只快约 7.2%（`findPath` 约 10.0%，总墙钟约 7.1%）。原因是剩余成本主要在 57,811 次搜索、每次约 190 次堆 push 的对象/堆操作（`less` 单独占 4.3%）与 `findPath` 循环本身，而不是逐格通行性查询。
3. **因此不直接把该补丁合入生产**：约 7% 收益不足以承担全局缓存失效边界的维护风险；先保留可复现实验作为行为等价对照。

## 下一步更有价值的方向

- 优先减少搜索次数：32 人 20 秒内 57,811 次 `findPath`（平均每秒约 2,890 次、每村民每秒约 90 次），先查重复路径查询（同拓扑/同起点终点附近时间窗复用）与失败/短路径调用者，而不是只优化单次搜索常数。
- 单次搜索内层：搜索工作区戳记复用 + 开放表节点池化/紧凑数组堆，避免每次调用分配并填满 17KB 级 typed array 与约 190 个堆对象；本轮已验证缓存版本可作为对照基线。
- 行为验证继续使用本脚本的 `snapshotSHA + stateDigest + probe counts` 四重对照，并补充仓库 `node build.mjs` 后的常规测试。

## 未解决风险

- 20 秒单窗口、单存档、单机器负载；绝对耗时以后需多轮中位数复核。
- 探针本身对 `findPath`/`pathOpenQueue` 的包装有开销，baseline 与 candidate 同口径可比，但不能直接当作无探针绝对性能。
- 候选缓存仅验证了 F3 32 人 20 秒窗口；若未来合入，需覆盖施工完成、道路/桥、拆除、读档、测试直接改格等所有拓扑失效路径。
