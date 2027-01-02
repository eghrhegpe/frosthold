// Historical stocked-world experiment; planner receives only public GameAPI.
// Keep the original fixture contract. This is not a current zero-stock growth entry.
// Measurement uses the existing read-only labor/economy ledger, separate from decisions.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {snap} from './economy-accounting.mjs';
import {makeAgent} from './adaptive-village-policy.mjs';
import {assessLegalStrategy,DEFAULT_POLICY} from './legal-free-contract.mjs';
import {withDesignPreference,DESIGN_PROFILES} from './design-preference-ai.mjs';

const args=process.argv.slice(2),param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const seed=Number(param('seed')??37),years=Number(param('years')??5),out=param('out'),profile=param('profile')??'neutral';
if(!DESIGN_PROFILES[profile])throw new Error('unknown design profile: '+profile);
assert.ok(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff&&[3,5].includes(years),'one seed, three or five years only');
const horizon=years*360, target=DEFAULT_POLICY.targetPopulation;
if(args.includes('--plan')){
 console.log('LEGAL FREE PLAN '+JSON.stringify({seed,years,horizon,decisionSeconds:15,sampleSeconds:5,policy:DEFAULT_POLICY,profile,initial:'historical stocked 22x22: wood=28, food=86, householdFuel=12; no extra grants',role:'historical-scenario-only',currentGrowthCommand:'npm run experiment:growth',targetLastFullYear:target,source:'public GameAPI, separate actual ledger'}));process.exit(0);
}
console.error('HISTORICAL STOCKED WORLD: this original receipt requires the old 22x22 fixture. For exact reproduction use its source commit (docs/legal-free-strategy.md); for current growth use npm run experiment:growth.');
const t0=performance.now(),ledger=makeLaborLedger(),{api:rawApi,sim,worldSeed}=bootGame(seed,{ledger,tutorial:false});
const api=profile==='neutral'?rawApi:withDesignPreference(rawApi,DESIGN_PROFILES[profile]);
const initial=api.observe();
assert.equal(worldSeed,seed);assert.equal(initial.time,0);assert.equal(api.challenge.active,false);
assert.deepEqual({stone:initial.resources.stone,tools:initial.tools.stock,ore:initial.resources.ore,wood:initial.resources.wood,
 food:initial.resources.food,fuel:initial.firewood.housingStock,pop:initial.population.count},{stone:0,tools:0,ore:0,wood:28,food:86,fuel:12,pop:5});
assert.equal(sim.deliveries.stone,0);assert.equal(sim.deliveries.tools,0);assert.equal(sim.deliveries.ore,0);
const root=api.snapshot();assert.ok(root.saved&&root.raw);const rootSave=JSON.parse(root.raw);
assert.equal(rootSave.world.seed,seed);assert.equal(rootSave.world.width,22);assert.equal(rootSave.world.height,22);assert.ok(!rootSave.challenge);
const sourceSha256=crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex');
const agent=makeAgent(api,DEFAULT_POLICY,horizon);
const samples=[],nativeEvents=[],advances=[],eventIds=new Set();
let lastEvent=0,continuity=true,deliveries={...sim.deliveries},deliveryMonotonic=true;
function collect(){
 for(const e of sim.resources.eventLog||[]){
  if(eventIds.has(e.id))continue;
  if(!Number.isInteger(e.id)||e.id!==lastEvent+1)continuity=false;
  lastEvent=e.id;eventIds.add(e.id);nativeEvents.push(structuredClone(e));
 }
 for(const [k,v] of Object.entries(sim.deliveries)){if(!Number.isFinite(v)||v+1e-7<(deliveries[k]||0))deliveryMonotonic=false;}
 deliveries={...sim.deliveries};
}
function sample(label){
 const o=api.observe();collect();
 const values={label,time:o.time,year:o.year,season:o.seasonIndex,pop:o.population.count,cap:o.population.cap,
  health:o.population.health,food:o.resources.food,wood:o.resources.wood,stone:o.resources.stone,ore:o.resources.ore,
  tools:o.tools.stock,fuel:o.firewood.housingStock,fuelTarget:o.firewood.winterTarget,
  grain:o.resources.grain,storage:o.storage.utilization,idle:o.labor.idle,physical:snap(sim),delivery:{...sim.deliveries},
  trees:{mature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size},
  wildlife:o.wildlife,plots:o.buildings.filter(b=>b.type==='plot').length,
  buildings:o.buildings.filter(b=>b.type!=='plot').map(b=>({id:b.id,type:b.type,progress:b.progress,active:b.active,priority:b.priority,x:b.x,z:b.z}))};
 samples.push(values);return values;
}
sample('fresh');console.log('LEGAL FREE START',JSON.stringify({seed,years,initial:samples[0],policy:DEFAULT_POLICY}));
let executedSeconds=0;
while(executedSeconds<horizon){
 agent.step();collect();
 for(let i=0;i<3&&executedSeconds<horizon;i++){
  const step=Math.min(5,horizon-executedSeconds),a=api.advance(step);assert.ok(a.ok,JSON.stringify(a));assert.equal(a.result.advanced,step);
  executedSeconds+=step;assert.equal(api.observe().time,executedSeconds);advances.push({time:executedSeconds,seconds:step,result:a.result});
  const checkpoint=sample(executedSeconds%360===0?'year':'sample');
  if(executedSeconds===30||executedSeconds%360===0)console.log('LEGAL FREE CHECKPOINT',JSON.stringify(checkpoint));
 }
}
const end=samples.at(-1),measurement=ledger.result();
const raw=api.snapshot();assert.ok(raw.saved&&raw.raw);
const finalSave=JSON.parse(raw.raw);
const receipt={schema:1,seed,designProfile:profile,world:{seed:rootSave.world.seed,width:rootSave.world.width,height:rootSave.world.height},
 sourceSha256,years,horizon,executedSeconds,initial:samples[0],end,actualTicks:measurement.periods.reduce((x,p)=>x+p.ticks,0),
 fullYears:measurement.years.map(y=>({...y,minPopulation:Math.min(...measurement.periods.filter(p=>p.year===y.year).map(p=>p.minPopulation)),
   minFood:Math.min(...measurement.periods.filter(p=>p.year===y.year).map(p=>p.minFood)),
   minHealth:Math.min(...measurement.periods.filter(p=>p.year===y.year).map(p=>p.minHealth))})),
 recipeFailures:measurement.periods.reduce((x,p)=>x+p.recipeFailures,0),eventContinuity:continuity,deliveryMonotonic,
 firstTool:measurement.events.find(e=>e.type==='delivery'&&(e.deliveryDelta?.tools||0)>0)?.t??null,
 actions:agent.log,notes:agent.notes,advances,events:nativeEvents,target,actualWallSeconds:(performance.now()-t0)/1000};
if(profile!=='neutral')receipt.designRankings=api.preferenceLog||[];
receipt.assessment=assessLegalStrategy(receipt);
if(out)fs.writeFileSync(out,JSON.stringify({receipt,samples,measurement,initialSave:rootSave,finalSave},null,2)+'\n');
console.log('LEGAL FREE RESULT', JSON.stringify(receipt));
if(!receipt.assessment.ok)process.exitCode=1;
