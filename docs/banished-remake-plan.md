# Frosthold × 放逐之城（Banished）复刻规划书

> 目标：把单文件 Three.js 原型 Frosthold（霜林领地）按 Shining Rock 的《放逐之城 Banished》核心循环逐步复刻成"能活过冬天、能养大人口、能规划生产链"的聚落生存经营游戏，同时保留本项目已验证的工程底座：`src/` 分片 + `build.mjs` 拼单文件、Node `core.mjs` 核心回归、Playwright `audit.py` 真浏览器审计、`profile.py` 性能画像、`golden.json` 数值锁。
>
> 版本：v1.3（2026-12-29）。本文件是路线图与任务卡，不直接改数值；每切片落地时由主代理统一合并、重建、跑全量测试并更新 `REPORT.md`。v1.1 细化 Phase 2 的 2.1 / 2.2 / 2.4 任务卡与并行接入约定，2.3 保留高层目标。v1.2 标记 2.1 / 2.2 / 2.4 已落地（P2-0 `6617606`，三卡见第五节执行结果）。v1.3 补 2.3 健康与幸福度实现契约（`src/15-p2-wellbeing.js`，T9.4 / s23），Phase 2 的 2.1–2.4 全部落地。

---

## 一、放逐之城（Banished）到底在玩什么

Banished 的难度不来自"造兵打架"，而来自**四条同时收紧的约束**：人（劳动力/家庭/年龄）、胃（四季食物）、暖（冬季木柴）、物（工具与衣物需要原料转化）。玩家做的是**空间规划 + 劳动力分配 + 季节储备**。

### 1.1 核心系统拆解（对照原始设计）

| 系统 | Banished 的做法 | 对复刻的关键启示 |
|---|---|---|
| **季节与冬季** | 四季轮转；春→夏→初秋可种田，冬季作物停长、气温骤降；早霜会让庄稼/果树受冻减产 | 季节不能只影响"产量系数"，要影响**劳动内容**（冬天农民变劳工）与**生存消耗**（取暖） |
| **食物** | 来源：采集小屋（蔬菜，靠森林）、渔码头（鱼，靠水域）、狩猎小屋（肉+皮革，靠鹿群）、农田（谷物/蔬菜）、果园、牧场（牛/羊/鸡→肉/奶/蛋/羊毛）；共 4 大类：蔬菜/水果/蛋白/谷物；居民吃**多样性**决定健康 | 食物应分**来源/品类**：同一种食物只填肚子，多品类提升健康；采集/渔/猎不依赖耕地，是过冬保险 |
| **木柴与取暖** | 伐木场产原木；劈柴场（Wood Cutter）把原木劈成木柴；木屋一年约 30 木柴、石屋约 15；没柴会冻死/停工；林场（Forester）种树实现原木可持续 | **木柴独立于木材**，是原木的转化品；住房等级决定取暖效率；冬季按户/按人消耗；没有木柴 = 冬季减员 |
| **工具** | 铁匠铺用铁（或钢）打工具；矿场出铁矿石、石匠/铁匠转化；工具会损耗，工人要回家取工具；没工具生产效率大幅下降 | 工具是**消耗型生产力道具**，引入"原料→加工→消耗"的第三条链 |
| **衣物** | 裁缝用皮革（狩猎/牧场）或羊毛（牧场）做冬衣；没衣的人在雪里走会冻伤/冻死 | 衣物提升抗寒阈值：让"木柴缺口"有缓冲层 |
| **教育** | 学校（School）让儿童变"受过教育"；受教育工人产量更高（约 +20~25%） | 引入**年龄阶段**（幼童→学生→成年→老年）与教育标记，是长期投资曲线 |
| **健康与幸福** | 健康由食物多样性、市场覆盖、医院/草药师决定；幸福由食物/柴/衣/工具供给与家庭事件决定；不幸福的人会摸鱼 | 用两个标量状态驱动"效率倍率"和"生病/偷懒"事件；UI 必须可见可解释 |
| **家庭与住房** | 住房=家庭单位，成年男女成家生子；宿舍（Boarding House）过渡；人口增长受住房与食物限制 | 人口增长从"凭空刷人"升级为"住房+家庭+时间"驱动 |
| **职业与劳动力** | 所有建筑给岗位，居民从"劳工（Laborer）池"补位；农夫在冬天回池做劳工/建设；玩家调岗位人数；建筑位置影响通勤时间 | 已有"岗位 + 全局建设队伍"雏形，需要补"劳工回池""通勤距离效率" |
| **仓储与市场** | 料堆/谷仓/市集各有覆盖半径；居民从家附近的仓库取食/柴；市集让小贩分发多种食物。**距离=效率**是 Banished 最大隐性成本 | 道路/仓库/市场位置是"规划"的主要内容；先做仓库与市集半径，再做多品类 |
| **贸易站** | 商队定期来；用多余物资产换种子/牲畜/工具/石铁；可下达自动交易指令 | 中后期内容，用"事件 + 固定汇率表"即可低成本复刻 |
| **流民（Nomads）** | 声望/幸福足够时会有流民来投；接收要管饭 | 中后期内容，可与现有人口事件合并 |
| **灾害** | 火灾（木屋连片烧）、龙卷风、疾病（人口密集+卫生差）、庄稼冻害/枯萎 | 先做"早霜冻害"（已有季节系数可直接改造），再做疾病/火灾事件 |
| **地图与交通** | 山谷/山地地图，道路、桥、隧道、矿区；地形坡度限制建造；森林/矿藏有限 | 现有 22×22 网格 + 道路加速 35% 已够；扩张"地形+桥"可延后 |
| **界面** | 底栏分类建造 + 建筑面板/职业面板/资源上限面板/库存统计 | 现有 4 页（总览/建造/土地/居民）可承接，需新增"资源上限/优先级"与顶部资源栏扩容 |

### 1.2 参考来源

- MMOBase《Banished Guide》起始四家庭、采集/渔/猎、木屋 16 木 8 石、石屋冬季省一半柴、劈柴场与冬季衣物：<https://www.mmobase.de/spiele/banished/>
- Steam 社区《Banished 101》狩猎屋产肉+皮、宿舍、市集覆盖、通勤距离决定效率：<http://www.shturl.cc/1c23ada40beaa93c1130617c6f10aa8b>
- 游民星空《放逐之城 长期发展心得》开局先料堆/渔猎/宿舍、**必须早造劈柴场**否则第一年冬天冻死：<https://www.gamersky.com/handbook/201402/338176.shtml>
- 游侠网《放逐之城 规划》狩猎/牧场/鸡场产出、木材石料铁是关键原料：<https://3g.ali213.net/gl/html/40218_2.html>
- Steam 社区《Important Tips for Banished》4 类食物决定健康、市集与医院、幸福度影响摸鱼：<http://www.shturl.cc/32d898356babcbaa9f1194fcbfab9a68>
- Steam 社区《Starting your Settlement Guide》每人每年约 100 食物、距离与仓储决定效率：<http://www.shturl.cc/7b14462cbf17affbd6b42c39d4bb9a52>

---

## 二、Frosthold 现状盘点（作为复刻起点）

### 2.1 已经有的（可直接复用）

| 能力 | 位置 | 现状 |
|---|---|---|
| 单文件构建 | `src/*` + `build.mjs` | 11 个 JS 片段同一作用域拼接，约 90 KB，双击可玩 |
| 模拟/表现分离 | `50-world-step.js` / `60-persistence-loop.js` | `stepWorld(dt)` 不碰 DOM/THREE，HUD 10 Hz、阴影 4 Hz；Node vm 可直接跑真实模块 |
| 村民状态机 | `45-villager-ai.js` | 岗位分配、寻路（A* + 道路 35% 加速）、清障、运料、开凿、往返搬运 `return` |
| 建筑体系 | `10-defs-buildings.js` | defs（label/cost/w/d/desc/jobs）+ 施工清障 + 托木/交付账本 + 拆除退款 + 对齐网格 |
| 生产 | 同上 | 农田（夏 7.8/冬 1.8 季节系数）、伐木场（限附近树）、哨塔自动射击、采石（12 s→5 石） |
| 人口 | `50-world-step.js` | 人口上限 5+3×完工民居；食物≥20 时每 20 s 扣 10 食物刷 1 人 |
| 威胁 | `50-world-step.js` | 狼群每 190 s 从西侧逼近、哨塔/到达议事厅抢 12 食物 |
| 资源 | `10-defs-buildings.js` | `food / wood / stone` 三种 + `deliveries` 累计；上限 `foodCap/popCap` |
| 存档 | `60-persistence-loop.js` | localStorage 每 5 s 存、离线收益（30 min 封顶、0.225 系数） |
| UI | `template.html` + `70-pages.js` | 顶栏 4 项资源 + 总览/建造/土地/居民四页 + 底栏建造条 + 狼群警示条 + 低粮变红 |
| 性能 | 实例化 + 共享几何/材质 | 村民 17 个 InstancedMesh（draw calls 恒定 82）、地形/树/石/堆场实例化 |
| 验证 | `tests/` | core 25 项（约 10 s）、audit 80 项（S1–S15）、align 23、profile、shots |

### 2.2 与 Banished 的差距（按对"生存经营"的重要性排序）

| 优先 | 缺口 | 说明 |
|---|---|---|
| P0 | **木柴与冬季取暖** | 目前冬天只多耗粮，没有"冻死/缺柴停工"压力，季节形同虚设 |
| P0 | **食物多样性** | 只有单一 `food` 数字，没有"来源/品类"，健康无从谈起 |
| P0 | **工具消耗** | 生产岗位没有工具需求，没有"原料→加工品"链 |
| P1 | **年龄段与家庭** | 人口靠 20 s 定时器凭空刷出，没有小孩/学生/成人/老人、没有教育 |
| P1 | **健康 / 幸福度** | 没有任何幸福/效率反馈，玩家看不到自己养得好不好 |
| P1 | **仓储与市集半径** | 所有物资自动瞬移进统一堆场，距离只影响走路，不影响取用 |
| P2 | **衣物 / 裁缝 / 皮革羊毛** | 抗寒缓冲层，依赖狩猎/牧场先存在 |
| P2 | **多种食物建筑** | 采集小屋、渔码头、狩猎小屋（不靠农田的稳定食物） |
| P2 | **贸易站 / 流民** | 中后期资源循环 |
| P3 | **灾害（冻害/疾病/火灾）** | 已有冬季粮食惩罚可改造成早霜减产，其余延后 |
| P3 | **地形/桥梁/果树牧场** | 工作量最大的内容，单文件原型阶段不做 |

### 2.3 工程约束（所有切片必须遵守）

1. **单一事实源**：源码只在 `src/`，`frosthold-threejs.html` 由 `node build.mjs` 生成且不入库。
2. **`stepWorld(dt)` 保持无 DOM / 无 THREE 依赖**，Node 里跑出来的数值与浏览器一致；任何新系统必须能被 `tests/core.mjs` 的 `__sim` 直接驱动。
3. **固定种子可复现**：`rnd()` 调用次数和顺序不能无故改变，否则 `golden.json` 变红；只有"有意改数值/平衡"的分支才可 `--update-golden`，且必须在提交信息里写明。
4. **每个切片必须带验证**：至少 `node build.mjs` + `node tests\core.mjs`；碰表现层/UI 再跑对应 `tests/audit.py <html> sNN` 子集。
5. **子代理并行纪律**（见 README「low 模式子代理约定」）：一个文件只归一个子代理；子代理不碰 `REPORT.md`、`tests/golden.json`、`frosthold-threejs.html`；整合者合并后统一构建 + 全量验证 + 更新文档。
6. **单文件体积警戒线**：超过 150 KB 前要评估把 `docs`/测试/存档逻辑剥离；超过 200 KB 必须做构建期压缩或拆包。

---

## 三、分期路线图与验收标准

> 每一期都要是"能玩出差别"的垂直切片，而不是只加数据字段。

### Phase 1 — 「过冬」（MVP，做完就能体验 Banished 的第一场危机）

**目标**：冬天会真的冷——居民需要木柴取暖，木柴来自"劈柴场"把原木劈开；柴不够会减员/停产。

| 切片 | 内容 | 验收 |
|---|---|---|
| **1.1 木柴资源与劈柴场** | ① `resources` 增加 `firewood`；② `buildingDefs` 增加 `woodcutter`（劈柴场，2×2，1 岗位，消耗 15 木建造成本）；③ 村民状态机支持 `woodcutter`：工人到岗工作 6 s，扣 2 木材 → 产 4 木柴，走回堆场入账（复用 `return` 流程）；④ 顶部 HUD + 总览页显示木柴；⑤ 冬季每人每秒消耗 `firewood`（例：0.012/s），木柴为 0 时居民状态/提示告警（先做告警 + 食物消耗加倍惩罚，冻死减员放 1.2）。 | `core.mjs` 新增 T8.1：免费放置劈柴场、分配工人、`fast(60)` 后 `firewood > 0` 且 `wood` 有对应扣减；T8.2：冬季无柴时页面 HUD 低柴标记 `<body data-firewood-low>`；全量 core 26+ / audit 新增对应场景。 |
| **1.2 冬季取暖与告警** | 冬季（`seasonIndex===3`）木柴不足时：HUD 顶栏"木柴"变红 + 总览页红条「木柴告急…」；狼袭/耗粮逻辑不变。 | `audit.py` 新场景 s16：切到冬季并置 `firewood=0`，断言 HUD 低柴标记与总览页警示条出现、补柴后消失。 |
| **1.3 采集小屋（不靠农田的食物源）** | 新建筑 `gather`（采集小屋，2×2，1 岗位，成本 10 木）：只能在有森林相邻（半径 4 格内有 ≥3 棵树）时建造；工人 6 s 产 3 食物，不受季节系数（或冬 0.6）；本质给玩家"不靠农田"的过冬口粮。 | `core.mjs` T8.3：采集小屋在森林旁可放置、荒地里 `canPlace` 返回 false；`fast` 后食物有产出。 |
| **1.4 劈柴场/采集小屋的模型与建造条** | `template.html` 底栏加两个按钮（或建造页入口）；`makeBuilding` 给两种建筑各自体块（劈柴场：木堆 + 斧劈墩；采集小屋：茅草棚）。 | `audit.py` s3 或 s9 扩展：按钮存在、点击进入放置模式、建造成功后 `buildings` 数量增加；截图人工看图。 |

### Phase 2 — 「四条命脉」（工具 / 食物多样 / 健康 / 幸福）

| 切片 | 内容 | 验收 |
|---|---|---|
| **2.1 铁矿石与工具** ✅ 已落地（`src/12-p2-tools.js`） | 矿场在岩石露头旁采 `ore`；铁匠铺把 `2 ore + 1 wood` 打成 `1 tools`；生产岗有工具 ×1.0、无工具 ×0.65，每 40 个生产周期耗 1 工具。详见下方任务卡。 | core `T9.1`（矿→工具链）、`T9.2`（倍率与损耗）；audit `s20`（`tests/scenarios/s20_tools.py`） |
| **2.2 食物分品类** ✅ 已落地（`src/13-p2-food-types.js`） | `resources.food` 仍是总量，新增 `foodTypes={grain,vegetable,protein,fruit}`；所有食品写入走统一入口，消耗优先吃存量最多的品类；农田产谷物、采集小屋春/夏/冬产蔬菜、秋季产水果。详见下方任务卡。 | core `T9.3`（契约与产出路由）、`T9.6`（优先消耗与总量守恒）；audit `s21`（`tests/scenarios/s21_foodtypes.py`） |
| **2.3 健康与幸福度** ✅ 已落地（`src/15-p2-wellbeing.js`） | `resources.health` / `resources.happiness` 两个 0–100 标量，初始 85，每 tick 以 4 点/秒向目标线性靠拢：健康目标 `40 + 15 × 食物品类数`（`foodTypes` 中存量 ≥1 的类别数，0–4）；幸福目标 `70 + 温暖(非冬季或冬季木柴>0 ? +10 : −25) + 工具(>0 ? +5 : −15) − 破门记忆(120 s 内 −20)`（`resources.lastBreachAt` 在狼群破门时记 `gameTime`）。总览页 `statGrid` 新增两张卡「健康 · 食物品类 X/4」「幸福 · 正常/摸鱼中（工作间隔 6/9 秒）」；幸福 <30 时生产工作间隔 6→9 秒（摸鱼）。旧存档缺字段由 `p2.afterLoad` 回填 85/85/−1e9。 | core `T9.4`（目标与漂移、6→9 秒摸鱼）；audit `s23`（`tests/scenarios/s23_wellbeing.py`：两张卡、低幸福标签、存档保留与旧档回填） |
| **2.4 狩猎小屋** ✅ 已落地（`src/14-p2-hunter.js`） | 新建筑 `hunter`（2×2，1 岗位，成本 15 木）：需靠近森林，每 6 s 产 `2.5 protein + 1 leather`（受 2.1 工具倍率影响）；森林砍光后停产。详见下方任务卡。 | core `T9.5`（产 protein 与 leather）；audit `s22`（`tests/scenarios/s22_hunter.py`） |

#### Phase 2 并行写域与前置接入（P2-0，主代理自留，不派子代理）

三张卡都需要接 `10/30/45/50/60/70` 这几个共享文件；直接让三个子代理同时改必然冲突。**先由主代理合入一次不改变行为的接入层 P2-0**，再并行派三张卡：

- **P2-0 写域（已合入 `6617606`）**：新增 `src/11-p2-hooks.js`，并一次性接线 `src/10-defs-buildings.js`、`src/30-bootstrap-input.js`、`src/45-villager-ai.js`、`src/50-world-step.js`、`src/60-persistence-loop.js`、`src/70-pages.js`。空钩子时行为与现版一致：`node tests\core.mjs` 28/28、`audit` S1–S19 全绿、`golden.json` 不变；非空钩子的自测见 `_split\p2-selftest.py`（15/15）。**钩子签名以 `src/11-p2-hooks.js` 文件头注释为准**（那里有每一项的完整说明）。
- **钩子表**（均挂在全局 `p2` 上，文件按名拼接、同一作用域；`src/1N-p2-*.js` 在 11 之后、20~70 的顶层代码之前执行）：
  - `p2.placeRules[type](x,z,rot,cells)`：`canPlace` 基检后追加，返回 false 即不能放；
  - `p2.jobs[type]={canAssign(b,v),work(v,b)}`：并入 `nearestJob`（`p2.isJobType`）与 `working`（`v.wait>=6` 时调用 `work`；`work` 返回 true 表示完成一个周期，共享层随后自动调用 `p2.afterCycle(v,b)`）；`p2.deliver[carry](v)` 在 `return` 分支优先于内置携带物处理，配 `p2.finishReturn(v)` 统一清携带并回 `idle`（幂等）；
  - `p2.yieldMult(v,b)`（默认函数返回 1）与 `p2.afterCycle(v,b)`（默认空函数）：内置 4 种生产建筑在产量/周期完成处直接调用；
  - `p2.food={add(kind,amt),consume(amt),clamp(),kindFor(v)}`：默认只加减 `resources.food` 总量（`add` 返回实际入库量、`consume` 返回实际扣除量、`clamp` 返回损耗量）；全部食物来源与消耗点（`45` 返程、`50` 耗粮/新居民/狼袭、`30` 扩张/拆除钳制、`10` 食物成本、`60` 离线结算与读档）已统一走它；2.2 整体替换 `p2.food` 即可；
  - `p2.addBuildButton(type,label)` 在 `#buildbar` 的「↻ 旋转」前插按钮（30 随后统一绑定点击）；`p2.pages.newBuild`（`[[type,名称,成本文案,说明],…]`，可改可 push）、`p2.pages.productionTypes`（追加生产白名单，配 `p2.isProductive(type)`）、`p2.pages.productionDesc[type]`（生产行说明）、`p2.pages.overviewLines`（函数数组，返回一行文本，总览页追加在「中央堆场」行之后，**不改该行文案**，保 `s18`）；`p2.meshes[type](g,{box,roofMesh,wood,roof,mats})`：`makeBuilding` 的新体块分支；`p2.afterLoad`（**函数数组，push 注册**）：`load()` 读完存档（含离线结算）后依次调用，做旧存档字段回填；新开局初始值在自己的文件顶部直接写 `resources.*`/`deliveries.*`。
- **三卡私有写域互不相交**：每卡只新增自己的 `src/1N-p2-*.js` 与 `tests/scenarios/sN*_*.py`，只向 `p2` 注册；唯一共同触碰的是 `tests/core.mjs`，三卡都只在 `T8.3` 后、summary 前**追加**自己的 `T9.x` 块，不改旧断言（合并冲突按合入顺序 2.1→2.2→2.4 机械拼接：T9.1/T9.2 → T9.3/T9.6 → T9.5）。
- **audit 场景文件约定**：`tests/scenarios/s<N>_<name>.py`，文件名数字即场景号（`s20_tools.py` → `s20`，`s19` 已被 `s19_lowfire.py` 占用），导出 `def scenario(pw, url):`，用 `from audit import check, open_game, launch` 复用审计助手；`python tests\audit.py <html> s20` 可直接单跑。`window.__frost` 由 `tests/harness.py` 注入（含 `resources/deliveries/buildings/villagers/grid/treePositions/removedForest/foodCap/placeBuilding/canPlace/footprintCells/renderPage/fast/save/load` 等；需要新桥接字段时不要改 harness.py，用现有字段与 DOM 断言）。

#### 2.1 任务卡：铁矿石与铁匠铺（工具）

```text
【切片 2.1 · 铁矿石与工具】强度：medium
前置：主代理已合入 P2-0（src/11-p2-hooks.js）。若当前分支没有 p2 钩子，停下汇报，不自己改共享文件。
写入范围（仅这三处）：
  - src/12-p2-tools.js（新增，顶层向 p2 注册）
  - tests/scenarios/s20_tools.py（新增，导出 scenario(pw, url)）
  - tests/core.mjs（只在 T8.3 之后、summary 之前追加 T9.1/T9.2 两块，不改旧断言）
先读：docs/phase1-contracts.md、src/10-defs-buildings.js、src/45-villager-ai.js、src/70-pages.js、src/60-persistence-loop.js、tests/core.mjs 的 T8.1–T8.3、tests/audit.py 的 s18。

目标与玩法意义：
  给聚落补上“矿石 → 工具 → 生产岗位消耗”的第三条链，让玩家为了维持效率去占岩石露头、造矿场和铁匠铺；
  工具不是一次性解锁，而是会缓慢损耗的库存，为 2.3 的“工具覆盖”提供可读指标。

数据契约（新增字段风格对齐 resources / deliveries / buildingDefs）：
  - resources.ore：初始 0，下限 0，无上限；旧存档缺省回填 0。
  - resources.tools：初始 20，范围 0..30（P2_TOOLS_CAP=30）；旧存档缺省回填 20。
  - resources.toolWear：内部计数，初始 0，取值 0..39；旧存档缺省回填 0（随 resources 自动存档）。
  - deliveries.ore / deliveries.tools：初始 0，只增不减；旧存档缺省回填 0。
  - buildingDefs.mine：{label:'矿场',cost:{wood:20,stone:10},w:2,d:2,desc:'靠近岩石露头开采铁矿石',jobs:1}；
    p2.placeRules：以放置点为圆心、欧氏距离 <=2.0 内至少 1 个 type==='rock' 地块，否则 canPlace=false；
    6 s 周期、无投入 → 携带 1×工具倍率的 ore 返程；岗位与开工时都要求半径 2.0 内仍有 rock 地块，否则退岗回 idle 并提示“矿场附近的岩石露头已采尽，请保留岩石或另建矿场。”；矿场不消耗岩石地块。
  - buildingDefs.blacksmith：{label:'铁匠铺',cost:{wood:25,stone:10},w:2,d:2,desc:'把铁矿石与木材锻造成工具',jobs:1}；
    无放置限制；6 s 周期，开工条件 resources.ore>=2 && resources.wood>=1 && resources.tools<30，满足则扣 2 ore + 1 wood、携带 1 tool 返程（不受无工具 ×0.65 影响）；条件不足留在原地下一 tick 重试；无路可回时退回 2 ore + 1 wood。
  - 返程：v.carry='ore'/'tool'，经 p2.deliver 入账并累计 deliveries，tools 不超过 30，然后 p2.finishReturn(v)。
  - 工具倍率：p2.yieldMult(v,b) = resources.tools>0 ? 1 : 0.65；作用于 farm/lumber/woodcutter/gather/mine 的产出量（farm=6×SEASON_YIELD×mult、lumber=4×mult、woodcutter 仍扣 2 木但产 4×mult 木柴、gather=3×mult、mine=1×mult），输入不变；blacksmith 自身不吃 0.65。
  - 工具损耗（p2.afterCycle）：任何生产岗位每完成 1 个周期，若 resources.tools>0 则 toolWear++；到 40 时 tools-- 且 toolWear 归零（每 40 周期恰好 1 工具）；tools===0 时不再累加、不出现负库存。
  - UI（经 p2.pages/p2.meshes，不改 template.html）：建造条加“⛏ 矿场 · 20木10石”“🔨 铁匠铺 · 25木10石”；建造页新建行/生产管理/人员页白名单纳入 mine、blacksmith；总览页在“中央堆场”之后追加独立一行“矿冶与工具 · 铁矿石 X / 工具 Y/30”；makeBuilding 增加矿场（矿石堆+井架/棚）与铁匠铺（石炉+烟囱+铁砧）基础体块。

验收断言与回归编号：
  - core T9.1（矿→工具链）：无岩石处 canPlace('mine')===false、岩旁===true；免费建矿场并 fast 至完工，deliveries.ore>0 且 resources.ore 同步增加；清光矿场 2.0 格内 rock 并再 fast，无居民继续挂 mine 岗位；免费建铁匠铺，置 ore=10、wood=100、tools=20，关停其他木/食生产，从首次工具交付到第 2 次交付量得 Δore=-4、Δwood=-2、Δtools=+2；tools=30 时再跑 20 s 不再产工具。
  - core T9.2（倍率与损耗）：tools=0 时采集小屋一次返程 carryAmount≈1.95（3×0.65），tools=1 时≈3；tools=1、toolWear=0 时跑满 40 个生产周期后 tools===0 且 toolWear===0，再跑 40 个周期 tools 仍为 0；tools=20 时跑 40 个周期后 tools===19。
  - audit S20（tests/scenarios/s20_tools.py）：S20.1 建造条两个按钮与建造页两行存在且点击进入对应 mode；S20.2 矿场荒地拒建/岩旁可建、完工后 ore 与 deliveries.ore 增长；S20.3 铁匠铺 2 ore + 1 wood → 1 tool，tools=30 时停造；S20.4 总览页出现“矿冶与工具”行且“中央堆场”整行仍与 s18 期望一致；S20.5 存档重载后 ore/tools/toolWear 保留；S20.6 无 page error。
  - golden：不改 tests/golden.json。工具初始 20、40 周期才耗 1，3 年金脚本内不应跌破 0，旧数值路径应保持；若 T6.2 变红，贴 diff 汇报，不运行 --update-golden。

验证命令：
  node build.mjs
  node tests\core.mjs
  python tests\audit.py frosthold-threejs.html s20
  python tests\audit.py frosthold-threejs.html s1 s3 s4 s9 s10 s18 s19
提交：只 git add 上述三处，commit 说明写清数值与 rnd 调用序列是否变化（本卡不新增 rnd）。
中文汇报：改动文件、core/audit 输出摘要、新 commit hash、遗留风险。
```

#### 2.2 任务卡：食物分品类（foodTypes）

```text
【切片 2.2 · 食物分品类】强度：medium
前置：主代理已合入 P2-0（src/11-p2-hooks.js）。若没有 p2 钩子，停下汇报，不自己改共享文件。
写入范围（仅这三处）：
  - src/13-p2-food-types.js（新增，顶层注册 p2.food 实现并追加总览行）
  - tests/scenarios/s21_foodtypes.py（新增，导出 scenario(pw, url)）
  - tests/core.mjs（只在 T8.3 之后、summary 之前追加 T9.3/T9.6 两块，不改旧断言）
先读：docs/phase1-contracts.md、src/10-defs-buildings.js、src/30-bootstrap-input.js、src/45-villager-ai.js、src/50-world-step.js、src/60-persistence-loop.js、src/70-pages.js、tests/core.mjs、tests/audit.py 的 s18。

目标与玩法意义：
  resources.food 继续代表总库存，但每一点食物都有品类；玩家必须同时经营农田、采集小屋、狩猎小屋等来源，
  为 2.3 的“食物多样性 → 健康”提供可信输入，也为 Phase 3 果园/市集打底。

数据契约：
  - resources.foodTypes：固定四键 {grain,vegetable,protein,fruit}，中文名依次为谷物/蔬菜/蛋白/水果；单值有限且 >=0；总量受现有 foodCap() 约束，不另设品类上限。
  - 新开局初始值：{grain:36,vegetable:30,protein:20,fruit:0}，四项之和 86 === resources.food。
  - 旧存档兼容：存档 resources 缺少 foodTypes（或不是完整四键对象）时，先把现有 resources.food 全部记入 vegetable（其余三项 0），再按上限钳制；不因迁移凭空给出多品类。
  - 统一入口（覆盖 P2-0 的 p2.food）：add(kind,amt) 只加实际入库量（受 foodCap 限制，返回 gain）；consume(amt) 最多扣到 0；clamp() 在超上限时扣掉超出部分。每次 add/consume/clamp 后都满足：foodTypes 四项均 >=0、sum(foodTypes)===resources.food（误差 <0.01）、resources.food<=foodCap()。
  - 消耗优先：每次 consume 都从当前存量最多的品类扣（并列时固定按 grain → vegetable → protein → fruit 选前者），扣完再选下一个，直到扣满或全部为 0；禁止按固定比例平摊。
  - 产出路由：农田固定产 grain；采集小屋 seasonIndex===2（秋）产 fruit，其余季节产 vegetable；狩猎小屋经 p2.food.add('protein',…) 入账；离线正收益记 grain、负收益走 consume；扩张 15、新居民 10、狼袭 12、每人日常/冬季耗粮、拆除农田后的上限钳制全部经 p2.food 现有接线走，不新增第二套账。
  - UI（经 p2.pages）：总览页在“中央堆场”之后追加独立一行“食物构成 · 谷物 X / 蔬菜 X / 蛋白 X / 水果 X”（保留 1 位小数）；不改顶栏、不改“中央堆场”行；建造页农田/采集小屋说明补一句品类（农田→谷物；采集小屋→春/夏/冬蔬菜、秋水果）。

验收断言与回归编号：
  - core T9.3（契约与产出路由）：新 boot 后 foodTypes 四键齐全、均有限非负、sum≈86===resources.food；关停其他生产者，在夏季（seasonIndex=1）让采集小屋完成一次返程，vegetable 与 food 同增 3；切到秋季（seasonIndex=2）再完成一次返程，fruit 与 food 同增 3而 vegetable 不变；让农田（夏季）完成一次返程，grain 增量≈7.8；每 20 tick 断言 sum(foodTypes) 与 resources.food 差 <0.01。
  - core T9.6（优先消耗与总量守恒）：关停所有生产建筑，置 food=86、foodTypes={grain:10,vegetable:40,protein:20,fruit:16}，冬季 fast(1,0.05)，仅 vegetable 减少 pop×1×0.035（其余三类不变），且 sum===resources.food；把最大项改为 grain 再跑同样步长，仅 grain 减少；把 food 直接设到 foodCap 附近再触发消耗/钳制，不出现负品类、总和仍相等。
  - audit S21（tests/scenarios/s21_foodtypes.py）：S21.1 总览“食物构成”行含四个标签且数值与 F.resources.foodTypes 一致，“中央堆场”整行仍与 s18 期望一致；S21.2 新开局 sum===food≈86；S21.3 旧存档（先写一条无 foodTypes 的 localStorage 存档再 reload）载入后四键齐全、全部记入 vegetable、sum===food；S21.4 关停其他生产建筑后，夏季采集小屋返程只涨 vegetable，切秋季后只涨 fruit；S21.5 关停生产建筑后，冬季混合库存 fast(1) 只扣最大品类且 sum===food；S21.6 无 page error。
  - golden：不改 tests/golden.json；默认总量消耗逻辑不变，golden 数值应保持（最多出现末位舍入差）。若 T6.2 变红，贴 diff 汇报，不运行 --update-golden。

验证命令：
  node build.mjs
  node tests\core.mjs
  python tests\audit.py frosthold-threejs.html s21
  python tests\audit.py frosthold-threejs.html s2 s4 s7 s8 s13 s16 s17 s18 s19
提交：只 git add 上述三处，commit 说明写清数值与 rnd 调用序列是否变化（本卡不新增 rnd）。
中文汇报：改动文件、core/audit 输出摘要、新 commit hash、遗留风险。
```

#### 2.4 任务卡：狩猎小屋（hunter）

```text
【切片 2.4 · 狩猎小屋】强度：low-medium
前置：主代理已合入 P2-0（src/11-p2-hooks.js）。若没有 p2 钩子，停下汇报，不自己改共享文件。
写入范围（仅这三处）：
  - src/14-p2-hunter.js（新增，顶层向 p2 注册）
  - tests/scenarios/s22_hunter.py（新增，导出 scenario(pw, url)）
  - tests/core.mjs（只在 T8.3 之后、summary 之前追加 T9.5 一块，不改旧断言）
先读：docs/phase1-contracts.md 的 gather 实现、src/45-villager-ai.js、src/70-pages.js、tests/core.mjs 的 T8.3、tests/audit.py 的 s18。

目标与玩法意义：
  给聚落一个不靠耕地、只看森林的稳定蛋白+皮革来源；与采集小屋共享“森林邻接、砍光停产”的空间约束，
  让玩家在砍树扩地与保留猎场之间取舍，并为 Phase 3 裁缝铺提前准备 leather。

数据契约：
  - resources.leather：初始 0，下限 0，无上限；deliveries.leather：初始 0，只增不减；旧存档两者缺省回填 0。
  - buildingDefs.hunter：{label:'狩猎小屋',cost:{wood:15},w:2,d:2,desc:'在森林旁狩猎，获得蛋白质与皮革',jobs:1}。
  - p2.placeRules.hunter：与 gather 完全一致——以放置点 (x,z) 为圆心、欧氏距离 <=4.5 内 type==='forest' && !t.build 的地块 >=3。
  - p2.jobs.hunter.canAssign/work：要求 gatherForestOk(b)（4.5 格内至少 1 棵未进 removedForest 的活树）；开工时同样检查，不满足则退岗回 idle 并提示“狩猎小屋附近的森林已被砍光，请保留森林或迁建。”。
  - 产出：6 s 周期、无投入；携带 v.carry='hunter'、v.carryAmount=+(2.5*mult).toFixed(2)、v.carryLeather=+(1*mult).toFixed(2)，其中 mult=p2.yieldMult(v,b)（2.1 合入且有工具为 1，无工具 0.65；2.1 未合入时默认为 1）；显示背篓货物并返程，work 返回 true 时共享层自动调用 p2.afterCycle(v,b)。
  - p2.deliver.hunter(v)：食物部分走 p2.food.add('protein', v.carryAmount)（2.2 合入则进 protein 品类，否则只加 food 总量）；皮革部分 resources.leather += v.carryLeather、deliveries.leather += v.carryLeather；然后 p2.finishReturn(v) 并清 v.carryLeather=0。食品达到 foodCap 时只损失食物增量，皮革照常入库；不受季节系数影响。
  - UI（经 p2.pages/p2.meshes，不改 template.html）：建造条加“🏹 狩猎小屋 · 15木”；建造页新建行/生产管理/人员页白名单纳入 hunter，生产说明为“每 6 秒获得 2.5 蛋白与 1 皮革，需靠近森林，不受季节影响”；总览页在“中央堆场”之后追加独立一行“狩猎与皮革 · 皮革 X”（保留 1 位小数）；makeBuilding 增加狩猎小屋基础体块（小木屋 + 挂晒架/兽皮架）。

验收断言与回归编号：
  - core T9.5（狩猎小屋）：关停农田/伐木场/劈柴场；荒地 canPlace('hunter')===false、森林旁===true；免费放置并 fast 至完工（约 140 s）；保持 tools=20、夏季，观察第一次与第二次狩猎返程：每次 total food（resources.food）增量≈2.5、leather 与 deliveries.leather 增量≈1；若 resources.foodTypes 存在，同时断言 foodTypes.protein 增量≈2.5 且 sum===food；切冬季再完成一次返程，carryAmount===2.5、carryLeather===1 仍不变；随后清光小屋 4.5 格内所有活树并 fast(20,0.05)，断言没有居民继续挂 hunter 岗位。
  - audit S22（tests/scenarios/s22_hunter.py）：S22.1 建造条按钮与建造页行存在、点击进入 hunter mode，荒地拒建/森林旁可建；S22.2 免费建狩猎小屋并 fast 完工后，resources.leather 与 deliveries.leather 增长且每次交付≈1；resources.food 增长≈2.5（若存在 foodTypes，则 protein 同步增长≈2.5）；S22.3 冬季观察一次返程仍为 2.5/1；S22.4 清光周围活树并 fast 后无 hunter 在岗且不再新增皮革；S22.5 总览出现“狩猎与皮革”行、“中央堆场”整行仍与 s18 期望一致；S22.6 无 page error。
  - golden：不改 tests/golden.json；hunter 不进入 scriptedRun，新增字段不参与 golden，T6.2 应保持全绿。

验证命令：
  node build.mjs
  node tests\core.mjs
  python tests\audit.py frosthold-threejs.html s22
  python tests\audit.py frosthold-threejs.html s1 s3 s4 s9 s18 s19
提交：只 git add 上述三处，commit 说明写清数值与 rnd 调用序列是否变化（本卡不新增 rnd）。
中文汇报：改动文件、core/audit 输出摘要、新 commit hash、遗留风险。
```

### Phase 3 — 「人」（家庭 / 年龄 / 教育 / 衣物 / 仓储）

| 切片 | 内容 | 验收 |
|---|---|---|
| **3.1 年龄阶段与学校** | 村民增加 `age`（秒或"年"）与 `educated`；新建筑 `school`（3×3，1 岗位，成本 30 木 10 石）：16 岁以下儿童送入学校，毕业后 `educated=true`；受教育工人产量 +20%。 | core：学校建成后新一批工人 `educated` 比例上升、产量提升。 |
| **3.2 家庭与住房** | 民居容纳 1 户（2 成人 + 儿童），人口增长改为"成年男女成家 + 住房空位 + 食物充足"触发；新增"宿舍"（过渡住房，可住多户但幸福度低）。 | core：满员民居不再刷人；空置民居 20 s 内成家生子。 |
| **3.3 衣物与裁缝铺** | `clothes` 资源 + `tailor` 建筑（1 岗位）：2 皮革或 2 羊毛 → 1 衣物；冬季有衣居民耐寒阈值 +30%。 | core：裁缝铺开工后 `clothes` 增加；冬季无衣无柴时先冻伤后减员。 |
| **3.4 仓储与市集覆盖** | 新建筑 `barn`（仓库，3×3）与 `market`（市集，3×3，1 岗位）：市集半径 8 格内居民可从市集取多种食物；仓库提供额外资源上限。 | audit s17：建造市集后 `foodCap/覆盖居民数` 变化；core 数量断言。 |

### Phase 4 — 「世界」（贸易 / 流民 / 灾害 / 地形）

- **4.1 贸易站**：每 150 s 商队到访，固定汇率（10 木柴→3 石料 之类）+ 一键成交 UI。
- **4.2 流民**：幸福度 ≥60 时每 90 s 有 20% 概率来 2–3 人（需食物 ≥ 30 才接收）。
- **4.3 早霜冻害**：秋末随机 1 次"早霜"事件，当季农田产量 ×0.4（用现有 `SEASON_YIELD` 动态乘）。
- **4.4 地形/桥**：迁延到单文件超 150 KB 后再评估。

**总验收（复刻成功判据）**：从开局起，不看攻略能自然学会「先造劈柴场 → 冬天不死人 → 造采集/狩猎多样化 → 造学校/铁匠铺 → 人口破 40」这条链；每一环在 `core.mjs` / `audit.py` 都有可复算断言；`profile.py` 在 30 村民时 draw calls 仍 ≤100、单步模拟 < 1 ms。

---

## 四、任务卡模板（派给 low/medium 子代理时直接复制）

```text
你在 Windows git worktree（当前目录）里工作：单文件 Three.js 游戏 Frosthold。
写入范围仅限：<文件列表>（不要改其他任何文件，不要改 REPORT.md / golden.json / html 产物）
任务：<一句话>
参考：docs/banished-remake-plan.md 第 <X.Y> 切片
行为契约：<关键数据结构/字段/数值/文案>
验证：node build.mjs；node tests\core.mjs（不要 --update-golden）；<需要时> python tests\audit.py frosthold-threejs.html sNN
提交：只 git add 你的文件；提交信息写清数值改动；失败则 git checkout -- . 不提交。
```

**选择 low / medium**：单文件、验收明确 → low（约 50–60 s）；需读多文件或自己调试浏览器测试 → medium（约 75–120 s）；涉及 `src/` 跨 4 个以上文件或改变既有数值/存档结构 → 主代理亲自做或拆成多个小切片串行。

**批次推荐**：每批 3–4 个写入范围互不相交的任务 + 可选 1 个文档/测试任务；合并零冲突后由主代理统一 `node build.mjs`、跑 core/audit/align/profile/shots 并更新 `REPORT.md`。

---

## 五、下一批派发顺序（Phase 2：2.1 / 2.2 / 2.4）

| 顺序 | 强度 | 写入范围（源码/场景零重叠；core 仅追加） | 任务 | 验收 |
|---|---|---|---|---|
| 0（主代理先合） | medium | `src/11-p2-hooks.js` + 共享文件一次性接线 | P2-0 接入层：空钩子保持旧行为，core 28/28、audit S1–S19、golden 不变 | 全量回归通过后再派下面三卡 |
| 1 | medium | `src/12-p2-tools.js`、`tests/scenarios/s20_tools.py`、`tests/core.mjs`（只追加） | 切片 2.1：矿场 / 铁匠铺 / 工具倍率与损耗 | T9.1/T9.2、audit `s20` |
| 2 | medium | `src/13-p2-food-types.js`、`tests/scenarios/s21_foodtypes.py`、`tests/core.mjs`（只追加） | 切片 2.2：`foodTypes` 四品类、统一加减与优先消耗 | T9.3/T9.6、audit `s21` |
| 3 | low-medium | `src/14-p2-hunter.js`、`tests/scenarios/s22_hunter.py`、`tests/core.mjs`（只追加） | 切片 2.4：狩猎小屋（protein + leather，森林邻接） | T9.5、audit `s22` |

三卡共用 `tests/core.mjs` 时只追加各自 `T9.x` 块（不改旧断言），按合入顺序 2.1→2.2→2.4 拼接（T9.1/T9.2 → T9.3/T9.6 → T9.5）；其余写域零重叠，可三路并行。2.3 健康与幸福待三卡合入后另开一轮，编号预留 T9.4 / s23。

**2.3 健康与幸福（第十轮，主代理直接实现）**：新增 `src/15-p2-wellbeing.js`；`src/11-p2-hooks.js` 增两个默认钩子 `workInterval(v)=>()=>6`、`wellbeingStep(dt)=>()=>{}`；`45-villager-ai.js` 的 `v.wait>=6` 改为 `v.wait>=p2.workInterval(v)`；`50-world-step.js` 在耗柴后调用 `p2.wellbeingStep(dt)`、狼群破门时写 `resources.lastBreachAt=gameTime`；`70-pages.js` 总览 `statGrid` 追加健康/幸福两张卡。验证：core 34/34（T9.4 PASS，T6.2 golden 不变）、audit 125/125（新增 `s23_wellbeing.py` 5 项）、align 23 ok、profile 82 calls 不变、shots 重跑。

**执行结果（第九轮收口，2026-12-29）**：三卡同时派发（`r9-tools` / `r9-food` / `r9-hunter`，独立 worktree），全部一次成功，无挂起无重派。分支提交：2.1 `38e384a`（合入 `ecf7649`）、2.2 `325532d`（合入 `04f40a1`）、2.4 `e704071`（合入 `6ef85fe`）。合并后统一验证：`node build.mjs` 15 模块 120,571 bytes；`core.mjs` 33/33（新增 T9.1/T9.2/T9.3/T9.5/T9.6，`T6.2` golden 未变）；`audit.py` 120/120（新增 `s20` 7 项、`s21` 6 项、`s22` 6 项）；`check_align.py` 23 ok；`profile.py` 82 calls 不变；`shots.py` 9 张 + 新增 `10-p2-buildings.png` / `11-p2-overview.png` / `12-p2-buildpage.png` 人工看图通过。

---

## 六、风险与不做清单

- **别一次性抄全 Banished**：它真正的深度在于 20 种建筑、复杂路径与美术；单文件原型先复刻"4 条约束 + 1 个冬季危机"即可产生质变。
- **别破坏 Node 可测性**：任何新系统如果只在浏览器 `renderer.setAnimationLoop` 里跑，就不算完成——必须能在 `stepWorld` 里被 `core.mjs` 驱动。
- **golden 是护栏不是绊脚石**：每个切片先声明"是否应改数值"，不该改的回归必须守住；确需更新的切片单独一次提交并写清 diff。
- **表现层别拖慢主循环**：新建筑/资源 HUD 刷新继续走 10 Hz `refreshHUD`，新粒子/网格优先复用共享几何与实例化；`profile.py` 的 draw-call 探针不许回退。
- **单文件体积**：Phase 2 结束前若 `frosthold-threejs.html` 超 130 KB，先把 `docs/`、测试工具与注释剥离/压缩，而不是硬塞。