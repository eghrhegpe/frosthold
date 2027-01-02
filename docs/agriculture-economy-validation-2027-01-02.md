# 农业经济与基础设施验证（A1–A5，2027-01-02）

> 基线：`origin/main` `768e38e` + A1 修复 `234fa53`（分支 `fix/agri-irrigation-contract-2027-01-02`）。
> 所有实验从同一份合法 32 人 F4 基线存档出发，仅通过公开 `GameAPI` 执行合法动作；不注入资源、人口或免费建筑，不修改生产数值。水车/水渠/轮作参数仍为研究候选，本轮不进入 Stage F。

## 结论摘要

1. **A1 已修复**：灌溉任务执行不再逐 tick 按当前工具覆盖重算工时，而是消费任务分配时冻结的有效秒快照；两个负控（中途改变工具覆盖、中途关闭水源）通过。`tests/agriculture-irrigation.mjs` 36 passed。
2. **A3 水利多臂（2 年，32 畦，单种子/单布局）**：无水利 484 可食产出；水车以 5 木 5 石、+561.9 总人秒换 +244 粮，边际效率 **0.4342 粮/总人秒**为七臂最高；蓄水井 0.3379、水井 0.3524。加渠虽进一步提高灌溉畦数和产量（水车+10 渠达 760 粮、62 畦次），但施工劳动与灌溉劳动上升，边际效率降到 0.2055–0.3029。**本轮数据不支持默认修渠优先于单水车/单蓄水井**，需更多布局复验。
3. **A4 轮作（3 年，固定水车，单种子/单布局）**：连续大麦 1096 可食产出/9332.45 总人秒；豆-麦-豆 1097（369 大麦 + 728 豆类口粮）/8497.35（总人秒 −835.1，农田人秒 +8.8）；休耕-麦-麦 737/7928.5（可食 −359、总人秒 −1404）。**豆类轮作在本实验里与连作产量基本持平且总劳动更低；休耕显著少产，未证明经济优势**。
4. **A4 暴露一个规则疑点（未改规则，待拍板）**：田区共享“养地”仅在一年内**首个**非豆类收获时提供 +1 并立即消耗，导致 32 畦田区全年只有 1 个畦拿到 +1（见下文证据）。
5. **A5 体验**：确认水渠会阻挡通行并迫使绕路（路径代价 +0.4）；连续提交 11 个施工任务全部接单，54 秒内全部完工；相邻水渠在真机近景中仍呈“1×1 方形水池逐格拼接 + 重复石墩”，用户的视觉担忧成立；田区拆分后养地不复制，且检查器正确显示 30 畦养地（+1）与 1 畦普通。
6. **A5 顺带发现（未修复，不在农业范围）**：年回顾弹层的“继续经营”按钮当前没有绑定关闭事件（源码只给首个 `[data-yb-close]` 绑定 `ybFbHide`），真机上点击无反应，只能用右上角 × 关闭。

## A1：灌溉任务工时锁定

- 问题：`src/45-villager-ai.js` 执行器此前每 tick 调用 `irrigationActionDuration(v, v.irrigationBaseSeconds)`；`v.irrigationEffectiveSeconds` 虽然写入但未消费，导致工具覆盖或排班变化会改变已开始灌溉任务的剩余工时。
- 修复：
  - `src/16-irrigation.js` 新增 `irrigationLockedInterval(v)`：优先返回分配时冻结的 `irrigationEffectiveSeconds`；旧状态缺失时一次性按 base 计算并冻结。
  - `src/45-villager-ai.js` 田地 irrigate 分支改消费 `irrigationLockedInterval(v)`，并在锁定契约生效时不重复乘建筑周期倍率；`restoreProductionCycle` 对存档记录的有效秒做有限正数校验/回退。
- 负控（`tests/agriculture-irrigation.mjs` 新增）：
  - **A1a**：满工具锁 12 秒，进行到 50% 时把工具覆盖降为 0（新服务会算 20 秒），锁定任务仍按 12 秒完成；热快照恢复后仍为 12 秒；反向低工具锁约 20 秒，中途恢复满工具也不加速。
  - **A1b**：水车+水井双源，进行到 50% 停用水车后立即取消并归零，不由水井接管；下一次新任务才按水井 12 秒开始。
- 回归：`tests/agriculture-irrigation.mjs` 36 passed、`agriculture-cistern` 8/8、`farm-task-binding` 3/3、`r10-farm-impl` 25/25、`f4-terrain-integration` 10/10、`node build.mjs` 成功。

## A2：合法 32 人 F4 基线存档

生成链路（全部通过 `GameAPI`）：

1. `experiments/f4-medium-growth.mjs --seed=2027 --size=44 --unlock=0,1 --out=/tmp/f4-medium.json --save-dir=/tmp/f4medium`：9 个阶段 5→32 人，每阶段合法保存并重载校验，约 5 分 19 秒；最终 32 人存档为 `29-to-32-pop32-seed2027-size44-save.json`。
2. `experiments/f4-medium-prepare.mjs --in=<32p-save.json> --out=experiments/fixtures/f4-medium/seed2027-32-baseline.json`：排队清理 24 棵树、4 块表岩，合法建 1 座石料场，推进到 year17 春起点 t=5760。

基线夹具：`experiments/fixtures/f4-medium/seed2027-32-baseline.json`（294,042 bytes，SHA-256 `d05d7601…`）。

| 项目 | 值 |
| --- | --- |
| 时间 | t=5760，year 17 春 |
| 人口/床位/健康 | 32 / 32 / 85 |
| 食物（原粮子集）/木/石/工具 | 236.85（78.93）/33/9/12（覆盖 0.462，岗位 26） |
| 领土 | 5 块已拥有（605/1936 格，含合法解锁 (0,1)） |
| 地形 | 44×44 F4（108 水格；水车位于 (-2,8)，邻河） |
| 建筑 | hall 1、gather 7、plot 32、woodcutter 2、house 9、mine 1、blacksmith 1、stonePit 1 |
| 田区 | 32 畦连成单一 field group（id 3），春季未播种，适合做实验起点 |

## A3：水利多臂实验（2 年，t=5760→6480）

脚本：`experiments/agriculture-economy.mjs`；合并结果：`experiments/fixtures/f4-medium/agriculture-economy-arms-2027-01-02.json`。每臂从同一基线启动，固定动作与 360 秒/年推进，水井/蓄水井建在 (-1,8)，水车建在 (-2,8)；渠道为 BFS 连到未覆盖田的最短路径，well/well+渠 11 格、cistern/渠 11 格、水车/渠 10 格。

口径：**可食产出** = 实际收割事件中的原粮 + 豆类直接口粮；库存食物另列，**不能把 `food` 与 `grain` 重复相加**。`food` 已含原粮子集。`Δ粮/Δ总人秒` 使用相对无水利基线的全部劳动差（含施工与其他工作），不是农田净效率。

| 臂 | 成本 木/石/渠 | 灌溉完成畦次 | 收获次数 | 可食产出 | 产/收 | 总人秒 | 夏季总人秒 | 夏灌溉人秒 | 施工人秒 | 农具磨损 | Δ产出 | Δ总人秒 | Δ粮/Δ总人秒 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 0/0/0 | 0 | 61 | 484 | 7.934 | 5559.9 | 923.3 | 0 | 0 | 134.332 | — | — | — |
| well | 2/4/0 | 26 | 63 | 608 | 9.651 | 5911.75 | 1365.5 | 334.65 | 28.6 | 170.928 | +124 | +351.85 | 0.3524 |
| cistern | 2/8/0 | 52 | 64 | 720 | 11.25 | 6258.35 | 1691.3 | 705.2 | 57.2 | 190.428 | +236 | +698.45 | 0.3379 |
| waterwheel | 5/5/0 | 56 | 63 | 728 | 11.556 | 6121.8 | 1487.9 | 499.1 | 28.6 | 177.894 | +244 | +561.9 | **0.4342** |
| well+channel | 13/4/11 | 46 | 64 | 696 | 10.875 | 6578.3 | 1722 | 626.65 | 343.2 | 184.472 | +212 | +1018.4 | 0.2082 |
| cistern+channel | 13/8/11 | 58 | 62 | 728 | 11.742 | 6747.1 | 1887.9 | 797.25 | 371.8 | 197.831 | +244 | +1187.2 | 0.2055 |
| waterwheel+channel | 15/5/10 | 62 | 64 | 760 | 11.875 | 6471.15 | 1596.65 | 548.65 | 314.6 | 183.262 | +276 | +911.25 | 0.3029 |

观察：

- 水车相对蓄水井：同产量档附近（728 vs 720）少 3 石、少 136.55 总人秒，效率最高；但水车位置受限河岸，本基线河岸 (-2,8) 已覆盖 28/32 畦。
- 水渠把水车覆盖提高到 31/32 畦，2 年灌溉从 56→62 畦次、可食产出 728→760（+32），但多 10 木和 +349.35 总人秒；井+渠/蓄水井+渠的施工人秒 343–372 秒，边际效率明显低于直供。
- 收获入库口径：`deliveredFieldRaw`（实际交付到堆场/粮仓的原粮）远小于收割产量（如 baseline 52.42 vs 484、waterwheel 62.923 vs 728、waterwheel+channel 66.42 vs 760），原因是食物仓容/运输/口粮积压与消耗；期末 `endFood` 七臂约 237–243，不可用期末库存代替收割产量，也不能把 `food` 和 `grain` 相加。
- 本实验是单种子、单布局、固定动作的 2 年条件性证据；不能当作全局平衡或最优布局结论。

## A4：豆麦轮作与休耕实验（3 年，t=5760→6840）

三臂均在基线同一位置建水车 (-2,8)（5 木 5 石），春季边界通过公开 `GameAPI` 的 `setFieldCrop` / `setFallow` 指定全年作物，跨 3 个完整年度。

| 臂 | 轮作（year17/18/19） | 收割产量 | 收获次数 | 可食产出 | 总人秒 | 夏季灌溉人秒 | 农田人秒 | 农田磨损 | 期末地力 | Δ产出 vs 连作 | Δ总人秒 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| rot_barley_barley_barley | 大麦/大麦/大麦 | 原粮 1096 | 95 | 1096 | 9332.45 | 744.4 | 3353.85 | 263.786 | normal | — | — |
| rot_beans_barley_beans | 豆/大麦/豆 | 大麦 369 + 豆类口粮 728 | 95 | 1097 | 8497.35 | 755.35 | 3362.65 | 262.2 | fertile（year19 豆类收获授予） | +1 | −835.1 |
| rot_fallow_barley_barley | 休耕/大麦/大麦 | 原粮 737 | 64 | 737 | 7928.5 | 468.95 | 2153.55 | 193.028 | normal | −359 | −1403.95 |

按年明细（`harvestByYear`）：

- 连续大麦：year17 360（31 收，28 灌）、year18 368（32 收，28 灌）、year19 368（32 收，28 灌），fertile 收获 0。
- 豆-麦-豆：year17 豆类口粮 360（31 收，28 灌，fertile 0）、year18 大麦 369（32 收，28 灌，**fertile 1**）、year19 豆类口粮 368（32 收，28 灌，fertile 0）。
- 休耕-麦-麦：year17 休耕无收；year18 大麦 369（32 收，28 灌，**fertile 1**）；year19 大麦 368（32 收，28 灌，fertile 0）。

解读：

- 豆麦豆与连续大麦的总可食产出几乎相同（1097 vs 1096），但总人秒少 835.1（农田人秒反而略高 8.8，差异主要来自非农田工作）；豆类交付田间口粮 247.86，连作田间口粮 0。**本轮只证明规则可运行且不吃亏，不足以证明豆类优于继续连作，需要多布局/多年份复验。**
- 休耕显著少 359 粮，虽少 1404 总人秒，但每多 1 人秒换来的可食产出为负，当前规则下休耕只适合作为极缺劳力/恢复地力的策略，而非默认轮作最优。

### A4 新发现的规则疑点（未改生产规则，待确认）

**田区级“养地”+1 在一年内只作用于首个非豆类收获畦，随后立即被消耗。**

- 证据：`rot_beans_barley_beans` 的 year18 大麦：28 畦灌溉 + 4 畦未灌，若所有 32 畦都享 +1 应至少再加 32；实际 `rawGrain=369`，而 28×12 + 4×8 = 368，仅多 1；`harvestByYear` 记录 `fertile=1`。`rot_fallow_barley_barley` year18 同样 369、`fertile=1`。
- 原因线索：`src/16-fields.js` 的 `recordFieldHarvest` 在非豆类收获取 `fieldSoilBonusActive` 后调用 `setFieldSoilNormal`，把整片田区状态清为普通；而田区 32 畦共享一个 `soilState`。
- 需用户拍板：设计表述“下一年非豆类作物 +1”是指 A）整片田区下一年所有非豆类收获都 +1（整年有效），还是 B）田区养地只供下一年**第一次**非豆类收获 +1（当前实现）。本轮不改规则，仅记录证据。

## A5：体验与路径/施工/拆分审查

脚本：`experiments/agriculture-a5-review.mjs`；结果：`experiments/fixtures/f4-medium/agriculture-a5-review-2027-01-02.json`；真机 Chromium/WebGL 截图位于 `docs/assets/agriculture-a5-2027-01-02/`。

### 1. 水渠阻路（同一清理后地图的开/关占用对照）

在基线合法建 1 格水渠 `building(-5,3)`（占用 tile 16,24；世界中心 wx=-5.5,wz=2.5），观察大厅 `(0,0)` → 采集小屋 `(4,5)` 的 `findPath`：

| 状态 | 路径步数 | 行走代价 travelCost |
| --- | --- | --- |
| 建渠前 / 临时隐藏该渠占用 | 48 | 52.8 |
| 水渠完工占用 | 46 | 53.2 |
| 恢复占用（探针还原） | 46 | 53.2 |

- 结论：水渠确实阻挡通行并改变路线；此例步数因绕入更窄但较慢的通道反而少 2 步，但实际行走代价增加 0.4（约 +0.8%），且路线点集发生变化。报告以 travelCost 与路线变化为准，不用步数误判。
- 说明：水渠施工会先清理占地树石，开/关对照在完工清理后的同一地图上临时隐藏占用进行，排除清障导致的路线变化。

### 2. 施工体验

- 在浏览器中通过公开 `GameAPI` 于 t=5760 连续提交 1 水车 + 10 水渠：11/11 全部返回 ok，无接单失败；`construction-in-progress.png` 第 3 秒仍 11 个工地未完工（界面显示“完工 23 / 施工中 11”）。
- Node 复现队列：11 个任务从 t=5760 起，最早 36 秒、最晚 54 秒全部完成（t≈5814；浏览器分段采样最后一次完成在提交后 50 秒左右，差异来自浏览器空闲 3 秒后起算）；对应 `waterwheel+channel` 臂记录的施工人秒 314.6。
- 体验判断：小段渠道可以一次排队快速完成，但玩家需要为渠道另付施工队劳动与时间；与直供水车相比，10 格渠仅多 32 粮/2 年，施工体验上“重”是事实，不是错觉。

### 3. 相邻水渠外观（真机近景，看图）

- `channels-adjacent.png`：10 格水渠连成 L 形（南北 8 格 + 东西 2 格），检查器显示“连通水渠 10 格”，水车半径覆盖 31 格农田/31 畦。
- `waterwheel-close.png`：水车近景+覆盖 31 格/31 畦、×1.5 收益检查器。
- 视觉审查结论：相邻水渠仍明显是一格一格的浅蓝方形水面 + 每格石边/石墩/木板；直段与转角处都出现重复石墩和方形分格，看起来像拼接水池而不是连续水渠。用户的视觉担忧成立；本轮只验证外观，不把水渠从建筑载体改为地形层。

### 4. 田区拆分后的地力显示

- 合法种豆一年后：field group（32 畦）`soilState=fertile, soilBonus=1`；拆除关节格 plot id 4 后分裂为 2 个田区：
  - id 8：30 畦，`soilState=fertile, soilBonus=1`；检查器：`连片 30 格 · 地力 养地（收获 +1）`（`soil-split-fertile.png`）。
  - id 3：1 畦，`soilState=normal, soilBonus=0`；检查器：`连片 1 格 · 地力 普通`（`soil-split-normal.png`）。
- 结论：拆分不复制养地，优先片段继承；UI 数值与状态一致。体验问题：拆田前没有“哪一块会失去养地”的预览，玩家可能对 1 格碎片失去加成感到意外（记录为设计问题，未改规则）。

### 5. 年回顾弹层顺带发现

- 现象：跨入 year18 春时弹出“第 17 年回顾”，点击“继续经营”按钮后弹层仍在；点击右上角 × 或首个 `[data-yb-close]` 才关闭。
- 代码证据：`src/17b-feedback-yearbook.js` 只对 `ov.querySelector('[data-yb-close]')`（首个即 ×）调用 `addEventListener('click', ybFbHide)`；主按钮“继续经营”是第二个 `[data-yb-close]`，没有监听。
- 本轮范围未改该 UI；截图脚本为继续取景点击了 ×。建议下一轮修复并补点击主按钮关闭的回归。

## 测试与验证记录

| 命令/文件 | 结果 |
| --- | --- |
| `node tests/agriculture-irrigation.mjs` | 36 passed（含 A1a/A1b） |
| `node tests/agriculture-cistern.mjs` | 8/8 |
| `node tests/farm-task-binding.mjs` | 3/3 |
| `node tests/r10-farm-impl.test.mjs` | 25/25 |
| `node tests/f4-terrain-integration.mjs` | 10/10 |
| `node build.mjs` | 成功（97 modules） |
| `node experiments/agriculture-a5-review.mjs` | exit 0；浏览器 errors=[] |
| `node tools/research-index-check.mjs` | 见收口记录（索引更新后校验） |

## 复现方式（照抄可跑）

工作目录 `/home/user/frontier-tool-model`，Node 22，已有 `node_modules`/Playwright 与 `/usr/local/bin/chromium`。

```bash
# 0) 构建单文件产物（不入库）
node build.mjs

# 1) 直接跑 A1 契约测试
node tests/agriculture-irrigation.mjs

# 2) 直接复用已入库的 32 人合法基线跑单臂（例：baseline / well / waterwheel / waterwheel_channel / rot_beans_barley_beans）
node experiments/agriculture-economy.mjs --arm=waterwheel --out=/tmp/arm-waterwheel.json

# 3) 重跑 A5（Node 审计 + 真机截图；默认写 docs/assets/agriculture-a5-2027-01-02 与 fixtures JSON）
node experiments/agriculture-a5-review.mjs

# 3b) 只重拍浏览器截图（复用已有 JSON 里的 Node 审计结果，省约 1 分钟）
node experiments/agriculture-a5-review.mjs --reuse-node-json

# 4) 如需从零重建 32 人基线（约 5 分 19 秒 + 准备阶段）
node experiments/f4-medium-growth.mjs --seed=2027 --size=44 --unlock=0,1 --out=/tmp/f4-medium.json --save-dir=/tmp/f4medium
node experiments/f4-medium-prepare.mjs \
  --in=/tmp/f4medium/29-to-32-pop32-seed2027-size44-save.json \
  --out=experiments/fixtures/f4-medium/seed2027-32-baseline.json

# 5) 校验研究索引
node tools/research-index-check.mjs
```

## 改动清单与未解决风险

### 改动清单

- 生产：`src/16-irrigation.js`（`irrigationLockedInterval` + 探针导出）、`src/45-villager-ai.js`（执行器消费锁定契约、周期恢复校验）。
- 测试：`tests/agriculture-irrigation.mjs`（A1a/A1b，34→36）。
- 实验/夹具：
  - `experiments/f4-medium-growth.mjs`（32 人合法 F4 生长脚本）
  - `experiments/f4-medium-prepare.mjs`（32 人存档→year17 春基线夹具）
  - `experiments/agriculture-economy.mjs`（A3/A4 十臂实验脚本）
  - `experiments/agriculture-a5-review.mjs`（A5 路径/施工/拆分/真机截图）
  - `experiments/fixtures/f4-medium/seed2027-32-baseline.json`
  - `experiments/fixtures/f4-medium/agriculture-economy-arms-2027-01-02.json`
  - `experiments/fixtures/f4-medium/agriculture-a5-review-2027-01-02.json`
  - `docs/assets/agriculture-a5-2027-01-02/{construction-in-progress,channels-adjacent,waterwheel-close,soil-split-fertile,soil-split-normal}.png`
- 文档：本报告、`docs/research-index.json`、`docs/research-current.md`。

### 未解决风险 / 待确认

1. **田区养地 +1 只首收生效**：需确认是全田全年有效还是仅首次收获；当前仅 1 畦获得 +1，本轮不改规则。
2. **单种子/单布局局限**：A3/A4 都是 44×44 F4 seed2027 同一基线、固定动作；水车 0.4342 效率、渠道低边际效率、豆类少用人秒均不能外推其他布局/年份。
3. **入库口径**：收割产量 ≠ 交付入库量（田间食物运输/仓容/消费影响大）；报告未把库存 `food` 与子集 `grain` 相加。
4. **水渠视觉与载体**：真机近景仍逐格拼接；是否迁移为独立逻辑身份/地形覆盖层、水渠成本/施工权重是否调整，待产品与体验拍板，本轮未动。
5. **水渠阻路**：单格阻断使 hall→采集路线行走代价 +0.4、路线改变；本审计是单路径样本，未做全图通行/绕路分布统计。
6. **地力拆分体验**：拆田前无加成归属预览；玩家可能不理解 1 格碎片为何变普通。
7. **年回顾“继续经营”按钮无效**：源码/真机已复现，仅有 × 生效；本轮未改，建议单独修复。
8. **未进入 Stage F**：不继续扩展水利设施；A3/A4 没有调整水车/水渠/地力生产数值。
