# R5 统一「人」实验：学校/年龄 + 家庭/生育收成一套可组合系统

- 分支：`exp/r5-people-unify`（基于 `origin/main` 的 `0f072f8`，已整合 R2/R3/R4）
- worktree：`/home/user/frosthold/_worktrees/r5-people-unify`
- 范围：**合并而非叠加**。把 R4 的学校/年龄（`src/21-school.js`）与家庭/生育（`src/22-family.js`）两套独立开关、两套儿童口径、两套初始年龄，收敛为一个可组合的 Phase 3「人」实验；旧 API/旧存档全部保留为兼容别名与迁移路径。
- 结论先行：**默认关闭行为零变化**，`core` 132/132、`golden.json` 未动、默认存档不新增字段；开启后「成年配对 → 生育 age=0 → 孩子入学 → 毕业 educated → 产量 ×1.2」与家庭住房/宿舍闭环在 node 验证中跑通。新增 `verify_people_r5.mjs` 39/39；旧 `verify_school_r4` 37/37、`verify_family_r4` 40/40、`verify_housing_r3` 28/28 全绿。

---

## 1. 为什么合并

R4 两个切片各自独立，整合前存在三处直接冲突：

1. **两份开关状态**：`resources.schoolExperiment` / `p2.schoolExperiment` 与 `resources.familyExperiment` / `p2.familyExperiment` 各自读写，`src/10`、`src/45`、`src/50`、`src/60` 等 20 处分散判断，容易出现「只开一个」时另一个切片的门控/存档不一致。
2. **两套儿童口径**：学校用 `v.age<16*360 && !educated`（`schoolIsChild`），家庭用 `v.ageStage==='child'`；`src/45-villager-ai.js` 的 `nearestJob` 与 `assignIdle` 各保留一道门，且 `ageStage` 是可被多处直接写死的派生字符串。
3. **两套初始人口**：学校原型开局 5 人年龄 `[30,25,14,9,6]`（3 儿童），家庭原型要求初始 5 人全部成年（3 男 2 女）才能配对、生育与「一户 3 人/第二户 7 人」床位守恒。同一开局不可能同时满足。

R5 的取向：**年龄只保留 `v.age` 一个真源，开关只保留一个，儿童岗位门控只保留一个谓词；儿童改由家庭生育产生，初始/迁入统一成年。**

---

## 2. 统一契约

### 2.1 唯一开关

| 层级 | 规范字段/API | 默认 | 说明 |
|---|---|---|---|
| 运行时 | `p2.people.enabled`（getter）/ `p2.peopleEnable()` / `p2.peopleSetEnabled(on)` / `p2.peopleDisable()` | `false` | 模块级 `_peopleRuntimeOn`；`peopleEnabled()` 同时认运行时位与旧资源键（迁移窗口） |
| 持久化 | `resources.peopleExperiment` | 键不存在视为关 | 随 `resources` 整对象存档；开启时写 `true`，关闭时删除 |
| 顶层函数 | `p2.peopleEnabled/Enable/SetEnabled/Disable/Sync/IsChild` | — | 与 `p2.people.*` 等价的函数式入口 |

`peopleEnable({fromLoad})` 一次完成：写 `peopleExperiment/schoolExperiment/familyExperiment` 三个资源键、安装学校 hooks 与 UI、调用家庭 `familyRuntimeEnable()`（profile 初始化 + 宿舍建造按钮）、非读档路径补成年年龄并 `schoolSyncState()`。`peopleDisable()` 卸载学校 hooks/UI 并删除三个开关键；`schoolState/familyState` 作为惰性数据保留（见 §5）。

**兼容别名（内部只转调统一入口，不再有第二份状态）**：

- `p2.schoolExperiment`（get/set；setter 走 `peopleSetEnabled`）、`p2.schoolEnable/Disable/Sync/Backfill/InitAge/AgeYears/IsChild/Constants`。
- `p2.familyExperiment`（get/set）、`p2.familySetEnabled(true|false)`（顶层；R4 只有 `p2.family.setEnabled`，本次补齐任务点名的顶层名）、`p2.familyEnable/Disable`、`p2.family.setEnabled`。
- 资源键 `resources.schoolExperiment` / `resources.familyExperiment`：开启时镜像写 `true`，关闭时删除；读档时作为迁移来源。
- `?family=1` URL：设置旧键后改调 `peopleEnable()`，等价于统一开启。

> 语义变化（有意为之）：**单一开关意味着学校与家庭同开同关**。`schoolEnable()` 现在也会初始化家庭 profile/宿舍按钮（没有民居时家庭计时器自然空转）；`familySetEnabled(true)` 也会安装学校 hooks。这是「内部只保留一份启用状态」的直接结果，与 R4「单开只影响本切片」的直觉不同；旧 `verify_family_r4` 零改动通过，`verify_school_r4` 仅因初始年龄口径变化做了最小适配（§6）。

### 2.2 年龄真源与派生字段

- **唯一真源 `v.age`**：已存活模拟秒，1 游戏年 = 360s，16 岁 = 5760s（`PEOPLE_AGE_YEARS=16`、`PEOPLE_YEAR_SECONDS=360`、`PEOPLE_AGE_SECONDS`）。
- `v.ageStage` 与家庭 profile 的 `ageStage` 降级为**派生镜像/旧档读取字段**：`peopleAgeStage(v)` 在 `age` 有限时返回 `'child'|'adult'`，`peopleSyncStage(v)` 写回 `v.ageStage`；`age` 非有限时返回 `undefined`，默认关闭路径不凭空产生该字段。
- 共享谓词（`src/21-school.js`，家庭侧用 `typeof` 防御引用）：
  - `peopleIsMinor(v)`：纯年龄 `<16`（与是否毕业无关）。
  - `peopleIsAdult(v)`：`age>=16`；**年龄缺失按成年兜底**，避免旧档/未初始化村民被误判为儿童。
  - `peopleIsChild(v)`：`peopleEnabled() && !v.educated && peopleIsMinor(v)`——学龄/岗位口径，保留 R4「提前毕业可上岗」。
  - `peopleAgeYears(v)`。
- 初始/迁入统一：`peopleInitialAgeYears(i)=22+(i%9)`（22..26 岁），`peopleInitAge(v,i,{child})` 在 `age` 缺失时：`{child:true}` 置 0，否则按上表成年初始化，并同步 `ageStage`。
- 家庭生育：`familyBirth` 与 `spawnVillager` 包装在 `familyEnsureProfiles` **之前**显式置 `child.age=0`（避免被成年回填覆盖），并同步 `ageStage='child'`；孩子随 `schoolAgeStep` 推进 `age` 并跨龄同步 stage。
- 家庭配对 `familyUnpairedAdults` 改用 `peopleIsAdult`；`familyCreatePair` 用 `peopleInitAge/peopleSyncStage` 替代直接写死 `'adult'`；`familyEnsureProfiles` 改为「`age` 优先，缺失时旧 profile child 按 0 岁、其余成年初始化，已有 `age` 一律派生覆盖旧 `ageStage`」。

### 2.3 岗位门控收敛

`src/45-villager-ai.js` 原来的两道门：

```js
if (p2.schoolIsChild(v)) return null;                 // nearestJob
if (p2.schoolIsChild(v)) return false;                // assignIdle
if (p2.familyExperiment && v.ageStage==='child') return false; // 重复的家庭门
```

收敛为两处统一调用 `p2.peopleIsChild(v)`；`p2.schoolIsChild` 保留为同名别名。`nearestJob` 与 `assignIdle` 因此对「学龄未毕业」只有一个判定，且关闭时 `peopleEnabled()` 为 false，谓词恒 false，默认路径与 R4 一致。

顺带收敛了 R4 家庭里的**第三道隐性儿童门**：出生时 `readyAt=gameTime+120`（`FAMILY_CHILD_READY_SECONDS`，年龄系统落地前的占位延迟）会让已毕业儿童在 120s 内仍被 `readyWorker` 挡住。R5 改为 `readyAt=gameTime`（能否上岗由 `peopleIsChild` 统一决定）；常量保留在 `p2.family.constants.childReadySeconds` 仅作兼容导出。

### 2.4 存档与迁移

- 开启时 `save()` 写：`resources.peopleExperiment=true`（兼容键 `schoolExperiment/familyExperiment` 同写）、`resources.schoolState`（`ages/educated/enrolled/study`，按下标）、`resources.familyState`（`version/nextFamilyId/profiles/families`）。
- 默认关闭（含从未开启的新档）：不写任何 `*Experiment` 键，`schoolSyncState()` 在关闭时直接 return，`familySerialize()` 在 `familyEnabled()` 为 false 时 return，因此默认存档无新增字段，golden 不变。
- 读档迁移（`src/21` 的 `p2.onLoad` 先于 `src/22` 执行；`src/20` 的 R3 住房迁移更早）：
  1. 检测 `peopleExperiment` 或任一旧键；仅旧键时补写 `peopleExperiment=true` 作为迁移标记，`peopleEnable({fromLoad:true})` 安装 hooks，再 `schoolRestoreState()`。
  2. 无 `schoolState` 的旧家庭档：先按成年回填，随后 `src/22` 的 `familyRestore()` 对 `profile.ageStage==='child'` 且 `age` 缺失、或被 21 号成年回填覆盖（`age>=16*360`）的儿童，用 `familyChildBirthAge(index, st)` 按 `gameTime-family.birthAt` 补真实年龄（取不到出生时间回退 0），再派生 `ageStage` 与 profile。
  3. 已有 `schoolState` 的合并档：年龄以存档 `ages` 为准，不触发出生时间修正。
- 关闭后 `schoolState/familyState` 不删除（惰性数据），再次开启或读旧档可恢复；`familySerialize(true)` 强制在 restore 末尾回写一次，保证二次存档 JSON 不漂移。

---

## 3. 实测

环境：云主机 `/home/user/frosthold/_worktrees/r5-people-unify`，Node 22。构建 `node build.mjs`：35 个模块，产物 `frosthold-threejs.html` 约 **375,346 字节**（不入库）。

| 命令 | 结果 |
|---|---|
| `node tests/core.mjs` | **132/132 passed**，53 个新开局 sim（约 31.6s），默认关闭 |
| `node tests/verify_school_r4.mjs` | **37 passed, 0 failed**（R4 原为 36；拆分/显式赋龄后 +1，断言强度未降） |
| `node tests/verify_family_r4.mjs` | **40 passed, 0 failed**（零改动） |
| `node tests/verify_housing_r3.mjs` | **28 passed, 0 failed**（零改动） |
| `node tests/verify_people_r5.mjs` | **39 passed, 0 failed**（新增，5 组） |

`verify_people_r5.mjs` 覆盖：

1. **默认关闭**：`people.enabled` 与旧开关均 false；无 `age/ageStage/educated`；默认存档无 `people/school/family` 键与对应 state；`peopleIsChild` 恒 false。
2. **别名同状态**：`schoolEnable()` 与 `familySetEnabled(true)` 都使 `people.enabled=true` 且三个资源键同步；家庭初始 5 人均成年、男女确定。
3. **组合闭环**：民居完工 → 约 20s 形成 1 户并生育；孩子 `age≈0`、`ageStage='child'`、`childOf` 正确、`readyAt<=gameTime`（无 120s 延迟）；住房 `occupants=3`；年龄随快进增长；学校选址/完工/1 岗位；孩子入学并在约 30s 内毕业（`educated=true`、`enrolled` 清除）；毕业者 `yieldMult` 为 ×1.2、未毕业对照 ×1（工具满 η=1）；宿舍形成 1 户成人家庭（2 人、不生育）、幸福目标 -12（85→73）、工作间隔 +1s（6→7）。
4. **存档**：旧 school-only 档与旧 family-only 档分别迁移为 `people` 开启、人口/床位/毕业数/家庭关系一致；旧家庭儿童补出 0~16 岁年龄；新档含 `peopleExperiment` 与两套 state；读回人口/家庭/儿童一致；二次存档 family JSON 不漂移。
5. **统一关闭/幂等**：`peopleSetEnabled(true/false)`、`schoolDisable()`、`familySetEnabled(false)` 行为一致，关闭后产量加成还原；重复开启幂等。

> 未跑全量浏览器 audit（本卡按任务要求以 node 验证为主）；未做真机抽帧。

---

## 4. 改动文件

允许范围内（`git add` 仅这些）：

- `src/21-school.js`：统一开关/年龄真源/迁移；`p2.people.*` 与顶层函数；旧键 getter/setter 与别名；删除 `SCHOOL_INITIAL_AGES_YEARS` 常量表（保留 `p2.schoolConstants.INITIAL_AGES_YEARS` getter 生成 22..26）；`schoolSyncState` 关闭即 return；读档迁移块。
- `src/22-family.js`：`familyEnabled` 委托 `peopleEnabled`；成年/年龄派生；出生 `age=0`；旧儿童 `familyChildBirthAge` 迁移；`familyRuntimeEnable`；顶层 `familySetEnabled/familyEnable/familyDisable`；`readyAt` 去 120s 延迟；`?family=1` 走统一入口。
- `src/10-defs-buildings.js`：学校放置拦截改 `p2.peopleEnabled()`，提示语更新（旧别名仍可用）。
- `src/45-villager-ai.js`：`nearestJob`/`assignIdle` 两处统一为 `p2.peopleIsChild`，删除 family `ageStage` 门。
- `src/50-world-step.js`：家庭增长分支改 `p2.peopleEnabled()`。
- `src/60-persistence-loop.js`：`save()` 在 `familySerialize` 后调用 `p2.peopleSync()`（关闭时内部 no-op）。
- `tests/verify_school_r4.mjs`：最小适配（见 §6）。
- `tests/verify_people_r5.mjs`：新增 39 项。
- `_analysis/r5-people.md`：本文件。

`src/70-pages.js`、`tests/verify_family_r4.mjs`、`tests/verify_housing_r3.mjs` 经核对无需改动（页面开关本就走 `p2.family`/建造注册，未新增 UI 入口）。`tests/core.mjs`、`tests/golden.json`、`REPORT.md`、构建产物均未改动/不入库。

---

## 5. 明确删除 vs 保留

**删除/收敛的重复逻辑**

- 删除开局儿童年龄表 `SCHOOL_INITIAL_AGES_YEARS=[30,25,14,9,6]` 作为初始化真源；初始与迁入统一 22..26。旧导出 `p2.schoolConstants.INITIAL_AGES_YEARS` 保留为生成同值的 getter（避免外部引用报错），但语义已是成年表。
- 删除 `src/45` 里 `familyExperiment && v.ageStage==='child'` 的第二道岗位门。
- 删除家庭配对/ensureProfiles 中直接写死 `ageStage='adult'`、以及用 `ageStage` 字符串反推年龄的分支。
- 删除出生 `readyAt+120s` 的占位安置延迟（第三道隐性儿童门）；`FAMILY_CHILD_READY_SECONDS` 仅留作兼容常量。
- 删除 21 号模块加载时 `p2.schoolExperiment=false` 与 `onLoad` else 分支里的直写（统一由 getter/setter 与 `_peopleRuntimeOn` 管理）。

**刻意保留（兼容/惰性）**

- 旧资源键 `schoolExperiment/familyExperiment` 与旧 `p2.schoolExperiment/p2.familyExperiment` getter/setter、`p2.schoolEnable/Disable`、`p2.family.setEnabled/setEnabled`、`p2.family.*` 全量 API。
- `resources.schoolState` / `resources.familyState` 数据块：关闭时不写新值，但不主动清空；旧档迁移与「关后再开」依赖它们。
- 家庭 profile 中的 `ageStage` 字段：仅用于旧 R4 档读取与派生镜像；新档仍会写（familySerialize 既有结构，避免破坏存档 schema）。
- `p2.family.constants.childReadySeconds` 数值。

---

## 6. 旧学校测试的最小适配（未降断言）

R5 有意把「开局 3 儿童」改为「开局全成年、儿童由生育/显式赋龄产生」，因此 `verify_school_r4.mjs` 做了如下等价调整：

- R4.2b：期望年龄由 `[30,25,14,9,6]` 改为 `22..26`。
- R4.2c：由「3 儿童/2 成人」改为「0 儿童/5 成人」；新增 **R4.2c2** 把下标 2/3/4 显式赋龄 14/9/6，重新断言「3 儿童/2 成人」，原儿童计数强度保留。
- R4.2f（超龄退学）、R4.3c（成人可教/儿童不可教）、R4.5（教师周期招生毕业）：原先依赖开局儿童，改为在对应用例显式把 `villagers[2]` 置为 9 岁（R4.2f 再置 16 岁触发退学）。

`verify_family_r4.mjs` 与 `verify_housing_r3.mjs` 零改动即通过。

---

## 7. 遗留风险与整合注意

1. **开关合并的语义差**：单开旧别名现在会同时激活学校与家庭（家庭无民居/食物/健康条件时不产生生育，仅注册 profile 与宿舍按钮）。若后续有脚本/文档依赖「只开学校、不初始化家庭」，需要改为显式子系统开关；当前没有这样的测试。设置页/HUD 开关、`?family=1` 之外的用户入口仍未做（沿用 R4 遗留，本卡不新增 UI）。
2. **提前毕业的身份口径**：`peopleIsChild` 对 `educated` 未成年人返回 false（可上岗、享 ×1.2），但家庭配对 `peopleIsAdult` 仍按纯年龄（<16 不可配对），`ageStage` 也仍是 `child`。即「毕业可工作但不能成家」。是否要把「毕业」视为成年（配对/家庭计数/离户）需要产品确认；本卡保留 R4 既有区分。
3. **旧家庭儿童超龄迁移边缘**：R4 家庭没有成长机制，若旧档孩子出生已超过 16 游戏年（`gameTime-birthAt>=5760s`），迁移会得到成年 `age` 且 `ageStage=adult`，但该 index 仍留在 `family.children`（`FAMILY_MAX_CHILDREN=1` 的计数与家庭结构）。R4 本身无此生命周期，需后续「成年离户/家庭重组」切片处理；正常短档（孩子仍未成年）不受影响。
4. **拆房与家庭对象迁移**：拆除民居/宿舍时家庭关系、`homeHouseKey`、床位与 `dorm` 占用的联动在 R4 即未完整覆盖；本卡未扩大范围。
5. **关闭≠清空数据**：`peopleDisable()` 删除三个开关资源键，但 `schoolState/familyState` 保留为惰性块；「关闭实验并彻底删除实验存档」需要额外的清档动作（当前没有）。
6. **未做浏览器真机审查/全量 audit**：按任务约定以 node + 既有 verify 为准；整合到主线后建议跑一次 `tests/audit.py` 与抽帧，确认学校/宿舍建造行、总览行在真实浏览器无重复注册或样式回归。
7. **数值未重新标定**：生育间隔、学校学习秒数、产量倍率、宿舍惩罚等沿用 R4；`age` 自然成长很慢（16 游戏年），实机主要靠生育与快进验证，平衡仍待 Phase 3 整体数值标定。
