# R5 Phase 4.1 贸易站最小可运行原型

分支：`exp/r5-trade`
Worktree：`/home/user/frosthold/_worktrees/r5-trade`
基线：`origin/main` = `0f072f8`（R2/R3/R4）

## 1. 目标与边界

在不新建第二套商队/事件/账本系统的前提下，把既有年度旅商交易扩展为可重复成交、带报价与库存的贸易站玩法：

- 新增 `tradingPost`：3×3、35 木、15 石、1 个岗位。
- 贸易站完工且未暂停时，按游戏时间周期接待商队；商队会话可连续成交多批。
- 支持木、石、口粮、皮革、衣物、工具、铁矿石等资源的固定报价。
- 成交复用 `merchant_offer` / `merchant_trade` / `merchant_decline` 账本类型。
- 总览页增加贸易站区块；不新增 `.statCard`，总览仍为 6 张卡。
- 存档保存商队、库存、累计成交；旧档有贸易站时惰性回填，无贸易站旧档不新增 `resources.trade`。
- 未建贸易站、贸易站暂停/拆除时，默认旅商行为、随机流、golden 与核心模拟保持不变。

## 2. 复用的既有能力

| 能力 | 复用位置 | 本次处理 |
| --- | --- | --- |
| 周期步骤 | `p2.onStep` / `src/11b-p2-shared.js` | `23-trade.js` 注册 `tradeTick`，不新增 `setInterval` |
| 旅商事件与账本 | `src/19-almanac.js`、`src/17-causal-ledger.js` | 营业时让旧年度单批旅商让位于贸易站会话；账本仍走 `p2LedgerPush` |
| 账本目录 | `p2.ledgerTypes` / `p2.registerLedgerType` | 未新增类型；复用三个 `merchant_*` 类型，仅扩展成本名与结构化明细 |
| 食物守恒 | `p2.food.consume` / `p2.food.add`、`foodCap()` | 口粮作为输入/输出时走统一食物入口与仓容校验 |
| 工具上限 | `p2ToolCap()` / `p2.tools.cap` | 铁矿石换工具时校验工具库存上限 |
| 建造入口与生产页 | `p2.addBuildButton`、`p2.pages.newBuild`、`p2.pages.productionTypes` | 贸易站进入建造条、建造页、人员/生产白名单 |
| 总览区块 | `p2.pages.overviewLines` | 贸易站面板作为总览行渲染；未营业返回空串 |
| 存档 | 全量 `resources` 序列化、`p2.afterLoad` | 商队状态随存档保存；读档后校验并回填 |
| 岗位/工具适配 | `src/21-storage-market.js` 的市集模式 | 贸易站工作不耗工具、不占工具岗位数；`p2.afterCycle` 跳过工具磨损 |

`19-almanac.js` 只增加三个门控点：

1. `almanacMakeMerchantOffer()`：`p2TradeStationOpen()` 为真时返回 `null`，避免年度旧商队与贸易站会话同时生成。
2. `almanacLineHtml()`：营业中不渲染旧的皮革/工具/食物按钮，但早霜预警仍照常显示。
3. `almanacSyncLine()`：营业中旧 `offer` 不参与旧旅商行的挂载/摘除判断；早霜行不受影响。

门控函数 `p2TradeStationOpen()` 由 `23-trade.js` 声明。脚本按文件名拼接，`19` 执行时只定义函数、不调用；实际商队 tick 发生在全部源码加载后，因此不存在前向引用问题。

## 3. 贸易站契约

### 3.1 建筑

```js
tradingPost = {
  label: '贸易站',
  cost: { wood: 35, stone: 15 },
  w: 3, d: 3, jobs: 1
}
```

`tradePost()` 的营业条件是：

- 建筑存在；
- `progress >= 1`；
- `active !== false`（未暂停/未停用）。

岗位人数单独显示为 `在岗商人 n/1`。当前原型把“有人/开启”实现为“建筑开启即可接待，在岗人数用于展示和后续严格经营”；这是一个明确的产品取舍，见风险节。

### 3.2 商队周期

状态惰性存于 `resources.trade`：

```js
{
  nextVisitAt: number | null,
  visit: {
    id, openedAt, expiresAt,
    quotes: [{ id, fromKey, fromCost, toKey, toAmount, maxBatches, remaining, label }]
  } | null,
  deals: number,
  totalBatches: number,
  lastDealAt: number | null,
  qty: 1 | 5 | 10
}
```

时间常量：

- 建成后首个商队：`20` 游戏秒；
- 单次驻留：`75` 游戏秒；
- 离开后下一批间隔：`150` 游戏秒。

全部使用 `gameTime` 比较，不使用随机数。商队抵达写：

```js
p2LedgerPush('merchant_offer', 'merchant', {
  amount: 9,
  station: true
});
```

玩家点“结束接待”写 `merchant_decline` 且带 `station: true`；自然到期只清理会话，不把到期伪装成玩家婉拒。

### 3.3 固定报价表

每一行都是“一批”的固定交换比例；`maxBatches` 同时表示本商队可供应的批数/库存限额。

| ID | 输入 | 输出 | 每批限额 |
| --- | --- | --- | ---: |
| `wood_to_stone` | 10 木材 | 3 石料 | 8 |
| `stone_to_wood` | 8 石料 | 4 木材 | 8 |
| `food_to_wood` | 8 口粮 | 3 木材 | 6 |
| `food_to_stone` | 6 口粮 | 2 石料 | 6 |
| `leather_to_food` | 2 皮革 | 12 口粮 | 4 |
| `tools_to_food` | 1 工具 | 14 口粮 | 3 |
| `clothes_to_food` | 2 衣物 | 18 口粮 | 3 |
| `leather_to_clothes` | 3 皮革 | 1 衣物 | 2 |
| `ore_to_tools` | 4 铁矿石 | 1 工具 | 2 |

报价未做动态价格波动，避免在最小原型中引入新的随机流或经济平衡。

### 3.4 成交公式与原子性

请求 `batches` 批时：

```text
inputCost   = quote.fromCost * batches
outputAmount = quote.toAmount * batches

可成交批数上限 =
  min(
    floor(currentInput / fromCost),
    quote.remaining,
    floor(outputRoom / toAmount)
  )
```

其中：

- 口粮输出的 `outputRoom = foodCap() - resources.food`；
- 工具输出的 `outputRoom = p2ToolCap() - resources.tools`；
- 其他资源不设额外上限。

执行顺序：

1. 校验贸易站、商队、报价、批次数、商队剩余库存、输入库存、输出仓容/工具上限。
2. 口粮输入走 `p2.food.consume(inputCost)`；非口粮输入直接扣 `resources[fromKey]`。
3. 口粮输出走 `p2.food.add('grain', outputAmount)`；其他资源直接增加。
4. 若输出入账不足，按实际扣除量回滚输入。
5. 成功后递减 `remaining`，累计成交笔数/批数，并写账本。

一次点击选择 1/5/10 批；连续点击可完成多笔交易。`deals` 按成交次数增加，`totalBatches` 按批数增加；一笔 5 批只计 1 个成交事件。

成交事件字段：

```js
{
  type: 'merchant_trade',
  cause: 'merchant',
  amount: gain,
  cost: inputCost,
  costKey: quote.fromKey,
  gainKey: quote.toKey,
  gain: gained,
  batches,
  quoteId,
  station: true
}
```

`17-causal-ledger.js` 的 `merchant_trade` 明细在有 `gainKey` 时渲染为：

```text
木材 -20 · 石料 +6（2 批）
```

旧事件没有 `gainKey` 且仍按口粮输出时，保持原文案：

```text
皮革 -2 · 口粮 +12
```

### 3.5 UI

总览页通过 `p2.pages.overviewLines` 增加一个贸易站区块，包含：

- 商队驻留/等待状态与剩余秒数；
- 在岗商人、累计成交笔数/批数；
- 每单批次选择器（1/5/10）；
- 每条报价的输入、现有输入/输出库存、剩余批数和成交按钮；
- 驻留时的“结束接待”按钮。

没有新增 `.statCard`。`70-pages.js` 将原本直接调用 `p2.overviewExtraHtml()` 的位置改为逐行过滤空字符串，避免无贸易站时留下空 `pageSection`；既有非空总览行输出不变。

## 4. 存档、读档与拆除

- 正常保存：`resources.trade` 随全量资源存档写入。
- 读档：`p2.afterLoad` 校验 `visit.quotes`；损坏的会话被清空并重新安排首次到访。
- 旧档有贸易站但无 `resources.trade`：读档后惰性创建状态并设置 `nextVisitAt`。
- 旧档无贸易站且无 `resources.trade`：不新增该键，保证默认存档形态不被污染。
- 拆除/暂停：下一次 `tradeTick` 发现没有营业建筑时清理当前 `visit`；面板立即返回空。

浏览器 S31 验证了保存→`page.reload()` 后建筑、9 条报价、库存递减与成交统计恢复。Node 验证额外覆盖旧档回填、无站旧档不回填和拆除清理。

## 5. 实测输出

### 5.1 Node 回归

命令：

```bash
node build.mjs
node tests/core.mjs
node tests/verify_event_catalog.mjs
node tests/verify_trade_r5.mjs
```

结果：

```text
CORE SUMMARY: 132/132 passed; booted 53 fresh sims
Event catalog verification: 119 passed, 0 failed
R5 trade verification: 28 passed, 0 failed
```

`verify_trade_r5.mjs` 覆盖：

- 默认无 `resources.trade`、无贸易面板、tick 不创建状态；
- 建筑成本/尺寸/岗位；
- 商队抵达账本；
- 多批成交、扣减/增加守恒、库存递减；
- 口粮输入的 `foodTypes` 总量守恒；
- 输入不足、商队库存不足、粮仓满、工具上限四类拒绝；
- 5 批单笔成交与笔数/批数统计；
- 存档恢复、旧档有站回填、旧档无站不新增键、拆除清理。

### 5.2 浏览器场景

命令：

```bash
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 \
python3 tests/audit.py frosthold-threejs.html s31 s25 s24
```

结果：

```text
S31：8/8 PASS（建造入口、免费放置/9 格、商队 UI、真实点击成交、6 卡、重载恢复、无 pageerror）
S25：10/10 PASS（旧旅商/早霜/账本/存档不回归）
S24：8/8 PASS（总览 6 卡、目标/事件行、关键阻断与账本不回归）
SUMMARY: 26/26 passed; 0 failed
```

S31 浏览器真实点击的一笔：

```text
wood 100 -> 90
stone 50 -> 53
商队库存 8 批 -> 7 批
merchant_trade: costKey=wood, gainKey=stone, cost=10, gain=3, batches=1, station=true
```

## 6. 默认不变证据

- `tests/core.mjs` 仍为 132/132，golden 相关确定性脚本通过；本次未改 `tests/core.mjs`、`tests/golden.json`。
- 无贸易站时：
  - `tradePost()` 为 `null`；
  - `tradePanelHtml()` 为空；
  - `tradeTick()` 直接返回，不创建 `resources.trade`；
  - `almanacMakeMerchantOffer()` 的门控为 false，旧旅商路径不变。
- `merchant_offer` / `merchant_decline` 在没有 `station` 字段时使用原 detail 文案；`merchant_trade` 在没有 `gainKey` 时保持原口粮明细。
- 没有新增默认路径随机数；贸易计时只读取/写入 `gameTime`。
- S25 实际输出仍为第 2 年秋 `2 皮革换 12 口粮`，接受/婉拒/存档行为通过。
- S24 总览仍为 6 张 `.statCard`。

## 7. 未做项与风险

1. **严格在岗经营尚未强制**：当前“开启”即可接待，商人岗位人数只展示；若产品要求必须有在岗商人，应把 `tradePost()` 或 `tradeTick()` 的营业条件改为 `workers.length > 0`，并在暂停/离岗时关闭会话。
2. **价格与经济平衡未标定**：报价表是最小可玩原型，未做货币、供需、季节价差或重复交易套利测算。
3. **未接入运输/交付统计**：贸易直接改库存，不产生村民搬运、交付累计或运输路线；这与现有生产交付链不同。
4. **多贸易站只取第一座**：当前会话和计时为单站模型；多座贸易站的库存、商队并发与岗位聚合未实现。
5. **贸易站不占生产岗位效率**：它是服务/交易建筑，已按市集方式排除工具磨损与工具岗位需求；但尚未给附近居民提供效率加成。
6. **旧年度商队与贸易站周期是互斥门控**：若贸易站在旧年度商队已生成后才建成，旧 `offer` 会被 UI 隐藏并在季节切换时按原逻辑清理；不会自动补写婉拒事件。
7. **浏览器测试使用免费放置并直接完工**：真实材料运输、施工和村民分配由通用建造流程覆盖，但 S31 未额外跑完整施工时长。
8. **存档迁移是 additive 而非版本化**：当前只补 `trade` 状态；若后续修改报价结构，需要在 `p2.afterLoad` 增加显式版本迁移。

## 8. 整合注意

- 新文件为 `src/23-trade.js`，加载顺序位于 `22-family.js` 后、`25-stockpile.js` 前；`build.mjs` 已能识别 36 个模块。
- `src/70-pages.js` 的改动仅为过滤空总览行；若后续整合者恢复 `p2.overviewExtraHtml()`，需要同步保留“空函数不产生空 `pageSection`”的过滤，否则无贸易站时可能多出空容器。
- `src/17-causal-ledger.js` 只扩展资源名和 `merchant_*` 明细；事件类型数量仍为 13，因此 `tests/verify_event_catalog.mjs` 无需改断言，当前 119/119 通过。
- 构建产物 `frosthold-threejs.html` 被 `.gitignore` 忽略，不提交。
