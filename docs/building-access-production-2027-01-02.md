# 建筑空间交互面进入生产层（2027-01-02）

## 问题

上一轮 `074ae41` 把方向性交互收敛到共享边界几何，但仍在 `experiments/` 层，且有四个实际问题：

1. 实验 D 模式先对全部 preferred 候选求最近路径，再加 penalty 比较；同组入口成本不同时可能错过最低 `pathCost + penalty` 的候选。
2. 同一格的多个角色共享 `Math.min(penalty)`，工人入口与货物入口成本不同时会丢信息。
3. D 模式允许 fallback 时从未匹配的整圈外部边界选点，等于让 penalty 把实墙/未声明面变成昂贵入口。
4. 生产 `buildingApproach` 仍对所有边缘一视同仁；实验层又复制了一套 `floor` 占地推导。工业仓库原型只有一个正面停靠格，无法表达宽装卸面的并行吞吐能力。

## 改法

### 生产层

- 新增 `src/10b-building-access.js`（位于 buildings 子树之后、`11-p2-hooks.js` 之前）：
  - `buildingAccessBoundaryCells` 直接调用生产 `footprintCells()` 求 ∂F，不再维护第二套占地公式（P0）。
  - `buildingAccessRawCells` 把建筑定义 `accessPoints` 的局部点按 `meshOffset` + Three.js Y 轴旋转 + 双轴吸附落到 ∂F；同格保留 `rules: [{role, penalty}]`，同角色重复取最小值，不同角色分别保留（修复问题 2）。
  - `buildingAccessCells(b, purpose)` 只返回声明且匹配用途的格，并带该用途的 `penalty`；`worker`、`input`、`output`、`storage` 及 `cargo` 兼容组由 `matchAccessPurpose` 决定。
  - `buildingAccessFacts(b, purpose)` 只包含几何 + 地形 `walkable`，不含工位占用和路径成本，供后续预览/GameAPI 复用。
  - `buildingAccessChoose` 只从声明格中筛 `freeStation` 可用候选，再按每个候选自己的 `pathCost + penalty` 选择；未声明的外部边界永远不会成为候选（修复问题 1、3）。penalty 在读取时夹到非负。
- `src/40-pathfinding.js`：
  - `reachableApproach(v, candidates, site, accept, scoreOf)` 增加可选 `scoreOf`；有 `scoreOf` 时继续搜索直到剩余 open 的最小 g 已经大于当前最佳总分，并按候选自己的分数选优；返回对象继续 spread 候选字段，`penalty` 等不会丢失。无 `scoreOf` 时保持原行为（返回最近可达目标）。
  - 原 `buildingApproach` 主体拆为 `buildingLegacyApproach(b,v)`；新 `buildingApproach(b,v,purpose)` 对声明了 `accessPoints` 的建筑走 `buildingAccessChoose`，否则调用旧实现。未声明入口的建筑行为不变（P1）。
- 水磨（P2 首个生产接入）在 `10b` 中声明真实服务面：正面 `+Z` 为 `worker/input/output` 优先面（penalty 0），另外三面作为建筑明确允许的现场作业面（penalty 2），保留旧世界任意朝向可达性，但不再有“未声明边界”入口。
- 生产调用点逐处标注用途：
  - `src/12c-building-buffers.js`：原料补料/住宅燃料 `'input'`；从粮仓取面粉 `'storage'`。
  - `src/42-harvest.js`：食物/面粉交付的 `dest` 与 `mill` 均为 `'input'`。
  - `src/45-villager-ai.js`：上工与田地床位 `'worker'`。
  - `src/49-economy.js`：向水磨送原粮 `'input'`。

### 实验层与仓库原型

- `experiments/access-point-patch.mjs` 删除自己的 `footprintSet/rawCells/facts` 副本，直接委托生产 `buildingAccessBoundaryCells/Cells/Facts`；D 模式也改为逐候选 `pathCost + penalty` 比较；A 模式显式调用 `buildingLegacyApproach`，保持旧实验语义。
- `experiments/warehouse-prototype-runtime.js` 默认仓库声明为 3×3 正面三个 `storage` 停靠点（`x=-1,0,1, z=1.5`），用声明式数据表达并行装卸面；仓库原型原有 A/B/C/D 实验仍通过 `accessPointPatch` 覆盖单点参数，因此旧短实验 `G5` 的单入口对照仍可复现。

### 测试与选测

- 新增 `tests/building-access.mjs`（5 个生产夹具）：边界与用途/惩罚、`reachableApproach` 保留 penalty 与逐候选加权、同格角色分惩罚、阻挡后不越权 fallback 与事实纯净、3×3 宽面三停靠点。
- `tools/test-matrix.json` 新增 `building-access` 组（生产夹具 + 实验自测 + 仓库原型测试），并把 `src/10b-building-access.js`、实验访问/仓库补丁与 `40-pathfinding.js` 等变更映射到该组；`tools/test-plan.mjs` 增加对应回执校验。

## 实际结果

- `node tests/building-access.mjs`：`BUILDING-ACCESS-CONTRACTS 5/5`。
- `node experiments/access-point-selftest.mjs`：`ACCESS-POINT SELFTEST 7/7`（A1–A7）。
- `node tests/warehouse-prototype.mjs`：机制测试通过（含共享边界四边）。
- `node experiments/access-short-experiment.mjs`：G1 `9/9`、G4 `5/5`；G2/G3/G5 的交付量、单位人秒、等待、停靠格与兜底次数与上一轮逐项一致；合并全部上游提交后输出 JSON 与 `/tmp/access-short-new.json` 逐字节相同。
- `node tests/economy-conservation.mjs --quick`：`70/70 passed`（43 boots）。
- 相关回归：`path-priority 3/3`、`site-spatial-facts 3/3`、`production-facts 7/7`、`production-readiness 10/10`、`depot-wide-guard 4/4`、`depot-ring 12/12`、`demolition-rule 6/6`、`housing-info 6/6`、`production-target-projection 3/3`、`forest-space-index 4/4`、`challenge-contracts 6/6`、`test-plan 67/67`。
- `node tests/core.mjs --parallel-core`：`CORE SUMMARY: 527/527 passed`（425 fresh sims，171811 ms）。
- `node build.mjs --check`：87 个模块一致（1,067,710 字节）。

### 与上游合并后的 core 基线（含一处上游回归修复）

- 首次合并上游道路/性能提交后，完整 core 为 `526/527 passed`，唯一失败为 T8.3（采集小屋附近森林砍光后仍有 `job=gather`，`noGatherJobs:false`）。
- 为区分来源，在独立 worktree 检出干净 `origin/main`（`dd7d0e6`，不含本分支任何改动）后重新构建并运行 `node tests/core.mjs --only=T8.3`：同样 `65/66`、`noGatherJobs:false`，确认失败来自上游而非本轮生产访问接线。此前摘要中 33449e1 的 T0.1/共享耕地/GA18 等失败已由上游提交修复。
- 根因：上游 `4ea35d9` 在 `toolWorkReady` 为 false 且 `v.wait>0` 时直接 `continue` 以保留已付部分工时；采集中途森林被砍光后 `toolWorkReady` 恒为 false，worker 永远停在 `working`，既不会触发 `gatherWork` 的退岗也不会再产出。
- 修复提交 `111fde5`：仅当采集中且附近森林已不在（`!gatherForestOk(job)`）时，即使有部分工时也直接 `releaseVillager`；配额耗尽、成品满仓与其他工种缺料仍保留部分工时。修复后 T8.3 通过，`production-readiness 10/10` 保持通过。

## 复现

```bash
cd /home/user/frosthold
node build.mjs
node build.mjs --check
node tests/building-access.mjs
node experiments/access-point-selftest.mjs
node tests/warehouse-prototype.mjs
node experiments/access-short-experiment.mjs --out=/tmp/access-short.json
node tests/economy-conservation.mjs --quick
node tests/test-plan.mjs
node tests/production-readiness.mjs
node tests/core.mjs --parallel-core
```

## 需要重点审查/未解决风险

- **生产工业仓库尚不存在**：`warehouse` 仍只在 `experiments/warehouse-prototype-*.js` 内存原型中；本次只让原型消费生产边界几何并声明三停靠宽面，尚未做正式建筑注册、模型、持久化、拆建与造价。
- **P3 未做 UI 接线**：生产 `buildingAccessFacts` 已可供未来旋转预览、入口标记、阻挡原因和 GameAPI 共享事实使用，但本提交没有改 HUD/预览/GameAPI 公共方法，也没有浏览器视觉审查。
- **P4 未做**：粮仓/市集/住宅等仍未声明入口（保持旧行为）；装卸工位竞争与排队预约未引入。
- **水磨三面 fallback 是设计假设**：当前假设除正面门外另外三面可作为现场作业面并带 penalty 2，尚需美术/动画确认哪些墙面真的允许交互；penalty 是初始数据，不是经济平衡结论。
- **工位占用仍是瞬时 `freeStation`**：没有队列或预约，并行搬运工在同一时刻选择时仍可能竞争同一停靠格；本轮保持现有行为。
- **多用途同格 min 规则**：同一格同一角色多次声明取最小 penalty；不同角色分别保留。若未来同一角色需要按来源区分成本，需要把规则 key 从 role 扩展到访问类型/来源。
- **`reachableApproach` 加权模式搜索范围**：带不同 penalty 时不会在第一个目标弹出时停止，可能多探索 open 中 g 小于最佳总分的节点；当前候选格数量很小（水磨 8 格、仓库 12 格），未观察到性能回退，但未做长局 profiling。
