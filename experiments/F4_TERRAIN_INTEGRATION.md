# F4 地形接入正式游戏（terrainVersion 3）交接

本分支把 F4 v0.2 的世界坐标地理场作为**独立地形版本**接入正式 Frosthold 游戏。
F1（legacy，terrainVersion=1）和 F3（terrainVersion=2）的生成器、存档和默认规则保持不变；
F4 只在显式指定 `terrain=f4` / `terrainVersion=3` 时启用。

当前分支：`exp/f4-terrain-integration-2027-01-02`；F4 已合入 `origin/main`。后续两个独立提交补齐了：
① 世界管理 UI 的 F4 新建入口（22/44、地形版本/总面积/初始经营面积）；
② 领土持久化与四邻域基础扩张（无资源/人口门槛）及土地/建造模式的领土边界。
以下测试在包含这两步的最新分支上重跑。

## 1. 怎么打开

先构建（仓库约定，构建产物不入库）：

```bash
cd /home/user/worktrees/f4-terrain-integration
node build.mjs
```

在浏览器打开 `frosthold-threejs.html?new=1&seed=2027&terrain=f4&size=22&tutorial=0`。
`size` 只接受 `22` 或 `44`（省略时默认 22）；`size=36/66` 或不等的 `w/h` 会明确报错。
如果当前浏览器已有存档，`?new=1` 会被安全规则拒绝；用新的浏览器上下文/无痕窗口，或先在游戏内
删除/重置世界再打开。也可以在「聚落 → 世界管理 → 新建世界」中选择地形「F4 世界坐标（22/44）」创建；
旧世界继续保留自身地形版本与尺寸。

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
  - `tests/f4-terrain-integration.mjs`：10 项集成回归（尺寸/嵌套一致/领土/开局审计/存档/F1F3 不变/拒绝非法输入/基础扩张/领土持久化与旧档兼容/解锁前资源预览）。
  - `experiments/f4-staged-growth.mjs`：真实无头游戏的三阶段经营实验（5→8→11→14），每阶段结束保存合法快照并
    用真实 `bootGame(nativeRaw)` 重载后再继续；记录采集入库、采集工时、批次、食物消耗/净盈余、各移民门槛采样、
    建房木材成本，输出 JSON 和保存的存档文件。
  - `experiments/f4-game-browser-smoke.mjs`：真实 Chromium/WebGL 冒烟并截图 22/44。
  - `tests/f4-world-territory-browser.mjs`：真实 Chromium 的世界管理 + 土地领土 UI 回归。

没有修改：森林密度、采集产量、工具倍率、人口准入/门槛、食物配方、挑战目标；也没有改 F1/F3 的默认行为。

## 3. 验证命令与预期结果

```bash
cd /home/user/worktrees/f4-terrain-integration
node build.mjs
node tests/f4-terrain-integration.mjs
# 预期：F4 INTEGRATION SUMMARY: 10/10 passed

node tests/f4-world-territory-browser.mjs --out-dir=/tmp/f4-ui-test
# 预期：PASS F4 world-manager creation (22/44), land territory unlock, overlay visibility, persistence and reload

node tests/core.mjs
# 预期：CORE SUMMARY: 531/531 passed（最新合并后重跑：531/531 passed，114565 ms）

node experiments/f4-staged-growth.mjs --seed=2027 --size=22 \
  --save-dir=/tmp/f4-saves-2027 --out=/tmp/f4-result-2027.json
# 预期：stop=all-stages-complete，三阶段都 passed，三份存档 reloadOK=true

node experiments/f4-game-browser-smoke.mjs --out-dir=/tmp/f4-game-smoke
# 预期：ok=true，无 console/page error，22/44 都 terrain=3、owned=4、pop=5、1 座在建议事厅
```

## 3.1 世界管理 UI 与领土扩张（2027-01-02 后续）

- **世界管理入口**（`src/70-pages.js`）：新建世界增加地形选择 `默认 F1/F3（18~36）` 与 `F4 世界坐标（22/44）`；选 F4 时提供 22/44 边长（宽高联动），确认框与页面摘要显示地形版本、总面积、初始经营面积；世界列表每行也显示 `F4 世界坐标 · 44×44（共 1936 格） · 初始经营区 484 格`。旧世界记录保留自己的 terrainVersion。
- **领土身份与扩张**（`src/00-scene.js`、`src/61-game-api.js`）：领土是固定 11×11 世界坐标块；初始拥有中央四块；`GameAPI.execute({type:'unlockTerritory',tx,tz})` 只允许解锁与已拥有领土四邻相邻且在固定地图内的领土，无木材/石料/人口成本；22×22 已满 4 块，44×44 可从 4 扩到 16 块。
- **复用统一领土查询**：建筑、道路、桥、耕地、清障、采伐/补种、采集/狩猎/林业/矿点范围与 `openingAudit` 都走 `tileInOwnedTerritory` / `territoryPlacementReason`；解锁后 `ownedCells` 484→605、森林 450→520、住宅候选 365→434（种子 2027 解锁 (1,0) 的实测）。
- **存档**：F4 世界写入 `world.territories:[[tx,tz],...]`；读档校验数组格式、整数坐标、地图边界、初始四块、无重复且与初始四块四邻连通，否则存档读取失败并给出明确中文错误。旧 F4 存档没有该字段时默认中央四块；重新读取旧档会清掉当前内存里多出来的已解锁领土（不泄漏）；比较快照时把缺失字段规范为初始四块。
- **边界表现**：`src/31-placement.js` 增加领土边界线（已拥有绿色、可解锁四邻金色）；正常经营隐藏，打开「土地」页或建造模式显示。土地页顶部显示 `领土管理 · 已拥有 x/y 块`、可经营/总面积与相邻解锁按钮；地图上点击金色边界的外围领土也会解锁（非相邻则提示只能解锁四邻）。
- **新增回归**：`tests/f4-terrain-integration.mjs` 扩至 9 项（T8 扩张/建设权限/资源访问/无成本，T9 存档重载/旧档默认/六类篡改拒绝）；`tests/f4-world-territory-browser.mjs` 用真实 Chromium 验证世界管理创建 22/44、土地页解锁、边界显隐（土地/建造显示，聚落与 Esc 隐藏）、保存重载和旧世界保留。

## 3.2 解锁前资源预览（2027-01-02 后续）

- **交互**：土地页相邻领土按钮改为「预览 (tx, tz)」；点击按钮或地图上的外围领土只选中并展示资源预览，不再直接解锁；预览卡顶部提供「解锁此领土（无消耗）」确认按钮。点击已拥有领土仍走查看/操作当前区域流程。非相邻的外围领土也可以点击查看资源，但卡片标明「未相邻 · 暂不可解锁」且不提供解锁按钮。
- **预览内容**（`GameAPI.surveyTerritory(tx, tz)`，只读）：11×11 格数；森林格/成树/可清木材；地表露岩格与地表石料；地下石料与铁矿石的矿床格数和剩余储量；水域格与河岸格（与水域四邻的陆地格）；草地/干地、3×3 农田候选与单格耕地候选（用正式 `canPlace` 扫描，明确标注候选锚点可能重叠、不是同时建设容量）；解锁成本当前为 0（木材/石料/人口），保留为后续研究而非立即加价。
- **不变量**：预览临时把目标领土加入所有权集合以复用 `canPlace`，完成后在 `finally` 中恢复，不改 `ownedTerritories`、存档或 `territoryOverlayRevision`；T10 验证了预览统计与解锁后 `openingAudit().geography` 的增量逐项相等（种子 2027 `(1,0)`：水域 28、森林 42、成树 70、河岸 22，解锁前后可经营格 484→605，拥有数仍为 4 直到确认解锁）。
- **地理决策数据**：新增 `experiments/f4-territory-survey.mjs`（只读、公开 API）输出各种子相邻领土的权衡，不合成任意总分；项目交付 `f4-territory-survey.json`。例如种子 2027 的 `(0,1)` 同时有 92 森林格/179 成树/90 农田候选与 180 石料/90 铁矿，而 `(1,0)` 有 28 格水域/22 格河岸但农田候选只有 41，说明相邻领土确实存在「林业+矿业」与「水岸+农业」的不同选择。
- **预期测试**：`tests/f4-world-territory-browser.mjs` 现在验证预览按钮 8 个、预览后仍未解锁（4/16、484 格）、资源卡片字段齐全、确认解锁后才变为 5/16、605 格；截图输出 `f4-land-preview.png`。

## 3.3 移动端响应式领土预览（2027-01-02 后续）

- **范围**：独立 UI 优化提交；不改 F4 地形、`world.territories` 存档格式、`surveyTerritory(tx,tz)` 资源统计契约与 `unlockTerritory()` 规则。
- **桌面端（不变）**：仍是土地管理内嵌预览卡（`territoryPreviewHtml` / `territoryUnlockPanelHtml`），资源四类字段与确认解锁按钮在卡片顶部。
- **移动端（`mobileHUD` 命中：≤600px 或 coarse pointer ≤1024px）**：不使用 Tab；土地页改成两态钻取——
  1. **土地管理**（`mobileTerritoryManagerHtml`）：紧凑显示可经营面积/总面积、已拥有领土数量与相邻领土预览列表（以及原有土地工具入口）；不再把整张长预览卡插进列表。
  2. **预览详情**（`mobileTerritoryDetailHtml`，只在 `territoryPreviewKey` 存在时进入）：隐藏列表和土地工具；顶部「‹ 返回土地管理」；标题显示目标坐标/相邻状态/121 格；首屏为森林、矿藏、农业、水域四项摘要（2×2）；四个资源详情用原生 `<details>` **默认折叠**；底部操作栏 `position: sticky; bottom: 0` 固定「确认解锁（无消耗）」按钮。
  3. **返回 / 解锁完成**：清掉 `territoryPreviewKey` 回到土地管理，并刷新已拥有/面积/相邻列表；管理列表的 `#pageContent.scrollTop` 在进入详情前记录并在返回/解锁后恢复。
- **共用逻辑**：手机详情与桌面预览都调用 `gameApiSurveyTerritory(tx,tz)`；解锁仍走同一个 `territory:unlock:tx:tz` 动作与 `uiGameAction({type:'unlockTerritory',...})`，没有复制统计或解锁规则。
- **地图高亮**：`src/31-placement.js` 的 `territoryOverlay` 增加当前预览领土的暖色半透明填充 + 亮色描边（`userData.territoryRole='preview'`）；`setTerritoryPreview` / `clearTerritoryPreview` 同步递增 `territoryOverlayRevision` 并立即刷新，因此面板滚动、折叠详情或切选另一块外围领土都不会丢失高亮。`GameAPI.observe().territory` 新增只读观测 `preview` / `previewHighlighted` 供浏览器回归断言。
- **状态与视角**：预览/返回/解锁都只改面板 DOM 与 `territoryPreviewKey`，不调用 `viewAt()` 或修改地图相机；关闭面板、切到其他页签时清理预览状态（避免旧高亮残留）。移动端详情页隐藏页头「土地管理 ›」入口，返回只走详情页顶部按钮，避免跳到完整页面丢失钻取语义。
- **新增回归**：`tests/f4-preview-mobile-browser.mjs`（真实 Chromium + WebGL/SwiftShader，390×844 手机视口）：验证引导页收起面板、F4 44 新建、土地管理 4/16 484 格与 8 个相邻按钮且无内嵌预览卡、详情隐藏列表/工具与 4 项摘要数值对齐 `surveyTerritory`、四个 `<details>` 默认折叠、底部固定解锁按钮在滚动后仍在面板内、地图 `previewHighlighted=true` 且滚动后保持、返回清预览并恢复列表滚动位置、解锁后 5/16 605 格并刷新统计、重载后无残留预览；截图输出 `mobile-f4-land-before.png` / `mobile-f4-land-preview.png` / `mobile-f4-land-preview-scrolled.png` / `mobile-f4-land-after.png`。
- **本轮验证命令**（在 worktree 根目录）：
  ```bash
  node build.mjs
  node tests/f4-preview-mobile-browser.mjs --out-dir=/tmp/f4-mobile-ui   # PASS
  node tests/f4-world-territory-browser.mjs --out-dir=/tmp/f4-preview-ui3 # PASS
  node tests/f4-terrain-integration.mjs                                  # 10/10
  node tests/core.mjs                                                    # 534/534（合并最新 origin/main 后）
  node tests/f4-mineral-oracle.mjs                                       # 4/4
  node tests/test-plan.mjs                                               # 70/70
  node tests/world-identity.mjs && node tests/mineral-range.mjs
  ```
- **预计未跑项**：完整 `tests/audit.py` 浏览器套件未跑；桌面端既有 `f4-world-territory-browser.mjs` 已覆盖内嵌预览布局保持。

## 3.4 预览状态边界回归（2027-01-02 后续）

- **统一清理入口**：`closePage()` 与 `openManagementPage()` 切到非土地页面时都走 `clearTerritoryPreview()`；该函数清空 `territoryPreviewKey`、递增 overlay revision 并立即调用 `refreshTerritoryOverlay()`。`openManagementPage()` 打开页面后也会立即刷新一次领土 overlay，避免关页再开或切页时高亮短暂残留。
- **断点迁移**：`mobileHUD` 变化时重建当前页并滚动到新布局顶部；从手机详情切到桌面宽度时保留 `territoryPreviewKey`，切到桌面内嵌预览并把预览卡滚入面板可见区；从桌面内嵌预览切回手机时恢复独立详情页并从顶部开始；土地管理列表在手机/桌面布局切换时统一回到顶部（不依赖媒体查询重排前被浏览器 clamp 的 `scrollTop`），而在手机内部进入详情再返回/解锁仍恢复进入前的列表滚动位置。
- **新增边界回归**：`tests/f4-preview-boundary-browser.mjs`（真实 Chromium/WebGL，390×844 ↔ 1200×900）验证：
  1. 手机详情 → 桌面内嵌预览 → 手机详情，`territoryPreviewKey`、解锁按钮动作、资源摘要/详情与 `surveyTerritory()` 始终对应，地图 `previewHighlighted=true`；
  2. 连续切换三个不同相邻领土（含偏好水域/铁矿目标）时高亮、解锁动作和全部资源字段同步更新；
  3. 关闭面板后 `preview=null`、`previewHighlighted=false`、`overlayVisible=false`，重新打开土地页恢复干净的土地管理；
  4. 预览中切换到非土地页面（聚落）时预览清空且高亮立即消失；
  5. 无预览时手机↔桌面土地管理布局切换后都从顶部展示，无越界滚动。连续运行 3 次 PASS。
- **测试质量清理（2027-01-02，不改生产代码）**：仅修改 `tests/f4-preview-boundary-browser.mjs`，按 P1–P4 提升证据质量：
  - P1：删除关闭面板后 `closed.scroll.top === closed.scroll.top` 的恒真断言；没有明确的关闭后滚动契约，不做无意义检查。
  - P2：手机详情补齐完整字段对照——森林格/成树/可清木、地下石料/铁矿石、地表露岩/地表石料、水域与河岸、草地/干地、农田/耕地候选，均与 `surveyTerritory()` 逐项一致；连续三个目标在手机摘要、手机折叠详情和桌面内嵌预览三处字段一致，防止摘要更新而详情残留旧数据。
  - P3：把关键固定 `waitForTimeout` 改为条件等待：布局/媒体查询状态、`GameAPI.observe().territory.preview`、高亮/overlay、解锁按钮坐标、手机/桌面面板出现与关闭都等到业务状态成立；不依赖固定延时。
  - P4：新增独立桌面非触控 context（`1200×900, isMobile:false, hasTouch:false`），验证真实鼠标点击预览、桌面页面滚动后高亮保持、内嵌预览卡可见，以及切到 390 手机详情再回 1200 桌面时恢复内嵌预览。
  - 说明：清理过程中发现桌面分支等待条件误用了 `[data-mobile-territory-manager]` 选择器（实际属性为 `[data-territory-manager-mobile]`），已修正，根因是测试选择器而非生产逻辑。
- **本轮验证命令**：
  ```bash
  node build.mjs
  node tests/f4-preview-boundary-browser.mjs   # PASS（含 P1–P4 清理）
  node tests/f4-preview-mobile-browser.mjs --out-dir=/tmp/f4-mobile-ui  # PASS
  node tests/f4-world-territory-browser.mjs    # PASS
  node tests/f4-terrain-integration.mjs        # 10/10
  node tests/core.mjs                          # 534/534
  ```

## 3.5 页面转换入口收口与课程导航回归（2027-01-02 后续）

### 动态复现（修复前基线）

用真实 Chromium + F4 44 世界复现：附加五年挑战 → 进入土地页预览 `(-1,-2)` → 点击顶部 `#lessonOpen`（`lessonClick('tab:plan')`）：

- 切到课程页后 50ms：`preview="-1,-2"`、`previewHighlighted=true`、`overlayVisible=true`（overlay 仍高亮）；
- 350ms 后：10Hz `refreshPlacement()` 才把 `overlayVisible` 置为 false，但 `preview` 仍是 `"-1,-2"`，`previewHighlighted` 仍为 true（overlay 子节点仍保留预览网格）；
- 再点土地导航返回：直接恢复旧的内嵌预览卡（`inline=true`），没有回到干净的土地管理。

### 最小修复：单一页面切换入口

`src/70-pages.js:36` 新增：

```js
function transitionPage(page){
 activePage=page;
 if(page!=='land')clearTerritoryPreview();
 renderPage();
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
}
```

所有直接修改 `activePage` 的入口都改为调用 `transitionPage()`：

- 普通导航：`openManagementPage()`（`src/70-pages.js:357`）；
- 概览/土地/建筑内跳转：`inspectManage()`、`inspectBack()`、`openGroup`（`:380,393,404`）、`page:` 动作（`:501`）；
- 课程/五年挑战：`lessonBar()` 的 `lessonStopped`/`lessonRecap`（`src/68-lesson-ui.js:178,181`）、`lessonSwitch()`（`:199,203` 经由 `onChallengeDetached`）、`lessonClick('tab')`（`:220`）、`onChallengeAttached()`/`onChallengeDetached()`（`:240,243`）。
- `closePage()` / `returnToMap()` 保持关闭面板时调用 `clearTerritoryPreview()` + 刷新 overlay（`src/70-pages.js:326,347`）；`mobileHUD` 断点变化仍保留手机列表↔详情的预览 key 迁移，不经过切页清理。

### 页面转换入口表（防回归）

| 入口 | 触发方式 | 代码路径 | 是否改变 `activePage` | 离开土地页时清理预览 | 刷新 overlay |
|---|---|---|---|---|---|
| 底部导航页签 | 点击 `#navPages [data-page]` | `openManagementPage()` → `transitionPage()` | 是 | 是（非 land） | 是 |
| HUD 资源/人口入口 | 点击 `[data-hud-page]` | `openManagementPage()` → `transitionPage()` | 是 | 是（非 land） | 是 |
| 关闭面板 / 地图返回 | `#pageClose`、`returnToMap()`、`closePage()`、快捷键数字 | `closePage()` | 否（保留 activePage） | 是（`clearTerritoryPreview()`） | 是 |
| 快捷键 H | 概览键点击页签 | click 页签 → `openManagementPage('overview')` | 是 | 是 | 是 |
| 快捷键 1–0 | 建造栏模式 | `closePage()` + `setMode()` | 否 | 是 | 是 |
| 地图点击外围领土 | 地图 pointer 事件 | `setTerritoryPreview()` + `renderPage()`（同页刷新） | 否 | 否（仅换预览目标） | `setTerritoryPreview` 内刷新 |
| 预览/收起/解锁 | 页面 `data-action="territory:*"` | `setTerritoryPreview` / `clearTerritoryPreview` | 否 | 收起/成功后清 | 是 |
| 建筑详情管理/返回 | `#inspectManage` / `#inspectBack`（build） | `transitionPage('build')` | 是 | 是（land→build） | 是 |
| 建筑分组/土地工具 | `[data-open-build-group]` | 设置 `buildGroup` 后 `transitionPage('build')` | 是 | 是（land→build） | 是 |
| 概览内 `page:` 按钮 | 概览 `page:economy` 等 | 事件委托 → `transitionPage(next)` | 是 | 是 | 是 |
| 课程/挑战顶部按钮 | `#lessonOpen` | `lessonClick('tab:*')` → `transitionPage('lesson')` | 是 | 是 | 是 |
| 快进检查自动暂停 | `lessonCheckStop` → `lessonBar()` | `lessonStopped` → `transitionPage('lesson')` | 是 | 是 | 是 |
| 五年挑战结算回顾 | 第五年冬末 `lessonRecap=true` → `lessonBar()` | `lessonRecap` → `transitionPage('lesson')` | 是 | 是 | 是 |
| 附加挑战 | 概览 `data-lesson="enter"` 或存档加载带任务 | `attachChallengeTask` → `onChallengeAttached()` → `transitionPage('lesson')` | 是 | 是 | 是 |
| 解除挑战 | 课程页 `data-lesson="leave"` | `detachChallengeTask` → `onChallengeDetached()` | 仅在当前为 lesson 时切到 overview；否则保持当前页 | 是（若切页） | 是 |
| 手机/桌面断点变化 | `mobileHUD` change | 保留 `activePage`，重绘并滚动到顶部/预览卡 | 否 | 否（架构要求保留预览目标） | 沿用当前可见状态 |
| 1Hz 自动刷新 | `setInterval` | `renderPage()` | 否 | 否 | 不改变 |
| 初始启动/读档 | `let activePage=lesson?'lesson':'overview'` | 初始化 / 首次 `renderPage()` | 初始化；读档中的挑战回调走 `transitionPage` | 初始 key 为 null；回调切页时清 | 首次渲染后由刷新循环/`setMode` 覆盖 |

**静态防回归**：`tests/f4-preview-boundary-browser.mjs` 启动时扫描 `src/*.js`，要求 `activePage` 只允许出现在声明和 `transitionPage()` 内，任何新入口直接赋值都会使测试失败。

### 新增浏览器验收（P1+P3 同提交）

在既有 `tests/f4-preview-boundary-browser.mjs` 独立桌面非触控 context（1200×900）中追加真实路径：

1. 土地预览 → 点击 `#lessonOpen` → 课程页：断言 `preview=null`、`previewHighlighted=false`、`overlayVisible=false`；点土地导航返回后直接进入干净土地管理（无内嵌预览卡/手机详情）；
2. 土地预览 → 通过事件委托触发 `data-action="page:economy"` → 经济页同样清空预览，返回土地页是管理器；
3. 土地预览 → 点击真实「快进 60 秒检查」按钮 → `GameAPI.advance(60)` 触发 `lessonCheckStop` → `lessonBar()` 自动切课程页：同样清空预览，返回土地页是管理器；
4. 土地预览 → 点击真实「打开土地工具」(`data-open-build-group="land"`) → 建筑页：预览清空、高亮消失（overlay 仍按建筑页规则可见），返回土地页是管理器；
5. 课程页点击真实「解除挑战」按钮 → 概览页：无残留预览；返回土地页仍是干净管理器。

修复后同一动态复现脚本结果：点击 `#lessonOpen` 后 50ms 即 `preview=null`、`previewHighlighted=false`、`overlayVisible=false`；返回土地页 `inline=false`、`manager=true`。

```bash
node build.mjs
node tests/f4-preview-boundary-browser.mjs   # PASS（含页面转换闭合）
```

## 3.6 状态审计后续：移除 farmSpeed 死字段（2027-01-02，单独提交）

- **删除内容**：`src/16-fields.js` 中无任何读写消费者的运行时字段 `farmSpeedCache`、`farmSpeedComputing`；`src/61-game-api.js` 的只读 `gameApiReadFarmCache` 仅保留 `handmillPlan` 保存/恢复；`src/62-game-snapshot.js` 不再捕获/恢复这两个字段。
- **旧快照兼容**：不改快照版本和业务语义；`gameSnapshotCompare()` 对旧快照里仍携带的 `farmSpeedCache/farmSpeedComputing` 做窄规范化后比较，避免历史夹具因已移除死字段被误报差异。新增 `tests/snapshot.mjs` SN7b：新快照不含这两个字段；旧快照副本注入这两个字段后仍可 `restore()`，恢复瞬间与后续 120 秒轨迹一致，且比较为 equal。
- **验证命令**：
  ```bash
  node build.mjs
  node tests/snapshot.mjs                  # SN7b PASS；SN9 为基线已有失败（见下）
  node tests/production-target-projection.mjs  # 3/3（真实 P30-industry 旧夹具恢复后 compare equal）
  node tests/core.mjs                      # 535/535
  ```
- **基线既有失败记录**：在 `b07009d` 基线 worktree 复现，`tests/snapshot.mjs` 的 SN9（测试前提：分支应改变岩石/石料状态）与 `tests/snapshot-feedback.mjs`（第 16 行 `fresh.api.execute(action).ok`）均失败，与本轮清理无关，本轮未修改这两个测试前提/夹具。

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
