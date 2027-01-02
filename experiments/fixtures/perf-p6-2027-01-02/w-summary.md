# W0–W5 合成仓储事实规模探针（单轮）

> 合成 granary 形事实源只用于测量仓储事实构建、扫描、预留/承运查询和缓存失效的计算复杂度；不代表工业堆场经济收益，也未改动 `src/` 仓储/物流算法或复制查询实现。

| 点 | 人口/批数/新增事实 | 尺寸/时长 | wall ms | sim total ms | first/p50/p95/末秒 ms | facts 重建/耗时 | scan calls/elements | storageRoom calls | 全候选 sweep ms | 认领成功/尝试 | 交付/仍在场 | cache dirty/active clears | digest |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| W0 | 500/1000/0 | 64²/20s | 13786 | 12579 | 6466/9.1/20/13.2 | 1008/179.0 | 382,658/3,443,922 | 755,945 | 0.58（9 源） | 496/496 | 2/998 | 1963/1010 | `bd6cdb4a1eeb5cbe` |
| W1 | 500/1000/1 | 64²/20s | 17599 | 16364 | 9490/9.3/19/12.0 | 1002/207.1 | 381,642/3,816,420 | 754,396 | 0.66（10 源） | 494/494 | 0/1000 | 1942/1004 | `12862abf06167793` |
| W2 | 500/1000/5 | 64²/20s | 26779 | 25596 | 13411/12.1/55/28.0 | 1195/274.2 | 427,267/5,981,738 | 825,666 | 0.96（14 源） | 558/558 | 65/935 | 2420/1197 | `29f02835813f8d02` |
| W3 | 500/1000/10 | 64²/20s | 26839 | 25666 | 11813/17.6/71/34.0 | 1348/315.0 | 455,716/8,658,604 | 875,578 | 1.40（19 源） | 609/609 | 116/884 | 2758/1350 | `4566d722cf17fe4d` |
| W4 | 500/1000/20 | 64²/20s | 38453 | 37269 | 19250/12.5/93/41.6 | 1230/335.7 | 428,567/12,428,443 | 842,905 | 2.28（29 源） | 570/570 | 76/924 | 2483/1232 | `20853d062ba6b519` |
| W5 | 1000/2000/20 | 96²/30s | 163236 | 159444 | 81280/29.5/337/199.4 | 2536/1765.7 | 1,732,793/64,113,341 | 3,397,245 | 6.07（37 源） | 1172/1172 | 178/1822 | 4933/2538 | `4c9f5e747380f60a` |

## 缓存失效来源（W4 示例）

```json
{
  "dirtyBySource": {
    "food.consume": 400,
    "offerBuildingInputLot": 6,
    "reserveLot": 576,
    "reserveLot.worker": 576,
    "flour.consume": 4,
    "offerBuildingInputLot.pushed": 6,
    "collectLot.carry": 117,
    "reserveFoodStore": 570,
    "finishLot": 76,
    "food.add": 76,
    "leaveLot": 76
  },
  "clearsBySource": {
    "offerBuildingInputLot": 6,
    "reserveLot": 576,
    "offerBuildingInputLot.pushed": 4,
    "reserveFoodStore": 570,
    "leaveLot": 76
  },
  "memoHits": 1811823,
  "memoMisses": 840617,
  "memoHitTopKeys": [
    {
      "key": "storageFacts:v1",
      "count": 1650876
    },
    {
      "key": "heatingFuelSupply",
      "count": 26154
    },
    {
      "key": "fuelReserveGate",
      "count": 26154
    },
    {
      "key": "firewoodProcessingReserve",
      "count": 26148
    },
    {
      "key": "inputEntries:gather|",
      "count": 19008
    },
    {
      "key": "inputEntries:lumber|",
      "count": 13824
    },
    {
      "key": "inputEntries:granary|",
      "count": 13824
    },
    {
      "key": "inputEntries:woodcutter|",
      "count": 9216
    },
    {
      "key": "inputEntries:mine|",
      "count": 6912
    },
    {
      "key": "inputEntries:blacksmith|",
      "count": 6336
    },
    {
      "key": "inputEntries:bakery|",
      "count": 3153
    },
    {
      "key": "inputEntries:barn|",
      "count": 1728
    }
  ],
  "memoMissTopKeys": [
    {
      "key": "buildingInputTotal:flour",
      "count": 1230
    },
    {
      "key": "storageFacts:v1",
      "count": 1230
    },
    {
      "key": "reservedFoodAggregate:v1",
      "count": 1230
    },
    {
      "key": "millGrainTotal:v1",
      "count": 1230
    },
    {
      "key": "inputEntries:bakery|",
      "count": 582
    },
    {
      "key": "heatingFuelSupply",
      "count": 578
    },
    {
      "key": "fuelReserveGate",
      "count": 578
    },
    {
      "key": "fuelCoverTarget",
      "count": 578
    },
    {
      "key": "millSupplyGlobalReady:v1",
      "count": 576
    },
    {
      "key": "flourBufferTarget",
      "count": 576
    },
    {
      "key": "activeBakeryExists",
      "count": 576
    },
    {
      "key": "flourCommitted",
      "count": 576
    }
  ]
}
```

## 复现

```bash
for p in W0 W1 W2 W3 W4 W5; do
  flock -x /tmp/frosthold-perf-bench.lock -c "node experiments/perf/w-storage-scale-probe.mjs --point=$p --out=experiments/fixtures/perf-p6-2027-01-02/runs/$p-r1.json"
done
```
