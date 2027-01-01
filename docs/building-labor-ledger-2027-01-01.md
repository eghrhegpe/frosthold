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

## 下一步若要精炼

- 已把 `lackingInput` 拆成 `lackingInputWithWorker` 和 `lackingInputNoWorker`；实测前者恒为 0，说明缺料时系统直接关闭岗位而不是留人空等，后续若要分析“缺料导致多少村民被重新分配”需要结合工人 job 变更事件；
- 加入按秒的分配公平性/优先序统计（为什么 gather/lumber 有大量 noWorker，而 woodcutter 长期缺输入）；
- 用建筑工时账直接驱动升级设计：例如只有水磨 `lackingInput`（而非 `waitingOutput`/`demandIdle`）占主导时，储斗扩容才有明确收益。
