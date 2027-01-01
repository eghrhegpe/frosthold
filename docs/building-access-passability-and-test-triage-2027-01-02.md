# 建筑入口通行事实统一、可达寻路堆化与 GameAPI 测试夹具迁移

日期：2027-01-02  
基于：`b5d10dc`，已 rebase 到 `e65f9e3`（含 `6622fa3` 移除 V1 材料运行与默认 core 门禁拆分、`e65f9e3` 测试契约归并）

## 问题

用户审查 `b5d10dc` 后指出三处语义边界：

1. `buildingAccessBlockedReason` 独立判断岩石/水域/建筑占用，和 `walkable` 的布尔判断是两套逻辑，未来新增桥梁、施工区或通道规则时可能分叉。
2. `reachableApproach` 每轮弹出节点前都对开放列表 `sort`，大地图多目标查询存在 O(N log N) 的重复排序开销。
3. `tests/game-api.mjs` 仍保留旧的非零库存开局断言（首日 86 粮、11 栋建筑、7 木等）。当前严格边疆开局是零库存 + 仅议事厅蓝图，导致 14 项既有失败；`tests/ai-view.mjs` 同样假设开局已有田地和足额木材，被 `api` 测试组带入失败。

本轮不引入装卸工位排队或工位容量限制。`workSpots()` 与运输入口竞争、模型访问点吸附为多个站位格的问题保留为后续 P6 设计边界。

## 改法

### 1. 通行事实与阻挡原因共用一个入口

`src/40-pathfinding.js` 新增 `walkBlockReason(x, z)`，统一返回 `outside_map` / `rock` / `water` / `occupied` / `''`：

- `walkable(x, z)` 直接返回 `!walkBlockReason(x, z)`；
- `src/10b-building-access.js` 的 `buildingAccessBlockedReason` 委托同一个函数；
- 入口预览的 `blockedReason`、纯事实的 `walkable` 与实际寻路的可通行判断现在来自同一份底层判断。

### 2. `reachableApproach` 改用稳定二叉堆

`pathOpenQueue(scoreKey='f')` 支持按 `f` 或 `g` 排序并保留插入顺序，`reachableApproach` 改用 `pathOpenQueue('g')`，不再每轮 `open.sort`：

- 同分节点按插入顺序出队，与旧的稳定排序逐字节等价；
- 提前终止条件继续使用 `open.peek().g > best.score + 1e-12`，数学前提仍是 `extraCostOf` 非负；
- A* 的 `findPath` 继续使用默认 `'f'` 堆，行为不变。

### 3. 迁移 GameAPI / AI View 测试到严格边疆夹具

`tests/game-api.mjs` 不再依赖旧开局库存：

- 期望开局从「86 粮、5 容量、11 栋建筑」改为「0 粮、0 容量（议事厅蓝图未完工）、5 名居民、1 栋议事厅蓝图」。
- 需要验证生产/管理动作的用例显式注入资源或夹具建筑，并保留真实规则：例如 `seedCompleted` 生成已完工田地/护林小屋/民居，`unlockTestWorld` 只提供资金，`GA5` 额外生成居民以测试 `resident_guard`。
- `GA17` 只豁免世界初始化时创建议事厅蓝图的那条 `placeBuilding('hall', ...)`，不豁免玩家 UI 写操作。
- `GA19` 用 `woodcutter`（4 木）验证批内部分缺料；`GA20` 用真实已完工采集/护林小屋推进 220 秒生成地面批次，再把可用木材设为 8 验证两座劈柴场后缺料且 `buildArea` 与逐格 `build` 失败码一致。
- `GA22` 在零库存首局用首个免木采集营地验证 CLI 反向矩形展开与顺序部分成功（1 成功 / 8 缺料），再用 `plot` 全失败确认不写动作账本，最后解锁木材验证 `buildingType` 别名。
- `tests/ai-view.mjs` 同样补充已完工议事厅/田地夹具；`experiments/ai-view.mjs --check` 对零田开局使用可选计数。

`tools/test-plan.mjs` 的 building-access 回执更新为 BA1–BA8 与 `8/8`。

## 实际结果

运行环境为当前工作树（已 rebase 到 `e65f9e3`，V1 材料运行已移除，`materialVersion=2`、`frontierVersion=1`），严格零库存新世界开局；涉及建设的用例使用上述显式夹具，不是对完整经济规则的验证。上游 V1 移除把默认 core 门禁改为跳过 T6.1/T6.2/T6.4 长期策略，因此 core 数量从 rebase 前的 527 变为 523。

| 命令 | 结果 |
| --- | --- |
| `node build.mjs --check` | 通过，87 模块，1,073,324 字节 |
| `node tests/building-access.mjs` | 8/8（新增 BA8） |
| `node experiments/access-point-selftest.mjs` | 7/7 |
| `node tests/warehouse-prototype.mjs` | 通过（修复其 runtime patch 残留的 `entityMaterialsEnabled()` 守卫后） |
| `node tests/game-api.mjs` | 23/23（此前 14 项夹具性失败已清零） |
| `node tests/ai-view.mjs` | 6/6 |
| `node experiments/ai-view.mjs --check` | AI-VIEW CHECK OK |
| `node tests/path-priority.mjs` | 3/3 |
| `node tests/site-spatial-facts.mjs` | 3/3 |
| `node tests/design-duel.mjs` | 6/6 |
| `node tests/core.mjs --parallel-core` | 523/523（421 次新启动模拟，89 秒） |
| 短访问实验与干净 `b5d10dc` 基线对比 | 逐字节一致（rebase 到 `d573acf` 后复测仍一致） |

### Rebase 后确认的上游既有失败（非本提交引入）

以下四项在干净 `origin/main`（`d573acf`）上单独复现同样失败；`e65f9e3` 只改了测试契约清单，四项失败仍在，来自 `6622fa3` 移除 V1 材料运行后遗留的测试/实验夹具失配；本提交未混入这轮 V1 迁移：

- `tests/game-api-ai-contracts.mjs`：仍传入已被拒绝的 `legacyMaterialFixture: true`；
- `tests/zero-start.mjs`：仍用旧 5 参数调用 `generateWorldTerrain(seed,22,22,2,1)`，第 4 参现为 `frontierVersion`；
- `tests/economy-conservation.mjs`：VM 导出仍引用已删除的 `entityMaterialsEnabled`；
- `tests/test-plan.mjs`：运行 `experiments/material-price-model.mjs` 时，该实验仍假设 V1→V2 价格换算，触发 `bakery live D vs approved research price`。

`tests/warehouse-prototype.mjs` 的 `entityMaterialsEnabled is not defined` 也来自同一上游提交；因为本报告将它列入本轮验证且修复仅为实验 patch 删除已恒真的 V1 守卫，已一并处理。

可达寻路性能对比（36×36 最大地图，交替热身，输出一致）：

- 120 次随机步行者/候选点查询（8 候选）：旧排序 42.8 ms，新堆 36.0 ms，约 **1.19×**；
- 30 次对边远距离混合偏好查询（6 候选）：旧排序 47.9 ms，新堆 37.8 ms，约 **1.27×**；
- 两轮基准均验证结果 JSON 与旧实现完全一致；`tests/building-access.mjs` BA8 还在 seed11 与 36×36 两张地图各 24 次随机权重查询上做了精确对拍。

### GA20/GA22 归因结论

- 14 项失败全部来自旧非零库存开局断言或旧初始建筑布局，不是本轮入口/寻路改动引入的生产缺陷。
- 迁移后 `tests/game-api.mjs` 23/23 通过，未通过放宽断言或修改生产规则「伪装通过」；只把测试夹具改成当前严格边疆 + 显式资金/建筑夹具。
- `GA17` 的唯一豁免是启动代码创建议事厅蓝图，且用精确正则限制，不豁免其它玩家操作。

## 重点审查

- `src/40-pathfinding.js`：`walkBlockReason` 是唯一通行判断来源；`pathOpenQueue('g')` 的同分顺序必须保持稳定，若未来改变堆比较器必须同步 `BA8` 对拍。
- `tests/game-api.mjs`：`seedCompleted` 直接置完工用于 API 契约测试，不覆盖真实施工流程；`midgameWorld` 用 220 秒推进生成地面批次，验证的是 `buildArea` 与逐格 `build` 的等价性，不是长期经济结果。
- `tests/ai-view.mjs`：新增的 `completedFixture` 只为压缩视图和动作目录提供已完工田地和资金，不改变 `experiments/ai-view.mjs` 的观察字段。

## 未解决风险与下一步

- `workSpots()` 仍主要记录工作/去工位状态，没有统一包含 `return`、`toSupply` 等运输状态；两个运货居民仍可能选择同一入口。本轮未把工位占用改造成装卸容量限制，留待 P6 短实验判断。
- 一个模型访问点吸附出两个入口格仍是现状；若引入装卸吞吐量，需要区分物理入口、可交互站位和并行服务容量。
- P4 工业仓库正式化、P5 按真实建筑功能声明入口、P6 装卸工位竞争实验尚未实施。
- `docs/tool-economics-l0.md` 中曾记录 GameAPI 旧夹具失败的段落属于历史报告，本轮未改写；以本报告和当前 `tests/game-api.mjs` 23/23 为准。
- 上游 `6622fa3` 移除 V1 后仍有 4 项测试/实验夹具失败（`tests/game-api-ai-contracts.mjs`、`tests/zero-start.mjs`、`tests/economy-conservation.mjs`、`tests/test-plan.mjs` 中的 `material-price-model`）；已在干净 `origin/main` 上复核为既有问题，需在 V1 迁移专项中修复或迁移，不应与本轮建筑入口改动混在一起。

## 复现

```bash
cd /home/user/frosthold
node build.mjs
node tests/building-access.mjs
node tests/game-api.mjs
node tests/warehouse-prototype.mjs
node tests/ai-view.mjs
node experiments/ai-view.mjs --check
node tests/path-priority.mjs
node tests/core.mjs --parallel-core
node experiments/access-short-experiment.mjs --out=/tmp/access-short.json
```

上面 4 项上游既有失败不在本轮收敛命令内；修复 V1 迁移后再把 `tests/game-api-ai-contracts.mjs`、`tests/zero-start.mjs`、`tests/economy-conservation.mjs --quick`、`tests/test-plan.mjs` 加回复现清单。
