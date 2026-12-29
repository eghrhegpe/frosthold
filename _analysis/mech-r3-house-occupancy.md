# Round 3 机制审议方向 C：住房入住语义（P1-1）

- 分支：`exp/r3-house-occupancy`（基于 `71aa271`，未 push / 未合并）
- 原型范围：**最小床位账 + 可解释性 + 存档对账**。不引入家庭、生育、年龄、逐人需求；不写“一户一屋”，统一称“床位 / 入住 n/容量 m”。
- 结论先行：**“要完善”**——容量公式与增长门本身是对的，缺的是入住计数、归属、读档回填与“为什么不增长”的解释；不换语义、不做家庭模型。

---

## 1. Q1 现状核实（基于 `71aa271`，行号为改动后工作区）

### 1.1 容量从哪来、增长什么时候发生

- `popCap()`（`src/35-hud.js:1`）：
  `5 + 已完工民居数 * 3`。议事厅默认承载 5，每栋完工民居 3 床；`progress===1` 才算。
- 自然增长在 `src/50-world-step.js:39-43`，条件是**复合短路**：
  `villagers.length < popCap() && resources.food >= 20 && p2.wellbeing.allowsGrowth()`，
  满足后 `popTimer` 累计 20 秒才 `spawnVillager()`；任一不满足时计时器清零（`popTimer=0`）。
  健康门 `p2HealthAllowsGrowth()` 在 `src/15-p2-wellbeing.js:22`（`health>=50`），`allowsGrowth` 挂在 `p2.wellbeing`（同文件 `:103`）。
- 增长计时与阈值本轮**逐字未动**，只新增了只读的 `growthBlockReason()` 解释函数。

### 1.2 村民与住房的关系：只有出生点，没有入住关系

- `makeVillager()`（`src/20-villagers.js:29`）原本只有 `homeX/homeZ`，注释明确是“出生/空闲行走点”，不是住所。
- `spawnVillager()`（`src/20-villagers.js:74`）用 `getHomeSpots()` 选点，把 `homeX/homeZ` 设为该点；**不记录住哪栋建筑，也不增加任何建筑计数**。
- 减员只有 `removeLastVillager()`（`src/20-villagers.js:77`）：原本只 `releaseVillager(v)`（释放岗位，见 `45-villager-ai.js`），不释放床位。
- 全仓 grep 不到 `occupants` / `homeHouseKey` / 入住计数；`v.bed` 是**耕地垄位**（`45-villager-ai.js` 的 `v.bed=null`），与住宿无关，命名上不冲突。

### 1.3 拆房守卫

- 拆除入口在 `src/30-bootstrap-input.js` 的 `demolish` onclick；硬守卫在 `:168`：
  `if(b.type==='house'&&b.progress>=1&&popCap()-3<villagers.length)` 时拦截并提示“这栋民居里还住着居民”。
- 该判断是**容量保护**（拆掉这栋后上限减 3，人口不能超过新上限），不是按实际入住人数判断；提示文案在“房屋实际为空但容量仍紧张”时会略有歧义。
- 守卫通过后，原代码直接 `buildings=buildings.filter(...)` 移除建筑（`:187`），没有任何居民归属清理或改派。

### 1.4 存档 / 读档

- `save()`（`src/60-persistence-loop.js:2`）：建筑白名单是显式字段（`type,x,z,...,foodStock`），**没有 `occupants`**；顶层只存 `population`，**不存村民数组、不存入住归属**；`resources` 整对象入档。
- `load()`（`src/60-persistence-loop.js:3` 起）：
  - `resources=d.resources||resources` 整对象恢复；
  - 建筑经 `...b` 重建（`id` 重新随机，所以不能用建筑 id 做稳定外键，本轮用 `x,z` 坐标键）；
  - 人口通过 `while(villagers.length<Math.min(d.population||5,popCap()))spawnVillager();`（`60:15-17`）补齐——**注意：这里会把超过当前容量的旧人口直接截到 `popCap()`**，这是既有限制，本轮不改（见 Q5）；
  - 末尾 `p2.afterLoad.forEach(fn=>fn())`（`60:19`）。

### 1.5 玩家现在能否知道“为什么不增长 / 住哪”

- 顶部 HUD 只有 `8/8`（`35-hud.js:47`），`title` 为空；总览人口卡小字是固定的“人口 / 住房容量”（`70-pages.js:75`）。
- 总览“当前目标”里**只有当住房满、且食物与健康都达标时**才出“住房已满”卡点（`goalState()`，`70-pages.js:31-35`），明细是 `人口 5/5，口粮够、健康达标，但没有空床位…`，但没有入住结构（民居几床、议事厅几床）。
- 食物不足有红色横幅（`lowFood`）；健康不足在总览**没有独立横幅**（只有健康卡数值），增长被健康卡住时玩家只能自己推断。
- 民居检查卡（`30:167`）只显示建筑描述，不显示入住数；居民页也没有住所信息。

**小结**：容量数值与增长门是正确且被测试锁死的；可解释性、入住账目、拆房/减员对账、读档归属回填四块是空白。

---

## 2. Q2 判断：要改（换语义）/ 要完善（补解释与账目）/ 不动

**结论：要完善（最小切片），不换语义，也不是“不动”。**

- **不做“换语义”**：`popCap=5+3*民居` 与 20 秒增长计时、食物 20、健康 50 门控是 Phase 1/2 已验收的核心契约，`tests/core.mjs` 132/132 与 s23/s24 都在锁这些数值。本轮把“容量”从纯数字升级为**可对账的床位账**，但不改变公式、阈值、计时、扣粮与生成延迟，默认局面数值逐位不变。
- **不引入家庭/生育/年龄/逐人需求**：这些属于后续 Phase 3（家庭、年龄、教育等），当前没有任何需求要求“一户一屋”或家庭关系。本轮只回答两个问题——**“谁占了哪张床”“为什么现在不增长”**。
- **文案口径**：统一叫“床位 / 已入住 n/容量 m / 议事厅安置”，不叫“一户一屋”，不暗示村民必须成对、成家庭或拥有私有房屋。议事厅的 5 个名额是**初始安置计数的记账约定**，不是新建筑容量公式（公式仍是 `5`）。
- **为什么不能“不动”**：
  1. 满员时玩家看不到“民居 3/3、议事厅 5/5”的结构，也看不到食物/健康分别卡在哪（健康阻断无横幅、HUD 无解释）；
  2. 拆房只做容量守卫，守卫通过后被拆民居的居民归属成为悬空键，减员也不释放床位，长期会出现“计数与实际人口对不上”；
  3. 存档不持久化入住关系，读档后只能靠出生点重新分配，旧档完全无归属；
  4. 这些问题都属于“账目/可解释性”，用一个 `occupants` 计数 + 一个 `homeHouseKey` 就能闭环，不需要新系统。

---

## 3. Q3 共享接入、存档 / afterLoad / rnd 影响

### 3.1 数据模型与函数落点（同一拼接作用域，无新模块）

全部加在既有文件，遵循 `src/*.js` 按名拼接：

- `src/20-villagers.js`（村民域，`:80-163`）：
  - 常量 `HALL_BEDS=5`、`HOUSE_BEDS=3`；
  - `houseKey(b)=${b.x},${b.z}`（坐标稳定键，建筑 `id` 每次读档随机，不能用）；
  - `hallBuilding / completedHouses / houseBeds / houseOccupants / hallOccupants / totalBeds / totalOccupied`；
  - `assignHome(v)`：候选=议事厅（完工）+ 完工民居；**已入住最少优先，同负载距出生点近者优先，再按 x/z 稳定排序**；无空床时 `homeHouseKey=null`（不删人，留给超员旧档/异常数据）；
  - `releaseHome(v)`：减员释放，建筑缺失时只清键；
  - `reassignDisplacedHomes(vs)`：拆房后改派；
  - `migrateHousingOccupancy(savedKeys)`：读档对账（见 3.3）；
  - `let pendingHomeHouses=null`，并 `p2.afterLoad.push(()=>migrateHousingOccupancy(pendingHomeHouses))`（`:162-163`）。
- `src/35-hud.js`：
  - `growthBlockReason()`（`:4`）返回 `{code:'housing'|'food'|'health'|'ready', text}`，判定顺序与 `50-world-step.js` 的短路一致（住房→食物→健康）；
  - `refreshHUD()` 写 `#pop` 时同步设置 `title`（`:47`）：常态显示“已入住 n/m（民居…·议事厅…）”，阻断时追加原因。
- `src/30-bootstrap-input.js`：
  - `seedBuild`（`:2`）与 `10-defs-buildings.js` 的 `placeBuilding`（`:48`）对 hall/house 初始化 `occupants:0`（其余类型 `undefined`，JSON 自动省略）；
  - 检查卡（`:167`）完工民居追加“入住 n/3（已满）”；
  - 拆房（`:183` 摘键、`:192` 移除后改派）：在原容量守卫**不变**的前提下，守卫通过且建筑从 `buildings` 移除后，把原属该屋的村民改派到剩余空床。
- `src/60-persistence-loop.js`：
  - `save()`（`:2`）：建筑白名单加 `occupants`，顶层加 `homeHouses:villagers.map(v=>v.homeHouseKey||null)`；
  - `load()`（`:3`）：解析到存档后写 `pendingHomeHouses=Array.isArray(d.homeHouses)?d.homeHouses:null`；迁移由 `p2.afterLoad` 在人口补齐、`farmPosts`/`readyTimes` 恢复之后执行。
- `src/70-pages.js`：
  - 总览人口卡小字（`:75`）追加“已入住 n/容量 m”，推断档追加“· 旧档推断归属”；**仍是原来的 6 张 `.statCard`，未新增卡片**；
  - 生产建设列表的民居行追加入住数（`:75` 同一长模板内）；
  - `goalState()` 住房卡点明细（`:33`）追加“已入住 n/m（民居 x/y，议事厅 a/5）”，保留原 `人口 pop/cap` 前缀（s24.4 依赖）；
  - 新增 `lowHealth` 横幅（`:73`，仅当 `growthBlockReason().code==='health'`，即有床、粮够、健康不足时），插入总览模板（`:75`）；食物横幅沿用既有 `lowFood`。

### 3.2 拆房 / 减员对账

- 减员：`removeLastVillager()`（`20:77`）在释放岗位前先 `releaseHome(v)`，计数与键同步归零。健康饿死、s24.5 的 `p2PopulationDeclineStep` 都走这一个函数，因此自动释放。
- 拆房：原硬守卫 `popCap()-3 < villagers.length`（`30:168`）**原样保留**。守卫通过意味着拆后总容量仍 ≥ 人口；先把被拆屋村民的键清空（`:183`），在建筑真正移除、剩余床位成为候选后调用 `reassignDisplacedHomes`（`:192`）。若守卫拦截则提前 `return`，不产生任何改动。
- 守恒不变量（独立脚本验证）：`sum(各建筑 occupants) === 有有效 homeHouseKey 的村民数`，且每栋不超床位数；无悬空键。

### 3.3 存档字段与旧档回填

- 新档：`homeHouses` 与 `villagers` **按下标对齐**（`save` 时的村民顺序；`load` 先补齐人口，顺序与生成顺序一致）。读档时按数组恢复，无法解析（建筑已不存在/坐标变化）或超出床位的键置空，然后统一重算 `occupants`，避免重复计数。
- 旧档（无 `homeHouses`）或长度与人口不符（损坏/部分写入）：走**推断**——议事厅先填 5，其余完工民居按 `buildings` 存档顺序每栋 ≤3，按村民顺序分配；并置 `resources.homeHousesInferred=true`（`resources` 本就整对象持久化），总览人口卡显示“旧档推断归属”。推断只重建床位账，**不增删人口、不改 `popCap`**。
- 迁移幂等：新档再次读档时 `homeHouses` 存在，恢复路径会 `delete resources.homeHousesInferred`，不会反复标“推断”。
- 执行时机：`p2.afterLoad` 钩子在 `15-p2-wellbeing.js`（`:105`）之后注册，健康/营养回填先完成，床位迁移不读取或修改健康、食物、人口。

### 3.4 rnd 与 golden 影响

- `assignHome` 的排序只用到 `occupants/x/z/v.x/v.z`，**不消费 `rnd()`**；`spawnVillager` 的随机出生点序列、`makeVillager` 的相位/等待随机量均未改动，因此逐帧随机流不变。
- golden（`tests/core.mjs` 快照 12 键）：`buildings` 只快照 `type:progress`，`villagerStates` 是固定的岗位/状态等字段，**不包含 `occupants`/`homeHouseKey`**；`resources` 也不按全量比对（T10.2 只比 food/year/season/pop/tools/firewood 等标量）。`node tests/core.mjs` 132/132 通过，证明 12 键与既有断言无回归。
- 行尾：`10-defs-buildings.js`、`35-hud.js`、`60-persistence-loop.js` 的 HEAD 是混合 CRLF（32/5/5 处），编辑过程中曾被工具统一成 LF 造成整文件 diff；已用 LCS 逐行继承 HEAD 行尾恢复，最终 `git diff --numstat` 只含真实改动（见 Q4）。

---

## 4. Q4 原型与验证

### 4.1 可运行原型

- 构建：`node build.mjs` → `frosthold-threejs.html`（不入库），最终 **210200 字节**（基线 203431；增量主要为新增床位逻辑与中文文案；构建会把源码归一化为模板行尾）。
- 单测：`node tests/core.mjs` → **132/132 passed**（约 68s，53 个 fresh sims）。
- 新增独立守恒脚本 `tests/verify_housing_r3.mjs`（**不改动 `core.mjs`，保持 132 计数**；`node tests/verify_housing_r3.mjs` → **28/28 passed**），覆盖：
  1. 初始议事厅 5/5、键可解析；
  2. 民居完工后最少负载分配，每栋 ≤3；
  3. `removeLastVillager` 释放床位；
  4. 拆房容量不足时硬守卫拦截、容量足够时改派（含“仅 1 个空余床仍拦截”与“加第二栋后改派”两个分支）；
  5. 存档往返 `homeHouses`/`occupants` 不漂移、二次读档稳定；
  6. 旧档无字段、长度不符、无民居三种回填/推断；
  7. `growthBlockReason` 三态 + ready 的判定优先级。
- 浏览器子集：`py -3 tests/audit.py frosthold-threejs.html s23 s24`
  - **s24：12/12 全绿**。S24.1 仍恰为 6 张 `.statCard`、4 个目标芯片与最近事件前缀不变；S24.4 住房卡点明细包含 `人口 5/5`、`已入住 5/5（民居 0/0，议事厅 5/5）`，且 `data-mode="house"`、CTA“建民居（25 木）”不变；S24.5 减员事件链与 `pop-1` 仍通过（`removeLastVillager` 释放床位未影响事件）；S24.6 存档事件序列通过。
  - **s23：4/5**，唯一失败 **S23.3**：`reloaded.health` 实测 57.8（断言期望 56.2，容差 0.2）。
    - 已在**干净基线 `first-year-slice`（同样 `71aa271`，未含本轮改动）复现同一失败**（57.8000…）。
    - 根因是测试自身的时间漂移：S23.3 直接把 `health` 设为 56.2，但未同步 `nutritionRate`（仍是上一阶段约 0.75 的平滑值，对应目标健康约 85）；读档后页面在 `gameSpeed=0` 生效前的真实启动窗口内以约 4/s 向目标漂移。本轮改动不触碰营养、健康、步进、人口与 `nutritionRate`，故判定为**既有 flaky/时序断言**，按“不修旧基线漂移”的约束不在本切片改测试或健康机制。
- 真机视觉（Playwright/Chromium 1280×800，`tests/harness.py` 同一套启动）：
  - 总览截图：6 张卡布局正常，人口卡“人口 / 住房容量 · 已入住 8/8”自动换行无溢出；住房卡点明细完整；
  - 民居检查卡 DOM 为“人口上限 +3，并吸引新居民入住 · 入住 3/3（已满）”；生产建设列表民居行同文案；
  - `#pop` 的 `title` 实测：`已入住 8/8（民居 3/3 · 议事厅 5/5）；住房已满：8/8，完工新民居后才能继续增长。`；
  - 页面零 JS 错误（`ERRS: []`）。截图仅存于代理临时目录，未入库。

### 4.2 改动文件与净行数（`git diff --numstat`，不含新增测试/文档）

| 文件 | 增/删 | 内容 |
|---|---|---|
| `src/20-villagers.js` | 89/3 | 床位常量/分配/释放/改派/迁移/afterLoad；spawn、remove 接线 |
| `src/35-hud.js` | 9/1 | `growthBlockReason`；HUD `title` |
| `src/30-bootstrap-input.js` | 4/2 | 初始 `occupants`、检查卡文案、拆房摘键+改派 |
| `src/60-persistence-loop.js` | 2/2 | 存档 `homeHouses`/`occupants`；读档暂存旧键 |
| `src/70-pages.js` | 3/2 | 人口卡/民居行/住房明细/健康横幅 |
| `src/10-defs-buildings.js` | 1/1 | `placeBuilding` 初始 `occupants` |
| 合计 | **108/11（净 +97）** | |

新增（未在上面 numstat）：`tests/verify_housing_r3.mjs`（259 行）、`_analysis/mech-r3-house-occupancy.md`（本文件）。
`golden.json`、`REPORT.md`、`frosthold-threejs.html`（构建产物）均未改/未入库。

---

## 5. Q5 风险与验收

### 5.1 已处理 / 已验证

- 公式、阈值、计时、随机流、golden 12 键、6 张 statCard、目标芯片与事件前缀均不变（core 132/132、s24 12/12、守恒脚本 28/28）。
- 拆房容量守卫原样保留；守卫通过后的改派有专门用例（含“剩余床位不足仍拦截”）。
- 减员（含健康饿死）释放床位；旧档/损坏档/无民居档三种迁移路径不抛异常，推断有显式标记且只做一次。
- 读档不增删人口；新档下标对齐，重复读档不漂移。

### 5.2 遗留风险 / 待办（不阻塞本原型合并，建议后续独立卡片）

1. **S23.3 既有健康时序失败（非本轮引入）**：根因是存档时 `nutritionRate` 与手改的 `health` 不一致、读档后真实时间漂移。建议单独修测试（设 `health` 同时把 `nutritionRate`/目标对齐，或在 reload 后立即 `gameSpeed=0` 并冻结一帧），或评估健康漂移是否应在存档瞬间冻结。本切片按用户约束不扩范围。
2. **超员旧人口在读档时被 `min(population,popCap)` 截断**：这是 `load()` 的既有行为（`60:15`）。本轮迁移只对实际生成的村民建账；若未来要“保留超员人口并允许其无床”，需要单独改读档人口策略（可能触碰 core 断言与 golden），不在 P1-1 最小切片内。
3. **议事厅 5 床是记账约定**：它不是独立民居，也没有“议事厅容量随建筑升级”的机制；文案已用“议事厅安置 5/5”区分。若后续做家庭/年龄/房屋升级，需要重新定义容量来源。
4. **坐标键的稳定性前提**：`homeHouseKey` 用 `x,z`。当前没有移动/旋转已建成建筑的功能（旋转只作用于放置预览），所以稳定；若将来支持搬迁/改坐标，需要做键迁移（按建筑 id 映射或在搬迁时同步改村民键）。
5. **归属不驱动行为**：`homeHouseKey` 只用于计数与展示，村民仍以 `homeX/homeZ` 为出生/闲逛点，不会真的“走回自己的屋”。这是有意的最小切片；“回家/夜间入住动画”属于体验增强，应另开任务并先做独立实验（涉及播放/行为契约）。
6. **居民页未展示逐人住所**：本轮只在总览卡、民居行、检查卡、HUD title 展示；若要在“居民”页列出每人住所，可后续加一列（注意 `s23` 对居民页 DOM 有间接断言，需同步回归）。
7. **真机视觉待验项**：已在 1280×800 桌面视口截图核对总览与检查卡；**窄屏/移动端（`69-mobile-tools` 抽屉）与高 DPI 下的换行、HUD title 原生气泡未逐帧验证**。另发现检查卡与左侧总览面板同时打开时会被面板遮挡（`inspect` 不自动关页），属**既有布局问题**，非本轮回归，建议后续单独处理（可在 `data-inspect` 时收起总览页）。
8. **未 push / 未合并**：仅在独立 worktree 提交；集成时按项目约定由整合者统一 `node build.mjs` + core/audit，并确认 `golden.json` 与 `REPORT.md` 不被本切片改动。

### 5.3 验收对照

- [x] 自己的 worktree/分支，只 `git add` 显式路径，未 push/未合并；
- [x] 可运行原型已 build 且 `node tests/core.mjs` 132/132；
- [x] 浏览器子集 s24 全绿、s23 仅既有 S23.3 失败并已在基线复现；
- [x] 存档字段、旧档回填、拆房/减员对账、增长三态均有实现与验证；
- [x] 不新增 `.statCard`、不改默认数值与 golden；
- [x] 本五节文档。
