# P4-C：林业覆盖/成熟计数复用与入口寻路探索

日期：2027-01-02  
分支：`exp/perf-c-forestry-2027-01-02`  
基线：`25bb3ec`（`perf-main` / `main`）

本轮只改 `src/45-villager-ai.js`、P1 实验采集脚本、新增林业对拍测试和文档；**没有改 `src/40-pathfinding.js`、`src/49-economy.js`、`src/26-industrial-warehouse.js`、`src/35-hud.js`、`src/42-harvest.js`、`src/12c-building-buffers.js`**。最终生产改动只有林业单次规划内的空间覆盖/成熟计数复用。

## 1. 结论

`forestryPlan` 原来对每个候选树遍历全部 `buildings`；某栋小屋第一次需要成熟数时，又从 `treePositions` 全量扫描并逐棵调用 `forestRange`。在 1000 人 / 128² / raised 首 tick，400 次 `forestryPlan` 中只有 100 次进入采伐额度判断，但这 100 次触发了大量全树扫描。

C 阶段把**同一 `forestryPlan` 内、同一组预留树和同一林业状态**下的“小屋覆盖树集合 + 排除预留后的成熟数”缓存为临时 `Map`：

- 覆盖几何仍由 `forestRange(b,id)` 判定；
- 成熟数仍排除 `reserved`、`removedForest`、`stumps`；
- 每棵候选树仍逐栋检查覆盖小屋和 `reserve`；
- 不缓存整个 `lumberApproach` 返回值，不合并四类候选池，不改变站位、`treeId/planting` 回写、`forestCutSpend()` 扣额度、认领、树桩/幼苗/新种植位优先级。

真实 P1 夹具（seed77、1000 人、128²、raised、`completeAll=0`）同进程顺序配对：

| 口径 | 空间覆盖开 | 空间覆盖关（原扫描） |
|---|---:|---:|
| 1 tick 首 tick 墙钟（计时组） | 16,849.4 ms | 25,463.6 ms |
| `forestryPlan` 嵌套计时 | **455.8 ms** | **12,646.6 ms** |
| `forestryPlan` 调用 | 400 | 400 |
| 进入 token≥1 的规划 | 100 | 100 |
| 覆盖小屋构建次数 / 覆盖树检查 | 740 / 48,018 | 0 / 0 |
| 1 tick saveDigest | `1ea514481afad5f5` | `1ea514481afad5f5` |

2 秒 / 40 tick 配对：

| 口径 | 空间覆盖开 | 空间覆盖关 |
|---|---:|---:|
| 首 tick | 13,940.4 ms | 32,073.6 ms |
| 总模拟 | **16,236.4 ms** | **34,127.7 ms** |
| 平均 tick | 405.909 ms | 853.194 ms |
| 首 tick 后 p95 | 142.404 ms | 127.299 ms |
| `forestryPlan` 首 tick 嵌套计时 | 383.6 ms | 18,170.4 ms |
| 40 tick saveDigest | `d0811859709c2f80` | `d0811859709c2f80` |

p95 是剔除最大首 tick 后的稳态分位，两者都在百毫秒级，说明收益集中在首派工同步扫描；不能外推为长期稳态持续收益。机器上还有其他并行任务，绝对墙钟会波动，但 `forestryPlan` 嵌套计时和同 seed digest 配对更直接。

## 2. 实现与失效边界

新增内部函数：

- `forestRangeTreeIds(b)`：复用 `forestCandidateIndex()` 的行桶和半径包围盒，只返回 `forestRange(b,id)` 为真的树。
- `forestMatureCountInRange(reserved,rangeIds)`：按原条件跳过预留、移除、树桩和无 `cell` 记录。
- `forestCoverageEntry(b,reserved,cache)`：生成当前 plan 的 `{ids,set,mature}`。
- `forestTreeAllowedInPlan(treeId,exclude,reserved,cache)`：保留原 `forestTreeAllowed` 的逐小屋覆盖、`selfCounts` 扣减和 `reserve` 判定。

`forestryPlan(b,exclude=null,readOnly=false,candidates=null)` 的关键分支：

```js
if (tokens >= 1) {
  if (p2.forestry.spatialCoverage !== false) {
    const coverage = new Map();
    for (const t of raw.cut) {
      if (forestTreeAllowedInPlan(t.id, exclude, reserved, coverage)) {
        allowedCuts.add(t.id);
      }
    }
  } else {
    const matureByHut = new Map();
    for (const t of raw.cut) {
      if (forestTreeAllowed(t.id, exclude, reserved, matureByHut)) {
        allowedCuts.add(t.id);
      }
    }
  }
}
```

开关和统计：

```js
p2.forestry.spatialCoverage = true;
p2.forestry.setSpatialCoverage(enabled);
p2.forestry.stats = {
  plans, spatialPlans, legacyPlans,
  coverageBuilds, coverageTreeChecks
};
```

安全边界：

1. **缓存只存在于一次 `forestryPlan` 调用内**。不同村民的 claims、树桩、采伐、补种、建筑选项、季节和拓扑变化都会产生新的 `reserved` 或新 plan，不跨调用复用。
2. 不缓存 `lumberApproach` 的最终路由、站位、`treeId`、`planting`、路径或 `forestCutSpend()` 副作用。
3. 不合并 own claim / stump / mature cut / new planting 四个池；`lumberApproach` 的排序、filter、`reachableApproach` accept 回调保持原样。
4. 外部仍可调用原 `forestTreeAllowed(treeId,exclude,reserved,matureByHut)`，其全树扫描实现未删除；`forestryPlan` 关闭空间开关时也走原路径。
5. `readOnly=true` 的面板/摘要仍使用 `forestCutTokensPreview()`，不推进 `forestCutClock`，不扣 token。

## 3. 随机对拍

新增 `tests/forestry-coverage-parity.mjs`：

- 400 个随机世界状态迭代；
- 每次随机保留树集合、树桩、预留数量、reserve、额外重叠采伐小屋、小屋 active/forestCut 状态和在途 claims；
- 共 560 个“小屋 × 状态”比较；
- 对每个小屋分别运行空间版和 legacy 版只读 `forestryPlan`；
- 比较 `mature`、`cutAllowed`、`tokens`、排序后的 `allowedCuts`。

结果：

```json
{
  "ok": true,
  "checks": 560,
  "iterations": 400,
  "stats": {
    "plans": 1088,
    "spatialPlans": 520,
    "legacyPlans": 520,
    "coverageBuilds": 678,
    "coverageTreeChecks": 19174
  }
}
```

既有林业/派工回归也通过：

- `tests/forestry-stump-priority.mjs`：5/5；
- `tests/forestry-managed-slots.mjs`：6/6；
- `tests/forest-range-center.mjs`：通过；
- `tests/forest-space-index.mjs`：4/4；
- `tests/lumber-speed.mjs`：12/12；
- `tests/core.mjs`：**524/524**；
- `tests/dispatch-cache-parity.mjs`：通过；
- `tests/job-candidate-prune.mjs`：12/12；
- `tests/reachability-connectivity.mjs`：6/6；
- `tests/reserved-food-aggregate.mjs`：6/6；
- `tests/idle-task-availability.mjs`：15 checks；
- `tests/industrial-warehouse.mjs`：通过；
- `tests/balance-contracts.mjs`：10/10。

## 4. 入口寻路探索：不建议合入

本轮也实现过一版严格语义的 typed-array/stamp/双数组二叉堆搜索，作为 `reachableApproachPruned` 的可选路径。随机对拍过程中先抓到并修复了两个堆实现问题：

1. 上滤结束时错误写回原始洞下标；
2. 下滤的 break 条件曾把“当前节点小于子节点”的比较方向写反。

修复后，3000 次随机地图/候选/`accept`/`extraCostOf` 对拍、既有 R3/R4 测试和真实 P1 首 tick digest 均一致。但真实 1000 人夹具中：

- 首 tick 只有 1010 次成功 Dijkstra，另有 2948 次在 R3 分量剪枝后提前 null；
- 两次独立进程墙钟受同机负载影响较大，未形成稳定、可重复的耗时收益；
- typed 实现增加全局 scratch、stamp、堆数组和开关维护成本。

因此最终**回退 `src/40-pathfinding.js` 实验改动**，不把无明确收益的代码留在生产分支。该方向若未来继续，应先在独占机器上做同进程多轮 A/B、成功搜索分布统计和 128² 微基准；本轮不声称路径优化有生产收益。

## 5. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-c
node build.mjs

# 林业空间覆盖随机对拍
node tests/forestry-coverage-parity.mjs

# P1 1 tick：默认空间覆盖
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p1-first-tick-profile.mjs --ticks=1 \
    --out=experiments/fixtures/perf-c-2027-01-02/forest-timing-on.json"

# P1 1 tick：关闭空间覆盖，走原 forestTreeAllowed/matureByHut
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p1-first-tick-profile.mjs --ticks=1 --forest-off \
    --out=experiments/fixtures/perf-c-2027-01-02/forest-timing-off.json"

# P1 2 秒 / 40 tick
flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p1-first-tick-profile.mjs --seconds=2 \
    --out=experiments/fixtures/perf-c-2027-01-02/forest-spatial-2s-on.json"

flock /tmp/frosthold-perf-bench.lock -c \
  "node experiments/perf/p1-first-tick-profile.mjs --seconds=2 --forest-off \
    --out=experiments/fixtures/perf-c-2027-01-02/forest-spatial-2s-off.json"
```

原始 JSON 位于：

- `experiments/fixtures/perf-c-2027-01-02/forest-timing-on.json`
- `experiments/fixtures/perf-c-2027-01-02/forest-timing-off.json`
- `experiments/fixtures/perf-c-2027-01-02/forest-spatial-on.json`
- `experiments/fixtures/perf-c-2027-01-02/forest-spatial-off.json`
- `experiments/fixtures/perf-c-2027-01-02/forest-spatial-2s-on.json`
- `experiments/fixtures/perf-c-2027-01-02/forest-spatial-2s-off.json`

## 6. 风险与后续

- 本优化只减少同一 `forestryPlan` 内的重复半径扫描和成熟计数；若未来允许跨 plan 缓存覆盖几何，必须额外覆盖道路、建筑、清理、树位置、建筑选项、`active/progress`、季节和存档恢复，并建立明确失效版本。当前选择不做跨调用缓存，因此没有这类陈旧缓存风险。
- 真实收益集中在首 tick 高并发派工；稳态调用稀疏，不应把 12.6s→0.46s 外推到长期模拟。
- `forestryPlan` 的 `tokens` 在非只读真实派工中会推进 `forestCutClock`/扣额度；本优化没有改变该副作用，测试主要使用 `readOnly=true`，真实派工 digest 由 P1 同种子对拍覆盖。
- 若主代理同时修改仓储/失效链路，合并时只需保留 `p2.forestry.stats`、`setSpatialCoverage` 和 `forestryPlan` 分支；不要把仓储缓存失效与林业覆盖缓存绑定。
