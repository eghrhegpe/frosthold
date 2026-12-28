# 霜林领地 · 3D 即时经营 —— 原型修复报告

修复后的单文件游戏：`frosthold-threejs.html`（约 87 KB，原附件 69 KB，原始附件 `Downloads\frosthold-threejs.html` 未改动）。

## 结论

原始附件是一份"看着完整、其实跑不起来"的原型：**只要时间一走，整个经济就冻结**——村民永远走不到岗位、工地永远停在"清障中"、食物只减不增，10 分钟内从 86 掉到 0。根因是 3 个致命代码缺陷（括号嵌套错误、寻路只取了 x 坐标、工地寻路把远处格子当最近目标）。修掉这 3 个之后，又暴露并补齐了一批"界面写了、逻辑没有"的机制：拆除退款、工地清障入库、人口增长、食物存储上限、哨塔与狼群、采石、存档恢复。

现在：**自动审计 74/74 通过（S1–S13），建筑-地块对齐检查 23/23 通过，真实鼠标点击可完成放置/扩张/采石/铺路，桌面与 390×844 移动端截图均无报错。** 第二轮（第七、八节）补齐了 P0 玩法承诺（道路真实提速、季节真实影响产量、狼群常驻警示条、种子随机）并把渲染从 691 draw calls 压到 131。第三轮（第九、十节）补了无浏览器的 Node 核心回归 `tests/core.mjs`（当时 22 项，现 24 项，约 9 秒），它当场抓出 2 个拆除操作破坏资源/人口上限的真实缺陷并已修复。第四轮（第十五节）把村民部件改为实例化渲染：draw calls 不再随人口增长（7 人 136 → 30 人 365，改后恒定为 82），并补上季节产量回归；当前 `core.mjs` **34/34**、审计 **125/125**（S1–S23）、对齐 **23/23**。第七、八轮补齐 Phase 1 全部切片（木柴链、冬季告警 HUD+总览红条、采集小屋森林依赖）与可并行扩展钩子层 P2-0（`src/11-p2-hooks.js`）；第九轮用「P2-0 接入层 + 三卡零冲突并行」一次性落地 Phase 2 的 2.1 工具链、2.2 食物分品类、2.4 狩猎小屋（第二十一节）；第十轮补齐 2.3 健康与幸福度（第二十二节），Phase 2 四条命脉全部落地。

## 怎么运行

1. 双击 `frosthold-threejs.html`，用 Chrome / Edge 打开即可（首次需联网：`three@0.180.0` 从 jsDelivr CDN 加载）。
2. **日常改动先跑最快的核心回归（Node，约 9 秒，不需要浏览器/Playwright）**；提交前再跑一遍浏览器审计：

```powershell
cd "C:\Users\zhujieling11\Doubao\chats\2026-12-28\new-chat-22"
node tests\core.mjs                                  # 24 项核心回归（约 9 秒）——写逻辑后先跑这个
node tests\core.mjs --update-golden                  # 仅当你有意改了数值/平衡，才重写 tests\golden.json
```

3. 重跑浏览器端验证（本机路径，按顺序，**不要并发跑两个 headless Chromium**，SwiftShader 抢 CPU 会互相拖到超时）：

```powershell
$py = "C:\Users\zhujieling11\AppData\Local\Python\pythoncore-3.14-64\python.exe"
cd "C:\Users\zhujieling11\Doubao\chats\2026-12-28\new-chat-22"
& $py tests\audit.py frosthold-threejs.html        # 74 项功能审计（S1–S13，约 45 秒）
& $py tests\check_align.py frosthold-threejs.html  # 23 项建筑网格对齐检查
& $py tests\profile.py frosthold-threejs.html      # 性能画像（draw calls / 模拟耗时）
& $py tests\shots.py frosthold-threejs.html        # 重新生成 tests\shots\*.png
```

> 测试用 `tests\harness.py` 起本地 HTTP 服务，只在 `_serve\` 的临时副本里注入 `window.__frost` 调试钩子读取模块内变量，磁盘上的游戏文件不被改动。

## 一、3 个致命缺陷（根因 → 修复）

### 1. `stepVillagers` 括号嵌套错误 —— 状态机只对"空闲"村民生效

- **现象**：`toWork` 的 4 个村民 300 秒内一步没走（坐标几乎不动），宅基地/农田不产出，`food` 86 → 44 → 0，`wood` 72 → 72，`removedForest` 0。
- **根因**：`if(v.state==='idle' && gameTime>=...)` 的代码块一直开到函数结尾，导致移动与工作分支（`toWork / working / toBuild / clearingSite / building / return / toRock / workingRock / toSite / toClearSite`）全部挂在 `else if` 链上、只在 idle 分支条件不成立时才可能进入，实际永远进不去。
- **修复**（约 215–290 行）：整段重写为 `releaseVillager` / `rockApproach` / `assignIdle` / `stepVillagers` 四个职责清晰的函数，状态机按 `state` 派发，不再嵌套。

### 2. `findPath` 的 `toCell` 只接收 1 个参数

- **现象**：修完第 1 条后村民仍原地打转或走到错误坐标。
- **根因**：`const toCell = v => ({x: floor(v+HALF), z: floor(v+HALF)})`，调用 `toCell(sx)`、`toCell(tx)` 时 z 也用了 x 的值 → 起点/终点网格化错误。
- **修复**（第 166 行）：`const toCell = (x,z) => ({...})`，调用改为 `toCell(sx,sz)` / `toCell(tx,tz)`。

### 3. `siteApproach` 把 r=0..5 所有环候选合并后取最近

- **现象**：村民走到堆场旁边就停下"工作"，工地障碍不清、材料不送、进度永远 0。
- **根因**：村民自己站的格子（堆场 1.5, 1.5 一带）被合并进候选集后成为距离 0 的"最近可达点"。
- **修复**（第 194 行）：逐环尝试，返回第一个可达环；并补了 gx/gz 边界检查。

## 二、其余修复（界面承诺 vs 实际行为）

| 模块 | 原问题 | 修复 | 验证 |
|---|---|---|---|
| 地块生成 | 初始伐木场压着 3 棵树，伐木场/议事厅/农田各压石块，5 个村民出生在议事厅里 | 已拥有领土（\|wx\|,\|wz\|<4.5）中心 9×9 强制为草地；村民移到 `seedBuild` 之后创建 | S1.2/S1.3/S1.5：0 棵树、0 石块、0 人压建筑 |
| 村民出生/闲逛 | `(rnd()-.5)*2` 出生在原点 | `getHomeSpots()` 取堆场周边可走空地 + `spawnVillager()`；idle 只在和平空地慢速闲逛 | S2.4、S1.5 |
| 拆除建筑 | 拆了后挂在该建筑上的村民永远停在旧 job；工地/网格残留；不打退料 | `demolish`：释放所有 `job===b` 的工人（返还携带木材）、未完工工地退 `materialsDelivered`、完工建筑退 35% 木材、从 world 移除 `mesh` 与 `site`、标记 `removed`；`stepVillagers` 顶部统一清理 | S4.1–S4.7（退 20 = 10 已送 + 5×2 身背） |
| 工地清障 | 树/石清了不计入库 | 树 +2 木材、石 +1 石料入账并提示"工地清障 i/n 完成（…入库）" | S3.5/S3.6 精确吻合 72+12−13=71 |
| 人口增长 | 写了"人口上限 +3 / 吸引新居民"，但没有任何增员逻辑 | `popCap()=5+3×完工民居`；`stepWorld` 里 `popTimer` 计时（默认 12 s，之后 20 s），条件 `villagers.length<popCap() && food>=20` 时扣 10 食物并 `spawnVillager()` | S3.7：5 → 8；S6.4：重载后 8 = 8 |
| 食物存储上限 | 无上限，离线/放置会无限涨 | `foodCap()=150+120×完工农田`；农田交付、离线收益均被截断；总览显示"当前食物库存 · 上限 X" | S7.1/S7.2：1h/8h 离线均封顶 270 |
| 离线收益 | 上限 8 小时、农田按满速折算 | 上限收到 30 分钟、农田按 25% 效率、并逐段累计冬季消耗；结果再 `min(foodCap(), …)` | S7 |
| 存档 | 不存 `popTimer`；重载后不补人 | `save/load` 存读 `popTimer`，`load` 按 `min(人口, popCap())` 补 `spawnVillager()` | S6.1–S6.5 |
| 哨塔 | `watch` 需要 2 个守卫且射程逻辑对突袭无效；狼群只有倒计时没有实体 | 哨塔 `jobs:0`、自动射击（9 格内 3 dps，每 0.45 s 一根 `THREE.Line` 曳光，存 `effects` 里每帧清理）；`spawnRaid()` 生成 2 只低模狼从西侧逼近（hp 16），到达扣 12 食物，被击退给提示 | S8.1–S8.6：无塔扣 12 食物；有塔"哨塔击退了狼群" |
| 采石 | 工具栏没有入口，`excavations` 只写不用 | 新增"⛏ 采石"按钮（`data-build="quarry"`）、点击岩石入队、空闲居民 `toRock→workingRock` 开凿 12 s、`removeBoulder` 清任务并释放 worker、完工 +5 石料并运回 | S11.4/S11.5：石料 28 → 33 |
| 扩张 | 不能扩张到岩石地块（与文案矛盾） | 只排除水域；土地页文案改"相邻中立地块（水域除外）" | S11.2 |
| 建筑与地块错位 | 3×3 建筑（议事厅/农田）网格中心在 x−0.5，而网格体画在整数 x 上 → 比占地偏出半格、会与相邻建筑视觉重叠 0.5 格 | 新增 `meshOffset(type,rot)`：奇数边长向 −x/−z 平移 0.5 格，`makeBuilding` / `makeConstructionSite` / 放置预览 / 检视面板旋转统一使用 | `check_align.py` 23/23，四个朝向均 dx=dz=0 |
| 提示噪点 | 每次例行送达都 `message()`，会把"狼群逼近/击退"警告刷掉 | 去掉工地送达、堆场例行送达两条提示，保留清障入库/石料入库/完工/狼群/扩张等关键提示 | 截图 06 复测：击退后状态条保持"哨塔击退了狼群，聚落安全了！" |
| 页面文案 | 居民页写着"独立劳工清场与工地配送仍待实现"，还引用已不存在的 `toClearSite` 状态 | 删除/改写对应文案 | S9 全页面渲染无报错 |

## 三、实测数据：原始附件 vs 修复版

| 指标 | 原始附件（基线审计） | 修复版（`tests\audit-fixed.log`） |
|---|---|---|
| 初始 300 s 砍伐产出 | wood 72 → **72** | 72 → **168** |
| 初始 300 s 食物 | 86 → **44.4** | 86 → **269.5**（上限 270） |
| 20 分钟 | food **0**，removedForest **0**，4 人卡 `toWork` | food 269.6，removedForest 24，无人卡死 |
| 初始世界压建筑 | 3 棵树 + 3 处石块 + 5 人出生在议事厅 | 全部为 0 |
| 放置工地（含 12 棵障碍树） | 300 s 后 progress 仍 0 / clearing | 20 s clearing → 60 s materials → 100 s building 0.77 → **120 s complete** |
| 工地清障入库 | 不计入库 | 12 棵树 +24 木；72 + 24 − 25 = 71，与实测 71 一致 |
| 房屋完工后人口 | 5 → 5 | 5 → **8** |
| 拆未完工工地 | 只退一半或幽灵进度 | 实测 wood 123 → 143：已交付 10 全额退回，另返还工人身上携带的 10 |
| 离线 1 h / 8 h | 无上限 | 均截断到 270（上限） |
| 狼群 | 无实体，仅倒计时文案 | 无塔扣 12 食物；有塔击退（S8.5） |
| 真实鼠标点击 | 基线里扩张/铺路存在失败项 | S11 7/7：扩张 −15 食物、采石 −0/+5 石、铺路 −2 木 |
| 审计合计 | 基线中途运行：S1–S2 共 12 项中 5 项 FAIL，S3 施工 300 s 后进度仍为 0 | **64/64 PASS** |
| 建筑-地块对齐 | 3×3 偏 0.5 格 | **23/23 对齐** |
| 页面运行时错误 | 无 | 无（仅 favicon 404） |

> 基线数据来自会话中途对原始附件跑的同一套审计（`tests\audit.py tests\baseline.html`）；之后测试钩子新增了修复版才有的变量（`excavations`、`popCap` 等），钩子注入到原始附件上会直接抛 `ReferenceError`，所以现在 `audit-baseline.log` 不能直接重跑出基线结果。

## 四、重点审查位置（`frosthold-threejs.html` 行号）

| 行 | 内容 | 建议关注 |
|---|---|---|
| 166 | `findPath` | `toCell(x,z)` 与 8 邻域/代价逻辑 |
| 194 | `siteApproach` | 逐环尝试、越界检查 |
| 215–290 | `releaseVillager` / `rockApproach` / `assignIdle` / `stepVillagers` | 状态机派发、岩镐完成顺序（先 `q.worker=null` 再 `removeBoulder`） |
| 92 | `meshOffset` + `makeBuilding` / `makeConstructionSite`（92、101） | 奇数边长 3×3 的 −0.5 偏移 |
| 147–148 | `popCap` / `foodCap` | 人口与食物上限公式 |
| 120–122 | `getHomeSpots` / `spawnVillager` | 出生点只在堆场周边空地 |
| 136 | 检视面板的旋转/拆除处理器 | 旋转后重算 `meshOffset` 并同步 `site` |
| 324–327 | `spawnRaid` / `clearRaid` / `watchTowersFire` | 哨塔 9 格半径、3 dps、曳光线入 `effects` |
| 336–337 | `save` / `load` | `popTimer`、`excavations`、补人口 |

## 五、已知风险 / 未解决项

1. **初始森林是有限资源**：伐木场周围 24 棵近树约 4–5 分钟砍完，之后 `wood` 停在 168、会有 3 个空闲村民——这是"碎石和森林都是有限资源，不会再生"的设计结果，需要靠扩张领土/迁建伐木场继续，不是卡死。目前 4 个测试场景依赖扩张后再放伐木场。
2. **存档范围**：不存狼群突袭状态（重载后 `raidTimer` 重新从 150 s 计时）、不存村民个体（岗位/携带/坐标，重载后按人口补到堆场周边）。`excavations`、`removedForest`、`clearedRock`、`owned`、`roads`、`popTimer` 均入档。
3. **玩法取舍（可回退）**：哨塔改为无需守卫自动射击；离线收益从 8 h 收到 30 min、农田 25% 效率并按季节平均产量 0.9 折算（`.225`）。如果希望恢复原设定，改 `buildingDefs.watch.jobs` 和 `load()` 里的 `30*60` / `farmSlots*.225` 两处即可。季节产量系数在 `SEASON_YIELD`，想调冬季难度只改这一个数组。
4. **移动端工具栏**：总宽约 1069 px，需要横向滑动（可用，但首屏只露出前 3–4 个按钮）。
5. **性能**：只在 headless SwiftShader 下跑过，不代表真实 GPU 帧率；`document.body.dataset.fps` 可在真实浏览器控制台查看。
6. **CDN 依赖**：Three.js 走 jsDelivr，断网时打不开；需要离线版可把 three.module.js 内联或放同目录改 importmap。

## 六、测试设施

| 文件 | 用途 |
|---|---|
| `tests\harness.py` | 起 HTTP 服务、在临时副本注入 `window.__frost`、headless Chromium 启动（自动找 ms-playwright 缓存里的 chromium-1228，SwiftShader WebGL） |
| `tests\audit.py` | S1–S13 共 74 项功能审计；`python tests\audit.py <html> [s1 s2 …]` |
| `tests\check_align.py` | 建筑网格中心 vs 占地格质心；含四个朝向、检视面板旋转 |
| `tests\profile.py` | 性能画像：`renderer.info`（draw calls/三角面/几何体）、材质数、单步模拟耗时、HUD 耗时、rAF 帧数 |
| `tests\shots.py` | 生成 7 张截图到 `tests\shots\`（加载、150 s 总览、狼群突袭、土地/采石页、移动端等） |
| `tests\baseline.html`、`tests\baseline-shot.png` | 原始附件副本与基线截图，仅作对照 |
| `tests\audit-fixed.log` | 修复版最新一次完整审计输出（74/74） |
| `tests\profile-before.log` / `tests\profile-after.log` | 优化前 / 优化后的性能画像原始输出 |
| `tests\core.mjs` | **新增**：Node `vm` 直接跑 `frosthold-threejs.html` 里的真实 module（去 import、stub THREE/DOM），24 项核心回归，约 9 秒 |
| `tests\golden.json` | **新增**：T6 三年脚本局的确定性快照基线（食物/木材/石料/人口/建筑/交付累计/村民状态） |

## 七、第二轮：P0 玩法（承诺即兑现）

| 改动 | 之前 | 现在 | 验证 |
|---|---|---|---|
| 道路提速 | 只改 A* 代价（0.82），实际移动速度固定 → 可能为抄近路反而绕远 | `moveAlongPath` 按村民所在格判断 `t.road`，移速 ×1.35；A* 仍偏好道路 | S12.1：同一条 6 格路，草地 118 步、铺路 89 步（×1.33） |
| 季节产量 | 农田产量恒 6，季节只影响冬季耗粮 | `SEASON_YIELD=[0.8,1.3,1.2,0.3]`：春 4.8 / 夏 7.8 / 秋 7.2 / 冬 1.8，收获时按当季系数进 `carryAmount`；离线收益按平均 0.9 系数折算（`.225`） | S12.2 夏季实测携带 7.8；S12.3 冬季实测 1.8；S2 20 分钟食物仍不为 0 |
| 狼群警示 | 只写进 `#status`，几秒就被后续消息覆盖 | 顶部常驻红色警示条 `#raidAlert`："⚠ 狼群自西侧逼近 · 距议事厅 X 格 · 已受创 N%"，`spawnRaid/clearRaid` 立即刷新、渲染循环 10 Hz 更新，狼群消失才隐藏 | S12.4 显示且 1 秒后仍在；S12.5 清除后隐藏；截图 `tests/shots/06-raid.png` |
| 确定性 | 空闲闲逛用 `Math.random()` | 改用已有种子 PRNG `rnd()`（`seed=719`） | 回归全过 |
| 文案对齐 | 农田/道路/土地页描述与机制不符 | 农田 desc 写明"夏秋高产、冬季歉收"；道路提示与土地页写明"移速 +35%"；总览"实际交付累计"小数四舍五入显示 | S9/S11.6 仍通过 |

## 八、第二轮：性能（CPU 与 GPU 分工）

**先量再改（`tests/profile.py`，同一台机器 headless Chromium + SwiftShader，1280×800，5 建筑 7 村民的常规局面）：**

| 指标 | 优化前 | 优化后 | 说明 |
|---|---|---|---|
| draw calls | **691** | **131** | −81% |
| 场景内 Mesh 对象 | 703 | 143（其中 11 个 InstancedMesh） | 地形 484→4、料堆 ≤96→3 |
| 几何体 / 材质数 | 208 / 62 | 38 / 25 | 全部走共享缓存 |
| 三角面 | 23,474 | 23,404 | 几乎不变（负载在调用数不在面数） |
| 单步模拟耗时（stepWorld） | 0.0177 ms | 0.0063 ms | ≈3× 更快；20 步/秒 → 0.13 ms/秒 |
| 单次 `renderer.render`（软件光栅） | 1.68 ms | 1.00 ms | 仅作同环境对照，非 GPU 实测 |
| rAF 帧数（软件光栅） | 32.5 | 27.5–32 | 噪声范围内，无参考意义 |
| 阴影贴图刷新 | 只在启动渲染一次（之后新建/拆除建筑、村民移动都不更新阴影） | 结构性变化立即刷新 + 无变化时 4 Hz 节流刷新 | 修复"幽灵阴影"并避免每帧重绘 |

**具体做了什么：**

1. **地形 484 个 Mesh → 4 个 InstancedMesh**（按材质分桶：grass / grass2 / forest / water），矩阵只在启动上传一次；岩石地块本就用草地材质，`removeBoulder` 不再需要改材质。
2. **堆场料堆 ≤96 个独立 Mesh（每堆还各建一份几何体+材质）→ 3 个 InstancedMesh**（木/食/石各 32 实例），`syncStockpile` 只在可见数量变化时重写矩阵（`userData.n` 缓存），并用 `DynamicDrawUsage`。
3. **几何/材质缓存**：`boxGeo(w,h,d)`、`coneGeo(r,h)`、`plainConeGeo`、`_edgesGeoCache`、`_siteGeoCache`；建筑（民居/农田/伐木场/哨塔/议事厅）、施工牌、村民（身体/头/兜帽/背包/四肢/工具/货物）、狼、道路全部共享同一批 BufferGeometry 与 Material；农场土壤/作物行、村民外衣 5 色、兜帽、四肢等材质提升到 `mats`。
4. **阴影**：`renderer.shadowMap.autoUpdate=false` 保留，但补上 `shadowDirty` 脏标记（放置/拆除/完工/砍树/铺路/狼群出现）和"无变化 250 ms 刷新一次"的节流；之前只渲染了一次阴影贴图，新建建筑不投影、拆掉的建筑留影子。
5. **模拟与表现解耦**：`stepWorld` 内不再写任何 DOM（原来每 0.05s 一次 `refreshHUD` + 季节/时钟文本，快进 300 秒会执行 6000 次）；改为渲染循环里按**真实时间 10 Hz** 刷新 `refreshHUD / refreshSeasonHud / refreshAlert`。快速点击时的即时反馈仍由各按钮处理函数里的 `refreshHUD()` 保证。
6. **热点缓存**：`getHomeSpots()` 结果按 `_spotsVersion:buildings.length:未完工数:clearedRock.size` 缓存；闲逛时不再每次重算+排序。
7. **种子随机**：模拟里的 `Math.random()` 全部替换为 `rnd()`。

**设计原则（给后续扩展用）：**

- **CPU 只做"变的数据"**：每个模拟 step 只更新数值状态（坐标、进度、资源），不碰 DOM、不碰 Three 对象；DOM 10 Hz、阴影 4 Hz、模拟固定 20 Hz 各跑各的频率。
- **GPU 只做"不变的数据"**：地形、树、岩石、料堆全部实例化，矩阵一次性上传；变化才 `needsUpdate`。单个角色由十来个独立 Mesh 组成（约 15 draw call/人），村庄到 30 人时约 +400 draw call——这是下一步真正要 GPU 化的地方（合并成 SkinnedMesh 或 InstancedMesh + 顶点着色器做步行动画）。
- **动画优先放着色器**：水面、树叶摆动这类不需要 CPU 知道的动画适合用 `onBeforeCompile` 顶点偏移实现（本次未做，风险低但收益也小）。
- **别把 draw call 当三角面**：本作只有 2.3 万三角面，瓶颈是 691 次调用和 62 个材质切换；先看 `renderer.info.render.calls`、再看 `triangles`。
## 九、第三轮：最小核心测试（先跑 9 秒的那个）

### 做法：不搬代码，直接把页面里的真模块拉进 Node

`tests\core.mjs` 读取 `frosthold-threejs.html`，取出 `<script type="module">` 全文，去掉两行 `import`，放进 Node 的 `vm` 上下文里执行；`THREE`、`OrbitControls`、`document` 都用自动 Proxy stub。之后通过注入的 `globalThis.__sim` 直接调 `stepWorld / placeBuilding / inspect / demolish / fast …`。

**能这么干的前提，是上一轮把模拟和表现拆开了**：`stepWorld` 不碰 DOM、不碰 Three 对象（HUD 10 Hz、阴影 4 Hz 都在渲染循环里），所以 Node 里算出来的数值和浏览器里是同一份。

### 为什么是"最小"：24 项检查覆盖什么

T0.1 是 `core.mjs` 的第一条检查——构建产物 `frosthold-threejs.html` 必须与 `src/*.js` 当前内容一致（改了 `src` 忘了 `node build.mjs` 会直接失败）。

| 组 | 项数 | 验证内容 | 能替代多少浏览器测试 |
|---|---|---|---|
| T0 构建一致性 | 1 | T0.1：构建产物 `frosthold-threejs.html` 与 `src/*.js` 当前内容一致 | `node build.mjs --check`，防止改了源码忘构建 |
| T1 启动健全性 | 4 | 22×22 世界、3 个初始建筑、5 村民；初始占地无岩石；村民不刷在议事厅里；资源有限 | 启动类冒烟基本可省 |
| T2 默认经济 | 5 | 300 s 伐木 +96 木；农田产粮且不超上限 270；20 分钟默认挂机资源不枯竭、无 NaN；季节产量回归（同一农场夏季收获 7.8 / 冬季 1.8） | 挂机/经济回归可省 |
| T3 建造账本 | 3 | 在森林格上建民居：清障 3 棵树 = +6 木、成本 −25、`obstacles/clearedWood` 记在建筑上，账目分毫不差 | 这条最容易回归，浏览器里慢且难查 |
| T4 拆除 / 暂停 / 岗位 | 6 | 拆除释放全部工人；退款规则（未完工退已交付，完工退 35% 成本）；无僵尸状态；暂停农场立刻放人；**占满的民居禁止拆除**；**拆农场时存粮压回新上限** | 不变量级别，浏览器 UI 测不到 |
| T5 随机机器人模糊测试 | 3 | 固定种子 3000 s / 60000 tick，每 5 秒做一次随机合法操作（放置/铺路/扩张/拆除/调岗/改目标/采石），**每个 tick 检查 6 条不变量**：交付后资源不下降、村民状态合法、不在行进中的村民不滞留、不给已拆建筑干活、坐标不越界、人口/食物不超上限 | 覆盖度最高，靠人写用例写不全 |
| T6 三年脚本局 + 金快照 | 2 | 固定种子 + 固定建造顺序跑满 1080 s，比对 `golden.json`（食物 389.45 / 木材 70 / 石料 18 / 人口 8 / 7 座建筑 / 交付累计 / 砍树 30 / 道路 6 / 领土 64 / 村民状态） | 相当于"玩法没被悄悄改掉"的锁 |

`golden.json` 语义：文件不存在时首次运行自动生成基线；手动跑 `--update-golden` 才覆盖。正常回归只读、只比较，不会写盘。

### 这套测试当场抓到的 2 个真实缺陷（已修，都在 `$('demolish').onclick`）

| 缺陷 | 触发 | 之前 | 现在 |
|---|---|---|---|
| 拆掉住满人的民居 → 人口 15 > 住房上限 8 | 3 年随机对局里机器人反复随机拆房 | `popCap()` 直接 −3，多出来的人照样在村里走，HUD 显示 15/8 | 完工且"拆了会让 `popCap()−3 < 村民数`"的民居拒绝拆除，提示"这栋民居里还住着居民"；空置/在建民居仍可正常拆 |
| 拆掉产满的农场 → 存粮 250 > 新上限 150 | 机器人随机拆农田 | `foodCap()` 从 270 掉到 150，`resources.food` 不回收，直接破上限 | 拆除后若存粮超出新上限，立即压回上限并提示"超出储粮上限的 N 食物已损耗" |

修完再跑：T5 的 `capBust` 从 30731 → 0，`pop>8` 归零。浏览器审计 70/70、对齐 23/23 重跑均未受影响（S4 拆农场时存粮远低于上限，不触发新逻辑）。

### 另外 3 个失败是测试自己的口径错，不是游戏错（已改测试）

- T3 原来在初始 9×9 广场里找"带森林的格"——广场格被强制设成草地，根本没有树；而且没停掉初始伐木场，清障树数和伐木产出混在一起。改成先开出外圈领土、停掉初始伐木场再测，账本正好对上（+3 棵×2 −25 = −19）。
- T4.2 期望退款按民居成本 25 算 35%（=8），被测建筑其实是 20 木的农田（=7）。改成 20。
- T5 初始化时测试直接给 `resources.food = 600`（超过初始上限 270），又拿"每 tick 不超上限"判不变量，等于自己制造了 7001 个违规 tick。改成只注入合法余额（`foodCap()−30`）。

### 分层跑法（按频率选）

| 时机 | 命令 | 耗时 | 覆盖 |
|---|---|---|---|
| 改模拟/数值后立刻 | `node tests\core.mjs` | ≈9 s | 构建一致性（T0.1）、经济、建造账本、拆除/岗位、fuzz 不变量、三年金快照 |
| 改动涉及渲染/UI/点击 | `python tests\audit.py frosthold-threejs.html` | ≈45 s | 74 项真实浏览器点击 + 截图 + 控制台零报错 |
| 改动涉及建筑几何 | `python tests\check_align.py …` | ≈15 s | 23 项网格中心 vs 占地格质心 |
| 改动涉及渲染结构 | `python tests\profile.py …` | ≈10 s | draw calls / 几何 / 材质 / 单步模拟耗时 |

日常只跑第一行就能拦住绝大部分回归；浏览器三件套留到"表现层真改过"或发版前跑。

## 十、是否要拆成多文件包？

**结论：现在不拆，交付物继续是单文件 HTML；如果还要长大，再拆"源码多文件 + 构建回单文件"。**

证据是这轮测试过程本身：
- 模拟逻辑确实不依赖浏览器 → 拆成 `sim.js / view.js` 技术上成立（Node 里只跑 `sim.js` 会更快，不用每次从 HTML 里抽 `<script>`）。
- 但用户交付方式是**双击 HTML 即玩**。`file://` 下 `<script type="module">` 的相对 `import` 会被 CORS 拦，所以拆完必须有个打包步骤把模块内联回单个 HTML——那就是在维护一条构建链，而当前只有 85 KB / 一份文件 / 一个人改。
- 已经到"痛点值这个价"的临界点只有两种：(a) 模拟逻辑要第二个消费者（平衡调参器、离线挂机模拟、多人对战）；(b) 文件涨到 300 KB+ 或多人并行改动冲突频繁。到时再按 `src\`（每文件一个模块）+ `build.mjs`（拼回 `frosthold-threejs.html`）拆，`tests\core.mjs` 改为直接 import `src\sim.js`，其余测试不变。

现在"不拆"的代价是 `core.mjs` 里那 20 行"抽取 + stub"，一次写好基本不用再动，比维护构建链便宜。

## 十一、第三轮未解决风险

1. T6 金快照对**任何数值改动都敏感**（改平衡、改单价、改产出都会让 T6.2 变红）。这是设计意图——变红时先看 diff 是否是你想要的，再用 `--update-golden` 重写；但不要养成"红了就 update"的习惯。
2. `core.mjs` 的 DOM stub 只实现了当前 module 用到的那几个接口（`getElementById` 返回带 `style/dataset/textContent/style.setProperty` 的对象）。以后游戏代码新增 DOM 调用（如 `createElement`、`addEventListener` 之外的 API），stub 可能要同步补；缺了会直接抛错，不会静默假过。
3. 测试里的 `placeBuilding(..., true)` 是免费的；真实流程要扣资源并等村民送货，这条链路由 T3 覆盖。浏览器端 S11 的点击放置仍走真实扣费。
4. 还没在真机 GPU 上验证性能（见第五节第 5 条）；Node 里的模拟耗时是 V8 同引擎，但浏览器主线程还要和渲染共享帧时间。

## 十二、源码拆分与构建（git 仓库已建）

**交付物仍是单文件 `frosthold-threejs.html`，但源码已拆成 `src/` 下 11 个有序片段，由 `build.mjs` 按文件名顺序拼回。** 合并方式是"同一模块作用域的连续片段"（`00-` → `70-` 顺序拼接，片段之间没有 import/export，任何函数或顶层变量对所有片段可见），所以是纯搬移、零语义改动；`src/template.html` 是带 `/*__FROSTHOLD_MODULE__*/` 占位符的页面壳。

```powershell
node build.mjs            # 拼回 frosthold-threejs.html
node build.mjs --check    # 只检查磁盘上的 html 是否等于当前 src/ 的构建结果（CI / 提交前用）
node tests\core.mjs       # 第一条检查 T0.1 就是"html 与 src/ 一致"，改完忘了 build 会直接红
```

| 文件 | 原脚本行 | 内容 |
|---|---|---|
| `src/00-scene.js` | 1–35 | 两条 import、renderer/scene/camera、材质、地形与树木/岩石/矿石实例、溪流、raycaster |
| `src/10-defs-buildings.js` | 36–57 | `SEASON_YIELD`、`buildingDefs`、资源与全局状态、几何缓存、建筑网格生成、`footprintCells/canPlace/placeBuilding` |
| `src/20-villagers.js` | 58–76 | 村民几何与外观、`getHomeSpots`（带缓存）、`spawnVillager` |
| `src/25-stockpile.js` | 77–81 | 堆场 3 个 InstancedMesh 与 `syncStockpile` |
| `src/30-bootstrap-input.js` | 82–103 | 初始建筑/村民、预览与指针输入、`setMode`、`inspect`、拆除按钮处理、工具栏绑定 |
| `src/35-hud.js` | 104–109 | `popCap/foodCap`、`refreshHUD`、`refreshSeasonHud`、狼群警示条 |
| `src/40-pathfinding.js` | 110–172 | `walkable/nearestWalkableCell/findPath/reachableApproach/siteApproach/sendVillager` |
| `src/45-villager-ai.js` | 173–281 | `nearestJob/moveAlongPath/releaseVillager/assignIdle/stepVillagers`（含步态动画） |
| `src/50-world-step.js` | 282–295 | 施工外观、狼群 `spawnRaid/clearRaid`、哨塔射击、`stepWorld` |
| `src/60-persistence-loop.js` | 296–302 | `save/load`、定时存档、resize、rAF 主循环（模拟步 + 10 Hz HUD + 4 Hz 阴影） |
| `src/70-pages.js` | 303–334 | 四个管理页 `renderPage`、页面点击事件、1 Hz 刷新、启动收尾 |

**验证**：拆分后的构建产物与拆分前 `frosthold-threejs.html` 逐字节一致（两条 `import` 必须保留在 html 里：模板里的 importmap 只负责把 `three` 映射到 CDN 地址，真正发起加载的是脚本顶部的 `import`；`tests/core.mjs` 在 Node 里运行脚本时才自己剥掉这两行）。**踩过的坑**：`build.mjs` 最初把两行 `import` 当作构建期可去内容剥掉了，Node 回归 22/22 全绿、逐字节比对也"符合预期"，但浏览器一跑审计就 0/12、页面报 `THREE is not defined`——这正是"改了构建链就必须跑一次浏览器冒烟"的原因。修复后：浏览器审计 70/70、对齐 23/23、Node 核心回归 22/22（含 T0.1 构建一致性检查，约 9 秒）。

**并行开发约定**：改动落在不同文件即可并行（如只动 `70-pages.js` 的页面、只动 `40-pathfinding.js` 的寻路）；跨文件改动（如新增建筑类型要同时动 `10-`/`35-`/`70-`）由一个分支独占。分支各自开 `git worktree`；**`frosthold-threejs.html` 不入库**（已 `.gitignore`），分支只提交 `src/`、`tests/` 源文件，合并后由整合者统一 `node build.mjs`；浏览器测试有跨 worktree 互斥锁自动排队（见第十四节）。

## 十三、命令行子代理（doubao CLI）实测记录

**安装**：npm 全局包 `@bytedance/doubao-cli@2.42.1` 早已存在，但运行时二进制缺失（`%LOCALAPPDATA%\doubao_cli\app\current` 不存在）。重新安装后可用（约 15 秒，下载 228 MB）：

```powershell
npm i -g @bytedance/doubao-cli --foreground-scripts   # 必须启用 install scripts，postinstall 才会去下运行时
doubao --version            # doubao 2.42.1
doubao auth status          # 已登录（沿用当前账号）
doubao model list           # 可选模型与推理强度
```

**用法（无交互、单次任务）**：提示词从管道传入避免中文在 cmd 里乱码，`-C` 指向独立 worktree：

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding utf8 prompt.txt | doubao -p - -C "…\new-chat-22\_worktrees\<任务名>" `
  --permission-mode always_allow --effort low --output-format text *> log.txt
```

**实测三轮**：

| 实验 | 任务 | 耗时 | 结果 |
|---|---|---|---|
| 冒烟 | 只改 `src/35-hud.js`：`refreshHUD()` 末尾低粮（food<20）时给 `#food` 设 `dataset.low='1'`，否则删除；自行 build + core + commit | 38 s | 一次通过：diff 仅 1 行 JS + 构建产物，commit `35d3b32`，自带 `node build.mjs` 与 `CORE SUMMARY: 22/22 passed` |
| 并发 A | 只改 `src/template.html`：给 `#food[data-low="1"]` 加红色与微光 CSS | 52.3 s | 一次通过：`45df35d`，只在 `src/template.html` 的 CSS 末尾新增 2 行（+ 由其构建的 html） |
| 并发 B | 只改 `REPORT.md`：核心回归 21→22 项、补 T0.1 说明 | 51.3 s | 一次通过：`f982f90`，改动点与要求一一对应 |

- A、B 同时在两个独立 worktree / 分支上跑，墙钟 52 s ≈ 单任务耗时（真正并发，不是排队）；两个分支改的文件不相交，merge 到 main 无冲突，`node build.mjs` 重跑后 `git status` 干净（说明自动合并的构建产物与重新构建的一致）。
- 两个任务的提示词都写死了：**工作目录是 worktree、只允许改哪些文件、必须自己 build + `node tests/core.mjs`、必须 commit、禁止 push/装包/切分支**，并对 `--permission-mode always_allow` 的副作用做了范围约束。
- **教训**：这套 CLI 并行 + 拆分文件可以跑通，但"任务是否值得并行"取决于写入范围是否不相交；页面/文档/单个模拟函数是天然并行点，跨文件功能（如新增建筑类型）仍应单分支完成。

**收尾**：实验分支已合并，`_worktrees/*` 与 `exp/*` 分支用完即删；`_worktrees/`、`_split/` 均在 `.gitignore` 内。cli-smoke 带来的低粮标记只有在前端有 `#food[data-low="1"]` 样式时才可见——恰好由并发 A 的 CSS 补上，合并后是一条完整的小功能。

## 十四、并发干扰治理与第二轮并发子代理

### 之前并发时真正会互相干扰的 4 处，以及改法

| 干扰点 | 之前的表现 | 现在的做法 |
|---|---|---|
| **构建产物 `frosthold-threejs.html` 入库** | 每个分支都提交一份 html，合并时同一文件冲突，或自动合并出一个"看起来合了、其实和 src 对不上"的产物 | **不入库**（`.gitignore` + `git rm --cached`）。分支只交 `src/`、`tests/`；合并后整合者跑一次 `node build.mjs`。新 worktree 没有 html 时 `tests\core.mjs` 与 `build.mjs --check` 都会给出明确中文提示"先运行 node build.mjs" |
| **多个 headless Chromium 同时跑** | SwiftShader 抢 CPU，`wait_for_function` 30 秒超时，整场审计 0/12（实测一次） | `tests/harness.py` 的 `launch()` 在 **git common dir**（`git rev-parse --git-common-dir`，main 与所有 worktree 共享）里用 `O_EXCL` 锁文件 `.git/frosthold-browser.lock`，串行化 audit / check_align / profile / shots / diag 所有浏览器测试；排队最多 300 秒，超过 10 分钟的锁视为进程已死自动清理，`FROSTHOLD_BROWSER_LOCK=0` 可关闭。`browser.on("disconnected")` + `atexit` 都会释放。实测：持锁 2.0 秒后另一进程在 2.1 秒拿到锁，无残留锁文件 |
| **共用 `tests/golden.json`** | 任何一方 `--update-golden` 会改掉另一方的基线 | 约定只有"有意改数值"的那一个分支可以更新并在提交说明里写清；本轮三个任务都没碰它，`core.mjs` 22/22 保持 |
| **共用 `REPORT.md`** | 每个子代理都在末尾追加，合并必冲突 | 约定 `REPORT.md` 只由整合者维护；子代理只改自己划定的文件，汇报写在提交信息与 CLI 输出里 |

### 三个 CLI 子代理并发（同一批启动，各自 worktree / 分支）

| 子代理 | 写入范围（互不相交） | 任务 | 耗时 | 结果 |
|---|---|---|---|---|
| A | `src/70-pages.js` | 总览页 `resources.food < 20` 时顶部插入红色「存粮告急：当前存粮 N（低于 20）…」警示条；≥20 时 HTML 与原来完全一致 | ≈42 s | 一次通过：`31b2230`，diff 仅 +2/−1 行 |
| B | `tests/audit.py` | 新增 `s13 scenario_lowfood`（4 个 check）：默认不红 → food=10 时 `dataset.low='1'` 且 computed color = `rgb(255,107,94)` → food=120 时清除并恢复 → 无 page errors；自己 build + 跑 `audit.py … s13` | ≈75 s（含一次浏览器启动） | 一次通过：`22dada7`，自测 4/4 PASS |
| C | `README.md`（新建） | 根目录中文 README：玩法/构建/测试命令表/目录结构/并行约定/已知限制，59 行 | ≈42 s | 一次通过：`7e74536` |

- 三个任务同时启动，总墙钟 ≈ 75 s（最慢的 B 决定），A、C 在 42 s 就交卷；文件互不相交，**三次 merge 零冲突**。
- 合并后主仓统一 `node build.mjs` 重建 html，提交里不再出现 html；`node tests\core.mjs` **22/22**（8.4 s）、`tests\audit.py` **74/74**（S1–S13，S13 的 4 项真实浏览器检查全过）、`tests\check_align.py` **23/23**、`build --check` OK。
- 本轮把"低粮预警"补成端到端闭环：`35-hud.js` 打标记（第一轮子代理）→ `template.html` 变红（第一轮子代理）→ 总览页警示条（本轮 A）→ `audit.py` S13 浏览器守住（本轮 B）→ README 记录（本轮 C）。

## 十五、第三轮并发：村民实例化 + 画像探针 + 季节回归

### 三个 CLI 子代理并行（写入范围互不相交）

| 子代理 | 分支 / worktree | 写入范围 | 任务 | 结果 |
|---|---|---|---|---|
| A | `exp/villager-instancing` | `src/20-villagers.js`、`src/45-villager-ai.js`（+2 行） | 村民部件改为共享 `InstancedMesh`：17 个实例批（外衣 5 色各一批 + 头/兜帽/背包/双腿/双臂/工具柄/刃/3 种货物），容量 96，超限村民 `slot=-1` 只模拟不渲染；每村民保留一个**不进场景**的姿态 rig，沿用原动画代码算 `matrixWorld` 后拷进实例槽位 | 成功：`a075062`，+48/−19 行 |
| B | `exp/profile-villagers` | `tests/profile.py` | 新增村民 draw-call 探针：默认 7 人 → 连续 `spawnVillager()` 到 30 人，各测一次 `renderer.info.render.calls` 与 `stepWorld` 耗时 | 成功：`65ff8dd` |
| C | `exp/core-season` | `tests/core.mjs` | 新增 T2.4 / T2.5：同一农田在夏季收获 7.8、冬季收获 1.8，锁住 `SEASON_YIELD` 真实生效 | 成功：`13e522e`，core 22→24 项 |

- 耗时差异：B、C 用默认 Flash low effort 各约 1 分钟；A 用 `person-deepseek-v4-pro-ga` + medium，约 17 分钟——前 7 分钟只思考不落盘（worktree 零改动），随后连续完成编辑、构建、三套测试并提交。慢但一次过，且改动质量高（见下）。
- 合并零冲突（三者的文件与 main 上彼此都不相交）；合并后主仓 `node build.mjs` 重建 html。

### 性能数字（合并后的 main 实测）

| 指标 | 改前（7 村民 / 30 村民） | 改后（7 村民 / 30 村民） |
|---|---|---|
| `renderer.info.render.calls` | 136 / 365（每加 1 人 +10.4） | **82 / 82（每加 1 人 +0.0）** |
| 三角面 | 24,140 / 39,664 | 28,508 / 58,684（几何本身仍随人口增长，属预期） |
| `stepWorld` 每步 | 0.0175 / 0.075 ms | 0.0575 / 0.205 ms（每步多算一次 `updateMatrixWorld` + 写实例矩阵；30 人 0.2 ms 仍远低于 16 ms 帧预算） |
| 默认局总 draw calls（profile 首页） | 131 → 136 | **82** |

命中用户要求"专卡显卡"：CPU 侧每步 < 0.25 ms，GPU 侧指令提交数不再随人口增长（恒定 82 draw calls），增长只剩顶点数。

### 合并后全量验证

| 项 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，89,435 bytes |
| `node tests\core.mjs` | **24/24** passed（10.6 s） |
| `tests\audit.py` | **74/74** passed（S1–S13） |
| `tests\check_align.py` | **23 ok, 0 bad**，pageerrors `[]` |
| `tests\profile.py` | draw-call 探针 7v 82 / 30v 82；step 探针 0.0575 → 0.205 ms；pageerrors `[]` |
| `tests\shots.py` + 人工看图 | 7 张截图重生成；逐一查看 `01-load`、`02-overview-after-150s`、`04-people`：议事厅前村民的兜帽/外衣/四肢/工具均正常显示，无缺件、无错位 |

### 文档同步

- `README.md` 与 `REPORT.md` 中 `tests/core.mjs` 计数 22/22 → **24/24**；覆盖表 T2 由 3 项改为 5 项并补季节产量说明。

### 已知限制 / 下一步可做

- 村民实例缓冲容量 96：超限村民仍参与模拟但不渲染（不影响数值，纯属极端人口下的保护）。
- `stepVillagers` 每帧对每个村民调用 `updateMatrixWorld(true)`；若以后人口上百，可只更新有变化的部件或改为直接手算矩阵而不建 Object3D 层级。30 人实测 0.2 ms/step，目前不必动。

## 十六、第四轮并发（low 模式）：4 个子代理同时开工，约 1 分钟全部交卷

### 批次结果

| 子代理 | 分支 / worktree | 写入范围（互不相交） | 任务 | 提交 | 耗时（启动→提交） |
|---|---|---|---|---|---|
| A | `exp/r4-audit-s14` | `tests/audit.py`（+20/−1） | 新增浏览器场景 `s14 scenario_drawcalls`：读初始 `renderer.info.render.calls`，`spawnVillager()` +23 人后再读，断言增量 ≤ 2；实测 before=69、after=69、delta=0、villagers=28（初始 5 人） | `d144f69` | ≈1 分钟 |
| B | `exp/r4-free-spots` | `src/45-villager-ai.js`（+4/−1） | 缓存空闲村民可用闲逛点 `getFreeHomeSpots()`（key 含建筑数量/坐标/朝向与已清岩石数），替换每 tick 每 idle 村民一次的 `getHomeSpots().filter(...)` 分配；`rnd()` 调用次数与候选顺序不变，golden 不变 | `ca5d047` | ≈1 分钟 |
| C | `exp/r4-cap-test` | `tests/core.mjs`（+17） | 新增 T7.1 村民实例化容量保护：连续 spawn 120 人后断言渲染槽恰好 96 个、`slot=-1` 恰好 29 个、槽位不重复、`fast(5)` 无异常且坐标有限 | `852c506` | ≈1 分钟 |
| D | `exp/r4-readme` | `README.md`（+48） | 新增「low 模式子代理约定」章节：默认 Flash+low、禁止 Pro、启动命令、写入范围纪律、子集浏览器测试、收尾清理命令 | `651e6f9` | ≈1 分钟 |

- 四个任务用 `Start-Process` 并行拉起，**全部 low（默认 DeepSeek V4.1 Flash）+ 无人工干预**，四个 worktree 在启动后约 60 秒时均已各自提交且工作区干净，合并零冲突（A 分支是最新 main 的直系，fast-forward）。
- 结论：low 模式确实适合"多而小"的并行迭代——4 路并发总墙钟 ≈ 1 分钟，与单路等价（浏览器锁在 A 只跑 s14 子集时几乎无争用）。

### 合并后全量验证（main）

| 项 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，90,030 bytes |
| `node tests\core.mjs` | **25/25** passed（10.7 s；T7.1 `{"n0":5,"total":125,"rendered":96,"hidden":29,"uniqueSlots":96,"finitePos":true}`；T6.2 golden 未变） |
| `tests\audit.py` | **77/77** passed（S1–S14；S14.1 before=69 → S14.2 after=69 delta=0 → S14.3 无报错） |
| `tests\check_align.py` | **23 ok, 0 bad**，pageerrors `[]` |
| `tests\profile.py` | draw-call 探针 7v 82 / 30v 82（+0.0/人）；step 探针 0.0625 → 0.185 ms/step（7v→30v，上一轮 0.0575 → 0.205，差异在噪声内，B 的缓存避免的是每 tick 的数组分配/GC 而非直接耗时） |
| `tests\shots.py` | 7 张截图重生成，desktop/mobile 均无报错 |

### 文档同步

- README：状态行与测试表更新为 `core` 25 项 / 审计 77 项（S1–S14）；子代理 D 新增的章节标题改为「low 模式子代理补充约定（扩展上一节）」避免与原有并行约定重复。
- 本报告顶部结论行同步 25/25、77/77。

## 十七、第五轮：会话续接（`--resume`）与 `--effort medium` 实验

### 三个并行任务（仍全部用默认 Flash 模型）

| 子代理 | 分支 / worktree | 推理强度 | 写入范围 | 任务 | 提交 | 耗时 |
|---|---|---|---|---|---|---|
| A（两步会话串） | `exp/r5-chain` | low | `src/70-pages.js` | 第 1 步：总览页在"中央堆场"行下增加「当季：{季节} · 农田产量系数 ×{SEASON_YIELD[seasonIndex]}`」；第 2 步（**同一会话 `--resume`**）：已完工农田行改为「当季预计单次收获 ≈ N 食物（6 × 当季系数 X）」 | `b140dee` → `befee2e` | 51.5 s + 49.4 s |
| B | `exp/r5-medium-s15` | **medium** | `tests/audit.py` | 新增 `s15 scenario_safety`：S15.1 `gameSpeed=0` 暂停后 `gameTime` 与村民坐标静止；S15.2 加速运行约 6 s、每 300 ms 采样全部村民所在格均为可走格（非水/非岩石/非建筑占地）；S15.3 无页面报错 | `865c98f` | 73.9 s |
| C | `exp/r5-bolts` | low | `src/50-world-step.js` | 哨塔曳光弹改对象池（上限 16，复用的 Line/几何/材质，过期不 dispose 而是回池），避免狼袭期间每 0.45 s 分配销毁几何与材质 | `4f70737` | 55 s |

### 回答"能不能用会话串持续发起优化 / 调中思考"

- **会话串可行**：`doubao --resume <session_id> -p - -C <worktree> --permission-mode always_allow --effort low --output-format text`。`session_id` 就在首次输出第一行 JSON；续接日志第一行仍是同一个 session id，上下文保留（第 2 步正确识别第 1 步写的模板只改"已完工农田"分支，施工中/非农田分支未动），产生独立提交。适合"先做 A，再在同一文件上基于 A 做 B"的连续打磨，两步合计 101 s。
- **medium 也可用且不贵**：仍用默认 Flash，`--effort medium` 实测 73.9 s（low 约 52 s，只多约 22 s），B 的 s15 写了 61 行、含 20 次采样/100 个村民检查点并一次通过 `audit s15` 3/3——比 previous low 任务明显更会"自己读代码 + 自查口径"。结论：常规小改 low 足够；涉及跨文件阅读、要自己写并调试浏览器断言的任务用 medium。
- 三个 worktree 并行启动（23:43:11），A 第 1 步与 C 在 ~55 s 内提交，B 在 74 s 提交，A 第 2 步紧接着 49 s 完成，全部零冲突合并。

### 合并后全量验证（main）

| 项 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，91,051 bytes |
| `node tests\core.mjs` | **25/25** passed（10.9 s；golden 未变） |
| `tests\audit.py` | **80/80** passed（S1–S15；S15.1 `dt=0.0000, maxMove=0.0000`；S15.2 `samples=20 checked=100 violations=0`） |
| `tests\check_align.py` | **23 ok, 0 bad**，pageerrors `[]` |
| `tests\profile.py` | draw-call 探针 7v 82 / 30v 82（+0.0/人）；step 探针 0.055 → 0.205 ms/step；pageerrors `[]` |
| `tests\shots.py` + 人工看图 | 7 张截图重生成；查看总览页截图：新行「当季：夏 · 农田产量系数 ×1.3」正常显示在堆场行下方，样式与既有 `pageSection` 一致，无遮挡/溢出 |

### 文档同步

- README：计数同步为 `core` 25 项 / 审计 80 项（S1–S15）；low 模式章节新增「同一会话续接与推理强度」小节（`--resume` 命令、`--export` 只读导出、low vs medium 耗时对比）。
- 本报告顶部结论行同步 80/80。

## 十八、第六轮：放逐之城复刻规划书 + Phase 1 切片 1.1（木柴与劈柴场）并发落地

### 规划书（`docs/banished-remake-plan.md`，`25d331e`）

- 系统拆解 Banished 13 个核心系统（季节、食物多样、木柴取暖、工具、衣物、教育、健康/幸福、家庭住房、职业与劳工池、仓储市集、贸易、流民、灾害）并标注对复刻的启示与参考来源链接。
- 现状盘点：列出 Frosthold 已复用的 12 项能力与 P0–P3 共 12 项差距。
- 分期路线图：**Phase 1 过冬**（1.1 木柴/劈柴场、1.2 冬季告警、1.3 采集小屋、1.4 模型/建造条）、**Phase 2 四条命脉**（矿石工具、食物品类、健康幸福、狩猎小屋）、**Phase 3 人**（年龄学校、家庭住房、衣物裁缝、仓储市集）、**Phase 4 世界**（贸易、流民、早霜、地形桥）。
- 任务卡模板 + low/medium 选用规则 + 批次推荐 + 风险/不做清单。

### 第六轮并行批次（1 个 medium + 5 个 low，写入范围互不相交）

| 子代理 | 强度 | 写入范围 | 任务 | 提交 | 耗时 |
|---|---|---|---|---|---|
| A | medium | `src/*`（10/30/35/45/50/60/70）、`src/template.html`、`tests/core.mjs` | **切片 1.1**：`resources.firewood` 初始 30 + `woodcutter` 劈柴场定义（2×2、1 岗位、15 木）与体块；工人 6 s 扣 2 木产 4 木柴并走回堆场入账；冬季每人每秒耗 0.012 木柴；顶栏新增木柴栏与低柴变红标记；总览页堆场行显示木柴；旧存档 `resources.firewood ??= 30`；新增 T8.1/T8.2 | `489ae90` | 220 s |
| B | low | `tests/audit.py` | `s16 scenario_seasonhint`：总览页当季系数文案随春/夏/冬切换（×0.8/×1.3/×0.3），已完工农田行显示 7.8/1.8 提示 | `5acf8c3` | 48 s |
| C | low | `README.md` | 目录结构补规划书入口 + 新增「路线图（Banished 复刻）」四阶段小表 | `c9fb704` | 32 s |
| D | low | `tests/audit.py` | `s17 scenario_farmhint`：已完工农田行当季预计收获回归（夏 7.8 / 冬 1.8；非农田与施工中不出现该文案） | `b0f5943` | 52 s |
| E | low | `tests/shots.py` | 桌面截图新增 `08-build-page.png`（建筑与生产页） | `713dfc2` | 67 s |
| F | low | `docs/phase1-contracts.md`（新建，133 行） | Phase 1/2 数据契约表（资源/建筑/状态机/验证编号/开放问题） | `e52ee79` | 104 s |
| G | low | `tests/profile.py` | 新增 `memory probe: geometries=41 textures=1 programs=8 sceneChildren=6 worldChildren=23` | `515cab6` | 44 s |

- 说明：先在 23:52 同时启动 A/B/C；B、C 在 ~50 s 内完成后，整合者立刻合并两者，并在 23:56 追加启动 D/E/F/G 四个 low 任务（此时 A 仍在工作，共 5 个并行），D/E/F/G 分别在 44–104 s 完成。全部 5 次 merge 零冲突。
- A（medium）承担跨 9 文件的新系统，耗时 220 s，一次过；其余单文件任务均 ≤104 s。

### 合并后全量验证（main，`c0dc93f`）

| 项 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，93,595 bytes |
| `node tests\core.mjs` | **27/27** passed（11.0 s；T8.1 `firewood 66→74 (+8) / wood 167→163 (−4)`、`deliveriesFirewood 44`；T8.2 冬 10 s 木柴 30→29.4，夏 10 s 不变；旧 25 项含 golden T6.2 全过、`golden.json` 未改） |
| `tests\audit.py` | **92/92** passed（S1–S17；S16 新 7 项、S17 新 5 项全 PASS） |
| `tests\check_align.py` | **23 ok, 0 bad**，pageerrors `[]` |
| `tests\profile.py` | `memory probe: geometries=41 textures=1 programs=8 sceneChildren=6 worldChildren=23`；draw-call 探针 7v 82 / 30v 82（+0.0/人，无回退）；step 0.055→0.1975 ms/step；pageerrors `[]` |
| `tests\shots.py` + 人工看图 | 8 张截图重生成（新增 08-build-page）；查看 01-load 与 08-build-page：顶栏出现「30 木柴」、总览堆场行显示「/ 30 木柴」、建筑与生产页新增「劈柴场 15 木材 · 把木材劈成木柴，冬季取暖用」放置卡、底栏出现「🔥 劈柴场 · 15木」按钮，移动端 buildbar scrollW=clientW=1197 无溢出 |

### 下一步（接续规划书）

- Phase 1 剩余切片：1.2 冬季低柴告警（HUD 变红已就位，还差总览页红条 + audit 场景）、1.3 采集小屋（不靠农田的食物源）、1.4 模型/建造条打磨。
- 之后进入 Phase 2（矿石→工具链、食物品类、健康幸福、狩猎小屋）。每次派发按 `docs/phase1-contracts.md` 的契约表与任务卡模板执行。

## 十九、第 7 轮：非阻塞流水线 + 审查-发还（review → resume）+ 切片 1.3 采集小屋

> 目标：不再"死等最慢的子代理"；任何子代理一完成就审查、合并、补位下一次派发；审查发现的问题用 `--resume <session_id>` 发回**同一会话**返工。

### 批次与时间线（均为实测）

| 时间 | 事件 | 结果 |
|---|---|---|
| 00:03:56 | 并发派发 3 个：`r7-gather`(medium, 切片 1.3 采集小屋)、`r7-audit-s18`(low, 木柴 HUD 回归)、`r7-team-doc`(low, 协作手册) | 三路 worktree/分支，写入范围互不相交 |
| 00:04:44 | `r7-audit-s18` 完成（52.7 s，`8b96d1a`，5/5 PASS） | 不等其它两路，立刻审查 |
| 00:05:23 | 审查发现 4 个问题（S18.1 整页文本假阳、颜色 `!= LOW_RED` 太松、缺"冬季正数木柴不告警"边界、临时 `import re`），`--resume` 发回同一会话 | 首次投递时误取了 `r7-gather` 的 session id，把 gather 会话打断（EXIT=1）；立刻 kill、并从 gather worktree 断点 `--resume` 续跑（54.4 s，`06961f3`） |
| 00:06:34 | `r7-audit-s18` 修订完成（52.4 s，`1783458`，6/6 PASS：行级堆场断言/基线色对比/冬季=1 不告警） | 审查通过，合并 `97265eb` |
| 00:06:3x | 审查 `r7-gather`：发现"森林砍光后采集小屋仍无限产粮"业务漏洞 | `--resume` 发回同一会话（以问题+期望描述，不写死代码） |
| 00:0x | `r7-team-doc` 完成（175.6 s，`c34c6c3`，124 行） | 合并 `deb9f7d`；空出槽位立刻派发 `r7-contracts`（更新契约文档） |
| 00:10:06 | `r7-gather` 修订完成（165.8 s，`02cf55b`）：`gatherForestOk` 复用 `treePositions/removedForest`、`nearestJob` 跳过无树林业小屋、`working` 分支释放岗位并提示；T8.3 加"砍光 19 棵树后无 gather 岗位"断言 | 审查通过，合并 `adf93e4` |
| 00:10:30 | `r7-contracts` 完成（164.9 s，`9ddb070`，+118/−81 行：1.1/1.3 已落地、1.2 部分、开放问题区分实现事实与待设计） | 合并 `7de4532` |
| 00:10:58 | 用"精简提示词"重写 s18（五项检查：S18.1 行级匹配、S18.2 冬季 0、S18.3 补柴恢复、S18.4 **已告警状态→非冬季**转移解除、S18.5 无报错） | 中途被中断的 audit 进程留下 stale 浏览器锁（`harness.py` 仅在 >600 s 才破锁），手动确认死 PID 后清锁；00:15:05 完成（253.3 s 含等待，实际测试 5/5 PASS，`0f9eefa`），合并 `1fa611e` |

### 协作机制沉淀
- **非阻塞轮询**：每 30–45 s 扫各 worktree 的 `git log -1` 与日志末行 `EXIT=`，谁完成先处理谁、合并后立刻把队列下一个任务派进空槽；慢任务继续后台跑。本轮 6 个任务从派发到全部合并共约 12 分钟，没有一个任务因等其它任务而空转。
- **审查—发还**：两个任务各被打回 1 轮（s18 与 gather），均在 `--resume` 一次后收敛；反馈只写"问题+证据+期望+验证命令"，不再规定函数名/循环/状态赋值顺序。
- **提示词写法**（同步进 `docs/team-collaboration.md` §6）：少写防御性禁令与微观步骤，多给谓词/状态关系/可观察结果/源码入口；删掉 `git checkout -- .` 这类全局回滚命令。
- **一个坑**：恢复会话的 `session_id` 必须从该任务自己的日志首行读取，不能复用轮询输出里别家任务的 id；否则会把另一个正在跑的子代理打断。

### 本轮新增代码（切片 1.3 采集小屋）
- `buildingDefs.gather`：`cost 10木`、`2×2`、`jobs 1`、描述"在森林旁采集食物，不受季节影响"；`canPlace` 要求中心 4.5 格内 ≥3 块未占用森林；`makeBuilding` 增加茅棚+晾晒架+浆果丛体块（复用 `mats.sack/leaf/wood` 与 `roofMesh`）；`#buildbar` 新增 `🧺 采集小屋 · 10木`；建造页新建列表/生产管理/劳动力页白名单均含 `gather`。
- `45-villager-ai.js`：`gatherForestOk(b)`（4.5 格内存在未砍树）；`nearestJob` 跳过无树采集小屋；`working`：每 6 s 产 3 食物（冬季不变）背粮回堆场；无树时释放工人并 `message('采集小屋附近的森林已被砍光，请保留森林或迁建。')`。
- 回归：`tests/core.mjs` **T8.3**（空地拒建、邻林可建、冬夏均产 3、砍光 19 棵树后无 gather 岗位）；`tests/audit.py` **s18**（五项检查）。

### 全量验证（main `1fa611e`）
| 项目 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，95,349 bytes |
| `node tests\core.mjs` | **28/28** passed（T8.3 `{placeSpot:{-3,-3,forest:6}, foodBefore:0, foodAfter:15, winterCarry:3, winterDelivered:3, felled:19, noGatherJobs:true}`；golden 未变） |
| `tests\audit.py` | **97/97** passed（S1–S18；S18 5 项全 PASS：基线色 `rgb(243, 234, 212)`，低柴红 `rgb(255, 107, 94)`） |
| `tests\check_align.py` | 23 ok, 0 bad，pageerrors `[]` |
| `tests\profile.py` | 内存探针不变（geometries=41 textures=1 programs=8）；村民 draw-call 7v→82 / 30v→82（+0.0/人） |
| `tests\shots.py` + 人工看图 | 8 张重生成；查看 `08-build-page.png`：`#buildbar` 出现「🧺 采集小屋 · 10木」，建造页「新建建筑」出现「采集小屋 10 木材 · 需靠近森林，不受季节影响地生产食物」，顶栏显示「🔥 30 木柴」，无遮挡/溢出 |

### 文档同步
- `docs/team-collaboration.md`（124 行 + §6 提示词写法）；`docs/phase1-contracts.md` 同步实现值（199 行改动）；README 计数 97/97、28/28、路线图 1.1✅/1.2 部分/1.3✅/1.4⏳。

### 下一步
- Phase 1 剩余：1.2 总览页低柴红色提示条（+ audit s19）、1.4 模型/建造条打磨；之后 Phase 2 四条命脉。
- 工具改进建议：`tests/harness.py` 浏览器锁增加 PID 存活检测（现在仅有 >600 s 才破锁，被中断的进程会卡住后来者 10 分钟）。
## 二十、第 8 轮：用「写域解耦 + 槽位补位」跑通 6 个并行任务（含 1.2 总览低柴提示条）

> 目标：验证上一轮提出的提效方案——把共享测试文件解耦（audit 场景自动发现）、把死锁工具的修复、视觉任务和文档任务全部错开写域并行，空槽立刻补位。

### 批次与时间线（00:26:50 起约 8 分钟墙钟）

| 任务 | 强度 | 写域 | 完成 | 提交 |
|---|---|---|---|---|
| `r8-lock` 浏览器锁检测持有者进程存活 | low | `tests/harness.py` | 70.4 s | `f5d4d0c`（合并 `6a6565e`） |
| `r8-lowfire` 切片 1.2 总览页冬季低柴红色提示条 | low | `src/70-pages.js` | 107.6 s | `8f6d223`（合并 `ad0cb98`） |
| `r8-auditload` audit 支持 `tests/scenarios/*.py` 自动发现 | medium | `tests/audit.py` | 159.9 s | `3ebb114`（合并 `db4588f`） |
| `r8-s19` s19 总览低柴提示条回归（空槽补位，独立场景文件） | low | `tests/scenarios/s19_lowfire.py` | 97.5 s | `3ded152`（合并 `788b940`） |
| `r8-shots` 09-gather-hut 采集小屋截图（首次卡死重启） | low | `tests/shots.py` + `tests/shots/*.png` | 82.7 s | `c881fd0`（合并 `e147831`） |
| `r8-plancards` Phase 2 任务卡（首次卡死重启） | low | `docs/banished-remake-plan.md` | 约 100 s | `ef4fccf`（合并 + 编号修正 `9140167`/`6f900e3`） |

- 两个首次派发的子代理（plancards、shots）CLI 进程 CPU 仅 0.3–0.4 s、日志 53 字节、7 分钟无产出（疑似上游响应挂起）：确认 worktree 无有效改动后 kill 并以干净 worktree 重派，第二次分别在 ~100 s / 82.7 s 完成。
- `r8-s19` 是在 `r8-auditload` 合并后立刻派进空槽的任务：只新增一个场景文件、不碰 `tests/audit.py`，与仍在跑的 `r8-shots`/`r8-plancards` 零冲突——验证了"场景文件自动发现"确实把测试从串行瓶颈变成可并行写域。

### 本轮落地
- **切片 1.2 完成**：`src/70-pages.js` 的 overview 分支新增 `lowFirewood` 提示条（`seasonIndex===3 && (resources.firewood??0)<=0`）：`⚠ 木柴耗尽：冬季居民取暖受影响，请建造劈柴场或保留木材。`，与 `lowFood` 同款红色样式；`tests/scenarios/s19_lowfire.py` 4 项断言（冬季 0 显示红色条/非冬季保持 0 消失/冬季 1 不显示/无报错）。
- **测试底座解耦**：`tests/audit.py` 启动时自动扫描 `tests/scenarios/s<N>_*.py`（文件名数字即场景号），场景内 `from audit import check, open_game, launch`；坏文件注册为失败桩不拖垮全量；原有 s1–s18 不变。
- **工具修复**：`tests/harness.py` 新增 `_pid_alive`（Windows 用 `kernel32.OpenProcess` + `GetExitCodeProcess`，错误码 87 判定不存在，其它保守返回 None）与 `_lock_holder_dead`（比对 inode/mtime 防竞争），死进程遗留的浏览器锁 <0.1 s 内破除。
- **视觉**：`tests/shots.py` 新增 `09-gather-hut.png`：按 T8.3 规则在 `(-1,-3)`（4.5 格内 8 块森林）放置采集小屋，运行 123.4 s、交付食物 +83.9、工人在岗；人工看图：黄色茅草顶小屋位于议事厅右侧，村民在旁工作，无遮挡。
- **规划**：`docs/banished-remake-plan.md` v1.1 新增 Phase 2 三张任务卡（2.1 矿石/工具、2.2 foodTypes、2.4 狩猎小屋）+ P2-0 钩子层接入设计（`src/11-p2-hooks.js` 与 `placeRules/jobs/deliver/yieldMult/food/pages/meshes` 钩子，先由主代理合入再并行派三卡）；主代理把与新 s19 冲突的编号顺延为 s20/s21/s22 并清干净残留。

### 全量验证（main `6f900e3` 后）
| 项目 | 结果 |
|---|---|
| `node build.mjs` | 11 modules，95,689 bytes |
| `node tests\core.mjs` | **28/28** passed（golden 未变） |
| `tests/audit.py` | **101/101** passed（`discovered scenario s19 <- tests/scenarios/s19_lowfire.py`；S1–S19） |
| `tests/check_align.py` | 23 ok, 0 bad，pageerrors `[]` |
| `tests\profile.py` | 内存探针不变（41/1/8）；村民 draw-call 7v→82 / 30v→82（+0.0/人） |
| `tests\shots.py` + 人工看图 | 9 张截图；`09-gather-hut.png` 正常（见上） |

### 下一步
- 主代理先合入 P2-0 钩子层（`src/11-p2-hooks.js` + 6 个共享文件一次性接线，行为不变、28/28 + 101/101 通过），随后三卡并行：2.1 工具链（`src/12-p2-tools.js` + `tests/scenarios/s20_tools.py`）、2.2 食物品类（`src/13-p2-foodtypes.js` + `s21_foodtypes.py`）、2.4 狩猎小屋（`src/14-p2-hunter.js` + `s22_hunter.py`）。
## 二十一、第 9 轮：P2-0 钩子接入层 + Phase 2 三卡零冲突并行（2.1 / 2.2 / 2.4）

> 目标：用一个不改行为的共享接入层（P2-0）把三张卡的共享写域一次收口，然后让 2.1 工具链、2.2 食物分品类、2.4 狩猎小屋三张卡在独立 worktree 同时开工，唯一冲突点只在 `tests/core.mjs` 的同点追加。

### 步骤 0：P2-0 接入层（主代理自留）
- 新增 `src/11-p2-hooks.js`：`p2={placeRules, jobs, deliver, yieldMult, afterCycle, food{add,consume,clamp,kindFor}, pages{newBuild,productionTypes,productionDesc,overviewLines}, meshes, afterLoad, baseProductive, finishReturn, isProductive, isJobType, addBuildButton, overviewExtraHtml}`；一次性接线 6 个共享文件（`10-defs-buildings.js`/`30-bootstrap-input.js`/`45-villager-ai.js`/`50-world-step.js`/`60-persistence-loop.js`/`70-pages.js`），空钩子时行为与旧版一致。提交 `6617606`，计划书同步 `7df8483`。
- 自测（不入库）：`_split/mk-selftest.cjs` 生成带 dummy 卡的 `_split/p2-selftest.html`，`_split/p2-selftest.py` 15/15 通过（按钮顺序与点击、`placeRules` 拒建/可建、`jobs` 招人-产出入账、`yieldMult=0.5`、`meshes` 体块、`food` 覆盖能同时收到 `consume` 与 `add('grain',…)`、总览行紧跟「中央堆场」、build/people 新行、save/load 保留与缺字段回填、无 pageerror）。

### 批次与时间线（01:19:45 同时启动，约 8 分钟墙钟全部完成，零重派）
| 任务 | 强度 | 写域 | 耗时 | 提交（合入） |
|---|---|---|---|---|
| `r9-tools` 2.1 矿场/铁匠铺与工具倍率、周期损耗 | medium | `src/12-p2-tools.js`、`tests/scenarios/s20_tools.py`、`tests/core.mjs` T9.1/T9.2 | 320.3 s | `38e384a`（`ecf7649`） |
| `r9-food` 2.2 食物四品类 `foodTypes`、统一入口与优先消耗 | medium | `src/13-p2-food-types.js`、`tests/scenarios/s21_foodtypes.py`、`tests/core.mjs` T9.3/T9.6 | 495.1 s | `325532d`（`04f40a1`） |
| `r9-hunter` 2.4 狩猎小屋（protein + leather，森林邻接，砍光停产） | low | `src/14-p2-hunter.js`、`tests/scenarios/s22_hunter.py`、`tests/core.mjs` T9.5 | 226.7 s | `e704071`（`6ef85fe`） |

- 三卡均一次通过各自验证（各自 worktree 里 build + core + 对应场景）；合并时 2.1 干净合入，2.2 / 2.4 只在 `tests/core.mjs` 的同一插入点（T8.3 之后、`// ---- summary` 之前）冲突，按 2.1 → 2.2 → 2.4 机械拼接三个 `T9.x` 块（2.4 合并时 git 把 T9.5 与已有 T9 块对齐错了，改用脚本取 main 版 + 从 hunter 分支截取 `// ---- T9.5` 到 `// ---- summary` 之间的整段插到 summary 前，`node --check` 通过）。
- 主代理在子代理运行期间没有改共享源码；三卡完成后统一 `node build.mjs` + 全量验证。

### 本轮落地数值与行为
- **2.1 工具链**：`resources.ore=0`、`resources.tools=20`（上限 `P2_TOOLS_CAP=30`）、`toolWear` 0..39；`deliveries.ore/tools=0`；每次生产周期 `afterCycle`：`tools>0` 时 `toolWear+1`，满 40 归零并 `tools-1`，`tools=0` 时不再累加；`yieldMult = tools>0 ? 1 : 0.65`（只乘产出）。矿场 2×2 1 岗 cost 20 木 10 石，放置/岗位/开工都要求 2.0 格内仍有 `type==='rock'`，采尽退岗提示「矿场附近的岩石露头已采尽，请保留岩石或另建矿场。」；铁匠铺 2×2 1 岗 cost 25 木 10 石，6 s 消耗 2 ore + 1 木产 1 tool（满 30 原地等，无路退回投入，不吃 0.65 折扣）。总览追加「矿冶与工具 · 铁矿石 X / 工具 Y/30」。
- **2.2 食物分品类**：`resources.foodTypes={grain:36,vegetable:30,protein:20,fruit:0}`（和 86）；`food` 仍是总量，`add/consume/clamp` 每次同步总量与品类；consume 只从存量最多的一类扣（并列按 grain→vegetable→protein→fruit）；旧存档缺/不完整时把现有 `food` 全记 vegetable 再钳制；农田→grain，采集小屋夏/冬/春→vegetable、秋→fruit；总览追加「食物构成 · 谷物 X / 蔬菜 X / 蛋白 X / 水果 X」（1 位小数）。
- **2.4 狩猎小屋**：`hunter` 2×2 1 岗 cost 15 木，`placeRules` 4.5 格内 ≥3 未占用森林；岗位/开工用 `gatherForestOk(b)`，砍光退岗提示「狩猎小屋附近的森林已被砍光，请保留森林或迁建。」；6 s 产出 `carry='hunter'`、`carryAmount=+(2.5*mult).toFixed(2)`、`carryLeather=+(1*mult).toFixed(2)`；`p2.deliver.hunter` 做 `p2.food.add('protein', …)` + `deliveries.food += gain` + `resources.leather`/`deliveries.leather`；`resources.leather`、`deliveries.leather` 初 0；总览追加「狩猎与皮革 · 皮革 X」（1 位小数）。
- **三卡互操作**：2.4 合并后 `p2.deliver.hunter` 的 protein 直接进 2.2 的 foodTypes；2.1 的 `yieldMult` 同时作用于 2.4 与 2.2 的采集小屋/农田产出（`tools=20` 时 ×1，T9.3/T9.5/S21/S22 数字不变）。

### 全量验证（main `6ef85fe` 后）
| 项目 | 结果 |
|---|---|
| `node build.mjs` | 15 modules，120,571 bytes |
| `node tests\core.mjs` | **33/33** passed（新增 T9.1/T9.2/T9.3/T9.6/T9.5；`T6.2` golden 未改仍一致） |
| `tests/audit.py` | **120/120** passed（新增 `s20_tools.py` 7 项、`s21_foodtypes.py` 6 项、`s22_hunter.py` 6 项；S1–S22） |
| `tests/check_align.py` | 23 ok, 0 bad，pageerrors `[]` |
| `tests\profile.py` | 村民 draw-call 7v→82 / 30v→82（+0.0/人），pageerrors `[]` |
| `tests\shots.py` | 9 张截图重新生成（底栏与总览出现新建筑/新行） |
| 新增截图 + 人工看图 | 用 `_split/shots-p2.py` 截 `10-p2-buildings.png`（三座新建筑体块+在岗村民）、`11-p2-overview.png`（中央堆场/矿冶与工具/食物构成/狩猎与皮革四行）、`12-p2-buildpage.png`；看图：总览四行齐全、建造条含 ⛏矿场/🔨铁匠铺/🏹狩猎小屋，无遮挡重叠；无 pageerror |
| 文档同步 | `docs/banished-remake-plan.md` v1.2（2.1/2.2/2.4 标 ✅ + 第五节执行结果）、`docs/phase1-contracts.md`（1.2 完成、`s18` 5 项、`s19`、2.x 已落地、编号现状到 s22）、`README.md` 路线图、`docs/team-collaboration.md`（`tests/scenarios/s*.py` 约定 + 三路并发实测） |

### 遗留与风险
- 2.1 子代理指出：铁匠铺作为生产岗也会计入每 40 周期损耗（按字面「任何生产岗」实现）；若希望铁匠铺豁免需另行判断。
- 2.1 子代理指出：矿场在施工期间岩石被提前清光时，完工后不会招工也不提示（只靠 `canAssign` 静默拒岗）。
- 2.4 S22.4 在浏览器端用 `F.removedForest` 写桥接字段模拟砍树（harness 未暴露 `removeTreeInstance`），与 core T9.5 的真实 `removeTreeInstance` 路径互为补充。
- 2.3 健康与幸福尚未开卡（预留 `T9.4` / `s23`）。

## 二十二、第 10 轮：Phase 2 最后一块——2.3 健康与幸福度（主代理直接实现）

> 目标：2.1/2.2/2.4 已合入后补齐 2.3；改动集中在一个新模块 + 两个新钩子 + 一行工作间隔判定 + 总览两张卡，golden 脚本轨迹不受影响。

### 改动
- 新增 `src/15-p2-wellbeing.js`：`resources.health` / `resources.happiness`（0–100，初始 85）；每 tick 以 4 点/秒向目标线性靠拢（不越过目标）：
  - 健康目标 = `clamp(40 + 15 × 食物品类数, 0, 100)`，品类数 = `foodTypes` 中存量 ≥1 的类别数（0–4）；
  - 幸福目标 = `clamp(70 + 温暖(非冬季或冬季木柴>0 ? +10 : −25) + 工具(>0 ? +5 : −15) − 破门记忆(120 s 内 −20), 0, 100)`，`resources.lastBreachAt` 在狼群破门时记录 `gameTime`；
  - 低幸福（<30）时生产工作间隔 6 s → 9 s（摸鱼）；旧存档缺字段由 `p2.afterLoad` 回填 85/85/−1e9 并 clamp。
- `src/11-p2-hooks.js`：新增默认钩子 `workInterval:(v)=>6`、`wellbeingStep:(dt)=>{}`，文件头补说明。
- `src/45-villager-ai.js`：`if(v.wait>=6)` → `if(v.wait>=p2.workInterval(v))`。
- `src/50-world-step.js`：耗柴之后调用 `p2.wellbeingStep(dt)`；狼群破门分支补 `resources.lastBreachAt=gameTime`。
- `src/70-pages.js`：总览 `statGrid` 追加两张卡「健康 · 食物品类 X/4」「幸福 · 正常/摸鱼中（工作间隔 6/9 秒）」，原有四张卡顺序与文案不变。
- `tests/core.mjs` 追加 T9.4（boot 85/85、品类 1→55 / 4→100、冬季无柴 85→50、有柴→85、无工具→65、刚破门→45、窗口过期→65、农田工时 6 s vs 摸鱼 9 s）；新增 `tests/scenarios/s23_wellbeing.py`（S23.1 两张卡与原始四卡；S23.2 低幸福状态显示 `幸福 · 摸鱼中（工作间隔 9 秒）`；S23.3 save/load 保留三字段；S23.4 旧档缺字段回填 85/85/−1e9 并显示正常；S23.5 无报错）。

### 全量验证
| 项目 | 结果 |
|---|---|
| `node build.mjs` | 16 modules，124,548 bytes |
| `node tests\core.mjs` | **34/34** passed（T9.4 PASS；`T6.2` golden 未改仍一致：golden 跑完 tools=9、firewood=10.56、品类 3 → 健康/幸福均停在 85，不触发摸鱼） |
| `tests/audit.py` | **125/125** passed（新增 `s23_wellbeing.py` 5 项） |
| `tests/check_align.py` | 23 ok, 0 bad |
| `tests\profile.py` | 82 calls 不变（7v/30v），pageerrors [] |
| `tests\shots.py` + 人工看图 | 9 张重跑；`02-overview-after-150s.png` 显示 3 行 2 列共 6 张 statCard（健康 85 · 食物品类 3/4、幸福 85 · 正常（工作间隔 6 秒））无溢出遮挡 |

### 风险与说明
- `health`/`happiness` 是派生状态（可完全由 foodTypes / firewood / tools / lastBreachAt 与时间推算），当前直接存于 `resources` 以便 UI 与存档读取；离线结算不单独推算它们，读档后由下一次 `stepWorld` 继续漂移。
- 摸鱼只作用于生产周期的工作等待（`v.wait`），不影响搬料/施工/返程；阈值 30 是人为设定，后续 3.x 可把「宿舍/衣物/家庭」也接进幸福目标。
- 2.3 未改变 `rnd()` 序列，golden 与既有 S1–S22 全部保持。
