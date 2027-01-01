// 生产目标（Phase 4）：把统一的经营基线目标翻译成库存缺口，供派工（productionQueue）与作业中检查共用。
// 自由经营与附加五年挑战任务共用同一套缺口公式、岗位开关与停产判断；具体生产仍由 p2.jobs[*] 执行。
// 原料承诺只计启用且编制非零的铁匠；不代表已有通路或工人在岗。
function smithSupplyEnabled(b){
 return !!b&&b.type==='blacksmith'&&!b.removed&&b.progress>=1&&b.active!==false
  &&(b.staffLimit??buildingDefs.blacksmith.jobs)>0&&roleCaps.blacksmith!==0;
}
function smithToolGoal(b,t){
 return b.stopAt!=null?Math.min(t.cap,b.stopAt):t.autoTarget;
}
function oreSupplyState(t){
 const central=Math.max(0,Number(resources.ore)||0),eligible=new Set();
 let local=0,committedLocal=0,pending=0,committedTransit=0,unbound=0;
 for(const b of buildings){
  if(b.removed)continue;
  const amount=buildingInputStock(b,'ore')||0;
  local+=amount;
  if(smithSupplyEnabled(b)&&t.stock<smithToolGoal(b,t)){
   eligible.add(b);committedLocal+=amount;
  }
 }
 for(const l of groundLots)if(l.kind==='ore'){
  const amount=Math.max(0,Number(l.amount)||0);
  pending+=amount;
  if(!l.dest)unbound+=amount;
  else if(eligible.has(l.dest))committedTransit+=amount;
 }
 const committed=committedLocal+committedTransit;
 return {stock:central+unbound+committed,central,unbound,committedLocal,committedTransit,
  local,pending,physicalStock:central+local+pending,strandedLocal:local-committedLocal,strandedTransit:pending-unbound-committedTransit};
}
function productionTargets(){
 // 唯一基线口径：木柴按已入住住宅热负荷备一季；工具补到自动覆盖+缓冲或指定停产线；矿石备 2 矿/件。
 const firewoodTarget=typeof fuelCoverTarget==='function'?fuelCoverTarget():0;
 const firewoodStock=heatingFuelSupply();
 const pendingTool=pendingGoods('tool'),posts=p2ToolPosts(),cap=p2ToolCap(posts),autoTarget=p2ToolAutoTarget(posts,cap);
 const tools={posts,cap,autoTarget,target:autoTarget,stock:resources.tools+pendingTool,pending:pendingTool,orderDemand:0};
 // 玩家可设置本楼补货线，覆盖自动目标但不能绕过仓容；停用/禁岗的楼不抬高全村上游目标。
 for(const b of buildings)if(smithSupplyEnabled(b))tools.target=Math.max(tools.target,smithToolGoal(b,tools));
 tools.demand=Math.max(0,tools.target-tools.stock);
 const smithRecipe=buildingDefs.blacksmith.recipe;
 const ore={...oreSupplyState(tools),target:tools.demand*smithRecipe.inputs.ore};
 const bakeryStock=typeof readyGrainFood==='function'?readyGrainFood():(Number(resources.foodTypes?.grain)||0)+(Number(resources.foodTypes?.bread)||0);
 const bakeryPending=typeof bakeryPendingBread==='function'?bakeryPendingBread():0;
 const bakeryGoal=typeof bakeryTarget==='function'?bakeryTarget():0;
 return {
  firewood:{stock:firewoodStock,target:firewoodTarget},
  tools,ore,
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
   // 手动停产线沿用全局库存；自动目标使用住宅有效供给。与 jobLimit 共用同一判断。
   if(stockReached(b))return false;
   // 缓存木材已在补料时尊重过预留；没有缓存的旧对象继续按全村可用木材判断。
   if(b.inputs)return buildingWoodReady(b,2);
   return woodPolicy.available()>=2;
  }
  case 'mine':return t.ore.stock+1e-7<(b.stopAt??t.ore.target);
  case 'blacksmith':return t.tools.stock<smithToolGoal(b,t.tools)&&buildingInputReady(b,'ore',buildingDefs.blacksmith.recipe.inputs.ore)&&
   buildingInputReady(b,'wood',buildingDefs.blacksmith.recipe.inputs.wood);
  case 'bakery':
   return t.bakery.stock+t.bakery.pending+1e-7<t.bakery.target&&
    buildingInputReady(b,'flour',buildingDefs.bakery.recipe.inputs.flour)&&
    buildingInputReady(b,'firewood',buildingDefs.bakery.recipe.inputs.firewood)&&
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
   if(stockReached(b))return true;
   if(b.inputs)return false;
   return false;
  }
  case 'mine':return !(t.ore.stock+1e-7<(b.stopAt??t.ore.target));
  case 'blacksmith':
   if(t.tools.stock>=smithToolGoal(b,t.tools))return true;
   return buildingInputReady(b,'ore',buildingDefs.blacksmith.recipe.inputs.ore)===false||buildingInputReady(b,'wood',buildingDefs.blacksmith.recipe.inputs.wood)===false;
  case 'bakery':
   return !(t.bakery.stock+t.bakery.pending+1e-7<t.bakery.target)||
    buildingInputReady(b,'flour',buildingDefs.bakery.recipe.inputs.flour)===false||
    buildingInputReady(b,'firewood',buildingDefs.bakery.recipe.inputs.firewood)===false||
    !bakeryFuelReady(b,t.firewood.target);
  case 'tailor':return !tailorNeedsClothes();
 }
 return false;
}
