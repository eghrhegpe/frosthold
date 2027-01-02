# Frosthold R6 大规模性能验收矩阵（夹具冒烟）

- 生成时间：2027-01-01T20:17:26.613Z
- 分支：`exp/perf-r6-2027-01-02`，HEAD：`ff971e22b9fc5155162b4e14d2f7c40f37b6ff12`，origin/main：`d3beb5bf7ebee1efda0ebc63cfebc8f4368927ed`
- seed：`77`；冒烟模式：**是（仅验证夹具）**
- 锁：每个子进程通过 `flock -x /tmp/frosthold-perf-bench.lock` 串行执行。

| 场景 | 地图 | 人口 | staff | completeAll | 模拟时长 | 总耗时 | 首 tick | 平均/p95 tick | 末秒平均 tick | 关键查询/搬运 | 摘要 |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---|
S1 正常经营稳态城镇 | 36² | 32 | default | 1 | 1s | 125ms | 91.3ms | 6.3/9.5ms | 6.3ms | offerPickup=811<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `eeeaf39f884b0c9c`
S2 中型城镇 | 64² | 32 | default | 1 | 1s | 249ms | 212.0ms | 12.5/212.0ms | 12.5ms | offerPickup=811<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `6d592a100f45d23d`
S3 空闲派工压力 | 64² | 32 | default | 1 | 1s | 262ms | 223.2ms | 13.1/223.2ms | 13.1ms | offerPickup=811<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `6d592a100f45d23d`
S4 长时间物资积累 | 64² | 32 | default | 1 | 1s | 229ms | 192.0ms | 11.5/192.0ms | 11.5ms | offerPickup=811<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `6d592a100f45d23d`
S5a 大地图派工：建筑已完成（completeAll=1） | 128² | 32 | default | 1 | 1s | 517ms | 459.1ms | 25.8/459.1ms | 25.9ms | offerPickup=811<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `edeb1ef75e167569`
S5b 大地图派工：保留未收尾建筑（completeAll=0） | 128² | 32 | default | 0 | 1s | 464ms | 443.4ms | 23.2/443.4ms | 23.2ms | offerPickup=87<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `799cacd899a45b41`
S6 全员就业压力 | 128² | 32 | raised | 0 | 1s | 900ms | 883.1ms | 45.0/883.1ms | 45.0ms | offerPickup=30<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `1aa3dcfe31de71e3`
S7 森林方案密度 | 64² | 32 | default | 1 | 1s | 346ms | 280.6ms | 17.3/34.5ms | 17.3ms | offerPickup=654<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0 | `f433aaab218ce410`
S8 真实地面物资搬运批次 | 64² | 32 | default | 1 | 1s | 310ms | 273.9ms | 15.5/32.8ms | 15.5ms | offerPickup=47<br>hasRoom=0/0<br>store=0/0<br>room=0<br>reserved=0<br>claim=17/32<br>deliver=0<br>ground=32<br>carry=0 | `812ff4a13985e469`

## 复现命令

```bash
# 先构建工作树根目录的 frosthold-threejs.html（不入库）
node build.mjs

# 极小冒烟：每个场景 1 秒、人口最多 32；S8 只注入 32 批
node experiments/perf/acceptance-matrix.mjs --smoke \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json

# 全量（后续合并 R1-R4 后执行；当前不要跑）
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz
```

## 每个场景的实际命令
### S1 正常经营稳态城镇

- 构造：36² seed77；11屋/3采集/3伐木/2木工/1采矿/1铁匠/1磨坊/1烘焙/4粮仓/2畜棚；初始食物400、木240、石120、工具24、柴火120；seedBuild 完成，default staff。
- 测量范围：长时稳态调度与查询计数；不覆盖法律建造、人口增长、季节作物或经济平衡。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S1 --seed=77 --size=36 --pops=32 --seconds=1 --staff=default --complete-all=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S1.json"
```

### S2 中型城镇

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S2.json"
```

### S3 空闲派工压力

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S3.json"
```

### S4 长时间物资积累

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff；90s 观察长期 groundLots/库存/派工累积。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S4.json"
```

### S5a 大地图派工：建筑已完成（completeAll=1）

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=default --size=128 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S5a.json"
```

### S5b 大地图派工：保留未收尾建筑（completeAll=0）

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=0。当前 seedBuild 通常直接完成，因此该开关主要保留初始前沿厅/未完成对象；输出 incompleteBuildings 用于核实。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=default --size=128 --completeAll=0 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S5b.json"
```

### S6 全员就业压力

- 构造：idle-retry-probe 合成城镇，seed77，raised staff（岗位上限约2倍），completeAll=0，与已记录的 raised 首 tick 口径一致。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=32 --seconds=1 --staff=raised --size=128 --completeAll=0 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S6.json"
```

### S7 森林方案密度

- 构造：先在 seed77 的 64² 世界上按确定性 cell hash 注入约5200棵成熟活树（选中非水/非建筑格，每格1棵，再给哈希靠前的格子加第2棵），随后建标准500人压力城镇并 completeAll。
- 测量范围：高密度森林下的调度/查询与树数；不改变正式森林生成规则。
- S7 实测：活树 **5200**，目标 5200，森林格 4038，合格格 4038；方案：post-boot deterministic cell hash; selected non-water/non-built cells become forest; 1 tree/cell then extra tree for first hash-ordered cells

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S7 --seed=77 --size=64 --pops=32 --seconds=1 --staff=default --complete-all=1 --forest-target=5200 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S7.json"
```

### S8 真实地面物资搬运批次

- 构造：标准500人城镇完成后，清空食物库存并把所有居民置为 idle/haul；在1000个真实可行走格创建 food/grain 地面批次（每批0.01），运行时把粮仓/畜棚容量常量提升到20000，避免无仓容。认领、搬运、交付由 reserveLot/finishLot 包装计数。
- 测量范围：证明批次被真实认领、携带和交付；不是只创建无人处理的 lot 对象。
- S8 搬运：创建 32，首 tick 仓容可存 32/32，认领成功 17，交付 0，仍在场 32，搬运中 17，当前携带 0，认领人数 17。

```bash
flock /tmp/frosthold-perf-bench.lock -c "/opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S8 --seed=77 --size=64 --pops=32 --seconds=1 --staff=default --complete-all=1 --lots=32 --out=/home/user/frosthold/_worktrees/perf-r6/experiments/fixtures/perf-r6-2027-01-02/runs/S8.json"
```

## 待办

- [ ] 合并 R1–R4 后在新 main 上跑全量 30s/90s/360s/1000 人矩阵。
- [ ] 全量结果写入 `matrix.json` / `matrix.md`，并补充前后对照与回归判定。

