# R5 · Phase 3.4 补完：容量统一 / 拆仓守卫 / 市集多品类营养收益

分支：`exp/r5-market-complete`（基于 `main` `0f072f8`，已含 R2/R3/R4）
范围：把 R4 的 `barn`/`market` 最小切片补成可交接原型。**不新开系统、不引入按居民的食物分配模型**；
默认不建仓库/市集时，数值、随机流、golden 与 R4 完全一致（core 132/132）。

## 1. 改动清单

| 文件 | 改动 |
|---|---|
| `src/13-p2-food-types.js` | ① `p2.food.add` 的 `lot`（田间批次）分支单仓 room 由硬编码 `granaryCapacity` 改为 `storageCapacity(dest)`（barn 30 / granary 120）；② 读档超存分摊 `foodStock=Math.min(granaryCapacity,surplus)` 同样改为 `storageCapacity(store)`。 |
| `src/15-p2-wellbeing.js` | 新增 `p2MarketNutritionExtra()` 钩子（读 `p2.marketNutritionExtra`，缺省/非正数为 0）；健康目标与 `nutritionPct` 使用「原始营养均值 + 市集加成」并 clamp 到 1。**`nutrition` 字段仍是原始 EMA 均值**（core T9.4 断言 0.27/0.4 不变），新增 `nutritionBase`、`marketNutritionExtra` 两个只读派生字段。 |
| `src/21-storage-market.js` | 新增 `MARKET_NUTRITION_BONUS=0.05` 与 `marketNutritionExtra()`，注册 `p2.marketNutritionExtra`；总览「仓储与市集」行在加成 >0 时追加 ` · 营养分发 +X.X%`（默认无后缀，与 R4 逐字一致）；建造页/生产说明补一句营养收益；文件头注释更新（R4「营养未做」「拆仓回归堆场」两条过期描述）。 |
| `src/30-bootstrap-input.js` | 拆除守卫由仅 `granary` 扩展为 `granary \|\| barn`：有 `storedFood + grainStock > 1e-6` 时拦截；barn 提示「请先消耗本仓库库存，再拆除仓库。」，粮仓提示文案保持历史原文。清空后才允许拆，并沿用既有 `v.lot.store/reserved` 清理。 |
| `src/35-hud.js` | 检视面板对 `barn` 也显示「已存 X / 仓容 · 原粮 · 在途预留 · 剩余容量」，仓容用 `storageCapacity(selected)`；granary 输出与旧文案逐字相同（120）。 |
| `tests/verify_market_r5.mjs` | 新增 23 项 node 验证（容量统一、迁移、拆仓守卫、营养公式与各归零条件、读档、木/石无上限、检视文案）。 |
| `tests/scenarios/s29_market.py` | 扩展到 17 项：默认营养 75%/无后缀、在岗覆盖后 76% 与 `+0.8%` 后缀、读档归零、barn 有粮不可拆且不丢食物/清空可拆。仍恰 6 张 `.statCard`，标签仍为 `S29.`，未占新场景号。 |

未改：`src/50-world-step.js`（健康漂移走 `p2.wellbeingStep`，钩子已在 targets 内生效，无需动世界步进）、
`src/70-pages.js`（健康卡自动读取 `nutritionPct`，无需改模板）、`src/10-defs-buildings.js`、
`tests/core.mjs`、`tests/golden.json`、`REPORT.md`、`frosthold-threejs.html`（产物不入库）。

## 2. 市集多品类营养收益（可复算公式）

只在 R4 的「半径 8 格 + 在岗小贩」覆盖基础上叠加，不改变 `foodTypes` 全局库存语义：

```
covered/total = 半径 MARKET_RADIUS(8) 内、且存在在岗市集的居民占比
diversity    = 当前 foodTypes 中存量 >= 1 的品类数 / 4   （与 15 的 variety 同口径）
extra        = MARKET_NUTRITION_BONUS(0.05) × (covered/total) × diversity
有效营养率    = clamp(EMA 营养均值 + extra, 0, 1)
健康目标      = clamp(40 + 60 × 有效营养率 − 断粮40, 0, 100)
```

常量：`MARKET_RADIUS=8`、`MARKET_YIELD_BONUS=0.05`（R4 产出加成）、
`MARKET_NUTRITION_BONUS=0.05`（R5 营养上限）。

**归零条件（任一成立即 extra=0）**：无完工市集 / 无在岗小贩（`workers` 空或 `active===false`）/
覆盖人数为 0 / 总人口为 0 / 四类食物存量全部为 0（`diversity=0`）。

开局实测（5 人，初始 `grain36/vegetable30/protein20/fruit0`，营养率 `[1,1,1,0]` 均值 0.75）：

- 1 人被覆盖、3 个品类有库存：`0.05 × 1/5 × 3/4 = 0.0075`；
  健康目标 85→85.45（漂移中），健康卡营养显示 `75%→76%`，总览后缀 `营养分发 +0.8%`。
- 全员覆盖且四品类齐全：`extra=0.05`；若营养率统一 0.4，则健康目标 64→67、`nutritionPct=45`。
- 撤岗 / 居民移出半径 / 清空全部食物品类：立即回到基础公式。

设计取舍：`foodTypes` 是全局库存，15 的营养率也是全村 EMA；当前没有「按居民的食物分配」模型，
因此加成按**覆盖人口比例**计入全村平均营养率，而不是给被覆盖居民单独发食物。这是可复算的近似，
不是 Banished 式逐人口粮分配；真正的按人分发留待后续（见 §6）。

## 3. 容量统一与拆仓守卫

### 3.1 lot 容量

R4 已把 `barn` 并入 `granaries()`，但 `13-p2-food-types.js` 的 `p2.food.add(kind,amt,store,lot)`
在 `lot` 为真（田间批次直送）时，对任意非空 `dest` 仍用 `granaryCapacity`（120）算账面 room。
barn 实际仓容 30；此前靠全局 `foodCap()` 与小批量批次兜底，不会突破总上限，但极端大批量直送时
单仓 room 偏松。R5 改为 `storageCapacity(dest)`，并把读档迁移的逐仓上限一并改对。

-  granary：`storageCapacity` 返回 120，与旧值逐位相同。
-  barn：返回 30。node 用例：中央堆场 200、barn 空、一次性 lot 送 100，实际入 30、`foodStock=30`、
  总食物 230（旧公式会放 100 到 barn，仅被全局余量间接限制）。
-  读档：旧档 barn 缺 `foodStock` 且中央堆场超 270 时，超存按 `min(30, surplus)` 分摊（旧逻辑按 120）。

### 3.2 拆除守卫

R4 仅对 `granary` 拦截「有存量禁止拆除」；barn 拆除后 `resources.food` 不丢失，
但 barn 的 `foodStock` 从 `storedFood(null)` 中移除，中央堆场隐含余量上升，可能超过拆除后的
`foodCap()`（临时超存，需消耗到上限以下才能再入库），与「先清空粮仓再拆」的体验不一致。

R5 把同一守卫扩展到 barn（含 `rawGrain`）。拦截时不做任何状态变更，提示先清空；
清空后拆除，并沿用既有逻辑删除绑定村民的 `lot.store/reserved`、把返程村民路径置空。
空 barn 的拆除/容量回落行为与 R4 一致（R4.5c、s29 原流程均仍通过）。

## 4. barn 对木柴/石料的作用：评估后**不做**

当前木柴、石料（以及木柴 `firewood`）**没有上限模型**，因此没有可挂到 barn 的容量口径：

- 全仓不存在 `woodCap/stoneCap/firewoodCap` 实现（grep 仅命中文档）。
- `docs/phase1-contracts.md` 第 26 行明确：`resources.firewood`「当前无上限（`firewoodCap()` 尚未实现）」；
  第 163 行：「是否设置木柴上限、是否与仓库 `barn` 挂钩：**仍未定 ⏳**」。
- 入料/退款路径（`45-villager-ai.js`、`30-bootstrap-input.js`、`60-persistence-loop.js`）直接
  `resources.wood += …`；`resources.stone` 同为直接累加。唯一的生产型上限是工具的
  `p2ToolCap=max(30, 需工具岗位数)`（`12-p2-tools.js`），与仓储无关。
- 契约不变量检查（`docs/phase1-contracts.md` 第 155 行）目前只对 `food` 检查 `foodCap()`，
  fuzz 的 `types` 也不含 barn/market。

结论：R5 不臆造木/石上限，也不把 barn 改成木石仓。引入上限会改变交付/退款/建造经济与
golden 轨迹，且缺少设计决策（上限数值、是否按建筑/科技解锁、超量是否拒收）。barn 维持 R4 定义的
**食物专用仓**（30 食物容量）。node 用例 R5.5 锁定「极大木/石存量不被截断、barn 只影响食物 cap」。
若后续要做木石仓储，建议先补 `woodCap/stoneCap` 模型与交付拒收/溢出规则，再让 barn 或新建筑承载。

## 5. 默认不变证据

```
node build.mjs
  → 35 modules, 367985 bytes（产物不入库）
node tests/core.mjs
  → CORE SUMMARY: 132/132 passed; booted 53 fresh sims
node tests/verify_market_r4.mjs
  → R4 MARKET VERIFY SUMMARY: 27 passed, 0 failed
node tests/verify_market_r5.mjs
  → R5 MARKET COMPLETE VERIFY SUMMARY: 23 passed, 0 failed
node tests/verify_housing_r3.mjs
  → R3 housing verification: 28 passed, 0 failed
node tests/verify_family_r4.mjs      （因 22 包装 p2.wellbeing.targets，额外回归）
  → R4 family verification: 40 passed, 0 failed
node tests/verify_school_r4.mjs
  → R4 school verification: 36 passed, 0 failed
node tests/verify_event_catalog.mjs
  → Event catalog verification: 119 passed, 0 failed
python3 tests/audit.py frosthold-threejs.html s29
  → S29 SUMMARY: 17/17 passed; 0 failed（仍 6 张 statCard）
python3 tests/audit.py frosthold-threejs.html s24
  → S24 SUMMARY: 8/8 passed; 0 failed（总览 6 卡/目标 chips 不回归）
```

默认开局（无 barn/market）：`foodCap=270`、`marketNutritionExtra()=0`、
健康目标与 `nutritionPct` 与 R4 相同（75%、health 85）、总览行仍为
`仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5`（无营养后缀）。未新增 `rnd()` 调用，
未改 `resources`/`deliveries` 初始值，未改 `tests/golden.json` 与 core 断言。

## 6. 读档与迁移

- `marketNutritionExtra` 是**运行期派生量**，不写入 `resources`/存档（R5.4a 断言存档无该字段）；
  读档后建筑走通用存档，`workers` 按既有约定清空，因此读档瞬间覆盖与营养加成归零，
  重新安排小贩（或 AI 重新分配）后恢复（R5.4b/c）。
- barn 食物存量仍走 R4 的 `foodStock` 持久化；R5 修正了「旧档 barn 缺 `foodStock` 且超存」时
  按 30 而非 120 分摊（R5.1c）。
- 未新增需要迁移的 `resources` 字段；`nutritionRate` 缺省/非法时仍由 15 的 `p2NutritionInit`
  按当前库存重建。

## 7. 遗留缺口与整合注意

1. **原粮（rawGrain）直送容量仍用 120**：`42-harvest.js:68` 的 `finishLot` 在 `rawGrain` 分支对任意
   非空 `store` 使用 `granaryCapacity`。R5 写入范围不含 `42-harvest.js`，未改。barn 定义上是食物仓，
   是否允许接收原粮、若允许则按 30 还是独立原粮容量，需要产品决策；若确认 barn 可收原粮，
   建议把该行改为 `storageCapacity(store)`（与 13 同口径），或在选仓/路由层把 rawGrain 限定到 granary。
2. **市集营养是全村近似**：加成按覆盖人口比例作用于全局营养率，没有逐居民品类分配/口粮分发；
   真正的「小贩让覆盖居民吃到多种食物」需要按居民的品类可得性或分配模型（R4 §6.1 同项遗留）。
3. **覆盖基于当前坐标**：居民移动途中会瞬时进出半径（R4 §6.4）；若改成家/岗位覆盖，
   需同步 `isMarketCovered`、s29 与 r5 断言。
4. **岗位工具适配仍可回收**：21 对 `p2ToolPosts`/`afterCycle` 的 market 排除包装仍在；
   若整合者把 `'market'` 加入 12 的排除名单，可删这两个包装（R4 §6.5）。
5. **成本契约漂移**：`docs/phase1-contracts.md` 记录 market 为 30 木/15 石，实现沿用任务卡与 R4 的
   25 木/5 石（R4 §6.6）。本卡未改契约文档，建议整合者统一。
6. **契约文档建议（由整合者统一，本卡不改 `docs/phase1-contracts.md`）**：
   - barn 拆除有存量守卫（与 granary 同）；
   - market 收益 = 覆盖居民采集/生产 ×1.05，外加按 `覆盖比例×品类多样性` 的营养率加成（上限 0.05）；
   - 木柴/石料/木柴无上限、barn 仅扩食物仓的现状与「是否设上限仍未定」；
   - 总览行在有营养加成时追加后缀、barn 检视面板显示真实仓容。
7. **真机视觉未录制**：s29 与既有场景一样是强制完工/强制上岗；市集寻路→到岗的真实长流程与
   覆盖圈可视化仍建议后续抽帧/真机审查。
