// Native read-only forest survey. No new simulator, balancing or production
// patches. Extra VM helpers expose the existing engine queries and pure local
// footprint counterfactual; no game-time advancement in the map layer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=')[1]??d;
const seed=Number(arg('seed',37)),size=Number(arg('size',22)),expanded=size>36;
assert.ok([22,36,64].includes(size));
const routeMode=arg('routes',expanded?'none':'all'),output=arg('out',''),csv=arg('csv','');
assert.ok(['all','none'].includes(routeMode));
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim();
const source={head:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url)))};
const patch=`
function surveyCell(t){return t.z*GRID_W+t.x}
function surveyRoute(ap,start){
 if(!ap||!start)return null;
 const points=ap.path.map(p=>({x:p.x,z:p.z})),lane=walkingLane(points.map(p=>({...p})));
 const snapped=nearestWalkableCell(clamp(Math.floor(start.x+HALF_W),0,GRID_W-1),clamp(Math.floor(start.z+HALF_H),0,GRID_H-1));
 const gridPath=[];let d=0,prev={x:start.x,z:start.z};
 for(const q of lane){d+=Math.hypot(q.x-prev.x,q.z-prev.z);prev=q}
 for(const q of points){const k=[Math.floor(q.x+HALF_W),Math.floor(q.z+HALF_H)];if(!gridPath.length||k[0]!==gridPath.at(-1)[0]||k[1]!==gridPath.at(-1)[1])gridPath.push(k)}
 return {waypoints:points.length,pathCells:gridPath.length,weightedCost:ap.pathCost??null,worldDistance:d,rawStart:{x:start.x,z:start.z},snappedStart:snapped&&{x:snapped.x-HALF_W+.5,z:snapped.z-HALF_H+.5},endpoint:points.at(-1),personSeconds:null,gridPath};
}
function surveyRouteAt(b,v,proposed){
 const footprint=new Set(footprintCells(b.type,b.x,b.z,b.rot)),oldWalkable=walkable;
 if(proposed)walkable=(x,z)=>oldWalkable(x,z)&&!footprint.has(grid[z*GRID_W+x]);
 try{
  const site=buildingApproach(b,v,'worker');
  if(b.type==='gather'){
   const end=site?.path.at(-1),cargo=end&&{x:end.x,z:end.z,lot:{kind:'food',foodKind:'vegetable',amount:1}},haul=cargo&&stockpileApproach(cargo);
   return {site:surveyRoute(site,v),siteToDepot:surveyRoute(haul,cargo),storeId:haul?.store?.id??null};
  }
  // Resource candidates, not a claim: no forestryPlan mutation/forestCutSpend.
  const raw=forestryCandidates(b,{footprint,cut:true,plant:false}),spots=workSpots(v);
  let selected=null;
  const ap=reachableApproach(v,raw.cut,null,route=>{
   const from=route.path.at(-2)||v,dist=p=>Math.hypot(p.x-from.x,p.z-from.z);
   for(const tree of raw.cut.filter(t=>t.cell===route.cell).sort((a,b)=>dist(a)-dist(b))){
    if(treeStation(route,tree,from,spots)){selected=tree;return true}
   }return false;
  });
  const end=ap?.path.at(-1),cargo=end&&{x:end.x,z:end.z,lot:{kind:'wood',amount:1}},haul=cargo&&stockpileApproach(cargo);
  return {site:surveyRoute(site,v),selectedTree:selected&&{id:selected.id,cell:selected.cell,x:selected.x,z:selected.z,species:selected.species},workerToTree:surveyRoute(ap,v),treeToDepot:surveyRoute(haul,cargo),storeId:haul?.store?.id??null};
 }finally{walkable=oldWalkable}
}
function surveyGeom(b,radius,inclusive){
 const {rows}=forestCandidateIndex(),out=[];
 for(let z=Math.floor(b.z-radius)-1;z<=Math.floor(b.z+radius)+1;z++){
  const row=rows.get(z);if(!row)continue;
  for(let x=Math.floor(b.x-radius)-1;x<=Math.floor(b.x+radius)+1;x++){
   const bucket=row.get(x);if(!bucket)continue;
   for(const id of bucket){const p=treeRecord(id),d=Math.hypot(p.x-b.x,p.z-b.z);if(inclusive?d<=radius:d<radius)out.push(p);}
  }
 }
 return out.sort((a,b)=>a.id-b.id);
}
function surveyForest(at,foot){
 const isLumber=at.type==='lumber',radius=isLumber?FORESTRY_RADIUS:FOREST_FOOD_RADIUS;
 const geom=surveyGeom(at,radius,!isLumber),live=geom.filter(t=>treeStateOf(t)==='mature');
 const cc=clearingQuote([...foot],'clearLand');
 const potentialBefore=isLumber?live.filter(p=>forestTask(at,p.id,{cut:true,plant:false})==='cut').map(p=>p.id):forageRangeIds(at);
 const byFoot=[];for(const t of foot)for(const id of forestCandidateIndex().cells.get(surveyCell(t))||[])if(treeStateOf(treeRecord(id))==='mature')byFoot.push(id);
 const raw=isLumber?forestryCandidates(at,{footprint:foot,cut:true,plant:true}):null;
 const ids=isLumber?raw.cut.map(p=>p.id):forageRangeIds(at,foot),idSet=new Set(ids);
 const covered=buildings.filter(b=>!b.removed&&(b.type==='lumber'||b.type==='gather')).map(b=>{
  const related=b.type==='lumber'?ids.filter(id=>forestRange(b,id)):forestTrees(b).filter(id=>idSet.has(id));
  return {buildingId:b.id,type:b.type,complete:b.progress>=1,active:b.active!==false,treeIds:related};
 }).filter(a=>a.treeIds.length);
 const shared=[...new Set(covered.flatMap(r=>r.treeIds))].sort((a,b)=>a-b),reserve=Math.max(0,Number(p2.forestry.reserve)||0);
 const data={radius,matureBefore:live.length,naturalMatureBefore:live.filter(p=>!p.planted).length,workableBefore:potentialBefore.length,
  matureLostByFootprint:byFoot.length,workableLostByFootprint:potentialBefore.filter(id=>foot.has(grid[treeRecord(id).cell])).length,
  workableAfter:ids.length,workableTreeIds:ids,footprintMatureTreeIds:byFoot.sort((a,b)=>a-b),overlapExistingTreeIds:shared,overlapExistingHuts:covered,
  clearanceQuote:{wood:cc.wood,stone:cc.stone},eligibleCuts:null,sustainableWoodPerYear:null};
 if(isLumber){
  const negative=raw.plant.filter(p=>p.id<0),stumps=raw.plant.filter(p=>p.id>=0),cap=managedForestSlotCap(),index=forestCandidateIndex();
  let plantingCells=0,nominalSlots=0,free=0,reusable=0,activeSlots=0;
  const minX=Math.max(0,Math.floor(at.x-radius+HALF_W-.5)),maxX=Math.min(GRID_W-1,Math.ceil(at.x+radius+HALF_W-.5));
  const minZ=Math.max(0,Math.floor(at.z-radius+HALF_H-.5)),maxZ=Math.min(GRID_H-1,Math.ceil(at.z+radius+HALF_H-.5));
  for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
   const k=z*GRID_W+x,t=grid[k];if(foot.has(t)||!forestRange(at,~k))continue;
   plantingCells++;nominalSlots+=cap;
   const history=index.cells.get(k)||[],occupied=history.filter(id=>treeStateOf(treeRecord(id))!=='removed').length;
   activeSlots+=occupied;const deficit=Math.max(0,cap-occupied);free+=deficit;reusable+=Math.min(deficit,history.length-occupied);
  }
  const yields=ids.map(id=>treeLumberYield(treeRecord(id))),sorted=[...yields].sort((a,b)=>b-a);
  Object.assign(data,{oneTimeWood:yields.reduce((n,x)=>n+x,0),minimumReserve:reserve,
   cutStockUpper:sorted.slice(0,Math.max(0,ids.length-reserve)).reduce((n,x)=>n+x,0),plantableCells:plantingCells,stumpTasks:stumps.length,openPlantTasks:negative.length,
   managedSlotCap:cap,nominalPlantSlots:nominalSlots,occupiedPlantSlots:activeSlots,freeSlotsUpper:entityMaterialsEnabled()?Math.min(free,Math.max(0,treeCapacity-treePositions.length)+reusable):null,
   tokenBurst:Math.max(1,p2.forestry.burst||1),annualTokenRefillIfMatureFrozen:ids.length*4*FARM_SEASON_SECONDS/(p2.forestry.regrow||FOREST_REGROW_SECONDS),
   tokenRegrowSeconds:p2.forestry.regrow||FOREST_REGROW_SECONDS,eligibleCuts:null,sustainableWoodPerYear:null});
 }else{
  const before=forageRangeStats(at),after=forageRangeStats(at,foot);
  Object.assign(data,{seasonCapacityBefore:before.seasonCapacity,seasonCapacity:after.seasonCapacity,seasonRemaining:after.seasonRemaining,seasonUsed:after.seasonUsed,
   seasonCapacityLost:before.seasonCapacity-after.seasonCapacity,foodCells:after.forestCells});
 }
 return data;
}
function surveyPair(first,second){
 const f1=footprintCells(first.type,first.x,first.z,first.rot),f2=footprintCells(second.type,second.x,second.z,second.rot),foot=new Set([...f1,...f2]);
 if(foot.size!==f1.length+f2.length)return null;
 const get=b=>b.type==='lumber'?forestryCandidates(b,{footprint:foot,cut:true,plant:false}).cut.map(p=>p.id):forageRangeIds(b,foot);
 const a=get(first),b=get(second),set=new Set(a),both=[...new Set([...a,...b])].sort((a,b)=>a-b),inter=b.filter(id=>set.has(id)),unique=b.filter(id=>!set.has(id));
 const result={firstTreeCount:a.length,secondTreeCount:b.length,intersectionCount:inter.length,unionCount:both.length,secondUniqueCount:unique.length,firstTreeIds:a,secondTreeIds:b,intersectionTreeIds:inter,unionTreeIds:both,secondUniqueTreeIds:unique};
 if(first.type==='gather'){
  const used=forageCurrentUsed(),quota=ids=>forageQuotaParts(ids,used).reduce((s,p)=>s+p.amount,0);
  Object.assign(result,{firstSeasonRemaining:quota(a),secondSeasonRemaining:quota(b),unionSeasonRemaining:quota(both),secondMarginalSeasonRemaining:quota(both)-quota(a)});
 }
 return result;
}
globalThis.__experimentProbe={accessDeclared:type=>!!buildingDefs[type]?.accessPoints?.length,accessFacts:b=>typeof buildingAccessFacts==='function'?buildingAccessFacts(b,'worker'):null,surveyForest,surveyPair,surveyRouteAt,siteExteriorAccess,walkable,treeStateOf,forestCandidateIndex,forestryCandidates,forestryPlan,forestMatureIn,forestRange,treeLumberYield,managedForestSlotCap,treeSpecies:JSON.parse(JSON.stringify(treeSpecies)),forestryRules:{...p2.forestry},seasonSeconds:FARM_SEASON_SECONDS};
`;
const sourcePatch=src=>{
 if(!expanded)return src;
 const a='const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;';
 assert.equal(src.split(a).length,2);return src.replace(a,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;');
};
const {sim,api,snapshot}=bootGame(seed,{search:'?new=1&seed='+seed+'&size='+size+'&tutorial=0',sourcePatch,experimentPatch:patch});
assert.equal(sim.GRID_W,size);assert.equal(sim.GRID_H,size);
const p=sim.experimentProbe,observed=api.observe(),before=snapshot.capture(),t0=performance.now();
const treeRecords=sim.treeRecords.map(t=>({id:t.id,cell:t.cell,x:t.x,z:t.z,species:t.species,state:p.treeStateOf(t),planted:!!t.planted,growLeft:sim.saplingIds.get(t.id)??0,woodPerMatureTree:p.treeLumberYield(t)}));
const treeCell=new Map();for(const t of treeRecords){const c=treeCell.get(t.cell)??{mature:0,sapling:0,stump:0,removed:0};c[t.state]++;treeCell.set(t.cell,c)}
const grid=sim.grid.map((t,cell)=>({cell,x:t.x,z:t.z,wx:t.wx,wz:t.wz,type:t.type,road:!!t.road,bridge:!!t.bridge,roadStone:!!t.roadStone,walkable:p.walkable(t.x,t.z),buildId:t.build?.id??null,trees:treeCell.get(cell)??{mature:0,sapling:0,stump:0,removed:0},rockRemaining:t.rockRemaining??null}));
const metric=(key,label,unit,meaning,evidence='native-static')=>({key,label,unit,meaning,evidence});
const common=[
 metric('forest.matureBefore','半径内成熟实体','棵','实际树坐标落在原生半径；包括天然和人工成树'),
 metric('forest.naturalMatureBefore','天然成熟树','棵','成熟且记录非人工 planted'),
 metric('forest.workableBefore','施工前资源候选','棵','真实工作区域/树状态，不含当前停产目标'),
 metric('forest.matureLostByFootprint','占地清除成熟树','棵','拟建footprint实体；不是站外砍伐收入'),
 metric('forest.workableAfter','排占地后资源候选','棵','源forestRange/forestTask或forageRangeIds，不保证真实可分派'),
 metric('access.after.exteriorWalkable','拟建外围可走格','格','原生siteExteriorAccess'),
 metric('access.after.villageReachable','拟建外围村庄主区域可达','格','原生siteExteriorAccess；不计临时站位'),
 metric('access.afterRoute.site.weightedCost','首居民到站权重','路径权重','原生buildingApproach假想footprint挡路；不是秒'),
 metric('access.afterRoute.site.worldDistance','首居民到站几何路径','格长','原生路径+walkingLane含起始位置偏移；不是人秒')
];
const metrics={
 lumber:[...common,metric('forest.oneTimeWood','站外一次性成熟木量','木','逐树真实基础产量；不扣保留6、不代表能全部砍'),
 metric('forest.cutStockUpper','忽略重叠与通勤的保留树上界','木','最多只取成熟数减保留树数的最高基础产量；非即时或年度收入'),
 metric('forest.plantableCells','可作为负ID种植目标的地格','格','真实forestRange/forestLand，排新占地；不保证当前有空槽'),
 metric('forest.openPlantTasks','当前空槽目标候选','处','真实forestryCandidates负ID；同格多空槽不同时可派'),
 metric('forest.stumpTasks','同ID树桩补种候选','棵','真实forestryCandidates正ID'),
 metric('forest.nominalPlantSlots','中心可作业林格名义槽位','树位','每格当前版本managedForestSlotCap；不是周边全树数'),
 metric('forest.freeSlotsUpper','现有空槽算术上界','树位','扣实际占位、全局容量与removed复用；共享各候选，不可相加'),
 metric('forest.annualTokenRefillIfMatureFrozen','冻结当前成树数的年令牌回补','令牌/年','真实M/regrow×四季，状态冻结条件；不是可持续木材'),
 metric('forest.eligibleCuts','当前真实可派砍伐','棵','拟建未完成，null代表未知，不是零；实际需要forestTreeAllowed/令牌/岗位/可达'),
 metric('forest.sustainableWoodPerYear','可持续木材收入','木/年','未经过多季成熟、岗位、运输与共享保留树验证，未知'),
 metric('access.afterRoute.workerToTree.weightedCost','首居民至选中树权重','路径权重','真实候选/站位/拟建阻挡；不是秒'),
 metric('access.afterRoute.treeToDepot.worldDistance','选中树到堆场路径','格长','只计算实际原生路径，不代表最优完整闭环或人秒')],
 gather:[...common,metric('forest.seasonCapacity','当前成树林食季配额','粮/季','原生每树和每格共享配额，不加总重叠'),
 metric('forest.seasonRemaining','本季尚可采配额','粮/季','原生forageRangeStats，忽略实际作业/运输；非入仓'),
 metric('forest.seasonCapacityLost','占地损失林食季配额','粮/季','原生施工前后同源差值'),
 metric('access.afterRoute.siteToDepot.worldDistance','选中采集站位到入库点路径','格长','假想一粮可食批次，原生stockpileApproach，不是运输时间')]
};
function getSites(type){
 const sites=[],anchors=api.sites(type,sim.grid.length*4),buildQuote=api.explain({building:type}).building,accessDeclared=p.accessDeclared(type);
 for(const [x,z,rot0] of anchors){
  const groups=new Map();
  for(let rot=0;rot<4;rot++)if(sim.canPlace(type,x,z,rot)){
   const cells=sim.footprintCells(type,x,z,rot),ids=cells.map(t=>t.z*size+t.x).sort((a,b)=>a-b),key=ids.join(',')+(accessDeclared?'|'+rot:'');
   if(!groups.has(key))groups.set(key,{rot,ids,cells,legalRotations:[]});groups.get(key).legalRotations.push(rot);
  }
  assert.ok([...groups.values()].some(g=>g.legalRotations.includes(rot0)));
  for(const g of groups.values()){
   const b={type,x,z,rot:g.rot},forest=p.surveyForest(b,new Set(g.cells)),id=type+':'+[x,z,g.rot].join(',');
   // All rotations in each row share actual footprint and native exterior
   // query. No directional forest-work interface is present in this source.
   const access=routeMode==='all'?{declaredDirectionalAccess:accessDeclared,nativeAccessFacts:accessDeclared?p.accessFacts(b):null,before:p.siteExteriorAccess(b,false),after:p.siteExteriorAccess(b,true),routeBasis:'fixed-first-resident-native-potential/no-time',beforeRoute:p.surveyRouteAt(b,sim.villagers[0],false),afterRoute:p.surveyRouteAt(b,sim.villagers[0],true)}:
    {declaredDirectionalAccess:accessDeclared,nativeAccessFacts:accessDeclared?p.accessFacts(b):null,before:null,after:null,beforeRoute:null,afterRoute:null,routeBasis:'not evaluated in static-only map'};
   const reason={eligibleCuts:'拟建未完工，实际令牌/每站保留/岗位/路径条件未成为实际任务',sustainableWoodPerYear:'未证明多季成熟/补种/运输/工时与重叠约束下的实际收入'};
   sites.push({id,type,x,z,rot:g.rot,legalRotations:g.legalRotations,footprint:g.ids,forest,access,reason,netBenefit:null});
  }
 }
 return {status:'native',coverage:'complete',orientation:accessDeclared?'all legal rotations independently evaluated for declared directional access':'all legal rotations; identical authoritative footprint grouped (no access declaration)',accessDeclared,metrics:metrics[type],spatialAnchorCount:anchors.length,
  quotedCost:buildQuote.cost,funded:buildQuote.funded,sites};
}
const lumber=getSites('lumber'),gather=getSites('gather'),find=(layer,x,z,rot=0)=>layer.sites.find(t=>t.x===x&&t.z===z&&t.legalRotations.includes(rot));
const highlights=[],pairs=[];
function highlight(row,label){if(row&&!highlights.some(h=>h.siteId===row.id))highlights.push({siteId:row.id,label,reason:'explicit map location, not a composite recommendation'});}
for(const l of [lumber,gather]){
 highlight(l.sites[0],l===lumber?'离中央堆场几何排序首个合法护林场':'离中央堆场几何排序首个合法采集站');
 const max=l.sites.reduce((a,b)=>!a||b.forest.workableAfter>a.forest.workableAfter?b:a,null);
 highlight(max,'排占地后成树候选数最大（非产量排名）');
 for(const [x,z] of [[2,3],[4,2],[4,4]])highlight(find(l,x,z),'明确坐标对照 ('+x+','+z+')');
 const a=find(l,2,3),b=find(l,4,2);
 if(a&&b){const pair=p.surveyPair(a,b);if(pair)pairs.push({type:a.type,firstSiteId:a.id,secondSiteId:b.id,...pair,netWoodYield:null,reason:'两站同时排除双方footprint；共享唯一树ID/配额，不证明各站可同时采尽或增加年产。'});}
}
const existingHuts=sim.buildings.filter(b=>['gather','lumber'].includes(b.type)&&!b.removed).map(b=>{
 const ex=api.explain({buildingId:b.id}).building;
 return {id:b.id,type:b.type,x:b.x,z:b.z,rot:b.rot,active:b.active!==false,stopAt:b.stopAt??null,forest:b.type==='lumber'?ex.forestry:ex.forage};
});
assert.ok(snapshot.compare(before,snapshot.capture()).equal,'survey must not change full world snapshot');
const data={schema:'frosthold-spatial-survey-v1',source,world:{seed,width:size,height:size,time:sim.gameTime,year:observed.year??null,season:observed.season??null,materialVersion:observed.materialVersion,frontierVersion:observed.frontierVersion,resources:observed.resources,buildings:observed.buildings,frontierLayout:observed.frontierLayout,experimentalSize:expanded,routeMode},grid,treeRecords,layers:{lumber,gather,warehouse:{status:'unavailable',coverage:'unavailable',metrics:[],sites:[],reason:'Formal game has one central industrial depot; experimental warehouse evidence comes from independent native seed77 scene, not this opening.'}},pairs,highlights,existingHuts,
 evidence:{actualOrPotential:'native statics on strict initial world, no simulation advance',exactSnapshotUnchanged:true,workablePotentialNotDispatch:true,forestryRules:p.forestryRules,treeSpecies:p.treeSpecies,seasonSeconds:p.seasonSeconds,sharedForagePolicy:sim.foragePolicy(),elapsedMs:performance.now()-t0}};
console.error(JSON.stringify({seed,size,elapsedMs:data.evidence.elapsedMs,lumber:lumber.sites.length,gather:gather.sites.length,pairs:pairs.map(({type,firstTreeCount,secondTreeCount,intersectionCount,unionCount,secondUniqueCount})=>({type,firstTreeCount,secondTreeCount,intersectionCount,unionCount,secondUniqueCount})),unchanged:true}));
if(output)fs.writeFileSync(output,JSON.stringify(data)+'\n');else console.log(JSON.stringify(data));
if(csv){
 const keys=['type','x','z','rot','matureBefore','workableBefore','workableAfter','matureLostByFootprint','oneTimeWood','cutStockUpper','nominalPlantSlots','openPlantTasks','seasonCapacity','seasonRemaining','sustainableWoodPerYear','eligibleCuts'];
 fs.writeFileSync(csv,keys.join(',')+'\n'+[...lumber.sites,...gather.sites].map(s=>keys.map(k=>s[k]??s.forest[k]??'').join(',')).join('\n')+'\n');
}
