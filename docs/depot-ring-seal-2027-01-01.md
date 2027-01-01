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
