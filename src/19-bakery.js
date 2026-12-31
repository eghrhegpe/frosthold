// ===== 建筑作品库 #001：面包房（bakery）游戏接入 =====
// 模型与离线几何审查见 src/buildings/production/bakery.js / tools/building_geometry_audit.py。
// 经济契约（沿用现有食物单账本，不新增第五种食物品类）：
//   面粉 = 磨坊产出的 foodTypes.grain（谷物口粮）；面包 = 烘焙后同样记入 foodTypes.grain 的谷物食品。
//   每批：消耗 2 面粉（foodTypes.grain）+ 1 木柴 → 产出 3 面包（foodTypes.grain），净增 1 谷物口粮。
//   生产目标：谷物储备（含待运面包）低于 bakeryTarget() 时才开岗；达到目标停产。
//   调度复用 p2.jobs.bakery + productionJobOpen / productionJobStopped / productionTargets，
//   不新增独立调度系统。累计统计写入 resources，随存档自动保存。
const P2_BAKERY_WOOD_COST=30;
const P2_BAKERY_STONE_COST=12;
const P2_BAKERY_FLOUR_COST=2;
const P2_BAKERY_FIREWOOD_COST=1;
const P2_BAKERY_BREAD_PER_CYCLE=3;

p2.ensureResource('breadBaked',0,Number.isFinite);
p2.ensureResource('flourUsed',0,Number.isFinite);
p2.ensureResource('bakeryFuelUsed',0,Number.isFinite);
p2.ensureResource('breadStock',0,Number.isFinite);

Object.assign(buildingDefs,{
  bakery:{label:'面包房',cost:{wood:P2_BAKERY_WOOD_COST,stone:P2_BAKERY_STONE_COST},w:3,d:3,desc:'消耗磨坊产出的面粉（谷物口粮）与木柴烘焙面包，谷物储备达到目标后自动停产',jobs:1},
});

// 面包房的谷物储备目标：至少 48，随人口增长（每人 6），不超过当前食物上限。
function bakeryTarget(){
  return Math.min(foodCap(),Math.max(48,Math.ceil(villagers.length*6)));
}
// 面包房待运面包：作为在途产出计入目标，避免磨工在成品未入库时连续超产。
function bakeryPendingBread(){
  let n=0;
  for(const l of groundLots)if(l.kind==='food'&&l.foodKind==='grain'&&l.source==='bakery')n+=Number(l.amount)||0;
  return n;
}
function bakeryHasFoodRoom(){
  const probe={kind:'food',foodKind:'grain',amount:P2_BAKERY_BREAD_PER_CYCLE};
  return [null,...granaries()].some(store=>storageRoom(store,probe)>=Math.min(P2_BAKERY_BREAD_PER_CYCLE,2)-1e-6);
}

// 只读诊断入口：供 HUD、离线/浏览器测试查询目标与在途产出，不承担调度。
p2.bakery={target:bakeryTarget,pending:bakeryPendingBread,hasFoodRoom:bakeryHasFoodRoom,flour:()=>p2.food.flourAvailable(),bread:()=>resources.breadStock||0};

// ── 生产工种：面粉 + 木柴 → 面包（先扣输入，再走通用 dropGoods 运回堆场） ──────────────
p2.jobs.bakery={
  canAssign(b,v){return true},
  work(v,b){
    const t=resources.foodTypes||{};
    if(p2.food.flourAvailable()+1e-9<P2_BAKERY_FLOUR_COST)return false;
    if((resources.firewood||0)+1e-9<P2_BAKERY_FIREWOOD_COST)return false;
    if(!bakeryHasFoodRoom())return false;
    const took=p2.food.consumeKind('grain',P2_BAKERY_FLOUR_COST);
    if(took+1e-9<P2_BAKERY_FLOUR_COST)return false;
    resources.firewood=Math.max(0,resources.firewood-P2_BAKERY_FIREWOOD_COST);
    resources.flourUsed=(resources.flourUsed||0)+P2_BAKERY_FLOUR_COST;
    resources.bakeryFuelUsed=(resources.bakeryFuelUsed||0)+P2_BAKERY_FIREWOOD_COST;
    resources.breadBaked=(resources.breadBaked||0)+P2_BAKERY_BREAD_PER_CYCLE;
    dropGoods(v,b,'food',P2_BAKERY_BREAD_PER_CYCLE);
    return true;
  },
};

// ── UI 注册 ─────────────────────────────────────────────────────────────────────────
p2.addBuildButton('bakery','🍞 面包房 · 30木12石');
p2.pages.newBuild.push(['bakery','面包房','30 木材 + 12 石料','消耗磨坊面粉（谷物口粮）与木柴烘焙面包；谷物储备达目标后自动停产']);
p2.pages.productionTypes.push('bakery');
p2.pages.productionDesc.bakery='每 6 秒消耗 2 面粉（磨坊产出的谷物口粮）+ 1 木柴烘焙 3 面包并运回堆场；谷物储备达目标后自动停产';
p2.pages.overviewLines.push(()=>{
  const grain=resources.foodTypes?.grain||0;
  const bread=Math.min(resources.breadStock||0,grain);
  const stock=Math.max(0,grain-bread);
  const target=bakeryTarget();
  const baked=Math.floor(resources.breadBaked||0);
  const flour=Math.floor(resources.flourUsed||0);
  const fuel=Math.floor(resources.bakeryFuelUsed||0);
  return `<span class="overview-ledger">面包房 · 面粉 ${stock.toFixed(1)} · 面包 ${bread.toFixed(1)} · 谷物合计 ${grain.toFixed(1)} / 目标 ${target.toFixed(1)} · 累计面包出炉 ${baked}（耗面粉 ${flour} / 木柴 ${fuel}）</span>`;
});
