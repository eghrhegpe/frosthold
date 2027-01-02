# Frosthold R6 大规模性能验收矩阵（全量验收）

- 生成时间：2027-01-01T21:31:15.127Z
- 分支：`exp/perf-r6-final-2027-01-02`，HEAD：`d46d8984708b9eeec57038cd3d23bb208d503a25`，origin/main：`d46d8984708b9eeec57038cd3d23bb208d503a25`
- seed：`77`；冒烟模式：**否（全量）**
- 锁：每个子进程通过 `flock -x /tmp/frosthold-perf-bench.lock` 串行执行。

| 场景 | 地图 | 人口 | staff | completeAll | 模拟时长 | 总耗时 | 首 tick | 平均/p95 tick | 末秒平均 tick | 关键查询/搬运 | 摘要 |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---|
S1 正常经营稳态城镇 | 36² | 32 | default | 1 | 360s | 9281ms | 67.7ms | 1.3/1.8ms | 1.5ms | offerPickup=7691<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `336c6aa12af68556`
S2 中型城镇 | 64² | 200 | default | 1 | 30s | 4499ms | 305.5ms | 7.5/10.0ms | 7.0ms | offerPickup=4205<br>hasRoom=625/0<br>store=572/0<br>room=2860<br>reserved=0 | `4e7039a1d5acb9eb`
S3 空闲派工压力 | 64² | 500 | default | 1 | 30s | 13308ms | 809.1ms | 22.2/28.9ms | 22.4ms | offerPickup=10665<br>hasRoom=16718/0<br>store=10687/0<br>room=106870<br>reserved=0 | `32efa71de2492756`
S4 长时间物资积累 | 64² | 500 | default | 1 | 90s | 37535ms | 782.7ms | 20.9/29.7ms | 22.9ms | offerPickup=32656<br>hasRoom=183677/0<br>store=99225/0<br>room=992250<br>reserved=0 | `e7b8d05a19847f4a`
S5a 大地图派工：建筑已完成（completeAll=1） | 128² | 1000 | default | 1 | 30s | 33875ms | 6847.3ms | 56.5/66.4ms | 39.4ms | offerPickup=21321<br>hasRoom=17/0<br>store=0/0<br>room=0<br>reserved=0 | `ce134f4456fe718e`
S5b 大地图派工：保留未收尾建筑（completeAll=0） | 128² | 1000 | default | 0 | 30s | 21372ms | 6505.8ms | 35.6/47.3ms | 25.6ms | offerPickup=21284<br>hasRoom=17/0<br>store=0/0<br>room=0<br>reserved=0 | `5d7bd74a0d0ad823`
S6 全员就业压力 | 128² | 1000 | raised | 0 | 30s | 33072ms | 14510.7ms | 55.1/56.7ms | 34.5ms | offerPickup=2254<br>hasRoom=35/0<br>store=0/0<br>room=0<br>reserved=0 | `559d25a91995bea2`
S7 森林方案密度 | 64² | 500 | default | 1 | 90s | 55950ms | 310.3ms | 31.1/51.8ms | 30.8ms | offerPickup=33693<br>hasRoom=0/40943<br>store=0/24261<br>room=0<br>reserved=0 | `99959acbba5eb9cf`
S8 真实地面物资搬运批次 | 64² | 500 | default | 1 | 30s | 17001ms | 5899.2ms | 28.3/44.5ms | 26.7ms | offerPickup=529<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0<br>claim=529/1000<br>deliver=53<br>ground=947<br>carry=76 | `ec6d11f1fe7875b9`

## 复现命令

```bash
# 先构建工作树根目录的 frosthold-threejs.html（不入库）
node build.mjs

# 极小冒烟：每个场景 1 秒、人口最多 32；S8 只注入 32 批
node experiments/perf/acceptance-matrix.mjs --smoke \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json

# 重新执行全量矩阵
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz
```

## 每个场景的实际命令
### S1 正常经营稳态城镇

- 构造：36² seed77；11屋/3采集/3伐木/2木工/1采矿/1铁匠/1磨坊/1烘焙/4粮仓/2畜棚；初始食物400、木240、石120、工具24、柴火120；seedBuild 完成，default staff。
- 测量范围：长时稳态调度与查询计数；不覆盖法律建造、人口增长、季节作物或经济平衡。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S1 --seed=77 --size=36 --pops=32 --seconds=360 --staff=default --complete-all=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S1.json"
```

### S2 中型城镇

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=200 --seconds=30 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S2.json"
```

### S3 空闲派工压力

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=30 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S3.json"
```

### S4 长时间物资积累

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff；90s 观察长期 groundLots/库存/派工累积。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=90 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S4.json"
```

### S5a 大地图派工：建筑已完成（completeAll=1）

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=default --size=128 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S5a.json"
```

### S5b 大地图派工：保留未收尾建筑（completeAll=0）

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=0。当前 seedBuild 通常直接完成，因此该开关主要保留初始前沿厅/未完成对象；输出 incompleteBuildings 用于核实。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=default --size=128 --completeAll=0 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S5b.json"
```

### S6 全员就业压力

- 构造：idle-retry-probe 合成城镇，seed77，raised staff（岗位上限约2倍），completeAll=0，与已记录的 raised 首 tick 口径一致。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=raised --size=128 --completeAll=0 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S6.json"
```

### S7 森林方案密度

- 构造：先在 seed77 的 64² 世界上按确定性 cell hash 注入约5200棵成熟活树（选中非水/非建筑格，每格1棵，再给哈希靠前的格子加第2棵），随后建标准500人压力城镇并 completeAll。
- 测量范围：高密度森林下的调度/查询与树数；不改变正式森林生成规则。
- S7 实测：活树 **5200**，目标 5200，森林格 4038，合格格 4038；方案：post-boot deterministic cell hash; selected non-water/non-built cells become forest; 1 tree/cell then extra tree for first hash-ordered cells

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S7 --seed=77 --size=64 --pops=500 --seconds=90 --staff=default --complete-all=1 --forest-target=5200 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S7.json"
```

### S8 真实地面物资搬运批次

- 构造：标准500人城镇完成后，清空食物库存并把所有居民置为 idle/haul；在1000个真实可行走格创建 food/grain 地面批次（每批0.01），运行时把粮仓/畜棚容量常量提升到20000，避免无仓容。认领、搬运、交付由 reserveLot/finishLot 包装计数。
- 测量范围：证明批次被真实认领、携带和交付；不是只创建无人处理的 lot 对象。
- S8 搬运：创建 1000，首 tick 仓容可存 1000/1000，认领成功 529，交付 53，仍在场 947，搬运中 476，当前携带 76，认领人数 476。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S8 --seed=77 --size=64 --pops=500 --seconds=30 --staff=default --complete-all=1 --lots=1000 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs-final/S8.json"
```

## 结果说明

- 本文件由全量矩阵生成；解读、目标达成和前后对照见 `docs/perf-r6-acceptance-matrix-2027-01-02.md`。

