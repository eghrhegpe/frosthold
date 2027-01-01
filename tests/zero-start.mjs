// New-world stock and backwards-compatible native save contract; no grants in a new world.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let count=0;
const check=(label,fn)=>{fn();count++;console.log('PASS',label);};
for(const seed of [719,11,37])check('fresh '+seed+' no stone/tool grants, initial food/wood/fuel unchanged',()=>{
 const {api,sim}=bootGame(seed),r=api.observe();assert.equal(r.time,0);
 assert.deepEqual([r.resources.stone,r.tools.stock,r.resources.ore,r.resources.wood,r.resources.food,r.resources.firewood],[0,0,0,28,86,12]);
 assert.deepEqual([sim.deliveries.stone,sim.deliveries.tools,sim.deliveries.ore,sim.resources.toolWear],[0,0,0,0]);assert.equal(r.tools.mult,.65);
});
const fresh=bootGame(719);assert.ok(fresh.sim.save());const raw=JSON.parse(fresh.sim.savedRaw);
function loadWith(patch){let d=JSON.parse(JSON.stringify(raw));patch(d.resources);return bootGame(719,{nativeRaw:JSON.stringify(d)});}
check('old save explicit positive inventory preserved',()=>{
 const a=loadWith(r=>{r.stone=28;r.tools=20;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[28,20]);assert.ok(a.sim.save()&&a.sim.load());assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[28,20]);
});
check('old explicit zero stays zero on load, save, and re-open',()=>{
 const a=loadWith(r=>{r.stone=0;r.tools=0;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[0,0]);assert.ok(a.sim.save());const b=bootGame(719,{nativeRaw:a.sim.savedRaw});assert.deepEqual([b.sim.resources.stone,b.sim.resources.tools],[0,0]);
});
check('missing, null, and invalid old inventory fields do not produce resources',()=>{
 for(const modify of [r=>{delete r.tools;delete r.stone;},r=>{r.tools=null;r.stone=null;},r=>{r.tools='bad';r.stone='bad';},r=>{r.tools=-3;r.stone=-2;}]){
  const a=loadWith(modify);assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[0,0]);assert.equal(a.api.observe().tools.mult,.65);
  const before=JSON.stringify(a.api.observe().resources),site=a.api.sites('stoneHouse',1)[0];a.sim.p2.buildSequence.setEnabled(false);
  const receipt=a.api.execute({type:'build',building:'stoneHouse',x:site[0],z:site[1],rot:site[2]});assert.equal(receipt.ok,false);assert.equal(JSON.stringify(a.api.observe().resources),before);
 }
});
check('historical mill refund once, not a new-world bonus',()=>{
 const a=loadWith(r=>{delete r.stone;delete r.tools;r.millReadyAt=0;r.millOn=true;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.wood,a.sim.resources.tools],[8,48,0]);assert.ok(a.sim.save()&&a.sim.load());assert.deepEqual([a.sim.resources.stone,a.sim.resources.wood,a.sim.resources.tools],[8,48,0]);assert.equal(a.sim.resources.millReadyAt,undefined);
});
check('zero-tool/no-active-post observation does not mutate farm recursion cache',()=>{
 const {api,sim,snapshot}=bootGame(11);for(const b of sim.buildings)assert.ok(api.execute({type:'setActive',buildingId:b.id,active:false}).ok);
 const before=snapshot.capture();api.observe();api.explain();api.legalActions({sites:false});api.sites('gather',3);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
});
console.log('ZERO-START-CONTRACTS',count+'/'+count);
