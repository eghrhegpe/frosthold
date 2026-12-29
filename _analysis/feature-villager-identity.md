# 功能评估：村民个体化与「看得见的人」

> 2026-12-29 · 只读评估 + 1 个小原型（`src/70-pages.js`）。基点 `main @ 1bcc564`，worktree `_worktrees/villager-identity`，分支 `exp/villager-identity`。
> 范围：**可见的个体感**——姓名/编号、职业标签、状态气泡/小图标、点击个人卡、职业色差/小道具、居民页按姓名列出。**不碰**家庭、床位、生育、年龄、个人属性数值、逐人进食/取暖。
> Round 1 矩阵见 `docs/feature-eval-round1.md`；与 Banished 的差距口径见 `docs/frosthold-vs-banished-analysis.md:42,156,189,250`。

---

## Q1 功能感增量：玩家会看到/点到/感受到什么

**先纠正一个前提：居民页已经有"逐人状态"，不是从 0 开始。** `src/70-pages.js:38` 的「居民当前状态」已逐行列出 `居民 i` + 中文状态（12 态）+ 固定农职 + 岗位建筑名 + 路径进度 + `lastBlockReason` + 携带物标签。缺的是**身份（姓名）、空间定位（点人/点行能找到 3D 位置）、头顶可读标记**。所以本方向的增量是"把已有数字归到一个具体的人身上"，而不是新增模拟维度。

三个具体瞬间：

1. **居民页点名 → 镜头找到人（S，原型已验证）**：人口 20+ 时，列表从"居民 3"变成"石禾 · 居民3"，并保留原状态/岗位/携带/卡点。点行（或后续的 3D 点击）镜头平移到该村民，弹出小卡：姓名、当前状态、职业/岗位、携带物与数量、固定农职、所在/目的地（`v.x/v.z`、`v.path` 末点或 `v.tx/tz`）。玩家能回答"那个一直搬运的人是谁、卡在哪"——`lastBlockReason` 已在采集，卡片只是把它放到人身上。
2. **3D 场景点人（S–M）**：在 select 模式直接点扛麻袋/持斧的村民，弹同样的卡；点空地/建筑仍走原有 `applyMapPoint`/`inspect` 逻辑。现有视觉其实已经在表达部分状态：`workTool()`（`20-villagers.js:34-46`）按岗位切斧/镐/锄/锤，`cargo` 组按 `carry` 显示原木/麻袋/石料（`20:27,69`），行走摆腿/朝向在 `45:419-459`。**小道具不是主要缺口，"空闲时看不出职业"和"没有姓名/点击入口"才是。**
3. **头顶状态标记（可选 S2，M）**：工作/施工/搬运/空闲用 2–3 个小图标或头顶色点区分；职业色差可把 `colorIndex` 从 `i%5`（`20:32,68`）改为随岗位映射。**但"饥饿/寒冷气泡"不能做逐人版**：吃饭、取暖是全局速率（`50-world-step.js:27-28`），健康/幸福也是全局 EMA（`15-p2-wellbeing.js`），没有"某个人饿了/冷了"的状态字段。若给每个村民挂饥饿/寒冷图标，等于伪造个体需求。诚实做法是只在个人卡上显示"全村断粮/缺柴"的全局上下文（总览页已有低粮/缺柴横幅，`70:21-22`），逐人饥饿属于 `frosthold-vs-banished-analysis.md:250` 的 **P3-1（L，逐村民取粮/取暖最小代理闭环）**，且是核心契约变更，须独立实验+确认后再进生产链。

**工作量与可感知强度**：

| 切片 | 工作量 | 可感知强度 | 说明 |
|---|---|---|---|
| S1 姓名 + 居民页按姓名列出 + 点行/点人小卡 + 镜头定位 | **S**（约 60–100 行，跨 `20/30/70`，CSS 可复用 `#inspect`） | **中**：不增加决策深度，但人口 >10、出现搬运积压/卡点时明显提升"找得到人"的可读性；也是截图/录屏叙事的素材 | 纯展示，无新数值 |
| S2 头顶图标/职业色/选中环 | **M**（约 120–200 行 + 真机视觉验收） | 中：满屏小人时的远距离辨识；但现有工具/货物已承担一部分，边际收益低于 S1 | 必须用实例化或单选中标记，不能 96 个 DOM 节点每帧更新 |
| S3 个人历史/事件、改名、家庭/年龄/生育/个人库存 | **L** | 高但属另一量级，且与 Round 1 明确推迟项重叠 | 本评估建议**不做**，见 Q5 |

---

## Q2 契合与冲突

**契合点**

- **同质村民 + 全局标量**：姓名/卡片/图标都是只读呈现层，不改变 `stepWorld` 的资源结算、人口增长、rnd 流，与"标量原型"架构兼容；这正是 `frosthold-vs-banished-analysis.md:189` 指出的"表现反馈缺失"中成本最低的补法。
- **InstancedMesh 渲染**：姓名不适合做成 96 个 DOM 标签（见 Q4）。S1 只在点击时写一个复用的 `#inspect` 面板；S2 的状态图标沿用现有"每种部件一个 InstancedMesh"模式（`20:11-17`，18 个 mesh、固定 draw-call），新增 2–4 个状态图标实例 mesh 即可，不破坏 96 槽模型。
- **确定性**：姓名用**数组下标派生**（`villagerName(i)`），不调 `rnd()`、不用 `Math.random()`；`tests/harness.py:167-168` 的 `snapshot()` 只取 `state/job/carry/x/z/retryAt`，不依赖姓名；`tests/core.mjs:172` 的 `VALID_STATES`、位置/卡死检查均不涉及展示字段。原型已跑通 132/132。
- **存档**：`save()`（`60-persistence-loop.js:2`）是白名单序列化，**不存村民对象**，只存 `farmPosts`/`readyTimes`/`population`；`load()` 按顺序 `spawnVillager()` 后按下标回填（`60:15-18`）。派生姓名在旧档/读档后自动一致，无需迁移。`removeLastVillager()` 只弹数组末尾（`20:77`），存活者下标稳定；人口只增不减（除末尾流失），下标即稳定身份。
- **与已有"状态反馈"规划同源**：根因报告 P2-5（`docs/frosthold-vs-banished-analysis.md:246`）明确列了"建筑/村民状态反馈"，本切片就是它的最小落地。

**重叠与冲突**

- **Round 1 `house-occupancy`（`exp/house-occupancy`，f9aa5a7）**：该评估建议推迟家庭/床位/生育/年龄。本方向同样不碰这些；两者**兼容但不耦合**。若入住关系后续合入，个人卡可顺带显示 `homeHouseKey`，但 S1 不应依赖它，避免并行切片互相阻塞。
- **Round 1 `first-year-guide`（55c0d7d）+ 未合入的 `feat/first-year-slice`（71aa271，当前在 `_worktrees/first-year-slice`）**：目标卡、事件账本与本切片都改 `src/70-pages.js`，是合并冲突高发文件（Round 1 汇总第 3 节已把 70 列为串行整合区）。数据上无依赖：事件账本 `resources.eventLog` 目前**不带村民 id**，S1 不承诺"这个人的历史"；若以后要做个人事件时间线，需先给账本事件加可选 `villagerId`（属 P0-1a 的扩展，另开实验）。
- **Round 1 `granary-radius`（839a484）**：搬运吞吐统计与"点搬运工看路径/携带"是同一物流可观测性的两个出口，可共用一次合并；无契约冲突。
- **已落地的居民列表**：不要重写「居民当前状态」整块（core 虽无中文文案断言，但 S18/S23 等历史断言与人工截图可能依赖现有结构）。原型采用"加粗行首加姓名、保留原 `居民 N` 与全部 small 文案"的最小改法。
- **职业体系现状**：没有独立职业字段，岗位 = `v.job.type`（建筑类型）+ `v.farmPost`（固定农职）。卡片文案应继续用 `buildingDefs[type].label`，不要发明"伐木工/矿工"等新职业枚举，避免与岗位调整、`p2.jobs` 钩子脱节。

---

## Q3 实现路径

### 最小垂直切片（S1，建议先做）

| 文件 | 改动 | 估算行数 | 触碰共享行？ |
|---|---|---|---|
| `src/20-villagers.js` | 新增纯函数 `villagerName(i)`（姓×名池，下标取模，超出 256 加序号）；可选 `makeVillager` 缓存 `v.name`（不调 rnd）。**不改 `spawnVillager` 流程、不改槽位/颜色逻辑** | +3~8 | 否；`50-world-step.js` 零改动（已 grep 确认无 `$()`/`document.`/`innerHTML`） |
| `src/70-pages.js` | 居民行加粗改为「姓名 · 居民N」、行加 `data-villager`；`VILLAGER_STATE_LABELS` 从 `renderPeople` 内局部 `const` 上移为模块级（供点击卡复用）；`pageContent` 点击委托加 `[data-villager]` 分支：复用 `#inspect` 面板写姓名/状态/岗位/携带/农职，`controls.target.set(v.x,0,v.z)` 定位。**保留原状态 small 全部内容** | 原型已做：净增约 6 行（map 上移为移动），完整卡约 +20~30 | 是（70 是 Round1 冲突高发区），但只加分支、不改现有模板结构 |
| `src/30-bootstrap-input.js` | select 模式 `pointerup`（`30:145-153`）在 `applyMapPoint(p)` 之前加"村民命中"：把 `v.x/v.z` 投影到屏幕，取阈值内最近者（桌面约 26px、触摸约 40px，沿用现有 9px 拖拽阈值）；命中则 `showVillagerCard(v)` 并 return，否则维持"点地块/建筑"。不新增 raycast 到 18 个 InstancedMesh 的复杂度；若后续要精确遮挡判定再换 `raycaster.intersectObjects(villagerParts 值)`（`instanceId`→槽位，注意槽位与下标在末尾移除下一致，建议维护 `slotToVillager` 映射） | +20~35 | 是（30 是输入共享文件，但改动在 pointerup 一个分支内） |
| `src/35-hud.js` 或页面 CSS | 复用 `#inspect` 样式；如需选中描边，加一个单实例 ring（不新增每村民 mesh） | 0~15 | 否 |
| `tests/harness.py`（可选） | `snapshot().villagers` 可加 `name:villagerName(i)`（纯派生，不影响现有 6 键）；浏览器场景可加一个 sNN：打开居民页断言姓名渲染、点行后 `#inspectTitle` 含姓名。**不碰 golden.json** | +10~20 | 测试侧 |

**明确不改**：`45-villager-ai.js`（状态机/移动/搬运）、`50-world-step.js`（无 DOM、无新数值）、`60-persistence-loop.js`（派生姓名无需存档字段）、`15-p2-wellbeing.js`（不做逐人饥饿/寒冷）。

### S2（可选，S1 验收后再排）

- 职业色差：在岗位分配/切换处（`assignIdle`、`releaseVillager` 等）按 `v.job.type` 设 `v.colorIndex`，`syncVillagerInstance` 已按 `colorIndex` 写 5 个 body 缓冲（`20:68`），**无需新 mesh**；注意颜色随换岗变化是纯视觉，不影响 sim。约 +5~15 行，但需真机截图确认 5 色在雪地上的辨识度。
- 头顶状态图标：新增 2–3 个状态类 InstancedMesh（如"搬运/工作/空闲"），在 `syncVillagerInstance` 中按 `v.state` 写矩阵；或仅给"选中村民"做一个 DOM/ sprite 标记。**不建议** 96 个常驻 DOM 气泡。
- 目的地/路径小旗：可在选中卡上用文字（已有路径 `pathIndex/path.length`），不必做 3D 路径线。

### 现有审计断言风险

- `tests/core.mjs` 不检查村民对象键集合、不检查居民页文案（grep `居民|renderPage|inspectTitle` 0 命中）；原型改 70 后 **132/132 通过**。
- 浏览器 `audit.py` 基线 `1bcc564` 本就有 29 项旧漂移（任务说明），**不要全量跑、不要修旧漂移**；只在做 S1 浏览器验收时跑相关场景（如 s24 或新增 sNN），并按用户偏好做真机/截图视觉审查。
- 若 golden 截图覆盖居民页（默认总览页通常不覆盖），姓名文本变化会导致像素 diff；实施前先确认 `tests/golden.json` 的页面/镜头覆盖范围，必要时只把姓名放进非截图的卡内或接受 golden 更新由整合者统一处理（**本子代理不碰 golden.json**）。

---

## Q4 风险

1. **确定性/golden**：姓名必须下标派生，禁止 `rnd()`/`Math.random()`（`makeVillager` 已消费 `rnd()` 的 phase/wait，`20:32`，插入随机姓名会平移整条随机流，可能改变后续模拟时序）。原型未加任何 rnd。下标稳定性依赖"只删末尾 + 读档按序重建"；若未来允许非末尾移除、自定义改名或多人种姓氏随机，必须新增存档白名单（如 `names:villagers.map(v=>v.name)`）+ 旧档回填（`60:2` save / `60:15-18` load），并在 load 后按 index 对账。
2. **存档迁移**：派生方案**零迁移**（旧档无姓名也能显示）。自定义改名才需要迁移；建议改名功能推迟到 S3，避免现在增加存档契约。
3. **性能**：96 槽、18 个 InstancedMesh 已是固定 draw-call 架构。S1 点击投影是事件级计算（最多 96 次向量投影/次点击），无压力；**禁止**每帧为每个村民更新 DOM 气泡。若做常驻头顶标签，优先 InstancedMesh/sprite 池或仅对"选中+悬停"单元素更新（HUD 已有 10Hz/1Hz 节奏，`70:66` 居民页本身 1Hz 重渲染）。
4. **UI/移动端**：居民页 1Hz `renderPage()` 会重建列表 DOM，但点击委托在持久的 `pageContent` 上（`70:64`），且个人卡写在独立的 `#inspect`，不会被重渲染清掉；触摸命中阈值要放大（~40px），并与现有 9px 拖拽/`elementFromPoint` 判定（`30:149`）兼容，避免拖动地图误选。390px 下卡片与 `#inspect` 面板宽度需实测（用户偏好：真机浏览器视觉审查）。
5. **范围膨胀（最大风险）**："姓名"极易滑向"逐人饥饿/寒冷/情绪/家庭/年龄/教育/个人库存"。这些要么是 P3-1 级核心契约变更（逐人进食、取暖、健康），要么是 Round 1 已明确推迟的家庭/床位/生育/年龄；**未经独立实验与确认不进生产链**（用户既定偏好）。本切片验收只认"看得见、点得到、定位准"，不认可"加了个人数值"。
6. **合并冲突**：`70-pages.js` 与未合入的 first-year-slice（目标卡/账本）、Round 1 串行队列（P0-3/P0-1a/P1-2/P1-1/P2-1）重叠；建议本切片在它们之后 rebase，只保留"姓名 helper + 行 data 属性 + 点击分支"三块独立 hunk。

---

## Q5 结论

**值得做，但只做 S1 只读切片：姓名/编号 + 居民页按姓名列出 + 点行（及后续点 3D 村民）弹个人卡与镜头定位；不做逐人需求、家庭、年龄、改名存档。** 它不提升经营深度，收益是人口扩大后的可读性、卡点归因与截图叙事；S2 职业色/头顶图标列为可选增强，须真机视觉验收后再排。

**最小垂直切片（一句话目标）**：在居民页和 3D 场景里，每个村民都有确定性姓名，点击任意村民能在复用的检查面板看到其状态/岗位/携带并把镜头定位到他——纯展示、零存档字段、零 rnd、golden 不变。

**验收方式**：
- `node build.mjs` 成功；`node tests/core.mjs` **132/132**（本评估原型已实测：构建 192,642 B、20 modules；core `132/132 passed`，53 fresh sims，78,355 ms）。
- 浏览器真机/截图：5 名初始居民在「居民与劳动力」页显示"姓名 · 居民N"且状态/携带/路径文案不丢；点行打开 `#inspect` 个人卡并移动镜头；select 模式点 3D 村民同样命中、点建筑/空地行为不变；390px 宽度无溢出、触摸不误触。
- 读档旧档（无姓名字段）后姓名按 index 正常显示；不新增存档字段、不新增 `resources` 键、不改 `snapshot()` 既有键。
- 不跑全量 `audit.py`（基线 29 项旧漂移）；仅跑与居民/检查面板相关的场景。

---

## 附：原型改动与复现

- 分支：`exp/villager-identity`（worktree `_worktrees/villager-identity`，基点 `1bcc564`）。
- 唯一源文件：`src/70-pages.js`（姓名池 + `villagerName()`；`VILLAGER_STATE_LABELS` 上移为模块级；居民行加 `data-villager` 并在加粗处显示姓名；`pageContent` 点击委托加村民分支，复用 `#inspect` 与 `controls.target`）。
- 未改 `20/30/35/60/50`，未做 3D 点击投影（S1 的后半段，见 Q3）。
- 验证：`node build.mjs` → `built frosthold-threejs.html: 20 modules ... 192642 bytes`；`node tests/core.mjs` → `CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 78355 ms total`。
- 浏览器视觉验收未在本 8 分钟预算内执行（无 playwright 于 `python`，`py -3` 可用；浏览器测试有跨 worktree 互斥锁）；合并前由整合者补真机抽帧。
