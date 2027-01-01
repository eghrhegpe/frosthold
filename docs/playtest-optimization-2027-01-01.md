# 试玩优化实验（2027-01-01）

- 分支/工作树：`exp/playtest-optimize`（`_worktrees/playtest-optimize`，基于 `origin/main` `b905be6`）
- 输入：`docs/playtest-analysis-2027-01-01.md`（seed=2027 五年挑战实打一局，46 条指令通关并拿到 3/3 加分项）
- 范围：只做两处**口径/供料耦合**的低风险修复原型；不改经济配方、不改存档结构、不重录 golden；系统级平衡建议只列方案，等确认后再做

## 1. 改了什么

### A. 护林小屋的面板/`explain` 与调度统一口径

问题（旧 main 可复现，t=650）：`explain({buildingId:11})` 说「岗位已开放、可采伐 26 棵」，实际调度 `forestryPlan` 因保留 6 棵 + 采伐额度 <1 判定 0 棵可砍，8 个闲人谁也不能上岗，且原因「岗位周围没有可达的工作位置」不出现在面板/`explain`。

改动：
- `src/45-villager-ai.js`
  - 新增 `forestCutTokensPreview(b)`：只预览采伐额度，不推进 `b.forestCutClock`（只读查询不能改快照）。
  - `forestryPlan(b, exclude, readOnly=true)` 支持只读预览。
  - 新增 `forestryWorkSummary(b)`：与调度同一口径输出「保留 N 棵 · 可采伐 X 棵（采伐额度 a/b） · 可种植 Y 处」。
- `src/31-site-inspector.js`：护林小屋 `siteFacts` 改用 `forestryWorkSummary`；劈柴场自动目标文案改用 `woodcutterAutoStopTarget`。
- `src/61-game-api.js`：护林小屋 `blockers` 在「无额度/无成树可砍且无可种」时新增 `forestNoWork`（「暂无可作业林木：保留 6 棵成树，采伐额度 0.98/2（满 1 可采 1 棵）…」），并作为 `building_forestNoWork` 进入 `explain().issues`。

前后对比（seed=2027，t=650，11 人 8 空闲）：

| | main | 本分支 |
|---|---|---|
| `explain(#11).detail` | `可采伐 26 棵 · 可种植 0 处 …` | `保留 6 棵 · 可采伐 0 棵（采伐额度 0.98/2） · 可种植 0 处 …` |
| `blockers` | `waitingWorkers`（误导） | `forestNoWork` + `waitingWorkers` |
| `issues` | 无林业说明 | `building_forestNoWork: 护林小屋#11：暂无可作业林木…` |

### B. 自动劈柴线把面包房的木柴缓存缺口算进去，消除「取暖线 vs 取柴门」死区

问题（旧 main）：劈柴场自动停产线 = `fuelCoverTarget()`（一季取暖，25 人 5 屋约 21.6 柴）；面包房取柴门槛是 `firewoodHousingStock() - 本批 >= fuelCoverTarget()`。取暖池一到 21.6 就停产，取 1–2 柴又要求扣完仍 ≥21.6 → 永远差 1 柴，第 4 年整年面包 0 个；只有手动把劈柴场停产线改到 30 才转起来。

改动（`src/49-economy.js`、`src/71-runtime-snapshot.js`）：
- 新增 `firewoodProcessingReserve()`：对所有非住宅、已完工且启用的生产建筑，累计其 `firewood` 输入槽的**未填满容量**（`buildingInputRoom`；面包房 4 柴，已入楼的柴不重复计）。
- 新增 `woodcutterAutoStopTarget() = fuelCoverTarget() + firewoodProcessingReserve()`。
- `stockReached(b)` 的劈柴场自动线改用 `woodcutterAutoStopTarget()`；手动 `stopAt`、`productionTargets().firewood.target`（取暖线，供 `bakeryFuelReady`/取柴门槛/HUD 冬季需求用）保持不变。
- `siteFacts` 的「自动覆盖目标」与 runtime snapshot 的 `fuelTarget` 改为显示真实自动线。

实测（同一条 seed=2027 账本，**去掉**玩家在 t=1345 手动 `setStopAt 14 30` 及其后所有动作，纯默认规则打到 t=1800）：

| 指标 | main | 本分支 |
|---|---|---|
| 首次产出面包 | t=1465 | t=1360 |
| 水磨 bestWater（90s 滚动面粉） | 12 | **22.02** |
| `water16` 加分项 | ✗ | ✓ |
| 全局面包 | 6 | 78 |
| 五年结算 | won/challenge/stable，pop20✓ tools6✓ water16✗ | won/challenge/stable，**3/3 bonus ✓** |
| `dry/cold/minPop` | 0 / 0 / 22 | 0 / 0 / 22 |
| 末状态 粮/木/柴 | 163 / 206 / 15.57 | 174.8 / 194 / 15.57 |

带手动 `setStopAt 30` 的原始 46 条账本在新构建上仍通关且 3/3 bonus（人口 22、bestWater 24）。

## 2. 测试结果

- `node build.mjs`：通过
- `node tests/heating-fuel.mjs`：5/5 通过（`firewoodHousingReserve`/取暖线语义保持）
- `node tests/tool-coverage.mjs`：12/12 通过（顺带修掉只读路径改 `forestCutClock` 的问题）
- `node tests/site-work.mjs`：通过
- `node tools/test-plan.mjs quick --no-reuse`：**10/10 通过**（selector、budget、zero-start、economy-quick、labor-ledger、legal-free-contract、challenge-contract、architecture-isolation、industry-graph、demolition-contract）
- `node tools/test-plan.mjs changed --no-reuse`（按改动选组）：
  - 通过：budget、api（4 个脚本）、zero-start、snapshot、demolition-contract、site、core（--parallel-core，194.5s，含 golden 与挑战 golden 均未变红）、browser-pages、browser-management、browser-controls
  - `browser-inspector`（s50）失败：`Error: granary 1` 溢出断言——**在未改动的 main（b08e669）上复跑 s50 同样失败**，属既有基线失败，与本次改动无关（我另被杀掉的 `browser` 长组未跑完，不宣称通过）
- 过程记录：首版只读路径直接调 `forestryPlan` 会推进 `b.forestCutClock`，被 `tests/tool-coverage.mjs` C5「observe/explain 零副作用」抓到，已改为 `readOnly` 预览后通过。

没有触发 golden 重录：`tests/golden.json`、`tests/challenge_golden.json` 未改。

## 3. 没有改、但要拍板的系统级问题（方案 + 代价）

### P1/P2　劳动力过剩、岗位容量远小于住房容量（35.5% 平均闲人，峰值 73%）

- 现象：22 人最多同时 11–13 个岗位；人口只受住房与口粮约束（每 20s +1、每人 10 粮），岗位受建筑数、停产线、采伐额度约束，两者不匹配。
- 方案选项（互斥，先选方向）：
  1. **让住房上限跟随岗位**：闲置居民不消耗或加速离村——最直接但会削弱「多盖房」这条当前唯一主线。
  2. **给空闲劳力出口**：道路/搬运/清障长期有边际收益；或让每条生产建筑岗位数随规模（如护林小屋 2 岗但把采伐额度与树量解耦）。
  3. **提高岗位需求侧**：面包房/铁匠/水磨等加工链扩产能或增加岗位，让「开更多产线」=「用更多人」。
- 不建议只调数值（如把增长改慢/把粮耗提高），那只会把等待拉长，不产生新决策。

### P5　口粮展望高风险误报

- 现象（main & 本分支同样）：t=1345 报 `food_outlook_unsafe (high)「撑不到下一批可食用收成（预测最低 0）」`，实际同窗口最低 86.0。
- 根因：`foodArrivalSchedule` 只看已在田作物；秋收刚清空田时 `nextArrival=null` → 用 `fallbackWindow=360s`，且不预测下一季春播→秋收。
- 建议：给 `foodOutlook` 增加 `nextSowableHarvestEta()`（按季节推算下一茬可播收成的最早到账：春/夏=今年秋初+18s；秋/冬=明年秋初+18s），把兜底窗改为 `min(360, nextSowableHarvestEta())`。已知冲突：会改变 `admissionPlan` 的保守性测试（core.mjs 有「无地 50 粮应拒收」用例）与部分 golden 预测字段，需要单独分支评估，不在本实验改。

### P6　空转机制（狼/霜冻/商队/幸福/营养/家庭）

- 本局从未建造的 11 种建筑、从未应对的 4 类事件都不进入最优解。建议二选一：要么把工具/水磨/面包/贸易纳入五年挑战的星级或加成；要么把狼袭、霜冻的损失与规模挂钩（当前 -12 粮/年、霜冻 0 损失），否则它们只占 UI。
- 顺带：`challenge.current().annual.minFuel` 记的是全村库存，会出现 `minFuel=0` 而 `cold=0`（柴在住宅柴垛里），建议账本 `minFuel` 改用 `heatingFuelSupply()` 口径或写明字段含义。

### P7　农田与人口细节

- 田 0 木成本、可无限连片、合并后 1 个季节岗位；39 格里 1 个农民播种期只播完 23/27 格，错过的格子全年空置且无提示；秋收 27–38 格 10–20s 完成。若要保留「春播窗口」张力，建议在错过春播时给一条 `field_missed_sowing` 提示，而不是静默浪费一年。

## 4. 怎么复现

```bash
cd /home/user/frosthold/_worktrees/playtest-optimize
node build.mjs
node tests/heating-fuel.mjs
node tests/tool-coverage.mjs
node tools/test-plan.mjs quick
node tools/test-plan.mjs changed --no-reuse

# 三个复核点（t=650 面板口径 / 原始账本 / 默认规则反事实）：
node experiments/playtest-optimization-evidence.mjs
```

夹具：`experiments/fixtures/playtest-2027-01-01/actions.json`（seed=2027，46 条动作账本）；试玩报告：`docs/playtest-analysis-2027-01-01.md`。
