# 统一 Game API 与 5→11 人自主经营实验

2026-12-31 · 基线 `7a2f540`（已并入本轮改动；Phase A 收口基于 `77e66da`） · 不改生产经济规则 · 真实模拟模块无头运行

## 问题

上一轮的 `experiments/play-cli.mjs` 只是建造/步进/查看库存的命令行包装，AI 无法知道“现在能做什么、为什么不能做、未来会不会断粮”，而且脚本各自拼装模块、各自寻找入口，容易出现三个入口三套规则。

本轮把游戏能力收敛为一套 **Game API**，让浏览器、CLI 和自主经营代理调用同一批核心命令，并固定三个真实世界种子做 5→11 人自主经营实验。

## 统一接口（`src/61-game-api.js`）

`node build.mjs` 会把它拼进 `frosthold-threejs.html`，并挂到 `globalThis.GameAPI`。浏览器与 CLI 共用同一个游戏世界、同一套 `placeBuilding` / `adjustStaff` / `changeRoleCap` / `stepWorld` 等核心函数；`GameAPI` 不提供改库存、跳过成本、跳过建造阶段解锁的特权。

| 能力 | 调用 | 说明 |
|---|---|---|
| 观察 | `GameAPI.observe()` | 三层信息：①现状（人口、资源、建筑、仓容、劳动力、事件）；②需求/能力（年口粮需求、食物覆盖秒数、最近生产窗口折算的年入库）；③未来风险（口粮展望 `needs.foodOutlook`、木柴覆盖与缺口、工具磨损与覆盖、仓容利用率、成长阻断、建造阶段） |
| 合法行动 | `GameAPI.legalActions({sites, siteLimit, types})` | 统一目录包含全部可执行动作类型：`build`、`advance`、`demolish`、`setActive`、`setPriority`、`setStaff`、`setRoleCap`、`setStopAt`、`setFieldCrop`、`setFallow`、`setFieldAuto`、`setForestOption`、`setForestSpecies`、`setWorkOption`。每条描述均含 `allowed` 与 `reasons`（原因代码）；建筑动作额外拆出 `unlocked`、`funded`、`hasLegalSite`、`disabled`、`siteCount`、`siteCountExact`、`siteCountCapped` 与 `sitesTruncated` |
| 执行 | `GameAPI.execute(action)` / `GameAPI.advance(seconds)` / `GameAPI.executeBatch(actions)` | 所有动作先做参数与对象校验，再调用真实玩家入口（`placeBuilding`、`demolishSelected`、`adjustStaff`、`changeRoleCap` 等）。拒绝动作不修改世界状态、不写存档。`advance` 只接受 0.05 秒整数倍，单次上限 3600 秒。`buildArea` 为批量建造动作：一次全局检查后按给定格序逐格复用 `placeBuilding`，顺序部分成功，返回每格结果与失败原因（详见 `docs/plot-batch-benchmark.md`） |
| 解释 | `GameAPI.explain()` / `explain({building:'granary'})` / `explain({buildingId:12})` | 无参数返回当前问题清单（口粮/木柴/工具/仓容/生产/建筑阻塞/成长）；按建筑类型返回解锁、资金、合法选址、禁用、原因代码、效果；按建筑 ID 返回当前阻塞。`annualFoodDemandDelta` 明确标注为静态新增需求，**不是**扩建后的净余量预测 |
| 选址 | `GameAPI.sites(type, limit)` / `siteCount(type)` | `sites()` 按距中央堆场距离排序（农田优先邻接已有耕地）并受 `limit` 截断；`siteCount()` 是整张地图的精确计数，不再用 200 截断，`siteCountExact:true`、`siteCountCapped:false` |

如同一轮决策同时需要观察与无参诊断，`GameAPI.observeAndExplain()` 返回 `{observation, explanation}`；两项与独立调用 `observe()` / `explain()` 的完整结果一致，只计算一次内部观察。接口不接收外部观测、不缓存跨调用状态；按建筑 ID / 类型的 `explain(target)` 不变。`compactView(api)` 优先使用这一接口，仍兼容旧 API adapter。

动作失败统一返回 `{ok:false, error, code}`，不会悄悄改状态。

`types` 是可选动作类型数组；不传（或非数组）保持既有完整目录，传 `['build']` 只返回建筑候选，传 `['advance']` 不扫描建筑/清障，传空数组返回空动作。筛选不改变完整目录的顺序、字段、合法性、整图精确 `siteCount` 或 `revision`；只请求 `buildArea` 时仍计算所需的真实建筑合法性。重复类型不会重复输出。

`revision()` 是时间、地图、库存和选定管理状态（如停产线、田地作物/休耕、护林开关/树种）的轻量指纹，不是完整观察的校验值，也不能作为跨动作的目录缓存键。执行动作后重新查询；选址缓存由引擎使用独立的依赖键管理。

### F4 扩地：发现动作后立即重新选址

在 F4 世界，`legalActions({types:['unlockTerritory']}).actions` 返回可直接交给 `execute` 的条目。字段 `tx,tz` 是领土坐标，不是地块坐标。合法扩地同一时刻就更新 `sites`、`siteCount`、建造目录和 `revision`；拒绝操作不会改变这些结果。区域大小相同不代表拥有同一片地。未解锁新地时不改变历史 revision。

紧凑经营视图的 `territory` 给出已拥有/总区域数和可解锁坐标；`compactLegalActions` 在 `management.unlockTerritory.targets` 保留可执行的 `{tx,tz}`，没有可解锁地块时不返回该组。非 F4 世界和历史 Arena legacy 观察保留旧格式。这是已运行 F4 世界的公共接口，不是给只接收种子的 CLI/Arena 启动命令新增地图参数。

### 工地查询契约

`GameAPI.observe().buildings` 中的未完工建筑和 `GameAPI.explain({buildingId}).building` 都含有 `work`。自动经营可直接读取它，完工后用 `complete` 判断。单栋查询的 `blockers` 包含当前等待原因，空数组并不保证可以施工。

| 字段 | 语义 |
|---|---|
| `phase` | 优先按完工进度判定 `complete`，否则依次检查待清障 `clearing`、木材未送齐 `materials`、可进入主体施工阶段 `building`。暂停不改变阶段。 |
| `clearing` | `automaticRemaining` 按障碍计数，`manualRemaining` 和 `manualAssigned` 按独立任务地格计数。每格可有多棵树。`pending` 表示任一类仍有剩余。 |
| `materials` | `required` 为木材总需求，`delivered` 已送达，`inTransit` 已出库，`remaining` 还需取料。仅当送达量满足需求时 `ready` 为真。 |
| `materials.awaitingArrival` | 剩余木材已全部在途。此时 `remaining=0`，无需再取料，送达前不能施工。 |
| `paused`、`canClear`、`canDeliver`、`canConstruct` | 暂停、撤销或完工会关闭三项许可。`canClear` 只管建筑施工队。独立清障继续执行，已装货的搬运工在暂停时仍可卸货。 |

例如，一座需要 25 木材的民居已收到 20，另有 5 在途。此时阶段仍是 `materials`，`awaitingArrival=true`，`canDeliver` 和 `canConstruct` 都为假。AI 应等待送达。若玩家暂停工地，送达后阶段变为 `building`，恢复前仍不能施工。

单栋 `blockers[].code` 中，`clearing`、`waitingDelivery`、`waitingWorker` 表示正常等待，`paused` 表示玩家控制。全村 `explain().issues` 省略这些工地状态。出现 `building_materials` 时，单栋 `materials` 阻塞项的 `shortfall` 给出当前缺口，已扣除其他工地的预留与玩家保留量。可检查供木与预留设置。工地许可只表示当前阶段允许发起工作，实际执行还取决于库存、工人、路径和站位。优先级影响调度顺序。取料时重新检查许可和可出库量，抵达工地及施工时复验许可。

#### 新田农时预报价

`GameAPI.explain({building:'plot',x,z,rot}).building.farmCalendar`（坐标可省略）（农田用 building: farm）及未完工耕地/农田的建筑详情返回春播倒计时、下个春季、整栋施工、每畦播种最佳工时下界及全田播收最低人秒（3×3 农田目前真实机制为两畦）、按现有可工作居民及工具计算的播种工时。普通 CLI 可用 `explain build plot [x z rot]`，Arena 可用相同目标的 `explain` 请求。实际完工 ETA 为未知；工时下界不包括清障、材料交付、通勤和派工，现有工地状态与材料单列。

`tooLateEvenInBestCase` 表示施工加播种工时下界已耗尽春播窗口；`springClosed` 表示不在春季；`possibleNotGuaranteed` 不保证派工、完工、出粮或入库。预计首收时间只是基于作物日历和最佳收割工时的最早下界；秋季窗口不保证抗霜冻或入库。

#### 世界事实与恢复

- 保存建筑身份与占地、启停和优先级、施工进度、障碍顺序与进度、独立任务地格与进度、木材需求及送达量、在途量和库存。撤销未完工建筑退回已送达和在途木材，独立清障保留。下单已消耗的石料适用原有规则。
- 普通读档将已出库的在途木材退回库存并重新派工，只保留未清障碍。分支快照另存障碍游标、工人认领、货物和路径，按原顺序和进度续跑。岩石的 `id` 指向当前 `grid[id]`，序列化时不复制地块。
- `getSiteWorkState(b, index?)` 从当前世界只读推导阶段、许可、剩余量和任务归属。兼容字段 `stage` 不参与许可判断。独立清障通过 `q.t.build` 归属工地。临时索引只在同一轮查询内有效，派工变化由任务引用实时反映，增删任务、改变占地或回档后必须重建。调度在独立任务结束时丢弃本轮索引。
- 运行 `node build.mjs && node tests/site-work.mjs` 可检查混合工地、道路、农田、索引等价性、暂停、退款和快照恢复。

### Phase A 契约细节（API v2）

1. **`legalActions` 的 allowed 语义**：建筑的 `allowed` 同时要求 `unlocked`、`funded`（建造成本足）、`hasLegalSite`（整图至少有一个合法坐标）且未 `disabled`；`reasons` 使用稳定代码 `locked` / `shortage` / `no_legal_site` / `disabled`。例如地图填满水磨全部合法选址后，即使解锁且木材充足，也会返回 `hasLegalSite:false`、`allowed:false`、`reasons:["no_legal_site"]`，`execute` 返回同码错误。
2. **统一动作目录**：`setForestSpecies` 等此前只能执行、不能发现的动作已纳入 `legalActions`；`advance` 也作为可发现动作给出步长与上限元数据。所有动作描述都有 `allowed`/`reasons`，可执行动作的 `reasons` 为空。
3. **参数契约与拒绝原子性**：缺失参数、错误类型、越界数值、不存在/状态不允许的建筑、冲突参数（如 `setStaff` 同时给 `limit` 和 `delta`）、未知角色/作物/树种、无合法选址都会被拒绝；拒绝路径在调用任何写操作前返回，比较完整原生存档、live 资源/建筑/村民/地面批次后必须完全一致。
4. **批量语义**：`executeBatch` 明确为顺序部分成功（`mode:'partial_sequential'`, `rolledBack:false`）：逐条执行，遇到失败立即停止并返回 `completed`、`failedAt`、`results`、`code`；之前成功的步骤保留，不回滚。
5. **步进精度**：`advance(seconds)` 必须为 0.05 的整数倍（0.06 直接拒绝 `badArguments`），单次最多 3600 秒（超出返回 `outOfRange`）；不再静默用 `Math.round` 把 0.06 吞成 0.05。
6. **`setActive` 双目标描述**：每座建筑列出 `active:true` 与 `active:false` 两条目标状态，各自带 `allowed/reasons/reason`；入住的启用民居会返回启用可用、暂停不可用（`reasons:["resident_guard"]`），Agent 不必猜测目标是否合法。
7. **选址扫描与缓存**：`siteCount` 与 `sites` 共用一次全图扫描（同时产出精确数量与排序后的全部合法位置），并按状态指纹缓存。指纹包含地图格类型/占用/道路、建筑几何、已清理岩石、待挖岩石、`forestPositionsVersion`（仅 `gather/hunter`，覆盖护林种树/恢复树木造成的森林空间变化）、排序后的 `removedForest`（仅 `gather/hunter`）与 `pitLeft`（仅 `stonePit`），不依赖 `gameTime` 或库存。

8. **原地升级**：`upgradeHouse` / `upgradeGranary` / `upgradeBlacksmith` / `upgradeMarket` / `upgradeBakery` 接收 `buildingId`，在对应建筑已完工、启用且尚未升级时可由 `legalActions` 发现。石基住宅、高架粮仓、分料架铁匠铺、有棚市集和备料面包房均只能原地升级，不列入建造目录，直接 `build` / `buildArea` 会返回 `blocked`（`build` 时 `variant` 传 `sortingRack` 同样 `blocked`）。下单扣石料，施工期间保持原功能与容量；完工后民居从 3 床升至 5 床，粮仓容量为基础容量的 150%（取整），分料架铁匠铺（2 石）把单次补料批从 1 炉（2 铁矿 + 1 木材）提高到 2 炉（4 铁矿 + 2 木材），矿石槽容量 8、木材槽容量 2、每炉开工所需 2 矿 + 1 木均不变；全村库存不足一整份翻倍补料时退回旧的一批。已有的石基住宅（含旧档在建工地）继续保留。有棚市集（2 石）完工后把在岗覆盖半径从 8 格扩大至 9 格，范围重叠时仍只计一次；市集的观测数据包含 `variant` 和 `market.{radius,yieldBonus,staffed}`。备料面包房（2 石）把单次面粉补料从 2 增到 4，来源或缓存不足一大批时仍可补普通批。

### Phase B：浏览器入口统一（已完成）

目标：浏览器按钮、CLI、Agent 共用同一套命令契约；GameAPI 决定动作能否执行，UI 只负责选择、预览、动画和呈现。

- **B1 建造入口**：建造卡片经地图/地块确认后，放置调用 `GameAPI.execute({type:'build', building, x, z, rot})`；连片耕地改走一次 `GameAPI.execute({type:'buildArea', building:'plot', cells, rot})`（逐格仍复用统一 `placeBuilding`，顺序部分成功）。原有预览、选址、旋转、动画和 HUD 保持不变，合法性由 GameAPI 的真实资源/物理条件判断；批量提交后仍停留在 `plot` 放置模式并可继续拖出下一块预览。
- **B2 建筑管理入口**：检查面板、站点信息面板、建筑管理页和农田/护林控件全部改为 `GameAPI.execute` 薄封装，覆盖 `demolish`、`setActive`、`setPriority`、`setStaff`、`setRoleCap`、`setStopAt`、`setFieldCrop`、`setFallow`、`setFieldAuto`、`setForestOption`、`setForestSpecies`、`setWorkOption`。底层实现函数仍是 GameAPI 的后端，不再由按钮直接调用；`demolish` 修正了 API 临时选中目标后不恢复已拆除对象的问题。
- **B3 等价验证**：`tests/scenarios/s38_ui_management_equivalence.py` 用真实 UI 按钮（建造卡片+地图点击、检查面板优先级/暂停/恢复/拆除、建筑管理页自动搬运）与 CLI 同种子同动作序列对照，验证完整 `observe()` 投影一致，并且去掉 `savedAt`/随机 `world.id` 后的原生存档 JSON 一致。
- **B4 入口覆盖检查**：`GA17` 静态扫描玩家 UI 模块，禁止 `placeBuilding`、`demolishSelected`、`adjustStaff`、`changeRoleCap`、`setFieldAuto`、`setForestOption`、`setForestPlantSpecies`、`setFieldCrop` 等生产写入绕过 GameAPI，并确认 13 类动作及 `buildArea` 均在 UI 中接入；列入允许例外的只有 GameAPI 自己调用的底层实现函数。

当前仍未纳入 GameAPI 的玩家操作：道路铺设、开凿岩石、建筑旋转、木材保留策略、`work:grid` 显示开关，以及教学脚本 `src/51-lesson-plans.js` 的自动演示建造。它们不属于本轮 B2 的生产建筑管理清单，保持原有行为；后续若纳入需先扩展动作目录与契约测试。

## CLI（`experiments/play-cli.mjs` v2）

底层加载器 `experiments/game-api.mjs` 用 `?new=1&seed=N` 启动真实世界，保证不同种子确实是不同地图。CLI 每条命令读写状态文件，状态文件只保存 `{format, seed, worldSeed, actions, history}`，通过动作账本从种子确定性重放；**不再保存不参与恢复的原生 `snapshot` 字段**（旧状态文件若带该字段：读取时在内存中删除；对同一状态文件执行下一次写操作时原子移除；`fork` 只清理新分支目标文件，不改写源文件，也不因清理旧字段增加额外写入）。已验证连续 `advance 120` 与 `60+60` 的完整存档/后续观察一致。

```bash
node build.mjs
node experiments/play-cli.mjs --file /tmp/play.json init --seed=11
node experiments/play-cli.mjs --file /tmp/play.json observe
node experiments/play-cli.mjs --file /tmp/play.json legal --sites
node experiments/play-cli.mjs --file /tmp/play.json explain
node experiments/play-cli.mjs --file /tmp/play.json explain build granary
node experiments/play-cli.mjs --file /tmp/play.json build gather
node experiments/play-cli.mjs --file /tmp/play.json build woodcutter
node experiments/play-cli.mjs --file /tmp/play.json buildarea plot 0 4 2 6 0
node experiments/play-cli.mjs --file /tmp/play.json advance 720
node experiments/play-cli.mjs --file /tmp/play.json explain building 12
node experiments/play-cli.mjs --file /tmp/play.json staff 12 0
node experiments/play-cli.mjs --file /tmp/play.json rolecap gather 2
node experiments/play-cli.mjs --file /tmp/play.json history
node experiments/play-cli.mjs --file /tmp/play.json fork /tmp/play-b.json
```

**按楼回看近期工时（可选离线诊断，不改存档）**：先构建同一版游戏，再运行
`node experiments/production-utilization.mjs /tmp/play.json 12 60`。
参数是 play-cli 动作账本、建筑 ID、最近 1–300 个模拟秒（默认 60）。记录来源版本；跨版本动作不一定仍合法。农田使用田区首栋 ID。

每模拟秒采样一次建筑状态，另按真实 dt 累计派到该楼的生产、赴岗和绑定来料运输人秒。前者是**状态样本数**，后者是**人秒**；多人同时上工时工时可以大于窗口长度。只有窗口内真实产出事件所关联的批次 ID 才可将成品外运归到生产楼；窗口开始前的批次和未派工居民仍为未知。赴岗生产、绑定来料、可追溯成品外运三组人秒互斥。产出键和全村交付账本鍵可能不同（面包/口粮、tool/tools），不可相减宣称物料守恒。未观测理论产能和全量外运工时为 null。未知原因保留原始编码，没有观察证据返回 `known:false` 而非 0% 利用率。每次诊断在恢复的副本上观察，并对拍无观察器的原生快照；不在 HUD、正常游戏或 Arena 默认回合中采集数据。

例：`node tests/production-utilization.mjs` 从 seed 11 开局，玩家合法建造、清树和派工。对比采集小屋正常工作/达到停产量及劈柴场缺料/再获木材，不把“生产能力提升”当作实测增产。

固定农职与职业人数上限不同：`work farmReserve on|off` 对应 `setWorkOption` 的布尔开关；通过 `legalActions({types:['setWorkOption']})` 查询实际状态。设置不改变全局农职上限、农田人数或休耕安排。

支持的命令：`init / status / observe / legal / explain [build <type>|building <id>] / build / buildarea <type> <x1> <z1> <x2> <z2> [rot] / demolish / pause / resume / toggle / priority / staff / rolecap / stopat / crop / fallow / fieldauto / forest / species / work / step / advance / spots / fork / history / reset`。`buildarea` 对应 `buildArea`（矩形范围按 z 外层、x 内层生成 cells）；`fieldauto` 与 `species` 分别对应 `setFieldAuto` 和 `setForestSpecies`，与浏览器检查面板共用同一 GameAPI 动作。错误命令返回非零退出码且不写入动作账本。

已知边界：`fork` 只是复制动作账本，不是瞬态运行分支；Phase C 已补上内存分支快照 `GameSnapshot`（见 `docs/phase-c-snapshot.md`，`tests/snapshot.mjs`），恢复基于模拟状态契约 + runtime 精确回填，不再需要每个分支从头重放。`legalActions` 的 `siteCount` 是整图精确计数，`sites` 每次只给每类建筑最多 12 个示例坐标。尚未包装所有建筑相关操作（例如部分实验功能/学校默认关闭）。

## 5→11 人自主经营历史实验（`experiments/autonomous-5-11.mjs`）

> 保留原测试口径与历史策略；这里的预存粮、时间与住房门槛不用于当前零库存新局。当前入口见 [阶段验收](staged-growth-checkpoints.md)：`npm run experiment:growth`。

固定真实世界种子 `11 / 23 / 37`，从五人开局运行 5 年（1800 秒），只通过 `GameAPI.observe / legalActions / execute / advance` 行动，不设预设建造顺序。每 15 秒做一次“观察→决策”；等待或拒绝扩建时记录原因。

对比路线：

- `人工路线`：0 秒采集+劈柴，90 秒后尽早建第一栋民居，180 秒后尽早建第二栋（木材不足时自动等待）。
- `规则-少田9 / 规则-适田12 / 规则-多田15`：同一启发式规则只改田地预算（9/12/15 块）。规则按局势决策：先补无采集/劈柴来源 → 口粮展望安全、木柴不紧且人口近上限才扩房 → 仓容≥85% 且可付时扩仓 → 口粮覆盖低或人口≥8 且有空闲劳动力时扩田（不超过预算）→ 工具低于岗位时补工具链。
- `规则-先房后恢复`：0 秒强制先建民居（故意跳过口粮与木柴来源），之后交回“多田15”规则自动恢复。

复现：

```bash
node build.mjs
node tests/game-api.mjs
node experiments/autonomous-5-11.mjs --seeds=11,23,37 --years=5 --json > /tmp/auto-full.json
```

### 结果

| 种子 | 路线 | 最终人口 | 粮（年末） | 木 | 柴 | 工具 | 仓容 | 最低粮 | 最低健康 | 最终健康 | 田地 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 11 | 人工路线 | 11/11 | 257.9 | 249 | 11.1 | 12 | 96% | 80.6 | 85.0 | 100 | 9 |
| 23 | 人工路线 | 11/11 | 259.7 | 367 | 14.0 | 11 | 96% | 80.5 | 85.0 | 100 | 9 |
| 37 | 人工路线 | 11/11 | 71.5 | 319 | 12.6 | 14 | 26% | 34.4 | 85.0 | 98 | 9 |
| 11 | 规则-少田9 | 11/11 | 258.0 | 253 | 11.1 | 12 | 96% | 77.6 | 85.0 | 100 | 9 |
| 23 | 规则-少田9 | 11/11 | 257.4 | 367 | 12.8 | 11 | 95% | 80.6 | 85.0 | 100 | 9 |
| 37 | 规则-少田9 | 11/11 | 76.1 | 319 | 12.6 | 14 | 28% | 35.9 | 85.0 | 100 | 9 |
| 11 | 规则-适田12 | 11/11 | 254.6 | 253 | 11.1 | 12 | 94% | 75.5 | 85.0 | 100 | 12 |
| 23 | 规则-适田12 | 11/11 | 258.8 | 363 | 12.8 | 11 | 96% | 80.5 | 85.0 | 100 | 12 |
| 37 | 规则-适田12 | 11/11 | 149.4 | 323 | 12.6 | 13 | 55% | 34.3 | 85.0 | 89 | 12 |
| 11 | 规则-多田15 | 11/11 | 257.9 | 253 | 11.1 | 12 | 96% | 77.6 | 85.0 | 100 | 15 |
| 23 | 规则-多田15 | 11/11 | 258.8 | 367 | 12.8 | 11 | 96% | 78.3 | 85.0 | 100 | 15 |
| 37 | 规则-多田15 | 11/11 | 221.1 | 327 | 12.6 | 13 | 82% | 34.0 | 85.0 | 100 | 15 |
| 11 | 规则-先房后恢复 | 11/11 | 251.0 | 261 | 11.1 | 13 | 93% | 42.5 | 85.0 | 100 | 15 |
| 23 | 规则-先房后恢复 | 11/11 | 124.7 | 377 | 11.8 | 14 | 46% | 8.9 | **62.2** | 85 | 15 |
| 37 | 规则-先房后恢复 | 11/11 | 251.6 | 331 | 10.4 | 12 | 93% | 27.8 | 85.0 | 100 | 15 |

15 组最终均达到 11/11 人，事件计数中均未出现 `food_empty`、`firewood_empty_winter`、`villager_left`。各世界共有的背景事件为 `raid_breach:9`、`villager_grew:6`、`winter_start:5`、`frost_warning:4~5`、`merchant_offer:4`。

### 读出来的结论

1. **自主规则在三个真实世界种子都能找到可行路线**：规则策略只用公开观察和合法动作，三种田地预算下均在 5 年内达到 11 人并维持健康 89–100、无断粮断柴。不同种子差别明显：种子 37 土地/食物更紧，人工路线 9 块田年末只剩粮 71.5、仓容 26%；同一种子把规则田地预算从 9 提到 12、15，年末粮为 76.1 → 149.4 → 221.1，仓容 28% → 55% → 82%。种子 11/23 则无论 9/12/15 块田，年末粮都在 255–259、仓容 94–96%，因为口粮上限先卡住库存——这直接复现了上一轮“扩田后撞仓容”的结论，也说明**不是田越多越好，盲目加田在丰粮世界会被仓容吃掉**。
2. **规则代理能识别扩张风险并等待**：种子 11 的“多田15”日志中，315 秒因“木柴 7.7 低于冬季目标 8.6”暂缓扩房；630 秒和 750 秒仓容到 93%/95% 想扩仓，但“可用木材还差 8 / 13”而等待。这些解释来自 `observe/legalActions/explain` 的公开信息，不是硬编码时刻。
3. **扩张风险可被观察并在失误后恢复，但会留下代价**：`规则-先房后恢复` 在 0 秒先建民居后，三个种子仍都在 5 年内回到 11/11 人；种子 23 一度把粮打到 8.9、健康最低 62.2（触发一次 `food_low`），最终健康 85、粮 124.7，明显差于正常规则的健康 100、粮 258.8。种子 11/37 也留下更低粮食或仓容差异。说明错误扩张不是“必死”，但会被真实模拟记录为健康/库存代价。
4. **5→11 人阶段的约束不是单一产能**：人工路线和规则路线最终工具均在 11–14、仓容成为丰粮世界的紧约束；在这个规模下工具磨损尚未造成断链，木柴在冬季前会短暂压过扩房决策。50 人规模是否放大为工具/物流/仓储死锁，需要下一阶段 20/35/50 人十年验收继续验证。

### 尚未完成的部分

- 本轮搜索层只做到**规则策略 + 三种参数扫描 + 失误恢复**，尚未实现 Beam Search / 蒙特卡洛树搜索；原因是当前 `fork` 还需从头重放动作账本，做树搜索成本高。先把统一 API、观察/行动/解释契约和规则基线跑通。
- 未做强化学习，符合“先可解释策略搜索”的约定。
- 世界种子修复：旧 `experiments/village-depth.mjs` 和 `experiments/five-village-experience.mjs` 的 loader 曾使用 `location.search=''`，`seed` 参数没有注入 `?new=1&seed=`（旧实验的 11/23 实际是默认 719 世界的两次重复运行）；现在已修复为 `?new=1&seed=N`，不同种子生成不同地图与年度结果。

## 验证状态

| 项目 | 结果 |
|---|---|
| `node build.mjs` | 通过，产物含 `src/61-game-api.js` |
| `node tests/game-api.mjs` | **23/23 passed**（GA1–GA7 原有 + GA8 动作目录完整/可执行含 setActive 双目标、GA9 拒绝零副作用、GA10 legalActions/execute 一致含无选址、GA11 资源账本不变量、GA12 批量部分成功、GA13 完整存档连续/分段一致、GA14 浏览器底层入口与 API 一致、GA15 选址缓存失效与整图直接扫描一致、GA16 森林种植使选址缓存失效、GA17 玩家 UI 无绕过 GameAPI 的生产写操作、GA18 buildArea 与逐格 build 完整状态等价、GA19 buildArea 全局限制/批内 shortage/全失败零副作用、GA20 中期地面批次/施工队列/失败码优先级、GA21 40 组全建筑类型确定性差分、GA22 CLI 反向矩形/失败不写账本/buildingType 别名、GA23 石基住宅变体等价） |
| `node tests/core.mjs` | **526/526 passed**（424 fresh sims，169.5s；含上游 `bdb049e`/`f93ec64` 零资源合同修复与 `a97a27e` 统一拆除） |
| `node tests/economy-conservation.mjs` | **12/12 passed** |
| `node tests/persistence-robustness.mjs` | **14/14 passed** |
| `node tests/persistence-building-id.mjs` | **18/18 passed** |
| `python3 tests/audit.py frosthold-threejs.html` | 合并 UI-1 前全量 **269/269 passed**（402.2s，含 S37 7/7、S38 8/8）；合并 `origin/main` UI-1 后定向 s10/s11/s33/s37 **33/33**、s38 **8/8**；本轮 `s42` **14/14 passed**（见下） |
| `node tests/snapshot.mjs` | **11/11 passed**（Phase C 快照捕获/恢复、在途施工、狼群事件、分支隔离、拒绝安全性、比较/摘要、分支清障回档岩石恢复、SN10 待建道路与施工任务恢复、SN11 统一拆除排队清障任务恢复） |
| `node experiments/snapshot-benchmark.mjs --rounds 15` | 通过：恢复中位 3.21ms，对比动作账本重放 3698.1ms（约 1152×） |
| `node experiments/beam-search.mjs --width 2 --depth 3 --interval 60 --seed 11` | 通过：27 候选/32 恢复，最优路线重放终局一致 |
| `node experiments/search-compare.mjs --seeds=11,23,37 --depth 3 --interval 60 --mcts-iters=24` | 通过：MCTS it24 在种子 11/23 超过 Beam w2，种子 37 打平；全部重放一致 |
| `node tests/budget.mjs` | **3/3 hard gates passed**，2 条体积提醒 |
| `python3 tests/check_align.py frosthold-threejs.html` | **31 ok, 0 bad** |
| `node experiments/autonomous-5-11.mjs --seeds=11,23,37 --years=5 --json` | 15 组全部完成，无异常退出 |
| `node experiments/plot-batch-benchmark.mjs --rounds=5` | 通过：改造前逐格 build 64 格中位 201.3ms（3.15ms/格）；改为 `buildArea` 后 64 格中位 **8.8ms（复跑 9.2ms，0.14ms/格，约 22–23×）**，4 格起不再随格数线性增长 |
| `python3 tests/audit.py frosthold-threejs.html s40` | **13/13 passed**：岗位±/农田自动/停产线/作物/休耕/采伐开关/树种/职业上限均由真实 DOM 点击触发，observe 与原生存档同 CLI 一致 |
| `python3 tests/audit.py frosthold-threejs.html s42` | **14/14 passed**：真实拖拽连片耕地只调用 `buildArea`（9+4 格）；提交后仍保留 `plot` 模式与下一次预览；单座建筑放下后模式保留且预览恢复可见、可连续建造；CLI `buildarea`/`build` observe 与原生存档一致 |
| `python3 tests/audit.py frosthold-threejs.html s43` | **10/10 passed**：部分合法/全红格矩形预览与跳过提示、全红不调用 GameAPI、模式保留、全红后继续建 1 格 |
| `python3 tests/audit.py frosthold-threejs.html s44` | **7/7 passed**：移动端真实触屏两角点选、确认经 `buildArea` 建 4 格、模式保留、再点地图恢复预览并继续建下一格 |
| `python3 tests/audit.py frosthold-threejs.html s37 s38 s40 s42 s43 s44 s45` | 测试收敛后合跑 **63/63 passed**；CLI/重放/存档归一化/建造卡片与投影辅助统一在 `tests/audit.py`，断言不变 |
| `node experiments/village-depth.mjs --seeds=11,23 --years=1 --json`、`five-village-experience.mjs` 同参数 | 通过：不同种子生成不同地图与年度结果，loader 不再统一落回默认种子 |

## 未解决风险

- Phase B 已覆盖建造与 B2 清单内管理动作；道路/采石/旋转/木材保留/`work:grid` 和教学自动建造仍在 GameAPI 外，已在文档和 GA17 例外中明确列出。
- 浏览器的建造/管理动作现在统一经过 GameAPI 参数校验；S38 + S40 已用真实 UI 按钮覆盖建造、优先级、暂停/恢复、自动搬运开关、拆除、岗位±、农田自动、停产线、作物品种、休耕、采伐/种植开关、补种树种与全图职业上限，并核对 CLI 的 observe/原生存档一致。
- 旧 CLI 状态文件若带 `snapshot`，只读命令不会自动改写源文件，`fork` 也只清理新分支目标文件；只有对源文件执行下一次成功写操作时才会移除旧字段。
- 动作账本重放仍不是瞬时分支方案；Phase C 的快照为内存分支提供 2–4ms 级恢复，但浏览器真实渲染下的重建成本与新增模块级状态的覆盖仍需持续审查。
- `legalActions` 首次全图扫描约 0.17 秒，同状态缓存命中约 1 毫秒；120 秒推进后因伐木改变 `removedForest` 只重算 `gather/hunter`，约 28 毫秒。种子 11 五条路线总模拟时间由 Phase A 精确计数版的 134.5 秒降至 92.9 秒；三种子 15 组总模拟时间由 352.6 秒降至 283.5 秒（合并最新主线后复跑；旧截断基线 262.0 秒，结果除耗时外与两者一致）。当前剩余差距主要来自状态变化后的首次扫描、`legalActions` 每次计算状态指纹以及 `sites()` 调用。
- 规则策略的“仓容≥85% 扩仓”在种子 11/23 没成功扩仓，原因是当时木材不够；这符合真实资源约束，但也说明规则没有提前为粮仓留木材（观察到最终仓容 96% 才停在 20 木门槛附近，是下一轮可改进的策略点，不是经济规则问题）。
- 时间/随机事件验收只覆盖 5 年；50 人、10 年、多季节/多霜冻序列尚未跑。
- 连片耕地已改走 `GameAPI.buildArea`：64 格中位从 201.3ms 降到 8.8ms（复跑 9.2ms，约 22–23×），全局检查一次、逐格局部检查并复用统一 `placeBuilding`，顺序部分成功语义与逐格 build 完整状态一致；批量提交后浏览器仍停留在放置模式并可继续预览下一块（见 `docs/plot-batch-benchmark.md`）。
- 历史 `tests/touch_browser.py` 已退役（由 Git 保存）：其仍使用 `[data-mobile-tool]` / `#mobileToolInfo` 旧选择器，且假设道路确认后立即成为 `t.road`、未考虑起始道路；旧版 `tools/test-matrix.json` 的 `browser` 组还向它传入脚本不接受的 HTML 位置参数。当前交互契约已迁移至 `tests/scenarios/s46_interaction_contracts.py`，并由 `s44`/`s45`/`s46` 覆盖当前移动端与统一拆除流程。
- 旧实验 loader `village-depth.mjs` / `five-village-experience.mjs` 已修复 seed 注入；旧 `docs/village-depth.md` 归档数字需注意是修复前结果。


### 正式早霜覆盖

正常世界与五年挑战共用秋末早霜：80 秒预警，86 秒尚未收割且未覆盖的作物
产量减半；入冬未收仍全损。 `GameAPI.observe().frost`、`legalActions()` 的
`coverFrost` 报价给出当前可覆盖畦数、木材成本和阻塞原因。
`GameAPI.execute({type:'coverFrost'})` 与总览按钮共用事务，每畦耗 1 可用木材，
资金不足、已覆盖、窗口结束均不扣费，不改变其他农业规则。

原实验开关键只在旧档迁移读取并删除：已开始的旧无早霜秋季（以及历史已过降霜时刻
但无结算记录的旧档）不会追溯减产，下个秋季自动执行正式机制；
既有早霜记录、覆盖状态、损失与库存保持。新档使用 `resources.frost.rulesVersion`，
不再有实验开关。这不是长期平衡验证。

### 狼群在途观察

`observe().activeRaid` 对齐游戏界面当前可见的狼群；无袭击时为 null，Arena 紧凑观察省略该字段。它给出当前位置、剩余生命、约多少模拟秒后破门、当前射界中的防御塔，以及从当前位置沿剩余路线估算的伤害与是否足够拦截。时长与伤害是连续模型近似，实际破门和射击以原生 tick 为准。不预测尚未完成的建筑、未来升级或塔的未来启停。

查询哨塔建造报价时，`building.activeRaid` 与当前观察相同；原有 `watchForecast.basis=freshRaidAfterCompletion` 回答的是建成之后从地图西边发起的**另一轮**袭击。两者不可替代，也不能将一座在建塔算进在途防御。

严格零库存 seed 11 真实 Arena 第二局的动作账本按原模拟重放：第三波狼 530.05 秒生效，#7 塔于 552.35 秒完成并开火，555.20 秒突破，致损 4.3 粮。原版逐 tick 只读采样显示，总计 58 次、每次 0.075 伤害（4.35/16），因此并非“建成塔未伤到狼”或“新一轮站位预测必错”。本轮只读公开查询在 553 秒返回狼 14.95 HP、约 2.14 秒到达破门圈、预计剩 11.74 HP，并且查询前后原生快照一致。
