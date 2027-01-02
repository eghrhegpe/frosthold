// 农业集约化实验原型：水井是点状服务设施，不设固定职业、不建水资源库存。
// 每畦每生长周期最多灌溉一次；灌溉动作复用现有农业执行器，产量倍率接入现有 fieldYieldMult 链。
// 半径、成本与倍率均为原型参数，待合法存档对照实验后再决定是否进入正式平衡。
const IRRIGATION_RADIUS=3;
const IRRIGATION_STORAGE_RADIUS=5;
const IRRIGATION_YIELD_MULT=1.5;
const wellUpgrade={action:'upgradeWell',variant:WELL_CISTERN_VARIANT,label:'蓄水井',stone:4,
 fromRadius:IRRIGATION_RADIUS,radius:IRRIGATION_STORAGE_RADIUS,
 workLabel:'蓄水井改造',duringWork:'施工期间维持原水井半径 3 格的覆盖'};
buildingUpgrades.well=wellUpgrade;
buildingUpgradeActions.push(wellUpgrade.action);
registerBuildingVariant('well',wellUpgrade.variant,{label:wellUpgrade.label,upgradeOnly:true});

Object.assign(buildingDefs,{
 well:{label:'水井',cost:{wood:2,stone:4},w:1,d:1,jobs:0,
  desc:`水井实验原型（1×1，无需岗位）。半径 ${IRRIGATION_RADIUS} 格内已完工的耕地/农田，夏季生长期可由现有农民逐畦灌溉一次（标准 ${FARM_ACTION_SEC} 秒，随工具覆盖缩短并计连续磨损）；已灌溉作物收获时单畦产量 ×${IRRIGATION_YIELD_MULT}。可用 4 石原地升级为${wellUpgrade.label}：占地仍为 1×1，半径扩大到 ${IRRIGATION_STORAGE_RADIUS} 格，工时、磨损与产量倍率不变；升级施工期间维持半径 ${IRRIGATION_RADIUS} 格，完工后启用新半径。水井停用或拆除不撤销已完成的灌溉收益；不设固定水井工人，不模拟取水运输与水资源库存。`}
});

if(buildingDefs.plot){
 buildingDefs.plot.desc+=` 水井实验原型：水井半径 ${IRRIGATION_RADIUS} 格内的耕地在夏季生长阶段可由农民逐畦灌溉一次，已灌溉作物收获时单畦产量 ×${IRRIGATION_YIELD_MULT}（可选增益，不灌溉仍按基础产量成熟）。`;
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
 return w&&w.type==='well'&&w.variant===wellUpgrade.variant?wellUpgrade.radius:IRRIGATION_RADIUS;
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
 return w?.type==='well'?FARM_ACTION_SEC:0;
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
 if(w.type==='well'){
  if(!wellCoversField(w,b))return null;
 }else{
  return null;
 }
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
function irrigationServiceFor(b,{v=null}={}){
 if(!b)return null;
 const candidates=[];
 for(const w of buildings){
  const service=irrigationSourceService(w,b,{v});
  if(!service)continue;
  const dx=(Number(b.x)||0)-(Number(w.x)||0),dz=(Number(b.z)||0)-(Number(w.z)||0);
  candidates.push({service,w,distSq:dx*dx+dz*dz});
 }
 if(!candidates.length)return null;
 candidates.sort((a,c)=>a.service.effectiveWorkSeconds-c.service.effectiveWorkSeconds
  ||a.service.baseWorkSeconds-c.service.baseWorkSeconds
  ||a.distSq-c.distSq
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
function irrigationLockStillValid(v,b){
 if(!v||v.farmAction!=='irrigate'||v.irrigationSourceId==null)return false;
 const w=irrigationSourceById(v.irrigationSourceId);
 if(!w)return false;
 const service=irrigationSourceService(w,b,{v});
 return !!service&&service.sourceType===v.irrigationSourceType&&service.baseWorkSeconds===v.irrigationBaseSeconds;
}
function irrigationYieldMult(crop){
 return crop&&crop.irrigated===true?IRRIGATION_YIELD_MULT:1;
}
function irrigationCoveredFields(w){
 const out=[];
 for(const b of buildings){
  if(!isField(b)||b.removed||!(b.progress>=1)||b.active===false)continue;
  if(wellCoversField(w,b))out.push(b);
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
function irrigationWells(){
 return buildings.filter(irrigationWellActive);
}

p2.pages.newBuild.push(['well',buildingDefs.well.label,buildCostText('well'),
 `1×1 水井实验原型，无需固定岗位。半径 ${IRRIGATION_RADIUS} 格内的已完工农田，夏季生长期由现有农民逐畦灌溉一次；已灌溉作物收获产量 ×${IRRIGATION_YIELD_MULT}。可花 ${wellUpgrade.stone} 石原地升级为${wellUpgrade.label}，半径扩大到 ${IRRIGATION_STORAGE_RADIUS} 格。`]);
p2.addBuildButton('well','💧 '+buildingDefs.well.label);
p2.irrigation={
 radius:IRRIGATION_RADIUS,
 storageRadius:IRRIGATION_STORAGE_RADIUS,
 upgradeCost:{stone:wellUpgrade.stone},
 upgrade:{...wellUpgrade},
 yieldMult:IRRIGATION_YIELD_MULT,
 actionSec:FARM_ACTION_SEC,
 cost:{...buildingDefs.well.cost},
 irrigationRadiusFor,
 irrigationSourceKey,
 irrigationBaseWorkSecondsFor,
 irrigationActionDuration,
 irrigationEffectiveWorkSeconds,
 irrigationServiceFor,
 lockIrrigationTask,
 clearIrrigationLock,
 irrigationLockStillValid,
 fieldAction,
 fieldHasIrrigation,
 wellCoversField,
 irrigationWellActive,
 irrigationCoveredFields,
 irrigationCoveredBeds,
 irrigationWells,
 irrigationYieldMult,
};
