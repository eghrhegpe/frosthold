# 建筑交互面语义收敛、预览可见性与 GameAPI 暴露

日期：2027-01-02  
基线：`a9f09d5`（已 rebase 到上游 `1533a11`）

## 问题

上一轮把建筑入口拆成边界、用途、纯几何事实和运行时选择四层后，实际使用中还留下三个语义问题：

1. `penalty` 实际只参与入口选择评分，没有进入村民状态机或劳动统计；实验和旧字段却容易把它误读为真实的侧面装卸工时。
2. `buildingAccessFacts` 用入口映射数量反推 `declared`。建筑声明了 `accessPoints` 但所有入口越界或不在占地边界时，声明本身会被错误折叠成「没有入口定义」；声明、合法映射、可走、可达、当前可用工位没有被分开报告。
3. `reachableApproach` 的第 5 个参数叫 `scoreOf`，但提前终止条件只对「路径成本 + 非负附加成本」成立，并不支持任意评分函数。

同时，入口几何已经进入生产寻路，但玩家预览看不到入口和阻挡原因，GameAPI 也不暴露稳定的事实字段，自动经营和优势图无法复用同一套知识。

## 改法

### 1. 明确偏好与事实字段

`src/10b-building-access.js`：

- 规范字段改为 `preferencePenalty`。它只表示入口选择偏好，不进入劳动工时；输入和输出保留 `penalty` 兼容别名，旧实验仍可运行。
- 新增 `buildingAccessHasDef(bOrType)`，只看建筑定义是否声明入口，不受当前地图映射结果影响。
- `buildingAccessFacts(b, purpose, options)` 拆分为：
  - `hasAccessDef`：建筑是否声明入口规则；
  - `validCells`：入口成功映射到地图边界格子的数量；
  - `walkableCells`：这些入口中当前没有被地形/建筑阻挡的数量；
  - `reachableCells`：传入 `options.from` 起点后的可达入口数量，未传起点时为 `null`，不与 0 混淆；
  - `cells[].blockedReason`：`rock` / `water` / `occupied` / `outside_map`。
- 新增 `buildingAccessRuntimeFacts(b, v, purpose)`，在纯事实之上单独叠加 `availableStations` 与 `reachableStations`，不把实时工位占用塞进预览用的纯几何事实。
- 新增 `buildingAccessPreviewText(facts)`，输出状态栏可读摘要。

### 2. 收紧寻路附加成本契约

`src/40-pathfinding.js` 中 `reachableApproach(v, candidates, site, accept, extraCostOf)` 的第 5 参数改为 `extraCostOf`：

- 只接受有限非负附加成本，内部按 `路径成本 + 附加成本` 选择；
- 非有限值或负数抛 `RangeError`；
- 省略时保持旧行为。

`experiments/access-point-patch.mjs` 同步改为只返回 `preferencePenalty`，不再把偏好和路径成本混在一起传回寻路。

### 3. 预览器显示入口格、用途与阻挡原因

`src/31-placement.js`：

- 建筑预览读取 `buildingAccessFacts(..., '*')`，把声明入口格叠加到现有格子覆盖层：优先面、备用面、阻挡格使用不同颜色，并绘制环标记；`handles` 容量从 16 提升到 64。
- `describePlan` 在建筑预览后追加入口摘要，例如：
  - `入口 8 格可走`
  - `用途 原料/产出/工人`
  - `优先面 +0 · 备用面偏好 +2`
  - `阻挡 水域 2`
- 即使建筑因地形或材料不足暂时不能放置，入口摘要仍然显示，不把资源不足误报成入口不合法。

### 4. GameAPI 暴露入口事实

`src/61-game-api.js`：

- `explain({buildingId})` 的响应增加 `accessFacts` 与 `accessRuntime`（`availableStations`、`reachableStations`、`reachableCells`）。
- `explain({building: type, ...})` 增加 `hasAccessDef`，并在位置合法、占地完整时通过 `spatial.accessFacts` 返回推导事实。

### 5. 测试与选测规则

- `tests/building-access.mjs` 从 5 项扩展到 7 项，新增声明/映射/可走/可达/可用工位分离、预览摘要、别名兼容和 GameAPI 字段覆盖。
- `tools/test-plan.mjs` 的 building-access 回执校验更新为 7/7。
- `tools/test-matrix.json` 的 building-access 选测规则加入 `31-placement.js` 与 `61-game-api.js`，预览或 API 改动也会带上入口契约测试。

## 实际结果

运行结果（本工作树）：

| 命令 | 结果 |
| --- | --- |
| `node build.mjs` / `node build.mjs --check` | 87 模块，1,075,477 字节，一致 |
| `node tests/building-access.mjs` | 7/7 |
| `node experiments/access-point-selftest.mjs` | 7/7 |
| `node tests/warehouse-prototype.mjs` | 通过 |
| `node tests/economy-conservation.mjs --quick` | 70/70 |
| `node tests/core.mjs --parallel-core` | 527/527（425 个新启动模拟，约 178 秒，未写入冻结的旧测试组） |
| `node tests/test-plan.mjs` | 67/67 |
| `node experiments/access-short-experiment.mjs --out=/tmp/access-short-r2.json` | 与上一轮结果逐字节一致 |

浏览器预览用项目现有 `tests/harness.py` / `tests/audit.py` 驱动水磨放置模式，相机投影后移动鼠标。实际截图中可见红色建筑预览、入口覆盖格和环标记，状态栏输出：

```text
不能建在水域上 · 入口 6/8 格可走 · 用途 原料/产出/工人 · 优先面 +0 · 备用面偏好 +2 · 阻挡 水域 2
```

页面 error 为空。本轮浏览器截图只覆盖水域阻挡的非法预览，没有取得完全无阻挡的合法建造截图。

## 重点审查位置

- `src/10b-building-access.js`：`buildingAccessFacts` 只报告定义/几何/地形/拓扑事实；`availableStations` 仅在 runtime facts 中，不应回流到纯 facts。
- `src/40-pathfinding.js`：提前终止的数学前提依赖 `extraCostOf >= 0`；以后若需要负数奖励或倍率评分，应另设算法，不要放宽当前校验。
- `src/31-placement.js`：`handles` 容量提升只影响实例化上限；需要确认其他高密度重叠用例没有超过 64。
- `src/61-game-api.js`：`accessRuntime.reachableCells` 在未提供起点时保持 `null`，调用方不能当成 0。

## 未解决风险与下一步

- P3 的共享堆/可达性优化尚未开始；当前入口查询仍沿用原有寻路实现。
- P4 工业仓库正式化、P5 其它建筑逐步声明入口、P6 装卸工位竞争实验均未开始。
- `tests/game-api.mjs` 在当前工作树和干净基线 `a9f09d5` 上都存在 GA20（中期地面批次）与 GA22（CLI `buildarea plot 2 6 0 4 0`）失败，属于既有基线问题，不是本轮入口改动引入；本轮新增 API 字段由 BA7 覆盖。
- 水磨三面 fallback 的 `+2` 仍是实验偏好值；在没有排队/预约系统前先保留，后续用真实竞争实验决定是否需要独立装卸工时。

## 复现

```bash
cd /home/user/frosthold
node build.mjs
node tests/building-access.mjs
node experiments/access-point-selftest.mjs
node tests/warehouse-prototype.mjs
node tests/economy-conservation.mjs --quick
node tests/test-plan.mjs
node tests/core.mjs --parallel-core
```

浏览器验证：打开 `frosthold-threejs.html`，进入建造模式选择水磨并在地图上移动预览；或使用 `tests/harness.py` 启动 Playwright 后调用 `window.__frost.setMode('mill')`，用相机投影驱动鼠标并读取状态栏。
