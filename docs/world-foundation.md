# Frosthold 基础世界架构研究与两阶段重构（2026-12-31）

> 目标：暂停新增玩法，先补齐世界创建、地形/种子、空间占用、世界身份、存档生命周期与挑战任务化。本文记录最终落地结构、验证方式、实测结果与遗留风险。

## 1. 结论先行

现在世界是一个独立于入口、存档槽和教学任务的实例：

- **一个统一世界基线**：`src/00-scenario.js` 只保留一份 `SCENARIO`（`id:'free'`），自由经营与五年挑战共用同一套经济、生态、生产、劳动、林食、仓储规则与同一个存档槽 `frosthold-three-save`。
- **一个确定性世界创建过程**：`createWorld({seed,width,height})` / `generateWorldTerrain()` 接受种子参数，同参数产生同一张地图与同一批树位，不同种子产生不同的有效地图；默认种子仍是 `719`、尺寸仍固定 `22×22`。
- **一个统一空间占用表**：`SPACE_RULES` / `spaceCompatReason(kind,tile)` 判定建筑、道路、森林、岩石、水域之间的兼容关系，建筑不能压道路，旋转与铺路复用同一判定。
- **一个世界存档 + 可附加任务**：五年挑战是附加在当前世界存档上的任务对象（存档字段 `challenge`），可在同一世界随时附加/解除，只记录目标、成绩、教学提示与年账；它不切换世界、不切换存档槽，也不再拥有第二套模拟规则。
- **真实旧档保留**：旧挑战槽 `frosthold-first30-v1` 只在统一槽为空且通过 `?first30` / `?legacy=first30` 进入时只读载入；旧 `lesson` 字段可读成 `challenge` 任务，旧 `scenarioRun` 忽略；保存只写统一槽，不改旧槽。
- **多世界共用唯一活动槽**：所有世界仍只通过 `frosthold-three-save` 这一活动槽进入模拟；其它世界归档到 `frosthold-world-<id>`，索引键 `frosthold-worlds-v1` 记录列表与当前 `activeId`。新建世界先归档旧世界，切换只换活动槽，重置复用当前世界 `id`，删除只允许删未激活世界。

## 2. 目标模型

```text
World =
  identity   { id, seed, width, height }
  terrain    G(seed, width, height) -> tiles
  entities   trees / rocks / buildings / roads / villagers
  state      resources / deliveries / clock / rng state ...

Save       = World identity + world snapshot + optional Challenge task
Task/Quest = attached to a World; observes state, defines goals/tutorial/score,
             never redefines terrain, economy, ecology or simulation rules.
```

生命周期约定：

| 操作 | 语义 | 对世界种子的影响 |
| --- | --- | --- |
| 新建世界 `newWorld(seed)` | 先保存并归档当前世界，再清空活动槽，用新种子创建新世界实例；旧世界保留在归档区 | 新种子（未指定时随机生成） |
| `?new=1&seed=N` | 启动时忽略旧存档，创建新世界并清理 `new` 参数 | N |
| `?seed=N` | 没有存档时作为新世界种子；已有存档时存档世界优先 | 新世界时为 N |
| 重置存档 `#reset` | 用当前世界 `id` 与种子重开（`?new=1&world=<id>&seed=N`），不新增世界条目 | 保持当前种子/地形 |
| 保存 `save()` | 写入世界身份、种子、尺寸、随机状态与模拟快照；任务存在时写 `challenge` | 不改 |
| 加载 `load()` | 启动时先按存档世界种子生成同一张地图，再恢复快照与任务 | 采用存档种子 |
| 附加/解除挑战 | `attachChallengeTask()` / `detachChallengeTask()`，只增删任务对象并保存 | 不改世界身份/地形/建筑/道路 |
| 切换世界 `switchWorld(id)` / `?world=<id>` | 当前活动档归档到 `frosthold-world-<旧id>`，目标归档载入活动槽并从归档区移除；启动后清理 `world` 参数 | 恢复目标世界种子/地形 |
| 删除世界 `deleteWorld(id)` | 只删除未激活的注册表条目与归档档；当前世界拒绝删除 | 不改当前世界 |

## 3. 空间占用：一张共享表

`src/10-defs-buildings.js` 定义唯一一份 `SPACE_RULES` 与 `spaceCompatReason(kind, tile, ignoreBuilding)`：

| 占用者 | 建筑 | 道路 | 树木 | 岩石 | 水域 |
| --- | --- | --- | --- | --- | --- |
| 普通建筑 | 禁止 | 禁止 | 清障后允许 | 清障后允许 | 禁止 |
| 普通道路 | 禁止 | 允许连接 | 清障后允许 | 禁止（需先开采） | 禁止 |
| 桥梁（预留） | 禁止 | 允许连接 | 清障后允许 | 禁止 | 允许 |

- `placeBlockReason` 对建筑占地统一调用该表，不再只给 `plot` 单独查道路。
- `roadLand` 直接复用 `spaceCompatReason('road', tile)`；道路不能穿过建筑/工地、岩石和水域，但可以连接已有道路、穿过可清障的森林。
- 旋转建筑 `rotateInspect` 使用同一判定（忽略自身建筑），不能转到道路/其他建筑/水域上。
- 建筑施工清障、铺路清林继续复用既有流程，把“清障后允许”落成实际删树/清石动作；旧存档已有的重叠状态原样保留，不强制重写。

## 4. 世界创建、身份与存档

`src/00-scenario.js` 在 `00-scene.js` 生成地形之前解析启动配置：

- 统一槽 `frosthold-three-save` 优先；
- 统一槽为空且地址带 `?first30` 或 `?legacy=first30` 时，读取旧挑战槽 `frosthold-first30-v1`（只读，`WORLD_BOOT.fromLegacy=true`）；
- `?new=1` 忽略旧存档；`?new=1&seed=N` 指定新种子，启动后清理 `new` 保留 `seed`；
- `?first30` 在启动时附加挑战任务（若当前无任务）并立即保存，然后清理 `first30` 参数，不留在地址栏。

默认初始化（`src/30-bootstrap-input.js`）已删除按模式切换的布局分支，两个入口完全一致：

- 议事厅 `(0,0)`；
- 初始耕地 `x=-5..-3, z=1..3`（9 格）；
- 护林小屋 `(8,-3)`；
- 24 格起始道路（`x/z ∈ [-3,2]` 外环 + 东侧 `x=3..6, z=-3`）。

`save()` 写入 `world:{id,seed,width,height}`、`rngState`、`challenge`（任务存在时）与模拟快照；不再写 `lesson` / `scenarioRun`。`load()`：

1. `world.seed` 与当前生成地图不一致时直接拒绝；
2. 采用存档的 `world.id` 与随机状态；
3. 旧存档没有 `world` 字段时按真实状态加载，首次再保存补写身份，不迁移建筑坐标、不重新生成地形；
4. 旧挑战档里的 `lesson` 读成 `challenge` 任务，删除 `quota/quotaYear/order/protect/helpUntil/forestUsed/huts/forestForageKey` 等已废弃字段；旧 `scenarioRun` 忽略；
5. 读档已有任务时先解除再按存档附加，避免残留上一世界的任务状态。

### 4.1 多世界存储与切换（P1，本轮实验切片）

存储布局（`src/00-scenario.js`、`src/30-bootstrap-input.js`、`src/60-persistence-loop.js`）：

- **活动槽**仍是 `frosthold-three-save`，`save()` / `load()` 与既有存档格式不变，模拟层只感知一个世界。
- **世界索引** `frosthold-worlds-v1`：`{version:1, activeId, worlds:[{id,seed,width,height,createdAt,updatedAt,year,seasonIndex,population,challenge}]}`；`save()` 每次同步当前世界元数据，旧单槽存档首次启动时自动回填一条记录。
- **归档槽** `frosthold-world-<id>`：保存非活动世界的完整存档原文。切换时活动档与目标档在归档区间交换，目标档随后成为唯一活动槽；不复制或改写模拟状态。
- **启动解析**：`WORLD_BOOT` 先读索引；普通 `?world=<id>` 先完成归档交换；`?new=1&world=<id>&seed=N`（重置）复用同 id 且不归档旧状态；`?new=1&seed=N`（新建）先归档当前活动世界再创建新 id；启动后 `consumeFreshBootQuery()` 清理 `new` 与 `world` 参数，保留 `seed`/其它开关。
- **任务隔离**：五年挑战 `challenge` 仍随各自世界档保存；切换、重置、删除不会把任务状态串到另一个世界，旧挑战槽迁移只落到当前统一槽。
- **UI**：底部工具栏只保留一个 `#settings`“设置”按钮，打开设置页中的“世界与存档”分区；列表显示已保存世界、当前标记、任务标记，支持新建、切换、删除未激活世界、重置当前世界。原先的 `#worlds` / `#reset` / `#newWorld` 工具栏按钮已收纳，避免继续挤占建造栏。

## 5. 五年挑战：附属于世界的任务

`src/48-first-30.js` 中任务对象只保存：`startYear`、`arrivals`、`season/annual/years`、`millLog`、`waterDeliveries`、`bestWater`、`waterIdle`、`stable`、`result/summary/skipped` 等观察与教学数据。挑战专属规则已全部删除：

- 取消配额移民 / `runScheduledAdmission` / `scenarioRun` 配额；
- 取消工具订单、木材预留、燃料人秒预算；
- 取消林食单屋上限 9、首春禁采、派工预留、护树与 `lessonProtected` 生效分支；
- 取消教学救济 `teachingRelief`、空闲重试、施工派工优先级等挑战分支；
- 统一基线：自然增长、公共林食账本 `resources.forestForage`、木柴按已入住住宅热负荷备一季、工具自动补到岗位容量、`millOutputHeadroom=12`、`depotRawGrainBuffer=0`。

任务生命周期：

- 附加：`attachChallengeTask(saved?, {pause})`，默认从当前 `year` 起算；第五年冬末（`year === startYear + 5`）结算；
- 解除：`detachChallengeTask()`，保留世界与存档，只去掉任务并保存；
- 目标：第五年全年 `minPop>=14 && dry===0 && cold===0`；可选成就 `pop>=20`、`tools>=6`、`bestWater>16`；
- 教学计划（`src/51-lesson-plans.js`、`src/68-lesson-ui.js`）改用动态合法选址，只调用正常放置/施工/工人/交付系统；不再硬编码旧挑战坐标或配额/订单按钮。

## 6. 已落地文件

第一阶段（提交 `09bd972`，合并 `origin/main` 为 `4b09951`，文档 `e51e1d7`）：

- `src/00-scenario.js`、`src/00-scene.js`：种子参数化、`createWorld`、`generateWorldTerrain`、世界身份、`WORLD_BOOT`。
- `src/10-defs-buildings.js`：`SPACE_RULES` / `spaceCompatReason`。
- `src/31-placement.js`：铺路/旋转接入统一空间表。
- `src/30-bootstrap-input.js`、`src/template.html`：重置/新建世界入口。
- `src/60-persistence-loop.js`：`world` + `rngState` 存档与种子校验。
- `tests/core.mjs`（T63.1–T63.5）、`tests/world_lifecycle.py`。

第二阶段（已合并 `origin/main` 的住宅柴垛/面粉缓冲修复与后续 P1-1 自适应面粉目标/建筑缓存守恒修复，提交 `ba62dbf` + 合并提交 `db58e6c` / `dc508b4`）：

- `src/00-scenario.js`：单一 `SCENARIO` 基线、统一槽 `frosthold-three-save`、旧挑战槽只读启动、`WORLD_BOOT.fromLegacy`、`first30` 运行时状态、`cleanChallengeQuery` / `consumeFreshBootQuery`。
- `src/30-bootstrap-input.js`：删除挑战布局分支，统一初始建筑/耕地/道路。
- `src/46-scenario-engine.js`：删除配额移民/工具订单/林食上限与预留，保留公共林食账本与单一接纳机制。
- `src/45-villager-ai.js`、`src/47-production-targets.js`、`src/12c-building-buffers.js`、`src/35-hud.js`：删除挑战专属护树/采伐/救济/预留/仓储缓冲，统一生产目标。
- `src/48-first-30.js`：挑战任务化、动态截止年、旧字段清理、`attach/detach`。
- `src/51-lesson-plans.js`、`src/52-lesson-diagnostics.js`、`src/68-lesson-ui.js`：新教学计划与动态选址、同世界附加/解除面板与年账。
- `src/60-persistence-loop.js`：`challenge` 存档字段、旧槽兼容载入、读档任务恢复、首次 `?first30` 立即保存。
- `src/70-pages.js`、`src/69-mobile-tools.js`、`src/49-economy.js`、`src/31-placement.js`、`src/10-defs-buildings.js`：入口文案与旧挑战模式分支清理。
- `tests/core.mjs`、`tests/equivalence.mjs`、`tests/longrun.mjs`、`tests/first30_browser.py`、`tests/harness.py`、`experiments/first-30.mjs`、`tests/challenge_golden.json`：单基线等价、真入口长期运行、任务附加/解除/旧槽迁移浏览器回归与新挑战 golden。
- `docs/scenario-config.md`、`docs/world-foundation.md`：同步为第二阶段口径。

存档生命周期测试补齐（P0，本轮，提交 `f9fda90`，已随 `dc508b4` 合入最新 `origin/main`）：

- `tests/core.mjs`：测试钩子的 `rngState` 改为读写游戏内部模拟 `seed`（此前误接测试沙箱的 `Math.random` 状态，导致存档 RNG 断言测不到真实值）；T59c 在 `load()` 前毒化内存 RNG，验证两入口各自从存档精确恢复；新增 T59e 证明 `normalizePersistence` 白名单只忽略派生字段，真实资源/状态差异仍被检出。
- `tests/equivalence.mjs`：新增 `normalizePersistence`，只归一化 `resources.yearbookShownYear`（年鉴弹窗 UI 去重标记，读档按当前年份对齐）与批次 `reserved`（不存档、读档按工人/仓库重算的派生缓存，含 `groundLots` 与 `villagers[].lot` 引用副本）。
- `tests/longrun.mjs`：删除读档后强制把两入口 `rngState` 写回 `savedRng` 的掩盖逻辑；每年末分别断言存档内 `rngState` 与存前一致、毒化内存 RNG 后读档精确恢复、每个入口自身存前/读后 `normalizePersistence` 投影守恒，再保留两入口读后互相等价检查。
- `src/20-villagers.js`、`src/30-bootstrap-input.js`：新村民显式 `readyAt:0`，初始护林小屋显式 `forestCut:true / forestPlant:SCENARIO.policies.forestry.defaultPlant`，让新世界初始字段与读档默认归一保持一致（行为等价，消除存读前后默认值差异）。
- `tests/audit.py`：S1.5 改为按出生点 `homeX/homeZ` 所在格是否属于议事厅占地判断（旧断言读 300 ms 后实时位置，会把村民从厅外出生点走向工地的正常行走误报为出生在厅内）。

第三阶段 P1 多世界管理（本轮实验分支 `exp/world-multi`，尚未合并 `main`）：

- `src/00-scenario.js`：世界注册表 `frosthold-worlds-v1`、归档键 `frosthold-world-<id>`、`WORLD_BOOT` 的 `?world=<id>` 启动切换与新建/重置归档解析、启动参数清理。
- `src/30-bootstrap-input.js`：`archiveActiveWorldEdge()`、`startFreshWorld()` / `newWorld()` / `resetCurrentWorld()`、`listWorlds()` / `switchWorld()` / `deleteWorld()`。
- `src/60-persistence-loop.js`：`save()` 同步注册表元数据；活动槽仍是 `frosthold-three-save`。
- `src/template.html`、`src/70-pages.js`：精简底部工具栏，仅保留 `#settings`“设置”按钮；设置页承载世界列表与新建/切换/删除/重置操作。
- `tests/core.mjs`（新增 T63.7，并扩展 `boot` 支持共享存储与存储检查钩子）、`tests/harness.py`、`tests/world_manager.py`：核心与浏览器级多世界生命周期验收。

## 7. 验证方式与实测

```bash
cd /home/user/frosthold/_worktrees/play-main
node build.mjs
node tests/core.mjs                        # 核心回归（含 T63 世界/旧档/真入口等价）
node tests/core.mjs --longrun --years=1,5,10
node tests/core.mjs --lesson30             # 同世界五年挑战教学实验与契约
python3 tests/first30_browser.py
python3 tests/world_lifecycle.py
python3 tests/world_manager.py
python3 tests/starter_layout.py
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
python3 tests/check_align.py frosthold-threejs.html
node tests/budget.mjs
for f in tests/verify_*.mjs; do node "$f" || break; done
```

本轮实测（2026-12-31，`exp/scenario-phase55` 工作树）：

- `node build.mjs`：80 modules 同步，构建 HTML 699,545 字节。
- `node tests/core.mjs`（合并 P1-1 自适应面粉目标/建筑缓存守恒修复后）：**474/474 passed; booted 364 fresh sims**（146,564 ms，含新增 T59e 归一化白名单自证、T59c RNG 毒化恢复与上游 T62.11–T62.13 守恒回归）。
- `node tests/core.mjs --longrun --years=1,5,10`（合并后）：1/5/10 年全部 PASS，`diffs:0 / loadDiffs:0`；每年末分别验证存档内 `rngState`、内存 RNG 毒化后读档精确恢复、每入口自身存前/读后守恒（仅归一化年鉴 UI 标记与批次派生 `reserved`）及两入口读后等价；三档耗时约 4.2s / 45.6s / 110.4s。
- `node tests/core.mjs --lesson30`：PASS（`lesson30 OK · attached task shares world/save, detach keeps world, legacy lesson save loads`）。
- `python3 tests/first30_browser.py`：PASS（同世界附加/刷新/解除、全新 `?first30` 与自由入口同初始布局、旧槽只读迁移、迁移保存后正常加载）。
- `python3 tests/world_lifecycle.py`、`starter_layout.py`、`inspect_browser.py`、`quick_panels.py`：全部 PASS。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok / 0 bad；`node tests/budget.mjs`：3/3 hard gates（体积为既有提示项）。
- 全部 `tests/verify_*.mjs`（10 个）：通过（event catalog 133、family 44、frost 28、housing 40、market r4 27、market r5 23、people 41、jobs 30、school 37、trade 28）。
- 审计专项 `s33/s34/s36`：建造阶段序列与面包房功能断言通过；`s34` 的 console 404 `__frost-report` 属于测试服务器无该端点，非页面逻辑错误。
- `python3 tests/audit.py frosthold-threejs.html`（合并后，含 S1.5 出生点检查口径修复）：**254/254 passed; 0 failed（216.6s）**，覆盖 S1–S36 全量浏览器场景。
- 挑战基准已按合并后的统一基线重生成：seed 3（pop 20 / tools 23 / food 80.02 / won+challenge）、seed 11（pop 19 / tools 23 / food 87.25 / won 但未达 20 人成就）、seed 19（pop 20 / tools 23 / food 75.57 / won+challenge）。

P1 多世界切片实测（2026-12-31，`exp/world-multi` 工作树，基于 `origin/main` `835a698`）：

- `node build.mjs`：80 modules 同步，构建 HTML 710,202 字节。
- `node tests/core.mjs`：**475/475 passed; booted 370 fresh sims**（177,063 ms，新增 T63.7 多世界归档/切换/重置/任务隔离/删除/旧槽回填）。
- `node tests/core.mjs --longrun --years=1,5,10`：1/5/10 年全部 PASS，`diffs:0 / loadDiffs:0`，耗时约 4.8s / 49.2s / 117.7s。
- `node tests/core.mjs --lesson30`：PASS。
- `python3 tests/first30_browser.py`：PASS（同世界任务附加/解除、旧挑战槽只读迁移）。
- `python3 tests/world_lifecycle.py`：PASS（从设置页新建/重置；默认 719 地图、新建种子/地形、刷新、重置保持种子）。
- `python3 tests/world_manager.py`：PASS（校验工具栏仅剩“设置”入口；从设置页新建归档旧世界并列出两个世界、切换恢复 A 的 777 木材且不串入 B 的挑战任务、刷新保持 A、重置复用同 id 不重复、删除未激活 B 只保留一个世界）。
- `python3 tests/starter_layout.py`、`inspect_browser.py`（首次运行两标签页共用活动槽竞态失败，复跑 PASS）、`quick_panels.py`：PASS。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok / 0 bad；`node tests/budget.mjs`：3/3 hard gates（源码/HTML 体积为既有提示项）。
- 全部 `tests/verify_*.mjs`（10 个）：通过。
- `python3 tests/audit.py frosthold-threejs.html`：**254/254 passed; 0 failed（321.2s）**。

## 8. 剩余风险与待办

1. 地图尺寸仍固定 `22×22`；`WORLD.width/height` 只是元数据护栏，真正支持其它尺寸需要把 `SIZE/HALF` 及固定坐标设施一起参数化（P2 待做）。
2. 空间规则对旧存档中的既有重叠不做强制清理；只保证新放置/旋转/铺路不再制造新重叠。桥梁仍在空间表中预留，尚未提供可建造桥梁建筑。
3. 旧挑战槽迁移是“统一槽为空时一次性只读迁移”；若用户先用统一槽开了新世界，再打开 `?first30` 只会在新世界附加任务，不会加载旧挑战世界（符合“新建与加载分离”的约定，但旧世界需在统一槽为空时迁移）。
4. 挑战目标/金色数值已按统一基线重标定：取消工具订单后工具自然补到岗位容量，`challenge_golden.json` 中 seeds 3/11/19 的结果已更新；后续若重新设计教学任务目标，需要再次评估 `won/challenge` 判定与 UI 文案。
5. `src/46-scenario-engine.js` 的空 `scenarioRun={}` 与 `src/45-villager-ai.js` / `src/48-first-30.js` 的 `teachingReliefActive()/lessonProtected()` 只作为旧测试/投影兼容读取点保留，不参与模拟；后续可连同测试一起彻底删除。
6. 本轮合并了 `origin/main` 的住宅柴垛本地实体缓存、无面包房不磨粉（面粉缓冲目标 12/2 批）与审计场景迁移；后续修改燃料/面粉/审计 UI 时需同时跑核心、`--longrun` 与 `tests/audit.py`，避免两侧再次漂移；本次又将 P1-1 自适应面粉目标与建筑缓存守恒修复（T62.11–T62.13）一并纳入基线。
7. P0 存档生命周期测试与 P1 多世界管理切片已通过实验分支验证；当前世界切换采用“唯一活动槽 + 按键归档”实现，同一浏览器多个标签页同时打开不同世界时仍可能互相覆盖活动槽（后续如需并发多标签页支持，应改为每世界独立槽 + 当前指针并加 `storage` 事件同步）。下一步优先级为 P1 旧存档空间冲突诊断，P2 可变地图尺寸与清理 `scenarioRun`/`teachingReliefActive()`/`lessonProtected()` 兼容占位，P3 桥梁等更多空间类型。当前暂不重写模拟引擎。
8. 多世界切片只提供列表/切换/新建/重置/删除；暂未提供重命名、导出/导入或世界间复制，也没有限制归档存储总量。旧挑战槽 `frosthold-first30-v1` 仍按原规则只读迁移到当前统一槽；如果用户已有多个统一槽世界，旧挑战档只能在一个空活动槽入口时迁入。
