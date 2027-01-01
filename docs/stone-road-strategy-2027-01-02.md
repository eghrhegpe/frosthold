# 石制道路与堆场被堵预警策略（2027-01-02）

## 问题

1. 现有道路只有木路/木桥（新材料世界 1 木/格、桥 2 木；移速 ×1.35，寻路成本 0.82），长途主干缺少更快的升级，也缺少石料的消耗出口。
2. 新版的堆场被堵预警会在放置建筑时标红/标黄交付区，并给出 `placeBlockReason` / `depotSealReason` / `depotSealedNow()` / `depot_sealed` 高危问题。它只告诉玩家“这样建会把堆场围死”，还没有配套的、低成本的“怎么改布局”的道路策略。
3. 道路不仅能加速，还能**占格保护交付通道**：道路格不可再放建筑，但始终可走。利用这一点可以把预警从“禁止建造”变成可执行的布局修复手段。

## 道路策略

### 1. 看到“会把中央堆场围死”时，先铺路占住咽喉格

- 放置预览里红色/黄色交付区或 `placeBlockReason(type,x,z,rot)` 返回“会把中央堆场围死”时，不要确认该建筑。
- 找到被标红的关键交付格（`depotSealReason` 的 critical tiles，通常是堆场环上唯一剩余的可走格）。
- 用道路占据该格：道路不会阻挡寻路，且之后不能再在该格落建筑，等于用 1 格道路永久保留一条交付通道。
- 如果必须保留该建筑，可把它退到 `depotSealReason` 仍为安全的位置；不要用“先建再拆”赌施工期。

受控夹具（seed 101 `nearlySealed`，堆场环只剩 `tile (12,10)` 一个可走交付格）验证：

| 操作 | 结果 |
| --- | --- |
| 初始 | `criticalCount=1`（`plot@(2,0)` 占 `(12,10)`），堆场未封死 |
| 在 `(12,10)` 铺 1 格木路/石路 | `placeBlockReason('plot',2,0)` 变为“道路上不能建造”，`criticalCount: 1→0`，`depotSealedNow()=false`，`stockpileApproach` 仍有路径，旁边 `plot(2,-1)` 仍合法；木路花 1 木、石路花 1 石 |
| 反事实：无视预警，在 `(2,0)` 落成耕地 | `depotSealedNow()=true`，出现高危 issue `depot_sealed`，`stockpileApproach` 不可达 |

### 2. 分层路网：石路只做确定的高频主干

实测 `moveAlongPath` 走 5 格直线（含起步/转向开销）：

| 路面 | 实际耗时 | 相对裸地 | 寻路成本 `travelCost` |
| --- | --- | --- | --- |
| 裸地 | 2.54 s | 1.000 | 1 |
| 木路 | 1.90 s | 0.748 | 0.82 |
| 石路 | 1.58 s | 0.622 | 1/1.65 = 0.606 |

- 石路相对木路实测约快 17%（0.832 倍时间），理论寻路成本 0.606；差距主要来自起步/转向等固定开销。
- **石路限制**：只铺新陆地格，不能跨水（没有石桥），不能把已建木路原地升级；材料世界 v2 价格 1 石/格（旧材料世界 2 石/格），建造 2.5 秒，取消全额退石，拆除按已付石料一半向下取整退料。
- **推荐用途**：确定不会拆的农田/粮仓/水磨/面包房之间的高频主干；跨水段和早期过渡段用木路/木桥（v2：1 木/格、桥 2 木）。
- **时序**：石料先让位给水磨（8 石）、面包房（12 石）、哨塔（10 石）、铁匠铺（10 石）等关键建筑；不要在铺完木路后才想升级（不能原地升级，只能拆掉重建，拆除只退一半）。
- **寻路一致性**：`travelCost` 按 `roadStone` 区分，石路 1/1.65、木路/桥 0.82；A* 启发式 `hStep` 在存在石路时降为石路成本，不存在石路时保持 0.82，避免高估而丢最优路径，同时保留旧路径的 tie-break 稳定性。

### 3. 交付环优先于长装饰路

- 先用预警检查堆场周围是否至少保留 2 个方向的可走出口，并在关键咽喉格铺路占位。
- 不要在尚未确定建筑布局时沿农田边缘铺长路；道路工地会阻挡建筑放置（`placeBlockReason` 返回“与在建道路重叠，请等待完工”），而且施工完成前没有速度收益。
- 石路完成后的寻路会自动把石路成本计入；如果一条主干经常空载或没有稳定货流，优先保留木路，把石料留给建筑。

## 实现改动清单

核心源码：

- `src/10-defs-buildings.js`：新增 `STONE_ROAD_SPEED_MULT=1.65`、`STONE_ROAD_TRAVEL_COST=1/STONE_ROAD_SPEED_MULT`、石路价格/展示文本等定义。
- `src/31-placement.js`：新增 `roadPriceStone` / `stoneRoadPriceText` / 石路报价、`pave` 石路模式、施工任务 `{stone:true}`、`finishRoadTile` 石路落成、`cancelRoadJobAt` 退石、`removeRoadTile` 石路拆除退料及 `demolishTilesQuote` / `applyDemolishTiles` 石路处理；`isRoadMode()` 覆盖木路与石路。
- `src/40-pathfinding.js`：`travelCost` 按 `roadStone` 返回 `STONE_ROAD_TRAVEL_COST`；A* 启发式由 `hasStoneRoad` 控制。
- `src/45-villager-ai.js`：`moveAlongPath` 按 `cell.roadStone` 使用石路速度倍率。
- `src/60-persistence-loop.js`：存档可选的 `stoneRoads`（仅存在石路时写入）和 `roadJobs[].stone`；读档校验石路必须在已建成陆地道路上，重建 `roadStone` 标记、石路网格、`hasStoneRoad` 标志；修复 `savedStoneRoadKeys` 作用域问题。
- `src/61-game-api.js`：`planRoad` 接受可选布尔 `stone`，`roadPath(from,to,opts)` 支持 `{stone:true}`，`legalActions.planRoad` 增 `stonePerTile`，`cancelRoad` 石路任务返回 `stone:true/refundStone`，road/jobs summary 与 grid 签名/快照加入石路字段。
- `src/71-runtime-snapshot.js`：运行时快照包含石路信息。
- `src/30-bootstrap-input.js`、`src/33-build-advice.js`、`src/69-mobile-tools.js`、`src/70-pages.js`、`src/template.html`：新增 `data-build="stoneRoad"` 按钮、`mode='stoneRoad'`、移动端/建造/土地页价格与说明、石路施工取消入口。
- `src/buildings/core/materials.js`：材料世界石路 1 石/格，旧材料世界保留 2 石/格。

测试、实验与工具：

- 新增 `tests/stone-road.mjs`：R1–R6（报价/扣料取消、在建存读档与拆除、旧材料世界、真实行走测速、预警铺路保护、忽略预警反事实）。
- 新增 `experiments/stone-road-strategy-experiment.mjs`：测速探针、seed 101 预警保护实验、忽略预警反事实，结果输出到 JSON。
- `experiments/game-api.mjs`：只增实验导出，不改变现有实验语义。
- `experiments/d-logistics-batch-experiment.mjs`：`--road-cost=speed` 的源码替换锚点同步到新 `travelCost` 与 A* 启发式表达式。
- `tools/test-matrix.json`：新增 `stone-road` 组并加入 `quick`/`full`，增加本任务相关文件的变更选择规则。

## 验证结果

- `node build.mjs`：通过。
- `node tests/stone-road.mjs`：**6/6 PASS**。
- `node tests/road-facts.mjs`：**3/3 PASS**（合并 origin/main 的精确道路坐标与工时桶契约后，`roadPathTiles` 共享路径同样通过）。
- `node tests/depot-ring.mjs`：**12/12 PASS**（现有预警/围死门禁未回归）。
- `node tests/barn-delivery.mjs`：通过。
- `node experiments/stone-road-strategy-experiment.mjs --out=...`：通过，结果见 `stone-road-strategy-2027-01-02.json`。
  - 价格：materialV2 `woodPerTile=1, bridgeWood=2, stonePerTile=1`；legacyV1 `2 / 6 / 2`。
  - 测速：裸地 2.54s、木路 1.90s、石路 1.58s；比值 0.748 / 0.622 / 石相对木 0.832，理论 0.741 / 0.606。
  - 预警保护（木/石各一次）：初始 criticalCount=1、firstCritical `[12,10]`；铺 1 格后 `placeReason='道路上不能建造'`、criticalCount=0、`depotSealedNow=false`、`stockpileApproach` 可达、旁边 `plot(2,-1)` 仍合法。
  - 忽略预警：`depotSealedNow=true`，issue `{code:'depot_sealed',severity:'high'}`，`stockpileApproach=false`。
- `node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=1 --modes=l0 --road-cost=speed --out=/tmp/stone-road-dlog-smoke.json`：通过（约 4.46s）。
- 浏览器真机（Playwright + `tests/harness.py`，`?new=1&seed=719`）：
  - 页面存在 `[data-build="stoneRoad"]`，文案“石路 · 1石”；DOM 点击后 `window.__frost.mode==='stoneRoad'`。
  - 在相邻两块草地发真实鼠标指针点击：生成两个 `{stone:true, workTime:2.5}` 在建任务，石 20→18、木 80 不变、`roadSite=true`，无控制台错误。
  - 快进完工后两格均为 `roadStone:true`、`roadMesh.userData.stone=true`，截图见 `shots-stone-road/stone-road-built.png`（局部放大 `stone-road-built-crop.png`，可见灰色石板与接缝）。
- `python3 tests/audit.py frosthold-threejs.html s41`：3/5；失败项 S41.1/S41.4 与既有材料世界 v2 木路 1 木/格的旧断言（期望 2 木/格、退款“退 2 木”）不一致，改动前基线同样存在。
- `python3 tests/audit.py frosthold-threejs.html s39`：1/4；S39.1–S39.3 同样是旧材料世界桥价/入口文案断言，与本次石路改动无关。
- 基线已知失败（改动前已在干净 main 复现，非本次引入）：`node tests/core.mjs` 在 T0.1 空行/Shared plots/Nine residents/House placement 处失败；`node tests/game-api-ai-contracts.mjs` AC1 “observe 应有顶层 fields”；`tests/economy-conservation.mjs --quick` 曾 FAIL。全量 `tools/test-plan.mjs changed --plan` 因改动矩阵/game-api/30/61 等触发 broad-selection，预计约 1135s，未完整跑完。

## 未解决风险与说明

1. **桌面首屏工具栏可见性**：现有桌面布局把 `#buildbar` 的多数按钮折叠/隐藏，默认首屏只看到“旋转/速度”等；`stoneRoad` 存在于 DOM 且 JS/真实指针点击均生效，但未额外截图确认桌面展开后的按钮区域，移动端/建造页卡片走 `buildItems` 同组逻辑，未单独做手机视口截图。
2. **数值平衡**：1.65× 移速、1 石/格只在受控行走探针与 1 年物流 smoke 验证，未跑 12 年完整经济对照；是否过高或过低需后续经济实验确认。
3. **不支持的功能**：石路不做跨水石桥、不做木路原地升级（需要先拆再铺，拆除只退一半），这是本轮明确的范围限制；若玩家需要升级应另立机制。
4. **Game API 坐标契约**：本轮已合并 `origin/main` 的 `ca40732`（对齐道路格坐标）并把 UI `roadPath` 与 Game API 改为共享 `roadPathTiles`，`road-facts` 3/3 通过；石路 `planRoad`/`roadPath` 使用同一套整数格坐标，不再需要绕过偏移。
5. **旧测试价格断言**：s39/s41 等旧浏览器场景已落后于材料世界 v2 报价，未在本次一并改动测试治理；建议由测试治理任务统一更新基线。

## 复现方式

```bash
cd /home/user/frosthold/_worktrees/stone-road-strategy
node build.mjs

node tests/stone-road.mjs
node tests/depot-ring.mjs
node tests/barn-delivery.mjs

node experiments/stone-road-strategy-experiment.mjs \
  --out=/home/user/Doubao/chats/38463150685793026/frosthold-play/stone-road-strategy-2027-01-02.json

node experiments/d-logistics-batch-experiment.mjs \
  --seeds=77 --years=1 --modes=l0 --road-cost=speed \
  --out=/tmp/stone-road-dlog-smoke.json
```

浏览器手工验证：用 `tests/harness.py` 启动 `frosthold-threejs.html?new=1&seed=719`，在控制台确认 `[data-build="stoneRoad"]` 按钮存在并可进入 `mode==='stoneRoad'`，点击相邻草地铺设两格，确认石料减少 2、木材不变，快进完工后地面为灰色石板；受控预警保护可直接运行上述实验脚本查看 JSON 中的 `warningProtectionWood` / `warningProtectionStone` / `ignoreWarning`。
