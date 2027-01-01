# 中央堆场交付围死：放置校验守卫（2027-01-01）

## 问题

回合制试玩（seed 101，五年挑战、零库存开局，账本见会话目录 `turn-play/state.json`）里出现了一次没有任何提示的断供：
搬运工全部卡在 `return` 状态，`blockedHaulSince` 20 秒丢货重领循环，口粮 8.9→0，`explain` 只说“先抢运即食口粮”。

复现后确认的机制（不是直觉，是重放 + 打点实测）：

- 交付落点与 `stockpileApproach` 同口径：距 `depotCenter(1.8,1.8)` ≤1.65 格的可走格，全图共 8 格：
  `(12,11) (13,11) (11,12) (12,12) (13,12) (11,13) (12,13) (13,13)`。其中 `0.85–1.65` 环带 5 格是首选，
  其余 3 格（含中心格 `(12,12)`，它永远不可建）是拥挤时的兜底停靠点。
- 试玩中 `gather(2,3)`、`woodcutter(3,1)`、`house(0,2)` 已占掉其中 6 格，唯一仍可走的 `(12,11)`
  （`plot(2,1)` 完工后农田可走）只经 `(12,10)` 与村庄相连。`plot(2,0)` 的占地正是 `(12,10)`——它距堆场中心 2.33 格，
  **不在交付半径内**——放下工地后（施工期占地不可走）堆场口袋与村庄断开，全村无法交付；拆掉后 10 秒恢复。
- 所以“围死”有两种形态，而且第二种只用一格就够：
  1. 直接占掉交付格（`plot(2,1)` 在 t=450 施工期就短暂封死过，完工后农田可走才恢复）；
  2. 堵住进出堆场的唯一通道格（`plot(2,0)`，t=690–765）。
- 自动选址也会踩进来：开局的 `api.sites('gather'|'house'|'woodcutter')` 三个建议位恰好都在环上（`(2,3)`、`(0,2)`、`(3,1)`），
  玩家按建议建完 3 栋，再随便放 1 栋就可能封死。
- 放置校验 `placeBlockReason` 只保护了中心格本身（`这里被中央堆场占用`），没有检测送达可行性；
  源码只有一句注释 `// A sealed depot must not consume cargo or count as a successful delivery.`

## 改法

1. `src/40-pathfinding.js`（紧跟 `stockpileApproach`）新增 `depotSealReason(type,x,z,rot)` 及配套缓存：
   - 把拟建建筑占地在**施工态**下全部视为不可走（耕地/农田也要等完工才可走），重标全图可走连通块；
   - “村庄可达区” = 与议事厅相邻的最大连通块（围死时堆场口袋虽与议事厅角格 `(11,11)` 相邻，但只是独立 2 格小块）；
   - 若放置后没有任何交付格（`d ≤ 1.65`）落在村庄可达区内 → 拒绝；
   - 不拦截的三种情况：没有议事厅 / 议事厅四周不可走（无法判定）；现状已经围死（旧存档不再加码）；候选占地不碰
     “交付格及其四邻”（这些格不变，交付格可达性就不变，直接放行）。
   - 性能：现状连通块按世界签名缓存（建筑 id/removed/`progress>=1`/rot、`clearedRock.size`、栈桥数），
     只有碰到交付格四邻的候选才在扣掉占地后重标一次连通块。
2. `src/10-defs-buildings.js` 的 `placeBlockReason` 在中心格检查之后调用它。
   `canPlace`、`placeBuilding`、UI 预览/拖拽、教学选址扫描、GameAPI `build` / `buildArea` / `sites` 选择器全部复用同一入口，
   没有第二套判定；`sites` 自动跳过会封死的候选位。
3. 文案：`会把中央堆场围死：施工期间堆场周围没有任何可走的交付格（至少留一条能走到堆场的通道）`（GameAPI 错误码 `blocked`）。

## 结果

- 新契约测试 `tests/depot-ring.mjs`（D1–D6，已登记 `tools/test-matrix.json` 的 `depot-ring` 组，并进入 quick/full）：
  **6/6 通过**。覆盖：初始 8 格全可走且常见首建不受影响；seed 101 形状下堵入口被拒（`placeBlockReason` / `canPlace` /
  `placeBuilding` 三条路径）；GameAPI `build` 返回 `blocked` 且快照零变化、`sites` 不再推荐封死位、替代位可建；
  环格施工期封死同样被拒；旧存档已围死时不再加锁；既有错误原因（重叠/中心格/越界）措辞不变。
- 用新代码重放 seed 101 账本（`turn-play/driver` 同款 `bootGame(101,{challenge:true,tutorial:false})`）：
  原先封死的两笔 `build plot (2,1)`（第 18 动作）与 `build plot (2,0)`（第 29 动作）现在都返回 `blocked` + 上述文案。
- 回归对比（本地 `main` 3b9ca16 树 vs 同提交干净 worktree）：
  `quick` 10 组、`game-api`、`ai-view`、`game-api-ai-contracts`、`site-work`、`snapshot`、`save-reliability`、
  `persistence-farm-plan`、`core` 的失败集合与基线**逐条一致**（仓库基线这些组本来就是红的，与本次改动无关）；
  `depot-ring`、`budget`、`zero-start`、`design-duel`、`persistence-robustness`、`persistence-building-id`、
  `forestry-managed-slots` 通过。
- 查询开销（Node 无头、seed 11 开局）：`api.legalActions({sites:true})` 5 次 259ms（基线 194ms，≈ +13ms/次）；
  `canPlace` 2000 次 15.3ms（基线 6.8ms）；`observe` 3.2ms 不变。

## 审查重点

- **“施工期也算封死”是取舍**：`plot(2,1)` 这类完工后农田可走的格子，其实只会临时封死（几十秒）；本改动仍然拦截，
  因为试玩里临时封死就足以让搬运工丢货、口粮见底（且没有提示）。如果之后认为临时封死应允许，只需在
  `depotSealReason` 里把 `walkCost` 格在施工态下按“完工后可走”处理，调用点不用动。
- **半径 1.65 是复制口径**：与 `stockpileApproach` / `lessonMillRoute` 里的同值；如果以后改交付半径，这里要同步。
- **缓存签名**：`depotGuardSignature` 只覆盖改变可走性的状态（建筑增删、`progress>=1` 翻转、rot、清石、
  栈桥）。新增会改 `walkable()` 的字段时需补进签名。
- **旧存档已围死**：读档不报错也不阻止继续建（避免把玩家锁死），但也没有 `explain` 提示——本次未加。

## 未做与后续

- 没改 `explain`/HUD：旧档已围死时仍只能从“搬运工全在 return / 未认领成品达上限”的症状看出来。
- 没跑浏览器审计（`python3 tests/audit.py frosthold-threejs.html`，需要 Chromium）。
- 自动选址只是“不再推荐会封死的位”，没有把环带标成玩家可见的保留区。

## 复现

```bash
node build.mjs
node tests/depot-ring.mjs          # 6/6
node tools/test-plan.mjs quick     # 与 3b9ca16 干净的 quick 红绿一致，另加成 depot-ring 通过
```

## 第二轮（同日）：旧档提示 + 守卫开销收敛

第一轮留下的三件事里，`explain`/HUD 对旧存档围死无提示、半径 1.65 三处复制、守卫开销 +13ms 已处理；
自动选址“保留区”仅做“不再推荐封死位”，未加地图可视化。

### 改法

- `src/40-pathfinding.js`
  - 新增 `depotGeometry()`：交付格（`d≤1.65`）、首选环带（`0.85≤d≤1.65`）、四邻保留区位图、水域格列表
    只由地图几何决定，首次调用算一次并挂在守卫缓存上。`stockpileApproach` 与 `lessonMillRoute`（`src/52-lesson-diagnostics.js`）
    都改用这份几何，0.85/1.65 不再是散落魔法数；搬运工每趟不再对 484 格做 `Math.hypot`，只过 5 格环带。
  - 连通块标记改为走位图 `mask`（每状态算一次 `walkable()`）+ 时间戳数组 `stampArr` 标候选占地（≤9 格），
    内层循环只碰类型化数组；签名里的栈桥计数只扫水域格，不再整图扫 484 格。
  - `depotSealReason` 接受 `placeBlockReason` 已展开的 `cells`，同一候选不再算两遍占地。
  - 新增 `depotSealedNow()`：现状是否已没有任何可走交付格连到村庄（不含村民占位，纯几何）。
- `src/61-game-api.js`：`gameApiExplainFromObservation` 在 `depotSealedNow()` 为真时追加
  `{code:'depot_sealed',severity:'high',text:'中央堆场被围死：…（拆掉堵住堆场周围通道的建筑，至少留一格可走）'}`，
  排在问题列表第一条（AI/CLI/`explain` 都能看到）。
- `src/10-defs-buildings.js`：`diagnoseWorldSpatialConflicts` 里压入 `depot-sealed` 条目，
  读档后既有 HUD“空间冲突 N”与总览警示条会自动带出这条文字。
- `src/30-bootstrap-input.js`：`demolishBuildingCore` 收尾时，若此前已有空间诊断记录则重跑一次，
  拆掉堵口建筑后 HUD 提示随拆除消失（没诊断过的世界不额外扫图）。
- `tools/test-matrix.json`：`depot-ring` 选择规则补上 `52-lesson-diagnostics.js`、`30-bootstrap-input.js`。

### 结果

- `tests/depot-ring.mjs` 扩到 **9/9 通过**：D7 旧档围死 → `explain` 有 `depot_sealed`（high）且 `summary` 含该句，
  空间诊断 `count=1`；拆掉堵口后 `depotSealedNow()` 变假、issue 消失、诊断清零。D8 正常世界无该 issue、诊断 0。
  D9 拆除后 `worldSpatialDiagnostics` 自动清零。
- 同机（守卫前基线 `595894e` 干净 worktree vs 本轮）对比，seed 101 开局 + 3 栋已完工建筑：
  - `api.legalActions({sites:true})`：39.1ms → 43.5~44.6ms（首轮守卫 +13ms，本轮 **+4.8ms**）；
  - `canPlace` 2000 次：2.3ms → 3.0ms（首轮 6.8→15.3ms，本轮 **+0.7ms**，约 +0.35µs/次）；
  - `stockpileApproach` 单次：175µs → 130µs（**-26%**，几何缓存顺带收益）；
  - `observe` / `explain`：2.4ms / 1.95ms 不变。
- 回归：`budget`、`design-duel`、`persistence-robustness`、`persistence-building-id`、`forestry-managed-slots`、
  `test-plan`(61/61)、`demolition-rule`、`game-api`、`site-work`、`snapshot`、`save-reliability`、`persistence-farm-plan`、
  `economy-conservation`、`material-conservation`、`equivalence` 与守卫前基线结果逐条一致。
- 浏览器审计（Chromium，此前没跑过）：`python3 tests/audit.py frosthold-threejs.html s1 s3 s4 s5 s9`
  新代码 12/16、基线 12/16，失败集合逐条相同（既有红：`S1.4 seed lumber yard has trees in reach`、`s3/s4/s5` 场景脚本报错），
  与本次改动无关。

### 审查重点

- `depotSealedNow()` 只表达“几何上可交付格连不到议事厅”，不含村民占位；`explain` 用它做高危提示，不参与放置拦截。
- 缓存签名新增依赖：`depotGeometry().water` 在首次调用时快照水域格；地形生成后水域不会变化，若将来支持动态改水需重建几何。
- 拆除后刷新诊断只触发于“已有诊断条目”的世界，避免正常世界每次拆除都全图重扫。
- `depot-sealed` 借用了既有“旧存档空间冲突”通道，总览文案仍写“旧存档检测到 N 处空间冲突（例如…）”，措辞略泛但可读。
