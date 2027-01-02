# 田园聚落（Three.js 单文件 3D 即时经营原型）

一款以乡村建设为核心的 3D 经营游戏。沿河开田、修路建屋，把农田、粮仓和作坊连成一个随四季变化的村庄。

美术定位为**架空传统乡村**：建筑设计参考真实传统建筑的功能、材料和工艺，但不限定国家、民族或历史年代；先保证手机缩略视角下认得出来、看着协调。详见 [docs/art-direction.md](docs/art-direction.md)。

> **研究与知识入口**：先读 [docs/research-current.md](docs/research-current.md)（当前有效结论与边界），再用 [docs/research-index.json](docs/research-index.json) 按需查实验元数据/证据；历史原始数据无需默认加载。整理说明见 [docs/research-assets-2027-01-02.md](docs/research-assets-2027-01-02.md)。
岛上陆地直接开放。生产物资先落地，居民拾取送到堆场后才计入可用库存。可在「建筑与生产」切换自动搬运；作物显示、露天堆场点阵等仅影响显示的开关在「聚落总览」的「显示设置」（移动端在总览快捷图标盘）。

## 怎么玩

```powershell
node build.mjs        # 由 src/ 拼出 frosthold-threejs.html（构建产物不入库，已在 .gitignore 中忽略）
```

双击生成的 `frosthold-threejs.html`，用 Chrome / Edge 打开即可（首次需联网，从 jsDelivr CDN 加载 `three@0.180.0`）。

手机 App 的内置网页预览可能拿不到 WebGL2，这时页面只显示界面，并会列出检测到的原因；请改用系统 Chrome / Edge 打开同一地址。系统浏览器会使用手机 GPU 正常渲染。

### 在手机上规划聚落

单指拖空地平移地图，双指捏合缩放。默认镜头正对聚落（不斜向）；右上角的两个图标分别按 45° 步进旋转视角（自动对齐网格方向）和恢复默认视角。编辑预览时加上第二根手指会取消本次拖动，保留原来的选址。

| 目标 | 操作 |
|---|---|
| 连建民居 | 点「建造」→「民居」→「选址」。轻点地图出现预览，拖预览微调，点 ↻ 转向 90°。绿格表示可以建造，箭头表示正面。确认后可继续选址。 |
| 铺路 | 点「规划」→「铺设道路」，依次点起点和终点，或从已选的圆环拖到终点。路径绕开建筑。已安排的清障格可直接规划道路，沿用原任务和进度。蓝格沿用旧路，金格先派人清理树石，所有新路和桥梁均由居民施工后通车。陆地每格 2 木材，跨水架桥每格 6 木材。整段确认时会重新核对可用木材，给工地预留的木材不会被扣走。 |
| 采石、伐木、清理树石 | 在「建造 → 基建」选择工具，点单格或点两个对角，确认后由居民逐格处理。绿格伐木，金格采石，红格跳过。每棵成树产 2 木材，幼树无产出，每块露头产 5 石料，运回后入库。若需保持空地，在护林小屋关闭补种。 |
| 划田 | 在「建造」中选「耕地」。点两个对角或拖动首个圆环，拖角改变两边，拖边调整一边，拖内部整体移动。红格会跳过。预览中的农职上限计入全村已规划的耕地。 |
| 调整生产 | 轻点生产建筑 →「管理生产」，可调整优先级或暂停。点「定位」回到地图。拆除时先核对标红的占地，再点「确认拆除」或「保留」。 |

已安排伐木或采石的地块可以直接规划建筑、耕地和道路。预览会标出沿用的清障格数，已有工人的任务保留进度。工地面板分别显示施工队剩余障碍数、独立清障格数和其中已派工的格数。占地内的树石清完后才会运料和施工。撤销工地会保留先前单独安排的清障任务。

「撤回」只回退未确认的规划。「取消」或「退出」返回观察。自由经营中可连续使用同一工具，五年挑战确认后自动返回观察。桌面仍用左键旋转、右键平移、滚轮缩放，在道路、耕地和清障工具中左键拖动选区，松开提交，Esc 放弃。

### 五年挑战 · 前 30 分钟

第五年全年维持至少 14 人，全年不断粮、冬季不断柴即可通关。冬末达到 20 人、累计送回 6 件新工具、水磨在连续 90 秒内送回超过 16 粮均为可选成就。旧存档读入时按第五年结算快照重新判定。运行 `node tests/core.mjs --first30 --variant=agrarian` 可复测历史夹具上的无矿冶路线，不能作为当前零库存扩张基线。若想知道在哪一组投资后人口没有增长，运行 `node build.mjs && node experiments/staged-growth.mjs --seed=11`：[阶段验收、实测与旧策略用途](docs/staged-growth-checkpoints.md)。

构建后双击 [play-first-30.html](play-first-30.html) 进入独立存档，或在游戏中切换模式。开局暂停，先看「本季」的采集小屋和第一栋民居。每年夏末自行决定接几人，「粮路」可追踪田边到成品的每一袋粮。「年账」记录实际入库和五冬结算。关键差额、水磨首批入库时间和本季收成默认可见；六桶库存、实收与工时拆解、手磨/水磨每送回 60 粮的人秒明细收在可展开的「磨粮用工」等折叠区里，展开后原文仍在。1 倍速共 30 分钟，可三倍速运行到下一次决定。

[设计与实测](docs/first-30-minutes.md) · [离线对照五条路线](docs/first-30-minutes.html) · [按季预算试算](docs/first-30-budget.html) · [教程/挑战/策略解耦说明](docs/tutorial-challenge-policy-decoupling.md)

### 产业发展建议与开放建造

建造菜单开局即展示全部建筑，不再按阶段隐藏或锁定。建筑是否可建只由真实约束决定：资源是否足够、地形/邻水/空间占用等物理选址条件是否满足、建筑是否被禁用；自由经营、五年挑战、自动经营脚本和浏览器按钮共用同一套 GameAPI 合法动作规则。

右上角的「💡 发展建议」卡片根据当前资源缺口和生存警示给出下一步建议（如木材不够时显示缺口并禁用按钮），它只是经营建议，不是强制顺序。产业关系由现有建筑配方自动推导，工具产业可反向识别铁匠铺/矿场/原料/工人/在途物料等瓶颈；粮食、供暖、服装产业复用同一套方法。详见 [docs/industry-dependency.md](docs/industry-dependency.md)（旧 [docs/build-sequence.md](docs/build-sequence.md) 仅保留退役说明）。

起始建筑按「墙体轮廓 + 地面道具」建模（伐木场露天木垛、民居半木墙亮窗、粮仓架空板肋、议事厅双层金旗……不再靠屋顶颜色认楼），详见 [docs/building-visuals.md](docs/building-visuals.md)。

### 居民与劳动力口径

- 岗位与居民行按「主岗位 + 当前差事」派生：固定农职农夫农闲去搬运/拾取时仍算田区在岗（田区行标「含搬运 N」），居民行显示如「农夫 · 正在搬运（原粮 6） · 固定农职」。
- 「劳动力实时去向」四张卡按人划分（正在工作/施工、正在移动、未分配劳动力、安置中），合计恒等于人口；工地清障计入「正在工作/施工」，工地待清障/待材料座数写在标题行。
- 空闲居民自动认领施工、送材和地面搬运。每处工地 1 人施工，多个工地可以并行。居民页可查看待取批次、仓容和工地状态。用 `node tests/core.mjs --labor --verbose` 复现开局和派工对照。
- 普通模式（非五年挑战）开启固定农职后，农闲农夫也会接采石、工地清障/施工与送木料，不再停在空闲。

详见 [docs/labor-clarity.md](docs/labor-clarity.md)。

## 测试命令

先构建再跑测试；当前测试状态与已知基线问题以 [docs/research-current.md](docs/research-current.md) 为准，不在 README 复制历史耗时/通过数。

| 命令 | 用途 |
|---|---|
| `node build.mjs` / `node build.mjs --check` | 由 `src/` 拼出 `frosthold-threejs.html`（不入库）/ 只校验产物是否与源码一致 |
| `node tools/test-plan.mjs quick` | 按变更选择并运行日常游戏快速回归（`tools/test-plan.mjs` + `tools/test-matrix.json`） |
| `node tests/test-plan.mjs quick` | 测试选择器/缓存/证据工具自身的自检（`TEST PLAN CONTRACTS`），不是游戏快速回归 |
| `npm run test:changed -- --base=origin/main --reuse` | 开发分支按改动域选测并复用有效凭证 |
| `npm run test:core` / `npm run test:full` / `npm run test:release` | 核心回归 / 全量 / 发布门禁（默认后台并行；串行加 `--serial-core`） |
| `python3 tests/audit.py frosthold-threejs.html [sN ...]` | 统一浏览器审计入口；不传场景跑全部（较慢，仅发布/全量），使用跨 worktree 锁，详见 [docs/frontend-test-unification.md](docs/frontend-test-unification.md) |
| `node tests/core.mjs --update-golden` | 仅当有意改数值/平衡时重写 `tests/golden.json`，不要“红了就 update” |
| `node tools/research-index-check.mjs` | 校验研究索引路径、SHA-256、提交与替代关系（手动运行） |

浏览器测试共用 `.git/frosthold-browser.lock` 串行排队；短探针不要插队。`tests/golden.json` 只有有意改数值时才更新。

## 目录结构

- `src/` — 按文件名顺序拼接进同一模块作用域的游戏源码（无 import/export）；`build.mjs` 负责合并为单文件 HTML
- `tests/` — `core.mjs`、`audit.py`、`harness.py`、`scenarios/`、`golden.json` 等回归与浏览器测试
- `experiments/` — 合法经营/性能研究脚本、夹具与可复现证据；长周期研究不默认进入 quick
- `tools/test-plan.mjs`、`tools/test-matrix.json` — 游戏测试选择器与矩阵
- `docs/research-current.md` — 当前有效研究结论、适用边界与未解决问题（L0，日常优先读取）
- `docs/research-index.json` — 实验索引（L1，提交/输入输出哈希/状态/替代关系）
- `docs/research-assets-2027-01-02.md` — 研究资产整理、体积与重复审计说明
- `tools/research-index-check.mjs` — 索引校验脚本
- `REPORT.md` — 修复/优化报告（只由整合者维护）
- 历史规划与验收：[docs/banished-remake-plan.md](docs/banished-remake-plan.md)、[docs/round4-report.md](docs/round4-report.md)、[docs/round5-report.md](docs/round5-report.md)、[docs/round6-report.md](docs/round6-report.md)

## 并行 / 多子代理开发约定

- 每个分支使用独立 `git worktree`，互不切换目录；并行任务保持写入范围不相交，跨文件改动由单分支独占。
- 分支只提交源码、测试或文档，**不要提交 `frosthold-threejs.html`**；合并后由整合者统一 `node build.mjs`。
- 日常改模拟优先 `npm run test:changed -- --base=origin/main --reuse`；完整 core 用 `npm run test:core` / `test:full`，发布前显式跑 `npm run test:release`。测试门禁分层和当前已知基线失败见 [docs/research-current.md](docs/research-current.md)。
- 浏览器测试（audit / profile / shots）共用跨 worktree FIFO 互斥锁；不要并发跑全量浏览器审计。
- `tests/golden.json` 只有有意改数值时才用 `--update-golden` 更新；`REPORT.md` 只由整合者维护，子代理不要改它。

## 路线图与历史报告

早期放逐之城复刻路线图、阶段验收与实验记录保留在 [docs/banished-remake-plan.md](docs/banished-remake-plan.md)、[docs/round4-report.md](docs/round4-report.md)、[docs/round5-report.md](docs/round5-report.md)、[docs/round6-report.md](docs/round6-report.md) 及 `docs/` 下的日期报告。当前项目状态、有效结论与待解决问题以 [docs/research-current.md](docs/research-current.md) 和 `src/`、测试为准。

## 云主机开发（Linux / bash）

- 项目目录：`/home/user/frosthold`；构建与快速验证：`node build.mjs && node tools/test-plan.mjs quick`（测试工具自检用 `node tests/test-plan.mjs quick`）。
- 云主机 `git push`：仓库级 credential helper 从 `~/.config/gh/hosts.yml` 读现有 GitHub OAuth token，无需把密钥写入仓库。
- 浏览器互斥锁在共享 `.git/frosthold-browser.lock`；多个 worktree 的浏览器测试自动排队，不要并发跑全量 audit。

## 子代理与收尾约定

- 派 CLI 子代理默认用 DeepSeek V4.1 Flash + `--effort low`，不使用 Pro/高价模型，除非用户明确指定。
- 每个任务独立 `git worktree` + `exp/<任务名>` 分支；子代理只 `git add` 自己的文件并提交，不碰 `REPORT.md`、`tests/golden.json`、`frosthold-threejs.html`；完成后运行 `node build.mjs` 与定向测试（或 `npm run test:changed -- --base=origin/main --reuse`）。
- 整合者在合并后统一构建、选测并收口；集成基线记录在 `.test-integration/main-baseline.json`，测试缓存位于 `.git/frosthold-test-cache/`。日常 `changed/quick` 默认复用有效凭证，完整/发布门禁才强制全量实跑：

```powershell
node build.mjs
npm run test:changed -- --base=last-verified --record-base
npm run test:full
npm run test:release
```

- 收口后更新 `REPORT.md`，再清理对应 worktree 与分支。
