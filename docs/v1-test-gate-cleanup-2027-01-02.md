# V1 遗留测试门禁清理与建筑入口对拍补充

日期：2027-01-02  
基线：`d80e3d2`（含 `6622fa3` 移除 V1 材料运行、`e65f9e3` 成本契约归并、`9e25506` 配方断言统一读取 BALANCE、`149e54c` job board 性能改动、`9139b58` 集材/粮仓可视化、`faca096` 移除恒真 shim、`d80e3d2` T9.1 等待岗位释放）

## 问题

用户审查指出 V1 移除后剩余四项测试不应机械迁移：

1. `tests/game-api-ai-contracts.mjs` 仍通过 `legacyMaterialFixture: true` 启动旧材料世界，当前 `experiments/game-api.mjs` 已明确拒绝该夹具。
2. `tests/zero-start.mjs` 仍用旧的 5 参数 `generateWorldTerrain(seed,22,22,2,1)`；此外首日旧库存夹具和旧水磨退款断言仍按 V1 语义检查。
3. `experiments/material-price-model.mjs` 仍假设 V1→V2 价格换算，被 `tests/test-plan.mjs` 当作正式价格门禁执行。
4. BA8 的旧排序对拍只覆盖普通地图通行与 `preferencePenalty`，未覆盖 `reachableApproach` 的 `site` 与 `accept` 参数组合。

## 改法

- `tests/zero-start.mjs`
  - `generateWorldTerrain` 改用当前 4 参数签名，分别验证 frontierVersion 0 与 1 的世界生成结果一致。
  - 保存兼容夹具改用当前严格零库存 `bootGame(719)`。
  - 旧水磨退款检查改为当前 V2 契约：带 `millReadyAt`/`millOn` 的旧标记被拒绝，不发放 8 石/48 木，资源保持 0。
  - 保留 13 项新世界零库存、初营地唯一性、饥荒宽限、历史 frontier 世界、坏存档拒绝断言，全部 13/13 通过。
- `tests/game-api-ai-contracts.mjs`
  - 删除 `legacyMaterialFixture` 包装，直接使用当前 `bootGame` 严格开局。
  - 新增 `seedBuilding(sim,type)` 显式完成建筑夹具；AC2 管理动作先种田地和护林小屋；AC4 成熟树清障契约先种护林小屋；AC5/AC6 显式给足测试资金；AC8 显式种民居、粮仓和护林小屋；AC9 完成起始议事厅并在需要成熟作物时种 3×3 田地；AC10/AC11 保持各自资金夹具。
  - AC4 不再硬编码每棵成树 2 木：通过 `experiments/game-api.mjs` 暴露的 `CLEAR_TREE_WOOD` 读取当前出材单位，清障报价和落地产出都按真实常量断言。
  - 11/11 通过。
- 历史价格研究归档
  - `git mv experiments/material-price-model.mjs docs/archive/material-price-model-v1-v2.mjs`，文件头注明历史归档、不再属于当前价格契约。
  - 从 `tests/test-plan.mjs` 的 `scripts` 列表、实时执行和 `price.kind/rows/trade` 断言中移除；从 `tools/test-matrix.json` 的 selector `cacheInputs` 和路径匹配规则中移除 `material-price-model`。
  - `docs/material-unit-price-migration.md` 顶部注明 V1→V2 迁移已归档，命令改为归档路径并说明不再作为门禁。
- `tests/test-plan.mjs` / `tools/test-matrix.json`
  - 为 `balance-contracts.mjs` 的 selector 映射补上真实直接消费者 `industry-graph` 和 `production-readiness`，并更新对应 `allGroups([balance])` 期望顺序。
  - 反向消费者检查排除 `ui-copy-contract.mjs`（它是 core T12.3m 使用的纯导出的 UI 文案夹具，不是可独立运行的测试组）。
  - 同步修正上游 `faca096` 移除恒真 shim 后两个独立 oracle 夹具：`tests/zero-frontier-accounting.mjs` 中劈柴产量按 V2 固定 8（不再把 1.05 倍率当作正例，改为负控），清石源夹具改为按 `rockRemaining` 每次清 1 单位，保持 30 项 oracle 契约计数不变。
  - `tests/test-plan.mjs` 67/67 通过。
- `tests/building-access.mjs`
  - BA8 的参考旧排序实现补齐 `site` 与 `accept` 参数；增加 4 个针对性对拍：`site` 内部候选、`site` 混合候选 + `accept`、带权 `site` 混合 + `accept`、`accept` 全拒绝。仍为 8/8。

## 实测结果

当前构建：87 模块，1,083,592 字节（`node build.mjs --check` OK）。

| 命令 | 结果 |
| --- | --- |
| `node tests/zero-start.mjs` | 13/13 |
| `node tests/game-api-ai-contracts.mjs` | 11/11 |
| `node tests/test-plan.mjs` | 67/67 |
| `node tests/economy-conservation.mjs --quick` | 70/70（当前上游已把 VM 导出改为 `entityMaterialsEnabled:()=>true`，无额外 V1 分支） |
| `node tests/building-access.mjs` | 8/8 |
| `node tests/game-api.mjs` | 23/23 |
| `node tests/ai-view.mjs` | 6/6 |
| `node tests/warehouse-prototype.mjs` | 通过 |
| `node tests/core.mjs --parallel-core` | 523/523（421 次新启动模拟，109 秒） |

## 重点审查

- `tests/game-api-ai-contracts.mjs` 的 `seedBuilding` 直接 `seedBuild` 生成已完成建筑，只用于 API 契约夹具；AC9 直接完成起始议事厅蓝图，不改变生产存档/施工流程。
- `tests/zero-start.mjs` 不再检查已删除的 V1 水磨退款；旧存档带 `millReadyAt` 时应被 V2 校验拒绝并保持零库存。
- `tools/test-matrix.json` 只是 selector 映射；`balance-contracts` 变更现在会连带选择 `industry-graph` 与 `production-readiness`，避免真实消费者漏测。
- `docs/archive/material-price-model-v1-v2.mjs` 保留源码作历史溯源，不再被任何默认门禁执行；`docs/material-unit-price-migration.md` 仍保留历史设计与正式 v2 记录。

## 未解决风险

- 上游 `d80e3d2` 通过让 T9.1 等待采矿岗位释放修正了该用例；当前 core 523/523 通过，但采矿清石后岗位释放的延迟仍值得在后续性能/调度审查中留意。
- P1 经营机制研究（职业活动中心、护林小屋本地集材/工业仓储、水磨冬夏与最近粮仓、起始森林生态余量）尚未开始；本轮只完成 P0 清理并补了 BA8 的少量 `site`/`accept` 对拍。
