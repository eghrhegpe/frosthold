# Frosthold 基础世界架构研究与两阶段重构（2026-12-31）

> 目标：暂停新增玩法，先补齐世界创建、地形/种子、空间占用、世界身份、存档生命周期与挑战任务化。本文记录最终落地结构、验证方式、实测结果与遗留风险。

## 1. 结论先行

现在世界是一个独立于入口、存档槽和教学任务的实例：

- **一个统一世界基线**：`src/00-scenario.js` 只保留一份 `SCENARIO`（`id:'free'`），自由经营与五年挑战共用同一套经济、生态、生产、劳动、林食、仓储规则与同一个存档槽 `frosthold-three-save`。
- **一个确定性世界创建过程**：`createWorld({seed,width,height})` / `generateWorldTerrain()` 接受种子参数，同参数产生同一张地图与同一批树位，不同种子产生不同的有效地图；默认种子仍是 `719`、默认尺寸 `22×22`；**P2 起宽高可独立为 18~36 的整数（支持矩形地图）**，默认 22×22 的地形与随机流保持不变。
- **一个统一空间占用表**：`SPACE_RULES` / `spaceCompatReason(kind,tile)` 判定建筑、道路、森林、岩石、水域之间的兼容关系，建筑不能压道路，旋转与铺路复用同一判定。
- **一个世界存档 + 可附加任务**：五年挑战是附加在当前世界存档上的任务对象（存档字段 `challenge`），可在同一世界随时附加/解除，只记录目标、成绩、教学提示与年账；它不切换世界、不切换存档槽，也不再拥有第二套模拟规则。
- **真实旧档保留**：旧挑战槽 `frosthold-first30-v1` 只在统一槽为空且通过 `?first30` / `?legacy=first30` 进入时只读载入；旧 `lesson` 字段可读成 `challenge` 任务，旧 `scenarioRun` 忽略；保存只写统一槽，不改旧槽。
- **多世界目录与切换（P1，本轮）**：`frosthold-worlds-v1` 记录世界列表与当前世界 id；当前世界仍使用统一槽 `frosthold-three-save`，其他世界归档在 `frosthold-world-v1:<id>`。新建世界前先保存并归档当前世界；切换世界先把当前世界写入统一槽并归档，再把目标世界存档换入统一槽后刷新；重置只重置当前世界并保留其身份/名称/种子；当前世界不可删除。总览页世界管理列表随时可新建、切换、删除。
- **旧存档空间冲突只读诊断（P1，本轮）**：每次读档后扫描建筑重叠、建筑压道路、建筑压水域、道路穿水域；只记录并在总览/快捷面板提示，不阻止读档、不重写任何坐标。
- **桥梁（P3，本轮）**：道路工具跨水时自动架桥（水面格 6 木材、陆地格 2 木材，路径连续且两端落在陆地/已有道路）；桥面格可通行、带独立桥网格并写入存档 `bridges`；旧档缺 `bridges` 的穿水道路仍按空间冲突诊断，不静默升级。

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
| 新建世界 `newWorld(seed,width?,height?)` | 先序列化当前世界最新快照写入归档槽，再登记新世界身份/名称/种子/宽高并清空统一槽；尺寸必须在 18~36 整数、保存或清槽失败则中止并保留当前世界 | 新种子（未指定时随机生成）；尺寸默认 22×22 |
| `?new=1&seed=N&world=<id>` | 仅统一档确实缺键时创建新世界；已有档则闭锁且保留原字节，URL 不能当删除授权；有 `world` 时复用已登记世界记录（含宽高），否则按可选 `w`/`h`/`size` 创建新记录；启动后清理 `new` / `world` / `w` / `h` / `size`，保留 `seed` | N（仅缺档时） |
| `?seed=N`（可带 `w`/`h`/`size`） | 没有存档或登记时作为新世界种子与尺寸；已有存档或当前登记世界优先；非法尺寸（超出 18~36 或非数字）在缺档新建时闭锁并显示错误、不创建记录 | 新世界时为 N，尺寸按参数或默认 22×22 |
| 重置当前世界（完整总览「世界管理」→ 重置） | 清除当前世界存档与归档，用当前世界 seed 与宽高重开并保留 `WORLD.id/name`；清档失败则反馈且不导航 | 保持当前种子/地形/尺寸/世界身份 |
| 切换世界 `switchWorld(id)` | 先保存当前世界并归档，把目标世界归档写入统一槽，更新 `activeId` 后刷新；保存失败不切换 | 目标世界不变 |
| 删除世界 `deleteWorld(id)` | 只允许删除非当前世界，移除目录记录与归档槽 | 不改当前世界 |
| 保存 `save()` | 写入世界身份、种子、尺寸、随机状态与模拟快照；任务存在时写 `challenge` | 不改 |
| 加载 `load()` | 启动时先按存档世界种子生成同一张地图，再恢复快照与任务 | 采用存档种子 |
| 附加/解除挑战 | `attachChallengeTask()` / `detachChallengeTask()`，只增删任务对象并保存 | 不改世界身份/地形/建筑/道路 |

## 3. 空间占用：一张共享表

`src/10-defs-buildings.js` 定义唯一一份 `SPACE_RULES` 与 `spaceCompatReason(kind, tile, ignoreBuilding)`：

| 占用者 | 建筑 | 道路 | 树木 | 岩石 | 水域 |
| --- | --- | --- | --- | --- | --- |
| 普通建筑 | 禁止 | 禁止 | 清障后允许 | 清障后允许 | 禁止 |
| 普通道路 | 禁止 | 允许连接 | 清障后允许 | 禁止（需先开采） | 禁止 |
| 桥梁（P3，已实现） | 禁止 | 允许连接 | 清障后允许 | 禁止 | 允许 |

- `placeBlockReason` 对建筑占地统一调用该表，不再只给 `plot` 单独查道路。
- `roadLand` 直接复用 `spaceCompatReason('road', tile)`；道路不能穿过建筑/工地、岩石和水域，但可以连接已有道路、穿过可清障的森林。
- 旋转建筑 `rotateInspect` 使用同一判定（忽略自身建筑），不能转到道路/其他建筑/水域上。
- 道路跨水复用 `spaceCompatReason('bridge', tile)`：`roadLand` 仍只认陆地，`roadTraversable/roadEndpoint` 允许水面桥格；`roadQuote` 校验路径连续与端点，`pave` 为水面格写 `t.bridge=true` 并按 6 木材计价。
- 建筑施工清障、铺路清林继续复用既有流程，把“清障后允许”落成实际删树/清石动作；旧存档已有的重叠状态原样保留，不强制重写。

## 4. 世界创建、身份与存档

`src/00-scenario.js` 在 `00-scene.js` 生成地形之前解析启动配置：

- 统一槽 `frosthold-three-save` 优先；
- 统一槽为空且地址带 `?first30` 或 `?legacy=first30` 时，读取旧挑战槽 `frosthold-first30-v1`（只读，`WORLD_BOOT.fromLegacy=true`）；
- `?new=1` 只允许统一档确实缺键时启动；`?new=1&seed=N` 指定新种子，成功启动后清理 `new` 保留 `seed`。显式确认的新建/重置按钮只有在清除统一档成功后才导航；读档、写档及删除失败会保留失败反馈。
- `?first30` 在启动时附加挑战任务（若当前无任务）并立即保存，然后清理 `first30` 参数，不留在地址栏。

默认初始化（`src/30-bootstrap-input.js`）已删除按模式切换的布局分支，两个入口完全一致：

- 议事厅 `(0,0)`；
- 初始耕地 `x=-5..-3, z=1..3`（9 格）；
- 护林小屋 `(8,-3)`；
- 24 格起始道路（`x/z ∈ [-3,2]` 外环 + 东侧 `x=3..6, z=-3`）。

`save()` 写入 `world:{id,name,seed,width,height}`、`rngState`、`challenge`（任务存在时）与模拟快照，返回布尔值；写入失败会保留原存档槽、返回 `false` 并在 `saveStatus` 显示“保存失败 / 清除存档失败”，不会静默吞掉。`load()` 是带回滚的事务：任一阶段失败会恢复到读档前状态并返回 `false`，原目标存档字节保持不变；启动读档失败会进入暂停闭锁页，原档可下载，必须重试或明确重建。`load()` 的恢复步骤：

1. `world.seed` 与当前生成地图不一致时直接拒绝；
2. 采用存档的 `world.id` 与随机状态；
3. 旧存档没有 `world` 字段时按真实状态加载，首次再保存补写身份，不迁移建筑坐标、不重新生成地形；
4. 旧挑战档里的 `lesson` 读成 `challenge` 任务，删除 `quota/quotaYear/order/protect/helpUntil/forestUsed/huts/forestForageKey` 等已废弃字段；旧 `scenarioRun` 忽略；
5. 读档已有任务时先解除再按存档附加，避免残留上一世界的任务状态。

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

## 5.5 多世界管理与旧存档空间冲突诊断（P1，本轮）

多世界目录（`src/00-scenario.js`、`src/30-bootstrap-input.js`、`src/60-persistence-loop.js`、`src/69-mobile-tools.js`、`src/70-pages.js`）：

- 目录键 `frosthold-worlds-v1`：`{version:1, activeId, worlds:[{id, name, seed, width, height, createdAt, updatedAt, savedAt, hasSave, year, gameTime, population, buildings, challenge}]}`；`save()` 每次写入世界存档后同步最小摘要，不复制整份存档。
- 当前世界存档仍写 `frosthold-three-save`，非当前世界归档在 `frosthold-world-v1:<id>`。旧单世界存档启动时自动登记进目录，无需手动迁移。
- `newWorld(seed)` 先把当前世界最新快照（`collectSaveData()`）写入归档槽 `worldArchiveKey(WORLD.id)` 并同步目录摘要，**不改写统一槽原档**；随后才清空统一槽、创建新世界记录并生成 `?new=1&seed=N&world=<id>`。若保存归档或清空统一槽失败则中止，原档字节保持不变并显示失败状态。`resetCurrentWorld()` 清理当前统一槽与当前归档但保留同一世界 id/name/seed；清档失败同样中止并反馈。
- `switchWorld(id)` 先 `save()` 当前世界（失败不切换），把当前统一槽写入其归档，再把目标归档写入统一槽、更新 `activeId`，最后刷新页面；目标世界无存档时，`WORLD_BOOT` 从目录当前记录恢复种子与身份。
- 与 `origin/main` 存档可靠性提交（`e24ad5f` / `b0e983a`）合并后：`WORLD_BOOT` 仍用 `parseStoredWorld` 严格校验统一档并暴露 `error`；`?new=1` 只能用于统一槽确实缺键，已有存档时闭锁读档且原字节不变（`newWorld()` / `resetCurrentWorld()` 会先归档并清空统一槽后才导航，不受闭锁影响）；`save()`/`load()` 的失败语义与回滚能力全部保留。
- `deleteWorld(id)` 禁止删除当前世界；删除其他世界时同时移除目录记录与归档槽。
- 总览快捷面板显示「当前世界 · 管理世界」入口；完整总览底部有「世界管理」列表（当前世界高亮，其他世界有切换/删除按钮）与新建世界按钮，并支持 `data-world-id` 语义标记。
- `?new=1` 与临时 `world` 参数由 `consumeFreshBootQuery()` 消费后从地址栏移除；刷新后回到加载当前世界，而不是重复清档。`WORLD.name` 随 `save()` 写入 `world.name` 并在 `load()` 恢复。

旧存档空间冲突诊断（`src/10-defs-buildings.js`、`src/60-persistence-loop.js`、`src/69-mobile-tools.js`、`src/70-pages.js`）：

- `diagnoseWorldSpatialConflicts()` 在 `load()` 完成所有建筑/道路恢复后只读扫描，返回 `{count, items, truncated, checkedAt}`，存入独立全局 `worldSpatialDiagnostics`（不进入 WORLD/存档投影）。
- 检测类型：`building-over-building`、`building-over-road`、`building-on-water`、`road-on-water`；每条含 `kind/message/x/z/buildingIds`，最多保留 20 条并标记 `truncated`。
- 不修改建筑/道路状态、不阻止读档；完整总览显示 `[data-overview-row="spatial-conflicts"]` 告警，快捷面板 `quickAlerts` 追加「空间冲突 N」提示。新档/无冲突时 `count=0`，不显示告警。

### 5.6 可变地图尺寸（P2，本轮）

- 尺寸契约：`WORLD_MIN_SIZE=18`、`WORLD_MAX_SIZE=36`，`validWorldDimension()` 要求整数；宽高独立，可为矩形（例如 28×18），默认仍为 22×22。
- 场景运行时：`GRID_W/GRID_H`、`HALF_W/HALF_H` 来自 `WORLD_BOOT.width/height`；网格索引、占格/放置、铺路、寻路、居民出生/移动、收获/掉落、存档恢复全部按 `z*GRID_W+x` 与各自的宽高边界计算。`00-scene.js` 保留 `SIZE/HALF` 仅作默认正方形旧测试/兼容读取别名，内部不再引用。
- 地形与视觉：水域仍在地图左上角 `x<3 && z<7` 与右下角 `x>=width-4 && z>=height-7`（22×22 与原公式完全等价）；岸边装饰抽样次数按面积缩放且默认仍为 90；相机/雾/阴影/缩放按 `MAP_SCALE=max(GRID_W,GRID_H)/22` 缩放；溪流与狼袭出生点按半宽/半高推导（默认位置不变）。
- 存档与目录：`world:{id,name,seed,width,height}` 持久化真实宽高；`parseStoredWorld()` 只接受 18~36 整数宽高（缺字段旧档按默认 22×22），拒绝 99 等非法尺寸；世界目录记录与归档切换保留各自宽高；`newWorld(seed,width,height)` 拒绝越界尺寸且不导航。
- 入口与界面：`?new=1&seed=N&w=28&h=18`、`?size=26` 可用于缺档新建；`consumeFreshBootQuery()` 清理 `new/world/w/h/size` 并保留 `seed`；完整总览「世界管理」新增宽/高下拉选择（18~36 偶数档）、新建世界与「重置当前世界」，世界行显示 `宽×高`；点击新建通过同一 `newWorld()` 生命周期登记并导航；移动端免费经营不再依赖底部工具栏即可进入世界管理并重置当前世界。
- 测试：T63.1 更新为同种子同宽高确定性、不同尺寸/种子有效、越界拒绝；新增 T63.9（28×18 URL 创建、坐标/初始布局/居民模拟/存档读档守恒）、T63.10（28×18 与 30×20 多世界切换恢复、非法尺寸不导航）、T63.11（`size=26`、最小 18×18 初始布局、`w=99` 闭锁错误且不创建世界/不留档）；`tests/world_manager.py` 通过真实界面选择 28×18 新建并验证 504 格与坐标范围。

### 5.7 兼容占位清理（P2，本轮）

- 删除 `src/46-scenario-engine.js` 的空 `scenarioRun={}`、`src/45-villager-ai.js` 的 `teachingReliefActive(){return false}`、`src/48-first-30.js` 的 `lessonProtected(){return false}`，以及 `tests/core.mjs` 中对应只读钩子与 `tests/equivalence.mjs` 投影里的 `scenarioRun` 字段。
- 旧档 `lesson` / 旧任务字段兼容由 `attachChallengeTask` / `cleanChallenge` 与存档写入边界处理；保存仍不写 `scenarioRun`，T48a 改用 `!('toolOrder' in free)`，T49c 继续断言存档不含旧任务块。

### 5.8 桥梁（P3，本轮）

- 铺路报价：`roadTileCost(t)` 陆地 2 木材、水面 6 木材；`roadEndpoint(t)` 要求起点/终点在陆地或已有道路（孤立水面、水面到水面直接拒绝且不扣木材）；`roadQuote` 额外校验路径四连通连续，防止非相邻格列表绕过报价。
- 铺设与通行：`pave` 对新增水面格写 `t.bridge=true`、`t.road=true`，陆地格 `bridge=false`；`addRoadMesh` 为桥生成木桥面 + 四角桩 + 两道纵梁的独立组，`userData={road:true,bridge:true}`；`walkable` 允许 `t.bridge` 水面（`travelCost` 仍为道路 0.82），放置/铺路高亮与寻路共用同一格。
- 存读档：`collectSaveData()` 写 `bridges:[[x,z],...]`；`load()` 先清 `road/bridge` 再按 `bridges` 恢复桥格并重建桥网格；旧档没有 `bridges` 时穿水道路保持 `bridge=false`，仍由只读诊断报告 `road-on-water`。`runtimeSnapshot` 的 `tiles.nonDefault` 增加 `bridge` 字段。
- 界面：道路模式状态/提示、土地快捷面板、完整土地页均标注跨水架桥 6 木材；`S39` 输出 `tests/shots/s39-bridge.png` 供视觉审查（桥面与四角桩清晰可辨）。
- 测试：核心新增 `T65.1`（报价/桥旗/桥网格/寻路可走上桥面）、`T65.2`（bridges 存读档且新档无冲突）、`T65.3`（孤立/纯水面/不连续路径拒绝，旧档缺 bridges 仍报冲突）、`T65.4`（陆地拐角被岩石挡住时 `roadPath` 改经池塘成桥）；浏览器新增 `tests/scenarios/s39_bridges.py`（真实浏览器报价、桥网格、快照、存读档、面板文案与截图，4 项断言）。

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

多世界管理与旧档空间冲突诊断（P1，本轮）：

- `src/00-scenario.js`：`frosthold-worlds-v1` 世界目录读写、`syncWorldSaveMeta`、启动登记/旧档迁移、`WORLD_BOOT.name`、`consumeFreshBootQuery()` 清理 `world` 参数。
- `src/00-scene.js`、`src/60-persistence-loop.js`：`WORLD.name` 存档/恢复；读档末尾 `diagnoseWorldSpatialConflicts()`。
- `src/30-bootstrap-input.js`：`newWorld` 归档当前世界并登记新记录；`resetCurrentWorld` 保留世界身份/名称/种子；`switchWorld` / `deleteWorld`。
- `src/10-defs-buildings.js`：`worldSpatialDiagnostics` 与 `diagnoseWorldSpatialConflicts()`（只读空间冲突扫描）。
- `src/69-mobile-tools.js`、`src/70-pages.js`：总览快捷面板「当前世界 · 管理世界」入口、完整总览世界管理列表（`data-world-manager` / `data-world-id`，切换/删除/新建）与旧档空间冲突告警 `[data-overview-row="spatial-conflicts"]`。
- `tests/core.mjs`：新增 T63.7 多世界目录/新建归档/切换恢复/删除与 T63.8 旧档空间冲突诊断；`tests/harness.py` 暴露 `switchWorld/deleteWorld/listWorlds/resetCurrentWorld/spatialDiagnostics`。
- `tests/world_manager.py`：浏览器真实操作新建/保存/切换/取消当前世界删除/重置/旧档冲突提示。
- `tests/inspect_browser.py`：关闭首个页面再测 `?wildlife=1` 持久化，避免首页面 5 s 自动保存覆盖导致偶发失败。

桥梁（P3，本轮）：

- `src/00-scene.js`：tile 增加 `bridge:false` 初始字段。
- `src/31-placement.js`：`roadBridgeLand/roadTraversable/roadEndpoint/roadTileCost` 与 `roadQuote/pave` 桥梁计价、连续性校验和桥旗写入。
- `src/10-defs-buildings.js`：`addRoadMesh` 桥面组渲染；空间冲突诊断忽略合法桥格。
- `src/40-pathfinding.js`：`walkable` 允许桥格水面。
- `src/60-persistence-loop.js`：存档 `bridges` 写入/恢复。
- `src/71-runtime-snapshot.js`：快照暴露 `bridge`。
- `src/30-bootstrap-input.js`、`src/69-mobile-tools.js`、`src/70-pages.js`：道路/桥梁成本与说明文案。
- `tests/core.mjs`、`tests/harness.py`、`tests/scenarios/s39_bridges.py`：T65.1–T65.4、浏览器测试钩子与 S39 场景。

道路施工实体化（P4，本轮）：

- `src/31-placement.js`：`pave(path, instant=false)` 默认不再瞬移成路，而是先扣木材、把新格登记为 `roadJobs`（陆地 1.5 秒、桥 3 秒）并标 `roadSite`；`addRoadSiteMesh/removeRoadSiteMesh/finishRoadTile` 负责工地占位（半透明金色工地垫 + 描边 + 四角木桩，与完成后的棕色路面明显区分）、完工替换为真实道路/桥面与移除任务；`roadQuote` 过滤已有/在建格并返回 `waiting`（该格已有清障任务在排队），`pave` 跨树石时复用/排列已有清障任务并保留原有工人进度（合入主线 `b563a32`/`3006579`），`pave(path, true)` 遇到等待清障的格拒绝并提示，仅保留作测试准备/即时脚本入口；`roadPath` 允许穿过待建格、偏好无树石邻居，在建水面桥不能作为端点且保持不可通行。新增 `cancelRoadJobAt(x,z)`：取消在建道路/桥梁，释放正在前往或施工的居民、移除工地并按 `roadTileCost` 退还单格木材（陆地 2、桥 6）；只取消道路任务，共用的清障任务继续完成、不随道路取消退款。
- `src/45-villager-ai.js`、`src/20-villagers.js`、`src/40-pathfinding.js`：新增空闲居民任务 `road`，村民寻找工地旁可站立格（桥只能站岸上）后进入 `toRoad → workingRoad`，进度到 1 完工并提示；可被更高优先级任务/暂停中断且保留已完成进度，`workingRoad` 使用锤子动作与建造者外观，`workSpots` 避免多人叠站。
- `src/00-scene.js`、`src/10-defs-buildings.js`、`src/61-game-api.js`、`src/71-runtime-snapshot.js`：tile 增加 `roadSite:false`；在建道路格阻止建筑放置（“与在建道路重叠，请等待完工”）并禁止森林再生；GameAPI 选址缓存签名和 runtimeSnapshot 加入 `roadSite`，默认格快照不新增字段。
- `src/60-persistence-loop.js`：仅当 `roadJobs` 非空时写入存档（默认无施工时存档字节不变），读档重建 `roadSite` 标记、工地网格与任务进度，跳过已完工/与建筑冲突的异常项。
- `src/69-mobile-tools.js`、`src/70-pages.js`：道路工具与土地页说明改为“规划后由空闲居民到场施工”；快捷面板道路项与完整土地页都列出在建道路/桥梁的坐标、进度、成本、状态（居民前往中/施工中/等待空闲居民）和“取消并退 N 木”按钮，点击 `[data-cancel-road]` 走同一 `cancelRoadJobAt`；村民状态标签新增“前往铺路/铺路施工”。
- `src/62-game-snapshot.js`：Phase C 分支快照同步保存/恢复 `roadJobs` 的 worker 与村民任务引用，避免恢复待建道路时丢失施工者。
- `tests/core.mjs`：T66.1（规划扣木、工地标记不可建造、施工中存读档进度、完工真实道路、默认存档不写空 `roadJobs`）、T66.2（待建桥不可通行、居民站岸施工、完工可通行）、T67.1（单格道路取消：存读档恢复后取消、原实例取消释放居民、退 2 木材、工地/`roadSite` 清除、可再建）、T67.2（桥梁与相邻陆地分别取消退款、无残留工地）；既有 pave 测试改为显式即时铺设或等待施工。`tests/snapshot.mjs` 新增 SN10 道路施工快照恢复与未来轨迹一致，并含主线 SN9 清障回档。
- `tests/scenarios/s41_road_construction.py`：真实浏览器入口铺路，验证工地/施工中/完工三态、存档、快捷面板中在建道路列表与取消退款（S41.4）及无页面错误；输出 `tests/shots/s41-road-site.png`、`s41-road-work.png`、`s41-road-done.png`、`s41-road-cancel.png`。

统一拆除规划（P5，本轮）：

- 问题：此前道路没有拆除入口，建筑必须先点选开检查面板再确认拆除，树石又是另一套清障工具，大规模改规划需要逐格逐座处理。
- `src/30-bootstrap-input.js`：把 `demolishSelected` 拆成 `demolitionBlockReason` / `buildingDemolishWoodRefund` / `demolishBuildingCore`，保留单座拆除原有提示（含仓库库存原文）、库存退回地面、未完工退回已送达木材、完工回收 35% 木材、民居容量守卫与床位改派；`demolishSelected` 与 GameAPI 单座拆除继续复用同一核心。
- `src/31-placement.js`：`isRectangleTool/isAreaTool` 纳入 `demolish`；`demolishTilesQuote(tiles)` 汇总范围内可拆建筑、受保护建筑原因、待完工道路、已建成道路/桥、树石清障任务及预计回收；`applyDemolishTiles(tiles)` 按同一报价依次移除建筑、取消在建道路（释放居民并全额退还 2/6 木材）、拆除已建成道路/桥（退 50%：陆地 1、桥 3 木材，移除 `roadMesh`/`road`/`bridge` 标记），再重新计算树石清障并排队（复用已有清障任务）；议事厅、仍住人的民居、有库存的仓库跳过并返回原因；无实际变化返回 false 且不改状态。`clearingQuote` 新增可选 `clearedCells` 供预览精确忽略将被拆掉的建筑/道路占位（建筑占地内仍存活树苗/树木也计入清障预览，与执行后重新报价一致）。
- UI：`src/69-mobile-tools.js` 土地快捷面板新增“拆除”项（计数为道路/在建道路 + 非议事厅建筑数），建造目录“基建”新增拆除卡片；`src/70-pages.js` 完整土地页新增“统一拆除”卡片；`src/template.html` 工具栏加拆除按钮；`describePlan` 中用绿色标可拆/可清障格、金色标岩石、红色标不可拆格或空地，并显示回收木材/清障数与跳过原因；`applyPlan` 接入 demolish 后保持规划模式可继续框选。
- 测试：`tests/core.mjs` 新增 T68.1（完工道路 + 建筑 + 在建道路 + 岩石 + 树木同一矩形一次处理，回收/退款总计 11 木材、树石排入清障、空间冲突不新增）、T68.2（框选议事厅被拒且保留）、T68.3（道路与议事厅同框时拆道路并跳过议事厅）；`tests/scenarios/s45_unified_demolish.py` 4 项覆盖快捷入口、真实鼠标拖拽拆 2 格道路回收 2 木材、框选议事厅被拒与无页面错误，截图 `tests/shots/s45-demolish-panel.png`、`s45-demolish.png`。

可变地图尺寸与兼容占位清理（P2，本轮）：

- `src/00-scenario.js`：宽高常量与校验、`parseStoredWorld` 尺寸校验、`WORLD_BOOT` 解析 `w/h/size`、`consumeFreshBootQuery` 清理尺寸参数、世界目录宽高护栏与默认值。
- `src/00-scene.js`：`GRID_W/GRID_H/HALF_W/HALF_H` 动态网格；地形水域角部与岸边抽样按尺寸缩放；相机/雾/阴影/溪流/狼袭按尺寸适配；`createWorld` 接受 18~36 矩形尺寸。
- `src/10-defs-buildings.js`、`src/31-placement.js`、`src/32-map-input.js`、`src/40-pathfinding.js`、`src/42-harvest.js`、`src/45-villager-ai.js`、`src/20-villagers.js`、`src/30-bootstrap-input.js`、`src/50-world-step.js`、`src/60-persistence-loop.js` 等：全部网格/边界/坐标映射改用 `GRID_W/GRID_H/HALF_W/HALF_H`；`newWorld(seed,width,height)` 登记真实宽高；`WORLD_BOOT` 与读档保留宽高。
- `src/46-scenario-engine.js`、`src/45-villager-ai.js`、`src/48-first-30.js`：删除 `scenarioRun` / `teachingReliefActive` / `lessonProtected` 占位。
- `src/70-pages.js`：世界管理宽高选择器、行内尺寸展示、新建参数传递与变更监听。
- `tests/core.mjs`：T63.1 契约更新，新增 T63.9–T63.11；删除占位只读钩子，更新 T48a/T49c；`tests/equivalence.mjs` 移除 `scenarioRun` 投影；`tests/world_manager.py` 增加 28×18 界面新建/尺寸/坐标验证。

## 7. 验证方式与实测

```bash
cd /home/user/frosthold/_worktrees/play-main
node build.mjs
node tests/core.mjs                        # 核心回归（含 T63 世界/旧档/真入口等价）
node tests/core.mjs --longrun --years=1,5,10
node tests/core.mjs --lesson30             # 同世界五年挑战教学实验与契约
python3 tests/audit.py frosthold-threejs.html s48   # 原 world_manager.py + world_lifecycle.py
python3 tests/audit.py frosthold-threejs.html s49   # 原 quick_panels.py + hud_menu_routes.py
python3 tests/audit.py frosthold-threejs.html s50   # 原 inspect_browser.py + forester_browser.py + build_catalog.py + starter_layout.py
python3 tests/audit.py frosthold-threejs.html s51   # 原 ui_visual_quality.py
python3 tests/audit.py frosthold-threejs.html s52   # 原 first30_browser.py
python3 tests/audit.py frosthold-threejs.html s53   # 原 check_align.py
node tests/budget.mjs
for f in tests/verify_*.mjs; do node "$f" || break; done
node tests/material-conservation.mjs
node tests/persistence-robustness.mjs
node tests/save-reliability.mjs
node tests/economy-conservation.mjs
python3 tests/audit.py frosthold-threejs.html
python3 tests/audit.py frosthold-threejs.html s39 s41   # 桥梁/道路施工浏览器场景（全量 audit 也会自动发现）
```

P3（桥梁）实测（2026-12-31，`exp/world-dimensions` 工作树，基于 `4e349df`）：

- `node build.mjs`：81 modules 同步，构建 HTML 772,159 字节（合并最新 UI 语义、Game API Phase B 与主线 S38 后）。
- `node tests/core.mjs`：**484/484 passed; booted 404 fresh sims**（177,913 ms，最终合并后重跑），含新增 T65.1–T65.4 桥梁报价/存读档/边界/寻路，以及既有 T63 可变尺寸与主线 T64 用例。
- `node tests/core.mjs --longrun --years=1,5,10`：1/5/10 年全部 PASS，`diffs:0 / loadDiffs:0`；三档耗时 4.8s / 48.7s / 120.2s；默认 22×22 种子地形与长期基线未改变。
- `node tests/core.mjs --lesson30`：PASS。
- 存档/经济/材料与主线新增回归：`persistence-robustness.mjs` 14/14、`save-reliability.mjs` 15/15、`economy-conservation.mjs` 12/12、`material-conservation.mjs` 27/27、`game-api.mjs` 17/17、`persistence-building-id.mjs` 18/18、`t64-worker.test.mjs` 1/1 全 PASS。
- 浏览器回归（最终构建）：`world_manager.py`（含界面选择 28×18 新建、504 格与坐标校验、切换回 22×22 恢复、删除归档清理、重置与旧档冲突提示）、`hud_menu_routes.py`、`world_lifecycle.py`、`first30_browser.py`、`starter_layout.py`、`inspect_browser.py`、`quick_panels.py`、`ui_visual_quality.py`（5 视口 30 截图）、`forester_browser.py` 全部 PASS；新增 `s39_bridges.py` **4/4 PASS**（原拟 S38，合并时主线已占用 S38，故改号 S39；主线 S38 UI 等价场景 8 项也通过）（含 `tests/shots/s39-bridge.png` 截图）。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok / 0 bad；`node tests/budget.mjs`：3/3 hard gates；全部 `tests/verify_*.mjs`（10 个）通过。
- `python3 tests/audit.py frosthold-threejs.html`：最终合并后隔离全量 **273/273 passed; 0 failed**（371.2s，含主线 S38 UI 等价 8 项与桥梁 S39 4 项）；此前合并前为 265/265；并行重负载下曾出现 S25.1/s29 偶发，单跑复现 PASS。并行重负载下曾出现 S25.1/s29 偶发，单跑复现 PASS）。此前分支在并行跑 core/longrun/浏览器回归的重负载下曾出现 S25.1/s29 偶发，单跑复现 PASS。

P4（道路施工实体化、清障复用与取消施工）实测（2027-01-01，`exp/world-dimensions` 工作树，变基到最新 `origin/main` `72e0904`（含 `b563a32` 道路复用清障、`3f12665` 清障回档修复与 `buildArea` 批量耕地）：

- `node build.mjs --check`：82 个模块，808,491 字节，与 src 一致。
- `node tests/core.mjs`：**499/499 passed; booted 415 fresh sims**（268,854 ms，并发跑审计时测得；变基前独跑 187,777 ms），含 T66.1/T66.2、T67.1/T67.2 与主线清障复用断言；`--longrun --years=1,5,10` 全 PASS、`diffs:0 / loadDiffs:0`（7.0s / 64.3s / 153.2s）；`--lesson30` PASS。
- `tests/snapshot.mjs` 10/10（含 SN10 待建道路与施工中村民任务快照恢复、主线 SN9 清障回档）；`game-api.mjs` **19/19**（新增主线 GA18/GA19 buildArea 契约）；`persistence-robustness.mjs` 14/14；`save-reliability.mjs` 15/15；`economy-conservation.mjs` 12/12；`material-conservation.mjs` 27/27；`check_align` 31 ok / 0 bad；`budget` 3/3 硬门禁（23 个浏览器场景编号 19–42，无撞号）；全部 10 个 `verify_*.mjs` 通过。
- 浏览器：`s39_bridges.py` 4/4、`s41_road_construction.py` **5/5**、主线 `s42_build_area_placement.py` 14/14 PASS；已人工查看 `s41-road-site/work/done/cancel.png`：工地金色垫/角桩、居民锤击施工、完工棕色路面，以及快捷面板中“在建道路 1 格 (6,0) 0% · 等待空闲居民”和“取消 (6,0) 退 2 木”按钮均清晰可辨。
- 全量隔离审计：**305/306 passed; 1 failed**（601.6s）；唯一失败为高并发负载下已知偶发的 `S25.1`（fresh boot 时 `resources.almanac` 回填检查，重负载窗口期间出现），无并发单独复跑 `s25` **10/10 passed**；S11 道路点击断言为“扣 2 木材生成工地、空闲居民施工后成为真实道路”，S41 覆盖取消，S42 覆盖批量耕地，其余全量通过。

P5（统一拆除规划）实测（2027-01-01，`exp/world-dimensions` 工作树，已变基到 `origin/main` `e839a0b`，含 `bdb049e` 零资源开局契约修复、buildArea 场景 S43/S44 与 GA20–GA22）：

- `node build.mjs --check`：82 个模块，822,596 字节，与 src 一致。
- `node tests/core.mjs`：**526/526 passed**（233,970 ms，booted 424 fresh sims），新增 T68.1/T68.2/T68.3 全 PASS（T68.1 实测预览清障 3 格，含建筑占地内 1 棵树，与实际排队一致；回收/退款 11 木材；空间冲突 0→0）。
- 其他 Node 回归：`--lesson30` PASS；`snapshot` 10/10、`game-api` **23/23**、`persistence-robustness` 14/14、`save-reliability` 15/15、`economy-conservation` **37/37**、`material-conservation` 27/27、`persistence-building-id` 18/18、`site-work` OK、`labor-ledger` OK；`check_align` 31 ok / 0 bad；`budget` 3/3（26 个场景，编号 19–45，无撞号）。
- 本提交相关浏览器：统一拆除场景因主线已占用 S43/S44 改号为 `s45_unified_demolish.py`，**4/4 PASS**（土地快捷面板“拆除”入口、真实鼠标拖拽拆 2 格道路回收 2 木材、框选议事厅被拒、无页面错误）；`tests/shots/s45-demolish-panel.png`、`s45-demolish.png` 已人工查看。
- 主线既有遗留（与本轮拆除改动无关，工作日志保留）：`--longrun` 的 T62 1/5/10 因自存档投影 `loadDiffs` 失败（字段为 `deliveryWorkers.length` / `materialsInTransit` / `staffLimit`，属工地配送与岗位上限投影，本提交未改读档/调度）；`verify_family_r4.mjs` 失败；全量隔离审计 **320/328 passed**（635.2s），失败为 `S2.8`、`S10.2`、`S12.2`、`S12.3`、`S21.4`、`S23.1`、`S25.1`、`S29.1b`；其中 `S25.1` 为高并发下已知偶发，无并发单跑 `s25` **10/10 passed**；`S43` 10/10、`S44` 7/7、`S45` 4/4 通过。

P1 合并基线（保留记录，2026-12-31）：core 477/477、longrun 1/5/10 PASS、lesson30 PASS、persistence-robustness 14/14、save-reliability 15/15、economy-conservation 12/12、material-conservation 27/27、check_align 31/0、verify_* 10 个通过、浏览器回归全 PASS、audit 254/254。

## 8. 剩余风险与待办

1. 空间规则对旧存档中的既有重叠不做强制清理，只新增只读诊断并在总览/快捷面板提示；新放置/旋转/铺路仍由同一张表禁止新重叠。桥梁已按道路跨水实现（水面 6 木材、需两端连通、存读档区分新桥与旧档穿水冲突）；桥梁/道路现已可通过统一拆除规划批量移除（回收 50%），当前没有单独改道/重建桥型操作，也没有河流地形生成，桥梁主要作为池塘拐角/被阻断岸边之外的替代通路。
2. 旧挑战槽迁移是“统一槽为空时一次性只读迁移”；若用户先用统一槽开了新世界，再打开 `?first30` 只会在新世界附加任务，不会加载旧挑战世界（符合“新建与加载分离”的约定，但旧世界需在统一槽为空时迁移）。
3. 挑战目标/金色数值已按统一基线重标定：取消工具订单后工具自然补到岗位容量，`challenge_golden.json` 中 seeds 3/11/19 的结果已更新；后续若重新设计教学任务目标，需要再次评估 `won/challenge` 判定与 UI 文案。
4. 多世界目前只在浏览器 localStorage 内管理，不提供世界重命名、导入/导出或跨设备同步；切换世界通过整页刷新完成，因此同一浏览器多标签页同时玩不同世界仍可能互相覆盖存档，后续如需多标签并发需增加存储锁或独立槽位直接加载。
5. 可变地图尺寸当前限制为宽、高各自 18~36 的整数（单图最多 36×36=1296 格）；默认 22×22 保持旧种子/存档完全一致。若未来要支持更小/更大或非整数尺寸，需要同步放宽初始布局最小空间与性能预算（地形/树实例/寻路规模）。
6. 当前 `?new=1` 对已有统一档是闭锁保护，直链尺寸非法同样闭锁且不创建记录；只有显式 `newWorld()` / `resetCurrentWorld()` 会归档并清空统一槽后导航；如果后续增加从其它页面直接拼 URL 新建世界的入口，必须走同一生命周期函数，不能绕过归档/闭锁直接清槽。
7. 本轮已完成 P3 桥梁。后续可选方向：多世界导入/导出与重命名、多标签存档锁、桥梁拆除/独立桥型与河流地形；当前继续冻结经济规则，不重写模拟引擎。兼容占位 `scenarioRun` / `teachingReliefActive` / `lessonProtected` 已删除。
8. 道路施工（P4）目前排在空闲任务的搬运/补料之后，劳动力长期被生产/搬运占满时铺路会一直等待；现已提供在建道路的进度列表与取消退款（陆地退 2、桥退 6，共用清障任务继续完成）。统一拆除（P5）已可从规划页矩形拆除树木/岩石（派工清障）、在建道路（全额退）、已建成道路/桥（回收 50%）与建筑（单座核心同规则：未完工退已送木材、完工回收 35%，受保护建筑跳过），但拆除尚不支持单步撤销；GameAPI 仍只有单座 `demolish`，没有批量拆除/铺路/拆路动作；`pave(path, true)` 即时入口保留给旧测试准备与脚本，正式 UI 铺路均走施工任务。
