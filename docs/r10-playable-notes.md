# R10 标准难度可玩版：审查收尾说明

## 问题

R10 可玩版 `c9b87b5` 已把农业日历、手磨并行、水磨缓冲、两级住宅拼起来，但审查发现整合没有真正完成：
- 手磨仍有 `R10_GRIND.enabled` 旧路径、`p2.r10Grind.force/setWorkers` 实验接口和固定 5 人上限；`raw-backlog` 条件被 `foodGap=0` 锁死。
- 水磨连续加工依赖“全村恰好有别的 idle 居民”，把设施生产状态绑到无关居民状态。
- 农业收获窗口固定 45s，和作物 `maturity/growth` 双源；岗位估算用 `FARM_ACTION_SEC=6`，实际执行用 `p2.workInterval(v)/farmToolSpeed()`，低幸福时会脱节。
- 石基住宅用 `b.stone` + `resources.stoneHouseKeys` 坐标镜像双源存档；热负荷绑定床位数，未归属建筑定义。
- `tests/core.mjs` 因旧断言失效被整体移出验收门禁；这是不可接受的。
- 建筑造价、保温文案、作物成熟说明在定义/UI 多处重复。

## 解决方法

1. **核心门禁恢复**：迁移 `tests/core.mjs` / `tests/posts.mjs` 的旧经济断言到 R10 标准机制，保留地图/占地/建造守恒/拆除/库存容量/任务状态/随机不变量；`T6` golden 按当前标准重新生成。`tests/core.mjs` 重新作为验收门禁。
2. **住宅存档与热负荷**：石基住宅仍为 `type='house'`，变体改为建筑自身持久字段 `b.variant='stone'` 并加入 `save()` 建筑字段白名单；删除 `resources.stoneHouseKeys` 双源，旧档 `stoneHouseKeys` 仅做一次读取迁移后删除。热负荷归 `buildingDefs.heatBase/insulation`（木屋 0.036/s、石基×0.6、议事厅 0.06、宿舍 0.048），入住状态决定是否供暖。
3. **加工链路清理**：删除 `R10_GRIND` / 实验强制接口 / 旧单人排他路径；手磨人数由 `min(可用劳力, 原粮批次, 需求批次)` 驱动，需求取 `max(口粮缺口批次, 积压批次)`，积压线 24 独立生效；水磨连续加工由机内粮与未认领成品批上限决定，不再看其他居民是否 idle；批量/周期/缓冲统一登记在 `GRAIN_PROCESS` 与 `p2.jobs.mill/hall`，45 状态机读取定义周期。
4. **农业知识统一**：删除独立 `FARM_HARVEST_WINDOW=45` 事实，成熟偏移/收获窗口从 `cropDefinitions`（maturity 108、growth `[0,1,.40,0]`）与季长 90s 推导；岗位估算和 45 实际执行共用 `farmActionDuration(v)`；代码和测试明确当前标准锚点为“满工具 6s/畦、无工具 η=.65≈9.23s”，不回退旧候选“无工具6s/满工具3.9s”。
5. **UI 单一来源**：`p2.pages.newBuild` 与石基按钮造价/保温描述从 `buildingDefs` 派生；农田描述/经济页成熟抢收文案从作物日历派生；总览石基住宅显示其变体描述。
6. **经济事实快照**：新增 `experiments/r10-economic-snapshot.mjs` 与 `docs/r10-economic-snapshot.md`，从真实运行时定义读取作物、工时、加工、住宅热负荷、食物/柴需求、建筑造价并与 UI 文本校验，101 项断言。

## 实际结果

构建：`node build.mjs` 成功，43 模块；HTML **509,228 字节**（基线 c9b87b5 498,172，+11,056，约 +2.2%）；源码 464,970→**476,026 字节**（+11,056）。`budget.mjs` 硬门禁 3/3；体积软提示超出参考阈值（非阻断）。

回归（全部真实运行）：
- `node tests/core.mjs`：**253/253 passed**，105 个 sim（含 1 条显式 SKIP，见风险）— 核心门禁已恢复
- `node tests/posts.mjs`：exit 0（原 L72 崩溃已消除）
- `node tests/r10-farm-impl.test.mjs`：**23/23**
- `node experiments/r10-housing-heat-probe.mjs`：**47 PASS / 0 FAIL**
- `node experiments/r10-processing-probe.mjs`：**32 PASS / 0 FAIL**
- `node experiments/r10-economic-snapshot.mjs`：**101 PASS / 0 FAIL**（5 条风险提示）
- `node tests/verify_housing_r3.mjs`：**40/40**（新增持久化/拆建回归）
- `node tests/verify_family_r4.mjs` 44/44、`verify_people_r5.mjs` 41/41、`verify_frost_r5.mjs` 28/28、`verify_market_r5.mjs` 23/23、`verify_r8_jobs.mjs` 28/28
- `node experiments/r10-playable-smoke.mjs`：**3/3**
  - 5 人开局 720s：四季口粮 `[20, 36, 0, 25]`，末口粮 24.7、柴 220.6、人口 6
  - 25 人聚落 360s：12 住宅、45 畦田、1 水磨，末口粮 63.7、原粮 44、人口 22（约 1.5s）
  - 水磨+手磨 180s：口粮 20→109.8、原粮 240→98、水磨机内粮 24、水磨 1 人+手磨 2 人并行
- 加工探针实测：纯积压 120s 可启动 5 名手磨（积压线独立生效）；25 人局 120s 手磨在岗峰值 8–10，不再被固定 5 人限制。

## 需要重点审查

1. **T6 golden 新基线人口 5**：固定脚本 3 年（2 栋民居、未持续扩田）在标准难度下从 5 人经历口粮压力留在 5 人，`deliveries.food=154`。T6.1 通用不变量通过，但人口未增长是否符合预期需要人工试玩判断。
2. **T18 一条显式 SKIP**：“暂停整片田后另一块独立田自动抢收”旧 `seedBuild` 远置夹具在 R10 派工下无人认领；暂停释放农职/存档不占岗/旧暂停田不占编的不变量仍强断言。跨区自动抢收需用真实 `placeBuilding` 多区域夹具补测，或排查该派工路径。
3. **候选平衡值仍未锁死**：手磨 batch2/cycle12、水磨 batch6/cycle5/buffer24、积压线24、年需求 8.01、石基保温 0.6、农田满工具 6s/无工具 9.23s 都仍是候选标准数值。
4. **剩余多源/技术债**（见快照报告）：冬季“1.08 柴/人”是无家可归兜底口径，住宅按整栋计费；`p2.farmCalendar.actionSec=6` 是正常幸福值（低幸福实际 9s）；模板/P2 动态按钮/经济页 CTA 仍有少量造价字面量；`12`（无水磨预警线）与 `24`（积压加工线）语义不同需注释；季长 90 仍在世界推进/课程截断/冬柴估算中重复；宿舍 `heatBase` 目前在 `50-world-step.js` 运行时补齐。
5. 尚未做真机浏览器视觉审查（云 VM 无浏览器）；HTML/无头模拟已覆盖逻辑。

## 复现方式

```bash
cd /home/user/frosthold/_worktrees/r10-playable
node build.mjs
node tests/core.mjs
node tests/posts.mjs
node experiments/r10-economic-snapshot.mjs
node experiments/r10-playable-smoke.mjs
node experiments/r10-processing-probe.mjs
node experiments/r10-housing-heat-probe.mjs
node tests/r10-farm-impl.test.mjs
node tests/budget.mjs
```

直接游玩：`frosthold-threejs.html` 用浏览器打开。人工试玩仍按三个场景：5 人无工具开局、水磨+石基住宅发展、25 人聚落。审查分支 `exp/r10-playable` 不修改主工作区。

## R10 运行时收敛（2026-12-31，基线 57427e2 之后）

- 变更：手磨按“两季口粮覆盖”负反馈（`src/49-economy.js`，复用消费率与季长）；木柴 `stopAt=null` 改为按当前住宅冬季热负荷自动覆盖（`fuelCoverTarget`，手动 stopAt 仍优先）；只读快照 `p2.runtimeSnapshot()` / `window.__frostholdSnapshot()`（`src/71-runtime-snapshot.js`）。
- 测试：`node build.mjs && node tests/core.mjs` → 255/255；`tests/verify_r8_jobs.mjs` 30/30；`experiments/r10-processing-probe.mjs` 32/32；`experiments/r10-economic-snapshot.mjs` 101/101；farm 23、housing 40、smoke 3/3、budget 3/3（2 条体积提示）。
- 新实验：`node experiments/r10-runtime-convergence.mjs`（交付瓶颈/手磨新旧/木柴自动目标/独立种子）；`node experiments/r10-opening-strategies.mjs --seeds 719,101,202 --duration 360`（真实建造开局策略）。
- 报告：`docs/r10-runtime-convergence-report.md`、`docs/r10-opening-strategies-report.md`。浏览器快照检查：`node /home/user/Doubao/chats/38462769523347458/browser-audit/verify-runtime-snapshot.mjs`。
- 遗留：手磨稳态是毛吞吐不含搬运；木柴覆盖不预测扩宅/狼袭；真实开局仅 3 种子；经济快照仍含固定参数断言待后续精简；T18 多区域夹具未做。
