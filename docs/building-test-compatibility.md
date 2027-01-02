# 建筑测试兼容性地图

基线：2027-01-02，main d1553fb。此表描述测试意图，不以当前所有测试均已执行为前提。优先复用已有测试，而非另造经营模拟器。

| 范围 | 现有入口 | 前置条件与验证口径 |
| --- | --- | --- |
| 水磨、劈柴、裁缝 | tests/dense-building-upgrades.mjs | 独立配方；真实居民 tick；批次 ID、生产→交付、原地升级速度 |
| 铁匠、面包房 | tests/smithy-upgrade.mjs、tests/bakery-upgrade.mjs | 保留补料、容量和跨升级/存档合同；相同生产周期及产量、实际入库（工具 tool→tools，面包 foodKind=bread）；停产线/取暖余量负控 |
| 手磨/生产门禁 | tests/production-facts.mjs、tests/production-readiness.mjs | 公共手磨不是永久岗位；真实在岗且作业门禁允许时，“等待派工”提示不可误作停止理由；欠料、积压、暂停仍须停止 |
| 原料守恒 | tests/economy-conservation.mjs --quick、tests/material-conservation.mjs、tests/balance-contracts.mjs | 独立配方和原始账本；输入、输出、木柴、磨损、来源；不通过复制生产逻辑建立预期 |
| 林、矿、田、渔、采集 | tests/lumber-speed.mjs、tests/mine-speed.mjs、tests/gather-speed.mjs、tests/woodcutter-speed.mjs、tests/r10-farm-impl.test.mjs、tests/verify_fisher.mjs、tests/verify_frost_r5.mjs | 真实自然资源、季节、作物阶段、工作积分；不要把升级夹具的固定投入强行套给生态产业 |
| 仓容及跨地库存 | tests/industrial-warehouse.mjs、tests/warehouse-reserved-index.mjs、tests/storage-facts-shared.mjs、tests/granary-upgrade.mjs | 物理库存、预留、容量、来源、本地交付、存档；prototype 不是正式仓 |
| 服务、住房 | tests/house-upgrade.mjs、tests/market-upgrade.mjs、tests/verify_school_r4.mjs、tests/verify_trade_r5.mjs | 容量、派工、家庭/学校效果、贸易真实合同；服务设施不套生产批次 |
| 合法经营 | tests/zero-start.mjs、tests/game-api.mjs、Arena/现有 longrun | 正式零库存，不授予木材、石料、工具，不免费完成建筑；通过合法动作和真实推进验证 |

## 迁移规则（短测试）
1. 先确定测试是**机制夹具**还是**合法经营**。机制夹具可以明确准备材料、工作位置和已完工建筑，但不可被当成正常开局. `seedBuild(type,x,z)` 是免施工测试入口且**固定旋转为0**；用 `fixtureSite(game,type)` 求当前合法旋转0位置，不能暗中丢弃非0旋转。需真实建造时直接走 GameAPI。
2. `prepositionWorkshopWorker(game,b)` 只在真实可达工位就位、暂停其他人的自动派工；测试调用者显式设置本楼输入和独立配方、工具目标、取暖余量。保持生产规则不变。若验证调度/运输/多岗位，不适用这类隔离。
3. `watchWorkshopBatch(game,b,v,kind)` 按真实投放事件和 lot ID 记录本楼新批次。启动先查 `status()`；`runToDrop(maxTicks)` 的短上界应按契约预估并在失败时打印真实原因，不盲目加时。水磨机内粮、面包房本地燃料、成品积压和停产线都要区分。食品种类由 foodKind 独立核验。地面产出不等于已入库存。
4. 若要验证运输，使用原生 offerPickup 和 stepVillagers，`runToReceipt(lotId,amount,maxTicks)` 等真实回执；独立核对最终库存/批次去向。直接调用 finishLot 仅用于入库结算单元合同，不伪称已走完整物流。单次绑定在独立世界内，断点恢复后重新建立观察。
5. 逐个补真实负控；不改期望为实测结果，不用本体配方做唯一 oracle。基础配方由 balance-contracts 维护。测试入口应纳入准确选测域；局部改夹具无需重跑五年/Core。正式发布仍保留完整回归。

本轮已复现的一项具体误阻断：公共手磨已在工位，GameAPI 显示 waitingWorkers（primaryCrew 统计永久岗位，不含手磨）。夹具保留原始提示，仅在真实 hall actor 已绑定、工作点可达、jobLimit 和 productionJobOpen 允许时将该提示视为信息；真实阻断仍然保留。没有修改生产代码或声称已修正原生诊断。
