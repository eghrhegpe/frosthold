# P6b：真实工业堆场 W0–W5 规模复查（2027-01-02）

## 1. 背景与范围

P6 的 W0–W5 是在主线尚无工业堆场时，用现有 granary 形 storage fact 合成的仓储复杂度探针。工业堆场 V1 已由并行分支合入：

- 起点/集成：`f34482f Merge remote-tracking branch 'origin/main'`
- V1 功能提交：`bcc93ea feat(warehouse): formalize industrial warehouse V1 with filtered receiving`
- 预留详情提交：`520cb5d fix(warehouse): show per-kind reservation and remaining room in details`
- P6 合并：`8e0f64c Merge branch 'exp/perf-p6-2027-01-02'`（P6 提交 `9ff5ac6`）

本轮在新工作树 `/home/user/frosthold/_worktrees/perf-p6b`、分支 `exp/perf-p6b-2027-01-02` 中：

- 新增 `experiments/perf/w-real-warehouse-probe.mjs`；
- 新增汇总脚本 `experiments/perf/summarize-w-real.mjs`；
- 原始结果在 `experiments/fixtures/perf-p6b-2027-01-02/runs/`；
- 汇总在 `experiments/fixtures/perf-p6b-2027-01-02/w-real-summary.json/.md`；
- 未修改 `src/`、经济规则、配方、岗位优先级、仓储/物流算法或缓存实现。

必读实现：

- `docs/industrial-warehouse-v1.md`
- `src/26-industrial-warehouse.js`
- `src/10-defs-buildings.js` 中 `warehouse` 定义：3×3、容量 60、接收 `wood/stone/ore`，不接收食物/工具/种子。
- P6 合成探针 `experiments/perf/w-storage-scale-probe.mjs`
- P6 城镇/夹具库 `experiments/perf/r6-fixture-lib.mjs`

## 2. 夹具如何保证“真实仓库 + 可搬运物资”

### 2.1 合法建造与完成态

默认 `--build-mode=legal`：

1. 用 `api.sites('warehouse', 240)` 取 GameAPI 自己的合法选址；
2. 用 `api.execute({type:'build', building:'warehouse', x,z,rot})` 放置；
3. 每栋立即扣 5 石（W1=5、W2=25、W3=50、W4/W5=100），并创建真实工地；
4. 再调用实验层 `completeAllBuildings(sim)` 强制完成。

因此“放置合法性、坐标、占地、立即石材成本、工地创建”是真实 GameAPI 路径；但**施工劳动力、木材交付和自然完工时间被测试完成态跳过**。这不是工业堆场建设吞吐或经济收益结论。

`--build-mode=seed` 保留为确定性对照：`sim.seedBuild('warehouse', x,z)` 从一开始就是完成态，不扣石材。本轮六档均使用默认 legal 模式。

### 2.2 真实批次与搬运链

在标准 500/1000 人压力城镇建成后，注入：

- W0–W4：1000 个批次，每批 2 单位；
- W5：2000 个批次，每批 2 单位；
- 物资按 40% `wood`、30% `stone`、30% `ore` 分布；
- 批次带真实地面位置、`kind/amount/source/since`、`_wInjected/_r6Injected` 标记；
- 复用现有 `reserveLot → stockpileApproach/industrialBindDestination → 搬运 → finishLot/industrialWarehouseAdd` 路径。

注入批次是合成的“待入库生产输出”，不是真实采集/生产链产出。它只用于制造足够的 groundLots、预留、寻路和交付压力；**不代表工业堆场的经济收益、消耗平衡或真实订单节奏**。

### 2.3 测量项

包装器只观察既有函数，不改变语义：

- `industrialWarehouses()`、`industrialWarehouseActive()`、`industrialWarehouseReservedTotal()`；
- `industrialWarehouseRoom()`、`industrialPickSource()`；
- `stockpileApproach()`、`reachableApproach()`；
- `storageCanStoreLot()`、食物版 `storageRoom()`、`hasRoom()`、`reservedFood()`、`granaries()`、`granariesScan()`；
- `buildStorageFacts()`；
- `reserveLot()`、`finishLot()`；
- `sim.p2.dispatchCache.stats()` 的 dirty/clear、memo 命中和来源。

另在运行后做受控显式 sweep：每个仓库 × `wood/stone/ore` 调用真实 `industrialWarehouseRoom`，以测量当前 groundLots 规模下的容量/预留查询。

## 3. W0–W5 单轮结果

所有点均为单轮，使用 `flock -x /tmp/frosthold-perf-bench.lock` 串行；机器为 4 核且可能有其他代理并行，因此不能把单轮波动表述为稳定收益。

| 点 | N | 人口/批次/尺寸/窗口 | 进程内 elapsed ms | sim total ms | first/p50/p95/末秒 ms | 仓存/预留/剩余容量 | 认领成功/尝试 | 入库量/完成事件 | 仍在地面 | digest |
|---|---:|---|---:|---:|---|---:|---:|---:|---:|---|
| W0 | 0 | 500/1000/64²/20s | 12,291 | 11,432 | 5,542/8.9/20.3/13.3 | 0/0/0 | 494/494，失败 0 | 0/0 | 1,000 | `0cf53f9922320443` |
| W1 | 1 | 500/1000/64²/20s | 20,195 | 17,672 | 4,021/19.5/70.6/25.3 | 42/18/0 | 610/610，失败 0 | 232/116 | 884 | `ebf1e3d23032acf7` |
| W2 | 5 | 500/1000/64²/20s | 23,841 | 15,687 | 4,819/16.8/48.9/31.7 | 102/198/0 | 582/582，失败 0 | 180/90 | 910 | `bf3137e56b606b1d` |
| W3 | 10 | 500/1000/64²/20s | 36,560 | 20,637 | 8,463/12.0/59.3/23.6 | 88/512/0 | 557/557，失败 0 | 126/63 | 937 | `e8cd185d61ce2775` |
| W4 | 20 | 500/1000/64²/20s | 61,156 | 33,146 | 17,362/12.7/81.9/20.7 | 76/988/136 | 550/550，失败 0 | 112/56 | 944 | `7aea73e0041a1077` |
| W5 | 20 | 1000/2000/96²/30s | 563,811 | 359,939 | 173,076/64.7/698.0/476.6 | 342/858/0 | 1,236/1,236，失败 0 | 492/246 | 1,754 | `cfe7d6b3509566a3` |

注：

- “进程内 elapsed”为 `bootMs + setupMs`；`setupMs` 已包含 `runTicks`，不另加 sim total，也不含 Node 启动和外层 `flock` 等待。
- 外层串行命令的实际起止区间约为 W0 18s、W1 21s、W2 34s、W3 72s、W4 72s、W5 577s；差异包含进程启动、锁等待和机器调度。本轮未单独保存 lock wait sidecar。
- W0 没有仓库，但工业批次仍走 central fallback；因此 W0 不是“完全没有工业路由”的空场景。
- 入库完成事件数随搬运距离、工人在途和首 tick 路径开销变化，不能作为堆场吞吐或经济效率结论。W4 末仍有 944 个地面批次、494 个左右在途/被预留，说明 20 秒窗口内大量批次尚未搬完。

## 4. 查询放大与扫描量

| 点 | `industrialWarehouses()` 调用/建筑扫描元素 | reservedTotal 调用/groundLots 扫描元素/ms | warehouseRoom 调用/ms | stockpileApproach 调用/ms | reachableApproach 调用/ms | pickSource 调用/ms | storageFacts 重建/ms | dirty/active | 显式 sweep |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| W0 | 997/279,160 | 0/0/0 | 0/0 | 537/1,107.0 | 770/1,280.7 | 3/5.5 | 508/70.2 | 1,953/510 | 0ms（0 次） |
| W1 | 1,223/343,663 | 703/696,729/20.4 | 697/30.6 | 952/1,102.0 | 1,592/1,185.1 | 3/16.1 | 624/77.8 | 2,853/626 | 0.076ms（3 次） |
| W2 | 1,408/401,280 | 3,264/3,253,848/55.3 | 3,234/85.7 | 859/1,120.3 | 1,377/1,159.8 | 3/56.9 | 596/73.3 | 2,682/598 | 0.350ms（15 次） |
| W3 | 1,519/440,510 | 6,141/6,147,228/89.0 | 6,081/139.5 | 684/1,060.9 | 1,464/952.8 | 3/30.0 | 571/74.8 | 2,396/573 | 0.734ms（30 次） |
| W4 | 1,701/510,300 | 11,925/11,949,223/141.4 | 11,805/236.4 | 629/852.1 | 1,353/693.6 | 3/27.6 | 564/77.4 | 2,307/566 | 1.470ms（60 次） |
| W5 | 3,439/1,970,547 | 26,071/51,605,329/629.6 | 25,951/845.3 | 1,705/5,330.3 | 2,852/5,115.7 | 3/369.1 | 1,250/396.3 | 5,469/1,252 | 1.848ms（60 次） |

### 4.1 W0–W4 每增加 1 个堆场的最小二乘斜率

W5 同时改变人口、批次、地图尺寸和窗口，不纳入单变量 N 斜率。

| 指标 | 斜率/堆场（单轮） | 说明 |
|---|---:|---|
| sim total ms | +958.3ms/N | 含首 tick、寻路、搬运进度、机器负载；不是稳定边际成本。 |
| `industrialWarehouses()` calls | +30.6/N | 调用次数随实际认领/路由次数变化。 |
| 扫描 buildings 元素 | +10,276.6/N | 每次 `industrialWarehouses()` 都扫描全部建筑。 |
| `industrialWarehouseReservedTotal()` calls | +593.3/N | 每次容量/预留查询的扫描入口。 |
| 扫描 groundLots 元素 | +594,768.0/N | 预留统计本身线性遍历当前地面批次；批次在途/完工状态也影响数值。 |
| reserved total ms | +6.79ms/N | 包装器累计墙钟，包含真实遍历和函数开销。 |
| `industrialWarehouseRoom()` calls | +587.3/N | 与 reserved 调用近似同量级。 |
| warehouseRoom ms | +11.39ms/N | 累计容量查询耗时。 |
| `stockpileApproach()` calls | -6.3/N | 不是 N 成本下降；是单轮搬运/认领节奏导致调用数变化。 |
| `stockpileApproach()` ms | -12.71ms/N | 同上，不能解释为堆场增多反而更快。 |
| `reachableApproach()` calls/ms | +11.1/N / -28.39ms/N | 寻路次数和总耗时受工人位置、拥堵、地图与完成批次影响。 |
| `buildStorageFacts()` calls | -0.073/N | food storage facts 不包含工业堆场；N 增加没有带来该事实重建的单调增长。 |
| dispatch dirty calls | -5.29/N | 缓存失效主要由认领、worker、绑定和交付驱动，不是单纯 N。 |

受控显式 sweep 更能隔离“每个仓库 × 物资 × 当前 groundLots”的查询成本：

- W1：0.076ms / 3 次；
- W2：0.350ms / 15 次；
- W3：0.734ms / 30 次；
- W4：1.470ms / 60 次。

这与 `industrialWarehouseRoom → industrialWarehouseReservedTotal → groundLots` 的遍历结构一致：N 增大后，每次 room 检查都会为每个候选仓库重复统计全部地面批次。W5 的显式 sweep 为 1.848ms/60 次；它虽然 N 仍为 20，但 groundLots 从 1000 增到 2000、地图和人口也更大，不能直接和 W4 比较 N 斜率。

### 4.2 食物仓储通用入口

工业批次不进入食物 eligibility，因此下列为 0 是预期，不是探针失效：

| 点 | `storageCanStoreLot` | 食物版 `storageRoom` | `hasRoom` false | `reservedFood` | `granaries` calls/elements | `granariesScan` calls/elements |
|---|---:|---:|---:|---:|---:|---:|
| W0 | 0/0 | 0/0 | 373,229/0 | 0 | 404/3,636 | 908/8,172 |
| W1 | 0/0 | 0/0 | 430,803/0 | 0 | 404/3,636 | 1,024/9,216 |
| W2 | 0/0 | 0/0 | 419,043/0 | 0 | 404/3,636 | 996/8,964 |
| W3 | 0/0 | 0/0 | 405,050/0 | 0 | 404/3,636 | 971/8,739 |
| W4 | 0/0 | 0/0 | 402,859/0 | 0 | 404/3,636 | 964/8,676 |
| W5 | 0/0 | 0/0 | 1,728,535/0 | 0 | 605/10,285 | 1,851/31,467 |

`hasRoom` 对非食物工业批次保持既有“非工具批次放行”的语义，所以 false=0；真正的工业容量过滤发生在 `industrialWarehouseRoom` 和 `stockpileApproach`。

## 5. W5 的混合规模效应

W5 与 W4 都有 20 个堆场，但同时改变：

- 人口：500 → 1000（2×）；
- 批次：1000 → 2000（2×）；
- 地图：64² → 96²；
- 窗口：20s → 30s。

观测：

- reserved groundLots 扫描元素：11.95m → 51.61m（约 **4.32×**）；
- reserved 调用：11,925 → 26,071（约 **2.19×**）；
- `warehouseRoom` 调用：11,805 → 25,951；
- sim total：33.15s → 359.94s（约 **10.86×**）；
- first tick：17.36s → 173.08s；
- 自然 `industrialPickSource` 仅 3 次（没有真实建筑输入订单驱动），但 3 次显式路线计算在 W5 累计 369.1ms，W4 为 27.6ms。

因此 W5 证明“更大人口/批次/地图下，首 tick、寻路、预留扫描和搬运压力会同时放大”，但不能把全部增长归因于堆场数量。

## 6. 缓存失效与 P2/P3 协调点

W4 的主要 dirty 来源：

```json
{
  "reserveLot": 556,
  "reserveLot.worker": 556,
  "industrialWarehouse.bindDestination": 550,
  "food.consume": 400,
  "collectLot.carry": 79,
  "finishLot": 56,
  "leaveLot": 56,
  "industrialWarehouse.add": 38
}
```

W5：

```json
{
  "reserveLot": 1242,
  "reserveLot.worker": 1242,
  "industrialWarehouse.bindDestination": 1236,
  "food.consume": 601,
  "collectLot.carry": 469,
  "finishLot": 246,
  "leaveLot": 246,
  "industrialWarehouse.add": 171
}
```

与 P2/P3 相关、但本轮**只测量不改核心**的疑点：

1. **工业预留没有复用 P6 食物 `storageFacts` 聚合。**  
   `buildStorageFacts` 只统计食物仓储，W0–W4 重建约 508–624 次，且不随堆场 N 单调增长；工业容量走 `industrialWarehouseRoom → industrialWarehouseReservedTotal`，每次都可能遍历 groundLots。P2/P3 可评估是否需要工业 reserved/room 的保守增量缓存或按 lot/warehouse 失效的索引。

2. **认领阶段的失效链较短但重复。**  
   每次成功认领同时出现 `reserveLot`、`reserveLot.worker` 和 `industrialWarehouse.bindDestination`；交付时又有 `finishLot/leaveLot/industrialWarehouse.add`。是否可合并失效、是否存在冗余 mark，需要 P3 用动态观测和最小负控确认，不能仅凭计数改缓存。

3. **`bindDestination` 即使目标为 central fallback 也会 mark dirty。**  
   W0 没有仓库，仍有 494 次 `industrialWarehouse.bindDestination` dirty。这是潜在无效失效来源，但它可能服务于目的地绑定状态，不能直接删除。

4. **寻路成本与 N 的关系需要真实输入订单场景。**  
   本探针没有生产建筑持续消耗 wood/ore，`industrialPickSource` 自然调用只有 3 次。W5 的显式路线计算提示大规模地图下可能有较高单次路径成本，但不能外推为生产链峰值。

P2/P3 若继续，建议复用本目录的 `dirtyBySource`、`reservedGroundElements`、`warehouseRoomMs` 和显式 sweep；任何缓存/物流核心修改仍需独立实验、旧实现对拍和合法增长存档。

## 7. 与 P6 合成 W 系列的对照

P6 旧 W0–W5 使用 granary 形事实源，不能代表工业仓的接收过滤和容量模型。关键差异：

- 旧 W4（500 人/1000 批/20 个合成事实）：storageFacts 重建 1230 次/335.7ms，扫描元素 12,428,443，食物 `storageRoom` 842,905 次，全候选 sweep 2.28ms/29 源。
- 新 W4（真实 20 个工业堆场）：`industrialWarehouseReservedTotal` 扫描 11,949,223 个 groundLot 元素/141.4ms，`industrialWarehouseRoom` 11,805 次/236.4ms，显式工业 sweep 1.470ms/60 次；食物 `storageRoom` 为 0。
- 旧 W5（1000 人/2000 批/20 个合成事实）：扫描 64,113,341 元素、食物 `storageRoom` 3,397,245 次；新 W5：工业 reserved 扫描 51,605,329 元素、`warehouseRoom` 25,951 次/845.3ms。

两者批次语义、仓储类型、候选短路和 worker 路径不同，**不能直接比较性能优劣**；只能说明：食物 facts 与工业 reserved/room 是两条不同的扫描链，P2/P3 应分别建证据。

## 8. 测试与构建

- `node build.mjs`：通过。
- `node tests/industrial-warehouse.mjs`：7/7 通过；日志 `test-runs/industrial-warehouse.log`，退出码 `test-runs/industrial-warehouse.exit`。
- 本轮未改 `src/`，未改经济规则、配方、岗位优先级、仓储算法或物流算法。
- 未运行完整 `tests/core.mjs`/`tools/test-plan.mjs quick`：本轮没有修改测试 selector、parser 或生产代码，P6 已记录的旧 V1/access/lesson30 失败保持不变。

## 9. 复现命令

```bash
cd /home/user/frosthold/_worktrees/perf-p6b
node build.mjs

mkdir -p experiments/fixtures/perf-p6b-2027-01-02/runs
for p in W0 W1 W2 W3 W4 W5; do
  flock -x /tmp/frosthold-perf-bench.lock -c \
    "node experiments/perf/w-real-warehouse-probe.mjs --point=$p --out=experiments/fixtures/perf-p6b-2027-01-02/runs/$p-r1.json" \
    > experiments/fixtures/perf-p6b-2027-01-02/runs/$p-r1.log 2>&1
done

node experiments/perf/summarize-w-real.mjs
```

单档自定义：

```bash
node experiments/perf/w-real-warehouse-probe.mjs \
  --pop=500 --lots=1000 --yards=20 --seconds=20 --size=64 \
  --build-mode=legal \
  --out=experiments/fixtures/perf-p6b-2027-01-02/runs/W4-manual.json
```

可选旧夹具模式：`--build-mode=seed`。

## 10. 未解决风险与下一步

1. **只有单轮。** W5 单轮墙钟约 9.4 分钟，完整 6 点三轮在当前并行代理和 4 核机器上成本高；本轮不把斜率或总耗时当稳定收益。
2. **完成态是强制的。** 合法放置和石材成本真实，但施工劳动、木材交付和自然完工未测；不能据此评价堆场建设吞吐。
3. **批次是注入的。** 没有真实采集、生产消耗、订单/库存闭环；工业堆场经济收益必须另用合法增长存档验证。
4. **W5 不是纯 N 实验。** 人口、批次、地图、窗口同时变化，只能报告混合规模效应。
5. **路径成本未被生产需求触发。** 自然 `industrialPickSource` 只有少量调用；真实供需下的输入拣货、远程取货和瓶颈需要单独场景。
6. **P2/P3 结论待协调。** 本轮只提供 reserved/room 扫描、失效来源和显式 sweep 证据，未改缓存、未复制查询实现。
7. **容量满后的行为需更长窗口。** W1–W5 末大量批次仍在地面或在途，20–30 秒窗口不足以判断长期入库、积压、承运竞争或堆场周转。
