# F3 食物拾取预检查：消除无效 A* 与 7.5 倍推进提速（2027-01-02）

## 问题

F3 36×36、32 人合法中期存档（t9150）20 秒推进中，`findPath` 有 57,811 次调用，但 `reserveLot` 只有 21 次成功。上游诊断已把根因定位到 `offerPickupScan`：食物批次在没有可交付堆场站位时，先算完整 `pickupRoute`/A*，再在 `reserveLot` 里被 `stockpileApproach()` 返回 `null` 拒绝。57,643 次路径被直接丢弃，路径采用率约 0.036%。

## 修复

在 `src/42-harvest.js` 的 `offerPickupScan` 两个分支（idleTaskFacts 启用与禁用）进入 `pickupRoute` 前，加入与 `reserveLot` 食物分支相同的目标检查：

```js
if(l.foodKind&&!l.dest&&!l.mill&&!stockpileApproach({x:l.x,z:l.z,lot:l}))continue;
```

只跳过已知必然在 `reserveLot` 失败的食物批次；不修改认领顺序、派工、路径结果或存档内容。`stockpileApproach` 本身不产生状态修改。

## 实测结果

同一 F3 存档、20 秒固定窗口、无其他搜索改动；`baseline` 为修复前基线，`production` 为正式源码修复后构建，`precheck+heap` 为叠加紧凑闭包数组堆的候选臂。所有臂的标准化快照哈希均为 `75e02b7ceb127df8b13bcf5e0dcc6f56ae62d270fb6d2565e866e7dfbfde3791`，状态摘要均为 `e8cb0e2e1bd2ca3607c26b0c503b4de193c0395a887c178e2faed35fa0967c6c`，即行为等价。

| 臂 | advance 耗时 | total 耗时 | findPath 调用 | findPath 耗时 | 堆 push/pop | openQueue push |
|---|---:|---:|---:|---:|---:|---:|
| baseline（修复前，off） | 20,459 ms | 20,813 ms | — | — | — | — |
| baseline（修复前，on） | 21,529 ms | 21,854 ms | 57,811 | 15,722.9 ms | 11,013,198 / 8,635,107 | 11,013,198 |
| production（修复后，off） | 2,726 ms | 3,079 ms | — | — | — | — |
| production（修复后，on） | 2,694 ms | 3,029 ms | 168 | 10.3 ms | 27,831 / 25,446 | 27,831 |
| precheck 实验臂（on） | 2,665 ms | 3,016 ms | 168 | 11.2 ms | 27,831 / 25,446 | 27,831 |
| precheck+heap（on） | 2,650 ms | 3,007 ms | 168 | 9.2 ms | 27,831 / 25,446 | 25,705 |

要点：

- 20 秒推进从约 20.5 秒降到约 2.7 秒，约 **7.5 倍**；`findPath` 调用 57,811→168（−99.71%），`findPath` 探针耗时 15,722.9→10.3 ms（−99.93%）。
- `reachableCalls` 从 115,356→115,379（+23），是预检查对最终保留路径多调用一次目的地查询，不是路径结果变化。
- 此时 `findPath` 已不是主要成本，再叠加紧凑堆（precheck+heap）在墙钟上没有可分辨收益（2,650 vs 2,694 ms，噪声级），暂不合入堆改写，避免无收益增加代码复杂度。
- 首版实验补丁只匹配了三空格缩进分支（facts 禁用），而运行时走两空格缩进分支，导致 2 秒冒烟完全无变化；改成同时匹配两个缩进分支后才复现 7 倍收益。两个分支都需要保留预检查。

## 改动文件

- `src/42-harvest.js`：`offerPickupScan` 两个分支增加食物交付站位预检查。
- `experiments/perf/f3-search-opt.mjs`：增加 `precheck` / `precheck+heap` 实验变体，并对已含修复的源码保持幂等。
- `experiments/fixtures/perf-f3-pickup-precheck/*.json`：baseline/precheck/precheck+heap/production 的 off/on 结果。
- `frosthold-threejs.html`：`node build.mjs` 重建（不入库时可忽略）。

## 验证与复现

```bash
node build.mjs
node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=off --seconds=20 --out=experiments/fixtures/perf-f3-pickup-precheck/production-off.json
node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=on  --seconds=20 --out=experiments/fixtures/perf-f3-pickup-precheck/production-on.json
node tests/core.mjs
node tests/game-api.mjs
node tests/dispatch-cache-parity.mjs
```

合并最新 `origin/main`（92 模块构建）后复跑：20 秒 production on 为 2,674 ms、`findPath` 168 次，快照/状态哈希仍与修复前一致；`tests/core.mjs` 526/526 通过；`tests/game-api.mjs` 23 通过；`tests/dispatch-cache-parity.mjs` 通过；`tests/building-economy-diagnosis.mjs` 通过。

## 未解决风险

- `node tools/test-plan.mjs quick` 存在与本改动无关的既有自测失配：`tests/test-plan.mjs:360` 期望 `BALANCE-CONTRACTS 10/10`，而当前 `tools/test-plan.mjs` 的契约已要求 `12/12`；同时该轮在 `production-target-projection` 的 `cpu-budget-exec` 子进程长时间未返回，本轮手动终止，未据此宣称 quick 全绿。
- 本修复只覆盖 `foodKind` 且无 `dest`/`mill` 的食物批次（上游诊断中 57,643 次失败全部属于该类）。工业堆场等其他 `stockpileApproach` 分支若也有先算路后失败，尚未测量与修改。
- 20 秒墙钟结果来自单进程 Node/vm 实验夹具，未做多轮中位数统计；行为等价由标准化快照 SHA、状态摘要与探针计数三方共同确认。
