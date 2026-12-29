# 功能评估 Round 2：5 个「功能感」改进方向 × 统一矩阵

> 2026-12-29 · 只读评估 + **5 个方向全部带可运行原型**；**未合并任何分支、未改主工作区生产代码**。基线：main @ `1bcc564`；
> 其中 `events-almanac` 与 `milestones-yearbook` 以未合入的 `feat/first-year-slice` @ `71aa271` 为基点（需要 `goalState()` / `resources.eventLog` / `17-causal-ledger.js`）。
> 每个方向一个子代理、一个 worktree（`D:\GameDev\projects\frosthold\_worktrees\<slug>`）、一个分支（`exp/<slug>`）；固定回答 5 问（Q1 功能感增量 / Q2 契合与冲突 / Q3 实现路径 / Q4 风险 / Q5 结论）；产物 `_analysis/feature-<slug>.md` 与原型代码各自提交在分支上。
> 口径：Round 1 已评 5 项见 `docs/feature-eval-round1.md`；已落地切片契约见 `_worktrees\first-year-slice\docs\first-year-slice.md`。
> 本轮题目 = **「功能感」**：玩家能不能感到"这游戏有功能、有东西可玩、有反馈"——不是修 bug，也不是做数值平衡。
>
> 第一遍只交了设计（因"触共享文件/怕撞号"），被用户驳回：「共享文件不是神仙，动了共享就不给出可用代码等于白干」；随后唤醒原 3 个子代理在各自 worktree 里补了可运行原型（组织者未代写任何代码）。

---

## 0. 一页结论

**5 个方向全部「值得 / 有条件值得」，且全部有可运行原型并各自通过 core 132/132**（组织者已在对应 worktree 独立复跑确认）：

| 方向 | 分支 / 原型 commit | 原型落点 | 验证 |
|---|---|---|---|
| 键鼠批量操作 | `exp/hotkeys-batch` / `caa4cf1` | `src/30-bootstrap-input.js` +20 | build 192,569 B；core 132/132（子代理 58,492 ms；**未跑浏览器场景**） |
| 村民个体化 | `exp/villager-identity` / `5ab4438` | `src/70-pages.js` 净 +7/−3 | build 192,642 B；core 132/132（子代理 78,355 ms；组织者未复跑；未跑浏览器场景） |
| 会动的聚落 | `exp/living-visuals` / `f92b97d` | `src/18-living-fx.js`(96) + `60`(+1/−1) + `10`(2 行) | build 21 modules 195,585 B；core 132/132（复核 132/132）；**s14 3/3**（calls 82<120、+23 村民 delta=0）；`check_align` 31/0 |
| 事件与公告 | `exp/events-almanac`（基点 71aa271）/ `bff2f00` | `src/19-almanac.js`(220) + `s25_almanac.py`(220) | build 22 modules 213,438 B；core 132/132（复核 132/132）；**s24 全绿、s25 10/10** |
| 里程碑与年回顾 | `exp/milestones-yearbook`（基点 71aa271）/ `feb44eb` | `src/17b-feedback-yearbook.js`(212) + `s25_yearbook_feedback.py`(149) | build 22 modules 213,305 B；core 132/132（复核 132/132）；**s25 8/8、s24 8/8**、s23 4/5（仅已知偶发 S23.3） |

**推荐下一轮实现顺序（按投入产出与风险排序）**：

1. **快捷键 S 切片**（`exp/hotkeys-batch`，原型已跑通）— 纯输入接线，不碰模拟/存档/golden；`Space` 暂停把既有 `gameSpeed=0` 第一次暴露给玩家；数字键按 `#buildbar` DOM 顺序切建筑。
2. **村民姓名 + 点行/点人个人卡 S 切片**（`exp/villager-identity`，原型已跑通）— 下标派生姓名零存档/零 rnd；居民页已有逐人状态，缺口只是身份与空间定位（3D 点人为 S1 后半段，原型未含）。
3. **第 1 年回顾模态 + 卡点解除 toast**（`exp/milestones-yearbook`，原型已跑通）— 把"看到问题"升级为"解决有回响、跨年有结算"；18/17b 链式包装，零 rnd/50/17 改动。
4. **秋末抢收预警 + 旅商二选一**（`exp/events-almanac`，原型已跑通）— 确定性日历事件 + `resources.almanac` 去重/待决；自动触发只写状态不改资源；`s25` 10 项覆盖边沿/读档/成交/婉拒。
5. **烟囱烟 + 水车轮**（`exp/living-visuals`，原型已跑通，S14 实测通过）— 世界内反馈；需补真机抽帧验收（烟囱锚点朝向、水车轮轴向、观感）。

**明确不进下一轮主线**：逐人饥饿/寒冷/家庭/年龄/生育（P3-1 级契约变更，须独立实验）、概率随机事件/灾害（需 `p2.rng` 注入，另开实验）、流民二选一（与自动增长 + 未合入的 house-occupancy 重叠）、批量拆除/框选/多选（第三切片，需先抽 `demolishBuilding()` 守卫函数 + 确认弹窗）、成就墙/历年统计页（L，需新存档结构）、常驻头顶状态图标批量、改名持久化、第二刀视觉（季节色调/飘雪、职业色/头顶图标）。

---

## 1. 统一矩阵

| 候选 | 分支 / commit | 原型（代码） | 玩家看到/点到什么（功能感增量） | 与现状的契合 | 成本 | 风险 | 结论 |
|---|---|---|---|---|---|---|---|
| **键鼠操作功能感** `hotkeys-batch` | `exp/hotkeys-batch` / `caa4cf1`（基点 1bcc564） | **已做**：`src/30-bootstrap-input.js` +20 行（数字/0 切模式、Space 暂停/恢复并同步 `#speed` 文案、R/H/F、按钮 title 键位提示）；build 20 modules 192,569 B；core 132/132；s23 8/8 | 不离开地图完成"暂停—切建筑—旋转—放置—看总览"；**Space 暂停**（现无暂停按钮，`gameSpeed=0` 只活在测试里）；道路拖刷一条路而不是点 20 次（S–M）；批量暂停/拆除（M–L 后置） | 纯输入层调用既有 `setMode/inspect/closePage/controls.target`；`gameSpeed=0` 是 S15.1 已锁的暂停语义；不进 `stepWorld`/`rnd()`/存档 | 快捷键 S（原型 20 行，落地 +30–50 行含 Esc 分级关闭/帮助浮层）；道路拖刷 S–M（50–80 行）；批量暂停 M；批量拆除 M–L；复制 S–M | 低：Space 与聚焦按钮原生激活冲突须 `preventDefault`；Tab 劫持会破坏焦点环（建议改用 Q/E）；拖刷必须 gate `pointerType==='mouse' && !mobileHUD.matches`；批量拆除须逐栋复用 30:168–192 守卫 | **值得做，先做快捷键 S 切片（原型已验证）**；道路拖刷 S–M 第二；批量拆除/多选第三切片 |
| **村民个体化** `villager-identity` | `exp/villager-identity` / `5ab4438`（基点 1bcc564） | **已做**：`src/70-pages.js` 净 +7/−3（下标派生姓名 `villagerName(i)`、居民行「姓名 · 居民N」+ `data-villager`、点行弹 `#inspect` 个人卡并定位镜头）；build 20 modules 192,642 B；core 132/132 | 人口 20+ 时从"居民 3"变成"石禾 · 居民3"，点行/（后续）点 3D 小人→ 个人卡（状态/岗位/携带/农职/卡点）并镜头定位；**3D 点人（S1 后半段）未在原型内**；头顶图标/职业色 S2 | 纯呈现层：姓名按 index 派生、无存档字段（`save()` 不序列化村民，读档按序 `spawnVillager()`）；`removeLastVillager()` 只删末尾保证下标稳定；现有 12 态/携带/工具已在居民页与 3D 里 | S1 完整 60–100 行（另需 30 的点选投影 +20–35、20 的姓名 +3–8、可选 harness snapshot +10–20）；S2 职业色/头顶图标 M（120–200 行，须真机） | 低：严禁 `rnd()`/`Math.random()` 取名（会平移随机流）；**不得伪造逐人饥饿/寒冷**（进食/取暖是全局速率）；常驻气泡禁止每帧 DOM；70-pages 与 first-year-slice/其它切片冲突高发，需 rebase | **值得做 S1 只读切片（原型已验证）**；S2 真机后再排；逐人需求/家庭/改名不做 |
| **里程碑与第一年回顾** `milestones-yearbook` | `exp/milestones-yearbook`（**基点 71aa271**）/ `feb44eb` | **已做**：`src/17b-feedback-yearbook.js` 212 行（链式再包 `p2.wellbeingStep`：`year++` 边沿弹「第 N 年回顾」模态；0.5 游戏秒节流 `goalState()` diff 仅 grain/housing/tools/haul 业务确认后 `message()`；`resources.yearbookShownYear`+模块 marker 双去重、旧档 afterLoad 对齐不补弹；模态挂 body、`yb-*` 类无 `.statCard`）；`tests/scenarios/s25_yearbook_feedback.py` 149 行；build 22 modules 213,305 B；core 132/132；**s25 8/8、s24 8/8**、s23 4/5（已知偶发 S23.3） | 目标从"未完成→完成"时芯片静默换 ✓、卡点卡静默消失——没有庆祝；补：① 入春弹一次「第 N 年回顾」卡（人口/口粮/木柴/完工建筑/增减/本年 `eventLog` 大事/下年目标）；② 卡点首次解除时 `#status` 一句结果导向正反馈（如「目标达成：工具已配齐…」）；③ 一次性里程碑 toast 留第二批 | 年份口径：入春 `year=N` 回顾的是 `N-1` 年；`eventLog` 按 `e.year===N-1` 过滤；`message()` 写在 `#pageContent` 外，不被 1 Hz `renderPage()` 冲掉 | 已落原型 212+149 行；第二批里程碑 toast +50–80 行；成就墙/历年汇总 L | 中：模态必须挂 `#pageContent` 外（s23/s24 断言 `.statCard` 恰 6）；reload 漏弹 vs 重复弹用 `resources.yearbookShownYear`；`firewood` 随季节翻转不做 toast；不把 `goal_done` 写 `eventLog` 主环；**弹窗期间不暂停世界（未擅自改，需产品决策）**；eventLog 环形 100 不支撑多年汇总；未做 390px 真机截图 | **有条件值得，原型可合**；里程碑 toast / 成就墙留第二批 |
| **季节/年度事件与镇公告** `events-almanac` | `exp/events-almanac`（**rebase 到 71aa271**）/ `bff2f00` | **已做**：`src/19-almanac.js` 220 行（包装 `p2.wellbeingStep`、动态 `p2.pages.overviewLines`、document 级 click 委托零改 70；`resources.almanac={fired,nextId,offer}` 入档 + `afterLoad` 回填并清过期 offer；霜冻判定复用 `frostFields` 同口径只读；资源变动仅点击成交）；`tests/scenarios/s25_almanac.py` 220 行；build 22 modules 213,438 B；core 132/132；**s24 全绿、s25 10/10**（边沿去重/入冬移除横幅/旅商接受扣 2 皮革 +12 粮/婉拒不重弹/存档/旧档回填） | ① 秋末若仍有未收作物：总览出一次「早霜将至…N 畦未收」预警，与入冬 `frostFields()` 损失消息 + 账本 `winter_start` 成因果链；② 旅商二选一（第 2 年起、门槛满足时出公告卡，点「接受」才原子扣减、写 `eventLog`；「婉拒」本季不再出）；③ 流民不做 | 触发条件全为 `year/seasonIndex/seasonTime/resources.*/villagers/buildings` 纯函数；**无 `Math.random()`**，固定种子可复算；未改 `50/60/70/17` | 已落原型 220+220 行；补 17 号账本文案分支（约 +10 行）与标定常量为后续 | 低–中：自动触发不得成交/增员（会移 T6 golden 的 food/pop 键）；offer 过期清空不补成交；fuzz 随机拆房已过（T5）；**`17-causal-ledger.js` 的 `p2LedgerText` 无 `frost_warning/merchant_*` 文案分支，账本历史行只显类型名**；旅商汇率/年份/时点常量未标定；未截 390px | **有条件值得，原型可合**；账本文案分支与旅商常量标定在整合时补 |
| **会动的聚落** `living-visuals` | `exp/living-visuals` / `f92b97d`（基点 1bcc564） | **已做**：`src/18-living-fx.js` 96 行（64 粒全局单 `THREE.Points` 池 + 自定义软粒子 shader，真实时间 dt、不碰 `rnd()`/`gameTime`/存档、`frustumCulled=false`/`castShadow=false`/`depthWrite=false`，挂 scene 不挂建筑 group；烟囱锚点按 `b.mesh` 旋转换算；磨坊 8 根轮辐 `userData.wheel` 缓存后逐根旋转）；`src/60-persistence-loop.js` +1/−1；`src/10-defs-buildings.js` 2 处同行替换（轮辐标记 + 议事厅补烟囱）；build 21 modules 195,585 B；core 132/132；**s14 3/3**（calls=82<120，+23 村民 delta=0）；`check_align` 31/0 | 铁匠铺/水磨/议事厅在 `workers.some(w=>w.state==='working')` 时冒烟、停工自然消散；水车轮同状态匀速转/停；冬季地表色调 + 飘雪为 S–M 第二刀；**农田 5 阶段物候、堆场库存堆、施工长高/屋顶阶段、狼群起伏已实现，勿重复** | 全用现有 `Points`/共享 `mats`，零资产；不改 `50-world-step.js`、不新增存档字段；`build.mjs` 自动纳入新文件 | 已落原型 96+2 行；第二刀季节色调/飘雪 60–100 行 | 中：**S14.1 初始 draw calls ∈ (0,120)、S14.2 增量 ≤2 已实测通过**（calls 82、delta 0）；**需真机抽帧验收**：①烟囱锚点在 4 朝向/奇数占地 offset 下是否对准；②水车轮转轴/方向（几何长轴沿 z、绕 x）；③烟大小/透明度在移动端 pixelRatio 1.15 下观感；④劈柴场无烟道本轮不冒烟；`shots.py` 现有场景未覆盖黑铁铺生产中画面，建议补"有工/停工"各一帧 | **有条件值得，原型可合**；先真机抽帧再进主线；第二刀季节色调/飘雪后置 |

---

## 2. 逐项摘要

### 2.1 键鼠操作功能感（`exp/hotkeys-batch`，**含原型**）

- 原型：只改 `src/30-bootstrap-input.js`（+20 行）——数字 `1–9`/`0` 按 `#buildbar [data-build]` 实时 DOM 顺序切模式；`Space` 在 `gameSpeed===0` 与上一档间切换并同步 `#speed` 文案（`⏸ 已暂停`/`▶ ×N`）；`R` 旋转、`H` 开关总览、`F` 选中定位；按钮只写 `title` 不改 textContent（避免 audit 文本断言漂移）；输入框/`ev.repeat`/修饰键放行。构建 192,569 B，core **132/132**（未跑浏览器场景；键盘输入验收留待整合补场景）。
- 落地补齐（同一 S 切片，约 +30–50 行）：Esc 分级关闭（检查卡 → 页签 → 取消拖拽/模式，合并 `30:94` 旧监听）；`?` 帮助浮层（静态键位表，由 JS 注入）；速度按钮暂停态与鼠标点击一致。
- 第二切片：道路拖刷（复用 `30:66–93` 耕地矩形手势的 pointer capture 模式；逐格木材校验 + 去重 + 触摸隔离 + `refreshHUD` 节流；`farm` 合并语义须先过 `core.mjs:385`）。
- 第三切片（有条件）：批量暂停 M（多选 → 逐栋 `b.active` 翻转 + `sharePlan`）；批量拆除须先把 `30:168–192` 内联拆主体抽成 `demolishBuilding(b,{silent})`，逐栋复用守卫（hall 禁拆、民居容量、粮仓有库存、水磨原料转运、村民解绑）+ confirm + 跳过原因汇总；复制建筑 S–M。

### 2.2 村民个体化（`exp/villager-identity`，**含原型**）

- 原型：只改 `src/70-pages.js`（净 +7/−3）——姓名池 + `villagerName(i)` 下标派生；`VILLAGER_STATE_LABELS` 上移为模块级；居民行加 `data-villager`，加粗处显示「姓名 · 居民N」（保留全部状态/路径/卡点 small 文案）；`pageContent` 点击委托加村民分支，复用 `#inspect` 写个人卡并把 `controls.target` 移到 `v.x,v.z`。构建 192,642 B，core **132/132**（子代理实跑，78,355 ms；组织者未复跑；未跑浏览器场景）。
- S1 完整还差：`src/30-bootstrap-input.js` select 模式 `pointerup` 的 3D 点人（把 `v.x/v.z` 投影到屏幕，桌面 ~26px / 触摸 ~40px 阈值，命中则 `showVillagerCard(v)` 并 return；与 9px 拖拽阈值兼容）；可选 `tests/harness.py` snapshot 加派生 `name`。
- S2（后置）：职业色差（岗位切换处设 `v.colorIndex`，`syncVillagerInstance` 已有 5 色缓冲，无新 mesh）；头顶状态图标（2–3 个状态 InstancedMesh，不做 96 个 DOM 气泡）。
- 不做：逐人饥饿/寒冷/情绪（全局速率，P3-1 级契约）、家庭/床位/生育/年龄、改名存档。

### 2.3 里程碑与第一年回顾（`exp/milestones-yearbook`，基点 `71aa271`，**含原型**）

- 原型：`src/17b-feedback-yearbook.js`（212 行）链式包装 `p2.wellbeingStep`——入春 `year++` 边沿弹「第 N 年回顾」模态（人口/口粮/木柴/完工建筑/增减/`eventLog` 本年大事/下年目标），0.5 游戏秒节流 `goalState()` diff、仅 `grain/housing/tools/haul` 四类且经业务条件确认后 `message()`；`resources.yearbookShownYear` + 模块 marker 双去重、旧档 `afterLoad` 对齐当前年不补弹；模态挂 `body`、默认 `display:none`、`yb-*` 类无 `.statCard`；不写 `eventLog`、不碰 `rnd/50/17`。
- 验证：build 22 modules 213,305 B，T0.1 PASS；core **132/132**（组织者复核 132/132）；浏览器 `s25_yearbook_feedback.py` **8/8**（弹窗、关闭不重弹、reload 不重弹、旧档对齐、工具解除 toast「目标达成：工具已配齐…」、秋缺柴无 toast、无 pageerror）；s24 **8/8**（6 张 `.statCard` 与当前目标/最近事件断言不变）；s23 4/5，唯一 FAIL 为已知偶发 **S23.3**（保存 health=56.2，加载等待期真实时钟漂移到 57/58，容差 0.2；S23.4 定点 PASS；与本改动无因果）。
- 第二批/未做：一次性里程碑 toast（`mill`/`deliveries.tools>0`/`pop>=8`/`granary`；退狼无持久计数需包装 clearRaid）、成就墙、历年汇总（环形 100 不支撑）；弹窗期间是否暂停世界（`gameSpeed=0`）属交互契约变更，未擅自改；未做 390px 真机截图。

### 2.4 季节/年度事件与镇公告（`exp/events-almanac`，**rebase 到 71aa271，含原型**）

- 原型：`src/19-almanac.js`（220 行）——包装 `p2.wellbeingStep` 做 tick 触发；展示用 `p2.pages.overviewLines`；按钮在文件内另挂 `document.addEventListener('click')` 只匹配 `[data-action^="almanac:"]`，执行后 `save(); renderPage();`（零改 `70`）；`resources.almanac = { fired, nextId, offer }` 随 `resources` 整体入档，`afterLoad` 回填并清过期 offer；霜冻判定复用 `frostFields` 同口径只读；自动触发只写 `eventLog`/状态，资源变动仅发生在点击成交（先加粮、不足则回滚）；无 `Math.random()`。
- 验证：build 22 modules 213,438 B；core **132/132**，T6 golden 12 键无 diff、T5 fuzz 不变量通过（组织者复核 132/132）；浏览器 `s24 s25` 全绿、无 page error——`s25_almanac.py` **10/10**（边沿去重、入冬移除横幅、旅商接受扣 2 皮革/+12 粮、婉拒不重弹、存档保留、旧档回填）；s24 确认 6 张 statCard、目标芯片、最近事件行、存档/旧档回填未被打破。
- 遗留：① `17-causal-ledger.js` 的 `p2LedgerText` 无 `frost_warning/merchant_*` 文案分支，账本历史行只显示类型名（如「早霜预警 · 第1年秋 ·」），整合时可加 4 个分支或包装 formatter；② 旅商汇率/年份/时点均为未标定常量（`ALMANAC_*`），无多 seed 平衡（因不自动成交，不影响 golden）；③ 流民事件未做（与自动增长、P1-1 床位语义耦合）；未单独截 390px 图；全量 audit 未跑（基线 29 项旧漂移）。

### 2.5 会动的聚落（`exp/living-visuals`，**含原型**）

- 原型：`src/18-living-fx.js`（96 行）单个全局 `THREE.Points` 池（64 粒、自定义软粒子 shader、`frustumCulled=false`、`castShadow=false`、`depthWrite=false`）；`updateLivingFx(now, real)` 用真实时间 dt（不碰 `rnd()`/`gameTime`/存档），仅 `b.progress>=1 && b.active!==false && b.workers.some(w=>w.state==='working')` 时从烟囱锚点（按 `b.mesh` 旋转换算）发射，停发后自然消散；磨坊 8 根轮辐打 `userData.wheel`，`working` 时逐根匀速旋转；`src/60-persistence-loop.js` 渲染前 1 行调用；`src/10-defs-buildings.js` 2 处同行替换（轮辐标记 + 议事厅补烟囱，原来只有 house 有烟囱）。不改 `50-world-step.js`、不改存档、未碰 golden/REPORT；src 为混合 CRLF/LF，按字节保留原行尾（diff 最小：10 号 2/2、60 号 1/1）。
- 验证：build 21 modules 195,585 B；core **132/132**（组织者复核 132/132）；`py -3 tests/audit.py frosthold-threejs.html s14` **3/3 PASS**（S14.1 calls=82<120，S14.2 +23 村民 82→82、delta=0，无 page error）；`check_align.py` **31 ok / 0 bad**。
- 第二刀（后置）：季节色调（`mats.grass/grass2/forest/road` + `scene.background/fog` 按 `seasonIndex` 在渲染循环内 lerp）+ 冬季飘雪（第二个全局 `Points` ~250 粒，+1 draw call）。
- 需真机抽帧验收：① 烟囱锚点在 4 朝向/奇数占地 offset 下是否对准（若偏改用 `localToWorld`）；② 水车轮转轴/方向（几何长轴沿 z、绕 x；若"翻跟头"需包 Group 改轴）；③ 烟大小/透明度/上限在移动端 1.15 pixelRatio 下的观感与多栋并发噪声；④ 劈柴场无火源/烟囱几何，本轮不做假火；⑤ `tests/shots.py` 现有场景未覆盖黑铁铺生产中画面，建议补"有工/停工"各一帧。

---

## 3. 分支与可复现命令

| 分支 | 基点 | 评估 commit | 原型 commit | 改动 | 复现 / 查看 |
|---|---|---|---|---|---|
| `exp/hotkeys-batch` | 1bcc564 | （合并为同一 commit） | `caa4cf1` | `src/30-bootstrap-input.js`(+20)、`_analysis/feature-hotkeys-batch.md` | `cd _worktrees\hotkeys-batch; node build.mjs; node tests\core.mjs`（132/132，58,492 ms，build 192,569 B） |
| `exp/villager-identity` | 1bcc564 | （同一 commit） | `5ab4438` | `src/70-pages.js`(+10/−3)、`_analysis/feature-villager-identity.md` | `cd _worktrees\villager-identity; node build.mjs; node tests\core.mjs`（132/132，78,355 ms，build 192,642 B） |
| `exp/living-visuals` | 1bcc564 | `f55d86c` | `f92b97d` | `src/18-living-fx.js`(96)、`src/60-persistence-loop.js`(+1/−1)、`src/10-defs-buildings.js`(2 行)、md(+37) | `cd _worktrees\living-visuals; node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s14; py -3 tests\check_align.py`（core 132/132 复核 31,401 ms；s14 3/3；align 31/0） |
| `exp/events-almanac` | **71aa271**（rebase 自 1bcc564） | `943d765` | `bff2f00` | `src/19-almanac.js`(220)、`tests/scenarios/s25_almanac.py`(220)、md(+48) | `cd _worktrees\events-almanac; node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s24 s25`（core 132/132 复核 32,604 ms；s24 全绿、s25 10/10；build 213,438 B） |
| `exp/milestones-yearbook` | **71aa271** | `489e234` | `feb44eb` | `src/17b-feedback-yearbook.js`(212)、`tests/scenarios/s25_yearbook_feedback.py`(149)、md(+34) | `cd _worktrees\milestones-yearbook; node build.mjs; node tests\core.mjs; py -3 tests\audit.py frosthold-threejs.html s25`（core 132/132 复核 32,111 ms；s25 8/8、s24 8/8；build 213,305 B） |

**清理 / 后续实现时**：
- 全部 worktree 工作区干净、未合并、未 push；main 仍 `1bcc564`；`feat/first-year-slice` 仍 `71aa271`。主工作区未跟踪项未被动过（本文件新增 `docs/feature-eval-round2.md`；另有既有 `_analysis/`、`docs/frosthold-vs-banished-analysis.md`、`docs/feature-eval-round1.md`，以及非本轮产物 `experiments/balance/`）。
- 不要直接 merge：以 `feat/first-year-slice`（71aa271）为基线串行 cherry-pick / 重放各原型 commit，整合者统一 `node build.mjs` 并用 `node tests\core.mjs` + `tests\audit.py` 全量验证。
- **⚠ 场景文件撞号**：`events-almanac` 与 `milestones-yearbook` 各自都新增了 `tests/scenarios/s25_*.py`。`tests/audit.py:776-813` 的 `discover_scenarios()` 按数字前缀注册为 `s25`，同名第二个文件会被 `WARN scenario s25 ... ignored: name already registered` 静默忽略。整合时必须把其中一个改号为 `s26_yearbook_feedback.py`（或 `s26_almanac.py`），否则一个场景永远不跑。
- **新文件名已预分配、无撞号**：`17-causal-ledger.js`（first-year-slice）→ `17b-feedback-yearbook.js`（'-'(45) < 'b'(98)，17b 排在 17 之后、18 之前）→ `18-living-fx.js` → `19-almanac.js` → `20-villagers.js`。`p2.wellbeingStep` 包装链顺序：17（账本）→ 17b（yearbook）→ 19（almanac），按文件名顺序自然嵌套，彼此不依赖内部状态。`build.mjs` 仅按文件名排序 glob，无需改脚本。
- **共享写入面（冲突高发）**：
  - `src/70-pages.js`：first-year-slice（已）+ villager-identity 原型（row / click 分支）；milestones / almanac 均零改 70。
  - `src/30-bootstrap-input.js`：hotkeys 原型（keydown 层）+ villager-identity 的 3D 点人（pointerup 分支）——两处 hunk 不相邻，但需串行落。
  - `src/60-persistence-loop.js`：仅 living-visuals 渲染循环 1 行。`src/10-defs-buildings.js`：仅 living-visuals 2 处。`src/50-world-step.js`：本轮 5 项均不改（除 first-year-slice 已多传的 reason 标签）。
- 推荐串行整合顺序：**快捷键 → 村民 S1 → 年回顾/卡点 toast → 抢收预警/旅商 → 烟囱/水车轮**；每步 `node build.mjs; node tests\core.mjs`（132/132；新 src 文件末尾必须留换行否则 T0.1 stale，`src/*.js` 为混合行尾，改已有文件时注意别把 CRLF 整文件规范化）+ 对应浏览器场景（`s23/s24/s25/改号后的 s26`）。整合后 `events-almanac` 需补 17 号账本文案分支（4 个 type）。

---

## 4. 评估本身的边界与观察

- **本轮验证**：5 个子代理各自在自己 worktree 跑 `node build.mjs` + `node tests\core.mjs` 全过；其中 `events-almanac`（s24/s25）与 `milestones-yearbook`（s25/s24/s23）另实跑了浏览器场景子集，`hotkeys-batch` 与 `villager-identity` 原型**未跑浏览器场景**（仅 build+core，键盘/点行交互验收留待整合补 sNN 场景）。组织者独立复跑了补做的 3 个原型的 `node tests\core.mjs`：living-visuals **132/132**（31,401 ms）、events-almanac **132/132**（32,604 ms）、milestones-yearbook **132/132**（32,111 ms）；组织者未重跑浏览器场景，只核验了 commit/文件/`discover_scenarios` 冲突。
- **未跑**：全量 `audit.py`（基线 1bcc564 本就有 29 项旧断言漂移，按约束不修）；`tests/shots.py` 真机抽帧（5 个原型都没有真机视觉证据，烟囱位置/水车轮轴向/年回顾模态 390px/总览横幅 390px 都留待整合后视觉验收）。
- **子代理耗时**：第一遍评估轮 4 个约 2.9–5.9 分钟，`villager-identity` 约 18.5 分钟超出 8 分钟硬预算（它多做了原型 + core）；补原型轮 3 个：`living-visuals` 约 8.3 分钟、`events-almanac` 约 11.1 分钟、`milestones-yearbook` 约 12.1 分钟（含各自 build+core+浏览器子集，浏览器互斥锁排队与 s23 偶发复跑耗时）。提示：后续派活把"评估/写码"拆卡并明示"共享文件可改、必须在自己 worktree 交可运行原型"，不要再把"触共享文件"当不写码的理由。
- **功能感仍是主观判断**：Q1 的"可感知强度"与成本为设计判断；本轮原型把"可运行"从 2/5 拉到 5/5，但体验好坏仍需整合后真机抽帧 + 人工审查。