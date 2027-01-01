# Frosthold 模拟引擎 CPU 性能研究（2027-01-02）

## 结论先行

- **耗时确实在模拟引擎，不在实验脚手架。** 一年 wh60 推进（7200 tick）中，`advance → stepWorld` 占 86.9%，实验循环里的 `observe()` 占 7.1%，boot/setup/collect 合计不足 2%。
- **基线热点（f4c274d）**：① 空闲村民选任务 → `offerPickup → pickupRoute → findPath` 的 A* 排序/Map/Set 开销（self 20.0% / inclusive 23.1%）；② 林业候选扫描（`forestryCandidates` inclusive 12.9%）；③ 实验循环每步两次 `api.observe()` 只为读 `.time`（inclusive 7.1%）。
- **研究期间主线并行合入了同方向优化**：`3e9bf4a`（A* 二叉堆 + dense grid 存储）、`58f4b88`（`lumberApproach` 候选复用）、`cb2abac`（实验脚本 `--opt=pathHeap`，但不改默认循环）。本分支最初 rebase 到 `4774e5e`，随后再 rebase 到 `33449e1`（后者新增 productionTargets 投影优化，互不冲突），**不重复提交**已合入的 pathfinding 与候选复用改动，只保留两个仍未覆盖的增量：
  1. `src/45-villager-ai.js`：`forestryCandidates` 只扫描 `FORESTRY_RADIUS` 外接矩形内的树和网格（保留原遍历顺序与 `forestRange` 精确判定）；`forestryWorkSummary` 复用同一 `raw`。
  2. `experiments/warehouse-experiment.mjs`：推进循环使用 `advance()` 返回的 `result.time`，去掉每步两次 `observe()`。
- **最终增量实测（当前主线 4774e5e → 本提交，1 年 wh60，seed77，ABBA 各 2 次）**：进程 user CPU 中位 **23.01 s → 21.15 s（-8.1%）**，wall 中位 **16.88 s → 15.30 s（-9.4%）**。
- **历史参考（不可全部归因本提交）**：研究起点 f4c274d 到 rebase 前三项候选合并版，1 年 wh60 wall 中位 **19.26 s → 14.39 s（-25.3%）**；其中包含后来主线合入的 A* 堆、林业候选复用等优化贡献。
- **语义验证通过**：1 年结束 `GameSnapshot` SHA-256 与 `sim.save()` SHA-256 与当前主线完全一致；实验输出 JSON 除计时字段外逐字段一致；4 年 baseline/wh60 对照在 58f4b88 基底的候选版上已与既有报告 JSON 逐字段一致（当前主线已包含其中 pathfinding/候选复用改动，最终小增量以 1 年完整快照哈希 + 回归测试验证）。
- 没有新增独立模拟引擎、降 tick 频率、性能门禁或性能管理框架。

## 基准条件与复现

| 项目 | 值 |
|---|---|
| 运行环境 | Node **v22.24.0**；Linux，4 vCPU（Intel Xeon Platinum 8457C），云主机 |
| 世界与快照 | `experiments/fixtures/warehouse-fixture-seed77-12y.json`；seed77，t=4320；地图 **22×22** |
| 实验 | `warehouse-experiment.mjs --years=1 --arms=wh60`：360 游戏秒、7200 tick、72 次 `advance(5)` |
| 初始状态 | 32 人、59 座建筑；两座 watch `(2,-10)`、`(9,-3)`，`(5,-6)` 免费 seed 容量 60 仓库；启用 labor/building labor ledger + 只读运输探针 |
| 1 年终点 | t=4680，32 人，62 建筑；当前主线与分支 final 一致 |
| 当前验证时点 | 主线 `33449e1`；分支 `exp/sim-profile`（A/B 计时在 `4774e5e` 上完成；rebase 到 `33449e1` 后已复验 1 年快照哈希、输出与测试） |

```bash
# 1 年 wh60 计时（无 profiler）
node experiments/warehouse-experiment.mjs \
  --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json \
  --years=1 --arms=wh60 --out=/tmp/wh60-1y.json
# 真实 CPU 采样（500us）
node --cpu-prof --cpu-prof-interval=500 --cpu-prof-dir=/tmp --cpu-prof-name=wh60-1y.cpuprofile \
  experiments/warehouse-experiment.mjs \
  --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json \
  --years=1 --arms=wh60 --out=/tmp/wh60-1y.json
# 构建一致性 / 回归
node build.mjs --check
node tests/forestry-stump-priority.mjs
node tests/forestry-managed-slots.mjs
node tests/warehouse-prototype.mjs
node tests/work-progress.mjs
node tests/persistence-robustness.mjs
node tests/equivalence.mjs
node tests/path-priority.mjs
```

> CPU profile 可用 Chrome DevTools JavaScript Profiler 打开，或按 `nodes[].callFrame` + `samples`/`timeDeltas` 汇总 self/inclusive。无 profiler 对照在主线构建 `/tmp/fh-main`（origin/main）与分支工作区之间 ABBA 交替执行，并用 bash `time` 记录进程 user CPU 秒，减少云主机负载对 wall 的干扰。

## 基线 CPU 热点（f4c274d，一年 wh60，总采样 20,662 ms / 34,264 样本）

### Self time Top 15

| 排名 | 函数 | self ms | self % | inclusive ms | inclusive % |
|---:|---|---:|---:|---:|---:|
| 1 | `findPath` | 4129.6 | 19.99% | 4764.7 | 23.06% |
| 2 | `stepVillagers` | 1974.6 | 9.56% | 15259.8 | 73.85% |
| 3 | `forestRange` | 876.2 | 4.24% | 1369.0 | 6.63% |
| 4 | `stepWorld` | 683.1 | 3.31% | 17962.4 | 86.93% |
| 5 | GC | 589.2 | 2.85% | 589.2 | 2.85% |
| 6 | `forestTask` | 409.2 | 1.98% | 1743.3 | 8.44% |
| 7 | `syncVillagerInstance` | 354.4 | 1.71% | 503.3 | 2.44% |
| 8 | `add`（林业候选回调） | 350.4 | 1.70% | 2027.6 | 9.81% |
| 9 | `reachableApproach` | 325.3 | 1.57% | 501.7 | 2.43% |
| 10 | `forestryCandidates` 的 `grid.forEach` 回调 | 307.8 | 1.49% | 1613.1 | 7.81% |
| 11 | `buildingInputTotal` | 292.0 | 1.41% | 292.0 | 1.41% |
| 12 | `moveAlongPath` | 287.3 | 1.39% | 345.6 | 1.67% |
| 13 | `walkable` | 250.1 | 1.21% | 286.4 | 1.39% |
| 14 | `findPath` 内 `open.sort` 比较器 | 247.3 | 1.20% | 247.3 | 1.20% |
| 15 | `p2ToolPosts` | 236.2 | 1.14% | 554.8 | 2.68% |

### Inclusive time Top 15（引擎函数）

| 排名 | 函数 | inclusive ms | inclusive % |
|---:|---|---:|---:|
| 1 | `gameApiExecute` | 18049.2 | 87.35% |
| 2 | `advance` | 18044.7 | 87.33% |
| 3 | `stepWorld` | 17962.4 | 86.93% |
| 4 | `stepVillagers` | 15259.8 | 73.85% |
| 5 | `assignIdle` | 10011.7 | 48.45% |
| 6 | `chooseIdleTask` | 10000.7 | 48.40% |
| 7 | `offerPickup` | 4920.6 | 23.81% |
| 8 | `urgent` | 4805.4 | 23.26% |
| 9 | `findPath` | 4764.7 | 23.06% |
| 10 | `pickupRoute` | 4750.7 | 22.99% |
| 11 | `assignProduction` | 3651.2 | 17.67% |
| 12 | `production` | 3645.4 | 17.64% |
| 13 | `forestryCandidates` | 2657.6 | 12.86% |
| 14 | `lumberApproach` | 2529.6 | 12.24% |
| 15 | `add` | 2042.3 | 9.88% |

紧邻其后：`gameApiReadFarmCache` 2013.2 ms / 9.74%、`observe` 1477.0 ms / 7.15%、`gameApiObserve` 1475.9 ms / 7.14%、`forestryPlan` 1411.8 ms / 6.83%。

### 调用关系与源码级原因

```
stepWorld (86.9%)
 ├─ stepVillagers (73.9%)
 │   ├─ assignIdle → chooseIdleTask → urgent → offerPickup → pickupRoute → findPath (23.1%)
 │   │      └─ findPath: 每轮 open.sort + shift + Map/Set + 节点对象分配
 │   └─ assignProduction → production → lumberApproach → forestryPlan/forestryCandidates
 │          └─ forestTask/forestRange/add: 每次扫描全部 treePositions + 整张 grid
 └─ runArm → observe (7.1%): 实验循环每步两次，仅读取 .time
```

- `findPath` 被空闲村民每个 tick 的 `urgent` 搬运尝试高频调用；每轮 `open.sort((a,b)=>a.f-b.f)` + `shift()` + `Map/Set` 带来 O(E log E) 排序和对象分配（典型 A* 复杂度取决于搜索节点数，这里每 tick × 32 人 × 多次尝试放大）。
- `forestryCandidates` 每次对全部树木与 `GRID_W×GRID_H` 网格调用 `add` → `forestTask` → `forestRange`，但 `forestRange` 只接受半径 `FORESTRY_RADIUS=4.8` 内的点；`lumberApproach` 原本还会调用两次（上游 `58f4b88` 已复用单次结果）。
- `observe()` 构造全量经营投影（人口、库存、生产、建筑、挑战、诊断等）；实验推进只需要时间，`advance()` 的 `result.time` 已给出权威四舍五入时间。

## 优化机会评估与落地

| 机会 | 基线实测占比/潜力 | 语义风险 | 决策 |
|---|---|---:|---|
| A* 二叉堆 + dense grid 存储，保持 `(f, 插入序)` 稳定顺序 | self 20.0%，incl 23.1% | 低 | 主线 `3e9bf4a` 已合入；本提交不重复修改 |
| 林业候选按半径外接框裁剪（保留 `forestRange` 精确判定与遍历顺序） | 林业相关 13~20% incl；当前小增量约 -2~3% CPU | 低 | **本提交落地** |
| `forestryWorkSummary` 复用同一 `raw` | 面板/API 摘要路径 | 低 | **本提交落地** |
| 实验循环用 `advance().result.time` 替代两次 `observe()` | observe 7.1% | 低（仅实验脚手架） | **本提交落地** |
| `lumberApproach` 候选复用 | 16% 量级（基线双扫描） | 低 | 主线 `58f4b88` 已合入 |
| `reachableApproach` 改堆/typed array | inclusive ~2.4% | 中低（多目标提前返回顺序敏感） | 暂不做 |
| 按 tick 缓存 `productionTargets` / `stockReached` | inclusive 5~6% | 中（tick 内资源/认领/仓容会变化） | 暂不做，需先定义失效契约 |
| 无头模式跳过视觉同步 | inclusive ~2.4% | 中（需保持回放一致） | 暂不做 |
| 降 tick 频率 / 独立快速模拟器 | — | 高/很高 | 明确不做 |

## 本提交改动（重点审查位置）

### 1. `src/45-villager-ai.js`

- 在 `forestryCandidates` 进入循环前，按 `FORESTRY_RADIUS` 和格心公式 `wx = x - HALF_W + .5` 算出 `[minX,maxX]×[minZ,maxZ]` 窗口（带 floor/ceil 余量并 clamp 到地图）。
- 树数组先按 `|p.x-bx|<R && |p.z-bz|<R` 作必要条件过滤，再走原 `add/forestTask/forestRange`；网格用 `z` 外层、`x` 内层遍历窗口，保持原 `grid.forEach` 的 cell 升序；`occupied` 补种占用只统计窗口内未移除树（按格计数）。
- `forestryWorkSummary` 先算一次 `raw=forestryCandidates(...)`，再传给 `forestryPlan(b,null,true,raw)`。
- **审查重点**：窗口边界公式与 22×22 边缘格/靠地图边界建筑；`occupied` 窗口计数是否与全图计数在补种占用上等价；`forestryWorkSummary` 字段与调度同一口径。

### 2. `experiments/warehouse-experiment.mjs`

- `runArm` 推进循环从 `t=start.time` 起步，每次 `api.advance(step)` 后用 `r.result?.time` 更新 `t`（并断言有限），不再用 `api.observe().time` 作为循环条件和步长来源；`start` 与最终 `final=api.observe()` 保持原口径。
- 仅改实验脚本，不改 `GameAPI.observe` 契约；`--opt=pathHeap` 等已有参数保持不变。

## 结果与验证

### 当前主线 vs 本提交（1 年 wh60，seed77，ABBA 各 2 次）

| 指标 | 主线 4774e5e（对照时点） | 本提交 | 变化 |
|---|---:|---:|---:|
| user CPU（bash time，两次） | 23.16 / 22.87 s | 20.78 / 21.51 s | **-8.1%**（中位 23.01→21.15） |
| wall（bash time，两次） | 16.99 / 16.78 s | 15.04 / 15.56 s | **-9.4%**（中位 16.88→15.30） |
| 最终食物 / 木材 | 336.39 / 185 | 336.39 / 185 | 一致 |

- 实验输出 JSON（动作日志、最终资源/建筑/运输人秒/仓库统计/ledger 事件/flow）除 `wallMs`/`phaseMs` 外与主线逐字段一致。
- 历史参考：f4c274d 起点 → rebase 前三项候选合并版，1 年 wh60 wall 中位 19.26 s → 14.39 s（-25.3%），其中含主线后续合入的 A* 堆与林业复用；当前主线已自带这些优化，本提交只计算剩余增量。

### 快照、存档与 4 年对照

- 1 年结束完整 `GameSnapshot` 捕获（含 RNG、建筑/树木/批次/村民任务/路径/计时器）SHA-256：主线与分支均为 `1d166dbf1aad7ec44e4d7bf3821f1c4c952b1c3a144c292373dbc7ae002f6780`，**一致**。
- `sim.save()` 序列化 SHA-256：均为 `b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b`，**一致**。
- 4 年 baseline+wh60 对照在 58f4b88 基底的候选版上运行：baseline wall 63.07 s、wh60 wall 56.18 s；忽略计时字段后与 `frosthold-play/warehouse-experiment-4y-2027-01-02.json` 的 baseline/wh60 逐字段一致（baseline 工业产出/输入/建材 10575.95/947.05/124.95、食物 416.89、木 370；wh60 8450.60/1042.55/139.15、食物 446.39、木 276+仓库 60=336）。
- 当前分支在 rebase 到 4774e5e 后已重新通过 1 年完整快照哈希、输出 JSON 对比和上述测试；随后 rebase 到 33449e1（生产目标投影优化），在 33449e1 上复验 1 年完整快照/存档哈希一致、林业/仓库/等价性/production-target-projection 测试通过；主线新增的并行改动未再重跑 4 年。

### 回归测试

- 通过：`node build.mjs --check`（86 模块一致）；`forestry-stump-priority.mjs` 5/5；`forestry-managed-slots.mjs` 6/6；`warehouse-prototype.mjs` 全部通过；`work-progress.mjs` 8/8；`persistence-robustness.mjs` 14/14；`equivalence.mjs` exit 0；`path-priority.mjs` 3/3（主线测试）。
- 既有失败（在未修改 `origin/main` 构建上同测复现，非本提交引入）：`tests/snapshot.mjs` 9/11（SN4/SN9）；`tests/core.mjs` 共享农田/房屋放置阶段中止及 T0.1 等；`tests/ai-view.mjs`；`tests/game-api.mjs` GA22 CLI；`tests/economy-ledger-snapshot.mjs`；`tests/material-conservation.mjs` 26/27。

## 风险与未解决项

- `forestryCandidates` 窗口裁剪依赖 `FORESTRY_RADIUS` 与格坐标约定 `wx = x - HALF_W + .5`；若以后改半径公式、格尺寸或裁剪常量，必须同步复核窗口边界。当前只实测 22×22 seed77；建议未来补大图/小图边界测试。窗口只作必要条件裁剪，`forestRange` 仍做最终精确判定。
- `occupied` 只统计窗口内未移除树：依赖“补种占用只可能由窗口内树产生”的不变量；若改为跨建筑共享占用或更大种植范围，需要重新验证。
- 实验循环改为信任 `advance().result.time`：如果未来 `advance` 返回值不带有限 `time`，断言会显式失败（不会静默降级）。
- 剩余最大热点仍是 `findPath`（主线 3e9bf4a 后仍为 A* 搜索），以及 `reachableApproach`、`productionTargets/stockReached` 等中风险项；本轮未继续做。
- 性能数字来自单一 4 vCPU 云主机和单一快照，宿主机负载会造成 wall 波动；已用 user CPU 与 ABBA 降低误判，但跨机器绝对耗时会有差异。

## 文件清单

- `src/45-villager-ai.js`：林业候选窗口裁剪 + `forestryWorkSummary` 单次 `raw` 复用。
- `experiments/warehouse-experiment.mjs`：推进循环改用 `advance().result.time`。
- `docs/warehouse-perf-study-2027-01-02.md`：本报告。
- 未提交任何 pathfinding 改动（由主线 `3e9bf4a` 提供）。
