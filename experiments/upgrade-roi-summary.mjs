// Merge source-bound native assay evidence; no simulation, no estimates as facts.
// node experiments/upgrade-roi-summary.mjs > experiments/upgrade-roi-summary.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>JSON.parse(fs.readFileSync(new URL(p+'.json',import.meta.url),'utf8'));
const workshop=read('workshop-upgrade-roi-results'),storage=read('storage-upgrade-roi-29ebbdf'),mineral=read('mineral-upgrade-roi-results'),eco=read('eco-upgrade-roi-results'),refill=read('refill-upgrade-roi-results');
const sourceSha=workshop.sourceSha;
assert.equal(mineral.sha,sourceSha);for(const s of storage)assert.equal(s.sourceSha,sourceSha);
const records=structuredClone(workshop.rows);
const money=(wood,stone)=>({surfaceStoneFullTool:12*wood+6*stone,quarryStoneFullTool:12*wood+12*stone});
for(const study of [eco,refill])for(const answer of study.rows){
 const r=records.find(r=>r.type===answer.type&&r.variant===answer.variant);assert.ok(r);
 Object.assign(r.ab,{base:answer.ab.base,upgrade:answer.ab.upgrade});
 r.mechanismEvidence={scope:study.scope,sourceSha:study.sourceSha,command:'node experiments/'+(study===eco?'eco':'refill')+'-upgrade-roi.mjs'};
 r.bottleneck=answer.bottleneck;
}
for(const s of storage){
 const r=structuredClone(s);
 r.cost.materialLaborBound=money(r.cost.wood,r.cost.stone);
 records.push(r);
}
for(const m of mineral.results){
 const active=m.pairs[0],c=active.upgrade.construction;
 records.push({type:m.type,variant:m.variant,sourceSha,scope:mineral.fixture,
 cost:{wood:0,stone:m.price,constructionPersonSeconds:c.observedBuilderSeconds,constructionWaitSeconds:c.elapsedSeconds,builderApproachSeconds:null,siteSupplyPersonSeconds:null,materialLaborBound:money(0,m.price),tiles:0,jobs:0},
 effect:{description:'production cycle ×0.8'},ab:{sameRoot:true,base:active.base,upgrade:active.upgrade,newBuild:{cost:m.type==='mine'?{wood:5,stone:5}:{wood:7,stone:0},extraTiles:4,extraStaffCapacity:1,time:null,note:'source-declared cost only; no actual alternate build or second-site incremental reserve tested'}},pairs:m.pairs,
 bottleneck:m.type==='mine'?'ore demand stock gate':'finite 60 stone reserve per intact 2×2; no stock stop gate',
 unknown:['new-site legal construction/time','builder approach time','sustainable delivery demand','upstream materials/haul/tool costs'],command:'node experiments/mineral-upgrade-roi.mjs'});
}
for(const r of records){
 assert.ok(r.ab.sameRoot);
 const n=r.ab.newBuild;
 if(n?.cost)n.materialCostScenario=money(n.cost.wood||0,n.cost.stone||0);
 if(['mine','stonePit','gather','fisher'].includes(r.type)){
  const a=r.ab.base.workSeconds??r.ab.base.productionSec,b=r.ab.upgrade.workSeconds??r.ab.upgrade.productionSec,save=Math.round((a-b)*100)/100;
  const c=r.cost.constructionPersonSeconds+(r.cost.builderApproachSeconds??0);
  r.effect.workSavedPerBatch=save;
  r.effect.pureWorkPaybackBatches={surface:Math.ceil((c+r.cost.materialLaborBound.surfaceStoneFullTool)/save),quarry:Math.ceil((c+r.cost.materialLaborBound.quarryStoneFullTool)/save)};
 }
 if(r.type==='bakery'){
  const savings=r.ab.base.supplyPersonSeconds-r.ab.upgrade.supplyPersonSeconds, c=r.cost.constructionPersonSeconds+r.cost.builderApproachSeconds;
  r.effect.observedSupplySavingsPerTwoBatches=savings;
  r.effect.supplyPaybackTwoBatchGroups={surface:Math.ceil((c+r.cost.materialLaborBound.surfaceStoneFullTool)/savings),quarry:Math.ceil((c+r.cost.materialLaborBound.quarryStoneFullTool)/savings)};
 }
 if(r.type==='blacksmith')r.effect.observedSupplySavingsPerTwoBatches=r.ab.base.supplyPersonSeconds-r.ab.upgrade.supplyPersonSeconds;
}
assert.equal(records.length,15);assert.equal(new Set(records.map(r=>r.type+':'+r.variant)).size,15);
assert.ok(records.every(r=>r.ab.base&&r.ab.upgrade&&r.ab.newBuild));
console.log(JSON.stringify({sourceSha,method:'Controlled native assays, seeds as recorded, no whole-year ROI. Material scenarios are 6 work s per finite surface stone, 12 per underground stone, 12 per wood cut+replant, before travel and tool replacement. Missing approach labor remains null; payback when shown excludes unknown costs and assumes actual batches are needed. Output hauling elapsed time is not total person-time, and no net operation claim follows.',records},null,2));
