# 三级哨塔正式实施（2027-01-02）

## 问题

旧版哨塔一次性支付 9 木 + 5 石，建成即拥有 9 格 / 3 秒伤，早期防御被石料门槛一刀切：没有石料就无法防御，一旦建成又直接封顶。狼群规则并不需要变强；缺少的是让防御设施随聚落发展的低成本起点与后续石料投资路径。

## 改动

- **三级数值与单一属性源**：在 `src/10-defs-buildings.js` 建立 `WATCH_STATS`；战斗（`src/50-world-step.js`）、检查器（`src/31-site-inspector.js`）、HUD（`src/35-hud.js`）、发展建议与升级线索（`src/33-build-advice.js`）、建造预览（`src/31-placement.js`）、GameAPI 描述（`src/61-game-api.js`）统一从该来源读取。
  - 木质哨塔（基础 `watch`）：9 木、射程 6、秒伤 1.5、2×2、0 岗位。
  - 石基哨塔（原址升级 +5 石）：射程 9、秒伤 3。
  - 高层石塔（原址升级 +6 石）：射程 12、秒伤 3，只扩大覆盖，不再加伤害。
- **复用现有升级机制**：新增 `watchUpgrade` / `watchHighUpgrade`，接入 `buildingUpgrades`、`buildingUpgradeActions`、`buildingUpgradeEffect/Rows`；变体登记为 `stone`（`legacyConstruction: true` 以兼容旧档在建）与 `high`（仅能原地升级）。原址施工、进度、存档和模型分派均沿用现有逻辑，没有独立战斗升级框架。
- **模型演进**：`src/buildings/defense/watch.js` 默认木塔几何保持不变；石基变体增加石砌台基与加固木构，高层变体增加双层石基、中段回廊与更高瞭望台。三个变体均支持四朝向，预览器冒烟验证无越出 2×2 占地。
- **建造预览**：`showWorkRange` 按 `WATCH_STATS.wooden.range` 绘制实际射程圆；`watchInterceptForecast` 用狼群真实路线（`raidSpawnPoint` → 议事厅中心、破门前停在 `RAID_BREACH_RADIUS=1.2`、速度 0.35、16 血）与射程圆的相交线段计算有效覆盖时间、累计伤害、击杀时间或剩余生命。预览还会把已完工且启用的现有哨塔按同一路径分段叠加伤害：单塔不足但协同可拦截时显示“单塔不足，配合现有 N 座哨塔可拦截（约 X 秒）”，单塔可拦截时显示协同后的击杀时间；在建或停用哨塔不计入。
- **旧存档迁移**：存档新增 `watchTierVersion: 2`。读档预验证时，缺该版本标记且无 `variant` 的 `watch` 一律迁移为 `stone`（旧版已付 9 木 + 5 石，不能降级成木塔）；新档木塔带版本 2，保持无变体。旧档在建哨塔通过石基变体的 `legacyConstruction` 语义保留原工地并在完工后继续拥有 9 格 / 3 秒伤。狼群生成、移动、破门与伤害常量同时收敛到 `RAID_WOLF_HP/SPEED/BREACH_RADIUS` 与 `raidSpawnPoint`，避免战斗和预览各写一份。

## 验证结果

- `node tests/watch-tiers.mjs`：PASS（成本、两级升级链、升级对比文案、三级模型四朝向 userData、射程/拦截预测与预览文案、单次狼袭击杀/破门、施工与升级期间保持旧档能力、新档木塔保留、旧档完整/在建迁移）。
- `node tests/balance-contracts.mjs`：12/12（B10 成本与升级契约更新；B12 校验 `WATCH_STATS` 单一来源）。
- `node tests/core.mjs --parallel-core`：526/526。
- `node tests/game-api.mjs`：23 passed；`node tests/material-pricing.mjs`：6/6；`node tests/zero-start.mjs`：17/17；`node tests/industrial-warehouse.mjs`、`tests/warehouse-prototype.mjs` 通过（木塔不预扣石料，升级从工业堆场扣 5 石）。
- 预览器：`node tools/build-viewer.mjs && python3 tests/building_viewer.py` 全通过；另用同一预览器脚本逐档检查 `watch/stone`（512 tris）与 `watch/high`（680 tris）四朝向越界为空、屋顶/旗杆按施工进度隐藏正常，并截图核对三档剪影（木塔脚手架、石基台基、高层双层石基 + 回廊）。
- 实测数字与研究报告一致：木塔 `(-4,0)` 10.65s 击杀；木塔 `(0,4)` 25.15s 破门；石基 `(0,6)` 14.75s 击杀；高层 `(0,6)` 5.3s 击杀。升级期间木塔仍 10.65s 击杀、石基仍 14.75s 击杀，进度未完成时不会提前享受新档火力。双木塔 `(0,4)+(0,-4)` 实际 21.1s 击杀，与协同预测 `21.1s` 一致。

## 重点审查位置

- `src/60-persistence-loop.js` 的 `watchTierVersion` 判定与 `tests/watch-tiers.mjs` 旧档/新档保存恢复测试：这是新旧无变体哨塔区分的唯一依据。
- `src/10-defs-buildings.js` 的 `buildingUpgrade` 链式分支与 `normalizeSavedBuilding` 的 `legacyConstruction` 边角：旧档在建哨塔靠此继续施工。
- 升级期间 `b.variant` 直到 `finishBuildingUpgrade` 才切换，战斗读取旧档能力；改动升级流程时不要提前写入新 `variant`。
- `watchInterceptForecast` 是连续覆盖模型，不含地形阻挡与离散 tick 误差（与实际模拟差 ≤0.1s）；多塔协同按同一路径上的分段 DPS 积分估算击杀时间，预览文案使用约数。

## 复现方式

```bash
cd /home/user/frosthold/_worktrees/opening-fix
node build.mjs
node tests/watch-tiers.mjs
node tests/balance-contracts.mjs
node tools/build-viewer.mjs && python3 tests/building_viewer.py
# 可选完整回归
node tests/core.mjs --parallel-core
```

未强化狼群、未新增守卫职业或额外战斗资源，也未重跑五年经营实验。
