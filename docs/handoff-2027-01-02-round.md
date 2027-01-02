# 交接说明：2027-01-02 寻路调用来源 / 搜索工作区 / 高密度路线（Frosthold）

这份说明假设你明天打开仓库时什么都不记得，照命令即可复现本轮三个专项；所有新脚本都只做实验/只读诊断，**没有修改 `src/` 生产规则**。所有实验均在合并了 `origin/main`（`3e81b9b`，含供热修复等上游改动）并重新 `node build.mjs` 后的 91 模块构建上重跑。

## 1. 环境与第一步

```bash
cd /home/user/frontier-tool-model
git fetch origin
git status --short
node build.mjs
```

- 仓库路径：`/home/user/frontier-tool-model`；分支 `feature/industrial-warehouse-v1`，远端 `origin/main`。
- 本轮产物在 `docs/`、`experiments/`、`experiments/fixtures/`，不涉及生产 HTML 规则变更。
- 旧的高密度 `experiments/fixtures/legal-growth-77-highdensity/result.json` 是严格日历年终止修正前的结果，保留作历史证据，**不要**把它当作“满员后 3 个完整年度”结论；`experiments/legal-growth-77-highdensity.mjs` 已改为满员跨 3 个日历年边界才停止。

## 2. 三个专项怎么复现

### A. F3 寻路调用来源与重复率（约 23 秒）

```bash
node experiments/perf/f3-path-callers.mjs --seconds=20 \
  --out=experiments/fixtures/perf-f3-path-callers/summary.json
```

读结果：`experiments/fixtures/perf-f3-path-callers/summary.json` 的 `probe` 字段。核心数字：57,811 次 `findPath` 中 57,664 次来自 `pickupRoute < offerPickupScan < offerPickup`，仅 147 次闲逛；唯一精确查询 324 个，重复率 99.44%；`reserveLot` 仅 21 成功 / 57,643 失败（全部 `food:unclaimed`，对应 `stockpileApproach` 返回 null）；路径最终采用率 0.036%。报告：`docs/perf-f3-path-callers-2027-01-02.md`。

### B. F3 搜索工作区与紧凑堆（8 次 20 秒窗口，每次约 18–21 秒）

```bash
# 无探针计时（4 个臂）
for v in baseline workspace heap 'workspace+heap'; do
  node experiments/perf/f3-search-opt.mjs --variant=$v --probe=off --seconds=20 \
    --out=experiments/fixtures/perf-f3-search-opt/$v-off.json
done
# 有探针计数与行为对照（4 个臂）
for v in baseline workspace heap 'workspace+heap'; do
  node experiments/perf/f3-search-opt.mjs --variant=$v --probe=on --seconds=20 \
    --out=experiments/fixtures/perf-f3-search-opt/$v-on.json
done
```

读结果：`experiments/fixtures/perf-f3-search-opt/*.json`。核心：无探针 `advance` baseline 20.40s / workspace 20.81s / heap 17.13s / workspace+heap 17.12s；四臂 `snapshotSHA`、`stateDigest`、全部 probe 计数一致。报告：`docs/perf-f3-search-opt-2027-01-02.md`。注意：热状态必须放在 IIFE 闭包；顶层 `var` 在 Node `vm.Script` 会变成全局属性查找，第一版因此严重变慢（已修正并保留说明）。脚本只在内存改源码，不修改 `src/`。

### C. 高密度公寓与贸易路线只读核查（约 2 秒）

```bash
node experiments/highdensity-routes-probe.mjs \
  --out=experiments/fixtures/highdensity-routes-probe/summary.json
```

读结果：`summary.json` 的 `saves.start77` / `saves.highdensity89` / `theory`。核心：77 存档石料 49，只采用 `upgradeHouse` 的 89 人是该策略上限；公寓机制存在，77→101 床理论最低 72 石（缺口 23 石，非旧 47 石），49 石内理论最高 91 床；89 存档石料 1，到 101 还需 3 座公寓 30 石（缺口 29 石）；两存档 `sites('stonePit')=sites('tradingPost')=0`，旧旅商不换石，GameAPI 无 `trade` 动作。报告：`docs/legal-highdensity-routes-2027-01-02.md`；旧高密度报告口径修正：`docs/legal-highdensity-77-89-2027-01-02.md`。

## 3. 验证命令

```bash
node tools/research-index-check.mjs
node tools/test-plan.mjs quick   # 约 105 秒；本轮未改 src/，但按项目门禁跑一遍
```

## 4. 关键边界与未解决风险

- A 的 `findPath` 探针捕获调用栈会增加绝对耗时；调用计数、重复率、认领数不受影响。`stockpileApproach` 返回 null 的具体子原因（站位占用/仓容/可达性）未细分。
- B 是单存档、单 20 秒窗口、单次运行；紧凑堆只替换 `findPath`，`reachableApproachPruned` 仍用对象堆与 `Map/Set`；未改生产实现。
- C 是只读静态核查，未实跑 77→91 或公寓施工；没有验证拆除腾挪、公寓施工时长/可达性；GameAPI 没有贸易成交动作，纯公开 GameAPI 合法经营实验无法调用贸易站。
- 下一步优先级：先修 A 的调用顺序浪费（在算 A* 前确认 `stockpileApproach` 可交付性，再考虑搜索常数或路径复用）；C 若要突破 89 人，先做“合法拆除腾出 3×3 贸易站/2×2 采石场”或公寓短窗口合法性对照，不要直接跑长稳定性实验。
