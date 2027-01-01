# 建造阶段序列（已合入 main 867c1c1，2026-12-30）

## 问题

自由经营开局第一秒，建造菜单就摆出 16 种建筑：水磨、铁匠铺、裁缝铺、贸易站全在眼前，
但玩家还不知道哪座现在有用、哪座是为后面准备的。菜单没有顺序，也就没有「这个阶段该造什么」。

## 解法

按**已完工建筑**把 16 种建筑分成 4 个阶段，只显示当前阶段之前已解锁的建筑：

| 阶段 | 名称 | 解锁建筑 | 晋升条件（只数已完工） |
|---|---|---|---|
| 1 | 站稳脚跟 | 采集小屋、劈柴场、民居、单格耕地、伐木场、采石场（12b-stone 的 `stonePit`） | 建成任意 2 座 民居/采集小屋/劈柴场 |
| 2 | 储藏与加工 | 粮仓、水磨、面包房 | 建成 粮仓 + 水磨（2/2；面包房同阶段解锁，三段食物链一起可见） |
| 3 | 分工与守备 | 矿场、铁匠铺、哨塔、狩猎小屋、裁缝铺、石基住宅 | 建成任意 2 座 矿场/铁匠铺/狩猎小屋/裁缝铺 |
| 4 | 丰足与贸易 | 市集、仓库、贸易站（实验开启时还有学校、宿舍） | —（终局） |

- **建造页图标盘**（`src/69-mobile-tools.js`，上游 867c1c1 的分类页签 + `#quickInfo` 浮层）：`mobileToolPages.build.items()` 经 `buildSeqVisibleRows()` 过滤——每个分类（聚落/林业/农业/矿业/基建）里只渲染已解锁建筑的 `[data-quick]` 图标（开局 6 个：民居、耕地、伐木场、劈柴场、采集小屋、采石场）。桌面和手机看的是同一套 DOM。
- **「建造阶段」浮层**：`buildItems()` 在图标盘首位插入 `{key:'stage', icon:'📜', label:'建造阶段', value:'1/4'}`，只有阶段锁定生效时出现。点它由上游 `quickPanel` 弹出 `#quickInfo`，内容全部来自本模块，文字与上游其他浮层（成本说明 + 金色主按钮）同一套排版：
  - 标题：`建造阶段 · 1/4`
  - 正文 `buildSeqStageHint()`（4 行，可省略）：
    `<b data-build-stage="settle">阶段 1/4 · 站稳脚跟</b>` / `目标：建成任意 2 座 民居/采集小屋/劈柴场（0/2）` / `建议：民居 · 25 木材` / `<span data-build-next>下一阶段 · 储藏与加工：解锁 粮仓、水磨、面包房</span>`
  - 按钮 `buildSeqBannerHtml()`：仅返回一个建议操作按钮 `<button class="primary" data-mode="house" data-build-advice="house">建民居</button>`（无建议时为空），点一下直接进入该建筑模式。
- **常驻任务进度 HUD（`#taskHud`）**：不看建造页也能看到当前阶段——贴屏幕右上角的小卡片（桌面在 `#hint` 下方，手机在季节/镜头控制下方），一行「📜 1/4 · 站稳脚跟」+ 进度 `0/2`，一行「建议：民居 · 25 木材」+ 金色「建民居」按钮，点按钮直接进入该建筑模式。整张卡片 `pointer-events:none`，**只有按钮可点**，其余区域点击穿透给地图/下层控件，不压暗、不拦点击；阶段切换/进度变化时由 `buildSeqRefresh()` 用签名比对增量重绘；`unlockAll(true)`、`?buildseq=0`、五年挑战时隐藏，`unlockAll(false)` 恢复。
- **浮层不再有全屏遮罩**：`#quickInfo::backdrop` 与 `#siteInfo::backdrop` 改为透明（原 `#08191555` 会把整屏压暗，看起来像页面被禁用）。popover 本身仍是非模态的：点浮层外的导航/按钮一次就能操作，popover 随 `popover=auto` 自动收起；浏览器实测 `::backdrop` 默认 `pointer-events:none`，不会吞点击。
- **底部 `#buildbar`**：未解锁建筑的按钮留在 DOM 里但 `hidden`（上游 6e1721f 起桌面底栏整体隐藏，由图标盘代替），数字快捷键只按未锁定按钮编号。
- **建议先造什么**（2026-12-31 起，见 `docs/freeplay-guidance.md`）：候选排成有序队列——①秋/冬缺柴且未建劈柴场（`goalState()` 的 `firewood` 卡点带 `data-mode`）排最前；②阶段候选（`advance.of` 优先，其次本阶段解锁里还没建过的第一种，民居→采集小屋→劈柴场→…）；③其余已解锁卡点（住房/工具等，仍在阶段候选之后）。取队列里第一个**付得起**的（`buildingShortage` 为空，零成本地块不算），全都付不起时保留队首并在 HUD 写出缺口、禁用按钮。
- **进入新阶段**：状态条 `message()` 提示一次「进入阶段 N「…」：解锁 …」。
- **`setMode` 守卫**：任何入口（含总览卡点按钮、控制台）想进入未解锁建筑都会在状态条说明它属于哪个阶段、还差什么。

## 设计约束

- 存档字段 `buildStage` 记录最高阶段（从 0 开始）。拆除不会重新上锁。旧存档按已完工建筑所属的最高阶段起算，再检查晋升条件。
- 未列入任何阶段的建筑类型不算锁（后续模块通过 `p2.addBuildButton` / `p2.pages.newBuild.push` 加的建筑不会被误藏）。
- 五年挑战 `?first30` 由课件自己排顺序，**不接管**。
- 关闭：`?buildseq=0` 或控制台 `p2.buildSequence.setEnabled(false)`；调试全开：`p2.buildSequence.unlockAll(true)`（此时 📜 阶段图标隐藏、全部建筑图标与底栏按钮可见）。

## 改动文件

| 文件 | 改动 |
|---|---|
| `src/33-build-sequence.js` | 新增模块：阶段表、`buildSeqState/Advice/BlockReason/VisibleRows/BannerHtml/StageHint/Refresh`、`p2.buildSequence` API；本层只输出浮层正文（`buildSeqStageHint`，带 `data-build-stage` / `data-build-next` 标记）和单个金色按钮（`buildSeqBannerHtml`），不再自带样式或横幅容器 |
| `src/35-hud.js` | `refreshHUD()` 末尾调用 `buildSeqRefresh()`（10 Hz，内部用状态签名挡住无变化的 DOM 写入；切 `#buildbar [data-build]` hidden/data-locked/title） |
| `src/30-bootstrap-input.js` | `setMode(m)` 先查 `buildSeqBlockReason(m)`；数字快捷键只取 `!b.hidden` 的按钮 |
| `src/69-mobile-tools.js`（上游 867c1c1） | 上游重构为分类页签 + `#quickInfo` 浮层，并兼容接入本模块：`buildItems()` 首位插入 `stage` 项（value 为 `(index+1)/4`，`detail: buildSeqStageHint`，`actions: buildSeqBannerHtml`）；建筑项来自经 `buildSeqVisibleRows()` 过滤的 `build.items()` |
| `tests/harness.py` | 注入的 `window.__frost` 增加 `p2` getter（浏览器测试可调 `p2.buildSequence.unlockAll()`） |
| `src/ui/base.css`、`src/ui/mobile.css` | 新增 `#taskHud` / `.taskHudCard` 样式（右上角常驻卡片、手机与横屏安全区定位、按钮 44px 触控高度）；`#quickInfo::backdrop` 与 `#siteInfo::backdrop` 透明化 |
| `tests/scenarios/s33_build_sequence.py` | S33.1–S33.6 按新浮层 DOM 重写：跨 5 个分类 `[data-category]` 收集 `[data-quick]` 建筑 key（每次点击后重新查询，因为点击会重绘面板）验证阶段锁；点 📜 校验 `#quickInfo` 标题/四行正文/金色按钮、点按钮进入模式；**S33.1a/1d/3/4/5/6a 额外校验常驻 HUD 文案、进度、按钮可点、卡片 `elementFromPoint` 穿透、`backdrop` 透明且浮层打开时外部导航一键可点**；锁定 `setMode('mill')` 拒绝；建完民居+采集小屋升阶段 2；`unlockAll` 16 建筑全开且 📜 与 HUD 隐藏；重载仍为阶段 2；390×844 浮层与 HUD 均完整落在视口内（14/14） |
| `tests/scenarios/s20/s22/s28/s29/s31`、`tests/scenarios/s46_interaction_contracts.py` | 这些回归覆盖后期建筑，开场调用 `p2.buildSequence.unlockAll(true)` |
| `tests/core.mjs` | T12.1–T12.4（阶段推导/晋升/建议/旁路），行数以 `newBuild.length` 动态核对 |
| `tools/bloat-report.mjs` | `THRESHOLDS` 按上游 867c1c1 基线上调：src 455,000 B / HTML 490,000 B |
| `README.md` | 「怎么玩」下「建造按阶段解锁」小节与关闭/调试入口 |

## 复现与验证

```bash
cd /home/user/frosthold
node build.mjs
node tests/core.mjs                           # 173/173（含 T12.1–T12.4）
node tests/budget.mjs                         # 5/5；src 447,221/455,000 B，HTML 480,319/490,000 B（43 个模块，HUD 后）
python3 tests/quick_panels.py                 # 上游浮层回归（含 #quickInfo [data-build-stage] 可见性）
python3 tests/audit.py frosthold-threejs.html s33   # 14/14（含 HUD 穿透/无遮罩/外部一键可点）
python3 tests/check_align.py frosthold-threejs.html
```

## 已知风险

- 体积仍紧：HTML 距 490,000 B 上限余约 12.7 KB、src 距 455,000 B 余约 9.4 KB（上游 867c1c1 已把旧阈值撑破，本次按同样先例上调）。再加大功能前先看 `node tests/budget.mjs`。
- 上游 `build.items()` 里没有学校/宿舍（`school`/`dorm` 在阶段表里但不进建造页图标盘，只在 `unlockAll` 的 `visibleRows`/底栏语义里出现），S33.4 按实际 16 个建筑图标断言。
- 「建成任意 N 座」只看累计完工数：甲玩家可以用同一种建筑刷晋升条件（例如连建 2 座民居），现阶段接受，后续若想更严可改成按建筑种类去重计数。
- 旧存档的已建后期建筑仍正常工作、会直接推导到较高阶段，但锁定时已放下的未完工工地不受影响（施工照常）。
- 默认阶段门槛来自当前数值/教程顺序的观察，尚未经过真人试玩校准。
