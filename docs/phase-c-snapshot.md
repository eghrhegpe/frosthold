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
   - 世界元数据、`rngState`、`buildingIdSeq/cropBatchSeq/buildStage`、`roleCaps`、事件/任务、地面批次 `groundLots`、工位/农田岗位索引、`readyTimes`、`homeHouses`、资源与交付、季节/年份/时间/人口、建筑状态（森林开关/树种/作物/施工/输入缓存/管线）、道路、树木记录、鹿群与野生动物账本、清除岩石、开凿进度。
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

`tests/snapshot.mjs`（8 项）：

- SN1 快照冻结/不可变；
- SN2 捕获→恢复→再捕获，`observe()` 与 `compare()` 完全一致；
- SN3 恢复后推进 300 秒未来轨迹一致（含 RNG）；
- SN4 施工中在途木材/运料批次保留，未来建造结果一致；
- SN5 狼群事件进行中恢复，狼群位置/血量/计时与后续轨迹一致；
- SN6 高人口分支回档早期快照：裁剪多余村民、双分支互不污染、原快照不变；
- SN7 非法快照/错误种子/缺字段全部拒绝且当前世界不变；
- SN8 `compare/digest` 定位分支差异并识别同一状态。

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
- 当前只做有限宽度 Beam；是否采用 MCTS 取决于后续状态动作空间与评估成本，先以本基准说明快照层已足够支撑 Beam，不急于引入 MCTS。

## 复现

```bash
node build.mjs
node tests/snapshot.mjs
node experiments/snapshot-benchmark.mjs --rounds 15
node experiments/beam-search.mjs --width 2 --depth 3 --interval 60 --seed 11
```

## 已知边界与风险

- `GameSnapshot.restore` 是同步的，并且仍会通过 `loadOnce` 重建 Three.js 表现层；Node 无头基准 2–4 ms，浏览器真实渲染下重建成本尚未测量。
- 快照依赖模块级变量的显式清单；未来新增模拟计时器/缓存时必须同时加入 `runtime.timers` 或提供重置，否则可能出现“恢复后下一步不同”的遗漏。建议后续模块新增全局可变状态时同步加 SN 类回归。
- `observe()` 内部某些诊断派生（如经济账本窗口）会随观察刷新；快照已把观察账本纳入 runtime 以便立即比较，但 `handmillPlan` 这类 UI/调度缓存在 `observe()` 时可能被重算，比较快照状态请在调用观察前完成或只比较两次同序操作后的结果。
- 快照目前是内存对象（可 JSON 文本传输但未提供 CLI/磁盘格式封装）；不改变原生存档格式，也不替代原生 `save()/load()`。
- P1 连片耕地性能基准、P1 S39 管理控件真实 UI 等价、P2 旧实验 loader 种子修复尚未在本轮处理。
