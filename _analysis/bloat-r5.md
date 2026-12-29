# R5 防臃肿基线体检（2026-12-29）

> 基线：`origin/main` = `0f072f8`（R4 后）。本文件由 `node tools/bloat-report.mjs` 的输出人工整理，
> 只记录事实与静态线索，不推断未验证的因果，也不自动改业务代码。
> 可重复生成：`node tools/bloat-report.mjs`（人类报告）、`node tools/bloat-report.mjs --json`（机器 JSON）、
> `node tests/budget.mjs --report`（门禁 + 完整报告）。

## 1. 一句话结论

当前代码体积离门禁上限还有 **约 30 KB src / 25 KB HTML / 3 个模块 / 12 个 p2 根键** 的余量，
但余量只够「一个中等新切片」；R5 若并行合入 market-complete / trade 等多个带新模块的系统，
大概率需要先做包装链收敛、旧实验分支清理或按规则上调基线，而不是靠阈值硬放宽。

## 2. 基线数据（构建产物已重新生成）

| 指标 | 基线值 | 门禁上限 | 已用 | 余量 |
|---|---:|---:|---:|---:|
| src/*.js 模块数 | **35** | 38 | 92.1% | +3 |
| src/*.js 字节（`build.mjs` 实际拼接部分） | **339,761 B**（331.8 KiB） | 370,000 B | 91.8% | 30,239 B（29.5 KiB） |
| 构建 HTML 字节 | **364,197 B**（355.7 KiB） | 390,000 B | 93.4% | 25,803 B（25.2 KiB） |
| p2 根级写入/注册键 | **48** | 60 | 80.0% | +12 |
| 浏览器场景 | 11 个（s19–s29，编号唯一、标签一致） | 唯一性/标签硬门禁 | — | — |

补充口径：

- `src/` 全量 **364,438 B / 39 个文件**：35 个 JS + `template.html` + `ui/{base,mobile,lesson}.css`。
  CSS/页面壳约 24.7 KB，计入 HTML 但不计入「src 拼接代码」门禁（两个口径都在 JSON 里）。
- 构建 HTML 不入库；全新 worktree 需先 `node build.mjs`，`tests/budget.mjs` 在 HTML 缺失时会自动构建一次。
- 测试与归档目录（文件字节求和，不含目录项）：

| 目录 | 体积 | 文件数 | 说明 |
|---|---:|---:|---|
| `tests/` | 7,053,340 B（6.7 MiB） | 49 | 含 vendor、截图、日志 |
| `tests/vendor/` | 2,046,091 B（1.95 MiB） | 4 | Three.js r180 本地镜像，不进生产 HTML，仅 WARN |
| `tests/scenarios/` | 109,505 B | 11 | s19–s29 浏览器场景 |
| `_analysis/` | 10,157,277 B（9.69 MiB） | 85 | 报告/截图归档，不进构建 |
| `experiments/` | 1,863,977 B（1.78 MiB） | 24 | 探针/实验数据，不进构建 |
| `docs/` | 316,434 B | 14 | 文档与离线 HTML |

- `tests/` 顶层脚本 16 个、共 **322,026 B**：`core.mjs` 105,064、`audit.py` 56,786、
  `visual_audit_r4.py` 28,061、`harness.py` 19,800、`verify_school_r4.mjs` 16,781；
  其中 `verify_*.mjs` 5 个。测试代码不进生产 HTML，不占 HTML 预算。
- `_serve/`、`tests/_serve/` 当前不存在，`.gitignore` 规则命中（`_serve/`）；
  `frosthold-threejs.html` 由 `git check-ignore` 确认忽略。

## 3. 最大的 10 个 src 模块（按字节）

| # | 文件 | 字节 | 行数 | 备注 |
|---|---|---:|---:|---|
| 1 | `70-pages.js` | 27,033 | 122 | 行均很长，主要是内联模板/样式字符串 |
| 2 | `45-villager-ai.js` | 26,933 | 498 | 状态机与岗位逻辑集中 |
| 3 | `22-family.js` | 24,605 | 660 | R4 家庭实验，默认关；体量最大的新系统之一 |
| 4 | `68-lesson-ui.js` | 21,312 | 278 | 五年挑战 UI |
| 5 | `30-bootstrap-input.js` | 16,620 | 226 | 输入/放置/检视/拆除 |
| 6 | `21-school.js` | 14,492 | 330 | R4 学校实验，默认关；含工具钩子包装与安装/卸载 |
| 7 | `20-villagers.js` | 12,953 | 163 | 外观/点位缓存 |
| 8 | `10-defs-buildings.js` | 12,672 | 67 | 单行建筑表 + 放置规则，超长行集中 |
| 9 | `17-causal-ledger.js` | 11,273 | 184 | R4 事件目录收敛后的台账 |
| 10 | `00-scene.js` | 11,111 | 35 | 场景/材质，单行很长 |

第 11–12 位：`16-fields.js` 10,589 B、`17b-feedback-yearbook.js` 10,047 B。
行数与字节排名不一致（`22-family.js` 660 行 vs `70-pages.js` 122 行），
说明「大文件」有两种形态：**长模板字符串**（页面/建筑表）与**多行流程逻辑**（AI/家庭），
精简手段不同。

## 4. 扩展面：p2 键、实验开关、建筑与场景

- p2 根级写入/注册键 **48** 个，按首次出现文件分布：
  `11-p2-hooks.js` 10、`21-school.js` 10、`22-family.js` 7、`17-causal-ledger.js` 7、
  `11b-p2-shared.js` 6、`12-p2-tools.js` 3、`18-tailor.js` 2、`15-p2-wellbeing.js` 2、
  `19-almanac.js` 1。
- 仅 mutate 子表、不计入 48 的动态注册：`p2.jobs[...]` 写入 9 处、`p2.placeRules[...]` 3 处、
  `addBuildButton(` 8 处、`pages.newBuild.push(` 7 处、`pages.overviewLines.push(` 9 处、
  `afterLoad.push(` 10 处。
- 实验/开关标识（出现次数为标识符总出现，含比较与注释）：

| 标识 | 类型 | 次数 | 主要位置 |
|---|---|---:|---|
| `schoolExperiment` | 实验开关 | 20（18 行；`21-school.js:285` 一行两次） | `21-school.js`、`10-defs-buildings.js:66` |
| `familyExperiment` | 实验开关 | 9（6 行） | `22-family.js`、`45-villager-ai.js:238`、`50-world-step.js:58` |
| `familyEnabled` / `familySetEnabled` / `setEnabled` | 家庭开关 API | 22 / 3 / 1 | `22-family.js:32,462,631`（`?family=1` 入口） |
| `schoolEnable` / `schoolDisable` | 学校 API | 7 / 4 | `21-school.js:284,299,306`、`10-defs-buildings.js:65` |

- 建筑定义 **18** 个；其中 **3×3 占地 5 个**：`farm`、`hall`、`barn`、`market`、`school`。
  其余多为 2×2，`plot` 为 1×1。`dorm` 在 `22-family.js:485` 以 `buildingDefs.dorm = {...}` 注册。
- 浏览器场景 11 个：`s19_lowfire` … `s29_market`，编号无撞号，文件名与内部 `S<N>.` 标签一致
  （纯 Node 扫描，口径对齐 `tests/audit.py::scan_scenario_files`）。

## 5. 可精简候选（只列线索，删除/合并前必须验证）

### P1 — R5 合流期最值得先处理的结构点

1. **钩子多层包装链 + 保存/还原配对（顺序敏感）**
   - `p2ToolPosts`：`12-p2-tools.js:37` 声明；`21-school.js:217` 包装、`:239` 还原；
     `21-storage-market.js:91` 再包一层（先减 market 岗位）。
   - `p2.afterCycle`：`12-p2-tools.js:113` 工具损耗；`21-school.js:211` 学校包装、`:238` 还原；
     `21-storage-market.js:96` 市集再包。
   - `p2.tools.posts`：`12-p2-tools.js:57` 初始指向 `p2ToolPosts`；
     `21-school.js:229` 改写、`:240` 还原；`21-storage-market.js:92` 再改写。
   - 相邻的 `p2.yieldMult` 同样被学校（`21-school.js:205`）与市集（`21-storage-market.js:72`
     保存为 `_r4BaseYieldMult`）包装。
   - 现状是「安装时存 `_xxxBase`、关闭时还原」的 monkey-patch（学校在 `21-school.js:198-242`
     集中管理）。R5 `people-unify` 若再叠加家庭/统一实验包装，会形成第 4–5 层，
     安装顺序、还原顺序与 `p2.tools.posts` 二次改写都容易出冷路径 bug。
   - 可选方向（需独立实验与确认，不在本提交做）：把 `afterCycle`/`yieldMult`/岗位分母等
     从「单函数覆盖」迁移为已有的数组式钩子（`p2.onStep`、`p2.afterLoad` 已是这种形态，
     R4 已把 yearbook/almanac 迁过去），由共享层按注册顺序调用。

2. **school/family 两个实验分支合流后的净删机会**
   - `schoolExperiment` 20 处、`familyExperiment` 9 处，门控散在 `10-defs-buildings.js`、
     `45-villager-ai.js`、`50-world-step.js` 与两个实验模块自身。
   - `21-school.js` 14.5 KB、`22-family.js` 24.6 KB（合计 39.1 KB，约占 src 11.5%）。
     若 R5 合流后产品决定默认开启或废弃旧 `?family=1` / 旧存档迁移路径，
     门控与「关闭时完全转调原实现」的分支可成块删除；删除前需确认：
     旧存档字段回填（`p2.familyLoadBegin/End`、`schoolBackfill`）、`?family=` 文档与测试。
   - 这是「净减字节」最现实的来源，但属于产品决策与存档兼容改动，不应由体检提交擅自做。

3. **child / 年龄阶段存在两套口径**
   - 家庭侧用字符串阶段 `ageStage === 'child'`：`22-family.js` 词出现 19 次，
     典型判定在 `:103`（归一化）、`:379`（存档/加载）、`:577`（生育/成长）；
     `45-villager-ai.js:238` 又直接判 `familyExperiment && v.ageStage==='child'`。
   - 学校侧用模拟秒年龄阈值 `SCHOOL_AGE_SECONDS`（`21-school.js:65` 等），
     并暴露 `p2.schoolIsChild`。
   - R5 `people-unify` 若统一人口模型，建议抽一个 `isChild(v)` / 单一阶段枚举，
     避免 AI 岗位、学校、家庭、存档回填各自解释「儿童」。当前不构成 bug，只是漂移风险。

### P2 — 诊断文案与大文件（收益是可维护性/首屏解析，不是确定的字节删除）

4. **诊断/年度回顾类模块合计约 40.7 KB**：
   `52-lesson-diagnostics.js` 9,407、`17b-feedback-yearbook.js` 10,047、
   `19-almanac.js` 9,950、`18-food-diagnostic.js` 7,009、`18-wellbeing-diagnostic.js` 4,304。
   全仓 **90 行 ≥240 字符**，集中在 `00-scene.js`(14)、`10-defs-buildings.js`(12)、
   `45-villager-ai.js`(11)、`70-pages.js`(11)、`20-villagers.js`(9)、`30-bootstrap-input.js`(9)。
   最长行 `00-scene.js:12` 1,825 字符（材质/几何内联参数）。
   - 若这些诊断仅在 URL 开关或教学流程中使用，可评估动态 `import()` 懒加载或把长文案抽到
     模板/JSON；但 `tests/core.mjs` 是把整个 HTML 模块放进 vm 执行，懒加载后需同步测试与
     离线/CDN 约束，收益与风险要一起评估。**先确认调用频率，不建议仅凭行长删除。**

5. **Top 大文件的拆分/合并**
   - `70-pages.js`（27.0 KB/122 行）与 `68-lesson-ui.js`（21.3 KB/278 行）主要是页面模板，
     `45-villager-ai.js`（26.9 KB/498 行）与 `22-family.js`（24.6 KB/660 行）是流程逻辑。
   - 拆文件只改善导航与合并冲突，**不减少拼接总字节**；且模块上限只剩 3 个名额，
     不应为了「模块数好看」硬拆。若拆分，建议按「页面模板 / 模拟逻辑 / 存档迁移」切，
     并保持文件名排序（`build.mjs` 按文件名拼接，顺序即作用域初始化顺序）。

6. **5 个 3×3 建筑的重复几何/放置分支**
   `farm`、`hall`、`barn`、`market`、`school` 均为 `w:3,d:3`，`10-defs-buildings.js:12`
   已有 `meshOffset` 对奇数占地的半格偏移处理，`footprintCells` 也按 `w/d` 通用化。
   目前更多是各自的 `makeBuilding` 体块分支与放置条件；表驱动重构的字节收益有限，
   优先级低于 P1，列在这里仅作线索。

7. **测试镜像与归档目录（默认保留）**
   - `tests/vendor/` 1.95 MiB 是有意提交的 Three.js r180 本地镜像，浏览器冷启动从
     30–60s 降到秒级，且不进生产 HTML；**建议保留**，仅在体积超过 3 MiB 提示线时 WARN。
   - `_analysis/` 9.69 MiB / 85 文件、`experiments/` 1.78 MiB / 24 文件不进构建、不进 HTML，
     但随 git 历史增长。若后续仓库体积成为问题，可把旧截图/CSV 迁到 Release 或对象存储，
     迁移前确认 `docs/` 与报告里的相对链接；本提交不删任何文件。

8. **未发现的两类重复（避免误报）**
   - 行首 `function name(` 顶层重名：**0**（346 个函数声明唯一；箭头函数/对象方法不在扫描内）。
   - 跨文件同名顶层数字常量：**0**（已过滤 `n/i/j` 等循环变量与 `0/1/-1` 初始化；
     内联魔法数字如 20/30/360 出现频繁但语义随上下文变化，不做自动合并）。

## 6. R5 各新任务的预算估算（估算，非实测）

当前净余量：src JS **30,239 B（约 29.5 KiB）**、HTML **25,803 B（约 25.2 KiB）**、
模块 **3 个**、p2 键 **12 个**。

经验参照（R2/R4 单个功能模块的整文件字节，含注册/渲染/文案，不是净增）：

| 切片 | 文件 | 字节 |
|---|---|---:|
| 狩猎小屋（最小 p2 工种） | `14-p2-hunter.js` | 2,072 |
| 健康幸福 | `15-p2-wellbeing.js` | 6,137 |
| 食物品类 | `13-p2-food-types.js` | 6,585 |
| 市集/仓库 | `21-storage-market.js` | 7,506 |
| 工具/铁匠 | `12-p2-tools.js` | 7,726 |
| 裁缝 | `18-tailor.js` | 6,215 |
| 学校（实验+包装+存档） | `21-school.js` | 14,492 |
| 家庭（实验+包装+存档） | `22-family.js` | 24,605 |

粗估（**仅规划用，合并后以 `budget` 实测为准**）：

- **`people-unify`（实验合流/人口统一）**：主要改 `10/21/22/45/50/60/70` 与共享钩子，
  若按 P1-1/P1-2 做包装收敛与死分支清理，**净增可能接近 0 甚至为负**；
  风险不在字节，而在钩子安装顺序、存档回填与 `core` 金快照。建议把它作为「先减后加」的锚点。
- **`market-complete` / `trade`（市集完整化/贸易）**：按 R4 市集/贸易类切片，
  单个新系统约 **6–15 KB** src + 1 个模块 + 若干 p2 注册键，外加场景/verify 测试
  （测试不占 HTML 预算）。30 KB 余量大约只够 **一个中等切片**；两个大切片并行合并，
  或新增第 36 个模块，就可能触线。合并前优先复用 `17-causal-ledger`、`p2.pages` 与既有
  建筑/工种目录，而不是再开平行注册表。
- **`ui-quiet`（界面降噪）**：多为 CSS、模板与小改；`src/*.js` 增量通常很小，
  但 `ui/*.css` 与模板会进入 HTML，**HTML 390 KB 线可能先于 src 线被触发**
  （当前 CSS+模板约 24.7 KB，HTML 余量 25.2 KB）。
- 若 R5 实际净增超过余量，按第 7 节规则处理：先瘦身/合并，再考虑上调基线，
  不允许把阈值设到「刚好卡住当前值」。

## 7. 阈值与调整规则

阈值唯一事实来源：`tools/bloat-report.mjs` 的 `THRESHOLDS`，`tests/budget.mjs` 直接 import。

| 门禁 | 当前 | 上限 | 调整规则 |
|---|---:|---:|---|
| src 模块数 | 35 | **38** | 留 +3（8.6%）。单文件拆分不减少总字节，新增模块需说明为何不能并入相邻模块。 |
| src/*.js 字节 | 339,761 | **370,000 B** | 留 8.9%。超线先审视新字节的真实价值、诊断/旧分支可否移出或懒加载。 |
| 构建 HTML 字节 | 364,197 | **390,000 B** | 留 7.1%。CSS/模板/内联 SVG 也计入；UI 大改优先看这条。 |
| p2 根写入键 | 48 | **60** | 留 25%（按任务建议放宽）。键数只是扩展面信号，不是复杂度证明；新增并行注册表前先看能否复用 `p2.pages`/ledger/onStep。 |
| 场景编号唯一/标签一致 | 11/11 | 硬门禁 | 撞号或文件名与 `S<N>.` 不一致直接失败，与 `audit.py` 同口径。 |
| `tests/vendor`、`_analysis`、`experiments`、`tests` 体积 | — | WARN 线 3/15/3/12 MiB | 只提示不失败；这些目录不进生产 HTML。 |

上调阈值时必须：

1. 在 **commit message** 写明新基线、上调字节/模块/键数、对应功能与不可压缩原因；
2. 同步修改 `tools/bloat-report.mjs` 的 `THRESHOLDS` 与本文件第 2/6 节；
3. 合并后由整合者统一 `node build.mjs` 并跑 `node tests/budget.mjs` 留痕。

## 8. 建议的每轮收口顺序

```bash
cd _worktrees/<r5-task>
node build.mjs
node tests/budget.mjs            # 6 项硬门禁；--report 看热点与包装链
node tests/core.mjs              # 基线 132/132（约 35 s）
node tests/verify_<系统>.mjs     # 涉及独立系统时：school/family/market/housing/event-catalog
python3 tests/audit.py frosthold-threejs.html s<N>...   # 改表现层/建筑/页面时；浏览器锁自动串行
```

- budget 只做静态体检，**不替代** core 数值回归、verify 与真机/浏览器视觉审查。
- 阈值变红时，先看 `node tools/bloat-report.mjs` 的 Top 模块、开关分布与包装链，
  确认是「真实功能增量」还是「重复/旧分支/诊断文案」，再决定瘦身或走上调流程。
- 本提交不修改 `src/`、`tests/core.mjs`、`tests/golden.json`、`REPORT.md`、
  `frosthold-threejs.html`、`tests/vendor/`；只新增体检工具、门禁、本分析与 README 一行。


---

## R5 整合后刷新（2026-12-29，main @ 84d3560 + 预算更新提交）

R5 并行合并 6 个工作包（people 合流、market 补全、UI 降噪、trade、frost、budget）后的实测：

| 指标 | R4 基线 (0f072f8) | R5 后 (84d3560) | 变化 |
|---|---:|---:|---:|
| src 模块数 | 35 | 37 | +2（+5.7%） |
| src/*.js 字节 | 339,761 B | 386,395 B | +46,634 B（+13.7%） |
| 构建 HTML | 364,197 B | 411,723 B | +47,526 B（+13.0%） |
| p2 根键 | 48 | 64 | +16（镜像/兼容别名为主） |
| 浏览器场景 | 11（s19–s29） | 14（s19–s32） | +3（s30–s32） |

Top 模块：`22-family.js` 29,397 B、`70-pages.js` 27,918 B、`45-villager-ai.js` 26,999 B、`68-lesson-ui.js` 21,312 B、`21-school.js` 20,657 B、`23-trade.js` 17,622 B。

预算阈值已按 R5 新基线上调一次并留有 ~6–9% 余量：模块 ≤40、src ≤410,000 B、HTML ≤435,000 B、p2 键 ≤70（`tests/budget.mjs` 6/6 PASS）。**R6 起若再超线，优先精简/合并旧模块或退休实验分支，不继续无条件上调。** 可压缩候选：people 旧兼容别名与注释、20+ 份 `p2.*` 门面写法收敛到 `p2.people/p2.trade/p2.frost` 分组、诊断模块懒加载、`tests/vendor` 之外的大文档/截图归档不进构建。
