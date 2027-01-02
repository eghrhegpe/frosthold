# W0–W5 真实工业堆场规模探针（单轮）

> 真实 `warehouse` 建筑、真实 wood/stone/ore 地面批次与现有 reserve/stockpile/pathfinding/finish 路径。默认用 GameAPI 合法放置（立即扣 5 石），再用实验完成态夹具结束施工；完成态不代表真实建设劳动。批次是注入的生产输出，**只测查询/搬运计算复杂度，不代表工业堆场经济收益**。W 系列仅单轮，不能把波动当稳定收益。

## 1. 规模与运行指标

| 点 | N | 人口/批次/尺寸/秒 | 进程内 elapsed ms | sim total ms | first/p50/p95/末秒 ms | 仓存/在途预留/剩余 | 认领成功/尝试 | 入库量/完成事件 | 仍在地面 | digest |
|---|---:|---|---:|---:|---|---:|---:|---:|---:|---|
| W0 | 0 | 500/1000/64²/20s | 12,291.3 | 11,432.3 | 5,541.5/8.9/20.3/13.3 | 0/0/0 | 494/494（失败 0） | 0/0 | 1,000 | `0cf53f9922320443` |
| W1 | 1 | 500/1000/64²/20s | 20,194.6 | 17,672 | 4,021.3/19.5/70.6/25.3 | 42/18/0 | 610/610（失败 0） | 232/116 | 884 | `ebf1e3d23032acf7` |
| W2 | 5 | 500/1000/64²/20s | 23,841.4 | 15,686.8 | 4,819.1/16.8/48.9/31.7 | 102/198/0 | 582/582（失败 0） | 180/90 | 910 | `bf3137e56b606b1d` |
| W3 | 10 | 500/1000/64²/20s | 36,560.2 | 20,637.1 | 8,462.6/12/59.3/23.6 | 88/512/0 | 557/557（失败 0） | 126/63 | 937 | `e8cd185d61ce2775` |
| W4 | 20 | 500/1000/64²/20s | 61,156.4 | 33,146.2 | 17,362.3/12.7/81.9/20.7 | 76/988/136 | 550/550（失败 0） | 112/56 | 944 | `7aea73e0041a1077` |
| W5 | 20 | 1000/2000/96²/30s | 563,811 | 359,939.5 | 173,075.7/64.7/698/476.6 | 342/858/0 | 1236/1236（失败 0） | 492/246 | 1,754 | `cfe7d6b3509566a3` |

> 进程内 elapsed=`bootMs+setupMs`，其中 `setupMs` 已包含 `runTicks`；不含 Node 启动和外层 flock 等待。外层串行命令区间约为 W0 18s、W1 21s、W2 34s、W3 72s、W4 72s、W5 577s。

## 2. 仓储查询与扫描量

| 点 | warehouse() 调用/建筑扫描元素 | reservedTotal 调用/groundLots 扫描元素/ms | warehouseRoom 调用/ms | stockpileApproach 调用/ms | reachableApproach 调用/ms | pickSource 调用/ms | storageFacts 重建/ms | dirty/active | 显式 N×3 room sweep ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| W0 | 997/279,160 | 0/0/0 | 0/0 | 537/1,107 | 770/1,280.7 | 3/5.5 | 508/70.2 | 1,953/510 | 0（0 次） |
| W1 | 1,223/343,663 | 703/696,729/20.4 | 697/30.6 | 952/1,102 | 1,592/1,185.1 | 3/16.1 | 624/77.8 | 2,853/626 | 0.076（3 次） |
| W2 | 1,408/401,280 | 3,264/3,253,848/55.3 | 3,234/85.7 | 859/1,120.3 | 1,377/1,159.8 | 3/56.9 | 596/73.3 | 2,682/598 | 0.35（15 次） |
| W3 | 1,519/440,510 | 6,141/6,147,228/89 | 6,081/139.5 | 684/1,060.9 | 1,464/952.8 | 3/30 | 571/74.8 | 2,396/573 | 0.734（30 次） |
| W4 | 1,701/510,300 | 11,925/11,949,223/141.4 | 11,805/236.4 | 629/852.1 | 1,353/693.6 | 3/27.6 | 564/77.4 | 2,307/566 | 1.47（60 次） |
| W5 | 3,439/1,970,547 | 26,071/51,605,329/629.6 | 25,951/845.3 | 1,705/5,330.3 | 2,852/5,115.7 | 3/369.1 | 1,250/396.3 | 5,469/1,252 | 1.848（60 次） |

### 食物仓储通用入口（工业批次不经过 food eligibility）

| 点 | storageCanStoreLot 调用/false | storageRoom(food) 调用/false | hasRoom 调用/false | reservedFood 调用 | granaries 调用/元素 | granariesScan 调用/元素 | industrialWarehouseActive 调用/建筑元素 |
|---|---:|---:|---:|---:|---:|---:|---:|
| W0 | 0/0 | 0/0 | 373,229/0 | 0 | 404/3,636 | 908/8,172 | 494/138,320 |
| W1 | 0/0 | 0/0 | 430,803/0 | 0 | 404/3,636 | 1,024/9,216 | 610/171,410 |
| W2 | 0/0 | 0/0 | 419,043/0 | 0 | 404/3,636 | 996/8,964 | 582/165,870 |
| W3 | 0/0 | 0/0 | 405,050/0 | 0 | 404/3,636 | 971/8,739 | 557/161,530 |
| W4 | 0/0 | 0/0 | 402,859/0 | 0 | 404/3,636 | 964/8,676 | 550/165,000 |
| W5 | 0/0 | 0/0 | 1,728,535/0 | 0 | 605/10,285 | 1,851/31,467 | 1,236/708,228 |

`storageCanStoreLot`、食物版 `storageRoom` 与 `reservedFood` 为 0，是因为注入的 wood/stone/ore 不满足食物批次分支；这不是包装器失效。`hasRoom` 对非食物批次保持既有放行语义，因此 false=0。

## 3. W0–W4 每增加 1 个堆场的线性斜率（最小二乘，单轮）

| 指标 | 斜率/堆场 | 解读 |
|---|---:|---|
| simTotalMs | 958.266 | 含首 tick、寻路、搬运和当前机器负载；不是稳定边际成本。 |
| warehouseCalls | 30.612 | `industrialWarehouses()` 调用次数。 |
| warehouseBuildingElements | 10,276.572 | 每次 `industrialWarehouses()` 都扫描全部 buildings。 |
| reservedCalls | 593.311 | `industrialWarehouseReservedTotal()` 调用次数。 |
| reservedGroundElements | 594,768.019 | 每次预留统计线性扫描 groundLots 的元素数；随在途批次和 N 共同变化。 |
| reservedMs | 6.788 | 预留扫描总耗时。 |
| warehouseRoomCalls | 587.311 | `industrialWarehouseRoom()` 调用次数。 |
| warehouseRoomMs | 11.388 | 仓库容量/预留查询总耗时。 |
| stockpileCalls | -6.343 | 自然搬运路由调用次数；受认领/交付节奏影响，不应解读为 N 成本。 |
| stockpileMs | -12.706 | 总耗时；单轮中调用数随搬运进度变化。 |
| reachableCalls | 11.146 | 实际寻路调用数。 |
| reachableMs | -28.389 | 实际寻路总耗时；还受人口、批次和地图规模影响。 |
| factsBuilds | -0.073 | food storageFacts 重建次数；工业仓不在该 food facts 内，斜率接近 0。 |
| dirtyCalls | -5.293 | 派工缓存失效总次数；主要由 reserve/worker/bind/finish 驱动。 |

受控显式 sweep（每仓×3 物资、真实 `industrialWarehouseRoom`，扫描当前 groundLots）：W0=0，W1=0.076ms，W2=0.350ms，W3=0.734ms，W4=1.470ms；W5=1.848ms（但 W5 有 2000 批次和更大地图，不能与 W4 直接比 N 斜率）。

## 4. W5 与 W4 的规模差异

W5 保持 20 个堆场，但人口 1000/500、批次 2000/1000、地图 96² vs 64²、窗口 30s vs 20s。groundLots 扫描元素约为 W4 的 **4.32×**，reserved 调用 **2.19×**，sim 墙钟区间 **10.86×**。这些是人口/批次/地图/窗口的混合规模效应，不是纯堆场 N 斜率。

## 5. 缓存失效来源（W4/W5）

### W4

```json
{
  "dirtyBySource": {
    "food.consume": 400,
    "offerBuildingInputLot": 6,
    "reserveLot": 556,
    "reserveLot.worker": 556,
    "flour.consume": 4,
    "offerBuildingInputLot.pushed": 6,
    "collectLot.carry": 79,
    "industrialWarehouse.bindDestination": 550,
    "finishLot": 56,
    "leaveLot": 56,
    "industrialWarehouse.add": 38
  },
  "clearsBySource": {
    "offerBuildingInputLot": 6,
    "reserveLot": 556,
    "offerBuildingInputLot.pushed": 4
  }
}
```

### W5

```json
{
  "dirtyBySource": {
    "food.consume": 601,
    "offerBuildingInputLot": 6,
    "reserveLot": 1242,
    "reserveLot.worker": 1242,
    "flour.consume": 4,
    "offerBuildingInputLot.pushed": 6,
    "collectLot.carry": 469,
    "industrialWarehouse.bindDestination": 1236,
    "finishLot": 246,
    "leaveLot": 246,
    "industrialWarehouse.add": 171
  },
  "clearsBySource": {
    "offerBuildingInputLot": 6,
    "reserveLot": 1242,
    "offerBuildingInputLot.pushed": 4
  }
}
```

## 6. 复现

```bash
cd /home/user/frosthold/_worktrees/perf-p6b
for p in W0 W1 W2 W3 W4 W5; do
  flock -x /tmp/frosthold-perf-bench.lock -c "node experiments/perf/w-real-warehouse-probe.mjs --point=$p --out=experiments/fixtures/perf-p6b-2027-01-02/runs/$p-r1.json"
done
node experiments/perf/summarize-w-real.mjs
```
