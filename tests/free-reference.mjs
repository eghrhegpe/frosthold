// The historical equipped fixture is an observation, not a frozen economic target.
// The old projection is kept byte-exact; current runs must supply complete real evidence.
import {sha256} from './t64-worker.mjs';

export const FREE_FIXTURE=Object.freeze({seed:719,ticks:21600,dt:.05,seconds:1080,initialPopulation:5,
 initialTools:20,initialStone:28});
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const natural=n=>Number.isInteger(n)&&n>=0;
const keys=(x,want)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===want.length&&want.every(k=>Object.hasOwn(x,k));
const stocks=['food','wood','stone','flour'];
const foodKinds=['grain','vegetable','protein','fruit','bread'];
const delivered=['food','rawGrain','flour','wood','stone'];
const projectionFields=['t','season',...stocks,'foodTypes','pop','buildings','deliveries','removedForest','clearedRock','roads','villagerStates'];

export function validFreeProjection(row){
 return !!(keys(row,projectionFields)&&row.t===FREE_FIXTURE.seconds&&row.season===0&&
 stocks.every(k=>nonnegative(row[k]))&&natural(row.pop)&&
 keys(row.foodTypes,foodKinds)&&foodKinds.every(k=>nonnegative(row.foodTypes[k]))&&
 Math.abs(foodKinds.reduce((n,k)=>n+row.foodTypes[k],0)-row.food)<=.04&& // independent display rounding, not simulation ledger tolerance
 keys(row.deliveries,delivered)&&delivered.every(k=>nonnegative(row.deliveries[k]))&&
 ['removedForest','clearedRock','roads'].every(k=>natural(row[k]))&&
 Array.isArray(row.buildings)&&row.buildings.length>0&&row.buildings.every(s=>typeof s==='string'&&/^[^:]+:(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(s))&&
 Array.isArray(row.villagerStates)&&row.villagerStates.length===row.pop&&row.villagerStates.every(s=>typeof s==='string'&&s.length>0));
}

export function freeReference(meta,bytes){
 if(!meta||meta.schema!==1||meta.kind!=='historical-equipped-free-reference'||
    !/^[0-9a-f]{40}$/.test(meta.referencePresentAt)||
    (meta.recordedSourceCommit!==null&&!/^[0-9a-f]{40}$/.test(meta.recordedSourceCommit))||
    meta.goldenSha256!==sha256(bytes)||meta.seed!==FREE_FIXTURE.seed||meta.ticks!==FREE_FIXTURE.ticks||
    meta.dt!==FREE_FIXTURE.dt||meta.initialFixture?.tools!==FREE_FIXTURE.initialTools||
    meta.initialFixture?.stone!==FREE_FIXTURE.initialStone)
  throw new Error('invalid or changed historical free-play reference; do not overwrite its evidence');
 const golden=JSON.parse(bytes.toString('utf8'));
 if(!validFreeProjection(golden))throw new Error('invalid historical free-play projection');
 return {meta,golden};
}

export function assessFreeRun(run,reference,compare,{strict=false,requireSurvival=false}={}){
 const issues=[];
 if(!run||run.seed!==FREE_FIXTURE.seed||run.ticks!==FREE_FIXTURE.ticks||run.boots!==1||
    !Number.isFinite(run.elapsed)||Math.abs(run.elapsed-FREE_FIXTURE.seconds)>1e-6)
  issues.push('incomplete/wrong seed, tick, boot or elapsed time');
 if(!validFreeProjection(run?.golden))issues.push('invalid current projection');
 const s=run?.survival;
 if(!s||s.initialPopulation!==FREE_FIXTURE.initialPopulation||!natural(s.minPopulation)||
    s.minPopulation>s.initialPopulation||s.minPopulation>run?.golden?.pop||
    !natural(s.dailyRequests)||s.dailyRequests<FREE_FIXTURE.ticks||
    !natural(s.unmetDailyRequests)||s.unmetDailyRequests>s.dailyRequests||
    !nonnegative(s.unmetFood)||(s.unmetDailyRequests===0&&s.unmetFood>1e-7)||(s.unmetDailyRequests>0&&s.unmetFood<=0)||!natural(s.emptyFoodTicks)||s.emptyFoodTicks>FREE_FIXTURE.ticks||
    !natural(s.emptyWinterFuelTicks)||s.emptyWinterFuelTicks>FREE_FIXTURE.ticks||
    !nonnegative(s.minFood)||!nonnegative(s.minFuel))
  issues.push('missing/invalid actual survival counters');
 if(typeof run?.invariantsClean!=='boolean'||!natural(run?.seen?.settlements))
  issues.push('missing invariant/settlement evidence');
 const complete=issues.length===0;
 const invariants=complete&&run.invariantsClean&&run.seen.settlements>0&&
  ['deliveriesDown','badState','stuck','jobOnRemoved','badPos','outOfRange','capBust','ledger','settlement'].every(k=>Object.hasOwn(run.seen,k)&&!run.seen[k]);
 // This pre-equipped scripted stress fixture has no fuel production and is not a survival strategy.
 // Ration failure is explicit, and becomes a hard rejection only in the independent survival check.
 // Empty winter fuel remains a diagnostic stock signal, not an assertion of heat delivery.
 const survival=complete&&s.minPopulation>=s.initialPopulation&&s.unmetDailyRequests===0&&s.unmetFood<=1e-7;
 const diffs=complete?compare(reference.golden,run.golden):[];
 const replay={referencePresentAt:reference.meta.referencePresentAt,recordedSourceCommit:reference.meta.recordedSourceCommit,
   goldenSha256:reference.meta.goldenSha256,strict,status:!complete?'unavailable':diffs.length?'different':'match',diffs};
 return {complete,issues,invariants,survival,requireSurvival,replay,ok:complete&&invariants&&(!requireSurvival||survival)&&(!strict||diffs.length===0)};
}


// Explicit same-source repeat: both executions must meet the current fixture contract,
// and their observed economics/food evidence must be exactly equal (no historical balance target).
export function assessFreeDeterminism(a,b,reference,compare){
 const first=assessFreeRun(a,reference,compare),second=assessFreeRun(b,reference,compare);
 const pick=r=>({seed:r.seed,ticks:r.ticks,boots:r.boots,golden:r.golden,survival:r.survival,seen:r.seen});
 const diffs=first.complete&&second.complete?compare(pick(a),pick(b)):[];
 return {ok:first.ok&&second.ok&&diffs.length===0,first,second,diffs};
}
