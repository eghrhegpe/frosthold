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
- 水磨和手磨只有在“原粮高于安全储备、且面粉未达到缓冲目标”时才派工；面粉缓冲当前为 12。
- 面包房目标沿用 `bakeryTarget() = min(foodCap(), max(48, pop × 6))`，按即食口粮（原粮 + 面包 + 在途面包）判断是否继续开岗。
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

## 实际结果

- `node build.mjs`：通过，重建 `frosthold-threejs.html`。
- `node tests/core.mjs`：`437/437 passed`，包含新增 T47 / T47.2 旧档迁移测试，并在合并最新 main 后把 T51–T60 资源账户测试同步到三层语义。
- 浏览器场景 `python3 tests/audit.py frosthold-threejs.html s36`：`7/7 passed`，覆盖面包房解锁、付费施工、水磨→独立面粉→面包链、目标停产、检视/总览/生产管理文案、截图、存读档。
- `node tests/budget.mjs`：3/3 硬门槛通过（HTML 体积 642,913 B，有既有体积提示）。
- `python3 tests/check_align.py frosthold-threejs.html`：31 项对齐全部通过，无页面错误。
- `tests/golden.json`、`tests/challenge_golden.json` 已更新到新经济基线。

## 重点审查位置

1. `src/13-p2-food-types.js`：三层结构、`afterLoad` 旧档迁移、粮仓 `rawGrain` 同时进入物理库存和可食账本。
2. `src/42-harvest.js`：`flour` 独立入库、原粮计 `deliveries.rawGrain`、`finishLot` 批次结算可加总不变量。
3. `src/49-economy.js`：安全储备、面粉缓冲、水磨/手磨派工与面包房目标。
4. `src/19-bakery.js`：面包独立入账、目标停产、缺面粉/缺木柴原因展示。
5. `src/60-persistence-loop.js` / `src/71-runtime-snapshot.js`：三层字段存读与快照。
6. `tests/core.mjs`、`tests/scenarios/s36_bakery.py`：新契约与旧契约改写。

## 已知限制与后续

- 面粉缓冲 12、安全储备公式/下限 12 是本轮工程假设，尚未逐值拍定。
- 面包作为第五个可食品类，但营养仍为四维：`p2NutritionKindStock` 将面包计入 `grain` 覆盖与市集多样性，均值仍除以 4。
- 挑战/教学当前没有面包房计划：手磨会先填满面粉缓冲，导致水磨建成后无派工（`bestWater=0`）；挑战仍可通关。是否为挑战/教学增加面包房或调整水磨计划尚未决定。
- 旧浏览器场景 `s21/s24/s27` 的页面读取基于重构前的完整总览 DOM，当前处在既有快速面板路由形态，相关失败沿用分支基线问题；本轮只重写了直接覆盖新经济的 `s36`。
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
