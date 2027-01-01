# 仓储出库来源选择与道路成本核对（2027-01-02）

## 1. 源码核对结果

### 1.1 入库/出库来源不对称：确认，且原粮也受影响

- 入库 `stockpileApproach()`：把中央堆场环带和所有完工粮仓/仓库放进同一次多目标 Dijkstra，按路径成本选最近且有空间的目的地。
- 面粉补料 `offerBuildingInputLot()`（`src/12c-building-buffers.js`）：确认是 `for (const candidate of [null, ...granaries()])`，中央堆场优先；不是所有有货仓的最近路径成本比较。只有 `storedFlour(candidate) >= amount` 且可达到时才 `break`。
- 原粮补料 `offerMillSupply()`（`src/49-economy.js`）：同样是 `for (const store of [null, ...granaries()])`，中央堆场优先，再按 `granaries()` 数组顺序；所以用户尚未核查的原粮出库链路也存在同样不对称。
- 手磨 `grindGrain()` 也从 `[null, ...granaries()]` 顺序扣粮；手磨不产生村民取货路程，但会影响库存分布/统计。

### 1.2 道路寻路权重与移动速度不一致：确认

- `src/40-pathfinding.js`：`travelCost(t)` 对道路返回 `0.82`（普通地 `1`，耕地/农田 `walkCost=1.6`）。
- `src/45-villager-ai.js`：在道路格上移动速度乘以 `ROAD_SPEED_MULT=1.35`。
- 因此按理论移动时间，道路单位成本约 `1/1.35 = 0.7407`，当前寻路只给 `0.82`，低估道路节省（约 18% vs 实际时间约 25.9%）。
- 需要注意：硬编码 `.82` 的 A* 启发式只出现在 `findPath()`（点对点寻路）；`reachableApproach()` 是多目标 Dijkstra，没有启发式。如果只把 `travelCost` 改成 `1/ROAD_SPEED_MULT` 而忘记把 `findPath()` 的启发式系数同步降到 `<=1/1.35`，A* 会因启发式高估而不再保证最优路径。

## 2. 实验开关（仅实验脚本，不改生产规则）

`experiments/d-logistics-batch-experiment.mjs` 新增：

- `--supply-source=first|nearest`：默认 `first` 保持旧行为；`nearest` 通过内存 `sourcePatch` 替换面粉和原粮补料来源选择，按“工人→来源 + 来源→加工建筑”的实际 `pathCost` 之和选最小可达来源。
- `--road-cost=legacy|speed`：默认 `legacy`（道路 0.82）；`speed` 在内存里把 `travelCost` 改为 `1/ROAD_SPEED_MULT`，并同步把 `findPath()` 启发式系数改为 `1/ROAD_SPEED_MULT`。该补丁在无道路场景下不改变路径成本，只是准备好道路对照开关。
- 默认参数下行为不变；已做 1 年 smoke test（`supply-source=nearest`、`road-cost=speed` 组合）通过。

## 3. A/C 对照（seed77，L0，12 年，storage 固定排程 + food 选址，无道路）

| 指标 | A：first（现有中央优先） | C：nearest（按路径成本选来源） |
|---|---:|---:|
| 人口 / 民居 / 田地 / 采集 | 32 / 9 / 32 / 3 | 32 / 9 / 32 / 3 |
| 完工粮仓 / 仓库 | 2 / 3 | 2 / 3 |
| 最终食物 / 工具 | 280.39 / 20 | 279.89 / 20 |
| 仓储利用率 max / avg | 78% / 32% | 78% / 32% |
| 搬运占人口工时 | 34.44% | 34.77% |
| 载货总距离 / 普通趟数 / 每趟 | 15188.45 / 1552 / 9.79 | 15252.74 / 1559 / 9.78 |
| 原料等待 episode / 均时长 | 85 / 22.28s | 85 / 22.06s |
| 面包入库 / 链路趟数比 | 73 / 4.493 | 76.08 / 4.416 |
| 面包链路分段趟数（磨粮/面粉入库/面粉到面包房/面包入库） | 27/21/25/25 | 28/22/27/27 |
| 铁匠 noWorker 秒数 | 20 | 20 |
| 缺粮短耗 / outputFull | 101.05s / {} | 101.05s / {} |

观察：

- 来源不对称确实存在，但在当前“无道路 + 12 年 + 2 粮仓/3 仓库”场景下，改成按实际路径成本选来源的影响很小：面包入库 73→76.08，等待均值略降，但搬运占比和载货总距离略升；大多数面粉/原粮取货仍发生在堆场附近，或新增路径查询没有改变被选中的实际来源。
- 不能据此否定来源修正；还需要在粮仓/仓库明显偏离中心、道路连接外围仓、原料更多分布在卫星仓的场景下比较。另外 `nearest` 目前为了比较每条候选路径额外调用 `buildingApproach`/`stockpileApproach`，实验脚本没有测量其寻路 CPU 成本，进生产前必须评估。
- B/D（道路成本修正）在无道路场景下与 A/C 等价，因为路径中没有道路格；脚本已准备开关，但尚未构建道路布局策略，所以四组×三布局实验还没完整复跑。
- 初始地图小型合成探针（单座仓库 `[4,2]`，中央十字道路）：legacy 下径向道路把仓库选中率 63%→59%，平均路径成本 3.675→3.433；speed 修正下选中率仍为 59%，平均成本进一步降到 3.327。说明道路修正主要降低时间成本，是否改变目的地还取决于仓库/堆场的相对位置与拓扑。

## 4. 结论与下一步

1. 用户的判断成立：当前是“入库多目标最近，出库中央优先”的结构性不对称；已确认面粉、原粮两条出库链路都这样。
2. 道路权重不一致成立，且不能只改 `travelCost`；必须同时检查 `findPath()` 的 A* 启发式系数。实际转向/避让成本仍需实测标定，暂不改生产参数。
3. 下一轮优先补道路布局策略（无道路/中央放射/区域产业道路），再跑 A/B/C/D 四组；否则道路成本开关在无道路场景没有判别力。
4. 本轮未修改任何 `src/` 生产代码或仓库容量；仅增加实验开关并跑 A/C 对照。

## 复现

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --schedule=fixed --placement=food --supply-source=first --out=/tmp/sp-supply-first.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --schedule=fixed --placement=food --supply-source=nearest --out=/tmp/sp-supply-nearest.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=1 --modes=l0 --variant=storage --supply-source=nearest --road-cost=speed --out=/tmp/smoke-both.json
```
