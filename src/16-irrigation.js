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
// 水井只提供“具备灌溉资格”：不叠加多口井，也不要求农田临河；是否真的灌完由劳动与批次标记决定。
function fieldHasIrrigation(b){
 if(!b)return false;
 for(const w of buildings)if(wellCoversField(w,b))return true;
 return false;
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
 fieldAction,
 fieldHasIrrigation,
 wellCoversField,
 irrigationWellActive,
 irrigationCoveredFields,
 irrigationCoveredBeds,
 irrigationWells,
 irrigationYieldMult,
};
