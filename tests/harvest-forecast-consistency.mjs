// Harvest lifecycle forecast consistency: a crop leaves b.sown before its
// physical lot reaches the depot. The forecast must keep counting that lot
// exactly once across ground -> carried -> deposited transitions, and must not
// count mill-bound, building-input, flour, or non-field lots as free food.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const patch='globalThis.__experimentProbe={fieldHarvestForecast,foodArrivalSchedule,foodOutlook,isEdibleLandedFoodLot,landedFoodLotArrivals};';
const h=bootGame(37,{tutorial:false,historicalFrontierFixture:true,experimentPatch:patch});
const {sim,api}=h,p=sim.experimentProbe;
const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
const read=()=>p.foodOutlook();
const schedule=()=>p.foodArrivalSchedule();
const fieldLots=()=>sim.groundLots.filter(l=>l.source==='plot'||l.source==='farm');
const totalArrivals=()=>schedule().arrivals.reduce((n,a)=>n+a.amount,0);
const snap=(fn)=>{const before=h.snapshot.capture(),v=fn();assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'forecast read must not mutate state');return v;};

// 1) Before harvest: nine ripe field beds are counted only as field arrivals.
assert.ok(api.advance(200).ok);
assert.equal(fieldLots().length,0);
const q0=snap(schedule),o0=snap(read);
assert.equal(q0.field.beds,9);assert.equal(q0.arrivals.filter(a=>a.kind==='lot').length,0);
close(o0.expectedEdible,72);close(totalArrivals(),72);close(o0.nextArrival,38);

// 2) Immediately after harvest: one bed leaves sown and becomes a ground lot.
//    Expected edible supply and arrival total must not dip.
assert.ok(api.advance(3).ok);
let ground=fieldLots();
assert.equal(ground.length,1);assert.equal(ground[0].worker?.carry||null,null);
const q1=snap(schedule),o1=snap(read);
assert.equal(q1.field.beds,8);assert.equal(q1.arrivals.filter(a=>a.kind==='lot').length,1);
const lotArr=q1.arrivals.find(a=>a.kind==='lot');
assert.equal(lotArr.lotId,ground[0].id);assert.equal(lotArr.source,'ground');close(lotArr.amount,8);close(lotArr.t,18);
assert.equal(o1.arrivals.filter(a=>a.lotId===ground[0].id).length,1,'lot must be counted exactly once');
close(o1.expectedEdible,72);close(totalArrivals(),72);assert.ok(o1.nextArrival<=18);
assert.ok(o1.minStock>0,'forecast must not show a false supply collapse at harvest');

// 3) Exclusion contract: mill-bound, building-input, non-field, flour, and zero lots
//    remain outside this targeted field-harvest fix.
const baseLot={source:'plot',kind:'rawGrain',foodKind:'grain',amount:8};
assert.equal(p.isEdibleLandedFoodLot(baseLot),true);
assert.equal(p.isEdibleLandedFoodLot({...baseLot,mill:{}}),false);
assert.equal(p.isEdibleLandedFoodLot({...baseLot,dest:{}}),false);
assert.equal(p.isEdibleLandedFoodLot({...baseLot,source:'gather'}),false);
assert.equal(p.isEdibleLandedFoodLot({...baseLot,kind:'flour',foodKind:'flour'}),false);
assert.equal(p.isEdibleLandedFoodLot({...baseLot,amount:0}),false);

// 4) Carried in transit: the same lot stays in groundLots but is flagged carried;
//    its ETA shortens while total forecast supply stays continuous.
let carried=null;
for(let i=0;i<40&&!carried;i++){
 assert.ok(api.advance(1).ok);
 carried=fieldLots().find(l=>l.worker?.carry&&l.worker?.lot===l);
}
assert.ok(carried,'expected a carried harvest lot');
const cid=carried.id;
const q2=snap(schedule),o2=snap(read);
const cArr=q2.arrivals.find(a=>a.kind==='lot'&&a.lotId===cid);
assert.equal(cArr.source,'carried');assert.ok(cArr.t<=6);
assert.equal(q2.arrivals.filter(a=>a.lotId===cid).length,1);
close(o2.expectedEdible,72);close(totalArrivals(),72);
assert.ok(o2.nextArrival<=6);

// 5) Deposited at depot: the lot disappears, stock rises by the batch, and the
//    forecast total falls by the same batch; food + expected supply is continuous
//    (only normal consumption between ticks may reduce it slightly).
const beforeFood=sim.resources.food,beforeExp=o2.expectedEdible,beforeEnd=o2.projectedEndStock;
let deposited=false;
for(let i=0;i<12&&!deposited;i++){
 assert.ok(api.advance(1).ok);
 deposited=!fieldLots().some(l=>l.id===cid)&&sim.resources.food>beforeFood+4;
}
assert.ok(deposited,'expected carried lot to be deposited');
const q3=snap(schedule),o3=snap(read);
assert.equal(q3.arrivals.filter(a=>a.lotId===cid).length,0);
assert.ok(o3.expectedEdible<beforeExp-4);
const foodJump=sim.resources.food-beforeFood, supplyDrop=beforeExp-o3.expectedEdible;
assert.ok(foodJump>4&&supplyDrop>4);
close(foodJump,supplyDrop,0.5);
close((sim.resources.food+o3.expectedEdible)-(beforeFood+beforeExp),0,0.5);
assert.ok(Math.abs(o3.projectedEndStock-beforeEnd)<0.5,'projected end stock should not jump on deposit');
assert.ok(o3.minStock>0);
console.log('PASS harvest forecast consistency: pre-harvest 9 beds/72 -> ground 8+lot8/72 -> carried lot ETA 6 -> deposited stock+8 & forecast-8; exclusions and read purity verified');
