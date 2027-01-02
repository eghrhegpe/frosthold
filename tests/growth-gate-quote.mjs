// Diagnostics contracts; the following speed-independent fixtures are NOT economy trials.
import assert from 'node:assert/strict';
import {Arena} from '../experiments/arena.mjs';
import {bootGame} from '../experiments/game-api.mjs';
const a=new Arena();assert.ok(a.handle({op:'init',seed:11}).ok);
function getA(){const before=a.snapshot.capture(),r=a.handle({op:'explain',target:{topic:'growth'}});assert.ok(r.ok);assert.ok(a.snapshot.compare(before,a.snapshot.capture()).equal);return r.growth}
assert.equal(getA().firstGate,'housing');
const {sim,api,snapshot}=bootGame(11,{tutorial:false,experimentPatch:`globalThis.__experimentProbe={foodOutlook,admissionPlan,naturalGrowthStatus,
 setup(){const h=hallBuilding();h.progress=1;h.stage='complete';h.occupants=5;resources.health=85},autumn(){seasonIndex=2;seasonTime=0}}`}),p=sim.experimentProbe;
p.setup();sim.seedBuild('house',...api.sites('house',1)[0]);
const read=f=>{sim.resources.food=f;const before=snapshot.capture(),g=api.explain({topic:'growth'}).growth;assert.ok(snapshot.compare(before,snapshot.capture()).equal);assert.equal(g.admissionPossibleNow,p.admissionPlan(1).count===1);assert.equal(g.timerEligible,p.naturalGrowthStatus()==='ready');return g};
const n=read(11.52);
assert.equal(n.firstGate,'food');assert.equal(n.timerStock.shortfall,8.48);assert.equal(n.settlement.cost,10);assert.equal(n.settlement.minimumBeforePayment,22);assert.equal(n.settlement.shortfall,10.48);
assert.equal(n.forecast.horizonSeconds,360);assert.equal(n.forecast.consumption,48);assert.equal(n.forecast.expectedHarvest,0);assert.equal(n.forecast.requiredBeforePaymentExclusive,58);
assert.equal(n.forecast.countsNaturalTrend,false);assert.equal(n.currentSettlementTrend.extrapolateBeyondWindow,false);
assert.equal(read(22).firstGate,'forecast');assert.equal(read(58).forecast.passes,false);assert.equal(read(58.00001).firstGate,'ready');
p.autumn();
for(let i=0;i<4;i++){sim.seedBuild('plot',...api.sites('plot',1)[0]);sim.buildings.at(-1).sown=[{id:'barley',heat:100}]}
const crops=read(21.9);assert.equal(crops.firstGate,'admission');assert.equal(crops.timerEligible,true);assert.equal(crops.settlement.passes,false);assert.ok(crops.forecast.expectedHarvest>0);assert.equal(read(22).admissionPossibleNow,true);
const cut=crops.forecast.requiredBeforePaymentExclusive;assert.ok(cut<22);assert.equal(read(cut-.001).forecast.passes,false);assert.equal(read(cut+.001).forecast.passes,true,'dated arrival inverse correctly predicts boundary');
const off=bootGame(11,{tutorial:false,variantPatch:s=>{s.policies.immigration.mode='off'}});const offRoot=off.snapshot.capture(),disabled=off.api.explain({topic:'growth'}).growth;
assert.equal(disabled.mode,'nonNatural');assert.equal(disabled.status.code,'modeDisabled');assert.equal(disabled.natural,null);assert.ok(off.snapshot.compare(offRoot,off.snapshot.capture()).equal);
sim.p2.people.setEnabled(true);const familyRoot=snapshot.capture(),fg=api.explain({topic:'growth'}).growth;
assert.equal(fg.mode,'family');assert.equal(fg.natural,null);assert.equal(fg.status.code,api.observe().population.growthBlock.code);assert.ok(snapshot.compare(familyRoot,snapshot.capture()).equal);
console.log('Growth quote: real strict blueprint + controlled eligibility chain, crossing cash and dated-harvest boundaries, queries read-only');
