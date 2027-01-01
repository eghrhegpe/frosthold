# 三层食品经济：原粮、面粉、面包

## 问题

此前 `grain` 同时承担“可食用口粮”和“水磨加工原料”两种角色，面包只作为 `foodTypes.grain` 的增产来源，导致：

- 居民直接食用原粮与水磨争抢同一库存，没有安全储备判断；
- 面包无法独立统计库存、在途、交付和消费，只能靠 `breadStock` 之类的来源标记补丁；
- 存档中的旧 `rawGrain` / `breadStock` 与唯一可食账本可能重复计数；
- 生产目标把面粉/加工品混入口粮判断，面包房停产的依据不清晰。

## 解决方式

### 三层资源语义

| 层 | 资源字段 | 来源 | 可直接食用 | 说明 |
|---|---|---|---|---|
| 1 | `resources.foodTypes.grain` | 农田收获 | 是 | 居民基础口粮，也是水磨/手磨的唯一原料 |
| 2 | `resources.flour` | 水磨 / 手磨 | 否 | 专用中间产物，只用于面包房，不进入即食统计 |
| 3 | `resources.foodTypes.bread` | 面包房 | 是 | 独立库存、独立批次、独立交付统计 |

统一即食口粮口径为：

\[
\text{即食口粮} = \text{原粮} + \text{面包}
\]

面粉不参与该计算，也不进入居民进食判定。

### 生产目标与安全储备

- `readyFoodReserve() = max(12, pop × 8.01 × 0.5)`，当前 5 人时为 20.025。
- `millableGrain() = min(foodTypes.grain, resources.food - readyFoodReserve())`。
- 水磨和手磨只有在“原粮高于安全储备、且面粉未达到缓冲目标”时才派工。面粉缓冲目标由 `flourBufferTarget()` 统一给出：没有已完工且启用（`active !== false`）的面包房时为 0，不磨面粉、不补料、手动磨粉也不启动；有启用面包房时恢复为 12（2 批 × 6，与 `waterInputBuffer`、`BUILDING_BUFFERS.mill.capacity` 一致）。原粮因此留在可食账本。
- 面包房目标沿用 `bakeryTarget() = min(foodCap(), max(48, pop × 6))`，按即食口粮（原粮 + 面包 + 在途面包）判断是否继续开岗；面包房定位为“缺粮应急加工”（方案 A）：原粮优先直接食用，面包房只在即食口粮目标未满足时启动。
- `flourBufferTarget()` 按实际缺口自适应：把已承诺面粉/机内原粮全部烤成面包后的投影若已达到 `bakeryTarget()`，不再新磨（返回当前已承诺量，让已进机/在途的原粮走完）；仍缺粮时按净缺口换算所需面粉并封顶 12，且随 `flourCommitted()` 一起推进，避免“越磨越缺”的追赶循环。
- 水磨批次 6 原粮 → 6 面粉；手磨批次 2 原粮 → 2 面粉；面包房 `2 面粉 + 1 木柴 → 3 面包`（当前版本平衡参数，保留可调）。

### 账本与迁移

- 批次类型扩展为 `flour`，入库走独立 `resources.flour`，交付记 `deliveries.flour`。
- 原粮入库进入 `foodTypes.grain`，但交付单独累计 `deliveries.rawGrain`，不同时记入 `deliveries.food`，保证批次结算各键增量之和等于交付总量。
- 面包批次通过 `foodTypes.bread` 入库，交付累计 `deliveries.food`。
- 读档迁移：
  - 旧四键 `foodTypes`（无 `bread`）仍按完整键迁移，保留原粮、蔬菜、蛋白、水果细分；
  - 旧 `store.rawGrain` 同时并入物理库存与 `resources.foodTypes.grain` 后删除；
  - 旧 `breadStock` 并入 `resources.foodTypes.bread` 后删除；
  - 旧在途 `rawGrain` 批次归为 `foodKind: grain` 并进入原粮账本；面包房在途批次保持独立面包账本。

## 建筑本地缓存（T62 原型）

为避免“整村库存瞬间贴到机器上”的虚空仓库，生产建筑现在有自己的主原料输入缓存与门口成品等待上限。缓存里的每一单位都计入实体库存和全局仓容：

| 建筑 | 主原料缓存 | 批次数 | 燃料/辅料缓存 | 成品等待上限 |
| --- | --- | --- | --- | --- |
| 水磨 mill | 原粮 12（沿用 `millGrain`） | 2 批（每批 6） | 无 | 2 批 |
| 面包房 bakery | 面粉 8 | 4 批（每批 2） | 木柴 4（2 批次，每批 2 柴） | 2 批 |
| 铁匠铺 blacksmith | 铁矿石 8 | 4 批（每批 2） | 木材 2（1 批次，每批 2 木） | 2 批 |
| 裁缝铺 tailor | 皮革 4 | 2 批（每批 2） | 无 | 2 批 |
| 劈柴场 woodcutter | 木材 6 | 3 批（每批 2） | 无 | 2 批 |
| 采集类 gather / hunter / mine / stonePit | 无 | 0 | 无 | 2 批 |

- 补料由空闲村民执行 `refill` / `supply` 任务：从粮仓或中央堆场挑一个真实有货的来源点，批次带 `dest` 与 `destKey` 在途，送达后直接进入 `building.inputs[key]`；建筑被拆则批次退回全村库存。
- 面粉总账 `p2.flour.total()` = 全村 `resources.flour` + 所有建筑本地缓存 + 在途补料预留；`storageRoom()` 与 `p2.flour.add` / `p2.food.add` 都扣除建筑缓存，所以缓存不会突破 270 仓容。木材/矿石/皮革直接从全村库存扣出，补料途中同样占原库存或预留。
- 生产开工前检查本地至少 1 批主原料、1 单位燃料/辅料和成品未达 `outputWait`；扣料只扣本地缓存，不重复扣全村库存。面包房每批扣本地 2 面粉 + 1 木柴；铁匠铺每件扣本地 2 矿 + 1 木材。全表检查通过后才一起扣，避免木材不足时白扣矿石。
- 在途补料（含搬运工已拿起但尚未送达的批次）始终占目标缓存容量，防止多人同时看到空位而超送；`fuelStockIncludingTransit()` 计入建筑木柴缓存，木柴生产目标不会因局部缓存而重复超产。
- 存档保存各建筑 `inputs`，地面补料批次保存 `destId`/`destType` 并在读档时按稳定建筑 ID 恢复目的建筑（缺 `destId` 的旧档按 `destSite` 坐标兜底）；拆除建筑时本地缓存作为地面批次退还。
- 面粉总账 `p2.flour.total()` 包含在途补料批次，补料途中面粉既不消失也不重复（T62.5）；同会话读档后批次的 `store` 引用会重绑到新建筑实例（T62.6）。
- 面包房已加燃料安全线：本地有柴且总木柴扣掉本批 1 柴后仍不低于 `productionTargets().firewood.target`（冬季取暖储备）才开岗/工作（T46.4）；面包房补料也不会把全村木柴搬到低于取暖储备，本地柴垛消耗不减少全村取暖库存。
- 参考依据：Anno 1800 工厂成品仓约等于 8/4/2/1 批（产量越快批数越少），模组输入仓常见 3–6 批、输出 4–6 批；Banished 没有建筑级输入缓存，物资放在料堆/仓库/集市。Frosthold 取连续加工输入 4–6 批、成品 2–4 批的折中，并按单建筑加工节奏微调为上表。

## 住宅冬季柴垛（T64 原型）

生产建筑本地缓存之后，住宅（house / stoneHouse / hall / dorm）也在秋冬把木柴搬进自己门口的真实柴垛，冬季逐栋只烧本地柴，不再从全村库存虚空扣柴：

| 住宅 | 热负荷 | 柴垛容量（2 柴整数批） | 整冬满载约耗 |
| --- | --- | --- | --- |
| 议事厅 hall | 0.06/秒（5 人） | 6（3 批） | 5.4 |
| 木屋 house | 0.036/秒（3 人） | 4（2 批） | 3.24 |
| 石基住宅 stoneHouse | 0.036×0.6/秒 | 2（1 批） | 1.94 |
| 宿舍 dorm | 0.048/秒 | 6（3 批） | 4.32 |

- 容量口径：`residentialFuelCapacity(b)` = `ceil(heatBase × insulation × 90 / 2) × 2`，即整冬热负荷向上取到 2 柴批次；`HEAT_RESIDENTIAL_TYPES`、`isResidentialHeatBuilding` 与容量函数统一放在 `src/10-defs-buildings.js`。
- 补料只在秋（`seasonIndex=2`）、冬（`3`）对已完工、启用、`occupants>0` 且热负荷>0 的住宅开放；空置住宅不补柴。秋季一次补到容量；冬季只按“本冬剩余热负荷”向上取 2 的倍数作为目标，避免整冬每烧 2 柴就反复往返。
- 每批 2 柴由空闲村民执行 `heating` 任务，通过 `offerBuildingInputLot` 从中央堆场扣出真实库存，批次带 `dest` 在途并占住宅容量，送达进入 `b.inputs.firewood`；`heating` 排在施工/磨坊/补料/紧急/生产/供应/搬运之后，不抢秋收劳动力。拆除住宅时本地柴垛按地面木柴批次退回。
- 冬季燃耗逐栋结算：每栋已入住住宅只扣自己的 `inputs.firewood`（`min(本地, rate×dt)`），不跨屋借柴；空置住宅的存柴不燃耗。若本地柴垛烧空，缺口才从全村库存应急兜底（和旧口径一致，不让“空柴垛=免费取暖”）；无家可归者仍按 0.012 柴/人·秒从全村兜底。
- 取暖总池 `firewoodHousingStock()` = 全村库存 + 已入住且完工启用的住宅本地柴垛 + 送往这些住宅的在途柴批；不含空置住宅存柴与生产建筑本地柴。幸福/冷冬/断柴告警/目标/低柴提示与 `longrun` 的 `winterEmpty` 都改用它；面包房安全线与补料仍要求取暖总池不低于 `productionTargets().firewood.target`，而住宅补柴因为只是把柴从全村挪到已入住柴垛，不降低取暖总池，不占储备线。
- 存档沿用建筑 `inputs` 与稳定 `destId` 重绑机制（旧档缺 `destId` 时按 `destSite` 兜底），旧档缺 `inputs.firewood` 按 0 处理；检视面板显示 `柴垛 x/y · 整冬约需 z`。

## 实际结果

- `node build.mjs`：通过，重建 `frosthold-threejs.html`。
- `node tests/core.mjs`：`473/473 passed`（含建筑缓存 T62.1–T62.11、住宅柴垛 T64.1–T64.5、取暖总池口径适配 T8.2/T9.4 与更新后的五年挑战基线）。
- 浏览器完整场景审计 `python3 tests/audit.py frosthold-threejs.html`（不指定场景，共 34 个场景）：P1-1 落地后 **253/254 passed，耗时 289.7s**；唯一失败是既有随机夹具 S1.5（初始村民偶尔落在大厅 footprint 内，单独复跑 s1 三次 1 过 2 败，与本轮面粉目标改动无关），面包房 s36 场景全部通过；s21/s24/s27 等旧场景保持通过。
- `node tests/budget.mjs`：3/3 硬门槛通过（HTML 与 src 一致，有既有体积提示）。
- `python3 tests/check_align.py frosthold-threejs.html`：31 项对齐全部通过，无页面错误。
- `tests/golden.json`、`tests/challenge_golden.json` 已更新到新经济基线；五年挑战种子 3/11/19 均保持 `pop 20 / tools 6 / won true / challenge true`（`lost` 分别为 1/4/1，`food` 分别为 140.9/116.9/134.9）。
- `node tests/core.mjs --longrun --years=1,5,10`：三档 PASS，`diffs:0`、`loadDiffs:0`，`winterEmpty:null` 且住宅柴垛不超过容量（长期夹具含面包房与两座木屋）。

## 重点审查位置

1. `src/13-p2-food-types.js`：三层结构、`afterLoad` 旧档迁移、粮仓 `rawGrain` 同时进入物理库存和可食账本。
2. `src/12c-building-buffers.js`：建筑主原料与燃料缓存表、在途占容量、木柴补料不侵占取暖储备。
3. `src/42-harvest.js`：`flour` 独立入库、原粮计 `deliveries.rawGrain`、`finishLot` 批次结算可加总不变量。
4. `src/49-economy.js`：安全储备、面粉缓冲、水磨/手磨派工与面包房目标。
5. `src/19-bakery.js` / `src/47-production-targets.js`：面包独立入账、目标停产、本地木柴缓存与取暖安全线。
6. `src/60-persistence-loop.js` / `src/71-runtime-snapshot.js`：三层字段与建筑本地缓存存读、读档重绑。
7. `tests/core.mjs`、`tests/scenarios/s36_bakery.py`：新契约与旧契约改写。

## 已知限制与后续

- 面粉缓冲 12、安全储备公式/下限 12 是本轮工程假设，尚未逐值拍定；P1-1 的缺口换算按当前配方「2 面粉→3 面包（净增 1 份即食）」计算，若以后调整面包配方需同步更新公式与 T62.10/T62.11。
- 面包作为第五个可食品类，但营养仍为四维：`p2NutritionKindStock` 将面包计入 `grain` 覆盖与市集多样性，均值仍除以 4。
- 挑战/教学不把水磨/面包房列为建议步骤：原粮入库即可直接食用，面包链是可选加工（无启用面包房时 `flourBufferTarget()=0`，手磨/水磨不磨粉）。建造阶段把粮仓、水磨、面包房一起放在阶段 2「储藏与加工」解锁，避免水磨单独出现却无面包房配套；挑战 golden 已按移除水磨步骤后的基线更新。
- 地面未认领成品批次不计入 `foodCap()`，定位为每栋建筑最多 2 批的“建筑生产暂存区”；农田季节性待运继续豁免。暂不改为全局仓容，避免“仓满 → 无法入库 → 暂存满 → 停产”的死循环。
- 旧浏览器场景 `s21/s24/s27` 已在本次完整审计中全部通过（254/254）；后续若调整总览 DOM，仍需同步维护这些场景的页面读取契约。
- 已合并最新主线（含豆类作物、世界实体身份与 T51–T61 资源/存档/随机压力测试），Food 构成行文案沿用主线的「肉类」标签。
- 本轮不包含幸福度、贸易、居民阶层系统。

## 复现

```bash
cd /home/user/frosthold
node build.mjs
node tests/core.mjs
node tests/budget.mjs
python3 tests/check_align.py frosthold-threejs.html
python3 tests/audit.py frosthold-threejs.html s36
```

更新基线（仅在确认经济契约有意变化时）：

```bash
node tests/core.mjs --update-golden --update-challenge-golden
```
