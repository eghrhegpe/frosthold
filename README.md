# 田园聚落（Three.js 单文件 3D 即时经营原型）

一款以乡村建设为核心的 3D 经营游戏。沿河开田、修路建屋，把农田、粮仓和作坊连成一个随四季变化的村庄。

美术定位为**架空传统乡村**：建筑设计参考真实传统建筑的功能、材料和工艺，但不限定国家、民族或历史年代；先保证手机缩略视角下认得出来、看着协调。详见 [docs/art-direction.md](docs/art-direction.md)。

> **研究与知识入口**：先读 [docs/research-current.md](docs/research-current.md)（当前有效结论与边界），再用 [docs/research-index.json](docs/research-index.json) 按需查实验元数据/证据；历史原始数据无需默认加载。整理说明见 [docs/research-assets-2027-01-02.md](docs/research-assets-2027-01-02.md)。
岛上陆地直接开放。生产物资先落地，居民拾取送到堆场后才计入可用库存。可在「建筑与生产」切换自动搬运；作物显示、露天堆场点阵等仅影响显示的开关在「聚落总览」的「显示设置」（移动端在总览快捷图标盘）。

## 怎么玩

```powershell
node build.mjs        # 由 src/ 拼出 frosthold-threejs.html（构建产物不入库，已在 .gitignore 中忽略）
```

双击生成的 `frosthold-threejs.html`，用 Chrome / Edge 打开即可（首次需联网，从 jsDelivr CDN 加载 `three@0.180.0`）。

手机 App 的内置网页预览可能拿不到 WebGL2，这时页面只显示界面，并会列出检测到的原因；请改用系统 Chrome / Edge 打开同一地址。系统浏览器会使用手机 GPU 正常渲染。

### 在手机上规划聚落

单指拖空地平移地图，双指捏合缩放。默认镜头正对聚落（不斜向）；右上角的两个图标分别按 45° 步进旋转视角（自动对齐网格方向）和恢复默认视角。编辑预览时加上第二根手指会取消本次拖动，保留原来的选址。

| 目标 | 操作 |
|---|---|
| 连建民居 | 点「建造」→「民居」→「选址」。轻点地图出现预览，拖预览微调，点 ↻ 转向 90°。绿格表示可以建造，箭头表示正面。确认后可继续选址。 |
| 铺路 | 点「规划」→「铺设道路」，依次点起点和终点，或从已选的圆环拖到终点。路径绕开建筑。已安排的清障格可直接规划道路，沿用原任务和进度。蓝格沿用旧路，金格先派人清理树石，所有新路和桥梁均由居民施工后通车。陆地每格 2 木材，跨水架桥每格 6 木材。整段确认时会重新核对可用木材，给工地预留的木材不会被扣走。 |
| 采石、伐木、清理树石 | 在「建造 → 基建」选择工具，点单格或点两个对角，确认后由居民逐格处理。绿格伐木，金格采石，红格跳过。每棵成树产 2 木材，幼树无产出，每块露头产 5 石料，运回后入库。若需保持空地，在护林小屋关闭补种。 |
| 划田 | 在「建造」中选「耕地」。点两个对角或拖动首个圆环，拖角改变两边，拖边调整一边，拖内部整体移动。红格会跳过。预览中的农职上限计入全村已规划的耕地。 |
| 调整生产 | 轻点生产建筑 →「管理生产」，可调整优先级或暂停。点「定位」回到地图。拆除时先核对标红的占地，再点「确认拆除」或「保留」。 |

已安排伐木或采石的地块可以直接规划建筑、耕地和道路。预览会标出沿用的清障格数，已有工人的任务保留进度。工地面板分别显示施工队剩余障碍数、独立清障格数和其中已派工的格数。占地内的树石清完后才会运料和施工。撤销工地会保留先前单独安排的清障任务。

「撤回」只回退未确认的规划。「取消」或「退出」返回观察。自由经营中可连续使用同一工具，五年挑战确认后自动返回观察。桌面仍用左键旋转、右键平移、滚轮缩放，在道路、耕地和清障工具中左键拖动选区，松开提交，Esc 放弃。

### 五年挑战 · 前 30 分钟

第五年全年维持至少 14 人，全年不断粮、冬季不断柴即可通关。冬末达到 20 人、累计送回 6 件新工具、水磨在连续 90 秒内送回超过 16 粮均为可选成就。旧存档读入时按第五年结算快照重新判定。运行 `node tests/core.mjs --first30 --variant=agrarian` 可复测跳过矿场、铁匠铺和工具订单的路线。

构建后双击 [play-first-30.html](play-first-30.html) 进入独立存档，或在游戏中切换模式。开局暂停，先看「本季」的采集小屋和第一栋民居。每年夏末自行决定接几人，「粮路」可追踪田边到成品的每一袋粮。「年账」记录实际入库和五冬结算。关键差额、水磨首批入库时间和本季收成默认可见；六桶库存、实收与工时拆解、手磨/水磨每送回 60 粮的人秒明细收在可展开的「磨粮用工」等折叠区里，展开后原文仍在。1 倍速共 30 分钟，可三倍速运行到下一次决定。

[设计与实测](docs/first-30-minutes.md) · [离线对照五条路线](docs/first-30-minutes.html) · [按季预算试算](docs/first-30-budget.html) · [教程/挑战/策略解耦说明](docs/tutorial-challenge-policy-decoupling.md)

### 产业发展建议与开放建造

建造菜单开局即展示全部建筑，不再按阶段隐藏或锁定。建筑是否可建只由真实约束决定：资源是否足够、地形/邻水/空间占用等物理选址条件是否满足、建筑是否被禁用；自由经营、五年挑战、自动经营脚本和浏览器按钮共用同一套 GameAPI 合法动作规则。

右上角的「💡 发展建议」卡片根据当前资源缺口和生存警示给出下一步建议（如木材不够时显示缺口并禁用按钮），它只是经营建议，不是强制顺序。产业关系由现有建筑配方自动推导，工具产业可反向识别铁匠铺/矿场/原料/工人/在途物料等瓶颈；粮食、供暖、服装产业复用同一套方法。详见 [docs/industry-dependency.md](docs/industry-dependency.md)（旧 [docs/build-sequence.md](docs/build-sequence.md) 仅保留退役说明）。

起始建筑按「墙体轮廓 + 地面道具」建模（伐木场露天木垛、民居半木墙亮窗、粮仓架空板肋、议事厅双层金旗……不再靠屋顶颜色认楼），详见 [docs/building-visuals.md](docs/building-visuals.md)。

### 居民与劳动力口径

- 岗位与居民行按「主岗位 + 当前差事」派生：固定农职农夫农闲去搬运/拾取时仍算田区在岗（田区行标「含搬运 N」），居民行显示如「农夫 · 正在搬运（原粮 6） · 固定农职」。
- 「劳动力实时去向」四张卡按人划分（正在工作/施工、正在移动、未分配劳动力、安置中），合计恒等于人口；工地清障计入「正在工作/施工」，工地待清障/待材料座数写在标题行。
- 空闲居民自动认领施工、送材和地面搬运。每处工地 1 人施工，多个工地可以并行。居民页可查看待取批次、仓容和工地状态。用 `node tests/core.mjs --labor --verbose` 复现开局和派工对照。
- 普通模式（非五年挑战）开启固定农职后，农闲农夫也会接采石、工地清障/施工与送木料，不再停在空闲。

详见 [docs/labor-clarity.md](docs/labor-clarity.md)。

## 测试命令

> 下表耗时/结果为 2026-12-30 在云主机（Linux）、`origin/main` 提交 `a686c5f` 上实测；标注「未复测」的浏览器命令本次文档任务没有运行，不沿用旧耗时。路径统一用 POSIX 正斜杠（Windows 下 Node/Python 同样可执行）。

| 命令 | 内容 | 耗时 / 结果 |
|---|---|---|
| `node tests/core.mjs` | Node 核心回归（含 T0.1 构建一致性、经济、拆除、fuzz、金快照、单格耕地连片/水磨/物资守恒、村民实例容量保护、木柴与劈柴场 T8.1/T8.2、采集小屋 T8.3、工具/食物/健康/狩猎 T9.1–T9.6 等）；本次启动 105 个全新模拟 | **252/252 通过，约 49 秒**（脚本内统计 49,030 ms，墙钟约 50 s） |
| `node tests/industry-graph.mjs` | 产业组/依赖图/反向推导定向回归（需先 `node build.mjs`）：配方自动生成图、修改配方自动更新、无水磨可建并产出工具、库存/缺工/容量/在途/目标限制分类、四产业复用、教程持久化与隔离 | **9/9 通过，约 1 秒** |
| `node tests/budget.mjs` | 体积提示 + 构建/场景硬门禁：**硬门禁 3 项**（HTML 是否由当前 src 构建 `build.mjs --check`，旧产物或缺失直接失败；浏览器场景撞号；文件名与文件内 `S<N>.` 标签一致）。`src/*.js` 与 HTML 的字节阈值（参考阈值 455,000 / 490,000 B，历史基线留余量，非性能临界值）**只作增长提示，超出输出 WARN、不影响退出码**；摘要格式 `BUDGET SUMMARY: N/3 hard gates passed; M size warning(s)`。不限制模块数/p2 键，也不做静态解析。`--report` 看体检，`node tools/bloat-report.mjs --json` 输出 JSON。需先 `node build.mjs` | **3/3 硬门禁通过、0 个体积警告，瞬间** |
| `python3 tests/audit.py frosthold-threejs.html [s1 …]` | **统一浏览器测试入口**：内置 S1–S18 加自动发现的 `tests/scenarios/s19–s53`（34 个场景文件，S35 缺号保留）。原 `world_manager/world_lifecycle/quick_panels/hud_menu_routes/inspect_browser/forester_browser/build_catalog/starter_layout/ui_visual_quality/first30_browser/check_align` 已全部并入 S48–S53 并退役独立脚本；一次运行共享一个 Chromium 与一把跨 worktree 锁，每个场景仍独立 context/localStorage。不传场景名跑全部（较慢，仅发布/全量），传 `s48` 等只跑对应场景；以末尾 `SUMMARY: x/y passed` 为准。覆盖映射见 [docs/frontend-test-unification.md](docs/frontend-test-unification.md) | 本次迁移实测分场景见该文档 |
| `python3 tests/test_audit_scenarios.py` | 场景发现纯单测（不启动浏览器）：正常发现、数字撞号、文件名与文件内 `S<N>.` 标签不一致、忽略非场景文件等 | **10/10 通过，瞬间** |
| `python3 tests/audit.py frosthold-threejs.html s53` | 建筑网格对齐（网格中心 vs 占地格质心）已并入统一场景 S53，逐项 PASS/FAIL，末尾计入 SUMMARY | **本次实测 32/32 通过，约 7 秒** |
| `python3 tests/audit.py frosthold-threejs.html s46` | 旧 `tests/touch_browser.py` 已退役；迁移覆盖尚未被其他场景覆盖的交互：单指拖动切双指缩放、touchCancel 与撤回不提交、相机与规划预览独立、小屏/横屏控件可达、相邻空瓦/屋顶遮挡/轮廓线拾取、桌面鼠标道路拖拽与 Escape 取消、真实施工队列与完工通车。详见 [docs/test-convergence.md](docs/test-convergence.md) | **本次 2027-01-01 实测 23/23 通过，约 35 秒** |
| `python3 tests/profile.py frosthold-threejs.html` | 性能画像：draw calls / 三角面 / 材质 / 单步模拟耗时。**旧写约 10 秒，本次未复测** | 浏览器；未复测 |
| `python3 tests/audit.py frosthold-threejs.html s52` | 原 `first30_browser.py` 已退役并入 S52：自由经营入口附加/解除五年挑战、统一世界存档、`?first30` 新入口与旧挑战槽迁移 | **本次实测 6/6 通过，约 25 秒** |
| `node tests/verify_people_r5.mjs` | 统一「人」实验的 Node 校验（学校/年龄 + 家庭/生育共用一套开关、旧档键迁移与存档往返），不启动浏览器，需先 `node build.mjs`。市场、贸易、早霜等其它实验另有各自的 `tests/verify_*` 脚本，覆盖范围以各文件头注释为准 | **41/41 通过，瞬间（<1 s）** |
| `node build.mjs --check` | 只检查磁盘上的 HTML 是否与当前 `src/` 一致（不写盘） | 瞬间；本次通过 |
| `node tests/core.mjs --update-golden` | 重写 `tests/golden.json`，**仅当有意改数值/平衡时用**；运行规模与默认回归同量级（本次未单独执行） | 约 49 秒量级，未单独计时 |

日常改模拟先跑第一行；浏览器审计、截图、画像类留到改了表现层或发版前再跑。

云端/无缓存环境：浏览器测试的 `tests/harness.py` 会优先用 `tests/vendor/` 里的 Three.js r180 本地镜像（`three.module.js`、`three.core.js`、`addons/controls/OrbitControls.js`，MIT；仅改服务的测试 HTML，生产模板仍走 CDN），避免冷启动从 jsDelivr 拉 2 MB 拖到 30–60 秒超时；删除 `tests/vendor/` 即自动回退 CDN。

浏览器测试会通过 `.git/frosthold-browser.lock` 全机串行（headless SwiftShader 并行会互相拖慢到 30 秒超时）。锁文件记录持有者 PID/tag/目录并每 5 秒续心跳；持有进程退出或被杀后下次自动清理，释放时只删自己的锁。等待者在 `.git/frosthold-browser.lock.queue/` 登记 FIFO 排队票，短探针反复释放/重抢不会插队饿死等待中的长审计。排队与等待持有者两阶段上限默认均为 300 秒（`FROSTHOLD_BROWSER_LOCK_TIMEOUT` 兼容总上限，`FROSTHOLD_BROWSER_LOCK_QUEUE_TIMEOUT` / `FROSTHOLD_BROWSER_LOCK_HOLD_TIMEOUT` 可分别调）；输出显示排队位置、持有者和已等时长；`FROSTHOLD_BROWSER_LOCK=0` 关闭互斥。`tests/audit.py` 一次运行只启动一个 Chromium（每个场景仍是独立 context/localStorage），末尾输出各场景耗时；锁行为回归：`python3 tests/test_browser_lock.py`。

场景文件 `tests/scenarios/s<N>_<name>.py` 启动时会校验编号唯一、且文件名前缀与文件内 `S<N>.` 检查标签一致；数字撞号或标签不一致直接非零退出并列出问题文件（纯扫描函数 `audit.scan_scenario_files`，单测见 `tests/test_audit_scenarios.py`；无 `S<数字>.` 标签的文件不检查）。`open_game` 对导航瞬态超时最多重试一次，仍失败则照常报错，不会放宽任何断言。

## 目录结构

- `src/template.html` — 页面壳，模块体位置留占位符 `/*__FROSTHOLD_MODULE__*/`
- `src/00-scene.js` — 渲染器/场景/相机、材质、地形与树石矿实例、溪流、raycaster
- `src/10-defs-buildings.js` — 季节系数、建筑定义、全局状态、建筑网格与放置规则
- `src/20-villagers.js` — 村民外观几何、住所点位缓存、生成村民
- `src/25-stockpile.js` — 堆场 3 个 InstancedMesh 与同步
- `src/30-bootstrap-input.js` — 初始建筑/村民、工具切换、检视面板、旋转与拆除
- `src/31-placement.js` — 网格吸附、道路寻路与计费、耕地预估、预览、撤回与确认
- `src/32-map-input.js` — 地形拾取、触屏手势、镜头控制、拖动规划和鼠标操作
- `src/35-hud.js` — 人口/食物上限、HUD 与季节刷新、狼群警示条
- `src/40-pathfinding.js` — 可行走格、寻路 `findPath`、工地接近点、派遣村民
- `src/45-villager-ai.js` — 岗位分配、沿路移动、释放/分配空闲村民、村民状态机
- `src/50-world-step.js` — 施工外观、狼群突袭与清除、哨塔射击、`stepWorld`
- `src/60-persistence-loop.js` — 存档读档、定时存档、resize、rAF 主循环
- `src/70-pages.js` — 四个管理页渲染与点击事件、1 Hz 刷新、启动收尾
- （`src/` 下的 `.js` 按文件名顺序拼接进同一模块作用域，片段间无 import/export）
- `tests/` — `core.mjs`、`audit.py`、`profile.py`、`shots.py`、`harness.py`、`scenarios/s19–s53`、`golden.json` 及基线截图/日志
- `build.mjs` — 构建脚本（`--check` 只校验不写盘）
- `REPORT.md` — 修复/优化报告（问题、改法、实测数据、已知风险）
- `docs/banished-remake-plan.md` — 放逐之城 Banished 复刻规划书：系统拆解、现状对照、Phase 1–4 路线图与子代理任务卡
- `docs/labor-clarity.md` — 劳动力展示口径（主岗位 + 差事）、四桶去向、公共劳动自动派工与固定农职农闲协助的改动说明

## 并行 / 多子代理开发约定

- 每个分支各自用 `git worktree`，互不切换目录；**写入范围不相交**（不同文件才并行），跨文件改动由单分支独占。
- 分支只提交 `src/` 或 `tests/` 源文件，**不要提交 `frosthold-threejs.html`**（不入库）；合并后由整合者统一 `node build.mjs` 生成。
- 新 worktree 先 `node build.mjs`，日常只跑 `npm run test:changed -- --base=origin/main --reuse`（按改动域选短组，不再无条件跑 `core.mjs` 或全量浏览器审计）；`npm test` 默认也是快速验证，完整 core 用 `npm run test:core` / `npm run test:full`（默认后台并行 T6.4，约 2 分 45 秒、524 项；需要串行用 `--serial-core`），发布前显式跑 `npm run test:release`。
- 浏览器测试（统一 audit 场景 / profile / shots）有跨 worktree FIFO 互斥锁（持有者进程已死时立即破锁，排队/等待持有者分别计时，默认各最多 300 秒；短探针不能插队），`FROSTHOLD_BROWSER_LOCK=0` 可关闭。
- `tests/golden.json` 只有有意改数值时才用 `--update-golden` 更新，别"红了就 update"。
- `REPORT.md` 只由整合者维护，子代理不要改它；`docs/` 与说明类补充写到各自分支即可。

## 路线图（Banished 复刻）

按《放逐之城 Banished》的核心生存循环分四期推进，每期都是一个能玩出差别的垂直切片：

| 阶段 | 目标 | 关键切片 |
|---|---|---|
| **Phase 1 过冬** | 冬天真的会冷：木柴来自劈柴场，柴不够会减员/停产 | 1.1 木柴资源与劈柴场 ✅、1.2 冬季取暖与告警（HUD 变红 + 总览红条 ✅，s18/s19）、1.3 采集小屋 ✅、1.4 新建筑模型与建造条 ⏳ |
| **Phase 2 四条命脉** | 工具、食物多样性、健康、幸福四条约束同时收紧 | 2.1 铁矿石与铁匠铺 ✅（`12-p2-tools.js`，T9.1/T9.2、s20）、2.2 食物分品类 ✅（`13-p2-food-types.js`，T9.3/T9.6、s21）、2.3 健康与幸福度 ✅（`15-p2-wellbeing.js`，T9.4、s23）、2.4 狩猎小屋 ✅（`14-p2-hunter.js`，T9.5、s22） |
| **Phase 3 人** | 人口增长从定时刷人升级为家庭/年龄/教育驱动 | 3.1+3.2 统一「人」实验 🧪 默认关（`p2.peopleEnable()` / `?family=1` / `?people=1`；学校+家庭+年龄共用 `v.age` 与单一开关；`isMinor/isAdult/canWork/isEducated` 分开）、3.3 衣物与裁缝铺 ✅ 原型（s28）、3.4 仓储与市集 ✅ 补全切片（s29：仓库拆存守卫 + 市集多品类营养加成） |
| **Phase 4 世界** | 中后期资源循环与外部事件 | 4.1 贸易站 ✅ 原型（复用旅商/账本，s31，默认未建站行为不变）、4.2 流民 ⏳、4.3 早霜冻害 🧪 默认关（`resources.frostExperiment=true`，API 在 `p2.frost`，s32）、4.4 地形/桥 ⏳ |

各阶段的详细内容、验收标准与「可派发任务卡模板」见 `docs/banished-remake-plan.md`；R4 整合/验收见 `docs/round4-report.md`，R5 收口见 `docs/round5-report.md`，R6 减复杂/旧接口退休见 `docs/round6-report.md`。

### 云主机开发（Linux / bash）

- 项目目录：`/home/user/frosthold`（`origin/main` 当前提交 `a686c5f`：食物账本改为单一来源，旧档迁移收口到读档边界）。R4/R5/R6 的整合与收口见 [round4-report.md](docs/round4-report.md)、[round5-report.md](docs/round5-report.md)、[round6-report.md](docs/round6-report.md)。
- 构建与核心回归可运行 `node build.mjs && node tests/core.mjs`。
- 自由经营的建造菜单可开启「固定伐木岗（实验）」，默认关闭。固定农职先分配。自由劳工按原有任务顺序接活，首次领到可达的伐木或补种任务后入岗。伐木工保留所属伐木场，缺少本职工作时可搬运或参与公共建设。达到库存线或目标暂被同伴占用时保留岗位。按当前林业模式，场内没有可砍或可种的目标时，工人完成当前任务、再次空闲后离岗。手动暂停释放岗位。人员面板的生产人数只计现场作业，支援不含搬运本场木材。空闲、赴岗和自运也占岗位。
- 用 `node tests/core.mjs --posts` 复现伐木岗实验。默认地图和种子 12345，每组分别关闭、开启固定岗位，模拟 180 秒。普通开局、生产者自运、开局少 1 人三组分别比较。第 20、75、120 秒下达民居订单，第 60 至 80 秒设置伐木停产线为零。
  - `wood` 统计伐木场产出，排除工地清障。`working` 和 `busy` 分别为已过安置期居民现场作业和非空闲时间占比，后者包含走路。`distance` 累加全员每步位移。`houses` 逐栋列出下单至建成的秒数，工期可能重叠。
  - `changes` 和 `switches` 分别统计相邻非空生产任务和主岗位的类型变化，跨越空闲期，不计同类建筑间的调动。`interrupts` 统计已接受的主动中断，`support` 为固定伐木工支援人秒。
- 村民意图回放可运行 `node tests/core.mjs --intents --verbose`。在脚本名后加旧版 HTML 路径可对照支持 `interruptTask` 的旧构建。九格田对照比较保持两人和减一人立即恢复的收完时间及原粮总量（含在途和落地）。另用旧式双垄农场做四次减员回放统计全员，并跑 300 秒自由经营。
  - `reclaims` 记录减员后两秒内回到同一任务的次数，连片田按田区、伐木按伐木场判断，组内换格或换树不算改派。`aba` 记录两秒内连续两次减员中断后从 A 转到 B 又回到 A 的次数。调整人数后立即恢复也会触发重领，需结合整组完工时间判断。
  - `resetTimer` 累加减员清掉的个人生产计时器读数，不能直接换算成整组延误或减产。`interruptedApproach` 是被中断前采样到的赴岗距离，其中可能有大量有效行程。`retreat` 按最后一段行进方向估算两秒内最大回退距离并累加，单位为地图格。
  - 仅监测通过 `interruptTask` 接受的中断。寻路失败、直接拆除等绕过该入口的情况不计入报告。
- 浏览器子集：当前外部场景范围为 s19–s53（S35 缺号保留），例如 `python3 tests/audit.py frosthold-threejs.html s48 s49`；不传场景名时默认跑内置 S1–S18 与全部外部场景（全量较慢，仅发布/集成使用）。日常按改动域跑 `npm run test:changed -- --base=origin/main --reuse`。
- 云主机 `git push`：仓库级 credential helper 从 `~/.config/gh/hosts.yml` 读现有 GitHub OAuth token，无需把密钥写入仓库；`git push origin main` 已在云端验证。
- 浏览器互斥锁在共享 `.git/frosthold-browser.lock`；多个 worktree 的浏览器测试自动排队，不要并发跑全量 audit。

## 已知限制

1. **CDN 联网依赖**：Three.js 走 jsDelivr，断网打不开；需离线版可内联 `three.module.js` 或改 importmap。
2. **真机 GPU 性能未验证**：只在 headless SwiftShader 下跑过，不代表真实帧率；可在真实浏览器控制台看 `document.body.dataset.fps`。
3. **金快照对数值敏感**：任何数值/平衡改动都会让 T6.2 变红，先看 diff 是否符合预期，再决定是否更新基线。

## low 模式子代理补充约定（扩展上一节）

### 1. 模型与成本

- 派 CLI 子代理**只用默认模型 DeepSeek V4.1 Flash + `--effort low`**，**禁止使用 Pro / 高价模型**。
- 实测成本参考：
  - Flash + low：一次约 1 分钟，消耗十几到一百多活动额度。
  - DeepSeek V4 Pro：一次约 17 分钟，消耗 574 活动额度。

### 2. 标准启动命令（PowerShell，UTF-8 管道）

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding utf8 prompt.txt | doubao -p - -C "_worktrees\<任务名>" --permission-mode always_allow --effort low --output-format text *> log.txt
```

### 3. 并行纪律

- 每个任务一个 `git worktree` + 独立 `exp/<任务名>` 分支。
- **写入范围互不相交**：一个文件只归一个子代理。
- 子代理只 `git add` 自己的文件并提交，**不碰 `REPORT.md`、`tests/golden.json`、`frosthold-threejs.html`**。
- 子代理自己跑 `node build.mjs` + `npm run test:changed -- --base=origin/main --reuse`（按改动域短组；不要无条件跑 `core.mjs` 或全量 `audit.py`）。
- 需要浏览器的测试只跑相关场景（如 `python3 tests/audit.py frosthold-threejs.html s14` 这种子集）：`tests/harness.py` 会用文件锁把浏览器测试串行化，并发排队只会变慢。

### 4. 任务粒度建议

- low 模式适合 1–3 分钟能收工的小任务：加一个测试场景、单文件小优化、文档更新。
- 高风险重构不要交给 low，宁可由主代理直接做。

### 5. 同一会话续接与推理强度

- 续接同一子代理会话：`doubao --resume <session_id> -p - -C "_worktrees\<任务名>" --permission-mode always_allow --effort low --output-format text`。`session_id` 在首次运行输出第一行 JSON 里（`{"type":"session","session_id":"…"}`）；`--export <session_id>` 可只读导出历史（`[{query,response}]`）。实测同一文件两步任务（第 1 步 51.5 s、续接第 2 步 49.4 s）上下文保留、各自提交，适合"先做 A、再在同一文件上基于 A 做 B"的连续优化。
- `--effort medium`（仍用默认 Flash）：实测 73.9 s（low 约 52 s），适合需要读大量现有代码、自己调浏览器测试的场景；`--effort low` 适合单文件、验收标准明确的小任务。

### 6. 收尾

整合者合并在 main worktree（分支 `main`）上按累计变更选测。集成基线只写主工作树的 `.test-integration/main-baseline.json`，与共享测试缓存 `.git/frosthold-test-cache/` 分离；只有主工作树干净、全部通过且测试前后 HEAD/树/基线祖先关系不变才推进（quick 不推进）：

```powershell
node build.mjs
npm run test:changed -- --base=last-verified --record-base
```
缺少基线时 `--base=last-verified` 会直接报错，不会退回 `HEAD~1`；首次集成显式传 `--base=<上次集成提交>`。已有可信基线后，普通推进只接受 `--base=last-verified` 或与当前基线 head 相同的显式 base，不能借显式 base 跳过未验证提交；确需重建时用 `full --base=<commit> --record-base --reset-baseline`。推进在 `.test-integration/locks/` 文件锁内复核并写入，并发推进只有一个成功。changed/quick 默认复用有效凭证（`--no-reuse` 强制实跑；full/release 也强制实跑）。显式全量/发布门禁才跑完整套件：

```powershell
npm run test:full
npm run test:release
```

更新 `REPORT.md`，之后清理 worktree 和分支：

```powershell
git worktree remove --force _worktrees\<任务名>
git branch -D exp/<任务名>
```
