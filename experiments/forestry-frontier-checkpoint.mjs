// Short actual GameSnapshot branch from current-rule t360 saved by the main
// experiment. This is a local research comparison, not a new year proof.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {bootGame} from './game-api.mjs';
import {snap} from './economy-accounting.mjs';
import {forestryResearchPatch,ARM_NAMES} from './forestry-frontier-patches.mjs';
const args=process.argv.slice(2),dir=args[0];
assert.ok(dir,'first argument: directory containing seed37.snapshot.json and seed37.native.json');
const seed=37,raw=fs.readFileSync(dir+'/seed37.native.json','utf8'),saved=JSON.parse(fs.readFileSync(dir+'/seed37.snapshot.json','utf8')),hash=x=>createHash('sha256').update(x).digest('hex');
const r=x=>Math.round(x*1e6)/1e6;
const branches=[];
for(const arm of ARM_NAMES){
 const {sim,api,snapshot}=bootGame(seed,{tutorial:false,nativeRaw:raw,sourcePatch:source=>forestryResearchPatch(arm,source)});
 const restore=snapshot.restore(saved);assert.ok(restore.ok,JSON.stringify(restore));
 const exact=snapshot.compare(saved,snapshot.capture());assert.ok(exact.equal,JSON.stringify(exact.differences?.slice(0,4)));
 const from=snap(sim),t0=sim.gameTime,yard=sim.buildings.find(b=>b.type==='lumber'),camp=sim.buildings.find(b=>b.type==='gather');
 const initialForage=sim.forageRangeStats(camp),initialPlan=sim.forestryPlan(yard,null,true),before=snapshot.capture();
 // Render/read-only previews don't advance the physical ledger.
 sim.forestryPlan(yard,null,true);sim.forageRangeStats(camp);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 const samples=[];let minFood=sim.resources.food,minHealth=sim.resources.health,minMature=initialPlan.mature,minPop=sim.villagers.length;
 for(let i=0;i<90;i++){
  assert.ok(api.advance(1).ok);minFood=Math.min(minFood,sim.resources.food);minHealth=Math.min(minHealth,sim.resources.health);minPop=Math.min(minPop,sim.villagers.length);
  const plan=sim.forestryPlan(yard,null,true);minMature=Math.min(minMature,plan.mature);
  if((i+1)%15===0){const ids=sim.treeRecords.filter(p=>Math.hypot(p.x-yard.x,p.z-yard.z)<4.8&&!sim.grid[p.cell].build&&!sim.grid[p.cell].road&&(!sim.removedTrees.has(p.id)||sim.saplingIds.has(p.id)||sim.stumps.has(p.id)));const counts=new Map();for(const p of ids)counts.set(p.cell,(counts.get(p.cell)||0)+1);samples.push({t:r(sim.gameTime),mature:plan.mature,established:ids.length,slotsMax:Math.max(0,...counts.values()),token:r(plan.tokens),wood:snap(sim).wood,food:r(sim.resources.food),quota:sim.forageRangeStats(camp)});}
 }
 assert.equal(minPop,5);
 const events=JSON.parse(JSON.stringify(sim.forestProbe.events));
 branches.push({arm,exactRestore:true,t0:r(t0),end:r(sim.gameTime),from,to:snap(sim),initialForage,finalForage:sim.forageRangeStats(camp),minFood:r(minFood),minHealth:r(minHealth),minMature,minPop,samples,events,claims:sim.forestProbe.claims});
}
console.log(JSON.stringify({kind:'forestry-frontier-common-checkpoint-not-golden',seed,snapshotSHA:hash(JSON.stringify(saved)),nativeSHA:hash(raw),branches},null,2));
