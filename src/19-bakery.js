// ===== 建筑作品库 #001：面包房（bakery）游戏接入 =====
// 模型与离线几何审查见 src/buildings/production/bakery.js / tools/building_geometry_audit.py。
// 经济契约（2026-12-31 三层资源：原粮 grain / 面粉 flour / 面包 bread）：
//   面粉是独立不可食中间品 resources.flour（占仓容、不进即食口粮）；面包是独立可食品类 foodTypes.bread。
//   每批：消耗 2 面粉 + 1 木柴 → 产出 3 面包（当前版本可调平衡参数：2→3，定位为可选加工增产建筑）。
//   生产目标：即食谷物储备（原粮+面包，含待运面包）低于 bakeryTarget() 且面粉/木柴/仓容满足时才开岗；达到目标停产。
//   调度复用 p2.jobs.bakery + productionJobOpen / productionJobStopped / productionTargets，
//   不新增独立调度系统。累计统计写入 resources，随存档自动保存。
const P2_BAKERY_WOOD_COST=8;
const P2_BAKERY_STONE_COST=6;
const P2_BAKERY_FLOUR_COST=2;
const P2_BAKERY_FIREWOOD_COST=1;
const P2_BAKERY_BREAD_PER_CYCLE=3;

p2.ensureResource('breadBaked',0,Number.isFinite);
p2.ensureResource('flourUsed',0,Number.isFinite);
p2.ensureResource('bakeryFuelUsed',0,Number.isFinite);

Object.assign(buildingDefs,{
  bakery:{label:'面包房',cost:{wood:P2_BAKERY_WOOD_COST,stone:P2_BAKERY_STONE_COST},w:3,d:3,desc:'消耗水磨/手磨产出的面粉与木柴烘焙面包；原粮+面包达到即食谷物目标后自动停产',jobs:1,recipe:{inputs:{flour:P2_BAKERY_FLOUR_COST,firewood:P2_BAKERY_FIREWOOD_COST},outputs:{bread:P2_BAKERY_BREAD_PER_CYCLE}}},
});

// 面包房的谷物储备目标：至少 48，随人口增长（每人 6），不超过当前食物上限。
function bakeryTarget(){
  return memoDispatchRead('bakeryTarget',()=>Math.min(foodCap(),Math.max(48,Math.ceil(villagers.length*6))));
}
// 面包房待运面包：作为在途产出计入目标，避免磨工在成品未入库时连续超产。
function bakeryPendingBread(){
  return memoDispatchRead('bakeryPendingBread',()=>{
    let n=0;
    for(const l of groundLots)if(l.kind==='food'&&l.foodKind==='bread'&&l.source==='bakery')n+=Number(l.amount)||0;
    return n;
  });
}
function bakeryHasFoodRoom(){
  const cycle=buildingDefs.bakery.recipe.outputs.bread;
  const probe={kind:'food',foodKind:'bread',amount:cycle};
  return storageCanStoreLot(probe);
}

// 面包房燃料安全线：木柴先保冬季取暖储备（productionTargets().firewood.target）。
// 有了本地柴垛后要同时满足：本地至少有 1 柴可扣，且扣掉这一批后总木柴（全村+建筑缓存）
// 仍不低于取暖储备。旧测试桩没有 inputs 时回退为检查全村库存。
function bakeryFuelReady(b,reserveTarget){
 const reserve=reserveTarget!=null?reserveTarget:(typeof fuelReserveGate==='function'?fuelReserveGate():(typeof fuelCoverTarget==='function'?fuelCoverTarget():0));
 const local=b&&b.inputs?Math.max(0,Number(b.inputs.firewood)||0):null;
 const supply=typeof heatingFuelSupply==='function'?heatingFuelSupply():(typeof firewoodHousingStock==='function'?firewoodHousingStock():(Number(resources.firewood)||0));
 // 真实面包房：本地至少 1 柴，且取暖可用池（全村+已入住住宅柴垛+在途+无主地面柴）不低于当前放行门槛；
 // 旧测试桩没有 inputs 时会直接扣全村库存，因此要求扣掉本批后仍不低于储备。
 if(local!=null)return local+1e-9>=P2_BAKERY_FIREWOOD_COST&&supply+1e-9>=reserve;
 return supply+1e-9>=reserve+P2_BAKERY_FIREWOOD_COST;
}

// 只读诊断入口：供 HUD、离线/浏览器测试查询目标与在途产出，不承担调度。
p2.bakery={target:bakeryTarget,pending:bakeryPendingBread,hasFoodRoom:bakeryHasFoodRoom,flour:()=>p2.flour.total(),bread:()=>Math.max(0,Number(resources.foodTypes?.bread)||0),ready:()=>readyGrainFood(),fuelReady:(b,reserve)=>bakeryFuelReady(b,reserve)};

// ── 生产工种：面粉 + 木柴 → 面包（先扣输入，再走通用 dropGoods 运回堆场） ──────────────
p2.jobs.bakery={
  cycle:toolSpeedWorkInterval,
  canAssign(b,v){return true},
  work(v,b){
    if(buildingOutputFull(b))return false;
    const recipe=buildingDefs.bakery.recipe;
    if(!buildingInputReady(b,'flour',recipe.inputs.flour))return false;
    if(!buildingInputReady(b,'firewood',recipe.inputs.firewood))return false;
    if(!bakeryFuelReady(b))return false;
    if(!bakeryHasFoodRoom())return false;
    if(!buildingConsumeInput(b,'flour',recipe.inputs.flour))return false;
    if(!buildingConsumeInput(b,'firewood',recipe.inputs.firewood))return false;
    resources.flourUsed=(resources.flourUsed||0)+recipe.inputs.flour;
    resources.bakeryFuelUsed=(resources.bakeryFuelUsed||0)+recipe.inputs.firewood;
    resources.breadBaked=(resources.breadBaked||0)+recipe.outputs.bread;
    dropGoods(v,b,'food',recipe.outputs.bread);
    return true;
  },
};

// ── UI 注册 ─────────────────────────────────────────────────────────────────────────
p2.addBuildButton('bakery','🍞 面包房 · 30木12石');
p2.pages.newBuild.push(['bakery','面包房','30 木材 + 12 石料','消耗面粉与木柴烘焙面包；原粮+面包达到即食谷物目标后自动停产']);
p2.pages.productionTypes.push('bakery');
p2.pages.productionDesc.bakery='基础 6 秒消耗 2 面粉 + 1 木柴烘焙 3 面包并运回堆场；工具只缩短工时（满工具6秒、零工具约' + toolBareDuration(6) + '秒），每批计 1 点磨损；原粮+面包达到即食谷物目标后自动停产';
p2.pages.overviewLines.push(()=>{
  const ready=readyGrainFood();
  const grain=Math.max(0,Number(resources.foodTypes?.grain)||0);
  const bread=Math.max(0,Number(resources.foodTypes?.bread)||0);
  const stock=Math.max(0,Number(resources.flour)||0);
  const target=bakeryTarget();
  const baked=Math.floor(resources.breadBaked||0);
  const flour=Math.floor(resources.flourUsed||0);
  const fuel=Math.floor(resources.bakeryFuelUsed||0);
  return `<span class="overview-ledger">面包房 · 面粉 ${stock.toFixed(1)}（非即食） · 原粮 ${grain.toFixed(1)} + 面包 ${bread.toFixed(1)} = 即食谷物 ${ready.toFixed(1)} / 目标 ${target.toFixed(1)} · 累计面包出炉 ${baked}（耗面粉 ${flour} / 木柴 ${fuel}）</span>`;
});
