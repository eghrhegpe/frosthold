# F3 36×36 寻路调用来源与重复率诊断（20 秒窗口，2027-01-02）

## 问题

上一轮固定 20 秒窗口测得 57,811 次 `findPath`（32 名居民、平均每游戏秒 2,891 次；全部成功、0 空路径），但没定位调用者。本轮先不改生产代码，也不做全局路径缓存，只用只读探针追踪每次 `findPath` 的调用栈、规范化起终点、拓扑 epoch、同 tick 重复与最终采用情况。

## 方法

脚本：`experiments/perf/f3-path-callers.mjs`

- 复用 F3 36×36 合法 32 人存档（`fixtures/wilderness/f3-mid719-32.json`，seed 719，t=9150），固定 `api.advance(20)`。
- 在内存中包裹 `findPath`、`reserveLot`、`stockpileApproach`（不改 `src/`/构建产物）：捕获 `Error` 栈顶前三帧；统计调用数、成功/空路径、路径总格数、`findPath` 探针耗时；按 `(walkConnectivityEpoch,startCell,targetCell)` 的精确唯一查询数、重复率、同 tick 重复率、同起点多终点/同终点多起点比例；记录 `reserveLot` 成功/失败与 `stockpileApproach` 返回 null 的次数。
- 规范化：起点/终点按 `floor(x+HALF_W)` 夹到地图格；同 tick 以 `round(gameTime*100)` 为键。

复现：

```bash
node experiments/perf/f3-path-callers.mjs --seconds=20 \
  --out=experiments/fixtures/perf-f3-path-callers/summary.json
```

## 实际结果

| 指标 | 数值 |
| --- | ---: |
| `findPath` 调用 / 成功 / 空路径 | 57,811 / 57,811 / 0 |
| 路径总格数 | 1,498,071 |
| `findPath` 探针累计耗时 | 17,103.1 ms（总推进 23,206 ms；探针含栈捕获开销） |
| 调用者：`pickupRoute < offerPickupScan < offerPickup` | 57,664（99.75%） |
| 调用者：`stepVillagersImpl`（空闲闲逛） | 147（0.25%） |
| 精确唯一查询 `(epoch,start,target)` | 324 |
| 精确重复调用 | 57,487（重复率 99.44%） |
| 忽略 epoch 的 `(start,target)` 唯一对 | 324（跨窗口全部重复出现在同拓扑内） |
| 同 tick 重复调用 | 56,192（97.20%） |
| 同起点多终点调用占比 | 99.99%（57,807/57,811） |
| 同终点多起点调用占比 | 100% |
| 涉及起点格 / 终点格 | 10 / 50 |
| `pickupRoute` 后 `reserveLot` 调用 | 57,664 |
| `reserveLot` 成功 / 失败 | 21 / 57,643 |
| `reserveLot` 失败分类 | `food:unclaimed` 57,643 |
| `stockpileApproach` 调用 / 返回 null | 57,678 / 57,643 |
| 路径最终采用率（成功认领 / 全部 findPath） | 21 / 57,811 ≈ 0.036% |

## 根因

57,811 次搜索中 **99.75% 不是居民移动，而是地面食物批次的候选评估**：

1. `chooseIdleTask` 的 `urgent` / `haul` 任务遍历共享 `groundLots`，对每个候选批次调用 `offerPickupScan`；循环里先调用 `pickupRoute(v,l)` 算出完整 A* 路径，再调用 `reserveLot(v,l,ap.path)` 尝试认领。
2. `reserveLot` 对食物批次需要先通过 `stockpileApproach({x:l.x,z:l.z,lot:l})` 找到可交付的仓/堆场站位；本次窗口里 `stockpileApproach` 在 57,643 次调用中返回 null，导致 `reserveLot` 失败。
3. 于是路径被计算出来后直接丢弃，批次仍未被认领，下一名空闲居民/下一个 tick 又对同一批 50 个终点和 10 个起点重复计算。57,664 次候选中只有 21 次真正认领成功，99.96% 的 `pickupRoute` 路径没有被采用。
4. 同 tick 重复率 97.20%、精确重复率 99.44%，说明“精确路径缓存”虽然可能减少计算，但更根本的浪费是**在没有确认可交付目的地的提前下先算 A***；仅缓存路径而不修正调用顺序，仍会在每次评估中做大量无用的缓存查询/失效管理。

## 结论与建议

- 不优先做全局路径缓存，也不重复已冻结的反向岗位匹配实验。
- 第一优先级应是“先确认候选批次是否值得算路径”：在 `offerPickupScan` / `pickupRoute` 之前复用或先求 `stockpileApproach` 可交付性，避免为无法入库的候选批次计算完整路径；可先把该条件作为实验补丁验证搜索调用数和行为是否等价。
- 第二优先级才是对真实保留的搜索（本窗口只有约 21 次认领 + 147 次闲逛）做搜索常数优化；本轮 B 专项实验说明朴素 Generation Stamp/紧凑堆并不自动更快，需按实测决定。
- 本诊断只覆盖 `findPath` 直接调用；经 `reachableApproachPruned` 多目标 Dijkstra 的派工评估不在 57,811 计数内，后续若要完整优化派工搜索，需要同样统计其调用来源与失败率。

## 未解决风险

- 单存档、单 20 秒窗口、单机器；探针捕获调用栈改变了绝对耗时（但调用计数/重复率/认领数不受影响）。
- `stockpileApproach` 返回 null 的具体原因是候选交付站位全被占、无可达格还是仓容判定，未在本探针中细分；下一轮可用短窗口包装 `stockpileApproach` 的 `freeStation`/`reachableApproach` 分支确认。
- 21 次认领成功 vs 57,811 次调用是本窗口观测值，不代表所有时间窗都有相同失败率。
