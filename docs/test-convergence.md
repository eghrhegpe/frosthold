# 快照契约与浏览器测试收敛（2027-01-01）

本轮不做生产代码重构；目标是让快照证据真实、浏览器交互契约集中、正式测试入口可用、普通运行截图不污染仓库。历史脚本 `tests/touch_browser.py` 由 Git 历史保存，已在工作树退役。

## 可复现运行方式

所有命令在仓库根目录执行，先构建：

```bash
node build.mjs

# 1) 快照契约（含重做的 SN11）：11/11，约 24 秒
node tests/snapshot.mjs

# 2) 新交互契约 S46：23/23，约 35 秒（正式 browser-build 入口也包含它）
python3 tests/audit.py frosthold-threejs.html s46

# 3) browser-build 正式测试组（s37–s46）：95/95，实测约 208 秒
python3 tests/audit.py frosthold-threejs.html s37 s38 s39 s40 s41 s42 s43 s44 s45 s46

# 4) 正式 browser 组的其余入口（全量 audit 见下方“已知基线”）
python3 tests/audit.py frosthold-threejs.html s52  # 25 秒（原 first30_browser.py）
python3 tests/audit.py frosthold-threejs.html s53  # 7 秒（原 check_align.py）

# 5) 测试策略/矩阵契约与预算硬门禁
node tests/test-plan.mjs                  # 18/18
node tests/budget.mjs                     # 3/3 hard gates
python3 tests/test_audit_scenarios.py     # 10/10

# 6) 视觉质量脚本（普通运行截图写入被忽略的 tests/artifacts/ui_quality/）
python3 tests/audit.py frosthold-threejs.html s51  # 5 视口 30 图，约 61 秒（原 ui_visual_quality.py）
```

正式全量浏览器入口：

```bash
python3 tests/audit.py frosthold-threejs.html
```

2027-01-01 在变基到 `origin/main` 基线 `3fd2cb8` 后的最终提交上实测（其中 `src/49-economy.js` 的账本样本深拷贝已由主线 `3fd2cb8` 先行修复，本轮在 `src/62-game-snapshot.js` 仅补充 `groundLotSeq` 捕获/恢复）：351 项中 **344 通过、7 失败，耗时约 501 秒**，其中新增 `s46` 23/23（34.4 秒）通过。7 个失败均是主线既有基线（见 `docs/world-foundation.md` P5 记录，本轮未改相关生产逻辑）：S2.8、S10.2、S12.2、S12.3、S21.4、S23.1、S29.1b。`tests/audit.py` 有失败时退出码仍为 0，但矩阵校验 `resultOK` 会按 `SUMMARY` 判定为失败；不要把该命令的退出码当作全绿证明。

## 改动说明

### 1. SN11 快照差分契约

- 从同一捕获状态出发：原世界不恢复直接推进；备份后再 `restore` 回初始快照推进；按相同时间点（`[1,2,4,8,16,32,64]` 秒）逐段比较观察、完整快照、digest 和清障身份状态。
- 清障任务通过真实统一入口 `demolishTilesQuote → applyDemolishTiles` 创建，选择真实空闲树木格和岩石格，验证任务绑定具体树木 ID、岩石地块、任务 `key` 与村民 `slot/colorIndex/index` 稳定身份，以及村民 `job` 指向任务的真实双向引用。
- 测试宿主 `experiments/game-api.mjs` 的 HOOK 仅暴露这两个已有全局函数供回归调用。

为让“完整未来快照”真正可比，本轮带了两处最小运行时修复，请重点审查：

- `src/49-economy.js`：`sampleEconomy()` 账本条目深拷贝已由主线 `3fd2cb8` 修复，本轮变基后复用该实现。
- `src/62-game-snapshot.js`：恢复账本复用主线 `gameSnapshotClone(t.economyLedger)`；本轮保留的增量是把 `groundLotSeq` 纳入运行时计时器捕获/恢复，避免恢复分支地面批次 ID 分叉。

### 2. 旧触屏测试迁移与退役

`tests/touch_browser.py` 五类旧测试（build/gestures/layouts/picking/desktop）对照当前已注册浏览器场景后，尚未覆盖的契约统一迁入现有测试设施的单场景 `tests/scenarios/s46_interaction_contracts.py`（S46.1–S46.23）：

| 旧类别 | 保留/迁移到 S46 的契约 | 其他已覆盖部分 |
|---|---|---|
| gestures | 单指拖动与第二指缩放切换回原预览；touchCancel/撤回不提交；重置相机不改预览；取消退出模式 | 建造、旋转、生产管理、检查/拆除已有 s37/s38/s40/s44/s45 |
| layouts | 320×568 与 844×390 控件全部可见可点；奇数占地 preview 确认；横屏旋转后仅新增一栋且保持模式 | 旧小屏布局常量断言改为当前按钮可达性 |
| picking | 轮廓旁相邻空瓦不误选；轮廓旁拖动只动相机；屋顶遮挡处命中遮挡房屋，未遮挡屋顶命中议事厅 | 通过动态放置测试房屋构造遮挡夹具 |
| desktop | `choose_build_card` 进入道路模式；鼠标拖动预览、Escape 取消零变更；松开产生真实施工队列；`fast(180)` 后完工通车 | 不再使用不可见的 `#buildbar [data-build="road"]` |
| build | 所有建筑数量按操作前后集合差值断言，不依赖过期初始村庄常量 | 由 S37–S45 覆盖统一建造入口 |

矩阵 `browser` 组移除了失效的 `tests/touch_browser.py frosthold-threejs.html` 命令；`browser-build` 组纳入 `s45` 与 `s46`。

### 3. 测试产物与视觉证据

- 跟踪的 `tests/shots/*.png` 保留为视觉参考/缺陷证据。
- 普通运行截图改由统一场景 S51（原 `tests/ui_visual_quality.py`）输出到 `tests/artifacts/ui_quality/`，`.gitignore` 精确忽略该目录。
- 已跟踪的 s39/s41/s45 证据图仍会由对应场景在运行时刷新；提交前若工作树出现这些图片的字节差异，应使用 `git restore tests/shots` 还原，不要误提交渲染抖动。
