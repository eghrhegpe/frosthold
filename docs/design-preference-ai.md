# 建筑设计偏好 AI 实验（独立实验，不改 GameAPI / 规则 / 默认策略）

> 此历史布局偏好实验沿用富库存策略；保持原报告与阈值。当前零库存增长基准见 [阶段验收](staged-growth-checkpoints.md)，不要拿下列五年结果判断新局。

## 做了什么

新增一个只影响“在合法位置里建哪里”的偏好层，经营决策仍由 `experiments/adaptive-village-policy.mjs` 负责：

- `experiments/design-preference-ai.mjs`
  - `DESIGN_PROFILES`：`neutral`、`compact`、`commons`、`homestead` 四套显式权重配置。
  - 从公开 `observe()` 的建筑分布提取可解释特征：距中心/议事厅/住宅/仓/生产建筑关系、同类聚集、间距、住宅与作坊缓冲区。
  - `withDesignPreference(api, profile)`：只代理 `api.sites(type, limit)`，先取更多合法候选（默认前 96 个），按偏好重排后返回原 limit 个；`plot` 保持原顺序；不碰 `execute`、资源、成本或规则。所有动作仍由原策略经 GameAPI 发出。
- `experiments/design-preference-eval.mjs`
  - 并行跑多 profile × 多 seed 的真实合法对局，汇总合法性契约结果与布局指标。
- `experiments/legal-free-strategy.mjs`
  - 增加可选 `--profile=<neutral|compact|commons|homestead>`，默认 `neutral` 保持原行为；receipt 增加 `designProfile` 与被偏好排序的候选记录 `designRankings`。

## 可复现运行方式

```bash
node build.mjs

# 单局（例如 compact，3 年）
node experiments/legal-free-strategy.mjs --seed=37 --years=3 --profile=compact --out=/tmp/design.json

# 四个 profile × 三个真实 seed 的五年对照
node experiments/design-preference-eval.mjs \
  --profiles=neutral,compact,commons,homestead \
  --seeds=37,11,23 --years=5 --parallel=4 \
  --out=/tmp/design-preference-eval-5y.json
```

## 实测结果（五年，seed 37/11/23）

| profile | 合法契约 ok | 均人口 | 均粮食 | 均工具 | 最近邻建筑均距 | 住宅到最近作坊均距 | 建筑到中心均半径 | 平均动作数 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| neutral | 3/3 | 9 | 233.63 | 10.33 | 2.60 | 2.00 | 4.84 | 18.00 |
| compact | 3/3 | 8 | 309.47 | 9.00 | 2.54 | 2.71 | 4.47 | 16.33 |
| commons | 3/3 | 8 | 330.81 | 9.00 | 3.24 | 3.79 | 4.37 | 16.00 |
| homestead | 3/3 | 8 | 338.33 | 9.33 | 4.24 | 4.87 | 5.64 | 13.00 |

- 三个 seed 全部通过合法开局契约：生存、工具产业、最后完整年人口目标均满足；无动作被拒绝。
- 偏好方向与布局指标一致：`compact → commons → homestead` 的最近邻间距与住宅/作坊分离度单调增大；`homestead` 明显更分散，`compact` 更紧凑；`neutral` 保持原 GameAPI 顺序。
- 验证命令：
  - `node tests/legal-free-contract.mjs`：`LEGAL FREE CONTRACTS 6/6`
  - `node experiments/legal-free-strategy.mjs --seed=37 --years=3 --profile=compact --plan`

## 当前边界

- 目前偏好特征只使用公开 GameAPI 能读到的建筑位置关系；水域/森林/道路临接、朝向和对称性尚未进入特征，因为这些地形数据不在当前 `observe()` 输出里。后续如需“临水/依林/沿街”偏好，应先从公开视图提供只读布局事实，再扩特征，不把地形判断塞进生产规则。
- 偏好层只重排合法候选，不会决定“建什么”；如果以后要让偏好影响建筑类型选择或整体街区规划，应在经营策略层做第二期实验，不要改 GameAPI 或 golden。
- `plots` 有意不参与偏好排序，避免破坏农田邻接与经营效率；如要做田园布局偏好，需单独设计并验证。
- 所有测试均为实验脚本，未接入默认门禁；默认 `neutral` 路径不改变既有行为。
