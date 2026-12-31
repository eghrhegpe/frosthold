// 生产目标（Phase 4）：把「场景经营目标」翻译成统一的库存缺口，供派工（productionQueue）与作业中检查共用。
// 场景只通过 SCENARIO.policies.production 声明目标口径（燃料怎么算、工具补到上限还是按订单），
// 缺口公式、岗位开关、停产判断只有这一份；具体生产仍由 p2.jobs[*] 执行。
function productionTargets(){
 const pol=SCENARIO.policies.production;
 const fuel=pol.fuel;
 // 燃料目标：按已入住住宅热负荷（自由经营）或按人数预算（五年挑战含当年计划入住名额），
 // 冬季按剩余时长折算；reserve 为安全储备。
 const pop=villagers.length+(fuel.includePlannedArrivals&&seasonIndex<2?(typeof scenarioRun!=='undefined'?scenarioRun.quota:0):0);
 const seconds=fuel.trackWinterRemaining&&seasonIndex===3?90-seasonTime:90;
 const heat=(fuel.housingHeat?housingHeatRate():0)+pop*fuel.perPerson;
 const raw=heat*seconds+fuel.reserve;
 const firewoodTarget=Math.max(0,fuel.ceil?Math.ceil(raw):raw);
 const firewoodStock=fuelStockIncludingTransit();
 // 工具目标：cap 按工具岗位容量补满；order 按统一运行时订单 scenarioRun.toolOrder（不依赖 lesson）。
 const pendingTool=pendingGoods('tool');
 const orderMode=pol.toolTarget==='order';
 const toolTarget=orderMode?(scenarioRun.toolOrder||0):p2ToolCap();
 const toolDemand=orderMode
  ?Math.max(0,toolTarget-deliveries.tools-pendingTool)
  :Math.max(0,toolTarget-resources.tools-pendingTool);
 // 矿石目标：为剩余工具需求备足 2 矿/件。
 const oreStock=resources.ore+pendingGoods('ore');
 const oreTarget=toolDemand*P2_BLACKSMITH_ORE_COST;
 // 面包房目标：即食谷物口径 = 原粮 grain + 面包 bread（面粉不参与）；待运面包计入在途，避免超产。
 const bakeryStock=typeof readyGrainFood==='function'?readyGrainFood():(Number(resources.foodTypes?.grain)||0)+(Number(resources.foodTypes?.bread)||0);
 const bakeryPending=typeof bakeryPendingBread==='function'?bakeryPendingBread():0;
 const bakeryGoal=typeof bakeryTarget==='function'?bakeryTarget():0;
 return {
  firewood:{stock:firewoodStock,target:firewoodTarget},
  // orderDemand 只反映玩家明确下的工具订单缺口；木柴生产只给已下订单留料（自由经营没有订单）。
  tools:{demand:toolDemand,orderDemand:orderMode?toolDemand:0,target:toolTarget,stock:resources.tools+pendingTool},
  ore:{stock:oreStock,target:oreTarget},
  bakery:{stock:bakeryStock,pending:bakeryPending,target:bakeryGoal,flour:p2.flour.total(),bread:Math.max(0,Number(resources.foodTypes?.bread)||0)},
 };
}
// 统一岗位开关：目标已满足/原料不足则不开岗（作业中同样检查，不满足就退岗等待再派工）。
// 只有木柴/矿场/铁匠铺需要生产目标；其它岗位直接返回，不触发生产目标扫描。
function productionJobOpen(b,v){
 if(buildingOutputFull(b))return false;
 switch(b.type){
  case 'woodcutter':case 'mine':case 'blacksmith':case 'bakery':case 'tailor':break;
  default:return true;
 }
 const t=productionTargets();
 switch(b.type){
  case 'woodcutter':{
   // 单栋手动停产线优先于场景自动覆盖目标（与 stockReached 的口径一致）。
   const fuelTarget=b.stopAt!=null?b.stopAt:t.firewood.target;
   if(!(t.firewood.stock<fuelTarget))return false;
   // 缓存木材已在补料时尊重过预留；没有缓存的旧对象继续按全村可用木材判断。
   if(b.inputs)return buildingWoodReady(b,2);
   // 给尚未完成的工具需求预留木材（每件 1 木），避免木柴生产把铁匠铺的原料烧掉。
   const reserveWood=t.tools.orderDemand*P2_BLACKSMITH_WOOD_COST;
   return woodPolicy.available()-reserveWood>=2;
  }
  case 'mine':return t.ore.stock+1e-7<t.ore.target;
  case 'blacksmith':return t.tools.demand>0&&buildingInputReady(b,'ore',P2_BLACKSMITH_ORE_COST)&&
   buildingInputReady(b,'wood',P2_BLACKSMITH_WOOD_COST)&&resources.tools+pendingGoods('tool')<p2ToolCap();
  case 'bakery':
   return t.bakery.stock+t.bakery.pending+1e-7<t.bakery.target&&
    buildingInputReady(b,'flour',P2_BAKERY_FLOUR_COST)&&
    buildingInputReady(b,'firewood',P2_BAKERY_FIREWOOD_COST)&&
    bakeryFuelReady(b,t.firewood.target)&&bakeryHasFoodRoom();
  case 'tailor':return tailorNeedsClothes();
 }
 return true;
}
// 作业中检查：目标不再需要该岗位时退岗；此外若玩家已下明确工具订单而原料被订单预留/不足，
// 岗位也先退下（自由经营没有订单，原料暂缺时保留岗位等下一周期重试，避免来回退岗重派）。
// 建筑级自动停产线（stockReached/jobLimit）约束新派工；这里约束已有岗位的持续工作。
function productionJobStopped(b){
 if(buildingOutputFull(b))return true;
 switch(b.type){
  case 'woodcutter':case 'mine':case 'blacksmith':case 'bakery':case 'tailor':break;
  default:return false;
 }
 const t=productionTargets();
 switch(b.type){
  case 'woodcutter':{
   const fuelTarget=b.stopAt!=null?b.stopAt:t.firewood.target;
   if(!(t.firewood.stock<fuelTarget))return true;
   if(b.inputs)return false;
   const reserveWood=t.tools.orderDemand*P2_BLACKSMITH_WOOD_COST;
   return t.tools.orderDemand>0&&woodPolicy.available()-reserveWood<2;
  }
  case 'mine':return !(t.ore.stock+1e-7<t.ore.target);
  case 'blacksmith':
   if(t.tools.demand<=0)return true;
   return buildingInputReady(b,'ore',P2_BLACKSMITH_ORE_COST)===false||buildingInputReady(b,'wood',P2_BLACKSMITH_WOOD_COST)===false||(b.inputs?false:t.tools.orderDemand>0&&woodPolicy.available()<P2_BLACKSMITH_WOOD_COST);
  case 'bakery':
   return !(t.bakery.stock+t.bakery.pending+1e-7<t.bakery.target)||
    buildingInputReady(b,'flour',P2_BAKERY_FLOUR_COST)===false||
    buildingInputReady(b,'firewood',P2_BAKERY_FIREWOOD_COST)===false||
    !bakeryFuelReady(b,t.firewood.target);
  case 'tailor':return !tailorNeedsClothes();
 }
 return false;
}
