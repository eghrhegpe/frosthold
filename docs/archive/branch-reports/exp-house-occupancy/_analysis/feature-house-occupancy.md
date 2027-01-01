# P1-1「住房入住语义」功能评估

**一句话结论：推荐进入下一轮，但只做“床位/入住关系 + 增长阻断原因 + 存档迁移”的最小闭环；它是可解释性补丁，不是家庭、生育或年龄系统，也不会显著增加空间选址深度。**

## ① 具体新增/替换什么

### 1. 数据模型：民居计数 + 村民所属床位键

建议采用 **民居 `occupants` 计数 + 村民 `homeHouseKey`**，不存完整村民 id 列表。计数用于 HUD/建筑卡，key 用于减员、拆房和读档后精确释放。

| 位置 | 函数/字段 | 建议改动 |
|---|---|---|
| `src/30-bootstrap-input.js:2` | `seedBuild(type,x,z)` | 初始化 `occupants: type === 'house' || type === 'hall' ? 0 : undefined`。议事厅只作为现有 `5` 个初始安置名额的承载对象，不把它伪装成民居。 |
| `src/20-villagers.js:32` | `makeVillager(i)` 返回对象 | 新增 `homeHouseKey:null`。**不要复用 `homeX/homeZ`**：后者当前是出生/空闲行走点（`src/20-villagers.js:72-74`），不是住房归属。 |
| `src/20-villagers.js:73-74` | 新增 `houseKey(b)`、`housingSlots()`、`assignHome(v)`、`releaseHome(v)`、`reassignDisplacedHomes(keys)`；`spawnVillager()` 末尾调用 `assignHome(v)` | `houseKey(b)=`${b.x},${b.z}``（存档不持久化随机 `b.id`，读档时 `src/60-persistence-loop.js:8` 会重新生成 `id`，坐标稳定）。候选床位包含：议事厅基础名额 5、每栋完工民居 3 个床位；按“已入住最少，同量时距村民最近，再按 x/z 稳定排序”选择。`b.occupants++`，并写 `v.homeHouseKey`。 |
| `src/20-villagers.js:75-77` | `removeLastVillager()` | 在 `villagers.pop()` 前调用 `releaseHome(v)`：按 `v.homeHouseKey` 找到议事厅或民居，`occupants=max(0, occupants-1)`，再清空 key。注意不能放进 `releaseVillager()`：`src/45-villager-ai.js:203` 的 `releaseVillager` 只释放工作岗位，换工作时不应退宿。 |
| `src/30-bootstrap-input.js:168-192` | 民居拆除按钮逻辑 | 保留现有容量硬保护；若拆除后人口仍不超过新 `popCap()`，则在建筑从 `buildings` 移除后把被拆民居的村民 bookkeeping 改派到其他空床位；若 `villagers.length > popCap()-3`，维持原阻断。若产品选择更严格的“有入住即禁拆”，则改为 `b.occupants>0` 直接阻断；但这会比旧逻辑更严格，需要在提交说明中写明。 |
| `src/35-hud.js:1` | `popCap()` | **公式保持不变**：`5 + 完工民居数 × 3`。床位常量 `3`、基础名额 `5` 可在新 helper 中以同值注释标明，暂不做常量抽取，避免把数值锁重构混进本卡。 |
| `src/35-hud.js:39` | `refreshHUD()` | 顶部人口仍显示 `villagers.length/popCap()`；给 `#pop` 加 `title`，例如 `民居入住 3/3 · 议事厅安置 5/5`。若顶栏允许，可在数字后加紧凑文本 `· 住 3/3`，但不建议拉长移动端顶栏。 |
| `src/70-pages.js:18-24` | `renderPage()` 总览人口卡 | 将 `<small>人口 / 住房容量</small>` 改为：`人口 / 住房容量 · 民居入住 ${houseOccupants()}/${houseBeds()}`；议事厅名额另显示 `议事厅安置 ${hallOccupants()}/5`。若民居数 >0，增加一行紧凑住房列表或在现有“生产与建设”外增加“住房”小节，逐栋显示 `民居 #i：入住 n/3`。 |
| `src/30-bootstrap-input.js:167` | `inspect(b)` | 完工民居的检查文本追加 ` · 入住 ${b.occupants||0}/3`，满员时追加 `（已满）`；施工中仍只显示进度，不显示入住。 |
| `src/50-world-step.js:36-40` | 自然增长条件 | 建议把复合条件抽成 `growthBlockReason()` / `populationGrowthReady()`，但**判定顺序、阈值、扣粮、30 秒安置、20 秒计时和 `popTimer<8` 重置全部不变**。 |
| `src/60-persistence-loop.js:2` | `save()` | 建筑白名单增加 `occupants`；存档顶层增加 `homeHouses: villagers.map(v=>v.homeHouseKey||null)`。 |
| `src/60-persistence-loop.js:8` | `load()` 建筑恢复 | 现有 `...b` 会把已保存的 `occupants` 带进新对象；但读档后应以 `homeHouses` 重新对账，避免计数漂移。 |
| `src/60-persistence-loop.js:15-19` | 人口补齐与 `p2.afterLoad` | 人口补齐、`readyTimes`、`farmPosts` 恢复后调用 `migrateHousingOccupancy()`；也可注册到 `p2.afterLoad`（钩子说明见 `src/11-p2-hooks.js:57-60`），但直接放在 load 末尾更直观。 |

### 2. 新村民分配规则

`spawnVillager()` 当前只把 `homeX/homeZ` 设为中央堆场附近的行走点（`src/20-villagers.js:74`）。新增分配应只写床位归属，不改变出生坐标、寻路、工作分配或 30 秒安置状态。

- 候选：议事厅基础名额 5；每栋 `progress===1` 的民居 3 床。
- 排序：`occupants` 升序 → 距新村民出生点距离升序 → `x,z` 稳定排序。
- 无空床位时不应该发生：自然增长已被 `villagers.length<popCap()` 拦截（`src/50-world-step.js:39`）。若旧档出现超容量人口，`homeHouseKey=null`，只保留人口、不删除村民。
- 民居完工时不自动搬迁旧村民；现有 `homeX/homeZ` 也不驱动回家行为。新民居的床位优先给之后生成的新居民。这是“床位记账”，不是真实家庭迁居。

### 3. 减员、拆房与读档回填

- **健康减员**：`src/15-p2-wellbeing.js:95` 调用 `removeLastVillager()`；在该函数内释放床位。
- **拆房**：
  1. 先保留旧硬条件：拆除完工民居后若 `villagers.length > popCap()-3`，阻止拆除（对应 `tests/core.mjs:869-878` 的 T4.5）。
  2. 若容量足够，先把被拆民居的 `occupants` 清零、把相关村民的 key 置空；建筑从 `buildings` 移除后，再把这些村民改派到其他空床位。
  3. 若选择“有入住即禁拆”的更严格策略，则不做改派；但要在 UI 明确“先建另一栋民居或等待减员”，并更新 T4.5 之外的旧档迁移预期。
- **读档**：
  1. 先恢复建筑和人口，再恢复 `homeHouses`。
  2. 若有 `homeHouses`：按村民下标恢复 key，并以 key 重新统计每栋 `occupants`；存档里的 `occupants` 仅作兜底。
  3. 若无 `homeHouses`（旧档）：先把议事厅 5 个基础名额按顺序填满，再按 `buildings` 存档顺序给完工民居依次填 `min(3, 剩余人口)`，同时写 `homeHouseKey`。这样初始 5 人不会被强行塞进不存在的民居；若旧档已有民居，前 5 人仍视为议事厅/初始安置，之后的人口按屋序回填。
  4. 超过总容量的遗留人口保留为无床位状态，不删人、不补容量。
  5. 若 `homeHouses` 长度与 `villagers.length` 不一致，按可恢复的下标对账，缺失项走旧档顺序回填，不能抛异常中断读档。

### 4. `popCap` 与增长三态

`popCap()` 仍为：

```js
5 + buildings.filter(b => b.type === 'house' && b.progress === 1).length * 3
```

证据：`src/35-hud.js:1`、总览页重复实现于 `src/70-pages.js:18`。本卡不改公式、食物阈值、健康阈值、扣粮、计时或减员间隔。

建议新增统一状态函数：

```js
function growthBlockReason() {
  if (villagers.length >= popCap())
    return { code: 'housing', text: `住房已满：${villagers.length}/${popCap()}，民居床位 ${houseOccupants()}/${houseBeds()}。完工新民居后才能继续增长。` };
  if (resources.food < 20)
    return { code: 'food', text: `存粮不足：当前 ${Math.floor(resources.food)}，增长需要至少 20 食物。` };
  if (!p2.wellbeing.allowsGrowth())
    return { code: 'health', text: `健康不足：当前 ${Math.round(resources.health ?? 85)}，需要健康达到 50。` };
  return { code: 'ready', text: '' };
}
```

三个条件的当前来源：

| 阻断态 | 判定来源 | 现有代码 |
|---|---|---|
| 满员/住房不足 | `villagers.length < popCap()` 取反 | `src/50-world-step.js:39`；`src/35-hud.js:1` |
| 食物不足 | `resources.food >= 20` 取反 | `src/50-world-step.js:39`；食物低量提示在 `src/70-pages.js:21` |
| 健康不足 | `p2.wellbeing.allowsGrowth()` → `resources.health >= 50` | `src/15-p2-wellbeing.js:23,87,103`；调用点 `src/50-world-step.js:39` |

总览页建议用一个增长阻断横幅替换/收敛现有分散提示：

- 满员：`⚠ 住房已满：8/8；民居入住 3/3。新建并完工民居后才能增长。`
- 缺粮：`⚠ 增长暂停：存粮 12/20，需要至少 20 食物；可增加农田、采集或减少消耗。`
- 健康低：`⚠ 增长暂停：健康 42/50，先恢复营养与健康。`
- 条件满足时不显示红色阻断；可保留现有安静状态，不新增打扰式 toast。

建筑检查卡文案：

- 施工中：`主体施工 · 62% · ...`（不显示入住）。
- 完工未满：`民居 · 入住 1/3`。
- 完工满员：`民居 · 入住 3/3（已满）`。

### 5. 需要补的守恒与场景断言

建议优先加到现有 `tests/core.mjs`，不新建长跑脚本：

1. **初始守恒**：新档 `villagers.length===5`；议事厅安置 5、民居入住 0、总床位分配数为 5；`popCap()===5`。
2. **生成分配**：民居完工且食物/健康满足后，新村民有有效 `homeHouseKey`；每栋 `occupants<=3`，所有 key 都能解析，`sum(occupants)===已分配村民数`。
3. **最少/最近顺序**：两栋空民居时，连续生成的前 3 人进入同一栋，之后进入另一栋；同负载时距离近的优先。
4. **减员释放**：健康减员后，被移除村民的 key 不残留，对应建筑 `occupants` 减 1，人口与入住总数同步。
5. **拆房保护/回填**：
   - 满员且拆后低于容量时，拆房被阻止，建筑仍在、计数不变（保留 T4.5，`tests/core.mjs:869-878`）。
   - 有空闲床位且允许拆房时，被拆民居清空，村民改派后总人口不变、无悬空 key、其他民居计数正确。
   - 空民居可正常拆除，`popCap` 下降且不影响其他村民归属。
6. **存档往返**：保存后读档，`occupants`、`homeHouses`、人口和 `popCap` 一致；连续两次保存/读档不重复累加。
7. **旧档迁移**：删除 `homeHouses` 与建筑 `occupants` 的旧档读入后，先填议事厅 5，再按建筑顺序每栋最多 3；人口、`popCap`、建筑数量不变，不抛异常。
8. **三态阻断**：
   - 满员且食物/健康达标：不生成，原因码为 `housing`。
   - 有空床位、食物 19、健康达标：不生成，原因码为 `food`。
   - 有空床位、食物充足、健康 49：不生成，原因码为 `health`；恢复到 50 且计时满足后可生成（现有 T10.3 已覆盖数值轨迹，`tests/core.mjs:1820-1847`）。
9. **golden 不变**：不改 `popCap`、食物/健康阈值、`popTimer`、扣粮和生成延迟；`tests/golden.json:1-44` 不应因新字段变化。若测试快照主动加入入住字段，应另设独立断言，不用 `--update-golden` 掩盖数值变化。

## ② 对「深度」的影响

主要是**可解释性和拆除/迁移账目的正确性**，不是新增长期策略深度。

玩家能看出“哪栋屋满了、为什么不增长、拆房会不会让人无家可归”，但当前仍没有家庭、生育、年龄、住房距离、居住舒适度或房屋等级差异。“建在哪”依然主要影响寻路/生产，不影响入住分配结果；最近优先只决定簿记归属，不产生搬家、通勤或居住后果。

因此它能减少“我明明建了房为什么还不涨”的误判，但不会让玩家产生“这间满了我该把新屋建在哪个位置”的真实空间决策。若未来要让选址有深度，需要把住房与工作地、食物配送、取暖或服务半径连接起来；那是另一个功能卡。

## ③ 对「易操作」的影响

**有直接改善，但前提是同时显示阻断原因，而不只是把 `5/8` 改成入住数。**

当前 `src/50-world-step.js:39` 把满员、食物、健康三个条件压在同一个 `if` 中；总览页只对食物低于 20 有红色提示（`src/70-pages.js:21`），健康不足和住房已满没有独立原因。玩家可能看到人口停在 5/5 或 8/8，却不知道是缺粮、健康低还是没建房。

落地后应能直接回答：

- “为什么不增长？”——满员/缺粮/健康低三选一。
- “这栋屋还能不能拆？”——检查卡显示入住数和拆除保护结果。
- “旧档里的人算住在哪？”——迁移后有可复核的床位归属。

只加 `occupants` 数字而不加阻断横幅，收益会明显打折。

## ④ 对「写实」的影响

语义从“全局容量数字”推进到“**居民与床位/民居的最小关联**”：

- 之前：`5+3×民居` 是聚合上限，`homeX/homeZ` 只用于出生点，民居没有住户关系（`docs/frosthold-vs-banished-analysis.md:28,42,62`；`_analysis/part-f-gap-analysis.md:57-61`）。
- 之后：每栋完工民居有 `n/3` 入住计数，减员、拆房、读档都有对应账目；旧档可按顺序回填。

但这**不是“一户一屋”的完整家庭语义**。每栋民居仍是 3 个床位，不代表一个家庭；没有婚姻、生育、儿童、年龄、性别、家庭库存、回家吃饭/取暖、住房升级或住户迁移。初始 5 人更准确的表述是“议事厅初始安置名额”，而不是“5 个家庭”。

本卡应避免文案写成“一户一屋”“家庭入住”“生儿育女”。建议统一叫“入住床位/入住人数”。家庭、生育、年龄仍按既有分析留到后续独立实验（`docs/frosthold-vs-banished-analysis.md:206`；`_analysis/part-f-gap-analysis.md:185`）。

## ⑤ 成本、风险与是否值得做

### 量级

**小 M（代码约 80–140 行，测试约 60–100 行）**。若只做总览读数和派生统计，是 S；但不做 key、释放、拆房和存档迁移，就不能称为“入住语义闭环”，且会留下计数漂移。

建议改动文件：

- `src/20-villagers.js`：分配/释放/迁移 helper，约 30–50 行。
- `src/30-bootstrap-input.js`：初始字段、检查文案、拆房回填，约 15–25 行。
- `src/35-hud.js`：床位统计、增长原因、top title，约 15–25 行。
- `src/50-world-step.js`：条件函数化（不改判定），约 5–10 行。
- `src/60-persistence-loop.js`：存档字段与旧档迁移，约 20–35 行。
- `src/70-pages.js`：总览横幅、人口卡和住房列表，约 20–35 行。
- `tests/core.mjs`：守恒、迁移、三态断言。

`src/15-p2-wellbeing.js` 预计不改逻辑，只读取既有 `allowsGrowth()`；`src/11-p2-hooks.js` 不需要新增 hook，除非实现者选择把迁移挂到 `p2.afterLoad`。

### golden / T6.2 风险

不改 `popCap`、食物阈值、健康阈值、扣粮、`popTimer`、生成延迟、随机序列和建筑成本，因此 T6.2 的脚本化人口、资源、建筑和状态轨迹应保持不变（`tests/core.mjs:941-998`；`tests/golden.json:1-44`）。

新增的 `occupants`、`homeHouseKey` 不属于当前 golden 快照字段；只要不把它们主动加入 `scriptedRun().golden`，就不需要更新 `golden.json`。若实现者选择把入住数纳入 golden，应单独评估是否属于有意的快照扩展，不能用 `--update-golden` 掩盖人口数值变化。

### 存档兼容风险

当前没有显式 `saveVersion`，旧档迁移依赖字段缺失探测和 `p2.afterLoad` 模式（`src/60-persistence-loop.js:3-8`、`src/15-p2-wellbeing.js:105-112`）。

主要风险：

1. 旧档没有真实住户关系，顺序回填只是启发式；它可能把居民映射到玩家记忆中并未居住的房屋。因此迁移结果应标记为“推断归属”，且不能因此删除人口或改变容量。
2. 若拆房策略从“容量不足才阻止”变成“有入住即阻止”，旧档迁移后可能出现新的拆除限制。建议优先保留旧容量保护，并在容量足够时改派床位；若采用严格禁拆，必须在验收中显式覆盖旧档。
3. `homeHouses` 与 `villagers.length` 不一致时不能崩档；应以可恢复下标对账，剩余 key 置空。
4. 存档只保存 `population`、`readyTimes`、`farmPosts`，不保存完整村民对象（`src/60-persistence-loop.js:2,15-19`），因此必须显式新增 `homeHouses`，不能假设 `v.homeHouseKey` 会随 `villagers` 自动序列化。

### 结论

**推荐进入下一轮，按“最小入住闭环 + 三态增长原因”实现；不推荐只做一个静态入住百分比。**

完成标准建议为：

1. 新档、生成、减员、拆房、读档后，`sum(occupants)` 与有效 `homeHouseKey` 数量一致，且每栋不超过 3、议事厅不超过 5。
2. 满员、食物 `<20`、健康 `<50` 三种状态分别有可自动断言的原因码和总览文案。
3. 旧档无 `homeHouses/occupants` 时可按“议事厅 5 → 民居按存档顺序每栋 3”迁移，人口和容量不变。
4. T4.5 拆房保护与 T10.3 健康门控继续通过；`node build.mjs` 与 `node tests/core.mjs` 全绿，`golden.json` 不被修改。
5. 真机/浏览器抽帧检查总览页、民居检查卡和三种阻断横幅；不跑 10 年/500 人/多 seed/长跑，不引入家庭、生育、年龄。

## 原型记录

**未做原型。** 原因：本卡的最小闭环至少横跨生成分配、减员释放、拆房回填、存档字段与读档迁移；限定只改 1 个 `src` 文件时，HUD 派生计数无法保证释放和迁移守恒，容易形成“看起来有入住数、实际不闭环”的伪原型。设计已收敛到上述文件、函数和验收断言，建议下一轮直接按 TDD 实现。

## 证据引用

- `docs/frosthold-vs-banished-analysis.md:28`：住房没有真实住户关系，人口是容量+全局计时。
- `docs/frosthold-vs-banished-analysis.md:42`：`homeX/homeZ` 只写不读，住房不绑定家庭。
- `docs/frosthold-vs-banished-analysis.md:62`：初始 5 人、`5+3×完工民居`、食物 20、健康 50、20 秒/10 粮。
- `docs/frosthold-vs-banished-analysis.md:88`：0 民居时开局即满员，默认静置不增长。
- `docs/frosthold-vs-banished-analysis.md:178-179`：全局标量无法归因，住房封顶后缺少新决策。
- `docs/frosthold-vs-banished-analysis.md:230-234`：P1-1 范围为最小入住字段、已入住/容量展示、增长失败原因显式化。
- `_analysis/part-f-gap-analysis.md:52-61`：人口社会现状、缺住房关联、更简单替代与投入判断。
- `_analysis/part-f-gap-analysis.md:174-185`：不先做完整家庭/生育；住房占用+增长门槛是替代方案。
- `_analysis/part-f-gap-analysis.md:235-239`：P1-1 验收：建房/拆除/读档一致，三种阻断可测，不引入家庭生育。
- `src/35-hud.js:1`：`popCap()` 公式。
- `src/35-hud.js:39`：顶部人口 HUD 与食物低量样式。
- `src/50-world-step.js:27-29`：全局食物/柴消耗与健康步进。
- `src/50-world-step.js:36-40`：增长条件、扣粮、生成、计时重置与健康减员衔接。
- `src/20-villagers.js:29-32`：村民对象字段，含 `homeX/homeZ`。
- `src/20-villagers.js:72-74`：出生/空闲点与 `spawnVillager()`。
- `src/20-villagers.js:75-77`：`removeLastVillager()`。
- `src/45-villager-ai.js:203`：`releaseVillager()` 只释放岗位。
- `src/45-villager-ai.js:356`：民居完工提示。
- `src/30-bootstrap-input.js:2-9`：议事厅/初始建筑与初始 5 名村民。
- `src/30-bootstrap-input.js:167`：建筑检查卡文本。
- `src/30-bootstrap-input.js:168-192`：民居拆除容量保护、资源返还与建筑移除。
- `src/60-persistence-loop.js:2`：存档字段白名单。
- `src/60-persistence-loop.js:3-8`：旧档读取、资源迁移与建筑重建。
- `src/60-persistence-loop.js:15-19`：人口补齐、村民字段恢复与 `p2.afterLoad`。
- `src/70-pages.js:18-24`：总览容量、低粮横幅、人口卡与建筑列表。
- `src/11-p2-hooks.js:57-60`：`p2.afterLoad` 旧档回填模式。
- `src/15-p2-wellbeing.js:23-25`：健康增长/流失阈值。
- `src/15-p2-wellbeing.js:87-97`：`allowsGrowth()` 与健康减员。
- `tests/core.mjs:869-878`：T4.5 满员民居拆除保护。
- `tests/core.mjs:941-998`：T6 golden 快照比较范围。
- `tests/core.mjs:1820-1847`：T10.3 健康门控、食物消耗与减员。
- `tests/golden.json:1-44`：当前 golden 只记录聚合状态和村民状态，不含入住字段。
