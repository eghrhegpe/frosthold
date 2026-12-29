# 功能评估：季节/年度事件与镇公告（确定性事件簿）

> 2026-12-29 · 评估 + 隔离分支 `exp/events-almanac`（worktree `_worktrees/events-almanac`；初版基点 `main@1bcc564`，原型阶段已 rebase 到 `feat/first-year-slice@71aa271`）。
> 已落地 S 原型 `src/19-almanac.js`（抢收预警 + 旅商待决换货 + 读档幂等）与场景 `tests/scenarios/s25_almanac.py`，验证结果见文末「原型实现记录」。
> 未碰主工作区 src/docs、golden.json、REPORT.md；未合并/推送。
> 关联：Round 1 矩阵 `docs/feature-eval-round1.md`（P0-1a 账本、P0-3 目标卡、P2-2 随机事件、P2-4 贸易/流民）；
> 已落地切片 `feat/first-year-slice@71aa271`（**未合 main**）：`src/17-causal-ledger.js` 只读 `resources.eventLog`（9 类、环形 100、`p2.afterLoad` 回填）+ 总览当前目标卡。
> 基线事实：季节长 90s（`src/50-world-step.js:14-23`，入冬时 `frostFields()` 结算并 `message()`）；
> 冬耗粮 `50:27`、冬耗柴 `50:28`、`p2.wellbeingStep(dt)` 钩子 `50:29`；人口增长 `50:39-41`（`popCap()` 在 `35:1` = 5+3×完工民居）；
> `save()` 整体序列化 `resources`（`60:2`），`load()` 整体替换后跑 `p2.afterLoad`（`60:3,19`）；
> 总览 `p2.pages.overviewLines` 经 `p2.overviewExtraHtml()` 渲染（`11:88,98` → `70:24`）；`data-action` 委托在 `70:58-64`；
> T6 golden 只快照 12 键（`tests/core.mjs:970-981`：t/season/food/wood/stone/pop/buildings/deliveries/removedForest/clearedRock/roads/villagerStates），T5 fuzz 每 tick 跑不变量（`890-938`）。

---

## Q1 功能感增量

目标不是"随机灾难列表"，而是让**日历、库存、人口、建筑状态在固定时点被镇长说出口**，并给玩家一次可执行的选择。三个具体瞬间：

1. **抢收倒计时（S，可感知强度：中）**
   秋季最后约 10 秒（`seasonTime>=80`），若仍有未收成熟田（复用 `frostFields()` 的判定口径），总览出现一条常驻公告："早霜将至：还有约 10 秒入冬，N 畦作物未收。"玩家此时能看到时间压力并加速/补农岗；入冬时既有 `frostFields()` 损失消息（`50:22-23`）与账本 `winter_start` 形成"预警→损失"的因果链。**只提示、不改数值**：不额外扣粮、不提前霜冻，避免与既有季节系数和 golden 相撞。

2. **旅商二选一（S–M，可感知强度：中高）**
   固定条件下（如第 2 年起每隔一个秋/冬，且皮革或粮食达到阈值）总览出现一张公告卡："行商愿以 4 张皮革换 10 份口粮（或反向）"，两个按钮 **接受 / 婉拒**。接受只在点击瞬间校验并原子扣减，写一条 `eventLog`；婉拒后本季不再出现。这给皮革（Round1 P2-1 指出的"只产不耗"）和过剩食物一个**玩家主动选择的出口**，比自动配方更有决策感，也正好落在 `frosthold-vs-banished-analysis.md:143,243` 的"贸易出口"建议上。

3. **流民来投（M，可感知强度：中高，但建议排在旅商后）**
   条件满足时（有空床位 `villagers.length<popCap()`、口粮≥阈值、健康允许增长）出现"流民请求加入"：接受走既有 `spawnVillager()` + 10 粮消耗路径（`50:39-40`），婉拒则记录"流民离去"。注意现有自动增长本身已经在播"新居民来到聚落定居"（`50:41`），**不做选择的流民事件只是重复这句话**；只有当它与自动增长有差异（例如增长被健康/住房卡住时的一次性救济，或接受有额外代价）才有增量。住房入住语义（Round1 P1-1 `house-occupancy`）尚未合入，"有空床位"目前只能用全局 `popCap()`，不能按栋/按入住数判断，文案只能说"住房容量"，不能说"还有 N 个床位"。

可选的低强度装饰：冬至/收获节等纯日历公告（S，文案向）。**不建议作为首发**：无效果、无选择，只是把 `50:23` 已有的季节 message 再抄一遍，且固定节奏很快变成噪声；"丰年/歉收"若只做读数（冬初对比本年原粮入库）可以做，但必须是派生统计而非新产量修正，否则等于悄悄改经济曲线。

工作量估计（均为单人、含测试）：

| 切片 | 规模 | 可感知强度 | 备注 |
|---|---|---|---|
| 抢收预警 + 公告状态/去重/读档 | **S**，新文件约 80–120 行 | 中（时序压力，不改变结果） | 边沿触发、每年轻一次；与 P0-1a 共用 `eventLog` 出口 |
| 旅商二选一（点击生效） | **S–M**，约 120–170 行 + 1 个场景 | 中高（首次主动交换） | 按钮路由可在新文件内挂监听，不改 `70` 分发链；费率/周期需标定 |
| 流民选择 | **M**，约 150–220 行 + 场景 | 中高但有契约摩擦 | 与自动增长、住房容量、P1-1 入住语义三重耦合，建议独立实验 |
| 丰年/歉收读数、节日 | S | 低 | 仅文案/统计，排队靠后 |

---

## Q2 契合与冲突

**契合点**

- **全局标量架构**：所有触发条件都是 `year/seasonIndex/seasonTime/gameTime/resources.* /villagers.length/buildings` 的纯函数判断，不引入个体状态；与"同质村民 + 全局速率"的现状一致，不需要家庭/逐人 AI。
- **确定性要求**：触发只用整数/浮点比较和固定阈值，**不使用 `Math.random()`/`rnd()`**（测试里的 xorshift 是 `tests/core.mjs:185` 外部 bot 用的，与游戏逻辑无关）。固定种子+固定动作序列下，"何时出现公告"完全可复算。
- **无资产程序化美术**：公告卡复用 `70-pages.js` 现有的 `listCard/pageSection/pageActions` 样式与 `data-action` 按钮，不新增模型/贴图/音效（音效是另一个独立缺口）。
- **存档模型**：`resources` 整体入档（`60:2`），新增的去重表/待决公告随资源自动落盘；旧档在 `p2.afterLoad` 回填，与 12/13/14/17 的迁移模式完全相同。

**与 Round 1 / 已落地切片的关系**

- **不重复 P0-1a 事件账本**：`eventLog`（`17-causal-ledger.js`，在 `feat/first-year-slice@71aa271`，**main 上尚不存在**）是"已经发生了什么"的只读流水；本方向是"将要发生/需要选择什么"的**调度层与待决交互**。展示上应复用它：预警、接受/婉拒、流民离去都作为新 `type` 写入同一条环形流，而不是再建一个日志数组。
- **与 P0-3 目标卡互补而非重叠**：目标卡（`goalState()`，同样在 first-year-slice）回答"现在缺什么、点哪里"，是**静态当前态**；抢收预警回答"还有多少秒入冬"，是**时间窗**。二者可在总览共存（目标卡由 `70` 模板直接渲染，公告经 `overviewLines` 插入）。但要注意合并顺序：两者都改总览视觉，`70-pages.js` 是 Round1 已标出的高冲突文件，整合者应先合 first-year-slice，再合本分支。
- **与 P2-2（随机事件）的差异**：Round1/根因报告把"早霜/疾病"列为"概率+预警+日志"（`frosthold-vs-banished-analysis.md:144,212,243`），并要求固定种子可复现。本题明确禁止 `rand()`，因此本方向是**条件确定性事件**：早霜只在"秋末仍有未收田"时触发，旅商只在"库存/年份门槛"满足时出现。代价是没有随机意外感、节奏可被玩家摸清；收益是 T6/T5 与多 seed 对照都能精确断言，且不破坏 golden。若未来要概率事件，应另开实验（固定种子 PRNG 注入 `p2.rng`，默认关闭），不要把 `Math.random` 直接写进 `50-world-step.js`。
- **与 P2-4（贸易/流民优先级）**：根因报告给的顺序是"贸易出口 > 教育 > 流民"（`:245`）。旅商是贸易站（未建）之前的**事件化轻量出口**，但它与未来"贸易站+固定商队"（`:143,211`）共享同一套汇率/库存校验/订单结构，建议把交易核心写成无 UI 的 `p2.trade.offer/accept/decline`，将来贸易站只换触发方式，不重写结算。流民则与现有自动增长（`50:39-41`）和未合入的 house-occupancy 重叠，降级为"有条件"。
- **与 P2-1 皮革衣物**：旅商是皮革的第二个出口（第一出口是裁缝铺）。两者不要同时自动消耗皮革；若旅商先合，裁缝铺的"皮革→衣物"在平衡上要重新标定，否则皮革会被两个出口抢空。这属于数值实验，不影响 golden（默认无交易时资源曲线不变）。

---

## Q3 实现路径

**建议编号与落点**：新文件 `src/18-almanac.js`（build 按文件名 glob 排序、自动补尾换行，见 `build.mjs:28-35`；**不要用 17**——first-year-slice 的 `17-causal-ledger.js` 尚未合入，合并时会撞同号文件）。只新增这一个源文件即可完成"预警 + 公告状态 + 按钮"的最小闭环，不改 `50-world-step.js` 共享行、不改 `60` 存档结构、不改 `70` 分发链（见下）。

**状态结构（持久化在 `resources.almanac`，区别于流水 `eventLog`）**

```js
resources.almanac = {
  fired: {},          // "1-3-frost_warn": true，每年每季每类只触发一次
  offer: null,        // 当前待决选择：{id, kind, year, season, expiresAt, payload}
  lastYear: 1,        // 年度派生统计用（如丰收读数），可缺省
  yearGrainStart: 0,  // 年初原粮/口粮基线（可选，用于丰年读数）
};
```

为什么不能只靠 `eventLog` 去重：环形 100 条会被刷掉（17 号文件 `while(length>100)shift`），且"待玩家选择的 offer"需要当前态、过期时间和读档恢复，日志只能事后查。`fired` 表是紧凑的幂等键；若 first-year-slice 合入，公告文案与流水镜像到 `p2LedgerPush(type,cause,extra)`，但**去重/待决状态仍留在 `almanac`**。

**Tick 触发**：包装 `p2.wellbeingStep`（`50:29`，在季节切换 `50:14-23` 和耗粮耗柴之后执行），与 17 号账本同一挂载模式。每 tick：

- 季节切换时更新 `year/season`（17 号账本已在 wrapper 里做了 `p2LedgerYear/p2LedgerSeason` 边沿，本文件若先合可自己存 `lastSeason`，不依赖 17）；
- 秋季且 `seasonTime >= FROST_WARN_AT`（建议 80s，即入冬前 10s）且 `frostFields()>0` 且 `fired[`${year}-${season}-frost`]` 不存在 → 推送公告 + 写 `fired`；
- 旅商：在换季/固定季节检查（如 `seasonIndex===2` 且 `year>=2` 且 `fired[year-merchant]` 未置、当前无 `offer`、库存满足门槛），生成 `offer`；**不自动成交、不自动扣资源**；
- offer 过期：到下一次季节切换（或 `gameTime>=expiresAt`）时清空，过期=无效果，不补扣、不改变人口。

**UI（只走现有扩展点）**

- `p2.pages.overviewLines.push(fn)`：返回当前公告文本；有 `offer` 时返回带按钮的 HTML：
  `<div class="listCard">…<button data-action="almanac:accept">接受</button><button data-action="almanac:decline">婉拒</button></div>`。
  `overviewExtraHtml()` 已在 `70:24` 总览页渲染，无需新增导航 tab、不动 `statGrid` 的 6 张卡（S23 精确断言）、不改"中央堆场 · 已入库 …"整句（S18）。
- 按钮点击：`70:58-64` 的委托在 `page:` 分支后没有兜底，未知 `data-action` 会静默忽略。两个选择：
  1. **推荐（零改 70）**：在 `18-almanac.js` 末尾另挂一个 `document.addEventListener('click', …)`，只匹配 `[data-action^="almanac:"]`，执行后 `save(); renderPage();`。两个监听器互不干扰（70 的监听器对未知 action 直接 return）。
  2. 若整合者愿意改共享文件，在 `70:64` 加一个 `if(act.startsWith('almanac:'))` 分支（约 8 行）。Round1 已提示 70 是冲突高发区，优先方案 1。
- 移动端：复用 `listCard`/`pageActions`，按钮自然换行；不做居中模态遮罩（`69-mobile-tools` 与浏览器互斥锁之外的额外 DOM 层级越少越好）。

**存档与读档**

- `p2.afterLoad.push(fn)`：`resources.almanac` 缺省回填；`fired`/`offer` 规整；若读档时已处于预警窗口且该年键未置，按"窗口仍在就补一次公告"处理（预警只读，补记安全），但**已过期的 offer 直接清空**，不把读档前的选择补成自动成交；`fired` 键随存档保留，防止同一局反复触发。
- 离线不推进时间（`60:19` 注释明确"离线收益已整体移除"），所以不存在"关闭期间错过预警"的补偿问题；读档后 `seasonTime` 原样恢复。

**测试与断言边界**

- T6 golden（`core.mjs:970-981`）只比 12 个键，`resources.almanac/eventLog` 不在其中；且自动触发**只写状态/文本、不改 food/wood/pop/buildings/deliveries/villagerStates**，因此 golden 逐字节不变。T5 fuzz（`890-938`）每 tick 校验守恒/有限性：`fired`/`offer` 是纯数据，不碰资源；offer 渲染需对 `resources` 缺字段、建筑被拆（若 payload 引用建筑）做可选链防护，避免 fuzz 随机拆房时 render 抛错。
- **点击成交路径必须有场景测试**（建议 `tests/scenarios/s25_almanac.py`，自动发现机制已存在）：固定脚本推进到旅商出现 → 断言 offer 与库存快照 → 点接受 → 断言皮革/口粮按汇率变化且 `eventLog` 有记录 → 刷新页面（或 `load()`）断言 `fired`/`offer` 不重复、已成交不回滚；婉拒路径断言当季不再弹、下一年可再触发。浏览器侧只跑该子集，不跑全量 `audit.py`（基线 1bcc564 已有 29 项旧断言漂移，任务明确不要修）。
- 若未来让流民/旅商**自动生效**（无点击、无默认不成交），T6 的 `food/pop/deliveries` 等键会移动，需要 `--update-golden` 且必须经多 seed 标定；本评估不建议在首次切片这么做。
- 与 first-year-slice 合并后，跑 `tests/scenarios/s24_first_year.py`（账本断言）确认新增 event type 不破坏其类型/条数预期；若 s24 对事件序列做精确快照，新增预警类型可能需要同步更新该场景（只在新场景/本分支内改，不动 golden.json）。

**最小可行切片（一句话）**

> 第 1 年秋末、仍有未收作物时，总览在入冬前约 10 秒出现**恰好一次**的抢收公告（只读、可回溯进事件簿、读档不重复）；旅商二选一作为紧接的第二个切片，成交才改库存。

验收：`node build.mjs` 成功；`node tests/core.mjs` 仍 132/132、golden 无 diff；新增 s25 场景覆盖"触发一次/接受扣减/婉拒不重复/读档恢复"；真机或 `py -3` playwright 抽帧确认 390px 下公告卡不溢出（按用户偏好，三维/界面质量以实际浏览器视觉审查为准）。

---

## Q4 风险

1. **确定性 golden 风险（低，但有前提）**：只读边沿事件不进 golden 12 键；风险只来自 (a) 自动成交/自动增员改了资源或人口，(b) 新增渲染异常让 T5 fuzz 抛错，(c) 某些未在 golden 中的 core 断言检查 `message()` 文本或 `resources` 全量。已 grep：`tests/core.mjs` 无 `message`/`eventLog` 断言（`audit.py` 的 S12.4 只针对狼袭横幅，且属于已知漂移基线）。合并前仍应跑一次 core 实证——本评估按硬预算未跑原型（见末尾）。
2. **存档迁移风险（中）**：`resources.almanac` 是新字段，旧档靠 `afterLoad` 回填；`fired` 键的年份口径必须与 `year` 递增一致（春换季 `50:21`），否则跨年会把去年的键误判为今年。offer 若引用了已拆除/不存在的建筑或已耗尽的资源，渲染与点击都要空值防护；读档时过期 offer 必须清掉，不能在玩家回来后补一个"自动成交"。
3. **UI/移动端风险（低-中）**：总览行已经较多（`12/13/14` 各推一行 + 目标卡 + 账本最近 3 条），公告再常驻会把"当季/库存"挤到首屏之外。对策：普通预警只占一行（与账本同区，新的在前），**只有待决 offer 才展开成带按钮的卡片**；同一时刻最多一个 offer；不新增导航页签（新页签要改 `70` 导航与 audit 选择器，收益低）。
4. **性能（很低）**：`frostFields()` 若每 tick 全量扫描农田，仅在秋季最后 10 秒调用即可（或复用 `cropStage` 状态），22×22 与现有农田规模下可忽略；不要每 tick 做字符串模板拼接长文本。
5. **范围膨胀（中，主要人为风险）**：早霜→疾病/虫害/火灾、旅商→贸易站/价格波动/多商队、流民→家庭/年龄/教育，每一个都是 M–L 且部分触碰人口与经济契约。本方向必须在"只读日历 + 一个点击交易"处收口；概率灾害与贸易站等独立成卡，不进同一 PR。
6. **玩家反感点（中）**：固定条件、固定节奏会显得"脚本感"，且预警若在玩家已经抢收完后仍弹（条件判断时机错误）会变成无效噪声；因此触发条件必须是"确有未收田"且边沿去重。商队/流民若频繁出现或给出不公平汇率，会被当成强制弹窗——默认不打断操作、不暂停、不自动选择，婉拒成本为零。
7. **平衡未标定（中）**：旅商汇率、触发年份/间隔、流民口粮门槛都没有多 seed 数据支撑（根因报告也要求新数值先实验）。首版应全部写成文件顶部常量并在文档标注"未标定"，且默认不改变任何既有资源曲线；成交是玩家自愿的额外流量，不影响 T6。
8. **合并冲突（低-中）**：`18-almanac.js` 是新文件、写域独立，天然不碰 `50/15/60/70`；但展示文案与 first-year-slice 的目标卡、账本行共享总览视觉，整合者需统一插入顺序（建议：目标卡 → 待决公告卡 → 账本最近事件 → 其它资源行）。

---

## Q5 结论

**有条件值得做，且建议拆成两步，先 S 后 S–M。**

- **第一步（推荐立即做，S）**：确定性的秋末抢收预警 + `resources.almanac` 去重/读档状态 + 复用 `eventLog` 的公告展示。它不碰数值、不碰 golden、不碰 `50/60` 共享行，直接补"时间压力可感知"和"事件可回溯"，与已落地的目标卡/账本是同一反馈层的最后一块拼图。
- **第二步（有条件，S–M）**：旅商二选一。前提是 first-year-slice 先合入、且接受"汇率/周期未标定、需 s25 场景 + 多 seed 对照"；它解决皮革/过剩食物的出口问题，是 P2-4 贸易线的事件化先行版，但不要与裁缝铺自动配方同时上线抢皮革。
- **流民选择暂不做**：与现有自动增长和未合入的住房入住语义重叠，"床位"在 `popCap()` 全局公式下也只能给粗粒度文案；等 P1-1 入住关系落地、或确认要做"增长受阻时的一次性救济"实验后再开卡。纯节日/丰年读数收益低，不单独做。

**最小垂直切片验收**：第 1 年秋末存在未收田时，入冬前约 10 秒总览恰好出现一次"早霜预警"（带剩余秒数/未收畦数），入冬后可在事件簿查到对应记录；刷新读档不重复弹、不补触发；`node build.mjs` 通过、`node tests/core.mjs` 132/132 且 golden 无 diff；新增场景覆盖边沿触发与读档幂等；390px 真机抽帧无溢出。旅商切片另加"接受扣减/婉拒过期/读档不重复成交"三个断言。

**原型已落地（2026-12-29）**：分支 rebase 到 `feat/first-year-slice@71aa271` 后，新增 `src/19-almanac.js`（18 预留给 living-fx、17b 预留给 yearbook），未改 `50/60/70`，core 132/132、s24 13 项与 s25 10 项全绿；详见文末「原型实现记录」。若从 main 独立合入，需先让 `17-causal-ledger.js` 就位，或把 `p2LedgerPush` 调用改成自包含兜底（当前已有 `typeof` 守卫，缺账本时不报错，只是不写流水）。

---

## 附：复现命令

```powershell
git -C D:\GameDev\projects\frosthold worktree add _worktrees\events-almanac -b exp/events-almanac 1bcc564
# 文档：_worktrees\events-almanac\_analysis\feature-events-almanac.md
# 实现阶段（建议在 first-year-slice 合入后）：
cd D:\GameDev\projects\frosthold\_worktrees\events-almanac
node build.mjs
node tests\core.mjs            # 期望 132/132，golden 无 diff
py -3 tests\scenarios\s25_almanac.py   # 新增场景；不要跑全量 audit.py（基线 29 项旧漂移）
```

---

## 原型实现记录（2026-12-29，rebase 到 `71aa271` 后）

分支已从 `1bcc564` rebase 到 `feat/first-year-slice@71aa271`（文档提交由 `53f3cd9` 变为 `943d765`），在其上落地可运行 S 原型。

**改动文件**

- `src/19-almanac.js`（新增，205 行，末尾换行；18 预留给 living-fx、17b 预留给 yearbook）。未改 `50-world-step.js`、`60-persistence-loop.js`、`70-pages.js`、`17-causal-ledger.js`。
- `tests/scenarios/s25_almanac.py`（新增，10 项浏览器断言）。

**状态与触发键**

- `resources.almanac = {fired:{}, nextId, offer}`，随 `resources` 整体入档；`p2.afterLoad` 回填 `fired`/`nextId`，并清空年份/季节已过期的 `offer`。
- 早霜：`fired["frost:<year>:<season>"]`；秋季 `seasonTime>=80`（入冬前 10 秒）且 `almanacStandingCrops()>0`（与 `frostFields()` 同口径：`isField` 且 `crop.heat!=null`，**只读不调 `frostFields()`**，避免提前清作物）。
- 旅商：`fired["merchant:<year>"]`；第 2 年起、秋初 `seasonTime>=12`，且皮革≥2 或工具≥1 时生成当季 `offer`；offer 仅在出现的 year/season 有效，换季与读档过期均清空，**不自动成交**。
- 事件镜像进 `resources.eventLog`：`frost_warning`、`merchant_offer`、`merchant_trade`、`merchant_decline`（通过 `Object.assign(P2_LEDGER_LABELS,…)` 补中文名；`p2LedgerPush` 有 `typeof` 守卫，缺 17 号文件时不报错）。
- 展示：`p2.pages.overviewLines` 动态 `unshift`/`splice`——无活跃预警或待决公告时摘除该行，不产生空 `pageSection`；实时预警文案为「还有约 N 秒入冬，M 畦作物仍在地里」。旅商卡片按钮用独立属性 `data-almanac-action="trade|decline"`（`data-almanac-opt` 标选项），在 `document` 上委托，不碰 `70-pages.js` 的 `data-action` 分发链；库存/容量不足时按钮 `disabled`。
- 成交原子性：点击时再次校验库存与 `foodCap()`，先 `p2.food.add('grain',n)`，若实际入账不足则 `p2.food.consume(gained)` 回滚并提示；只有全额入账才扣皮革/工具、写 `merchant_trade`、清 offer、`save()+renderPage()`。自动 tick 路径零资源/人口改动。
- 读档幂等：不在 `afterLoad` 补记霜冻边沿（避免 S24.6 存档流水比对漂移）；读档时若仍在预警窗口，由派生函数实时展示，日志只在首次跨阈值时写。

**验证结果（本机 Windows + Node v22 + `py -3` Playwright）**

- `node build.mjs`：成功，22 modules，`frosthold-threejs.html` 213,438 B（产物不入库）。
- `node tests/core.mjs`：**132/132 passed**，boot 53 个 sim，99,174 ms；T6 golden 12 键无 diff，T5 fuzz 不变量通过（嵌套 `almanac` 对象不在标量校验列）。
- `py -3 tests/audit.py frosthold-threejs.html s24 s25`：**s24 13/13、s25 10/10，全绿**。s24 确认 6 张 `.statCard`、目标芯片、「最近事件」行与存档/旧档回填均未被新公告打破；s25 覆盖：
  - 新档 `almanac` 回填且无公告、目标卡与 6 卡在位；
  - 秋末有作物时恰好 1 条 `frost_warning` 且横幅显示，窗口内继续推进不重复，入冬后实时横幅消失（账本历史行仍保留，属预期）；
  - 第 2 年秋旅商 offer 生成，点接受扣 2 皮革、口粮 +12、写 `merchant_trade`、清 offer；
  - 婉拒写 `merchant_decline`，同一年不再弹；
  - 存档/读档保留 `fired` 与 offer 清理；删 `resources.almanac` 的旧档回填；四个页面无 console error。

**遗留与边界**

- 17 号文件的 `p2LedgerText` 没有 `frost_warning/merchant_*` 专属文案分支，账本历史行目前只显示类型中文名（如「早霜预警 · 第1年秋 ·」），未带畦数/汇率明细；本次刻意不改 17（提交范围只含 19、s25、本文档）。整合时可在 17 加 4 个分支，或在 19 内包装 `p2LedgerText`。
- 汇率（2 皮革/12 粮、1 工具/14 粮）、旅商年份与季节时点均为未标定常量（文件顶部 `ALMANAC_*`），无多 seed 平衡；因只在玩家点击时改资源，不影响 T6 golden。
- 流民事件未在本原型做（与既有自动增长 `50:39-41`、未合入的 P1-1 入住语义耦合）。
- 未单独截 390px 移动端图；浏览器场景在 Chromium 实测渲染与点击无报错，卡片沿用 `listCard/pageActions` 响应式样式。
- 未跑全量 `audit.py`（基线 1bcc564 起即有 29 项旧断言漂移）；仅跑 s24/s25 子集。


分支：`exp/events-almanac`；文档提交后 commit hash 见本任务最终回复。
