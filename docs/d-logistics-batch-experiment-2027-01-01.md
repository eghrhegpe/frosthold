# D 版物流批次优化实验（L0–L5）· 2027-01-01

## 结论

**在当前 main 的“真实零库存 + 一次性采集营地”开局下，这轮实验没有发现可直接落地的“不反人类又不超模”物流优化。不建议修改生产规则。**

- **L1/L2（无等待合批）**：几乎不触发，seed77 六年只合并 1 批；一次合并就足以让后续轨迹波动，最终面包入库 15（L0 为 18），没有稳定收益。
- **L3（合批 + 有限等待，只等普通食物）**：negative。seed77 六年人口虽同为 11，但口粮 52.95（L0 113.16）、面粉 0（L0 12）、面包 0（L0 6.93）、缺粮短耗 180.95s（L0 47.55s）；水磨成品满停 425.95s（L0 为 0）。seed23 的缺粮时间从 64.3s 降到 44.5s，但口粮 137.27 vs 187.32、面包仍为 0，属于混合偏负，不能算收益。
- **L4（水磨整批需求）**：seed77 面包入库 21 vs 18，但面粉 6 vs 12、工具 0 vs 1、住房 2 vs 3，水磨均载 4.5 vs 4.8，且出现了 4.236/1.764 的碎片补料，整体是轨迹波动，不是净优化；seed23 水磨在 1865 年才建好，观测窗口内没有触发供料，L4 与 L0 完全一致。
- **L5（L3 + L4）**：继承 L3 退化。seed77 口粮 59.62、面粉 0、工具 0、缺粮 105.8s；虽然面包链 3.571 趟/单位低于 L0 的 4.556，但整体经营规模更小，不能单独拿链路指标当胜利。

一句话：**L3 的方向在生产端合批 + 等待，但把等待直接塞进 `dropGoods()` 会破坏现有“生产者释放后自行搬运”的自平衡；在零库存高脆弱开局里，小延迟被放大成缺粮和产业链停摆。**

## 问题

旧 D 物流体检（`docs/d-logistics-audit-2027-01-01.md`）是在旧构建上跑的，当时开局有 28 木 / 86 粮、可直接建多个建筑。最新 main 由 `02c34ab` 引入 strict frontier v1：

- 初始资源全 0，人口 5；
- 首个 `gather` 采集营地免费，此后的建筑需要真实采集出的木石；
- 旧审计的 `buildPolicy` 在最新 main 上非法，必须换一套合法零库存开局策略；
- 因此旧 D 审计里的搬运占比 22.66%/32.62%、食物链路 5 段等数字不能当成最新 main 的基线。

本次目标不是改生产代码，而是在内存中验证四个变体：

1. 同地点未认领同类产物合批；
2. 合批加有限等待（缺粮立即搬、超时/满载/产出堵住时旁路）；
3. 水磨按 `max(0, 6 - 本地 - 在途)` 整批需求供料；
4. 联合效果。

## 实验方法

- 分支/worktree：`exp/d-logistics-audit`，路径 `/home/user/frosthold/_worktrees/d-logistics-audit`；所有玩法改动只通过 `experiments/logistics-batch-patch.mjs` 的 `experimentPatch` 在内存覆盖函数，**没有改 `src/`，没有改构建产物，没有写 golden**。
- 实验运行器：`experiments/d-logistics-batch-experiment.mjs`，新写了适配 strict zero-start 的合法 `buildPolicy(api)`（先免费 gather、清障采木石、春季优先农田和第二个 gather，再木工/护林/住房/水磨/面包房）。所有动作走公开 Game API，拒绝数为 0。
- 参数：`radius=1.5`、`waitSec=6`、`cap=2`、`kinds=food`；L3 的紧急旁路要求 `foodOutlook().safe === false` 或口粮低于 `max(48, 人口 × 年人均口粮 × 1.0)`（约一年口粮）时立即放弃等待。
- 时长/种子：6 年（2160s），seed 77 与 seed 23；L1/L2 仅 seed 77 补充测试，因无等待且只合并 1 次，`cap=2` 与 `cap=4` 不会产生差异。
- 对局规则基线：最新 `origin/main`（`8be0e2c`）；此前在 `0cc528d`+`16ff99d` 上跑的初版数字与最新 main 重跑完全一致，说明后续 UI/tool-handcraft 改动未影响本实验口径。
- 统计口径修复：初版补丁创建/合并批次时误把 `_waited=true`，导致 `waitable` 虚高；最终版只在真正进入等待分支时置 `_waited=true`，下表数字来自修复后的 `/tmp/logi-exp-6y.json`。
- 构建 hash：`b44250e2e94e2087c3e9553d38e769dd327f585cdacb8738c28cbd720d8e83d5`。

核心补丁位置（需要重点审查）：

- `experiments/logistics-batch-patch.mjs` 的 `dropGoods()`：创建批次后先在 `groundLots` 中找同 `source/fx/fz`、同 `kind/foodKind`、无 `dest/mill`、无 worker、距离 ≤1.5、首落时间在 6s 窗口内、`dropCount<cap` 的旧批次；保留新批次吸收旧批次并 `splice` 旧批次。
- 同文件的等待旁路：`__logiFoodUrgentNow()`、`__logiOutputWaitOf()`、`__logiUnclaimedSameSource()`；紧急、产出压力、满载三者优先，否则等待到 `_waitUntil`。
- `offerPickup()`：紧急时等待批次可被立即认领；普通 pickup 未到 `_waitUntil` 跳过。
- `offerMillSupply()`：L4 把供给量从原来的 `need = flourBufferTarget - flourCommitted` 改为 `batchNeed = max(0, waterBatch - millGrain - incoming)`。

## 结果

### 主对照（六年，seed 77 / 23）

| 模式 | seed | 人口 | 口粮 | 原粮 | 面粉 | 面包 | 木 | 工具 | 搬运占工时 | 普通趟数 | 水磨供料（次/单位/均载） | 缺粮短耗(s) | 首日实际进食(s) | 面包入库/链路趟/趟每单位 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|---|
| L0 | 77 | 11 | 113.16 | 91.69 | 12 | 6.93 | 36 | 1 | 26.65% | 488 | 5 / 24 / 4.8 | 47.55 | 365.25 | 18 / 82 / 4.556 |
| L3 | 77 | 11 | 52.95 | 43.45 | 0 | 0 | 60 | 0 | 25.37% | 423 | 4 / 12 / 3.0 | 180.95 | 395.4 | 0 / 56 / — |
| L4 | 77 | 11 | 119.16 | 96.59 | 6 | 6.05 | 36 | 0 | 26.60% | 482 | 4 / 18 / 4.5 | 47.55 | 365.25 | 21 / 85 / 4.048 |
| L5 | 77 | 11 | 59.62 | 41.83 | 0 | 4.93 | 59 | 0 | 25.06% | 451 | 5 / 24 / 4.8 | 105.8 | 395.4 | 21 / 75 / 3.571 |
| L0 | 23 | 11 | 187.32 | 87.76 | 0 | 0 | 25 | 0 | 23.45% | 502 | 0 / 0 / — | 64.3 | 未达成 | 0 / 60 / — |
| L3 | 23 | 11 | 137.27 | 63.77 | 4 | 0 | 26 | 0 | 22.92% | 470 | 2 / 12 / 6.0 | 44.5 | 未达成 | 0 / 61 / — |
| L4 | 23 | 11 | 187.32 | 87.76 | 0 | 0 | 25 | 0 | 23.45% | 502 | 0 / 0 / — | 64.3 | 未达成 | 0 / 60 / — |
| L5 | 23 | 11 | 147.27 | 68.82 | 0 | 0 | 27 | 0 | 22.66% | 474 | 1 / 6 / 6.0 | 44.5 | 未达成 | 0 / 58 / — |

### L1/L2 补充（seed 77，六年，无等待）

| 模式 | 人口 | 口粮 | 面粉 | 面包 | 普通趟数 | 合并批次数 | 缺粮短耗(s) | 面包入库/链路趟/趟每单位 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| L0 | 11 | 113.16 | 12 | 6.93 | 488 | 0 | 47.55 | 18 / 82 / 4.556 |
| L1/L2 | 11 | 112.52 | 10 | 3.95 | 475 | 1 | 79.7 | 15 / 83 / 5.533 |

说明：L1 和 L2 在 seed77 上输出完全一致；无等待时只有 1 次可合并批次，`cap=2` 与 `cap=4` 都不构成约束。

### 建造时间线（seed77，节选）

- L0：`gather 0/170 → woodcutter 280 → lumber 340/450 → house 735/1060 → mill 1375 → bakery 1650 → lumber 1800 → mine 1875 → blacksmith 1970 → house 2040`；最终有 3 伐木屋、3 民居、20 块田。
- L3：`gather 0/170 → woodcutter 280 → lumber 355/510 → house 620/1105 → mill 1405 → bakery 1660`；之后没有 mine / blacksmith / 第三 lumber / 第三 house，只有 14 块田。
- L4：与 L0 接近，但 `lumber 1815 / mine 1895 / blacksmith 1995 / house 2045` 都晚一点，最终少一间房、少 1 工具。
- L5：与 L3 同为退化轨迹。

## 为什么 L3 反噬

### 1. 一个直接可见的连锁：等待中的采集工让其他生产者不再自搬

源码 `dropGoods()` 原来在释放生产者后会判断：

```js
if(hasRoom(l) && (!workOptions.haul || !villagers.some(w => w !== v && readyWorker(w) && w.state === 'idle')))
  reserveLot(v, l, [{x:l.x, z:l.z}]);
```

含义是：如果旁边已经有空闲村民，生产者自己不搬，留给别人搬。L3 的等待分支在 `releaseVillager(v)` 之后、这个判断之前直接 `return`，于是：

- 等待中的采集工被释放成空闲状态；
- 其他生产者（例如水磨工）掉出面粉时，看到有“空闲村民”，于是跳过了自己搬运；
- 但空闲采集工不会去搬待等待的完成口粮（`offerPickup` 会跳过等待批次），也不会自动搬面粉，而是回到自己的采集工作；
- 结果面粉堆在地上：L3 seed77 结束时地面滞留 **10 单位面粉**（口径更正：`final.groundLots` 是该类物资的数量合计，不是批次数；水磨门口未认领批次数仍受 `waterOutputWait=2` 上限约束），水磨成品满停 **425.95 秒**，而 L0 满停为 0。这说明输出上限已经生效，问题不是缓存太大，而是没有人接手搬运。

这不是“等待 6 秒亏了 6 秒”，而是**改变了谁负责搬运的控制流**。`waitable` 统计最终为 11、`waitCreated=18`、实际合并仅 7，说明等待次数不多，但后果被空闲工交互放大了。

### 2. 零库存开局的饥饿窗口极窄

L3 seed77 的首日实际进食从 365.25s 推迟到 395.4s（+30.15s），缺粮短耗从 47.55s 增加到 180.95s；虽然人口最终同为 11，但住房、采石、工具链都落后。当前 strict zero-start 下，早期任何 6 秒级延迟都可能挤掉农时/人口恢复窗口。

### 3. 理论上“省 25%–29% 食物趟数”没有复现

旧构建落点预检里同格重复率高、估算可省 25%–29% 食物趟；但在最新零库存开局里，采集营地布局更分散，且**立即自搬约占 66.5%，食物自搬约 77.4%**。待搬运窗口很少与下一份产出重叠：

- L0 seed77 食物产出批次 262，总产出批次 444，立即自搬 268（食物 192）；
- L3 最终只合并 7 批（`mergedDrops=7`），相对 L0 的 444 次产出不到 2%，不足以抵消副作用；
- seed23 合并 12 批、`waitCreated=73`，短耗虽从 64.3s 降到 44.5s，但口粮和面粉更低、面包仍为 0，也不是胜利。

### 4. L4 的“整批需求”与现有门控不匹配

用户提议的公式是：

\[
D=\max(0,\ 6-\text{本地库存}-\text{在途})
\]

但当前 `offerMillSupply()` 的限制是 `flourBufferTarget() - flourCommitted()`，它本来就是**面粉需求**；`room` 才是水磨本地原料容量。L4 把供料量换成 `batchNeed` 后：

- 当水磨已有本地库存 + 在途时，补料量变小；
- seed77 的供料序列从 L0 的 `[6, 6, 0.744, 6, 5.256]`（24 单位/5 次）变成 L4 的 `[6, 6, 4.236, 1.764]`（18 单位/4 次）；
- 均载从 4.8 降到 4.5，还出现了 1.764 这种更碎的补料，恰好与“减少碎片运输”的目标相反；
- seed23 水磨 1865 才建成、面包房 2040 才建成，六年窗口内没有成功供料，L4 与 L0 无差异。

结论：如果目标是减少水磨原料碎片配送，应该改的是**何时允许供料/何时开工**（`flourBufferTarget`、`flourCommitted`、`millShouldStay`、`waterOutputWait` 等门控）或让一次补料等到真正有整批空间，而不是仅把量公式改小；后者可能让水磨更不满载。

## 需要重点审查的位置

1. `experiments/logistics-batch-patch.mjs`：内存补丁与原 `src/42-harvest.js`、`src/49-economy.js` 的控制流等价性，尤其是 `dropGoods()` 的 `releaseVillager`/自搬判断顺序。
2. `experiments/logistics-batch-patch.mjs` 的 L3 等待分支：是否应该让等待的生产者保持“忙/占位”，而不是释放为通用 idle；如果后续继续研究，这是首要修正点。
3. `experiments/d-logistics-batch-experiment.mjs` 的 `buildPolicy(api)`：它只是一个合法的实验开局策略，不是生产 AI；清障并发与春季农田顺序会显著影响 L0 基线（例如 seed23 水磨直到 1865 才建成，链条运行窗口太短）。
4. `experiment.mill.amounts` 与 `experiment.claims`：L4 补料量是否真正改善水磨连续开工，建议看 supply 间隔和 mill 成品满停，而不是只看均载。
5. 结果文件：`d-logistics-batch-experiment-2027-01-01.json`（双 seed 主实验）、`d-logistics-batch-l12-2027-01-01.json`（L1/L2 补充），日志同名 `.log`。

## 未解决风险与下一步建议

- **不要直接合入 L3 的等待实现**。如果还要继续，最小修改是：等待中的生产者不能变成“可被其它生产者看到的空闲工”，或者把等待委托给独立的搬运 id，且至少保证水磨/面包房等成品不会因他人跳过自搬而永久落地。这个改动需要新增状态或任务持有，已超出本轮“内存补丁”范围，需单独设计和实验。
- **扩大样本再谈收益**：当前只有 2 个 seed、六年窗口，且 seed23 链条建成太晚（mill 1865 / bakery 2040）；至少应先改进合法开局策略，让 L0 本身更稳定，再跑 5+ seeds、8–10 年，避免把开局噪声当优化效果。
- **L4 需要重新定义问题**：如果“整批需求”指生产批次需求量，建议只作为**下界/触发条件**（不足 6 且无在途时才补），而不是在已有在途时继续缩小补料；同时检查 `flourBufferTarget` 与 `flourCommitted` 是否才是限制供料的真正门控。
- **L1/L2 没有独立价值**：无等待时同地点合批几乎不触发；如果生产端要合批，必须配合“延迟认领窗口”或“生产后保留缓冲”，而这两者都与现有自搬机制冲突。
- 本轮的实验脚本只作为研究证据保留，**生产代码保持不变**；旧 D 审计文档中的旧构建数字与本次最新 main 数字不可混用。


## 回归测试说明

- 实验脚本语法检查：`node --check experiments/logistics-batch-patch.mjs` 与 `node --check experiments/d-logistics-batch-experiment.mjs` 均通过。
- 实验运行：双 seed 主对照与 seed77 L1/L2 补充均正常结束（无 Game API 拒绝动作；结果见 JSON/日志）。
- 仓库自带 `node tests/core.mjs` 在**干净 origin/main** 上也同样失败（T0.1 html/src 同步检查、Shared plots 系列、Nine residents 及 House placement），不是本次仅新增 `experiments/` 与 `docs/` 引起的回归；本实验未修改任何生产源码或测试。

## 复现方式

在实验 worktree：

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node experiments/d-logistics-batch-experiment.mjs \
  --seeds=77,23 --years=6 --modes=l0,l3,l4,l5 \
  --radius=1.5 --wait=6 --cap=2 \
  --out=/tmp/logi-exp-6y.json
```

补充 L1/L2（seed77）：

```bash
node experiments/d-logistics-batch-experiment.mjs \
  --seeds=77 --years=6 --modes=l0,l1,l2 --cap=4 \
  --out=/tmp/l12-test2.json
```

> 注：`node build.mjs` 生成的 `frosthold-threejs.html` 是仓库忽略的本地构建产物；实验通过该构建的内存补丁运行，不提交构建产物。
