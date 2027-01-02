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
 const readBed=()=>snap(h,()=>p.fieldHarvestForecast()).items.find(x=>x.buildingId===b.id).raw;
 assert.equal(readBed(),4);assert.equal(b.frostLoss[0],.5);
 delete b.frostLoss[0];assert.equal(readBed(),8,'crop-only mirror cannot impose a second source of damage');
 b.frostLoss[0]=1;assert.equal(readBed(),8,'invalid bed mark is not a realized loss');b.frostLoss[0]=.5;
 // Read-only geometry is not a schedule. Current manual cap=0 cannot promise any arrivals.
 const head=b.region?.[0]||b;head.manual=true;head.staffLimit=0;
 const z=snap(h,()=>p.foodArrivalSchedule());assert.equal(z.arrivals.length,0);
}
// FF3 continued: compare the amount in the forecast against an independent
// expectation AND the actual new ground lot. The worker is assigned by the
// real dispatcher; no shortcut calls the production or yield callback.
for(const [id,wet,fertile,educated,loss,wantBase,want] of [
 ['barley',false,false,false,0,8,8],
 ['beans',true,true,true,0,13,15.6],
 ['beans',true,true,true,.5,6.5,7.8],
]){
 const h=bootGame(11,{tutorial:false,experimentPatch:patch}),{sim,api}=h,p=sim.experimentProbe;
 const [x,z]=api.sites('farm',1)[0];sim.seedBuild('farm',x,z);const b=sim.buildings.at(-1);
 sim.setSeasonForWorkTest(2);sim.setSeasonTimeForWorkTest(0);sim.rebuildPlots();
 const crop={id,batchId:5500,heat:90,start:0,irrigated:wet};
 b.sown=[crop];b.sownYears=[sim.year];if(fertile){b.soilState='fertile';b.soilYear=sim.year-1;}
 if(loss){b.frostLoss={0:loss};crop.frostLoss=loss;}
 sim.resources.peopleExperiment=true;for(const v of sim.villagers)v.educated=educated;
 const read=()=>snap(h,()=>p.fieldHarvestForecast()).items.find(it=>it.buildingId===b.id&&it.bed===0).raw;
 close(read(),wantBase); // No bonus for an unassigned worker, even if everyone is educated.
 let w;for(let t=0;t<200&&!w;t++){sim.stepWorld(.05);w=b.workers.find(v=>v.farmAction==='harvest'&&v.cropBatchId===crop.batchId);}
 assert.ok(w,'native harvester must bind the standing crop');
 if(educated){w.cropBatchId++;close(read(),wantBase);w.cropBatchId--;} // stale claim cannot boost forecast
 close(read(),want);close(read(),want);if(loss)assert.equal(b.frostLoss[0],loss);
 for(let t=0;t<1000&&b.sown[0];t++)sim.stepWorld(.05);
 assert.equal(b.sown[0],null);assert.equal(b.frostLoss?.[0],undefined);
 const lot=sim.groundLots.find(l=>l.kind===(id==='beans'?'food':'rawGrain')&&l.fx===b.x&&l.fz===b.z);
 assert.ok(lot,'real drop from this farm');close(lot.amount,want);
}
console.log('PASS FF3 read-only amounts match real harvested lots (8, 15.6, 7.8); frost consumed only at harvest, manual zero staff excludes delivery');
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
