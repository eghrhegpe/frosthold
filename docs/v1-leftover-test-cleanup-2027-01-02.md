# V1 材料经济残留测试清理（quick 门禁转绿）

日期：2027-01-02
基线：`520cb5d`（快进合并远端 main 后本地验证）
约束：只改测试与门禁工具，不改 `src/` 游戏源码，不重新引入 V1 材料经济。

## 问题

`6622fa3` 移除 V1 材料运行后，`node tools/test-plan.mjs quick` 仍有 5 个组失败，共 8 条命令。逐条排查后分为四类：

1. **门禁计数过时（测试本身全绿，3 条）**：上游扩充了用例数，但 `tools/test-plan.mjs` 的 `resultOK` 摘要正则仍是旧计数，把全绿输出误判为失败。
   - `tests/balance-contracts.mjs`：9/9 → 实际 10/10（B10 新增）。
   - `tests/heating-fuel.mjs`：6/6 → 实际 8/8（H7/H8 新增）。
   - `tests/building-access.mjs`：8/8 → 实际 9/9（BA9 围死保护新增）。
2. **仍启动 `legacyMaterialFixture` 的过时用例（game-api 已硬拒绝，4 条命令 + 2 条非 quick 引用）**：
   - `tests/housing-info.mjs` HFI4（旧材料 CTA 报价）、`tests/stone-road.mjs` R3（旧材料石路报价/退款）、
     `experiments/stone-road-strategy-experiment.mjs` 的 `legacyV1` 报价臂、`tests/arena.mjs` 两处 `[true,...]` 旧世界臂、
     `tests/road-upgrade.mjs` U2/U5（不在矩阵中，但直接运行同样崩溃）。
3. **被正式实现取代的原型自测**：`experiments/access-point-selftest.mjs` 验证 A/B/C 三模式接入点原型；
   方向性入口已在 `src/10b-building-access.js`/`src/40-pathfinding.js` 正式落地并由 `tests/building-access.mjs`（BA7–BA9）覆盖，
   原型 patch 与重写后的寻路漂移导致 B 模式断言失败。
4. **lesson30 契约与 core 默认夹具漂移**：`tests/core.mjs` 默认 boot 切到历史前沿旧布局夹具（开局自带 7 木等材料），
   而 `experiments/first-30.mjs` 的 contracts 断言零库存新世界，`7 !== 0` 必然失败。

## 改法

- `tools/test-plan.mjs`：三个摘要正则更新为当前实际计数；删除 access-point-selftest 门禁分支；
  housing-info 期望行更新为 `HFI1..HFI5` 与 `HOUSING-INFO 5/5`。
- `tests/housing-info.mjs`：删除 legacy 循环臂；HFI5/HFI6 顺位改为 HFI4/HFI5（外部无按号引用，已 grep 确认）。
- `tests/stone-road.mjs`：删除 R3 旧材料用例，剩余 5 项；标签保留原编号（R4–R6），无门禁按号校验。
- `experiments/stone-road-strategy-experiment.mjs`：`materialPrices` 只保留 `materialV2` 臂，payload 其余字段不变。
- `tests/arena.mjs`：两处循环去掉旧世界臂；相应 pass 标签改为 V2 表述。AR 计数不变。
- `tests/road-upgrade.mjs`：删除 U2/U5 旧材料用例，汇总改为 4/4；升级退料、读档、取消、拆除契约由 U1/U3/U4/U6 在 V2 世界覆盖。
- `tools/test-matrix.json`：building-access 组移除 selftest 命令，selector 路径匹配去掉 `access-point-selftest`。
- 删除 `experiments/access-point-selftest.mjs`（保留 `access-point-patch.mjs` 供历史研究脚本使用）。
- `experiments/first-30.mjs`：contracts 改为显式新世界 search 启动（`?new=1&seed=11&first30=1`），
  与其断言的零库存 lesson/challenge 解耦语义一致；`tests/core.mjs` 其余历史夹具行为不变。

## 实测结果

| 命令 | 结果 |
| --- | --- |
| `node tests/housing-info.mjs` | 5/5 |
| `node tests/stone-road.mjs` | 5/5 |
| `node tests/road-upgrade.mjs` | 4/4 |
| `node tests/arena.mjs` | 10/10 |
| `node tests/core.mjs --lesson30` | lesson30 OK |
| `node experiments/stone-road-strategy-experiment.mjs` | exit 0，`prices` 仅 `materialV2`，门禁字段齐全 |
| `node tests/test-plan.mjs` | 68/68 |
| `node tools/test-plan.mjs quick` | failed 0（exit 0） |

### 合并上游 `origin/main`（F3 地形等 13 个提交）后复测

合并冲突仅在 `tools/test-plan.mjs`（access-point-selftest 门禁分支）与 `tests/test-plan.mjs`（B10/H8 夹具），
均已按本清理口径解决；`node tests/test-plan.mjs` 67/67，`node tools/test-plan.mjs quick` 仅剩
`target-projection` 一组失败（`tests/production-target-projection.mjs:30` 恢复快照后 compare 不等）。
该失败在干净 `origin/main` 检出上同样复现（F3 地形版本引入后快照夹具未同步），与本轮测试清理无关。

## 重点审查

- 三条“假失败”只动了 `resultOK` 摘要正则，未放宽为无校验：仍要求全部按号 PASS 行 + 唯一汇总行。
- housing-info 顺位重编号后，自检夹具生成器（`tests/test-plan.mjs:731`）按 1..n 连续编号即可继续拒绝截断/重复回执。
- `experiments/first-30.mjs` contracts 只改 boot 入口（4 处显式 `search`），断言集合未删减；
  新世界零库存由 `tests/zero-start.mjs`（13/13，未改）独立背书。

## 未解决风险

- 上游若继续扩充这三个契约文件的用例数，`resultOK` 计数仍需人工同步；把摘要计数改为按 PASS 行数自动推导更稳，但会削弱“精确行集”防伪能力，本轮不做。
- `tests/road-upgrade.mjs` 不在任何测试组矩阵里（quick/full 均不执行），本轮仅保证其可直接运行；是否纳入矩阵留待上游决定。
