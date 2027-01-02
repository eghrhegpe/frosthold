# Frosthold R6 大规模性能验收矩阵（全量验收）

- 生成时间：2027-01-02T01:20:16.446Z
- 分支：`exp/perf-p6-2027-01-02`，HEAD：`4e9e7e8aa30f6b0e95405e880f116d088000cea9`，origin/main：`62f28f7a81bbca8f2e0fe57381cff7bf08ec823a`
- seed：`77`；冒烟模式：**否（全量）**；每场景轮数：**3**
- 锁：每个子进程通过 `flock -x /tmp/frosthold-perf-bench.lock` 串行执行；锁等待由 shell 计时写入 sidecar，模拟耗时来自游戏内 tick 计时。

## 三轮中位数汇总

| 场景 | 轮数 | wall median(min–max) | 锁等待 median(min–max) | 进程内非锁 median | 模拟 total median | 首 tick median | 平均/p95 median | 末秒 median | 初始/结束未完成 | digest |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
S3 空闲派工压力 | 3 | 15957（15715–15965） | 11（11–12） | 15946（15704–15953） | 14962（14702–14974） | 799.3（789.9–805.2） | 24.9/31.9 | 25.7 | 0/0 | `32efa71de2492756`
S5b 大地图集中收尾：64栋近完工工地（completeAll=0 + nearComplete=64） | 3 | 31766（31221–31830） | 10（10–11） | 31755（31211–31820） | 27915（27426–27944） | 6587.6（6493.4–6712.1） | 46.5/83.8 | 36.4 | 1/64 | `87b67e0e11b2a305`
S6 全员就业压力：64栋集中收尾工地 | 3 | 41644（40245–42373） | 11（10–12） | 41633（40233–42363） | 37712（36444–38516） | 13939.3（13382.0–14093.0） | 62.9/67.0 | 31.4 | 1/64 | `ef54c0b4f140cc85`
S7 F3 森林生成研究（128² 合法建城） | 3 | 58692（58221–58811） | 12（12–13） | 58680（58209–58798） | 57207（56837–57429） | 5923.6（5885.0–6132.4） | 31.8/116.4 | 25.0 | 0/0 | `8ee7fd90c199559e`

单轮波动不代表稳定收益；完整每轮原始 wall/lock/sim/计数见 `matrix.json` 的 `roundResults`。

## 场景表（中位数轮）

| 场景 | 地图 | 人口 | staff | completeAll | 模拟时长 | 总耗时 | 首 tick | 平均/p95 tick | 末秒平均 tick | 关键查询/搬运 | 摘要 |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---|
S3 空闲派工压力 | 64² | 500 | default | 1 | 30s | 14702ms | 789.9ms | 24.5/31.2ms | 25.6ms | offerPickup=10665<br>hasRoom=16718/0<br>store=10687/0<br>room=106870<br>reserved=0 | `32efa71de2492756`
S5b 大地图集中收尾：64栋近完工工地（completeAll=0 + nearComplete=64） | 128² | 1000 | default | 0 | 30s | 27915ms | 6712.1ms | 46.5/83.8ms | 36.4ms | offerPickup=20543<br>hasRoom=19/0<br>store=0/0<br>room=0<br>reserved=0 | `87b67e0e11b2a305`
S6 全员就业压力：64栋集中收尾工地 | 128² | 1000 | raised | 0 | 30s | 38516ms | 13939.3ms | 64.2/67.2ms | 31.8ms | offerPickup=3077<br>hasRoom=46/0<br>store=0/0<br>room=0<br>reserved=0 | `ef54c0b4f140cc85`
S7 F3 森林生成研究（128² 合法建城） | 128² | 500 | default | 1 | 90s | 57429ms | 5885.0ms | 31.9/117.3ms | 24.0ms | offerPickup=33481<br>hasRoom=0/134100<br>store=0/74309<br>room=0<br>reserved=0 | `8ee7fd90c199559e`

## 每轮原始指标
### S3 空闲派工压力

| 轮 | wall ms | lock wait ms | 进程内非锁 ms | sim total ms | first ms | avg ms | p95 ms | last sec ms | 初始/结束未完成 | 交付事件/木材 | 施工 offer/承运成功 | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
1 | 15965 | 12 | 15953 | 14974 | 805.2 | 25.0 | 32.1 | 27.1 | —/0 | —/— | 0/— | `32efa71de2492756`
2 | 15715 | 11 | 15704 | 14702 | 789.9 | 24.5 | 31.2 | 25.6 | —/0 | —/— | 0/— | `32efa71de2492756`
3 | 15957 | 11 | 15946 | 14962 | 799.3 | 24.9 | 31.9 | 25.7 | —/0 | —/— | 0/— | `32efa71de2492756`

### S5b 大地图集中收尾：64栋近完工工地

| 轮 | wall ms | lock wait ms | 进程内非锁 ms | sim total ms | first ms | avg ms | p95 ms | last sec ms | 初始/结束未完成 | 交付事件/木材 | 施工 offer/承运成功 | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
1 | 31221 | 10 | 31211 | 27426 | 6493.4 | 45.7 | 83.4 | 36.5 | 1/65 | 1/3.0 | 71/40 | `87b67e0e11b2a305`
2 | 31830 | 10 | 31820 | 27915 | 6712.1 | 46.5 | 83.8 | 36.4 | 1/65 | 1/3.0 | 71/40 | `87b67e0e11b2a305`
3 | 31766 | 11 | 31755 | 27944 | 6587.6 | 46.6 | 85.8 | 35.9 | 1/65 | 1/3.0 | 71/40 | `87b67e0e11b2a305`

### S6 全员就业压力：64栋集中收尾工地

| 轮 | wall ms | lock wait ms | 进程内非锁 ms | sim total ms | first ms | avg ms | p95 ms | last sec ms | 初始/结束未完成 | 交付事件/木材 | 施工 offer/承运成功 | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
1 | 41644 | 11 | 41633 | 37712 | 14093.0 | 62.9 | 62.9 | 31.4 | 1/65 | 0/0.0 | 84/54 | `ef54c0b4f140cc85`
2 | 42373 | 10 | 42363 | 38516 | 13939.3 | 64.2 | 67.2 | 31.8 | 1/65 | 0/0.0 | 84/54 | `ef54c0b4f140cc85`
3 | 40245 | 12 | 40233 | 36444 | 13382.0 | 60.7 | 67.0 | 30.0 | 1/65 | 0/0.0 | 84/54 | `ef54c0b4f140cc85`

### S7 F3 森林生成研究（128² 合法建城）

| 轮 | wall ms | lock wait ms | 进程内非锁 ms | sim total ms | first ms | avg ms | p95 ms | last sec ms | 初始/结束未完成 | 交付事件/木材 | 施工 offer/承运成功 | digest |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
1 | 58692 | 12 | 58680 | 57207 | 6132.4 | 31.8 | 113.5 | 27.3 | —/0 | —/— | —/— | `8ee7fd90c199559e`
2 | 58811 | 13 | 58798 | 57429 | 5885.0 | 31.9 | 117.3 | 24.0 | —/0 | —/— | —/— | `8ee7fd90c199559e`
3 | 58221 | 12 | 58209 | 56837 | 5923.6 | 31.6 | 116.4 | 25.0 | —/0 | —/— | —/— | `8ee7fd90c199559e`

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
### S3 空闲派工压力

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。

```bash
/bin/sh -c "start=$(date +%s%3N); exec 9>/tmp/frosthold-perf-bench.lock; flock -x 9; acquired=$(date +%s%3N); /opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=30 --staff=default --size=64 --completeAll=1 --out=/home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S3-r1.json; status=$?; end=$(date +%s%3N); printf '{\"lockWaitMs\":%s,\"wallMs\":%s,\"exitCode\":%s}\\n' \"$((acquired-start))\" \"$((end-start))\" \"$status\" > /home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S3-r1.json.lockwait.json; exit $status"
```

### S5b 大地图集中收尾：64栋近完工工地（completeAll=0 + nearComplete=64）

- 构造：idle-retry-probe 合成城镇，seed77，completeAll=0；标准城镇建成后用 P6 夹具把64栋真实成本建筑转为近完工工地（materialsRequired/materialsDelivered/progress/stage/site 齐全；约55%等待尾料、其余材料齐待施工）。默认 --nearComplete=0 时不启用该路径并保持原 digest。
- 测量范围：集中收尾期间的施工派工、尾料承运、木材提取/交付与完工计数；不是直接把 progress 改成1。
- 施工夹具：请求 64，初始未完成 1，材料待补/材料齐待施工 35/29，初始木材需求/已交付/剩余 364/214/150。
- 运行后：未完成 64，阶段分布 {"materials":34,"building":30}，交付事件 1，交付木材 3，完成 0。
- 任务计数（中位轮）：construction offer=71，site supply=40，承运成功=40，木材提取=40，提取量=150，在途木材=147。

```bash
/bin/sh -c "start=$(date +%s%3N); exec 9>/tmp/frosthold-perf-bench.lock; flock -x 9; acquired=$(date +%s%3N); /opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=default --size=128 --completeAll=0 --nearComplete=64 --out=/home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S5b-r1.json; status=$?; end=$(date +%s%3N); printf '{\"lockWaitMs\":%s,\"wallMs\":%s,\"exitCode\":%s}\\n' \"$((acquired-start))\" \"$((end-start))\" \"$status\" > /home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S5b-r1.json.lockwait.json; exit $status"
```

### S6 全员就业压力：64栋集中收尾工地

- 构造：idle-retry-probe 合成城镇，seed77，raised staff（岗位上限约2倍），completeAll=0，并启用 P6 的64栋近完工工地；与已记录的 raised 首 tick 口径并行保留。
- 测量范围：高岗位上限下仍能触发施工/补料/承运任务；若居民被岗位占用，应在计数和终态中体现，而不是假定工地自动完成。
- 施工夹具：请求 64，初始未完成 1，材料待补/材料齐待施工 35/29，初始木材需求/已交付/剩余 364/214/150。
- 运行后：未完成 64，阶段分布 {"materials":35,"building":29}，交付事件 0，交付木材 0，完成 0。
- 任务计数（中位轮）：construction offer=84，site supply=54，承运成功=54，木材提取=53，提取量=189，在途木材=147。

```bash
/bin/sh -c "start=$(date +%s%3N); exec 9>/tmp/frosthold-perf-bench.lock; flock -x 9; acquired=$(date +%s%3N); /opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/idle-retry-probe.mjs --pops=1000 --seconds=30 --staff=raised --size=128 --completeAll=0 --nearComplete=64 --out=/home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S6-r1.json; status=$?; end=$(date +%s%3N); printf '{\"lockWaitMs\":%s,\"wallMs\":%s,\"exitCode\":%s}\\n' \"$((acquired-start))\" \"$((end-start))\" \"$status\" > /home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S6-r1.json.lockwait.json; exit $status"
```

### S7 F3 森林生成研究（128² 合法建城）

- 构造：复用 wilderness-generation-survey 提交 24f3c87 的 makeF3SourcePatch（参数 scale=2.6/trans=0.40/outer=0.45/alphaNear=0.6/alphaOuter=1.0）。先在 seed77 64²/96² 探针中严格避开森林格建镇：分别只放置72/192栋，无法容纳500人压力城镇的280栋；因此按任务允许改用同一 F3 径向参数与补丁支持的128²，实际放置280栋并 completeAll。不再使用自造5200树注入。
- 测量范围：F3 森林格、树记录、成熟树/移除记录和建城放置；森林统计按 grid.type=forest 与 treeRecords.state/removedForest 权威字段计算。64²/96² 容量探针作为尺寸选择证据保留。
- F3 出处：exp/wilderness-generation-survey@24f3c87，experiments/wilderness-variants.mjs（复制为 `experiments/perf/f3-wilderness-source.mjs`），参数 {"scale":2.6,"trans":0.4,"outer":0.45,"alphaNear":0.6,"alphaOuter":1}。
- F3 统计：初始 [森林格 7283，树记录 21740，活跃记录 21740，成熟树 21740，移除 ID 0，状态 {"mature":21740}]；建镇后 [森林格 7283，树记录 21740，活跃记录 21740，成熟树 21740，移除 ID 0，状态 {"mature":21740}]；运行末 [森林格 7283，树记录 21741，活跃记录 21665，成熟树 21665，移除 ID 76，状态 {"mature":21665,"sapling":39,"stump":37}]。

```bash
/bin/sh -c "start=$(date +%s%3N); exec 9>/tmp/frosthold-perf-bench.lock; flock -x 9; acquired=$(date +%s%3N); /opt/fnm/node-versions/v22.24.0/installation/bin/node experiments/perf/r6-scenario-runner.mjs --scenario=S7 --seed=77 --size=128 --pops=500 --seconds=90 --staff=default --complete-all=1 --out=/home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S7-r1.json; status=$?; end=$(date +%s%3N); printf '{\"lockWaitMs\":%s,\"wallMs\":%s,\"exitCode\":%s}\\n' \"$((acquired-start))\" \"$((end-start))\" \"$status\" > /home/user/frosthold/_worktrees/perf-p6/experiments/fixtures/perf-p6-2027-01-02/runs/S7-r1.json.lockwait.json; exit $status"
```

## 结果说明

- 本文件由全量矩阵生成；解读、目标达成和前后对照见 `docs/perf-r6-acceptance-matrix-2027-01-02.md`。

