# Round 6：减复杂、旧接口退休与预算工具收敛（2026-12-30）

## 问题
R5 后暴露出三类风险：
1. **治理工具自身变重**：`tools/bloat-report.mjs` 自制括号匹配、正则扫描建筑/p2 键/API，并用模块数、p2 键数等间接指标设门禁；HTML 只在缺失时构建，可能检查过期产物；报告里「346 个顶层函数声明唯一」是硬编码数字。
2. **人口语义仍有歧义**：`peopleIsChild` 同时判断年龄与劳动资格，未满 16 岁毕业生在年龄上是儿童、在岗位上是成人；旧 `p2.school*` / `p2.family*` 别名与三个资源开关仍在扩大兼容层。
3. **包装链叠加**：学校、市集、贸易站各自包装 `p2ToolPosts` / `p2.afterCycle`，同一语义被多层保存-还原。

## 改法
- **预算工具回归简单**（`tools/bloat-report.mjs` 817 → 153 行，`tests/budget.mjs` 122 → 76 行）：
  - 只测 `src/*.js` 与 HTML 体积，只留两个总体积上限（410,000 B / 435,000 B）。
  - 构建一致性直接调用 `node build.mjs --check`，过期/缺失 HTML 直接失败（已用篡改 HTML 实测失败、重新构建后通过），不重复实现构建逻辑。
  - 场景检查只保留编号撞号与文件名/`S<N>.` 标签一致性。
  - 删除模块数/p2 键上限、建筑/API/函数/长行等静态扫描与报告章节；不再存在硬编码函数计数。
- **人口谓词分开**（`src/21-school.js`、`src/45-villager-ai.js`）：
  - `peopleIsMinor`（纯年龄）/ `peopleIsAdult`（纯年龄）/ `peopleIsEducated` / `peopleCanWork`（实验开启时，未成年未毕业不可上岗）。
  - 岗位派工与教师 `canAssign` 改走 `peopleCanWork`；学校招生/退学/总览仍看年龄+教育。毕业未成年人仍 `isMinor=true`、`isEducated=true`、`canWork=true`，不再出现「岗位非儿童、年龄是儿童」的同一谓词冲突。
- **旧接口与重复状态退休**：
  - 删除 `p2.schoolEnable/schoolDisable/schoolSync/schoolBackfill/schoolInitAge/schoolAgeYears/schoolIsChild/schoolConstants/schoolExperiment/schoolStats`、`p2.familySetEnabled/familyEnable/familyDisable/familyExperiment`、`p2.peopleIsChild`、顶层 `p2.frostEnable/frostCheck/frostWarningText/frostBannerActions`。
  - 规范入口：`p2.peopleEnable/peopleSetEnabled/peopleDisable/peopleEnabled/peopleSync/peopleCanWork/peopleIsMinor/peopleIsAdult/peopleIsEducated` + `p2.people.*`；早霜全部走 `p2.frost.*`。
  - 存档只写 `resources.peopleExperiment`；旧 `schoolExperiment` / `familyExperiment` 只在 `onLoad` 读取迁移并删除。`?family=1` 保留并新增 `?people=1` 作为开局快捷方式。
  - 家庭旧档儿童年龄修正缩小为「存档没有 `schoolState` 时」才按 `birthAt` 回填（`peopleRestoreHadSchoolState()`）；有真实年龄快照时 `v.age` 不被旧 profile 覆盖。
  - 修复读档时 `peopleEnable()` 提前 `schoolSyncState()` 覆盖旧 `schoolState` 的问题（读档不再丢失教育/年龄回填）。
- **删包装链**（`src/12-p2-tools.js` 等）：
  - `school` / `market` / `tradingPost` 统一加入 `12-p2-tools.js` 的 `P2_NO_TOOL_POST_TYPES` 与 `P2_NO_TOOL_WEAR_TYPES`。
  - 删除 `21-school.js`、`21-storage-market.js`、`23-trade.js` 对 `p2ToolPosts` / `p2.afterCycle` / `p2.tools.posts` 的包装。
- **测试适配**：只改现有 `verify_school_r4.mjs`、`verify_family_r4.mjs`、`verify_people_r5.mjs`、`verify_frost_r5.mjs`，未新增验证脚本；`verify_people_r5` 增补「未成年未毕业 / 未成年毕业」谓词断言（37 → 41 项）。`s28_tailor.py` 修复旧档测试未关闭原始页面导致 5s 自动存档覆盖旧档的隔离漏洞。

## 实际结果
- 代码量：src 386,395 → 381,862 B（-4,533）；HTML 411,723 → 407,190 B（-4,533）；`tools/bloat-report.mjs` 减少 629 行；粗略统计 `p2.<key> =` 根写入键 64 → 48。
- `node tests/core.mjs`：132/132
- `node tests/verify_people_r5.mjs`：41/41；`verify_school_r4` 37/37；`verify_family_r4` 40/40；`verify_housing_r3` 28/28；`verify_market_r4` 27/27；`verify_market_r5` 23/23；`verify_trade_r5` 28/28；`verify_frost_r5` 28/28；`verify_event_catalog` 133/133
- `python3 tests/test_audit_scenarios.py`：10 tests OK
- 浏览器 `s23–s32`：99/99（116.1s）；`first30_browser.py --route all` 五路线结果与 R4/R5 一致
- `node tests/budget.mjs`：5/5（构建一致性 / 两个体积 / 场景编号 / 标签）；篡改 HTML 实测 4/5 失败，重建后 5/5
- `python3 tests/test_browser_lock.py` 未受本次改动影响，未重跑

## 重点审查位置
- `src/21-school.js`：`peopleEnable`、`peopleCanWork`、`schoolRestoreState`、`peopleAfterLoad`。
- `src/22-family.js`：`familyRestore` 中 `hadSchoolSnapshot` 的迁移边界、`?family=1` 入口。
- `src/12-p2-tools.js`：共享排除名单是否覆盖所有服务岗位（`school` / `market` / `tradingPost`），铁匠铺/裁缝磨损行为保持原样。
- `tools/bloat-report.mjs`、`tests/budget.mjs`：确认只保留必要门禁。

## 复现命令
```bash
cd /home/user/frosthold
node build.mjs
node tests/core.mjs
node tests/budget.mjs
for t in verify_people_r5 verify_school_r4 verify_family_r4 verify_housing_r3 \
         verify_market_r4 verify_market_r5 verify_trade_r5 verify_frost_r5 verify_event_catalog; do
  node tests/$t.mjs || exit 1
done
python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29 s30 s31 s32
python3 tests/first30_browser.py --route all
```

## 未解决风险
- 人口实验仍默认关闭（`peopleExperiment`），尚未转正；学校/家庭共用开关（开则都启用）产品语义未变。
- `p2.yieldMult` 仍有 工具 → 学校（启用时）→ 市集 → 早霜 的包装链，尚未收敛；`p2.familySerialize/familyRestore/familyGrowthTick` 仍作为跨文件钩子挂在 `p2`。
- `v.ageStage` 与 `family.profile.ageStage` 仍是派生镜像；`familyState` / `schoolState` 两份镜像存档尚未合并。
- 早霜仍是固定时序/未标定数值的实验，贸易站仍固定报价。
- 旧 `S1–S22` audit 历史漂移未修；本轮按既定门禁跑 `s23–s32` + core + verify。
