// 统一游戏命令接口（Game API）：浏览器、CLI 与自动化都只通过这里观察世界、查询合法行动、
// 执行真实玩家动作与解释阻塞原因；不新增规则、不复制数值、不提供绕过成本的捷径。
// 动作实现全部调用现有 UI/模拟入口（placeBuilding、demolishSelected、adjustStaff、changeRoleCap 等）。
const GAME_API_VERSION=2;
const GAME_API_DT=0.05;
const GAME_API_MAX_ADVANCE=3600;
const GAME_API_WORK_KEYS=['posts','haul','crops','move','farmReserve'];

function gameApiRound(v,digits=2){
 const p=Math.pow(10,digits);
 return Math.round((Number(v)||0)*p)/p;
}
function gameApiBuilding(id){
 const n=Number(id);
 return buildings.find(b=>b&&!b.removed&&b.id===n)||null;
}
function gameApiBuildingType(){
 // Same menu rows as buildItems(): familyBuildRows derives the unified people switch.
 const rows=p2.familyBuildRows?p2.familyBuildRows():(p2.pages?.newBuild||[]);
 return [...new Set(rows.map(r=>r[0]).filter(t=>buildingDefs[t]))];
}
function gameApiCatalog(){
 const order=['gather','woodcutter','house','plot','lumber','stonePit','hunting','hunter','granary','mill','watch','barn','tailor','mine','blacksmith','market','tradingPost','dorm','bakery','school','farm','well','waterwheel','channel'];
 const types=gameApiBuildingType();
 return [...new Set([...order.filter(t=>types.includes(t)),...types])];
}
// 选址扫描同时产出精确数量和排序后的全部合法位置；按会改变 canPlace 结果的状态指纹缓存。
// 缓存指纹包含地图格类型/占用/道路、建筑几何、已清理岩石、待挖岩石、林木移除集合（gather/hunter）
// 与地下石料账本（stonePit）；不依赖 gameTime 或资源库存，避免每次 advance 都重扫全图。
const GAME_API_SITE_CACHE=new Map();
// The initial four F4 regions are mandatory. Hash only additions, in native
// canonical coordinate order, so original/legacy revisions stay byte-identical.
// A UI invalidation counter or the number of regions cannot identify ownership.
function gameApiTerritorySignature(){
 const extra=ownedTerritories().filter(([tx,tz])=>!F4_INITIAL_TERRITORY_KEYS.has(tx+','+tz));
 return extra.length?'|OWN'+JSON.stringify(extra):'';
}
function gameApiSiteBaseSignature(){
 let s=(typeof WORLD!=='undefined'&&WORLD?String(WORLD.id||'')+':'+String(WORLD.seed??''):'')+'|G';
 for(let i=0;i<grid.length;i++){
  const t=grid[i];
  if(!t){s+='0';continue;}
  s+=(t.type||'')+(t.build?(buildingLane(t)?'L':'1'):'0')+(t.road?'1':'0')+(t.roadStone?'S':'')+(t.roadUpgrade?'U':'')+(t.roadSite?'s':'0')+(t.type==='rock'?':'+surfaceRockRemaining(t):'')+';';
 }
 s+='|B';
 for(const b of buildings)if(b&&!b.removed)s+=b.id+','+b.type+','+b.x+','+b.z+','+(b.rot||0)+';';
 s+='|C';for(const id of clearedRock)s+=id+',';
 s+='|E';for(const q of excavations)s+=q.key+',';
 return s+gameApiTerritorySignature();
}
function gameApiSiteDependencySignature(type,base){
 let s=base;
 // Water channels forbid any standing tree, including a seedling restored
 // into a formerly cut record. Hash occupied tiles, not just removed tree IDs.
 if(type==='channel')s+='|ST'+[...standingTrees().keys()].filter(Boolean).map(t=>t.z*GRID_W+t.x).sort((a,b)=>a-b).join(',');
 if(type==='gather'||type==='hunter'){
  s+='|FV'+forestPositionsVersion+'|F';const ids=[];for(const id of removedForest)ids.push(id);ids.sort((a,b)=>a-b);s+=ids.join(',');
 }
 if(type==='hunter'){
  s+='|W'+Number(wildlifeEnabled());
  if(wildlifeEnabled())s+='|H'+herds.map(h=>h.id+':'+Number(h.population>0)+':'+h.habitatCellKeys.join(',')).join(';')+'|L'+[...herdLiveForestKeys()].sort((a,b)=>a-b).join(',');
 }
 if(Object.hasOwn(MINERAL_DEPOSITS,type)){
  s+='|P';const pit=resources[MINERAL_DEPOSITS[type].ledger]||{};const keys=Object.keys(pit);keys.sort((a,b)=>Number(a)-Number(b));
  for(const k of keys)s+=k+':'+pit[k]+',';
 }
 return s;
}
function gameApiSiteAnchor(t){return !!t&&t.type!=='water'&&!t.build&&tileInOwnedTerritory(t);}
function gameApiSiteScan(type,base=gameApiSiteBaseSignature()){
 const sig=gameApiSiteDependencySignature(type,base);
 const hit=GAME_API_SITE_CACHE.get(type);
 if(hit&&hit.sig===sig)return hit;
 const existing=buildings.filter(b=>b&&!b.removed&&b.type===type);
 const all=[],seen=new Set();
 for(const t of grid){
  if(!gameApiSiteAnchor(t))continue;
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
 const scan={sig,count:all.length,ordered:all.map(o=>o.s)};
 GAME_API_SITE_CACHE.set(type,scan);
 return scan;
}
function gameApiSites(type,limit=5,base){
 const scan=gameApiSiteScan(type,base);
 return scan.ordered.slice(0,limit).map(site=>[site[0],site[1],site[2]]);
}
// 精确统计整张地图上至少有一个合法旋转的坐标数（grid 有限，完整扫描，不再用 200 截断）。
function gameApiSiteCount(type,base){
 return gameApiSiteScan(type,base).count;
}
function gameApiAnnualFoodDemand(pop=villagers.length){
 return Math.max(0,pop)*GRAIN_PROCESS.annualFoodPerPop;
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
function gameApiEvents(limit=12){
 const arr=Array.isArray(resources.eventLog)?resources.eventLog:[];
 return arr.slice(-limit).map(e=>({t:roundMaybe(e.t),year:e.year,season:e.season,type:e.type,cause:e.cause,pop:e.pop,food:e.food,firewood:e.firewood,health:e.health,happiness:e.happiness,amount:e.amount}));
}
function gameApiToolsStats(){
 const posts=typeof p2ToolPosts==='function'?p2ToolPosts():0;
 const count=Number(resources.tools)||0;
 const cap=typeof p2ToolCap==='function'?p2ToolCap():30;
 const actualUsers=p2.tools.actual(),actualCoverage=p2.tools.coverage(),actualMult=p2.tools.mult();
 const planCoverage=p2.tools.planCoverage(),planMult=p2.tools.planMult();
 // coverage keeps its historical nominal meaning (including the no-posts convention);
 // callers comparing current execution must use actualCoverage/actualMult.
 return {stock:gameApiRound(count,2),posts,cap,coverage:posts>0?gameApiRound(Math.min(1,count/posts),3):1,mult:gameApiRound(actualMult,3),
  planCoverage:gameApiRound(planCoverage,3),planMult:gameApiRound(planMult,3),actualUsers,actualCoverage:gameApiRound(actualCoverage,3),actualMult:gameApiRound(actualMult,3),
  toolWear:gameApiRound(resources.toolWear||0,1),wearPerTool:p2ToolWearLimit(),wearRemainingToLoss:Math.max(0,p2ToolWearLimit()-(resources.toolWear||0))};
}
function p2ToolWearLimit(){return typeof P2_TOOL_WEAR_LIMIT==='number'?P2_TOOL_WEAR_LIMIT:40;}
function gameApiLaborStats(facts){
 const buckets=typeof laborBuckets==='function'?laborBuckets():{working:0,traveling:0,idle:0,settling:0};
 const ready=villagers.filter(v=>readyWorker(v)).length;
 const staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type));
 const demand=productionLaborFacts(staffed,facts);
 return {total:villagers.length,ready,working:buckets.working,traveling:buckets.traveling,idle:buckets.idle,settling:buckets.settling,
  assigned:villagers.filter(v=>primaryPost(v)).length,planned:demand.planned,
  buildingsWithOpenJobs:demand.open};
}
function gameApiBuildingBlockers(b,work,production){
 const out=[];
 if(!b||b.removed)return [{code:'removed',text:'建筑已不存在'}];
 if(b.progress<1){
  work??=getSiteWorkState(b);
  const left=work.materials.remaining;
  if(work.paused)out.push({code:'paused',text:'工地已暂停'});
  if(work.clearing.pending)out.push({code:'clearing',text:siteClearingText(work.clearing)});
  if(work.canDeliver){
   const avail=woodPolicy.deliverable(b);
   if(avail+1e-6<left)out.push({code:'materials',shortfall:left-avail,text:`施工木材还差 ${Math.ceil(left-avail)}（需 ${left}，可用 ${gameApiRound(avail,1)}）`});
   else if(!b.deliveryWorkers?.length&&!work.materials.inTransit)out.push({code:'waitingDelivery',text:`等待搬运工配送木材（尚需 ${left}）`});
  }
  if(work.canConstruct&&!b.workers?.length)out.push({code:'waitingWorker',text:'等待施工人员'});
  return out;
 }
 const facts=production??productionFacts(b);
 if(facts?.reason)out.push(facts.reason);
 else if(b.active===false)out.push({code:'paused',text:'建筑已暂停'});
 if(typeof buildingServiceAccessDiagnostic==='function'){
  const diag=buildingServiceAccessDiagnostic(b);
  if(diag)out.push({code:'accessBlocked',text:diag.message,groups:diag.groups});
 }
 return out;
}
function gameApiBuildingSummary(b,index,facts){
 const work=b.progress<1?getSiteWorkState(b,index):null;
 const head=b.region?.[0]??b;
 const crew=primaryCrew(b).length;
 const max=typeof maxJobs==='function'?maxJobs(head):(buildingDefs[b.type]?.jobs||0);
 const production=b.progress>=1?(facts??productionFacts(head)):null;
 const job=production?.limit??0;
 const o={id:b.id,type:b.type,label:buildingDefs[b.type]?.label||b.type,x:b.x,z:b.z,rot:b.rot,progress:gameApiRound(b.progress,3),complete:b.progress>=1,active:b.active!==false,priority:b.priority||1,
  staffLimit:b.staffLimit??max,maxJobs:max,jobLimit:job,crew,productive:!!p2.isProductive(b.type),status:siteStatus(b,work)};
 if(production){o.production=production;o.status=production.label+' · 在岗 '+crew+'/'+production.staffLimit;}
 if(isField(b)){const plots=fieldGroup(b),head=plots[0]??b;o.isField=true;o.fieldId=head.id;o.crop=fieldCropId(b);o.fallow=plots.every(p=>p.fallow);o.manual=!!b.manual;o.sown=(b.sown||[]).filter(Boolean).length;o.soilState=typeof fieldSoilState==='function'?fieldSoilState(head):'normal';o.soilBonus=typeof fieldSoilBonusActive==='function'&&fieldSoilBonusActive(head)?1:0;}
 if(b.type==='gather'){o.forage=forageRangeStats(b);if(b.frontierCamp){o.frontierCamp=true;o.label='初建采集营地';}}
 if(b.type==='hunter')o.hunting=huntingStatus(b);
 if(b.type==='fisher')o.fishery=fisheryStats(b);
 const housing=housingBuildingFacts(b);if(housing)o.housing=housing;
 if(b.type==='house'){
  o.beds=houseCapacity(b);o.variant=houseVariant(b)||null;o.label=resolveBuilding(b.type,o.variant).definition.label;
 }
 if(b.type==='watch'){
  const st=watchStatsFor(b);o.variant=b.variant||null;o.label=watchLabelForVariant(b.variant);o.watch={tier:watchTier(b.variant),range:st.range,dps:st.dps};
 }
 if(b.type==='granary')o.storageCapacity=storageCapacity(b);
 const upgrade=buildingUpgrades[b.type];
 if(upgrade&&b.type!=='house'){
  o.variant=b.variant||null;
  if(o.variant===upgrade.variant)o.label=upgrade.label;
  if(upgrade.cycleMultiplier)o.cycleMultiplier=buildingCycleMultiplier(b);
  if(upgrade.leatherPerBonus&&o.variant===upgrade.variant)
   o.hideRecovery={baseLeather:b.hideRecovery||0,threshold:upgrade.leatherPerBonus,bonusLeather:1};
  if(upgrade.saplingSeasonReduction)o.saplingSeasonReduction=lumberSaplingSeasonReduction(b);
 }
 if(b.type==='market'){
  o.market={radius:marketRadius(b),yieldBonus:MARKET_YIELD_BONUS,staffed:marketStaffed(b)};
 }
 if(b.type==='warehouse'&&b.progress>=1){
  industrialWarehouseNormalize(b);
  const capacity=industrialWarehouseCapacity(),stored=industrialWarehouseStoredTotal(b),reserved=industrialWarehouseReservedTotal(b,null);
  o.label=buildingDefs.warehouse.label;
  o.warehouse={capacity,stored,reserved,room:Math.max(0,capacity-stored-reserved),
   items:{wood:industrialWarehouseStored(b,'wood'),stone:industrialWarehouseStored(b,'stone'),ore:industrialWarehouseStored(b,'ore')},
   accept:industrialWarehouseAcceptSnapshot(b)};
 }
 if(b.upgradeProgress!=null)o.upgradeProgress=b.upgradeProgress;
 if(b.type==='lumber'){const fo=forestOptions(b);o.forestCut=!!fo.cut;o.forestPlant=!!fo.plant;o.plantSpecies=b.plantSpecies||'oak';}
 if(work)o.work=work;
 if(b.materialsRequired){o.materials={required:b.materialsRequired,delivered:b.materialsDelivered||0,inTransit:b.materialsInTransit||0,remaining:remainingWood(b)};}
 if(b.stopAt!==undefined)o.stopAt=b.stopAt;
 else if(siteStockKey&&siteStockKey(b.type)!=null)o.stopAt=null;
 return o;
}
function gameApiRoundShallow(obj,digits=3){
 const out={};
 if(!obj||typeof obj!=='object')return out;
 for(const k of Object.keys(obj)){const v=obj[k];out[k]=typeof v==='number'?gameApiRound(v,digits):v;}
 return out;
}
// 农田按田区去重一次：每格建筑只保留自己的 crop/fallow/sown，不再在每栋建筑里重复整片 fieldCells。
function gameApiFieldsSummary(){
 const groups=[],seen=new Set();
 for(const b of buildings){
  if(!b||b.removed||!isField(b))continue;
  const plots=fieldGroup(b),head=plots[0]??b;
  if(seen.has(head))continue;seen.add(head);
  const cells=plots.filter(p=>p&&!p.removed).map(p=>({id:p.id,x:p.x,z:p.z,fallow:!!p.fallow,crop:fieldCropId(p),sown:(p.sown||[]).filter(Boolean).length}));
  if(!cells.length)continue;
  groups.push({id:head.id,type:head.type,cells,crop:fieldCropId(head),fallow:cells.every(c=>c.fallow),manual:!!head.manual,
   soilState:typeof fieldSoilState==='function'?fieldSoilState(head):'normal',soilBonus:typeof fieldSoilBonusActive==='function'&&fieldSoilBonusActive(head)?1:0,
   staffLimit:head.staffLimit??null,maxJobs:typeof maxJobs==='function'?maxJobs(head):0,
   jobLimit:head.progress>=1&&typeof jobLimit==='function'?jobLimit(head):0});
 }
 return groups;
}
function gameApiClearingTasks(){
 const out=[];
 for(const q of excavations){
  if(!q||!q.t)continue;
  const w=q.worker,t=q.t;
  const matureWood=clearingJobWood(q);
  out.push({x:t.x,z:t.z,kind:t.type==='rock'?'quarry':q.trees?'fell':t.roadSite?'roadClear':'clearLand',
   target:t.type==='rock'?'rock':q.trees?'trees':'ground',roadSite:!!t.roadSite,
   trees:q.trees?q.trees.length:0,stone:q.stone||0,wood:matureWood,
   progress:gameApiRound(q.progress||0,3),workTime:gameApiRound(q.workTime||0,2),
   worker:w?{state:w.state,assigned:true}:null});
 }
 return out;
}
function gameApiRoadJobsSummary(){
 const out=[];
 for(const j of roadJobs){
  const t=j.t||grid[j.z*GRID_W+j.x];
  if(!t)continue;
  out.push({x:j.x,z:j.z,bridge:!!j.bridge,progress:gameApiRound(j.progress||0,3),
   workTime:j.workTime||(j.stone?2.5:j.bridge?3:1.5),cost:roadJobPaidWood(t),
   ...(j.stone?{stone:true,costStone:roadPriceStone(false)}:{}),
   ...(j.upgrade?{upgrade:true}:{}),
   worker:j.worker?{state:j.worker.state,assigned:true}:null});
 }
 return out;
}
function gameApiRoadSummary(){
 let built=0,bridges=0,stone=0,roadSite=0;
 for(const t of grid)if(t){if(t.road){built++;if(t.roadStone)stone++;if(t.bridge||t.type==='water')bridges++;}if(t.roadSite)roadSite++;}
 const jobs=gameApiRoadJobsSummary(),upgrading=jobs.filter(j=>j.upgrade).length;
 return {built,bridges,...(stone?{stone}:{}),...(upgrading?{upgrading}:{}),pendingSites:roadSite,jobs};
}
function gameApiChallengeState(){
 if(typeof lesson==='undefined'||!lesson)return null;
 const spec=typeof CHALLENGE_SPEC!=='undefined'?CHALLENGE_SPEC:null;
 const pop=villagers.length;
 const tools=typeof deliveries!=='undefined'?Number(deliveries.tools)||0:0;
 const bonus={};
 if(spec&&spec.bonusPredicates){
  bonus.pop20={target:20,current:pop,met:!!spec.bonusPredicates.pop20({pop})};
  bonus.tools6={target:6,current:tools,met:!!spec.bonusPredicates.tools6({tools})};
  bonus.water16={target:16,current:gameApiRound(lesson.bestWater||0,2),met:!!spec.bonusPredicates.water16({bestWater:lesson.bestWater||0})};
 }
 const goals=spec&&Array.isArray(spec.goals)?spec.goals.map(g=>({id:g.id,label:g.label,met:!!g.test({pop,stable:!!lesson.stable})})):[];
 const startYear=lesson.startYear||1,dur=spec?spec.durationYears:5;
 return {
  startYear,durationYears:dur,
  year:Math.max(1,Math.min(dur,year-startYear+1)),
  years:lesson.years.length,
  result:lesson.result||null,
  stable:!!lesson.stable,
  paused:typeof lessonPaused!=='undefined'&&!!lessonPaused,
  recap:typeof lessonRecap!=='undefined'&&!!lessonRecap,
  season:gameApiRoundShallow(lesson.season||{}),
  annual:gameApiRoundShallow(lesson.annual||{}),
  history:(lesson.years||[]).map(y=>({...gameApiRoundShallow(y),year:y.year})),
  bonus,goals,
  summary:lesson.summary||null,
 };
}
// 决策 revision：涵盖时间、地形、存量及选定管理配置，不是完整观察或快照校验。
// 动作后应重新查询；选址缓存使用独立依赖键。
function gameApiStateRevision(){
 // 不复用含随机世界实例 id 的选址缓存指纹，保证同种子/同存档在重载后 revision 一致。
 let s='W'+WORLD.seed+':'+WORLD.width+':'+WORLD.height+':'+MATERIAL_ECONOMY_VERSION+':'+FRONTIER_VERSION+':'+TERRAIN_VERSION+':'+(frontierCampAvailable()?1:0)+'|G';
 for(const t of grid){if(!t){s+='0';continue;}s+=(t.type||'')+(t.build?'1':'0')+(t.road?'1':'0')+(t.roadStone?'S':'')+(t.roadUpgrade?'U':'')+(t.roadSite?'s':'0')+(t.type==='rock'?':'+surfaceRockRemaining(t):'')+';';}
 s+='|B';for(const b of buildings)if(b&&!b.removed)s+=b.id+','+b.type+','+b.x+','+b.z+','+(b.rot||0)+';';
 s+='|C'+[...clearedRock].sort((a,b)=>a-b).join(',')+'|E'+excavations.map(q=>q.key).sort().join(',');
 s+='|T'+gameApiRound(gameTime,3)+':'+seasonIndex+':'+gameApiRound(seasonTime,2);
 s+='|R';for(const k of ['food','wood','stone','firewood','tools','ore','leather','clothes','health','happiness','flour','bread'])s+=k+':'+Math.round((resources[k]||0)*100)+',';
 s+='|PG'+villagers.length+'|BF';
 for(const b of buildings){
  if(!b||b.removed)continue;
  const forest=b.type==='lumber'?forestOptions(b):null;
  s+='M'+JSON.stringify([b.stopAt??null,isField(b)?[fieldCropId(b),!!b.fallow]:null,forest?[!!forest.cut,!!forest.plant,b.plantSpecies||'oak']:null])+';';
  s+=b.id+':'+Math.round((b.progress||0)*1e4)+':'+(b.staffLimit??'')+':'+(b.active!==false?1:0)+':'+(b.materialsDelivered||0)+':'+(b.materialsInTransit||0)+':'+(b.priority||1)+':'+(b.manual?1:0)+':'+Math.round((b.upgradeProgress??-1)*100)+(b.variant?':'+b.variant:'')+';';
  if(b.type==='warehouse'){
   // Read configured exceptions without normalizing/mutating the building.
   const closed=INDUSTRIAL_WAREHOUSE_KINDS.filter(k=>b.accept?.[k]===false);
   if(closed.length)s+='|WA'+b.id+':'+closed.join(',')+';';
  }
 }
 s+='|RC'+JSON.stringify(roleCaps||{})+'|WO'+JSON.stringify(workOptions||{});
 if(resources.autoFarm)s+='|fixedFarm';
 s+=gameApiTerritorySignature();
 let h=2166136261>>>0;
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}
 return h.toString(16).padStart(8,'0');
}
function gameApiAdvice(){
 if(typeof lessonAdviceProjection!=='function')return null;
 const {text:a,linked,decision:b}=lessonAdviceProjection();
 if(!a)return null;
 const out={title:a[0],note:a[1],level:a[2],source:b?'decision':'diagnostic'};
 // The UI's standalone warnings still retain their original priority/text.
 // A structured build action must use the matching decision's title/reason;
 // preserve an unrelated warning separately and label its legacy note excerpt.
 if(b&&!linked){
  out.diagnostic={title:a[0],note:a[1],level:a[2]};
  out.title=b.title;
  out.note=b.reason+'。独立诊断：'+a[0]+'：'+a[1];
 }
 if(b){
  out.id=b.id||null;
  out.building=b.type||null;
  out.action=b.action||null;
  out.shortage=b.shortage||'';
  out.prerequisite=b.prerequisite||'';
  out.hint=b.hint||'';
  out.phase=b.phase||'build';
  out.phaseLabel=b.phaseLabel||'';
  out.waitFor=b.waitFor||null;
  out.nextCheck=b.nextCheck??0;
  // 统一建议事实源（audit 2027-01-02）：goal/deadline/feasible/blockedReason 与标题、动作同源。
  out.goal=b.goal||null;
  out.deadline=b.deadline??null;
  out.feasible=b.feasible??null;
  out.blockedReason=b.blockedReason??null;
  out.targetCost=b.targetCost||null;
  out.woodGap=b.woodGap||0;
  out.stoneGap=b.stoneGap||0;
 }
 return out;
}
// Current raid is visible in the HUD. Forecast the remaining route only, using towers that can fire now.
function gameApiActiveRaid(){
 if(!raid)return null;
 const spawn=raidSpawnPoint(),length=Math.hypot(RAID_TARGET_X-spawn.x,RAID_TARGET_Z-spawn.z);
 const distance=Math.hypot(RAID_TARGET_X-raid.x,RAID_TARGET_Z-raid.z);
 const traveled=Math.max(0,length-distance);
 const intervals=[],towerIds=[],currentlyInRange=[];
 for(const b of buildings){
  if(!b||b.removed||b.type!=='watch'||b.active===false||b.progress<1)continue;
  const stats=watchStatsFor(b),coverage=watchPathCoverage(b.x,b.z,stats.range);
  if(Math.hypot(b.x-raid.x,b.z-raid.z)<=stats.range)currentlyInRange.push(b.id);
  if(!coverage||coverage.end<=traveled)continue;
  intervals.push({start:Math.max(0,coverage.start-traveled),end:coverage.end-traveled,dps:stats.dps});
  towerIds.push(b.id);
 }
 const forecast=watchCombinedDamage(intervals,raid.hp);
 const breachSeconds=Math.max(0,distance-RAID_BREACH_RADIUS)/RAID_WOLF_SPEED;
 return {basis:'remainingRouteWithOperationalTowers',time:gameApiRound(gameTime,2),
  x:gameApiRound(raid.x,2),z:gameApiRound(raid.z,2),hp:gameApiRound(Math.max(0,raid.hp),2),maxHp:raid.maxHp,
  breachSeconds:gameApiRound(breachSeconds,2),projectedDamage:gameApiRound(forecast.totalDamage,2),
  projectedRemainingHp:gameApiRound(Math.max(0,raid.hp-forecast.totalDamage),2),
  intercept:forecast.killSec!==null,killSeconds:forecast.killSec===null?null:gameApiRound(forecast.killSec,2),
  towerIds,currentlyInRange,estimate:'continuous_noFutureConstruction'};
}

function gameApiObserve(){
 const clearingIndex=indexSiteClearing();
 const pop=villagers.length;
 const fuelTarget=fuelCoverTarget();
 const fuelStock=typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood||0);
 const outlook=foodOutlook();
 const horizon=foodHorizon();
 const storage=gameApiStorageStats();
 const facts=new Map(buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isJobType(b.type)).map(b=>[b.id,productionFacts(b)]));
 const labor=gameApiLaborStats(facts);
 const tools=gameApiToolsStats();
 const growth=typeof growthBlockReason==='function'?growthBlockReason():{code:'unknown',text:''};
 return {
  version:GAME_API_VERSION,materialVersion:MATERIAL_ECONOMY_VERSION,frontierVersion:FRONTIER_VERSION,terrainVersion:TERRAIN_VERSION,frontierCampAvailable:frontierCampAvailable(),...(strictFrontierEnabled()?{frontierLayout:grid.frontierLayoutPlan??null}:{}),
  territory:territorySnapshot(),
  revision:gameApiStateRevision(),
  time:gameApiRound(gameTime,2),year,season:['春','夏','秋','冬'][seasonIndex],seasonIndex,seasonTime:gameApiRound(seasonTime,2),
  population:{count:pop,cap:popCap(),housing:housingSummary(),ready:labor.ready,health:gameApiRound(resources.health??85,1),happiness:gameApiRound(resources.happiness??85,1),growthBlock:growth},
  resources:{food:gameApiRound(resources.food,2),grain:gameApiRound(totalGrain(),2),flour:gameApiRound(totalFlour(),2),bread:gameApiRound(resources.foodTypes?.bread||0,2),wood:gameApiRound(industrialStockTotal('wood'),2),stone:gameApiRound(industrialStockTotal('stone'),2),firewood:gameApiRound(resources.firewood||0,2),tools:gameApiRound(resources.tools,2),ore:gameApiRound(industrialStockTotal('ore'),2),leather:gameApiRound(resources.leather||0,2),clothes:gameApiRound(resources.clothes||0,2)},
  wood:{central:gameApiRound(resources.wood,2),constructionReserved:gameApiRound(reservedWood(),2),playerReserved:gameApiRound(woodPolicy.playerReserve(),2),available:gameApiRound(woodPolicy.available(),2)},
  needs:{annualFoodDemand:gameApiRound(gameApiAnnualFoodDemand(pop),2),foodCoverageSeconds:Number.isFinite(horizon.seconds)?gameApiRound(horizon.seconds,1):null,
   foodOutlook:{safeScope:'stockAndSownHarvestOnly',reserveMin:FOOD_FORECAST.reserveMin,shortStockThreshold:12,safe:outlook.safe,short:outlook.short,horizon:gameApiRound(outlook.horizon,1),minStock:gameApiRound(outlook.minStock,2),expectedEdible:gameApiRound(outlook.expectedEdible,2),naturalTrend:naturalFoodTrend(outlook),nextArrival:Number.isFinite(outlook.nextArrival)?gameApiRound(outlook.nextArrival,1):null,nextMaturity:Number.isFinite(outlook.field.eta)?gameApiRound(outlook.field.eta,1):null,nextHarvest:outlook.arrivals.length?gameApiRound(outlook.arrivals[0].harvestEta,1):null,forecastKind:outlook.forecastKind,projectedEndStock:gameApiRound(outlook.projectedEndStock,2),stockOnly:{need:gameApiRound(outlook.stockOnly.need,2),minStock:gameApiRound(outlook.stockOnly.minStock,2),safe:outlook.stockOnly.safe}}},
  firewood:{global:gameApiRound(resources.firewood||0,2),housingStock:gameApiRound(fuelStock,2),winterTarget:gameApiRound(fuelTarget,2),coverage:fuelTarget>0?gameApiRound(fuelStock/fuelTarget,3):1,shortfall:gameApiRound(Math.max(0,fuelTarget-fuelStock),2)},
  tools,
  activeRaid:gameApiActiveRaid(),
  wildlife:wildlifeSummary(),
  frost:{...p2.frost.quote(),hitAt:p2.frost.config.hitAt,loss:p2.frost.config.loss},
  storage,
  ...(industrialWarehouseStats().count?{warehouses:industrialWarehouseStats()}:{}),
  labor,
  production:{observed:gameApiProductionWindow(),targets:typeof productionTargets==='function'?productionTargets():null},
  buildings:buildings.filter(b=>b&&!b.removed).map(b=>gameApiBuildingSummary(b,clearingIndex,facts.get((b.region?.[0]??b).id))),
  fields:gameApiFieldsSummary(),
  clearing:gameApiClearingTasks(),
  roads:gameApiRoadSummary(),
  challenge:gameApiChallengeState(),
  diagnostics:{advice:gameApiAdvice()},
  events:gameApiEvents(),
 };
}
function gameApiNumber(v){return typeof v==='number'&&Number.isFinite(v);}
function gameApiFail(error,code='badArguments'){return {ok:false,error,code};}
// World grid centers are (i - HALF + .5). Invert the rounded scan coordinates,
// then check the exact same anchor predicates before treating one rot as a witness.
function gameApiBuildScanAnchor(x,z){
 const ix=x-Math.round(.5-HALF_W),iz=z-Math.round(.5-HALF_H);
 if(ix<0||ix>=GRID_W||iz<0||iz>=GRID_H)return false;
 const t=grid[iz*GRID_W+ix];
 return gameApiSiteAnchor(t)&&Math.round(t.wx)===x&&Math.round(t.wz)===z;
}
function gameApiBuildState(type,base){
 const def=buildingDefs[type]||{},cost=def.cost||{};
 const shortage=buildingShortage(cost);
 const siteCount=gameApiSiteCount(type,base);
 const disabledReason=buildingFeatureBlockReason(type),disabled=!!disabledReason;
 const reasons=[];
 if(shortage)reasons.push('shortage');
 if(siteCount<=0)reasons.push('no_legal_site');
 if(disabled)reasons.push('disabled');
 return {funded:!shortage,hasLegalSite:siteCount>0,disabled,siteCount,siteCountExact:true,
  allowed:reasons.length===0,reasons,shortage:shortage||'',disabledReason};
}
function gameApiActiveGuardReason(b,want){
 if(!b)return '建筑不存在';
 if(want===false&&b.active!==false)return housingClosurePlan(b).reason;
 return '';
}
function gameApiBuildingActionDescriptors(b,want=()=>true){
 const out=[];
 if(want('setActive')){
  const enableReason=gameApiActiveGuardReason(b,true);
  const disableReason=gameApiActiveGuardReason(b,false);
  out.push({type:'setActive',buildingId:b.id,building:b.type,active:true,allowed:!enableReason,reasons:enableReason?['resident_guard']:[],reason:enableReason});
  out.push({type:'setActive',buildingId:b.id,building:b.type,active:false,allowed:!disableReason,reasons:disableReason?['resident_guard']:[],reason:disableReason});
 }
 if(want('setPriority'))out.push({type:'setPriority',buildingId:b.id,building:b.type,current:b.priority||1,min:1,max:3,allowed:true,reasons:[]});
 if(want('demolish')){
  const dr=demolitionBlockReason(b);
  out.push({type:'demolish',buildingId:b.id,building:b.type,allowed:!dr,reasons:dr?['demolish_guard']:[],reason:dr});
 }
 const upgrade=buildingUpgradeActions.some(want)?buildingUpgrade(b):null;
 if(upgrade&&want(upgrade.action)&&b.upgradeProgress==null){
  const reasons=[],shortage=buildingShortage({stone:upgrade.stone});
  if(b.active===false)reasons.push('inactive');
  if(shortage)reasons.push('shortage');
  out.push({type:upgrade.action,buildingId:b.id,building:b.type,allowed:!reasons.length,reasons,
   cost:{stone:upgrade.stone},effect:buildingUpgradeEffect(upgrade)});
 }
 if(want('setStaff')&&b.progress>=1&&p2.isProductive(b.type)){
  const head=b.region?.[0]??b,max=maxJobs(head)||0,limit=head.staffLimit??max;
  out.push({type:'setStaff',buildingId:b.id,building:b.type,current:limit,min:0,max,allowed:true,reasons:[]});
 }
 if(want('setWarehouseAccept')&&b.progress>=1&&b.type==='warehouse'){
  industrialWarehouseNormalize(b);
  for(const kind of INDUSTRIAL_WAREHOUSE_KINDS){
   const current=industrialWarehouseAccepts(b,kind);
   out.push({type:'setWarehouseAccept',buildingId:b.id,building:b.type,kind,current,enabled:!current,allowed:true,reasons:[]});
  }
 }
 if((want('setFieldAuto')||want('setFieldCrop')||want('setFallow'))&&b.progress>=1&&isField(b)){
  const head=b.region?.[0]??b,group=fieldGroup(b),allFallow=group.every(p=>p.fallow);
  if(want('setFieldAuto'))out.push({type:'setFieldAuto',buildingId:b.id,building:b.type,current:!!head.manual,allowed:true,reasons:[]});
  if(want('setFieldCrop'))out.push({type:'setFieldCrop',buildingId:b.id,building:b.type,current:fieldCropId(b),options:Object.keys(cropDefinitions||{}),allowed:true,reasons:[]});
  if(want('setFallow'))out.push({type:'setFallow',buildingId:b.id,building:b.type,fallow:!allFallow,current:allFallow,allowed:true,reasons:[]});
 }
 if(want('setStopAt')&&siteStockKey&&siteStockKey(b.type)!=null)out.push({type:'setStopAt',buildingId:b.id,building:b.type,current:b.stopAt??null,key:siteStockKey(b.type),allowed:true,reasons:[]});
 if((want('setForestOption')||want('setForestSpecies'))&&b.progress>=1&&b.type==='lumber'){
  const fo=forestOptions(b);
  if(want('setForestOption'))out.push({type:'setForestOption',buildingId:b.id,building:b.type,key:'cut',current:!!fo.cut,enabled:!fo.cut,allowed:true,reasons:[]});
  if(want('setForestOption'))out.push({type:'setForestOption',buildingId:b.id,building:b.type,key:'plant',current:!!fo.plant,enabled:!fo.plant,allowed:true,reasons:[]});
  if(want('setForestSpecies'))out.push({type:'setForestSpecies',buildingId:b.id,building:b.type,current:b.plantSpecies||'oak',options:Object.keys(treeSpecies||{}),allowed:true,reasons:[]});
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
 const rawLimit=Number(options.siteLimit);
 const siteLimit=Number.isFinite(rawLimit)?Math.max(0,Math.min(12,Math.round(rawLimit))):includeSites?3:0;
 const actions=[];
 // Optional query scope. Omitted or non-array types preserves the full public catalog.
 // Dispatch before generating rows, rather than filtering a fully-computed catalog.
 const types=Array.isArray(options.types)?new Set(options.types):null;
 const want=type=>!types||types.has(type);
 const buildRows=[];
 if(want('build')||want('buildArea')){
  const baseSig=gameApiSiteBaseSignature();
  for(const type of gameApiCatalog()){
   const def=buildingDefs[type],cost=def?.cost||{};
   const st=gameApiBuildState(type,baseSig);
   const row={type:'build',building:type,label:def.label,cost:{...cost},
    funded:st.funded,disabled:st.disabled,hasLegalSite:st.hasLegalSite,
    siteCount:st.siteCount,siteCountExact:true,siteCountCapped:false,
    shortage:st.shortage,allowed:st.allowed,reasons:st.reasons,
    effects:{jobs:def.jobs||0,beds:def.beds||0,annualFoodDemandDelta:def.beds?gameApiRound(def.beds*gameApiAnnualFoodDemand(1),2):0}};
   if(want('build')&&includeSites&&siteLimit>0&&!st.disabled){
    row.sites=gameApiSites(type,siteLimit,baseSig);
    row.sitesTruncated=st.siteCount>row.sites.length;
   }
   buildRows.push(row);
   if(want('build'))actions.push(row);
  }
 }
 const anyBuildable=buildRows.some(a=>a.allowed);
 if(want('buildArea'))actions.push({type:'buildArea',allowed:anyBuildable,reasons:anyBuildable?[]:['no_buildable_building'],maxCells:GAME_API_MAX_BUILD_AREA_CELLS,
  buildings:buildRows.filter(a=>a.allowed).map(a=>a.building)});
 if(want('clearCells'))for(const tool of ['quarry','fell','clearLand']){
  const available=gameApiClearingCount(tool);
  actions.push({type:'clearCells',tool,available,maxCells:GAME_API_MAX_BUILD_AREA_CELLS,allowed:available>0,reasons:available>0?[]:['no_target']});
 }
 if(want('planRoad'))actions.push({type:'planRoad',allowed:true,reasons:[],maxCells:GAME_API_MAX_BUILD_AREA_CELLS,woodPerTile:roadPriceWood(false),bridgeWood:roadPriceWood(true),stonePerTile:roadPriceStone(false),upgradeWood:true});
 if(want('cancelRoad'))for(const j of gameApiRoadJobsSummary())actions.push({type:'cancelRoad',x:j.x,z:j.z,cost:j.cost,...(j.stone?{stone:true,costStone:j.costStone}:{}),...(j.upgrade?{upgrade:true}:{}),allowed:true,reasons:[]});
 if(['setActive','setPriority','demolish',...buildingUpgradeActions,'setStaff','setWarehouseAccept','setFieldAuto','setFieldCrop','setFallow','setStopAt','setForestOption','setForestSpecies'].some(want))
  for(const b of buildings)if(b&&!b.removed)actions.push(...gameApiBuildingActionDescriptors(b,want));
 if(want('setRoleCap'))for(const role of gameApiRoleKeys()){
  actions.push({type:'setRoleCap',role,current:roleCaps[role]??null,defaultCap:gameApiRoleDefaultCap(role),min:0,allowed:true,reasons:[]});
 }
 if(want('setWorkOption'))for(const key of GAME_API_WORK_KEYS){
  actions.push({type:'setWorkOption',key,current:gameApiWorkOption(key),allowed:true,reasons:[]});
 }
 if(want('coverFrost')){
  const frost=p2.frost.quote();
  actions.push({type:'coverFrost',allowed:frost.allowed,reasons:frost.code?[frost.code]:[],reason:frost.reason,beds:frost.beds,cost:{wood:frost.wood}});
 }
 if(want('unlockTerritory'))for(const [tx,tz] of f4UnlockableTerritories())actions.push({type:'unlockTerritory',tx,tz,allowed:true,reasons:[]});
 if(want('advance'))actions.push({type:'advance',allowed:true,reasons:[],minSeconds:GAME_API_DT,maxSeconds:GAME_API_MAX_ADVANCE,stepSeconds:GAME_API_DT});
 return {version:GAME_API_VERSION,revision:gameApiStateRevision(),time:gameApiRound(gameTime,2),actions};
}
function gameApiWorkOption(key){return key==='farmReserve'?!!resources.autoFarm:!!workOptions[key]}
function gameApiSetWorkOption(key,enabled){
 if(key==='farmReserve'){
  setFarmReserve(enabled);
  return {ok:true,result:{key,enabled:gameApiWorkOption(key)}};
 }
 workOptions[key]=!!enabled;
 if(key==='posts')for(const v of villagers)v.post=workOptions.posts&&onProduction(v)&&v.job.type==='lumber'&&!v.farmPost?v.job:null;
 if(key==='crops')for(const b of buildings)if(isField(b))syncBeds(b);
 shadowDirty=true;
 if(typeof syncStockpile==='function')syncStockpile();
 return {ok:true,result:{key,enabled:workOptions[key]}};
}
function gameApiRequireBuildingId(value){
 if(!Number.isInteger(value)||value<=0)return gameApiFail('buildingId 必须是正整数','badArguments');
 const b=gameApiBuilding(value);
 if(!b)return gameApiFail(`建筑不存在：${value}`,'notFound');
 return {ok:true,b};
}
const GAME_API_MAX_BUILD_AREA_CELLS=4096;
// 批量建造（如连片耕地）：全局阶段/资源/功能/是否有合法选址只检查一次；
// 随后按给定格序逐格做局部 canPlace 与资源检查，并复用统一 placeBuilding 实现。
// 语义与逐格 execute(build) 等价：顺序部分成功，已成功格不回滚，失败格返回原因。
function gameApiExecuteBuildArea(action,buildType,rot,variant,resolvedPlace){
 const cells=action.cells;
 if(!Array.isArray(cells)||cells.length===0)return gameApiFail('buildArea 需要非空的 cells 数组','badArguments');
 if(cells.length>GAME_API_MAX_BUILD_AREA_CELLS)return gameApiFail(`buildArea 单次最多 ${GAME_API_MAX_BUILD_AREA_CELLS} 格`,'badArguments');
 for(let i=0;i<cells.length;i++){
  const c=cells[i];
  if(!c||typeof c!=='object'||Array.isArray(c)||!Number.isInteger(c.x)||!Number.isInteger(c.z))
   return gameApiFail(`buildArea 的 cells[${i}] 需要整数坐标 x z`,'badArguments');
 }
 const st=gameApiBuildState(buildType);
 if(st.reasons.includes('shortage'))return gameApiFail(st.shortage||'资源不足','shortage');
 if(st.reasons.includes('no_legal_site'))return gameApiFail('地图上没有合法选址','no_legal_site');
 if(st.disabled)return gameApiFail(st.disabledReason,'disabled');
 const def=buildingDefs[buildType]||{},canonicalType=resolvedPlace.canonicalType;
 const results=[];
 let succeeded=0;
 for(const cell of cells){
  const x=cell.x,z=cell.z;
  // 与单格 execute(build) 的检查顺序一致：批内剩余资源不足优先于该格选址阻塞。
  const shortage=buildingShortage(def.cost||{});
  if(shortage){
   results.push({ok:false,x,z,code:'shortage',error:shortage});
   continue;
  }
  if(!canPlace(buildType,x,z,rot)){
   results.push({ok:false,x,z,code:'blocked',error:placeBlockReason(buildType,x,z,rot)||'无法在此建造'});
   continue;
  }
  const ok=placeBuilding(buildType,x,z,rot,false,true,variant);
  if(!ok){
   results.push({ok:false,x,z,code:'rejected',error:'游戏拒绝下单（材料或条件不足）'});
   continue;
  }
  const b=buildings.filter(q=>q&&!q.removed&&q.x===x&&q.z===z&&q.type===canonicalType).at(-1);
  results.push({ok:true,x,z,rot,buildingId:b?.id??null});
  succeeded++;
  clearDropFootprint();
 }
 const failures=results.filter(r=>!r.ok);
 const result={mode:'partial_sequential',building:buildType,rot,requested:cells.length,succeeded,failed:failures.length,
  complete:failures.length===0,partial:succeeded>0&&failures.length>0,results,failures};
 if(succeeded>0)refreshHUD();
 if(succeeded===0){
  const first=failures[0]||{code:'rejected',error:'没有可建造的格'};
  return {ok:false,code:first.code,error:first.error,result};
 }
 return {ok:true,result};
}
function gameApiExecute(action){
 if(!action||typeof action!=='object'||Array.isArray(action))return gameApiFail('动作必须是带 type 的对象','badArguments');
 const type=action.type;
 if(typeof type!=='string'||!type)return gameApiFail('动作缺少 type','badArguments');
 if(type==='coverFrost')return p2.frost.cover();
 if(type==='unlockTerritory'){
  if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return gameApiFail('仅 F4 世界支持领土扩张','unsupported');
  if(!Number.isInteger(action.tx)||!Number.isInteger(action.tz))return gameApiFail('unlockTerritory 需要整数坐标 tx tz','badArguments');
  const r=typeof unlockF4Territory==='function'?unlockF4Territory(action.tx,action.tz):{ok:false,code:'unsupported',error:'领土扩张不可用'};
  if(!r.ok)return gameApiFail(r.error,r.code||'rejected');
  refreshHUD();
  return {ok:true,result:r.result};
 }
 if(type==='build'){
  const buildType=action.building??action.buildingType;
  if(typeof buildType!=='string'||!buildType)return gameApiFail('build 需要 building','badArguments');
  if(!buildingDefs[buildType])return gameApiFail(`未知建筑类型：${buildType}`,'unknownBuilding');
  if(!Number.isInteger(action.x)||!Number.isInteger(action.z))return gameApiFail('build 需要整数坐标 x z','badArguments');
  const rot=action.rot===undefined?0:action.rot;
  if(!Number.isInteger(rot)||rot<0||rot>3)return gameApiFail('rot 必须是 0–3 的整数','badArguments');
  const variant=action.variant;
  if(variant!==undefined&&(typeof variant!=='string'||!variant))return gameApiFail('variant 必须是非空字符串','badArguments');
  let resolvedPlace;
  try{resolvedPlace=resolveBuilding(buildType,variant)}catch(e){return gameApiFail(e.message||'建筑变体不合法','badArguments')}
  if(resolvedPlace.variantMeta?.upgradeOnly)return gameApiFail('该变体只能通过原地升级获得','blocked');
  const shortage=buildingShortage(buildingDefs[buildType].cost||{});
  if(shortage)return gameApiFail(shortage,'shortage');
  const disabled=buildingFeatureBlockReason(buildType);
  const legal=!disabled&&gameApiBuildScanAnchor(action.x,action.z)?canPlace(buildType,action.x,action.z,rot):null;
  // A legal rotation at an eligible scan anchor already proves count > 0.
  // Without that witness, the precise map-wide diagnosis still takes priority.
  if(legal!==true&&gameApiSiteCount(buildType)<=0)return gameApiFail('地图上没有合法选址','no_legal_site');
  if(disabled)return gameApiFail(disabled,'disabled');
  if(!(legal??canPlace(buildType,action.x,action.z,rot)))return gameApiFail(placeBlockReason(buildType,action.x,action.z,rot)||'无法在此建造','blocked');
  const ok=placeBuilding(buildType,action.x,action.z,rot,false,false,variant);
  if(!ok)return gameApiFail('游戏拒绝下单（材料或条件不足）','rejected');
  const b=buildings.filter(q=>q&&!q.removed&&q.x===action.x&&q.z===action.z&&q.type===resolvedPlace.canonicalType).at(-1);
  return {ok:true,result:{buildingId:b?.id??null,building:buildType,x:action.x,z:action.z,rot}};
 }
 if(type==='buildArea'){
  const buildType=action.building??action.buildingType;
  if(typeof buildType!=='string'||!buildType)return gameApiFail('buildArea 需要 building','badArguments');
  if(!buildingDefs[buildType])return gameApiFail(`未知建筑类型：${buildType}`,'unknownBuilding');
  const rot=action.rot===undefined?0:action.rot;
  if(!Number.isInteger(rot)||rot<0||rot>3)return gameApiFail('rot 必须是 0–3 的整数','badArguments');
  const variant=action.variant;
  if(variant!==undefined&&(typeof variant!=='string'||!variant))return gameApiFail('variant 必须是非空字符串','badArguments');
  let resolvedPlace;
  try{resolvedPlace=resolveBuilding(buildType,variant)}catch(e){return gameApiFail(e.message||'建筑变体不合法','badArguments')}
  if(resolvedPlace.variantMeta?.upgradeOnly)return gameApiFail('该变体只能通过原地升级获得','blocked');
  return gameApiExecuteBuildArea(action,buildType,rot,variant,resolvedPlace);
 }
 if(type==='advance'){
  const seconds=action.seconds;
  if(!gameApiNumber(seconds))return gameApiFail('advance 需要数字 seconds','badArguments');
  if(seconds<=0)return gameApiFail('advance 需要正数秒数','badArguments');
  if(seconds>GAME_API_MAX_ADVANCE)return gameApiFail(`单次 advance 最多 ${GAME_API_MAX_ADVANCE} 秒`,'outOfRange');
  const rawTicks=seconds/GAME_API_DT,tickCount=Math.round(rawTicks);
  if(Math.abs(rawTicks-tickCount)>1e-6)return gameApiFail(`advance 的 seconds 必须是 ${GAME_API_DT} 的整数倍`,'badArguments');
  for(let i=0;i<tickCount;i++)stepWorld(GAME_API_DT);
  return {ok:true,result:{advanced:gameApiRound(tickCount*GAME_API_DT,2),time:gameApiRound(gameTime,2)}};
 }
 if(buildingUpgradeActions.includes(type)){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b,upgrade=buildingUpgrade(b);
  if(upgrade?.action!==type||b.upgradeProgress!=null||b.active===false)return gameApiFail('只能升级已启用、已完工且未在改造的对应建筑','blocked');
  const shortage=buildingShortage({stone:upgrade.stone});
  if(shortage)return gameApiFail(shortage,'shortage');
  const site=makeConstructionSite(b.type,b.x,b.z,b.rot);
  world.add(site);b.site=site;b.upgradeProgress=0;
  industrialSpendCentralFirst('stone',upgrade.stone);
  refreshHUD();
  return {ok:true,result:{buildingId:b.id,stone:upgrade.stone}};
 }
 if(type==='demolish'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const why=demolitionBlockReason(v.b);
  if(why)return gameApiFail(why,'blocked');
  const old=selected;selected=v.b;
  try{demolishSelected()}finally{selected=old&&!old.removed?old:null}
  const ok=!buildings.includes(v.b);
  return ok?{ok:true,result:{removed:v.b.id}}:gameApiFail('拆除失败','rejected');
 }
 if(type==='setActive'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  if(typeof action.active!=='boolean')return gameApiFail('setActive 需要布尔值 active','badArguments');
  const want=action.active,why=gameApiActiveGuardReason(v.b,want);
  if(why)return gameApiFail(why,'blocked');
  const b=v.b,closing=b.active!==false&&b.progress>=1&&want===false;
  const housing=closing&&familyEnabled()&&(b.type==='house'||b.type==='dorm')?housingClosurePlan(b):null;
  if(housing&&!housing.ok)return gameApiFail(housing.reason,'blocked');
  const displaced=closing&&!housing&&b.type==='house'?villagers.filter(q=>q.homeHouseKey===houseKey(b)):[];
  if(housing)applyFamilyRelocation(housing,b);
  for(const q of displaced)releaseHome(q);
  b.active=want;
  if(typeof markChannelNetworkDirty==='function'&&(b.type==='channel'||b.type==='well'||b.type==='waterwheel'))markChannelNetworkDirty('setActive:'+b.type);
  markDispatchDirty('gameApi.setActive');
  if(displaced.length)reassignDisplacedHomes(displaced);
  sharePlan(b);refreshHUD();
  return {ok:true,result:{buildingId:b.id,active:b.active}};
 }
 if(type==='setPriority'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const p=action.priority;
  if(!Number.isInteger(p)||p<1||p>3)return gameApiFail('priority 须为 1–3 的整数','badArguments');
  v.b.priority=p;sharePlan(v.b);refreshHUD();
  return {ok:true,result:{buildingId:v.b.id,priority:v.b.priority}};
 }
 if(type==='setWarehouseAccept'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  if(v.b.type!=='warehouse'||v.b.progress<1)return gameApiFail('只有已完工的工业堆场可设置接收物资','blocked');
  if(!INDUSTRIAL_WAREHOUSE_KINDS.includes(action.kind))return gameApiFail('kind 必须是 wood、stone 或 ore','badArguments');
  if(typeof action.enabled!=='boolean')return gameApiFail('setWarehouseAccept 需要布尔值 enabled','badArguments');
  p2.setWarehouseAccept(v.b,action.kind,action.enabled);
  return {ok:true,result:{buildingId:v.b.id,kind:action.kind,enabled:industrialWarehouseAccepts(v.b,action.kind)}};
 }
 if(type==='setStaff'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const raw=v.b,b=raw.region?.[0]??raw;
  if(b.progress<1||!p2.isProductive(b.type))return gameApiFail('只有已完工的生产建筑可调岗位','blocked');
  const max=maxJobs(b)||0,current=b.staffLimit??max;
  const hasLimit=action.limit!==undefined,hasDelta=action.delta!==undefined;
  if(hasLimit===hasDelta)return gameApiFail('setStaff 需要且只能提供 limit 或 delta 之一','badArguments');
  const value=hasLimit?action.limit:action.delta;
  if(!gameApiNumber(value)||!Number.isInteger(value))return gameApiFail(hasLimit?'limit 必须是整数':'delta 必须是整数','badArguments');
  const target=hasLimit?value:current+value;
  if(target<0||target>max)return gameApiFail(`岗位上限须在 0–${max} 之间`,'outOfRange');
  adjustStaff(b,target-current);refreshHUD();
  return {ok:true,result:{buildingId:raw.id,headId:b.id,staffLimit:b.staffLimit,previous:current,max}};
 }
 if(type==='setRoleCap'){
  const role=action.role;
  if(typeof role!=='string'||!role)return gameApiFail('setRoleCap 需要 role','badArguments');
  if(!gameApiRoleKeys().includes(role))return gameApiFail(`未知职业：${role}`,'unknownRole');
  const current=roleCaps[role]??gameApiRoleDefaultCap(role);
  if(action.limit==='reset'){
   changeRoleCap(role,'reset');
  }else{
   const limit=action.limit;
   if(!Number.isInteger(limit)||limit<0)return gameApiFail('limit 须为非负整数或 reset','badArguments');
   changeRoleCap(role,limit-current);
  }
  refreshHUD();
  return {ok:true,result:{role,cap:roleCaps[role]??null}};
 }
 if(type==='setStopAt'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b;
  if(siteStockKey(b.type)==null)return gameApiFail('该建筑没有库存停产线','blocked');
  const raw=action.value,prior=b.stopAt;
  if(raw===null||raw==='auto')b.stopAt=undefined;
  else if(gameApiNumber(raw)&&raw>=0)b.stopAt=raw;
  else return gameApiFail('value 须为非负数、null 或 auto','badArguments');
  if(prior!==b.stopAt)markDispatchDirty('gameApi.setStopAt');
  refreshHUD();
  return {ok:true,result:{buildingId:b.id,stopAt:b.stopAt??null}};
 }
 if(type==='setFieldCrop'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b;
  if(!isField(b))return gameApiFail('不是农田/耕地','notFound');
  if(b.progress<1)return gameApiFail('农田尚未完工','blocked');
  if(typeof action.crop!=='string'||!cropDefinitions[action.crop])return gameApiFail(`未知作物：${action.crop}`,'unknownCrop');
  setFieldCrop(b,action.crop);
  return {ok:true,result:{buildingId:b.id,crop:action.crop}};
 }
 if(type==='setFallow'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b;
  if(!isField(b))return gameApiFail('不是农田/耕地','notFound');
  if(b.progress<1)return gameApiFail('农田尚未完工','blocked');
  if(typeof action.fallow!=='boolean')return gameApiFail('setFallow 需要布尔值 fallow','badArguments');
  for(const p of fieldGroup(b))p.fallow=action.fallow;
  refreshHUD();
  return {ok:true,result:{buildingId:b.id,fallow:action.fallow,cells:fieldGroup(b).length}};
 }
 if(type==='setFieldAuto'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  if(!isField(v.b))return gameApiFail('不是农田/耕地','notFound');
  if(v.b.progress<1)return gameApiFail('农田尚未完工','blocked');
  setFieldAuto(v.b);refreshHUD();
  return {ok:true,result:{buildingId:v.b.id,manual:!!v.b.manual}};
 }
 if(type==='setForestOption'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b;
  if(b.type!=='lumber')return gameApiFail('不是护林小屋','notFound');
  if(b.progress<1)return gameApiFail('护林小屋尚未完工','blocked');
  if(action.key!=='cut'&&action.key!=='plant')return gameApiFail('key 须为 cut 或 plant','badArguments');
  if(typeof action.enabled!=='boolean')return gameApiFail('setForestOption 需要布尔值 enabled','badArguments');
  setForestOption(b,action.key,action.enabled);
  return {ok:true,result:{buildingId:b.id,key:action.key,enabled:!!forestOptions(b)[action.key]}};
 }
 if(type==='setForestSpecies'){
  const v=gameApiRequireBuildingId(action.buildingId);if(!v.ok)return v;
  const b=v.b;
  if(b.type!=='lumber')return gameApiFail('不是护林小屋','notFound');
  if(b.progress<1)return gameApiFail('护林小屋尚未完工','blocked');
  if(typeof action.species!=='string'||!treeSpecies[action.species])return gameApiFail(`未知树种：${action.species}`,'unknownSpecies');
  setForestPlantSpecies(b,action.species);
  return {ok:true,result:{buildingId:b.id,species:b.plantSpecies||'oak'}};
 }
 if(type==='setWorkOption'){
  const key=action.key;
  if(typeof key!=='string'||!GAME_API_WORK_KEYS.includes(key))return gameApiFail('不支持的工作开关','badArguments');
  if(typeof action.enabled!=='boolean')return gameApiFail('setWorkOption 需要布尔值 enabled','badArguments');
  const r=gameApiSetWorkOption(key,action.enabled);
  if(r.ok)refreshHUD();
  return r;
 }
 if(type==='planRoad'){
  if(action.stone!==undefined&&typeof action.stone!=='boolean')return gameApiFail('planRoad 的 stone 须为布尔值','badArguments');
  const stone=action.stone===true;
  let tiles;
  if(Array.isArray(action.cells)){
   if(!action.cells.length||action.cells.length>GAME_API_MAX_BUILD_AREA_CELLS)return gameApiFail(`planRoad 需要 1–${GAME_API_MAX_BUILD_AREA_CELLS} 格 cells`,'badArguments');
   tiles=[];
   for(const c of action.cells){
    if(!c||typeof c!=='object'||!Number.isInteger(c.x)||!Number.isInteger(c.z)||c.x<0||c.z<0||c.x>=GRID_W||c.z>=GRID_H)
     return gameApiFail('planRoad 的 cells 需要地图内整数坐标 x z','badArguments');
    const t=grid[c.z*GRID_W+c.x];
    if(!t)return gameApiFail('planRoad 坐标没有对应地块','badArguments');
    tiles.push(t);
   }
  }else if(action.from&&action.to){
   const rp=gameApiRoadPath(action.from,action.to,{stone});
   if(!rp.ok)return gameApiFail(rp.why||'道路不通','blocked');
   tiles=rp.path.map(([x,z])=>grid[z*GRID_W+x]);
  }else return gameApiFail('planRoad 需要 cells 数组或 from/to 坐标','badArguments');
  const q=roadQuote(tiles,{stone});
  if(q.why)return gameApiFail(q.why,'blocked');
  const path=tiles.slice();
  if(!pave(path,false,{stone}))return gameApiFail('铺路被游戏拒绝','rejected');
  return {ok:true,result:{cells:q.fresh.map(t=>[t.x,t.z]),fresh:q.fresh.length,upgrades:q.upgrades.map(t=>[t.x,t.z]),upgradeCount:q.upgrades.length,wood:q.wood,stone:q.stone,surface:stone?'stone':'wood',bridges:q.bridges,path:path.map(t=>[t.x,t.z])}};
 }
 if(type==='cancelRoad'){
  if(!Number.isInteger(action.x)||!Number.isInteger(action.z)||action.x<0||action.z<0||action.x>=GRID_W||action.z>=GRID_H)
   return gameApiFail('cancelRoad 需要地图内整数坐标 x z','badArguments');
  const t=grid[action.z*GRID_W+action.x];
  const job=t?roadJobAt(t):null;
  if(!t||!job||(!t.roadSite&&!job.upgrade))return gameApiFail('这里没有在建道路','notFound');
  const refund=roadJobPaidWood(t),refundStone=job.stone?roadPriceStone(false):0;
  if(!cancelRoadJobAt(action.x,action.z,{refund:true}))return gameApiFail('取消失败','rejected');
  return {ok:true,result:{x:action.x,z:action.z,refund,...(refundStone?{stone:true,refundStone}:{}),...(job.upgrade?{upgrade:true}:{})}};
 }
 if(type==='clearCells'){
  const request=gameApiClearRequest(action.tool,action.cells);
  if(!request.ok)return request;
  const {tool,jobs}=request;
  if(!jobs.size)return gameApiFail('没有可清理的目标','blocked');
  for(const job of jobs.values())queueClearJob(job);
  refreshHUD();
  return {ok:true,result:{tool,queued:jobs.size,cells:[...jobs.values()].map(j=>({x:j.t.x,z:j.t.z,stone:j.stone||0,wood:clearingJobWood(j)}))}};
 }
 return gameApiFail(`未知动作类型：${type}`,'unknownAction');
}
function gameApiClearRequest(tool,cells){
  if(!['quarry','fell','clearLand'].includes(tool))return gameApiFail('clearCells 的 tool 须为 quarry、fell 或 clearLand','badArguments');
  if(!Array.isArray(cells)||cells.length===0)return gameApiFail('clearCells 需要非空的 cells 数组','badArguments');
  if(cells.length>GAME_API_MAX_BUILD_AREA_CELLS)return gameApiFail(`clearCells 单次最多 ${GAME_API_MAX_BUILD_AREA_CELLS} 格`,'badArguments');
  const tiles=[];
  for(const c of cells){
   if(!c||typeof c!=='object'||!Number.isInteger(c.x)||!Number.isInteger(c.z)||c.x<0||c.x>=GRID_W||c.z<0||c.z>=GRID_H)
    return gameApiFail('clearCells 的 cells 需要地图内整数坐标 x z','badArguments');
   const t=grid[c.z*GRID_W+c.x];
   if(!t)return gameApiFail('clearCells 坐标没有对应地块','badArguments');
   tiles.push(t);
  }
 return {ok:true,tool,...clearingQuote(tiles,tool)};
}
// A single shared pool: union the operative gathering ranges by cell and
// tree ID, then measure only touched cells. Quota parts keep all previous
// seasonal debits, including debit records from trees this quote removes.
function gameApiClearingForageIndex(){
 const cells=new Map(),used=forageCurrentUsed();
 for(const b of buildings){
  if(b.removed||b.type!=='gather'||b.progress<1||b.active===false)continue;
  for(const id of forageRangeIds(b)){
   const cell=treePositions[id].cell;
   if(!cells.has(cell))cells.set(cell,{ids:new Set(),huts:new Set()});
   cells.get(cell).ids.add(id);cells.get(cell).huts.add(b.id);
  }
 }
 return {cells,used};
}
function gameApiClearingForageImpact(jobs,index){
 const policy=foragePolicy(),ids=[],after=[],huts=new Set();
 let capacity=0,afterCapacity=0,affectedCells=0;
 for(const job of jobs){
  if(!job.trees?.length)continue;
  const cell=index.cells.get(job.key);if(!cell)continue;
  const cut=new Set(job.trees),keep=[...cell.ids].filter(id=>!cut.has(id));
  if(keep.length===cell.ids.size)continue;
  affectedCells++;
  for(const id of cell.huts)huts.add(id);
  for(const id of cell.ids)ids.push(id);
  after.push(...keep);
  capacity+=Math.min(cell.ids.size*policy.perTreeSeasonYield,policy.perCellSeasonYield);
  afterCapacity+=Math.min(keep.length*policy.perTreeSeasonYield,policy.perCellSeasonYield);
 }
 const remaining=x=>forageQuotaParts(x,index.used).reduce((sum,p)=>sum+p.amount,0);
 const remainingNow=ids.length?remaining(ids):0,remainingAfter=after.length?remaining(after):0;
 return {scope:'activeCompletedGatherers',basis:'currentSeasonQuotaNotDelivery',affectedCells,
  buildingIds:[...huts].sort((a,b)=>a-b),seasonCapacityLoss:gameApiRound(Math.max(0,capacity-afterCapacity),4),
  seasonRemainingLoss:gameApiRound(Math.max(0,remainingNow-remainingAfter),4)};
}
function gameApiClearingJobInfo(j){
 return {x:j.t.x,z:j.t.z,stone:j.stone||0,wood:clearingJobWood(j)};
}
// Independent excavation uses one normalized operation per tree (including
// saplings) or surface stone. q.progress belongs only to the current unit.
function gameApiClearingWork(jobs){
 let cells=0,units=0,remaining=0,claimedCells=0;
 for(const q of jobs){
  if(!q?.t)continue;
  const n=q.trees?.length??(q.t.type==='rock'?surfaceRockRemaining(q.t):0);
  if(n<=0)continue;
  cells++;units+=n;remaining+=n-Math.max(0,Math.min(1,q.progress||0));
  if(q.worker)claimedCells++;
 }
 return {cells,units,remainingWorkUnits:gameApiRound(remaining,4),claimedCells,
  // Full-tools normal-happiness lower bound, and conditional current-state
  // direct work only. Neither is wall time or a labor reservation.
  minimumWorkPersonSeconds:gameApiRound(remaining*P2_NORMAL_WORK_INTERVAL,4),
  atCurrentSpeedPersonSeconds:gameApiRound(remaining*toolSpeedWorkInterval(null),4)};
}
function gameApiClearingLaborImpact(jobs){
 const queued=gameApiClearingWork(excavations),additional=gameApiClearingWork(jobs);
 const workers={ready:0,idleNow:0,clearing:0,foodProductionOrTravel:0,foodLogistics:0,other:0};
 const foodBuildings=new Set(),foods=new Set(['food','hunter','rawGrain','flour']);
 for(const v of villagers){
  if(!readyWorker(v))continue;
  workers.ready++;
  if(v.state==='toRock'||v.state==='workingRock'){workers.clearing++;continue}
  const job=v.job;
  if(job&&(v.state==='toWork'||v.state==='working')&&(isField(job)||['gather','fisher','hunter','mill','bakery'].includes(job.type))){
   workers.foodProductionOrTravel++;foodBuildings.add(job.id);continue;
  }
  const lot=carryingLot(v);
  if(foods.has(lot?.kind)||foods.has(v.state==='return'?v.carry:null)){workers.foodLogistics++;continue}
  if(v.state==='idle'){workers.idleNow++;continue}
  workers.other++;
 }
 // Short stock-only context: no income, weather or raid predictions, and no
 // estimate of the change to consumption or delivery caused by an order.
 const rate=villagers.length*(seasonIndex===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
 const seconds=Math.min(30,Math.max(0,FARM_SEASON_SECONDS-seasonTime));
 const stock=Math.max(0,resources.food||0),need=rate*seconds;
 const queuePressure=queued.cells-queued.claimedCells+additional.cells>workers.idleNow;
 return {basis:'currentSnapshotNotDispatchForecast',queued,additional,workers,
  foodProductionBuildingIds:[...foodBuildings].sort((a,b)=>a-b),
  queueExceedsIdleNow:queuePressure,
  displacedFoodWorkers:null,
  stockOnly:{horizonSeconds:gameApiRound(seconds,2),food:gameApiRound(stock),consumption:gameApiRound(need),balance:gameApiRound(stock-need),
   status:rate<=0||seconds<=0?'notApplicable':stock<need-1e-8?'shortIfNoDeliveries':'sufficientIfNoDeliveries'},
  projectedFoodLoss:null};
}
function gameApiClearingQuote(tool,cells){
 const q=gameApiClearRequest(tool,cells);if(!q.ok)return q;
 const jobs=[...q.jobs.values()],index=gameApiClearingForageIndex();
 return {ok:true,tool,requestedCells:cells.length,quotedCells:jobs.length,wood:q.wood,stone:q.stone,
  forageImpact:gameApiClearingForageImpact(jobs,index),laborImpact:gameApiClearingLaborImpact(jobs),cells:jobs.map(j=>({...gameApiClearingJobInfo(j),
   treeCount:j.trees?.length||0,forageImpact:gameApiClearingForageImpact([j],index)}))};
}
function gameApiClearingCount(tool='quarry'){
 if(!['quarry','fell','clearLand'].includes(tool))return 0;
 return clearingQuote(grid,tool).jobs.size;
}
function gameApiRoadPath(from,to,opts={}){
 const stone=opts&&opts.stone===true;
 const okPt=p=>p&&typeof p==='object'&&Number.isInteger(p.x)&&Number.isInteger(p.z)&&p.x>=0&&p.z>=0&&p.x<GRID_W&&p.z<GRID_H;
 if(!okPt(from)||!okPt(to))return {ok:false,why:'起点和终点需要地图内整数坐标 x z',path:[],fresh:[],wood:0,bridges:0};
 const start=grid[from.z*GRID_W+from.x],end=grid[to.z*GRID_W+to.x];
 const path=roadPathTiles(start,end,{stone});
 if(!path.length)return {ok:false,why:roadBlockedReason([start,end],stone),path:[],fresh:[],wood:0,bridges:0};
 const q=roadQuote(path,{stone});
 return {ok:!q.why,why:q.why||'',path:path.map(t=>[t.x,t.z]),fresh:q.fresh.map(t=>[t.x,t.z]),
  upgrades:q.upgrades.map(t=>[t.x,t.z]),upgradeCount:q.upgrades.length,wood:q.wood,...(q.stone?{stone:q.stone}:{}),bridges:q.bridges,waiting:q.waiting.size};
}
function gameApiClearingSites(tool='quarry',limit=5,options=null){
 if(!['quarry','fell','clearLand'].includes(tool))return [];
 const n=Math.max(0,Math.min(64,Math.floor(Number(limit)||5)));
 if(!n)return [];
 const {jobs}=clearingQuote(grid,tool);
 const ranked=[...jobs.values()].sort((a,b)=>Math.hypot(a.t.wx,a.t.wz)-Math.hypot(b.t.wx,b.t.wz)||a.t.z-b.t.z||a.t.x-b.t.x).slice(0,n);
 const index=options?.forageImpact===true?gameApiClearingForageIndex():null;
 return ranked.map(j=>({...gameApiClearingJobInfo(j),...(index?{treeCount:j.trees?.length||0,forageImpact:gameApiClearingForageImpact([j],index)}:{})}));
}
function gameApiWatchForecast(x,z,existingWatches){
 const f=watchInterceptForecast(x,z,'wooden',existingWatches);
 return {...f,raidEnabled:!!SCENARIO.environment.events.raids,
  existingWatchCount:existingWatches.length,
  route:{spawn:raidSpawnPoint(),target:{x:RAID_TARGET_X,z:RAID_TARGET_Z},
   breachRadius:RAID_BREACH_RADIUS,wolfHp:RAID_WOLF_HP,wolfSpeed:RAID_WOLF_SPEED},
  basis:'freshRaidAfterCompletion'};
}
// On-demand; no extra harvest scan in the simulation tick or default observe.
// Natural growth first advances a timer, then attempts a separate admission.
// A quotation is not a prediction of when a new resident will actually arrive.
function gameApiGrowthQuote(){
 if(p2.peopleEnabled?.())return {mode:'family',status:growthBlockReason(),natural:null,note:'此世界按家庭规则增长，不使用普通自然增长计时器。'};
 if(SCENARIO.policies.immigration.mode!=='growth')return {mode:'nonNatural',status:{code:'modeDisabled',text:'此场景不运行普通自然增长计时器。'},natural:null};
 const current=growthBlockReason(),pop=villagers.length,food=resources.food??0;
 const rnd=x=>gameApiRound(x,4),room=popCap()-pop;
 const n=pop+1,cost=GROWTH_FOOD_RESERVE,after=food-cost,floor=admissionCashFloor(n);
 const out=foodOutlook(Math.max(0,after),n,true),need=cost+out.requiredOpening;
 const natural=naturalFoodTrend(foodOutlook());
 const stage=naturalGrowthStatus(),plan=admissionPlan(1),next=stage==='ready'?(plan.count?'ready':'admission'):stage;
 return {mode:'natural',status:current,request:1,firstGate:next,timerEligible:stage==='ready',
  admissionPossibleNow:plan.count===1,guaranteedGrowth:false,
  housing:{population:pop,capacity:popCap(),spare:Math.max(0,room),passes:room>0},
  health:{current:rnd(resources.health??P2_WELLBEING_INIT),minimum:P2_HEALTH_GROWTH_MIN,passes:p2.wellbeing.allowsGrowth()},
  timerStock:{current:rnd(food),minimum:NATURAL_GROWTH_MIN_FOOD,shortfall:rnd(Math.max(0,NATURAL_GROWTH_MIN_FOOD-food)),passes:food>=NATURAL_GROWTH_MIN_FOOD},
  settlement:{cost,afterPayment:rnd(after),minimumAfterPayment:rnd(floor),minimumBeforePayment:rnd(cost+floor),
   shortfall:rnd(Math.max(0,cost+floor-food)),passes:after>=floor-1e-7},
  forecast:{populationAfter:n,horizonSeconds:rnd(out.horizon),consumption:rnd(out.stockOnly.need),
   expectedHarvest:rnd(out.expectedEdible),criticalInSeconds:rnd(out.criticalIn),minimumStock:rnd(out.minStock),
   requiredBeforePaymentExclusive:rnd(need),reserveEpsilon:FOOD_FORECAST.reserveMin,
   shortfallToBoundary:rnd(Math.max(0,need-food)),passes:out.safe,
   counts:'stockAndDatedSownHarvest',countsNaturalTrend:false},
  currentSettlementTrend:{population:pop,status:natural.status,horizonSeconds:natural.horizonSeconds,
   estimatedNaturalDelivery:natural.estimatedNewDelivery,conditionalEndBalance:natural.conditionalEndBalance,
   changesAdmission:false,extrapolateBeyondWindow:false},
  note:'各栏为当前条件独立报价；首个阻塞按实际计时顺序。预测门槛须严格高于所列边界及微量余量；近期采渔趋势不计入接纳。'};
}
function gameApiExplain(target){
 if(target?.topic==='growth')return {ok:true,time:gameApiRound(gameTime,2),growth:gameApiGrowthQuote()};
 if(target&&typeof target==='object'&&target.buildingId!==undefined){
  const b=gameApiBuilding(target.buildingId);
  if(!b)return {ok:false,error:'建筑不存在'};
  const building=gameApiBuildingSummary(b);
  building.exteriorAccess=siteExteriorAccess(b);
  if(typeof buildingAccessFacts==='function'){
   building.accessFacts=buildingAccessFacts(b,'*');
   if(typeof buildingAccessRuntimeFacts==='function'){
    const runtime=buildingAccessRuntimeFacts(b,null,'*');
    building.accessRuntime={availableStations:runtime.availableStations,reachableStations:runtime.reachableStations,reachableCells:runtime.reachableCells};
   }
  }
  if(b.type==='lumber') {const plan=forestryPlan(b,null,true);building.forestry={matureTrees:forestMatureIn(b),eligibleCuts:b.progress>=1&&b.active!==false&&plan.cutAllowed?plan.allowedCuts.size:0,reserve:plan.reserve,tokens:plan.tokens};}
  if(isField(b)&&b.progress<1)building.farmCalendar=plotCalendarQuote({type:b.type,work:building.work,locationKnown:true,progress:b.progress,cropId:fieldCropId(b)});
  const detail=siteFacts(b,building.production,building.exteriorAccess);
  building.diagnosis=detail[4];
  return {ok:true,time:gameApiRound(gameTime,2),building,blockers:gameApiBuildingBlockers(b,building.work,building.production),detail:detail[3]||''};
 }
 if(target&&typeof target==='object'&&target.building!==undefined){
  const type=target.building;
  if(typeof type!=='string'||!buildingDefs[type])return {ok:false,error:`未知建筑类型：${type}`};
  const st=gameApiBuildState(type),def=buildingDefs[type];
  const positioned=Number.isInteger(target.x)&&Number.isInteger(target.z)&&Number.isInteger(target.rot??0)&&(target.rot??0)>=0&&(target.rot??0)<=3;
  const at=positioned?{type,x:target.x,z:target.z,rot:target.rot??0}:null;
  const footprint=at?footprintCells(type,at.x,at.z,at.rot):null;
  const spatial=footprint?.length&&footprint.every(Boolean)?{placementBlockReason:placeBlockReason(type,at.x,at.z,at.rot),constructionExteriorAccess:siteExteriorAccess(at,true),gatheringImpact:siteForageImpact(new Set(footprint)),accessFacts:typeof buildingAccessFacts==='function'?buildingAccessFacts(at,'*'):null}:{};
  if(isField({type}))spatial.farmCalendar=plotCalendarQuote({type,
   locationKnown:!!at,placementBlocked:!st.hasLegalSite||!!at&&(!footprint?.length||!footprint.every(Boolean)||!!spatial.placementBlockReason)
  });
  const sites=!st.disabled?gameApiSites(type,3):[];
  if(type==='watch'){
   spatial.activeRaid=gameApiActiveRaid();
   const existingWatches=buildings.filter(b=>b&&!b.removed&&b.type==='watch'&&b.progress>=1&&b.active!==false);
   if(at)spatial.watchForecast=footprint?.length&&footprint.every(Boolean)&&!spatial.placementBlockReason?
    gameApiWatchForecast(at.x,at.z,existingWatches):null;
   else spatial.watchCandidates=sites.map(([x,z,rot])=>({x,z,rot,watchForecast:gameApiWatchForecast(x,z,existingWatches)}));
  }
  if(at&&type==='lumber'&&footprint.every(Boolean)){
   const foot=new Set(footprint),c=forestryCandidates(at,{footprint:foot,cut:true,plant:true});
   spatial.forestry={matureTrees:treePositions.reduce((n,p,id)=>n+(!removedForest.has(id)&&!stumps.has(id)&&forestRange(at,id)&&!foot.has(grid[p.cell])?1:0),0),cutCandidates:c.cut.length,plantCandidates:c.plant.length,eligibleCuts:null};
  }
  return {ok:true,time:gameApiRound(gameTime,2),building:{type,label:def.label,hasAccessDef:typeof buildingAccessHasDef==='function'?buildingAccessHasDef(type):false,cost:{...def.cost},funded:st.funded,hasLegalSite:st.hasLegalSite,disabled:st.disabled,shortage:st.shortage,allowed:st.allowed,reasons:st.reasons,
   siteCount:st.siteCount,siteCountExact:true,sites,...spatial,
   ...(type==='gather'&&Number.isInteger(target.x)&&Number.isInteger(target.z)&&Number.isInteger(target.rot??0)&&(target.rot??0)>=0&&(target.rot??0)<=3?
    {forage:forageRangeStats(target,new Set(footprintCells(type,target.x,target.z,target.rot??0).filter(Boolean)))}:{}),
   ...(type==='hunter'&&Number.isInteger(target.x)&&Number.isInteger(target.z)&&Number.isInteger(target.rot??0)&&(target.rot??0)>=0&&(target.rot??0)<=3?
    {hunting:huntingStatus(target,new Set(footprintCells(type,target.x,target.z,target.rot??0).filter(Boolean)))}:{}),
   ...(type==='fisher'&&Number.isInteger(target.x)&&Number.isInteger(target.z)&&Number.isInteger(target.rot??0)&&(target.rot??0)>=0&&(target.rot??0)<=3?
    {fishery:fisheryStats(target,new Set(footprintCells(type,target.x,target.z,target.rot??0).filter(Boolean)))}:{}),
   effects:{jobs:def.jobs||0,beds:def.beds||0,annualFoodDemandDelta:def.beds?gameApiRound(def.beds*gameApiAnnualFoodDemand(1),2):0,winterHeatPerSecond:def.heatBase?gameApiRound(def.heatBase*(def.insulation??1),4):0}},
   note:'annualFoodDemandDelta 是按当前口粮消耗速率计算的新增需求，不是扩建后的净余量预测；净余量需实际推进模拟。'};
 }
 return gameApiExplainFromObservation(gameApiObserve());
}
// Internal only: use a real projection captured synchronously by this query.
// No caller-supplied observation or cross-call cache is accepted by the public API.
function gameApiExplainFromObservation(o){
 const issues=[];
 if(typeof depotSealedNow==='function'&&depotSealedNow())issues.push({code:'depot_sealed',severity:'high',text:'中央堆场被围死：没有任何可走的交付格，搬运工走不到堆场、全村的货都送不进去（拆掉堵住堆场周围通道的建筑，至少留一格可走）'});
 if(o.population.growthBlock.code!=='ready')issues.push({code:'growth_'+o.population.growthBlock.code,severity:'info',text:o.population.growthBlock.text});
 if(o.resources.food<20)issues.push({code:'food_low',severity:'warning',text:`口粮 ${o.resources.food}，低于 20 警戒线`});
 if(!o.needs.foodOutlook.safe){
  const f=o.needs.foodOutlook,n=f.naturalTrend;
  const msg=n?.known?`；按近期实际入库和本季剩余额度，未来 ${n.horizonSeconds} 秒约再到 ${n.estimatedNewDelivery} 粮（非保证，不含狼袭）`:'；尚无足够采渔入库样本';
  issues.push({code:'food_outlook_unsafe',severity:n?.known&&n.stockOnlyBalance>0?'warning':'high',text:`仅按现有库存与已播作物，${f.horizon} 秒保守展望可能断粮${msg}`});
 }
 if(o.firewood.shortfall>1e-6)issues.push({code:'firewood_shortfall',severity:(o.seasonIndex===3?'high':'warning'),text:`木柴 ${o.firewood.housingStock}，冬季覆盖目标 ${o.firewood.winterTarget}，差 ${o.firewood.shortfall}`});
 if(o.tools.posts>0&&o.tools.stock<o.tools.posts)issues.push({code:'tool_shortage',severity:'warning',text:`工具库存 ${o.tools.stock} 低于计划岗位 ${o.tools.posts}，备货覆盖 ${Math.round(o.tools.planCoverage*100)}%`});
 if(o.tools.actualUsers>0&&o.tools.actualCoverage<1)issues.push({code:'tool_execution_shortage',severity:'warning',text:`当前使用工具的已派工居民 ${o.tools.actualUsers} 人，执行覆盖 ${Math.round(o.tools.actualCoverage*100)}%，工具倍率 ${o.tools.actualMult}`});
 if(o.storage.utilization>=1)issues.push({code:'storage_full',severity:'high',text:`食物仓容已满 ${o.storage.used}/${o.storage.cap}`});
 else if(o.storage.utilization>=0.9)issues.push({code:'storage_tight',severity:'warning',text:`食物仓容利用 ${Math.round(o.storage.utilization*100)}%（${o.storage.used}/${o.storage.cap}）`});
 for(const b of o.buildings){
  const bb=gameApiBuilding(b.id);
  // 单栋详情保留正常等待原因，全村诊断只报告工地缺料。复用 observe 的同轮投影。
  const blockers=gameApiBuildingBlockers(bb,b.work,b.production);
  for(const bl of blockers)if(!['paused','waitingWorker','waitingWorkers','waitingDelivery','clearing'].includes(bl.code))issues.push({code:'building_'+bl.code,buildingId:b.id,building:b.type,severity:'info',text:`${b.label}#${b.id}：${bl.text}`});
 }
 const adv=o.diagnostics&&o.diagnostics.advice;
 if(adv)issues.push({code:'advice_'+adv.level,severity:adv.level==='danger'?'high':adv.level==='warn'?'warning':'info',text:`${adv.title}：${adv.note}`,advice:adv});
 const op=o.production.observed;
 if(op&&o.needs.annualFoodDemand>0){
  const deliveredFood=(op.deliveredPerYear.food||0)+(op.deliveredPerYear.rawGrain||0);
  if(op.windowSeconds>=60&&deliveredFood>0&&deliveredFood<o.needs.annualFoodDemand*0.9)issues.push({code:'observed_food_below_demand',severity:'warning',text:`最近 ${Math.round(op.windowSeconds)} 秒折算年入库可食粮 ${gameApiRound(deliveredFood,1)}，低于年需求 ${o.needs.annualFoodDemand}（短窗口观测，仅作预警）`});
 }
 return {ok:true,time:o.time,summary:issues.map(i=>i.text),issues,needs:o.needs,firewood:o.firewood,tools:o.tools,frost:o.frost,storage:o.storage,labor:o.labor,growth:o.population.growthBlock,production:o.production};
}
// Public reads must not change dispatch timers/caches for the next actual tick.
// jobLimit(hall) can recalculate handmillTarget even on a pure observe/explain.
function gameApiReadFarmCache(fn,...args){
 const handmill={...handmillPlan};
 try{return fn(...args)}finally{
  Object.assign(handmillPlan,handmill);
 }
}
function gameApiTraffic(){
 const cells=[];let total=0,loaded=0;
 for(let k=0;k<trafficCounts.length;k++){
  const n=trafficCounts[k];if(!n)continue;
  const t=grid[k],x=k%GRID_W,z=(k-x)/GRID_W,l=trafficLoaded[k]||0;
  const surface=t?.road?(t.roadStone?'stone':t.bridge?'bridge':'wood'):'ground';
  const savingPerPass=surface==='wood'?1/ROAD_SPEED_MULT-1/STONE_ROAD_SPEED_MULT:surface==='ground'?1-1/STONE_ROAD_SPEED_MULT:0;
  total+=n;loaded+=l;
  cells.push({x,z,count:n,loaded:l,surface,estimatedStoneRoadSavingSeconds:+(n*Math.max(0,savingPerPass)).toFixed(2)});
 }
 cells.sort((a,b)=>b.count-a.count||a.z-b.z||a.x-b.x);
 return {ok:true,time:gameTime,total,loaded,cells};
}
// Live opening audit for F4 integration experiments: candidate anchors are
// counted with the real canPlace/footprint checks, resource capacity comes
// from forageRangeStats (the shared seasonal quota), and labor capacity is a
// mechanical upper bound from the live gather cycle (bare/full tool), never a
// prediction of delivered food. Candidate anchor counts are not simultaneous
// building capacity (anchors may overlap).
function gameApiOpeningAudit(options={}){
 const workers=Number.isFinite(Number(options.workers))?Math.max(0,Number(options.workers)):2;
 const workShare=Number.isFinite(Number(options.workShare))?Math.max(0,Math.min(1,Number(options.workShare))):0.6;
 const countCell=t=>tileInOwnedTerritory(t);
 const typeCounts={water:0,forest:0,grass:0,rock:0,dry:0},forestCells=new Set();
 let matureTrees=0,clearableTrees=0,clearWood=0,visibleRockCells=0,surfaceStone=0,forestTreeCount=0;
 for(const t of grid){
  if(!t||!countCell(t))continue;
  if(t.type==='forest')forestCells.add(t.z*GRID_W+t.x);
  if(t.type==='rock'){visibleRockCells++;surfaceStone+=typeof surfaceRockRemaining==='function'?surfaceRockRemaining(t):(t.rockRemaining||0);}
 }
 for(const p of treePositions){
  if(!p)continue;const t=grid[p.cell];if(!t||!countCell(t))continue;forestTreeCount++;
  if(treeStateOf(p)!=='mature')continue;matureTrees++;
  if(!t.build){clearableTrees++;clearWood+=typeof clearingTreeWood==='function'?clearingTreeWood(p.id):0;}
 }
 function anchorList(type,needStats=false){
  const out=[];
  for(const t of grid){
   if(!gameApiSiteAnchor(t)||!countCell(t))continue;
   const x=Math.round(t.wx),z=Math.round(t.wz);
   let ok=false;for(const rot of [0,1,2,3]){if(canPlace(type,x,z,rot)){ok=true;break}}
   if(!ok)continue;
   const item={x,z,distanceToDepot:gameApiRound(Math.hypot(x-depotCenter.x,z-depotCenter.z),3)};
   if(needStats)item.forage=forageRangeStats({x,z,type});
   out.push(item);
  }
  return out;
 }
 const houseSites=anchorList('house');
 const gatherSites=anchorList('gather',true);
 let bestGather=null;
 for(const s of gatherSites){
  const st=s.forage;
  if(!bestGather||st.seasonCapacity>bestGather.forage.seasonCapacity||(st.seasonCapacity===bestGather.forage.seasonCapacity&&s.distanceToDepot<bestGather.distanceToDepot))bestGather=s;
 }
 const farmSites=anchorList('farm'),plotSites=anchorList('plot');
 const baseCycle=typeof p2!=='undefined'&&p2&&typeof p2.workInterval==='function'?Number(p2.workInterval(null))||6:6;
 const bareCycle=baseCycle/P2_NO_TOOL_MULT,fullCycle=baseCycle,batchYield=Number(buildingDefs.gather?.recipe?.outputs?.food||1);
 const season=FARM_SEASON_SECONDS;
 const capacity=bestGather?bestGather.forage.seasonCapacity:0;
 const laborFullPerWorker=season/fullCycle*batchYield;
 const laborBarePerWorker=season/bareCycle*batchYield;
 const laborExample=workers*season*workShare/bareCycle*batchYield;
 const growth=typeof growthBlockReason==='function'?growthBlockReason():{code:'unknown',text:''};
 return {
  terrainVersion:TERRAIN_VERSION,territory:territorySnapshot(),
  geography:{ownedCells:grid.filter(countCell).length,water:grid.filter(t=>t&&countCell(t)&&t.type==='water').length,
   forestCells:forestCells.size,rockCells:visibleRockCells,grassCells:grid.filter(t=>t&&countCell(t)&&(t.type==='grass'||t.type==='dry')).length,
   forestTrees:forestTreeCount,matureTrees,clearableMatureTrees:clearableTrees,clearWood:gameApiRound(clearWood,2),visibleRockCells,surfaceStone:gameApiRound(surfaceStone,2)},
  sites:{
   housing:{label:'住宅候选选址',candidateAnchors:houseSites.length,bedsPerHouse:buildingDefs.house?.beds??null,note:'候选锚点数量，不是可同时建设的住宅数量；锚点之间可能重叠'},
   gather:{candidateAnchors:gatherSites.length,best:bestGather?{x:bestGather.x,z:bestGather.z,distanceToDepot:bestGather.distanceToDepot,forestCells:bestGather.forage.forestCells,matureTrees:bestGather.forage.matureTrees,seasonCapacity:gameApiRound(bestGather.forage.seasonCapacity,2),seasonRemaining:gameApiRound(bestGather.forage.seasonRemaining,2)}:null},
   farm:{candidateAnchors:farmSites.length,note:'3×3 农田候选锚点数量，不是可同时建设的农田数量'},
   plot:{candidateAnchors:plotSites.length,note:'单格耕地候选锚点数量'}
  },
  gather:{naturalCapacityPerSeason:gameApiRound(capacity,2),resourceCeiling:bestGather?'bestLegalGatherSiteSharedQuota':'none',
   batchYield,bareCycleSeconds:gameApiRound(bareCycle,2),fullToolCycleSeconds:gameApiRound(fullCycle,2),
   laborPerWorkerSeasonFullTool:gameApiRound(laborFullPerWorker,2),laborPerWorkerSeasonBare:gameApiRound(laborBarePerWorker,2),
   example:{workers,workShare,seasonSeconds:season,perSeason:gameApiRound(Math.min(capacity,workers*season*workShare/bareCycle*batchYield),2),laborUpperBound:gameApiRound(laborExample,2)},
   note:'naturalCapacityPerSeason 是共享林食资源上限；劳动值按当前采集周期机械换算，不含搬运/走动/换季中断'},
  population:{count:villagers.length,cap:popCap(),annualFoodDemand:gameApiRound(gameApiAnnualFoodDemand(villagers.length),2),growthBlock:growth}
 };
}
// F4 territory survey (read-only): preview geographic resources of any fixed
// 11×11 territory before unlocking. It temporarily includes the target block in
// the same canPlace/tileInOwnedTerritory checks used by real construction, then
// restores ownership without touching revision/save state. Anchors are candidate
// counts, not simultaneous building capacity.
function gameApiSurveyTerritory(tx,tz){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return {ok:false,code:'unsupported',error:'仅 F4 世界支持领土预览'};
 if(!Number.isInteger(tx)||!Number.isInteger(tz))return {ok:false,code:'badArguments',error:'surveyTerritory 需要整数领土坐标 tx tz'};
 if(typeof f4TerritoryInBounds!=='function'||!f4TerritoryInBounds(tx,tz))return {ok:false,code:'outOfBounds',error:`领土 (${tx}, ${tz}) 超出当前地图范围`};
 const key=tx+','+tz,owned=typeof F4_OWNED_TERRITORY_KEYS!=='undefined'&&F4_OWNED_TERRITORY_KEYS.has(key);
 const unlockable=typeof f4TerritoryIsUnlockable==='function'&&f4TerritoryIsUnlockable(tx,tz);
 let cells=0,water=0,shore=0,forestCells=0,grassCells=0,dryCells=0,visibleRockCells=0,surfaceStone=0;
 let forestTrees=0,matureTrees=0,clearableTrees=0,clearWood=0;
 const stoneCells=[],oreCells=[],targetCells=[];
 for(const t of grid){
  if(!t||territoryKeyAtWorld(t.wx,t.wz)!==key)continue;
  targetCells.push(t);cells++;
  if(t.type==='water')water++;
  else if(t.type==='forest')forestCells++;
  else if(t.type==='rock'){visibleRockCells++;surfaceStone+=typeof surfaceRockRemaining==='function'?surfaceRockRemaining(t):(t.rockRemaining||0);}
  if(t.type==='grass')grassCells++;else if(t.type==='dry')dryCells++;
  if(t.type!=='water'){
   for(const [nx,nz] of [[t.x+1,t.z],[t.x-1,t.z],[t.x,t.z+1],[t.x,t.z-1]]){
    const n=(nx>=0&&nx<GRID_W&&nz>=0&&nz<GRID_H)?grid[nz*GRID_W+nx]:null;
    if(n&&n.type==='water'){shore++;break}
   }
  }
  if(typeof mineralRemaining==='function'){
   if(mineralRemaining('stonePit',t)>0)stoneCells.push(t);
   if(mineralRemaining('mine',t)>0)oreCells.push(t);
  }
 }
 for(const p of treePositions){
  if(!p)continue;const t=grid[p.cell];if(!t||territoryKeyAtWorld(t.wx,t.wz)!==key)continue;
  forestTrees++;if(treeStateOf(p)!=='mature')continue;matureTrees++;
  if(!t.build){clearableTrees++;clearWood+=typeof clearingTreeWood==='function'?clearingTreeWood(p.id):0;}
 }
 const stoneRemaining=stoneCells.reduce((sum,t)=>sum+mineralRemaining('stonePit',t),0);
 const oreRemaining=oreCells.reduce((sum,t)=>sum+mineralRemaining('mine',t),0);
 let farmAnchors=0,plotAnchors=0;
 const had=owned||typeof F4_OWNED_TERRITORY_KEYS==='undefined'?true:F4_OWNED_TERRITORY_KEYS.has(key);
 if(!had&&typeof F4_OWNED_TERRITORY_KEYS!=='undefined')F4_OWNED_TERRITORY_KEYS.add(key);
 try{
  const seen=new Set();
  for(const t of targetCells){
   if(t.type==='water'||t.build)continue;
   const x=Math.round(t.wx),z=Math.round(t.wz),ak=x+','+z;if(seen.has(ak))continue;seen.add(ak);
   for(const type of ['farm','plot']){
    if(!buildingDefs[type])continue;
    let ok=false;for(const rot of [0,1,2,3])if(canPlace(type,x,z,rot)){ok=true;break}
    if(!ok)continue;
    if(type==='farm')farmAnchors++;else plotAnchors++;
   }
  }
 }finally{
  if(!had&&typeof F4_OWNED_TERRITORY_KEYS!=='undefined')F4_OWNED_TERRITORY_KEYS.delete(key);
 }
 return {ok:true,terrainVersion:TERRAIN_VERSION,
  territory:{tx,tz,key,owned,unlockable,status:owned?'owned':unlockable?'unlockable':'locked'},
  cells,
  geography:{water,shore,forestCells,grassCells,dryCells,grassAndDry:grassCells+dryCells,visibleRockCells,
   surfaceStone:gameApiRound(surfaceStone,2),forestTrees,matureTrees,clearableMatureTrees:clearableTrees,clearWood:gameApiRound(clearWood,2)},
  arable:{farmAnchors,plotAnchors,note:'农田/耕地候选锚点数量，用正式 canPlace 扫描；不是可同时建设数量，锚点可能重叠'},
  minerals:{stone:{depositCells:stoneCells.length,remaining:gameApiRound(stoneRemaining,2)},ore:{depositCells:oreCells.length,remaining:gameApiRound(oreRemaining,2)}},
  unlock:{cost:{wood:0,stone:0,population:0},note:'当前为免费技术基线；无木材/石料消耗，无人口门槛'}};
}
const GameAPI={
 version:GAME_API_VERSION,
 observe(){return gameApiReadFarmCache(gameApiObserve)},
 observeAndExplain(){return gameApiReadFarmCache(()=>{
  const observation=gameApiObserve();
  return {observation,explanation:gameApiExplainFromObservation(observation)};
 })},
 revision(){return gameApiStateRevision()},
 roadPath(from,to,opts){return gameApiRoadPath(from,to,opts)},
 traffic(){return gameApiTraffic()},
 clearingSites(tool='quarry',limit=5,options=null){return gameApiClearingSites(tool,limit,options)},
 clearingQuote(tool,cells){return gameApiClearingQuote(tool,cells)},
 tutorial:{
  get enabled(){return typeof tutorialEnabled==='function'?tutorialEnabled():true;},
  setEnabled(on){return typeof tutorialSetEnabled==='function'?tutorialSetEnabled(on):false;},
  goals(){return typeof lessonPlans==='undefined'?[]:lessonPlans.map(p=>({id:p.id,category:p.category||null,kind:p.kind||null,type:p.type||null,
   label:typeof tutorialGoalTitle==='function'?tutorialGoalTitle(p):p.title,note:typeof tutorialGoalNote==='function'?tutorialGoalNote(p):(p.note||''),
   done:typeof lessonPlanDone==='function'?!!lessonPlanDone(p):false,priority:typeof p.priority==='function'?p.priority(tutorialCtx()):0}));},
  pending(){return typeof lessonPending==='undefined'?[]:lessonPending().map(p=>({id:p.id,category:p.category||null,kind:p.kind||null,type:p.type||null,title:p.title,note:p.note,priority:p.priority}));},
  advice(){return typeof gameApiAdvice==='function'?gameApiAdvice():null;},
  setGoalCopy(id,text){return typeof tutorialSetGoalCopy==='function'&&tutorialSetGoalCopy(id,text);},
  setGoalPriority(id,priority){return typeof tutorialSetGoalPriority==='function'&&tutorialSetGoalPriority(id,priority);},
  setGoalEnabled(id,enabled){return typeof tutorialSetGoalEnabled==='function'&&tutorialSetGoalEnabled(id,enabled);},
  state(){return typeof tutorialSnapshot==='function'?tutorialSnapshot():null;},
  skip(id){if(typeof tutorialSkip==='function')tutorialSkip(id);return true;},
  restore(){if(typeof tutorialRestore==='function')tutorialRestore();return true;},
  markKnown(id){return typeof tutorialMarkKnown==='function'&&tutorialMarkKnown(id);},
  reset(){if(typeof tutorialReset==='function')tutorialReset();return true;}
 },
 challenge:{
  get active(){return typeof lesson!=='undefined'&&!!lesson;},
  get spec(){return typeof CHALLENGE_SPEC!=='undefined'?CHALLENGE_SPEC:null;},
  evaluate(args){return typeof challengeEvaluate==='function'?challengeEvaluate(args):{won:false,challenge:false};},
  current(){return gameApiChallengeState();}
 },
 industry:{
  groups(){return Object.values(INDUSTRY_GROUPS).map(g=>({...g}));},
  graph(){return typeof industryGraph==='function'?industryGraph():null;},
  infer(group='tools'){return typeof industryInfer==='function'?industryInfer(group):{ok:false,error:'产业模块未加载'};},
  economics(group='tools'){if(group!=='tools')return {ok:false,error:'目前仅提供工具产业经济知识',group};return typeof industryToolEconomics==='function'?industryToolEconomics():{ok:false,error:'产业模块未加载'};}
 },
 legalActions(options){return gameApiReadFarmCache(gameApiLegalActions,options)},
 execute:gameApiExecute,
 advance(seconds){return gameApiExecute({type:'advance',seconds})},
 explain(target){return gameApiReadFarmCache(gameApiExplain,target)},
 sites(type,limit){return gameApiReadFarmCache(gameApiSites,type,limit)},
 siteCount(type){return gameApiReadFarmCache(gameApiSiteCount,type)},
 openingAudit(options){return gameApiReadFarmCache(()=>gameApiOpeningAudit(options||{}))},
 surveyTerritory(tx,tz){return gameApiSurveyTerritory(tx,tz)},
 executeBatch(actions){
  if(!Array.isArray(actions))return {ok:false,error:'actions 必须是数组',code:'badArguments',mode:'partial_sequential',rolledBack:false,completed:0,results:[]};
  const results=[];
  for(let i=0;i<actions.length;i++){
   const r=gameApiExecute(actions[i]);
   results.push(r);
   if(!r.ok)return {ok:false,mode:'partial_sequential',rolledBack:false,completed:results.length-1,failedAt:i,error:r.error,code:r.code,results};
  }
  return {ok:true,mode:'partial_sequential',rolledBack:false,completed:results.length,results};
 },
 snapshot(){
  const saved=save();
  return {saved,raw:saved?localStorage.getItem(saveSlot):null};
 }
};
globalThis.GameAPI=GameAPI;
