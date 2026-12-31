# 世界实体身份修复与第二种作物（豆类）交接

工作树：`/home/user/frosthold/_worktrees/p1-port`，分支 `exp/p1-port`。
本轮起点：已把之前通过验收的 P1-port 与最新 `origin/main@fe45ecb` 合并（合并提交 `4cc72c6`，核心回归 `388/388`），快进推送进 `origin/main`。随后在同一工作树完成身份完整性修复与豆类垂直切片。

## 一、改动清单

### 1. 身份完整性修复（第一交付）
- `src/10-defs-buildings.js`
  - 新增 `nextBuildingId()`：新建建筑和初始建筑从当前最大有限 ID 递增，不再依赖 `Date.now()+Math.random()` 的碰撞概率。
  - 新增 `ensureUniqueBuildingIds()` 与只读校验 `buildingIdsUnique()`：读档预验证阶段统一修复缺失/重复建筑 ID。
- `src/16-fields.js`
  - `migrateField()` 展开旧 `farm` 时，只有第一格继承旧 ID；其余格先置空 ID，由读档预验证统一分配唯一 ID，避免九格 plot 共享同一身份。
  - `rebuildPlots()` 保持原有按连通片继承劳动力/暂停/优先级行为；`sharePlan()` 同时把当前作物品种同步到整片田。
- `src/60-persistence-loop.js`
  - 读档阶段 1 在构造任何运行时对象前执行 `ensureUniqueBuildingIds()` 与 `ensureUniqueCropBatchIds()`，并分别用 `buildingIdsUnique()`/`cropBatchIdsUnique()` 校验；已有旧档中已经重复的 plot ID 会自动修复，旧作物批次缺 `batchId` 时补发唯一 ID。
  - `save()` 写入 `cropBatchSeq`，读档阶段 2 以 `max(保存值, 现有最大批次 ID)` 恢复序号，避免新播种复用旧批次身份。
  - `v.job` 重绑优先按 `type + x + z` 匹配地块，再回退 ID；修复旧农田复制 ID 时可能绑定到错误地块的问题。
  - 建筑存档白名单加入 `crop`（田间品种选择持久化）。
- `src/30-bootstrap-input.js`：`seedBuild()` 接入统一 ID 分配。
- `tests/core.mjs`：新增两条 `IDENTITY` 测试，覆盖旧农田展开唯一 ID、存读稳定、已保存重复 ID 自动修复且坐标顺序不变。

### 2. 第二种作物：豆类完整垂直切片（第二交付）
- `src/16-fields.js`
  - `cropDefinitions` 增加 `beans`：`label=豆类`、`goods='food'`、`foodKind='vegetable'`、`yield=5`、`maturity=72`、`growth=[0,1,.25,0]`（夏季成熟），并带独立生长阶段和配色。
  - `sowBed()` 按地块 `b.crop`（缺省大麦）播种，不再固定写 `barley`；`fieldCropId/fieldCropDefinition/fieldCropLabel` 提供统一读取。
  - 每个在田作物批次拥有独立 `batchId`（`cropBatchSeq` 持久化递增，不复用建筑 ID），存读时预验证修复缺失/重复批次 ID；测试确认九格批次 ID 各自唯一且跨存读稳定。
  - 秋季农事窗口按在田作物定义推导；混合田取最短窗口保守估算；默认全大麦数值不变。
  - `plotOutlook` 按实际计划作物汇总产量，并返回 `yieldLabel`（默认仍显示“原粮”，豆类显示“食物”）。
- `src/42-harvest.js`、`src/45-villager-ai.js`
  - `dropGoods()` 增加可选 `foodKind` 参数，收割按 `fieldCrop.foodKind` 写入地面批次，不再经 `p2.food.kindFor(v)` 一律判成谷物。
  - 豆类收割产出 `kind='food', foodKind='vegetable'`，走既有地面批次→搬运→仓储→`p2.food.add` 链路；原粮和磨坊均不参与。
- `src/46-scenario-engine.js`
  - `fieldHarvestForecast()` 的条目携带 `goods/foodKind`。
  - `foodArrivalSchedule()` 对 `goods==='food'` 的作物按“收割+搬运 18 秒后直接可食用”到账，不进入磨坊加工队列；大麦逻辑保持原样。
- `src/template.html`、`src/ui/base.css`
  - 建筑检查面板增加作物品种按钮（大麦/豆类）；当前新版建筑面板的 `siteInfo` 弹层增加 `siteCrop` 品种按钮。
- `src/30-bootstrap-input.js`、`src/35-hud.js`、`src/31-site-inspector.js`
  - 选择品种后通过 `sharePlan()` 同步整片田并保存；已播种作物保持原 ID，新播种才使用新选择；田间标题显示当前品种/混种，休耕状态保持原语义。
- `tests/core.mjs`：新增五条 `CROP2` 测试，覆盖按品种春播、生长周期差异、直接食用预测、跨存读恢复、秋收入蔬菜口粮。
- `tests/inspect_browser.py`：同步新版建筑面板交互，并在真实浏览器中验证田间 `siteCrop` 品种按钮切换；顺带修正了两处已经与新版界面不一致的旧断言（“可采伐”文案、旧 `inspectProduction` 可见性）。

## 二、关键测试结果

在最终构建（`node build.mjs`）后：

| 检查 | 结果 |
|---|---|
| `node tests/core.mjs` | **395/395 passed**（180 fresh sims，约 95 s；含 388 个基线与新增 7 条 IDENTITY/CROP2） |
| `node tests/budget.mjs` | **3/3 hard gates passed**；2 个体积 WARN（非阻断） |
| `python3 tests/check_align.py frosthold-threejs.html` | **31 ok, 0 bad, pageerrors: []** |
| `python3 tests/inspect_browser.py` | PASS（1360/360/320 宽度检查全部通过，含 `siteCropBeans/siteCropBarley` 切换断言） |
| `python3 tests/quick_panels.py` | PASS（`mobile management`，既有 `siteData/siteSow` 行为未回退） |

新增测试的实际输出：

- `IDENTITY 旧农田展开的 9 格 plot 各自持有唯一有限 ID，存读后保持稳定` → ids `[777,778,779]`，unique/stable 均为 true。
- `IDENTITY 已保存的重复建筑 ID 读档自动修复，地块坐标与引用不丢失` → ids `[42,43,44]`，unique=9。
- `CROP2 春播按地块品种种下豆类，并分配独立稳定的作物批次 ID` → 九格 `sown[0].id` 全部为 `beans`，`batchId` 为 1..9 的独立唯一集合。
- `CROP2 豆类在夏季 75 秒内成熟，而大麦在相同积温下未成熟` → 豆类九格 stage 4，大麦同积温 stage 3。
- `CROP2 预测把豆类当作直接可食用蔬菜：18 秒后到账，不经过磨坊` → nextArrival=18，expectedEdible=45，9 个 ready 批次。
- `CROP2 豆类地块、成熟状态与独立批次 ID 跨存读保持，田间品种选择也能恢复` → crop=beans、九格 id/stage/batchIds 保持。
- `CROP2 豆类秋收经地面批次入仓为蔬菜口粮：资源到账、原粮不变、不依赖磨坊` → gained=15、sawVegetableLot=true、rawGrain=0、deliveries.food=15。

## 三、未解决风险与边界

1. 本题只完成**第二种作物**；树身份脱离渲染槽位与动物种群设计在 `docs/world-entities-phase-design.md`，尚未写代码。
2. 豆类沿用“春播、秋季前可收、冬季未收全损”的农田季节外壳；“夏季成熟且可收”通过现有阶段判断实现，但目前夏季软岗位上限仍为 1，自动编制在夏季不会像春秋那样为大量成熟豆田扩编。九格豆田在秋季前可能只收掉部分，剩余进入秋收/冬损；这是刻意保留的现有劳动策略，不把夏季自动扩编混入本切片。测试用三格成熟豆田验证完整入仓链路。
3. 田间品种当前按**整片连通田区**共享（`sharePlan`），不支持同一连片田里逐格混种；已播作物不会因切换品种改变，下一季按新选择播种。田区拆分/合并时新首块继承 `rebuildPlots` 现有规则（未新增跨片作物计划合并算法）。
4. 旧存档如果已经保存重复 plot ID，读档会按顺序保留第一个 ID，其余分配新 ID；旧存档不保存村民当前 `v.job`，所以不影响旧档；同一运行时热读档时 `v.job` 已改为坐标优先重绑，避免绑错格。
5. 新版 `siteInfo` 与旧 `#inspect` 旧面板中保留了两套品种按钮（同一状态同步）；后续若要彻底清理旧面板，应单独做 UI 收敛，不在本轮扩大范围。
6. 既有基线注意：`node tests/core.mjs --first30 --all` 的后续种子断言、`tests/audit.py ... s33 s34` 的 `__frost-report` 控制台噪声是此前已知问题，本轮未改。

## 四、可复现运行方式

```bash
cd /home/user/frosthold/_worktrees/p1-port
node build.mjs
node tests/core.mjs
node tests/budget.mjs
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
```

若要直接试玩：用静态服务器打开 `frosthold-threejs.html`（例如 `python3 -m http.server 8000` 后访问该文件），春季点击任意已建成单格耕地，打开“数据/说明”弹层，在作物品种中选择“豆类（蔬菜）”；开启固定农职后春播，夏季成熟后收割，产物直接进入蔬菜口粮而不进磨坊。
