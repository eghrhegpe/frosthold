# 派工缓存开关对拍与 500 人 30 秒检查（2027-01-02）

本记录补充上一份任务板/空间桶报告，按后续建议收口专项优化，优先补上缓存正确性对拍入口，并验证短承压结论是否能延伸到 30 游戏秒。

## 1. 测试用无缓存开关

- 在 `src/12c-building-buffers.js` 增加 `p2.dispatchCache.setDisabled(true/false)` 与 `isDisabled()`。默认关闭，仅测试使用。
- 关闭后：
  - `withDispatchReadCache` / `withTickDispatchCache` / `memoDispatchRead` 直接执行原函数，不建立 tick 缓存；
  - `yieldToTraffic` 与 `moveAlongPath` 回退到原始全量 `villagers` 循环，不使用行走者/人群空间桶；
  - tick 边界和位置移动不再维护空间桶。
- `experiments/perf/idle-retry-probe.mjs` 新增 `--cacheOff=1`，输出记录 `cacheOff`。
- 只允许在 step 之间切换；测试不得在 tick 执行中途翻转开关。

### 500 人短承压对拍结果

| 场景 | 缓存开启 | 缓存关闭 | 摘要 | 摘要一致 |
| --- | ---: | ---: | --- | --- |
| 默认岗位 500、completeAll、0.5s | 1,055.6ms（本轮环境单次） | 55,332.9ms | `fbcef735a54283db` | 是 |
| 全员就业 500、2s | 2,052.5ms（本轮环境单次） | 7,561.1ms | `1b86b8475b09d776` | 是 |

缓存关闭耗时是完整回退到未优化派工和全量人群扫描的成本，说明缓存/空间桶确实去掉了大部分重复计算，而非改变模拟行为。短承压任务尝试次数在两种模式下完全一致。

## 2. 真实夹具动作序列对拍测试

新增 `tests/dispatch-cache-parity.mjs`（约 1 秒）：

- 使用同一 seed 37 建立两份完全相同夹具（24 居民、住宅、采集、林业、伐木、矿场、铁匠铺、水磨、面包房、仓库、粮仓、市集、贸易站、两块农田），一份缓存开启、一份缓存关闭。
- 每个检查点比较完整存档（去掉 `savedAt`/`world.id`）、`api.observe()` 与 live 居民/地面批次快照。
- 已覆盖：
  - 初始 1 秒派工与路径移动（任务候选板、角色人数、空间桶）；
  - 面包房暂停、推进、恢复、再推进（岗位与生产候选）；
  - 贸易站 `stone_to_wood` 非食物成交（`resources.stone` 直接扣减、`resources.wood` 直接增加；推进后继续对拍）；
  - 移除活树后继续派工（森林候选缓存失效）；
  - 伐木场停用并拆除后继续推进（建筑列表与岗位候选）；
  - 新增居民后继续推进（角色人数与空间桶更新）；
  - 存读档后继续推进（缓存不落盘、读档重建）；
  - 把季节时间推到秋末后跨入冬季，触发季节切换/清作物/森林生长后再推进。

同时在 `src/23-trade.js` 的 `tradeExecute` 写入资源前增加 `markDispatchDirty()` 作为防御性失效点；当前贸易在 tick 外执行，但未来若进入派工 tick 或增加回调不会读到旧库存投影。

运行方式：

```bash
node build.mjs
node tests/dispatch-cache-parity.mjs
# 输出：PASS DC1 真实夹具动作序列缓存开关逐检查点对拍
```

## 3. 500 人连续 30 游戏秒检查

短承压中的“稳态”会随时间漂移，30 秒连续运行暴露了新问题：

| 场景（500 人） | 总耗时 | 首次 tick | p95 tick | 平均 tick | 第 30 游戏秒 / 20 ticks | 终态 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 默认岗位、completeAll | 16,392.4ms | 700.6ms | 32.3ms | 27.3ms | 906.2ms（约 45.3ms/tick） | 365 idle、87 groundLots、pop 501 |
| 全员就业（无 completeAll） | 11,007.0ms | 1,528.3ms | 25.6ms | 18.3ms | 447.9ms（约 22.4ms/tick） | 52 idle、92 groundLots、pop 501 |

默认岗位每游戏秒耗时从第 2 秒约 335ms 上升到第 30 秒约 906ms；全员就业从第 2 秒约 262ms 上升到约 448ms。30 秒 profile 自耗前列：

- `stepVillagersImpl` 1,928.6ms
- `productionQueueImpl` 1,000.0ms
- `storageCanStoreLot` 956.7ms
- `granaries` 573.9ms
- `storageGlobalRoomForLot` 561.6ms
- `storageLocalRoom` 489.3ms
- `yieldToTraffic` 430.1ms
- `storageRoom` 423.5ms
- `moveAlongPath` 372.6ms
- `memoDispatchRead` 362.5ms
- `marketCoverage` 353.1ms
- `forageUsedByCell` 280.9ms

判断：短承压 0.5～2 秒的 21.4ms / 11.9ms 稳态数字不能外推到 30 秒；随 `groundLots` 增多，取货/仓储可存性查询、生产任务候选和缓存失效重建逐步成为主成本。默认岗位 30 秒末已接近 50ms/tick 实时预算，但仍未超出；p95 32.3ms。下一步应先按“任务候选/缓存失效频率”和“groundLots 仓储检查”拆分，而不是继续调空间桶。

## 4. 1000 人测试夹具限制

尝试用现有 `idle-retry-probe` 的 64×64 合成场景测 1000 人时发现夹具先放住宅再放岗位建筑：316 栋 2×2 住宅已占满全部可用 2×2 格位，之后所有岗位建筑均放置失败（`gather/lumber/...` 均为 0，`defaultJobSlots=0`），1000 人全部 idle、40,000 次派工尝试全部失败（2 秒 645ms 只是空转查询，不代表 1000 人就业压力）。在修复夹具的建造顺序或提供更高容量/更大住宅布局前，不应把该结果当作 1000 人性能曲线。

## 5. 仍未覆盖 / 风险

- `resident death` 当前游戏没有独立村民死亡入口；对拍覆盖了新增居民与读档，未覆盖死亡移除（若未来加入需新增对拍）。
- 贸易/市场仅在 tick 外合法动作下对拍；缓存关闭模式用于以后接入新经济功能时逐检查点对拍，但仍需开发者在新功能写入路径调用 `markDispatchDirty()` 或保持操作在 tick 外。
- 对拍测试未纳入 `tools/test-matrix.json` 的 quick 组；如需接入门禁需按项目测试治理单独评估耗时和分组。
- 30 秒漂移的根因仅根据热点和终态数量定位到仓储/任务候选方向，尚未做逐调用计数和失效频率分析。
