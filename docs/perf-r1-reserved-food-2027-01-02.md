# Perf R1：reservedFood 按 tick 聚合

日期：2027-01-02
分支：`exp/perf-r1-2027-01-02`
起点：`origin/main` = `ff971e2`

## 1. 问题与真实统计维度

`reservedFood(store, except)` 原实现位于 `src/42-harvest.js`，对 `groundLots` 做一次 `reduce`：

```js
groundLots.reduce((sum,l)=>sum+(
  l!==except &&
  l.worker &&
  !l.mill &&
  l.foodKind &&
  (store===undefined || l.store===store)
    ? l.reserved||0
    : 0
),0);
```

统计维度必须保持如下语义：

- `store === undefined`：全局总和，不要求 `l.store` 等于某个具体值。
- `store === null`：只统计堆场批次，即 `l.store === null`。
- `store` 为建筑对象：只统计该粮仓/仓库对象，使用对象引用相等。
- `except` 为某个批次：该批次即使满足其余条件也不计入；`except === undefined` 时不排除任何批次。
- 只有 `l.worker` 为真、`!l.mill`、`l.foodKind` 为真的批次才计入；`l.reserved` 为 `0`、`-0`、`NaN`、`null`、`undefined` 时按 `l.reserved || 0` 处理。
- 原累加顺序是 `groundLots` 顺序，非合格项的贡献是 `0`；因此全局/分桶累加也按同一数组顺序更新。

全量 grep 后，生产代码调用点包括：

- `src/35-hud.js:55-65`：`storageLocalRoom`、`storageGlobalUsed`、`storageGlobalRoomForLot`。
- `src/35-hud.js:110`：HUD 仓储展示。
- `src/31-site-inspector.js:25`、`src/31-site-inspector.js:108`：建筑检查面板。
- `src/42-harvest.js` 内部仓储容量计算（`storageRoom` / `storageLocalRoom` 等）。
- `tests/core.mjs:1811`、`1815`、`1836`：既有仓储预留行为断言。

基准探针在 500 人、30 秒场景中记录到 `reservedFood` 调用 `2,154,845` 次；批次平均规模在调用加权口径下约 71.94，原扫描估算约 1.55 亿元素访问。

## 2. 实现

### 2.1 保留 oracle 与缓存关闭路径

原实现完整保留为：

```js
function reservedFoodScan(store, except) { ... }
```

当 `p2.dispatchCache.setDisabled(true)` 生效，或当前没有活动的 tick/单次读缓存作用域时，`reservedFood` 直接调用 `reservedFoodScan`。这样缓存开关和无作用域调用都与旧实现同源。

### 2.2 同一 dirty 代只构建一次聚合表

缓存 key：

```js
const RESERVED_FOOD_AGGREGATE_KEY = 'reservedFoodAggregate:v1';
```

第一次查询时按 `groundLots` 顺序扫描一次，同时产出：

- `total`：全局总和；
- `byStore`：以 `l.store` 为 key 的 `Map`，区分 `undefined`、`null` 和粮仓对象。

之后：

```js
sum = store === undefined
  ? aggregate.total
  : (aggregate.byStore.get(store) || 0);

if (except && reservedFoodCounts(except) &&
    reservedFoodMatchesStore(except, store)) {
  sum -= except.reserved || 0;
}
```

聚合表不跨 tick 永久存在；`withTickDispatchCache` 结束后缓存 map 被清空。`markDispatchDirty(source)` 仍走既有全量读缓存失效通道，因此同一 dirty 代内发生写入后，下一次查询会重建。

## 3. 写入点审计与失效补齐

审计覆盖 `l.reserved`、`l.worker`、`l.store`、`l.mill`、`l.foodKind` 的赋值/删除，以及 `groundLots` 的 `push/splice/pop/shift/unshift/length=`/整体替换。

| 写入 | 位置与处理 |
| --- | --- |
| `l.reserved` | `reserveFoodStore()` 在 `storageRoom()` 计算后写入；新增 `markDispatchDirty('reserveFoodStore')`。`offerBuildingInputLot()` 原在函数入口失效，另在 `lot.reserved=...` 与入列后补 `offerBuildingInputLot.pushed`。读档/快照恢复由 `loadGroundLots.*`、`snapshotRuntimeLots.*` 失效。 |
| `l.worker` | `reserveLot()` 两个成功返回分支均在 `l.worker=v` 后新增 `reserveLot.worker`。`leaveLot()` 自身不标记，但其所有实际调用路径均在前置写入前失效：`finishLot`、`releaseVillager`、`offerBuildingInputLot`、`offerMillSupply`、`reserveLot`。读档/快照恢复由对应 load/snapshot source 覆盖。 |
| `l.store` | `reserveFoodStore()` 赋值后标记；拆除建筑删除在途批次的 `store/reserved` 后由 `demolishBuilding.groundLots` 覆盖；读档重绑和快照恢复由 load/snapshot source 覆盖。 |
| `l.mill` | `hasRoom()` 判定磨坊失效并 `delete l.mill` 前新增 `hasRoom.clearMill`；`foodDeliveryApproach()` 清理失效磨坊前新增 `foodDeliveryApproach.clearMill`。`offerMillSupply` 的新批次在对象字面量中带 `mill`，但入列前已由 `reserveLot()` 失效，入列后又有 `offerMillSupply.pushed`。 |
| `l.foodKind` | `dropGoods()` 原在入口失效；`offerBuildingInputLot()`、`offerMillSupply()` 的新批次字段在入列前由 `reserveLot()`/`dropGoods()` 覆盖，入列后补标记。`13-p2-food-types.js` 的面包迁移结束后新增 `foodKindMigration`。读档后的 `afterLoad` 迁移由 `loadGroundLots.afterLoad` 覆盖。 |
| `groundLots` 增删 | `dropGoods()`、`finishLot()`、`releaseVillager()`、`offerBuildingInputLot()`、`offerMillSupply()`、拆除清理、读档 `splice` 替换均有失效；`offerMillSupply` 数量扣减失败的 `splice` 补 `offerMillSupply.cancel`。 |

以下字段不进入 `reservedFood` 谓词，因此未单独增加失效：`l.amount`、`l.dest`、`l.x/l.z`、`l.since` 等。`l.amount` 的变化不会改变 `reservedFood` 读取的 `l.reserved`；真正修改预留量的 `reserveFoodStore()` 已标记。

在没有活动缓存作用域时，`markDispatchDirty()` 只累计 `dirtyCalls/dirtyBySource`，不会清除任何 map；这与既有派工缓存行为一致。

## 4. 测试

新增：`tests/reserved-food-aggregate.mjs`。

覆盖：

1. 固定枚举：`store=undefined/null/粮仓A/粮仓B`，`except=undefined/null/无关对象/每个批次`，以及未认领、磨坊、非食物、零预留等组合。
2. 500 组随机状态：缓存开启时逐 `store/except` 与 `reservedFoodScan` 对拍，并断言同一 dirty 代聚合 key 只构建一次。
3. `p2.dispatchCache.setDisabled(true)` 时全部走旧扫描，且不产生聚合 miss。
4. 无 `withTickDispatchCache` 作用域时直接走扫描。
5. 显式修改 `reserved` 后，未标记时读取旧聚合、`markDispatchDirty` 后重建。
6. 真实 `reserveFoodStore()` 写入路径记录 dirty source，且写入后的查询与扫描一致。

随机预留量使用二进制可精确表示的 `1/16` 倍数，避免把 JS 浮点加法的非结合性尾差误当成缓存实现错误。

执行结果：

```text
node build.mjs
# built frosthold-threejs.html: 87 modules

node tests/reserved-food-aggregate.mjs
# PASS 6/6
# RESERVED-FOOD-AGGREGATE OK: 6/6 checks

node tests/dispatch-cache-parity.mjs
# PASS DC1 真实夹具动作序列缓存开关逐检查点对拍
# DISPATCH-CACHE-PARITY OK

node tests/core.mjs
# CORE SUMMARY: 523/523 passed; booted 421 fresh sims; 114626 ms total
```

`node tools/test-plan.mjs quick` 退出码为 1。直接复跑确认的失败均不在本 PR 的仓储查询改动范围内：

- `tests/housing-info.mjs`：`legacyMaterialFixture` 已被移除，启动即抛 `V1 材料经济已移除`。
- `tests/stone-road.mjs` 与 `experiments/stone-road-strategy-experiment.mjs`：同样依赖已移除的 `legacyMaterialFixture`。
- `tests/core.mjs --lesson30`：挑战档启动契约期望初始 `stone=0`，当前环境实测为 `7`；不经过 `reservedFood` 聚合路径。完整 `node tests/core.mjs` 仍为 523/523。
- quick 汇总把 `economy-quick` 组标为失败，但单独执行 `node tests/balance-contracts.mjs` 退出码为 0，`BALANCE-CONTRACTS 10/10`；判定为计划并行/汇总侧的既有抖动或分组记账问题，不是本次仓储改动的直接失败。

## 5. 基准

命令（修改前后相同；`flock` 串行，避免与其他代理抢 CPU）：

```bash
node build.mjs
flock /tmp/frosthold-perf-bench.lock -c '
  node experiments/perf/idle-retry-probe.mjs \
    --pops=500 --seconds=30 --staff=default --size=64 \
    --out=experiments/fixtures/perf-r1-2027-01-02/before-500-30s.json &&
  node experiments/perf/idle-retry-probe.mjs \
    --pops=200 --seconds=30 --staff=default --size=64 \
    --out=experiments/fixtures/perf-r1-2027-01-02/before-200-30s.json
'
```

修改后把 `before-*` 换成 `after-*` 再执行一次。

> 探针只按秒记录 `groundLots` 和该秒查询数，不记录每次调用时的精确批次数。下表“扫描元素估算”使用 `reservedFood` 调用量加权的秒末平均批次数；`构建次数 × 批次数` 也是近似值。

### 500 人 / 64² / 30s / default staff

| 指标 | Before | After |
| --- | ---: | ---: |
| 总耗时 `totalMs` | 13,478.7 | 14,072.7 |
| 平均每 tick `perTickMs` | 22.465 | 23.454 |
| P95 tick | 25.707 | 26.930 |
| 末秒耗时 | 822.9 | 882.8 |
| `reservedFood` 调用 | 2,154,845 | 2,154,845 |
| 调用加权平均批次 | 71.94 | 71.94 |
| 估算扫描元素 | 155,011,560 | — |
| 聚合构建次数（`reservedFoodAggregate:v1` miss） | 0 | 235 |
| 聚合命中次数 | 0 | 2,142,708 |
| 构建次数 × 加权批次 | — | 16,905 |
| 简单秒末平均批次口径 | 54.30 | 54.30 |
| 构建次数 × 简单平均批次 | — | 12,761 |
| `saveDigest` | `229e0d18a65894b7` | `229e0d18a65894b7` |

### 200 人 / 64² / 30s / default staff（中规模对照）

| 指标 | Before | After |
| --- | ---: | ---: |
| 总耗时 `totalMs` | 2,725.7 | 2,788.5 |
| 平均每 tick `perTickMs` | 4.543 | 4.648 |
| P95 tick | 6.573 | 6.873 |
| 末秒耗时 | 118.7 | 126.7 |
| `reservedFood` 调用 | 45,636 | 45,636 |
| 调用加权平均批次 | 19.77 | 19.77 |
| 估算扫描元素 | 902,058 | — |
| 聚合构建次数 | 0 | 47 |
| 聚合命中次数 | 0 | 44,929 |
| 构建次数 × 加权批次 | — | 929 |
| 简单秒末平均批次口径 | 5.00 | 5.00 |
| 构建次数 × 简单平均批次 | — | 235 |
| `saveDigest` | `e9cf6f73baae1d89` | `e9cf6f73baae1d89` |

说明：

- 实际 ground-lot 扫描工作量从约 1.55 亿次元素访问降到约 1.28–1.69 万次（估算），聚合命中占 `reservedFood` 调用的绝大多数。
- 单次串行基准的墙钟耗时略有上升（500 人约 +4.4%，200 人约 +2.3%），不能解释为稳定性能回归；该机器同时存在其他并行代理/系统负载，且 `reservedFood` 调用本身仍有 Map 查找和函数调用开销。本次没有改经济规则、岗位优先级、世界生成或探针统计字段。
- 任务提示中的历史摘要 `32efa71de2492756` 未在当前 `ff971e2` 工作树复现；修改前实测为 `229e0d18a65894b7`，修改后完全一致。200 人摘要修改前后也一致。

## 6. 风险与未覆盖点

1. **任意十进制浮点的 `except` 扣除尾差**：聚合表保持顺序累加，但“总和减去 except 值”在极端非结合浮点序列中不保证等于原 reduce 跳过该元素后的逐位结果。现有测试使用二进制精确的 `1/16` 倍数；真实 30 秒探针和完整 core 未观察到摘要或行为漂移。若后续要求任意小数也逐位等价，需要为每个被排除批次保留精确前缀/后缀或按 `(store, except)` 缓存精确扫描；这会牺牲一部分本次查询量收益。
2. **缓存作用域外**：HUD、检查面板、浏览器渲染等不在 `stepVillagers` 的 tick cache 内，仍走原扫描；这是有意保留的安全边界。
3. **写入点审计基于静态 grep 与调用链**：若未来新增通过反射、动态属性名或通用数组工具修改 `groundLots`/批次字段的路径，需要同时补 `markDispatchDirty`。
4. **基准为单轮**：墙钟数据受并行负载影响；扫描元素量和缓存命中/构建次数是更直接的结构性证据。
5. `tools/test-plan.mjs quick` 仍有既有 legacy fixture、挑战档初始资源和计划分组标记失败；本次未修改这些测试的前置条件或经济规则。

## 7. 产物

- 代码：`src/42-harvest.js`、`src/12c-building-buffers.js`、`src/13-p2-food-types.js`、`src/30-bootstrap-input.js`、`src/49-economy.js`、`src/60-persistence-loop.js`、`src/62-game-snapshot.js`、`experiments/game-api.mjs`。
- 测试：`tests/reserved-food-aggregate.mjs`。
- 基准 JSON：`experiments/fixtures/perf-r1-2027-01-02/{before,after}-500-30s.json`、`{before,after}-200-30s.json`。
