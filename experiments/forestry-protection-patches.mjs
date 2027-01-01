// Isolated research-only candidate. The prior six-slot and established-token
// transforms are reused verbatim; no production source/defaults are edited.
import assert from 'node:assert/strict';
import {forestryResearchPatch} from './forestry-frontier-patches.mjs';
export const POLICY_ARMS=['current','slots6','current-protected','slots6-protected','token-protected'];
export function forestProtectionPatch(arm,source){
 assert.ok(POLICY_ARMS.includes(arm),arm);
 const underlying=arm==='token-protected'?'established-token':arm.startsWith('slots6')?'slots6':'current';
 source=forestryResearchPatch(underlying,source);
 if(!arm.endsWith('-protected'))return source;
 const sub=(a,b)=>{assert.equal(source.split(a).length,2,'missing/ambiguous forest protection anchor: '+a.slice(0,120));source=source.replace(a,b)};
 sub('function forestTreeAllowed(treeId,exclude,reserved,matureByHut=new Map()){',`// Replacement debt is actual stumps plus already-claimed future stumps.
function forestPlantDebt(b,reserved=new Set()){
 let n=0;for(const p of treePositions)if((stumps.has(p.id)||reserved.has(p.id))&&forestRange(b,p.id))n++;
 return n;
}
function forestFoodProtection(reserved=new Set()){
 const policy=foragePolicy(),a=policy.perTreeSeasonYield,b=policy.perCellSeasonYield,used=forageCurrentUsed(),spent=forageUsedByCell(used),ids=new Set(),cells=new Map();
 for(const hut of buildings){if(hut.removed||hut.type!=='gather'||hut.progress<1||hut.active===false||(hut.staffLimit??buildingDefs.gather.jobs)<=0||roleCaps.gather===0)continue;for(const id of forestTrees(hut))if(!reserved.has(id))ids.add(id);}
 for(const id of ids){const p=treeRecord(id);if(!p||removedForest.has(id)||saplings.has(id)||stumps.has(id))continue;const row=cells.get(p.cell)||{n:0,r:0};row.n++;row.r+=Math.max(0,a-forageTreeUsed(used,id));cells.set(p.cell,row);}
 let C=0,R=0;for(const [cell,row] of cells){C+=Math.min(b,a*row.n);R+=Math.min(Math.max(0,b-(spent.get(cell)||0)),row.r);}
 const pop=villagers.length,days=FARM_SEASON_SECONDS,rate=seasonIndex===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther;
 const floorC=Math.min(C,pop*Math.max(GRAIN_PROCESS.rationRateWinter,GRAIN_PROCESS.rationRateOther)*days),floorR=Math.min(R,Math.max(0,pop*rate*Math.max(0,days-seasonTime)-Math.max(0,Number(resources.food)||0)));
 return {ids,cells,used,spent,C,R,floorC,floorR,a,b};
}
function forestFoodCutAllowed(id,food){
 if(!food.ids.has(id))return true;const p=treeRecord(id),row=p&&food.cells.get(p.cell);if(!row)return true;
 const {a,b}=food,room=Math.max(0,b-(food.spent.get(p.cell)||0)),r=Math.max(0,a-forageTreeUsed(food.used,id));
 const dC=Math.min(b,a*row.n)-Math.min(b,a*Math.max(0,row.n-1));
 const dR=Math.min(room,row.r)-Math.min(room,Math.max(0,row.r-r));
 return food.C-dC+1e-7>=food.floorC&&food.R-dR+1e-7>=food.floorR;
}
function forestTreeAllowed(treeId,exclude,reserved,matureByHut=new Map(),debtByHut=new Map()){`);
 // Keep old reserve checks, but only protect debt where the player actually
 // enabled replanting. Account every overlapping active cut hut, not hut IDs
 // counted multiple times. Existing unreachable debts may block new work;
 // this is a measurable candidate risk, not a hidden new capability.
 sub('if(mature-(selfCounts?1:0)<reserve)return false;',`if(mature-(selfCounts?1:0)<reserve)return false;
  if(forestOptions(b).plant){let debt=debtByHut.get(b);if(debt===undefined){debt=forestPlantDebt(b,reserved);debtByHut.set(b,debt);}
   if(debt>=Math.max(1,b.staffLimit??buildingDefs.lumber.jobs??1))return false;
  }`);
 sub('const matureByHut=new Map();\n  for(const t of raw.cut)if(forestTreeAllowed(t.id,exclude,reserved,matureByHut))allowedCuts.add(t.id);',`const matureByHut=new Map(),debtByHut=new Map(),food=forestFoodProtection(reserved);
  for(const t of raw.cut)if(forestTreeAllowed(t.id,exclude,reserved,matureByHut,debtByHut)&&forestFoodCutAllowed(t.id,food))allowedCuts.add(t.id);`);
 sub('for(const pool of [own,cut,stump,grow])','for(const pool of [own,stump,cut,grow])');
 // Actual historical token gets spent at route claim. Keep that original
 // rule in this comparison, including a canceled claim's opportunity cost.
 // Do not silently bundle the separate claim-vs-completion accounting change.
 sub('if(!removeTreeInstance(v.treeId)){releaseVillager(v);return}',`const __reserved=forestReservedIds(v),__food=forestFoodProtection(__reserved);
 if(!forestTreeAllowed(v.treeId,v,__reserved)||!forestFoodCutAllowed(v.treeId,__food)){
  globalThis.__forestProbe.events.push({kind:'cut-rejected',t:gameTime,id:v.treeId,building:b.id,reason:!forestFoodCutAllowed(v.treeId,__food)?'food-protection':'reserve-or-debt'});
  releaseVillager(v);return false;
 }
 if(!removeTreeInstance(v.treeId)){releaseVillager(v);return}`);
 return source;
}
