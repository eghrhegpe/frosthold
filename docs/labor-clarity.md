# 劳动力展示口径与固定农职农闲协助（E0 / E4 / E5）

## 当前规则（公共劳动配额移除后）

- 施工与搬运不再由 `builderTarget` / `haulTarget` 限制人数：所有具备劳动资格的空闲居民都会接工地施工、送材和地面搬运，每处工地仍限 1 人，多处工地可并行。
- 本职岗位优先：固定岗位和生产任务先执行；做完本职或没有本职任务时自动参与公共劳动，不随意中断正在执行的有效任务。
- 秋收保护：普通模式下秋季已有工地时，空闲且无固定岗位的居民先检查田间收割，避免集中施工把成熟作物留到冻损。
- 居民页与手机快捷面板只展示实际劳动去向、待取批次、未完工工地、仓容不足或取货点受阻等可操作原因；生产岗位仍按建筑目标人数管理。
- 旧存档中的 `builderTarget` / `haulTarget` 字段会被忽略，新存档不再写入；`node tests/core.mjs --labor` 复现开局、轮伐、多工地、秋收、满仓与阻路对照。
- 验证：`node tests/core.mjs` 251/251、`node tests/budget.mjs` 5/5、`node tests/core.mjs --labor` 全场景通过（`unexplained=0`、`lost=0`）。

## 问题
玩家看不出“一个人现在到底归哪个岗位、在干什么”：
1. 固定农职农夫收割后自己去搬运/拾取时，`releaseVillager` 会清掉 `v.job`，于是田区“在岗”、`roleWorkers('farm')`、快捷面板“农夫 0/∞”同时掉人；可他 `farmPost` 还在，经济页“已固定”与快捷面板“搬运工”又算他，同一个人三本账各记各的，居民行只剩「拾取物资 · 固定农职」。
2. 居民页“劳动力实时去向”四张卡不闭合：`clearingSite` 状态的人不属于工作/移动/空闲任一桶，且第三张卡统计的是工地座数而不是人数，四桶之和 ≠ 人口。
3. 固定农职分支里 `if(!lesson)return offerPickup(v,false)` 让普通模式（非五年挑战）的农闲固定农夫直接早退，走不到采石、工地与送木料——与上一行注释和居民页文案“农闲时可以送料、磨粮和搬运”矛盾。
4. `builderTarget` 文案叫“建筑工目标人数”，实际每个工地只挂 1 人（`site.workers.length` 即跳过），它是“同时施工的工地数上限”；且居民页/快捷面板统计漏掉 `clearingSite` 的人。

## 改法
只动展示派生与一处普通模式早退，不改存档字段、不改核心岗位/搬运模拟契约（E2/E3 未做）。

- **展示派生层**（`src/49-economy.js`）：新增只读函数 `primaryPost(v)`（当前生产工位；或固定农职离岗提货时的田区）、`primaryCrew(b|roleKey)`（田区/职业的主岗位名单，含搬运中的固定农职）、`villagerDuty(v)` / `villagerLine(v)`（如「农夫 · 正在搬运（原粮 6） · 固定农职」）、`laborBuckets()`、`builderCount()`。`roleWorkers` / `groupWorkers` / `jobLimit` 等模拟函数保持不变。
- **E0 展示统一**：
  - 居民页：生产岗位/需求统计改用 `primaryPost`；田区行“在岗”改用 `primaryCrew`，有离岗搬运时标「（含搬运 N）」；居民行与居民详情卡统一用 `villagerLine`。
  - 快捷面板（`src/69-mobile-tools.js`）：8 个职业的“在岗”改用 `primaryCrew(key)`。
  - 工地/站点（`src/31-site-inspector.js`、`src/35-hud.js`）：“在岗/派工”改用 `primaryCrew(b)`，站点管理页额外标「含搬运 N 人」。
  - “劳动力实时去向”改为按人四桶：正在工作/施工（含 `clearingSite`）、正在移动、未分配劳动力、安置中/待上岗；标题行直接写「合计 X/全村 Y 人」并保留工地待清障/待材料座数。
- **E4 普通模式农夫农闲协助**（`src/45-villager-ai.js`）：删除 `if(!lesson)return offerPickup(v,false);`，普通模式无货可捡时与五年挑战一样继续走采石/工地/木料配送；`activeBuilders` 改用 `builderCount()`（同口径，行为不变）。
- **E5 施工上限口径**：`builderCount()` 计入 `toBuild/building/clearingSite`；居民页卡片改为「同时施工工地上限 / 施工工地 · 上限」，说明“每处工地 1 人”；快捷面板项改为「施工上限」并注明“每处工地 1 人 · 上限 N”。
- **测试**：`tests/core.mjs` 新增 T13.1–T13.4（农夫搬运仍在岗与居民行文案、四桶求和、清障计入工作与建筑工、普通模式农夫接施工），并暴露 `primaryPost/primaryCrew/laborBuckets/builderCount/villagerLine`；`tests/quick_panels.py` 增补施工上限文案、居民页标题与居民行渲染断言。`tests/golden.json` 未改。

## 实际结果
- `node tests/core.mjs`：177/177 通过（原 173 + 新 4；69 fresh sims；约 62 秒）。
- `node tests/budget.mjs`：5/5 通过；`src/*.js` 447,221 → 448,906 B（+1,685），HTML 480,319 → 482,004 B。
- `python3 tests/quick_panels.py`：PASS mobile management。
- `python3 tests/audit.py frosthold-threejs.html s24 s27 s29 s30 s33`：s33 全过；s24/s27/s29/s30 的 14 项失败与 `origin/main`（f6172dd）基线逐项一致（同机干净基线 5/19，失败项同为 S24.1–S24.4、S24.6b、S27.1–S27.4、S29 崩溃、S30.1），非本次回归。`golden.json`、构建产物均未提交。

## 重点审查位置
- `src/49-economy.js`：`primaryPost` 的固定农职兜底仅在 `carryingLot(v)`（`toPickup/return` 且 `v.lot`）+ `resources.autoFarm` + `farmPost` 时生效；农夫去磨坊/工地时不兜底，仍按当前差事算。
- `src/70-pages.js`：四桶口径与 `laborBuckets()` 是否还有别处写死旧状态列表；田区行“含搬运 N”是否只统计未在 `onProduction` 的主岗位成员。
- `src/45-villager-ai.js`：删掉早退后，普通模式固定农职会在无货可捡时接采石/工地/送木料；五年挑战路径未变。
- `tests/core.mjs` 的 T13.1 依赖 `workOptions.haul=false` 触发农夫自提，若搬运规则改动需同步该用例。

## 未做（需单独立项与确认的核心契约）
- E2：把“搬运”从岗位中拆成挂在主岗位下的任务（不再 `releaseVillager` 清 `v.job`）——会推翻 `groupWorkers`/`roleWorkers`/`jobLimit` 与现有 core 断言。
- E3：去掉 `roleCaps` / `manual` 双态 / `rebuildPlots` 合并拆分继承 / `farmPost` 层级，只留每田区一个岗位上限——会改存档字段与 `core.mjs` 既有契约。
- `haulTarget`、`workOptions.move` 等开关是否退场。