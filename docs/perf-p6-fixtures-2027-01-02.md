# P6：R6 验收夹具缺口、三轮测量、F3 森林与 W 仓储规模探针

- 分支：`exp/perf-p6-2027-01-02`
- 起点：`4e9e7e8aa30f6b0e95405e880f116d088000cea9`
- 日期：2027-01-02
- 范围：仅实验夹具、测量脚本、测试工具/测试期望、文档与证据；未改 `src/` 生产逻辑、经济规则、配方、岗位优先级或仓储/物流算法。
- 提交：本分支 `exp/perf-p6-2027-01-02` 的 P6 提交；具体 SHA 以 `git log -1` 和最终汇报为准。本轮不 push。

## 1. 改动清单

| 文件 | 改动 |
|---|---|
| `experiments/game-api.mjs` | 暴露 `buildStorageFacts`；在测试 HOOK 内新增 `prepareNearCompleteBuildings()`。它只把已建成且有木材成本的建筑转成真实施工状态，设置 `materialsRequired/materialsDelivered/materialsInTransit/progress/stage/obstacles/obstacleIndex/workers/deliveryWorkers`，并通过现有 `makeConstructionSite/updateBuildingConstructionVisual/syncSiteStage` 接入施工流。默认 `nearComplete=0` 不安装额外探针、不改模拟路径。 |
| `experiments/perf/idle-retry-probe.mjs` | 新增 `--nearComplete=N`（别名 `--unfinished=N`）、`--nearProgress`、`--materialRatio`、`--carrierFraction`。N>0 时在标准城镇完成后选择 N 栋真实成本建筑：约 55% 为等待尾料的材料阶段，其余为材料齐、施工中；包装真实 `taskOffers.construction`、`offerSiteSupply`、`woodPolicy.withdrawForBuilding`，逐 tick 记录交付、在途、完工和每栋终态。 |
| `experiments/perf/r6-fixture-lib.mjs` | 移除旧“注入 5200 棵树”路径与 `R6_FOREST_TARGET`；新增 `summarizeForest()`，按 `grid.type==='forest'`、`treeRecords` 状态、`removedForest`/`removed` 状态统计森林格、总记录、活跃记录、成熟树和移除记录。`makeBootSource` 支持 F3 source patch；`buildPressureTown` 支持 `excludeForest` 与实际放置数；`runTicks` 增加 `p50TickMs` 与 `tickMs` 证据。 |
| `experiments/perf/r6-scenario-runner.mjs` | S7 改为 F3 生成、`excludeForest=true`，输出初始/建镇后/运行末三段森林统计、实际 `placedBuildings/requestedBuildings`、firstTick/total/p95/末秒/digest。 |
| `experiments/perf/f3-wilderness-source.mjs` | 从 wilderness-generation-survey 提交 `24f3c87` 的 `experiments/wilderness-variants.mjs` 复制；仅增加出处注释，F3 本体未改。导出 `makeF3SourcePatch(size, params)` 与 `F3_PARAMS`。 |
| `experiments/perf/acceptance-matrix.mjs` | 新增 `--rounds=N`（默认 1）；每轮独立子进程，shell 侧记录 wall/lock wait/exit，汇总 JSON/MD 输出 median/min/max、每轮原始指标、digest、施工与 F3 证据。`--smoke` 下近完工数收缩到 12，避免 32 人冒烟城镇没有足够可转换建筑；全量仍为 64。新增 `--md-out`，避免覆盖旧 R6 矩阵文档。 |
| `experiments/perf/w-storage-scale-probe.mjs` | 新增 W0–W5 合成仓储事实规模探针；见第 5 节。 |
| `tools/test-plan.mjs`、`tests/test-plan.mjs` | 同步两个过期的 resultOK 契约：balance 从 9/9 改为实际 B1–B10/10/10；building-access 从 8/8 改为实际 BA1–BA9/9/9；selector 自测夹具同步为 10/10。 |
| 证据目录 | `experiments/fixtures/perf-p6-2027-01-02/`：三轮 JSON/MD、每轮 lock sidecar、W 单轮 JSON/汇总、测试日志与已知失败清单。 |

## 2. S5b/S6：大量集中收尾真实夹具

### 2.1 默认兼容性

不带 `--nearComplete` 的 S5b 仍为：

- `incompleteBuildings=1`
- digest `5d7bd74a0d0ad823`

与旧 `experiments/fixtures/perf-r6-2027-01-02/matrix-final.json.gz` / `matrix.json` 一致。`nearComplete=0` 时不启用新增包装和改写逻辑。

### 2.2 三轮中位数（每轮独立子进程，共享锁）

矩阵命令：

```bash
node build.mjs
node experiments/perf/acceptance-matrix.mjs \
  --rounds=3 --scenarios=S3,S5b,S6,S7 \
  --out=experiments/fixtures/perf-p6-2027-01-02/matrix-key-rounds3.json.gz \
  --md-out=experiments/fixtures/perf-p6-2027-01-02/matrix-key-rounds3.md
```

| 场景 | wall median（min–max） | lock wait median | 进程内非锁 median | sim total median | first tick median | avg/p95 median | 末秒 median | 顶层未完成初始/结束 | 选中工地结束未完成 | digest 三轮 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| S3 | 15957（15715–15965） | 11（11–12） | 15946 | 14962（14702–14974） | 799.3 | 24.9/31.9 | 25.7 | 0/0 | — | `32efa71de2492756` |
| S5b | 31766（31221–31830） | 10（10–11） | 31755 | 27915（27426–27944） | 6587.6 | 46.5/83.8 | 36.4 | 1/65 | 64 | `87b67e0e11b2a305` |
| S6 | 41644（40245–42373） | 11（10–12） | 41633 | 37712（36444–38516） | 13939.3 | 62.9/67.0 | 31.4 | 1/65 | 64 | `ef54c0b4f140cc85` |

顶层结束未完成 65 = 原有 1 个历史/前沿对象 + 64 个被转换工地；矩阵的“选中工地结束未完成”是 64。

### 2.3 施工/补料/承运证据

| 指标（三轮一致） | S5b default staff | S6 raised staff |
|---|---:|---:|
| 请求转换 / 实际选中 | 64/64 | 64/64 |
| 初始未完成 | 1 | 1 |
| 结束阶段：等待尾料 materials / 材料齐施工 building | 34/30 | 35/29 |
| `constructionTaskOffer` | 71 | 84 |
| `offerSiteSupply` | 40 | 54 |
| `offerSiteSupplySuccess` | 40 | 54 |
| `constructionWoodWithdraw` | 40 | 53 |
| 木材提取量（stats） | 150 | 189 |
| 结束在途木材 | 147 | 147 |
| 运行内材料交付事件/木材 | 1/3 | 0/0 |
| 施工完成数 | 0 | 0 |

解释：S5b/S6 已不再是“直接 progress=1”的伪收尾。30 秒窗口内大量尾料仍在承运/在途，因此没有出现集中完工；这恰好暴露补料承运与施工推进之间的时间差。S6 的施工任务 offer、site supply 成功和木材提取均高于 S5b，但交付事件为 0，说明 raised staff 下任务被大量派出、尾料尚未送达，不能把“offer 成功”表述成“完工收益”。

原始逐栋终态、每轮 wall/lock/sim 与 sidecar：

- `experiments/fixtures/perf-p6-2027-01-02/runs/S5b-r1.json`、`S5b-r2.json`、`S5b-r3.json`
- `experiments/fixtures/perf-p6-2027-01-02/runs/S6-r1.json`、`S6-r2.json`、`S6-r3.json`
- 同名 `.lockwait.json`
- 调试单轮：`S5b-near64-r1.json`、`S6-near64-r1.json`、`S5b-default-r1.json`

## 3. 三轮测量工具与覆盖范围

`--rounds=3` 已先通过冒烟：

```bash
node experiments/perf/acceptance-matrix.mjs --smoke --rounds=3 \
  --out=experiments/fixtures/perf-p6-2027-01-02/matrix.smoke-rounds3.json.gz \
  --md-out=experiments/fixtures/perf-p6-2027-01-02/matrix.smoke-rounds3.md
```

冒烟覆盖 9 个场景×3 轮，全部 exit 0；S5b/S6 在冒烟中只请求 12 栋以适配 32 人城镇。

正式三轮只跑了任务要求的关键场景 S3/S5b/S6/S7。未跑全部 9 行×3 轮：完整 S1/S2/S4/S5a/S8 单轮已在旧 R6 矩阵有证据，而本轮时间预算优先保证 S5b/S6 真实夹具和 S7 90 秒 F3 窗口；机器为 4 核且其他诊断代理可能并行，锁等待只有约 10–13ms，但 wall 仍受并行 CPU 影响。单轮波动不被当作稳定收益。

## 4. S7：从自造 5200 树切到 F3 研究

### 4.1 出处与尺寸选择

F3 来源：

- worktree：`/home/user/frosthold/_worktrees/wilderness-generation-survey`
- 分支：`exp/wilderness-generation-survey`
- 提交：`24f3c879b4f5c569ca7600208529169e4cc76a3a`
- 原文件：`experiments/wilderness-variants.mjs`
- 复制到：`experiments/perf/f3-wilderness-source.mjs`
- 参数：`{scale:2.6, trans:0.40, outer:0.45, alphaNear:0.6, alphaOuter:1.0}`

64²/96² 容量探针（严格避开森林格建镇）：

| 尺寸 | 森林格 | 水格 | 树记录/成熟树 | 实际可放置建筑 |
|---:|---:|---:|---:|---:|
| 64² | 1754 | 49 | 5153 | 72 |
| 96² | 4058 | — | 12065 | 192 |
| 128² | 7283 | 49 | 21740 | 280 |

64²/96² 不能满足 500 人压力城镇约 279–280 栋建筑的合法放置，因此 S7 使用同一 F3 补丁和 seed77、128²。没有悄悄回退到“注入 5200 棵树”。旧 S7 结果保留在 `experiments/fixtures/perf-r6-2027-01-02/`，仅作历史对照，不再是新默认。

### 4.2 90 秒三轮结果

| 指标 | median（min–max） |
|---|---:|
| wall | 58692（58221–58811）ms |
| 锁等待 | 12（12–13）ms |
| 进程内非锁 | 58680（58209–58798）ms |
| sim total | 57207（56837–57429）ms |
| first tick | 5923.6（5885.0–6132.4）ms |
| avg/p95 tick | 31.8/116.4 ms |
| 末秒平均 | 25.0（24.0–27.3）ms |
| digest 三轮 | `8ee7fd90c199559e` |

建城：请求 279 栋，实际放置 279 栋（含初始议事厅后最终建筑数 280），人口约 504；完成后未完成建筑 0。建筑类型包括 house167、gather34、lumber25、woodcutter17、mine13、blacksmith12、mill1、bakery1、granary5、barn4。

森林权威统计：

| 阶段 | 森林格 | 树记录 | 活跃记录 | mature | removedForestIds | 状态分布 |
|---|---:|---:|---:|---:|---:|---|
| 初始 | 7283 | 21740 | 21740 | 21740 | 0 | mature 21740 |
| 建镇后 | 7283 | 21740 | 21740 | 21740 | 0 | mature 21740 |
| 90s 末 | 7283 | 21741 | 21665 | 21665 | 76 | mature 21665、sapling39、stump37 |

`matureTrees` 不再使用“未移除树记录数”，而是按 `treeRecords.state==='mature'` 与 `removedForest`/移除状态集合计算；树桩、幼苗和已移除 ID 单独记录。

## 5. W0–W5：合成仓储事实规模探针

### 5.1 边界声明

主线尚未合入工业堆场/工业仓库建筑（设计见 `docs/industrial-warehouse-design-2027-01-02.md`，原型在 `experiments/warehouse-prototype-runtime.js` / `warehouse-prototype-patch.mjs`）。W 系列没有把原型合入生产，也没有修改仓储/物流算法或复制查询实现。

W 探针在标准 500/1000 人城镇上通过现有 `seedBuild('granary')` 与 `storageFacts` 数据源增加 N 个**等价仓储事实源**，并注入真实食物批次走 reserve/claim/delivery 路径。它只用于计算复杂度：

- 不代表工业堆场的容量、物流、经济或岗位收益；
- 工业仓储经济收益仍需合法增长存档与独立设计验证；
- 现有 barn/granary 语义是食物仓储，不是工业品仓库。

### 5.2 六个点（单轮，非中位数）

| 点 | 人口/批次/新增事实 | 尺寸/窗口 | wall/sim ms | first/p50/p95/末秒 ms | facts 重建次数/耗时 | granariesScan 调用/扫描元素 | storageRoom 调用 | 全候选 sweep | 认领成功/尝试 | 交付/仍在场 | cache dirty/active clears | digest |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| W0 | 500/1000/0 | 64²/20s | 13786/12579 | 6466/9.1/20.3/13.2 | 1008/179.0 | 382658/3443922 | 755945 | 9 源，0.58ms | 496/496 | 2/998 | 1963/1010 | `bd6cdb4a1eeb5cbe` |
| W1 | 500/1000/1 | 64²/20s | 17599/16364 | 9490/9.3/19.3/12.0 | 1002/207.1 | 381642/3816420 | 754396 | 10 源，0.66ms | 494/494 | 0/1000 | 1942/1004 | `12862abf06167793` |
| W2 | 500/1000/5 | 64²/20s | 26779/25596 | 13411/12.1/55.3/28.0 | 1195/274.2 | 427267/5981738 | 825666 | 14 源，0.96ms | 558/558 | 65/935 | 2420/1197 | `29f02835813f8d02` |
| W3 | 500/1000/10 | 64²/20s | 26839/25666 | 11813/17.6/71.0/34.0 | 1348/315.0 | 455716/8658604 | 875578 | 19 源，1.40ms | 609/609 | 116/884 | 2758/1350 | `4566d722cf17fe4d` |
| W4 | 500/1000/20 | 64²/20s | 38453/37269 | 19250/12.5/92.6/41.6 | 1230/335.7 | 428567/12428443 | 842905 | 29 源，2.28ms | 570/570 | 76/924 | 2483/1232 | `20853d062ba6b519` |
| W5 | 1000/2000/20 | 96²/30s | 163236/159444 | 81280/29.5/336.6/199.4 | 2536/1765.7 | 1732793/64113341 | 3397245 | 37 源，6.07ms | 1172/1172 | 178/1822 | 4933/2538 | `4c9f5e747380f60a` |

W0–W4 是单轮、共享机器、且每次城镇布局/路径与首 tick 初始化不同，因此 wall/firstTick 不能当稳定收益；可稳定观察的是**事实源数量放大时的扫描量与查询调用量**：W0→W4 平均每次 `granariesScan` 元素数从 9 升到 29，累计扫描元素约 344 万→1243 万；W5 在更大人口/批次下达到 6411 万扫描元素、339.7 万次 `storageRoom` 调用、2536 次 facts 重建（1765.7ms）。

自然 reserve 路径的 `.some()` 会在第一个可存源短路，因此“实际逐源扫描”可能少于全候选 sweep；表中的 explicit sweep 是对所有当前 storage fact 调用真实 `storageRoom(store, lot)` 的最坏候选枚举，不复制算法。`granaries()` 缓存命中时不直接调用底层 scan；`reservedFood()` 直连计数在当前食物批次路径为 0，预留聚合在每次 `buildStorageFacts()` 内发生，因此以 factBuilds 和 cache dirty/clear 来源交叉记录。

W4 的缓存失效来源：

- dirty：`reserveLot` 576、`reserveLot.worker` 576、`reserveFoodStore` 570、`food.consume` 400、`collectLot.carry` 117、`finishLot`/`food.add`/`leaveLot` 各 76、`offerBuildingInputLot` 等。
- clear：`reserveLot` 576、`reserveFoodStore` 570、`leaveLot` 76、`offerBuildingInputLot.pushed` 4 等。
- memo：hits 1,811,823、misses 840,617。

### 5.3 与 P2/P3 的协调点

W 只测量并记录：

1. `storageFacts` 重建次数、总/最大耗时；
2. `granariesScan` 调用与返回元素数；
3. `storageCanStoreLot/storageRoom/hasRoom/storageGlobalRoomForLot/storageLocalRoom` 调用；
4. dispatch cache 的 `dirtyCalls/dirtyBySource/clearsBySource/memoHits/memoMisses`；
5. reserve 成功/尝试、交付、在途和每 tick 耗时。

若 P2/P3 结论指向 reserve、food consume、finishLot 或 `reserveFoodStore` 触发的 facts 失效/重建，应复用这些证据和 W 夹具继续做最小复现；P6 不先改核心缓存或仓储算法。

## 6. 旧测试失败处理

机器可读清单：`experiments/fixtures/perf-p6-2027-01-02/known-test-failures.json`。

### 6.1 已确认在 `4e9e7e8` 即存在的失败

| 测试 | 复现 | 结论 |
|---|---|---|
| `tests/housing-info.mjs` | `node tests/housing-info.mjs` | HFI1–3 通过；HFI4 旧 V1 分支请求 `legacyMaterialFixture`，被 `game-api` guard 拒绝。属于 V1 材料经济删除后的测试迁移/设计决策。 |
| `tests/stone-road.mjs` | `node tests/stone-road.mjs` | R1/R2/R4/R5/R6 通过；R3 旧 V1 石路成本/退款用例被 guard 拒绝，5/6。 |
| `experiments/stone-road-strategy-experiment.mjs` | `node experiments/stone-road-strategy-experiment.mjs --out=/tmp/stone-road-strategy-latest.json` | 脚本仍有 V1 材料价格/legacy 对照路径，启动即抛 guard。 |
| `experiments/access-point-selftest.mjs` | `node experiments/access-point-selftest.mjs` | A1 通过，A2 失败：`B with open front should end on a front tile, got 7,6`。本轮未改访问几何或 src，需几何契约/回归判定。 |
| `tests/core.mjs --lesson30` | `node tests/core.mjs --lesson30` | `experiments/first-30.mjs:86` 断言 `7 !== 0`。全量 core 不包含该子命令的失败；需课程/挑战契约负责人确认。 |

这些没有通过删断言、改期望值或把异常标成 passed 来“修复”。`tools/test-plan.mjs` 未发现通用 `baseline-known` 字段，因此本轮把原因、复现命令、基线证据写入文档和 JSON 清单；没有伪造 test-plan 标注。

### 6.2 本轮低风险修复的测试工具/期望

- `tests/balance-contracts.mjs` 直接运行：B1–B10 全过，exit 0。旧 `tools/test-plan.mjs` 仍要求 9/9，导致 test-plan 组级 `passed=false`。已把 parser 与 `tests/test-plan.mjs` 的契约夹具更新到 10/10。
- `tests/building-access.mjs` 直接运行：BA1–BA9 全过，9/9。旧 parser 要求 8/8；已同步到 9/9。
- `tests/heating-fuel.mjs` 直接运行：H1–H8 全过，8/8，exit 0。旧 parser 要求 6/6，已同步到 8/8；selector 自测夹具也同步更新。
- `node tests/test-plan.mjs` 修复后：`TEST PLAN CONTRACTS 67/67 passed`。

### 6.3 economy-quick 并行偶发

本轮没有独立复现“economy-quick 并行偶发”的非确定性失败。test-plan 日志中 economy-quick 的组级失败来自三个过期输出 parser（balance、heating，以及组聚合显示），不是命令 exit 非零：balance 与 heating 均为 status 0、实际输出全过。修复 parser 后，`economy-conservation --quick`、`work-progress` 等命令仍通过。最终 `node tools/test-plan.mjs quick` 仍因 V1 旧夹具、access-point-selftest、lesson30 等基线失败而退出 1；这是预期的已知失败集合，不代表本轮改动引入。

### 6.4 全量 core 与 test-plan 重跑

- `node tests/core.mjs`：**523/523 passed**，421 个 fresh sims，总耗时 114885ms，exit 0。
- `node tests/balance-contracts.mjs`：**10/10**，exit 0。
- `node tools/test-plan.mjs quick`：最终修复后日志为 `test-plan/quick-final2.log`，退出码 1。实际命令级失败只剩：`housing-info`（V1 guard）、`access-point-selftest`（A2 几何断言）、`core.mjs --lesson30`（7!==0）、`stone-road` R3（V1 guard）、`stone-road-strategy-experiment`（V1 guard）。balance、heating、building-access 原生命令均已通过；`quick-final2.exit` 记录为 1。此前 `quick.log`、`quick-postparser.log`、`quick-final.log` 保留 parser 修复过程。

## 7. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-p6
node build.mjs

# 三轮冒烟（9 场景，每轮 1s/32 人；S5b/S6 自动收缩到 12 栋）
node experiments/perf/acceptance-matrix.mjs --smoke --rounds=3 \
  --out=experiments/fixtures/perf-p6-2027-01-02/matrix.smoke-rounds3.json.gz \
  --md-out=experiments/fixtures/perf-p6-2027-01-02/matrix.smoke-rounds3.md

# 关键场景三轮（S7 为 90s/128²）
node experiments/perf/acceptance-matrix.mjs --rounds=3 \
  --scenarios=S3,S5b,S6,S7 \
  --out=experiments/fixtures/perf-p6-2027-01-02/matrix-key-rounds3.json.gz \
  --md-out=experiments/fixtures/perf-p6-2027-01-02/matrix-key-rounds3.md

# S5b/S6 单轮调试（全量 64 栋）
flock -x /tmp/frosthold-perf-bench.lock -c \
  'node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=default --size=128 --completeAll=0 --nearComplete=64 --out=/tmp/S5b.json'
flock -x /tmp/frosthold-perf-bench.lock -c \
  'node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=raised --size=128 --completeAll=0 --nearComplete=64 --out=/tmp/S6.json'

# W0–W5 单轮
for p in W0 W1 W2 W3 W4 W5; do
  flock -x /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/w-storage-scale-probe.mjs --point=$p --out=experiments/fixtures/perf-p6-2027-01-02/runs/$p-r1.json"
done

# 测试
node tests/core.mjs
node tests/core.mjs --lesson30
node tests/balance-contracts.mjs
node tests/test-plan.mjs
node tools/test-plan.mjs quick
```

矩阵子进程自身使用 `/tmp/frosthold-perf-bench.lock`，不要再在外层套一层 flock。

## 8. 未解决风险与后续建议

1. **S5b/S6 窗口太短，不能评价完工吞吐。** 30 秒内尾料大量在途、完成数为 0；后续若要验证“集中收尾”的真实完工/承运收益，应延长窗口、记录送达时间与完工曲线，并按合法经营策略生成存档。
2. **W 系列是复杂度夹具，不是工业仓储收益证据。** 合成 granary 事实源不代表工业品仓容、配送距离、库存周转或经济平衡；工业仓库落地后需另做合法增长存档和经济对照。
3. **W 单轮数据受 CPU 并行和首 tick 初始化影响。** 本轮只用于确认扫描量/facts 重建/失效来源和量级方向；若要给性能结论，应补 W 三轮或更多轮，并在无其他代理争用的窗口重测。
4. **S7 尺寸由 F3 避林容量决定。** 128² 是当前 500 人压力城镇的可比合法尺寸；64²/96² 的容量不足不是 F3 森林密度异常。若后续研究要求固定 64²，需要同步调整人口/建筑目标或允许森林内建设的正式规则。
5. **旧 V1 测试与 access/lesson30 失败需要设计决策。** 本轮只记录、不删断言、不把异常当通过；test-plan 目前也没有通用 baseline-known 机制。
6. **矩阵 MD 的 S7 施工段已在生成器中改为仅在存在 `requested` 时输出。** 本次已生成的 P6 MD 是修复前产物，JSON/逐轮原始数据完整；代码修正不影响本轮数值。
