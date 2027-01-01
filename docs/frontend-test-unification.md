# 前端浏览器测试大统一（S48–S53）

日期：2027-01-01。范围：只改测试基础设施、测试迁移、测试矩阵与文档；不改 `src/` 生产代码，不删除测试覆盖，不改 golden。

## 问题

改造前，游戏页面的浏览器回归分散在 10 个独立 Python 脚本和 `audit.py` 场景两套体系里：

- `world_lifecycle.py`、`world_manager.py`、`quick_panels.py`、`hud_menu_routes.py`、`inspect_browser.py`、`forester_browser.py`、`build_catalog.py`、`starter_layout.py`、`ui_visual_quality.py`、`first30_browser.py` 各自 `harness.serve()` + `harness.launch()`，每次都重新启动服务器、Chromium 和获取浏览器锁；
- 用裸 `assert`，失败只给 traceback，没有统一 `SUMMARY` / `PASS/FAIL` 计数；
- `tools/test-matrix.json` 只映射了其中 4 个文件名，`world_manager.py` 等路径落到 unmapped 后反而直接触发 `full+browser`，而 `browser` 组命令又没有执行这些脚本；
- `check_align.py` 用独立的 `ALIGN SUMMARY` 协议，`first30_browser.py` 被单独挂在完整 `browser` 组，发布入口和日常入口不一致；
- `inspect_browser.py` 的 `checkDetails` 仍检查旧版清障 `progress=.5` 语义，当前合同是“等待清障时 `progress=null`；材料阶段 `progress=delivered/required`”。

## 改造后结构

`tests/audit.py` 是**唯一游戏前端浏览器测试入口**：

- 一个进程、一次 `serve()`、一个共享 Chromium（`launch()` 租约）、一把跨 worktree FIFO 浏览器锁；
- 每个场景仍是独立 BrowserContext / localStorage，场景之间不共享页面状态；
- 新增 `audit.step_check(name)` 上下文管理器：分组保留原脚本的普通 `assert`，整组记录一条 `PASS/FAIL` 并带原始异常详情，失败后以 `ScenarioStepFailed` 停止该场景，不会继续制造噪声；
- 所有原独立脚本迁移为自动发现的 `tests/scenarios/s48–s53`，原文件删除，旧路径仍保留在矩阵里映射到新分组（历史提交/重命名 diff 不会掉进 full+browser）；
- `tests/audit.py frosthold-threejs.html` 不带参数会运行全部内置 S1–S18 与外部场景 s19–s53（S35 缺号保留）；日常按 `tools/test-matrix.json` 短组选择。

| 新场景 | 合并的原脚本 | 检查数 / 本次实测 |
|---|---|---|
| `s48_world_lifecycle.py` | `world_lifecycle.py` + `world_manager.py` | 9/9，41.6s（含旧档空间冲突提示；新 Context 本身存储隔离，已去掉冗余 clear+reload） |
| `s49_hud_panels.py` | `hud_menu_routes.py` + `quick_panels.py` | 5/5，74.7s（3 视口 HUD 路由 + 移动端管理/桌面快捷盘） |
| `s50_inspector_catalog.py` | `inspect_browser.py` + `forester_browser.py` + `build_catalog.py` + `starter_layout.py` | 6/6，36–40s（S50.5 复用同一移动端页面切 3 视口） |
| `s51_ui_visual_quality.py` | `ui_visual_quality.py` | 5/5，61.2s（5 视口 30 张截图写 `tests/artifacts/ui_quality/`） |
| `s52_first30_entry.py` | `first30_browser.py` | 6/6，25.2s（入口附加/解除、`?first30`、旧槽迁移） |
| `s53_building_align.py` | `check_align.py` | 32/32，7.1s（31 条对齐 + pageerrors） |

`s50` 中 `checkDetails` 的旧清障断言按当前 `buildingInfo/getSiteWorkState` 合同改为：有未清障碍时 `state='等待清障'` 且 `progress=null`；障碍清完后 `state='等待材料'`、`progress=.25`、`还需派送 5 木材`；材料齐后进入 `主体施工`。其余断言原样保留。

## 矩阵变化

新增分组（全部 `external: true`，不复用收据，实际执行）：

| 分组 | 场景 | 估时 | 何时选中 |
|---|---|---|---|
| `browser-world` | s48 | 50s | `tests/scenarios/s48_*`、旧 `world_manager/world_lifecycle.py`、`src/70-pages.js` |
| `browser-panels` | s49 | 75s | `tests/scenarios/s49_*`、旧 `quick_panels/hud_menu_routes.py`、`src/69-mobile-tools.js` |
| `browser-inspector` | s50 | 45s | `tests/scenarios/s50_*`、旧 inspect/forester/build_catalog/starter 脚本、`src/31-site-inspector.js`、`src/16-fields.js` |
| `browser-visual` | s51 | 60s | `tests/scenarios/s51_*`、旧 `ui_visual_quality.py`、`src/ui/` |
| `browser-save`（原有） | s6+s7+s52 | 57s | 存档脚本、`src/60-persistence-loop.js`、旧 `first30_browser.py` |
| `browser-geometry`（原有） | s14+s53 | 27s | 旧 `check_align.py`、`src/buildings/`、`src/18-living-fx.js` |
| `browser`（全量） | 全部 `audit.py` 场景 | 810s 估 | 共享运行时/未知路径/发布 |

`tests/test-plan.mjs` 的选测契约测试更新并在变基到 `origin/main` `5c9559f` 后通过 **32/32**（含上游新增的共享缓存/集成基线契约）：历史提交 `cada46d`、旧路径重命名映射、新增六个场景号、退役脚本不再出现在任何命令里。

## 可复现运行方式

```bash
cd /home/user/frosthold/_worktrees/ui-quick-wins
node build.mjs

# 统一入口：只跑迁移的六个场景（本次约 4 分钟）
python3 tests/audit.py frosthold-threejs.html s48 s49 s50 s51 s52 s53

# 分场景（推荐）
python3 tests/audit.py frosthold-threejs.html s48   # 世界/多世界管理
python3 tests/audit.py frosthold-threejs.html s49   # HUD/快捷面板
python3 tests/audit.py frosthold-threejs.html s50   # 检查面板/护林/建造目录/开局布局
python3 tests/audit.py frosthold-threejs.html s51   # 5 视口视觉质量，截图在 tests/artifacts/ui_quality/
python3 tests/audit.py frosthold-threejs.html s52   # 五年挑战入口
python3 tests/audit.py frosthold-threejs.html s53   # 建筑对齐

# 选测与纯契约检查
node tests/test-plan.mjs
python3 tests/test_audit_scenarios.py
python3 tests/test_browser_lock.py
node tests/budget.mjs
npm run test:changed -- --base=origin/main --reuse --plan
```

## 极速检测（需求中的“极数检测”）

联网检索确认：“极数检测”在中文公开资料里指电机极数、接触器/开关极数等电气检测（如电笔测三相电机极数、开关 1P/2P/3P/4P 核验），不是前端测试术语。结合本轮“测试太慢”的上下文，下面按“**极速检测 = 改完后尽快知道哪些测试必须跑、哪些可以跳过**”分析。

1. **先做 0–2 秒静态预检（已具备，建议固化为 `preflight`）**
   - `node build.mjs --check` 拦截旧构建产物；
   - `node tests/budget.mjs` 拦截场景撞号/标签不一致；
   - `python3 tests/test_audit_scenarios.py` 拦截场景发现错误；
   - `node tools/test-plan.mjs changed --plan` 输出改动路径→分组、跳过理由、估计耗时，不启动浏览器。
   - 这一步不声称“测试通过”，但能在几秒内排除最常见的构建/清单/编号错误，避免跑完 60 秒浏览器才发现场景文件加载失败。
2. **路径映射短组（已有 `test-plan`，本轮补全）**
   - 当前 `tools/test-matrix.json` 已是“改动路径 → 命令组”的保守映射；本轮补全了以前会落入 `full+browser` 的退役脚本路径和 S48–S53。
   - 局限：同一份 JS 被拼进单一作用域，静态路径映射必须保守；它不知道一个场景实际执行了哪些函数。
3. **下一步值得做的：基于运行时覆盖的测试影响分析（TIA）**
   - Playwright 提供 `page.coverage.startJSCoverage()` / `stopJSCoverage()`（V8 精确覆盖，按函数范围/字节偏移），可在每个场景独立 context 内采集一次执行覆盖；把场景 id 映射到构建 HTML 中的模块/函数/行范围，存入本地 `.test-receipts/coverage-map.json`。
   - 变更时用 `git diff` 的变更行区间去命中覆盖映射，选出真正执行过这些代码的场景；未命中任何场景或改动共享初始化/调度时回退到现有路径矩阵 + `browser` 全量。
   - 同类工具已证明这条路线可行：`testpick` 用 V8 precise-coverage 为每个测试文件建“测试→代码”映射；`covsel` 直接把运行时覆盖 TIA 用于 Playwright/Mocha/node:test（早期项目，适合借鉴设计而非直接依赖）；Python 生态对应 `pytest-testmon`。
   - 对本项目的价值：`s48–s53` 与既有 30+ 场景都只启动一次浏览器，覆盖采集成本主要是小体积 JSON 写入；后续改单个 `src/35-hud.js` 时可以从“跑整个 browser-hud / 手工猜场景”收敛到“只跑覆盖了该函数变更行的 2–3 个场景 + s1 冒烟”。
   - 必须设的硬边界：共享 `src/` 拼接顺序、`build.mjs`、全局状态初始化、存档 schema 变化一律全量；覆盖映射只作为**缩小候选**，不能把“未覆盖”当成“无影响”。
4. **视觉/布局的更快信号**
   - 现有 S51 是 5 视口 60 秒的完整视觉契约；日常可保留轻量 `s1` 冒烟 + 布局不变式检查（overflow、关键控件可见、控制台零 error），只在 `src/ui/`、`src/template.html` 或发布前跑 S51。
   - 若引入截图基线，应固定渲染环境、只 mask 可安全变化区域、在 PR 里人工审查变更后再更新基线；不要用像素阈值掩盖真正的布局回归。

参考（联网检索）：
- Playwright 隔离/最佳实践：https://playwright.dev/docs/best-practices
- Playwright Coverage API：https://playwright.dev/docs/api/class-coverage
- Playwright `--only-changed` 按改动测试文件运行：https://neko-note.org/playwright-only-changed/
- turbo-atomizer（按 spec 拆分任务、affected-only、缓存与只重试失败）：https://www.npmjs.com/package/turbo-atomizer
- testpick（V8 precise coverage 的测试影响映射）：https://www.npmjs.com/package/testpick
- covsel（运行时覆盖 TIA，支持 Playwright）：https://github.com/waviisoft/covsel
- 视觉回归基线实践：https://merge.rocks/blog/visual-regression-testing
- “极数检测”电气含义示例：https://m.renrendoc.com/paper/262559440.html 、https://www.kangda2.com/service/53229.html

## 本次验证结果

### 迁移验收基线（基于 `origin/main` `5c9559f`）

| 命令 | 结果 | 实测耗时 |
|---|---|---|
| `python3 tests/audit.py frosthold-threejs.html s48` | **9/9 passed** | 49.2s |
| `python3 tests/audit.py frosthold-threejs.html s49` | **5/5 passed** | 74.7s |
| `python3 tests/audit.py frosthold-threejs.html s50` | **6/6 passed** | 45.5s |
| `python3 tests/audit.py frosthold-threejs.html s51` | **5/5 passed**（30 张截图写入忽略目录） | 61.2s |
| `python3 tests/audit.py frosthold-threejs.html s52` | **6/6 passed** | 25.2s |
| `python3 tests/audit.py frosthold-threejs.html s53` | **32/32 passed** | 7.1s |
| `python3 tests/audit.py frosthold-threejs.html s1`（冒烟） | **6/6 passed** | 6.3s |
| `python3 tests/audit.py frosthold-threejs.html s14` | **3/3 passed** | 7.0s |
| `python3 tests/audit.py frosthold-threejs.html s6 s7`（原存档组） | **8/8 passed** | 28.4s |
| 六个统一场景一次性复跑 `s48 s49 s50 s51 s52 s53` | **63/63 passed** | 240.7s |
| `node tests/test-plan.mjs` | **32/32 passed**（变基后上游扩到 35/35） | 约 2s |
| `python3 tests/test_audit_scenarios.py` | **10/10 OK** | 0.035s |
| `python3 tests/test_browser_lock.py` | **12/12 OK** | 3.5s |
| `node tests/budget.mjs` | **3/3 hard gates passed**（2 个体积 WARN 为已知参考阈值） | 瞬间 |
| `node build.mjs --check` | OK（83 模块，859,469 B） | 含在 budget 内 |

### 基于实测的效率改进

临时给 `step_check` 加 `perf_counter` 埋点（已恢复源码）后的真实分布：

| 场景 / 检查块 | 实测 | 判断 |
|---|---|---|
| S48 9 个检查块合计 | 36.1s | 场景总计 49.9s，约 13.8s 在步骤外的两次页面初始化 |
| S50.5 三视口建造目录 | 19.8s | 原实现每个视口 `new_page()`，重复 3 次完整 WebGL 加载 |
| S49.1 三视口 HUD 路由 | 17.8s | 完整业务操作在 3 个宽度重复；改动会变更视口覆盖契约，暂不拆 |
| S49.5 持久化检查 | 19.8s | 包含 5 次真实 `reload()` 持久化验证，保留 |
| S51 5 视口视觉验收 | 57.6s | 5 视口 30 张截图与几何/命中检查，保留 |
| S52 入口/旧槽迁移 | 21.3s | 6 步真实导航与刷新，保留 |
| S53 建筑对齐 | 3.6s | 已是单次加载逐项检查，保留 |

已采纳并由实测验证的优化：

1. **S48 去掉新建 Context 后的冗余 `clear()+reload()`（2 处）**：`BrowserContext` 本身隔离 localStorage，首次 `goto` 即相同初始世界。S48 从 49.9s 降到 41.6s（-8.3s），9/9 通过。
2. **S50.5 三视口复用同一移动端页面**：改为 `set_viewport_size` 切换 360/390/430 宽度，每次通过真实点击切回建造页（先 `village` 分类再检查卡片），进入建造模式后点 `mobileCancel` 并切 overview 复位。所有原有断言与 3 视口覆盖保留；S50 实测 43.4s→36.2s（多次运行 36–40s），6/6 通过。

被实测否决的优化：

- **S49 4 处 `wait_for_timeout(1100)` 换成 Playwright `expect()`**：临时改造后 S49 73.0s，对照 72.3s，收益在噪声内且改变了原等待语义，未保留。
- **“S48/S49 各自启动浏览器，需要进程复用”**：事实错误，`audit.launch()` 已是共享 Chromium 租约。
- **覆盖率自动选测**：仍只适合后续辅助对照，不作为跳过正式测试的依据。

结论：这轮实测优化让六个场景合计约从 240.7s 降到 229s 左右（约 5%），不会达到 120–180s 的乐观估计；剩余耗时主要是真实交互、持久化 reload 与 30 张视觉截图。

## 未解决风险

- 本次只跑了迁移后的 6 个新场景与选测/门禁契约，未重跑完整 `audit.py` / `core.mjs` / `release`；全量发布仍需 `npm run test:release`。
- S49 的 4 处 `wait_for_timeout(1100)` 曾做条件等待对照实验：S49 72.3s→73.0s（噪声内），且会改变原等待语义，未保留；S49.1 三视口完整业务循环约 17.8s，是否做正交拆分需单独契约对照，本轮未改。
- `s48`（约 42s）、`s49`（约 72–75s）仍偏长；它们覆盖的是多步骤真实 UI 操作，进一步压缩要么减少跨视口重复操作（需契约对照），要么靠覆盖率辅助选测，均未在本轮实施。
- `s49`/`s50` 场景内仍有 `wait_for_timeout(1100)` 等旧脚本等待；本次保留原时序以免引入偶发失败，后续可在证据充分时改为事件等待。
- `tests/visual_audit_r4.py`、`profile.py`、`shots.py` 以及建筑预览器相关脚本（`building_*`）属于人工审计/画像/3D 资产工具，未并入 `audit.py`；如果把它们也视为前端回归，可再单独迁移，但不应混进每次 UI 改动的短组。
