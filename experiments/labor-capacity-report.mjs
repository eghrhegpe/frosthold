// Aggregate actual ledger receipts without simulating or changing a world.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir=process.argv[2];if(!dir)throw Error('Usage: node experiments/labor-capacity-report.mjs run-dir [report.json]');
const l=JSON.parse(fs.readFileSync(path.join(dir,'labor-ledger.json'))),r=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
const years=[],sum=(arr,field)=>arr.reduce((n,x)=>n+(Number(x[field])||0),0);
const add=(a,b)=>{for(const [k,v] of Object.entries(b))a[k]=(a[k]||0)+v;};
for(const y of l.years){
 const ps=l.periods.filter(p=>p.year===y.year),events=l.events.filter(e=>e.year===y.year),byRole={};
 for(const p of ps)for(const [role,time] of Object.entries(p.byRole))add(byRole[role]??={},time);
 const farmLots=events.filter(e=>e.type==='drop'&&e.crop),grainGross=sum(farmLots,'amount');
 const srcIds=new Set(farmLots.map(x=>x.lotId));assert.equal(srcIds.size,farmLots.length);
 const harvestBatches=farmLots.map(x=>x.crop.batchId).filter(x=>x!=null);assert.equal(new Set(harvestBatches).size,harvestBatches.length);
 const farmDelivery=l.events.filter(e=>e.type==='delivery'&&e.year===y.year&&srcIds.has(e.id));
 const credited=farmDelivery.reduce((n,e)=>n+(e.deliveryDelta.rawGrain||0)+(e.deliveryDelta.food||0),0);
 const recipeNet={};for(const p of ps)add(recipeNet,p.recipeDelta);
 const initial=ps[0].beginInventory,final=ps.at(-1).endInventory;
 const debit=Object.values(y.consumed).reduce((a,b)=>a+b,0);
 const expected={food:(recipeNet.food||0)+grainGross-debit,firewood:(recipeNet.firewood||0)-y.heatBurn,tools:(recipeNet.tools||0)-y.toolWearLoss,ore:recipeNet.ore||0,clothes:recipeNet.clothes||0,flour:recipeNet.flour||0,leather:recipeNet.leather||0};
 const residual=Object.fromEntries(Object.keys(expected).map(k=>[k,final.physical[k]-initial.physical[k]-expected[k]]));
 // This is measured-source closure, not a second independent oracle for all jobs.
 // Wood/stone infrastructure sinks and external transactions need explicit provenance; don't force them closed here.
 years.push({year:y.year,complete:y.complete,seconds:y.seconds,populationSeconds:y.populationSeconds,readySeconds:y.readySeconds,counts:y.counts,byRole,closure:y.closure,
  crop:{sown:events.filter(e=>e.type==='sow').length,harvested:farmLots.length,gross:grainGross,newCropCreditedWithinSameYear:credited,frostLost:sum(events.filter(e=>e.type==='frost'),'lost')},
  recipeCalls:y.recipeCalls,recipeFailures:y.recipeFailures,unverifiedRecipes:y.unverifiedRecipes,consumed:y.consumed,foodRequested:y.foodRequested,heatBurn:y.heatBurn,heatDemand:y.heatDemand,foodShortfallSeconds:y.foodShortfallSeconds,heatShortfallSeconds:y.heatShortfallSeconds,
  commodityProduction:y.commodityProduction,commodityDelivered:y.commodityDelivered,beginInventory:initial,endInventory:final,minFood:Math.min(...ps.map(x=>x.minFood)),minHealth:Math.min(...ps.map(x=>x.minHealth)),minPopulation:Math.min(...ps.map(x=>x.minPopulation)),recipeNet,expectedMeasuredSourceNet:expected,measuredSourceResidual:residual});
}
const crops=l.events.filter(e=>e.type==='drop'&&e.crop),ids=new Set(crops.map(e=>e.lotId));assert.equal(ids.size,crops.length);
const delivery=l.events.filter(e=>e.type==='delivery'&&ids.has(e.id));
const credited=delivery.reduce((n,e)=>n+(e.deliveryDelta.rawGrain||0)+(e.deliveryDelta.food||0),0);
const internal=delivery.filter(e=>e.millId!=null&&!e.deliveryDelta.rawGrain&&!e.deliveryDelta.food).reduce((n,e)=>n+Math.max(0,e.amount-e.remaining),0);
const native=JSON.parse(fs.readFileSync(path.join(dir,'checkpoint-'+r.elapsed+'.native.json'),'utf8'));
const inFlight=native.groundLots.filter(lot=>ids.has(lot.id)).reduce((n,lot)=>n+lot.amount,0);
const gross=sum(crops,'amount'),balance=gross-credited-internal-inFlight;
const report={source:r.receipt,actions:r.actions,years,runCrop:{sown:l.events.filter(e=>e.type==='sow').length,harvested:crops.length,gross,credited,internal,inFlight,balance,frostLost:sum(l.events.filter(e=>e.type==='frost'),'lost')},
 scopes:'Gross crops, recipe net, actual delivered, and remaining pipeline are separate views. Annual crop credited is same-year source lot receipts, not old pipeline. This is arithmetic on actual recorded events, not a simulation or independent proof of every source. Other finite construction/trade sources need explicit contracts.',
 end:r.end,minFood:r.minFood,minHealth:r.minHealth};
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({runCrop:report.runCrop,years:years.map(y=>({year:y.year,complete:y.complete,seconds:y.seconds,counts:y.counts,crop:y.crop,foodShortfallSeconds:y.foodShortfallSeconds,heatShortfallSeconds:y.heatShortfallSeconds,residual:y.measuredSourceResidual}))},null,2));
