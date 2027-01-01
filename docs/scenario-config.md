# 统一世界基线配置（Scenario 第二阶段完成态）

> 2026-12-31 更新：自由经营与五年挑战不再各有一套场景配置/存档槽/开局布局/模拟规则。`src/00-scenario.js` 只剩一份 `SCENARIO` 基线；五年挑战变成可附加/解除于世界存档的任务对象。基础世界创建、空间占用与存档生命周期见 `docs/world-foundation.md`。

## 当前唯一基线（`src/00-scenario.js`）

```js
const SCENARIO = {
  id: 'free',
  label: '自由经营',
  saveSlot: 'frosthold-three-save',
  starting: {},
  environment: { events: { raids: true } },
  policies: {
    forestry: { defaultPlant: true },
    immigration: { mode: 'growth' },          // 住房/口粮/健康达标后 20s 自然接纳 1 人
    forage: { perTreeSeasonYield: 1.5 },      // 公共林食账本：采集/狩猎共享每树每季 1.5 粮
    labor: { fixedPosts: true, autoFarmHarvest: true },
    production: { fuel: { housingHeat: true } },
    storage: { millOutputHeadroom: 12 },
  },
  features: { family: true, yearbook: true, wildlife: false },
  guidance: { mode: 'free-play', catalog: 'default' },
};
```

- 存档槽统一为 `frosthold-three-save`；旧挑战槽 `frosthold-first30-v1` 只读兼容，不再写入新存档。
- 运行期任务开关是 `first30`（由 `attachChallengeTask` / `detachChallengeTask` 维护）；URL 的 `?first30` 只用于首次附加或旧槽迁移，附加后立即清理参数。
- `features.wildlife` 仍可由 `?wildlife=1` 在启动时开启，默认关闭。

## 已删除的挑战专属规则

- `starting.layout:'challenge'` / 挑战农田坐标 / 挑战护林小屋坐标 / 无起始道路：已删除，所有入口使用同一默认聚落布局。
- 配额移民：`welcomePlan`、`setImmigrationQuota`、`runScheduledAdmission`、`scheduledAdmission` 与 `scenarioRun.quota/quotaYear` 全部删除；只保留 `growth` 自然增长。
- 工具订单：`setToolOrder`、`lesson.order`、劈柴场订单木材预留、按订单件的燃料/工时预算全部删除；工具统一自然补到岗位容量（`productionTargets.tools.orderDemand` 恒为 0 作为基线报告字段）。
- 林食限制：单屋每季上限 9、首春禁采、派工预留票据、护树/保护 6 棵树全部删除；`resources.forestForage` 是唯一公共账本，`forageTicket/forageConsume/regularForageTake` 都读写它。
- 仓储/劳动/生态模式差异：`depotRawGrainBuffer` 统一为 0；`teachingRelief`、空闲重试、施工优先级、`lessonProtected` 生效分支删除；挑战从属的 `yearbook/family` 不再关闭；`buildSequence` 阶段锁已整体删除。

## 五年挑战任务对象（`src/48-first-30.js`）

- 创建：`attachChallengeTask(saved?, {pause})` 只建观察账本，设 `first30=true`；旧存档字段 `quota/quotaYear/order/protect/helpUntil/forestUsed/huts/forestForageKey` 在读入时丢弃。
- 解除：`detachChallengeTask()` 清任务引用与暂停/结算标志，世界继续运行；两者都不碰地图、世界 id、建筑、道路或模拟状态。
- 截止年：`year === (lesson.startYear || 1) + 5`，动态附加时从附加年份起算。
- 目标：第五年全年 `minPop >= 14 && dry === 0 && cold === 0`；成就：`pop >= 20`、`tools >= 6`、`bestWater > 16`。
- 教学：`src/51-lesson-plans.js` 以里程碑 id（`forest/home1/field15/home2/fuel/timber/field20/water/home3/iron/home4/smith/field25/home5/retire`）驱动；`lessonSpot` / `lessonFieldCells` 在当前世界动态找合法位置，`lessonOrder` 只调用正常 `placeBuilding`。
- 面板：`src/68-lesson-ui.js` 三个页签（本季/粮路/年账），“解除挑战任务（保留世界）”在同世界解除并保存；不再切存档槽或改写 `?first30` 地址。

## 存档与旧档兼容（`src/60-persistence-loop.js`）

- 新存档字段：`world:{id,seed,width,height}`、`rngState`、`challenge`（仅任务存在时）、`tutorial:{enabled,skipped,known}`；不再写 `lesson` / `scenarioRun` / `buildStage`。
- 启动顺序：统一槽有存档 → 优先加载；统一槽为空且 `?first30` 或 `?legacy=first30` → 只读加载 `frosthold-first30-v1`（`WORLD_BOOT.fromLegacy=true`），保存写回统一槽，旧槽不被修改。
- 旧档有 `lesson` 无 `challenge` → 读成任务；旧档无 `world` → 按真实状态加载并在下次保存补写身份，不迁移建筑/道路坐标。
- 统一槽已有世界时打开 `?first30` → 只给当前世界附加任务并立即保存，不切回旧世界。
- 旧专属状态 `scenarioRun` 读档忽略；`lesson` 中旧配额/订单/保护/救济字段清理。

## 等价性与长期测试

- `tests/equivalence.mjs` 只保留规范化世界投影与差异比较，已删除 `COMMON_POLICY`、`applyCommonConfig`、`makeCanonicalFixture`、`loadCanonicalFixture`；`projectSimulation` 不投影任务进度，始终读公共 `resources.forestForage`。
- `tests/core.mjs` 中旧挑战政策测试改为单基线/两入口等价/任务附加解除测试；T59 直接 `boot(seed)` 与 `boot(seed,true)` 真入口比较；T63.6 验证旧槽只读迁移；T6.4 使用重写后的 `tests/challenge_golden.json`。
- `tests/longrun.mjs` 从两个真入口分别 `boot(seed)` 与 `boot(seed,true)` 成对跑 1/5/10 年，不覆盖政策/不用夹具；按真实资源积累放置待建队列，比较逐 tick 不变量、每 10 秒投影与每年末存读重绑。
- `experiments/first-30.mjs` 在同一世界上附加任务跑五年计划；`--lesson30` 验证附加/解除/旧档/动态选址契约。

## 验证与当前基线

```bash
cd /home/user/frosthold/_worktrees/play-main
node build.mjs
node tests/core.mjs
node tests/core.mjs --longrun --years=1,5,10
node tests/core.mjs --lesson30
python3 tests/world_manager.py
python3 tests/audit.py frosthold-threejs.html s39 s41
python3 tests/first30_browser.py
python3 tests/world_lifecycle.py
python3 tests/starter_layout.py
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
python3 tests/check_align.py frosthold-threejs.html
node tests/budget.mjs
for f in tests/verify_*.mjs; do node "$f" || break; done
node tests/persistence-robustness.mjs
node tests/save-reliability.mjs
node tests/economy-conservation.mjs
node tests/material-conservation.mjs
```

当前实测（P3 桥梁，2026-12-31）：核心回归 **484/484 passed**（177,913 ms，booted 404 fresh sims），含 T65 桥梁报价/存读档/旧档边界/寻路与 P2 可变尺寸；`--longrun --years=1,5,10` 全部 PASS 且 `diffs:0 / loadDiffs:0`（4.8s / 48.7s / 120.2s）；`--lesson30` PASS；`persistence-robustness` 14/14、`save-reliability` 15/15、`economy-conservation` 12/12、`material-conservation` 27/27、`game-api` 17/17、`persistence-building-id` 18/18、`t64-worker` 1/1；`world_manager.py`（含界面选择 28×18 新建与 22×22 切换/删除）、`hud_menu_routes.py`、`s39_bridges.py` 4/4（原拟 S38，因主线占用改号 S39）、`first30_browser.py`、`world_lifecycle.py`、`starter_layout.py`、`inspect_browser.py`、`quick_panels.py`、`ui_visual_quality.py`、`forester_browser.py` PASS；`check_align` 31 ok / 0 bad；`budget` 3/3 硬门禁；10 个 `verify_*.mjs` 全过；`tests/audit.py` 最终合并后隔离全量 **273/273 passed; 0 failed**（371.2s；并行重负载下曾出现 2 例偶发失败，单跑复现均 PASS）。挑战 golden 保持：seed 3 pop20/tools23/food80.02（won+challenge）、seed 11 pop19/tools23/food87.25（won，未达 20 人成就）、seed 19 pop20/tools23/food75.57（won+challenge）。

当前实测（P4 道路施工实体化、清障复用与取消施工，2027-01-01，变基到 `origin/main` `72e0904`）：核心回归 **499/499 passed**（268,854 ms，并发审计时测得；booted 415 fresh sims），含 T66.1/T66.2 与新增 T67.1/T67.2（取消施工退款/释放居民/存读档后取消）；`--longrun --years=1,5,10` 全 PASS 且 `diffs:0 / loadDiffs:0`（7.0s / 64.3s / 153.2s）；`--lesson30` PASS；`snapshot.mjs` 10/10（含 SN10 道路施工快照恢复与主线 SN9 清障回档）、`game-api` 19/19（新增 GA18/GA19 buildArea）、`persistence-robustness` 14/14、`save-reliability` 15/15、`economy-conservation` 12/12、`material-conservation` 27/27；`check_align` 31 ok / 0 bad；`budget` 3/3（23 个场景编号 19–42，无撞号）；10 个 `verify_*.mjs` 全过；`s39_bridges.py` 4/4、`s41_road_construction.py` 5/5、`s42_build_area_placement.py` 14/14 PASS（`tests/shots/s41-road-site.png` / `s41-road-work.png` / `s41-road-done.png` / `s41-road-cancel.png` 已人工查看）；全量隔离审计 **305/306 passed; 1 failed**（601.6s，唯一失败为高并发下已知偶发 `S25.1`，无并发单跑 `s25` 10/10 PASS），见 `docs/world-foundation.md` P4 实测。

当前实测（P5 统一拆除规划，2027-01-01，变基到 `origin/main` `e839a0b`，含零资源开局契约修复与 buildArea 场景）：核心回归 **526/526 passed**（233,970 ms，booted 424 fresh sims），新增 T68.1/T68.2/T68.3 全 PASS；`--lesson30` PASS；`snapshot` 10/10、`game-api` **23/23**、`persistence-robustness` 14/14、`save-reliability` 15/15、`economy-conservation` **37/37**、`material-conservation` 27/27、`persistence-building-id` 18/18、`site-work` OK、`labor-ledger` OK；`check_align` 31 ok / 0 bad；`budget` 3/3（26 个场景，编号 19–45，无撞号）；统一拆除浏览器场景改号 `s45_unified_demolish.py`（避开主线 S43/S44）并 **4/4 PASS**（`tests/shots/s45-demolish-panel.png`、`s45-demolish.png` 已人工查看）；全量隔离审计 **320/328 passed**（635.2s，8 项失败 S2.8/S10.2/S12.2/S12.3/S21.4/S23.1/S25.1/S29.1b 属主线既有问题；S25.1 无并发单跑 10/10，S43 10/10、S44 7/7、S45 4/4 通过）；主线既有 `--longrun` T62 1/5/10 的 `loadDiffs` 与 `verify_family_r4` 失败依旧（涉及工地配送/岗位投影与旧断言，本提交未改相关链路），详见 `docs/world-foundation.md` P5 实测。

## 未解决风险 / 后续

- 地图尺寸改为宽高可独立为 18~36 整数（默认 22×22 保持旧档/旧种子一致）；旧档既有空间重叠仍不强制清理，只做只读诊断。`?new=1` 缺档新建支持 `w/h/size`，非法尺寸闭锁且不创建世界，`consumeFreshBootQuery()` 清理新世界参数并保留 `seed`。
- `scenarioRun={}`、`teachingReliefActive()`、`lessonProtected()` 占位已删除；旧档 `lesson` 字段仍由 `attachChallengeTask`/`cleanChallenge` 正常升级，若外部脚本引用这些只读占位名需同步移除。
- 桥梁（P3）：道路工具跨水按水面 6 木材、陆地 2 木材自动架桥；桥格 `bridge=true` 可通行并写入存档 `bridges`；旧档没有 `bridges` 的穿水道路仍报 `road-on-water`，不静默升级。
- 道路施工（P4）：正式铺路先扣木材生成 `roadSite/roadJobs`，空闲居民到场施工（陆地 1.5s、桥 3s）后才成为真实道路/桥；跨树石规划会复用/排列清障任务并保留已有工人进度，在建格禁建、禁森林再生，待建桥水面不可通行；施工中存档可选写 `roadJobs`，默认无任务时不改存档字节；Phase C 快照已支持恢复道路任务引用；快捷面板道路项与完整土地页均列出在建进度并可取消（陆地退 2、桥退 6，释放居民并移除工地；共用清障任务继续完成）。
- 统一拆除（P5）：规划页/建造页/工具栏新增 `demolish` 矩形工具，一次框选可移除建筑、取消在建道路（全额退 2/6）、拆已建成道路/桥（回收 50%：陆地 1、桥 3）、为范围内树石排队清障；议事厅/仍住人的民居/有库存仓库跳过，无变化时不修改状态；暂无单步撤销，GameAPI 仍只有单座 `demolish`，没有铺路/批量拆除动作，`pave(path,true)` 仅供测试准备/脚本使用。
- 挑战 golden 与 `won/challenge` 判词已按统一基线重新生成；若后续重新设计任务目标或教学节奏，需再评估数值并用 `--update-challenge-golden` 重标定（需确认后再改）。
- 后续若上游继续改住宅柴垛/面粉缓冲/审计 UI，需要重跑 `--longrun` 与 `tests/audit.py`，避免核心、长期与浏览器基线再次漂移。
