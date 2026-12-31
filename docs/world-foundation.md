# Frosthold 基础世界架构研究与第一阶段重构（2026-12-31）

> 本轮目标：暂停新增玩法，先补齐世界创建、地形/种子、空间占用、世界身份与存档生命周期。先研究现状与依赖，再按可验证的切片实施。本文记录现状判断、目标模型、已完成的第一阶段，以及尚未实施部分的真实依赖。

## 1. 结论先行

此前的问题不是测试太少，而是**世界还没有成为独立于入口、存档槽和教学任务的实例**：

- 地图生成是 `src/00-scene.js` 顶层隐式执行的一段代码，种子固定为 `719`、尺寸固定为 `22×22`；页面刷新同时承担世界创建职责。
- 自由经营与五年挑战各自定义起始布局、起始道路、默认农事，甚至各自使用一个存档槽；切换任务等于切换世界。
- 空间占用判定散落在 `placeBlockReason`、`roadLand`、`rotateInspect` 中，农田曾经单独检查道路，普通建筑可以覆盖道路（铺好的路被建筑压住就是这个洞）。
- 存档没有世界身份和地图种子；读档默认当前页面已经由同一套隐式地形生成，无法区分“加载已有世界”和“新建世界”。
- 挑战专属经济/生态规则通过 `SCENARIO` 和 `lesson` 侵入模拟主循环；现有等价性测试又用共享夹具覆盖掉了入口差异，只能证明模拟引擎“可统一”，不能证明产品统一。

因此本轮按以下顺序推进：**先把世界本身做成可创建、可识别、可保存/恢复的底座，再统一入口初始化，最后把挑战降为附加任务并删除挑战专属模拟规则。**

## 2. 目标模型

```text
World =
  identity   { id, seed, width, height }
  terrain    G(seed, width, height) -> tiles
  entities   trees / rocks / buildings / roads / villagers
  state      resources / deliveries / clock / rng state ...

Save       = World identity + world snapshot (one world, one save)
Task/Quest = attaches to a World; observes state, defines goals/tutorial/score,
             must not redefine terrain, economy, ecology or simulation rules.
```

生命周期约定：

| 操作 | 语义 | 对世界种子的影响 |
| --- | --- | --- |
| 新建世界 `newWorld(seed)` | 清空当前入口存档，用新种子创建新世界实例 | 新种子（未指定时随机生成） |
| 重置存档 `#reset` | 清空当前存档，用当前世界种子重开新实例 | 保持当前种子/地形 |
| 保存 `save()` | 写入世界身份、种子、尺寸、随机状态与模拟快照 | 不改 |
| 加载 `load()` | 启动时先按存档世界种子生成同一张地图，再恢复快照 | 采用存档种子 |

地图生成被整理为 `createWorld({seed,width,height})` / `generateWorldTerrain()`：相同种子与参数产生相同地形和树位，不同种子产生不同有效地图。`seed=719` 仍是标准测试地图，并保留原来的随机流消耗顺序（地形 → 树位 → 树朝向 → 岩石旧抽样 → 岸边装饰），所以既有 golden 与长期测试数值不变。

当前仍固定 `22×22`（`createWorld` 对其它尺寸显式报错）；地图尺寸选择属于后续 P2，不把尺寸变量半途扩散到全项目。

## 3. 空间占用：一张共享表

`src/10-defs-buildings.js` 现在定义唯一一份 `SPACE_RULES` 与 `spaceCompatReason(kind, tile, ignoreBuilding)`：

| 占用者 | 建筑 | 道路 | 树木 | 岩石 | 水域 |
| --- | --- | --- | --- | --- | --- |
| 普通建筑 | 禁止 | 禁止 | 清障后允许 | 清障后允许 | 禁止 |
| 普通道路 | 禁止 | 允许连接 | 清障后允许 | 禁止（需先开采） | 禁止 |
| 桥梁（预留） | 禁止 | 允许连接 | 清障后允许 | 禁止 | 允许 |

- `placeBlockReason` 对建筑占地统一调用该表，不再只给 `plot` 单独查道路；普通建筑不能压在道路上。
- `roadLand` 直接复用 `spaceCompatReason('road', tile)`；道路不能穿过建筑/工地、岩石和水域，但可以连接已有道路、穿过可清障的森林。
- 旋转建筑 `rotateInspect` 使用同一判定（忽略自身建筑），不能转到道路/其他建筑/水域上。
- 建筑施工清障、铺路清林继续复用既有流程，把“清障后允许”落成实际删树/清石动作；旧存档已有的重叠状态原样保留，不强制重写。

## 4. 世界身份、种子与存档

`src/00-scenario.js` 提前到场景入口第一位，在 `00-scene.js` 生成地形之前解析：

- 当前入口（`?first30` 为挑战槽，否则自由槽）；
- 该槽已有存档里的 `world.seed/id/width/height`；
- 没有存档时，`?seed=N` 作为新世界入口；`?new=1&seed=N` 表示显式新世界并丢弃旧状态。

`src/00-scene.js` 用解析出的世界配置调用 `createWorld`；`WORLD = {id, seed, width, height}` 成为唯一世界身份。`save()` 写入 `world` 与 `rngState`，`load()`：

1. `world.seed` 与当前生成地图不一致时在阶段 1 直接拒绝，不把存档状态套到错误地形上；
2. 采用存档的 `world.id` 与随机状态，保证第二次存读档幂等；
3. 旧存档没有 `world` 字段时按真实状态加载（默认种子 719 的地形不变），首次再保存补写世界身份，不迁移建筑坐标、不重新生成地形；
4. `new=1` 启动时忽略并清理旧存档，从空的初始状态开始。

界面与接口：底部工具栏保留 `#reset`（按当前种子重置存档），新增 `#newWorld`（新种子生成全新地形）；同时暴露 `newWorld(seed)`，种子非法时拒绝。当前两个入口仍沿用各自存档槽与起始布局，**这属于下一阶段**：需要和挑战任务解耦、教学坐标与挑战 golden 一起改，不能只改一半。

## 5. 为什么统一入口初始化与挑战解耦放到下一阶段

真实依赖关系不是“改一个 if”：

- 起始布局：`30-bootstrap-input.js` 当前按 `SCENARIO.starting.layout` 分裂——自由经营农田 `x=-5..-3`、护林小屋 `(8,-3)`、24 格起始道路；挑战农田 `x=-4..-2`、护林小屋 `(3,-2)`、无起始道路。统一后 `tests/starter_layout.py`、核心 T1、挑战教程计划坐标（`51-lesson-plans.js` 的 `forest(-3,-1)`、`field15/20/25/30` 等）、`experiments/first-30.mjs`、挑战 golden 与多组挑战测试夹具都会改变。
- 模拟规则：`00-scenario.js` 里挑战仍有专属 `production.toolTarget:'order'`、燃料 perPerson/reserve/housingHeat、`forage` 单屋上限 9/首春禁采/预留/保护、`labor` 固定岗位/抢收/教学救济、`immigration` 定时配额、仓储预留。它们被 `46-scenario-engine.js`、`47-production-targets.js`、`60-persistence-loop.js` 等直接读取，并被现有挑战回归（T61 100 seed 压力、T60/T57 等）与教程战役依赖。
- `lesson` 仍侵入主循环：`50-world-step.js` 的换季/停止检查、`42-harvest.js` 物资回执、`46-scenario-engine.js` 的林食账本位置、`60-persistence-loop.js` 的动画暂停、`60` 中 `scenarioRun` 与 `lesson` 双写。
- 存档槽与任务绑定：`lessonSwitch`/`lessonButton('enter')` 目前会先保存再切到 `?first30`，也就是另一个存档槽；要实现“同一世界附加/解除挑战”，需要把挑战状态挂在统一世界存档上，并给旧挑战档提供只读兼容路径。

所以下一步按一个完整切片做：**统一为自由经营基线初始化 + 把挑战改成同一世界上的任务对象 + 去掉挑战专属规则并重设目标/教学 + 重写依赖旧布局/旧平衡的教程与挑战回归**。在此之前保留现有挑战行为，避免产生“布局已统一但规则/教程/存档互相打架”的半成品。

## 6. 第一阶段已落地文件

- `src/00-scenario.js`（由 `05-scenario.js` 前移）：入口解析 + `WORLD_BOOT`（存档世界种子优先、`?seed`/`?new` 新世界入口）+ 世界实例 ID。
- `src/00-scene.js`：`generateWorldTerrain` / `createWorld` 确定性生成；全局 `grid`/`treePositions`/`seed` 由世界实例装配；719 随机流保持。
- `src/10-defs-buildings.js`：`SPACE_RULES` / `spaceCompatReason` / `buildingSpaceKind`；`placeBlockReason` 接入统一表。
- `src/31-placement.js`：`roadLand` 复用统一表。
- `src/30-bootstrap-input.js`、`src/template.html`：重置/新建世界生命周期与入口按钮。
- `src/60-persistence-loop.js`：`world` + `rngState` 存档，读档世界种子校验、身份/随机状态恢复、旧档兼容、`new=1` 清理。
- `tools/build-viewer.mjs`：场景模块路径更新到 `00-scenario.js`。
- `tests/core.mjs`：新增 T63.1–T63.5；`firstSpot` 在中心无合法地块时回退全场合法地块；猎人预热半批测试改用新年度配额；boot 支持 `search/savedRaw` 以从存档种子启动同一世界。
- `tests/world_lifecycle.py`、`tests/harness.py`：浏览器级验证 719 标准地图 → 新建世界生成不同种子/地形 → 刷新恢复同一世界身份与地形 → 重置保留种子；并暴露 `worldMeta`/`placeBlockReason` 等只读/测试入口。

## 7. 验证方式

```bash
node build.mjs
node tests/core.mjs                        # 核心回归（含 T63.1–T63.5）
node tests/core.mjs --longrun --years=1,5,10
python3 tests/world_lifecycle.py
python3 tests/starter_layout.py
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
node tests/budget.mjs
```

本轮实测（2026-12-31，当前工作树）：

- `node tests/core.mjs`（合并 `origin/main` 最新生产修复后）：**473/473 passed**（新增 T63.1–T63.5 全过；合并后的 golden 保持不变）。
- `node tests/core.mjs --longrun --years=1,5,10`（合并后）：1/5/10 年三档全部 PASS，`diffs:0 / loadDiffs:0`。
- `python3 tests/world_lifecycle.py`：PASS（719 标准图、新世界新种子/新地形、刷新恢复同世界、重置保持种子）。
- `python3 tests/starter_layout.py`、`inspect_browser.py`、`quick_panels.py`：全部 PASS。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok / 0 bad；`node tests/budget.mjs`：3/3 hard gates（体积为既有提示项）。
- 全部 `tests/verify_*.mjs`（event/family/frost/housing/market r4/r5/people/jobs/school/trade）通过；贸易专项夹具的 `firstSpot` 同样加了中心区无合法地块时回退全场的逻辑，以适配“建筑不能压道路”的新规则。

手工验证新世界：清空站点数据后打开页面 → 默认 719 标准地图；工具栏“新建世界”生成随机种子并重载；打开 `?seed=24680` 生成不同地图并写入存档；刷新页面/重新打开应恢复同一张地图与同一世界 ID；“重置存档”保留种子、只重开进度。`?new=1` 只消费一次，进入游戏后会从地址栏移除但保留 `seed`，避免之后刷新时再次清档。

## 8. 剩余风险与待办

1. **未完成**：统一入口初始布局、挑战任务对象化、挑战专属规则退场、旧挑战档迁移/兼容、对应的教程坐标与挑战 golden/回归重写（见第 5 节）。
2. 地图尺寸仍固定 22×22；`WORLD.width/height` 目前只是元数据护栏，真正支持其它尺寸需要把 `SIZE/HALF` 及固定坐标设施一起参数化（P2）。
3. 空间规则对旧存档中的既有重叠不做强制清理；只保证新放置/旋转/铺路不再制造新重叠。
4. 挑战槽仍是独立存档槽，因此切换 `?first30` 仍会切换存档世界；这是下一阶段要消除的入口分叉。
5. 新世界按钮的种子为时间/计数器混合，不消费模拟 RNG；若需要可复现分享，可在控制台调用 `newWorld(12345)` 或直接访问 `?seed=12345`。
