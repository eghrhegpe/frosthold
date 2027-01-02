# Frosthold 性能研究 → 架构收敛交接（2027-01-02）

本交接对应“性能研究已足够，按架构收敛顺序实施”的收口。基线是
`origin/main` 的 `754e808`（已含步骤 1 与步骤 3），本轮步骤 2 在
`exp/perf-b-local-invalidation-2027-01-02` 完成。

## 一、已完成与合入顺序

| 步骤 | 内容 | 提交 / 分支 | 文档 / 证据 |
|---|---|---|---|
| 1 | 统一仓储事实与预留聚合：工业堆场预留从逐仓扫描改为持久聚合索引，接入 `buildStorageFacts`、物资契约、多仓枚举与失效点 | `52385c1`（`exp/perf-ab-storage-cache-2027-01-02` 合入 main） | `docs/perf-a-warehouse-reserved-index-2027-01-02.md`；`tests/warehouse-reserved-index.mjs`；`experiments/fixtures/perf-ab-2027-01-02/` |
| 2 | 局部失效与认领板：R5 `pickupEligibleLots` 在认领/预留白名单内保留共享板，增量移除 + 保守仓容复核/回退 | 本分支 `exp/perf-b-local-invalidation-2027-01-02`（基线 `754e808`） | `docs/perf-b-pickup-board-2027-01-02.md`；`tests/pickup-board-local-invalidation.mjs`；`experiments/fixtures/perf-b-2027-01-02/` |
| 3 | 林业与入口寻路复用：单次 `forestryPlan` 内复用空间覆盖集合与成熟计数，不缓存路径选择/不改作业优先级；typed Dijkstra 实验无稳定收益已回退 | `754e808`（`exp/perf-c-forestry-2027-01-02` 合入 main） | `docs/perf-c-forestry-path-2027-01-02.md`；`tests/forestry-coverage-parity.mjs`；`experiments/fixtures/perf-c-2027-01-02/` |
| 4 | 专业物流玩法：列为统一底座完成后的后续事项，本轮不新增机制（见下节） | — | 本文档 |
| 5 | 测试分层与可复现性能基线：写入本文档（见下节） | — | 本文档 |

### 关键契约（后续改动必须遵守）

- **A 工业仓预留索引**：任何新增修改工业批次 `store/reserved` 或批量替换
  `groundLots` 的路径，必须调用 `industrialReservedIndexRemoveLot/AddLot/Invalidate`；
  否则持久聚合索引失配。`reservedTotal` 的 `except` 仅在 `except` 真正属于该仓
  `lots` 集合时扣除。
- **B 认领板白名单**：只有 `reserveLot`、`reserveLot.worker`、`reserveFoodStore`、
  `industrialWarehouse.bindDestination` 保留 `pickupEligible:*`；其余 dirty 整表清空。
  新增写点默认清空；若要进白名单必须补齐“板移除 + 容量复核”并有对拍/负控测试。
- **C 林业复用**：只在单次 `forestryPlan` 内复用覆盖几何与成熟数；不跨调用缓存
  `lumberApproach`，不合并四类候选池，不改变站位、认领、`treeId/planting` 回写、
  `forestCutSpend()` 或采伐额度。`p2.forestry.spatialCoverage` 可关闭回退。
- **共同约束**：不改变经济规则、生产配方、岗位优先级、派工顺序、路径选择、存档结果；
  讨论中的技术建议不等于实施授权；改变核心契约先独立实验并等确认。

## 二、后续物流玩法（统一底座完成后再做，本轮不实现）

以下只作为后续事项记录，不在本轮新增功能机制或经济规则：

- 小推车（搬运工具/载体升级）
- 批量运输（批量任务与运力合并）
- 市集配送（区域配送路线/需求聚合）
- 林边集材小屋（林业空间组织与集材节点）
- 装卸粮仓（粮食装/卸节点与容量吞吐）

建筑美术与非物流机制升级可以独立并行，但不应借用本轮性能提交夹带玩法改动。

## 三、测试分层与验证规模规则

日常开发不要重复跑长实验；只有阶段验收或专项性能验收才跑 500–1000 人矩阵。

| 层级 | 规模 | 适用时机 | 验证重点 |
|---|---|---|---|
| 日常开发 | 5–16 人 / 建筑升级 | 每次小改、单测/局部回归 | 逻辑、建筑升级、存档兼容；优先跑受影响测试与 `core` |
| 功能合入 | 32–53 人真实经济与物资守恒 | 合入 main 前 | 完整经营、真实库存/预留守恒、缓存开关对拍、存档摘要一致 |
| 阶段验收 | 50–100 人 | 阶段收口 | 规模行为与经济稳定性，不替代日常测试 |
| 专项性能验收 | 500–1000 人 W/P/S 压力矩阵 | 仅性能专项/架构收口 | 首 tick、稳态、扫描元素数、重建次数；必须 flock 串行 |

### 常用验证命令（在对应 worktree 根目录，先 `node build.mjs`）

```bash
# 日常 / 合入门槛（按改动范围选择；完整 core 约 2 分钟）
node build.mjs
node tests/pickup-board-local-invalidation.mjs
node tests/warehouse-reserved-index.mjs
node tests/idle-task-availability.mjs
node tests/dispatch-cache-parity.mjs
node tests/storage-facts-shared.mjs
node tests/industrial-warehouse.mjs
node tests/reserved-food-aggregate.mjs
node tests/production-facts.mjs
node tests/building-access.mjs
node tests/forestry-coverage-parity.mjs
node tests/core.mjs

# 阶段/专项性能验收（4 核机器必须串行，更新源码后必须重新 build）
flock -x /tmp/frosthold-perf-bench.lock -c \
  'node experiments/perf/p2-s8-dirty-audit.mjs --scenario=S8 --mode=default --out=/tmp/s8.json'
flock -x /tmp/frosthold-perf-bench.lock -c \
  'node experiments/perf/w-real-warehouse-probe.mjs --point=W4 --out=/tmp/w4.json'
flock -x /tmp/frosthold-perf-bench.lock -c \
  'node experiments/perf/p1-first-tick-profile.mjs --forest-off --out=/tmp/p1-off.json'
```

### 可复现基线与摘要

所有基准数据保存于 `experiments/fixtures/`，重跑前确认当前 worktree 已经
`node build.mjs`，且不要在并行负载下比较单次墙钟；重基准请用
`/tmp/frosthold-perf-bench.lock` 串行。

- **S8（seed77 / 500 人 / 64² / 1000 注入批次 / 30s）**：
  - 基线 `754e808`：digest `cbb41750b65639ad`，total 26,611.82 ms，
    `storageCanStoreLot` 353,296，`hasRoom` 351,169，`pickupEligible` 重扫 926 次。
  - B 局部失效：digest `cbb41750b65639ad`，total 18,949.88 ms，
    `storageCanStoreLot` 23,254，`hasRoom` 21,127，`pickupEligible` 重扫 96 次。
  - 夹具：`experiments/fixtures/perf-b-2027-01-02/`。
- **W4（500 人 / 64² 合法经营 W 压力）**：
  - 最新 `fb87348` 源码基线 vs A：`saveDigest=70b84c62775bd7f6`（一致），
    `reservedMs` 155.98→36.75、`roomMs` 253.36→139.36，`factBuilds` 560 不变。
  - 夹具：`experiments/fixtures/perf-ab-2027-01-02/`；细节见 A 文档。
- **P1 林业（seed77 / 1000 人 / 128² / raised）**：
  - C 开/关 digest：1 tick `1ea514481afad5f5`，2 秒/40 tick `d0811859709c2f80`；
    `forestryPlan` 嵌套耗时 12,646.6→455.8 ms，总模拟 34,127.7→16,236.4 ms。
  - 夹具：`experiments/fixtures/perf-c-2027-01-02/`；细节见 C 文档。
- **已知基线遗留**：`tests/core.mjs` 在 `754e808` 上为 **523/524**，唯一失败
  `T12.9 market 的通用小屋是显式注册：getBuildingModel("market") === genericBuildingModel`
  由 `8b0f1e4` 引起，与性能改动无关；不要把它误判为本轮回归，也不要为本轮性能提交
  掩盖或修改它。

## 四、未解决风险 / 后续跟进

1. **B 容量复核为保守充分条件**：余量不足会退化为重建；若后续想跨 tick 复用认领板，
   需要完整依赖图（道路、建筑、清理、批次位置、季节、active/options、仓容版本），
   不能直接把当前 tick 内白名单扩大。
2. **A 工业预留浮点口径**：`reservedTotal` 用聚合总数减 `except` 预留理论上存在
   1 ULP 差异风险；现有对拍/摘要未出现，后续如出现需改成精确按仓列表排除。
3. **`p2.food.add` 缓存时序（基线既有）**：直接调用时先 dirty 再查缓存仓容、最后
   更新账本；若同一 tick 内后续没有 dirty，`storageFacts` 可能保留旧库存。
   正常 `finishLot` 末尾有 `leaveLot` dirty。该问题不属于 B 引入，后续单独实验治理。
4. **C 收益集中在首派工同步林业扫描**：稳态 p95 无明显收益；不要外推为长期稳态收益。
5. **typed Dijkstra 实验**：随机对拍与开关 digest 通过但无稳定墙钟收益，已回退，
   `src/40-pathfinding.js` 无改动；不要把它随本次合入生产。
