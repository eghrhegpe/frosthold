# R6 大规模性能验收矩阵夹具说明

日期：2027-01-02  
分支：`exp/perf-r6-2027-01-02`  
起点：`origin/main=ff971e2`（工作树创建时；后续 `git fetch` 看到 origin/main 已前进，本提交未合并、未 rebase）

本轮只交付**矩阵夹具、确定性场景构造、冒烟证据和复现方式**。没有跑全量 30s/90s/360s/1000 人矩阵；全量等 R1–R4 合并后由同一代理在新 main 上重跑。

## 1. 新增文件

全部为新增文件，未修改 `src/`、`experiments/perf/idle-retry-probe.mjs`、`experiments/game-api.mjs` 或其他已有共享脚本。

- `experiments/perf/acceptance-matrix.mjs`：矩阵编排、`--scenarios` 子集、flock 串行执行、组合 JSON/Markdown 输出。
- `experiments/perf/r6-fixture-lib.mjs`：世界尺寸 patch、合成城镇、森林注入、地面批次注入、查询/搬运计数、指标与摘要工具。
- `experiments/perf/r6-scenario-runner.mjs`：S1/S7/S8 三个自研场景的单场景运行器；S2–S6 直接调用现有 `idle-retry-probe.mjs`。
- `experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json`：本轮极小冒烟组合结果。
- `experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.md`：由脚本生成的冒烟 Markdown 表。
- `experiments/fixtures/perf-r6-2027-01-02/runs/S*.json`：各场景完整单跑结果（含每秒指标和 S8 lot 事件）。

默认全量输出路径：

```text
experiments/fixtures/perf-r6-2027-01-02/matrix.json
experiments/fixtures/perf-r6-2027-01-02/matrix.md
```

## 2. 复现方式

先构建工作树根目录的游戏产物；该 HTML 不入库：

```bash
cd /home/user/frosthold/_worktrees/perf-r6
node build.mjs
```

极小冒烟（每个场景 1 秒、人口最多 32；S8 只注入 32 批）：

```bash
node experiments/perf/acceptance-matrix.mjs --smoke \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json \
  --md-out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.md
```

只跑子集：

```bash
node experiments/perf/acceptance-matrix.mjs \
  --scenarios=S1,S3,S8 \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.partial.json
```

全量矩阵（**本轮未执行**；等 R1–R4 合并后在新 main 上跑）：

```bash
node experiments/perf/acceptance-matrix.mjs \
  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json
```

脚本会为每个子进程执行：

```bash
flock -x /tmp/frosthold-perf-bench.lock -c "<node 场景命令>"
```

因此不要在矩阵外层再套同一个 flock：矩阵内部已经逐场景加锁，外层重复持有同一把锁会造成嵌套等待。单独手动运行某个 S1/S7/S8 命令时仍应使用 flock，例如：

```bash
flock /tmp/frosthold-perf-bench.lock -c "node experiments/perf/r6-scenario-runner.mjs --scenario=S8 --seed=77 --size=64 --pops=500 --seconds=30 --staff=default --complete-all=1 --lots=1000"
```

## 3. 矩阵定义与构造

所有场景固定 `seed=77`。S5 按任务要求拆成 `S5a`（completeAll=1）和 `S5b`（completeAll=0）两行，因此 JSON/Markdown 共 9 个执行条目。

| ID | 地图 | 人口 | staff | completeAll | 时长 | 构造与测量范围 |
|---|---:|---:|---|---:|---:|---|
| S1 | 36² | 32 | default | 1 | 360s | 完成态稳态城镇：11 屋、3 采集、3 伐木、2 木工、1 采矿、1 铁匠、1 磨坊、1 烘焙、4 粮仓、2 畜棚；初始食物 400、木 240、石 120、工具 24、柴火 120。测长时调度、查询计数、库存与摘要。**不是**法律建造、人口自然增长、季节作物或经济平衡测试。 |
| S2 | 64² | 200 | default | 1 | 30s | 复用 `idle-retry-probe.mjs` 的合成城镇。 |
| S3 | 64² | 500 | default | 1 | 30s | 空闲派工压力；复用现有探针。 |
| S4 | 64² | 500 | default | 1 | 90s | 长时间物资/groundLots/派工累积；复用现有探针。 |
| S5a | 128² | 1000 | default | 1 | 30s | 大地图派工，强制完成所有未完成建筑。 |
| S5b | 128² | 1000 | default | 0 | 30s | 大地图派工，保留探针默认未完成对象口径；输出 `incompleteBuildings` 实测数量。 |
| S6 | 128² | 1000 | raised | 0 | 30s | 全员就业压力；沿用已记录 raised 首 tick 口径，不额外强制完成。 |
| S7 | 64² | 500 | default | 1 | 90s | 注入约 5200 棵成熟活树，再建标准压力城镇；测高密度森林下的调度/查询。 |
| S8 | 64² | 500 | default | 1 | 30s | 1000 个真实 `food/grain` 地面批次；居民强制进入 idle/haul，统计认领、携带、交付、仍在场和仓容拒绝。 |

S2–S6 的实际命令由编排器生成，形式为：

```bash
node experiments/perf/idle-retry-probe.mjs \
  --pops=<人口> --seconds=<秒> --staff=<default|raised> \
  --size=<36|64|128> --completeAll=<0|1> \
  --out=<runs/S*.json>
```

S1/S7/S8 的形式为：

```bash
node experiments/perf/r6-scenario-runner.mjs \
  --scenario=<S1|S7|S8> --seed=77 --size=<尺寸> --pops=<人口> \
  --seconds=<秒> --staff=<default|raised> --complete-all=<0|1> \
  [--forest-target=5200] [--lots=1000] \
  --out=<runs/S*.json>
```

## 4. S1 的测量边界

S1 没有从空地图走法律建造、建房、播种、收获和人口增长流程；它是一个**已建成、有有限物资缓冲、default staff 的稳态城镇**。

选择 400 食物而不是 1e6，是为了避免中央食物库存把所有食物批次的 `hasRoom` 永久压成 false，同时按当前约 `0.018 food/person/s` 的消耗率，32 人 360s 约需 207 食物，400 初始缓冲可覆盖纯消耗；实际采集/生产仍由游戏规则运行。

因此 S1 的结论范围是：

- 360s 长时运行的 tick 分布、查询计数、groundLots/库存状态和 saveDigest 稳定性；
- 不证明开局建造链路、人口增长、季节作物、食物经济平衡或长期供需闭环。

若后续要验证“正常经营”的法律开局，应另写基于 GameAPI 合法指令的迁移/建造/播种夹具；本轮没有把它混入性能矩阵。

## 5. S7 森林方案来源与注入方法

### 5.1 全仓检索结论

在工作树和全部 git refs 中检索了 `F方案`、`方案 F`、`5200`、`5,200`、`forest-generation` 等关键词：

- `git grep` 未找到“F方案”或“方案 F”的权威定义。
- `git log --all -S'5200'` 只命中若干 CSV 数值列等无关文本，没有森林布局定义。
- 森林调研分支 `exp/forest-generation-survey`（`af91d52`）的 `experiments/forest-generation-survey.mjs` 只有 A/B/C/D 四种静态布局，没有 E/F。

因此本轮没有可引用的“F 方案”权威实现。矩阵按任务目标定义为：**64² 世界、初始化时约 5200 棵可采伐成熟活树**。

### 5.2 确定性注入

注入发生在 `bootGame` 完成世界生成之后、`buildPressureTown` 之前：

1. 枚举 64×64 网格，排除水、已有建筑格；当前实现把其余格作为可造林格（岩石也转为森林地形，仅实验用）。
2. 用 `(x,z,seed=77)` 的整数 hash 排序，保证每次运行位置一致。
3. 每个合格格先放 1 棵树；若目标超过合格格数，再给 hash 靠前的格子加第 2 棵。
4. 树对象使用 `species:'oak'`、`state:'mature'`、`ageSeasons:8`、`health:1`，并写入 `treePositions`；同时把对应 `grid.type` 标为 `forest`。
5. 不修改正式 `generateWorldTerrain`、森林概率、采伐规则或存档规则；只在实验进程的运行时数据中替换树记录。

冒烟实测（32 人、1s，树注入发生在模拟前）：

```text
target=5200
liveTrees=5200
forestCells=4038
eligibleCells=4038
oneTreeCells=2876
twoTreeCells=1162
```

90s 全量运行后，居民采伐会让 `final.liveTrees` 低于初始 5200；组合 JSON 同时保留 `forest.liveTrees`（注入后、模拟前）和 `final.liveTrees`（模拟结束），两者不要混用。

## 6. S8 真实搬运批次

S8 不是创建 1000 个无人处理的静态对象。夹具流程：

1. 建立 64²、500 人所需城镇与粮仓/畜棚。
2. 把所有居民置为 `idle`，清空 `job/post/path/lot/carry`，并打开 `workOptions.haul`。
3. 扫描全部可行走、非水、非建筑格，取前 1000 个确定性位置。
4. 每批创建为：
   - `kind:'food'`
   - `foodKind:'grain'`
   - `amount:0.01`
   - 唯一 `id`、`fx/fz`、`since=gameTime`、`source:'acceptance-r6-ground-batch'`
   - `_r6Injected:true` 和稳定批次号。
5. 实验性把粮仓/畜棚容量常量提升到 20000（仅当前进程 sourcePatch，不改 `buildingDefs` 正式数值），并把初始中央食物/面粉清零，避免 1e6 库存导致 `hasRoom=false`。
6. 包装真实路径：
   - `reserveLot`：记录注入批次的认领尝试、成功、失败、认领者和时间；
   - `finishLot`：记录交付批次、交付量和时间；
   - 每 tick 扫描仍在场批次的 `worker` 与 `worker.carry`，统计搬运中/当前携带；
   - 同时记录 `offerPickup`、`pickupRoute`、`findPath`、`hasRoom`、`storageCanStoreLot`、`storageRoom`、`reservedFood` 等计数。

输出字段包括：

```text
created
initialRoomTrue / initialRoomFalse
reserveAttempts / reserveSuccess / reserveFail
claimedEver
pickedUpEver / carrySamples
deliveredEver / deliveredAmount
stillGround / inTransit / carriedNow
unclaimed / claimantCount
events
```

32 批、32 人、1s 冒烟结果：

```text
created=32
initialRoomTrue=32/32
claimedEver=17
deliveredEver=0
stillGround=32
inTransit=17
carriedNow=0
claimantCount=17
unclaimed=15
```

1 秒内居民刚完成认领和寻路，尚未走到批次/仓容，因此交付为 0 是预期的短冒烟现象，不代表全量结果。全量 30s 验收时应重点检查：

- `claimedEver` 是否接近 1000（受居民数、寻路和批次位置影响）；
- `pickedUpEver`/`carriedNow` 是否证明实际拿起和搬运；
- `deliveredEver`/`deliveredAmount` 是否产生真实交付；
- `initialRoomFalse` 是否为 0；
- `stillGround`、`inTransit`、`unclaimed` 的剩余分布。

如果全量仍只有创建数而 `claimedEver=0` 或 `deliveredEver=0`，应判定夹具或搬运链路失败，而不是用“对象已创建”作为通过证据。

## 7. 冒烟结果

以下为 `--smoke`（每场景 1s、人口最多 32；S8=32 批）的一次机器实测。数值仅证明脚本、世界尺寸、构造、查询包装、存档摘要和输出结构可运行；**不能作为 500/1000 人性能结论**。

| 场景 | 地图 | 人口 | staff | completeAll | 时长 | 总耗时 | 首 tick | 平均/p95 tick | 末秒平均 | saveDigest |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|
| S1 | 36² | 32 | default | 1 | 1s | 125ms | 91.3ms | 6.3/9.5ms | 6.3ms | `eeeaf39f884b0c9c` |
| S2 | 64² | 32 | default | 1 | 1s | 249ms | 212.0ms | 12.5/212.0ms | 12.5ms | `6d592a100f45d23d` |
| S3 | 64² | 32 | default | 1 | 1s | 262ms | 223.2ms | 13.1/223.2ms | 13.1ms | `6d592a100f45d23d` |
| S4 | 64² | 32 | default | 1 | 1s | 229ms | 192.0ms | 11.5/192.0ms | 11.5ms | `6d592a100f45d23d` |
| S5a | 128² | 32 | default | 1 | 1s | 517ms | 459.1ms | 25.8/459.1ms | 25.9ms | `edeb1ef75e167569` |
| S5b | 128² | 32 | default | 0 | 1s | 464ms | 443.4ms | 23.2/443.4ms | 23.2ms | `799cacd899a45b41` |
| S6 | 128² | 32 | raised | 0 | 1s | 900ms | 883.1ms | 45.0/883.1ms | 45.0ms | `1aa3dcfe31de71e3` |
| S7 | 64² | 32 | default | 1 | 1s | 346ms | 280.6ms | 17.3/34.5ms | 17.3ms | `f433aaab218ce410` |
| S8 | 64² | 32 | default | 1 | 1s | 310ms | 273.9ms | 15.5/32.8ms | 15.5ms | `812ff4a13985e469` |

S7 初始活树 5200/5200；S8 初始仓容可存 32/32，认领成功 17，搬运中 17，认领居民 17。

完整机器可读结果见：

```text
experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json
experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.md
```

## 8. 组合 JSON 结构

每个场景条目包含：

```json
{
  "id": "S8",
  "matrix": "S8",
  "label": "...",
  "params": {"seed": 77, "size": 64, "pops": 500, "seconds": 30, "...": "..."},
  "construction": "...",
  "command": "node ...",
  "lockedCommand": "flock ... -c \"node ...\"",
  "outFile": "experiments/fixtures/.../runs/S8.json",
  "durationMs": 0,
  "exitCode": 0,
  "metrics": {"totalMs": 0, "firstTickMs": 0, "avgTickMs": 0, "p95TickMs": 0, "lastSecondAvgTickMs": 0},
  "queries": {"calls": {}, "queries": {}},
  "final": {},
  "saveDigest": "...",
  "forest": {},
  "lots": {},
  "incompleteBuildings": 0,
  "error": null,
  "result": {}
}
```

Markdown 汇总列：场景、地图、人口、staff、completeAll、模拟时长、总耗时、首 tick、平均/p95 tick、末秒平均 tick、关键查询/搬运计数、摘要。

## 9. 已知限制与风险

1. **冒烟不是性能结论**：本轮只有 32 人、1 秒（S8 32 批）；首 tick 和总耗时受机器负载、其他代理基准、flock 等待影响，不能用于回归判定。
2. **S1 是完成态合成城镇**：不覆盖法律建造、人口自然增长、季节作物和经济平衡；它的价值是长时调度稳定性与查询口径。
3. **S5 的 completeAll 语义依赖当前源码**：在 `ff971e2` 上，`seedBuild` 创建的建筑 `progress=1`，所以 `completeAll=0` 主要保留初始前沿厅等未完成对象；S5b 冒烟实测 `incompleteBuildings=1`。如果合并 R1–R4 后建造流程改变，矩阵会按新的真实 `incompleteBuildings` 输出，但“大量建筑集中收尾”的专门夹具仍可能需要后续增强。
4. **S7 是实验性运行时注入**：只替换树记录和网格类型，不改正式森林概率/采伐/存档规则。模拟中的采伐会减少最终活树数；初始数与结束数分别报告。
5. **S8 为了仓容使用实验容量补丁**：每批仅 0.01 食物，且粮仓/畜棚容量在当前进程中提升到 20000；它验证搬运调度与批次生命周期，不验证真实仓储容量、食物经济或大批量入库后的库存压力。
6. **S8 全量交付率未知**：1000 个批次分布在整张 64² 地图，路径长度和居民数量会影响 30s 内的交付数。若全量出现大量 `claimedEver>0` 但 `deliveredEver=0`，应先检查路径、目的地、仓容和模拟时长，而不是把创建数当成通过。
7. **digest 是截断的 16 位 SHA-256**：与现有 idle probe 口径一致；实验字段和存档序列化变化可能导致 digest 变化，跨 R1–R4 比较时应同时看 final 状态与具体规则变更。
8. **未 push、未合 main**：本提交只包含新增夹具、文档和冒烟产物；`frosthold-threejs.html` 仍按现有约定不入库。

## 10. 全量执行后的待办

- [ ] 合并 R1–R4 后重新 `node build.mjs`，在新 main 上运行默认全量矩阵。
- [ ] 保存 `matrix.json` / `matrix.md` 到 `experiments/fixtures/perf-r6-2027-01-02/`。
- [ ] S7 核对初始活树偏差（目标 5200，允许 ±5%）并记录采伐后的最终树数。
- [ ] S8 核对 1000 批的认领、携带、交付、在场和仓容拒绝统计；若交付异常，定位路径/目的地/时长。
- [ ] 与 R1–R4 前基线对照，重点看首 tick、p95、末秒平均 tick、查询计数和 saveDigest，而不是只比较总耗时。
