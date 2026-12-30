# R10-G2：水磨物流专项与 180 秒缺口分解

- 基线：`e7ed6fd`（`exp/r10-playable` 已 cherry-pick R10-G `ca36b7f`）
- 分支：`exp/r10-grind-logistics`
- 范围：只读源码调查、无头短实验、实验 harness 探针；**未改 `src/` 生产逻辑和默认数值**，未跑大矩阵，未 push。
- 复现入口：`experiments/r10-grind-logistics/logistics-lab.mjs`

## 1. 结论先行

在与 R10-G 相同的受控条件下（12 名居民、240 原粮全部在中央堆场、10 座粮仓、1 座水磨、180 秒、`autoFarm=false`、伐木关闭），单水磨实际产出 **54 口粮**，与已有 `process-lab` 结果一致；理论加工上限 `180/5*6=216` 只是“磨工始终有料、成品和送料零耗时”的加工节拍，不是可实现产出。

本次逐 tick 采样得到的墙钟阶段为：

| 阶段（同一时刻按优先级互斥归类） | 秒 |
|---|---:|
| 实际加工（磨工 `working`） | 45.4 |
| 无加工但有原粮在途/搬运 | 122.1 |
| 成品搬运（无原粮搬运时） | 7.7 |
| 磨工走向水磨 | 4.7 |
| 缺料等待（仓内有粮但无在途/搬运） | 0 |
| 成品堆积阻塞（≥2 个未预留成品批次） | 0 |

这组数据不支持“水磨一直缺料”或“成品仓堵死”作为主因：实验结束时仓内仍有 **174 原粮**，且没有未预留成品批次。更准确的表述是：**原粮以 6 单位/批从中央堆场物理搬运到水磨，搬运、磨工退岗/重新就位和成品交付共享同一批居民；水磨的加工时间只占 25.2%，大量墙钟时间花在物流链路的并行等待与运输上。**

原粮守恒为零误差：

```text
期初 240
= 期末仓内 174
+ 水磨缓冲/在途 12（磨内 6 + 带 mill 标记的地面 lot 6）
+ 已加工成口粮 54
+ 未入账损耗 0
```

其中 11 次送料事件平均源点到水磨直线距离 **5.70 格**；11 批共创建 66 原粮，期末已送达水磨 60，另有 6 在途。聚合搬运人秒（多人并行，不能相加为墙钟损失）为：原粮 outbound `toPickup` 154.6 人秒、原粮回程 `return` 77.0 人秒；口粮 outbound `toPickup` 96.1 人秒、口粮回程 11.3 人秒。

## 2. 源码链路与已核实机制

### 2.1 原粮入磨：中央堆场优先，粮仓按数组顺序，不是全局最近仓

`src/49-economy.js` 的 `offerMillSupply(v,mills)`：

```js
const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
const room=12-(mill.millGrain||0)-incoming;
if(room<1e-8||!buildingApproach(mill,v))continue;
for(const store of [null,...granaries()]){
 const amount=Math.min(6,room,grainStock(store));
 ...
 const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});
 ...
 reserveLot(v,lot,source.path);
 changeGrainStock(store,-amount);
 groundLots.push(lot);
}
```

要点：

1. 每座水磨的在途上限是 **12 原粮**（含磨内 `millGrain` 和所有 `l.mill===mill` 的地面 lot）。
2. 单次最多创建 **6 原粮**的送料 lot。
3. 源仓遍历固定为 `[null, ...granaries()]`：先中央堆场，再按 `granaries()` 顺序。
4. `stockpileApproach` 对当前选定仓库寻找可达停靠点；它不是在所有仓库之间比较距离。因此“中央堆场优先 + 粮仓数组顺序”可能先选中一个较远但有货/可达的仓，而不是全局最近的有粮仓。

`src/40-pathfinding.js` 的 `stockpileApproach` 会收集中央堆场停靠点和所有合格粮仓的四边停靠点，再由 `reachableApproach` 选当前候选中的最短可达路径；但这只解决“选定仓内的最近停靠位”，不改变 `offerMillSupply` 的仓库遍历顺序。

### 2.2 水磨加工后的留岗条件很窄

`src/49-economy.js` 的 `grindGrain`：

```js
const amount=Math.min(6,b.millGrain);
b.millGrain-=amount;
const stay=b.millGrain>1e-7&&villagers.some(
 w=>w!==v&&readyWorker(w)&&w.state==='idle'
);
dropGoods(v,b,'food',amount,0,false,stay);
if(stay)v.wait=0;
```

只有“本批扣完后仍有原粮”且“此刻存在另一个 idle 居民”时，磨工才留在磨位。若一次只有 6 原粮、扣完后 `millGrain=0`，即使下一批正在路上，磨工也会走 `dropGoods(..., keepWorker=false)` 并释放岗位。

R10-G 已修正成品等待阈值：`jobLimit(mill)` 只统计**未被搬运者预留**的成品 lot；已有人认领的成品不再阻止下一批加工。源码位置为 `src/49-economy.js` 的 `jobLimit`：

```js
const waiting=fieldLots(b).filter(l=>l.kind==='food'&&!l.worker);
if(waiting.length>=(b.type==='mill'?2:hallWaitLimit))return 0;
```

因此本次实验中没有出现“两个未预留成品堵死水磨”的采样结果（`foodWaitLots` 峰值为 1，且最终为 0）。

### 2.3 水磨原粮走特殊直转路径，不进普通入仓/`deliveries.rawGrain`

`src/42-harvest.js` 的 `finishLot`：

```js
if(l.mill){
 if(!l.mill.removed)l.mill.millGrain=(l.mill.millGrain||0)+l.amount;
 if(!l.mill.removed){
  groundLots.splice(groundLots.indexOf(l),1);
  leaveLot(v);
  return;
 }
 ...
}
...
else if(key==='rawGrain'){
 ...
 changeGrainStock(l.store,gain);
}
```

带 `l.mill` 的原粮 lot 到达水磨后直接增加 `millGrain`，删除地面 lot 并释放搬运者；它**不会**走普通粮仓容量校验，也不会累加 `deliveries.rawGrain`。

这不是库存丢失：守恒账应单独列“磨内/在途”。本实验 `deliveries.rawGrain=0` 是因为 240 初始就放在中央库存，且水磨送料绕过普通入仓交付统计；不能据此误判原粮没有被搬运或丢失。

### 2.4 成品搬运与“磨工是否自己运”

`src/42-harvest.js` 的 `dropGoods`：

```js
if(keepWorker)return;
releaseVillager(v);
if(hasRoom(l)&&(!workOptions.haul||
 !villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle')))
 reserveLot(v,l,[{x:l.x,z:l.z}]);
```

只有当前没有其他 idle 居民时，刚释放的磨工才会立即预留自己的成品。若其他居民正处于搬运、走位或短暂不可调度状态，成品可能等待下一次 idle 分配。`offerPickup` 还有普通搬运 6 秒延迟；只有 `resources.autoFarm && foodLotBacklog()>=4` 时，紧急延迟才降到 0.75 秒。

`src/45-villager-ai.js` 的普通工人队列是：

```js
const workerTasks=['construction','mill','urgent','production','haul'];
```

固定农夫队列是：

```js
const farmerTasks=['field','mill','urgent','grain','haul','construction','production'];
```

`chooseIdleTask` 中已有 `v.post` 的居民会先尝试 `production`；但本受控实验没有农田自动排班、没有伐木，且采样中没有“仓内有粮但长期无人接单”的等待。因此不能把本次 54 的主因归因于“普通 haul 排在 production 后造成饥饿”。该排序在完整聚落的生产岗位争抢中仍可能重要，但需要全年/多岗位实验验证。

### 2.5 手磨与水磨的物流不对称

- 手磨在 `grindGrain` 中直接遍历中央/粮仓并扣 `grainStock`，不需要先把原粮实体搬到磨位；产出仍是地面 food lot，仍需搬运入库。
- 水磨必须经历“仓内原粮 → 带 `mill` 的地面 lot → 搬运到水磨 → `millGrain` → 成品 lot → 入库”的完整物理链路。
- 因而 R10-G 观察到的“多人手磨缓解原粮压仓”不能解释为水磨效率更高；它主要是绕开了水磨的实体送料、磨位退岗和在途缓冲约束，同时仍消耗磨工劳动与成品搬运。

## 3. 短探针：只改实验 harness，不改默认生产值

在 `experiments/balance/sim.mjs` 新增三个默认不会被游戏构建启用的字符串替换因子：

- `g2Buffer`：水磨在途缓冲 `12 → 24`。
- `g2Stay`：去掉留岗条件中的“另一个 idle 工人”判断，只保留“仍有原粮”。
- `g2SelfOutput`：水磨成品在没有其他 idle 搬运者时也强制由刚释放的磨工预留（`l.source==='mill'` 时不再要求“无其他 idle”）。

这些因子仅用于无头 VM 文本替换；`src/` 和发布 HTML 未改。

### 3.1 结果

| 探针 | 口粮产出 | 入库口粮 | 批数 | 入磨原粮 | 送料次数 | 加工墙钟秒 | 原粮搬运墙钟秒 | 期末仓内/磨内/在途 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| baseline | 54 | 54 | 9 | 60 | 11 | 45.4 | 122.1 | 174 / 6 / 6 |
| `g2Buffer` | **132** | 126 | 22 | 132 | 26 | 111.1 | 68.9 | 84 / 0 / 24 |
| `g2Stay` | 54 | 54 | 9 | 60 | 11 | 45.4 | 122.1 | 174 / 6 / 6 |
| `g2SelfOutput` | 54 | 54 | 9 | 60 | 11 | 45.4 | 122.1 | 174 / 6 / 6 |
| `g2Buffer+g2Stay` | 132 | 126 | 22 | 132 | 26 | 111.1 | 68.9 | 84 / 0 / 24 |
| `g2Buffer+g2SelfOutput` | 108 | 108 | 18 | 114 | 22 | 94.5 | 85.4 | 108 / 6 / 18 |
| 三者组合 | 108 | 108 | 18 | 114 | 22 | 94.5 | 85.4 | 108 / 6 / 18 |

说明：

- `g2Buffer` 单独把产出从 54 提到 **132**（产出 +78，约 +144%），入库从 54 提到 126；差额 6 是实验结束时已产出但仍被搬运者预留的一个成品批。
- `g2Stay` 在本场景没有额外收益：单批 6 原粮、到达节奏和搬运占用使“保留 idle 他人判断”不是当前主要卡点。
- `g2SelfOutput` 单独无收益；与更大缓冲组合后反而从 132 降到 108。强制磨工每批自己运成品会把成品交付串行回磨工的往返，不能替代独立搬运者。
- 所有探针原粮守恒差额均为 0。

这不是建议直接把默认缓冲改成 24。它只证明：**在“原粮充足、中央堆场到水磨较远、搬运人力有限”的短实验里，提高在途管道深度能显著减少磨工等料；但收益仍受物理运输、成品入库和实际 harvest 节奏约束，需要全年/多磨/多仓平衡测试。**

## 4. 与 R10-G 50 人年度结果的衔接

R10-G 已在 seed=101、一年、90 田、2 磨、3 仓的完整年度场景中得到：

| 方案 | 缺粮 | 断粮秒 | 水磨产出 | 手磨产出 | 口粮入库 | 冬末食物 |
|---|---:|---:|---:|---:|---:|---:|
| legacy | 42.5 | 24.25 | 84 | 0 | 72 | 0 |
| hand3 | 4.0 | 2.25 | 90 | 46 | 122 | 11.49 |
| hand5 | 0 | 0 | 96 | 72 | 130 | 15.50 |

R10-G2 解释了其中一个机制：水磨不是“只要有原粮就按 5 秒/6 单位连续产出”，而是受送料距离、12 单位在途缓冲、磨工退岗、成品搬运和仓储布局影响。多人手磨在年度积压场景中更快把仓内原粮转成可入库口粮，但手磨同样需要劳动时间和成品搬运，不能被表述成“免费绕过运输”。

## 5. 可落地的最小建议（按证据强度排序）

1. **先做仓储/布局，而不是先调磨工节拍。**
   - 水磨附近保留可达卸货位和粮仓/谷仓，避免中央堆场到水磨的长距离实体搬运。
   - 原粮在多个粮仓分散时，优先让就近仓供料；当前代码是中央堆场优先、粮仓按数组顺序，建议后续做“全局路径成本 + 仓容/预留量”的供料选择实验。
   - 本实验只验证了中央单源、直线约 5.7 格；就近多仓的收益尚未量化，不能写成已证实。

2. **若后续调整水磨缓冲，应作为完整平衡实验而不是默认数值热修。**
   - 实验探针显示 `12→24` 在 180 秒充足原粮场景可把产出提高到 132，但会增加在途原粮、搬运并发和仓储/预留复杂度。
   - 需在完整年度、多磨、农田收获脉冲、粮仓容量和人口增长下验证，避免高峰期大量原粮卡在途或挤占仓容。

3. **保留独立成品搬运，不建议让磨工每批自运。**
   - 强制 `l.source==='mill'` 由磨工自运的探针在缓冲扩大后反而降低产出。
   - R10-G 的“已预留成品不阻塞下一批”方向应保留；真正需要的是成品搬运者在收获/加工高峰不被低优先任务长期占用。

4. **多人手磨作为峰值缓冲，而不是永久替代水磨。**
   - 对人口增加后的原粮积压，手磨可在农闲工人和粮食缺口出现时提供并行加工；R10-G 年度数据支持其降低断粮。
   - 但手磨每批仍占用居民时间，且口粮仍需入库；水磨的价值应是稳定、低劳动成本的规模化加工，前提是物流不断料、成品不堵、磨位不必频繁往返。

5. **不要把“理论满负荷 216”作为游戏内预期。**
   - 216 只覆盖 180 秒内的纯加工间隔；真实周期还包括取粮、走路、搬运、入仓、退岗、重新派工和季节收获脉冲。
   - 本次实测 54 对应 9 个加工批、45.4 加工秒；缺口主要由物流并行节奏和运输距离解释，而不是加工公式本身。

## 6. 复现命令

```bash
cd /home/user/frosthold/_worktrees/r10-grind-logistics
node build.mjs

# 默认 12 人、240 原粮、10 仓、180 秒
G2_TAG=baseline node experiments/r10-grind-logistics/logistics-lab.mjs

# 单个探针
G2_TAG=buffer G2_FACTORS=g2Buffer \
  node experiments/r10-grind-logistics/logistics-lab.mjs

G2_TAG=stay G2_FACTORS=g2Stay \
  node experiments/r10-grind-logistics/logistics-lab.mjs

G2_TAG=self G2_FACTORS=g2SelfOutput \
  node experiments/r10-grind-logistics/logistics-lab.mjs

# 组合
G2_TAG=buffer-self G2_FACTORS=g2Buffer,g2SelfOutput \
  node experiments/r10-grind-logistics/logistics-lab.mjs
```

输出：

- `output/logistics-lab-<tag>.json`：汇总、事件、守恒和末态。
- `output/logistics-samples-<tag>.json`：每 2 秒队列/阶段采样。
- `output/repair-summary.csv`：探针精简表。

## 7. 测试与提交边界

已运行：

- `node tests/core.mjs`：**252/252 通过**。
- `node tests/budget.mjs`：**3/3 hard gates 通过**；仅有源码体积提示 `456,145/455,000 B`（超 1,145 B，非阻断）。
- `node tests/verify_market_r5.mjs`：**23/23 通过**。
- `node tests/verify_people_r5.mjs`：**41/41 通过**。

本次没有修改 `src/`，没有修改默认数值；`experiments/balance/sim.mjs` 仅新增三个默认不启用的实验因子。未提交 `frosthold-threejs.html`，未 push。

## 8. 未验证/局限

- 受控实验只有中央单源、10 个预建粮仓、无农田收获脉冲、无道路/季节/人口增长；不能直接外推到完整一年或 50/100 人聚落。
- “全局最近仓”“道路优先级”“搬运任务抢占”只做了源码判断，未做分布式多仓和道路对照实验。
- 缓冲 24 的收益来自脚本字符串探针，未经过完整年度、容量、存档和多磨平衡验证；不应直接进入默认数值。
- 阶段秒数是基于当前 tick 状态的启发式互斥分类；多人并行搬运时，人秒与墙钟秒不能直接相加。
- 未发现当前实验需要新增物流引擎或平行库存；本次只做只读统计和短探针。
