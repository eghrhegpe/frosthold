# R4 Phase 3.1 实验原型：年龄阶段与学校（默认关闭）

- 分支：`exp/r4-school`（基于 `main` 的 `c6fd003`，Round 2/3 已整合）
- worktree：`/home/user/frosthold/_worktrees/r4-school`
- 范围：**可运行的实验原型**，由开关控制、默认关闭；不改动默认数值、随机流、golden 与既有断言。
- 结论先行：**默认路径零行为变化**（`core` 132/132、`golden.json` 未动）；开启后年龄推进、入学/毕业、`educated` 产量加成、存档回读形成闭环，独立 node 验证 36/36。是否转正取决于 3.2 家庭/生育与数值标定，本卡不默认开启。

---

## 1. 目标与口径

规划书 Phase 3.1：村民增加 `age` 与 `educated`；新建筑 `school`（3×3、1 岗位、30 木 10 石）；16 岁以下儿童入学，毕业后 `educated=true`；受教育工人产量 +20%。

**年龄单位（写死口径）**：`v.age` 是“已存活的模拟秒数”，与 `gameTime` 同单位；**1 游戏年 = 4 季 × 90 s = 360 s**（`SCHOOL_YEAR_SECONDS`）。`schoolAgeYears(v)=v.age/360`。

- 学龄：`age < 16*360` 且未毕业（`schoolIsChild`）。
- 毕业：在校学习累计 `SCHOOL_STUDY_SECONDS=24 s`。默认工作周期 6 s（幸福<30 时 `p2.workInterval` 为 9 s），即约 4 个周期；周期实际按 `p2.workInterval(v)` 累计。
- 超龄未毕业：满 16 岁仍未毕业则退学，`enrolled=false`，`educated` 保持 `false`，转为普通成年劳力。
- 提前毕业：未到 16 岁完成学业即 `educated=true`，可作为工人上岗并享受加成（“已毕业”优先于“学龄”判定）。

> 自然老化很慢（16 游戏年 ≈ 5760 模拟秒），验证中通过直接赋 `age`/快进覆盖边界；这也是数值未标定、不默认开启的原因之一。

## 2. 契约

### 2.1 开关（双写）

| 位置 | 字段 | 默认 | 持久化 |
|---|---|---|---|
| 运行时 | `p2.schoolExperiment`（布尔） | `false` | 否（每次启动按存档恢复） |
| 存档 | `resources.schoolExperiment`（布尔） | 键不存在视为 `false` | 是，随 `resources` 整对象 `save()` |

API：`p2.schoolEnable({fromLoad})` / `p2.schoolDisable()` / `p2.schoolSync()` / `p2.schoolBackfill()` / `p2.schoolInitAge(v,idx,adult)` / `p2.schoolAgeYears(v)` / `p2.schoolIsChild(v)` / `p2.schoolConstants`。

- 关闭时：不推进年龄、不入学/毕业、不包装产量倍率、不注册建造页/总览/建造条 UI；`placeBuilding('school')` 被拦截且不扣资源。
- `buildingDefs.school`、`p2.jobs.school`、体块在模块加载时**静态注册**（无 UI 入口、放置被拦），仅为“开启后可建”和“读档重建 school 建筑”做准备。

### 2.2 村民字段（仅开启后写入）

| 字段 | 含义 | 初值（开启/回填） |
|---|---|---|
| `v.age` | 存活秒数 | 开局 5 人确定性年龄表 `[30,25,14,9,6]` 岁；新增长居民一律成年（`22+(i%9)` 岁） |
| `v.educated` | 是否毕业 | `false` |
| `v.enrolled` | 是否在校 | `false` |
| `v.study` | 累计学习秒数 | `0` |

不新增 `rnd()` 调用：初始年龄是常量表，新居民年龄由下标确定。

### 2.3 建筑与工种

- `buildingDefs.school`：`label=学校`，`cost={wood:30,stone:10}`，`w=d=3`，`jobs=1`，无直接产出。
- 教师岗位 `p2.jobs.school`：
  - `canAssign`：开关开启且**非学龄儿童**（成人即可；初期没有毕业生，故不强制教师已毕业，见开放问题）。
  - `work(v,b)`：每周期优先推进当前在校学生；无学生时招收最年长的可入学儿童（`enrolled=true`）；累计满 24 s 置 `educated=true`、清 `enrolled/study`。教师周期结束手动 `v.wait=0`（教师不随货物返程释放，否则会每 tick 重复结算）。
- 儿童派工拦截（仅开启且 `schoolIsChild` 时）：
  - `nearestJob()` 对学龄儿童直接返回 `null`（不进任何生产岗）；
  - `assignIdle()` 在 `readyWorker` 之后对学龄儿童返回 `false`（不接建设/搬运/生产）。
- 学校被拆除/暂停（无完工且 `active!==false` 的学校）时，在校儿童退回空闲、学习进度清零；超龄退学同理。

### 2.4 产量公式（叠乘顺序）

`p2.yieldMult` 仅在 enable 时包装，disable 时原样还原：

```
实际产出 = 基础产量 × η工具 × (educated ? 1.2 : 1)
η工具 = 0.65 + 0.35 × min(1, tools / 需工具岗位数)   // 12-p2-tools.js
```

实现上先取 12 号文件的工具倍率，再对 `v.educated` 乘 1.2（乘法可交换，顺序固定为“先工具后教育”）。适用所有走 `p2.yieldMult` 的产出（农场/伐木/劈柴/采集/狩猎/矿场等）；铁匠铺、裁缝铺为固定配方、本就不走该倍率，不受影响。

教师授课周期不产生货物，包装 `p2.afterCycle` 跳过工具损耗；并把 `school` 从 `p2ToolPosts` 的需工具岗位分母中扣除（同时同步 `p2.tools.posts`）。这两处包装在关闭时还原。**整合建议**：转正时直接把 `'school'` 加进 `12-p2-tools.js` 的排除名单，并删除 21 号文件里的 `p2ToolPosts`/`afterCycle` 包装。

### 2.5 存档

`save()` 不逐人序列化 `villager`（只存 `homeHouses/readyTimes/farmPosts`），因此开启后每 tick 把四人字段按下标镜像到：

```
resources.schoolState = { ages:[], educated:[], enrolled:[], study:[] }
```

`resources` 整对象入档。`load()` 后 `p2.onLoad` 在建筑重建、人口补齐之后执行：若 `resources.schoolExperiment===true`，自动 `schoolEnable({fromLoad:true})` 并按下标回填；无 `schoolState` 时回退确定性年龄表。默认档（无开关键）不启用、不写 `schoolState`。

> 开关关闭后已写入的 `age/educated/schoolState` 作为惰性数据保留（不再参与任何逻辑），便于重新开启；要彻底清除需新开档。

## 3. 实测数值（node vm 构建产物）

命令：

```bash
node build.mjs
node tests/core.mjs                       # CORE SUMMARY: 132/132 passed
node tests/verify_school_r4.mjs           # R4 school verification: 36 passed, 0 failed
node tests/verify_housing_r3.mjs           # R3 housing verification: 28 passed, 0 failed
```

验证脚本 `tests/verify_school_r4.mjs` 覆盖 6 组：

1. **默认关闭（9 项）**：开关 false；无 age/educated/enrolled、无 `schoolExperiment/schoolState`；建造页/生产类型/总览无 school；定义与成本正确但 `canAssign=false`；合法 3×3 选址可找到，`placeBuilding('school',…,free=false)` 被拦且木材/石料/建筑数不变；手工置 `educated` 后 `p2.yieldMult` 仍为工具倍率（无 +20%）；推进 120 s 不产生字段、人口不变、手工 age 不增长。
2. **年龄（5 项）**：初始 `[30,25,14,9,6]` 岁、3 儿童 2 成人；`fast(360)` 后每人 age +360（容差 0.05）；新 `spawnVillager` 为成年年龄；满 16 岁未毕业退学（`enrolled=false/educated=false`，`dropout=1`）。
3. **学校闭环（6 项）**：3×3 选址与 `jobLimit=maxJobs=1`；成人可教、儿童不可教；屏蔽其他建筑后 `nearestJob` 选中学校；强制教师到岗 `fast(30)` 后 `enrolled/graduated` 计数增长、至少 1 人 `educated=true` 且 `enrolled/study` 清零。
4. **产量（6 项）**：工具满 η=1 → 毕业 1.2 / 未毕业 1.0；`tools=0` 且有岗位 η=0.65 → 0.78 / 0.65；真实劈柴周期（4×倍率）掉落量毕业 **4.8**、对照未毕业 **4.0**（经 `toFixed(2)`）；学校不计入工具岗位分母。
5. **存档（6 项）**：存档含 `schoolExperiment` 与 `schoolState`（ages/educated 等）；读档自动启用、学校建筑重建、人口一致、age 与 educated 数回填、读档后年龄继续推进；默认档无 school 字段且读回仍关闭。
6. **关闭/重开（4 项）**：disable 后开关/资源键/UI 还原、产量回到 η=1、禁止放置；重复 enable 不重复注册 UI 行。

## 4. 与现有系统的影响评估

- **住房（R3 床位）**：无交互。年龄不改变 `popCap`、床位、`homeHouseKey`；儿童同样占人口与床位账（床位按人头，不区分年龄）。
- **工具（2.1）**：仅开启时通过包装让学校不耗工具、不占工具岗位分母；关闭后 `p2ToolPosts`/`p2.afterCycle`/`p2.tools.posts` 完全还原，core 132/132 与 T9/T10 数值不变。整合时建议改 12 号文件排除名单后删除包装。
- **健康/幸福（2.3）**：无直接耦合。教师工作间隔复用 `p2.workInterval`（幸福<30 时 9 s），即低幸福会拖慢毕业速度；学校不影响 health/happiness 漂移与增长门。
- **食物/消耗**：当前日常耗粮按 `villagers.length` 统一计算，**儿童与成人同消耗**；学校无额外食物/教师工资成本。这是待标定的平衡问题（见开放问题）。
- **人口增长**：本卡不做生育/家庭（3.2）。增长仍由住房+食物+健康门控制，新迁入者按成人初始化；因此开启后学龄儿童主要来自开局 3 人，毕业管道在无生育系统前不可持续。
- **存档兼容**：默认关闭时 `resources` 不新增键，默认存档与 golden 轨迹不变；开启后的存档新增 `resources.schoolExperiment/schoolState`，旧档读取走缺省分支。`buildings` 白名单本就保存 `type/x/z/progress/active/staffLimit` 等，school 可正常重建；`b.schoolStudent` 是运行时引用、不入库，读档后由教师重新招生。
- **UI**：经既有 `p2.pages` 钩子接入（建造页“新建建筑”、生产管理/人员页白名单、总览一行、桌面建造条按钮），未改 `70-pages.js`；总览行显示“在校/学龄/已毕业”。居民列表暂未加年龄标签（可作为后续小改），不影响功能与断言。

## 5. 改动文件

| 文件 | 性质 | 说明 |
|---|---|---|
| `src/21-school.js` | 新增 | 开关、年龄、学校建筑/体块/工种、毕业、产量包装、存档镜像与读档迁移、UI 注册。 |
| `src/10-defs-buildings.js` | 小改 | `placeBuilding` 在扣费前拦截关闭状态的 `school`（仅对该 type 生效）。 |
| `src/45-villager-ai.js` | 小改 | `nearestJob` 与 `assignIdle` 各加一行学龄儿童门控；关闭时 `schoolIsChild` 恒 false。 |
| `tests/verify_school_r4.mjs` | 新增 | 36 项独立 node 断言（vm 载入构建产物），不依赖浏览器。 |
| `_analysis/r4-school.md` | 新增 | 本文。 |

未改：`src/20-villagers.js`（spawn 包装放在 21 号文件，随开关安装/卸载）、`src/50-world-step.js`（年龄走 `p2.onStep`）、`src/70-pages.js`（`p2.pages` 钩子已覆盖）、`tests/core.mjs`、`tests/golden.json`、`REPORT.md`、构建产物。

## 6. 未决问题 / 不默认开启的理由

1. **缺少生育与家庭（3.2）**：没有儿童来源，开局 3 名儿童毕业后，学校长期无学生；“适龄儿童进入学校”的持续循环要等家庭/生育切片。当前更像一次性的年龄/教育数值演示。
2. **数值未标定**：16 岁阈值、24 s 学习时长、30 木 10 石成本、1 教师岗、+20% 均为原型占位；未做经济平衡（教师产能机会成本、学校占地、是否需要食物/工资）。
3. **儿童食物消耗**：当前与成人相同，是否应降低或由家庭供养未定；可能影响冬季口粮与增长节奏。
4. **教师资质**：现阶段任何成人可任教（避免“先有毕业生才能教、鸡生蛋”）。是否要求教师 `educated`、或毕业生优先任教，待 3.2/数值讨论。
5. **多校/多学生**：每校 1 岗、同一时刻只培养 1 名学生（`b.schoolStudent`）；是否允许班级/多名学生、毕业速度是否随教师数量变化未定。
6. **视觉与可观测性**：学校体块是占位模型；居民页暂无年龄/在校/毕业标签；未跑浏览器 audit 与真机截图（本卡以 node 验证为主）。
7. **存档字段显式化**：年龄目前镜像在 `resources.schoolState`（因 `save()` 不存 villager 数组）。若后续要逐人持久化，建议在 `60-persistence-loop.js` 增加 `ages/educated` 等显式数组（该文件不在本卡写入范围）。
8. **转正整合项**：把 `'school'` 加入 `12-p2-tools.js` 的工具岗位/损耗排除名单并移除 21 号的两处包装；在 `docs/phase1-contracts.md` §2.3/§3 把 school 与年龄字段从“待做”更新为“实验已落地（开关默认关）”；若要进入默认脚本/audit，需新增 core 编号（如 T11.x）与 `s24+` 场景并按 golden 规则评估。

## 7. 复现

```bash
cd /home/user/frosthold/_worktrees/r4-school
node build.mjs
node tests/core.mjs
node tests/verify_school_r4.mjs
node tests/verify_housing_r3.mjs
```

浏览器手动实验：控制台执行 `p2.schoolEnable()`（或在存档中置 `resources.schoolExperiment=true` 后读档），建造页出现“学校”；总览页显示在校/学龄/毕业计数。`p2.schoolDisable()` 可还原。
