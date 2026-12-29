# R4 · Phase 3.4 仓储与市集覆盖 — 垂直切片分析

分支：`exp/r4-market`（基于 `main` c6fd003）
范围：新增 `barn` 仓库、`market` 市集；默认不建时模拟/金快照逐位不变。

## 1. 交付内容

| 项 | 内容 |
|---|---|
| `barn` 仓库 | 3×3，成本 **30 木 / 10 石**，`jobs:0`；每座完工提供 **30** 食物仓容，`foodCap()` 同步 +30。 |
| `market` 市集 | 3×3，成本 **25 木 / 5 石**（任务建议值；与 `docs/phase1-contracts.md` 表中 30 木/15 石不同，见 §6），`jobs:1`；半径 **8 格**，完工且有小贩在岗时统计覆盖居民。 |
| 玩法收益 | 被在岗市集覆盖的居民，采集/生产周期产出 `yieldMult` **×1.05**（`MARKET_YIELD_BONUS=0.05`）。 |
| UI | 建造条两按钮、建造页两行、生产/人员页白名单（仅 market）、总览追加一行；**不新增 statCard**（仍 6 张）。 |
| 验证 | `tests/verify_market_r4.mjs`（27 项）、`tests/scenarios/s29_market.py`（11 项）。 |

总览行（始终渲染，含 0 值）：

```
仓储与市集 · 仓库 n · 市集 m · 覆盖居民 x/y
```

其中 `n`/`m` 为**已完工**建筑数；`x` 为半径内且存在在岗市集时的居民数，`y` 为总人口。

## 2. 改动点与接线

### 2.1 新文件 `src/21-storage-market.js`

- `barns()/markets()/staffedMarkets()/isMarketCovered(v)/marketCoverage()`：全部为纯查询，不修改状态。
- 市集在岗判定：`progress===1 && active!==false && workers.length>0`（分配名册非空即算，含正在前往岗位者；与现有 `workers` 语义一致）。
- 覆盖距离：居民当前坐标 `(v.x,v.z)` 到市集格心 `(b.x,b.z)` 的欧氏距离，`<=8` 计入。
- `p2.jobs.market = { canAssign:()=>true, work(v){v.wait=0;return true} }`：接入 45 的自动招工/工作状态机；无产出值守周期，手动归零 `wait`，避免无 `dropGoods()` 释放时同一 tick 重复触发。
- 产出加成：包装 `p2.yieldMult`（12 已先设置为工具倍率），仅当 `isMarketCovered(v)` 时 `×1.05`；无在岗市集时包装结果与原函数严格相等。
- 工具系统适配（加法、可移除）：
  - `p2ToolPosts` 原函数会把所有 `isJobType` 岗位计入「需工具岗位」（12 的排除名单是硬编码 `blacksmith/hall/mill/tailor`）。本文件按同口径统计 market 岗位并从结果扣除，同时更新 `p2.tools.posts`。无 market 时扣除量为 0。
  - 包装 `p2.afterCycle`：market 值守周期不计工具磨损（12 默认对所有 `p2.jobs` 成功周期计磨损）。
- UI：`p2.addBuildButton`、`p2.pages.newBuild.push`、`p2.pages.productionTypes.push('market')`、`p2.pages.productionDesc`、`p2.pages.overviewLines.push`。
- 读档：`p2.afterLoad` 仅为缺 `staffLimit` 的 barn/market 补默认值；不新增 `resources` 字段。

### 2.2 `src/10-defs-buildings.js`

在 `buildingDefs` 单行对象末尾（`hall` 之后）追加 `barn`、`market` 两条定义。`w/d=3`、`jobs` 如上。

### 2.3 `src/35-hud.js`（foodCap / 仓储房间）

- 新增 `barnCapacity=30` 与 `storageCapacity(b)`（barn→30，其余→120）。
- `granaries()` 由「仅 granary」扩展为「granary **或** barn 且已完工」。这样 13 的食物入库/消耗循环、35 的 `storedFood/grainStock/totalGrain/storageRoom`、42 的 `hasRoom`、49 的经济统计、60 的存档 `foodStock` 都自动把仓库当作食物仓，无需改 13/42/49/60。
- `foodCap()` 改为 `depotFoodCapacity(270) + Σ storageCapacity(b)`（粮仓 120、仓库 30）。
- `storageRoom(store)` 的按仓容量改用 `storageCapacity(store)`；中央堆场 `null` 仍为 270。

> 默认无 barn：`granaries()` 过滤条件对 granary 完全等价，`foodCap` 仍为 `270+120×粮仓`，`storageRoom` 对粮仓/堆场结果不变。core 132 项全绿（含多处 `foodCap===270/390` 断言）。

### 2.4 未改动的允许文件

- `src/42-harvest.js`、`src/45-villager-ai.js` 经评估**无需修改**：`p2.jobs` 钩子已覆盖招工/工作循环，`granaries()` 扩展后搬运就近选仓与 `hasRoom` 自动生效。
- `src/70-pages.js` **无需修改**：建造页/人员页/总览均走既有 `p2.pages` 钩子与 `overviewExtraHtml()`；market 经 `productionTypes` 自动进入「生产建筑管理」「生产岗位分配」，barn 不进生产白名单（无岗位）。

### 2.5 文件命名/加载顺序

选 `21-storage-market.js`（而非 `18-*`）：

- 必须在 12（工具倍率/`afterCycle`/`p2ToolPosts` 定义）、13（食物入口）、15（健康）之后包装，否则 12 的顶层赋值会覆盖本文件的 `yieldMult` 包装；
- 位于 20-villagers 之后、25-stockpile/35-hud/42/45/50/70 之前，保证查询函数与 UI 注册在运行期调用前就位；
- `18-*` 目前是 food-diagnostic/living-fx/tailor/wellbeing-diagnostic 等诊断与裁缝切片，21 作为「仓储/市集经济」独立编号，语义更清晰。
- 函数声明跨文件提升，`barnCapacity` 等 `const` 仅在运行期（全部求值完成后）被调用，无 TDZ 问题。

## 3. 数值选择依据

- **仓库 +30**：任务建议值。现有中央堆场 270、粮仓 120；30 约为单仓 1/4，属于「小幅扩容、不改变早期仓储节奏」。仓库是独立仓容（可存食物），不是无限堆场。
- **市集半径 8**：任务指定。与既有 `gather` 4.5 格、狩猎/哨塔 9 格同量级，覆盖一个聚落核心区但不全局生效。
- **产出 +5%**：取保守的小幅效率加成（工具倍率区间 0.65–1.0 量级），避免市集成为必建的数值跳变；只对「当前在半径内且处于生产周期」的居民生效，默认无市集时严格为 1。
- **成本**：barn 30/10 与契约表一致；market 采用任务卡建议的 25 木/5 石（契约表写的是 30 木/15 石）。市集是早期轻量公共建筑，5 石降低开局门槛；如整合方倾向契约原值，改 `10-defs-buildings.js` 一处即可（按钮/建造行文案同步）。

## 4. 实测输出（本 worktree，node v 与浏览器同机）

```
node build.mjs
  → 33 modules, 321633 bytes（产物不入库）
node tests/core.mjs
  → CORE SUMMARY: 132/132 passed; booted 53 fresh sims
node tests/verify_market_r4.mjs
  → R4 MARKET VERIFY SUMMARY: 27 passed, 0 failed
node tests/verify_housing_r3.mjs
  → R3 housing verification: 28 passed, 0 failed
python3 tests/audit.py frosthold-threejs.html s29
  → S29 SUMMARY: 11/11 passed; 0 failed（含建造条/建造页/总览 6 卡/免费完工/上岗覆盖/人员页/存档重载/无 pageerror）
python3 tests/audit.py frosthold-threejs.html s24
  → S24 SUMMARY: 8/8 passed; 0 failed（总览 6 卡、当前目标 chips、事件账本/存档均不破坏）
```

s29 关键画面文本（默认局）：

```
仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5
```

免费放置完工并安排小贩后：

```
仓储与市集 · 仓库 1 · 市集 1 · 覆盖居民 1/5
```

## 5. 存档/拆除/读档

- 建筑走 60 的通用存档（`type/x/z/rot/progress/staffLimit/.../foodStock`），barn 的食物存量随 `foodStock` 持久化；验证 R4.6 往返一致。
- 读档后所有建筑 `workers=[]`（既有行为，生产岗位由 AI 重新分配），因此市集读档瞬间覆盖为 0；重新安排/AI 上岗后恢复（R4.6c/d）。
- 拆除走 30 既有流程：`removed/active=false`、释放绑定村民、从 `buildings` 移除；覆盖与 `foodCap` 即时回落（R4.5）。
- 未新增 `resources`/`deliveries` 字段，无离线结算变化，无新增 `rnd()` 调用，无随机序列改动。

## 6. 未做 / 已知风险 / 整合注意

1. **市集「多品类分发」未实现**：计划 3.4 描述的「小贩让覆盖居民取多种食物」需要按居民/品类的分配模型，而当前 `foodTypes` 是全局库存、13/15 的营养平滑与消耗均为全局口径，且 13/15 不在本卡写入范围。本切片以「覆盖→采集/生产效率 +5%」作为可感知收益；营养/多样性加成留待后续（建议在 13 暴露按居民的品类可得性后再接）。
2. **仓库入库的 lot 物理仓容常量**：13 的 `p2.food.add` 在 `lot`（田间批次）分支对任意非空 `dest` 仍用硬编码 `granaryCapacity=120` 计算 `room`；barn 实际仓容 30 由全局 `foodCap()` 与小批量批次（单批通常个位数）约束，不会突破总上限，但单仓在极端大批量一次性入库时的「账面 room」偏松。建议整合时把 35 的 `storageCapacity(b)` 提取为共享函数并在 13 的 lot 分支复用（需放开 13 的写入）。
3. **拆仓库的存量守卫**：30 仅对 `granary` 有「有存量禁止拆除」守卫；barn 拆除不拦截。拆除后 `resources.food` 不丢失，barn 存量回归中央堆场余量（`storedFood(null)` 重算），但可能出现食物超过拆除后 `foodCap` 的临时超存，消耗至上限以下才能继续入库；与「拆粮仓先清空」的体验不完全一致。建议后续在 30 把守卫扩展到 barn（需放开 30 的写入）。
4. **市集覆盖基于当前位置而非家/工位**：居民移动途中会瞬时进入/退出半径；Banished 语义更接近「家或工作点覆盖」。本切片选当前坐标以保证可测、无新增归属字段；若后续改用 `homeHouseKey`/岗位位置，需同步更新 `isMarketCovered` 与 s29 断言。
5. **岗位适配包装可回收**：`p2ToolPosts` 扣除 market、`afterCycle` 跳过 market 磨损是在不改 12 的前提下的加法适配。若整合者把 `'market'` 加入 12 的 `p2ToolPosts` 排除名单（与 `tailor` 同列），可删除 21 中这两个包装及 `p2.tools.posts` 回写。
6. **成本与契约文档漂移**：`docs/phase1-contracts.md` 第 77 行记录 market 为 30 木/15 石，本实现按任务卡用 25 木/5 石；该文档不在本卡允许写入范围，需整合时统一。barn 30/10 与文档一致。
7. **浏览器场景为强制完工/强制上岗**：s29 与既有 s20 一样直接置 `progress=1` 并手动 `workers`，未长时等待真实寻路招工；`p2.jobs.market` 的自动分配路径由 node 侧的岗位白名单/`isJobType` 与既有招工循环保证，但「小贩走到市集并进入 working」的真机长流程未做视觉录制。建议整合后补一次实际抽帧/真机审查。
8. **无半径可视化**：当前只在总览给数字，未在场景中画 8 格覆盖圈；属后续体验增强，不影响数值与测试。
