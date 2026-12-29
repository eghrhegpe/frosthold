# Round 3 方向 E：口粮 / 食物链（四品类 → 营养满足率 → 健康；磨坊 / 原粮 / 断粮）

- 分支：`exp/r3-food-chain`（worktree `_worktrees/r3-food-chain`），基点 `71aa271`（`feat/first-year-slice`）。
- 结论先行：**本轮只做「只读诊断」完善，不改任何数值机制、不改消耗顺序、不新增存档字段。**
  四品类目前确实主要是健康公式里的一个平均项，且存在「总量看起来够、但品类缺口/可撑时间/原粮瓶颈不可见」的反馈缺口；
  但「优先扣存量最多」经核实是**均化并保护稀缺品类**的策略，并不是任务猜测的「水果 0 也照样吃」，
  因此不建议在没有独立实验与测试更新的情况下改成按品类配给。

---

## Q1 现状核实：完整链路（谁产 / 谁运 / 谁加工 / 谁消耗 / 谁知道）

常量与行号均以基点 `71aa271` 为准。

### 1. 生产（食物从哪来）

| 来源 | 产出形态 | 数值/周期 | 位置 |
| --- | --- | --- | --- |
| 农田/单格 | **原粮** `rawGrain`（不是成品口粮） | 每畦基准 `yield=6`，成熟 `maturity=145`；春播、秋熟、入冬未收被霜清 | `src/16-fields.js:25-27`；收割动作 `src/45-villager-ai.js:387-390`（`dropGoods(v,b,'rawGrain',amount)`） |
| 采集小屋 | 成品食物，品类按季节 | 每周期 3（受工具倍率）；春夏冬=蔬菜，**秋季=水果** | `src/45-villager-ai.js:401`；品类判定 `src/13-p2-food-types.js:101-106`（`kindFor`：农田/磨坊/议事厅岗位→`grain`，采集秋季→`fruit`，其余→`vegetable`） |
| 狩猎小屋 | 成品食物 `protein` + 皮革 | 2.5 蛋白/周期（另 1 皮革） | `src/14-p2-hunter.js:15`；地面批次映射 `src/42-harvest.js:156`（`hunter→protein`） |
| 磨坊/议事厅 | 把**原粮加工成成品口粮**，产出记 `grain` | 水磨每批最多 6、工作间隔 5s；议事厅手磨每批 2、间隔 12s | `src/49-economy.js:35-51`；间隔 `src/45-villager-ai.js:369` |
| 开局库存 | 成品四品类 | `grain36 / vegetable30 / protein20 / fruit0`，`resources.food=86` | `src/13-p2-food-types.js:8,21` |

关键结构事实：**原粮与口粮是两套库存**。农田产物是 `rawGrain`（`resources.rawGrain` 与各粮仓 `rawGrain`），
不进 `resources.food` / `foodTypes`；只有经磨坊或议事厅加工、以 `kind:'food'` 运抵后才通过 `p2.food.add` 入库。
`rawGrain` 不能直接被日常消耗吃掉。

### 2. 运输与入库

- 地面批次统一由 `dropGoods` 生成（`src/42-harvest.js:152-164`），搬运工 `finishLot` 抵达时才入账（`src/42-harvest.js:55-84`）：
  - 成品食物：`p2.food.add(l.foodKind, amount, store, lot)`（`src/42-harvest.js:65`）；
  - 原粮：`changeGrainStock(store, gain)`（`src/42-harvest.js:66-71`）；
  - 累计 `deliveries.food/rawGrain`（`src/42-harvest.js:76`）。
- 仓储：粮仓/堆场**共用 120 仓容**（`granaryCapacity=120`，`src/35-hud.js:2`），中央堆场 `depotFoodCapacity=270`（`:4`）；
  `foodCap()=270+120×粮仓数`（`:3`）；`storedFood/grainStock/changeGrainStock/totalGrain/storageRoom` 在 `:6-18`。
- `p2.food.add`（`src/13-p2-food-types.js:67-84`）按仓容与 `foodCap` 截断，再把实际增量加到对应品类并维持 `sum(foodTypes)===food`。
- 旧存档无 `foodTypes` 时整体迁移为蔬菜（`src/13-p2-food-types.js:42-63,110-118`）。

### 3. 加工（磨坊链条的瓶颈点）

- 送料：`offerMillSupply` 每趟最多从库房取 6 原粮送到磨坊（`src/49-economy.js:14-34`）；磨坊缓存上限 12（`:18`）。
- 开工条件 `jobLimit`（`src/49-economy.js:98-104`）：
  - 磨坊 `millGrain<=0` 时岗位需求为 0（磨工没料就退出）；
  - 磨坊/议事厅若有未搬运的成品批次也暂不招人（`:101`）；
  - 议事厅**仅在没有运行中的水磨时**才作为备用手磨（`:102`）。
- 玩家可见的加工信息：经济页「粮仓与堆场原粮 X · 启用水磨 N 座」与说明（`src/49-economy.js:125-128`）；
  选中粮仓/磨坊的检视文本（`src/35-hud.js:22-25`：已存/原粮/在途预留、待磨原粮/磨工数）。
- 既有引导卡点：原粮 `>=12` 且没有运行中的水磨时，`goalState` 推「原粮积压」卡（`src/70-pages.js:28-30`），
  芯片「水磨磨粮」（`src/70-pages.js:46`）。

### 4. 消耗与后果

- 日常口粮：`src/50-world-step.js:27`
  `p2.food.consume(villagers.length*dt*(winter?.035:.018),'daily')`；
  即**夏季 0.018 / 冬季 0.035 食物·人·秒**，季节长 90s（`src/50-world-step.js:14`）。
- 新居民：`src/50-world-step.js:39`，需 `pop<popCap && food>=20 && p2.wellbeing.allowsGrowth()`，每次扣 10、`popTimer=20`。
- 狼袭：`src/50-world-step.js:42`，破门扣 12 并记 `lastBreachAt`。
- 建造食物成本：`src/10-defs-buildings.js:48`（当前建造定义无食物成本，机制保留）。
- 品类扣减顺序：`deductFoodTypes`（`src/13-p2-food-types.js:28-40`）每次选当前存量最多的品类，
  并列按 `grain→vegetable→protein→fruit`；`consume`（`:85-100`）先扣各粮仓 `foodStock`，再扣品类，扣到 0 为止。
- 营养与健康（`src/15-p2-wellbeing.js`）：
  - 人均覆盖 `coverage[k]=clamp(stock[k]/(max(1,pop)*0.5),0,1)`（`:32-38`）；
  - 20s 时间常数 EMA 平滑进 `resources.nutritionRate`（`:20-22,70-80`）；
  - 健康目标 `40+60×四项均值−(food<=0?40:0)`（`:63-66`），每秒漂移 4（`:16,76-79`）；
  - `variety`（存量≥1 的品类数）在 `:53-57` 计算并随 `targets()` 返回（`:65`），**但不进健康公式，也没有任何页面消费它**（死值，T9.4 仅断言 `tFull.variety===4`）。
  - 健康≥50 才允许自然增长（`:87`，调用在 `50:39`）；健康≤25 每 40s 流失 1 人（`:89-98`，调用在 `50:40`）。
  - 幸福<30 时工作间隔 6s→9s（`:81`，`45:369` 附近取 `p2.workInterval`）。
- 事件账本：`src/17-causal-ledger.js` 包装 `consume`，在短耗/断粮/低粮（阈值 20）边沿记
  `food_short/food_empty/food_low`（`:14,56-75`），总览「最近事件」行（`:119-123`）。

### 5. 玩家当前能看到什么、看不到什么

能看到：

- 顶部食物数与 `<20` 高亮（`src/35-hud.js:39`）；
- 总览 6 张卡：人口、完工、施工、**当前食物库存/上限**、**健康·营养 X%（断粮时后缀「· 断粮」）**、幸福（`src/70-pages.js:74`）；
- 红色「存粮告急」条（`food<20`，`src/70-pages.js:71`）；
- 「全村库存」行（成品粮 + 原粮）（`src/70-pages.js:74`）；
- 「食物构成」行：四品类原始存量（`src/13-p2-food-types.js:121-125`）；
- 「狩猎与皮革」行（`src/14-p2-hunter.js:39`）、「最近事件」行（`src/17-causal-ledger.js:119`）；
- 目标芯片/卡点，含「原粮积压」（`src/70-pages.js:12-51`）；
- 经济页原粮/磨坊数与说明、建筑检视文本。

看不到（本轮要补的反馈缺口）：

1. **可撑时间/断粮倒计时**：只有绝对库存与固定 20 阈值，不随人口、季节变化；大人口冬季实际耗得快得多。
2. **哪一品类拖低营养**：健康卡只有聚合百分比；「食物构成」是绝对量，玩家要自己除以人口×0.5 才能判断覆盖，也看不到最缺项与产出途径。
3. **EMA 滞后**：断粮瞬间 `nutritionRate` 仍按 20s 常数衰减，健康卡短时仍显示较高百分比（实测清零后首个渲染周期仍为 75%，见 Q4），玩家会误以为「还有营养」。
4. **加工瓶颈的具体原因**：有原粮积压时只在 `grain>=12 且无运行磨坊` 时推卡；磨坊已建但缺搬运/缺料/缺工、或仓容/在途预留卡住时，没有区分「原粮未加工」与「成品粮见底」的因果提示。
5. **`variety` 死值**：品类数算了但不展示、不参与公式。

---

## Q2 判断：要改 / 要完善 / 不动

### 要完善（本轮已做，默认开启的**只读派生展示**）

新增 `src/18-food-diagnostic.js`，在「食物构成」行之后追加一条「口粮诊断」，纯从现有状态计算：

- 按当前季节速率（夏季 0.018 / 冬季 0.035 每人每秒，镜像 `50:27`）估算**现存成品粮可撑秒数与季数**，
  并注明「仅日常消耗，不含新居民 +10、狼袭 −12 等一次性支出」；
- 平滑营养满足率（复用 `p2.wellbeing.targets().nutritionPct`，与健康卡同一 EMA 口径）
  + **即时**四品类覆盖百分比（`p2NutritionCoverage` 同公式），把 EMA 滞后与当前库存分开呈现；
- **最缺品类**（覆盖最低，并列按 `grain→vegetable→protein→fruit`）+ 对应产出提示
  （谷物=农田/磨坊、蔬菜=采集春夏冬、蛋白=狩猎、水果=采集秋季）；多品类同时为 0 时并列列出；
- 成品粮 `<20` 且 `totalGrain()>0` 时追加「另有原粮 X 尚未加工，产能/搬运跟不上会继续见底」的瓶颈提示；
  已断粮时改显「已断粮」并提示原粮需加工。

不新增 `.statCard`（s24/s23 锁恰好 6 张）、不改 `goalState` 芯片与卡点、不写 `eventLog`、不新增 `resources` 字段、不改任何数值或 `rnd()`。

### 要改（本轮**不默认改**；若后续要做，必须独立实验 + flag + 测试更新）

1. **按品类配给 / 分类消耗**。当前 `deductFoodTypes` 是「每次扣最大存量」。离线探针
   （`experiments/food/rationing_probe.mjs`）显示：在固定总消耗下，**总可撑时间与消耗顺序无关**
   （初始 86 份：夏季约 955.6s/956s、冬季约 491.4s/491s；浏览器加载后已耗少量，实测显示 955s），而「最大优先」会让三个正库存品类近似均化、尽量不碰稀缺项；
   反事实「最少优先」反而让蛋白在 195s、蔬菜在 528s 就跌破阈值，平均覆盖更早掉到 0.25。
   因此「优先扣最多掩盖缺口」的直觉**不成立**：它不会吃掉本就为 0 的水果。真正的问题是
   「水果/蛋白等产出结构单一 → 营养均值有天花板」，以及玩家看不到这个结构，属于**可见性与产出引导**问题，
   不是扣减顺序 bug。若仍要改成「按品类需求配给」，会直接破坏：
   - `tests/core.mjs` T9.6 约 `1537-1590`（断言冬季只扣最大品类、并列顺序、守恒）；
   - `tests/scenarios/s21_foodtypes.py` S21.5（约 `168-200`）；
   - 并需重新评估 T6.2 golden（`resources.food` 总量轨迹）与 `foodTypes` 分布（golden 只快照 12 个标量键，
     不含 `foodTypes`，但核心行为测试会红）。
2. **多样性惩罚 / 把 `variety` 接进公式**。当前健康只看四项均值，`variety` 是死值；
   单一谷物即便有 100 份，均值也封顶 0.25、健康目标约 55（探针与 T9.4 一致）。
   若把「品类数/多样性」做成额外惩罚或奖励，会改 T9.4（`tests/core.mjs` 约 `1694-1760`：
   thin=56.2、one=64、full=100、`variety===4`）、`tests/scenarios/s23_wellbeing.py` S23.1 的
   `健康 · 营养 75%` 精确文案，以及 s24.5 的断粮时序。需要 feature flag（默认关）+ 新平衡标定。
3. **加工转化率/损耗/磨坊吞吐数值**。当前原粮→口粮 1:1（水磨 6/5s、手磨 2/12s、缓存 12、仓容 120），
   T9.1/T9.2（`tests/core.mjs` 约 `398-422`）与 `deliveries.food` 精确增量锁定了「加工一次、不重复入账」。
   改损耗/倍率会动交付量与 golden，需独立实验。
4. **断粮的即时硬后果**（如断粮立刻掉健康/减员，而非经 EMA+健康漂移+40s 减员）。
   会改 s24.5 的事件时序断言（`food_empty < health_critical < villager_left`）与 T10.3。

> 以上均未在本分支默认开启。`experiments/food/rationing_probe.mjs` 只做线性算术示意，
> 不接游戏、不写存档；真实轨迹以 core 与浏览器场景为准。

### 不动（本轮明确不碰）

- 消耗顺序与四品类守恒、`0.5/人` 覆盖阈值、20s EMA、健康公式 `40+60×均值−40`、
  日常速率 `0.018/0.035`、增长 10/狼袭 12/低粮阈值 20、磨坊 6 与 5s、手磨 2 与 12s、
  磨坊缓存 12、粮仓 120/堆场 270、旧档全量迁移蔬菜。
- 不新增腐败、食物偏好、膳食搭配、畜牧/加工链等新系统：属于新玩法设计，超出「诊断 + 既有链核实」范围，
  应另开方向并做独立原型。
- 不修与本轮无关的既有浏览器失败（见 Q4），避免在只读原型里夹带 UI 文案/时序改动。

---

## Q3 共享接入：resources 字段 / afterLoad / overviewLines / goalState / eventLog

- **`resources` 新字段：无。** 诊断全部由现有 `resources.food`、`resources.foodTypes`、
  `resources.rawGrain`、`resources.nutritionRate`、`villagers`、`seasonIndex`、`gameTime` 派生，
  不写 localStorage、不改 save 结构，因此无需 `afterLoad` 回填，也不碰 `60-persistence-loop.js`。
- **`afterLoad`：无新增。** 旧档兼容沿用 `13`（foodTypes 迁移）、`15`（health/nutritionRate）、`17`（eventLog）。
- **`overviewLines`：新增一条。** `src/18-food-diagnostic.js` 末尾
  `p2.pages.overviewLines.push(foodChainDiagnosticLine)`。
  渲染顺序由注册次序决定（`11-p2-hooks.js:98` 统一包成 `<div class="pageSection">`）：
  `17` 用 `unshift` 把「最近事件」放到最前，随后是 `13`「食物构成」、`14`「狩猎与皮革」，
  本轮 `18` 的「口粮诊断」追加在最后。**不修改 `13` 的「食物构成」原文**，故 s21.1 的精确匹配不受影响。
- **`goalState`：刻意不改。** 现有 4 个步骤芯片与 5 张卡点（`src/70-pages.js:44-50`）被 s24.1–s24.5
  精确断言（芯片文案、卡片标题/按钮/跳转、事件顺序）。营养缺口是**连续状态**而非边沿事件，
  且开局水果天然为 0，若再加「营养不足」卡点会在第一局常驻、与「住房已满」等争夺注意力；
  诊断行已用一行给出「缺什么、撑多久、怎么补」。若产品确认要营养卡点，应作为独立改动：
  新增 `goalState` 卡点（建议带 feature flag）、补 s24 式浏览器断言，并评估与并行 r3 分支在 `70-pages.js` 的合并冲突。
- **`eventLog`：不写。** `17-causal-ledger.js` 已在 `consume` 包装里记录 `food_low/food_short/food_empty`，
  新增事件类型会改变 s24.5 的类型序列与 s24.6 的存档逐字比对。诊断是只读展示，不制造边沿，
  因此不产生新账本事件；未来若加「营养缺口持续 N 秒」事件，应在 `17` 之外另包一层并加测试。
- **测试桥接：** 在 `p2.food` 上追加只读方法 `diagnostic()` / `diagnosticLine()`（`src/18` 末尾）。
  浏览器 `tests/harness.py` 的 `__frost` 白名单没有暴露 `p2`，故 s26 只用 DOM 文本与 `resources` 驱动；
  Node `tests/core.mjs` 的 `__sim` 已暴露 `p2`（`tests/core.mjs:74`），后续若加 Node 断言可直接调用。
  未修改 `tests/harness.py` 与 `tests/core.mjs`。

---

## Q4 原型与验证

### 改动清单（全部为新增文件，既有 `src/*` 零修改）

| 文件 | 内容 | 行数（约） |
| --- | --- | --- |
| `src/18-food-diagnostic.js`（新） | 纯派生 `foodChainDiagnostic()` / `foodChainDiagnosticLine()`，注册 overviewLine，暴露 `p2.food.diagnostic(Line)`；文件末尾换行 | 120 |
| `tests/scenarios/s26_food_chain_diag.py`（新） | 6 项浏览器断言：开局诊断文案/数值、不增 statCard、断粮、单一谷物并列最缺、原粮加工瓶颈、无页面错误 | 91 |
| `experiments/food/rationing_probe.mjs`（新） | 离线消耗顺序/覆盖/可撑时间探针（不接游戏） | 88 |
| `_analysis/mech-r3-food-chain.md`（新） | 本文件 | — |

> 场景编号选 **s26**：未合并的 Round2 `exp/events-almanac`、`milestones-yearbook` 已在各自分支占用 s25，
> 而 `tests/audit.py:791-794` 对重复数字前缀会**静默忽略后注册文件**（WARN）。整合时若与其它 r3 分支撞号，改文件名数字即可。

### 构建

- `node build.mjs`：**22 modules，210,440 字节**（基点 21 modules / 203,431 字节，+7,009 B）。
- `node build.mjs --check`：`build --check OK`。产物 `frosthold-threejs.html` 不入库（git 忽略）。

### Node 核心回归

- 改动后 `node tests/core.mjs`：**132/132 passed**（47.1s，53 个 fresh sim）。
- 改动前在同一 worktree 后台基线也是 132/132（45.5s）。未改 `rnd()`、golden、`REPORT.md`。

### 浏览器子集（`py -3 tests/audit.py frosthold-threejs.html <scenario>`）

- **s26（新增）：6/6 PASS**。实测开局（pop=5、春/夏季）：
  `按当前季节日常消耗 0.090/秒，现存 86.0 约撑 955 秒（10.6 季） · 平滑营养满足率 75%（即时覆盖 谷100%/蔬100%/蛋100%/果0%） · 最缺水果 0%（水果靠采集小屋（秋季））`。
  清零后显示「已断粮」，且即时覆盖全 0、平滑率仍短暂为 75%（EMA 滞后被同时呈现）；
  单一谷物 100 时覆盖 100/0/0/0、并列零项报「最缺蔬菜」；成品粮 10 + 原粮 30 时出现「原粮 30.0 尚未加工」提示。
- **s24：8/8 PASS**（目标芯片、5 张卡点、事件账本边沿/存档/旧档回填、无页面错误）。
- s21：4/6；s23：4/5；s22：0/2。**这 3 个失败在干净基点 `71aa271` 的 `_worktrees/first-year-slice` 上原样复现**
  （s21.1 期望旧文案「中央堆场 · 已入库」，当前为「全村库存 · 已入库」；s21.4 采集投递等待未命中；
  s22 找不到森林点后空指针；s23.3 存档重载健康时序漂移 56.2→58.2，Round2 评估文档已记录为已知偶发）。
  本原型只追加渲染行、不触碰模拟/存档/建筑，不可能改变这些结果；未在本轮顺手修复，以免把无关 UI/时序改动混入。
- 未跑全量 audit（按任务约定，旧基线漂移不修）。

### 复现方式（Windows PowerShell）

```powershell
git worktree add -b exp/r3-food-chain _worktrees/r3-food-chain 71aa271
Set-Location D:\GameDev\projects\frosthold\_worktrees\r3-food-chain
node build.mjs
node tests\core.mjs
py -3 tests\audit.py frosthold-threejs.html s26 s24
node experiments\food\rationing_probe.mjs
```

---

## Q5 风险与验收

### 遗留风险

1. **移动端长文案**：诊断行是纯文本 `pageSection`，未加按钮/卡片，理论上自动换行，但本轮未做 390px 真机截图审查；
   建议整合前用 `tests/shots.py` 或真机看一眼总览在小屏的高度。
2. **两个营养口径可能让玩家困惑**：「平滑营养满足率」与「即时覆盖」并存。文案已用「平滑/即时」区分，
   但仍建议后续做一次真机可用性确认；若反馈拥挤，可只保留即时四项或改为 tooltip。
3. **可撑时间是稳态外推**：不含新居民/狼袭/建造耗粮，且随冬夏速率突变；文案已注明。
   人口增长、季节切换后的实际余量会偏离线性估算。
4. **未做营养卡点与账本事件**：连续缺口不会主动弹窗/进事件流，只有总览行；这是刻意的最小改动，
   若产品要强提示，需另开 feature-flag 实验并补 s24 式断言（见 Q2/Q3）。
5. **场景编号整合**：s26 与未合并 Round2 的 s25 不冲突；若并行 r3 分支也新增数字前缀，
   合并时需按 `audit.py` 的「重复编号静默忽略」规则改号。
6. **既有浏览器红项**：s21.1/s21.4/s22/s23.3 是基点既有问题（已用干净 worktree 证明），
   本分支不负责修复；s23.3 的健康漂移与 EMA 未收敛有关，若后续改营养/健康节奏需一并处理。
7. 未 `push`、未合并到 `main`；提交只含本 worktree 的 4 个显式路径，构建产物与 `_analysis` 外的临时文件不入库。

### 验收对照

- [x] 独立 worktree/分支 `exp/r3-food-chain`，基点 `71aa271`；只提交允许文件，未 push/未合并。
- [x] 可运行原型：`src/18-food-diagnostic.js` 注册总览诊断行，s26 浏览器验证 6/6。
- [x] `node build.mjs` 成功（22 模块/210,440 B）；`node tests/core.mjs` 132/132。
- [x] 浏览器 s24 8/8；s26 6/6；s21/s23/s22 的失败与干净基点一致并已列明。
- [x] 本文档五节齐全（Q1 现状/Q2 改·完善·不动/Q3 共享接入/Q4 原型验证/Q5 风险验收）。
- [x] 未改默认数值、`rnd()`、golden、`REPORT.md`；若未来改数值机制，Q2 已列出会破的 core/场景断言行号，且须默认关闭。
