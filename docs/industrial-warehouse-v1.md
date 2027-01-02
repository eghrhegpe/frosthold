# 工业堆场（warehouse）正式化 V1

> 本文件是 **正式生产实现与实验交接文档**。参数以用户 2027-01-02 最新指令为准：
> 占地 3×3、共享容量 60、造价 8 木材 + 5 石料、支持木材/石材/矿石、三个独立接收开关、无固定岗位。
> 旧设计稿 `docs/industrial-warehouse-design-2027-01-02.md` 中的 20 木 8 石 / 仅 wood+ore 已作废。

## 一、玩家可见契约

- 建筑名：**工业堆场**；内部类型 `warehouse`；占 3×3，共享容量 60。
- 建造成本：8 木材 + 5 石料；无固定工作人员。
- 可储存物资：`wood`（木材）、`stone`（石料）、`ore`（矿石）。
- 三个独立接收开关（默认开启，可随时通过建筑详情或 GameAPI 切换）：
  - 关闭只阻止新的入库选择；
  - 已有库存仍可被合法取用（施工、道路、劈柴场、铁匠铺、升级、交易等）；
  - 不销毁库存、不强制搬回中央堆场；
  - 关闭前已绑定并处于在途预留的批次仍可入库（`reserved` 保证），避免途中丢失。
- 容量为共享容量，计入已认领但尚未送达的在途预留；满仓时不再接收新批次。
- 拆除时库存释放回中央堆场；指向该仓的在途批次解除绑定并按中央/其他可达仓库重投递，不丢失物资。

## 二、实现结构

| 文件 | 作用 |
| --- | --- |
| `src/26-industrial-warehouse.js` | 工业堆场核心：归一化、快照、接收开关、共享容量/预留、来源选择、目的地绑定、拆除释放、UI 开关绑定 |
| `src/buildings/storage/warehouse.js` | 注册 `warehouse` 建筑模型（复用 `genericBuildingModel`） |
| `src/10-defs-buildings.js` | 建筑定义与造价/占地/容量；建造石料扣费经聚合库存 |
| `src/16-resource-policy.js` | 木材策略聚合中央+仓库；施工取货可指定仓库来源；取消交付按原路退回/溢出回中央 |
| `src/12c-building-buffers.js` | 建筑输入（铁匠铺矿石、劈柴场/施工木材等）从中央+仓库选择来源，保持整批补料语义 |
| `src/40-pathfinding.js` | 仓库边界站台（复用 `buildingAccessBoundaryCells`）与中央堆场环位共同作为可达交付/取货站点；满站占位回退 |
| `src/42-harvest.js` | 批次交付、仓库入库（含关闭接收后的已预留在途批次）、目的地绑定与预留 |
| `src/45-villager-ai.js` | 施工补料从仓库/中央选来源，到点指定来源取货，失败回退 |
| `src/47-production-targets.js` | 矿石供给统计纳入仓库库存（不改变返回字段） |
| `src/30-bootstrap-input.js` / `src/31-placement.js` | 种子/拆除与道路石料扣费接入聚合库存 |
| `src/60-persistence-loop.js` | 存档/读档：`storage`、`accept`、地面批次的 `storeId`/`reserved` 回绑；失效仓库回退中央 |
| `src/61-game-api.js` | `observe` 聚合库存与 `warehouses`；建筑摘要；`setWarehouseAccept` 动作描述/白名单/执行；`build` 合法建造 |
| `src/35-hud.js` / `src/template.html` / `src/31-site-inspector.js` / `src/34-industry.js` / 其他页面 | 建筑详情、HUD 聚合库存、三个接收开关 UI 与详情显示 |
| `tests/industrial-warehouse.mjs` | 7 组专项回归（见下） |
| `experiments/game-api.mjs` | GameAPI 测试钩子暴露仓储函数 |
| `experiments/warehouse-prototype-patch.mjs` | 兼容旧原型探针（不再重写已进入生产的 `withdrawForBuilding` 锚点） |
| `experiments/industrial-warehouse-economics.mjs` | 32 人中期存档 T0/T2a/T3/T4a/T4b 合法对照 |
| `experiments/industrial-warehouse-wilderness.mjs` | F3 36×36 外围林业 B/W 合法对照（木材专用仓） |
| `experiments/fixtures/tool-investment-32/results-industrial-warehouse-720s.json.gz` | 主实验原始结果 |
| `experiments/fixtures/tool-investment-32/results-industrial-warehouse-wilderness-720s.json` | F3 实验原始结果 |

### 关键机制说明

- **配方整批补料**：`industrialInputSupplyAmount` 保持原有 `refill/batch` 数量。本地没有原料且单个可达来源凑不够整批时等待整批，不把 2 矿拆成多次 1 矿；本地已有 1 矿或已有在途补给时允许按剩余缺口少补。修复了原型探针中“铁匠补料趟数 20→38”的碎片化来源。
- **来源选择**：`industrialPickSource` 先看可达的真实来源（中央堆场与完工工业堆场），有任一单源足够整批时按来源→目的总路线成本最低选取；无单源够整批时按库存最多/单位路线成本选取部分批次。
- **目的地选择**：`stockpileApproach` 在中央环位与所有启用且接收该物资、容量足够、可达的仓库边界站台之间按实际可达路径选择；已绑定 `lot.store` 的批次保持绑定，绑定仓满/被拆时按规则回退。
- **占用与失效**：`industrialWarehouseRoom` 共享容量扣除所有绑定到该仓且未送达的工业批次 `reserved`；仓库完工、拆除、读档都会触发归一化与派工缓存失效。
- **GameAPI**：`legalActions()` 对完工 `warehouse` 给出三条 `setWarehouseAccept`（`buildingId,kind,enabled`）；`observe.resources.wood/stone/ore` 是中央+仓库聚合库存，有仓库时出现 `observe.warehouses`；`observe.buildings[].warehouse` 含 `{capacity,stored,reserved,room,items,accept}`。

## 三、自动化测试与运行方式

环境：Node.js 22+；仓库根目录 `/home/user/frontier-tool-model`。

```bash
cd /home/user/frontier-tool-model

# 构建单文件产物（产物不入库）
node build.mjs

# 工业堆场专项（定义/模型/合法建造与开关/路由与共享容量/补料批量/施工取货退款/拆除持久化/多仓竞争）
node tests/industrial-warehouse.mjs

# 相关既有契约回归
node tests/warehouse-prototype.mjs
node tests/production-facts.mjs
node tests/material-pricing.mjs
node tests/balance-contracts.mjs
node tests/building-access.mjs

# 全量核心回归（约 2 分钟；本次结果 523/523）
node tests/core.mjs
```

本次已通过：`node build.mjs`（89 modules）；`tests/industrial-warehouse.mjs` 7/7；
`tests/warehouse-prototype.mjs` 全过；`tests/production-facts.mjs` 7/7；
`tests/material-pricing.mjs` 6/6；`tests/balance-contracts.mjs` 10/10；
`tests/building-access.mjs` 9/9；`tests/core.mjs` **523/523**。
基线已知与本次无关的失败：`tests/housing-info.mjs`、`experiments/access-point-selftest.mjs`、`tests/stone-road.mjs`（在 `origin/main` 也失败）。

## 四、合法经济实验（32 人中期存档，720 游戏秒）

复现命令：

```bash
cd /home/user/frontier-tool-model
# 默认 warm=900s 合法低工具库存分支，5 个对照臂
node experiments/industrial-warehouse-economics.mjs --seconds=720 \
  --out=experiments/fixtures/tool-investment-32/results-industrial-warehouse-720s.json.gz

# F3 外围林业 B/W 两臂（单臂约 160s，建议分臂跑）
node experiments/industrial-warehouse-wilderness.mjs --arms=B --seconds=720 --out=/tmp/wh-wild-B.json
node experiments/industrial-warehouse-wilderness.mjs --arms=W --seconds=720 --out=/tmp/wh-wild-W.json
```

所有对照臂的建筑、拆除、迁建、仓库建造与接收开关均经公开 GameAPI 执行；无免费种子仓库、无内存原型注入。仓库造价与建设劳动真实计入。

### 结果 1：32 人中期存档矿冶链

| 臂 | 说明 | 工具产出 | 矿石产出 | 食物产出 | 直接矿冶劳动(人秒) | 矿石 haul 劳动(人秒) | 建设劳动(人秒) | 矿石入堆平均等待(秒) | 工具覆盖均值 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| T0 | 原布局 | 17 | 37 | 114.5 | 3746.1 | 2710.1 | 0.0 | 58.62 | 0.551 |
| T2a | 原布局+矿石专用堆场 | 19 | 38 | 116.5 | 3521.3 | 2467.2 | 28.7 | 34.31 | 0.628 |
| T3 | 矿场迁建基准 | 19 | 41 | 123.7 | 2496.8 | 1618.8 | 28.7 | 17.45 | 0.657 |
| T4a | 迁建+同址矿石专用堆场 | 19 | 41 | 125.0 | 2124.2 | 1178.6 | 103.8 | 10.96 | 0.706 |
| T4b | 迁建+同址混合物资堆场 | 20 | 42 | 124.5 | 2002.0 | 1009.4 | 103.8 | 9.43 | 0.709 |

- T4a 相对 T3：直接矿冶劳动再降约 373 人秒（约 15%），矿石 haul 降约 440 人秒；建设劳动多 75 人秒（仓库造价 8 木 5 石）；工具产出持平、食物略增、矿石堆存等待显著下降。仓库实际入库/出库矿石 39/39，说明收益来自真实经过仓库的物流路径，而非未使用建筑。
- T2a 相对 T0：直接矿冶劳动降 225 人秒，建设劳动 28.7 人秒；工具产出 17→19；入库/出库矿石 36/36。
- T4b 相对 T3：直接矿冶劳动降约 495 人秒，仓库多耗 75 人秒建设劳动；工具产出 19→20，矿石 41→42；混合仓入库木材 75、出库 15，期末存 60 木（混合接收会把木材锁进仓库，需玩家按需关闭接收开关）。
- 补料批量：`blacksmithOreTrips` 整配方（≥2 矿）占比 T3=0.171、T4a=0.313、T4b=0.167；T4a 补料次数 32 小于 T3 的 35，未复现原型 20→38 的碎片化问题。

### 结果 2：F3 36×36 外围林业（木材专用堆场）

| 臂 | 外围护林小屋 | 仓库 | 期末总木材 | 中央木材 | 仓库木材 | 木材交付增量 | 建设与服务劳动(work+haul) | 仓库入库/出库 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| B | 建造 | 无 | 769 | 769 | 0 | 138 | 104.6 + 17.6 | — |
| W | 建造 | 合法建成木材专用（关闭石/矿接收） | 759 | 699 | 60 | 136 | 230.6 + 78.3 | 木 60/0，矿 1/1（预留的在途矿） |

- W 在 720 秒窗口内**没有显示正向经济收益**：木材总交付 136 比 B 的 138 略低，中央木材从 108 降到 38，60 木被锁在仓库未再出库；建设与服务劳动明显增加，搬运总占用时间也上升（探针口径 3623 秒 vs 3274 秒）。外围护林小屋远离中央需求，木材专用仓在当前站点主要充当远端库存，而不是降低全村物流成本。
- 仓库确实按契约工作：接收开关关闭后，建造期间已预留的 1 矿在途批次仍可入库并被取走；期末仓库木材 60 达到容量上限。
- 结论：F3 外围站点在 720 秒内不足以证明木材专用堆场收益；后续若继续研究外围仓储，需要更长周期或与外围消费/运输瓶颈（例如道路、区域施工）组合验证，而不能把本实验当作失败或成功定论。

## 五、改动文件与验证

主要改动：新增 `src/26-industrial-warehouse.js`、`src/buildings/storage/warehouse.js`、`tests/industrial-warehouse.mjs`、`experiments/industrial-warehouse-economics.mjs`、`experiments/industrial-warehouse-wilderness.mjs`；修改 `src/10-defs-buildings.js`、`12-p2-tools.js`、`12c-building-buffers.js`、`16-resource-policy.js`、`30-bootstrap-input.js`、`31-placement.js`、`31-site-inspector.js`、`34-industry.js`、`35-hud.js`、`40-pathfinding.js`、`42-harvest.js`、`45-villager-ai.js`、`47-production-targets.js`、`48-first-30.js`、`51-lesson-plans.js`、`60-persistence-loop.js`、`61-game-api.js`、`68-lesson-ui.js`、`70-pages.js`、`template.html`、`tests/core.mjs`、`tests/core-catalog.json`、`tests/balance-contracts.mjs`、`docs/test-taxonomy-audit.md`、`experiments/game-api.mjs`、`experiments/warehouse-prototype-patch.mjs`。

## 六、阶段结项（2027-01-02）

- 工业堆场基本功能保留正式实现；矿石专用仓已有正向经济证据，混合仓保留共享容量竞争机制，外围木材仓保留负结果。
- 自动调拨、库存订单、最低/最高库存暂不实现；仓库容量与造价暂时冻结，不再扩大 V1 功能范围。
- 建筑详情/检查面板已补充各物资占用量、分物资在途预留、共享剩余容量、已满/已停收状态说明；关闭接收后不可立即释放已占容量，需等待库存被实际消耗。
- 下一阶段不再孤立优化单个建筑，进入合法 50→100 人连续经营场景，把工业堆场、森林开发、农业扩产、道路与工具产业放在同一过程验证；运输任务反向匹配等真实规模数据，仓储查询扩展性并入 P1–P6 性能研究。

## 七、未解决风险与后续观察

1. **混合接收会锁住容量**：T4b 证明默认混合接收会让仓库存满 60 木；玩家可通过关闭木材/石材接收缓解，但 V1 不实现自动调拨、库存上下限或保留库存。后续若观察到混合堆场长期占满，再评估是否增加自动过滤或库存上限。
2. **F3 外围木材仓为负结果**：当前 720 秒窗口不支持“外围护林小屋旁建木材专用仓”的经济结论；需要更长周期、不同选址或与外围消费场景组合实验。
3. **仓库选址仍由玩家/实验启发式选择**：生产未内置工业建筑自动选址评分；游戏 API 只提供合法性与占地规则，实验脚本的选址方法不进入生产契约。
4. **实验口径**：矿石等待时间包含排队，不是纯行走时间；`directToolLabor` 按 `mine/blacksmith/transport/input` 角色汇总，建设劳动单列；F3 探针的总运送秒数含空载/载货搬运与清障木材运输，与正式 labor ledger 的 haul 字段非同一口径，解读时以两组分开为准。
5. **拆除与迁移价格**：本实验沿用现有拆除回收规则（迁建矿场净耗 5 石，木材回收可增），未改拆除规则；仓库 8 木 5 石为实验基准，不作为最终平衡定案。
6. **已有基线失败**：`tests/housing-info.mjs`、`experiments/access-point-selftest.mjs`、`tests/stone-road.mjs` 在 `origin/main` 基线即失败，未纳入本次修复范围。
