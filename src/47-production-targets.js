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
 return memoDispatchRead('oreSupplyState:'+(t?.stock??'')+'|'+(t?.cap??'')+'|'+(t?.autoTarget??'')+'|'+(t?.target??''),()=>{
 const central=Math.max(0,Number(resources.ore)||0),warehouse=industrialWarehouseTotal('ore'),eligible=new Set();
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
 return {stock:central+warehouse+unbound+committed,central,unbound,committedLocal,committedTransit,
  local,pending,physicalStock:central+warehouse+local+pending,strandedLocal:local-committedLocal,strandedTransit:pending-unbound-committedTransit};
 });
}
function productionToolTarget(){
 return memoDispatchRead('productionToolTarget',()=>{
 const pendingTool=pendingGoods('tool'),posts=p2ToolPosts(),cap=p2ToolCap(posts),autoTarget=p2ToolAutoTarget(posts,cap);
 const tools={posts,cap,autoTarget,target:autoTarget,stock:resources.tools+pendingTool,pending:pendingTool,orderDemand:0};
 // 玩家可设置本楼补货线，覆盖自动目标但不能绕过仓容；停用/禁岗的楼不抬高全村上游目标。
 for(const b of buildings)if(smithSupplyEnabled(b))tools.target=Math.max(tools.target,smithToolGoal(b,tools));
 tools.demand=Math.max(0,tools.target-tools.stock);
 return tools;
 });
}
function productionFirewoodTarget(){
 return memoDispatchRead('productionFirewoodTarget',()=>{
 const target=typeof fuelReserveGate==='function'?fuelReserveGate():(typeof fuelCoverTarget==='function'?fuelCoverTarget():0);
 return {stock:heatingFuelSupply(),target};
 });
}
function productionBakeryTarget(){
 return memoDispatchRead('productionBakeryTarget',()=>{
 const stock=typeof readyGrainFood==='function'?readyGrainFood():(Number(resources.foodTypes?.grain)||0)+(Number(resources.foodTypes?.bread)||0);
 const pending=typeof bakeryPendingBread==='function'?bakeryPendingBread():0;
 const target=typeof bakeryTarget==='function'?bakeryTarget():0;
 return {stock,pending,target,flour:p2.flour.total(),bread:Math.max(0,Number(resources.foodTypes?.bread)||0)};
 });
}
// Default is the identical full public view. A scheduler can request only
// the subsystem it reads and share that projection inside ONE read-only
// enumeration. Never retain a query across assigning, reserving or a tick.
function productionTargets(part='all',query=null){
 const get=(key,read)=>query?(query[key]??=read()):read();
 if(part==='firewood')return {firewood:get('firewood',productionFirewoodTarget)};
 if(part==='bakery')return {bakery:get('bakery',productionBakeryTarget)};
 const firewood=part==='all'?get('firewood',productionFirewoodTarget):null;
 const tools=get('tools',productionToolTarget);
 if(part==='tools')return {tools};
 const ore=get('ore',()=>({...oreSupplyState(tools),target:tools.demand*buildingDefs.blacksmith.recipe.inputs.ore}));
 if(part==='ore')return {tools,ore};
 return {firewood,tools,ore,bakery:get('bakery',productionBakeryTarget)};
}
// 现有工人退岗的条件也会阻止新派工。只有两项是开工前的额外要求：
// 劈柴场要有本批木材，面包房要有可接收本批成品的仓位。这两项不属于批次结束时的退岗判据。
function productionJobOpen(b,v,query=null){
 if(productionJobStopped(b,query))return false;
 if(b.type==='woodcutter'){
  const need=buildingDefs.woodcutter.recipe.inputs.wood;
  return b.inputs?buildingWoodReady(b,need):woodPolicy.available()>=need;
 }
 return b.type!=='bakery'||bakeryHasFoodRoom();
}
function productionJobStopped(b,query=null){
 if(buildingOutputFull(b))return true;
 switch(b.type){
  // 与编制上限 jobLimit 共用自动/手动停产线；劈柴和裁缝不需要扫描全村的矿冶与面包需求。
  case 'woodcutter':case 'mine':case 'stonePit':return stockReached(b,null,query);
  case 'blacksmith':{
   const {ore,wood}=buildingDefs.blacksmith.recipe.inputs;
   return stockReached(b,null,query)||!buildingInputReady(b,'ore',ore)||!buildingInputReady(b,'wood',wood);
  }
  case 'bakery':{
   const t=productionTargets('bakery',query),{flour,firewood}=buildingDefs.bakery.recipe.inputs;
   return !(t.bakery.stock+t.bakery.pending+1e-7<t.bakery.target)||
    !buildingInputReady(b,'flour',flour)||!buildingInputReady(b,'firewood',firewood)||
    !bakeryFuelReady(b,productionTargets('firewood',query).firewood.target);
  }
  case 'tailor':return !tailorNeedsClothes();
  default:return false;
 }
}
