# F3 36×36 findPath 搜索工作区与紧凑堆实验（20 秒窗口，2027-01-02）

## 问题

上一轮在 F3 合法 32 人存档 20 秒窗口内测得 57,811 次 `findPath`、11,013,198 次开放表 push / 8,635,107 次 pop，且每次搜索都重新分配 `came/cost/closed`（36×36=1296 格，约 16.8KB/次，累计约 929MiB 分配）并创建约 190 个堆节点对象。本轮在合并最新主线后，分别验证 Generation Stamp 搜索工作区复用、紧凑 TypedArray 稳定堆及两者联合，是否在保持行为完全等价的同时降低耗时。

## 方法

脚本：`experiments/perf/f3-search-opt.mjs`

- 固定窗口与输入：F3 36×36 合法 32 人存档（`f3-mid719-32.json`，seed 719，t=9150），`api.advance(20)`；每个变体均先经 `makeF3SourcePatch(36)` 还原存档对应世界，再在内存中替换 `findPath`，不修改 `src/` 或构建产物。
- 四个变体：
  - `baseline`：原 `findPath` 与 `pathOpenQueue`。
  - `workspace`：Generation Stamp 复用 `came/cost/closed` 数组（戳记数组 + 每次搜索 generation 自增，处理尺寸变化与溢出）。
  - `heap`：稳定最小堆替换为 4 条并行 TypedArray（格子编号 Int32、g/f Float64、插入序 Uint32），保留原 `(f,order)` 稳定 tie-break、东/西/南/北邻居顺序与 Float64 成本；状态放在 IIFE 闭包内。
  - `workspace+heap`：两者联合，同样放在同一 IIFE 闭包。
- 每个变体分别跑 `--probe=off`（不注入探针，只测无探针墙钟耗时）与 `--probe=on`（包裹 `findPath`/`pathOpenQueue`/`walkBlockReason`/`reachableApproach` 记录计数）。
- **重要实现记录**：第一版把工作区数组与堆数组放在模块顶层 `var`，在 Node 的 `vm.Script` 经典脚本宿主下这些变成全局对象属性查找，导致 `workspace` 慢约 35%、`heap` 慢约 4 倍；改为 IIFE 闭包局部变量后（贴近浏览器 ES module 模块作用域）恢复并超过基线。这说明本实验测到的负/正结果都强依赖热状态是否被 V8 当作局部闭包变量优化，不能把顶层全局变量版本当作 TypedArray 的结论。

复现：

```bash
node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=off \
  --out=experiments/fixtures/perf-f3-search-opt/baseline-off.json
node experiments/perf/f3-search-opt.mjs --variant=workspace --probe=off --out=...
node experiments/perf/f3-search-opt.mjs --variant=heap --probe=off --out=...
node experiments/perf/f3-search-opt.mjs --variant=workspace+heap --probe=off --out=...
# 将 --probe=off 换成 --probe=on 复现探针计数版
```

## 实际结果

20 秒固定窗口，单次运行（同一构建/同一存档；不同变体快照与状态摘要完全一致）：

| 变体 | 无探针 advance (20s) | 无探针总墙钟 | 有探针 advance | 有探针 `findPath` 累计耗时 |
| --- | ---: | ---: | ---: | ---: |
| baseline | 20,397 ms | 20,722 ms | 21,118 ms | 15,506.4 ms |
| workspace | 20,813 ms（+2.0%） | 21,154 ms | 21,073 ms | 15,406.9 ms（−0.6%） |
| heap | 17,129 ms（−16.0%） | 17,479 ms | 18,019 ms | 12,336.3 ms（−20.4%） |
| workspace+heap | 17,121 ms（−16.1%） | 17,493 ms | 17,193 ms | 11,781.5 ms（−24.0%） |

行为等价与探针计数（四个变体完全一致）：

| 指标 | 值 |
| --- | ---: |
| `findPath` 调用 / 成功 / 空路径 | 57,811 / 57,811 / 0 |
| 路径总格数 | 1,498,071 |
| 总堆 push / pop | 11,013,198 / 8,635,107 |
| 每次 `findPath` 平均 push / pop | 190.5 / 149.4 |
| `walkBlockReason` 调用 | 35,372,160 |
| `reachableApproach` 调用 | 115,356 |
| 去掉 `savedAt` 的快照 SHA-256 | `06ac7084d07bf4f52667ff017dae6a0970e2d3886d7113cc4bfea82ea8ec27c7` |
| 状态摘要 SHA-256 | `e8cb0e2e1bd2ca3607c26b0c503b4de193c0395a887c178e2faed35fa0967c6c` |

说明：`heap` / `workspace+heap` 中 `openQueuePushes` 降为 19,249（仅剩 `reachableApproach` 仍使用 `pathOpenQueue`），其余堆 push/pop 由紧凑数组堆完成，总量与 baseline 完全一致（10,993,949 次 findPath 堆 push + 19,249 次可达性堆 push）。因此 `heapPushes`/`heapPops` 总字段仍为 11,013,198 / 8,635,107。

## 结论

1. **行为等价已验证**：四个变体的快照 SHA、状态摘要 SHA、调用数、成功/空路径、路径格数、堆 push/pop、`walkBlockReason` 与 `reachableApproach` 计数全部一致。
2. **紧凑数组堆是主要收益**：单独 `heap` 让无探针 advance 从 20.40 秒降到 17.13 秒（约 −16%），`findPath` 探针耗时 −20.4%；联合 `workspace+heap` 约 −16% 总推进、`findPath` 探针 −24.0%。
3. **Generation Stamp 工作区单独没有稳定收益**：`workspace` 无探针 advance +2.0%、有探针 `findPath` −0.6%，基本持平略慢；说明在 1296 格小地图上，基准 `.fill()` 的原生清零成本远小于每邻居增加的两个戳记数组比较/读取分支。联合版本主要收益来自紧凑堆，工作区复用没有额外可测收益。
4. **不建议直接把 workspace 单独合入生产**；若后续推进寻路优化，优先考虑紧凑堆（并把热状态放闭包/局部作用域），但必须注意本结果是单存档 20 秒窗口，真正的最大收益仍在 A 专项发现的“57,643 次路径算出后被 `stockpileApproach` 丢弃”，应先修调用顺序，否则只优化单次搜索常数仍有 99.9% 的无效工作量。

## 未解决风险

- 单存档、单窗口、单次运行；绝对耗时受机器负载影响，需多轮中位数复核。
- 紧凑堆只在 `findPath` 替换，`reachableApproachPruned` 仍使用对象堆与 `Map/Set`，未在 B 中改动。
- 闭包版把数组容量按搜索增长；最大容量/重置/重入行为只在 36×36 单线程窗口验证，若未来合入生产需补尺寸变化、搜索重入、戳记溢出与读档测试。
- 本实验只改实验脚本内存源码，未修改 `src/` 生产实现；合并前需重新核对最新 `src/40-pathfinding.js`（2027-01-02 主线已含供热修复对 40 的改动）。
