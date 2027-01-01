# 仓储容量敏感性与地面批次核查（2027-01-02）

## 一、源码核对：口径与用户测算一致

- `src/35-hud.js`：`depotFoodCapacity = 270`；`foodCap() = depotFoodCapacity + 完工粮仓/仓库容量`；粮仓 120、仓库 30、粮仓升级容量见 `granaryCapacityFor`。
- `src/49-economy.js`：`rationRateOther=1.6/90`、`rationRateWinter=3.2/90`、`FARM_SEASON_SECONDS=90`；年消耗 = `90*(3*1.6+3.2)=8` 粮/人/年。32 人年需求 256，270 仓容覆盖 1.055 年，即 4.22 季度，与用户表格一致。
- `src/21-storage-market.js` 与 `src/35-hud.js`：`barn` 无岗位，完工容量 30，`granaries()` 返回 `granary` + `barn` 并共用 `foodCap`/`storedFood`/`storedFlour`/`storageRoom`/`stockpileApproach`（修复后）与存档；**仓库不是工业仓，只收食物/面粉**。
- `src/12c-building-buffers.js`：生产建筑只有本地输入缓存（水磨原粮 12、面包房面粉 8+木柴 4、铁匠矿石 8+木材 2、裁缝皮革 4、劈柴场木材 6）；不是区域工业仓。
- `src/42-harvest.js` 与 `src/60-persistence-loop.js`：`groundLots` 没有腐败/衰减字段和逻辑，会随存档持久化；入库要求 `storageRoom >= min(lot.amount,2)-1e-6`（狩猎整批），不够时整批留在原地或只交付部分余量留在原地。`buildingOutputFull` 只限制生产建筑未认领成品批数 `outputWait`（多为 2 批），田地收获等仍可在地面堆积。**因此地面批次是事实上的无衰减溢出缓冲，不计入 `foodCap`/`storageRoom`。**

## 二、容量敏感性实验

实验脚本新增 `--depot-cap=<N>`（仅实验用 `sourcePatch` 替换内存中的 `const depotFoodCapacity=270;`；不改生产源码）。seed77，L0，12 年，`variant=storage`。

### A. 不新增仓储（`pressure=never`，只观察中央堆场容量）

| 中央容量 | 人口 | 最终入库食物 | 工具 | 仓储 max/avg | ≥90% 时长 | 满仓 | 地面原粮 | 地面批次 | 地面+入库可食原粮约 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 270 | 32 | 227.64 | 10 | 96% / 48% | 970s | 0 | 69.33 | 28 | 297.0 |
| 180 | 32 | 136.59 | 21 | 93% / 53% | 855s | 0 | 181.50 | 41 | 318.1 |
| 120 | 32 | 96.56 | 20 | 92% / 54% | 40s | 0 | 213.02 | 39 | 309.6 |
| 90 | 32 | 63.43 | 20 | 87% / 56% | 0s | 0 | 274.21 | 48 | 337.6 |

- 所有档位 `outputFullSecondsByType={}`，仓储从未报满仓、从未因仓满拒收；人口都维持 32。
- 容量从 270 降到 90，**入库食物从 227.64 降到 63.43，但地面原粮从 69.33 升到 274.21**，两者合计大致守恒（297→338）。容量压力主要表现为“库存从正式仓转移到地里”，而不是饥荒或生产停摆。
- 仓储利用率没有线性升高（90 档反而最高只有 87%）：因为大批原粮需要至少 2 格空间才可预留/入库，剩余不足时整批滞留地面，仓储在统计上不会到 100%；`timeAt90` 因此在低容量下反而下降。

### B. 正常自动补仓（`pressure=active`，`placement=food`）

| 中央容量 | 人口 | 民居/田地/采集 | 完工 粮仓/仓库 | 终局容量 | 最终食物 | 工具 | 仓储 max / ≥90% | 地面原粮 |
|---:|---:|---|---:|---:|---:|---:|---:|---:|
| 270 | 32 | 9 / 32 / 3 | 2 / 3 | 600 | 285.39 | 20 | 78% / 0s | 0 |
| 180 | 32 | 9 / 32 / 3 | 2 / 3 | 510 | 288.83 | 20 | 96% / 635s | 0 |
| 120 | 16 | 4 / 24 / 2 | 2 / 4 | 480 | 426.86 | 2 | 97% / 740s | 56.32 |
| 90 | 20 | 5 / 24 / 2 | 2 / 4 | 450 | 413.70 | 4 | 97% / 1150s | 153.94 |

- 低中央容量（120/90）虽然之后也补了 2 粮仓+4 仓库、终局容量 450~480，但**人口只发展到 16/20，田地和采集也更少**；说明容量影响的是早期扩张路径，不是总仓容不够。
- 120/90 档仍没有满仓拒收，最终食物反而很高（说明后期生产/人口少导致过剩）；因此不能把“低容量”直接等同于“长期饥荒”，但会改变发展节奏。

## 三、结论与风险

1. 270 容量对 32 人口约为 1 年口粮，在“有地面批次兜底”的当前系统下不是硬瓶颈；把它砍到 120/90 会显著增加地面原粮积压，并通过早期发展反馈压低人口，暂不建议直接改生产常量。
2. 地面批次必须纳入后续观测：当前只统计了终局 `groundLots` 总量，没有统计**批次年龄、等待认领时长、无法入库原因**；`global_available_not_claimed` 也不能区分“没人搬”和“仓库没空间整批接收”。下一步应在观测器中增加 `groundLots` 年龄分布与拒收/预留失败计数。
3. 容量实验仍为 seed77 单种子；`active` 档改变了补仓时机，不能把差异全部归因于中央容量。地面物资不腐败是否是设计意图，需要设计确认。
4. 实验脚本改动：`--depot-cap`（默认 270，保持旧行为）；无生产规则修改。
5. 本页数值测于 `80e35c3` 之后的实验分支快照（在 `4ed932e` 工具磨损合并前）；最新 main 复跑可能出现数值差异，以新输出为准。

## 复现

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
for cap in 270 180 120 90; do
 node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --pressure=never --depot-cap=$cap --out=/tmp/cap-$cap.json
 node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --placement=food --depot-cap=$cap --out=/tmp/capact-$cap.json
done
```
