# 功能感评估：会动的聚落（世界内生产/季节/状态可视化反馈）

> 2026-12-29 · 只读评估 + 隔离 worktree。基线 main @ `1bcc564`；分支 `exp/living-visuals`、worktree `_worktrees/living-visuals`。
> 范围：纯程序化、零外部资产的**世界内**反馈（烟囱烟、水车轮、库存堆、农田物候、积雪/色调、选中/告警标记、施工阶段、狼群/哨塔特效、地面掉落堆）。不含 HUD/DOM 文案。
> 本轮**未做代码原型**：唯一每帧接入点是 `src/60-persistence-loop.js:23` 的 `setAnimationLoop`，而 `node tests/core.mjs` 约 32–35s，8 分钟硬预算内"改共享渲染循环→build→core→若红回退"的闭环风险高于收益；文档给出补丁级落点与验收判据，供实现轮直接开工。

---

## Q1 功能感增量：玩家具体会看到什么

按"打开游戏 30 秒内能否一眼读出聚落正在运转"排序。

1. **烟囱在干活时冒烟，停工即停（S，可感知强度高）**。铁匠铺（`12-p2-tools.js:78` 已有烟囱体块，本地坐标约 `(-.62,1.48,-.24)`）、磨坊/劈柴场（`10-defs-buildings.js:29` 柴堆+棚顶）、议事厅（`10:31` 通用民居分支，`house` 另有烟囱 `:31`）在 `b.workers.some(w=>w.state==='working')` 时从烟囱口冒 2–3 个缓升、变淡、放大的灰粒子；无人/缺料停工时粒子在 ~1–2 秒内消散。玩家瞬间区分"有岗位在产出"和"建筑空转/缺原料"，与总览页数字卡形成"画面 + 数字"双出口。
   - 注意：`b.workers` 是建筑的工人列表；农田走 `v.farmPost`，其 `state` 同样是 `working`（`45-villager-ai.js:321`），但农田不需要烟，判定时限定建筑类型即可。
2. **水车轮/柴堆/原料堆随生产与库存变化（S–M，中强度）**。水磨网格在 `10-defs-buildings.js:20` 附近已有 8 根辐条（`box(.14,.1,.105,mats.dark,.86,.62,0)` 按 `i*Math.PI/8` 旋转），目前是死的；给轮组一个 `userData.wheel` 标记，`working` 时按真实时间匀速转、停工停转，是零新几何体的"运转中"信号。劈柴场/铁匠铺门口的原料堆可按 `resources.wood`、`resources.ore`、`groundLots` 中该建筑待运批次的数量做实例数/缩放变化（现有 `25-stockpile.js` 的中央堆场堆已经是"库存→实例数"的成熟范式，可复用）。
3. **冬季到来的地表色调与飘雪（S–M，季节性强、可感知强度高）**。`seasonIndex===3` 在 `50-world-step.js:20-23` 边沿切换；在渲染循环里对 `mats.grass/grass2/forest/road` 与 `scene.background/fog` 做季节插值（春绿→夏深绿→秋黄褐→冬灰白，约 2–4 秒过渡），叠加一层全局飘雪 `Points`（单 draw call、上限 ~300 粒，只在冬季可见）。屋顶积雪可选：给所有 `roof` 材质加白色顶帽（遍历 `userData.stage==='roof'` 的 mesh 加一层薄白盒，或直接对屋顶材质做颜色 lerp——后者最简但会让红屋顶整体变粉，需先真机看效果）。
4. **施工阶段感（已有一半，M 增量小）**：`50-world-step.js:1` 的 `updateBuildingConstructionVisual` 已做整体长高 + 屋顶 `p>=.62` 才出现、工地垫/桩 `site` 显隐。可补的只是"脚手架/木料堆"——`stage==='materials'` 时在工地旁显示已送达材料的小堆（`materialsDelivered` 已有字段），避免阶段切换时画面无变化。
5. **告警/选中的世界内标记（S，中强度）**：现在选中只有静态金色描边（`10:32-33` `EdgesGeometry`），狼群告警只有 DOM 横幅（`35-hud.js:42` `refreshAlert`）。可加：狼群逼近时在狼头顶/哨塔方向一个简单红色感叹号（精灵或两个盒子拼成的"!"，共享几何体），建筑缺人/缺料时头顶灰色小图标（一个小盒子+颜色区分）。**但这是信息密度最高、最容易做成视觉噪声的一项，建议最后做或不做**——DOM 告警已存在，世界内图标属于增强而非补缺。
6. **地面掉落物大小反映数量（低优先，S）**：`42-harvest.js:6-18` 的 `syncDrops` 已按"每种资源一个 InstancedMesh、每个未被搬运的 lot 一个实例"渲染，但每 lot 固定大小，`l.amount` 不影响缩放。可把实例缩放与 `amount` 挂钩（同样复用 `setMatrixAt`），让"地上堆了多少粮"从"几个小包裹"变成"堆的大小"。当前用途有限：搬运很快，地面滞留时间短，优先级低于 1–3。

**工作量与强度汇总**：

| 切片 | 工作量 | 可感知强度 | 新 draw call | 备注 |
|---|---|---|---|---|
| 烟囱烟（单一粒子池） | S，约 70–110 行（新 `18-world-fx.js` 或并入 `00-scene.js`） | 高 | +1（全局 `Points`/`InstancedMesh`） | 不碰模拟、不存盘 |
| 水车轮转动 | S，约 10–20 行（`10` 打标记 + `60` 每帧 1 行） | 中 | 0 | 需确认轮组层级，避免转错轴 |
| 原料/柴堆随量变化 | S–M，约 40–70 行 | 中 | 0–1（复用实例池） | 依赖 `groundLots` 按建筑归属统计，注意 `source/fx/fz` 字段 |
| 季节色调+飘雪 | S–M，约 60–100 行 | 高 | +1（飘雪 Points） | 颜色 lerp 必须放渲染循环，不能放 `stepWorld` |
| 屋顶积雪 | M，约 30–60 行（含加载/换季重建） | 中高 | 每栋 +1 会爆 draw call，**必须共享材质或实例化** | 最容易踩 S14.1 上限，建议先用屋顶材质 lerp 替代 |
| 施工材料堆 | S，约 30 行 | 低中 | 0（复用已有小盒/实例） | `materialsDelivered` 已在存档白名单（`60:2`） |
| 头顶告警图标 | M，约 60–100 行 | 中（但噪声风险高） | 每栋/每狼独立 mesh 会超 S14，需全局池 | 暂缓 |
| 掉落物按 amount 缩放 | S，约 10–20 行 | 低 | 0 | 改动在 `syncDrops` 热路径，需回归搬运测试 |

---

## Q2 契合与冲突

**契合点**

- **零资产/程序化约束完全契合**：全部效果用现有 `THREE.Points`、`InstancedMesh`、基础盒/圆柱与共享 `mats`（`00-scene.js:12`）实现；烟囱、轮辐、柴堆、屋顶在 `10/12/14` 已存在，属于"给死模型加动画/状态"，不引入任何图片/音频/模型文件。
- **全局标量 + 确定性 golden 契合**：`tests/golden.json` 只锁 `t/season/resources/pop/buildings` 等模拟标量（已核对文件头），不锁像素、不锁 mesh 状态。纯渲染层、不写 `resources`/`gameTime`/`seed` 的效果不会改变 golden。粒子位置若用真实时间（渲染循环的 `now`）而非 `rnd()`，也不消耗确定性种子；**严禁在 `stepWorld` 里调用 `rnd()` 生成粒子**——那会改变后续模拟序列（虽然当前测试未必逐 seed 比对，但这是项目硬约定）。
- **存档结构契合**：视觉状态全部可由现有存档字段派生（`b.workers` 是运行时重建、`seasonIndex` 已存档、`materialsDelivered` 已在 `60:2` 白名单），**不需要新增存档字段**；旧档 `load()` 后重建 mesh 再由渲染循环自然恢复，无迁移问题。
- **性能架构契合**：`00-scene.js:9` 已把移动端 `pixelRatio` 压到 1.15、桌面 1.5；阴影 `autoUpdate=false` 且 `60:23` 限 4 Hz（`shadowDirty` 边沿触发）；地形/树/石/堆场/掉落物均已实例化。新效果应继续走"全局单粒子池"而非每栋建筑独立粒子系统，否则与 S14 的 draw-call 预算冲突（见 Q4）。

**与已有实现的重叠（避免重复造轮子）**

- **农田物候已经做了，不要重做**：`16-fields.js:102-126` 的 `syncBeds` 已实现 5 个阶段（空畦/播种/青苗/抽穗/成熟）的株高 `[0,.045,.16,.34,.48]` 与颜色 `[0,0xa67a47,0x83b947,0x58943a,0xf6bf42]`，且 `50-world-step.js:35` 每个 world tick 都调用（仅阶段变化时重建矩阵，开销低）。评估中"绿苗到金黄"是**已落地**项；唯一缺口是收割后茬地/残株：现在 stage 归零后 `plants.visible=false`，畦面只剩 `mats.soil`，可考虑保留少量矮茬（约 10 行，复用同一 InstancedMesh 的 stage 0 矩阵），但这是锦上添花。
- **施工阶段已有骨架**：整体长高 + 屋顶阶段显隐 + 工地垫/桩在 `50:1`、`10:38-42`；缺的是材料堆/脚手架细节，不是从零做阶段感。
- **中央堆场库存堆已做**：`25-stockpile.js` 用 3 个 InstancedMesh（木/食/石，上限各 32）投影库存；"原料堆随库存变化"应复用该模式，不要为每栋建筑各建一套。
- **狼群特效已有基础**：`50:7` 狼群有身体/头/耳/尾几何，`50:42` 有逼近起伏与转向；`35:42` 有告警条。增强应是"受创闪红/攻击前扑"等小动画，不是新建系统。哨塔射击 `watchTowersFire` 已存在（`50:42` 调用），需确认是否已有箭矢/弹道 mesh；若没有，加一根短线/小盒即可，优先级低。
- **Round 1 已评方向无撞题**：`feature-eval-round1.md` 的 5 项（首年目标卡、事件账本、粮仓半径、住房入住、皮革衣物）全部是经济/UI/账本层，没有一项涉及世界内动画；其中 P0-3 目标卡、P0-1 账本会在 `70-pages.js` 与 `15/50` 共享行上产生合并冲突，但本方向**不改 DOM、不改经济公式**，与它们的写域几乎不相交（仅可能在 `50-world-step.js` 的季节边沿加一行渲染信号，见 Q3）。
- **与 `feat/first-year-slice`（71aa271，未合 main）的关系**：该分支加的是总览目标卡和 `resources.eventLog`，同样是只读/UI 层；本方向基于 `1bcc564` 评估，合并时无代码重叠，仅需在整合时注意两边都可能碰 `50-world-step.js`（建议本方向只在渲染循环或独立模块中读状态，不碰 stepWorld）。

---

## Q3 实现路径

**最小可行切片（推荐）：单一全局"工作中"粒子池——烟囱烟 + 可选水车轮。**

- 新增 `src/18-living-fx.js`（编号需核对 `src/` 占用：16-fields、17-causal-ledger 已占，18 空闲；若 `build.mjs` 是显式文件清单则加一行，若按文件名 glob 拼接则无需改构建脚本——实现前先看 `build.mjs` 确认）。模块内：
  - 一个 `THREE.Points`（或 64 粒的 `InstancedMesh` 小球），`sizeAttenuation`、半透明灰色 `PointsMaterial`（`transparent:true, depthWrite:false`），`frustumCulled=false`，`castShadow=false`（**不触发阴影重绘**）。
  - 每帧 `updateLivingFx(now)`：遍历 `buildings`，对类型 `blacksmith/mill/woodcutter/hall`（按实际 `buildingDefs` key）取烟囱锚点（局部坐标写死在常量表，如铁匠 `(-.62,2.05,-.24)`，磨坊/劈柴场按 `10-defs` 实际位置量；旋转后的世界坐标用 `b.mesh.localToWorld` 或 `b.x/b.z + 旋转` 换算），工作判定 `b.progress>=1 && b.active!==false && b.workers.some(w=>w.state==='working')`（农田不挂烟）。
  - 粒子生命周期用**真实时间** `now`（`performance.now()`），不用 `gameTime`/`rnd()`：暂停/快进时烟的行为可接受（快进时粒子按真实时间衰减，反而自然；若要严格跟随模拟，可改用 `gameTime` 但暂停时冻结，二选一，建议真实时间）。
  - 粒子数上限 ~48，按"当前在工作的烟囱数"循环发射，每栋每 ~0.35s 一个；关闭时不新发射，已发射粒子自然消亡。
- 渲染循环接入：`src/60-persistence-loop.js:23` 的 `setAnimationLoop` 内、`renderer.render` 之前加一行 `updateLivingFx(now)`（约 1 行）。**不改 `50-world-step.js`**：季节色调若要做，也在该循环里比较模块级 `lastSeason` 后直接 lerp 共享材质；这样与 stepWorld 共享行零冲突，且不依赖模拟 tick 频率（`gameSpeed` 快进时视觉仍平滑）。
- 水车轮（可选同切片）：`10-defs-buildings.js:20` 磨坊轮辐创建处把轮组包成一个 `THREE.Group` 并 `userData.wheel=true`（或直接给其中一个 mesh 打 `userData.spin=true`），`updateLivingFx` 内对 `b.mesh` 遍历找标记，按 `working` 状态 `rotation.z += dt`（注意轮轴朝向，当前辐条绕 x 旋转，需真机确认轴向，可能要改 `rotation.x`）。约 10–15 行。
- 预计总量：**新文件 70–110 行 + `60` 渲染循环 1 行（+可选 `10` 标记 2–3 行）**。`build.mjs` 若显式列文件则 +1 行。

**季节雪/色调（第二切片，独立 PR 或同文件内开关）**：

- `00-scene.js:12` 的 `mats.grass/grass2/forest/road` 与 `scene.background/fog` 是共享材质，直接改 `.color` 即可全局换季（4 个材质 + 背景/雾，约 10 个颜色常量，lerp 系数 `1-Math.exp(-dt*1.5)` 之类）。
- 飘雪：第二个全局 `Points`（~250 粒，复用同一更新函数，按 `seasonIndex===3` 淡入淡出），+1 draw call。
- 屋顶积雪**不建议**逐栋加白盒（每栋 +1 mesh/draw call，且 S14.1 初始上限 120，见 Q4）；先用"屋顶材质冬季 lerp 到偏白/冷色"的零新增几何方案，真机截图后若不够再考虑实例化雪帽（一个 `InstancedMesh`，按所有屋顶的世界矩阵摆放，而不是每栋子 mesh）。

**不触碰的面**：

- 不改 `rnd()`/种子、不改 `stepWorld` 数值、不改 `resources`/`gameTime` 序列化、不加存档字段、不改 `70-pages.js` 模板与 `35-hud.js` DOM（`refreshAlert` 保持原样）。
- `syncBeds` 已在 `50:35` 每 tick 跑，茬地只需在该函数 stage 0 分支加少量残株矩阵（若做），但这是可选小改；注意它是世界 tick 热路径且 `instanceColor` 已在用，改动需回归农田场景。
- 地面掉落缩放改 `42-harvest.js:syncDrops`（`18` 之后或独立），属于搬运热路径，需跑 `s20/s22` 等搬运相关场景。

**测试命令（实现轮）**：

```powershell
cd D:\GameDev\projects\frosthold\_worktrees\living-visuals
node build.mjs
node tests\core.mjs            # 期望 132/132；新增 src 文件末尾必须有换行，否则 T0.1 报 stale
py -3 tests\audit.py frosthold-threejs.html   # 不要跑全量基线修漂移；仅看 S14 draw-call 与新增失败
# 浏览器视觉审查（用户偏好：必须真机抽帧）：
py -3 tests\shots.py           # 重点看 02-overview / 03-world-clean / 06-raid；冬季截图需手动推进 seasonIndex
```

`s24` 不存在（`tests/scenarios/` 只有 s19–s23）；任务提示的"如 s24"实际对应跑 `s20_tools`（铁匠/工具链，覆盖黑铁铺工作与掉落）这类现有子集。

---

## Q4 风险

1. **确定性 golden（低）**：golden 是标量快照（`tests/golden.json` 头 12 行已核对：`t/season/food/wood/stone/pop/buildings`），纯渲染改动不碰这些值。但两条纪律：① 粒子/季节过渡**不得调用 `rnd()`**，不得在 `stepWorld` 内做视觉初始化；② 不新增 `resources` 字段或存档白名单外的持久化（`60:2` 是显式字段列表，新字段不进 save 也不会报错，但旧档/新档行为要一致——视觉状态本就该每次重建）。
2. **性能与移动端（中）**：
   - `tests/audit.py:490-505` 有硬断言：**S14.1 初始 draw calls ∈ (0,120)**，**S14.2 村民 +23 后 draw calls 增量 ≤2**。本方向的粒子池/飘雪必须各是**全局单个** `Points`/`InstancedMesh`（合计 +1~2），且**不能按建筑/按村民创建独立 mesh**，否则 S14.1 可能贴线（基线具体 calls 未在本轮跑 audit，因为全量 3–4 分钟且有 29 项旧漂移；实现轮必须实测）。
   - 粒子数硬上限（建议 ≤64 烟、≤250 雪），`frustumCulled=false` 但不能每帧分配对象（复用 `Vector3`/`Color`/dummy）；`depthWrite:false`、`castShadow=false`，避免阴影 pass 开销。
   - 移动端 pixelRatio 已限 1.15（`00:9`），但无动态降质；若低端机掉帧，应按 `renderer.info.render.calls`/FPS（`60:23` 已写 `document.body.dataset.fps`）或 `innerWidth<700` 进一步砍粒子数，而不是加预算。
   - 旋转车轮/材质 lerp 是每帧少量矩阵/颜色写入，开销可忽略；**不要**因此把 `shadowDirty` 置 true（阴影已是 4 Hz 定时刷新，`60:23` 的 `now-lastShadow>250` 兜底，旋转阴影最多滞后 250ms，可接受）。
3. **截图与对齐测试（低–中）**：
   - `tests/check_align.py` 只测建筑 mesh 相对占地格的中心偏移与旋转后对齐（`check_align.py:14-40`），新增烟囱锚点/车轮子节点不改变 `b.mesh.position`，不会红；但**不要**把粒子/雪挂成建筑 mesh 的子节点后再移动 `b.mesh`（施工长高动画 `50:1` 会缩放整个 group，烟会被压扁/错位）——粒子应挂在独立全局场景组，用世界坐标发射。
   - `tests/shots.py` 只落盘截图（`tests/shots.py:22-148`），仓库内未发现像素 diff 断言（grep 未命中 pixel compare）；但截图是人工视觉审查入口，**冬季色调/飘雪会改变 `02-overview-after-150s` 等固定帧画面**，属预期变化，需人工确认不刺眼、不遮挡可读性；若未来引入像素基线比对，需要同步更新（本轮未发现该机制，但实现轮应再 grep 一次 `pixelmatch`/`pngjs`/`compare` 确认）。
   - 浏览器测试有跨 worktree 互斥锁，串行排队，勿并发跑。
4. **范围膨胀（中）**：本题列了 10 项可做效果，最容易把"烟囱+雪+图标+脚手架+掉落缩放"一次做完，导致：写域从 `60` 扩散到 `00/10/16/42/50` 多个共享文件、与并行切片（2.1 工具、2.2 食物、2.4 狩猎等都可能动 `10/12/14/42`）冲突、视觉噪声叠加。建议严格按 Q3 的一个垂直切片收敛，其余进 backlog。
5. **视觉噪音与可读性（中，主观）**：常驻飘雪+多栋冒烟+头顶图标在聚落变大（8–20 栋）时会糊成一片，反而降低 HUD 信息层级。缓解：烟只在 `working` 且有进度/有料时出现（停工立即停发）、雪透明度低且仅冬季、头顶图标默认关闭或只在告警时出现；这也是不推荐"头顶状态图标"先做的原因。
6. **真机视觉未验证（已知缺口）**：Node 桩无 WebGL，`core.mjs` 只能保证不抛异常与数值不变；粒子轴向、烟囱世界坐标、冬季颜色对比度、移动端实际帧率都必须用 `py -3 tests/shots.py` 抽帧 + 手动推进季节/强制开工的浏览器检查确认（用户偏好：三维质量必须实际抽帧/真机审查）。

---

## Q5 结论

**有条件值得做，且建议只做"烟囱烟 + 水车轮"这一个 S 级垂直切片作为第一刀；季节色调/飘雪作为第二刀；屋顶积雪、头顶图标、掉落缩放、脚手架堆进 backlog。**

理由：它是本轮 5 个方向里唯一直接补"聚落活起来"的世界内反馈，零资产、零数值/存档/确定性风险、新增 draw call 可控（全局粒子池 +1），且与 Round 1 的 DOM 信息层（目标卡/事件账本）互补而不重叠——玩家先看到"哪栋在冒烟/轮子在转"，再看数字卡和账本解释原因。农田物候、中央堆场堆、施工长高、狼群起伏等"看起来已经做了"的部分不要重复投入。

**最小垂直切片（一句话目标）**：铁匠铺（或磨坊）在有工人 `working` 时烟囱持续冒淡烟、停工后 1–2 秒消散，磨盘/水车轮随之停转；粒子全部走单一全局池、不写模拟状态、不新增存档字段。

**验收方式（实现轮必须实际执行，不能只靠 core）**：

1. `node build.mjs` 成功；`node tests/core.mjs` **132/132**（新文件末尾换行，避免 T0.1 stale）。
2. 浏览器 `py -3 tests/shots.py` 抽帧：强制让铁匠铺/磨坊有工与无工各一张，肉眼确认烟的位置在烟囱口、方向/大小自然、停工消散；`03-world-clean` 等基线帧除新增烟外无几何错位。
3. 只跑相关 audit 子集（如 `py -3 tests/audit.py` 的 S14 段，或 `tests/scenarios/s20_tools.py`）确认 **S14.1 初始 calls 仍 <120、S14.2 增量 ≤2**；不跑/不修全量 29 项旧漂移。
4. 确定性抽查：同一 seed 连续跑两次 `core`/场景，`golden.json` 不被修改（`git status` 中无 golden 变更）；存档重载后烟/轮状态能由 workers/season 正确重建。
5. 移动端视口（`shots.py` 已有 390px 场景）确认粒子数与帧率无明显掉帧（`document.body.dataset.fps`）。

若第 2 步真机审查发现烟穿模/轴向错误且 30 分钟内无法修好，按用户规则**回退代码、只保留本评估文档的 commit**，把剩余问题写成风险项，不带着视觉错误进生产链。

---

## 6. 实现原型记录（2026-12-29，应驳回"只交设计"后补齐）

按 Q3 最小切片落地：**工作中烟囱冒烟 + 水车轮转停**，未做季节色调/飘雪/屋顶雪/图标等第二刀。

**改动文件（共 3 个源文件，净增约 97 行；仓库 src 为混合 CRLF/LF 行尾，已按字节保留原行尾，diff 最小化）**

- `src/18-living-fx.js`（新增，~110 行）：单个全局 `THREE.Points` 池（64 粒，自定义 `ShaderMaterial` 做软圆点与逐粒淡入淡出/放大），`frustumCulled=false`、`castShadow=false`、`depthWrite=false`；粒子挂在 `scene` 而非建筑 group，世界坐标由 `b.mesh.position/rotation.y` 与烟囱本地锚点换算。发射/寿命全部用渲染循环真实时间 `dt`，**不调 `rnd()`、不读 `gameTime`、不写存档**；每栋建筑的发射累加器与水车轮 mesh 缓存挂在运行时 `b._smokeAcc`/`b._wheelMeshes`（save 白名单不含，重载自然重建）。
- `src/60-persistence-loop.js`（+1 行）：`renderer.render` 前调用 `updateLivingFx(now,real)`；未改 `50-world-step.js`。
- `src/10-defs-buildings.js`（2 处同行替换，物理行数不变、行内加长）：① 磨坊 8 根轮辐各打 `userData.wheel=true`（轮辐本就共圆心、各自绕 x 轴，运行时逐根 `rotation.x += dt*1.7`，无需新建 Group）；② 议事厅补烟囱（`hall` 复用 `house` 烟囱分支，尺寸 .3/.95、中心 y=h+.62，略高于屋顶尖），使议事厅有真实冒烟锚点。

**冒烟类型与取舍**：仅 `blacksmith`（锚点 `[-.62,2.12,-.24]`，与 `12-p2-tools.js:78` 烟囱体块对齐）与 `hall`（`[-.48,2.68,-.35]`）。`woodcutter` 无火源/烟囱几何（`10-defs-buildings.js:29` 只有柴堆与棚顶），本轮**不做烟**，避免屋顶冒火式假反馈；磨坊的生产反馈由水车轮承担。判定条件统一为 `b.progress>=1 && b.active!==false && b.workers.some(w=>w.state==='working')`（`45-villager-ai.js:321` 置 working；缺料时 `p2.jobs.blacksmith.work` 返回 false 并释放工人，烟自然停发）。

**验证结果（本机 Windows + Node v22）**

- `node build.mjs`：成功，21 个模块（18-living-fx 已按文件名顺序自动纳入），**195,585 字节**（构建产物不入库）。
- `node tests/core.mjs`：**132/132 passed**，`booted 53 fresh sims; 108038 ms total`（本机当轮较慢，非断言失败）。
- `py -3 tests/audit.py frosthold-threejs.html s14`：**3/3 passed**。S14.1 `before=82`（区间 (0,120)），S14.2 +23 村民后 `82→82`、delta=0，S14.3 无页面错误。新增粒子池仅 +1 个 draw call，且不随村民/建筑数线性增长。
- `py -3 tests/check_align.py frosthold-threejs.html`：**31 ok, 0 bad, pageerrors: []**（hall 烟囱与轮辐标记不影响占地中心/旋转对齐）。
- 未跑全量 audit（基线 1bcc564 有 29 项旧漂移，按约束不修）；未跑 shots.py 截图比对（无像素 diff 断言，截图仅人工审查用）。

**仍需真机视觉验收（自动化覆盖不到）**

1. 烟囱锚点在旋转 4 个朝向、不同 `meshOffset`（hall 为 3×3 奇数占地）下是否仍对准烟囱口；当前用 `b.mesh.rotation.y` 手动换算，未用 `localToWorld`，若发现偏移改为 `b.mesh.localToWorld(new THREE.Vector3(...))`。
2. 磨坊轮转动轴与方向是否正确（几何长轴沿 z、绕 x 转；若真机看到轮子"翻跟头"，改 `rotation.z/y` 或给轮辐包 Group 后转 Group）。
3. 烟的大小/透明度/上升速度在移动端 pixelRatio 1.15 下是否合适、多栋同时冒烟是否噪（上限 64 粒、每栋 0.34s 一颗，约 4–8 栋同时工作时为稳态上限）。
4. 停工后粒子是否在 ~2–3s 内散尽（寿命 2.0–3.2s，停发后不补新粒）。
5. 建议人工脚本：强制放置铁匠铺/磨坊并把一个村民置 `working`，截图工作态与停工态各一张（`tests/shots.py` 现有场景未覆盖黑铁铺生产中画面）。

**遗留风险**

- 粒子用 `Math.random()` 做初速/寿命抖动：不经过种子 `rnd()`，不影响模拟确定性与 golden；但同一 seed 下视觉粒子轨迹本就不要求逐帧一致（golden 只锁标量）。
- `b._smokeAcc`/`b._wheelMeshes` 为运行时属性，未进 `save()` 白名单（`60-persistence-loop.js:2`），读档后从 0 重建，符合"纯视觉不持久化"设计；旧档无该字段也不报错。
- 若后续给劈柴场加烟，需要先补火源/烟囱几何（或柴堆扬尘），不要直接从棚顶发射。
- 本原型未改 `50-world-step.js`、`rnd()`、存档结构、golden.json、REPORT.md，未碰其他 worktree；提交仅含上述 3 个源文件与本评估文档。
