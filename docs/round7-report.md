# Round 7：W0 收口、仓储检视修复与体积预算语义调整（2026-12-30）

## 问题
1. README 仍写 `core 132/132`、S1–S29、s23–s29 56/56，和当前 252 项核心回归、s19–s33 共 15 个场景/126 处 check 不一致。
2. 仅影响显示的「作物显示」「露天堆场点阵」混在「建筑与生产」作业页和手机 build 快捷盘里，和模拟/作业开关并列。
3. 五年挑战教程页把磨粮人秒拆解、粮路六桶、到账原始工时直接铺开，结论与调试明细混在一起。
4. `verify_market_r5.mjs` 在 `a686c5f` 上有 1 项失败（R5.6b）：新版 `siteFacts()` 只处理 `granary` 且硬编码 `/120`，遗漏 `barn`；拆除浮层的库存提示也漏了 `barn`。真实拆除守卫 `demolishSelected()` 本已同时处理两类仓储，R5.2a–e 通过。
5. `tests/budget.mjs` 把 455,000 / 490,000 B 的历史基线阈值当硬门禁；这两个值只是历史源码体积留余量的管理阈值，不是性能临界值，容易迫使每轮反复申请调阈值或压缩源码。
6. 并行子代理修改共享的 README 与测试文件后需要统一整合复测。

## 改法
- **README 对齐**（`exp/r7-docs`）：core 252/252、约 49 s；去重 `budget.mjs` 行；更新场景 s19–s33/126 check、POSIX 命令、当前基线 `a686c5f`；浏览器耗时/结果未复测处明确标注。
- **显示开关分组**（`exp/r7-display`）：`作物显示`、`露天堆场点阵` 从 `build` 作业页与 build 快捷盘移出，归入聚落总览独立「显示设置」区；overview 快捷盘 8 → 10 项。`workOptions` 键名/默认值/存档字段、切换回调（`syncBeds`/`shadowDirty`/`syncStockpile`/`save`）原样不动。
- **教程原始指标折叠**（`exp/r7-lesson`）：复用 `overviewFoldHtml` 与 `details`，磨粮用工拆解、粮路六桶、到账原始工时、年账用工明细默认折叠；`lessonSaving` 结论、水磨首批时间、本季/上季收成、五冬结算保持可见；仅加 1 行教程页作用域 CSS。
- **仓储检视与市集验证**（`exp/r7-market`）：`siteFacts()` 让 `granary`/`barn` 共用 `storedFood+grainStock` / `storageCapacity` 展示与「口粮/原粮/在途预留」明细；拆除浮层 `blocked` 补上 `barn`（仓库仍有库存）；`verify_market_r5.mjs` R5.6a/b 改走真实 `inspect → siteData` UI 路径断言仓库 10/30、粮仓 10/120，其余 19+ 项公式/迁移/拆除断言保留。
- **预算语义调整**（整合时直接修改，不改生产代码）：`tests/budget.mjs` 将源码/HTML 体积阈值改为 WARN，不影响退出码；构建一致性、场景撞号、文件名与 `S<N>.` 标签一致性仍为硬门禁；摘要改为 `BUDGET SUMMARY: N/3 hard gates passed; M size warning(s)`。`tools/bloat-report.mjs` 保留 `THRESHOLDS`、体积统计、Top 8 与历史基线注释，仅把「上限」措辞改成「参考阈值（超出仅提示）」。
- **整合期清理与冲突解决**（共享测试文件）：`tests/quick_panels.py` 在 rebase 到上游 `a446db7`（含 `4187f4a` 移除公开劳动力配额、快捷盘改「正在施工」）时发生一处内容冲突；采用上游的新文案断言，并保留本轮的「overview 断言后切回 build 面板再点 `rotate`」修正。

## 实际结果
- `node build.mjs`：43 模块，`frosthold-threejs.html` 486,543 B。
- `node tests/core.mjs`：**252/252 passed**（42,370 ms，105 fresh sims）。
- `node tests/budget.mjs`：**3/3 hard gates passed; 0 size warning(s)**（src 453,346/455,000 B、HTML 486,543/490,000 B）。
  - 临时把阈值降到 1,000 B 实测：两项体积输出 `WARN ... 仅提示，不阻断`，退出码 0。
  - 临时篡改 HTML 一个换行实测：构建一致性 `FAIL`，`2/3 hard gates passed`，退出码 1；重新构建后恢复 3/3。
- Node 验证：`verify_people_r5` 41/41、`verify_school_r4` 37/37、`verify_family_r4` 44/44、`verify_housing_r3` 28/28、`verify_market_r4` 27/27、`verify_market_r5` **23/23**（修前 22/23）、`verify_trade_r5` 28/28、`verify_frost_r5` 28/28、`verify_event_catalog` 133/133；`test_audit_scenarios.py` 10/10；上游新增 `node tests/labor.mjs` 退出码 0。
- 浏览器：
  - `python3 tests/quick_panels.py`：通过（含 overview 显示设置区、快捷盘切换、重载持久化断言）。
  - `python3 tests/first30_browser.py --route near`：通过，`pop=20, food=56.9, tools=6, dry=0, won=True, challenge=True`，含折叠断言。
  - `python3 tests/first30_browser.py --route late`：折叠断言与结算校验均通过，最后停在既有写死人口断言（期望 17，实际 18，基线上同样）。
- 并行执行：4 个子代理（docs/display/lesson/market）各自独立 worktree 分支，基于 `a686c5f`，约 23:25:35 启动，全部完成于约 23:43（墙钟约 18 分钟）；组织者串行合并 4 个分支（README 自动合并；rebase 到 origin/main `a446db7` 时 `tests/quick_panels.py` 一处冲突已解决），并完成统一复测与推送。

## 重点审查位置
- `src/70-pages.js` overview 底部「显示设置」与 `src/69-mobile-tools.js` `setting()` 提级后的 overview 快捷盘（键名/存档不变）。
- `src/68-lesson-ui.js` `lessonLabor`/`lessonGrainView`/`lessonBook` 的折叠键与默认可见结论。
- `src/31-site-inspector.js` `siteFacts()` 仓储分支与拆除浮层 `blocked` 文案。
- `tests/budget.mjs` 退出码只由 3 个硬门禁决定；`tools/bloat-report.mjs` 注释与报告措辞。

## 复现命令
```bash
cd /home/user/frosthold
node build.mjs
node tests/core.mjs
node tests/budget.mjs
node tests/verify_market_r5.mjs
python3 tests/quick_panels.py
python3 tests/first30_browser.py --route near
```

## 未解决风险 / 基线已知问题（非本轮引入）
- `tests/scenarios/s30_ui_quiet.py` 在 `a686c5f` 基线上即失败：提交 `6e1721f` 让桌面默认也渲染快捷盘，s30 仍假设桌面直接显示 6 张 statCard 的完整总览页；本轮未改该导航契约。
- `tests/scenarios/s29_market.py` 在 `a686c5f` 基线上即在 `#buildbar [data-build="market"]` 不可见处超时（`base.css` 隐藏 `#buildbar [data-build]`，建造入口改为快捷盘）；本轮仓储检视修复通过 `verify_market_r5` 与直接 Playwright 路径验证。
- `tests/first30_browser.py` 在基线上 `hand`（「压仓粮足够多」文案）、`far`（期望 19 实际 18）、`late`（期望 17 实际 18）存在写死期望漂移；`near` 通过，折叠断言在 `near`/`late` 均通过。
- 默认关闭的实验系统（人口/学校/家庭/早霜）、贸易站固定报价、存档版本化仍未处理；W1/W2 项保留待排。
