# 世界实体第三阶段交接：稳定树木身份、第二树种与鹿群区域种群

状态：首版已实现并纳入核心回归（合并最新 main 后 446/446）。仍不做 ECS / WorldEntity 基类 / 统一对象注册表 / 动物个体 AI。

## 改动清单

### 1. 树木稳定身份与渲染槽位分离（`src/00-scene.js`、`src/45-villager-ai.js`、`src/60-persistence-loop.js`）
- `TreeRecord` 增加显式 `id / species / cell / x / z / s / ageSeasons / health / state / planted / renderSlot`；运行时 `treeById` 仅作派生索引。
- 所有树实例写入/隐藏/高亮改为 `record.renderSlot`；新增 `repackTreeRenderSlots(order)`，重排渲染槽位只改 `renderSlot`，不改 `treeId`、坐标、任务或建筑清障引用。
- `plantedTreeSlot(cell, species)` 使用持久化递增 `treeIdSeq` 分配稳定 ID，不再依赖数组长度推导身份。
- 新存档写入 `trees` + `treeIdSeq`，不再写 `removedForest/stumps/saplings/plantedTrees` 旧集合；读档阶段 1 校验树 ID 唯一且地形格有效、阶段 2 恢复 `removedForest/stumps/saplings` 派生状态并重建渲染槽位。
- 旧档（无 `d.trees`）仍走一次性迁移：按旧下标保留原生树 ID、按 `plantedTrees` 顺序补种、把旧集合映射为 `TreeRecord.state/growLeft`；迁移后下一次保存只写 `trees`。
- `lumberWork` 补种/采伐、`growForest`、`removeTreeInstance` 同步更新 `TreeRecord.state`，删除后旧集合与记录状态一致。

### 2. 第二树种：松树（`src/00-scene.js`、`src/45-villager-ai.js`）
- 轻量 `treeSpecies`：橡树 `saplingSeasons=6, lumberYield=4`；松树 `saplingSeasons=4, lumberYield=5, scale=1.12`。
- 护林小屋可通过 `b.plantSpecies='pine'` 指定补种树种（首版单区域单树种，未加 UI）；松树树苗按 4 季长成，采伐通过 `treeLumberYield(record)` 走既有 `dropGoods → 地面批次 → 搬运 → 仓储`。
- 松树 `species` 随 `trees` 存档/读档保持。

### 3. 鹿群区域种群（`src/14b-wildlife.js`、`src/14-p2-hunter.js`、`src/05-scenario.js`、`src/50-world-step.js`、`src/60-persistence-loop.js`）
- `HerdRecord {id, species, habitatCellKeys, population, adults, juveniles, foodReserve, health, lastUpdatedSeason}`；`herds` 为唯一来源，`herdById` 运行时派生；`herdIdSeq`、`wildlifeLedger {births, deaths, harvests}` 持久化。
- 场景开关 `SCENARIO.features.wildlife` 默认 `false`，不改变旧自由经营/五年挑战的狩猎林食口径、golden 与策略曲线。开启后 `ensureWildlife()` 按地图固定森林/草地邻域生成 1 个鹿群区域（栖息地格 key 数组）。
- `advanceWildlifeSeason()` 仅在换季按确定性规则推进承载量、繁殖/死亡与食物储备；`harvestWildlife(b, requested)` 选最近可猎区域、扣减 1 头并返回蛋白/皮革，狩猎小屋开启开关时经既有 `dropGoods(v,b,'hunter',amount,leather)` 进入既有物流链，不再扣森林林食额度。
- 表现层只提供 `herdRepresentativeSlots(herd, max=6)` 抽取代表槽位，不参与模拟；首版尚未创建 3D 鹿模型或镜头驱动表现。
- 存档读写 `herds/herdIdSeq/wildlifeLedger`；读档阶段 1 校验鹿群 ID 唯一与栖息地有效，阶段 2 恢复并重建 `herdById`；旧档无 `herds` 时按场景开关决定是否初始化，不重复生成。

## 测试结果（2026-12-31，构建基于当前分支）
- `node tests/core.mjs`：**446/446 passed**，334 fresh sims，约 130 s（含合并 main 新测试与 PHASE3 新增 11 条）
  - TREE3：槽位重排不改 `treeId`/坐标；旧档迁移与只写 `trees`；5 次存读稳定；橡/松树差异；松树 4 季长成、存读保持、采伐产出 5×倍率木材批次。
  - HERD：默认关闭且存档 `herds=[]`；开启生成区域种群；代表槽位 6/2 不改记录；狩猎扣 1 头并走 `dropGoods`；换季种群守恒；存读保持且不重复生成。
- `node tests/budget.mjs`：3/3 硬门禁通过；2 个体积 WARN（仅提示）：`src/*.js 608,885/455,000 B`、构建 HTML `657,445/490,000 B`。
- `python3 tests/check_align.py frosthold-threejs.html`：31 ok, 0 bad, pageerrors: []。
- `python3 tests/inspect_browser.py`：PASS（1360/360/320）。
- `python3 tests/quick_panels.py`：PASS（mobile management）。

## 未解决风险与后续
- 鹿群 `wildlife` 默认关闭，尚无场景入口/UI 开关与 3D 鹿表现；`herdRepresentativeSlots` 只是表现层接口占位，需后续在真实场景中启用并补视觉验收。
- 护林小屋 `plantSpecies` 没有 UI，只有数据字段；混交林、按区域多树种配置未做。
- 树木数组仍按 ID 顺序存放记录（删除不压缩），`treeById` 是派生 Map；后续如要稀疏 ID 存档需扩展读档校验。
- 体积 WARN 继续存在；`--first30 --all` 的 `dry+cold+lost` 断言和 `audit.py s33/s34` 的 `__frost-report` 404 噪声是既有基线问题，本轮未新增修复。
- 未改任何旧 golden/策略曲线；默认场景没有偷偷开启鹿群产出。

## 复现方式
```bash
cd /home/user/frosthold/_worktrees/p1-port   # 或合并后的 main 工作树
node build.mjs
node tests/core.mjs
node tests/budget.mjs
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
# 静态服务器试玩：
python3 -m http.server 8000
# 打开 http://localhost:8000/frosthold-threejs.html
```
