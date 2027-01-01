# 并行开发测试基础设施收敛（锁 / 选测 / 合并基线）

日期：2027-01-01。范围：只改测试基础设施、测试契约与文档，不改 `src/` 生产代码，不删除既有回归，不重录 golden，不新增长期模拟。

## 改动清单

1. **浏览器锁（`tests/harness.py`、`tests/test_browser_lock.py`）**
   - 保留跨 worktree 互斥、持有者 PID/token/心跳、死锁破除、只删自己锁。
   - FIFO 排队票 + 0.1s 轮询；等待拆成“排队等待”和“等待当前持有者释放”两阶段，超时错误带 `phase`、`queue_position`、`queue_wait_s`、`holder_wait_s`、`holder`，输出含持有者与排队位置。
   - 默认上限从 900s **压回 300s**（`FROSTHOLD_BROWSER_LOCK_TIMEOUT` 兼容总上限，`QUEUE_TIMEOUT` / `HOLD_TIMEOUT` 可分别调）。
   - 回归测试 12 项：先到先得、双等待者 FIFO、立即重抢不能插队、等待者超时/退出清理票、持有者被杀破锁、心跳、不删他人锁、两阶段超时区分。
2. **增量选测（`tools/test-matrix.json`、`tests/test-plan.mjs`）**
   - 删除 220s 的 `browser-build` 大组，把原 `browser` 540s / `browser-build` 220s 按功能域拆成 17 个短组，复用 `tests/audit.py` 的场景编号能力，不新建平行框架：
     - `browser-smoke`(s1)、`browser-hud`(s13,s18,s19,s30)、`browser-pages`(s9,s10,s16,s23,s33,s34)、`browser-farm`(s17,s21)、`browser-guidance`(s24,s25,s26)、`browser-build`(s3,s4,s5,s11,s45)、`browser-build-area`(s42,s43,s44)、`browser-roads`(s39,s41)、`browser-mobile`(s46)、`browser-management`(s37,s38)、`browser-controls`(s40)、`browser-production`(s20,s28,s36)、`browser-food`(s22,s27,s32)、`browser-market`(s29,s31)、`browser-save`(s6,s7)、`browser-runtime`(s2,s8,s12,s15)、`browser-geometry`(check_align+s14)。
   - `src/35-hud.js` 只选 `budget+browser-hud`（约 29s）；`src/70-pages.js` 选 `browser-pages+guidance+controls`（约 162s）；`src/buildings/*` 选 `browser-geometry+browser-build`（约 64s）；`src/68-lesson-ui.js` 走教程/隔离/指引（约 55s）；`src/60-persistence-loop.js` 走持久化/快照/浏览器存档（约 57s）；`src/16-fields.js` 增加 `browser-farm`（约 89s）；`src/12c-*` 等生产模块增加 `browser-production`。
   - 共享运行时/世界主循环（`build.mjs`、`src/00-`/`10-defs`/`45-`/`46-`/`49-`/`50-`/`71-` 等）保留 `core+browser` 保守验证；未知路径仍 fail-safe 到 `full+browser`。
   - `tests/harness.py`/`audit.py` 改动只选 `selector+budget+python-contracts+browser-smoke`（约 16s），不再触发 540s 全量浏览器。
   - `tests/scenarios/sNN_*.py` 按场景号精确映射到对应短组，未知新场景仍保守回退完整 `browser`。
3. **合并验证（`tools/test-plan.mjs`、`package.json`、协作文档）**
   - `--base=last-verified --reuse --record-base`：以上一次通过集成验证的提交为累计 diff 基准，对多分支影响组按 id 去重；只有工作树干净且全部通过才写 `.test-receipts/integrated-base`；脏树或失败不推进基线，避免连续合并漏掉早期提交。
   - 外部浏览器组不复用收据；Node 组仍要求输入指纹（全部 tracked/unignored 源码/测试/工具 SHA256）完全一致且日志 SHA/结果检查通过。
   - `npm test` 默认改为 `test-plan quick` 快速入口；完整 core 保留为 `npm run test:core`，全量/发布仍用 `npm run test:full` / `npm run test:release`。仓库当前无 `.github/` CI，未发现依赖 `npm test` 旧语义的 CI 调用。
   - `README.md`、`docs/team-collaboration.md`、`docs/incremental-test-plan.md` 删除子代理无条件 `core.mjs`、合并后无条件全量 `audit.py` 的旧流程，改为分支定向 + 合并累计选测 + 显式发布门禁。
   - 测试产物：`tests/shots/` 顶部保留视觉参考/缺陷证据（如 s39/s41/s45 截图），普通运行截图已由 `.gitignore` 指向 `tests/artifacts/ui_quality/`；本轮不改 `tests/shots/` 内容。

## 覆盖迁移差异

- 旧：`browser` 一次跑全部 45 个场景 + first30 + check_align（估 540s）；`browser-build` 一次跑 s37–s46（估 220s）。
- 新：45 个场景全部保留，拆分到 17 个功能域半组，按路径/场景号精确选择；完整 `browser` 仍保留用于显式 `release`、共享运行时与未知路径。
- 新增覆盖：旧规则中 `src/16-fields.js` 等只有 Node 测试，新增 `browser-farm`（s17/s21）；`src/12c-*`/tailor/bakery 增加 `browser-production`；因此单个农业模块测试组数 5→6、估算 67→89s（是覆盖增加，不是退化）。

## 代表文件变更新旧计划对比（基线 fb06327 最新并行主线 vs 本次，耗时为规划估值）

| 变更 | 旧选组（组数 / 秒） | 新选组（组数 / 秒） | 变化 |
|---|---|---|---|
| 单个 HUD `src/35-hud.js` | budget,core,browser（3 / 711s） | budget,browser-hud（2 / 29s） | 组数 -1，估算耗时 -96% |
| 单个农业 `src/16-fields.js` | budget,economy-quick,labor-ledger,fields,rules（5 / 67s） | 同上 + browser-farm（6 / 89s） | 覆盖增加，仍 <2 分钟 |
| 单个建筑模型 `src/buildings/bakery.js` | budget,core,browser（3 / 711s） | budget,browser-build,browser-geometry（3 / 64s） | 估算耗时 -91% |
| 存档模块 `src/60-persistence-loop.js` | budget,zero-start,challenge-contract,api,persistence,snapshot,core（7 / 262s） | budget,persistence,snapshot,browser-save（4 / 57s） | 组数 -3，估算耗时 -78% |
| 页面模块 `src/70-pages.js` | budget,core,browser（3 / 711s） | budget,browser-pages,browser-guidance,browser-controls（4 / 162s） | 估算耗时 -77% |
| 六领域累计合并（HUD+农业+模型+存档+生产+页面） | 12 组 / 868s | 16 组 / 451s | 累计去重，估算耗时 -48% |
| 共享世界主循环 `src/50-world-step.js` | full 20 组 / 1087s | core+browser（2 组 / 710s） | 仍保留保守验证；-35% |

说明：对比基线为最新并行主线 `fb06327` 的矩阵（`core` 估时已由并行提交更新为 170s，`core+browser`=710s，加 budget 约 711s）；估时来自历史实测与场景耗时，不是本次重跑。此前 `add1a9c` 基线 `core` 为 218s，结论同向。

## 本次实际验证结果与耗时（2027-01-01，统一短测试）

| 命令 | 结果 | 实际耗时 |
|---|---|---|
| `python3 tests/test_browser_lock.py` | 12/12 OK（含 FIFO/两阶段超时/崩溃/退出清理） | 3.5s |
| `node tests/test-plan.mjs` | 23/23 选测契约通过（含累计基线/脏树不推进/历史路径/收据负控） | 约 1s |
| `python3 tests/test_audit_scenarios.py` | OK | 0.4s |
| `python3 tests/audit.py frosthold-threejs.html s13 s18 s19 s30` | 35/35 通过（HUD 短组） | 26.4s |
| `python3 tests/check_align.py frosthold-threejs.html` | 31 ok, 0 bad | 6.3s |
| 并发短探针 s13 + s19 同时启动 | 两者均通过；后到者输出排队位置/持有者并等待约 1.8s | 8.4s / 10.0s |
| 正式入口 `node tools/test-plan.mjs changed --base=HEAD --reuse`（修改集选的短组） | selector 819ms、budget 393ms、python-contracts 4134ms，failed=0 | 墙钟约 9.0s（含构建 289ms） |
| 构建 | `node build.mjs` 成功（正式入口内） | 289ms |

历史基线 `add1a9c` 已包含阶段一（FIFO 锁 8/8）和本轮开头锁超时压回改动；本报告随后的提交在 `origin/main` 上衔接。未运行完整 core/browser/release/长期模拟；历史全量 audit 的 7 个既有失败（S2.8/S10.2/S12.2/S12.3/S21.4/S23.1/S29.1b）不在本轮范围，仍需发布门禁关注。

## 剩余风险

- 共享运行时的 `core+browser` 仍约 11.8 分钟（710s）；这是刻意保留的保守路径，不应在每个小分支跑，只在合并集成/发布门禁跑。若继续压缩，下一步是按 `src/50-world-step.js` 等具体依赖拆 core 场景，但需先测真实覆盖。
- 旧版 worktree 进程若不写 FIFO 排队票，仍可能绕过新队列；需要各 worktree 更新到 `add1a9c`（FIFO 排队票 + 两阶段超时）后才会完全公平。
- `npm test` 语义由完整 core 改为快速选测；仓库内未发现 CI 依赖旧语义，但外部脚本/个人习惯需改用 `npm run test:core` 获取完整 core。
- 估时来自历史场景耗时与历史 core 实测，不同机器/负载会有偏差；本轮未重跑全量 core/browser，不能把定向通过宣称为全量通过。
- `tests/shots/` 现有截图保留为视觉证据；后续新生成运行截图必须走 `.gitignore` 的 `tests/artifacts/ui_quality/`，否则会再次污染工作树。
