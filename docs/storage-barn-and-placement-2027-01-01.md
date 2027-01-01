# 仓库送达缺陷修复与选址策略实验（2027-01-01）

> 后续隔离与压力实验（固定排程、≥90%延迟扩容、不扩容）见 `storage-isolation-and-pressure-2027-01-02.md`。

## 1. 先修了一个让上一轮仓库数据作废的缺陷

检查源码时发现 `src/40-pathfinding.js` 的 `stockpileApproach()` 只为 `granary` 生成食物送达停靠点：

```js
if(b.type!=='granary'||b.progress!==1||!eligible(b))continue;
```

但 `granaries()`/`foodCap()`/`storageRoom()` 都把 `barn` 当食物仓。结果是：仓库完工后会增加全局食物容量，却永远不会被选为食物目的地，形成“容量在账上、食物送不进去”的幽灵容量；上一轮 `69e12fd` 的 2 粮仓/4 仓库数据就是在修复前跑出的，现已在该文档顶部标注作废说明。

修复前先加了最小复现测试 `tests/barn-delivery.mjs`（用真实 `stockpileApproach` + `seedBuild('barn')`，在仓库周围 7×7 网格找送达点）：

- 修复前：`barn site -0 3 chosen null`，断言失败；
- 修复后（`8bd9cce`）：同一测试选中仓库，`chosen {dx:-3,dz:-3,pathCost:6}`，通过。

改动：`src/40-pathfinding.js` 允许 `granary` 与 `barn`；`experiments/game-api.mjs` 的 `__sim` 仅向测试暴露 `stockpileApproach` 和 `storageRoom`；无生产数值或规则改动。

## 2. 仓库摆放策略怎么定义

实验脚本新增 `--placement=first|food|depot|food+depot`，默认 `first` 保持旧行为。对粮仓/仓库的候选点（`api.sites(type,32)`）评分：

- `first`：直接取第一个合法点（旧行为）；
- `food`：按到食物来源的加权欧氏距离排序——采集营地 4、田地 1、农场 2、水磨 2、面包房 2；
- `depot`：取离大厅/堆场最近的点；
- `food+depot`：`0.7*food + 0.3*depot`。

建筑/人口/仓储扩容规则沿用 `--variant=storage`，只改变仓储落点选择；落点写入建造日志 `reason`（如 `site[1,7]`）。

## 3. seed 77、12 年三种选址对照（均含仓库送达修复）

| 指标 | first（第一个合法点） | food（靠近食物源） | depot（靠近堆场） |
|---|---:|---:|---:|
| 人口 / 民居 | 32 / 9 | 32 / 9 | **11 / 2** |
| 粮仓 / 仓库（完工） | 2 / 1 | 2 / 3 | 2 / 4 |
| 最终食物 | 264.16 | 285.39 | 462.72 |
| 仓储利用率 max / avg | 87% / 37% | 78% / 32% | 80% / 40% |
| 仓储 ≥80% / ≥90% 时间 | 130s / 0s | 0s / 0s | 0s / 0s |
| 搬运占人口工时 | 34.94% | 34.37% | 29.00% |
| 载货总距离 / 普通趟数 | 14183.81 / 1403 | 15236.58 / 1547 | 9803.75 / 1091 |
| 载货距离每趟 | 10.11 | 9.85 | 8.99 |
| 原料等待 episode / 均时长 | 72 / 24.78s | 82 / 22.33s | 23 / 25.18s |
| 面包入库 / 链路趟数比 | 42 / 6.45 趟/单位 | 75 / 4.39 趟/单位 | 15 / 15.47 趟/单位 |
| 铁匠 noWorker 秒数 | 159 | 20 | —（未建铁匠） |

关键观察：

- **`food` 选址把仓库/粮仓放到偏食物来源的外围**（如 `[1,7]`、`[-1,7]`、`[-5,1]`、`[-5,6]`），没有挤占中心建房点，9 座民居全部建成；载货每趟略短，面包入库 75（first 42），链路运输强度降至 4.39 趟/单位。
- **`depot` 选址虽然每趟最短，但把仓储塞到堆场/中心周围后，只建成 2 座民居，人口卡在 11**；仓库占掉中心可建点并打乱产业人口，最终工具 0、面包只有 15。说明“离堆场越近越好”不成立，仓储不能与民居扩张争中心地块。
- 三者仓储都从未达到 90% 或满仓（`timeAt90=0`、`timeFull=0`），这轮仍然没测到仓满拒收。

## 4. 16 年复跑：first vs food（仓库修复后）

| 指标 | first | food |
|---|---:|---:|
| 人口 / 民居 | 32 / 9 | 32 / 9 |
| 粮仓 / 仓库（完工） | 2 / 4 | 2 / 4 |
| 最终食物 / 面包 | 376.66 / 56.51 | 415.39 / 78.42 |
| 仓储利用率 max / avg | 87% / 40% | 80% / 37% |
| 仓储 ≥80% / ≥90% / 满仓 | 130s / 0s / 0s | 5s / 0s / 0s |
| 搬运占人口工时 | 41.62% | 38.51% |
| 载货总距离 / 普通趟数 | 29667.24 / 2263 | 28541.96 / 2420 |
| 载货距离每趟 | 13.11 | 11.79 |
| 原料等待 episode / 均时长 | 102 / 25.57s | 128 / 28.09s |
| 面包入库 / 链路趟数比 | 87 / 5.44 趟/单位 | 155.65 / 3.61 趟/单位 |
| 铁匠 noWorker 秒数 | 186 | 21 |
| 铁矿全局缺口秒数 | 734 | 1877 |

补充：

- 仓库修复后，16 年 first 的 4 座仓库分别在 t4200、t4255、t4580、t4940 建成；food 在 t3850、t3895、t4215、t4280 建成，仓库实际参与食物送达。
- 16 年复现了 12 年的方向：`food` 的每趟载货距离下降约 10%，面包入库 87→155.65，搬运占人口工时下降约 3 个百分点。
- **代价与混杂**：`food` 场景铁匠缺矿缺口从 734s 升到 1877s（更多劳动力被吸到粮食/烘焙链，铁匠开岗更频繁但等矿）；这既可能是选址改变任务流向，也有单种子随机差异，不能把全部差异归因给选址。
- 仍是单种子、且变体同时改人口/田地/采集；没有做固定人口的无仓/有仓纯因果对照。

## 5. 当前判断

1. **修复的缺陷是实质性的**：`barn` 之前只是账面容量，不是可用食物仓；所有涉及仓库送达的实验必须在 `8bd9cce` 之后重跑。
2. **仓库选址有明确策略含义**：优先靠近食物生产来源、避开中心民居/通道用地；不能简单取第一个合法点，也不能迷信“离堆场最近”。
3. **仍需隔离变量**：下一步做同人口/同田地、同仓储数量的 `first` vs `food` 对照，并把粮仓/仓库放在固定坐标测纯距离效应；仓满拒收仍需延迟扩容压力策略（利用率≥90% 或拒收后才建）。
4. 本轮没有修改生产资源/规则，只修了送达候选点缺陷并增加实验选址选项。

## 6. 复现

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node tests/barn-delivery.mjs
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --placement=first --out=/tmp/sp12-first.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --placement=food --out=/tmp/sp12-food.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --placement=depot --out=/tmp/sp12-depot.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=16 --modes=l0 --variant=storage --placement=first --out=/tmp/sp16-first.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=16 --modes=l0 --variant=storage --placement=food --out=/tmp/sp16-food.json
```
