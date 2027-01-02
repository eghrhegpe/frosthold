# 农业五层体系试点：灌溉服务描述、河岸水车、水渠网络与豆类地力（Stage A–E）

日期：2027-01-02
分支：`exp/agri-water-network-2027-01-02`（基于 `7a1e63a`，合并 `origin/main` `ffc238a`）
正式基线主线：`ffc238a`（合并前 `origin/main`）
性质：**研究试点已实现并进入主线验证**。Stage A–E 有自动化测试与预览截图；完整 32 人 F4 合法存档多臂对照尚未运行，水车成本、水渠载体与轮作参数仍是试点假设，不是正式平衡结论。

## 问题

上一轮只完成了“水井/蓄水井提供布尔灌溉资格 + 作物批次 ×1.5”。用户要求把农业拆成五层，解决四类问题：

1. 灌溉不能只是布尔值：不同水源应有不同基础工时（水井 12 秒、水车 8 秒），任务开始后锁定来源与工时，中途水源失效/渠道断开必须取消并归零，不能出现“前半段按水车、后半段按水井”的进度语义错误。
2. 水渠不是“建筑之间的直线距离”：水渠格应组成四邻接图，只有连通到有效水源的渠道分量才有送水能力；农田距有效渠道曼哈顿距离 ≤2 格才有资格；用脏标记在下一次查询统一 BFS。
3. 豆类与地力不能塞进单个作物批次：地力属于田区（`fieldGroup`），豆类只有实际收获成功才授予养地；同一年多个畦收豆类不能无限叠加；下一年作物使用 +1 后回到普通；休耕也能恢复；不因改作物、部分拆除或重建丢状态，拆分不能复制加成。
4. 产量不能继续叠乘数：固定加法为 `基础产量 + 灌溉增量 + 地力增量`（养地 +1、灌溉 `base×(1.5−1)=4`，大麦满配 `8+4+1=13`），最后只乘一次现有非工具产量因子。

明确不做：新作物、畜牧、肥料/堆肥、科技树、改水井/蓄水井原有行为。Stage F 留待后续。

## 方案与实现

### 五层职责边界

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| 土地层 | 位置、面积、放置许可（F4 地形/领土规则） | 产量、工时 |
| 供水层 | 水源、水渠连通性、灌溉资格与基础工时 | 不直接改作物产量（只通过灌溉服务与作物批次 `irrigated` 标记） |
| 地力层 | 豆类轮作、养地状态、休耕恢复、地力 +1 | 不改灌溉工时、不叠加层数 |
| 作物层 | 产出什么、成熟/收获、原粮→面粉→面包 | 不拥有水源或地力状态 |
| 劳动效率层 | 工具、岗位、季节窗口、灌溉工时与磨损 | 肥料不改灌溉工时 |

### Stage A：结构化灌溉服务与任务锁源（`c320b65`）

- `irrigationServiceFor(b)` 返回服务描述：`{eligible:true, sourceType, sourceId, baseWorkSeconds, effectiveWorkSeconds, irrigationMultiplier:1.5}`；多水源不叠加，按有效工时→基础工时→直供优先→路径距离→数字 `sourceId` 稳定选源。
- `irrigationBaseWorkSecondsFor`：水井/蓄水井 12 秒，河岸水车 8 秒；`irrigationActionDuration(v, baseSec)` 复用个人幸福/宿舍节拍与工具速度，按 `baseSec/12` 缩放。
- 递归保护：查询工具覆盖率会经 `p2ToolPosts → plannedFarmToolJobs → fieldAction → fieldHasIrrigation → irrigationServiceFor → irrigationEffectiveWorkSeconds` 回到自身，内层回退基础秒数避免无限递归。
- 任务开始时在村民上锁定 `irrigationSourceId/Type/BaseSeconds/EffectiveSeconds`；完成时只按锁定工时执行；`irrigationLockStillValid` 在 tick 与生产周期恢复时校验来源服务；锁定来源停用/失效则取消任务、清零 `wait`，不中途换源。
- 生产周期捕获/恢复与原生存档保留锁；Stage A 既有 I1–I12 与新增 S1–S5 全过。

### Stage B：河岸水车（`2b5e040`）

- 新建筑 `waterwheel`：`1×1`、零固定岗位、成本 `{wood:5, stone:5}`（试点暂定）、基础灌溉工时 8 秒、服务半径 6 格。
- 放置与覆盖必须同时满足实际 F4 地形：`waterwheelRiverAdjacent` 用 `footprintCells` 四邻检查真实 `t.type==='water'`；`placeBlockReason` 拒绝内陆/水域/非领土；仅完工且启用且仍临河才提供服务。
- 新模型 `src/buildings/production/waterwheel.js`（576 tris、640 render tris，预览截图 `docs/assets/agriculture-waterwheel-2027-01-02.png`）；HUD/检查器/移动端/建筑预览器/GameAPI 目录接入。
- B1–B5 覆盖定义与 F4 地形放置、水位/临河校验、8 秒执行与磨损、多水源回退与锁源失效归零、原生存档往返。

### Stage C：水渠图网络（`13e0ac9`）

- 载体工程假设：水渠实现为 `1×1` 建筑 `channel`（成本 `{wood:1}`、零岗位），复用现有施工/存档/拆除/GameAPI 管线；**只有完工的渠道格才是图节点**，施工中不算。
- 节点 = 已完工渠道锚点坐标；边 = 上下左右四邻接；连通分量 BFS；水源（启用水井/蓄水井、启用且临河的水车）锚点与渠道节点曼哈顿 1 相邻即接入该分量；分量内有至少一个有效水源即 `supplied=true`。
- 农田距有效渠道曼哈顿 ≤2 格（`CHANNEL_ACCESS_MANHATTAN=2`）获得资格；渠道服务继承水源基础工时（井 12 秒、水车 8 秒），附加 `viaChannel:true, channelDistance, channelComponent`；服务选择与锁源校验统一走 `irrigationSourceService`，拆渠道/断网会让锁定服务变 null 从而取消归零。
- 脏标记 `channelNetworkDirty=true`：下一次查询统一重建并计数 `channelNetworkRebuilds`；标脏事件包括渠道建成/拆除、升级完成、水源启停、领土扩张、读档、seedBuild 等。重复查询不重建。
- 水渠模型 `src/buildings/agriculture/channel.js`（10 mesh、120 tris、184 render tris，预览截图 `docs/assets/agriculture-channel-2027-01-02.png`）；放置规则在 F4 实际领土内且拒绝水域/建筑/道路/树石。
- C1–C5 在 F4 22/44 地图上验证放置拒绝、四邻 BFS（对角不连、未完工不算节点、曼哈顿≤2、停用断网）、脏缓存、水车+8 格渠道送远与多水源不叠加、生命周期标脏。

### Stage D：渠道灌溉执行覆盖（`943824e`，生产逻辑复用 A/C，无需额外规则改动）

- D1：水井+水渠使水井直供半径外、距水渠≤2 格的田执行 12 秒灌溉，锁源为水井 id、计工具磨损。
- D2：锁定渠道任务后拆掉末段渠格 → 任务取消、`wait` 归零、清锁、作物不被标记已灌溉。
- D3：河岸水车经渠道到达半径 6 外农田，按 8 秒完成灌溉。
- 这四个场景也证明“渠道只改变服务资格/路径，不改变锁定工时与执行器”。

### Stage E：豆类轮作与地力（`bcde5bb`）

- 状态属于田区：`fieldSoilState/Year` 读取 `fieldGroup(b)[0]`；镜像写到田区各格只为原生存档与迁移可读。
- 有限状态机（实现于 `src/16-fields.js`）：
  - 普通 + 豆类**实际收获成功** → 养地，`soilYear=year`。
  - 同一年多个畦收豆类只维持养地并把年份固定为今年，不叠层；当年其他收获不消耗、也不吃加成。
  - 养地且 `soilYear < year` + 非豆类作物实际收获 → 该次产量 +1，随后回普通。
  - 整片田区休耕跨越年界（`advanceSeason` 年界钩子）→ 普通恢复为养地（授予年份记作刚结束年份，来年可用）。
  - 连续种大麦不惩罚，保持普通。
- 产量加法：`fieldYieldRawAmount = base + (irrigated ? base×(1.5−1) : 0) + (fertileActive ? 1 : 0)`，收获时再乘 `p2.fieldYieldMult(v,b)` 并保留两位小数；天气预报 `fieldHarvestForecast` 使用同一加法函数（不含个人/市集倍率，保持原来的保守口径）。
  - 大麦满配：`8 + 4 + 1 = 13`；未养地已灌溉 12；未灌溉普通 8。
- 迁移：`rebuildPlots` 在合并/拆分/部分拆除时迁移地力；拆分时养地只交给一个优先片段（已播种优先→更大→更早），避免拆田复制 +1；合并取“有养地的最新授予年份”；读档无旧 region 时从保存的镜像字段恢复。改作物不清地力。
- 持久化：`collectSaveData` 序列化 `soilState/soilYear`，原生存档与热快照自动包含；旧档缺字段按普通处理。
- 可见性：GameAPI `observe().buildings[].soilState/soilBonus`、田区摘要 `fields[].soilState/soilBonus`；检查面板与 HUD 地块提示显示「地力：普通/养地」。
- E1–E4 覆盖 FSM、加法 13 实际收割、豆类真实收获授予、改作物/读档/部分拆除重建/拆分不复制、观察/检查器/HUD 可见性。

## 实际结果

- `node tests/agriculture-irrigation.mjs`：**34 passed**（I1–I12、S1–S5、B1–B5、C1–C5、D1–D3、E1–E4），运行约 2.3 秒。
- `node tests/agriculture-cistern.mjs`：**8/8 passed**；`node tests/farm-task-binding.mjs`：**3/3 passed**；`node tests/r10-farm-impl.test.mjs`：**25/25 passed**；`node tests/f4-terrain-integration.mjs`：**10/10 passed**（合并 `origin/main` 后）。
- `node tests/core.mjs`：**534/534 passed**（第二次合并 `origin/main` `87dba37` 后全量，约 131 秒）；此前两次合并后全量均通过（533/533）。
- 预览器：`node tools/build-viewer.mjs` 产出 38 model modules；`python3 tests/building_viewer.py` **VIEWER SMOKE PASS**；水车与渠道截图均由项目截图工具生成并人工看图审查。
  - 水车：`docs/assets/agriculture-waterwheel-2027-01-02.png`（900×700，31 mesh/576 tris/640 render tris；木架、辐条水轮、引水槽；水轮部分被水槽遮挡，已记录）。
  - 水渠：`docs/assets/agriculture-channel-2027-01-02.png`（900×700，10 mesh/120 tris/184 render tris；浅水面、低石边、四角石墩、木板）。
- 既有基线测试治理注意：`tests/test-plan.mjs quick` 在本轮一次 180 秒限时运行中 `tests/zero-start.mjs` 报 `grid.frontierLayoutPlan` 未定义后超时；该文件本轮未改，列为合并后待核的既有选测问题，不把它算作本次通过证据。

## 尚未完成的对照实验（不可省略的边界）

本轮交付是**机制试点代码 + 单元/集成验证**。用户要求的 32 人 F4 合法存档多臂试验（无水利 / 普通水井 / 蓄水井 / 水车 / 水车+水渠 / 条件允许普通井+水渠、蓄水井+水渠）尚未运行，原因：

- 现有 32 人合法存档 `warehouse-fixture-seed77-12y.json` 是旧地形（无 F4 河流与领土约束），不能用来诚实测试“临河水车+水渠”；
- 仓库内尚无 F4 中后期合法存档。下一步应先用合法经营生成 F4 中型存档（或复用未来 F4 存档），再按相同农田布局、人口、工具覆盖、季节起点运行对照，观测灌溉完成畦数、夏季总人秒、工具磨损、秋收、霜害、每新增一粮总劳动；
- 轮作对照固定水利基线（建议普通水井或水车+水渠）比较连种大麦/豆麦轮作/休耕，至少跨 2–3 个年界，才能区分豆类养地与休耕恢复；
- 现阶段测试级证据只能证明契约正确性，不能替代真实体验与平衡结论。

## 重点审查位置

1. **水渠用 1×1 building 载体**：会阻挡寻路、占用建筑放置/拆除规则与施工序列。这是为复用施工/存档管线的工程假设；若体验证明阻路或施工过重，需要把水渠改成地形覆盖或可穿越层。
2. **试点数值**：水车成本 `{wood:5, stone:5}`、1×1、半径 6、8 秒；水渠每格 1 木；水渠继承水源工时（井 12/水车 8）——均未经多臂平衡验证。
3. **地力拆分规则**：拆分把养地只给一个优先片段，是防复制加成的工程选择；玩家观感上可能出现“同一块大田被路切开后只有一边显示养地”，需在后续体验/UI 审查确认是否接受。
4. **锁源语义**：锁的是 `sourceId` 而不是 `viaChannel` 路径；若锁定经渠道时渠道断开但同一水源仍能直供该田（田在原直供半径内），会按同一来源继续直供。当前实现里字段在直供半径内时本来就优先选直供，因此只在“原本田在直供外、渠道拆除后田又落回直供内”的几何变化下出现，属于需复核的边界。
5. **水渠模型观感**：1×1 方池+四角石墩在预览器可辨，但相邻水渠之间水面是否连贯、四角石墩是否显得重复，需要真机/浏览器视觉审查；本轮只完成单格预览器截图审查。
6. **测试治理**：新增 34 条测试全部折进 `tests/agriculture-irrigation.mjs`（不改 test-plan 预算命令）；上游 `zero-start` 选测异常和既有 GA16/GA20/SN9/persistence-farm-plan 等基线问题未混入本次修复。

## 复现与交接（明天从零开始）

环境：`/home/user/frontier-tool-model`，Node 22+、Python 3 + Playwright（预览器截图需要）。

```bash
cd /home/user/frontier-tool-model
git fetch origin
git log --oneline -10                 # 看本分支最近提交
node build.mjs                        # 拼回单文件 frosthold-threejs.html
node tests/agriculture-irrigation.mjs # 期望末尾 AGRICULTURE-IRRIGATION 34 passed
node tests/agriculture-cistern.mjs
node tests/farm-task-binding.mjs
node tests/r10-farm-impl.test.mjs
node tests/f4-terrain-integration.mjs
node tests/core.mjs                   # 全量核心回归，耗时约 2 分钟

# 预览器与截图
node tools/build-viewer.mjs
python3 tests/building_viewer.py
python3 tests/building_viewer.py --shot channel docs/assets/agriculture-channel-2027-01-02.png --rot 0 --w 900 --h 700
python3 tests/building_viewer.py --shot waterwheel docs/assets/agriculture-waterwheel-2027-01-02.png --rot 0 --w 900 --h 700

# 研究索引校验（需要先提交 docs 与截图）
node tools/research-index-check.mjs
```

代码入口速查：

- 灌溉服务/水车/水渠：`src/16-irrigation.js`（`irrigationServiceFor`、`channelNetwork`、`channelFieldAccess`、`channelServiceForSource`、`buildingDefs.waterwheel/channel`；UI 行与 `p2.irrigation`/`p2.channels` 导出也在文末）。
- 地力/轮作/产量加法：`src/16-fields.js`（`fieldSoilState`、`fieldYieldRawAmount`、`recordFieldHarvest`、`advanceFieldSoilNewYear`、`rebuildPlots` 地力迁移、`p2.soil` 导出）。
- 收获实际调用：`src/45-villager-ai.js` 收割分支 `amount=fieldYieldRawAmount(...)*p2.fieldYieldMult(v,b)` 与 `recordFieldHarvest`。
- 年界：`src/50-world-step.js` `advanceSeason` 调用 `advanceFieldSoilNewYear(year)`。
- 预报：`src/46-scenario-engine.js` `fieldHarvestForecast` 使用 `fieldYieldRawAmount`。
- 存档：`src/60-persistence-loop.js` 建筑映射新增 `soilState,soilYear`。
- API/UI：`src/61-game-api.js`、`src/35-hud.js`、`src/31-site-inspector.js`、`src/69-mobile-tools.js` 分类、`src/33-build-advice.js`。
- 模型/预览器：`src/buildings/production/waterwheel.js`、`src/buildings/agriculture/channel.js`、`tools/building-viewer/app.js`、`tools/building-viewer.html` 构建产物。

### 改动文件清单

- Stage A：`src/16-irrigation.js`、`src/16-fields.js`、`src/45-villager-ai.js`、`src/62-game-snapshot.js`、`src/61-game-api.js`、`tests/agriculture-irrigation.mjs`。
- Stage B：`src/16-irrigation.js`、`src/10-defs-buildings.js`、`src/35-hud.js`、`src/31-site-inspector.js`、`src/33-build-advice.js`、`src/69-mobile-tools.js`、`src/61-game-api.js`、`tools/building-viewer/app.js`、`tools/building-viewer.html`（生成物）、`src/buildings/production/waterwheel.js`、`docs/assets/agriculture-waterwheel-2027-01-02.png`、`tests/agriculture-irrigation.mjs`。
- Stage C：`src/16-irrigation.js`、`src/10-defs-buildings.js`、`src/00-scene.js`、`src/30-bootstrap-input.js`、`src/45-villager-ai.js`、`src/61-game-api.js`、`src/60-persistence-loop.js`、`src/35-hud.js`、`src/33-build-advice.js`、`src/69-mobile-tools.js`、`tools/building-viewer/app.js`、`src/buildings/agriculture/channel.js`、`docs/assets/agriculture-channel-2027-01-02.png`、`tests/agriculture-irrigation.mjs`。
- Stage D：`tests/agriculture-irrigation.mjs`（D1–D3）。
- Stage E：`src/16-fields.js`、`src/45-villager-ai.js`、`src/46-scenario-engine.js`、`src/50-world-step.js`、`src/60-persistence-loop.js`、`src/61-game-api.js`、`src/35-hud.js`、`src/31-site-inspector.js`、`tests/agriculture-irrigation.mjs`；另外 `src/69-mobile-tools.js` 与 `tests/core.mjs` 将水车/水渠纳入食物建造分类与 26 正式类型注册断言。
- 文档/索引：`docs/agriculture-water-network-pilot-2027-01-02.md`、`docs/research-index.json`、`docs/research-current.md`。
