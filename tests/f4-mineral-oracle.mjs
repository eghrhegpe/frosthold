// Native production callbacks + independent geology accounting. No challenge, time loop,
// synthetic geological deposits, or changes to release code. Run node build.mjs first.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {observeJob} from '../experiments/economy-accounting.mjs';

const seed=11,near=387,far=687;
let passed=0;
const layers={mine:{ledger:'oreLeft',cap:30,kind:'ore'},stonePit:{ledger:'pitLeft',cap:60,kind:'stone'}};
const observe=(sim,b,work=sim.p2.jobs[b.type].work)=>
  observeJob(sim,b.type,sim.p2.jobs[b.type],work,sim.villagers[0],b);
function completedAt(sim,type,x,z){
  // Only construction/funding and work scheduling are bypassed. Location must be legal.
  assert.equal(sim.canPlace(type,x,z,0),true);
  sim.seedBuild(type,x,z);
  return sim.buildings.at(-1);
}
for(const [type,{ledger,cap,kind}] of Object.entries(layers)){
  const {sim,api}=bootGame(seed,{search:'?new=1&seed=11&terrain=f4&size=44&tutorial=0'});
  const b=completedAt(sim,type,10,-10), tile=k=>sim.grid[k];
  const qty=k=>sim.resources[ledger]?.[k]??cap;
  assert.deepEqual([near,far].map(k=>[tile(k).wx,tile(k).wz]),[[13.5,-13.5],[5.5,-6.5]]);
  assert.ok([near,far].every(k=>tile(k).rockInitial>0));
  const territory=api.observe().territory;
  assert.equal(territory.terrainVersion,3);
  assert.deepEqual(Array.from(territory.owned,p=>Array.from(p)),[[-1,-1],[0,-1],[-1,0],[0,0]]);

  const valid=observe(sim,b);
  assert.deepEqual([qty(near),qty(far),valid.ok,valid.actual[kind]], [cap,cap-1,true,1]);
  assert.equal(valid.matched,true,type+': legal farther debit must match despite closer foreign rock');

  // A genuine native output + wrong debit is still theft, even if geology totals balance.
  const wrong=observe(sim,b,function(v,b){
    const ok=this.work(v,b);
    sim.resources[ledger][far]++;
    sim.resources[ledger][near]=qty(near)-1;
    return ok;
  });
  assert.deepEqual([wrong.ok,wrong.actual[kind],wrong.sourceOK,wrong.matched],[true,1,false,false]);
  delete sim.resources[ledger][near]; // undo injected fault before the next independent control
  // Genuine output with no geological debit must fail independently of the recipe.
  const missing=observe(sim,b,function(v,b){
    const ok=this.work(v,b);
    sim.resources[ledger][far]++;
    return ok;
  });
  assert.deepEqual([missing.ok,missing.actual[kind],missing.sourceOK,missing.matched],[true,1,false,false]);

  const before=[qty(near),qty(far)];
  const unlock=(tx,tz)=>api.execute({type:'unlockTerritory',tx,tz});
  assert.equal(unlock(1,-2).code,'notAdjacent');
  assert.equal(unlock(1,-1).ok,true);
  assert.ok(!api.observe().territory.owned.some(([x,z])=>x===1&&z===-2));
  assert.equal(unlock(1,-2).ok,true);
  assert.ok(api.observe().territory.owned.some(([x,z])=>x===1&&z===-2));
  const granted=observe(sim,b);
  assert.deepEqual([qty(near),qty(far),granted.actual[kind],granted.matched], [before[0]-1,before[1],1,true]);
  // Persist both the grant and geological balances; the first cold work cycle must
  // consume the newly reachable near source again, never reset either deposit.
  const saved=api.snapshot();
  assert.ok(saved.saved);
  const {sim:cold}=bootGame(seed,{nativeRaw:saved.raw});
  const restored=cold.buildings.find(o=>o.id===b.id&&o.type===type);
  assert.ok(restored);
  assert.deepEqual([cold.resources[ledger][near],cold.resources[ledger][far]], [qty(near),qty(far)]);
  const replay=observe(cold,restored);
  assert.deepEqual([replay.matched,cold.resources[ledger][near],cold.resources[ledger][far]], [true,qty(near)-1,qty(far)]);
  passed++;
  console.log('PASS F4 geology',type,'owned far 687, rejected foreign/missing debit, legal expansion and cold reload: near 387');
}
for(const [size,version,x,z,nearest] of [[22,1,-7,-10,70],[36,2,-14,-17,3]]){
  const {sim}=bootGame(seed,{search:'?new=1&seed=11&size='+size+'&tutorial=0'});
  const b=completedAt(sim,'mine',x,z);
  assert.equal(sim.terrainVersion,version);
  const r=observe(sim,b);
  assert.deepEqual([r.ok,r.matched,r.actual.ore,sim.resources.oreLeft[nearest]],[true,true,1,29]);
  passed++;
  console.log('PASS legacy geology',version,'nearest cell',nearest);
}
assert.equal(passed,4);
console.log('F4 MINERAL ORACLE SUMMARY: '+passed+'/4 passed');
