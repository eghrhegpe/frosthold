# 建筑工时账观察器初试（2027-01-01）

## 做了什么

在 `experiments/` 增加只读观察器 `building-labor-ledger.mjs`，并接入现有实验脚本 `d-logistics-batch-experiment.mjs`：

- 不修改 `src/`、不修改生产规则、不调用新的 Game API 动作，只包装已有 labor-ledger 的 tick 钩子读取状态；
- 按建筑类型记录完整建筑“开岗时间”的状态分布：`working`（有工人且正在生产）、`lackingInputWithWorker`（有工人在岗但本地输入未就绪）、`lackingInputNoWorker`（本地输入未就绪且无人在岗）、`selfHaulCommute`（建筑在等它的工人搬运/通勤）、`waitingOutput`（成品未认领达到上限）、`demandIdle`（需求/目标已满足或停用）、`noWorker`（输入已就绪但没有派工）、`other`；同时保留合并字段 `lackingInput`；
- 同时记录实际在岗村民的精确 tick 时间账：`working / hauling / walking / idleWaiting / other`；
- 结果输出到 JSON 的 `buildingLabor` 字段，并在文本日志打印一行汇总。

口径说明：当前是**建筑开岗时间状态账** + **在岗工人工时账** 两份并列数据。精炼后把缺输入拆成 `lackingInputWithWorker`（岗位有人但缺料）和 `lackingInputNoWorker`（岗位无人且缺料）；`noWorker` 只在输入已就绪但无人派工时计入。这样可区分“有人站着等料”和“岗位根本没开/没人”。

## 初次实测（seed77，六年，L0 vs L3）

| 建筑 | L0 工作情况 | L0 主要停因 | L3 工作情况 | L3 主要停因 |
|---|---|---|---|---|
| 采集营地 gather | 37.3% | noWorker 57.4% | 39.1% | noWorker 42.8%、waitingOutput 9.8% |
| 劈柴场 woodcutter | 10.0% | lackNoWorker 89.3% | 9.8% | lackNoWorker 89.0% |
| 护林小屋 lumber | 42.4% | noWorker 37.9%、selfHaul 19.7% | 45.9% | noWorker 37.5%、selfHaul 16.6% |
| 水磨 mill | 4.6% | demandIdle 86.8%、noWorker 6.7%、lackNoWorker 1.4% | 2.6% | **waitingOutput 64.3%**、demandIdle 31.4% |
| 面包房 bakery | 14.3% | lackNoWorker 55.1%、noWorker 20.0%、selfHaul 10.7% | 0.0% | **lackNoWorker 100%** |
| 矿场 mine | 20.0% | noWorker 77.0% | — | — |
| 铁匠铺 blacksmith | 8.1% | lackNoWorker 78.0%、noWorker 8.1% | — | — |

> 拆分结果：**`lackingInputWithWorker` 全部为 0%**。缺料时岗位限制 `jobLimit=0`，工人被释放/不派到该楼，不会保留成“站在门口等料”的工时；所以缺料的时间全部落在 `lackingInputNoWorker`，本质是岗位关闭 + 无人，不是有人空等。`lackingInput` 合并值等于 `lackingInputNoWorker`。

### 交叉校验

- L3 水磨 `waitingOutput` = `662s × 64.3% ≈ 425.7s`，与独立探针记录的 `outputFullSeconds.mill = 425.95s` 基本一致（差异来自 1s 采样与完成时刻取整）。这说明新观察器抓到的停因与旧探针一致。
- L3 面包房 `lackingInput=100%`、`working=0%`，对应 L3 面粉送达/接手失败；L0 面包房则有 14.3% 工作时间。
- L3 采集营地 `waitingOutput=9.8%`，把之前“等待分支影响成品接手”的信号具体落到建筑类型上。

## 初步发现的线索（未当作结论）

1. **水磨在 L0 的主要停因不是等原粮，而是 `demandIdle`（86.8%）**：面粉目标/下游需求已满足时停磨是设计行为；这验证了“先看停因再决定是否扩缓存”的必要性——如果下游不需要面粉，扩水磨缓存没有价值。
2. **L3 水磨的 `waitingOutput=64.3%` 是交接故障的直接指纹**，不是缓存太小。
3. **劈柴场 woodcutter 在 L0 有 89.3% 时间本地木材输入未就绪且无人在岗**（`lackingInputWithWorker=0`）；但在岗工人自己的工时账里 `working=84.9%`。说明它主要是岗位因缺料关闭/无人可用，而不是有人上岗空等，值得单独排查木材输入供给链，但不要直接归因于缓存容量。
4. **采集营地/矿场/护林有较大 `noWorker` 份额**，反映岗位分配不足或 `staffLimit` 限制，不是输入缓存问题。

## 复现

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=6 --modes=l0,l3 --out=/tmp/building-ledger-split.json
```

结果 JSON 中查看 `results[].buildingLabor`；新增代码仅观察，不影响对局轨迹（L0 seed77 六年最终结果与接入前一致：pop11 / 粮113.16 / 木36 / 工具1）。


## 村民流动性账与离岗原因（第二轮补充，已修正施工岗位误计）

在只读观察器中新增村民岗位流水账，并把“零批离岗”按原因拆开。口径修正：`entry` 只统计**已完工**生产建筑岗位（`progress>=1`），排除施工期 `v.job` 指向工地蓝图的误计；`cycles` 为成功完成一次实际产出的 `work` 次数；`mode` 对护林小屋区分 `cut`（采伐）与 `plant`（补种）。

| 建筑 | 入岗次数（L0） | 零批离岗（L0） | 工作秒中位 | 首次有效工作延迟（中位/p90） | 30秒内回岗 | 离岗原因（L0） |
|---|---:|---:|---:|---:|---:|---|
| 采集 gather | 189 | 9.5% | 10s | 0.9s / 7.6s | 37.6% | batchDoneReleased 171、interruptedMidCycle 18 |
| 护林 lumber（合计） | 172 | 48.3% | 10s | 6.7s / 12.2s | 26.2% | batchDoneReleased 89、plantingDone 80、leftBeforeWork 3 |
| ├ 采伐 cut | 74 | **2.7%** | 10s | — | — | batchDoneReleased 72、leftBeforeWork 2 |
| └ 补种 plant | 98 | **82.7%** | 6s | — | — | plantingDone 80、batchDoneReleased 17、leftBeforeWork 1 |
| 劈柴 woodcutter | 10 | 10.0% | 20s | 0s / 0.1s | 0% | inputMissingClosed 9、interruptedMidCycle 1 |
| 水磨 mill | 3 | 0% | 8.3s | 0.4s / 0.4s | 0% | jobLimit0 2、batchDoneReleased 1 |
| 面包房 bakery | 6 | 0% | 10s | 3.7s / 12.8s | 16.7% | batchDoneReleased 4、inputMissingClosed 2 |
| 矿场 mine | 3 | 0% | 10s | 1.2s / 1.2s | 33.3% | batchDoneReleased 3 |
| 铁匠铺 blacksmith | 1 | 0% | 10s | 6.5s / 6.5s | 0% | inputMissingClosed 1 |

L3（seed77，六年）主要差异：

| 建筑 | 入岗次数 | 零批离岗 | 离岗原因 |
|---|---:|---:|---|
| 采集 gather | 207 | 11.6% | batchDoneReleased 180、interruptedMidCycle 22、outputFull 4、leftBeforeWork 1 |
| 护林 lumber（合计） | 131 | 36.6% | batchDoneReleased 83、plantingDone 43、interruptedMidCycle 4、leftBeforeWork 1 |
| ├ 采伐 cut | 70 | **5.7%** | batchDoneReleased 66、interruptedMidCycle 4 |
| └ 补种 plant | 61 | 72.1% | plantingDone 43、batchDoneReleased 17、leftBeforeWork 1 |
| 劈柴 woodcutter | 9 | 0% | inputMissingClosed 9 |
| 水磨 mill | 1 | 0% | outputFull 1 |
| 面包房 bakery | 0（无生产入岗） | — | — |

### 结论修正

- **之前把护林小屋 48.9% 零批离岗当作“碎片化候选”，这个判断需要修正。** 拆分后，护林采伐 `cut` 的零批离岗只有 **2.7%（L0）/ 5.7%（L3）**，几乎每次入岗都能完成 1 批；48.3% 的零批主要来自 **补种任务**（补种完成本来就不产出木材批次，`plantingDone` 80 次）。护林没有明显“走到树边没砍完就被切走”的问题。
- **采集营地的高回岗率仍是自搬循环**：189 次入岗中 171 次是 `batchDoneReleased`，即完成一批后释放岗位去搬运，再回来重新入岗；真正 `interruptedMidCycle` 只有 18 次（9.5%），L3 为 22/207（10.6%）加 4 次 `outputFull`。这是当前生产者自搬设计的正常代价，不是大规模无效调度。
- **劈柴场**：L0 10 次入岗中 9 次 `inputMissingClosed`，L3 9 次全部如此；再次确认它的问题是缺木材输入后岗位关闭，不是反复启停。
- **水磨 / 面包房 / 铁匠铺**：L0 分别只有 3 / 6 / 1 次有效生产入岗，没有零批碎片化迹象；水磨 L3 唯一一次入岗以 `outputFull` 结束，和前面的 L3 满停结果一致。样本量仍小，不能外推到更大人口。
- **总体判断**：共享劳动力池 + 动态开关的调度并没有出现“普遍反复启停”的证据；之前唯一像碎片化的护林数据其实是正常补种。现阶段没有理由做缓存扩容或调度规则改动；采集自搬的 37.6% 回岗率是已知机制的伴生现象，若以后要动它，应作为“自搬 vs 专业搬运”实验的一部分，而不是当作缓存 bug。

## 采集“中途中止”原因追查（第三轮）

针对上一轮唯一剩下的疑点——采集约 10% 的 `interruptedMidCycle`——在只读观察器里直接采样了 `gatherWork` 返回失败瞬间的状态（`gatherDiag`：年份、季节内时刻、成熟树数量、季节额度容量/已用/剩余）。结果：**全部是当季共享采集额度耗尽，不是森林被砍光，也不是调度错误。**

| 指标 | L0 seed77 | L3 seed77 |
|---|---:|---:|
| 采集 `work()` 失败事件（六年） | 23 | 26 |
| 原因：当季额度耗尽 `seasonQuotaExhausted` | 23（100%） | 26（100%） |
| 原因：森林采光 `forestGone` | 0 | 0 |
| 失败周期浪费工时合计 | 228.3 人秒 | 258.9 人秒 |
| 平均每次失败周期已工作 | 9.9 秒 | 10.0 秒 |
| 最长 | 10.0 秒 | 10.0 秒 |
| 折合频率 | 约每季 1 次 | 约每季 1.1 次 |

机制：`gatherWork()` 在每个 10 秒采集周期结束时才调用 `forageConsume()` 扣当季额度，而额度是林食范围内共享的，入岗时不预留。多名采集者同时在季节末做最后一轮，先完成者把剩余额度扣到 0，后完成者 `forageConsume()` 返回 0，然后 `releaseVillager(v)` 静默退岗：没有产出，也没有工具磨损，只是白干了这一轮（最多 10 秒）。

口径说明：上一轮表中 `interruptedMidCycle` 只有 18（L0）/22（L3），低于这里的 23/26，因为 `classifyExitReason` 优先把“已有成品批次后离岗”记为 `batchDoneReleased`，这些入岗最后一轮失败不会单独计入 `interruptedMidCycle`；工作失败钩子才是完整口径。L3 另有 4 次 `outputFull` 离岗，与额度失败无关。

### 判断

- 这是共享季节额度的“最后一轮抢额度”尾部损耗：六年 23/26 次、每次约 10 人秒，总量约 230～260 人秒；相对 11 人 × 六年（约 23,760 人秒）约 **1%**，属于很小的一次性尾耗。
- 它不是缓存、劳动力池反复启停或搬运责任交接问题；采集回岗率高的主因仍是自搬循环，两者不能混为一谈。
- 不值得为此改调度或加预留：若在周期开始时预留额度，只会把“最后 10 秒白干”变成更早的“等额度空闲”，还多一套票据逻辑。建议保持现状，把 10 秒/季的尾部损耗当作共享采集额度的正常代价记录。

## 收敛状态与复现方式

本轮观测到此收敛，脚本冻结为三个文件，不再向观察器追加统计项：

| 文件 | 职责 | 状态 |
|---|---|---|
| `experiments/building-labor-ledger.mjs` | 只读观察器：输出 `buildingLabor`（建筑开岗工时账）与 `actorFlow`（村民入岗、离岗原因、采伐/补种拆分、`gatherFailures` 采集失败采样） | 冻结；不修改 `src/`、生产规则或 Game API |
| `experiments/d-logistics-batch-experiment.mjs` | 唯一实验入口，接入观察器；`--preset=final` 在**当前 main** 上输出最终观察基线 | 冻结；保留 L0–L5 模式与参数校验 |
| `experiments/logistics-batch-patch.mjs` | 仅用于 L0–L5 内存补丁的历史实验代码，生产不引用 | 冻结；不再继续调合批/等待参数 |

在最新 main 上自检脚本（输出新基线，不是本报告旧快照）：

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node experiments/d-logistics-batch-experiment.mjs --preset=final \
  --out=/tmp/building-labor-ledger-final.json > /tmp/building-labor-ledger-final.log
```

`--preset=final` 固定为 `seeds=77, years=6, modes=l0,l3`。本报告全部数值是提交 `a67f310` 时的规则快照；合并后的 main 又在林业分配上做了改动（树桩优先、六管理树槽等），会改变 L0/L3 基线，因此表格不要与更新后的 main 混用。

快照复现（得到本报告数值）：

```bash
git worktree add /tmp/frosthold-a67f310 a67f310
cd /tmp/frosthold-a67f310
node build.mjs
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=6 --modes=l0,l3 \
  --out=/tmp/building-labor-ledger-final.json > /tmp/building-labor-ledger-final.log
```

快照核对值：

- L0：pop 11 / 粮 113.16 / 原粮 91.69 / 木 36 / 工具 1；入岗 384 次；`gatherFailures` 23 次全部为 `seasonQuotaExhausted`，浪费周期 228.3 人秒；护林采伐零批 2.7%、补种零批 82.7%。
- L3：pop 11 / 粮 52.95 / 原粮 43.45 / 木 60 / 工具 0；入岗 348 次；`gatherFailures` 26 次全部为 `seasonQuotaExhausted`，浪费周期 258.9 人秒；护林采伐零批 5.7%、补种零批 72.1%。
- 对照表：L0 搬运占工时 26.65%、488 趟；L3 25.37%、423 趟；水磨 L0 5 次/24 单位/均载 4.8，L3 4 次/12 单位/均载 3。

在合并后的 main 上运行同一 `--preset=final` 也能正常结束，结论方向不变但基线已变（供对照，不与上表混算）：L0 粮 87.92 / 木 104 / 工具 0 / 入岗 436、采集失败 23 次共 229.0 人秒；L3 粮 38.12 / 木 116 / 入岗 374、采集失败 14 次共 139.3 人秒；两边失败仍 100% 是 `seasonQuotaExhausted`。后续若要基于林业改动重新评估，应另开新基线，而不是拿本快照数字比较。

已冻结的结论与边界：

1. 缺料表现为岗位关闭、工人释放，`lackingInputWithWorker` 恒为 0；建筑闲置率不能直接当作劳动损失或升级依据。
2. 之前“护林碎片化”是口径误判：补种不产木材批次，采伐本身零批只有 2.7%～5.7%。
3. 采集约 10% 的中途中止全部来自共享季节额度在最后一轮被其他采集者耗尽；总量约 1% 人时，不值得改调度或加预留。
4. 不改生产代码、不调缓存/输出阈值/合批参数、不把观察器扩展成新框架。后续若出现新的玩法问题，另开独立实验，不在本观察器上继续加字段。

### 证据边界更正：本报告不能推出“运输没有瓶颈／不需要做运输”

之前把本报告的“没有证据支持缓存/调度改动”扩大解释成“运输没有瓶颈”，这是错误推断。覆盖范围必须写清：

- 审计策略（`d-logistics-batch-experiment.mjs` 的 `buildPolicy`）**从未尝试建造仓库 `barn`**；粮仓 `granary` 只在 `storage.utilization >= 0.78` 时尝试，而 L0/L3 六年快照人口停在 11、食物库存远低于中央堆场上限，这个条件从未触发。结果 JSON 里确实没有任何 granary/barn。
- 在最新 main（`c946a2c`）上用合法 GameAPI 最小探针实测：粮仓与仓库都能正常选址、下单、完工（约 t135 建粮仓、t265 建仓库），所以“建不起来”是**审计策略没有覆盖**，不是游戏缺陷。
- 因此本报告能支持的结论只有：在**低人口（≤11）、低仓储压力、无粮仓/仓库/市集、无专职搬运**的固定策略场景里，没看到批处理、等待或缓存调整带来的净收益，并确认了 L3 等待分支的交接缺陷与采集中途失败的真实原因。
- 它**不能**说明仓储容量、粮仓/仓库补料、20+ 人口、食物接近仓容上限时的搬运拥塞、市集覆盖或专业搬运岗位没有瓶颈。这些是未测试问题，必须另开高仓储/高人口基线实验，不能引用本报告的“冻结”结论来否定运输或仓储方向。

旧 `experiments/d-logistics-audit.mjs` 是更早一轮（零库存开局改造前）的只读 D 审计脚本，不属于本报告证据链；其结论仅作历史参考。

