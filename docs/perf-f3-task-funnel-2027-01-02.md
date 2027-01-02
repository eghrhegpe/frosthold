# F3 任务漏斗与食物交付可行性共享缓存（2027-01-02）

## 问题与测量

上一轮在 `offerPickupScan` 加入食物交付站位预检查后，F3 36×36 32 人合法存档 20 秒窗口的 `findPath` 从 57,811 降到 168 次、推进从 20,459 ms 降到约 2.7 秒。但同一窗口里仍有大量与具体村民无关的交付可行性查询：

- `node --cpu-prof`（20 秒，production 修复后）显示剩余独占耗时最高的是 `stockpileApproach`（272.5 ms）、`reachableApproachPruned`（262.6 ms）、`offerPickupScan`（166.6 ms）、`workSpots`（160.0 ms），其后是 `walkBlockReason`/`walkable`/`stepVillagersImpl`。
- 新增只读任务漏斗脚本 `experiments/perf/f3-task-funnel.mjs`，在内存中给预检查调用加标记，统计各入口调用量、预检查结果、可达性查询与重复键。

### 共享缓存前的 20 秒漏斗（`summary-pre-memo.json`）

| 指标 | 数值 |
|---|---:|
| `offerPickupScan` / `offerPickup` | 350 次，成功 21，失败 329 |
| `pickupEligibleLots` | 539 次，累计返回 168,170 个候选 |
| `pickupRoute` / `reserveLot` | 21 / 21，全部成功 |
| `stockpileApproach` 总调用 | 57,692（预检查 57,657：null 57,643，ok 14；其他 35） |
| 预检查唯一键（gameTime + 批次 id + 位置） | 9,301；重复键 3,427；同键最大重复 26 |
| 预检查唯一批次（批次 id + 位置） | 320；最大重复 185；仅 30 个不同 gameTime |
| `reachableApproach` | 115,379 次（全部走 pruned） |
| `workSpots` / `freeStation` | 57,821 / 461,713 |
| 其他入口 | `assignProduction` 1,215（成功 11）、`productionQueue` 1,215、`assignIdle` 1,793（成功 32）、`chooseIdleTask` 1,233、`forestryPlan` 132；本窗口 `offerConstruction`/`offerSiteSupply`/`offerRoadJob` 均为 0 |

结论：320 个食物批次几乎每 tick 都被所有空闲居民反复尝试，57,657 次预检查对应 9,301 个同 tick 批次键，且 320 个批次跨 tick 重复（最大 185 次）。这是可共享的“任务事实”，但缓存必须随认领/容量/占用写入失效，且 `reserveLot` 必须保留最终实时校验。

## 修复：复用现有 dispatch 缓存

`src/42-harvest.js` 新增：

```js
function foodPickupApproachAvailable(l){
 return memoDispatchRead('foodPickupApproach:'+l.id,()=>!!stockpileApproach({x:l.x,z:l.z,lot:l}));
}
```

`offerPickupScan` 两个分支在 `pickupRoute` 前调用该函数，替代上一轮的裸 `stockpileApproach` 预检查。语义边界：

- 仅复用现有 `memoDispatchRead` / `withTickDispatchCache` 作用域，不新建事实系统，不永久缓存失败。
- 任何 `markDispatchDirty` 写点都会清空该键（R5b 仅保留 `pickupEligible:` 前缀），下一 tick 缓存作用域重置。
- 进入 `reserveLot` 后仍按原逻辑重新调用 `stockpileApproach` 做最终实时校验，预检查不占用仓容、不改候选顺序或路径。
- 关闭派工缓存（`p2.dispatchCache.setDisabled(true)`）时 `memoDispatchRead` 直接回退到实时查询。

## 实测结果

同一 F3 存档、20 秒固定窗口、3 次无探针重复：

| 版本 | 三次 advance 耗时（ms） | 中位数 |
|---|---|---:|
| 上一轮裸预检查（`precheck-off-1..3.json`） | 2,697 / 2,711 / 2,742 | 2,711 |
| 生产共享缓存修复后（`production-off-1..3.json`） | 1,658 / 1,717 / 1,726 | 1,717 |
| 最初无预检查基线 | — | 20,459 |

共享缓存后相对裸预检查再快约 36.7%（2,711→1,717 ms），相对最初基线约 11.9 倍。探针开启（`production-on.json`）：

- `findPath` 168 次、10.5 ms；`reachableApproach` 115,379→26,067（−77.4%）。
- 漏斗（`summary.json`）：预检查 `stockpileApproach` 57,657→13,001（−77.5%，null 57,643→12,987，ok 仍为 14），`workSpots` 57,821→13,165，`freeStation` 461,713→104,465。
- 预检查缓存命中数未降到 9,301：因为同 tick 内的写操作会清空缓存，剩余 13,001 次是保守重查；未继续扩大缓存范围。
- 所有版本（裸预检查 3 次、共享缓存 3 次、探针开）的标准化快照 SHA 均为 `75e02b7ceb127df8b13bcf5e0dcc6f56ae62d270fb6d2565e866e7dfbfde3791`，状态摘要均为 `e8cb0e2e1bd2ca3607c26b0c503b4de193c0395a887c178e2faed35fa0967c6c`。

## 验证与复现

```bash
node build.mjs
node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=off --seconds=20 --out=/tmp/off.json
node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=on  --seconds=20 --out=/tmp/on.json
node experiments/perf/f3-task-funnel.mjs --seconds=20 --memo=off    --out=/tmp/funnel-pre.json
node experiments/perf/f3-task-funnel.mjs --seconds=20 --memo=shared --out=/tmp/funnel-shared.json
node tests/core.mjs
node tests/game-api.mjs
node tests/dispatch-cache-parity.mjs
node tests/building-economy-diagnosis.mjs
```

测试结果：

- `tests/core.mjs`：526/526 通过
- `tests/game-api.mjs`：23 通过
- `tests/dispatch-cache-parity.mjs`：缓存开关逐检查点对拍通过
- `tests/building-economy-diagnosis.mjs`：通过
- `tests/balance-contracts.mjs` 实际输出 12/12；`tests/test-plan.mjs` 中过期的 `10/10` 自测断言已同步为 `12/12`（独立提交）

## 未解决风险与诊断

- `tests/test-plan.mjs` 仍有与本轮修复无关的既有失败：`tests/balance-contracts.mjs imported by orphan workshop-production-utilization.mjs`（`tests/workshop-production-utilization.mjs` 未进入测试矩阵组）。修复过期 `10/10` 断言后，直接运行 `node tests/test-plan.mjs` 约 16 秒后在该 orphan 断言失败。
- `tests/production-target-projection.mjs` 独立直接运行约 325 ms 即失败在 `snapshot.compare(root, capture()).equal`（夹具恢复/捕获不一致），不是慢测试；`test-plan quick` 之前长时间不返回是 `cpu-budget-exec` 在等待跨 worktree 的 CPU slot 锁，不是 projection 测试本身耗时。
- 本漏斗只覆盖 F3 20 秒窗口中的食物拾取/林业主循环；工业搬运、建筑补料、施工与采集的候选/失败漏斗尚未在含这些活动的存档中测量。
- 缓存有效期依赖现有 `markDispatchDirty` 写点覆盖；本轮以完整核心/API/缓存开关对拍和 F3 快照哈希作证，尚未对全部写点做逐项静态审计。
