# 产业组与自动依赖推导

> 2027-01-01。产业知识只从现有建筑定义与 `recipe` 自动生成，用于教程与经营建议；不是建筑锁，也不修改生产、经济或存档中的世界事实。

## 1. 数据从哪里来

- 生产配方统一收口在 `buildingDefs[type].recipe`：`inputs`、`outputs`。作业函数、生产目标、建筑输入检查与产业图读取同一份数据，不再各写一套产量常数。
- 耕地/农田的产出由 `cropDefinitions[DEFAULT_CROP_ID]` 派生（`plot`、`farm` → 原粮 6），水磨与议事厅读取现有 `GRAIN_PROCESS` 原粮加工量，其他建筑直接读 `def.recipe`。
- 工具消耗边来自 `p2.baseProductive` / `p2.pages.productionTypes`（扣除 `P2_NO_TOOL_POST_TYPES`），磨损系数为 `1 / P2_TOOL_WEAR_LIMIT`（当前 1/40）。
- 修改某座建筑的 `recipe` 后，下一次 `industry.graph()` / `industry.infer()` 立即反映新关系，无需同步第二份表。定向测试 IG2 把铁匠铺矿石投入 2→7，图中边与 5 件工具缺口的矿石需求（35）同步变化。

实现位于 `src/34-industry.js`，对外只暴露只读查询：

```js
GameAPI.industry.groups()        // [{id:'tools',label:'工具产业',target:'tools',unit:'件'}, ...]
GameAPI.industry.graph()         // {time,groups,resources[],buildings[],edges[],cycles[]}
GameAPI.industry.infer(groupId)  // 默认 'tools'，返回缺口、瓶颈、建议、已满足项与循环记录
```

## 2. 依赖图

节点：

- 资源节点：`tools, ore, wood, food, grain, flour, bread, firewood, leather, clothes, stone`
- 建筑节点：所有带可推导 recipe 的 `buildingDefs`（当前 13 类）

边：

- `kind:'input'`：`资源 → 建筑`（投入配方）
- `kind:'output'`：`建筑 → 资源`（产出配方）
- `kind:'tool_use'`：`tools → 生产建筑`（工具磨损消耗，附带 `wearLimit`）

工具产业相关的当前自动生成子图：

```mermaid
flowchart LR
  lumber[护林小屋] -->|wood 2| wood[(木材)]
  mine[矿场] -->|ore 1| ore[(铁矿石)]
  ore -->|2/件| blacksmith[铁匠铺]
  wood -->|1/件| blacksmith
  blacksmith -->|tools 1| tools[(工具)]
  tools -.->|tool_use 1/40| mine
  tools -.->|tool_use 1/40| lumber
  tools -.->|tool_use 1/40| woodcutter[劈柴场]
  tools -.->|tool_use 1/40| gather[采集小屋]
  tools -.->|tool_use 1/40| stonePit[采石场]
  tools -.->|tool_use 1/40| hunter[狩猎小屋]
```

（图上只展开工具链相关节点；完整图还包括耕地/农田→原粮→水磨/议事厅→面粉→面包房→面包、狩猎→皮革→裁缝铺→成衣、劈柴场→木柴等边。）

循环检测有界（路径长度上限 8、结果去重、最多遍历现存产业组），当前开局图报告：`["tools","ore","tools"]`、`["tools","wood","tools"]`、`["wood","tools","wood"]`。推导遇到已在路径中的资源会记录 `cycles:[{path,via}]` 并停止该分支，不无限递归。

## 3. 反向需求推导与瓶颈分类

`industry.infer(groupId)` 只读当前库存/岗位/目标与地面批次，不改世界。对目标资源缺口递归寻找生产建筑，再分析其投入：

| 状态 | 含义 | 典型建议 |
|---|---|---|
| `building_missing` | 没有任何已建或在建的生产建筑 | `build` |
| `building_pending` | 生产建筑在建、尚未形成产能 | 等待完工（建议沿用上游缺口） |
| `worker_shortage` | 建筑已完工但未派工 | `staff` |
| `target_limit` | 建筑被停用/生产目标或停产线压住岗位 | `enable` / `adjust_target` |
| `capacity_shortage` | 在岗人数对应的单周期产能低于缺口 | `expand` |
| `raw_shortage` | 原料库存不足 | 递归处理上游 |
| `in_transit` | 物理库存足够，但尚在机内/地面批次未入库 | `deliver` |
| `producing` | 岗位与原料具备，正在补产 | 无阻断建议 |
| `sufficient` | 库存已达目标 | 不重复推荐扩建 |

- 已有中央库存足够时，直接记录 `satisfied`，不要求先建上游。例如 `ore:10`、`tools:0` 时只建议建铁匠铺，不再建议建矿场。
- 结果把最上游的结构性瓶颈提升为 `primary`（非目标层的原料缺口/缺建筑优先），其余细节保留在 `bottlenecks` 中。
- 每个产业组都把「资源需求」映射到既有生产目标：工具读 `productionTargets().tools`；木柴读 `productionTargets().firewood`；口粮按人口年需求；成衣按人口缺口。

## 4. 算例（种子 11，新局夹具，实际运行 `GameAPI.industry.infer('tools')`）

**算例 A：空工具产业（wood=200、stone=200、ore=0、tools=0）**

- 状态：`building_missing`，`primary: 缺少生产工具的建筑：铁匠铺。`
- 递归发现矿场也缺失：`bottlenecks` 包含 `building_missing blacksmith`、`building_missing mine`；`recommendations` 为 `build blacksmith` + `build mine`。
- 木材 200 ≥ 需求 5，记录 `satisfied wood via blacksmith`，不再沿木材反向要求新建护林小屋。
- 循环记录：`{path:["tools","ore","tools"], via:"mine"}`，推导在此短路结束。

**算例 B：仓库有矿石（ore=10，tools=0）**

- 状态：`building_missing`，只建议 `build blacksmith`。
- `satisfied`：`ore 10/10 via blacksmith`、`wood 200/5 via blacksmith`；不再建议建矿场。

**算例 C：工具充足（tools=5）**

- `target:4`，`stock:5`，`sufficient:true`，`status:'sufficient'`，`bottlenecks:[]`，`recommendations:[]`，`cycles:[]`。

**算例 D：缺工/容量/在途/目标限制（IG6 定向夹具）**

- 铁匠铺已建、有矿 10/木 20 但无工人：`worker_shortage` → `staff blacksmith`。
- 派 1 名工人：`capacity_shortage` → `expand blacksmith`。
- `stopAt=0` 且无工人：`target_limit` → `adjust_target blacksmith`。
- 木 0、地面有 wood 5 批次：`in_transit`（wood）→ `deliver blacksmith`。

## 5. 粮食 / 供暖 / 服装产业复用

同一套 `industryGraph` / `industryInfer` 方法无需新增配方表即可推导其余三个产业组（IG7）：

- `food`：产出建筑从 `plot`/`farm`/`gather`/`hunter` 的 recipe 输出自动汇总（可食资源合并）。
- `heating`：`woodcutter` 木柴产出；上游 `wood` 由 `lumber` 产出。
- `clothes`：`tailor` 成衣产出；上游 `leather` 由 `hunter` 产出。

## 6. 建筑合法性、教程与持久化

- 删除 `src/33-build-sequence.js` 的阶段表与锁逻辑，替换为 `src/33-build-advice.js`（`💡 发展建议` HUD 与硬警告）；`GameAPI` 不再返回 `buildSequence/unlocked/locked/blockReason`。
- 建筑合法性只剩真实约束：资源是否够（`funded`）、是否有合法物理选址（`hasLegalSite`，如 `水磨需要紧邻水域`）、建筑是否禁用。自由经营、五年挑战、自动经营 Policy 与浏览器按钮共用同一 GameAPI 合法动作契约。
- 教学顺序仍可推荐（例如先教农业再教工业），但不构成建筑锁：没有水磨也能合法建矿场/铁匠铺；未建矿场但已有矿石库存时铁匠铺可以生产。
- 教程保留动态知识目标 `tool_advice`，由 `industryInfer('tools')` 的瓶颈触发；教程主动状态（`enabled/skipped/known`）随存档持久化，粮仓/水磨/人口等世界事实继续由 `done(ctx)` 从世界重新计算，不存第二份派生状态。
- 存档兼容旧格式（旧数组/对象以及 `dismissedGoals/acknowledgedGoals` 别名）；架构隔离测试在比较世界模拟前剥离 `tutorial` 元数据。

## 7. 代码增减量（相对 5576b2f，不含文档与测试截图）

| 范围 | 新增 | 删除 | 净变化 |
|---|---:|---:|---:|
| 生产源码（`src/`，含新文件 `34-industry.js` 283 行、`33-build-advice.js` 101 行） | 490 | 261 | **+229** |
| 测试/工具/实验（含新文件 `tests/industry-graph.mjs` 221 行） | 545 | 358 | **+187** |

删除集中在 `src/33-build-sequence.js`（-170 行）与旧阶段锁测试断言；新增集中在只读产业图、反向推导与定向回归。

## 8. 验证结果

- `node tests/industry-graph.mjs`：9/9。
- `node tests/core.mjs`：524/524。
- `node tests/game-api.mjs`：23/23；`node tests/economy-conservation.mjs`：62/62；`node tests/zero-start.mjs`：8/8。
- `node tests/architecture-isolation.mjs --full`：全部 OK；修改/移除 `water` 教学步骤后三地图五年挑战 golden 逐字段一致，未重录 `tests/challenge_golden.json`。
- `node tests/test-plan.mjs`：17/17；`node tests/budget.mjs`：3/3 hard gates。
- 浏览器：`python3 tests/audit.py frosthold-threejs.html` 320/326；6 项失败（S2.8/S10/S12.2/S12.3/S21.4/S23.1）在基线 5576b2f 单独工作树复跑同样存在，非本轮改动引入；S33/S34/S36 等改造场景通过。

## 9. 仍然存在的产品决策问题

- 发展建议 HUD 目前仍用 `BUILD_ADVICE_ORDER` 的静态建议排序；只有教程 `tool_advice` 直接消费 `industry.infer('tools')`。后续可把 HUD 建议改为直接读取各产业组推导结果，但会改变现有引导/测试契约，宜单独一轮处理。
- 多生产建筑（例如两座铁匠铺）的产能推导当前按已建成类型聚合判断，未对每座建筑做独立分配；瓶颈定位到建筑类型，尚未细化到具体实例。
- 水磨/议事厅的 recipe 在启动时读取 `GRAIN_PROCESS` 快照；运行中动态改该全局字段不会自动刷新 recipe（改 `buildingDefs` recipe 会，已由 IG2 验证）。
