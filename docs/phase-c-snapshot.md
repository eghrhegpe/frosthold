# Phase C：快速分支快照（`GameSnapshot`）

## 要解决的问题

Phase A/B 统一了 `observe / legalActions / execute / advance`，但做 Beam Search 或多候选路线实验时，每个分支仍要从头重放动作账本。以种子 11 推进 450 秒为例，从头启动并推进约需 3.2 秒；如果搜索每次展开几十个候选，重放成本会直接压过策略评估本身。Phase C 提供**内存中的可恢复模拟状态快照**，让同一世界可以低成本地“保存当前状态 → 恢复 → 分叉 → 再恢复”。

## 实现

### 新增 API（`src/62-game-snapshot.js`，挂 `globalThis.GameSnapshot`）

```js
const snap = GameSnapshot.capture();   // 冻结的结构化快照（不是运行时对象图）
GameSnapshot.restore(snap);            // { ok, result:{time} } 或 { ok:false, error, code }
GameSnapshot.compare(a, b);            // { ok, equal, differences:[{path}] }，最多列 50 条
GameSnapshot.digest(snap);             // 稳定 FNV-1a 摘要字符串，用于去重/比较
```

`capture()` 返回的对象整体及 `state` / `runtime` 均 `Object.freeze`，恢复和分支修改不会污染已有快照。快照可以 `JSON.stringify` 后跨进程/落盘传输，`restore(JSON.parse(text))` 同样可用（基准已验证）。

### 状态边界

快照由两部分组成，不序列化 Three.js 运行时对象图：

1. **`state`：持久化层的模拟状态契约**（沿用 `collectSaveData()` 的字段，去掉墙钟诊断 `savedAt`，并把 loadOnce 会补出的建筑默认字段标准化）：
   - 世界元数据、`rngState`、`buildingIdSeq/cropBatchSeq`、`roleCaps`、事件/任务、地面批次 `groundLots`、工位/农田岗位索引、`readyTimes`、`homeHouses`、资源与交付、季节/年份/时间/人口、建筑状态（森林开关/树种/作物/施工/输入缓存/管线）、道路、树木记录、鹿群与野生动物账本、清除岩石、开凿进度。
2. **`runtime`：原生持久化没有覆盖、但会影响下一 tick 的运行时模拟状态**：
   - 村民逐个的坐标、路径、路径索引、状态、`job`（建筑 ID 或开凿任务 key）、`post/farmPost/lot` 引用、`bed/treeId/planting`、搬运物与数量、工作/重试/抢收/取货计时器、`lastClaim/lastInterrupt`、游走/觅食、人物年龄/教育/家庭字段等；
   - 建筑上的 `workers/deliveryWorkers` 村民引用索引；地面批次的 `worker/reserved/store` 认领状态；
   - 模块级模拟计时器与账本游标：`raidTimer`/`raid` 实体、`p2DeclineTimer`、`familySettlerTimer`、`lastFarmCapCheck`、`farmSpeedCache`、`p2Ledger*`、`ybFb*`、`homeSpotCursor`、`_nextVillagerSlot`、`_spotsVersion`、建造阶段 UI 状态、教学暂停/截止；以及 `handmillPlan`、经济观察 `ledger`、`peopleStats`、`ybFbWasActive`。

Three.js 网格、地图 `tile.build` 指针、村民 `job/post/lot` 对象引用、`site` 网格、HUD/页面状态仍是派生表现：恢复时先走现有 `loadOnce()` 重建，再用 `runtime` 精确回填引用、任务进度和计时器，最后以快照的 `rngState` 作为最终真源（因为 `loadOnce` 阶段 3 的 `spawnVillager()` 会消耗随机数初始化外观相位/等待）。

### 恢复时处理的几个原生读档差异

审查和测试发现，直接拿原生 `save()/load()` 当快照会在分支间产生偏差，Phase C 显式修正：

- 原生读档把施工中的在途木材退回库存并把 `materialsInTransit` 清零（重新派工）；快照保留原在途批次、`v.carry='wood'` 与 `deliveryWorkers`。
- `loadOnce` 在村民/家庭尚未收尾时调用 `rebuildPlots()` 重算自动田区 `staffLimit`；快照按冻结的存档值回填。
- 同进程读档不会删除多出来的村民（只补齐不裁剪）；`GameSnapshot.restore` 在回档到更少人口时先调用 `removeLastVillager()` 精确裁剪。
- `parseStoredWorld` 增加对已解析对象的支持，`loadOnce` 可直接接收对象（仅快照内部传独立副本；原生 `load()` 仍传 JSON 字符串）。
- 恢复后 `loadOnce` 可能给 `resources` 补默认/迁移字段；快照以冻结的 `resources` 覆盖回精确状态。

## 测试

`tests/snapshot.mjs`（11 项）：

- SN1 快照冻结/不可变；
- SN2 捕获→恢复→再捕获，`observe()` 与 `compare()` 完全一致；
- SN3 恢复后推进 300 秒未来轨迹一致（含 RNG）；
- SN4 施工中在途木材/运料批次保留，未来建造结果一致；
- SN5 狼群事件进行中恢复，狼群位置/血量/计时与后续轨迹一致；
- SN6 高人口分支回档早期快照：裁剪多余村民、双分支互不污染、原快照不变；
- SN7 非法快照/错误种子/缺字段全部拒绝且当前世界不变；
- SN8 `compare/digest` 定位分支差异并识别同一状态；
- SN9 分支清障后回档早期快照：`loadOnce` 先重置初始岩石与挖掘任务，再按存档重放已清除/进行中的项，岩石消除与任务不泄漏，后续建造轨迹与全新重放一致；
- SN10 待建道路与施工中的村民任务恢复后，工地/道路状态与继续推进轨迹一致；
- SN11 统一拆除排队的树木/岩石清障任务在快照恢复后保留 `trees` / `stone` / 进度 / 村民绑定，未来 90 秒完成轨迹一致。

另保留人工验证：种子 11/37/5 在 0/60/300/900/1800 秒多个时点捕获后恢复，即时观察与继续 300 秒的未来轨迹一致；跨季节 600 秒推进一致。

## 性能基准

`experiments/snapshot-benchmark.mjs --rounds 15`（Node 无头宿主，Linux VM，种子 11，推进 450 秒，实测样例）：

| 方式 | 中位耗时 | 备注 |
|---|---:|---|
| 动作账本重放（冷启动 + 真实执行动作 + 推进 450s） | 3698.1 ms | n=3 复测（合并最新主线后） |
| 原生 JSON save | 0.65 ms | 仅基准对照，不保证瞬态 |
| 原生 JSON load | 2.43 ms | 仅基准对照 |
| 结构化快照 capture | 5.16 ms | 含 full state + runtime 深拷贝与冻结 |
| 结构化快照 restore | 3.21 ms | loadOnce 重建 + runtime 回填 |
| 快照 JSON.parse + restore | 2.59 ms | 跨进程文本形式 |

- 结构化快照恢复相对重放约 **1152×** 加速。
- 观察投影逐项一致率：结构化快照 15/15；快照 JSON 15/15；原生 save/load 在该无在途施工的基线上也是 15/15，但 SN4 覆盖的在途/施工场景下原生读档会改变 `resources.wood`、`materialsInTransit` 与岗位状态。
- 内存/体积：快照 JSON 文本约 157 KB（含 5 村民完整任务路径、12 建筑、61 条观察账本），原生存档约 46 KB；快照约 3.4 倍体积换来完整任务/计时器/事件状态。

## Beam Search 试验

`experiments/beam-search.mjs --width 2 --depth 3 --interval 60 --seed 11`（真实 GameAPI 合法动作，每步建造或跳过并推进 60 秒）：

```
expanded=27 restores=32 captures=27 duplicates=0 elapsed=8.19s
best score=257.77 actions=[build house@(2,4), build gather@(4,2), build plot@(-3,0)]
best final: time=180s year=1 season=秋 pop=8 food=39.45 wood=21 firewood=12 buildings=14
fresh replay matches snapshot final: true
beam top scores: 257.77, 256.37
```

- 搜索 27 个候选节点只用了 32 次快照恢复（捕获 27 个分支）；耗时（8.19 秒）主要花在 27 次 × 60 秒真实模拟推进，快照本身开销很小。
- 用全新世界按最优动作账本逐步重放，终局 `observe()` 与快照搜索终局一致，证明搜索基于真实规则而非“作弊状态”。
- 当前只做有限宽度 Beam；是否采用 MCTS 取决于后续状态动作空间与评估成本，下一节给出与有限预算 MCTS 的实测对照。

## 搜索对照：Beam Search vs 有限预算 MCTS

新增共用模块 `experiments/search-common.mjs`（评分/候选动作/动作展示）与 `experiments/mcts-search.mjs`（UCT + 确定性 rollout，固定深度计划，动作账本可从全新世界重放）；`experiments/search-compare.mjs` 在同一推进间隔（60s）、深度（3）、每类建筑候选选址（1 个）下比较 Beam 与 MCTS。

三个种子（`node experiments/search-compare.mjs --seeds=11,23,37 --depth 3 --interval 60 --mcts-iters=24`）的评分/耗时：

| 种子 | 配置 | 终局评分 | 耗时 | 展开节点 | 最佳动作序列 |
|---:|---|---:|---:|---:|---|
| 11 | beam w1 | 246.97 | 4.34s | 15 | house@(2,4) → plot@(-3,0) → gather@(4,2) |
| 11 | beam w2 | 257.77 | 6.95s | 27 | house@(2,4) → gather@(4,2) → plot@(-3,0) |
| 11 | beam w2 sites2 | 256.77 | 11.30s | 49 | house@(2,4) → gather@(4,1) → plot@(-3,0) |
| 11 | **mcts it24** | **276.70** | 10.46s | 19 | gather@(2,4) → house@(4,2) → plot@(-3,0) |
| 23 | beam w2 | 261.63 | 9.52s | 35 | house@(2,4) → gather@(4,2) → house@(0,4) |
| 23 | **mcts it24** | **287.28** | 12.02s | 23 | gather@(2,4) → house@(4,2) → house@(0,4) |
| 37 | beam w2 | 266.76 | 8.17s | 33 | house@(2,4) → gather@(4,2) → gather@(4,0) |
| 37 | mcts it24 | 266.76 | 12.97s | 22 | house@(2,4) → gather@(4,2) → gather@(4,0) |

所有对照的 `fresh replay matches snapshot final` 均为 true；搜索计划保留 `skip` 槽位的时间对齐（修复了早先仅保存非空动作会导致含跳过步骤的计划重放错位的问题）。

读出来的结论：

- 在相同时间/动作预算下，**MCTS it24 在两个种子上超过 Beam w2（+18.93 / +25.65 分），第三个种子打平**；耗时约 10.5–13.0s，Beam w2 约 7.0–9.5s，仍然处于同一量级。
- MCTS 没有靠“多试落点”取胜：`beam w2 sites2` 在种子 11/37 反而低于 `beam w2 sites1`，说明当前主要瓶颈是**搜索分配与候选价值**，不是单纯堆候选点。
- MCTS it24 在种子 11 已展开 19 个节点；把预算加到 48 仍是 19 个节点、同一最佳计划与 276.70 分（重复迭代只提升根访问计数，不再扩展新节点）。在这个小动作空间/3 步 horizon 下，搜索树已经被展开完，继续加迭代次数没有收益。
- 因此结论是：**MCTS 值得保留为实验工具，但现阶段不需要接进生产 GameAPI，也不应把评分当作完整经营胜率**。下一步要提升的是更长 horizon/年度生存评估、更多候选动作（不同落点、管理动作）与跨种子稳健性，而不是继续加迭代次数。

## 修复记录：同进程恢复泄漏岩石/挖掘状态

这轮对照在种子 37 暴露出一个 Phase C 真实快照 bug：`loadOnce()` 在重建状态时没有先清空当前世界的 `clearedRock`、`excavations` 与已被清掉的岩石瓦片，导致从“后续分支”（例如采集小屋清掉岩石）回档到早期快照时，把后续分支的石料/任务泄漏进早期分支，进而让同一动作账本在快照分支与全新重放之间产生不同终局（石料 33 vs 28、工具磨损 27 vs 7）。

修复在 `src/60-persistence-loop.js` 的 `loadOnce()`：应用存档的 `clearedRock`/`excavations` 之前，先把所有带 `boulderIndices` 的瓦片恢复为岩石并调用 `setBoulderProgress(t,0)`、清空 `clearedRock`，并释放/清空现有 `excavations`；然后按存档重放已清除/进行中的项。`tests/snapshot.mjs` 新增 SN9（分支清障后回档早期快照，岩石数恢复、后续建造轨迹等于全新重放）。修复后上表所有对照 `replay=true`。

## 复现

```bash
node build.mjs
node tests/snapshot.mjs
node experiments/snapshot-benchmark.mjs --rounds 15
node experiments/beam-search.mjs --width 2 --depth 3 --interval 60 --seed 11
node experiments/mcts-search.mjs --iterations 24 --depth 3 --interval 60 --seed 11
node experiments/search-compare.mjs --seeds=11,23,37 --depth 3 --interval 60 --mcts-iters=24
```

## 已知边界与风险

- `GameSnapshot.restore` 是同步的，并且仍会通过 `loadOnce` 重建 Three.js 表现层；Node 无头基准 2–4 ms，浏览器真实渲染下重建成本尚未测量。
- 快照依赖模块级变量的显式清单；未来新增模拟计时器/缓存时必须同时加入 `runtime.timers` 或提供重置，否则可能出现“恢复后下一步不同”的遗漏。建议后续模块新增全局可变状态时同步加 SN 类回归。
- `observe()` 内部某些诊断派生（如经济账本窗口）会随观察刷新；快照已把观察账本纳入 runtime 以便立即比较，但 `handmillPlan` 这类 UI/调度缓存在 `observe()` 时可能被重算，比较快照状态请在调用观察前完成或只比较两次同序操作后的结果。
- 快照目前是内存对象（可 JSON 文本传输但未提供 CLI/磁盘格式封装）；不改变原生存档格式，也不替代原生 `save()/load()`。
- 上述 P1/P2 已处理：连片耕地基准见 `docs/plot-batch-benchmark.md`；真实管理控件等价场景为 S40（`s39_bridges.py` 已占用 S39 编号）；旧实验 loader 已修复 seed 注入。
- 搜索评分只是 180 秒 horizon 的加权观察值，不代表全年/五年生存率；MCTS 仍为实验脚本，下一步应优先补更长 horizon 评估与更多候选动作。

### TerrainData 接缝：重建世界与恢复分支不是同一种操作

- 原生冷启动先选择存档的规则、种子及尺寸，再创建一次地形；在已创建的世界内，原生读档和热快照都不得将另一张地图装入现有网格。校验 materialVersion、frontierVersion、terrainVersion、seed、width/height；档案 id/name 不影响模拟兼容性。缺少 terrainVersion 仍解释为 1，缺少 frontierVersion 仍解释为 0；不将 V1 材料单位自动升级为 V2。未知规则属于格式不支持，不是假定为旧版。
- 热快照额外要求运行时居民、计时器与 RNG，能恢复同一分支未来；冷档按原生协议重建，不承诺与热快照逐 tick 一致。hot 的已知规则不匹配返回 worldMismatch + field，格式/未知版本仍是 badSnapshot。
- 数据源是现有 `generateWorldTerrain(seed,width,height,frontierVersion,terrainVersion)`；测试和实验显式传五个参数。输出 `{seed,width,height,grid,treePositions,tileBuckets,rngState}`；grid/tileBuckets 以 z*width+x 对齐，树记录、格子占用及生成后的 RNG 状态来自同一遍生成。不要复制一份地形实现。将来改变实体分布或生成随机流需新版本与独立契约；本次既不注册 F4，也不扩大正式地图。测试：`node build.mjs && node tests/world-identity.mjs`。
