# P0：中央堆场共享兜底与远仓竞争修复（2027-01-02）

## 问题

正式工业堆场 V1 的区域消费实验中，矿石从村中心矿点出发，却被送进远处 (-13,-10) 的外围仓库，再被铁匠铺取走。早期疑点集中在“中央环位被占”或“仓库容量不足”，实际排查后是目的地候选集合与中央共享兜底站位没有在同一轮比较。

## 根因

`stockpileApproach` 的候选由两部分组成：中央专属环位里 `freeStation` 的空位 + 仓库边界空位。

- `freeStation` 只判断站位附近有没有村民（工位占用），不判断该格是否 walkable；中央环位可能被建筑/水体覆盖，于是 `centralFree` 可以大于 0，但这些环位全都在最短路中不可达。
- 原来 `reachableApproach(candidates)` 只拿到可达的仓库候选，便返回远仓；中央共享 `geom.depot` 兜底只在 `free===null` 之后才尝试，因此不会与远仓比成本。
- 修复前 900 秒 A1 数据：仓库入库 wood 61 / ore 14，出库 wood 1 / ore 14；诊断确认当 ring 候选不可达时 `centralProbeCost=null`，仓库候选 cost 36–41 被选中，而实际中央共享站位 cost 约 22.6。

## 修复

`src/40-pathfinding.js`：

1. 先构造中央环位候选 `centralCandidates` 与仓库候选 `whCandidates`。
2. 当 `allowCentral && whCandidates.length` 时，把 `geom.depot` 共享兜底站位加入同一轮候选，并放在仓库候选之前；这样 Dijkstra 会在中央共享站位与远仓之间按真实路径成本选择。
3. 无仓库候选时保持原候选集合不变，保证无仓库世界行为与完整存档摘要对拍不变（`tests/warehouse-prototype.mjs` test 6 四个时间点 SHA-256 全部 match）。
4. 已绑定的 batch（`lot.store` 固定）仍优先回到绑定仓库，不改变已有在途批次语义。

## 验证结果

- `tests/industrial-warehouse.mjs`：9/9 通过。新增：
  - test 8：村民占满中央环位时选中央共享兜底，附近有仓库仍可选近仓；
  - test 9：真实 `f3-mid719-32.json` 中环位被建筑覆盖、`freeStation` 仍为 true、但环位全部不可达时，远仓可达也不能抢走矿石，必须选中央共享兜底。
- `tests/core.mjs`：524/524 通过（425 fresh sims，97811 ms）。
- 修复后正式 V1 900 秒（`survey/f4-regional-prod-fixed-A0-A3.json`）：
  - A0 外围：55 木 / 1579.2 人秒 / 28.71 人秒每木（与修复前一致）；
  - A1 +仓库：61 木 / 976.2 人秒 / 16.00 人秒每木；仓入库 wood 55、ore 0；出库 wood 3、ore 0；期末仓内 52 木；
  - A2 +仓库+本地劈柴：55 木 / 1005.85 人秒 / 18.29；仓入库 wood 61、ore 0；期末 56 木；
  - A3 +仓库+2住宅：53 木 / 972.3 人秒 / 18.35；人口 32→38；仓入库 wood 66、ore 0；期末 60 木。
- 矿石接收开关 P1 对照：A1 关闭外围仓 ore 接收（`--oreOff=1`）与不关闭的交付/运输/库存/物流角色/样本完全相同，因为修复后 ore 入库本来就是 0（仅 accept 标志与 oreLog 内部站位成本略有差异）。

## 复现

```bash
cd /home/user/frosthold/_worktrees/f4-convergence
node build.mjs
node tests/industrial-warehouse.mjs
node tests/warehouse-prototype.mjs
node tests/core.mjs
node experiments/wilderness-f4-regional-consumption.mjs --impl=prod --arms=A0,A1,A2,A3 --seconds=900 --out=survey/f4-regional-prod-fixed-A0-A3.json
node experiments/wilderness-f4-regional-consumption.mjs --impl=prod --arms=A1 --seconds=900 --oreOff=1 --out=survey/f4-regional-prod-fixed-oreOff.json
```

## 未解决风险 / 下一轮

- 900 秒单存档单次结果，不是多 seed 配对；仓库周转率仍低（期末仓内 52–60 木，出库 3–6 木）。后续需要持续本地消费场景（更长周期/多个持续加工点）。
- 64×64 正式入口仍 `WORLD_MAX_SIZE=36`，性能与经营验证未做；本轮未扩大。
- 未新增订单系统、自动调拨或区域管理机制；矿石接收开关在修复后成为非必要保险，但保留作玩家工具。
