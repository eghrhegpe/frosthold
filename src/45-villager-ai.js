// Cache idle destinations until terrain or occupancy changes.
let _freeHomeSpots=null,_freeHomeSpotsKey='';
function getFreeHomeSpots(){const key=_spotsVersion+'|'+buildings.length+'|'+clearedRock.size+'|'+buildings.map(b=>b.x+','+b.z+','+b.rot).join(';');if(_freeHomeSpots&&key===_freeHomeSpotsKey)return _freeHomeSpots;const spots=getHomeSpots().filter(s=>{const t=grid[Math.floor(s.z+HALF_H)*GRID_W+Math.floor(s.x+HALF_W)];return t&&!t.build});_freeHomeSpots=spots;_freeHomeSpotsKey=key;return spots}
function gatherForestOk(b){return forestTrees(b).length>0}
// R8：劈柴/采集/伐木周期迁入 p2.jobs；仅实际产出返回 true（外层计磨损），不足/采尽/补种/树失则等待或退岗。
buildingDefs.woodcutter.recipe={inputs:{wood:1},outputs:{firewood:8}};
buildingDefs.gather.recipe={outputs:{food:1}};
buildingDefs.lumber.recipe={outputs:{wood:1}};
function woodcutterWork(v,b){if(buildingOutputFull(b))return false;const r=buildingDefs.woodcutter.recipe;if(buildingConsumeInput(b,'wood',r.inputs.wood)){dropGoods(v,b,'firewood',r.outputs.firewood);return true}}
// Continuous wear only accrues while a tool-using job can actually perform productive work.
// A worker stuck on a missing input/empty quota/output-full job is not doing tool labor.
function toolWorkReady(v,b){
 if(!b)return true;
 if(buildingOutputFull(b))return false;
 if(b.type==='woodcutter'){const r=buildingDefs.woodcutter.recipe;return buildingInputReady(b,'wood',r.inputs.wood)}
 if(b.type==='blacksmith'){
  if(resources.tools+groundLots.reduce((n,l)=>n+(l.kind==='tool'?l.amount:0),0)>=p2ToolCap())return false;
  const r=buildingDefs.blacksmith.recipe;
  return buildingInputReady(b,'ore',r.inputs.ore)&&buildingInputReady(b,'wood',r.inputs.wood);
 }
 if(b.type==='gather')return gatherForestOk(b)&&forageLeft(b);
 return true;
}
function gatherWork(v,b){
 if(!gatherForestOk(b)){releaseVillager(v);message('采集小屋附近的森林已被砍光，请保留森林或迁建。');return false}
 const got=forageConsume(v,b,buildingDefs.gather.recipe.outputs.food);
 if(got>1e-7){dropGoods(v,b,'food',got);return true}
 releaseVillager(v);return false; // 本季采尽：静默退岗，无产出无磨损
}
function lumberWork(v,b){
 if(!validTree(v)||(!v.planting&&stockReached(b))){releaseVillager(v);return}
 if(v.planting){
  const id=v.treeId<0?plantedTreeSlot(~v.treeId,b.plantSpecies||'oak'):v.treeId;
  const rec=treeRecord(id);if(!rec){releaseVillager(v);return false}const sp=treeSpecies[rec.species]||treeSpecies.oak,dur=Math.max(1,(sp.saplingSeasons||6)-lumberSaplingSeasonReduction(b));
  stumps.delete(id);removedForest.add(id);saplings.set(id,dur);invalidateDispatchForestWork();
  if(rec){rec.state='sapling';rec.growLeft=dur;rec.ageSeasons=0}
  drawRegrowth(id,dur);
  releaseVillager(v);return;
 }
 const rec=treeRecord(v.treeId),sp=treeSpecies[rec?.species]||treeSpecies.oak;
 if(!removeTreeInstance(v.treeId)){releaseVillager(v);return}
 const mult=p2.nonToolYieldMult(v,b);stumps.add(v.treeId);if(rec)rec.state='stump';
 dropGoods(v,b,'wood',1);return true;
}
Object.assign(p2.jobs,{
 woodcutter:{stockKey:'firewood',work:woodcutterWork,cycle:v=>toolSpeedInterval(p2.workInterval(v)*2)},
 gather:{stockKey:'food',work:gatherWork,cycle:toolSpeedWorkInterval},
 lumber:{stockKey:'wood',work:lumberWork,cycle:v=>v?.planting?p2.workInterval(v):toolSpeedWorkInterval(v)},
});
const FORESTRY_RADIUS=15;
// 默认采伐与补种都开：先砍完成熟树，再补种树桩与空地，树苗 6 季后重新可砍。存档里的
// forestCut/forestPlant=false 仍按玩家选择关闭（旧档 forestMode 由 60-persistence-loop 迁移）。
function forestOptions(b){return {cut:b.forestCut!==false,plant:b.forestPlant!==false}}
// Empty-cell work uses a negative target ID until it creates an actual tree.
function forestTarget(id){
 if(id>=0)return treeRecord(id);
 const cell=~id,t=grid[cell];
 return t&&{x:t.wx,z:t.wz,cell};
}
function forestLand(t){
 return t&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&(t.type==='grass'||t.type==='forest')&&tileInOwnedTerritory(t)&&
  (t.x!==Math.floor(depotCenter.x+HALF_W)||t.z!==Math.floor(depotCenter.z+HALF_H));
}
function forestRange(b,id){
 const p=forestTarget(id),t=p&&grid[p.cell];
 const x=t?t.wx:p?.x,z=t?t.wz:p?.z;
 return !!p&&forestLand(t)&&Math.hypot(x-b.x,z-b.z)<FORESTRY_RADIUS;
}
function forestTask(b,id,{cut,plant}=forestOptions(b),occupied){
 if(!forestRange(b,id))return '';
 if(id<0){
  const cell=~id,count=occupied?occupied.get(cell)||0:treePositions.filter(p=>p.cell===cell&&treeStateOf(p)!=='removed').length;
  if(!plant||count>=managedForestSlotCap())return '';
  // Existing imported oversized history is retained; never exceed actual
  // renderer capacity or schedule a nonexistent slot when globally full.
  return treePositions.length<treeCapacity||treePositions.some(p=>p.cell===cell&&treeStateOf(p)==='removed')?'plant':'';
 }
 if(stumps.has(id))return plant?'plant':'';
 return cut&&!removedForest.has(id)?'cut':'';
}
// Local tree-record lookup for forestry candidate scans. Rebuild only when tree
// records are added/reused/restored (forestPositionsVersion). Geometry rows keep
// off-cell legacy coordinates reachable by radius, while cell buckets preserve
// the original occupied-cell count across every terrain cell.
let _forestCandidateIndexVersion=-1,_forestCandidateIndex=null;
function forestCandidateIndex(){
 if(_forestCandidateIndex?.version===forestPositionsVersion)return _forestCandidateIndex;
 const rows=new Map(),cells=new Map();
 for(let i=0;i<treePositions.length;i++){
  const p=treePositions[i];if(!p)continue;
  if(Number.isFinite(p.x)&&Number.isFinite(p.z)){
   const x=Math.floor(p.x),z=Math.floor(p.z);
   let row=rows.get(z);if(!row)rows.set(z,row=new Map());
   let bucket=row.get(x);if(!bucket)row.set(x,bucket=[]);
   bucket.push(i);
  }
  if(p.cell!==undefined){
   const cx=p.cell%GRID_W,cz=Math.floor(p.cell/GRID_W),key=cz*GRID_W+cx;
   let bucket=cells.get(key);if(!bucket)cells.set(key,bucket=[]);
   bucket.push(i);
  }
 }
 return _forestCandidateIndex={version:forestPositionsVersion,rows,cells};
}
function forestryCandidates(b,{footprint,cut=forestOptions(b).cut,plant=forestOptions(b).plant}={}){
 const result={cut:[],plant:[]};
 cut=cut&&!stockReached(b);
 if(!cut&&!plant)return result;
 const options={cut,plant},occupied=plant?new Map():null;
 function add(id,p){
  if(footprint?.has(grid[p.cell]))return;
  const task=forestTask(b,id,options,occupied);
  if(task)result[task].push({...p,id});
 }
 // forestRange() rejects anything outside FORESTRY_RADIUS, so only scan that bounding
 // window. Keep the original id/cell iteration order so candidate tie-breaking is unchanged.
 const R=FORESTRY_RADIUS,bx=b.x,bz=b.z;
 const minX=Math.max(0,Math.floor(bx-R+HALF_W-.5)),maxX=Math.min(GRID_W-1,Math.ceil(bx+R+HALF_W-.5));
 const minZ=Math.max(0,Math.floor(bz-R+HALF_H-.5)),maxZ=Math.min(GRID_H-1,Math.ceil(bz+R+HALF_H-.5));
 const index=forestCandidateIndex();
 if(occupied){
  for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
   const bucket=index.cells.get(z*GRID_W+x);if(!bucket)continue;
   for(const id of bucket){
    const p=treePositions[id];
    if(treeStateOf(p)!=='removed'&&p.cell!==undefined)occupied.set(p.cell,(occupied.get(p.cell)||0)+1);
   }
  }
 }
 const x0=Math.floor(bx-R)-1,x1=Math.floor(bx+R)+1,z0=Math.floor(bz-R)-1,z1=Math.floor(bz+R)+1;
 let ids=null;
 if([x0,x1,z0,z1,bx,bz].every(Number.isFinite)&&[x0,x1,z0,z1].every(Number.isSafeInteger)){
  ids=[];
  for(let z=z0;z<=z1;z++){
   const row=index.rows.get(z);if(!row)continue;
   for(let x=x0;x<=x1;x++){
    const bucket=row.get(x);if(!bucket)continue;
    for(const id of bucket)ids.push(id);
   }
  }
  ids.sort((a,b)=>a-b);
 }else{
  ids=[];for(let id=0;id<treePositions.length;id++)ids.push(id);
 }
 for(const id of ids){
  const p=treePositions[id];
  if(Math.abs(p.x-bx)>=R||Math.abs(p.z-bz)>=R)continue;
  add(id,p);
 }
 if(plant)for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
  const cell=z*GRID_W+x,t=grid[cell];
  add(~cell,{x:t.wx,z:t.wz,cell});
 }
 return result;
}
const FOREST_REGROW_SECONDS=(typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90)*6;
p2.forestry={reserve:6,burst:2,regrow:FOREST_REGROW_SECONDS,spatialCoverage:true,stats:{plans:0,spatialPlans:0,legacyPlans:0,coverageBuilds:0,coverageTreeChecks:0}};
p2.forestry.setSpatialCoverage=(enabled)=>{
 p2.forestry.spatialCoverage=enabled!==false;
 return p2.forestry.spatialCoverage;
};
function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){
 const burst=Math.max(1,p2.forestry.burst||1);
 if(!(b.forestCutTokens>=0)||b.forestCutClock==null){b.forestCutTokens=burst;b.forestCutClock=gameTime;}
 const dt=Math.max(0,gameTime-b.forestCutClock);b.forestCutClock=gameTime;
 b.forestCutTokens=Math.min(burst,b.forestCutTokens+dt/period);
 return b.forestCutTokens;
}
function forestCutSpend(b){if(b.forestCutTokens>=1)b.forestCutTokens-=1;b.forestCutClock=gameTime;}
// 只读预览：检查面板/explain 不能推进 b.forestCutClock（那会让只读查询改变下一步快照）。
function forestCutTokensPreview(b){
 const burst=Math.max(1,p2.forestry.burst||1);
 if(!(b.forestCutTokens>=0)||b.forestCutClock==null)return burst;
 const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b));
 return Math.min(burst,b.forestCutTokens+Math.max(0,gameTime-b.forestCutClock)/period);
}
function forestMatureIn(b){
 let n=0;
 for(let id=0;id<treePositions.length;id++){
  const p=treePositions[id];
  if(p.cell===undefined||removedForest.has(id)||stumps.has(id))continue;
  if(!forestRange(b,id))continue;
  n++;
 }
 return n;
}
function forestReservedIds(exclude){
 const ids=new Set();
 for(const v of villagers){
  if(v===exclude||v.job?.type!=='lumber'||v.planting!==false)continue;
  if(!Number.isInteger(v.treeId)||v.treeId<0||removedForest.has(v.treeId))continue;
  ids.add(v.treeId);
 }
 return ids;
}
// 空间资源模型：以具体树木 ID 为预留单位；只有真正覆盖这棵树的护林小屋才检查自己的储备。
function forestTreeAllowed(treeId,exclude,reserved,matureByHut=new Map()){
 if(reserved.has(treeId))return false;
 // Candidate coverage was determined by forestRange below. Count it out only
 // if the old indexed mature-tree scan would have counted this exact record.
 const selfCounts=treePositions[treeId]?.cell!==undefined&&!removedForest.has(treeId)&&!stumps.has(treeId);
 const cover=[];
 for(const b of buildings){
  if(b.type!=='lumber'||b.progress<1||b.active===false||!forestOptions(b).cut)continue;
  if(!forestRange(b,treeId))continue;
  cover.push(b);
 }
 if(!cover.length)return false;
 for(const b of cover){
  const reserve=Math.max(0,Number(p2.forestry.reserve)||0);
  let mature=matureByHut.get(b);
  if(mature===undefined){
   mature=0;
   for(let id=0;id<treePositions.length;id++){
    const p=treePositions[id];
    if(p.cell===undefined||removedForest.has(id)||stumps.has(id)||reserved.has(id))continue;
    if(!forestRange(b,id))continue;
    mature++;
   }
   matureByHut.set(b,mature);
  }
  if(mature-(selfCounts?1:0)<reserve)return false;
 }
 return true;
}
// C：单次 forestryPlan 内的空间覆盖复用。forestRange 只依赖树的格子/位置、
// 地形、道路、建筑占用和小屋几何，不依赖 claims、树桩/移除状态或采伐额度；
// 因此同一 plan 的 reserved 固定时，可把“覆盖树集合 + 排除预留后的成熟数”按小屋缓存。
// 跨 plan 不保留：workers 认领、采伐、补种、地形/建筑/季节变化都会改变资格。
function forestRangeTreeIds(b){
 const R=FORESTRY_RADIUS,bx=b.x,bz=b.z;
 const x0=Math.floor(bx-R)-1,x1=Math.floor(bx+R)+1,z0=Math.floor(bz-R)-1,z1=Math.floor(bz+R)+1;
 let ids=null;
 if([x0,x1,z0,z1,bx,bz].every(Number.isFinite)&&[x0,x1,z0,z1].every(Number.isSafeInteger)){
  ids=[];
  const rows=forestCandidateIndex().rows;
  for(let z=z0;z<=z1;z++){
   const row=rows.get(z);if(!row)continue;
   for(let x=x0;x<=x1;x++){
    const bucket=row.get(x);if(!bucket)continue;
    for(const id of bucket)ids.push(id);
   }
  }
  ids.sort((a,b)=>a-b);
 }else{
  ids=[];
  for(let id=0;id<treePositions.length;id++)ids.push(id);
 }
 const covered=[];
 for(const id of ids)if(forestRange(b,id))covered.push(id);
 return covered;
}
function forestMatureCountInRange(reserved,rangeIds){
 let mature=0;
 for(const id of rangeIds){
  if(reserved.has(id))continue;
  const p=treePositions[id];
  if(!p||p.cell===undefined||removedForest.has(id)||stumps.has(id))continue;
  mature++;
 }
 return mature;
}
function forestCoverageEntry(b,reserved,cache){
 let entry=cache.get(b);
 if(entry)return entry;
 const rangeIds=forestRangeTreeIds(b);
 entry={ids:rangeIds,set:new Set(rangeIds),mature:forestMatureCountInRange(reserved,rangeIds)};
 cache.set(b,entry);
 if(p2.forestry?.stats){
  p2.forestry.stats.coverageBuilds++;
  p2.forestry.stats.coverageTreeChecks+=rangeIds.length;
 }
 return entry;
}
function forestTreeAllowedInPlan(treeId,exclude,reserved,cache){
 if(reserved.has(treeId))return false;
 const selfCounts=treePositions[treeId]?.cell!==undefined&&!removedForest.has(treeId)&&!stumps.has(treeId);
 let covered=false;
 for(const b of buildings){
  if(b.type!=='lumber'||b.progress<1||b.active===false||!forestOptions(b).cut)continue;
  if(!forestRange(b,treeId))continue;
  const entry=forestCoverageEntry(b,reserved,cache);
  if(!entry.set.has(treeId))continue;
  covered=true;
  const reserve=Math.max(0,Number(p2.forestry.reserve)||0);
  if(entry.mature-(selfCounts?1:0)<reserve)return false;
 }
 return covered;
}
// The plan only uses cut candidates. An approach can pass its own freshly
// scanned candidates. Real trees, reserve trees, claims, tasks and labor are
// the limits; no automatic cut-token gate.
function forestryPlan(b,exclude=null,readOnly=false,candidates=null){
 const options=forestOptions(b),raw=candidates??forestryCandidates(b,{cut:true,plant:false});
 const reserve=Math.max(0,Number(p2.forestry.reserve)||0),mature=raw.cut.length;
 if(!options.cut)return {mature,reserve,allowedCuts:new Set(),cutAllowed:false,tokens:0};
 const reserved=forestReservedIds(exclude),allowedCuts=new Set();
 if(p2.forestry?.stats)p2.forestry.stats.plans++;
 // All candidates in one plan share the same reservation and forest state.
 // The count map is deliberately ephemeral: a later plan may see new claims,
 // felled trees, planted trees, or changed hut options, even in the same tick.
 if(raw.cut.length){
  if(p2.forestry.spatialCoverage!==false){
   if(p2.forestry?.stats)p2.forestry.stats.spatialPlans++;
   const coverage=new Map();
   for(const t of raw.cut){
    if(forestTreeAllowedInPlan(t.id,exclude,reserved,coverage))allowedCuts.add(t.id);
   }
  }else{
   if(p2.forestry?.stats)p2.forestry.stats.legacyPlans++;
   const matureByHut=new Map();
   for(const t of raw.cut)if(forestTreeAllowed(t.id,exclude,reserved,matureByHut))allowedCuts.add(t.id);
  }
 }
 return {mature,reserve,allowedCuts,cutAllowed:allowedCuts.size>0,tokens:allowedCuts.size>0?1:0};
}
// 检查面板与 GameAPI 共用的林业作业摘要：与调度同一口径（保留树/是否可砍/可种植）。
function forestryWorkSummary(b){
 const raw=forestryCandidates(b,{cut:true,plant:true}),plan=forestryPlan(b,null,true,raw);
 const cut=b.progress>=1&&b.active!==false&&plan.cutAllowed?`${plan.allowedCuts.size}`:'0';
 return `范围内成树 ${forestMatureIn(b)} 棵 · 保留 ${plan.reserve} 棵 · 可采伐 ${cut} 棵 · 可种植 ${raw.plant.length} 处`;
}
function lumberApproach(b,v){
 const busy=claims(villagers.filter(w=>w.job?.type==='lumber'),v,'treeId');
 const raw=forestryCandidates(b,{cut:true,plant:forestOptions(b).plant});
 const plan=forestryPlan(b,v,false,raw);
 const ownClaim=v.job===b&&v.planting===false&&validTree(v)?v.treeId:null;
 // No tree, stock, occupancy or reservation changes between these operations.
 // Keep original cut eligibility and candidate order; do not cache across calls.
 const work={cut:plan.cutAllowed||ownClaim!=null?raw.cut:[],plant:raw.plant};
 if(plan.allowedCuts)work.cut=work.cut.filter(p=>plan.allowedCuts.has(p.id)||(ownClaim!=null&&p.id===ownClaim));
 const own=[],cut=[],stump=[],grow=[],spots=workSpots(v);
 // 已认领作业继续；未认领且可达的树桩先补种，再砍成熟树，最后才是新树位。
 // 保留既有认领、路径失败回退、采伐额度和储备判断；不为补满空地拖延所有采伐。
 for(const task of ['cut','plant'])for(const p of work[task]){
  if(busy.has(p.id))continue;
  const plant=task==='plant';
  (v.job===b&&p.id===v.treeId&&plant===v.planting?own:!plant?cut:plant&&p.id>=0?stump:grow).push({...p,plant});
 }
 for(const pool of [own,stump,cut,grow]){
  if(!pool.length)continue;
  const route=reachableApproach(v,pool,null,ap=>{
   const from=ap.path.at(-2)||v;
   const dist=p=>Math.hypot(p.x-from.x,p.z-from.z);
   for(const tree of pool.filter(p=>p.cell===ap.cell).sort((a,b)=>dist(a)-dist(b))){
    if(!treeStation(ap,tree,from,spots))continue;
    const already=v.job===b&&v.treeId===tree.id&&v.planting===false&&!tree.plant;
    v.planting=tree.plant;
    v.treeId=tree.id;
    return true;
   }
  });
  if(route)return route;
 }
 return null;
}
function treeStation(ap,tree,from,spots){
 // Finish inside the reachable cell, on the approach side if there is room.
 let best=Infinity,spot;
 for(let i=0;i<32;i++){
  const x=tree.x+.53*Math.cos(i*Math.PI/16),z=tree.z+.53*Math.sin(i*Math.PI/16);
  if(Math.abs(x-ap.x)>.49||Math.abs(z-ap.z)>.49)continue;
  if(!freeStation(spots,x,z))continue;
  const cost=Math.hypot(x-from.x,z-from.z);
  if(cost<best){best=cost;spot={x,z}}
 }
 if(!spot)return null;
 ap.path[ap.path.length-1]=spot;

 return ap;
}
function clearingApproach(b,v){
 const spots=workSpots(v),index=b.obstacleIndex;
 // A rock may block the route to an earlier obstacle. Clear the accessible side first.
 for(let i=index;i<b.obstacles.length;i++){
  const o=b.obstacles[i],tree=o.kind==='tree'?treePositions[o.id]:null;
  let ap;
  if(tree){
   ap=reachableApproach(v,[tree],b);
   if(ap)ap=treeStation(ap,tree,ap.path.at(-2)||v,spots);
  }else{
   const candidates=[];
   for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const x=o.t.wx+dx,z=o.t.wz+dz;
    if(freeStation(spots,x,z))candidates.push({x,z});
   }
   ap=reachableApproach(v,candidates,b);
  }
  if(!ap)continue;
  [b.obstacles[index],b.obstacles[i]]=[o,b.obstacles[index]];
  b.clearProgress=o.progress;
  return ap;
 }
 return null;
}
function clearingTarget(o){
 return o.kind==='tree'?treePositions[o.id]:{x:o.t.wx,z:o.t.wz};
}
function hasSiteAccess(v,b){
 return b.obstacleIndex<b.obstacles.length||
  grid[Math.floor(v.z+HALF_H)*GRID_W+Math.floor(v.x+HALF_W)]?.build===b;
}
function nextSiteTrip(v,b){
 const work=getSiteWorkState(b);
 // 清完自动障碍后仍需让工人走出占地，到达边缘再检查材料。
 if(!work.canClear&&work.clearing.pending){releaseVillager(v);return}
 const ap=work.canClear?clearingApproach(b,v):siteApproach(b,v,hasSiteAccess(v,b));
 if(ap)sendVillager(v,ap.x,ap.z,'toBuild',b,ap.path);
 else releaseVillager(v,2);
}
function validTree(v){
 const p=v.job&&Number.isInteger(v.treeId)&&forestTarget(v.treeId);
 return p&&forestTask(v.job,v.treeId)===(v.planting?'plant':'cut')&&
  Math.hypot(v.x-p.x,v.z-p.z)<=.54;
}
function forestWork(b){
 const options=forestOptions(b);
 if(options.cut){
  const R=FORESTRY_RADIUS,bx=b.x,bz=b.z;
  const x0=Math.floor(bx-R)-1,x1=Math.floor(bx+R)+1,z0=Math.floor(bz-R)-1,z1=Math.floor(bz+R)+1;
  if(Number.isFinite(bx)&&Number.isFinite(bz)&&[x0,x1,z0,z1].every(Number.isSafeInteger)){
   const rows=forestCandidateIndex().rows;
   for(let z=z0;z<=z1;z++){
    const row=rows.get(z);if(!row)continue;
    for(let x=x0;x<=x1;x++){
     const bucket=row.get(x);if(!bucket)continue;
     for(const id of bucket){
      const p=treePositions[id];
      if(Math.abs(p.x-bx)>=R||Math.abs(p.z-bz)>=R)continue;
      if(forestTask(b,id,{cut:true,plant:false}))return true;
     }
    }
   }
  }else{
   for(let i=0;i<treePositions.length;i++)if(forestTask(b,i,{cut:true,plant:false}))return true;
  }
 }
 return options.plant&&forestryCandidates(b,{cut:false}).plant.length>0;
}
// 共享任务候选板（Job Board）：把岗位是否开放、容量上限等与村民无关的判定缓存到当前
// 派工快照；每个居民只处理自己的岗位限制、床位认领、canAssign、可达性与排序。
// 角色/岗位人数按当前存活村民实时统计，不随派工写入失效；候选板在资源、批次、
// 建筑输入、建筑状态等变化时由 markDispatchDirty() 清空。
function memoForestWork(b){
  if(!_dispatchForestWorkCache)return forestWork(b);
  if(_dispatchForestWorkCache.has(b.id))return _dispatchForestWorkCache.get(b.id);
  const ok=forestWork(b);_dispatchForestWorkCache.set(b.id,ok);return ok;
}
function productionCandidates(region){
 return memoDispatchRead('productionCandidates:'+(region?dispatchArrayId(region):'all'),()=>{
  const out=[],targetQuery={};
  for(const b of region??buildings){
   if(b.removed||b.progress<1||b.active===false||!p2.isJobType(b.type))continue;
   const limit=jobLimit(b,null,targetQuery)??0;
   if(!(limit>0)||!productionJobOpen(b,null,targetQuery))continue;
   if(b.type==='lumber'&&!memoForestWork(b))continue;
   if(b.type==='gather'&&!forageLeft(b))continue;
   const rule=p2.jobs[b.type];
   if(b.type!=='school'&&rule?.canAssign&&!rule.canAssign(b,null))continue;
   out.push({b,key:roleOf(b),limit});
  }
  return out;
 });
}
function productionRoleCounts(){
 return memoDispatchRead('productionRoleCounts',()=>{
  const roles=new Map(),counts=new Map();
  for(const w of villagers)if(onProduction(w)){
   const key=roleOf(w.job),group=w.job.region;
   if(group)counts.set(group,(counts.get(group)||0)+1);
   roles.set(key,(roles.get(key)||0)+1);
  }
  return {roles,counts};
 });
}
function productionQueue(v,skip=null,region=null){
 return withDispatchReadCache(()=>productionQueueImpl(v,skip,region));
}
function productionQueueImpl(v,skip,region){
 if(typeof p2!=='undefined'&&typeof p2.peopleCanWork==='function'&&!p2.peopleCanWork(v))return [];
 const candidates=productionCandidates(region);
 if(!candidates.length)return [];
 const jobs=[],targetQuery={};
 let roleSnapshot=null;
 const loadCounts=()=>{
  if(roleSnapshot)return;
  roleSnapshot=productionRoleCounts();
 };
 for(const c of candidates){
  const b=c.b,key=c.key;
  if(skip?.has(b))continue;
  if(key==='lumber'&&workOptions.posts&&SCENARIO.policies.labor.fixedPosts){
   if((v.post&&v.post!==b)||v.farmPost)continue;
   if(!v.post&&(primaryCrew(b).length>=c.limit||primaryCrew(key).length>=(roleCaps[key]??Infinity)))continue;
  }
  const vActive=v&&onProduction(v);
  const assigned=b.region?null:(b.workers||[]).length-((b.workers||[]).includes(v)?1:0);
  if(assigned!=null&&assigned>=c.limit)continue;
  if(!roleSnapshot)loadCounts();
  const roleUsed=(roleSnapshot.roles.get(key)||0)-(vActive&&roleOf(v.job)===key?1:0);
  if(roleUsed>=(roleCaps[key]??Infinity))continue;
  let bed;
  if(isField(b)){
   if(resources.autoFarm&&(b.region||b)!==(v.farmPost?.region||v.farmPost))continue;
   bed=availableFieldBed(b,v);
   if(bed==null)continue;
  }
  if(b.region){
   const used=(roleSnapshot.counts.get(b.region)||0)-(vActive&&v.job.region===b.region?1:0);
   if(used>=c.limit)continue;
  }
  if(key==='school'){
   const rule=p2.jobs[b.type];
   if(rule?.canAssign&&!rule.canAssign(b,v))continue;
  }
  const offset=b.type==='plot' ? .5 : 0;
  jobs.push({job:b,bed,rank:jobPriority(b),d:Math.hypot(b.x-offset-v.x,b.z-offset-v.z)});
 }
 return jobs.sort((a,b)=>b.rank-a.rank||a.d-b.d);
}
function nearestJob(v,skip,region){return productionQueue(v,skip,region)[0]?.job||null}
// Yield to traffic before the worker reaches us. Stay in the current tile
// so the next path segment remains valid even beside water or a building.
function yieldToTraffic(v,dt){
 const cx=Math.floor(v.x+HALF_W)-HALF_W+.5,cz=Math.floor(v.z+HALF_H)-HALF_H+.5;
 let nearest=.85,sideX=0,sideZ=0;
 if(_dispatchCacheDisabled){
  for(const w of villagers){
   if(w===v||w.state==='idle'||!w.path?.length||!['toSupply','toSite','toBuild','toWork','toRock','toRoad','return'].includes(w.state))continue;
   const dx=w.tx-w.x,dz=w.tz-w.z,len=Math.hypot(dx,dz);
   if(len<.01)continue;
   const x=v.x-w.x,z=v.z-w.z,along=(x*dx+z*dz)/len,lateral=(x*dz-z*dx)/len;
   if(along<-.18||along>len+.32||along>=nearest||Math.abs(lateral)>.47)continue;
   nearest=along;
   const sign=lateral<0?-1:1;
   sideX=sign*dz/len;sideZ=-sign*dx/len;
  }
 } else {
  if(!_yieldWalkersActive){
  if(!_yieldBucketArray)_yieldBucketArray=new Array((GRID_W+2)*(GRID_W+2)).fill(null);
  _yieldBucketStride=GRID_W+2;_yieldWalkersActive=true;_yieldWalkerGen++;
  for(const w of villagers)if(w.path?.length&&yieldEligibleState(w.state)){w._yieldWalkerGen=_yieldWalkerGen;addYieldWalkerToBucket(w);}
 }
 const qgx=Math.floor(v.x+HALF_W)+1,qgz=Math.floor(v.z+HALF_H)+1;
 for(let bz=-1;bz<=1;bz++)for(let bx=-1;bx<=1;bx++){
  const bucket=_yieldBucketArray[(qgx+bx)+(qgz+bz)*_yieldBucketStride];
  if(!bucket)continue;
  for(const w of bucket){
   if(w===v||w._yieldWalkerGen!==_yieldWalkerGen)continue;
   const st=w.state;
   if(!w.path?.length||!yieldEligibleState(st))continue;
   const x=v.x-w.x,z=v.z-w.z;
   const dx=w.tx-w.x,dz=w.tz-w.z,len=Math.hypot(dx,dz);
   if(len<.01)continue;
   const along=(x*dx+z*dz)/len,lateral=(x*dz-z*dx)/len;
   if(along<-.18||along>len+.32||along>=nearest||Math.abs(lateral)>.47)continue;
   nearest=along;
   const sign=lateral<0?-1:1;
   sideX=sign*dz/len;sideZ=-sign*dx/len;
  }
 }
 }
 if(nearest===.85)return false;
 const step=Math.min(.09,dt*1.15);
 const x=v.x+sideX*step,z=v.z+sideZ*step;
 if(Math.abs(x-cx)<=.48&&Math.abs(z-cz)<=.48){
  v.x=x;v.z=z;noteVillagerMoved(v);
 }
 return true;
}
// Recheck the next waypoint before moving. Only a clearing crew may
// enter its own footprint, including the final trip back to the perimeter.
function routeOpen(v){
 if(!v.path?.length)return false;
 const x=Math.floor(v.tx+HALF_W),z=Math.floor(v.tz+HALF_H);
 if(walkable(x,z))return true;
 const t=grid[z*GRID_W+x];
 if(v.state==='toRock'&&t?.build&&t.build===v.job?.t?.build)return t.type!=='rock'&&t.type!=='water';
 return v.state==='toBuild'&&t?.build===v.job&&hasSiteAccess(v,v.job)&&t.type!=='rock'&&t.type!=='water';
}
function rerouteTrip(v){
 if(gameTime<(v.routeRetryAt||0))return;
 const b=v.job;
 let ap;
 switch(v.state){
  case 'toPickup':ap=pickupRoute(v,v.lot);break;
  case 'toSupply':ap=stockpileApproach(v);break;
  case 'return':ap=foodDeliveryApproach(v);break;
  case 'toSite':ap=siteApproach(b,v);break;
  case 'toBuild':nextSiteTrip(v,b);return;
  case 'toRock':ap=rockApproach(b,v);break;
  case 'toRoad':ap=roadJobApproach(b,v);break;
  case 'toWork':
   if(b.type==='lumber')ap=lumberApproach(b,v);
   else if(isField(b)){
    if(v.bed!=null&&fieldBedReady(b,v.bed)&&!claims(b.workers,v,'bed').has(v.bed))ap=buildingApproach(b,v,'worker');
    if(!ap&&continueFieldWork(v,b))return;
   }else ap=buildingApproach(b,v,'worker');
   break;
 }
 if(ap){
  // A reroute of the same work station must retain completed work, not just position.
  const resume=v.state==='toWork'?v.path?.at(-1):null;
  if(resume?.resumeWork!=null&&ap.path?.length){
   const tail=ap.path.length-1;
   ap.path[tail]={...ap.path[tail],resumeWork:resume.resumeWork,
    ...(Number.isFinite(resume.resumeBasis)?{resumeBasis:resume.resumeBasis}:{})};
  }
  delete v.blockedHaulSince;sendVillager(v,ap.x,ap.z,v.state,b,ap.path);
 }
 else if(v.state==='return'||v.state==='toSite'){
  // A long closure must not tie up the same hauler indefinitely. The lot
  // remains the sole owner of the cargo. Never release construction supplies.
  if(v.state==='return'&&v.lot){
   v.blockedHaulSince??=gameTime;
   if(gameTime-v.blockedHaulSince>=20){
    Object.assign(v.lot,{x:v.x,z:v.z,since:gameTime});
    v.carry=null;v.carryAmount=v.carryLeather=0;v.cargo.visible=false;
    releaseVillager(v,1);clearDropFootprint(true);return;
   }
  }
  v.path=[];v.routeRetryAt=gameTime+1;
 }else releaseVillager(v,1);
}
// Solve the end of the stroke once per arrival using logical terrain only.
function fieldPose(v){
 const b=v.job,[ox,oz]=meshOffset(b.type,b.rot);
 const cx=b.x+ox,cz=b.z+oz,dx=v.x-cx,dz=v.z-cz;
 const yaw=Math.abs(dx)>Math.abs(dz)?-Math.sign(dx)*Math.PI/2:dz>0?Math.PI:0;
 if(b.type==='plot')return {yaw:0,pitch:-Math.atan2(.29,.78),length:(Math.hypot(.29,.78)-.39)/.18};
 const drop=heightAt(v.x,v.z)+.78-heightAt(cx,cz)-fieldSurface.top;
 const reach=Math.max(Math.abs(dx),Math.abs(dz))-fieldSurface.half+.1;
 return {yaw,pitch:-Math.atan2(reach,drop),length:(Math.hypot(drop,reach)-.39)/.18};
}
// A one-tile move along the same exposed side needs no global path search.
// Keep the work timer on the waypoint so cancellation cannot leak it to another job.
function shiftStation(v){
 const b=v.job,[ox,oz]=meshOffset(b.type,b.rot),def=buildingDefs[b.type];
 const dx=v.x-b.x-ox,dz=v.z-b.z-oz;
 const hw=(b.rot%2?def.d:def.w)/2,hd=(b.rot%2?def.w:def.d)/2;
 const side=Math.abs(dx)>hw,along=side?dz:dx,limit=side?hd:hw;
 const spots=workSpots(v);
 for(const dir of [1,-1]){
  if(Math.abs(along+dir)>=limit)continue;
  const x=v.x+(side?0:dir),z=v.z+(side?dir:0);
  if(!walkable(Math.floor(x+HALF_W),Math.floor(z+HALF_H))||!freeStation(spots,x,z))continue;
  const state=v.state==='building'?'toBuild':'toWork';
  return sendVillager(v,x,z,state,b,[{x,z,resumeWork:v.wait,
   ...(state==='toWork'&&Number.isFinite(v.workCycleBasis)?{resumeBasis:v.workCycleBasis}:{})}]);
 }
 return false;
}
function moveAlongPath(v,dt,speed){
 if(!v.path?.length)return true;
 const dx=v.tx-v.x,dz=v.tz-v.z,d=Math.hypot(dx,dz);
 const final=v.pathIndex===v.path.length-1;
 const precision=final&&(v.state==='toBuild'||(v.state==='toWork'&&(v.job?.type==='lumber'||isField(v.job))));
 if(d<(precision?.005:.09)){
  if(final){
   if(WORK_STATION_CURRENT_STATES.includes(v.state)||WORK_STATION_PATH_STATES.includes(v.state)){resetWorkStationIndex('arriveStation');bumpWorkStationStateEpoch();}
   return true;
  }
  const next=v.path[++v.pathIndex];
  v.tx=next.x;v.tz=next.z;
  return false;
 }
 const gx=Math.floor(v.x+HALF_W),gz=Math.floor(v.z+HALF_H);
 const cell=grid[gz*GRID_W+gx];
 const step=Math.min(d,speed*dt*(cell?.road?(cell.roadStone?STONE_ROAD_SPEED_MULT:ROAD_SPEED_MULT):1));
 const ux=dx/d,uz=dz/d;
 let turn=0;
 // Maintain forward progress and converge on the original waypoint.
 if(d>.22&&!inField(v.x,v.z)&&!inField(v.tx,v.tz)&&v.state!=='idle'&&v.path[v.pathIndex].resumeWork==null){
  let nearest=Math.min(.72,d);
  if(_dispatchCacheDisabled){
   for(const w of villagers){
    if(w===v)continue;
    const x=w.x-v.x,z=w.z-v.z,along=x*ux+z*uz,side=x*uz-z*ux;
    if(along<0||along>=nearest||Math.abs(side)>.42)continue;
    nearest=along;
    turn=(side>.025?-1:1)*Math.min(1.25,(.43-Math.abs(side))*4);
   }
  }else{
   ensureSpatialBuckets();
   const vgx=Math.floor(v.x+HALF_W)+1,vgz=Math.floor(v.z+HALF_H)+1;
   for(let bz=-1;bz<=1;bz++)for(let bx=-1;bx<=1;bx++){
    const bucket=_spatialBucketArray[(vgx+bx)+(vgz+bz)*_spatialBucketStride];
    if(!bucket)continue;
    for(const w of bucket){
     if(w===v)continue;
     const x=w.x-v.x,z=w.z-v.z,along=x*ux+z*uz,side=x*uz-z*ux;
     if(along<0||along>=nearest||Math.abs(side)>.42)continue;
     nearest=along;
     turn=(side>.025?-1:1)*Math.min(1.25,(.43-Math.abs(side))*4);
    }
   }
  }
 }
 let mx=ux*step,mz=uz*step;
 if(turn){
  const scale=step/Math.hypot(1,turn);
  const sx=(ux+uz*turn)*scale,sz=(uz-ux*turn)*scale;
  // A sidestep must stay in the same tile as the unmodified step.
  if(Math.floor(v.x+sx)===Math.floor(v.x+mx)&&Math.floor(v.z+sz)===Math.floor(v.z+mz)){
   mx=sx;mz=sz;
  }
 }
 if(v._trafficCell==null){
  const ox=Math.floor(v.x+HALF_W),oz=Math.floor(v.z+HALF_H);
  if(ox>=0&&oz>=0&&ox<GRID_W&&oz<GRID_H)v._trafficCell=oz*GRID_W+ox;
 }
 v.x+=mx;v.z+=mz;updateYieldWalkerBucket(v);noteVillagerMoved(v);
 const nx=Math.floor(v.x+HALF_W),nz=Math.floor(v.z+HALF_H),nk=nz*GRID_W+nx;
 if(nk>=0&&nk<trafficCounts.length){
  if(v._trafficCell!=null&&v._trafficCell!==nk){
   trafficCounts[nk]+=1;
   if(carryingLot(v)||(v.carry&&v.carryAmount>0))trafficLoaded[nk]+=1;
  }
  v._trafficCell=nk;
 }
 return false;
}
// Voluntary interruptions only. Completion and failed routes settle separately.
const helperStates=new Set(['toBuild','building','clearingSite','toRock','workingRock','toSupply','toRoad','workingRoad']);
function canInterrupt(v,reason){
 if(reason==='removed')return true; // releaseVillager refunds construction wood
 if(v.carry||v.state==='return'||v.state==='toSite')return false;
 if(reason==='staff')return onProduction(v);
 if(reason==='harvest')return helperStates.has(v.state);
 return reason==='pause'&&(onProduction(v)||helperStates.has(v.state));
}
// 固定农职秋收召回只决定“是否允许尝试抢收”：场景政策 + 玩家固定农职开关 + 长期农职身份 + 当前任务可安全中断。
// 成熟作物扫描与 assignProduction(...,true) 的中断/释放/重新派工保持原实现；farmPost 与临时 job 不混为一谈。
function harvestRecallAllowed(v){
 return SCENARIO.policies.labor.autoFarmHarvest
  && resources.autoFarm
  && !!v.farmPost
  && canInterrupt(v,'harvest');
}
// A station shift is part of the same production cycle.
function investedWork(v){
 return v.state==='working'?v.wait:v.state==='toWork'?(v.path?.at(-1)?.resumeWork??0):0;
}
function retainWorker(a,b){
 const rank=v=>investedWork(v)+(v.state==='working'||investedWork(v)>0?1:0);
 return rank(b)-rank(a);
}
function interruptTask(v,reason){
 if(!canInterrupt(v,reason))return false;
 v.lastInterrupt={reason,time:gameTime,state:v.state,x:v.job?.x,z:v.job?.z,work:investedWork(v)};
 releaseVillager(v);
 return true;
}
function trimProduction(crew,limit){
 // Keep higher priority jobs, then invested work. Never rank walking by idle wait.
 const staff=crew.filter(v=>canInterrupt(v,'staff'));
 if(staff.length<=limit)return;
 staff.sort((a,b)=>jobPriority(b.job)-jobPriority(a.job)||retainWorker(a,b));
 for(const v of staff.slice(limit))interruptTask(v,'staff');
}
function leaveStation(v){
 v.treeId=v.bed=null;
 if(v.job?.workers)v.job.workers=v.job.workers.filter(w=>w!==v);
}
function releaseVillager(v,retryDelay=0){resetWorkStationIndex('releaseVillager');markDispatchDirty('releaseVillager');invalidateDispatchRoleCounts();delete v.workCycleBasis;delete v.farmAction;delete v.cropBatchId;if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);woodPolicy.cancelDelivery(v);delete v.woodSourceStore;if(v.forage)v.forage=null;leaveLot(v);leaveStation(v);if(v.job&&v.job.deliveryWorkers)v.job.deliveryWorkers=v.job.deliveryWorkers.filter(w=>w!==v);if(v.job&&v.job.worker===v)v.job.worker=null;v.job=null;v.state='idle';invalidateDispatchRoleCounts();v.path=[];v.wait=0;if(retryDelay)v.retryAt=gameTime+retryDelay}

function roadJobApproach(job,v){
 const t=job?.t||(job?grid[job.z*GRID_W+job.x]:null);if(!t)return null;
 const spots=workSpots(v),cands=[];
 const tryCell=(x,z)=>{
  if(x<0||z<0||x>=GRID_W||z>=GRID_H)return;
  const c=grid[z*GRID_W+x];if(!c||c.build)return;
  if(c.type==='water'&&!c.road)return;
  if(!walkable(x,z)||!freeStation(spots,c.wx,c.wz))return;
  cands.push({x:c.wx,z:c.wz});
 };
 for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]])tryCell(t.x+dx,t.z+dz);
 if(!cands.length&&walkable(t.x,t.z)&&freeStation(spots,t.wx,t.wz))cands.push({x:t.wx,z:t.wz});
 return reachableApproach(v,cands);
}
function offerRoadJob(v){
 if(!roadJobs.length)return false;
 const open=roadJobs.filter(j=>!j.worker&&(j.upgrade||(!j.t.clearing&&j.t.type!=='rock'))).sort((a,b)=>Math.hypot(a.x+.5-HALF_W-v.x,a.z+.5-HALF_H-v.z)-Math.hypot(b.x+.5-HALF_W-v.x,b.z+.5-HALF_H-v.z));
 for(const job of open){
  const ap=roadJobApproach(job,v);
  if(ap&&sendVillager(v,ap.x,ap.z,'toRoad',job,ap.path)){job.worker=v;return true}
 }
 return false;
}
function rockApproach(q,v){if(q.trees)return reachableApproach(v,[{x:q.t.wx,z:q.t.wz}],q.t.build);const gx=Math.floor(q.t.wx+HALF_W),gz=Math.floor(q.t.wz+HALF_H),cands=[],spots=workSpots(v);for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){const x=gx+dx,z=gz+dz;if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;const t=grid[z*GRID_W+x];if(t&&freeStation(spots,t.wx,t.wz))cands.push({x:t.wx,z:t.wz})}return reachableApproach(v,cands,q.t.build)}
function assignProduction(v,region=null,recall=false,tried=null){
 beginWorkStationBatch();
 try{
 const jobs=productionQueue(v,tried,region);
 const pruneEnabled=!(p2.jobPrune?.isDisabled?.()||p2.reachability?.isDisabled?.());
 let startInfo=null;
 for(const {job,bed} of jobs){
  tried?.add(job);
  let ap;
  if(job.type==='lumber'){
   ap=lumberApproach(job,v);
  }else if(pruneEnabled&&buildingAccessHasDef(job)){
   if(!startInfo)startInfo=workerStartComponent(v);
   ap=buildingWorkerApproachPruned(job,v,startInfo);
  }else{
   jobPruneStats.legacyCalls++;
   ap=buildingApproach(job,v,'worker');
  }
  if(recall&&(!ap?.path?.length||!interruptTask(v,'harvest')))continue;
  if(ap&&sendVillager(v,ap.x,ap.z,'toWork',job,ap.path)){
   job.workers.push(v);
   if(job.type==='lumber'&&workOptions.posts&&SCENARIO.policies.labor.fixedPosts)v.post=job;
   if(isField(job)){
    v.bed=bed;
    const task=fieldTaskAt(job,bed);
    v.farmAction=task?.action??null;v.cropBatchId=task?.batchId??null;
    if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);
    if(task?.action==='irrigate'&&typeof lockIrrigationTask==='function')lockIrrigationTask(v,job);
    if(v.farmPost)v.farmPost=job;
   }
   return true;
  }
 }
 if(jobs.length&&!recall){v.retryAt=gameTime+2;v.lastBlockReason='岗位周围没有可达的工作位置'}
 return false;
 }finally{
  endWorkStationBatch();
 }
}
function continueFieldWork(v,b){
 leaveStation(v);
 return assignProduction(v,fieldGroup(b));
}
const WOOD_LOAD=5;
function needsCarrier(site,index){
 if(!getSiteWorkState(site,index).canDeliver)return false;
 const crew=site.deliveryWorkers||[];
 // Loaded trips already count in materialsInTransit. Only reserve pending pickups here.
 return crew.length<2&&woodPolicy.deliverable(site)>WOOD_LOAD*crew.filter(w=>w.state==='toSupply').length;
}
// Index stable targets once per step, including unfinished workplaces that may
// open mid-step. Lots change on every drop and pickup, so keep the live list.
function publishTasks(board){
 const sites=[],production=[],fields=[],grain=[],mills=[],supply=[],heating=[];
 for(const b of buildings){
  if(b.removed)continue;
  if(b.progress<1||b.upgradeProgress!=null)sites.push(b);
  if(p2.isJobType(b.type))production.push(b);
  if(isField(b))fields.push(b);
  if(b.type==='mill'||b.type==='hall')grain.push(b);
  if(b.type==='mill')mills.push(b);
  if(b.type!=='mill'&&buildingHasInputBuffer(b))supply.push(b);
  if(isResidentialHeatBuilding(b)&&b.progress>=1&&b.active!==false&&(b.occupants||0)>0)heating.push(b);
 }
 sites.sort((a,b)=>(b.priority||1)-(a.priority||1));
 Object.assign(board,{sites,production,fields,grain,mills,supply,heating,lots:groundLots});
}
function offerSiteSupply(v,sites,index){
 if(!(industrialStockTotal('wood')>0))return false;
 let site,distance=Infinity;
 for(const b of sites){
  if(site&&(b.priority||1)<(site.priority||1))break;
  if(!needsCarrier(b,index))continue;
  const d=Math.hypot(b.x-v.x,b.z-v.z);
  if(d<distance){distance=d;site=b}
 }
 if(!site)return false;
 const want=Math.min(WOOD_LOAD,remainingWood(site));
 const avail=Math.max(0,industrialStockTotal('wood')-reservedWood(site)-woodPolicy.playerReserve());
 const pick=industrialPickSource(v,site,'wood',want,{maxAmount:avail});
 if(!pick){v.retryAt=gameTime+3;v.lastBlockReason='没有可达的木材来源';return false}
 if(!sendVillager(v,pick.apV.x,pick.apV.z,'toSupply',site,pick.apV.path))return false;
 v.woodSourceStore=pick.store??null;
 (site.deliveryWorkers??=[]).push(v);
 return true;
}
function offerConstruction(v,board){
 for(const q of excavations){if(q.worker||!q.t||(!q.trees&&q.t.type!=='rock'))continue;const ap=rockApproach(q,v);if(!ap)continue;q.worker=v;if(sendVillager(v,ap.x,ap.z,'toRock',q,ap.path))return true;q.worker=null}
 const sites=board.sites,index=board.clearingIndex??=indexSiteClearing();
 for(const site of sites){
  if((site.progress>=1&&site.upgradeProgress==null)||site.removed||site.active===false||site.workers.length)continue;
  const work=getSiteWorkState(site,index);
  if(!work.canClear&&!work.canConstruct)continue;
  const ap=work.canClear?clearingApproach(site,v):siteApproach(site,v);
  // A rectangular field may temporarily enclose its own interior sites.
  if(!ap)continue;
  site.workers.push(v);
  if(sendVillager(v,ap.x,ap.z,'toBuild',site,ap.path))return true;
  site.workers=site.workers.filter(w=>w!==v);
 }
 return offerSiteSupply(v,sites,index);
}
// One attempt per target per worker, even when multiple priorities overlap.
// Failed routes never suppress a different worker's claim.
const taskOffers={
 food:(v,b,t)=>offerPickup(v,b.lots,t,false,true),
 mill:(v,b)=>offerMillSupply(v,b.mills),
 refill:(v,b,t)=>offerBuildingInputSupply(v,b.supply,t,true),
 supply:(v,b,t)=>offerBuildingInputSupply(v,b.supply,t,false),
 grain:(v,b,t)=>assignProduction(v,b.grain,false,t),
 field:(v,b,t)=>assignProduction(v,fieldGroup(v.farmPost),false,t),
 urgent:(v,b,t)=>offerPickup(v,b.lots,t,true),
 haul:(v,b,t)=>offerPickup(v,b.lots,t,false),
 construction:offerConstruction,
 heating:(v,b,t)=>offerResidentialFuelSupply(v,b.heating,t),
 production:(v,b,t)=>assignProduction(v,b.production,false,t),
 road:(v)=>offerRoadJob(v)
};
const reliefTasks=['food','mill','grain'];
const workerTasks=['construction','mill','refill','urgent','production','supply','haul','road','heating'];
const farmerTasks=['field','mill','refill','urgent','grain','supply','haul','construction','production','road','heating'];
function idleProductionRegionEmpty(region){
 // productionCandidates 是与居民无关的公共岗位板；空板时 assignProduction 不会
 // add tried、写 retryAt/lastBlockReason，也不会进入工位/寻路批次。
 if(!Array.isArray(region))return false;
 return productionCandidates(region).length===0;
}
function constructionPublicEmpty(board){
 // 可开挖/可建造入口或可承运工地存在时，路径失败仍可能写 v.retryAt，不能按公共空跳过。
 // 只有这些全局候选都不存在、且木材为 0 或没有承运需求时，原函数才会无状态返回。
 if(excavations.some(q=>!q.worker&&q.t&&(q.trees||q.t.type==='rock')))return false;
 const index=board.clearingIndex??=indexSiteClearing();
 let hasWorkable=false,hasCarrier=false;
 for(const site of board.sites){
  // 主施工循环会跳过已有工人/暂停/完工站点；但随后的 offerSiteSupply 仍会
  // 为已有施工人员的工地承接运输，因此承运判断不能复用主循环的 continue。
  if(!(site.progress>=1&&site.upgradeProgress==null)&&!site.removed
    &&site.active!==false&&!site.workers.length){
   const work=getSiteWorkState(site,index);
   if(work.canClear||work.canConstruct)hasWorkable=true;
  }
  // 不能用 resources.wood 提前判定：仓库实验补丁会把仓库木材纳入 woodPolicy/
  // offerSiteSupply；needsCarrier 是生产源码与实验补丁共同的可承运判定。
  if(needsCarrier(site,index))hasCarrier=true;
 }
 return !hasWorkable&&!hasCarrier;
}
function idleTaskPublicEmpty(key,v,board){
 switch(key){
  case 'construction': return constructionPublicEmpty(board);
  case 'production': return idleProductionRegionEmpty(board.production);
  case 'grain': return idleProductionRegionEmpty(board.grain);
  case 'field': return idleProductionRegionEmpty(fieldGroup(v.farmPost));
  case 'refill': return buildingInputSupplyCandidates(board.supply,true).length===0;
  case 'supply': return buildingInputSupplyCandidates(board.supply,false).length===0;
  case 'mill': return !millSupplyGlobalReady()||workingMills(board.mills).length===0;
  case 'heating': return residentialFuelCandidates(board.heating).length===0;
  case 'road': return !roadJobs.length;
  case 'food':
    // foodOnly 不写 pickupRetry；无仓容/已认领/延迟批次也不会产生路由或预留。
    return gameTime < (v.pickupRetry || 0)
      || pickupEligibleLots(board.lots, false, true).length === 0;
  case 'urgent':
    // urgent 同样不写 pickupRetry；延迟批次在共享板构建时已排除。
    return gameTime < (v.pickupRetry || 0)
      || pickupEligibleLots(board.lots, true, false).length === 0;
  case 'haul':
    // 普通 haul 即使没有可路由批次，也必须保留原末尾 pickupRetry 写入；
    // 只有入口早退的 pickupRetry 冷却期可以安全短路。
    return !board.lots.length || gameTime < (v.pickupRetry || 0);
  default: return false;
 }
}
function chooseIdleTask(v,board){
 if(!board.sites)publishTasks(board);
 const tried=new Set();
 const factsEnabled=!(p2.idleTaskFacts?.isDisabled?.());
 recruit(v,board);
 if(v.post&&(!factsEnabled||!idleProductionRegionEmpty([v.post]))&&assignProduction(v,[v.post],false,tried))return 'production';
 // At an idle handoff, start one seasonal field job before repeatable public work can starve
 // every plot. This is not a reserved post: caps, fallow, paths, and bed claims still apply.
 // Keep the existing broader autumn recall ahead of an active building queue.
 const seasonalFieldWork=seasonIndex===0||seasonIndex===2
  ||(seasonIndex===1&&board.fields.some(b=>b.active!==false&&(b.type==='plot'?[0]:[0,1]).some(bed=>fieldAction(b,bed)==='irrigate')));
 if(!v.post&&!resources.autoFarm&&board.fields.length&&seasonalFieldWork
    &&(roleCaps.farm??Infinity)>0
    &&(!factsEnabled||!idleProductionRegionEmpty(board.fields))
    &&((seasonIndex===2&&board.sites.length)||!productionRoleCounts().roles.get('farm'))
    &&assignProduction(v,board.fields,false,tried))return 'field';
 const queue=resources.autoFarm&&v.farmPost?farmerTasks:workerTasks;
 for(const key of queue){
  if(v.post&&key==='production')continue;
  if(factsEnabled){
   idleTaskFactStats.checks++;
   if(idleTaskPublicEmpty(key,v,board)){noteIdleTaskSkip(key);continue;}
  }else{
   idleTaskFactStats.legacyCalls++;
  }
  if(taskOffers[key](v,board,tried))return key;
 }
 return '';
}
function assignIdle(v,board={}){
 if(v.state!=='idle'||!readyWorker(v))return false;
 const task=chooseIdleTask(v,board);
 if(task){
  v.lastClaim=task;
  v.retryAt=0;v.lastBlockReason='';
  return true;
 }
 if(!(v.retryAt>gameTime)&&(excavations.length||board.sites.some(b=>b.progress<1)))v.retryAt=gameTime+.5;
 return false;
}
// Work timer is equivalent seconds at its recorded threshold. The ratio is completed work.
// When speed changes, translate previously invested work once; never recompute its history.
// Keeping the original addition/comparison when the threshold is unchanged preserves tick rounding.
function advanceProductionClock(v,interval,increment){
 const basis=v.workCycleBasis;
 if(Number.isFinite(basis)&&basis>0&&basis!==interval)v.wait=v.wait/basis*interval;
 v.workCycleBasis=interval;
 v.wait+=increment;
}
function captureProductionCycle(v){
 if(!v.job||!Number.isFinite(v.job.id))return null;
 const resume=v.state==='toWork'?v.path?.at(-1):null;
 const wait=v.state==='working'?v.wait:resume?.resumeWork;
 const basis=v.state==='working'?v.workCycleBasis:resume?.resumeBasis;
 if(!Number.isFinite(wait)||!Number.isFinite(basis)||basis<=0)return null;
 const field=isField(v.job);
 const farmTask=field?fieldTaskAt(v.job,v.bed):null;
 // Saving between crop replacement/maturity and the next worker tick must not
 // relabel already invested work as a cycle belonging to the new crop/action.
 if(field&&!fieldTaskStillBound(v,farmTask))return null;
 if(field&&farmTask?.action==='irrigate'&&typeof irrigationLockStillValid==='function'&&!irrigationLockStillValid(v,v.job))return null;
 return {jobId:v.job.id,state:v.state,bed:v.bed??null,treeId:Number.isInteger(v.treeId)?v.treeId:-1,planting:!!v.planting,
  cropBatch:farmTask?.batchId??null,farmAction:farmTask?.action??null,wait,basis,
  ...(field&&farmTask?.action==='irrigate'?{irrigationSourceId:v.irrigationSourceId??null,irrigationSourceType:v.irrigationSourceType??null,irrigationBaseSeconds:v.irrigationBaseSeconds??null,irrigationEffectiveSeconds:v.irrigationEffectiveSeconds??null}:{})};
}
// Native files have never stored actor paths. Restore only a still-bound matching live task;
// on a cold reopen, normal redispatch remains unchanged. Never inherit a newer timer from an old save.
function restoreProductionCycle(v,record){
 const target=v.job;
 const field=!!(target&&isField(target));
 const farmTask=field?fieldTaskAt(target,v.bed):null;
 const actionMatch=field
  ?record&&fieldTaskMatches(farmTask,record.farmAction,record.cropBatch)
  :record?.farmAction==null&&record?.cropBatch===null;
 let irrigationMatch=true,irrigationService=null;
 if(field&&farmTask?.action==='irrigate'){
  // A stored cycle belongs to its locked source, not whichever source ranks first now.
  irrigationService=record?.irrigationSourceId!=null
   ?irrigationSourceService(irrigationSourceById(record.irrigationSourceId),target,{v})
   :irrigationServiceFor(target,{v});
  if(!irrigationService)irrigationMatch=false;
  else if(record&&record.irrigationSourceId!=null){
   irrigationMatch=record.irrigationSourceId===irrigationService.sourceId
    &&record.irrigationSourceType===irrigationService.sourceType
    &&record.irrigationBaseSeconds===irrigationService.baseWorkSeconds;
  }
 }
 const matching=record&&target&&record.jobId===target.id&&record.state===v.state
  &&record.bed===(v.bed??null)&&record.treeId===(Number.isInteger(v.treeId)?v.treeId:-1)&&record.planting===!!v.planting
  &&actionMatch&&irrigationMatch
  &&Number.isFinite(record.wait)&&Number.isFinite(record.basis)&&record.basis>0;
 delete v.workCycleBasis;
 if(matching&&field){
  v.farmAction=farmTask.action;v.cropBatchId=farmTask.batchId;
  if(farmTask.action==='irrigate'&&typeof lockIrrigationTask==='function'){
   if(record.irrigationSourceId!=null&&Number.isFinite(record.irrigationBaseSeconds)){
    v.irrigationSourceId=record.irrigationSourceId;v.irrigationSourceType=record.irrigationSourceType;
    v.irrigationBaseSeconds=record.irrigationBaseSeconds;
    const recordedEffective=Number(record.irrigationEffectiveSeconds);
    v.irrigationEffectiveSeconds=Number.isFinite(recordedEffective)&&recordedEffective>0
     ?+recordedEffective.toFixed(4)
     :+irrigationService.effectiveWorkSeconds.toFixed(4);
   }else lockIrrigationTask(v,target);
  }
 }else if(!matching){
  delete v.farmAction;delete v.cropBatchId;
  if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);
 }
 if(v.state==='working'){
  v.wait=matching?record.wait:0;
  if(matching)v.workCycleBasis=record.basis;
 }
 if(v.state==='toWork'&&v.path?.length){
  const tail=v.path.at(-1);delete tail.resumeWork;delete tail.resumeBasis;
  if(matching){tail.resumeWork=record.wait;tail.resumeBasis=record.basis;}
 }
}
// A rock source is the actual grid cell; an old object with matching coordinates is not
// a second resource. Both site and independent quarry completion share this success gate.
function liveSurfaceRock(t){return !!t&&grid[t.z*GRID_W+t.x]===t&&t.type==='rock';}
function completeSurfaceRock(v,b,t,expectedRemaining=surfaceRockRemaining(t)){
 if(!liveSurfaceRock(t)||surfaceRockRemaining(t)!==expectedRemaining||!expectedRemaining)return 0;
 if(expectedRemaining>1){
  t.rockRemaining--;setBoulderProgress(t,0);shadowDirty=true;
 }else if(!removeBoulder(t))return 0;
 completeToolAction(v,b,'surfaceRock');
 return 1;
}
function stepVillagers(dt){
 if(_dispatchCacheDisabled)return stepVillagersImpl(dt);
 return withTickDispatchCache(()=>{resetYieldWalkerBuckets();resetSpatialBuckets();try{return stepVillagersImpl(dt);}finally{resetYieldWalkerBuckets();resetSpatialBuckets();}});
}
function stepVillagersImpl(dt){
 const board={};
 // Give staffed carts first claim before general labor picks up the same lots.
 if(workOptions.haul&&groundLots.length){
  const tried=new Set();
  for(const v of villagers){
   const market=v.job;
   if(v.state!=='working'||market?.type!=='market'||market.active===false||market.removed)continue;
   if(offerPickup(v,groundLots,tried,false)){
    v.job=market;
    invalidateDispatchRoleCounts();
   }
  }
 }
 for(const v of villagers){
  const oldX=v.x,oldZ=v.z;
  v.phase+=dt*6;
  // Return from interruptible work only after finding a reachable ripe bed.
  if(harvestRecallAllowed(v)&&gameTime>=(v.checkHarvestAt||0)){
   v.checkHarvestAt=gameTime+1;
   const ripe=fieldGroup(v.farmPost).filter(b=>{
   if(b.active===false)return false;
   const bed=availableFieldBed(b,v);
   return bed!=null&&fieldAction(b,bed)==='harvest';
  });
   if(ripe.length)assignProduction(v,ripe,true);
  }
  if(v.job?.removed&&villagerUsesCart(v)){leaveStation(v);v.job=null;invalidateDispatchRoleCounts();}
  if(v.job?.removed)interruptTask(v,'removed');
  else if(v.job?.active===false)interruptTask(v,'pause');
  if(v.state==='idle'){
   if(gameTime>=(v.retryAt||0))assignIdle(v,board);
   if(v.state==='idle'){
    // Keep idle trips interruptible so a new job can take priority every tick.
    v.wait=(v.wait||0)-dt;
    if(v.wandering&&!walkable(Math.floor(v.tx+HALF_W),Math.floor(v.tz+HALF_H))){
     v.wandering=false;v.wait=0;
    }
    if(!v.wandering&&v.wait<=0){
     const spots=getFreeHomeSpots(),s=spots[Math.floor(rnd()*spots.length)];
     v.path=s?walkingLane(findPath(v.x,v.z,s.x,s.z)):[];
     v.wait=1+rnd()*2;
     if(v.path.length){
      v.pathIndex=0;v.tx=v.path[0].x;v.tz=v.path[0].z;v.wandering=true;
     }
    }
    if(!yieldToTraffic(v,dt)&&v.wandering&&moveAlongPath(v,dt,.45))v.wandering=false;
   }
  }
  if(v.state==='toPickup'||v.state==='toSupply'||v.state==='toSite'||v.state==='toBuild'||v.state==='toWork'||v.state==='toRock'||v.state==='toRoad'||v.state==='return'){
   if(!routeOpen(v))rerouteTrip(v);
   else if(moveAlongPath(v,dt,(v.state==='return'||v.state==='toSite'?WALK_SPEED_LOADED:WALK_SPEED_EMPTY)*(villagerUsesCart(v)?MARKET_CART_SPEED_MULT:1))){
    if(v.state==='toPickup')collectLot(v);
    else if(v.state==='toSupply'){
     const job=v.job;if(!job||job.removed){v.job=null;v.state='idle';invalidateDispatchRoleCounts();bumpWorkStationStateEpoch();continue}
     if(!getSiteWorkState(job).canDeliver){releaseVillager(v);continue}
      v.carry='wood';v.carryAmount=woodPolicy.withdrawForBuilding(job,WOOD_LOAD,v.woodSourceStore);
     if(v.carryAmount<=0){job.deliveryWorkers=(job.deliveryWorkers||[]).filter(w=>w!==v);v.carry=null;v.carryAmount=0;v.job=null;v.state='idle';delete v.woodSourceStore;invalidateDispatchRoleCounts();bumpWorkStationStateEpoch();v.retryAt=gameTime+1;continue}
     v.cargo.visible=true;v.cargo.children[0].visible=true;v.cargo.children[1].visible=false;v.cargo.children[2].visible=false;
     const ap=siteApproach(job,v);
     if(!ap||!sendVillager(v,ap.x,ap.z,'toSite',job,ap.path)){
      // A failed send clears job and state. Keep the original site for the refund.
      woodPolicy.cancelDelivery(v,job);releaseVillager(v,3);message('工地周围没有可到达的卸料位置，材料已退回库存。')}

    }
    else if(v.state==='toSite'){
     if(v.job&&!v.job.removed){v.job.materialsInTransit=Math.max(0,(v.job.materialsInTransit||0)-(v.carryAmount||0));v.job.materialsDelivered=Math.min(v.job.materialsRequired,(v.job.materialsDelivered||0)+(v.carryAmount||0));v.job.deliveryWorkers=(v.job.deliveryWorkers||[]).filter(w=>w!==v);syncSiteStage(v.job)}
     v.carry=null;v.carryAmount=0;v.cargo.visible=false;v.job=null;delete v.woodSourceStore;v.state='idle';invalidateDispatchRoleCounts();
    }
    else if(v.state==='toRock'){
     if(v.job?.trees||v.job?.t?.type==='rock'){v.state='workingRock';v.job.worker=v;v.wait=0;message(v.job.trees?'居民开始伐木。':'居民抵达岩石，开始开凿。')}
     else releaseVillager(v,1);
    }
    else if(v.state==='toRoad'){
     if(v.job&&roadJobs.includes(v.job)&&v.job.t&&(!v.job.t.road||v.job.upgrade)){v.state='workingRoad';v.job.worker=v;v.wait=0}
     else releaseVillager(v,1);
    }
    else if(v.state==='toBuild'){
     const work=v.job&&getSiteWorkState(v.job);
     if(work?.canClear){v.state='clearingSite';v.wait=0;if(!v.job.obstacleIndex)message('施工队抵达工地，开始清理占地障碍。')}
     else if(work?.canConstruct){v.state='building';v.wait=0;v.job.stage='building'}
     else releaseVillager(v,.5);
    }
    else if(v.state==='toWork'){
     if(v.job?.type==='lumber'&&!validTree(v)){releaseVillager(v);continue}
     if(!v.job){v.state='idle';continue}
     v.state='working';
     const resume=v.path.at(-1);
     v.wait=resume?.resumeWork??0;
     if(Number.isFinite(resume?.resumeBasis)&&resume.resumeBasis>0)v.workCycleBasis=resume.resumeBasis;
     else delete v.workCycleBasis;
     if(isField(v.job)){
      v.hoePose=fieldPose(v);
      v.bed??=availableFieldBed(v.job,v);
      if(!matchOrBindFieldTask(v)){releaseVillager(v);continue}
     }
    }
    else if(v.state==='return'){
     if(v.lot?.mill&&(v.lot.mill.removed||v.lot.mill.active===false)){
      rerouteTrip(v);continue;
     }
     const market=villagerUsesCart(v)?v.job:null;
     finishLot(v);
     p2.finishReturn(v);
     if(market&&!market.removed&&market.active!==false&&market.workers.length<jobLimit(market)
        &&roleWorkers('market').length<(roleCaps.market??Infinity)){
      market.workers.push(v);v.job=market;v.state='working';v.wait=0;
      invalidateDispatchRoleCounts();
     }
    }
   }
  }
  else if(v.state==='clearingSite'&&v.job){
   const b=v.job,o=b.obstacles[b.obstacleIndex];
   const target=o&&clearingTarget(o);
   if(!o||Math.hypot(target.x-v.x,target.z-v.z)>(o.kind==='tree'?.54:1.01))nextSiteTrip(v,b);
   else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?surfaceRockWorkSeconds(v):toolSpeedWorkInterval(v)));p2.toolWearTick?.(v,dt);b.clearProgress=o.progress;
    if(o.kind==='rock'){const t=o.t;if(liveSurfaceRock(t))setBoulderProgress(t,o.progress)}else setTreeClearProgress(o.id,o.progress);
    if(o.progress>=1){let gain='';
     if(o.kind==='tree'){
      const wood=clearingTreeWood(o.id);
      if(removeTreeInstance(o.id)&&wood){completeToolAction(v,b,'clearTree');b.clearedWood=(b.clearedWood||0)+wood;dropGoods(v,b,'wood',wood,0,true);gain='木材 ×'+wood}
     }else if(o.kind==='rock'){
      const amount=completeSurfaceRock(v,b,o.t,o.expectedRemaining??surfaceRockRemaining(o.t));
      if(amount){b.clearedStone=(b.clearedStone||0)+amount;dropGoods(v,b,'stone',amount,0,true);gain='石料 ×'+amount}
      if(liveSurfaceRock(o.t)){o.progress=0;o.expectedRemaining=surfaceRockRemaining(o.t);b.clearProgress=0;continue}
     }
     b.obstacleIndex++;b.clearProgress=0;message(`工地清障 ${b.obstacleIndex}/${b.obstacles.length} 完成（${gain}待运）`);syncSiteStage(b);if(b.stage!=='clearing')message('工地障碍已清理。')
     nextSiteTrip(v,b);
    }
   }
  }
  else if(v.state==='building'&&v.job){
   const b=v.job;
   const work=getSiteWorkState(b,board.clearingIndex);
   if(work.canClear){nextSiteTrip(v,b)}
   else if(work.canConstruct&&b.upgradeProgress!=null){
    b.upgradeProgress+=dt*.035;
    if(b.upgradeProgress>=1){
     finishBuildingUpgrade(b);
     releaseVillager(v);refreshHUD();
    }
   }
   else if(work.canConstruct){
    const phase=Math.floor(b.progress*3);
    b.stage='building';b.progress=Math.min(1,b.progress+dt*(b.type==='plot' ? PLOT_CONSTRUCTION_RATE : b.frontierCamp ? .3 : BUILDING_CONSTRUCTION_RATE));updateBuildingConstructionVisual(b);
    if(workOptions.move&&b.progress<1&&Math.floor(b.progress*3)>phase)shiftStation(v);
    if(b.progress>=1){invalidateWalkConnectivity('buildingComplete');if(typeof markChannelNetworkDirty==='function'&&(b.type==='channel'||b.type==='well'||b.type==='waterwheel'))markChannelNetworkDirty('buildingComplete:'+b.type);if(b.type==='plot')rebuildPlots();if(b.type==='hall')reassignDisplacedHomes(villagers.filter(v=>!v.homeHouseKey));b.stage='complete';b.mesh.scale.y=1;if(b.site){world.remove(b.site);b.site=null}b.workers=b.workers.filter(w=>w!==v);v.job=null;v.state='idle';invalidateDispatchRoleCounts();markDispatchDirty('buildingComplete');message(isField(b)?'农田建造完成，可在春季播种。':b.type==='house'?(lesson?'民居已完工，夏末可接纳居民。':'民居建造完成，新居民即将入住！'):'建筑施工完成！');refreshHUD()}
   }
   else{b.stage=work.phase;releaseVillager(v,.5)}
  }
  else if(v.state==='workingRoad'&&v.job){
   const q=v.job;
   if(!roadJobs.includes(q)){releaseVillager(v);continue}
   q.progress=Math.min(1,(q.progress||0)+dt/(q.workTime||(q.bridge?3:1.5)));
   if(q.progress>=1){
    const t=q.t||grid[q.z*GRID_W+q.x],wasUpgrade=!!q.upgrade;
    q.worker=null;finishRoadTile(t);
    v.job=null;v.state='idle';invalidateDispatchRoleCounts();bumpWorkStationStateEpoch();v.wait=0;v.path=[];
    message(wasUpgrade?'石路升级完成！':t&&t.bridge?'桥梁施工完成！':'道路施工完成！');refreshHUD();
   }
  }
  else if(v.state==='workingRock'&&v.job){
   const q=v.job;
   if(q.trees){
    const id=q.trees[0];
    q.workTime+=dt;
    q.progress=Math.min(1,q.progress+dt/toolSpeedWorkInterval(v));p2.toolWearTick?.(v,dt);
    setTreeClearProgress(id,q.progress);
    if(q.progress>=1){
     const wood=clearingTreeWood(id);
     if(saplings.delete(id))removedForest.delete(id);
     const felled=removeTreeInstance(id);
     q.trees.shift();q.progress=0;
     if(!q.trees.length){
      clearRegrowth(new Set([q.key]));
      excavations.splice(excavations.indexOf(q),1);
      delete q.t.clearing;
      board.clearingIndex=null;syncSiteStage(q.t.build);
     }
     if(wood&&felled){completeToolAction(v,null,'clearTree');dropGoods(v,null,'wood',wood,0,true);}
     if(!q.trees.length){releaseVillager(v);refreshHUD()}
    }
   }
   else if(!excavations.includes(q)||!liveSurfaceRock(q.t)){
    const i=excavations.indexOf(q);if(i>=0)excavations.splice(i,1);
    releaseVillager(v);board.clearingIndex=null;
   }
   else{q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,(q.progress||0)+dt/surfaceRockWorkSeconds(v));p2.toolWearTick?.(v,dt);setBoulderProgress(q.t,q.progress);
    if(q.progress>=1){
     const expected=q.expectedRemaining??q.stone??surfaceRockRemaining(q.t);
     // The last unit removes the job; detach before completion to avoid
     // releasing the producer before the real lot is created.
     if(expected===surfaceRockRemaining(q.t)&&expected===1)q.worker=null;
     const amount=completeSurfaceRock(v,null,q.t,expected);
     if(liveSurfaceRock(q.t)){
      q.progress=0;q.stone=q.expectedRemaining=surfaceRockRemaining(q.t);
      if(amount)dropGoods(v,null,'stone',amount,0,false,true);
     }else if(amount){board.clearingIndex=null;syncSiteStage(q.t.build);dropGoods(v,null,'stone',amount);message('岩石已凿开，石料待运。');refreshHUD()}
     else releaseVillager(v);
    }}
  }
  else if(v.state==='working'&&v.job){
    if(productionStockStopped(v.job)||((v.job.type==='mill'||v.job.type==='hall')&&!jobLimit(v.job))){releaseVillager(v);continue}
   const increment=v.job.type==='stonePit'?dt*6/stoneSeconds():dt;
   // R10-B：农田周期与 16-fields.js 的岗位估算共用 farmActionDuration(v)：
   // p2.workInterval(v)（幸福/宿舍等个人修正）/工具速度 η。
   // 农田、狩猎、劈柴、采矿、采伐、采集、铁匠、水磨/手磨、裁缝、面包房的基础节拍均按工具 η 缩短；
   // 登记动态cycle的工种自行决定基础秒数（水磨/手磨保留5/12s），零工具仍可生产。
   // 纯服务岗位（学校/市集/贸易站）仍用 p2.workInterval 或固定值守，不占工具覆盖。
   let interval;
   // 水磨/议事厅手磨周期登记在 p2.jobs.mill/hall.cycle（49-economy.js）；
   // 农田周期与 16-fields.js 岗位估算共用 farmActionDuration(v)。
   const processingRule=p2.jobs[v.job.type];
   if(typeof processingRule?.cycle==='function')interval=processingRule.cycle(v);
   else if(processingRule?.cycle)interval=processingRule.cycle;
   else if(typeof isField==='function'&&isField(v.job)&&typeof farmActionDuration==='function')interval=farmActionDuration(v);
   else interval=p2.workInterval(v);
   // Reject a changed action or crop before it can accrue work time or wear.
   // Legacy unbound workers may bind once to the current task.
   const field=isField(v.job);
   const farmTask=field?matchOrBindFieldTask(v):null;
   if(field&&!farmTask){releaseVillager(v);continue}
   // 灌溉执行只消费任务开始时锁定的 effectiveWorkSeconds 契约；工具覆盖率/个人节拍变化不改变已开始的任务。
   let irrigationContract=false;
   if(field&&farmTask.action==='irrigate'&&typeof irrigationLockedInterval==='function'){
    const locked=irrigationLockedInterval(v);
    if(Number.isFinite(locked)&&locked>0){interval=locked;irrigationContract=true;}
   }
   // No productive time (or tool wear) can accrue while inputs, shared quota,
   // or output space are unavailable. Keep already paid partial work, but
   // do not reserve an actor that has not started a real cycle.
   const toolReady=toolWorkReady(v,v.job);
   if(!toolReady){if(!(v.wait>0)||(v.job.type==='gather'&&!gatherForestOk(v.job)))releaseVillager(v);continue}
   if(!irrigationContract)interval*=buildingCycleMultiplier(v.job);
   advanceProductionClock(v,interval,increment);
   p2.toolWearTick?.(v,dt);
   if(farmTask){
    const action=farmTask.action;
    if(action==='sow'){
     if(v.wait>=interval){
      delete v.workCycleBasis;delete v.farmAction;delete v.cropBatchId;if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);
      sowBed(v.job,v.bed);
      if(!continueFieldWork(v,v.job))releaseVillager(v);
      continue;
     }
    }else if(action==='irrigate'){
     if(v.wait>=interval){
      const crop=v.job.sown?.[v.bed];
      if(!crop||crop.irrigated){releaseVillager(v);continue}
      crop.irrigated=true;
      delete v.workCycleBasis;delete v.farmAction;delete v.cropBatchId;if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);
      if(!continueFieldWork(v,v.job))releaseVillager(v);
     }
     continue;
    }
   }
   if(workOptions.move&&v.job.type==='farm'&&v.wait-dt<interval/2&&v.wait>=interval/2)shiftStation(v);
   const ripe=!field||farmTask.action==='harvest';
   if(v.state==='working'&&v.wait>=interval&&ripe){
    const fieldCrop=field?cropDefinition(v.job.sown[v.bed]):null;
    if(fieldCrop){
     const b=v.job;
     const crop=b.sown[v.bed];
     const amount=fieldHarvestAmount(b,v.bed,v);
     consumeFieldFrostLoss(b,v.bed);
     b.sown[v.bed]=null;
     b.sownYears??=[];
     b.sownYears[v.bed]=year;
     if(typeof recordFieldHarvest==='function')recordFieldHarvest(b,crop);
      delete v.workCycleBasis;delete v.farmAction;delete v.cropBatchId;if(typeof clearIrrigationLock==='function')clearIrrigationLock(v);
     completeToolAction(v,b,'harvest');
     const continuing=continueFieldWork(v,b);
     dropGoods(v,b,fieldCrop.goods,amount,0,false,continuing,fieldCrop.foodKind??null);
     continue;
    }
    const b=v.job,rule=p2.jobs[b.type];
    // 采集/狩猎与其它岗位一样走 p2.jobs[*].work，各自读取实际资源账本。
    if(productionJobStopped(b))releaseVillager(v);
    // 连续磨损已在工作 tick 按 c/9 积分；这里只做动作完成时的身份校验与交付，不再按批补扣离散磨损。
    else if(rule){if(buildingOutputFull(b))releaseVillager(v);else if(rule.work(v,b)){delete v.workCycleBasis;completeToolAction(v,b,productionToolAction(b))}}
   }
  }
  const tile=grid[Math.floor(v.z+HALF_H)*GRID_W+Math.floor(v.x+HALF_W)];
  const field=tile?.build;
  const floorY=isField(field)&&buildingLane(tile)?heightAt(field.x-.5,field.z-.5)+fieldSurface.top:heightAt(v.x,v.z);
  v.mesh.position.set(v.x,floorY,v.z);
  const moving=v.x!==oldX||v.z!==oldZ;
  if(moving){
   const delta=Math.atan2(v.x-oldX,v.z-oldZ)-v.mesh.rotation.y;
   v.mesh.rotation.y+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-dt*12,dt*12);
  }
  const working=v.state==='working'||v.state==='building'||v.state==='workingRock'||v.state==='clearingSite'||v.state==='workingRoad';
  // One full left-right cycle per tile, including road bonuses and sidesteps.
  if(moving)v.stride=(v.stride+Math.hypot(v.x-oldX,v.z-oldZ)*2*Math.PI)%(2*Math.PI);
  else if(working||(!v.wandering&&v.state==='idle'))v.stride=0;
  // The outfit is parented to the head: its local offset stays fixed.
  // Rise over the supporting foot, settle when the feet are spread.
  const loaded=v.cargo.visible&&!working;
  const pushing=!!v.cart&&villagerUsesCart(v);
  if(v.cart)v.cart.visible=pushing;
  const gait=moving?Math.sin(v.stride):0,pass=moving?Math.cos(v.stride):0;
  const bob=moving?pass*pass*(pushing?.012:loaded?.018:.031):Math.sin(v.phase*.7)*.009;
  v.body.position.y=.62+bob;v.head.position.y=.99+bob;
  const swing=gait*(pushing?.52:loaded?.47:.64);
  v.legL.rotation.x=swing;v.legR.rotation.x=-swing;
  // Project the support boot's sole and toe/heel onto the ground plane.
  const tilt=Math.sin(swing),hip=.004+.366*Math.cos(swing)+.0955*Math.abs(tilt);
  v.legL.position.y=hip+.027*tilt+Math.max(0,-pass)*.052;
  v.legR.position.y=hip-.027*tilt+Math.max(0,pass)*.052;
  v.armL.rotation.x=pushing?-.95:loaded?-1.37:-gait*.48;
  v.armR.rotation.x=pushing?-.95:loaded?-1.37:gait*.48;
  v.armL.rotation.z=pushing?-.05:loaded?.31:0;v.armR.rotation.z=pushing?.05:loaded?-.31:0;
  if(working){
   const target=v.state==='clearingSite'?clearingTarget(v.job.obstacles[v.job.obstacleIndex]):v.job.t||v.job.mesh?.position;
   if(target)v.mesh.rotation.y=Math.atan2((target.wx??target.x)-v.x,(target.wz??target.z)-v.z);
   const chop=Math.max(0,Math.sin(v.phase*2.1));v.armR.rotation.x=-.3-chop*1.35;v.armL.rotation.x=.35+chop*.25;v.tool.rotation.z=-chop*.45;}
  if(workTool(v)==='axe'){
    const p=v.state==='clearingSite'?clearingTarget(v.job.obstacles[v.job.obstacleIndex]):forestTarget(v.treeId);
    if(p){
     const distance=Math.hypot(p.x-v.x,p.z-v.z);
     v.mesh.rotation.y=Math.atan2(p.x-v.x,p.z-v.z)-Math.asin(Math.min(1,.235/distance));
    }
   v.tool.position.set(.12,-.36,.02);
   v.tool.rotation.z=Math.PI;
   v.armR.rotation.x=-1.95+1.15*Math.max(0,Math.sin(v.phase*2.1));
  }else{
   v.tool.position.set(.28,-.2,.02);
   if(!working)v.tool.rotation.z=0;
  }
  if(v.state==='working'&&isField(v.job)){
   // Long, two-handed pulling stroke.
   const pull=(1+Math.sin(v.phase*1.1))*.5;
   const pose=v.hoePose??=fieldPose(v);
   v.mesh.rotation.y=pose.yaw;
   v.armR.rotation.x=pose.pitch-.85*(1-pull);
   v.armL.rotation.x=-1.05+.72*pull;
   v.tool.position.set(.12,-.39,0);v.tool.rotation.z=Math.PI;
  }else if(workTool(v)==='pick'){
   const strike=(1+Math.sin(v.phase*1.55))*.5;
   v.armR.rotation.x=-2.6+2*strike*strike;
   v.armL.rotation.x=-.85+.4*strike;
   v.tool.position.set(.12,-.36,.02);v.tool.rotation.z=Math.PI;
  }else if(workTool(v)==='hammer'){
   v.armL.rotation.x=-1.2;
   let impact=-.85;
   if(v.state==='building'&&v.job.site){
    const center=v.job.site.position;
    const [ox,oz]=meshOffset(v.job.type,v.job.rot);
    const def=buildingDefs[v.job.type];
    const halfWidth=(v.job.rot%2?def.d:def.w)/2;
    const dx=v.x-(v.job.x+ox),dz=v.z-(v.job.z+oz);
    // Strike the adjacent rail straight on, even at a corner station.
    v.mesh.rotation.y=Math.abs(dx)>halfWidth?-Math.sign(dx)*Math.PI/2:dz>0?Math.PI:0;
    const drop=heightAt(v.x,v.z)+.78-(center.y+.43);
    impact=-Math.atan2(.5,drop);
   }
   v.armR.rotation.x=-2+(2+impact)*Math.max(0,Math.sin(v.phase*2.7));
   v.tool.position.set(.12,-.45,.02);v.tool.rotation.z=Math.PI;
  }
  if(v.cargo.visible){
   if(pushing){
    // Cargo rides low inside the barrow tray instead of being held against the face.
    v.cargo.position.set(0,-.455+bob*.4,.56);
    v.cargo.rotation.z=0;
   }else{
    // Hold the load in front of the mittens, not inside the face and collar.
    v.cargo.position.set(0,-.075+bob*.6,v._parts.stoneCargo.visible?.235:.355);
    v.cargo.rotation.z=gait*.035;
   }
  }
  if(pushing){
   v.cart.rotation.x=gait*.012;
   v.cartWheel.rotation.x=-v.stride/.115;
  }
  syncVillagerInstance(v);
 }
 commitVillagerInstances();
}
