# 500 人级城镇：合成承压、查询热点与缓存原型

日期：2027-01-02
实测基线：`4774e5e`（合并 A/B 因果研究后的主线），Node v22.24.0，Linux 4 CPU。
本报告是探索性实验记录，不是已经合入生产规则的优化结论，也不是经济可持续性证明。

> 并行进展提示：编写本报告期间 `origin/main` 已由其他研究线推进到 `f7cacb2`，其中 `33449e1` 已独立落地 `productionTargets` 的按需投影（只计算调用者需要的 firewood/bakery/tools/ore，单次只读枚举内共享），`a4dc738` 已落地林业候选窗口裁剪与去掉循环内多余 observe，`abee53e`/`f7cacb2` 补充了固定人口地图规模探针与 64×64 浏览器探针阻塞记录。因此：
> - 下面所有数值都只代表基线 `4774e5e`；在新主线上引用“剩余 25% 优化空间”前必须重新跑基线。
> - `prodTargetsCache` 只是验证“同一纯查询内复用结果”的实验原型，不应合入生产 `src/`；生产方向已被 `33449e1` 的窄投影实现覆盖且更保守。
> - 本分支只提交实验脚本、fixtures 和文档，不修改 `src/` 或生产规则。
> - 变基到 `f7cacb2` 后已实际复测 200/500 人基线（第 5.3 节）：500 人 total 已从 76.5s 降到 42.5s（−44.4%），旧 `prodTargetsCache` 在 200 人上不再有收益（略慢 2.3%，属噪声）；它已被窄投影取代，不应再作为优化候选。

## 1. 实验边界：合成承压快照

`experiments/perf/scale-pressure.mjs` 通过内存 `sourcePatch` 把 `src/00-scenario.js` 的 `WORLD_MAX_SIZE=36` 临时放宽到 64（不改生产上限），用 `sim.seedBuild` 放合成城镇、用 `sim.spawnVillager` 补到目标人口、注入高库存，并提高岗位建筑 `staffLimit` 让合成人口全员可就业，然后直接 `sim.stepWorld(0.05)` 推 30 秒（600 tick）。

城镇配置（3 格间隔网格）：`house=ceil(N/3)`、`gather=max(2,ceil(N/15))`、`lumber=ceil(N/20)`、`woodcutter=ceil(N/30)`、`mine=ceil(N/40)`、`blacksmith=ceil(N/45)`、`mill=1`、`bakery=1`、`granary=max(2,ceil(N/100))`、`barn=max(1,ceil(N/150))`；50 人每岗 7，其余每岗 8。

**它只用于 CPU/查询规模曲线，不能用来证明 50/100/200/500 人的经济平衡或合法可达到性。** 合法人口扩张现状见第 6 节。

## 2. 64×64 地图探针

脚本：`experiments/perf/map64-probe.mjs`；数据：`experiments/fixtures/scale-query-2027-01-02/map64.json`。比较同一版本真实启动、`canPlace('house')` 合法 2×2 站点（step 2）与 200 对远距可行走点 `findPath`。

| 地图 | boot ms | tiles | walkable | trees | 合法 2×2 站点 | 200 次寻路 total ms | 平均 ms/次 | 平均步数 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 22×22 | 109.6 | 484 | 402 | 104 | 70 | 40.0 | 0.200 | 24.4 |
| 36×36 | 138.4 | 1296 | 1167 | 404 | 246 | 108.6 | 0.543 | 41.0 |
| 64×64 | 400.5 | 4096 | 3800 | 1555 | 890 | 262.9 | 1.314 | 72.4 |

64 对 22：tiles 8.46×、walkable 9.45×、合法站点 12.7×、平均步数 2.97×、平均耗时 6.57×。地图生成与寻路在 64×64 仍可运行，但生成 boot 成本约 400 ms。

源码确认：`grid` 是一维数组，没有建筑/批次空间索引；`productionTargets`/`oreSupplyState`/`buildingInputTotal`/`buildingInputIncoming`/`buildingInputIncomingTotal`/`offerBuildingInputSupply` 都线性遍历 `buildings` 或 `groundLots`。

## 3. 50/100/200/500 人 30 秒承压基线

脚本：`node experiments/perf/scale-pressure.mjs --pops=50,100,200,500 --seconds=30 --out=...`。
数据：`scale-baseline-50-100-200.json`、`scale-baseline-500.json`。单次顺序执行，未做 ABBA；所有城镇全员就业配置。

| 人口 | boot ms | setup ms | total ms | perTick ms | perPopTick µs | firstTick ms | p95 tick ms | buildings | idle |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50 | 388.0 | 18.3 | 1,138.5 | 1.898 | 37.95 | 471.9 | 2.95 | 36 | 3 |
| 100 | 310.2 | 18.0 | 2,834.9 | 4.725 | 47.25 | 765.5 | 10.20 | 62 | 19 |
| 200 | 308.9 | 53.1 | 8,115.0 | 13.525 | 67.63 | 1,905.7 | 17.60 | 115 | 41 |
| 500 | 430.5 | 246.0 | 76,541.3 | 127.569 | 255.14 | 20,059.3 | 154.08 | 280 | 56 |

- 50→500 人口 10 倍，total 时间 67.2 倍，per-pop-tick 6.7 倍；50/100/200 的 total 比约 1 : 2.49 : 7.13，明显超线性。
- 500 人 30 游戏秒耗时 76.5 秒（不含 boot/setup），首 tick 就占 20.1 秒（约 26%），p95 154 ms；单线程 CPU 大致只支撑约 0.39 游戏秒/墙钟秒（合成配置下）。
- 500 人城镇建筑 280 栋（167 house、34 gather、25 lumber、17 woodcutter、13 mine、12 blacksmith、1 mill、1 bakery、5 granary、4 barn），groundLots 93。
- 重要边界：若保持默认岗位（约 152 岗），500 人中有约 348 idle，每游戏秒（10 tick）idle retry 峰值约 12.3 秒，5 秒推进超过 120 秒。该 idle retry 非线性单独存在，不应与全员就业曲线混用；高岗位配置是为了隔离“全员参与调度”时的计算规模。

## 4. 查询热点：不是寻路，是重复库存/生产查询

### 200 人 10 秒 CPU profile（`scale200-profile-summary.json`）

采样 4366 ms / 3916 samples。模块自耗时前几：`villager_ai` 27.1%、`pathfinding` 13.0%、`inventory_buffers` 12.1%、`00-frontier-layout.js` 6.6%、建筑注册表 6.2%、`scene_defs` 5.7%、`49-economy.js` 5.1%、`world_step` 4.3%、`production_targets` 4.1%、GC 3.3%。

inclusive 时间（互相可能嵌套，不能相加）：`stepWorld` 3710.4 ms、`productionQueue` 956.7、`productionTargets` 928.1、`offerBuildingInputSupply` 857.4、`reachableApproach` 508.2、`forestRange` 273.1、`buildingInputTotal` 108.3、`findPath` 8.4。

### wh60 真实快照 360 秒查询计数（pop 32，7200 tick）

数据：`query-hotspots-wh60-360s.json`（100 秒样本：`query-hotspots-wh60-100s.json`）。`query-hotspots-probe.mjs` 只包装计数，不改变语义。

| 查询 | 360s 调用 | 每 tick | 备注 |
|---|---:|---:|---|
| `buildingInputIncoming` | 42,367 | 5.88 | 扫描 `groundLots` 806,114 次，平均 19.0 批/次 |
| `buildingInputTotal` | 30,269 | 4.20 | 线性扫 `buildings` |
| `jobLimit` | 24,051 | 3.34 | 内部会触发 `productionStockStopped` |
| `buildingInputIncomingTotal` | 14,007 | 1.95 | 扫描 `groundLots` 277,599 次，平均 19.8 批/次 |
| `productionTargets` | 12,361 | 1.72 | 其中只有 1,732 来自 `productionQueue` |
| `findPath` | 9,724 | 1.35 | — |

### 合成 500 人 30 秒查询计数

| 查询 | 调用 | 每 tick | 备注 |
|---|---:|---:|---|
| `buildingInputIncoming` | 173,331 | 288.9 | 扫描 `groundLots` 7,357,164 次，平均 42.4 批/次 |
| `buildingInputIncomingTotal` | 97,026 | 161.7 | 扫描 4,141,439 次，平均 42.7 批/次 |
| `productionTargets` | 94,603 | 157.7 | `productionQueue` 仅 1,549 次调用 |
| `reachableApproach` | 38,234 | 63.7 | — |
| `offerBuildingInputSupply` | 2,423 | 4.0 | — |
| `findPath` | 219 | 0.36 | — |

在 500 人合成配置下，`findPath` 次数很少，而 `buildingInputIncoming` + `buildingInputIncomingTotal` 两个纯查询在 30 游戏秒内扫了约 1,150 万次 groundLots 条目。即使这不是 500 人耗时占比（该配置未单独按函数计时），调用量本身已说明：**继续只盯 A* 收益会错位；下一步更值得研究在途物资/库存查询的增量索引和跨调用缓存边界。** 但任何缓存必须覆盖领取、交付、取消、拆除、退款、读档恢复等状态变化，不能破坏物资守恒。

## 5. 两个实验原型

两个原型都只通过内存 `experimentPatch` 注入，不修改 `src/` 和构建产物。`final` 指第 30 游戏秒的摘要（time/pop/idle/states/buildings/groundLots/food/wood），全部试点与基线逐字段一致。

### 5.1 `productionQueue` 单次纯查询内缓存 `productionTargets`

实现：`experiments/perf/prod-targets-cache-patch.mjs`。只在一次 `productionQueue(v,...)` 调用期间缓存 `productionTargets()`，`finally` 清空；`productionQueue` 全程只读，不改资源/建筑/批次，也不跨调用或跨 tick 保留缓存。

| 人口 | 基线 total ms | 缓存 total ms | 变化 | firstTick 基线→缓存 | 实际执行的 productionTargets | 缓存命中/总调用 | final |
|---:|---:|---:|---:|---:|---:|---:|---|
| 50 | 1,138.5 | 1,190.0 | +4.5% | 471.9→480.5 | 1,002→654 | 348 / 1,002 | 一致 |
| 100 | 2,834.9 | 2,709.6 | −4.4% | 765.5→722.7 | 5,062→3,087 | 1,975 / 5,062 | 一致 |
| 200 | 8,115.0 | 7,438.6 | −8.3% | 1,905.7→1,705.7 | 14,778→8,226 | 6,552 / 14,778 | 一致 |
| 500 | 76,541.3 | 57,404.3 | −25.0% | 20,059.3→14,169.3 | 94,603→37,297 | 57,306 / 94,603 | 一致 |

- 500 人：perTick 127.57→95.67 ms，p95 154.08→114.89 ms；`productionQueue` 的单次调用内 `queueMaxMisses=1`（一次枚举最多真正计算一次）。
- wh60 真实快照 100s：命中仅 13%（268/2,023），因为多数 `productionTargets` 来自 `productionQueue` 之外的每 tick `productionStockStopped`/`jobLimit` 路径；这是只缓存 `productionQueue` 作用域收益有限的原因。
- 50 人 +4.5% 及 resolveCache 的小样本波动说明单次非 ABBA 测量在小规模下会被噪声支配；100/200/500 的下降幅度随规模扩大且 500 首 tick 明显下降，方向可信，但仍是单次合成实验，不能当作精确加速比。
- 新主线的 `33449e1` 已用更窄的按需投影解决同一问题，保留了完整 `productionTargets()` 公共视图；本原型仅作为“局部只读复用能省多少”的证据，不建议合入生产。

### 5.2 `resolveBuilding` 成功结果缓存

实现：`experiments/perf/resolve-cache-patch.mjs`；通过 `experiments/warehouse-experiment.mjs --opt=resolveCache` 接入。只缓存成功结果，非法类型/变体仍走原函数抛相同错误；不改变返回对象。

- wh60 真实快照 1 年（无 profiler）：基线 advance 14,575 ms / total 14,827 ms；缓存 advance 14,494 / total 14,738 ms（advance 约 −0.6%，接近噪声）；`final` 与去掉时间字段的 JSON 完全一致；外测墙钟 15,240→15,117 ms。
- 50/100/200 人 30 秒：50 1,138.5→1,218.3（+7.0%）；100 2,834.9→3,014.3（+6.3%）；200 8,115.0→7,839.1（−3.4%）；final 完全一致。
- 200 人 profile 中 `resolveBuilding` 自耗时 179.7 ms（约 4.1% 采样），但缓存原型并未稳定转化为墙钟收益；不应把“函数自耗时占比”直接当成可兑现加速。结论：安全但对大人口不是主要瓶颈，优先级低于在途索引和消除重复库存扫描。

### 5.3 变基到 `f7cacb2` 后的复测（已包含 `33449e1`/`a4dc738`）

数据：`scale-main-f7cacb2-200.json`、`scale-main-f7cacb2-500.json`、`scale-main-f7cacb2-ptc-200.json`。

| 人口 | 旧基线 `4774e5e` total ms | 新主线 `f7cacb2` total ms | 变化 | firstTick 旧→新 | p95 旧→新 | `buildingInputIncomingTotal` 调用/扫描条目（旧→新） |
|---:|---:|---:|---:|---:|---:|---|
| 200 | 8,115.0 | 5,938.1 | −26.8% | 1,905.7→1,307.6 | 17.60→12.29 | 16,027 / 60,220 → 2,498 / 9,468 |
| 500 | 76,541.3 | 42,531.3 | −44.4% | 20,059.3→10,722.9 | 154.08→82.55 | 97,026 / 4,141,439 → 4,846 / 205,962 |

（200 人 p95 为 12.29 ms。）新主线 200 人 perTick 9.897 ms、perPopTick 49.48 µs、final 与旧基线一致（pop 201、idle 41、states 一致、food 999883、wood 10000）；500 人 perTick 70.89 ms、perPopTick 141.77 µs、final 与旧基线完全一致（pop 501、idle 56、states 一致、food 999723、wood 9978）。

关键变化：
- `productionTargets` 调用次数表面仍约 94.6k（500 人），但窄投影让 `buildingInputIncomingTotal` 扫描条目从 414 万降到 20.6 万。`productionTargets` 的原始调用计数已经不能代表“全量计算次数”。
- 旧 `prodTargetsCache` 在 200 人新主线上：基线 5,938.1 ms，原型 6,076.4 ms（+2.3%，噪声，final 一致）；它把 `productionTargets` 真实执行从 14,774 降到 8,222 但没有可测墙钟收益，因为新主线在 `productionQueue` 内已不再重复计算多个投影，而缓存包装本身有开销。不要再把它当候选优化。
- 500 人 30 秒仍要 42.5 秒墙钟，perTick 70.9 ms（> 50 ms 实时预算），首 tick 10.7 秒；**最大的单一扫描源现在是 `buildingInputIncoming`：173,331 次调用、7,357,164 个 groundLots 条目**（与旧基线相同，未被窄投影触及）。其次是 `reachableApproach` 38,234 次。把在途索引列为下一优先级是本次复测后最强的信号。
- 这仍是合成全员就业压力配置的单次测量，不是 500 人经济可持续或浏览器帧率的结论；下一步应先在 `f7cacb2` 上做 500 人 CPU profile，确认在途扫描的墙钟占比，再用独立对拍原型验证索引。

## 6. 合法人口扩张研究现状

本轮未伪造合法 50–100 人快照。现有证据来自 `docs/population-20-30-experiment.md`（已在主线）：6 个真实 Game API 分支中只有 2/6 严格达标（两张地图的“生产分工优先”均达到 32 人并完成 2 个全程 ≥30 的冬季），“储备优先”达到 32 人但越冬时间不足，“快速增长”失败或回落。seed 11 分工路线虽建成矿场与铁匠铺，矿石入库第一年 13.89、随后四年均 0，工具交付 5/1/0/0/0，期末工具 0，说明产业链建成不等于持续供给；seed 37 分工路线工具期末 28。两张地图 32 人路线在期末冬季第 25 秒住宅柴覆盖仍只有 0.841/0.881，不是永续证明。

因此通往 50–100 人合法经营快照的下一步不是直接加住房数量，而是：
1. 以 32 人分工路线为起点，用真实 Game API 固定共同前缀，定位矿场可达性、岗位/任务、矿石在途、铁匠输入和工具磨损的真实断供原因；
2. 用单变量合法操作反事实验证（如岗位优先级、选址、物流策略），再扩展到 50–100 人控制器；
3. 合成承压快照只用于 CPU/寻路/仓储吞吐，不进入经济平衡或升级价值结论。

## 7. 复现命令

```bash
cd /home/user/frosthold/_worktrees/scale-query
git checkout 4774e5e   # 下面数值的实测基线；新主线需重新基线化
node build.mjs
node experiments/perf/map64-probe.mjs --out=experiments/fixtures/scale-query-2027-01-02/map64.json
node experiments/perf/scale-pressure.mjs --pops=50,100,200,500 --seconds=30 --out=experiments/fixtures/scale-query-2027-01-02/scale-baseline-50-100-200.json
node experiments/perf/scale-pressure.mjs --pops=500 --seconds=30 --out=experiments/fixtures/scale-query-2027-01-02/scale-baseline-500.json
node experiments/perf/scale-pressure.mjs --pops=50,100 --seconds=30 --opt=prodTargetsCache --out=experiments/fixtures/scale-query-2027-01-02/scale-prodtargets-cache-50-100.json
node experiments/perf/scale-pressure.mjs --pops=200 --seconds=30 --opt=prodTargetsCache --out=experiments/fixtures/scale-query-2027-01-02/scale-prodtargets-cache-200.json
node experiments/perf/scale-pressure.mjs --pops=500 --seconds=30 --opt=prodTargetsCache --out=experiments/fixtures/scale-query-2027-01-02/scale-prodtargets-cache-500.json
node experiments/perf/query-hotspots-probe.mjs --seconds=360 --out=experiments/fixtures/scale-query-2027-01-02/query-hotspots-wh60-360s.json
node experiments/warehouse-experiment.mjs --snapshot=experiments/fixtures/warehouse-fixture-seed77-12y.json --years=1 --arms=wh60 --opt=resolveCache --out=experiments/fixtures/scale-query-2027-01-02/wh60-resolvecache-noprof.json
node experiments/perf/scale-pressure.mjs --pops=200 --seconds=10 --profile=/tmp/scale200.cpuprofile --out=/tmp/scale-200-prof.json
node experiments/perf/summarize-cpu-profile.mjs --profile=/tmp/scale200.cpuprofile --out=experiments/fixtures/scale-query-2027-01-02/scale200-profile-summary.json
```

## 8. 下一步优先级（在新主线上重做基线后）

1. **先重跑 200/500 30 秒基线**于当前 `origin/main`，量化 `33449e1` 窄投影与 `a4dc738` 林业裁剪已经吃掉了多少差距；不要在旧基线上继续叠缓存。
2. **在途数量索引**：按 `(buildingId, resourceType)` 维护在途量，替代 `buildingInputIncoming`/`buildingInputIncomingTotal` 每次遍历 `groundLots`（500 人 30 秒约 1,150 万条目扫描）。必须覆盖领取、交付、取消、拆除、退款、读档恢复，并配独立对拍与物资守恒测试；先做只读观测/实验原型，不直接改生产。
3. **跨调用缓存边界**：`productionTargets` 的剩余调用多数来自每 tick/每 idle 尝试的 `productionStockStopped`/`jobLimit`。只在能证明“状态版本未变/同 tick 只读阶段”时复用；否则先研究 idle 失败任务重试频率的语义与事件唤醒，不预设要改调度规则。
4. **库存/在途查询类函数计时**：本轮只对 200 人做了分类 profile；500 人只有调用计数。后续用同样 profiler 在 500 人确认 `inventory_buffers`/生产查询墙钟占比后再决定索引投入。
5. **合法人口扩张**：优先复现并定位 seed 11 分工路线矿石断供，再谈 50–100 人控制器；合成 500 人性能结果不替代该研究。
