// 统一游戏命令接口（Game API）：浏览器、CLI 与自动化都只通过这里观察世界、查询合法行动、
// 执行真实玩家动作与解释阻塞原因；不新增规则、不复制数值、不提供绕过成本的捷径。
// 动作实现全部调用现有 UI/模拟入口（placeBuilding、demolishSelected、adjustStaff、changeRoleCap 等）。
const GAME_API_VERSION=1;
const GAME_API_DT=0.05;

function gameApiRound(v,digits=2){
 const p=Math.pow(10,digits);
 return Math.round((Number(v)||0)*p)/p;
}
function gameApiBuilding(id){
 const n=Number(id);
 return buildings.find(b=>b&&!b.removed&&b.id===n)||null;
}
function gameApiBuildingType(){
 return [...new Set((p2.pages?.newBuild||[]).map(r=>r[0]).filter(t=>buildingDefs[t]))];
}
function gameApiCatalog(){
 const order=['gather','woodcutter','house','plot','lumber','stonePit','hunting','hunter','granary','mill','watch','barn','stoneHouse','tailor','mine','blacksmith','market','tradingPost','dorm','bakery','school','farm'];
 const types=gameApiBuildingType();
 return [...new Set([...order.filter(t=>types.includes(t)),...types])];
}
function gameApiSites(type,limit=5){
 const existing=buildings.filter(b=>b&&!b.removed&&b.type===type);
 const all=[],seen=new Set();
 for(const t of grid){
  if(!t||t.type==='water'||t.build)continue;
  const x=Math.round(t.wx),z=Math.round(t.wz),k=x+','+z;
  if(seen.has(k))continue;seen.add(k);
  for(const rot of [0,1,2,3]){
   if(canPlace(type,x,z,rot)){
    const dist=Math.hypot(x-depotCenter.x,z-depotCenter.z);
    const adj=type==='plot'?existing.reduce((n,b)=>n+(Math.abs(b.x-x)+Math.abs(b.z-z)===1?1:0),0):0;
    all.push({s:[x,z,rot],score:(type==='plot'?-adj*1000:0)+dist});
    break;
   }
  }
 }
 all.sort((a,b)=>a.score-b.score||a.s[0]-b.s[0]||a.s[1]-b.s[1]);
 return all.slice(0,limit).map(o=>o.s);
}
function gameApiSiteCount(type,limit=9999){
 const out=[],seen=new Set();
 for(const t of grid){
  if(!t||t.type==='water'||t.build)continue;
  const x=Math.round(t.wx),z=Math.round(t.wz),k=x+','+z;
  if(seen.has(k))continue;seen.add(k);
  for(const rot of [0,1,2,3]){
   if(canPlace(type,x,z,rot)){out.push([x,z,rot]);break}
  }
  if(out.length>=limit)return out.length;
 }
 return out.length;
}
function gameApiAnnualFoodDemand(pop=villagers.length){
 return Math.max(0,pop)*FARM_SEASON_SECONDS*(3*GRAIN_PROCESS.rationRateOther+GRAIN_PROCESS.rationRateWinter);
}
function gameApiProductionWindow(){
 if(!ledger.length)return null;
 const a=ledger[0],z=ledger[ledger.length-1],dt=z.time-a.time;
 if(!(dt>0))return null;
 const keys=new Set([...Object.keys(a.received||{}),...Object.keys(z.received||{})]);
 const receivedPerYear={};
 for(const k of keys){
  const d=(Number(z.received[k])||0)-(Number(a.received[k])||0);
  if(Math.abs(d)>1e-9)receivedPerYear[k]=d/dt*FARM_SEASON_SECONDS*4;
 }
 return {windowSeconds:dt,deliveredPerYear:receivedPerYear,windowStart:roundMaybe(a.time),windowEnd:roundMaybe(z.time)};
}
function roundMaybe(v){return Number.isFinite(v)?gameApiRound(v,1):v;}
function gameApiStorageStats(){
 const food=Number(resources.food)||0,flour=Number(resources.flour)||0;
 const inBuildings=typeof buildingInputTotal==='function'?buildingInputTotal('flour'):0;
 const inMills=typeof millGrainTotal==='function'?millGrainTotal():0;
 const used=food+flour+inBuildings+inMills;
 const cap=foodCap();
 return {food:gameApiRound(food,2),flour:gameApiRound(flour,2),flourCached:gameApiRound(inBuildings,2),millGrain:gameApiRound(inMills,2),used:gameApiRound(used,2),cap:gameApiRound(cap,2),utilization:cap>0?gameApiRound(used/cap,3):0};
}
function gameApiBuildSequence(){
 if(typeof buildSeqState!=='function')return null;
 const s=buildSeqState();
 return {active:buildSeqActive(),index:s.index,id:s.def.id,name:s.def.name,unlocked:[...s.unlocked],next:s.next?{id:s.next.id,name:s.next.name,unlocks:[...s.next.unlocks]}:null,progress:s.progress};
}
function gameApiEvents(limit=12){
 const arr=Array.isArray(resources.eventLog)?resources.eventLog:[];
 return arr.slice(-limit).map(e=>({t:roundMaybe(e.t),year:e.year,season:e.season,type:e.type,cause:e.cause,pop:e.pop,food:e.food,firewood:e.firewood,health:e.health,happiness:e.happiness,amount:e.amount}));
}
function gameApiToolsStats(){
 const posts=typeof p2ToolPosts==='function'?p2ToolPosts():0;
 const count=Number(resources.tools)||0;
 const cap=typeof p2ToolCap==='function'?p2ToolCap():30;
 const mult=typeof p2ToolMult==='function'?p2ToolMult():1;
 return {stock:gameApiRound(count,2),posts,cap,coverage:posts>0?gameApiRound(Math.min(1,count/posts),3):1,mult:gameApiRound(mult,3),toolWear:gameApiRound(resources.toolWear||0,1),wearPerTool:p2ToolWearLimit(),wearRemainingToLoss:Math.max(0,p2ToolWearLimit()-(resources.toolWear||0))};
}
function p2ToolWearLimit(){return typeof P2_TOOL_WEAR_LIMIT==='number'?P2_TOOL_WEAR_LIMIT:40;}
function gameApiLaborStats(){
 const buckets=typeof laborBuckets==='function'?laborBuckets():{working:0,traveling:0,idle:0,settling:0};
 const ready=villagers.filter(v=>readyWorker(v)).length;
 const staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type));
 return {total:villagers.length,ready,working:buckets.working,traveling:buckets.traveling,idle:buckets.idle,settling:buckets.settling,
  assigned:villagers.filter(v=>primaryPost(v)).length,planned:staffed.reduce((n,b)=>n+(jobLimit(b)||0),0),
  buildingsWithOpenJobs:staffed.filter(b=>jobLimit(b)>0&&primaryCrew(b).length<jobLimit(b)).map(b=>b.id)};
}
function gameApiBuildingBlockers(b){
 const out=[];
 if(!b||b.removed)return [{code:'removed',text:'建筑已不存在'}];
 if(b.progress<1){
  const left=typeof remainingWood==='function'?remainingWood(b):0;
  const obstacles=(b.obstacles||[]).length;
  const clearLeft=Math.max(0,obstacles-(b.obstacleIndex||0));
  if(clearLeft>0)out.push({code:'clearing',text:`施工前需清理占地障碍 ${obstacles-(b.obstacleIndex||0)} 处`});
  if(left>1e-6){
   const avail=typeof woodPolicy!=='undefined'&&woodPolicy.available?woodPolicy.available():resources.wood;
   if(avail+1e-6<left)out.push({code:'materials',text:`施工木材还差 ${Math.ceil(left-avail)}（需 ${left}，可用 ${gameApiRound(avail,1)}）`});
   else if(!(b.deliveryWorkers?.length)&&!(b.materialsInTransit>0))out.push({code:'waitingDelivery',text:`等待搬运工配送木材（尚需 ${left}）`});
  }
  if(b.active===false)out.push({code:'paused',text:'工地已暂停'});
  if(!b.workers?.length)out.push({code:'waitingWorker',text:'等待施工人员'});
  return out;
 }
 if(b.active===false)out.push({code:'paused',text:'建筑已暂停'});
 if(p2.isProductive(b.type)){
  if(stockReached(b))out.push({code:'stockReached',text:`库存达到停产线（${buildingDefs[b.type].label}）`});
  if(typeof buildingOutputFull==='function'&&buildingOutputFull(b))out.push({code:'outputFull',text:'建筑周围未认领成品已达上限，等待搬运'});
  if(b.type==='mill'&&flourBufferTarget()<=0)out.push({code:'noFlourDemand',text:'没有启用中的面包房需要面粉'});
  if(b.type==='mill'&&flourBufferTarget()>0&&!(b.millGrain>0)&&millableGrain()<=0)out.push({code:'noMillableGrain',text:'原粮不足以在保留即食安全储备后继续磨粉'});
  if(b.type==='mill'&&flourBufferTarget()>0&&flourCommitted()>=flourBufferTarget()-1e-9)out.push({code:'flourBufferFull',text:'面粉缓冲已满足'});
  if(b.type==='hall'&&flourBufferTarget()<=0)out.push({code:'noFlourDemand',text:'没有启用中的面包房需要面粉，手磨待命'});
  if(b.type!=='mill'&&b.type!=='hall'&&typeof buildingHasInputBuffer==='function'&&buildingHasInputBuffer(b)&&b.inputs){
   for(const e of buildingInputEntries(b.type)){
    if(!buildingInputReady(b,e.key,e.need)){
     const local=buildingInputStock(b,e.key),global=resources[e.key]??0;
     out.push({code:'missingInput',key:e.key,text:`缺少${e.label}（本楼 ${gameApiRound(local,1)}/${e.need}，全村 ${gameApiRound(global,1)}）`});
    }
   }
  }
  if(isField(b)){
   const plots=fieldGroup(b);
   if(plots.length&&plots.every(p=>p.fallow))out.push({code:'fallow',text:'整片田区处于休耕'});
  }
  const limit=b.staffLimit??maxJobs(b);
  if((b.active!==false)&&limit<=0)out.push({code:'noStaffLimit',text:'本楼岗位上限为 0'});
  else if(isField(b)&&!b.manual&&maxJobs(b)<=0)out.push({code:'seasonIdle',text:'当前季节农田不需要农职'});
 }
 if(b.type==='lumber'){
  const fo=forestOptions(b);
  if(!fo.cut&&!fo.plant)out.push({code:'forestOff',text:'采伐与种植均已关闭'});
 }
 if(typeof p2.isProductive==='function'&&p2.isProductive(b.type)&&b.progress>=1&&b.active!==false&&jobLimit(b)>0){
  const crew=primaryCrew(b).length;
  if(crew<=0)out.push({code:'waitingWorkers',text:'岗位已开放但暂无居民在岗'});
 }
 return out;
}
function gameApiBuildingSummary(b){
 const head=b.region?.[0]??b;
 const crew=primaryCrew(b).length;
 const max=typeof maxJobs==='function'?maxJobs(head):(buildingDefs[b.type]?.jobs||0);
 const job=b.progress>=1&&typeof jobLimit==='function'?jobLimit(head):0;
 const o={id:b.id,type:b.type,label:buildingDefs[b.type]?.label||b.type,x:b.x,z:b.z,rot:b.rot,progress:gameApiRound(b.progress,3),complete:b.progress>=1,active:b.active!==false,priority:b.priority||1,
  staffLimit:b.staffLimit??max,maxJobs:max,jobLimit:job,crew,productive:!!p2.isProductive(b.type),status:siteStatus(b)};
 if(isField(b)){const plots=fieldGroup(b);o.isField=true;o.fieldCells=plots.map(p=>({id:p.id,x:p.x,z:p.z,fallow:!!p.fallow,crop:fieldCropId(p),sown:(p.sown||[]).filter(Boolean).length}));o.crop=fieldCropId(b);o.fallow=plots.every(p=>p.fallow);o.manual=!!b.manual;}
 if(b.type==='lumber'){const fo=forestOptions(b);o.forestCut=!!fo.cut;o.forestPlant=!!fo.plant;o.plantSpecies=b.plantSpecies||'oak';}
 if(b.materialsRequired){o.materials={required:b.materialsRequired,delivered:b.materialsDelivered||0,inTransit:b.materialsInTransit||0,remaining:remainingWood(b)};}
 if(b.stopAt!==undefined)o.stopAt=b.stopAt;
 else if(siteStockKey&&siteStockKey(b.type)!=null)o.stopAt=null;
 return o;
}
function gameApiObserve(){
 const pop=villagers.length;
 const fuelTarget=fuelCoverTarget();
 const fuelStock=typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood||0);
 const outlook=foodOutlook();
 const horizon=foodHorizon();
 const storage=gameApiStorageStats();
 const labor=gameApiLaborStats();
 const tools=gameApiToolsStats();
 const growth=typeof growthBlockReason==='function'?growthBlockReason():{code:'unknown',text:''};
 return {
  version:GAME_API_VERSION,
  time:gameApiRound(gameTime,2),year,season:['春','夏','秋','冬'][seasonIndex],seasonIndex,seasonTime:gameApiRound(seasonTime,2),
  population:{count:pop,cap:popCap(),ready:labor.ready,health:gameApiRound(resources.health??85,1),happiness:gameApiRound(resources.happiness??85,1),growthBlock:growth},
  resources:{food:gameApiRound(resources.food,2),grain:gameApiRound(totalGrain(),2),flour:gameApiRound(totalFlour(),2),bread:gameApiRound(resources.foodTypes?.bread||0,2),wood:gameApiRound(resources.wood,2),stone:gameApiRound(resources.stone,2),firewood:gameApiRound(resources.firewood||0,2),tools:gameApiRound(resources.tools,2),ore:gameApiRound(resources.ore||0,2),leather:gameApiRound(resources.leather||0,2),clothes:gameApiRound(resources.clothes||0,2)},
  needs:{annualFoodDemand:gameApiRound(gameApiAnnualFoodDemand(pop),2),foodCoverageSeconds:Number.isFinite(horizon.seconds)?gameApiRound(horizon.seconds,1):null,
   foodOutlook:{safe:outlook.safe,short:outlook.short,horizon:gameApiRound(outlook.horizon,1),minStock:gameApiRound(outlook.minStock,2),expectedEdible:gameApiRound(outlook.expectedEdible,2),nextArrival:Number.isFinite(outlook.nextArrival)?gameApiRound(outlook.nextArrival,1):null}},
  firewood:{global:gameApiRound(resources.firewood||0,2),housingStock:gameApiRound(fuelStock,2),winterTarget:gameApiRound(fuelTarget,2),coverage:fuelTarget>0?gameApiRound(fuelStock/fuelTarget,3):1,shortfall:gameApiRound(Math.max(0,fuelTarget-fuelStock),2)},
  tools,
  storage,
  labor,
  production:{observed:gameApiProductionWindow(),targets:typeof productionTargets==='function'?productionTargets():null},
  buildSequence:gameApiBuildSequence(),
  buildings:buildings.filter(b=>b&&!b.removed).map(gameApiBuildingSummary),
  events:gameApiEvents(),
 };
}
function gameApiDemolishReason(b){
 if(!b)return '建筑不存在';
 if(b.type==='hall')return '议事厅不能拆除';
 if(b.type==='house'&&b.progress>=1&&b.active!==false&&popCap()-HOUSE_BEDS<villagers.length)return '这栋民居里还住着居民（先建好另一栋民居腾出容量）';
 if((b.type==='granary'||b.type==='barn')&&b.progress===1&&storedFood(b)+storedFlour(b)>1e-6)return b.type==='barn'?'仓库仍有库存':'粮仓仍有库存';
 return '';
}
function gameApiBuildingActionDescriptors(b){
 const out=[];
 const paused=b.active===false;
 const pausedReason=b.type==='house'&&b.progress>=1&&!paused&&popCap()-HOUSE_BEDS<villagers.length?'剩余床位不足以关闭':'';
 out.push({type:'setActive',buildingId:b.id,building:b.type,active:!paused,allowed:!pausedReason,reason:pausedReason});
 out.push({type:'setPriority',buildingId:b.id,building:b.type,current:b.priority||1,min:1,max:3});
 const dr=gameApiDemolishReason(b);
 out.push({type:'demolish',buildingId:b.id,building:b.type,allowed:!dr,reason:dr});
 if(b.progress>=1&&p2.isProductive(b.type)){
  const head=b.region?.[0]??b,max=maxJobs(head)||0,limit=head.staffLimit??max;
  out.push({type:'setStaff',buildingId:b.id,building:b.type,current:limit,min:0,max});
  if(isField(b))out.push({type:'setFieldAuto',buildingId:b.id,building:b.type,allowed:!!head.manual});
 }
 if(siteStockKey&&siteStockKey(b.type)!=null)out.push({type:'setStopAt',buildingId:b.id,building:b.type,current:b.stopAt??null,key:siteStockKey(b.type)});
 if(b.progress>=1&&isField(b)){
  out.push({type:'setFieldCrop',buildingId:b.id,building:b.type,current:fieldCropId(b),options:Object.keys(cropDefinitions||{})});
  const group=fieldGroup(b);
  out.push({type:'setFallow',buildingId:b.id,building:b.type,fallow:!group.every(p=>p.fallow)});
 }
 if(b.progress>=1&&b.type==='lumber'){
  const fo=forestOptions(b);
  out.push({type:'setForestOption',buildingId:b.id,key:'cut',enabled:!fo.cut});
  out.push({type:'setForestOption',buildingId:b.id,key:'plant',enabled:!fo.plant});
 }
 return out;
}
function gameApiRoleKeys(){
 const keys=new Set();
 for(const b of buildings)if(b&&!b.removed&&groupHead(b)&&b.progress>=1&&p2.isProductive(b.type))keys.add(roleOf(b));
 return [...keys];
}
function gameApiRoleDefaultCap(role){
 return buildings.reduce((n,b)=>groupHead(b)&&b.progress>=1&&b.active!==false&&roleOf(b)===role?n+(b.staffLimit??maxJobs(b)):n,0);
}
function gameApiLegalActions(options={}){
 const includeSites=options.sites!==false;
 const siteLimit=Number.isFinite(options.siteLimit)?Math.max(0,Math.min(12,options.siteLimit)):includeSites?3:0;
 const actions=[];
 for(const type of gameApiCatalog()){
  const cost=buildingDefs[type]?.cost||{};
  const locked=typeof buildSeqBlockReason==='function'?buildSeqBlockReason(type):'';
  const shortage=locked?'':buildingShortage(cost);
  const row={type:'build',building:type,label:buildingDefs[type].label,cost:{...cost},unlocked:!locked,blockReason:locked||'',shortage:shortage||'',allowed:!locked&&!shortage,
   effects:{jobs:buildingDefs[type].jobs||0,beds:type==='house'?HOUSE_BEDS:type==='stoneHouse'?HOUSE_BEDS:0,annualFoodDemandDelta:type==='house'||type==='stoneHouse'?gameApiRound(HOUSE_BEDS*gameApiAnnualFoodDemand(1),2):0}};
  if(!locked&&includeSites&&siteLimit>0){
   row.siteCount=gameApiSiteCount(type,200);
   row.sites=gameApiSites(type,siteLimit);
  }
  actions.push(row);
 }
 for(const b of buildings)if(b&&!b.removed)actions.push(...gameApiBuildingActionDescriptors(b));
 for(const role of gameApiRoleKeys()){
  actions.push({type:'setRoleCap',role,current:roleCaps[role]??null,defaultCap:gameApiRoleDefaultCap(role)});
 }
 for(const key of ['posts','haul','crops','move']){
  if(workOptions&&key in workOptions)actions.push({type:'setWorkOption',key,current:!!workOptions[key]});
 }
 return {version:GAME_API_VERSION,time:gameApiRound(gameTime,2),actions};
}
function gameApiSetWorkOption(key,enabled){
 if(!workOptions||!['posts','haul','crops','move'].includes(key))return {ok:false,error:'不支持的工作开关'};
 workOptions[key]=!!enabled;
 if(key==='posts')for(const v of villagers)v.post=workOptions.posts&&onProduction(v)&&v.job.type==='lumber'&&!v.farmPost?v.job:null;
 if(key==='crops')for(const b of buildings)if(isField(b))syncBeds(b);
 shadowDirty=true;
 if(typeof syncStockpile==='function')syncStockpile();
 return {ok:true,result:{key,enabled:workOptions[key]}};
}
function gameApiExecute(action){
 if(!action||typeof action!=='object'||!action.type)return {ok:false,error:'动作必须是带 type 的对象'};
 const type=action.type;
 if(type==='build'){
  const buildType=action.building||action.buildingType;
  if(!buildingDefs[buildType])return {ok:false,error:`未知建筑类型：${buildType}`};
  if(typeof buildSeqBlockReason==='function'){
   const locked=buildSeqBlockReason(buildType);
   if(locked)return {ok:false,error:locked,code:'locked'};
  }
  const x=Number(action.x),z=Number(action.z),rot=Number.isInteger(action.rot)?((action.rot%4)+4)%4:0;
  if(!Number.isFinite(x)||!Number.isFinite(z))return {ok:false,error:'build 需要整数坐标 x z',code:'badArguments'};
  if(!canPlace(buildType,x,z,rot))return {ok:false,error:placeBlockReason(buildType,x,z,rot)||'无法在此建造',code:'blocked'};
  const cost=buildingDefs[buildType]?.cost||{};
  const shortage=buildingShortage(cost);
  if(shortage)return {ok:false,error:shortage,code:'shortage'};
  if(buildType==='school'&&!(typeof p2!=='undefined'&&p2&&typeof p2.peopleEnabled==='function'&&p2.peopleEnabled()))return {ok:false,error:'学校是实验功能，当前默认关闭',code:'disabled'};
  const variant=action.variant||(buildType==='stoneHouse'?'stone':undefined);
  const ok=placeBuilding(buildType,x,z,rot,false,false,variant);
  if(!ok)return {ok:false,error:'游戏拒绝下单（材料或条件不足）',code:'rejected'};
  const b=buildings.filter(q=>q&&!q.removed&&q.x===x&&q.z===z&&q.type===(buildType==='stoneHouse'?'house':buildType)).at(-1);
  return {ok:true,result:{buildingId:b?.id??null,building:buildType,x,z,rot}};
 }
 if(type==='advance'){
  const seconds=Number(action.seconds);
  if(!Number.isFinite(seconds)||seconds<=0)return {ok:false,error:'advance 需要正数秒数',code:'badArguments'};
  const ticks=Math.round(seconds/GAME_API_DT);
  for(let i=0;i<ticks;i++)stepWorld(GAME_API_DT);
  return {ok:true,result:{advanced:gameApiRound(ticks*GAME_API_DT,2),time:gameApiRound(gameTime,2)}};
 }
 if(type==='demolish'){
  const b=gameApiBuilding(action.buildingId);
  const why=gameApiDemolishReason(b);
  if(why)return {ok:false,error:why,code:'blocked'};
  const old=selected;selected=b;
  try{demolishSelected()}finally{selected=old}
  const ok=!buildings.includes(b);
  return ok?{ok:true,result:{removed:b.id}}:{ok:false,error:'拆除失败',code:'rejected'};
 }
 if(type==='setActive'){
  const b=gameApiBuilding(action.buildingId);
  if(!b)return {ok:false,error:'建筑不存在',code:'notFound'};
  const want=action.active!==undefined?!!action.active:!(b.active!==false);
  if(b.type==='house'&&b.progress>=1&&b.active!==false&&want===false&&popCap()-HOUSE_BEDS<villagers.length)return {ok:false,error:'这栋民居里还住着居民（先建好另一栋民居腾出容量）',code:'blocked'};
  const displaced=b.type==='house'&&b.active!==false&&b.progress>=1&&want===false?villagers.filter(v=>v.homeHouseKey===houseKey(b)):[];
  for(const v of displaced)releaseHome(v);
  b.active=want;
  if(displaced.length)reassignDisplacedHomes(displaced);
  sharePlan(b);refreshHUD();
  return {ok:true,result:{buildingId:b.id,active:b.active}};
 }
 if(type==='setPriority'){
  const b=gameApiBuilding(action.buildingId);
  if(!b)return {ok:false,error:'建筑不存在',code:'notFound'};
  const p=Number(action.priority);
  if(!Number.isInteger(p)||p<1||p>3)return {ok:false,error:'priority 须为 1–3 的整数',code:'badArguments'};
  b.priority=p;sharePlan(b);refreshHUD();
  return {ok:true,result:{buildingId:b.id,priority:b.priority}};
 }
 if(type==='setStaff'){
  const raw=gameApiBuilding(action.buildingId);
  if(!raw)return {ok:false,error:'建筑不存在',code:'notFound'};
  const b=raw.region?.[0]??raw;
  if(b.progress<1||!p2.isProductive(b.type))return {ok:false,error:'只有已完工的生产建筑可调岗位',code:'blocked'};
  const max=maxJobs(b)||0,current=b.staffLimit??max;
  const target=action.limit!==undefined?Number(action.limit):action.delta!==undefined?current+Number(action.delta):current;
  if(!Number.isFinite(target))return {ok:false,error:'limit/delta 必须是数字',code:'badArguments'};
  const want=Math.max(0,Math.min(max,Math.round(target)));
  adjustStaff(b,want-current);
  refreshHUD();
  return {ok:true,result:{buildingId:raw.id,headId:b.id,staffLimit:b.staffLimit,previous:current,max}};
 }
 if(type==='setRoleCap'){
  const role=String(action.role||'');
  if(!role)return {ok:false,error:'setRoleCap 需要 role',code:'badArguments'};
  if(action.limit==='reset'||action.limit===null||action.limit===undefined&&action.reset===true){
   changeRoleCap(role,'reset');
  }else{
   const limit=Number(action.limit);
   if(!Number.isFinite(limit)||limit<0)return {ok:false,error:'limit 须为非负数或 reset',code:'badArguments'};
   const current=roleCaps[role]??gameApiRoleDefaultCap(role);
   changeRoleCap(role,Math.round(limit)-current);
  }
  refreshHUD();
  return {ok:true,result:{role,cap:roleCaps[role]??null}};
 }
 if(type==='setStopAt'){
  const b=gameApiBuilding(action.buildingId);
  if(!b)return {ok:false,error:'建筑不存在',code:'notFound'};
  if(siteStockKey(b.type)==null)return {ok:false,error:'该建筑没有库存停产线',code:'blocked'};
  if(action.value===undefined||action.value===null||action.value==='auto'||action.value==='∞')b.stopAt=undefined;
  else{
   const v=Number(action.value);
   if(!Number.isFinite(v)||v<0)return {ok:false,error:'stopAt 须为非负数或 auto',code:'badArguments'};
   b.stopAt=v;
  }
  refreshHUD();
  return {ok:true,result:{buildingId:b.id,stopAt:b.stopAt??null}};
 }
 if(type==='setFieldCrop'){
  const b=gameApiBuilding(action.buildingId);
  if(!b||!isField(b))return {ok:false,error:'不是农田/耕地',code:'notFound'};
  if(!cropDefinitions[action.crop])return {ok:false,error:`未知作物：${action.crop}`,code:'badArguments'};
  setFieldCrop(b,action.crop);
  return {ok:true,result:{buildingId:b.id,crop:action.crop}};
 }
 if(type==='setFallow'){
  const b=gameApiBuilding(action.buildingId);
  if(!b||!isField(b))return {ok:false,error:'不是农田/耕地',code:'notFound'};
  const plots=fieldGroup(b);
  const want=action.fallow!==undefined?!!action.fallow:!plots.every(p=>p.fallow);
  for(const p of plots)p.fallow=want;
  refreshHUD();
  return {ok:true,result:{buildingId:b.id,fallow:want,cells:plots.length}};
 }
 if(type==='setFieldAuto'){
  const b=gameApiBuilding(action.buildingId);
  if(!b||!isField(b))return {ok:false,error:'不是农田/耕地',code:'notFound'};
  setFieldAuto(b);refreshHUD();
  return {ok:true,result:{buildingId:b.id,manual:!!(b.manual)}};
 }
 if(type==='setForestOption'){
  const b=gameApiBuilding(action.buildingId);
  if(!b||b.type!=='lumber')return {ok:false,error:'不是护林小屋',code:'notFound'};
  if(action.key!=='cut'&&action.key!=='plant')return {ok:false,error:'key 须为 cut 或 plant',code:'badArguments'};
  setForestOption(b,action.key,!!action.enabled);
  return {ok:true,result:{buildingId:b.id,key:action.key,enabled:!!action.enabled}};
 }
 if(type==='setForestSpecies'){
  const b=gameApiBuilding(action.buildingId);
  if(!b||b.type!=='lumber')return {ok:false,error:'不是护林小屋',code:'notFound'};
  setForestPlantSpecies(b,action.species);
  return {ok:true,result:{buildingId:b.id,species:b.plantSpecies||'oak'}};
 }
 if(type==='setWorkOption'){
  const r=gameApiSetWorkOption(String(action.key||''),action.enabled);
  if(r.ok)refreshHUD();
  return r;
 }
 return {ok:false,error:`未知动作类型：${type}`,code:'unknownAction'};
}
function gameApiExplain(target){
 if(target&&typeof target==='object'&&target.buildingId!==undefined){
  const b=gameApiBuilding(target.buildingId);
  if(!b)return {ok:false,error:'建筑不存在'};
  return {ok:true,time:gameApiRound(gameTime,2),building:gameApiBuildingSummary(b),blockers:gameApiBuildingBlockers(b),detail:siteFacts?siteFacts(b)?.[3]||'':''};
 }
 if(target&&typeof target==='object'&&target.building){
  const type=target.building;
  if(!buildingDefs[type])return {ok:false,error:`未知建筑类型：${type}`};
  const locked=typeof buildSeqBlockReason==='function'?buildSeqBlockReason(type):'';
  const cost=buildingDefs[type].cost||{};
  const shortage=locked?'':buildingShortage(cost);
  return {ok:true,time:gameApiRound(gameTime,2),building:{type,label:buildingDefs[type].label,cost:{...cost},unlocked:!locked,blockReason:locked||'',shortage:shortage||'',allowed:!locked&&!shortage,
   siteCount:locked?0:gameApiSiteCount(type,200),sites:locked?[]:gameApiSites(type,3),
   effects:{jobs:buildingDefs[type].jobs||0,beds:type==='house'?HOUSE_BEDS:type==='stoneHouse'?HOUSE_BEDS:0,annualFoodDemandDelta:type==='house'||type==='stoneHouse'?gameApiRound(HOUSE_BEDS*gameApiAnnualFoodDemand(1),2):0,winterHeatPerSecond:buildingDefs[type]?.heatBase?gameApiRound(buildingDefs[type].heatBase*(buildingDefs[type].insulation??1),4):0}},
   note:'annualFoodDemandDelta 是按当前口粮消耗速率计算的新增需求，不是扩建后的净余量预测；净余量需实际推进模拟。'};
 }
 const o=gameApiObserve(),issues=[];
 if(o.population.growthBlock.code!=='ready')issues.push({code:'growth_'+o.population.growthBlock.code,severity:'info',text:o.population.growthBlock.text});
 if(o.resources.food<20)issues.push({code:'food_low',severity:'warning',text:`口粮 ${o.resources.food}，低于 20 警戒线`});
 if(!o.needs.foodOutlook.safe)issues.push({code:'food_outlook_unsafe',severity:'high',text:`现有口粮撑不到下一批可食用收成（预测最低 ${o.needs.foodOutlook.minStock}）`});
 if(o.firewood.shortfall>1e-6)issues.push({code:'firewood_shortfall',severity:(o.seasonIndex===3?'high':'warning'),text:`木柴 ${o.firewood.housingStock}，冬季覆盖目标 ${o.firewood.winterTarget}，差 ${o.firewood.shortfall}`});
 if(o.tools.posts>0&&o.tools.stock<o.tools.posts)issues.push({code:'tool_shortage',severity:'warning',text:`工具 ${o.tools.stock} 低于需工具岗位 ${o.tools.posts}，产出倍率 ${o.tools.mult}`});
 if(o.storage.utilization>=1)issues.push({code:'storage_full',severity:'high',text:`食物仓容已满 ${o.storage.used}/${o.storage.cap}`});
 else if(o.storage.utilization>=0.9)issues.push({code:'storage_tight',severity:'warning',text:`食物仓容利用 ${Math.round(o.storage.utilization*100)}%（${o.storage.used}/${o.storage.cap}）`});
 for(const b of o.buildings){
  const bb=gameApiBuilding(b.id);
  const blockers=gameApiBuildingBlockers(bb);
  for(const bl of blockers)if(!['paused','waitingWorker','waitingWorkers','clearing'].includes(bl.code))issues.push({code:'building_'+bl.code,buildingId:b.id,building:b.type,severity:'info',text:`${b.label}#${b.id}：${bl.text}`});
 }
 const op=o.production.observed;
 if(op&&o.needs.annualFoodDemand>0){
  const deliveredFood=(op.deliveredPerYear.food||0)+(op.deliveredPerYear.rawGrain||0);
  if(op.windowSeconds>=60&&deliveredFood>0&&deliveredFood<o.needs.annualFoodDemand*0.9)issues.push({code:'observed_food_below_demand',severity:'warning',text:`最近 ${Math.round(op.windowSeconds)} 秒折算年入库可食粮 ${gameApiRound(deliveredFood,1)}，低于年需求 ${o.needs.annualFoodDemand}（短窗口观测，仅作预警）`});
 }
 return {ok:true,time:o.time,summary:issues.map(i=>i.text),issues,needs:o.needs,firewood:o.firewood,tools:o.tools,storage:o.storage,labor:o.labor,growth:o.population.growthBlock,buildSequence:o.buildSequence,production:o.production};
}
const GameAPI={
 version:GAME_API_VERSION,
 observe:gameApiObserve,
 legalActions:gameApiLegalActions,
 execute:gameApiExecute,
 advance(seconds){return gameApiExecute({type:'advance',seconds})},
 explain:gameApiExplain,
 sites:gameApiSites,
 siteCount:gameApiSiteCount,
 executeBatch(actions){
  const results=[];
  for(const a of actions||[]){
   const r=gameApiExecute(a);
   results.push(r);
   if(!r.ok)return {ok:false,results,error:r.error,failedAt:results.length-1};
  }
  return {ok:true,results};
 },
 snapshot(){
  const saved=save();
  return {saved,raw:saved?localStorage.getItem(saveSlot):null};
 }
};
globalThis.GameAPI=GameAPI;
