# 同 tick 优先认领实验、升级施工负控与初建营地身份（2027-01-02）

> **2027-01-02 补充更正（逐 tick 追踪后）**
> - 本文把 `allDeliveredFood` 称为“全村食物入库”不够准确：它不含木头/木柴，但包含预热期遗留、在测量窗内入库的 18–24 批目标采集批次，以及未隔离的面包房面包（42–54）和磨坊/大厅面粉（16–24）；面粉还是中间品。逐 tick 分解见 `docs/gather-cart-priority-tick-trace-2027-01-02.md`。
> - 该 clean 存档只保留目标营地等少量食物来源，25 人在测量期间食物耗尽并降到 9–10 人（所有推车臂），所以“三年累计”不是固定 25 人劳力对照；近仓目标降产机制是营地每批释放后从空闲池补位、旧调度普通搬运把送完近仓的村民留在营地旁而新调度小贩不会回到营地候选池，导致平均补位步行从约 17 秒升到约 22 秒；远仓 ±5% 方向翻转是补位步行波动压过升级 1.2 秒作业节省。
> - 原始数值与“不修改主线调度规则”的结论保留不变。

## 结论摘要

1. **同 tick 优先认领机制按设计生效，但不批准改主线调度规则。** 实验只通过 `--dispatch=same-tick` 的只读 `sourcePatch` 生效，没有修改 `src/`。推车承运占比从 2.7%–9.6% 提升到 93.7%–100%，普通村民承运人秒下降 91.5%–100%；但目标营地入库 **−19.6% / −16.0% / +6.8% / −5.1%**，全村食物入库 **−7.5% / −8.8% / +2.3% / −4.2%**（顺序：近仓普通营地、近仓升级营地、远仓普通营地、远仓升级营地）。四组推车臂里只有远仓普通营地同时满足目标与全村略增，其余三组总产下降；不满足“总入库提升或总入库相近且释放的普通劳动力带来额外产出”的上线门槛。
2. **升级 −20% 仍只缩短单批作业，没有恢复成 +25% 吞吐。** 新调度下作业秒/批约从 6.2 降到 4.9（约 −20%），但推车臂的升级收益为近仓 +6.8%、远仓 −5.1%（旧调度为 +2.2%、+6.8%），依然很小且方向不稳定。
3. **升级施工阻塞是真实的严重延迟，但不是绝对永不推进。** 空营地/释放全部工人的升级约 46 秒完成；保留 2 名生产工人时前 300 秒进度一直为 0，直到下单后第 571 秒才完成（约 12.4 倍）；卡住 120 秒后释放全部工人，45 秒内恢复并完成，因果关系明确。该问题应独立处理，不混入推车调度实验。
4. **免费初建 `frontierCamp` 是显式持久化的特殊身份，不是普通采集小屋的偶然标签。** 它共享 `gather` 类型、配方与 `gatherUpgrade` 定义；升级被 `buildingUpgrade` 的一行 `b.frontierCamp` 显式排除，且存档层会校验该身份。是否允许免费营地升级属于产品设计决定；本轮不改。
5. **audit 失败证据已保留并与基线对比。** 在分支父提交 `a03edfd`（分支改动前）对 `tests/audit.py frosthold-threejs.html s34 s36` 的基线为 `5/12 passed, 7 failed`；加上本分支的脚本/文档后同样为 `5/12 passed, 7 failed`，失败项相同，确认是上游基线已有失败，不是本分支引入。

## 一、同 tick 优先认领 8 臂 × 2 调度对照

### 实验设计

- 存档与上一轮一致：`experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json`（22×22，25 人，seed2027，t3240，石7）；目标 34 号采集营地 `(6,10)`，近仓 `(4,10)`，市集 `(7,-5)`；停用其他采集营地/耕地/伐木；预热 240 秒，测量 1080 秒（3 年）。
- 旧调度 `--dispatch=old`：主线现行规则（`stepVillagersImpl` 开头市集小贩优先认领一次，采集批次掉落同 tick 由普通空闲村民先认领）。
- 新调度 `--dispatch=same-tick`：仅在实验 `sourcePatch` 中，`dropGoods` 掉落 `b.type==='gather' && kind==='food'` 批次的同一 tick、`releaseVillager(v)` 之前，让在岗、未携货、激活的市集小贩优先 `offerPickup`。
  - 必须临时把该小贩的 `pickupRetry` 清零并在失败时恢复：它在同一 tick 开头扫描旧地面批次失败时会写入 `pickupRetry=gameTime+1`，否则掉落同 tick 的调用会被自己的重试时间戳挡住（调试中 `tried=38/won=0`；清零后 `tried=19/won=19`）。
- 观测口径：目标营地新批次入库 `deliveredFood/deliveredLots`；全村食物入库 `allDeliveredFood/allDeliveredLots`（`finishLot` 所有食物类批次）；普通村民承运人秒 `ordinaryCarrierSeconds = pickupFoot + deliverFoot`；推车承运占比、`cartAny`、单趟耗时、工作/走动人秒。

### 推车臂结果（旧调度 → 新调度，1080 秒）

| 臂 | 目标营地入库 | 全村食物入库 | 普通承运人秒 | 推车承运占比 | 推车携带移动秒 `cartAny` |
| --- | ---: | ---: | ---: | ---: | ---: |
| 近仓·推车·普通 | 92 → **74**（−19.6%） | 174 → **161**（−7.5%） | 980.7 → **0**（−100%） | 6.5% → **100%** | 40.9 → 154.1 |
| 近仓·推车·升级 | 94 → **79**（−16.0%） | 171 → **156**（−8.8%） | 999.9 → **2.65**（−99.7%） | 9.6% → **98.7%** | 38.8 → 169.8 |
| 远仓·推车·普通 | 74 → **79**（+6.8%） | 175 → **179**（+2.3%） | 1898.6 → **161.9**（−91.5%） | 2.7% → **93.7%** | 54.0 → 1107.8 |
| 远仓·推车·升级 | 79 → **75**（−5.1%） | 165 → **158**（−4.2%） | 1991.95 → **38.4**（−98.1%） | 7.6% → **97.3%** | 115.0 → 1112.3 |

- 普通搬运四臂（无市集小贩）在新旧调度下逐指标完全一致，作为负控证明 `sourcePatch` 只影响了市集小贩路径。
- 单趟耗时也证明推车仍按 2.5× 工作：远仓新调度推车 74 趟，拾取均值 7.08 秒、交付均值 8.04 秒；旧调度推车样本仅 2 趟（9.58/8.12 秒），普通搬运交付均值 17.83 秒。近仓新调度推车 74 趟，拾取 1.22 秒、交付 0.86 秒。
- 新调度下，近仓两臂的推车大多在空闲：`cartAny` 仅 154–170 人秒 / 2160 人秒在岗（约 7%–8%），但目标营地入库反而下降；目标营地 2 个生产岗位的 `work+walk` 总量仍是 2×1080≈2160 人秒，而步行占比从旧调度约 74% 升到约 79%，有效作业人秒下降（近仓普通 566.8→459.5 秒），营地供给批次变少。**省下的普通搬运人秒没有自动变成营地或全村产量。**
- 远仓推车接近半饱和：`cartAny` 1108–1112 人秒 / 2160（约 51%）；普通营地目标 +6.8%、全村 +2.3%，但升级营地反而 −5.1%/−4.2%。

### 升级收益与全年波动（推车臂）

| 调度 | 近仓推车：普通→升级 | 远仓推车：普通→升级 |
| --- | ---: | ---: |
| 旧调度 | 92 → 94（**+2.2%**） | 74 → 79（**+6.8%**） |
| 同 tick 优先 | 74 → 79（**+6.8%**） | 79 → 75（**−5.1%**） |

分年 bucket 也显示近仓新调度 [26,23,25] 与 [25,23,31] 稳定低于旧调度 [25,34,33] 与 [26,30,38]；远仓差异较小且有正有负。结论不是“优先认领一定降产”，而是：**它成功把任务转给专业推车并释放普通劳动力，但总产出收益取决于仓距/升级/调度连锁，当前证据不支持替换主线规则。**

## 二、升级施工负控（独立脚本，不改生产代码）

脚本：`experiments/gather-upgrade-staffing-negative-control.mjs`；每个条件独立冷启动同一 25 人合法存档，目标 34 号普通采集营地（2 岗，石7 够扣2）。

| 条件 | 下单时状态 | 结果 |
| --- | --- | --- |
| A `empty_immediate` 空营地立即升级 | t3240，crew 0，workers 0 | 成功；t3286 完成（**46 秒**），石7→5 |
| B `staffed_2` 已派满 2 名工人后升级 | t3241，crew 2，workers 2，状态“前往岗位” | 成功下单；t+1…t+300 进度始终 **0**，t+300 时 crew2/workers2；最终 **t3812 完成（下单后 571 秒，12.4×）** |
| C `paused_before_order` 暂停后尝试升级 | t3241，setActive false，crew 2 | upgrade 被拒绝：`blocked / 只能升级已启用、已完工且未在改造的对应建筑`；石未扣；10 秒后 crew0/workers0 |
| D `release_partial_1` 释放部分（留1岗）后升级 | t3242，setStaff limit=1，crew 1，workers 1 | 下单成功；前 30 秒进度 0，t+60 进度 0.6037，**t3314 完成（下单后 72 秒）** |
| E `release_all_0` 释放全部后升级 | t3242，setStaff limit=0，crew 0，workers 0 | 成功；**t3288 完成（下单后 46 秒）**，与空营地一致 |
| F `recover_after_120` 卡住120秒后释放全部 | t3241 下单，t3361 进度仍 0；setStaff limit=0 | **t3406 完成（释放后 45 秒）**，恢复速度与空营地一致 |

- 机制与源码一致：`offerConstruction`（`src/45-villager-ai.js:881`）跳过 `site.workers.length` 非空的站点；升级时 `src/61-game-api.js:696-700` 新建 `b.site` 但沿用原有 `b.workers`（生产班组数组）；生产岗位满员时新工人不断顶替，施工工人只能在偶发空窗抢到站点，因此不是“永远卡死”，而是**可延迟一个数量级**，具体取决于季节/配额/工人释放空窗。
- 建议独立修复与测试（本轮不改）：让升级施工与生产班组不共用“已占用”判据，或在创建升级工地时给施工分配独立 worker 槽/优先空窗；补空营地、满员、部分释放、全部释放、卡住后恢复的回归测试。不得把该问题与推车调度规则混在同一提交。

## 三、免费初建 `frontierCamp` 身份定性

- 创建：`src/10-defs-buildings.js:79,87,494,503-504`。当 `strictFrontierEnabled() && resources.frontierCampUsed === false` 时，首座 `gather` 的 cost getter 返回 `{wood:0}`，建成时加 `frontierCamp: true` 并把 `frontierCampUsed=true`；其余普通采集小屋花费 3 木。它仍是 `type:'gather'`，共享 `gather` 配方、2 个岗位、`gatherUpgrade` 定义（`sortingShelf`、−20% 作业周期）。
- 持久化与校验：`src/60-persistence-loop.js:108-111` 要求 `frontierCampUsed` 为布尔、最多一个 `frontierCamp` 建筑、其 `type==='gather'` 且材料需求/已交付/在途均为 0、存在该建筑时必须有 `frontierCampUsed`；历史世界不能携带该身份。说明这是**刻意设计的、一旦使用即消耗的建棚资格身份**，不是临时标记。
- 升级唯一边界：`src/10-defs-buildings.js:160` 的 `buildingUpgrade(b)` 第一行 `if(!b||b.removed||b.frontierCamp||!(b.progress>=1))return null;` 排除 `frontierCamp`；没有发现发放、配方、岗位或 `gatherUpgrade` 上的其他排除。
- 当前行为验证（`frontier-camp-identity.json`）：干净存档中 2 号营地 `frontierCamp:true`、label“初建采集营地”、maxJobs2、cycleMultiplier1；34 号普通营地 `frontierCamp:false`。`legalActions` 只列出 34 号可 `upgradeGather`（允许、石2、效果“每批作业时间缩短 20%”），不列 2 号；直接对 2 号执行 `upgradeGather` 返回 `blocked / 只能升级已启用、已完工且未在改造的对应建筑`。
- 定性结论：它是持久化特殊身份 + 显式升级门槛，生产/升级机制本身与普通营地一致。是否放开属于产品规则选择；若放开，逻辑改动很小（去掉 `b.frontierCamp` 排除并补身份持久化与 UI/legalActions/存档回归测试），但不应在本轮实验分支顺手改。

## 四、audit S34 / S36 基线与分支对比

- 基线日志：`audit-baseline-s34-s36.log`（分支父提交 `a03edfd`，未加本分支脚本/文档时）——`SUMMARY: 5/12 passed; 7 failed (39.3s)`；s34 在等待 `#taskHud [data-build-advice="house"]` 时 5 秒点击超时崩溃并跳过 7 项；s36 有 6 项失败（石料/建造/磨坊链/面板/存档预期）。
- 分支日志：`audit-branch-s34-s36.log`（加入本分支 `experiments/` 与文档后，`frosthold-threejs.html` 未重建仍为同一构建）——`SUMMARY: 5/12 passed; 7 failed (37.1s)`；失败项与数量一致。
- 结论：s34/s36 失败在分支改动前已存在于上游 `a03edfd` 基线，不是本分支引入的回归。完整 `tests/audit.py` 的退出码与失败状态后续仍需与基线逐项对拍，不把失败直接归入“无关”。

## 五、决策与后续

- **不修改主线调度规则**：保留现有 2.5× 推车速度、−20% 采集升级、采集产量与批次大小；不合并 `--dispatch=same-tick` 的实验补丁到 `src/`。
- 同 tick 优先认领只保留为独立实验分支证据：它验证了“速度倍率 + 任务分配”的断层，也验证了强制优先并不等于总产出提升。若要继续，下一步应针对“为什么近仓营地有效作业人秒下降、步行占比上升”做更小粒度的派工/营地岗位保留实验，而不是直接上调速度或小贩数量。
- 升级施工负控问题建议单独立项修复；免费初建营地升级资格建议由产品确认后，再走一行规则改动 + 回归测试。

## 产物与复现

- 脚本：`experiments/gather-cart-three-factor.mjs`（新增 `--dispatch=old|same-tick` 与全村/普通承运人秒指标，默认 old 不变）、`experiments/gather-upgrade-staffing-negative-control.mjs`
- 原始结果：`experiments/fixtures/gather-cart-same-tick-priority-2027-01-02/results.json`（old_dispatch + same_tick_priority 八臂）、`staffing-negative-control.json`、`frontier-camp-identity.json`、`audit-baseline-s34-s36.log`、`audit-branch-s34-s36.log`
- 复现命令：

```bash
# 旧调度（主线现行）
node experiments/gather-cart-three-factor.mjs --preset=clean --dispatch=old --only=near-cart-normal --warmup=240 --window=1080 --json=old.json
# 同 tick 优先认领（仅 sourcePatch）
node experiments/gather-cart-three-factor.mjs --preset=clean --dispatch=same-tick --only=near-cart-normal --warmup=240 --window=1080 --json=new.json
# 升级施工负控
node experiments/gather-upgrade-staffing-negative-control.mjs --json=staffing.json
# audit 基线/分支对比
python3 tests/audit.py frosthold-threejs.html s34 s36
```
