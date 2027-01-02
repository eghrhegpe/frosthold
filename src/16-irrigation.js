// 农业集约化实验原型：水井是点状服务设施，不设固定职业、不建水资源库存。
// 每畦每生长周期最多灌溉一次；灌溉动作复用现有农业执行器，灌溉增量由单畦产量规则计入。
// 半径、成本与倍率均为原型参数，待合法存档对照实验后再决定是否进入正式平衡。
const IRRIGATION_RADIUS=3;
const IRRIGATION_STORAGE_RADIUS=5;
const IRRIGATION_YIELD_MULT=1.5;
function irrigationYieldLabel(includeFactor=true){return '基础产量'+(includeFactor?' ×'+IRRIGATION_YIELD_MULT:'')+'，地力另计';}
function irrigationReachLabel(radius){return '直供半径 '+radius+' 格，另含连通水渠';}
const WATERWHEEL_RADIUS=6;
const WATERWHEEL_WORK_SECONDS=8;
const CHANNEL_ACCESS_MANHATTAN=2;
const wellUpgrade={action:'upgradeWell',variant:WELL_CISTERN_VARIANT,label:'蓄水井',stone:4,
 fromRadius:IRRIGATION_RADIUS,radius:IRRIGATION_STORAGE_RADIUS,
 workLabel:'蓄水井改造',duringWork:'施工期间维持原水井半径 3 格的覆盖'};
buildingUpgrades.well=wellUpgrade;
buildingUpgradeActions.push(wellUpgrade.action);
registerBuildingVariant('well',wellUpgrade.variant,{label:wellUpgrade.label,upgradeOnly:true});

Object.assign(buildingDefs,{
 channel:{label:'水渠',cost:{wood:1},w:1,d:1,jobs:0,
  desc:`水渠（1×1，每格 1 木材，施工队完工后成为输水网络节点）。只能建在当前领土内可施工陆地格：不占水域、建筑、道路、树木、岩石或正在清理的树石。四邻相接的已完工水渠组成连通分量；分量只要邻接任一有效水源（水井/蓄水井/河岸水车）就具备供水能力，农田距有效水渠格曼哈顿距离 ≤${CHANNEL_ACCESS_MANHATTAN} 格获得灌溉资格。水渠只改变供水范围，不改变基础工时、工具磨损或产量倍率；停用/拆除水渠或断开其与水源的连接会立即使受影响农田失去资格。`},
 waterwheel:{label:'河岸水车',cost:{wood:5,stone:5},w:1,d:1,jobs:0,
  desc:`河岸水车（1×1，临水建造，无需固定岗位）。只可建在当前领土内、且四邻中有实际水域的陆地上；有效时向半径 ${WATERWHEEL_RADIUS} 格内已完工农田提供灌溉服务，基础工时 ${WATERWHEEL_WORK_SECONDS} 秒（随工具覆盖缩短并计连续磨损），灌溉收益与普通水井相同：${irrigationYieldLabel()}。水车不叠加多水源；停用、拆除或失去临水条件时不提供灌溉资格，不撤销已完成灌溉收益。`},
 well:{label:'水井',cost:{wood:2,stone:4},w:1,d:1,jobs:0,
  desc:`水井实验原型（1×1，无需岗位）。半径 ${IRRIGATION_RADIUS} 格内已完工的耕地/农田，夏季生长期可由现有农民逐畦灌溉一次（标准 ${FARM_ACTION_SEC} 秒，随工具覆盖缩短并计连续磨损）；已灌溉作物收获时${irrigationYieldLabel()}。可用 4 石原地升级为${wellUpgrade.label}：占地仍为 1×1，半径扩大到 ${IRRIGATION_STORAGE_RADIUS} 格，工时、磨损与产量倍率不变；升级施工期间维持半径 ${IRRIGATION_RADIUS} 格，完工后启用新半径。水井停用或拆除不撤销已完成的灌溉收益；不设固定水井工人，不模拟取水运输与水资源库存。`}
});

if(buildingDefs.plot){
 buildingDefs.plot.desc+=` 水井实验原型：水井半径 ${IRRIGATION_RADIUS} 格内的耕地在夏季生长阶段可由农民逐畦灌溉一次，已灌溉作物收获时${irrigationYieldLabel()}（可选增益，不灌溉仍按基础产量成熟）。`;
}
function irrigationWellActive(w){
 return !!(w&&w.type==='well'&&!w.removed&&w.progress>=1&&w.active!==false);
}
function wellCoversField(w,b){
 if(!irrigationWellActive(w)||!b)return false;
 const dx=b.x-w.x,dz=b.z-w.z,radius=irrigationRadiusFor(w);
 return dx*dx+dz*dz<=radius*radius+1e-9;
}
function irrigationRadiusFor(w){
 if(w&&w.type==='waterwheel')return WATERWHEEL_RADIUS;
 return w&&w.type==='well'&&w.variant===wellUpgrade.variant?wellUpgrade.radius:IRRIGATION_RADIUS;
}
function irrigationWaterwheelActive(w){
 return !!(w&&w.type==='waterwheel'&&!w.removed&&w.progress>=1&&w.active!==false);
}
// 临河判定直接读取实际地形格：四邻必须存在 type==='water' 的地块；领土与可建规则由放置入口保证。
function waterwheelRiverAdjacent(w){
 if(!w||typeof grid==='undefined'||!Array.isArray(grid)||typeof footprintCells!=='function')return false;
 let cells;
 try{cells=footprintCells('waterwheel',w.x,w.z,w.rot||0)}catch(e){return false}
 if(!cells.length)return false;
 return cells.some(c=>grid.some(t=>t&&t.type==='water'&&Math.abs(t.x-c.x)+Math.abs(t.z-c.z)===1));
}
function waterwheelCoversField(w,b){
 if(!irrigationWaterwheelActive(w)||!b||!waterwheelRiverAdjacent(w))return false;
 const dx=b.x-w.x,dz=b.z-w.z,radius=WATERWHEEL_RADIUS;
 return dx*dx+dz*dz<=radius*radius+1e-9;
}
function irrigationSourceCoversField(w,b){
 if(!w||!b)return false;
 if(w.type==='well')return wellCoversField(w,b);
 if(w.type==='waterwheel')return waterwheelCoversField(w,b);
 return false;
}
function irrigationSourceServesField(w,b){
 return !!irrigationSourceService(w,b);
}
// 灌溉服务层：水源只提供结构化服务描述（资格、来源、基础工时、有效工时、产量倍率），
// 不直接修改作物产量或执行器。多水源不叠加；同效时按距离、来源 key 稳定选择。
function irrigationSourceKey(w){
 if(!w)return '';
 return Number.isFinite(w.id)?String(w.id):`${w.type}@${w.x},${w.z}`;
}
function irrigationCompareSourceIds(a,b){
 const na=Number(a),nb=Number(b);
 if(Number.isFinite(na)&&Number.isFinite(nb)&&String(na)===String(a)&&String(nb)===String(b))return na-nb;
 return String(a).localeCompare(String(b));
}
function irrigationBaseWorkSecondsFor(w){
 if(w?.type==='well')return FARM_ACTION_SEC;
 if(w?.type==='waterwheel')return WATERWHEEL_WORK_SECONDS;
 return 0;
}
// 保留现有个人工作节拍（幸福/宿舍）与工具速度，只按设施基础秒数缩放。
function irrigationActionDuration(v,baseSec=FARM_ACTION_SEC){
 const base=Number.isFinite(baseSec)&&baseSec>0?baseSec:FARM_ACTION_SEC;
 const normal=typeof farmActionDuration==='function'?farmActionDuration(v):FARM_ACTION_SEC;
 return normal*(base/FARM_ACTION_SEC);
}
let irrigationServiceEvalDepth=0;
function irrigationEffectiveWorkSeconds(baseSec,v=null){
 // 查询工具覆盖率会统计岗位并回问 fieldAction；递归期间只回退基础秒数，
 // 外层查询仍得到完整有效工时，资格判断不受影响。
 if(irrigationServiceEvalDepth>0)return baseSec;
 irrigationServiceEvalDepth++;
 try{return +irrigationActionDuration(v,baseSec).toFixed(4);}finally{irrigationServiceEvalDepth--;}
}
function irrigationSourceService(w,b,{v=null}={}){
 if(!w||!b||w.removed)return null;
 let direct=false;
 if(w.type==='well')direct=wellCoversField(w,b);
 else if(w.type==='waterwheel')direct=waterwheelCoversField(w,b);
 else return null;
 if(direct){
  const baseWorkSeconds=irrigationBaseWorkSecondsFor(w);
  if(!(baseWorkSeconds>0))return null;
  return {
   eligible:true,
   sourceType:w.type,
   sourceId:irrigationSourceKey(w),
   baseWorkSeconds,
   effectiveWorkSeconds:irrigationEffectiveWorkSeconds(baseWorkSeconds,v),
   irrigationMultiplier:IRRIGATION_YIELD_MULT,
  };
 }
 return typeof channelServiceForSource==='function'?channelServiceForSource(w,b,{v}):null;
}
function irrigationServiceFor(b,{v=null}={}){
 if(!b)return null;
 const candidates=[];
 for(const w of buildings){
  const service=irrigationSourceService(w,b,{v});
  if(!service)continue;
  const dx=(Number(b.x)||0)-(Number(w.x)||0),dz=(Number(b.z)||0)-(Number(w.z)||0);
  const routeDist=service.viaChannel?service.channelDistance:Math.hypot(dx,dz);
  candidates.push({service,w,distSq:dx*dx+dz*dz,routeDist});
 }
 if(!candidates.length)return null;
 candidates.sort((a,c)=>a.service.effectiveWorkSeconds-c.service.effectiveWorkSeconds
  ||a.service.baseWorkSeconds-c.service.baseWorkSeconds
  ||Number(!!a.service.viaChannel)-Number(!!c.service.viaChannel)
  ||a.routeDist-c.routeDist
  ||irrigationCompareSourceIds(a.service.sourceId,c.service.sourceId));
 return candidates[0].service;
}
function fieldHasIrrigation(b){
 return !!irrigationServiceFor(b);
}
function irrigationSourceById(id){
 if(id==null)return null;
 return buildings.find(w=>irrigationSourceKey(w)===String(id))||null;
}
function lockIrrigationTask(v,b){
 if(!v)return null;
 const service=irrigationServiceFor(b,{v});
 if(!service)return null;
 v.irrigationSourceId=service.sourceId;
 v.irrigationSourceType=service.sourceType;
 v.irrigationBaseSeconds=service.baseWorkSeconds;
 v.irrigationEffectiveSeconds=service.effectiveWorkSeconds;
 return service;
}
function clearIrrigationLock(v){
 if(!v)return;
 delete v.irrigationSourceId;delete v.irrigationSourceType;delete v.irrigationBaseSeconds;delete v.irrigationEffectiveSeconds;
}
// 锁定来源后，只有“同一来源仍有效并覆盖该田”才继续；换更优来源不中途漂移，原来源失效则取消重来。
// 已锁定的 effectiveWorkSeconds 是不可变任务契约：此后工具覆盖率/个人节拍变化不重算本次工时。
function irrigationLockStillValid(v,b){
 if(!v||v.farmAction!=='irrigate'||v.irrigationSourceId==null)return false;
 const w=irrigationSourceById(v.irrigationSourceId);
 if(!w)return false;
 const service=irrigationSourceService(w,b,{v});
 return !!service&&service.sourceType===v.irrigationSourceType&&service.baseWorkSeconds===v.irrigationBaseSeconds;
}
function irrigationLockedInterval(v){
 if(!v)return null;
 if(Number.isFinite(v.irrigationEffectiveSeconds)&&v.irrigationEffectiveSeconds>0)return v.irrigationEffectiveSeconds;
 if(Number.isFinite(v.irrigationBaseSeconds)&&v.irrigationBaseSeconds>0&&typeof irrigationActionDuration==='function'){
  const locked=+irrigationActionDuration(v,v.irrigationBaseSeconds).toFixed(4);
  v.irrigationEffectiveSeconds=locked;
  return locked;
 }
 return null;
}
function irrigationYieldMult(crop){
 return crop&&crop.irrigated===true?IRRIGATION_YIELD_MULT:1;
}
function irrigationCoveredFields(w){
 const out=[];
 for(const b of buildings){
  if(!isField(b)||b.removed||!(b.progress>=1)||b.active===false)continue;
  if(irrigationSourceServesField(w,b))out.push(b);
 }
 return out;
}
// The HUD, inspector and build advice share coverage counts. Pending work remains
// opt-in because only the HUD needs to inspect each crop's current action.
function irrigationCoverageFacts(w,{includePending=false}={}){
 const fields=irrigationCoveredFields(w);
 let beds=0,pending=0;
 for(const b of fields){
  const count=farmBeds(b);
  beds+=count;
  if(includePending&&seasonIndex===1)for(let bed=0;bed<count;bed++)if(fieldAction(b,bed)==='irrigate')pending++;
 }
 return {fields:fields.length,beds,pending};
}
function irrigationCoveredBeds(w){
 return irrigationCoverageFacts(w).beds;
}
// ── 水渠网络：节点=已完工水渠建筑格（1×1），边=四邻接；脏标记在下一次查询时统一 BFS 重建。 ──
let channelNetworkDirty=true;
let channelNetworkState=null;
let channelNetworkReason='init';
let channelNetworkRebuilds=0;
function markChannelNetworkDirty(reason=''){
 channelNetworkDirty=true;channelNetworkReason=String(reason||'');
 channelNetworkState=null;
}
function channelIsNode(b){
 return !!(b&&!b.removed&&b.type==='channel'&&b.progress>=1&&b.active!==false);
}
function channelNodeCoord(b){
 return {x:Math.round(Number(b.x)||0),z:Math.round(Number(b.z)||0)};
}
function channelSourceFeedsNetwork(w){
 if(!w||w.removed||w.progress<1||w.active===false)return false;
 if(w.type==='well')return irrigationWellActive(w);
 if(w.type==='waterwheel')return irrigationWaterwheelActive(w)&&waterwheelRiverAdjacent(w);
 return false;
}
function buildChannelNetwork(){
 const nodes=new Map();
 for(const b of buildings){
  if(!channelIsNode(b))continue;
  const {x,z}=channelNodeCoord(b);
  nodes.set(x+','+z,{x,z,b});
 }
 const nodeComp=new Map(),components=[];
 for(const key of nodes.keys()){
  if(nodeComp.has(key))continue;
  const cid=components.length,comp={id:cid,cells:[],sources:[],supplied:false};
  const queue=[key];nodeComp.set(key,cid);
  while(queue.length){
   const k=queue.pop();comp.cells.push(k);
   const [x,z]=k.split(',').map(Number);
   for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const nk=(x+dx)+','+(z+dz);
    if(!nodes.has(nk)||nodeComp.has(nk))continue;
    nodeComp.set(nk,cid);queue.push(nk);
   }
  }
  components.push(comp);
 }
 const sourceComps=new Map();
 for(const w of buildings){
  if(!channelSourceFeedsNetwork(w))continue;
  const key=irrigationSourceKey(w);
  // 水井/水车均为 1×1；统一用建筑锚点坐标（与农田 b.x/b.z 同一口径），与四邻水渠格比较。
  const wx=Math.round(Number(w.x)||0),wz=Math.round(Number(w.z)||0);
  const adjacentComps=new Set();
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const cid=nodeComp.get((wx+dx)+','+(wz+dz));
   if(cid!=null)adjacentComps.add(cid);
  }
  for(const cid of adjacentComps){
   const comp=components[cid];
   if(!comp.sources.some(s=>irrigationSourceKey(s)===key))comp.sources.push(w);
   if(!sourceComps.has(key))sourceComps.set(key,new Set());
   sourceComps.get(key).add(cid);
  }
 }
 for(const comp of components)comp.supplied=comp.sources.length>0;
 channelNetworkRebuilds++;
 return {nodes,nodeComp,components,sourceComps,builtAt:typeof gameTime==='number'?gameTime:0,rebuilds:channelNetworkRebuilds};
}
function channelNetwork(){
 if(!channelNetworkDirty&&channelNetworkState)return channelNetworkState;
 channelNetworkState=buildChannelNetwork();
 channelNetworkDirty=false;
 return channelNetworkState;
}
function channelNetworkDirtyFlag(){return channelNetworkDirty;}
function channelNetworkDebug(){
 const net=channelNetwork();
 return {dirty:channelNetworkDirty,reason:channelNetworkReason,rebuilds:channelNetworkRebuilds,nodes:net.nodes.size,
  components:net.components.map(c=>({id:c.id,cells:c.cells.length,supplied:c.supplied,sources:c.sources.map(s=>irrigationSourceKey(s))}))};
}
function channelNetworkComponentAt(b){
 const net=channelNetwork();
 if(!b)return null;
 const {x,z}=channelNodeCoord(b);
 const cid=net.nodeComp.get(x+','+z);
 if(cid==null)return null;
 const comp=net.components[cid];
 return {...comp,sources:[...comp.sources]};
}
// 农田距任一有效（已接水源）连通分量内水渠格的曼哈顿距离 ≤2 才具资格；多分量按距离、再按分量 id。
function channelFieldAccess(b){
 if(!b)return null;
 const net=channelNetwork(),fx=Math.round(Number(b.x)||0),fz=Math.round(Number(b.z)||0);
 let best=null;
 for(let dx=-CHANNEL_ACCESS_MANHATTAN;dx<=CHANNEL_ACCESS_MANHATTAN;dx++)for(let dz=-CHANNEL_ACCESS_MANHATTAN;dz<=CHANNEL_ACCESS_MANHATTAN;dz++){
  const d=Math.abs(dx)+Math.abs(dz);if(d>CHANNEL_ACCESS_MANHATTAN)continue;
  const cid=net.nodeComp.get((fx+dx)+','+(fz+dz));if(cid==null)continue;
  const comp=net.components[cid];if(!comp.supplied)continue;
  if(!best||d<best.distance||(d===best.distance&&cid<best.component.id))best={component:comp,distance:d};
 }
 return best;
}
function channelServiceForSource(w,b,{v=null}={}){
 if(!w||!b||!channelSourceFeedsNetwork(w))return null;
 const net=channelNetwork();
 const key=irrigationSourceKey(w);
 const cids=net.sourceComps.get(key);
 if(!cids||!cids.size)return null;
 const fx=Math.round(Number(b.x)||0),fz=Math.round(Number(b.z)||0);
 let best=null;
 for(const cid of cids){
  const comp=net.components[cid];if(!comp||!comp.supplied)continue;
  let min=Infinity;
  for(const ck of comp.cells){
   const [x,z]=ck.split(',').map(Number);
   const d=Math.abs(x-fx)+Math.abs(z-fz);
   if(d<min)min=d;
  }
  if(min>CHANNEL_ACCESS_MANHATTAN)continue;
  if(!best||min<best.distance||(min===best.distance&&cid<best.component.id))best={component:comp,distance:min};
 }
 if(!best)return null;
 const baseWorkSeconds=irrigationBaseWorkSecondsFor(w);if(!(baseWorkSeconds>0))return null;
 return {eligible:true,sourceType:w.type,sourceId:key,baseWorkSeconds,
  effectiveWorkSeconds:irrigationEffectiveWorkSeconds(baseWorkSeconds,v),irrigationMultiplier:IRRIGATION_YIELD_MULT,
  viaChannel:true,channelDistance:best.distance,channelComponent:best.component.id};
}

function irrigationWells(){
 return buildings.filter(irrigationWellActive);
}
function irrigationWaterwheels(){
 return buildings.filter(irrigationWaterwheelActive);
}

p2.pages.newBuild.push(['well',buildingDefs.well.label,buildCostText('well'),
 `1×1 水井实验原型，无需固定岗位。半径 ${IRRIGATION_RADIUS} 格内的已完工农田，夏季生长期由现有农民逐畦灌溉一次；已灌溉作物收获时${irrigationYieldLabel()}。可花 ${wellUpgrade.stone} 石原地升级为${wellUpgrade.label}，半径扩大到 ${IRRIGATION_STORAGE_RADIUS} 格。`]);
p2.addBuildButton('well','💧 '+buildingDefs.well.label);
p2.pages.newBuild.push(['waterwheel',buildingDefs.waterwheel.label,buildCostText('waterwheel'),
 `1×1 河岸水车，临水建造，无需固定岗位。半径 ${WATERWHEEL_RADIUS} 格内的已完工农田，夏季生长期由现有农民逐畦灌溉一次，基础工时 ${WATERWHEEL_WORK_SECONDS} 秒（随工具缩短并计磨损）；已灌溉作物收获时${irrigationYieldLabel()}。`]);
p2.addBuildButton('waterwheel','⚙️ '+buildingDefs.waterwheel.label);
p2.pages.newBuild.push(['channel',buildingDefs.channel.label,buildCostText('channel'),
 `1×1 水渠，每格 ${buildingDefs.channel.cost.wood} 木材。只能建在当前领土内可施工陆地格，不占水域/建筑/道路/树木/岩石；完工后四邻相接成输水网络，分量邻接有效水井/蓄水井/河岸水车即可把灌溉资格沿水渠送去，农田距有效水渠格曼哈顿距离 ≤${CHANNEL_ACCESS_MANHATTAN} 格可灌溉。`]);
p2.addBuildButton('channel','〰️ '+buildingDefs.channel.label);
p2.channels={
 cost:{...buildingDefs.channel.cost},
 accessManhattan:CHANNEL_ACCESS_MANHATTAN,
 markChannelNetworkDirty,
 channelNetwork,
 channelNetworkDirtyFlag,
 channelNetworkDebug,
 channelNetworkComponentAt,
 channelFieldAccess,
 channelServiceForSource,
};
p2.irrigation={
 radius:IRRIGATION_RADIUS,
 storageRadius:IRRIGATION_STORAGE_RADIUS,
 upgradeCost:{stone:wellUpgrade.stone},
 upgrade:{...wellUpgrade},
 yieldMult:IRRIGATION_YIELD_MULT,
 actionSec:FARM_ACTION_SEC,
 waterwheelRadius:WATERWHEEL_RADIUS,
 waterwheelWorkSeconds:WATERWHEEL_WORK_SECONDS,
 waterwheelCost:{...buildingDefs.waterwheel.cost},
 cost:{...buildingDefs.well.cost},
 irrigationWaterwheelActive,
 waterwheelRiverAdjacent,
 waterwheelCoversField,
 irrigationWaterwheels,
 irrigationRadiusFor,
 irrigationSourceKey,
 irrigationBaseWorkSecondsFor,
 irrigationActionDuration,
 irrigationEffectiveWorkSeconds,
 irrigationServiceFor,
 irrigationSourceService,
 irrigationSourceServesField,
 channelNetwork,
 markChannelNetworkDirty,
 channelNetworkDebug,
 channelNetworkComponentAt,
 channelFieldAccess,
 channelServiceForSource,
 lockIrrigationTask,
 clearIrrigationLock,
 irrigationLockStillValid,
 irrigationLockedInterval,
 fieldAction,
 fieldHasIrrigation,
 wellCoversField,
 irrigationWellActive,
 irrigationCoveredFields,
 irrigationCoveredBeds,
 irrigationWells,
 irrigationYieldMult,
};
