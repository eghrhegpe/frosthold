// Audit the queries at the player's *actual* decision times, without prescribing the next move.
// One forward trajectory; only read-only GameAPI queries are added. No finish() verifier re-runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Arena,sha,arenaSourceMetadata} from './arena.mjs';
const read=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8');
const reqs=read('./fixtures/sol-low-seed11-decisions.jsonl').trim().split('\n').map(JSON.parse);
const before=JSON.parse(read('./fixtures/sol-low-seed11-original-baseline.json'));
const a=new Arena(),checkpoints=[],decisions=[];
const pure=(r)=>{
 const snap=a.snapshot.capture(),ret=a.handle(r);assert.ok(ret.ok,JSON.stringify(ret));
 assert.ok(a.snapshot.compare(snap,a.snapshot.capture()).equal,'query changed world: '+r.op);
 return ret;
};
for(const r of reqs){
 if(r.op==='finish')continue;
 if(r.action?.type==='clearCells'){
  const q=pure({op:'clearingQuote',tool:r.action.tool,cells:r.action.cells});
  decisions.push({priorTo:r.id,t:a.view().time,kind:'fell',wood:q.wood,cells:q.quotedCells,seasonCapacityLost:q.forageImpact.seasonCapacityLoss,remainingFoodLost:q.forageImpact.seasonRemainingLoss});
 }
 if(r.op==='sites'&&r.building==='farm'||r.op==='explain'&&r.target?.building==='farm'){
  const fields={};
  for(const type of ['farm','plot']){
   const [xyz]=pure({op:'sites',building:type,limit:1}).sites;
   const where=xyz?{x:xyz[0],z:xyz[1],rot:xyz[2]}:{};
   const b=pure({op:'explain',target:{building:type,...where}}).building;
   const c=b.farmCalendar;assert.ok(c,'missing '+type+' calendar');
   fields[type]={site:xyz,cost:b.cost,status:c.status,springSeconds:c.springSecondsRemaining,constructionLowerBound:c.timing.constructionWorkMinimumSeconds,sowLowerBound:c.timing.sowWorkMinimumSeconds,harvestLowerBound:c.earliestPossibleHarvestInSeconds,guaranteed:c.harvestWindow?.guaranteed??false};
  }
  decisions.push({priorTo:r.id,t:a.view().time,kind:'sow',fields});
 }
 if(r.op==='explain'&&r.target?.building==='watch'||r.action?.building==='watch'){
  const t=a.view().time,q=pure({op:'explain',target:{building:'watch',x:3,z:1,rot:0}}).building;
  assert.ok(q.watchForecast?.basis==='freshRaidAfterCompletion','missing watch prediction');
  decisions.push({priorTo:r.id,t,kind:'watch',forecast:q.watchForecast});
 }
 const res=a.handle(r);assert.ok(res.ok,JSON.stringify(res));
 if(r.op!=='advance')continue;
 const o=res.observation,p=before.checkpoints.find(x=>x.id===r.id),f=o.needs.foodOutlook,n=f.naturalTrend;
 // Remove only the fresh world instance ID and new additive receipt telemetry.
 const s=JSON.parse(JSON.stringify(a.snapshot.capture()));delete s.state.world.id;
 for(const row of s.runtime.timers.economyLedger)delete row.naturalReceipts;
 const h=sha(s);
 checkpoints.push({id:r.id,t:o.time,pop:o.population.count,health:o.population.health,resources:o.resources,unchangedObservedEconomy:sha([o.time,o.population.count,o.population.health,o.resources])===sha([p.t,p.pop,p.health,p.resources]),mechanicsDigestMatches:h===p.simulationSha256,mechanicsDigest:h,safe:f.safe,safeScope:f.safeScope,reserveHorizon:f.horizon,shortProjection:n});
}
if(process.argv.includes('--require-unchanged'))assert.ok(checkpoints.length===before.checkpoints.length&&checkpoints.every(x=>x.mechanicsDigestMatches&&x.unchangedObservedEconomy),'historical economy changed: investigate the source revision; never rewrite its baseline implicitly');
console.log(JSON.stringify({source:arenaSourceMetadata(),oldRef:before.source,normalizedCompared:'omit only state.world.id and new per-source receipt telemetry',actualManagementActions:a.actions.filter(x=>x.type!=='advance').length,checkpoints,decisions},null,2));
