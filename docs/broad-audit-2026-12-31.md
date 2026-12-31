# 大范围摸排记录（2026-12-31）

基线：已合并最新 `origin/main`（`78f525c`，含三层食品经济、世界实体 Phase 3.1、Phase 6 与测试可信度收尾）。本轮先做只读扫描与全量基线，再修高价值问题。

## 摸排方式

- 静态扫描：`src/*.js` 中残留的 `SCENARIO_ID / first30 / lesson / SCENARIO.*` 场景分叉；`rawGrain / breadStock / 四类 foodTypes` 等三层食物旧字段引用；`TODO / FIXME / 已知失败`。
- 行为回归：完整 `tests/core.mjs`（基线 453/453）；独立验证脚本 10 个；`--longrun` 1/5/10 年；浏览器 `inspect_browser.py` 与 `quick_panels.py`；预算与对齐门禁。

## 本轮修复

1. **面包房在途目标口径错误（`src/19-bakery.js`）**
   - 问题：`bakeryPendingBread()` 只统计 `foodKind==='grain'`，但面包房批次实际写入 `foodKind='bread'`（旧档迁移后也是 `bread`）。结果是“原粮 + 在途面包”已到目标仍继续开岗超产。
   - 修复：改为统计 `kind==='food' && foodKind==='bread' && source==='bakery'`。
   - 回归：新增 `T46.3`：原粮 45 + 待运面包 3 = 目标 48 时必须停产。

2. **长期运行校验未跟上三层食物（`tests/longrun.mjs`）**
   - `RES_KEYS` 补 `flour`；口粮合计改为对 `foodTypes` 全部值求和（含 `bread`）；容量检查改为 `food + flour <= foodCap()`。
   - 修正“有岗位长期无人”的误报：改用 `jobLimit(b) > 0` 判断当前是否真的需要人，排除水磨面粉缓冲已满时的合法释放磨工（此前合并三层经济后 10 年跑会误报 `mill@6,4 empty 360s`）。

3. **等价投影遗漏新实体/新经济字段（`tests/equivalence.mjs`）**
   - 补 `flourStock`、`plantSpecies`、`crop`；树木投影补完整 `trees.records` 与 `treeIdSeq`；新增 `wildlife` 投影（`herds`、`herdIdSeq`、`wildlifeLedger`）。
   - `COMMON_FEATURES` 显式列出 `wildlife:false`。
   - `makeCanonicalFixture` 不再向新档写已删除的 `rawGrain:20` 依赖旧迁移，直接写五类 `foodTypes`（保持原有等效初始 106 即食口粮）与 `flour:0`。
   - 回归：`T59a` 校验投影含 `flour`、`flourStock`、树记录与 wildlife；`T59d` 增加注入 `flourStock` 和 `trees.records[0].species` 差异定位断言。

4. **过时的独立验证脚本（非主干玩法变更）**
   - `tests/verify_r8_jobs.mjs`：水磨/手磨 `stockKey` 期望由 `food` 更新为 `flour`。
   - `tests/verify_market_r5.mjs`：旧 `rawGrain` 拆除守卫改为 `flourStock`；仓库检视文案断言更新为三层食物“口粮/面粉（非即食）/在途预留”；超存读档断言改为单账本语义（总量守恒、缺失仓存保持 0）。

## 验证结果

- `node tests/core.mjs`：454/454 passed（含新增 T46.3）。
- `node tests/core.mjs --longrun --years=1,5,10`：三档全 PASS，`diffs:0`、`loadDiffs:0`。
- `node tests/budget.mjs`：3/3 hard gates passed（2 个既有体积 WARN）。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok, 0 bad, pageerrors: []。
- `python3 tests/inspect_browser.py`、`python3 tests/quick_panels.py`：通过（1360/360/320 与移动管理）。
- 独立脚本：event_catalog / family_r4 / frost_r5 / housing_r3 / market_r4 / market_r5 / people_r5 / r8_jobs / trade_r5 通过；`verify_school_r4.mjs` 仍有既有 R4.4c/d 失败（`captured:null`），本轮未改动。

## 未解决 / 需决策

- 既有基线：`verify_school_r4.mjs` 的 R4.4c/d 失败；完整 `tests/audit.py` 的旧 s20/s21 UI 漂移与 s33/s34 404 噪声。
- 场景配置：`policies.forestry.cutPlan` 的 `legacy` 是否退场、`forageSeasonState` 持久化位置是否统一，均待产品决策。
- 存档：在途批次 `reserved` 读档规范化差异继续按观察项处理；肉类部分入库时皮革是否按比例分摊仍待确认。
- 世界实体边界见 `docs/world-entities-phase31-handover.md`（树 ID 与数组下标仍一致、鹿群默认关闭、松树仅配色差异等）。
- 长跑当前只建 `gather/woodcutter/mill/2×house/granary`，未覆盖面包房/学校/贸易等完整生产链；后续可把面包房加入长跑夹具以覆盖面粉→面包长期链路。

## 第二轮：合并生产建筑本地缓存（`9e82d48` 之后）

并入最新 `origin/main`（含 `9e82d48` 本地主原料缓存、`4323732` 野生动物存档恢复/学校夹具修复）后，把面包房与本地缓存字段纳入 Phase 6 长期/等价底座，并修复长跑暴露的问题：

1. **在途补料未占缓存容量导致 `inputs > capacity`（`src/12c-building-buffers.js`）**
   - 问题：`buildingInputIncoming` / `buildingInputIncomingTotal` 统计地面批次时排除了 `l.worker?.carry` 为真的批次；工人抱起补料后，容量瞬间被误算为空，其他空闲村民又接新补料，送达后 `woodcutter.inputs.wood` 达 10/8（容量 6）。
   - 修复：所有 `l.dest===b && l.kind===key` 的在途批次都计入占用量，直到送达/退回。
   - 回归：`T62.4`（抱起 carry 后房间仍为 4）。

2. **面粉总账漏计在途补料（`src/13-p2-food-types.js`）**
   - 问题：`p2.flour.total()` 只算全村库存+建筑缓存，补料从全村扣出后、送达前会短暂少算。
   - 修复：加入 `buildingInputIncomingTotal('flour')`；`T62.5` 校验 2+2+2=6。

3. **同会话读档后批次 `store` 指向旧建筑对象（`src/60-persistence-loop.js`）**
   - 问题：读档把 `old.store` 直接赋给恢复后的批次，旧对象不在新 `buildings` 数组中，长跑 10 年第 7 年出现 `lot.store stale` 及读档 `year6/7/8/9-refs` 差异。
   - 修复：`store===null` 保持中央堆场；旧对象按 `type/x/z` 找回新建筑实例，找不到则删除引用。
   - 回归：`T62.6`。

4. **面包房木柴会吃掉冬季取暖储备（`src/19-bakery.js`、`src/47-production-targets.js`）**
   - 问题：长跑 10 年在第 10 年冬末 `firewood=0`（`winterEmpty`）；面包房只判断 `firewood>=1`，没有复用 `productionTargets().firewood.target` 的住宅热负荷安全线。
   - 修复：新增 `bakeryFuelReady(reserveTarget)`，开岗/工作/作业中停产都要求扣掉本批 1 木柴后仍不低于取暖储备；`T46.1`/`T46.2`/`T62.2b` 的木柴夹具改为安全线口径，新增 `T46.4`。
   - 说明：长期夹具仍保持单劈柴场 + 面包房，不再需要额外加劈柴场掩盖问题。

5. **长期/等价底座补全**
   - `tests/longrun.mjs`：建造列表加入 `bakery`；容量检查改为 `food + totalFlour(全村+缓存+在途) <= foodCap()`；逐 tick 检查 `l.dest` 无悬空、`b.inputs` 非负有限且不超过 `buildingBuffers[type].capacity`；读档/引用检查含 `l.dest`。
   - `tests/equivalence.mjs`：地面批次投影补 `dest/destKey`，建筑投影补 `inputs`。
   - `tests/challenge_golden.json`：修复在途补料计数会改变精确时序，按显式 `--update-challenge-golden` 刷新 seed 11/3/19 的粮情/损耗/工时/木材字段；胜负与存活字段未变。

### 第二轮验证结果

- `node tests/core.mjs`：464/464 passed。
- `node tests/core.mjs --longrun --years=1,5,10`：三档全 PASS，`diffs:0`、`loadDiffs:0`，含面包房与本地缓存不变量。
- `node tests/budget.mjs`：3/3 hard gates passed（2 个既有体积 WARN）。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok, 0 bad, pageerrors: []。
- `python3 tests/inspect_browser.py`、`python3 tests/quick_panels.py`：通过。
- 独立脚本：event_catalog / family_r4 / frost_r5 / housing_r3 / market_r4 / market_r5 / people_r5 / r8_jobs / school_r4 / trade_r5 全部通过（学校夹具已由远端提交修复）。

### 第二轮遗留风险（未在本轮改契约）

- `docs/production-line-design-analysis.md` 的 P0-1（无面包房时水磨仍磨面粉）、P0-4（劈柴场本地木材缓存绕过工具订单木材预留）仍未修，前者影响挑战/教学经济，后者是 `9e82d48` 新引入的订单预留风险，均需单独确认后改。
- `tests/audit.py` 全量浏览器审计仍超过 260 秒且含 s20/s21/s33/s34 既有漂移/404 噪声，本轮用 core + longrun + budget + align + inspect + quick 做门禁。

## 复现

```bash
cd /home/user/frosthold/_worktrees/play-main
node build.mjs
node tests/core.mjs
node tests/core.mjs --longrun --years=1,5,10
node tests/budget.mjs
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
```
