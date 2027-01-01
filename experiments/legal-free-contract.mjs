// Current legal strategy's explicitly chosen modest goal, not a population maximum or a historical golden.
export const DEFAULT_POLICY=Object.freeze({sustainable:true,targetPopulation:8,houseMinFood:85,granaryUtil:.78,maxPlots:18,fieldCoverageTrigger:1200});
const finite=n=>Number.isFinite(n)&&n>=0;
export function assessLegalStrategy(r){
 const y=r?.fullYears,initial=r?.initial,end=r?.end;
 const structure=!!(r?.schema===1&&/^[0-9a-f]{64}$/.test(r.sourceSha256)&&finite(r.actualWallSeconds)&&r.actualWallSeconds>0&&[3,5].includes(r.years)&&r.target===DEFAULT_POLICY.targetPopulation&&r.world?.seed===r.seed&&
  r.world.width===22&&r.world.height===22&&r.horizon===r.years*360&&r.executedSeconds===r.horizon&&r.actualTicks===r.horizon/.05&&
  initial?.time===0&&initial.pop===5&&initial.stone===0&&initial.tools===0&&initial.ore===0&&initial.wood===28&&initial.food===86&&initial.fuel===12&&
  end?.time===r.horizon&&Array.isArray(y)&&y.length===r.years&&y.every((v,i)=>v.year===i+1&&v.complete&&Math.abs(v.seconds-360)<1e-5&&
  v.periods.join(',')==='0,1,2,3'&&Math.abs(v.closure)<1e-5&&
  [v.foodShortfallSeconds,v.heatShortfallSeconds,v.minPopulation,v.minFood,v.minHealth,v.heatDemand,v.heatBurn].every(finite))&&
  Array.isArray(r.advances)&&r.advances.length===r.horizon/5&&r.advances.every((a,i)=>a.time===(i+1)*5&&a.seconds===5&&a.result?.advanced===5&&a.result?.time===a.time)&&
  Array.isArray(r.actions)&&r.actions.length>0&&r.actions.every(a=>a.ok===true&&a.receipt?.ok===true)&&
  Array.isArray(r.events)&&r.events.length>0&&r.events.every((e,i)=>e.id===i+1&&finite(e.t)&&e.t<=r.horizon&&
    (i===0||e.t>=r.events[i-1].t))&&
  [initial,end].every(o=>o.physical&&Object.values(o.physical).every(finite)&&o.trees&&Object.values(o.trees).every(finite)&&
    o.wildlife?.mode==='herds'&&o.wildlife.ledger&&Array.isArray(o.wildlife.herds)&&
    Object.values(o.wildlife.ledger).every(finite)&&
    o.wildlife.herds.reduce((n,h)=>n+h.population,0)===o.wildlife.ledger.initialPopulation+o.wildlife.ledger.births-o.wildlife.ledger.deaths-o.wildlife.ledger.harvests)&&
  r.recipeFailures===0&&r.eventContinuity===true&&r.deliveryMonotonic===true);
 const survival=structure&&y.every(v=>v.foodShortfallSeconds<1e-7&&v.heatShortfallSeconds<1e-7&&v.minPopulation>=5&&v.minHealth>=80&&finite(v.foodRequested?.daily)&&finite(v.consumed?.daily)&&
  Math.abs(v.foodRequested.daily-v.consumed.daily)<1e-5&&Math.abs(v.heatDemand-v.heatBurn)<1e-5)&&
  !r.events.some(e=>e.type==='villager_left');
 const industry=structure&&finite(r.firstTool)&&r.firstTool<=r.horizon&&(end.delivery.tools||0)>0;
 const targetYear=structure&&y.at(-1).minPopulation>=r.target;
 return {structure,survival,industry,targetYear,ok:structure&&survival&&industry&&targetYear};
}
