// Deterministic small research record from full warehouse-paid-site-ab output (no simulation).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const path=process.argv[2], out=process.argv[3];
assert.ok(path,'usage: node experiments/warehouse-paid-site-summary.mjs FULL.json [SMALL.json]');
const raw=fs.readFileSync(path), r=JSON.parse(raw);
const historical=JSON.parse(fs.readFileSync(new URL('./fixtures/spatial-survey/warehouse-seed77-dd7.json',import.meta.url),'utf8'));
assert.equal(r.fixtureSha256,historical.source.fixtureSha256);
const observed=r.arms[0].initial.pipelines;
assert.deepEqual(observed.map(l=>l.id),historical.lotIds);
for(let i=0;i<observed.length;i++){
 const l=observed[i],p=historical.lotPositions[i];
 assert.equal(l.amount,1);assert.equal(l.kind,'wood');
 assert.ok(Math.abs(l.x-p[0])<1e-6&&Math.abs(l.z-p[1])<1e-6);
}
const round=n=>Math.round(n*1e6)/1e6;
const delta=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,round(a[k]-b[k])]));
const physical=(s,k)=>({
 central:s.central[k],
 warehouses:s.warehouses.reduce((n,w)=>n+(w.storage[k]||0),0),
 groundAndTransportLots:s.pipelines.filter(l=>l.kind===k).reduce((n,l)=>n+l.amount,0),
 workerAssignedSubset:s.pipelines.filter(l=>l.kind===k&&l.worker).reduce((n,l)=>n+l.amount,0),
 destinationInputSubset:s.pipelines.filter(l=>l.kind===k&&l.destId!=null).reduce((n,l)=>n+l.amount,0),
 industrialLocal:s.industry.reduce((n,b)=>n+(b.inputs[k]||0),0)
});
const total=p=>p.central+p.warehouses+p.groundAndTransportLots+p.industrialLocal;
const balance=a=>Object.fromEntries(['wood','ore'].map(k=>{
 const initial=physical(a.initial,k),final=physical(a.final,k);
 const gross=k==='wood'?(a.production['lumber:wood']||0)+(a.production['clearing:wood']||0):(a.production['mine:ore']||0);
 const recipes=k==='wood'?(a.recipeSuccess.woodcutter||0)+(a.recipeSuccess.blacksmith||0):2*(a.recipeSuccess.blacksmith||0);
 const construction=k==='wood'?a.stats.withdrawFromCentral+a.stats.constructionFromWarehouse:0;
 const residual=round(total(final)-(total(initial)+gross-recipes-construction));
 return [k,{initial,final,initialTotal:total(initial),finalTotal:total(final),gross,recipes,construction,residual}];
}));
const q={schema:'warehouse-paid-site-run-v1',source:r.source,fixtureSha256:r.fixtureSha256,
 fullRecordSha256:crypto.createHash('sha256').update(raw).digest('hex'),experiment:r.experiment,
 historicalComparison:{source:historical.source,lotIds:historical.lotIds,idealCentralLoadedSeconds:historical.baselineLoadedSeconds,
 sites:historical.sites.filter(s=>[[5,-6],[1,-7]].some(([x,z])=>x===s.x&&z===s.z)).map(s=>({x:s.x,z:s.z,...Object.fromEntries(['idealWarehouseLoadedSeconds','conditionalLoadedDelta','lostDepotRoutes'].map(k=>[k,s.warehouse[k]])),lostDepotLotIds:historical.lotIds.filter((id,i)=>historical.baselineDepot[i]!=null&&s.warehouse.postBuildDepot[i]==null)}))},
 initial:{digest:r.arms[0].initialDigest,central:r.arms[0].initial.central,industry:r.arms[0].initial.industry,population:r.arms[0].initial.population,lotIds:observed.map(l=>l.id)},
 arms:r.arms.map(a=>{
  const inp=a.inputTrace||[];
  const sample=a.timeSamples.filter(s=>s.elapsed%30===0||s.elapsed===r.experiment.horizon).map(s=>({elapsed:s.elapsed,central:s.central,warehouse:s.warehouses,deltaDeliveries:delta(s.deliveries,a.initial.deliveries),site:s.site,stats:s.stats}));
  return {name:a.name,geometry:a.geometry,verifiedPrefixSeconds:a.verifiedPrefixSeconds??null,receipt:a.receipt,siteFacts:a.siteFacts?{id:a.siteFacts.id,obstacles:a.siteFacts.obstacles,stage:a.siteFacts.stage,access:a.siteFacts.access}:null,
   postActionStock:a.afterAction.central,completedAt:a.completedAt,finalCentral:a.final.central,finalHealth:a.final.health,finalPopulation:a.final.population,materialBalance:balance(a),finalWarehouse:a.final.warehouses,finalIndustrialPipelines:a.final.pipelines,finalIndustry:a.final.industry,deltaDeliveries:a.deltaDeliveries,stats:a.stats,labor:a.labor,industrialHaul:a.hauling,production:a.production,recipeSuccess:a.recipeSuccess,recipeFailures:a.recipeFailures,originalLots:a.originalLots,
   actualWarehouseIn:a.warehouseInTrace,warehouseSourcedOrders:inp.filter(e=>e.warehouseAmount>0).map(e=>({...e,deliveryReceipt:a.industrialReceipts.find(v=>v.id===e.lotId&&v.destId===e.destId)??null})),
   inputsDelivered:a.industrialReceipts.filter(e=>e.destId!=null),samples:sample};
 })
};
for(const a of q.arms){
 if(a.verifiedPrefixSeconds!=null)assert.ok(a.verifiedPrefixSeconds<=r.experiment.horizon);
 const inSum={wood:0,ore:0};for(const e of a.actualWarehouseIn)inSum[e.kind]+=e.amount;
 for(const k of ['wood','ore'])assert.ok(Math.abs(inSum[k]-a.stats.deposited[k])<1e-6,'in trace does not sum '+a.name+' '+k);
 const outSum={wood:0,ore:0};for(const e of a.warehouseSourcedOrders)outSum[e.kind]+=e.warehouseAmount;
 for(const k of ['wood','ore'])assert.ok(Math.abs(outSum[k]-a.stats.inputFromWarehouse[k])<1e-6,'out trace does not sum '+a.name+' '+k);
}
const text=JSON.stringify(q,null,2)+'\n';if(out)fs.writeFileSync(out,text);else process.stdout.write(text);
