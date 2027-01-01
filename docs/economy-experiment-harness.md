# 经济实验基础设施：快照分叉、统一指标与并行运行器（2027-01-02）

本轮在不修改生产规则/模拟步长的前提下，把此前分散在多个实验脚本里的“建世界—长跑历史—采样—统计”流程抽到 `experiments/harness/`，并用实际测量确认提速来源与收益。

## 1. 已落地内容

| 文件 | 作用 |
| --- | --- |
| `experiments/harness/world.mjs` | 启动真实构建产物，封装 `advance/capture/restore/digest/metrics`；支持 `sourcePatch` 实验变体在启动时注入（不写生产代码） |
| `experiments/harness/metrics.mjs` | 统一经济指标：时间/人口/健康/幸福、资源库存、工具覆盖与磨损、劳力、建筑分类计数、生产目标库存/缺口、累计交付（`sim.deliveries`） |
| `experiments/harness/scenarios.mjs` | 标准经济快照注册表与重建脚本；当前提供 `P5-opening`、`P10-smithy`、`P30-industry`（seed37） |
| `experiments/harness/snapshots/` | 上述三个快照与元数据（由历史日程策略合法经营生成，不是注入资源） |
| `experiments/harness/runner.mjs` | 参数扫描运行器：按 `(variant, seed)` 每个任务一个子进程，支持并发 `--jobs`，输出 JSON |
| `experiments/smithy/refill-harness-demo.mjs` | 铁匠铺 `base/logistics/upgrade` 三变体从 P30 快照分叉的示例 job（升级走正式 GameAPI） |
| `experiments/harness/benchmark.mjs` | 实测启动、快照恢复、observe、纯步进、带策略步进、冷重放与分叉外推的脚本 |

## 2. 标准快照（实际生成结果）

由 `node experiments/harness/scenarios.mjs --build` 从 seed37 历史前沿夹具、历史日程策略 `base` 生成；一次建快照约 24.3s（会随机器负载波动）。

| 场景 | 触发条件 | 实际时刻 | 实际人口 | 关键状态 | 快照大小 |
| --- | --- | --- | --- | --- | --- |
| `P5-opening` | t≥360s 且尚未矿冶 | 360.0s | 8 | 14 田、1 护林、1 采集、1 民居、1 粮仓前 | 146 KB |
| `P10-smithy` | t≥360s、铁匠铺完工且已交付≥1 工具 | 1206.4s | 12 | 矿场+铁匠铺投运、1 工具；适合 30~120s 微观/产业链短窗 | 281 KB |
| `P30-industry` | t≥1080s、人口≥11、矿场+铁匠铺完工、累计工具≥6 | 1317.6s | 12 | 16 田、2 护林、4 民居、矿场/铁匠铺/水磨均完工；延续 1 年经济稳定 | 311 KB |
| `P50-pressure` | 预留 | — | — | 需能带到 30+ 人口的后期控制器；历史日程策略 7 年内达不到，未伪造快照 | — |

说明：`P30-industry` 指“矿冶-工具产业链稳定运行”阶段，不是保证恰好 30 人口；元数据记录了实际人口 12。`P10-smithy` 快照本身处于人口刚涨到 12、口粮偏紧的状态，做 1 年以上长跑应显式接入政策或改用 `P30-industry`；做 30~120s 的补料/磨损/配方实验可直接使用。

## 3. 实测数据（`experiments/fixtures/harness/benchmark.json`）

环境：Linux / Node v22.24.0，seed37，P30 快照，单进程实测（非理论外推）：

| 项目 | 实测 |
| --- | --- |
| 新建世界/启动构建产物 | 66 ms |
| 恢复 P30 快照 | 32 ms |
| 捕获 P30 快照（5 次平均） | 15.4 ms |
| `api.observe()` P30 单次 | 4.5 ms |
| P30 纯步进 120s | 2967.7 ms（约 24.7ms/模拟秒） |
| P30 纯步进 120s + 1Hz 历史日程策略 | 4628.6 ms（策略额外开销 +56.0%） |
| P30 纯步进 1 年（360s） | 7690.8 ms（约 21.4ms/模拟秒） |
| P30 + 历史日程策略 1 年 | 9970.8 ms（策略额外开销 +29.6%） |
| 从零冷重放到 P10（1206.4s，带历史策略） | 31884.4 ms |
| P10 快照分叉后跑 1 年（带历史策略） | 9970.8 ms |
| 同一快照两次分叉跑 30s 摘要 | 完全一致（digest `0d604633`） |

### 快照分叉 vs 冷重放（8 个变体各观察 1 年，按上述实测外推）

- 每个变体都冷重放：8 × (31.9s + 10.0s) ≈ 335.1s。
- 共享一次 P10 快照（含建快照一次）：31.9s + 8 × 10.0s ≈ 111.7s → **节省约 66.7%**。
- 快照已缓存：8 × 10.0s ≈ 79.8s → **节省约 76.2%**。
- 结论与用户此前估算方向一致（实测 67%~76%，理论模拟年数口径 73%），但这是墙钟测量，不是仅按模拟年数折算。

### 并行示例

`experiments/smithy/refill-harness-demo.mjs` 从 P30 快照分叉 3 个变体、各跑 120s：

- 3 个进程并行 `--jobs=3`：整次墙钟 **4.09s**（`restoreMs` 约 38ms/任务）。
- 同批串行单任务耗时约 3.47~3.77s，串行合计约 10.9s，并行实测约 **2.7× 提速**。
- 结果文件：`experiments/fixtures/harness/smithy-demo.json`；升级变体确实执行了正式 `upgradeBlacksmith`（`variant:"sortingRack"`、石料 5→3、输入槽保持容量规则）。

## 4. 性能瓶颈实查（回应“无界面仍在做视觉计算”）

用 Node CPU profile 对 P30 快照纯步进 120s 采样（2850 个样本）后，耗时靠前的函数是：

- `stepVillagers`（161）、`stepWorld`（79）、`productionQueue`（77）
- `productionTargets`（63+36+34）、`oreSupplyState`（59+29）、`firewoodProcessingReserve`（43+35+34）
- `p2ToolPosts`（39+25）、`buildingInputTotal`（37+21）、`buildingInputStock`、`firewoodHousingStock`、`stockReached`
- 视觉相关：`syncVillagerInstance`（30）+ `commitVillagerInstances`（31）≈ 61/2850 ≈ 2.1% 自采样；另有 `(garbage collector)` 56（2.0%）。

解读：

1. 启动/快照恢复是毫秒级，不是瓶颈；**主要成本是每 tick 重复执行 `stepVillagers`、生产目标/矿石供给/取暖储备/建筑输入汇总等逻辑**。视觉实例同步确实仍在无头路径执行，但按自采样约占 2%，不是最大头。
2. 历史日程策略每秒调用一次 `legalActions/execute/observe` 会带来约 30%~56% 额外开销，随观察窗口长度变化；实验应把策略决策频率降到必要频率（如每 5~15s 决策一次）或把策略移出纯步进段。
3. 按用户建议，**本轮未修改模拟步长、未修改生产规则**。后续若要降模拟成本，优先优化 `productionTargets`/`oreSupplyState`/`firewoodProcessingReserve` 在每 tick 的重复计算或用快照分叉替代长历史，而不是先动步长或纯视觉开关。

## 5. 用法

```bash
# 0) 先构建并生成标准快照（快照已入库时可跳过重建）
node build.mjs
node experiments/harness/scenarios.mjs --build

# 1) 重跑性能基准，输出 experiments/fixtures/harness/benchmark.json
node experiments/harness/benchmark.mjs

# 2) 并行运行铁匠铺三方示例
node experiments/harness/runner.mjs \
  --job=experiments/smithy/refill-harness-demo.mjs \
  --scenario=P30-industry --duration=120 --seeds=37 --jobs=3 \
  --out=experiments/fixtures/harness/smithy-demo.json
```

编写新实验 job 只需导出：

```js
export const defaults = {scenario: 'P30-industry', duration: 120, seeds: [37]};
export const boot = {historicalFrontierFixture: true, tutorial: false};
export function variants() {
  return [
    {name: 'base'},
    {name: 'param', boot: {sourcePatch: src => /* 仅在内存中改实验参数 */ src}},
  ];
}
export function collect(world) { return world.metrics(); }
```

运行器会为每个 `(variant, seed)` 启动独立进程，恢复同一快照、应用各自 `sourcePatch/setup`，再跑相同观察时长；输出含每个任务 `restoreMs/runMs` 和汇总 `wallMs`。

## 6. 边界与未解决

- `P50-pressure` 尚未生成：现有历史日程策略在 7 年内稳定在 10~16 人口，不满足 30+；需要先有后期增长/物流压力控制器，再补快照。接口与注册项已留好。
- `P10-smithy` 快照口粮偏紧，不适合不经策略直接长跑 1 年以上；已在场景说明标注。
- 并行按任务起子进程，每进程会各自加载一次构建产物（启动约 66ms、常驻内存约一个 Node 进程），并发数建议按机器内存设置。
- 快照恢复验证了种子/材料版本/前沿版本一致才允许；跨版本源码变更后应重建快照或重新校验兼容性。
- 本轮未迁移旧的 5 个研究脚本（它们保留原样可独立复现）；新的参数扫描应优先用 harness 编写 job。
