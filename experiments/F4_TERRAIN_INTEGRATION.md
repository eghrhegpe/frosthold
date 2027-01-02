# F4 地形接入正式游戏（terrainVersion 3）交接

本分支把 F4 v0.2 的世界坐标地理场作为**独立地形版本**接入正式 Frosthold 游戏。
F1（legacy，terrainVersion=1）和 F3（terrainVersion=2）的生成器、存档和默认规则保持不变；
F4 只在显式指定 `terrain=f4` / `terrainVersion=3` 时启用。

当前分支：`exp/f4-terrain-integration-2027-01-02`；功能提交 `1347dc9`，已无冲突合并 `origin/main=86db467`
（合并提交 `f028263`）。以下测试、三阶段实验与构建均已在合并后的 `f028263` 上重跑。

## 1. 怎么打开

先构建（仓库约定，构建产物不入库）：

```bash
cd /home/user/worktrees/f4-terrain-integration
node build.mjs
```

在浏览器打开 `frosthold-threejs.html?new=1&seed=2027&terrain=f4&size=22&tutorial=0`。
`size` 只接受 `22` 或 `44`（省略时默认 22）；`size=36/66` 或不等的 `w/h` 会明确报错。
如果当前浏览器已有存档，`?new=1` 会被安全规则拒绝；用新的浏览器上下文/无痕窗口，或先在游戏内
删除/重置世界再打开。F4 第一阶段只通过 URL 和 `GameAPI` 选择，**世界管理 UI 尚未增加 F4 选项**。

44×44 世界示例：`frosthold-threejs.html?new=1&seed=2027&terrain=f4&size=44&tutorial=0`。
44 地图的初始经营范围仍是中央 22×22（4 块 11×11 领土），外围是可见但暂不可建设的同一世界。

无头实验入口（不进入浏览器）：

```js
import {bootGame} from './experiments/game-api.mjs';
const {sim,api}=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=22&tutorial=0'});
api.observe();                 // terrainVersion:3, territory:{territorySize:11, initialTerritorySize:22, owned:[[-1,-1],[0,-1],[-1,0],[0,0]]}
api.openingAudit({workers:2,workShare:.6}); // 实时开局审计：候选选址 vs 资源容量 vs 劳动上限
```

## 2. 实现了什么

代码（`src/`）：

- `00-f4-terrain.js`：从预览核心 v0.2.0 原样迁入的 F4 地理场（`F4Terrain` 模块作用域对象），
  含 `generateMap`、`territoryCoord/Key`、`initialTerritoryBlocks`、`GAME_RULES`、`economicAudit`。
- `00-scenario.js`：新增 `TERRAIN_VERSION_F4=3`、F4 尺寸契约 22/44（默认 22）、
  URL `terrain=f4|3|f3|2`、`terrainSupportsDimensions`；F4 存档尺寸校验；世界目录保留 44 记录；
  `WORLD_BOOT` 解析世界记录/存档/URL 时同时解析地形版本。
- `00-scene.js`：`generateF4Terrain` 把 F4 的格坐标 `wx/wz`、地貌字段、树种和树偏移映射进正式
  地形格/树记录（成树 1 木、露岩 1 石）；`createWorld` 按版本分发；F4 不调用 legacy `prepareFrontierLayout`；
  隐藏 legacy 角落 `stream` 装饰；新增 F4 领土契约（11×11 世界坐标块，初始中央四块）。
- `10-defs-buildings.js` / `31-placement.js` / `45-villager-ai.js` / `48-first-30.js` / `12-p2-tools.js`：
  F4 下建筑/道路/桥/耕地/清障/林业采伐与补种/矿点判定都限制在已拥有领土内；
  采集、狩猎、护林和矿点探测的森林/岩石也按领土过滤，因此 22 与 44 的中央开局经济审计逐项一致。
  注意：普通步行/寻路本身没有领土墙；F4 只约束经济动作与资源范围。
- `30-bootstrap-input.js`：`worldBootQuery`/`newWorld`/`startFreshWorld`/`resetCurrentWorld` 传递
  `terrainVersion` 与 22/44 尺寸；从 F4 世界重置仍是 F4。
- `61-game-api.js`：`observe()` 增加 `territory`；`sites/siteCount` 的扫描锚点过滤到领土内；
  新增 `GameAPI.openingAudit({workers,workShare})`，全部复用正式 `canPlace/footprintCells/forageRangeStats/
  clearingSite/木石规则/采集周期`，并明确区分：
  - `sites.housing + label:"住宅候选选址"` 与 `note`（候选锚点不是可同时建设容量）；
  - `sites.*.candidateAnchors`（候选锚点，不是同时容量）；
  - `gather.naturalCapacityPerSeason`（共享林食资源上限）；
  - `gather.laborPerWorkerSeasonBare/FullTool` 与 `example.perSeason`（机械劳动上限，不是实际入库预测）。
- `experiments/game-api.mjs`：无头宿主 HOOK 增加 `worldBoot` 和 `terrainVersion` 两个只读 getter 供测试使用。
- 新增测试/实验：
  - `tests/f4-terrain-integration.mjs`：7 项集成回归（尺寸/嵌套一致/领土/开局审计/存档/F1F3 不变/拒绝非法输入）。
  - `experiments/f4-staged-growth.mjs`：真实无头游戏的三阶段经营实验（5→8→11→14），每阶段结束保存合法快照并
    用真实 `bootGame(nativeRaw)` 重载后再继续；记录采集入库、采集工时、批次、食物消耗/净盈余、各移民门槛采样、
    建房木材成本，输出 JSON 和保存的存档文件。
  - `experiments/f4-game-browser-smoke.mjs`：真实 Chromium/WebGL 冒烟并截图 22/44。

没有修改：森林密度、采集产量、工具倍率、人口准入/门槛、食物配方、挑战目标；也没有改 F1/F3 的默认行为。

## 3. 验证命令与预期结果

```bash
cd /home/user/worktrees/f4-terrain-integration
node build.mjs
node tests/f4-terrain-integration.mjs
# 预期：F4 INTEGRATION SUMMARY: 7/7 passed

node tests/core.mjs
# 预期：CORE SUMMARY: 531/531 passed（合并后在 f028263 重跑：531/531 passed，113313 ms）

node experiments/f4-staged-growth.mjs --seed=2027 --size=22 \
  --save-dir=/tmp/f4-saves-2027 --out=/tmp/f4-result-2027.json
# 预期：stop=all-stages-complete，三阶段都 passed，三份存档 reloadOK=true

node experiments/f4-game-browser-smoke.mjs --out-dir=/tmp/f4-game-smoke
# 预期：ok=true，无 console/page error，22/44 都 terrain=3、owned=4、pop=5、1 座在建议事厅
```

## 4. 实验结果摘要（2027-01-02）

主实验：种子 2027，F4 22×22，自由经营（未启用五年挑战；玩家规则为单线程线性建造/清树，与
`staged-growth.mjs` 同风格但目标改为阶段人口）。所有阶段都先保存合法快照、重新加载校验后再继续。

| 阶段 | 结束时刻 | 用时 | 人口/床位 | 采集实际入库 | 采集工时(人·秒) | 采集批次 | 食物净变化 | 期间食物入库 gather/plot | 期间消耗 daily/raid/growth |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| 5→8 | 765 | 765 | 8/8 | 182 | 1865.10 | 185 | +40.80 | 182 / 32 | 95.196 / 48 / 30 |
| 8→11 | 1115 | 350 | 11/11 | 116 | 1165.15 | 115 | +34.18 | 116 / 32 | 71.827 / 12 / 30 |
| 11→14 | 1460 | 345 | 14/14 | 123 | 1264.85 | 124 | +37.44 | 123 / 48 | 91.552 / 12 / 30 |

- 建房木材成本累计 21（3 座民居 ×7 木）；5→8 阶段同时建了 1 座劈柴场（4 木）和 2 座采集小屋。
- 5→8 阶段移民门槛采样（5 秒粒度，区间起点采样）：`housing 340s, forecast 190s, food 180s, ready 45s, admission 10s`；
  最终在住房/食物前景满足后达到 8 人。8→11：`housing 155s, forecast 140s, ready 55s`；
  11→14：`housing 285s, ready 60s`，最后受床位上限约束（14/14）。
- 开局审计（种子 2027，22 与 44 完全一致）：最佳合法采集点 `(-2,2)` 距堆场 3.805 格、森林 230 格、
  449 棵成树、共享季资源上限 **192 粮/季**；住宅候选锚点 365 个、农田候选 306 个。
  纯机械换算：满工具周期 6 秒、徒手 10 秒，每工人每季上限 15 / 9 粮；2 人 ×60% 作业 ≈10.8 粮/季。
  这是资源容量 vs 劳动上限的区别，不是实际入库预测；实际入库见上表。
- 合并后复验（f028263）：上述 2027/22 三阶段数字不变，三份存档哈希更新为 `2a62d42b1d` / `2587f4e160` / `d96e4cc5ed`。
- 与主线同日阶段实验的关系：主线 `docs/stage-1-5-to-8-2027-01-02.md` 在 36×36 上得到“1 营地 + 2 耕地只能到 6 人，2 营地 + 2 耕地或 4–6 耕地才能到 8 人”；
  本次 F4 的 5→8 玩家组是 2 营地 + 4 耕地 + 劈柴场 + 民居，在 22/44 与两个种子上都到 8 人并留下 15–52 粮，方向一致。
- 兼容与敏感性：种子 719（22）同样三阶段通过（5→8 用时 535s，8→11 270s，11→14 340s，三份存档重载通过）；
  种子 2027 在 44×44 也三阶段通过（用时 755/200/340s，存档重载通过），44 与 22 的中央 22×22
  地形字段/树位/树种逐项一致；完整 44 轨迹会因闲置游走的随机数消耗不同而略有差异，不是经济规则差异。
- 真实浏览器（Chromium + WebGL/SwiftShader）：22 与 44 页面均无 console/page error，`GameAPI` 可用，
  terrainVersion=3、4 块初始领土、5 居民、1 座在建议事厅；截图见交付目录。

产物（本次交付目录）：
- `f4-staged-growth-seed2027.json`（主结果，含每个动作与季末快照）
- `f4-staged-growth-seed719.json`（敏感性对照）
- `f4-seed2027-pop8-save.json`（第一阶段成功后的合法存档，可直接被 `bootGame(2027,{nativeRaw})` 重载）
- `f4-seed2027-pop11-save.json`（第二阶段成功后的合法存档）
- `f4-seed2027-pop14-save.json`（最终合法存档）
- `frosthold-f4-game-seed2027-22.png` / `frosthold-f4-game-seed2027-44.png`

## 5. 未解决风险与后续

1. **UI 入口未做**：世界管理界面仍只提供 18~36 的 F1/F3 新建；F4 目前需 URL/GameAPI。后续若要面向普通玩家，
   需要加地形选择器并按地形切换尺寸选项（22/44），同时保留默认 F3 行为。
2. **领土只固定中央四块**：未持久化 `ownedTerritories`，也没有扩张 UI/规则；现在由世界坐标和地图尺寸派生。
   未来扩张需要把领土集合存档并在 `spaceCompatReason`/`forestTrees`/`p2MineHasRock` 等共用判定处读取。
3. **步行/寻路未设领土墙**：居民仍可能走到领土外（只是不能在那里建造/铺路/清障/采林/采矿）。如果未来希望
   “领土外完全不可进入”，需要改 `walkable`/寻路，影响面更大，本次没有动。
4. **44 与 22 的随机数轨迹不完全相同**：地形和中央经济资源一致，但地图数组更大，闲置游走抽样的随机数消耗不同，
   导致长期人口时间略有差别；若实验要求严格配对，需要把游走随机绑定到世界坐标随机流。
5. **开局审计的局限**：`sites.*.candidateAnchors` 是独立候选锚点数量，锚点会互相重叠，不等于可同时建设容量；
   `gather.example` 使用固定 `workShare` 机械换算，不含走动/搬运/换季中断，不能当预测入库；
   `distanceToDepot` 是直线距离而非路径距离。`openingAudit` 只用于实验诊断，没有接入 HUD 或自动决策。
6. **未跑完整 `tests/audit.py` 浏览器套件**：本轮跑了 `tests/core.mjs`（531 项）、F4 集成测试（7 项）、
   三阶段无头实验和 Chromium 冒烟截图；完整浏览器审计套件未跑。
7. `experiments/labor-ledger.mjs` 在 main 已有锚点漂移（`actual harvest source`），本次没有改它，
   新实验脚本使用独立轻量只读探针（采样采集工作状态、入库批次来源、食物消耗与批次成功数）。
