# Round 4 整合与验收报告（2026-12-29）

## 这轮做了什么

主线先清掉未合并的 Round 2/3 原型（`feat/first-year-slice`、`exp/r3-integration`、`exp/r3-shared-hooks`、`exp/r3-house-occupancy`、`exp/r3-wellbeing`、`exp/r3-food-chain`、`exp/r3-tools-leather`），把 7 个独立工作包并行派给子代理，各自在 `_worktrees/r4-*` 的 `exp/r4-*` 分支完成、验证、提交；组织者逐分支合并、解冲突并统一复验。

集成基线：`c6fd003`（`origin/main`，已含 first-30 + R2/R3 全部原型 + 浏览器锁/共享 Chromium）。  
分支名/原提交：`exp/r4-test-integrity` 67287ac、`exp/r4-shared-catalog` 064a6cd、`exp/r4-market` 6f3ac2a、`exp/r4-school` b413a02、`exp/r4-family` 3696aa0、`exp/r4-tailor-scenario` a28b5ff、`exp/r4-visual-audit` 485480f。

### 1. 测试底座（`exp/r4-test-integrity`）
- `tests/audit.py`：`discover_scenarios()` 数字撞号、文件名 `s<N>_` 与文件内 `S<N>.` 标签不一致时启动直接非零退出并列出文件；拆出纯函数 `scan_scenario_files()`；`open_game` 导航瞬态超时最多重试 1 次。
- 新增 `tests/test_audit_scenarios.py`（10 项单测）。
- `tests/scenarios/s23_wellbeing.py`：修复 S23.3 加载窗口营养 EMA 漂移（存档前按覆盖率同步 `nutritionRate`）；S23.4 隔离旧标签页自动存档回写导致的旧字段回填被覆盖问题。

### 2. 共享事件层（`exp/r4-shared-catalog`）
- `17b-feedback-yearbook.js` / `19-almanac.js` 从直接包装 `p2.wellbeingStep` 迁到 `p2.onStep(...)`，保留原有顺序、异常隔离与年份边沿。
- `17-causal-ledger.js` 收敛 `p2.ledgerTypes / ledgerCauses / ledgerCostNames / ledgerLabels` 与 `ledgerTypeLabel / ledgerDetail / registerLedgerType`，13 个类型集中维护，未知类型可读兜底。
- 新增 `tests/verify_event_catalog.mjs`（119 项）。

### 3. 仓储与市集（`exp/r4-market`，生产加法）
- 新 `src/21-storage-market.js` + `10-defs-buildings.js` / `35-hud.js` 小改：`barn` 3×3、30 木 10 石，完工提供 **30 容量独立食物仓** 并纳入 `granaries()` / `foodCap()` / `storageRoom()`；`market` 3×3、25 木 5 石、1 岗位，半径 8 内在岗覆盖居民 `yieldMult ×1.05`。总览追加一行 `仓储与市集 · 仓库 n · 市集 m · 覆盖居民 x/y`（不新增 `.statCard`）。
- 新增 `tests/verify_market_r4.mjs`（27 项）、`tests/scenarios/s29_market.py`（11 项）、`_analysis/r4-market.md`。
- 未建仓库/市集时默认行为与 golden 完全不变。遗留：市集仍只是效率加成，多品类小贩配送未做；拆仓库未加存量守卫；`docs/phase1-contracts.md` 已同步成本 25 木 5 石与「barn 是 30 容量食物仓」口径。

### 4. Phase 3.1 学校/年龄（`exp/r4-school`，**实验默认关**）
- 新 `src/21-school.js`：`v.age`（模拟秒，1 游戏年=360s）、`educated`、`school` 3×3 30 木 10 石 1 岗、学龄 <16 岁、学习 24s（幸福<30 时 9s/周期）、毕业 `educated=true`、产量 `基础 × η工具 × (educated?1.2:1)`；开局年龄表 `[30,25,14,9,6]`，新迁入者强制成年。
- 开关：`p2.schoolEnable()` / `resources.schoolExperiment` 默认 false；`10-defs-buildings.js` 与 `45-villager-ai.js` 各一处门控。
- 新增 `tests/verify_school_r4.mjs`（36 项）、`_analysis/r4-school.md`。遗留：无生育系统儿童管道不可持续；存档按村民下标镜像；未接浏览器 UI/视觉。

### 5. Phase 3.2 家庭与住房（`exp/r4-family`，**实验默认关**）
- 新 `src/22-family.js`：成年男女配对、民居 1 户（2 成人+1 儿童）、空屋约 20 游戏秒生子、满员不再刷人；`dorm` 宿舍（20 木，2 户/4 人，不可生育，幸福目标 85→61、工作间隔 6→7s）；通过包装 `popCap`/`growthBlockReason`/幸福/工作间隔/存档，不直接改 `20-villagers.js`。
- 开关：`p2.familySetEnabled(true)` / `resources.familyExperiment` / 新开局 `?family=1`；关闭时全部转调原实现。`10/45/50/60/70` 门控小改。
- 新增 `tests/verify_family_r4.mjs`（40 项）、`_analysis/r4-family.md`。遗留：拆房改派未联动 `families[].houseKey`；中途开启不推断既有住户；未浏览器实测。

### 6. 裁缝验收与标定（`exp/r4-tailor-scenario`）
- 新增 `tests/scenarios/s28_tailor.py`（8 项，覆盖建造入口/放置/2 皮→1 衣/搬运/总览行/冬柴比 0.70/读档与旧档回填/无 pageerror）、`experiments/tailor/clothes-impact-probe.mjs`（10 条不变量，pop=5 冬 90s：0 衣耗柴 5.400、满覆盖 3.780；20 皮→10 衣）、`_analysis/r4-tailor-calibration.md`。
- 未改 `src/18-tailor.js`；k=0.30 仍为未标定原型值；遗留衣物无耐久/上限、皮革与旅商竞争、衣物搬运按石料外形等已记录。

### 7. 真实浏览器视觉审查（`exp/r4-visual-audit`）
- 产物：`tests/visual_audit_r4.py`、`_analysis/visual-r4/`（29 张 PNG + `audit-metrics.json`）、`_analysis/visual-audit-r4.md`。
- 环境 Chromium 136.0.7103.25，桌面 1280×800 / 移动 390×844，全机锁串行；逐张 Read 查看；无 pageerror（仅 favicon 等 404 噪声）。
- 结论：无 P0/P1 阻断，桌面/移动长诊断行不溢出，年度回顾/旅商公告/裁缝/移动底部导航可操作。主要 P2：工作烟囱粒子默认镜头下过淡（运行时存在、停工归零、锚点对齐）。低优先级：移动旅商「婉拒」需滚动；裁缝挂架远景偏暗；桌面建造条裁缝按钮初始在视口外；移动建造目录纯图标；缺 favicon。

## 组织者合并后的额外修复
- 五挑战/教学模式不弹自由模式年度回顾遮罩（`17b-feedback-yearbook.js`），否则挡住 first-30 点击。
- `tests/audit.py` 共享浏览器租约补 `new_context()` 转发。
- `tests/harness.py`：测试页面优先用 `tests/vendor/` 的 Three.js r180 本地镜像（生产模板仍走 CDN；删除 vendor 自动回退），HTTP serve 改 `ThreadingTCPServer`；解决云端冷启动 CDN ~30s 导致随机超时。
- `s26`/`s28` 旧档用例改为在同一热 context 里清/播种 `localStorage`，不再新开冷浏览器上下文；避免并发 WebGL 上下文加载超时与旧页自动存档回写。

## 最终验证（云主机 `/home/user/frosthold`，基于最终 main）
```bash
node build.mjs                         # 33 modules，成功
node tests/core.mjs                   # 132/132 passed（53 sims，约 35–55s）
node tests/verify_school_r4.mjs       # 36 passed, 0 failed
node tests/verify_family_r4.mjs       # 40 passed, 0 failed
node tests/verify_market_r4.mjs       # 27 passed, 0 failed
node tests/verify_housing_r3.mjs      # 28 passed, 0 failed
node tests/verify_event_catalog.mjs   # 119 passed, 0 failed
node experiments/tailor/clothes-impact-probe.mjs  # PROBE OK
python3 tests/test_audit_scenarios.py # 10 tests OK
python3 tests/test_browser_lock.py    # 6 tests OK
python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29  # 56/56 passed（62.7s）
python3 tests/first30_browser.py --route all
# near pop20 food62.9 tools6 dry0 won True challenge True
# late pop17 food149.27 tools6 dry0 won True challenge False
# far pop19 food7.69 tools6 dry0 won True challenge False
# hand pop11 food0.9 tools6 dry55.95 won False challenge False
# noland pop10 food19.18 tools6 dry155.55 won False challenge False
```

## 怎么复现（明天什么都不懂版）
```bash
# 云主机
cd /home/user/frosthold
git pull --ff-only origin main
node build.mjs
node tests/core.mjs
python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29
# 看测试/报告：
#   _analysis/r4-market.md / r4-school.md / r4-family.md / r4-tailor-calibration.md / r4-shared-catalog.md
#   _analysis/visual-audit-r4.md + _analysis/visual-r4/*.png
```
实验开关只用于独立实验，默认生产关闭：
- 学校：浏览器控制台 `p2.schoolEnable()`（先新开档/允许改数值的实验环境）。
- 家庭：新开局加 `?family=1` 或控制台 `p2.familySetEnabled(true)`；关闭用 `p2.familySetEnabled(false)`。

## 未解决风险 / 下一步
1. **旧 S1–S22 审计漂移**未在 R4 修（历史断言 vs 现行 7.8/1.8 季产、中央堆场文案、S2 dict round、S15 walkable、S22 等）；R4 只保证 s23–s29 + core + first30 全绿。不要用旧全量审计失败误判回归。
2. **学校/家庭仍为默认关实验**，转正前需要多 seed 平衡、拆房家庭迁移联动、年龄/生育 UI 与存档稳定 ID（当前按下标镜像/部分推断）。
3. **市集/仓库**是切片：barn 只扩食物仓（30），市集只有 ×1.05 效率加成，没有多品类配送/木柴石料上限/覆盖可视化；成本已按代码同步到契约文档。
4. **视觉 P2**：烟囱粒子偏淡可后续加对比/大小；裁缝挂架与移动入口可读性可做小修。
5. **供应商镜像**：`tests/vendor/` 约 2 MB（Three.js MIT）随仓库提交以保证云主机测试稳定；如介意体积可改 CI 缓存，删除后自动回退 CDN。
6. 7 个 `_worktrees/r4-*` 仍在，方便复查子代理现场；确认后可 `git worktree remove` 清理（分支已合）。
