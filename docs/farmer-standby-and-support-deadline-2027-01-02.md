# 农业待命位置 vs 支援任务截止时间：A/B/C 对照（2027-01-02）

日期：2027-01-02  
基线：`ff971e2`（分支 `exp/activity-center-audit-2027-01-02`，含 `afec56f` 休息位置审计）  
脚本：`experiments/farmer-support-tasks.mjs`  
数据：`/tmp/farmer-support-2y.json`（复现后生成；未入库为固定 golden）

## 结论

1. **待命位置专项可以收口。** 把空闲农民从堆场/家附近改到自家田边，确实缩短了农民待命离田距离和返田间隔，但两年收获次数仍是 61 次，粮食 488→476（−2.5%）、年末食物 350.39→324.89（−7.3%）、工具 19→18；总位移虽降 3.3%，但其中混入了其他居民的调度级联变化，不能归为稳定收益。没有足够证据支持合入生产。
2. **支援任务截止时间（C 方案）在当前正式自动农职规则下几乎没有施展空间。** 两年内截止守卫只被检查 2 次、拒绝 0 次，结果与 baseline 逐字段相同。原因是 `updateFarmLaborCaps()` 在夏/冬把自动农田岗位压到 `FARM_MIN_POSTS=1`，冬季只剩 1 个 `farmPost`，绝大多数人已不是“农民”，自然不会以农民身份选择支援任务。
3. 这不否定支援任务机会成本方向，但说明它有一个前置条件：**先有跨季节保持的职业归属（或把截止规则应用到实际承担支援任务的人）**。这也和用户指出的“护林岗位解除混淆职业归属与当前任务”是同一个契约问题。本轮不合入任何生产调度改动。

## 源码事实

- 空闲待命：`src/45-villager-ai.js` 空闲分支在 `getFreeHomeSpots()` 里随机取点（默认围绕中央堆场），不是农田或住所。
- 农职：`toggleReserve()`（`src/49-economy.js`，界面动作 `reserve`）打开 `resources.autoFarm`；`chooseIdleTask` 对 `resources.autoFarm && v.farmPost` 使用 `farmerTasks`，否则使用普通 `workerTasks`。
- **季节压缩**：`src/16-fields.js` 的 `fieldJobsAtSpeed` 在夏/冬返回 `FARM_MIN_POSTS`（=1），`updateFarmLaborCaps()` 在 `maxJobs` 变化时写回 `staffLimit` 并调用 `reconcileFarmCrews()`，清除超编 `farmPost`。
- 搬运：`offerPickup`（`src/42-harvest.js`）按“成品口粮优先”排序后逐个尝试 `pickupRoute`，没有职业/截止时间过滤；搬运也是全村民位移的大头。

## 实验设计

- 世界：`experiments/fixtures/warehouse-fixture-seed77-12y.json`（seed77，t=4320，22×22，32 人，59 栋，其中 32 块田、58 栋完工，material v2）。所有组冷启动同一快照，先调用真实 `toggleReserve()` 打开固定农职，再只通过 `api.advance(1)` 推进 2 年（720 模拟秒，覆盖两次冬→春）。
- 三组（仅内存源码补丁，锚点缺失/重复立即抛错）：
  - **A `baseline`**：当前主线规则。
  - **B `standby`**：仅把空闲漫步目标从 `getFreeHomeSpots()` 改为自家 `v.farmPost`（其余不变）。
  - **C `deadline`**：冬季（`seasonIndex===3`）中，对 `v.farmPost` 的新支援任务在 `sendVillager` 处做截止检查：
    \[
    T_{\text{任务估计}}=\frac{\text{到目标路径长}+\text{目标到田直线距离}}{1.35}+\text{余量},
    \]
    若 \(T_{\text{任务估计}}>90-\text{seasonTime}\) 则返回失败，让调用方尝试下一个候选；余量按目标类型取 4–12 秒（搬运/补给 4、采矿/道路/工位 8、施工 12）。搬运队列在冬季同口粮类内按离当前站位更近优先。该检查只在 `v.state==='idle'` 的初始派工时生效，不拦截行进中改道。
- 记录：每秒空间采样（总位移、农民/非农民分状态位移、农民离田距离、返田延迟、冬季支援任务起始）；同时用 `makeLaborLedger()` 记录精确角色工时、收获事件与交付；年末资源/人口/建筑。
- 控制：重复运行 baseline 断言 JSON 完全一致（除 `wallMs`）；本机 Node v22.24.0，四组总耗时约 120 秒。

复现：

```sh
cd /home/user/frosthold
node experiments/farmer-support-tasks.mjs \
  --years=2 --arms=baseline,standby,deadline --verify-repeat=baseline \
  --out=/tmp/farmer-support-2y.json
# 短冒烟（18 模拟秒）
node experiments/farmer-support-tasks.mjs --years=0.05 --arms=baseline,standby,deadline --out=/tmp/farmer-support-smoke.json
```

## 结果（2 年，32 人，seed77）

| 指标 | A baseline | B standby | C deadline |
|---|---:|---:|---:|
| 收获批次数 | 61 | 61 | 61 |
| 收获总量（粮） | 488 | 476 (−2.5%) | 488 |
| 年末食物 | 350.39 | 324.89 (−7.3%) | 350.39 |
| 年末木材 | 289 | 290 | 289 |
| 年末工具 / 木柴 | 19 / 23.22 | 18 / 17.22 | 19 / 23.22 |
| 总位移 | 16202.71 | 15675.01 (−3.3%) | 16202.71 |
| 农民搬运位移 | 243.06 | 350.71 | 243.06 |
| 农民待命离田均值 | 5.58 | 4.38 | 5.58 |
| 晚冬待命离田均值 | 6.70 | 3.05 | 6.70 |
| 返田间隔均值（距上次在田） | 82.7s | 45.3s | 82.7s |
| 支援任务抽样（非搬运工/走） | 0 | 21 | 0 |
| 截止守卫 检查 / 拒绝 | — | — | 2 / 0 |
| 最大同时 farmPost | 8 | 8 | 8 |

观察：

- **B 确实改变了待命位置**：农民待命离田、晚冬待命离田都下降，返田间隔缩短；但收获次数不变，粮食与年末食物反而下降，林地/工具也无改善。总位移下降来自 `other.haul` 10872.50→10002.64 的级联变化（单种子调度分支差异），不能单独归功于待命位置。按当前判据，没有明显经济收益，结束待命位置专项。
- **C 未产生行为差异**：`deadlineStats={checks:2,rejects:0}`，与 baseline 完全一致。不是守卫条件写反，而是两年里冬季能走到 `sendVillager` 的 `farmPost` 支援派工只有 2 次、且都未超时——与源码 `FARM_MIN_POSTS=1` 的冬季压缩一致。`supportTaskSamples=0` 也表明基线中冬季几乎不存在“农民在支援任务里”的状态。
- 该 fixture 开始于春季，最大 farmPost 仅 8（并非 32）；`toggleReserve()` 后冬末 `endFarmPosts=1`，进一步说明现行自动农职是“当季用工”而非跨季职业。

## 对下一步的建议

1. **正式结束“待命位置”专项**：不改 `getFreeHomeSpots()` 或空闲漫步目标。
2. **支援任务选择机制先补职业归属前提**：要么让固定职业在冬闲/无树可砍时保留（并与护林岗位解除分开实验，避免混淆收益），要么把截止规则应用到实际接支援任务的居民而不是只认 `farmPost`。
3. 之后再复用本轮脚本，把 C 的检查点扩到 `offerPickup`/施工/补料全链路，在多个真实种子与不同田块/堆场距离上对比；验证指标必须同时包含返田延迟、收获完成率、木材/矿石/食物产出和总行走人时。
4. 本轮不修改 `src/`、默认规则、golden 或存档；实验脚本与报告只留在研究分支。

## 重点审查与风险

- B 的“返田间隔均值”用“距上次在田的采样时间”近似，不是一次完整返田行程的精确耗时；三组同口径可比较，但不应作为玩家可见数值。
- C 的任务估计用路径长 + 目标到田直线距离 + 固定余量，忽略了到达后实际交付/施工的排队与工具工时；本轮 0 次拒绝，因此该近似尚未对结果造成影响。若后续扩大 C，需要在真实任务完成后回填实际耗时或至少用任务类型余量校准。
- 单种子、单存档、两年；B 的级联差异较大，本报告的“无明显收益”是收敛判据，不是精确效应量估计。
