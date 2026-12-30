# 建造阶段序列（exp/build-sequence，2026-12-30）

## 问题

自由经营开局第一秒，建造菜单就摆出 16 种建筑（图标盘，上游 6e1721f 起桌面与手机共用一个「建造」`.toolPicker` 图标盘）：水磨、铁匠铺、裁缝铺、贸易站全在眼前，
但玩家还不知道哪座现在有用、哪座是为后面准备的。菜单没有顺序，也就没有「这个阶段该造什么」。

## 解法

按**已完工建筑**把 16 种建筑分成 4 个阶段，只显示当前阶段之前已解锁的建筑：

| 阶段 | 名称 | 解锁建筑 | 晋升条件（只数已完工） |
|---|---|---|---|
| 1 | 站稳脚跟 | 采集小屋、劈柴场、民居、单格耕地、伐木场、采石场（12b-stone 的 `stonePit`） | 建成任意 2 座 民居/采集小屋/劈柴场 |
| 2 | 加工与防御 | 粮仓、水磨、哨塔 | 建成任意 1 座 粮仓/水磨/哨塔 |
| 3 | 分工 | 矿场、铁匠铺、狩猎小屋、裁缝铺 | 建成任意 2 座 矿场/铁匠铺/狩猎小屋/裁缝铺 |
| 4 | 丰足与贸易 | 市集、仓库、贸易站（实验开启时还有学校、宿舍） | —（终局） |

- **共用工具盘**（`src/69-mobile-tools.js`）：`mobileToolPages.build.items()` 经 `buildSeqVisibleRows()` 过滤——图标只渲染已解锁建筑（开局 6 个：民居、耕地、伐木场、劈柴场、采集小屋、采石场）；`mobileToolPicker()` 在图标网格上方插入 `buildSeqBannerHtml()`，底部 `#mobileToolInfo` 的默认文案换成 `阶段 1/4 · 站稳脚跟 · 建议：建民居（25 木）`。桌面和手机看的是同一套 DOM。
- **盘顶横幅**：`建造阶段 1/4 · 站稳脚跟` + 建议卡（带「放置」按钮直接进入该建筑模式）+ `下一阶段 · …` 解锁预告。`70-pages.js` 不再需要改动（上游已移除旧的 15 行「新建建筑」列表/`buildCatalog`）。
- **底部 `#buildbar`**：未解锁建筑的按钮留在 DOM 里但 `hidden`（上游 6e1721f 起桌面底栏整体隐藏，由工具盘代替），数字快捷键只按未锁定按钮编号。
- **建议先造什么**：优先沿用总览页已有的 `goalState()` 卡点（柴/粮/房/工具），但卡点指向的建筑必须已解锁；
  没有卡点就取本阶段解锁列表里还没建过的第一种建筑（民居→采集小屋→劈柴场→…）。
- **进入新阶段**：状态条 `message()` 提示一次「进入阶段 N「…」：解锁 …」。
- **`setMode` 守卫**：任何入口（含总览卡点按钮、控制台）想进入未解锁建筑都会在状态条说明它属于哪个阶段、还差什么。

## 设计约束

- 阶段完全从现有世界状态派生（`buildings[].type/progress`），**不新增存档字段**、不改数值、不加随机数、不写 localStorage；旧存档按已有建筑直接落到对应阶段。
- 未列入任何阶段的建筑类型不算锁（后续模块通过 `p2.addBuildButton` / `p2.pages.newBuild.push` 加的建筑不会被误藏）。
- 五年挑战 `?first30` 由课件自己排顺序，**不接管**。
- 关闭：`?buildseq=0` 或控制台 `p2.buildSequence.setEnabled(false)`；调试全开：`p2.buildSequence.unlockAll(true)`（此时横幅隐藏、全部按钮与 15 行可见）。

## 改动文件

| 文件 | 改动 |
|---|---|
| `src/33-build-sequence.js` | 新增模块：阶段表、`buildSeqState/Advice/BlockReason/VisibleRows/BannerHtml/StageHint/Refresh`、`p2.buildSequence` API；横幅卡带内联 `style="margin:5px 10px 0"` 适配工具盘 |
| `src/35-hud.js` | `refreshHUD()` 末尾调用 `buildSeqRefresh()`（10 Hz，内部用状态签名挡住无变化的 DOM 写入） |
| `src/69-mobile-tools.js` | 共用建造工具盘：`items` 经 `buildSeqVisibleRows()` 过滤；工具盘顶部插入 `buildSeqBannerHtml()`（内联边距 10px，避免贴边）；信息行默认文案换成 `buildSeqStageHint()` 的阶段+建议 |
| `src/30-bootstrap-input.js` | `setMode(m)` 先查 `buildSeqBlockReason(m)`；数字快捷键只取 `!b.hidden` 的按钮 |
| `tests/harness.py` | 注入的 `window.__frost` 增加 `p2` getter（浏览器测试可调 `p2.buildSequence.unlockAll()`） |
| `tests/scenarios/s33_build_sequence.py` | 新增 S33.1–S33.6（含 S33.1c 点图标进模式、S33.4b 恢复锁定集）浏览器场景（桌面+移动+重载，按 `.toolPicker` 新 DOM 编写） |
| `tests/scenarios/s20/s22/s28/s29/s31`、`tests/touch_browser.py` | 这些回归覆盖后期建筑，开场调用 `p2.buildSequence.unlockAll(true)` |
| `tests/core.mjs` | 新增 T12.1–T12.4（阶段推导/晋升/建议/旁路），沙箱导出对应函数 |
| `tools/bloat-report.mjs` | `THRESHOLDS` 按 R5 先例上调（src →430,000 B，HTML →460,000 B；合入上游 37816e5 + 7167d1a + 6e1721f + a2cfd9b + 本模块后基线是 421,771 / 448,734 B） |
| `README.md` | 「怎么玩」下新增「建造按阶段解锁」小节与关闭/调试入口 |

## 复现与验证

```bash
cd /home/user/frosthold/_worktrees/build-sequence   # 合并后直接在 /home/user/frosthold
node build.mjs
node tests/core.mjs                           # 168/168（含 T12.1–T12.4；上游占用了 T11，本模块测试改编号 T12；行数以 newBuild 动态核对）
node tests/budget.mjs                         # 5/5；HTML 448,734/460,000 B，src 421,771/430,000 B
python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29 s30 s31 s32 s33   # 106/108：全部失败与上游 6e1721f 一致（s28/s29 仍按旧建造页行写断言）
python3 tests/touch_browser.py                # 10 项 PASS；desktop() 在 #pageClose 处失败，同样在未改动的 origin/main 复现
python3 tests/first30_browser.py --route all  # 五年挑战未接管
python3 tests/check_align.py frosthold-threejs.html
```

## 已知风险

- 上游测试在本分支合并时已有红项，均在未含本改动的 `origin/main`（7167d1a / 6e1721f）独立 worktree 复现，与本模块无关：`first30_browser.py --route all` 的 hand/noland 断言了 `src/` 已删除的结语；`audit.py` 的 s19/s20/s21/s22/s28/s29/s30/s31 仍按旧建造页行/旧 HUD 写断言（6e1721f 换掉了建造页 `buildCatalog` 和总览布局）；`touch_browser.py` 的 `desktop()` 在 `#pageClose` 处不可见。

- 体积仍紧：HTML 距 460,000 B 上限余约 11.3 KB、src 距 430,000 B 余约 8.2 KB（阈值已按 R5 先例上调过；上游 37816e5/7167d1a/a2cfd9b 连续往 src 里加模块）。再加大功能前先看 `node tests/budget.mjs`。
- 「建成任意 N 座」只看累计完工数：甲玩家可以用同一种建筑刷晋升条件（例如连建 2 座民居），现阶段接受，后续若想更严可改成按建筑种类去重计数。
- 旧存档的已建后期建筑仍正常工作、会直接推导到较高阶段，但锁定时已放下的未完工工地不受影响（施工照常）。
- 默认阶段门槛来自当前数值/教程顺序的观察，尚未经过真人试玩校准。