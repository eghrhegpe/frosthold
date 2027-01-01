import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const patch='globalThis.__experimentProbe={fieldHarvestForecast,foodArrivalSchedule,foodOutlook,foodHorizon,farmActionDuration,farmEstimateWorker,admissionPlan,growthFoodSafe,foodChainDiagnosticLine};';
const fresh=()=>bootGame(37,{tutorial:false,historicalFrontierFixture:true,experimentPatch:patch});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const snap=(h,fn)=>{const before=h.snapshot.capture(),v=fn();assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'read-only forecast changed snapshot');return v;};
{
 const h=fresh(),{sim,api}=h,p=sim.experimentProbe;
 const plot=sim.buildings.find(b=>b.type==='plot'),lumber=sim.buildings.find(b=>b.type==='lumber');
 assert.ok(api.execute({type:'setFieldCrop',buildingId:plot.id,crop:'beans'}).ok);
 assert.ok(api.execute({type:'setActive',buildingId:lumber.id,active:false}).ok);
 assert.ok(api.advance(90.05).ok);
 const q=snap(h,()=>p.foodArrivalSchedule()),o=snap(h,()=>api.observe().needs.foodOutlook);
 assert.equal(q.field.beds,9);close(q.field.eta,71.95);assert.ok(q.field.items.every(it=>Math.abs(it.eta-71.95)<1e-6));
 close(q.arrivals[0].harvestEta,91.95);close(q.arrivals[0].t,109.95);assert.equal(o.nextMaturity,72);assert.equal(o.nextArrival,110);assert.equal(o.forecastKind,'estimatedHarvestDelivery');
 assert.ok(api.execute({type:'setActive',buildingId:plot.id,active:false}).ok);assert.equal(snap(h,()=>p.fieldHarvestForecast()).beds,0);
 console.log('PASS FF1 real sow: maturity 71.95, harvest 91.95, arrival estimate 109.95; pause excludes the field');
}
{
 const base=fresh();base.sim.save();const r=JSON.parse(base.sim.savedRaw);
 r.gameTime=265;r.seasonIndex=2;r.seasonTime=85;r.resources.food=0;
 for(const k of Object.keys(r.resources.foodTypes))r.resources.foodTypes[k]=0;
 let n=0;for(const b of r.buildings)if(b.type==='plot'){b.sown=n<5?[{id:'beans',start:0,duration:1,batchId:++n}]:[];}
 r.cropBatchSeq=5;
 const h=bootGame(37,{tutorial:false,nativeRaw:JSON.stringify(r),experimentPatch:patch}),p=h.sim.experimentProbe;
 const out=snap(h,()=>p.foodOutlook(0,5));close(out.nextArrival,38);close(out.expectedEdible,40);close(out.horizon,180);
 close(out.projectedEndStock,40-5*(57*3.2/90+85*1.6/90));close(out.minStock,0);assert.equal(out.safe,false);
 close(out.stockOnly.need,p.foodHorizon(180,Infinity,5).cost);
 console.log('PASS FF2 starved across two seasons: projected stock 22.311111111, not 19.377777778');
}
{
 const h=fresh(),{sim}=h,p=sim.experimentProbe;
 const plots=sim.buildings.filter(b=>b.type==='plot');for(const b of plots){b.sown=[{id:'barley',heat:0,batchId:b.id}];}
 const b=plots[0];b.sown=[{id:'barley',heat:90,batchId:b.id,frostLoss:.5}];b.frostLoss={0:.5};
 const q=snap(h,()=>p.fieldHarvestForecast());const item=q.items.find(x=>x.buildingId===b.id);assert.equal(item.raw,4);assert.equal(b.frostLoss[0],.5);
 // Read-only geometry is not a schedule. Current manual cap=0 cannot promise any arrivals.
 const head=b.region?.[0]||b;head.manual=true;head.staffLimit=0;
 const z=snap(h,()=>p.foodArrivalSchedule());assert.equal(z.arrivals.length,0);
 console.log('PASS FF3 known frost loss is read-only; manual zero staff excludes estimated delivery');
}
{
 const base=fresh();base.sim.save();const r=JSON.parse(base.sim.savedRaw);
 r.gameTime=90;r.seasonIndex=1;r.seasonTime=0;r.resources.food=22.5;r.resources.health=85;
 for(const k of Object.keys(r.resources.foodTypes))r.resources.foodTypes[k]=0;r.resources.foodTypes.grain=22.5;
 let id=0;for(const b of r.buildings)if(b.type==='plot')b.sown=[{id:'barley',heat:0,batchId:++id}];r.cropBatchSeq=id;
 const h=bootGame(37,{tutorial:false,nativeRaw:JSON.stringify(r),experimentPatch:patch}),{sim,api}=h,p=sim.experimentProbe;
 if(sim.popCap()===sim.villagers.length){const [x,z,rot]=api.sites('house',1)[0];sim.seedBuild('house',x,z,rot);}
 assert.equal(sim.villagers.length,5);assert.ok(sim.popCap()>5);
 const out=snap(h,()=>p.foodOutlook(sim.resources.food-10,6));assert.ok(out.nextArrival>=128-1e-6);assert.equal(out.safe,false);
 const blocked=snap(h,()=>p.admissionPlan(1));assert.equal(blocked.count,0);assert.match(blocked.reason,/口粮撑不到/);assert.equal(p.growthFoodSafe(),false);
 // More cash passes unchanged 10-food charge + autumn reserve + forecast gate.
 sim.resources.food=60;const allowed=snap(h,()=>p.admissionPlan(1));assert.equal(allowed.count,1);assert.equal(allowed.cost,10);assert.equal(allowed.food,50);assert.equal(p.growthFoodSafe(),true);
 assert.match(p.foodChainDiagnosticLine(),/非保证/);
 console.log('PASS FF4 corrected ETA delays admission, then unchanged fee and threshold allow affordable growth');
}
console.log('FOOD-FORECAST 4/4');
