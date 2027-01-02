// Harvest lifecycle forecast consistency: a crop leaves b.sown before its
// physical lot reaches the depot. The forecast must keep counting that lot
// exactly once across ground -> carried -> dropped -> deposited transitions,
// reuse the real field-yield function, and expose a nextHarvest value that is
// always a field harvest rather than an already-harvested ground lot.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const patch='globalThis.__experimentProbe={fieldHarvestForecast,foodArrivalSchedule,foodOutlook,isEdibleLandedFoodLot,landedFoodLotArrivals,landedFoodLotState,groundLots,fieldYieldRawAmount,fieldGroup,foodCap};';
const close=(a,b,tol=1e-6,msg='')=>assert.ok(Math.abs(a-b)<=tol,`${msg}${a} != ${b}`);
const fresh=()=>bootGame(37,{tutorial:false,historicalFrontierFixture:true,experimentPatch:patch});
const fieldLots=(sim)=>sim.groundLots.filter(l=>l.source==='plot'||l.source==='farm');

// A. Lifecycle: field -> ground lot -> carried -> deposited, with no false
//    supply collapse and exactly one forecast arrival per physical batch.
{
 const h=fresh(),{sim,api}=h,p=sim.experimentProbe;
 const schedule=()=>p.foodArrivalSchedule();
 const read=()=>p.foodOutlook();
 const totalArrivals=()=>schedule().arrivals.reduce((n,a)=>n+a.amount,0);
 const snap=(fn)=>{const before=h.snapshot.capture(),v=fn();assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'forecast read must not mutate state');return v;};

 assert.ok(api.advance(200).ok);
 assert.equal(fieldLots(sim).length,0);
 const q0=snap(schedule),o0=snap(read);
 assert.equal(q0.field.beds,9);assert.equal(q0.arrivals.filter(a=>a.kind==='lot').length,0);
 close(o0.expectedEdible,72);close(totalArrivals(),72);close(o0.nextArrival,38);

 assert.ok(api.advance(3).ok);
 let ground=fieldLots(sim);
 assert.equal(ground.length,1);assert.equal(ground[0].worker?.carry||null,null);
 const q1=snap(schedule),o1=snap(read);
 assert.equal(q1.field.beds,8);assert.equal(q1.arrivals.filter(a=>a.kind==='lot').length,1);
 const lotArr=q1.arrivals.find(a=>a.kind==='lot');
 assert.equal(lotArr.lotId,ground[0].id);assert.equal(lotArr.source,'ground');close(lotArr.amount,8);close(lotArr.t,18);
 const firstFieldArr=q1.arrivals.find(a=>a.kind==='field');
 assert.ok(firstFieldArr&&firstFieldArr.harvestEta>0);
 assert.ok(q1.arrivals[0].kind==='lot'&&q1.arrivals[0].harvestEta===0,'fixture must put the already-harvested lot before the next field harvest');
 const apiO1=snap(()=>api.observe().needs.foodOutlook);
 assert.equal(apiO1.safeScope,'stockSownAndLandedFoodOnly');assert.equal(apiO1.includesLandedFood,true);
 close(apiO1.nextArrival,18);
 close(apiO1.nextHarvest,firstFieldArr.harvestEta,1e-6,'nextHarvest must come from field arrivals, not arrivals[0]');
 assert.ok(apiO1.nextHarvest>0,'nextHarvest must not report 0 for an already-harvested lot');
 assert.equal(o1.arrivals.filter(a=>a.lotId===ground[0].id).length,1,'lot must be counted exactly once');
 close(o1.expectedEdible,72);close(totalArrivals(),72);
 assert.ok(o1.minStock>0,'forecast must not show a false supply collapse at harvest');

 let carried=null;
 for(let i=0;i<40&&!carried;i++){
  assert.ok(api.advance(1).ok);
  carried=fieldLots(sim).find(l=>l.worker?.carry&&l.worker?.lot===l);
 }
 assert.ok(carried,'expected a carried harvest lot');
 const cid=carried.id;
 const q2=snap(schedule),o2=snap(read);
 const cArr=q2.arrivals.find(a=>a.kind==='lot'&&a.lotId===cid);
 assert.equal(cArr.source,'carried');assert.equal(cArr.lotState,'carried');assert.ok(cArr.t<=6);
 assert.equal(cArr.etaBasis,'heuristicStateAllowance');assert.equal(cArr.estimated,true);
 assert.equal(q2.arrivals.filter(a=>a.lotId===cid).length,1);
 close(o2.expectedEdible,72);close(totalArrivals(),72);
 assert.ok(o2.nextArrival<=6);

 const beforeFood=sim.resources.food,beforeExp=o2.expectedEdible,beforeEnd=o2.projectedEndStock;
 let deposited=false;
 for(let i=0;i<12&&!deposited;i++){
  assert.ok(api.advance(1).ok);
  deposited=!fieldLots(sim).some(l=>l.id===cid)&&sim.resources.food>beforeFood+4;
 }
 assert.ok(deposited,'expected carried lot to be deposited');
 const q3=snap(schedule),o3=snap(read);
 assert.equal(q3.arrivals.filter(a=>a.lotId===cid).length,0);
 assert.ok(o3.expectedEdible<beforeExp-4);
 const foodJump=sim.resources.food-beforeFood,supplyDrop=beforeExp-o3.expectedEdible;
 close(foodJump,supplyDrop,0.5);
 close((sim.resources.food+o3.expectedEdible)-(beforeFood+beforeExp),0,0.5);
 assert.ok(Math.abs(o3.projectedEndStock-beforeEnd)<0.5,'projected end stock should not jump on deposit');
 assert.ok(o3.minStock>0);
}

// B. Field-yield contract: beans + irrigation + fertile soil must use
//    fieldYieldRawAmount (8 + 4 irrigation + 1 soil = 13), not def.yield.
{
 const h=fresh(),{sim,api}=h,p=sim.experimentProbe;
 assert.ok(api.advance(200).ok);
 const plots=sim.buildings.filter(b=>b.type==='plot');
 const worker=sim.villagers.find(v=>v.job?.type==='plot'&&v.state==='working');
 assert.ok(worker&&plots.includes(worker.job),'expected an active plot worker');
 const target=worker.job,head=p.fieldGroup(target)[0]||target;
 for(const b of plots)b.sown=(b===target?[{id:'beans',heat:72,irrigated:true,batchId:909001}]:[]);
 head.soilState='fertile';head.soilYear=0;
 const crop=target.sown[0];
 const expectedRaw=p.fieldYieldRawAmount(target,crop);
 close(expectedRaw,13,1e-6,'beans base 8 + irrigation 4 + soil 1');
 const q=p.fieldHarvestForecast();
 assert.equal(q.beds,1);close(q.ready,13);close(q.items[0].raw,13);assert.equal(q.items[0].foodKind,'vegetable');
 const beforeExp=p.foodOutlook().expectedEdible;
 let lot=null;
 for(let i=0;i<100&&!lot;i++){
  assert.ok(api.advance(.25).ok);
  lot=fieldLots(sim)[0]||null;
 }
 assert.ok(lot,'expected beans harvest to create a field lot');
 assert.equal(lot.source,'plot');assert.equal(lot.kind,'food');assert.equal(lot.foodKind,'vegetable');
 close(lot.amount,expectedRaw,1e-6,'actual harvest must match forecasted fieldYieldRawAmount');
 const arrivals=p.foodArrivalSchedule().arrivals.filter(a=>a.lotId===lot.id);
 assert.equal(arrivals.length,1);close(arrivals[0].amount,expectedRaw);
 const o=p.foodOutlook();
 assert.equal(o.arrivals.filter(a=>a.kind==='field').length,0);
 close(o.expectedEdible,beforeExp,1,'forecast total stays continuous from field to landed lot');
}

// C. Landed-lot state classification: far-away unclaimed lots keep the
//    documented heuristic allowance (18s), and claimed/carried/blocked states
//    are counted exactly once with state-appropriate ETAs.
{
 const h=fresh(),{sim,api}=h,p=sim.experimentProbe;
 sim.groundLots.splice(0,sim.groundLots.length);
 const lot={id:909002,kind:'rawGrain',foodKind:'grain',source:'plot',amount:8,x:-12,z:12,since:sim.gameTime-2};
 sim.groundLots.push(lot);
 const one=()=>p.landedFoodLotArrivals().filter(a=>a.lotId===lot.id);
 let a=one();assert.equal(a.length,1);
 assert.equal(a[0].lotState,'unclaimed');assert.equal(a[0].source,'ground');close(a[0].t,18);
 assert.equal(a[0].etaBasis,'heuristicStateAllowance');assert.equal(a[0].estimated,true);close(a[0].maturityEta,0);close(a[0].harvestEta,0);
 assert.equal(p.landedFoodLotState(lot),'unclaimed');
 let o=api.observe().needs.foodOutlook;
 close(o.expectedEdible,8);assert.equal(o.nextHarvest,null);close(o.nextArrival,18);
 assert.equal(o.safeScope,'stockSownAndLandedFoodOnly');assert.equal(o.includesLandedFood,true);

 const w=sim.villagers[0];
 w.lot=lot;lot.worker=w;w.carry=null;w.carryAmount=0;
 delete w.blockedHaulSince;
 assert.equal(p.landedFoodLotState(lot),'claimed');
 a=one();assert.equal(a.length,1);assert.equal(a[0].lotState,'claimed');assert.equal(a[0].source,'ground');close(a[0].t,18);
 close(p.foodOutlook().expectedEdible,8);

 w.carry='rawGrain';w.carryAmount=8;
 assert.equal(p.landedFoodLotState(lot),'carried');
 a=one();assert.equal(a.length,1);assert.equal(a[0].lotState,'carried');assert.equal(a[0].source,'carried');close(a[0].t,6);
 close(p.foodOutlook().expectedEdible,8);

 w.blockedHaulSince=sim.gameTime;
 assert.equal(p.landedFoodLotState(lot),'blocked');
 a=one();assert.equal(a.length,1);assert.equal(a[0].lotState,'blocked');assert.equal(a[0].source,'carried');close(a[0].t,18);
 close(p.foodOutlook().expectedEdible,8);
}

// D. Blocked haul in the real villager AI: after 20s the carrying villager
//    drops the lot back to an unclaimed ground lot; the forecast follows the
//    lot through carried(6s) -> blocked(18s) -> unclaimed(18s) without drift.
{
 const h=bootGame(11,{tutorial:false,experimentPatch:patch}),{sim,api}=h,p=sim.experimentProbe;
 const at=(x,z)=>sim.grid[z*sim.GRID_W+x];
 const open=t=>t&&!t.build&&!t.road&&!['rock','water'].includes(t.type);
 const center=sim.grid.find(t=>open(t)&&Math.hypot(t.wx,t.wz)>7&&[[1,0],[-1,0],[0,1],[0,-1]].every(([dx,dz])=>open(at(t.x+dx,t.z+dz))));
 assert.ok(center,'expected an open far cell for blocked haul fixture');
 const v=sim.villagers[0];
 sim.releaseVillager(v);v.x=center.wx;v.z=center.wz;
 const lot={id:909003,kind:'rawGrain',foodKind:'grain',source:'plot',amount:8,x:center.wx,z:center.wz,since:sim.gameTime-2};
 sim.groundLots.push(lot);
 assert.ok(sim.reserveLot(v,lot,null));
 for(let i=0;i<20&&v.state!=='return';i++)assert.ok(api.advance(.1).ok);
 assert.equal(v.state,'return');assert.equal(v.carry,'rawGrain');
 let a=p.landedFoodLotArrivals().filter(x=>x.lotId===lot.id);
 assert.equal(a.length,1);assert.equal(a[0].lotState,'carried');assert.equal(a[0].source,'carried');close(a[0].t,6);
 for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
  const t=at(center.x+dx,center.z+dz);sim.seedBuild('well',t.wx,t.wz);
 }
 for(let i=0;i<30&&!Number.isFinite(v.blockedHaulSince);i++)assert.ok(api.advance(.1).ok);
 assert.ok(Number.isFinite(v.blockedHaulSince),'expected haul to be blocked');
 assert.equal(p.landedFoodLotState(lot),'blocked');
 a=p.landedFoodLotArrivals().filter(x=>x.lotId===lot.id);
 assert.equal(a.length,1);assert.equal(a[0].lotState,'blocked');assert.equal(a[0].source,'carried');close(a[0].t,18);

 assert.ok(api.advance(19).ok);
 assert.equal(v.state,'return');assert.equal(p.landedFoodLotState(lot),'blocked');
 assert.ok(api.advance(2).ok);
 assert.equal(v.lot,null,'blocked cargo should be released after the 20s timeout');
 assert.ok(!lot.worker,'dropped lot should have no worker');
 assert.equal(p.landedFoodLotState(lot),'unclaimed');
 assert.ok(sim.groundLots.includes(lot));close(lot.amount,8);
 a=p.landedFoodLotArrivals().filter(x=>x.lotId===lot.id);
 assert.equal(a.length,1);assert.equal(a[0].lotState,'unclaimed');assert.equal(a[0].source,'ground');close(a[0].t,18);
 close(p.foodOutlook().expectedEdible,8);
}

// E. Partial delivery: if storage has room for only 1 of 8 raw grain, 1 is
//    deposited and 7 stay in the same lot; the forecast counts the remaining 7
//    once and food + expected food is continuous. After consuming 1 and
//    finishing the lot, the last 6 are deposited with the same continuity.
{
 const h=fresh(),{sim,api}=h,p=sim.experimentProbe;
 sim.groundLots.splice(0,sim.groundLots.length);
 const cap=p.foodCap();
 sim.resources.foodTypes={grain:0,vegetable:cap-1,protein:0,fruit:0,bread:0};
 const v=sim.villagers[0];sim.releaseVillager(v);
 const lot={id:909004,kind:'rawGrain',foodKind:'grain',source:'plot',amount:8,x:v.x,z:v.z,since:sim.gameTime-2};
 sim.groundLots.push(lot);
 const lift=()=>{v.lot=lot;lot.worker=v;v.carry='rawGrain';v.carryAmount=lot.amount;};
 lift();
 const o0=p.foodOutlook();
 close(sim.resources.food,cap-1);close(o0.expectedEdible,8);close(sim.resources.food+o0.expectedEdible,cap+7);
 sim.finishLot(v);
 assert.equal(lot.amount,7);assert.ok(!lot.worker);assert.equal(p.landedFoodLotState(lot),'unclaimed');
 assert.equal(sim.resources.foodTypes.grain,1);close(sim.resources.food,cap);
 let a=p.landedFoodLotArrivals().filter(x=>x.lotId===lot.id);
 assert.equal(a.length,1);close(a[0].amount,7);assert.equal(a[0].lotState,'unclaimed');close(a[0].t,18);
 const o1=p.foodOutlook();
 close(o1.expectedEdible,7);assert.equal(o1.landedLots,1);
 close(sim.resources.food+o1.expectedEdible,cap+7);
 assert.equal(o1.arrivals.filter(x=>x.lotId===lot.id).length,1);
 assert.ok(sim.groundLots.includes(lot));

 sim.p2.food.consume(1);
 close(sim.resources.food,cap-1);
 const baseline=sim.resources.food+p.foodOutlook().expectedEdible;
 lift();
 sim.finishLot(v);
 assert.equal(lot.amount,6);assert.ok(!lot.worker);assert.equal(p.landedFoodLotState(lot),'unclaimed');
 assert.equal(sim.resources.foodTypes.grain,2);close(sim.resources.food,cap);
 a=p.landedFoodLotArrivals().filter(x=>x.lotId===lot.id);
 assert.equal(a.length,1);close(a[0].amount,6);close(a[0].t,18);
 const o2=p.foodOutlook();
 close(o2.expectedEdible,6);assert.equal(o2.landedLots,1);
 close(sim.resources.food+o2.expectedEdible,baseline);
 assert.equal(o2.arrivals.filter(x=>x.lotId===lot.id).length,1);
 assert.ok(sim.groundLots.includes(lot));
}

// F. Exclusion contract: mill-bound, building-input, non-field, flour, and
//    zero lots remain outside this targeted field-harvest fix; edible food
//    lots (rawGrain or non-flour food) from plot/farm are accepted.
{
 const {sim}=fresh();const isEdible=sim.experimentProbe.isEdibleLandedFoodLot;
 const baseLot={source:'plot',kind:'rawGrain',foodKind:'grain',amount:8};
 assert.equal(isEdible(baseLot),true);
 assert.equal(isEdible({...baseLot,kind:'food',foodKind:'vegetable'}),true);
 assert.equal(isEdible({...baseLot,kind:'food',foodKind:'flour'}),false);
 assert.equal(isEdible({...baseLot,kind:'flour',foodKind:'flour'}),false);
 assert.equal(isEdible({...baseLot,mill:{}}),false);
 assert.equal(isEdible({...baseLot,dest:{}}),false);
 assert.equal(isEdible({...baseLot,source:'gather'}),false);
 assert.equal(isEdible({...baseLot,amount:0}),false);
}

console.log('PASS harvest forecast consistency: lifecycle 9 beds/72 -> ground lot -> carried ETA 6 -> deposit; beans+irrigation+soil 13; landed states; blocked re-drop 20s; partial deposit; nextHarvest field-only; exclusions and read purity verified');
