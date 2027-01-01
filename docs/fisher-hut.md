# 渔夫小屋（fisher）— 水域食物建筑切片

## 结论

Frosthold 原先只有**水磨**需要邻水，没有真正的“水域食物建筑”；采集小屋与狩猎小屋分别覆盖森林/鹿群，Banished 对照里的渔码头一直没有落地。本轮补了最小可用切片：**渔夫小屋（fisher）**。

## 规则

- 建筑：`buildingDefs.fisher`，2×2，1 岗位，成本 12 木材。
- 选址：`p2.placeRules.fisher` 要求占地至少有一个正交相邻的水域格（与 `mill` 的邻水思路一致，但逻辑独立挂在 fisher 的 placeRule 上）。建筑仍占陆地，不占水域格，不改 `SPACE_RULES`。
- 生产：`p2.jobs.fisher` 每周期基础产出 2 蛋白，走统一即食账本 `p2.food` 的 `protein` 品类；不消耗鹿群/森林配额，不产皮革；工时走 `toolSpeedWorkInterval`，工具只缩短工时，不放大小麦/肉类产量口径。
- 存档：不新增资源字段，沿用通用建筑存档；模型通过 `src/buildings/production/fisher.js` 注册，读档可直接恢复。
- UI：建造页与生产页自动出现渔夫小屋；底部建造条增加按钮；总览追加“渔夫小屋 · 已完工 X 座 · 蛋白 Y”（只读展示，不改既有总览行）。
- 教学：`48-first-30.js` 的 `lessonReceipt` 不把 fisher 产出误记入森林/水磨收成。

## 文件

- `src/14c-p2-fisher.js`：建筑定义、邻水选址规则、生产工种、蛋白品类接线、UI 注册。
- `src/buildings/production/fisher.js`：渔夫小屋模型（木桩平台 + 主棚 + 晒鱼架 + 小船）。
- `tests/verify_fisher.mjs`：独立 node 契约验证（12 项）。
- `tests/core.mjs`：T12.8 正式建筑模型列表从 21 类更新为 22 类（加入 fisher）。

## 验证

```bash
node build.mjs
node tests/verify_fisher.mjs
```

结果：`FISHER CONTRACTS 12/12`（定义/模型/UI、邻水选址正反例、真实完工后蛋白入账、不产皮革、存读档保留）。

同轮复跑（干净 worktree，基线 `2ca83ab` + 本切片）：

- `node tests/game-api.mjs`：`GAME-API: 23 passed`
- `node tests/economy-conservation.mjs --quick`：`70/70 passed`
- `node tests/core.mjs`：`523/524 passed`；唯一失败 `T12.13 未登记变体存档…` 报的是既有的“存档人口与居民记录不一致”校验顺序问题，与本切片无关。

## 边界

- 渔获目前是稳定基础产出，没有单独鱼群/枯竭/季节衰减；若要做渔业资源管理，应另立独立实验，先定渔场承载与恢复规则，不把规则塞进 UI。
- 目前只支持“陆地邻水”建小屋，不支持直接占水的栈桥/码头；若以后放开占水，需要同步改 `SPACE_RULES`、寻路、存档与旧档诊断。
- 设计偏好 AI 尚未读取水域邻接特征；`observe()` 目前没有地形信息，后续要支持“临水偏好”应先通过公开只读布局视图补事实，再扩 `experiments/design-preference-ai.mjs`。
