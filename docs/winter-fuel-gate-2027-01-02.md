# 冬季燃料门禁与入口封堵修正（2027-01-02）

## 问题

只读冬季体检发现，冬季粮食加工和供暖会互相卡死，不是总量不足：

1. `bakeryFuelReady` / `buildingCanTakeGlobalInput` / `productionFirewoodTarget` 用 `fuelCoverTarget()`（整季取暖需求常数）做门槛。冬天已经烧掉的柴不会降低门槛，供暖池扣除后长期低于门槛，面包房被 `fuelReserveLock` 锁住；劈柴场自动线也在同一常数上反复启停。
2. 面包房被燃料锁住时，`flourBufferTarget()` 仍按口粮缺口要求磨粉，把可直接吃的原粮磨成面粉。25 人固定 B48+F24 存档冬季磨了 32 人秒，却 0 批出炉。
3. 合法新建建筑可以堵死既有建筑的最后一个入口格。25 人存档的 21 号民居、seed77 12 年存档的 20 号民居，`buildingApproach(...,'input')` 全为 false，本机柴全年为 0，只能靠中央库存兜底。

## 修改

- `src/49-economy.js`
  - 新增 `fuelReserveGate()`：非冬季仍返回 `fuelCoverTarget()`；冬季返回 `housingHeatNeed(剩余秒数)`（随 `90-seasonTime` 递减，含成衣倍率）。
  - `woodcutterAutoStopTarget()`、`productionFirewoodTarget()` 改用 `fuelReserveGate()`。
  - `flourBufferTarget()` 增加冬季保护：冬季若所有启用面包房都被燃料锁住（`winterBakeryCanBake()` 为 false），保留 `committed`，不再新增磨粉目标；机内/在途原粮仍可走完。非冬季行为不变。
- `src/19-bakery.js`：`bakeryFuelReady()` 默认门槛改用 `fuelReserveGate()`，供暖可用池改用 `heatingFuelSupply()`（与劈柴场自动线一致，含无主地面柴）。
- `src/12c-building-buffers.js`：`firewoodHousingReserve()` 改用 `fuelReserveGate()`；`buildingCanTakeGlobalInput` / `buildingGlobalInputAvailable` 的木柴取用检查改用 `heatingFuelSupply()` 扣减后比较。
- `src/40-pathfinding.js`：新增 `approachSealReason()`；候选占地打戳后重标一次连通块，若某既有已完工建筑原本可达的全部入口格中有用途组全部失去与议事厅主区域的连通，则拒绝放置。旧档中已经失去入口的建筑不参与（只拦放置造成的新丧失）。
- `src/10-defs-buildings.js`：`placeBlockReason()` 在堆场围死检查之后调用 `approachSealReason()`。
- 测试：`tests/heating-fuel.mjs` 增加 H7/H8 冬季门槛与冬季磨粉保护；`tests/building-access.mjs` 增加 BA9 最后入口封堵校验；`tests/core.mjs` 给冬季水磨夹具补充可烘烤条件（合成面包房原本缺柴，在新冬季门禁下会被按设计暂停磨粉）；`experiments/game-api.mjs` 暴露 `flourBufferTarget` 与 `setSeasonTimeForWorkTest` 供零时间契约测试使用。

## 实际结果

同一份 25 人合法存档（`pop25-legal-save-3240.json`，t=3510→3600 冬季 90s）：

| 规则 | 项 | 修正前 | 修正后 |
|---|---|---:|---:|
| 固定 B48+F24 | 烘焙批次 / 用粉 / 烘焙用柴 | 0 / 0 / 0 | 18 / 12 / 6 |
| 固定 B48+F24 | 面包房燃料锁定时长 | 72s | 0.5s |
| 固定 B48+F24 | 期末即食口粮 / 期末面包 | 50.7 / 15.5 | 68.2 / 22.7 |
| 固定 B48+F24 | 冬季磨工 / 劈柴工时 | 32s / 36s | 40s / 12s |
| 默认规则 | 烘焙 / 用粉 / 烘焙用柴 | 3 / 2 / 1 | 12 / 8 / 4 |
| 默认规则 | 面包房燃料锁定时长 | 38.5s | 0s（无工/无粉替代） |
| 默认规则 | 期末面包 / 期末即食口粮 | 19.1 / 86.0 | 26.6 / 86.04 |
| 默认规则 | 冬季磨工 / 劈柴工时 | 10s / 35.5s | 0s / 0s |

seed77 12 年 32 人合法存档（t=4590→4680）：

- 默认规则冬初即食 272.5 已高于目标 192，整个冬季 `targetMet`，不磨不烤；修正后仍 `targetMet` 90.5s，烘焙 0；劈柴工时 12s→0s，期末物理柴 19.4→11.4（仍高于剩余需求，不靠额外生产）。
- 固定 B48+F24 冬初 bread+pending 49.9 已高于 48，修正后仍 `targetMet`；劈柴工时 51s→0s，期末物理柴 37.4→7.9（初始供暖池 37 足够覆盖全季 34.56 消耗，不再按整季常数反复补柴）。

跨年复验（`verify-winter-fix.mjs`，从存档推进 900s，覆盖两个冬季）：25 人默认规则在第一冬后第二冬的即食口粮仍会掉到 0（基线与修正都如此，属于既有的 `readyFoodReserve`/29 人平衡问题，不是本提交引入；基线 t=4140 人口降到 28，修正后保持 29）。修正后第一冬末木柴结余比基线低，但春季当前木柴目标恢复后重新补到门槛以上，未出现新的停暖或断粮。

## 需要重点审查的位置

- `fuelReserveGate()` 只在 `seasonIndex===3` 衰减；非冬季继续用整季常数，这是有意保持既有非冬季合同不变（H8 明确断言春季 `flourBufferTarget()` 仍返回 12）。如果后续要动非冬季面包房燃料门槛，需要单独审查春季补柴与烘焙节奏。
- `bakeryFuelReady` 与 `buildingCanTakeGlobalInput` 的供暖池统一为 `heatingFuelSupply()`（包含无主地面柴）。这是口径统一，但意味着地面未入库木柴会同时算作可用供暖池。
- `approachSealReason()` 每次候选放置都扫描已完工建筑并在涉及主连通块时重标一次连通块；当前测试通过，若后续有大规模 `legalActions({types:['build']})` 全图扫描，需关注耗时。旧档中已经失去入口的建筑不会被自动修复，也不会阻止邻近新放置。
- 未实现原体检建议中的批次中途 release 滞回、地面面粉补料顺序、`#21/#20` 旧档迁移修复；这些留给后续独立审查。

## 复现

```bash
cd /home/user/frosthold
git fetch origin
git worktree add _worktrees/winter-fuel-gate -b fix/winter-fuel-gate origin/main
cd _worktrees/winter-fuel-gate
node build.mjs
node tests/heating-fuel.mjs
node tests/building-access.mjs
node tests/economy-conservation.mjs --quick
node tests/core.mjs --parallel-core
```

冬季诊断与跨年复验（脚本在 `/home/user/Doubao/chats/38463151771807490/`）：

```bash
export FROSTHOLD_HEAD=$PWD
SEED=2027 SUFFIX=fix25-default NOPATCH=1 node /home/user/Doubao/chats/38463151771807490/winter-diagnose.mjs
SEED=2027 SUFFIX=fix25 node /home/user/Doubao/chats/38463151771807490/winter-diagnose.mjs
SEED=77 SUFFIX=fix77-default NOPATCH=1 node /home/user/Doubao/chats/38463151771807490/winter-diagnose.mjs \
  /home/user/frosthold/_worktrees/winter-fuel-gate/experiments/fixtures/warehouse-fixture-seed77-12y.json
SEED=77 SUFFIX=fix77 node /home/user/Doubao/chats/38463151771807490/winter-diagnose.mjs \
  /home/user/frosthold/_worktrees/winter-fuel-gate/experiments/fixtures/warehouse-fixture-seed77-12y.json
node /home/user/Doubao/chats/38463151771807490/verify-winter-fix.mjs \
  /home/user/Doubao/chats/38463151771807490/pop25-legal-save-3240.json /tmp/winter-fix-2y-25.json
```
