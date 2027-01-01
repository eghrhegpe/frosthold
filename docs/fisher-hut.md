# 渔夫小屋（fisher）— 水域食物建筑切片

## 结论

Frosthold 原先只有**水磨**需要邻水，没有真正的“水域食物建筑”；采集小屋与狩猎小屋分别覆盖森林/鹿群。本轮落地的**渔夫小屋（fisher）**现在和采集小屋一样具备**锚定范围地形计数与地形产出显示**，并按有效水域大小计算产量，岗位为 2 人，便于后续升级设计。

## 规则

- 建筑：`buildingDefs.fisher`，2×2，**2 个岗位**，成本 12 木材。
- 锚定水域统计：`fisheryStats(b, footprint?)` 以小屋为锚点、半径 `4.5` 格统计真实 `water` 格（排除占地），返回 `{radius, waterCells, rawWaterCells, sharedWaterCells, adjacentWater, minWater, batchYield, ready, reason}`；与采集小屋 `forageRangeStats` 的锚定计数同一形态。`waterCells` 是**未占用有效水域**，`rawWaterCells` 是半径内原始水域，`sharedWaterCells` 是被先下单小屋（含施工工地）占用、不重复计入的重叠格数。
- 多小屋限制（先下单优先、同一水域格不重复计数）：同一片水域格只计入**稳定建筑 ID 排序最靠前的渔夫小屋**。`fisheryClaimSets` 按 ID 升序累加原始范围 `fisheryRawWaterTiles`，先下单小屋占用的水域格不再计入后来小屋；不新增持久账本/鱼群/配额，存读档按稳定 ID 重算同一结果。后来小屋只有剩余未占用水域 `waterCells ≥3` 才能放置；拆除先下单小屋会释放水域格，让后来小屋恢复计入原先重叠的水域。施工中的 fisher 工地同样占用水域格，防止先排多个重叠工地；暂停施工（`active:false`）、停产或旧档重载不释放占用；取消施工蓝图（拆掉工地）和拆除已完工小屋会释放。水磨与渔夫小屋不互相扣除水域产能。
- 选址：`p2.placeRules.fisher` 复用 `fisheryStats(...).ready`，要求**至少 1 个正交相邻水域格且未占用有效水域 ≥3 格**；建筑仍占陆地，不占水域格，不改 `SPACE_RULES`。
- 单批产量：每名渔民每批蛋白 = `min(2.5, 0.5 + 0.12 × 未占用有效水域格)`（有效水域 ≥3 格才可捕鱼；最少 3 格时为 0.86，17 格达到上限 2.5）。`buildingDefs.fisher.recipe.outputs.food` 记录上限 2.5，实际入账由 `fisheryStats(b).batchYield` 决定；2 个岗位满员时每批合计最多 5 蛋白。多座小屋合计计入的水域格数不会超过它们原始范围的并集（默认地图上同一片水域只能在剩余水域足够的岸边再建第二座，重叠格不会被重复计入产量）。
- 生产：`p2.jobs.fisher` 走统一即食账本 `p2.food` 的 `protein` 品类；不消耗鹿群/森林配额，不产皮革；工时走 `toolSpeedWorkInterval`，工具只缩短工时，不改变单批产量。
- 地形产出显示（与采集小屋同款）：
  - 放置预览：`showWorkRange` 绘制半径 4.5 格边界与范围内水域格标记，文案复用 `fisheryRangeText`（有效水域、邻水、每批产量/2 岗满员、半径）。
  - 建筑检视：`siteFacts` 的 fisher 分支与 HUD `buildingDetails` 的 `case 'fisher'` 显示同一份锚定统计。
  - GameAPI：`observe()` 的 fisher 建筑摘要带 `fishery` 字段；`explain({building:'fisher',x,z,rot})` 返回该候选点位的 `fishery` 统计；放置/指派均复用同一 `fisheryStats`。
- 存档：不新增资源字段，沿用通用建筑存档；模型通过 `src/buildings/production/fisher.js` 注册，读档可直接恢复。
- UI：建造页与生产页自动出现渔夫小屋；底部建造条增加按钮；总览追加“渔夫小屋 · 已完工 X 座 · 有效水域 Y 格 · 蛋白 Z”。
- 教学：`48-first-30.js` 的 `lessonReceipt` 不把 fisher 产出误记入森林/水磨收成。

## 文件

- `src/14c-p2-fisher.js`：建筑定义、锚定水域统计/产量公式、先下单优先（含施工工地）的排他水域计数（`fisheryRawWaterTiles/fisheryClaimSets`）、邻水选址规则、2 岗位工种、蛋白品类接线、UI 注册。
- `src/31-placement.js`：放置预览半径 4.5 格与水域格标记，复用 `fisheryStats/fisheryWaterTiles/fisheryRangeText`。
- `src/31-site-inspector.js`、`src/35-hud.js`：检视面板与 HUD 的 fisher 地形产出显示。
- `src/61-game-api.js`：`observe` 建筑摘要与 `explain` 候选位置的 `fishery` 字段。
- `src/buildings/production/fisher.js`：渔夫小屋模型（木桩平台 + 主棚 + 晒鱼架 + 小船）。
- `tests/verify_fisher.mjs`：独立 node 契约验证（24 项）。
- `tests/core.mjs`：T12.8 正式建筑模型列表保持 22 类（含 fisher）。

## 验证

```bash
node build.mjs
node tests/verify_fisher.mjs
node tests/game-api.mjs
node tests/economy-conservation.mjs --quick
node tests/legal-free-contract.mjs
```

本轮结果：

- `FISHER CONTRACTS 31/31`（定义/模型/UI、2 岗位与成本、锚定水域独立复核、最小水域/邻水选址正反例、不同水域点位产量差异、放置预览/检视/GameAPI 同源、真实双岗生产按水域产量入账、不产皮革、存读档保留；多小屋：先下单 A 后下单 B 只计剩余水域、合计等于水域并集、占满点位拒绝、存读档按 ID 恢复、拆除 A 后释放重叠格；以及 F5 先下单预留语义：施工工地预留、暂停施工/停产保留、工地存读档、拆完工释放、取消蓝图释放、水磨共置不互扣）。
- `node tests/game-api.mjs`：`GAME-API: 23 passed`
- `node tests/economy-conservation.mjs --quick`：`70/70 passed`
- `node tests/legal-free-contract.mjs`：`6/6 passed`
- `node tests/core.mjs`：全量结果见提交说明（既有 `T12.13` 为已知无关失败）。

## 边界

- 当前水域是“锚定面积产量 + 先下单优先（含施工工地）的排他水域格计数”，没有鱼群枯竭/季节衰减/按季恢复；同一水域格不会被多座小屋重复计入，但仍允许在大水域的不同岸段各建小屋（重叠部分只归先下单者）。若要做鱼群或按季恢复，应另立独立实验，先定承载与恢复规则，不把规则塞进 UI。
- 旧存档若已有两座重叠的渔夫小屋：读档不删除建筑；按稳定建筑 ID 先下单者优先，后来者若剩余有效水域不足 3 格会停止捕鱼并在检视/GameAPI 给出“被其他渔夫小屋占用”的原因，玩家可拆除或搬迁后恢复。
- 目前只支持“陆地邻水”建小屋，不支持直接占水的栈桥/码头；若以后放开占水，需要同步改 `SPACE_RULES`、寻路、存档与旧档诊断。
- 设计偏好 AI 尚未读取水域特征；现在 `observe().buildings[].fishery` 与 `explain({building:'fisher',...}).building.fishery` 已提供公开只读事实，后续可在 `experiments/design-preference-ai.mjs` 中按临水/水域面积偏好扩展，而不必改生产规则。
