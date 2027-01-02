// 产业知识：从各建筑已声明的 recipe（以及作物/原粮加工现有数据）自动构建投入产出关系，
// 并按反向需求推导瓶颈。这里只读世界状态，不执行生产、不修改经济参数、也不构成建筑锁。
const INDUSTRY_GROUPS={
 tools:{id:'tools',label:'工具产业',target:'tools',unit:'件'},
 food:{id:'food',label:'粮食产业',target:'food',unit:'口粮'},
 heating:{id:'heating',label:'供暖产业',target:'firewood',unit:'木柴'},
 clothes:{id:'clothes',label:'服装产业',target:'clothes',unit:'件'},
};
const INDUSTRY_RESOURCE_LABELS={food:'口粮',grain:'原粮',flour:'面粉',bread:'面包',vegetable:'蔬菜',protein:'蛋白',fruit:'水果',wood:'木材',firewood:'木柴',stone:'石料',ore:'铁矿石',tools:'工具',leather:'皮革',clothes:'成衣'};
const INDUSTRY_EDIBLE=new Set(['food','grain','bread','vegetable','protein','fruit']);
function industryRound(v){return Number.isFinite(v)?Math.round(v*100)/100:v;}
function industryResourceLabel(id){return INDUSTRY_RESOURCE_LABELS[id]||id;}
function industryRecipeOf(type){
 const def=buildingDefs[type];if(!def)return null;
 if(type==='plot'||type==='farm'){
  const crop=typeof cropDefinitions!=='undefined'?cropDefinitions[DEFAULT_CROP_ID]:null;
  if(!crop)return null;
  const goods=crop.goods==='rawGrain'?'grain':(crop.foodKind||crop.goods);
  return {inputs:{},outputs:{[goods]:Number(crop.yield)||0}};
 }
 if(!def.recipe)return null;
 return {inputs:{...(def.recipe.inputs||{})},outputs:{...(def.recipe.outputs||{})}};
}
function industryStockOf(key){
 if(key==='tools')return Math.max(0,Number(resources.tools)||0);
 if(key==='ore')return industrialStockTotal('ore');
 if(key==='stone'||key==='wood')return industrialStockTotal(key);
 if(key==='firewood')return typeof heatingFuelSupply==='function'?heatingFuelSupply():Math.max(0,Number(resources.firewood)||0);
 if(key==='food')return Math.max(0,Number(resources.food)||0);
 if(INDUSTRY_EDIBLE.has(key))return Math.max(0,Number(resources.foodTypes?.[key])||0);
 return Math.max(0,Number(resources[key])||0);
}
function industryPendingOf(key){
 try{
  if(key==='tools')return groundLots.reduce((n,l)=>n+((l.kind==='tool'||l.kind==='tools')?Number(l.amount)||0:0),0);
  if(key==='grain')return groundLots.reduce((n,l)=>n+(((l.kind==='food'&&l.foodKind==='grain')||l.kind==='rawGrain')?Number(l.amount)||0:0),0);
  if(key==='bread')return groundLots.reduce((n,l)=>n+((l.kind==='food'&&l.foodKind==='bread')?Number(l.amount)||0:0),0);
  return groundLots.reduce((n,l)=>n+(l.kind===key?Number(l.amount)||0:0),0);
 }catch(e){return 0}
}
function industryResourceSupply(key){
 if(key==='wood'){
  const central=industrialStockTotal('wood'),local=buildingInputTotal('wood'),pending=industryPendingOf('wood');
  const constructionReserved=reservedWood(),playerReserved=woodPolicy.playerReserve(),stock=woodPolicy.available();
  const constructionTransit=buildings.reduce((n,b)=>n+(b.removed?0:Number(b.materialsInTransit)||0),0);
  return {key,stock,central,local,pending,constructionReserved,playerReserved,constructionTransit,physicalStock:central+local+pending+constructionTransit,
   inTransit:pending+constructionTransit,stranded:0};
 }
 if(key==='ore'&&typeof oreSupplyState==='function'&&typeof productionTargets==='function'){
  try{
   const s=oreSupplyState(productionTargets().tools);
   return {key,stock:s.stock,central:s.central,local:s.local,pending:s.pending,physicalStock:s.physicalStock,
    inTransit:s.committedTransit,stranded:s.strandedLocal+s.strandedTransit};
  }catch(e){}
 }
 if(key==='flour'&&typeof p2!=='undefined'&&p2.flour&&typeof p2.flour.total==='function'){
  const total=p2.flour.total(),central=Math.max(0,Number(resources.flour)||0);
  return {key,stock:total,central,local:Math.max(0,total-central),pending:0,physicalStock:total,inTransit:Math.max(0,total-central),stranded:0};
 }
 const central=industryStockOf(key);
 const local=key==='food'||key==='firewood'||key==='tools'||INDUSTRY_EDIBLE.has(key)?0:
  (typeof buildingInputTotal==='function'?buildingInputTotal(key):0);
 const pending=industryPendingOf(key);
 const stock=central+local;
 return {key,stock,central,local,pending,physicalStock:stock+pending,inTransit:pending,stranded:0};
}
function industryToolConsumerTypes(){
 const types=new Set([...(p2.baseProductive||[]),...(p2.pages?.productionTypes||[])]);
 const excluded=typeof P2_NO_TOOL_POST_TYPES!=='undefined'?new Set(P2_NO_TOOL_POST_TYPES):new Set();
 return [...types].filter(t=>buildingDefs[t]&&p2.jobs&&p2.jobs[t]&&!excluded.has(t));
}
function industryProducers(resource){
 const out=[];
 for(const type of Object.keys(buildingDefs)){
  const recipe=industryRecipeOf(type);if(!recipe)continue;
  let amount=0;
  if(resource==='food'){
   for(const [k,v] of Object.entries(recipe.outputs))if(INDUSTRY_EDIBLE.has(k))amount+=Number(v)||0;
  }else{
   amount=Number(recipe.outputs[resource])||0;
  }
  if(amount>0)out.push({type,amount,recipe});
 }
 return out;
}
function industryDemand(spec){
 if(spec.id==='tools'){
  const t=productionTargets().tools;
  return {stock:t.stock,target:t.target,demand:Math.max(0,t.demand)};
 }
 if(spec.id==='heating'){
  const t=productionTargets().firewood;
  return {stock:t.stock,target:t.target,demand:Math.max(0,t.target-t.stock)};
 }
 if(spec.id==='clothes'){
  const target=Math.max(0,villagers.length),pending=(industryPendingOf('clothes')||0);
  const stock=Math.max(0,Number(resources.clothes)||0)+pending;
  return {stock,target,demand:Math.max(0,target-stock)};
 }
 const pop=Math.max(1,villagers.length);
 const target=Math.max(20,typeof gameApiAnnualFoodDemand==='function'?gameApiAnnualFoodDemand(pop):pop*GRAIN_PROCESS.annualFoodPerPop);
 const stock=Math.max(0,Number(resources.food)||0);
 return {stock,target,demand:Math.max(0,target-stock)};
}
function industryGraph(){
 const types=Object.keys(buildingDefs).filter(t=>industryRecipeOf(t));
 const resources=new Set(['tools','ore','wood','food','grain','flour','bread','firewood','leather','clothes','stone']);
 const nodes=[],edges=[];
 for(const type of types){
  const recipe=industryRecipeOf(type);
  const list=buildings.filter(b=>b&&!b.removed&&b.type===type);
  nodes.push({id:type,label:buildingDefs[type].label,jobs:buildingDefs[type].jobs||0,
   built:list.filter(b=>b.progress>=1).length,pending:list.filter(b=>b.progress<1).length,
   active:list.filter(b=>b.progress>=1&&b.active!==false).length,recipe});
  for(const [res,qty] of Object.entries(recipe.inputs)){resources.add(res);edges.push({from:res,to:type,kind:'input',qty:industryRound(qty)});}
  for(const [res,qty] of Object.entries(recipe.outputs)){resources.add(res);edges.push({from:type,to:res,kind:'output',qty:industryRound(qty)});}
 }
 for(const type of industryToolConsumerTypes()){
  resources.add('tools');
  edges.push({from:'tools',to:type,kind:'tool_use',qty:industryRound(1/(P2_TOOL_WEAR_LIMIT||40)),wearLimit:P2_TOOL_WEAR_LIMIT||40});
 }
 const resourceNodes=[...resources].sort().map(id=>{
  const supply=industryResourceSupply(id);
  return {id,label:industryResourceLabel(id),edible:INDUSTRY_EDIBLE.has(id),stock:industryRound(supply.stock),physicalStock:industryRound(supply.physicalStock)};
 });
 return {time:industryRound(typeof gameTime==='number'?gameTime:0),groups:Object.values(INDUSTRY_GROUPS).map(g=>({...g})),
  resources:resourceNodes,buildings:nodes,edges,cycles:industryFindCycles()};
}
function industryFindCycles(){
 const cycles=[],seen=new Set(),consumers=new Set(industryToolConsumerTypes());
 function visit(resource,path){
  if(path.includes(resource)){
   const start=path.indexOf(resource),cycle=[...path.slice(start),resource],key=cycle.join('>');
   if(!seen.has(key)){seen.add(key);cycles.push(cycle);}
   return;
  }
  if(path.length>8)return;
  const next=[...path,resource];
  for(const producer of industryProducers(resource)){
   for(const input of Object.keys(producer.recipe.inputs))visit(input,next);
   if(consumers.has(producer.type))visit('tools',next);
  }
 }
 for(const g of Object.values(INDUSTRY_GROUPS))visit(g.target,[]);
 return cycles;
}
function industryInfer(groupId='tools'){
 const spec=INDUSTRY_GROUPS[groupId];
 if(!spec)return {ok:false,error:`未知产业组：${groupId}`,code:'badArguments'};
 const d=industryDemand(spec);
 const result={ok:true,group:spec.id,label:spec.label,resource:spec.target,resourceLabel:industryResourceLabel(spec.target),unit:spec.unit,
  stock:industryRound(d.stock),target:industryRound(d.target),demand:industryRound(d.demand),sufficient:d.demand<=1e-7,
  status:'sufficient',bottlenecks:[],recommendations:[],satisfied:[],cycles:[],summary:''};
 if(result.sufficient){
  result.summary=`${spec.label}库存 ${result.stock}/${result.target} 已达目标，不重复推荐扩建。`;
  return result;
 }
 const ctx={bottlenecks:[],recommendations:[],satisfied:[],cycles:[],seenIssues:new Set(),seenRecs:new Set(),seenCycles:new Set()};
 const addIssue=issue=>{
  const key=[issue.kind,issue.resource||'',issue.building||''].join('|');
  if(ctx.seenIssues.has(key))return;ctx.seenIssues.add(key);ctx.bottlenecks.push(issue);
 };
 const addRec=rec=>{
  const key=[rec.kind,rec.resource||'',rec.building||''].join('|');
  if(ctx.seenRecs.has(key))return;ctx.seenRecs.add(key);ctx.recommendations.push(rec);
 };
 const addCycle=(cycle,via)=>{
  const key=cycle.join('>');if(ctx.seenCycles.has(key))return;ctx.seenCycles.add(key);
  ctx.cycles.push({path:cycle,via});
 };
 const toolConsumers=industryToolConsumerTypes();
 function analyzeProducerInputs(producer,amountNeeded,path){
  const per=Number(producer.amount)||0;
  const batches=Math.max(1,Math.ceil(amountNeeded/per-1e-9));
  for(const [res,qty] of Object.entries(producer.recipe.inputs||{})){
   analyzeResource(res,Number(qty)*batches,path,producer.type);
  }
  if(toolConsumers.includes(producer.type))analyzeResource('tools',Math.max(0.025,batches/(P2_TOOL_WEAR_LIMIT||40)),path,producer.type);
 }
 function analyzeResource(resource,amount,path,via){
  if(!(amount>1e-9))return;
  if(path.includes(resource)){addCycle([...path,resource],via);return;}
  const next=[...path,resource];
  const supply=industryResourceSupply(resource);
  if(supply.stock+1e-9>=amount){
   ctx.satisfied.push({resource,required:industryRound(amount),stock:industryRound(supply.stock),via:via||null});
   return;
  }
  if(resource==='wood'&&supply.stock+1e-9<amount&&supply.physicalStock+1e-9>=amount&&(supply.constructionReserved+supply.playerReserved+supply.local+supply.constructionTransit)>0){
   const message='木材实体 '+industryRound(supply.physicalStock)+'，可支用 '+industryRound(supply.stock)+'，施工/玩家预留 '+industryRound(supply.constructionReserved+supply.playerReserved)+'，楼内 '+industryRound(supply.local)+'，工地在途 '+industryRound(supply.constructionTransit)+'，其他待运 '+industryRound(supply.pending)+'。不能把已承诺库存直接用于新订单。';
   addIssue({kind:'committed_stock',resource,building:via||null,required:industryRound(amount),stock:industryRound(supply.stock),physicalStock:industryRound(supply.physicalStock),message});
   return;
  }
  if(supply.physicalStock+1e-9>=amount){
   const issue={kind:'in_transit',resource,building:via||null,required:industryRound(amount),stock:industryRound(supply.stock),physicalStock:industryRound(supply.physicalStock),
    message:`${industryResourceLabel(resource)}已有库存 ${industryRound(supply.physicalStock)}，但仅 ${industryRound(supply.stock)} 已送达可用，需求 ${industryRound(amount)}。`};
   addIssue(issue);addRec({kind:'deliver',resource,building:via||null,reason:issue.message});return;
  }
  const producers=industryProducers(resource);
  if(!producers.length){
   addIssue({kind:'raw_shortage',resource,building:via||null,required:industryRound(amount),stock:industryRound(supply.stock),
    message:`${industryResourceLabel(resource)}库存 ${industryRound(supply.stock)} 低于需求 ${industryRound(amount)}，且没有已知生产建筑。`});
   return;
  }
  const withBuildings=producers.map(p=>({producer:p,list:buildings.filter(b=>b&&!b.removed&&b.type===p.type)}));
  const chosen=withBuildings.find(x=>x.list.some(b=>b.progress>=1))||withBuildings.find(x=>x.list.some(b=>b.progress<1))||withBuildings[0];
  const producer=chosen.producer,list=chosen.list,completed=list.filter(b=>b.progress>=1),pending=list.filter(b=>b.progress<1);
  const label=buildingDefs[producer.type]?.label||producer.type;
  if(!completed.length&&!pending.length){
   const message=`缺少生产${industryResourceLabel(resource)}的建筑：${label}。`;
   addIssue({kind:'building_missing',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),message});
   addRec({kind:'build',resource,building:producer.type,reason:message});
   addIssue({kind:'raw_shortage',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),
    message:`${industryResourceLabel(resource)}库存 ${industryRound(supply.stock)} 低于需求 ${industryRound(amount)}。`});
   analyzeProducerInputs(producer,amount,next);return;
  }
  if(!completed.length&&pending.length){
   const message=`${label}正在建设，尚未形成产能。`;
   addIssue({kind:'building_pending',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),message});
   addIssue({kind:'raw_shortage',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),
    message:`${industryResourceLabel(resource)}库存 ${industryRound(supply.stock)} 低于需求 ${industryRound(amount)}。`});
   analyzeProducerInputs(producer,amount,next);return;
  }
  const active=completed.filter(b=>b.active!==false);
  if(!active.length){
   const message=`${label}已停用，不能补充${industryResourceLabel(resource)}。`;
   addIssue({kind:'target_limit',resource,building:producer.type,message});
   addRec({kind:'enable',resource,building:producer.type,reason:message});
   return;
  }
  let slots=0,workers=0,maxSlots=0,targetBlocked=0;
  for(const b of active){
   let limit;try{limit=typeof jobLimit==='function'?jobLimit(b):(typeof maxJobs==='function'?maxJobs(b):buildingDefs[b.type].jobs||0)}catch(e){limit=typeof maxJobs==='function'?maxJobs(b)||0:0}
   limit=Math.max(0,Number(limit)||0);
   maxSlots+=Math.max(0,typeof maxJobs==='function'?maxJobs(b)||0:(buildingDefs[b.type].jobs||0));
   if(limit<=0){
    let why='input';try{why=typeof productionStockStopped==='function'&&productionStockStopped(b)?'target':(b.active===false?'disabled':'input')}catch(e){}
    if(why==='target')targetBlocked++;
    continue;
   }
   slots+=limit;workers+=((b.workers||[]).length);
  }
  if(maxSlots<=0){
   addIssue({kind:'target_limit',resource,building:producer.type,message:`${label}没有可用岗位编制。`});
   addRec({kind:'target_limit',resource,building:producer.type,reason:`${label}没有可用岗位编制。`});
   return;
  }
  if(slots<=0){
   if(targetBlocked>=active.length){
    const message=`${label}受当前生产目标或停产线限制，岗位暂不开放。`;
    addIssue({kind:'target_limit',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),message});
    addRec({kind:'adjust_target',resource,building:producer.type,reason:message});
    return;
   }
   const before=ctx.bottlenecks.length;
   analyzeProducerInputs(producer,amount,next);
   if(ctx.bottlenecks.length===before){
    for(const key of Object.keys(producer.recipe.inputs||{})){
     const local=typeof buildingInputTotal==='function'?buildingInputTotal(key):0;
     if(local>=Number(producer.recipe.inputs[key])||local<0)continue;
     const message=`${label}机内${industryResourceLabel(key)}尚未到料（全村可用 ${industryRound(industryResourceSupply(key).stock)}）。`;
     addIssue({kind:'in_transit',resource:key,building:producer.type,required:industryRound(producer.recipe.inputs[key]),stock:industryRound(industryResourceSupply(key).stock),message});
     addRec({kind:'deliver',resource:key,building:producer.type,reason:message});
     break;
    }
   }
   return;
  }
  if(workers<=0){
   const message=`${label}已建成但缺少工人（可用岗位 ${slots}）。`;
   addIssue({kind:'worker_shortage',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),workers:0,slots,message});
   addRec({kind:'staff',resource,building:producer.type,slots,reason:message});
  }
  addIssue({kind:'raw_shortage',resource,building:producer.type,required:industryRound(amount),stock:industryRound(supply.stock),
   message:`${industryResourceLabel(resource)}库存 ${industryRound(supply.stock)} 低于需求 ${industryRound(amount)}。`});
  if(workers>0){
   const missing=Math.max(0,amount-supply.stock),capacityPerCycle=workers*producer.amount;
   if(capacityPerCycle+1e-9<missing){
    const message=`${label}在岗 ${workers} 人，每周期最多补 ${industryRound(capacityPerCycle)} ${industryResourceLabel(resource)}，低于缺口 ${industryRound(missing)}。`;
    addIssue({kind:'capacity_shortage',resource,building:producer.type,required:industryRound(missing),capacityPerCycle:industryRound(capacityPerCycle),workers,message});
    addRec({kind:'expand',resource,building:producer.type,reason:message});
   }
  }
  analyzeProducerInputs(producer,amount,next);
 }
 analyzeResource(spec.target,d.demand,[]);
 const primary=ctx.bottlenecks.find(b=>b.kind!=='raw_shortage'||b.resource!==spec.target)||ctx.bottlenecks[0]||null;
 result.primary=primary;
 result.bottlenecks=primary?[primary,...ctx.bottlenecks.filter(b=>b!==primary)]:[];
 result.recommendations=ctx.recommendations;result.satisfied=ctx.satisfied;result.cycles=ctx.cycles;
 result.status=primary?.kind||'producing';
 result.summary=result.bottlenecks.length
  ? `${spec.label}缺口 ${result.demand}：${result.bottlenecks.map(b=>b.message).slice(0,3).join('；')}`
  : `${spec.label}库存 ${result.stock}/${result.target} 暂未达目标，但现有岗位与原料正在补产。`;
 return result;
}

// 工具产业经济知识（只读）：把 τ=9 连续工时磨损的机制恒等式、受控生产链成本、
// 分料架升级对比和合法经营阶梯观察，直接暴露给 AI 玩家与经营面板。
// 数值来源：docs/tool-economics-l0.md / experiments/fixtures/tool-economics-l0/results.json；
// 这里只提供知识查询，不修改资源、岗位、价格或生产规则。
function industryToolEconomics(){
 const durability=Number(P2_TOOL_WEAR_LIMIT)||40;
 const wearSecondsPerPoint=Number(P2_TOOL_WEAR_SECONDS_PER_POINT)||9;
 const noToolMult=Number(P2_NO_TOOL_MULT)||0.6;
 const grossSaved=(1/noToolMult-1)*durability*wearSecondsPerPoint;
 const r=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
 const methods=[
  {id:'pro_normal',label:'普通铁匠铺',activePerNetToolSec:55.30,evidence:'controlled-chain-6-tools'},
  {id:'pro_sortingRack',label:'分料架铁匠铺',activePerNetToolSec:53.11,evidence:'controlled-chain-6-tools'},
  {id:'manual_T45',label:'议事厅手工 T45',activePerNetToolSec:63.96,evidence:'controlled-chain-estimate'},
  {id:'manual_T60',label:'议事厅手工 T60',activePerNetToolSec:85.54,evidence:'controlled-chain-estimate'}
 ].map(m=>({...m,theoreticalGrossSavedSec:r(grossSaved),netSavedSec:r(grossSaved-m.activePerNetToolSec),laborReturnRatio:r(grossSaved/m.activePerNetToolSec)}));
 const sortingRack={
  target6Tools:{activeDeltaPerToolSec:2.19,firstToolDelaySec:3.67},
  target18Tools:{activeDeltaPerToolSec:0.22,firstToolDelaySec:null},
  upgradeLaborSec:29.3,upfrontStone:2,
  annualLaborSavedSecByPop:[{pop:10,toolsPerYear:3,laborSavedSec:r(2.19*3)},{pop:30,toolsPerYear:5,laborSavedSec:r(2.19*5)},{pop:50,toolsPerYear:6.33,laborSavedSec:r(2.19*6.33)}],
  paybackYearsLaborOnlyByPop:[{pop:10,years:4.46},{pop:30,years:2.68},{pop:50,years:2.11}],
  verdict:'weak_standalone_upgrade',
  note:'6 件受控链每件省 2.19 秒；18 件批量降至约 0.22 秒/件。仅计升级人力、未计 2 石料机会成本与首件延迟时，P50 回收仍约 2.1 年。'
 };
 const ladder5y={
  seeds:[11,37,7],years:5,
  pro:{firstToolSec:[1608,1339,1519],deliveredTools:[11,14,15],finalPop:[8,8,8],blacksmithProduction:r((89.5+25.9)/3,1),blacksmithInputHaul:r(85.9/3,1),blacksmithTransportHaul:r(40.8/3,1),note:'黑匠铺第 3.7–4.5 年才出首件工具；5 年每世界黑匠作业/行走/输入与成品搬运合计约 242 人秒，岗位长期低负荷。'},
  manual:{firstToolSec:[438,443,446],deliveredTools:[17,17,15],finalPop:[5,5,5],hallWork:r(814.8/3,1),inputHallHaul:r(42.4/3,1),note:'零库存开局先保首冬，约 360 秒后才用议事厅余料做手工工具；食物短缺与无工具基线相同。'},
  none:{deliveredTools:[0,0,0],finalPop:[5,5,5],note:'不生产工具，食物短缺 17.47 秒/3 种子均值，供木柴 0 短缺。'},
  caveats:['L2 为固定 5 居民/目标人口 8 的 5 年受控经营，不等于所有玩家布局','食物短缺为零库存开局首年固有基线，不代表工具使食物恶化','手工 T45 是实验补丁口径，未作为正式规则迁移']
 };
 return {
  kind:'tool-economics-knowledge',group:'tools',time:r(typeof gameTime==='number'?gameTime:0),
  model:{wearSecondsPerPoint,durability,noToolMult,efficiencyFormula:'0.6+0.4c',wearFormula:'dW/dt=c/9',grossSavedSecPerTool:r(grossSaved),wearSavedSecPerPoint:r(grossSaved/durability)},
  methods,sortingRack,ladder5y,
  live:typeof gameApiToolsStats==='function'?gameApiToolsStats():null,
  note:'知识只读；methods 与 ladder5y 来自受控实验，live 为当前世界实时观测。'
 };
}
