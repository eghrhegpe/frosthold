# 地面批次生命周期契约（阶段 1：冻结口径）

本文件冻结 `groundLots` 中未入库物资的阶段、数量和批次计数口径。阶段 1 只定义契约与只读实现，**不修改** UI、生产摘要、检查面板、GameAPI、粮食预测、CLI/AI 投影或颜色规则；这些入口在阶段 2 及之后按本契约收敛。

实现入口：`src/42-harvest.js`

- `lotLifecycleStage(lot)` → `'waitingPickup' | 'toPickup' | 'carrying'`
- `lotLifecycleSummary(lots = groundLots)` → `{ pending, waitingPickup, toPickup, carrying }`，每项均为 `{ lots, amount }`

## 1. 唯一阶段定义与互斥关系

每个仍在 `groundLots` 中的有效批次只属于且必须属于以下一个阶段：

| 阶段字段 | 玩家语义 | 判定依据（唯一权威） | 物资数量 | 批次数 |
| --- | --- | --- | --- | --- |
| `waitingPickup` | 地面待领取（尚未被认领） | 批次存在且 `!lot.worker` | `lot.amount` | 1 批/条 |
| `toPickup` | 已认领、等待实际拾取 | `lot.worker` 存在且 `!lot.worker.carry` | `lot.amount` | 1 批/条 |
| `carrying` | 已被抱起、运送中 | `lot.worker.carry` 为真 | `lot.amount` | 1 批/条 |

- 三阶段**互斥且穷尽**：不能把同一个批次同时计入两个阶段，也不能出现不属于任何阶段的活跃批次。
- 判定只读取批次与认领者的绑定字段（`lot.worker`、`lot.worker.carry`），不得按 `worker.state` 猜测阶段；`worker.state` 受绕路、任务切换和表现逻辑影响，不是批次事实来源。
- 一个批次可以包含多个物资单位（例如 1 批 = 8 原粮）。**批次数和物资数量是两个独立维度**，任何字段都不得用一个去替代另一个。

## 2. 聚合口径

对传入的 `lots` 列表（默认全部 `groundLots`；调用方应先按业务范围筛选，例如某建筑、某物资或某目的地）：

\[
pending.lots = waitingPickup.lots + toPickup.lots + carrying.lots
\]

\[
pending.amount = waitingPickup.amount + toPickup.amount + carrying.amount
\]

- `pending` 即**待运总量（未入库物资）**，等于上述三阶段之和；它就是批次生命周期中可供预测和投影使用的 `Inbound`，但不能冒充已入库 `available`。
- `pending.amount` 包含已认领和已抱起批次的数量。一个批次从 `waitingPickup` 到 `toPickup` 再到 `carrying`，数量不得减少，除非发生交付入库或明确的取消/损失路径。
- `waitingPickup` 只表示未认领批次；**不得**把 `waitingPickup + toPickup` 的结果命名为 `waitingPickup`。若需要展示“尚未抱起”的合计，必须显式写成两者之和或另起字段名。
- 现有 `extractedStoneSupply` 的 `stoneSupply.awaitingPickup` 实际值是 `pending - carrying`（即 `waitingPickup + toPickup`），与本契约的 `waitingPickup` 不同名不同义；阶段 2 投影时必须改名或改用 `lotLifecycleSummary`，不得继续复用该旧字段名。

## 3. 入库（delivered）与守恒

`delivered` **不是** `groundLots` 的第四个阶段，而是交付事件：

- `finishLot` 在把物资记入目标（中央库存、建筑输入、堆场、水磨等）的同时，按实际入库量 `gain` 减少 `lot.amount`，并在清零时把批次移出 `groundLots`。
- 部分入库：`gain` 记入目标，剩余 `lot.amount - gain` 保留在原批次；认领解除后该剩余批次回到 `waitingPickup`（下一 tick 由正常派工重新认领）。
- 全部入库：批次移出 `groundLots`，`pending` 中不再出现。
- 取消/阻塞释放（`leaveLot` / `releaseVillager` 等）：只解除认领并清空 `worker` 关联，不修改 `lot.amount`，批次回到 `waitingPickup`。

因此，对单个批次或一次交付，必须满足：

\[
Q_{\text{交付前剩余}} = gain_{\text{本次入库}} + Q_{\text{交付后剩余}}
\]

扩大到累计口径时：

\[
produced = delivered + pending + lost
\]

- `produced` 是累计实际生产量；`delivered` 是真正记入目标的入库量（与 `deliveries` / 目标库存增量同源）；`lost` 只在有明确损失/取消路径时记录。
- 当前引擎不在批次上保存 `produced` 或 `delivered` 字段，也**不允许**从 `pending` 反推 `available`。`available` 只来自对应库存账本，绝不能写成 `produced - pending` 或把 `pending` 当成可立即消费库存。
- 阶段 1 不新增批次字段、不改存档格式、不引入跨 tick 缓存。`lotLifecycleSummary` 每次只读当前列表。

## 4. 后续投影必须遵守的语言

阶段 2 起，任何 UI、GameAPI、CLI、AI 或预测投影引用本契约时：

- 显示“待运数量”用 `pending.amount`（或明确列出 `waitingPickup.amount + toPickup.amount + carrying.amount`）；显示“待运/在途批次”用 `pending.lots`。
- 显示“待取/未抱起批次”用 `waitingPickup.lots + toPickup.lots`；显示“搬运中”用 `carrying.lots` / `carrying.amount`。
- 显示“未认领”只用 `waitingPickup`。
- 批次数量变化（例如从 1 批变为 0 批）不表示数量消失；只要仍有未入库数量，`pending.amount` 必须保持可见。
- 预测（阶段 3）如需把已收获待运粮食计入 `committedInbound`，必须直接读取本契约的 `pending` 数量并明确标注为已生产、未入库；不得用作物成熟预测替代已收获批次，也不得把无 ETA 的搬运批次伪装成确定到账时间。

## 5. 验证

新增独立契约回归 `tests/lot-lifecycle-contract.mjs`：

```bash
node build.mjs
node tests/lot-lifecycle-contract.mjs
```

覆盖：三阶段互斥分类与批次/数量双维度聚合；真实农田收获批次的 `toPickup → carrying → delivered` 数量守恒；释放认领回到 `waitingPickup`；部分入库后剩余数量回到 `waitingPickup` 且入库量与剩余量守恒；只读 helper 不改变分支快照。

## 6. 阶段 2 第一切片：生产摘要与建筑检查面板（已实现）

这个切片只迁移生产管理摘要和建筑检查面板，不改 GameAPI 结构化字段、CLI/AI 投影、粮食预测、颜色语义、生产规则或存档格式。

- `src/31-site-inspector.js` 新增只读文案 helper：`lotLifecycleStageText` / `lotLifecyclePendingText` / `lotLifecycleTotalText`。它们只消费 `lotLifecycleSummary`，不缓存、不拥有库存。
- 生产摘要「在途任务」的批次值统计 `lotsIn` 与 `outLots` 的去重批次数；副文案显示 `待运 X 份 / Y 批（待领取 a 批 / A 份 · 前往拾取 b 批 / B 份 · 搬运中 c 批 / C 份）`，只列非零阶段。
- 农田生产摘要、农田检查面板概况牌与详情、农田 `buildingDetails` 均改用同一份 `lotLifecycleSummary`；搬运中批次保留数量，不再用旧 `fieldHaulStatus` 的 `pending - carrying` 口径。
- 非农田检查面板详情追加本建筑 `fieldLots(b)` 的生命周期摘要；采石场按原有全村石料口径展示 `lotLifecycleSummary(groundLots.filter(l=>l?.kind==='stone'))`，同时保留公共可用石料/堆场信息，不再复用 `stoneSupply.awaitingPickup`/`carried` 的旧文案。
- 烘焙房检查面板详情里的全村待入库面包改称「全村待入库面包」，避免与本建筑批次「待运」混淆。

验证与复现：

```bash
node build.mjs
node tests/lot-lifecycle-ui.mjs
node tests/production-facts.mjs
node tests/lot-lifecycle-contract.mjs
```

真实浏览器验收（S54 回归）和携带 8 原粮批次的摘要/检查面板截图位于项目聊天目录 `lot-lifecycle-ui-shots/`；浏览器脚本断言搬运阶段 `搬运中 1 批 / 8 份` 以及 `待运 8 份 / 1 批` 在桌面与移动端均可见且无横向溢出。
