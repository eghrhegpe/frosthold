# 经济实验基础设施：快照分叉、统一指标与并行运行器（2027-01-02）

本轮在不修改生产规则/模拟步长的前提下，把此前分散在多个实验脚本里的“建世界—长跑历史—采样—统计”流程抽到 `experiments/harness/`，并补上**依赖指纹缓存**与**报告自动生成**：AI 负责提出实验、解释结果与设计改进；程序负责复现、缓存与同步数据。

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
| `experiments/harness/fingerprint.mjs` | 内容哈希依赖指纹：分 `math-contract` / `industry-baseline` / `economy-experiment` 三类；未声明依赖时保守哈希全引擎+运行时+脚本+快照+参数 |
| `experiments/harness/runner.mjs`（缓存） | 任务执行前算指纹；命中本地缓存直接复用（0.2ms 级），参数/快照/源码变化或缺缓存时重跑；`--refresh`/`--no-cache` 可强制刷新 |
| `experiments/harness/report.mjs` | 从实验 JSON 自动生成 Markdown 表格/摘要并注入文档；`--check` 可校验文档与数据同步 |
| `experiments/harness/cache-contracts.mjs` | 缓存与指纹契约测试（同输入命中、参数/种子/快照变化失效、数学依赖、refresh 强制重跑） |

## 2. 标准快照（实际生成结果）

由 `node experiments/harness/scenarios.mjs --build` 从 seed37 历史前沿夹具、历史日程策略 `base` 生成（一次建快照约 25.9s，随机器负载波动）。场景的时刻、人口、digest 与文件大小统一列在下方 3.1 自动生成表中，不再手写副本。

说明：`P30-industry` 指“矿冶-工具产业链稳定运行”阶段，不是保证恰好 30 人口；元数据记录了实际人口 12。`P10-smithy` 快照处于人口刚涨到 12、口粮偏紧的状态，做 1 年以上长跑应显式接入政策或改用 `P30-industry`；做 30~120s 的补料/磨损/配方实验可直接使用。`P50-pressure` 仅保留注册项：现有历史日程策略 7 年内到不了 30+ 人口，不伪造快照。

## 3. 实测数据

> 以下表格由 `node experiments/harness/report.mjs` 从 `benchmark.json`、快照元数据与 `smithy-demo.json` 自动生成；请勿手改数值。

<!-- AUTO:harness-metrics:START -->
### 3.1 标准快照（自动生成）

| 场景 | 说明 | 实际时刻 | 实际人口 | 快照 digest | 文件大小 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| `P5-opening` | 初期生存（尚未建立矿冶） | 360s | 8 | 69577ff6 | 145 KB | 第 1 年末/第 2 年初：有口粮、住宅与护林，尚无矿场/铁匠铺。 |
| `P10-smithy` | 铁匠铺刚产出首件工具 | 1206.4s | 12 | 5b1892a1 | 280 KB | 铁匠铺已完工且至少产出 1 件工具，用于锻造/补料/磨损的稳定产业分叉。 |
| `P30-industry` | 矿冶-工具产业链稳定运行 | 1317.6s | 12 | 09a0e7dc | 312 KB | 人口>=11、矿场与铁匠铺完工、累计工具>=6；按实际人口记录，不假定恰好 30 人。 |
| `P50-pressure` | 运输与原料供应承压（待补） | — | — | — | — | 需能把聚落带到 30+ 人口的后期控制器；当前历史日程策略在 7 年内达不到，先保留接口不伪造快照。 |

### 3.2 墙钟实测（自动生成）

环境：Linux / Node v22.24.0，seed37，P30 快照，单进程实测（非理论外推）：

| 项目 | 实测 |
| --- | --- |
| 新建世界/启动构建产物 | 71.1 ms |
| 恢复 P30 快照 | 39.5 ms |
| 捕获 P30 快照（5 次平均） | 14 ms |
| `api.observe()` P30 单次 | 4.5 ms |
| P30 纯步进 120s | 3321.9 ms（约 27.7ms/模拟秒） |
| P30 纯步进 120s + 1Hz 历史日程策略 | 4780.3 ms（策略额外开销 +43.9%） |
| P30 纯步进 1 年（360s） | 8625.8 ms（约 24ms/模拟秒） |
| P30 + 历史日程策略 1 年 | 10571.8 ms（策略额外开销 +22.6%） |
| 从零冷重放到 P10（1206.4s，带历史策略） | 34197.1 ms |
| P10 快照分叉后跑 1 年（带历史策略） | 10571.8 ms |
| 同一快照两次分叉跑 30s 摘要 | 完全一致（digest `29ecd36e`） |

### 3.3 快照分叉 vs 冷重放（8 个变体各观察 1 年，按上述实测外推）

- 每个变体都冷重放：8 × (34.2s + 11s) ≈ 361.6s。
- 共享一次 P10 快照（含建快照一次）：34.2s + 8 × 10.6s ≈ 118.8s → **节省约 67.2%**。
- 快照已缓存：8 × 10.6s ≈ 84.6s → **节省约 76.6%**。

### 3.4 并行示例（自动生成）

| 变体 | restoreMs | runMs | 铁匠铺 variant | 工具库存 | 石料 |
| --- | --- | --- | --- | --- | --- |
| base | 42.4 | 4304.9 | 普通 | 9 | 5 |
| logistics | 41.2 | 4327.4 | 普通 | 9 | 5 |
| upgrade | 43.8 | 3763.6 | sortingRack | 10 | 3 |

并行 `--jobs=3` 整次墙钟 **4.65s**；同批串行单任务耗时约 4.3s / 4.33s / 3.76s，串行合计约 12.4s。
<!-- AUTO:harness-metrics:END -->

## 4. 性能瓶颈实查（回应“无界面仍在做视觉计算”）

用 Node CPU profile 对 P30 快照纯步进 120s 采样（2850 个样本）后，耗时靠前的函数是：

- `stepVillagers`（161）、`stepWorld`（79）、`productionQueue`（77）
- `productionTargets`（63+36+34）、`oreSupplyState`（59+29）、`firewoodProcessingReserve`（43+35+34）
- `p2ToolPosts`（39+25）、`buildingInputTotal`（37+21）、`buildingInputStock`、`firewoodHousingStock`、`stockReached`
- 视觉相关：`syncVillagerInstance`（30）+ `commitVillagerInstances`（31）≈ 61/2850 ≈ 2.1% 自采样；另有 `(garbage collector)` 56（2.0%）。

解读：

1. 启动/快照恢复是毫秒级，不是瓶颈；**主要成本是每 tick 重复执行 `stepVillagers`、生产目标/矿石供给/取暖储备/建筑输入汇总等逻辑**。视觉实例同步确实仍在无头路径执行，但按自采样约占 2%，不是最大头。
2. 历史日程策略每秒调用一次 `legalActions/execute/observe` 会带来约 23%~44% 额外开销（本次实测；随观察窗口长度变化），随观察窗口长度变化；实验应把策略决策频率降到必要频率（如每 5~15s 决策一次）或把策略移出纯步进段。
3. 按用户建议，**本轮未修改模拟步长、未修改生产规则**。后续若要降模拟成本，优先优化 `productionTargets`/`oreSupplyState`/`firewoodProcessingReserve` 在每 tick 的重复计算或用快照分叉替代长历史，而不是先动步长或纯视觉开关。

## 5. 用法

```bash
# 0) 先构建并生成标准快照（快照已入库时可跳过重建）
node build.mjs
node experiments/harness/scenarios.mjs --build

# 1) 重跑性能基准，输出 experiments/fixtures/harness/benchmark.json
node experiments/harness/benchmark.mjs

# 2) 并行运行铁匠铺三方示例（默认启用指纹缓存，重复运行直接复用）
node experiments/harness/runner.mjs \
  --job=experiments/smithy/refill-harness-demo.mjs \
  --scenario=P30-industry --duration=120 --seeds=37 --jobs=3 \
  --out=experiments/fixtures/harness/smithy-demo.json
# 强制刷新或关闭缓存：加 --refresh / --no-cache

# 3) 缓存契约测试
node experiments/harness/cache-contracts.mjs

# 4) 从 JSON 自动生成/校验报告表格（改数据后运行；CI 可用 --check）
node experiments/harness/report.mjs
node experiments/harness/report.mjs --check
```

编写新实验 job 只需导出：

```js
export const defaults = {scenario: 'P30-industry', duration: 120, seeds: [37]};
export const boot = {historicalFrontierFixture: true, tutorial: false};
// 实验分类与依赖：不声明 cache 时默认 industry-baseline 保守指纹
export const cache = {category: 'industry-baseline'};
// 数学契约可显式缩小依赖范围：
// export const cache = {category: 'math-contract', dependencies: ['src/12-p2-tools.js']};
export function variants() {
  return [
    {name: 'base'},
    {name: 'param', boot: {sourcePatch: src => /* 仅在内存中改实验参数 */ src}},
  ];
}
export function collect(world) { return world.metrics(); }
```

运行器会为每个 `(variant, seed)` 启动独立进程，恢复同一快照、应用各自 `sourcePatch/setup`，再跑相同观察时长；输出含每个任务 `restoreMs/runMs` 和汇总 `wallMs`。

## 6. 结果复用：实验分类、依赖指纹与报告生成

### 6.1 三类实验与失效条件

| 类型 | 示例 | 指纹包含 | 何时失效/重跑 |
| --- | --- | --- | --- |
| `math-contract` | 工具效率、耐久、配方公式 | job 显式声明的 `dependencies` 文件 + 实验脚本自身 + 参数（未声明依赖则回退全引擎保守指纹） | 声明公式/常量文件或脚本/参数变化 |
| `industry-baseline` | 铁匠铺净产出、运输工时 | 全部 `src/**` + `build.mjs` + harness 运行时 + job 及其本地 import + 初始快照 + 参数/种子/时长/变体 | 引擎相关源码、快照、脚本或参数变化 |
| `economy-experiment` | 多年人口、粮食、工具库存 | 在产业基准基础上再包含策略/场景与 runner 相关输入 | 世界规则、策略、场景或参数变化 |

实现（`fingerprint.mjs`，缓存 schema=2）：

- 所有输入按内容 SHA-256 哈希，canonical JSON 汇总成指纹 key；不依赖 git commit 号，因此只改文档/其他无关文件不会让结果失效。指纹同时记录运行环境 `{node, platform, arch}` 并纳入 key（不作为性能测量复用）。
- **构建产物一致性**：worker 实际执行的是构建产物 `frosthold-threejs.html`，因此保守指纹同时包含其内容哈希；`runner` 计算指纹前和 worker 启动前都会调用 `node build.mjs --check`，构建产物缺失或落后于 `src/` 时直接报错，而不是出现“源码 B 的指纹 + 实际跑旧产物 A”的错误命中。
- **保守原则**：job 没声明 `cache.category/dependencies`、声明依赖不存在/是通配符、或无法静态解析动态导入/文件读取时，不猜测依赖，退回全引擎+构建产物+harness/runner+脚本+快照+参数的完整指纹，并记录 `fallbackReason`。
- **import 识别**：不是自研完整 JS 分析器。静态匹配 `import/export ... from`、副作用 `import '...'`、字面量 `import('...')` 和 `require('...')` 的本地相对模块并递归哈希；遇到非字面量动态 `import()`/`require()` 或 `readFile/readFileSync/createReadStream` 时标记 uncertain，扩大哈希到整个 `experiments/` 的代码/数据（除缓存/快照），宁多失效不误命中。
- `runner.mjs` 也进入运行时指纹（它决定恢复快照、setup/run/collect 调用与参数传递的执行语义）；`benchmark.mjs`、`report.mjs` 与 `cache-contracts.mjs` 不进入业务结果指纹。
- 快照文件参与哈希（内容变化即失效，不仅是文件名）；`variant` 名称、`params`、`seed`、`duration`、`extra.scenario` 都参与 key。
- 缓存保存在 `experiments/.experiment-cache/<key前两位>/<key>.json`（已 gitignore，本地增量）；写入用临时文件 + rename 原子替换。缓存条目包含 `{schema,key,fingerprint,result}`；schema 版本变化后旧缓存自动忽略。
- 命中时 `runner` 不启动子进程，结果标记 `timingSource:'cache'`、`cache:{hit:true,key,readMs,cachedTiming:{restoreMs,runMs,wallMs}}`；顶层的 `runMs/wallMs` 保留历史计算耗时，本次读取耗时看 `cache.readMs`（汇总看 `cache.readMs`），新执行任务标记 `timingSource:'executed'`。`--refresh` 强制重跑，`--no-cache` 完全绕过缓存。
- `cache-contracts.mjs` 已验证：相同输入同 key；参数/种子/变体/时长/快照/构建产物内容变化均换 key；构建产物缺失报错；数学契约显式依赖只哈希声明文件，缺失/通配符依赖回退保守指纹；静态/动态字面量 import 依赖变化失效，不确定读取扩大范围并记录原因；runner 进入指纹；第二次命中记录读取耗时且结果与首次一致（实测墙钟约 0.2~0.3ms），`--refresh`/参数变化会重跑。
- **使用约定**：`math-contract` 精简指纹只适用于真正独立于模拟引擎的纯数学实验；任何调用世界模拟/GameAPI/构建产物的任务都必须使用保守指纹（`industry-baseline`/`economy-experiment` 或未声明依赖）。
- 缓存命中耗时 0.2~0.3ms 仅指读取缓存条目的时间；完整 runner 命令的端到端耗时还包括进程启动、构建一致性检查（`build.mjs --check`）与指纹计算，不应把命中读取耗时当作命令总耗时。

### 6.2 报告自动生成

- `report.mjs` 从 `experiments/fixtures/upgrade-research-2027-01-02/*.json`、`experiments/fixtures/harness/benchmark.json`、`smithy-demo.json` 与快照元数据生成 Markdown 表格/摘要，注入 `docs/economy-experiment-harness.md` 和 `docs/building-upgrade-research-2027-01-02.md` 的 `<!-- AUTO:... -->` 区块，同时生成 `docs/generated/upgrade-research-data.md`。
- 文档中的实测数值、digest、场景人口、并行耗时、铁匠铺 5/8 年表等不再手抄；数据更新后运行 `node experiments/harness/report.mjs` 同步。`--check` 可用于 CI 防止文档与 JSON 漂移。
- 本仓库原有 `tools/shared-cache.mjs` 是构建/测试缓存，与实验结果无关；本次检查 `experiments/harness/` 此前没有缓存、依赖识别或报告生成能力，因此在 harness 层新增而不是造通用构建系统。

## 7. 边界与未解决

- `P50-pressure` 尚未生成：现有历史日程策略在 7 年内稳定在 10~16 人口，不满足 30+；需要先有后期增长/物流压力控制器，再补快照。接口与注册项已留好。区分两种用途：**真实经营快照**（经济平衡/产业投资回报，必须由合法经营生成）与**合成承压快照**（仅用于 50/100 人 CPU、寻路、仓储吞吐性能测试，可构造但必须显式标注，不能拿来证明经济平衡）；不要用合成世界绕过经营平衡研究，也不要让性能测试被后期策略成熟度阻塞。
- `P10-smithy` 快照口粮偏紧，不适合不经策略直接长跑 1 年以上；已在场景说明标注。
- 并行按任务起子进程，每进程会各自加载一次构建产物（启动约 66ms、常驻内存约一个 Node 进程），并发数建议按机器内存设置。
- 快照恢复验证了种子/材料版本/前沿版本一致才允许；跨版本源码变更后应重建快照或重新校验兼容性。
- 旧的 5 个研究脚本保留原样可独立复现（尚无各自 JSON 依赖指纹；它们的数据已由 `report.mjs` 自动汇表）；新的参数扫描应优先用 harness 编写 job 获取缓存与并行能力。
- 指纹缓存只覆盖 harness job；`benchmark.mjs` 属性能测量，本身不做缓存（耗时不能复用旧值）。
