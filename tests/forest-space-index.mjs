// Native spatial index correctness contracts. The expected order comes from
// the original full-tree stable-sort algorithm, not the spatial buckets.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const oracle=`
function scanForestReference(b){
 return treePositions.map((p,i)=>({i,d:Math.hypot(p.x-b.x,p.z-b.z)}))
   .filter(p=>p.d<=FOREST_FOOD_RADIUS).sort((a,b)=>a.d-b.d).map(p=>p.i)
  .filter(i=>!removedForest.has(i)&&!grid[treePositions[i].cell].build);
}
globalThis.__experimentProbe={reference:scanForestReference,index:forestFoodBuckets,growForest,repackTreeRenderSlots,forestLand,radius:FOREST_FOOD_RADIUS};
`;
const boot=(seed,options={})=>bootGame(seed,{tutorial:false,...options,experimentPatch:oracle});
const eq=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const check=(sim,b)=>eq(sim.forestTrees(b),sim.experimentProbe.reference(b));
{
 for(const [seed,size] of [[11,22],[37,36]]){
  const {sim,snapshot}=boot(seed,{search:'?new=1&seed='+seed+'&size='+size+'&tutorial=0'});
  const before=snapshot.capture(),idx=sim.experimentProbe.index();
  // Check every cell, with fractional and edge queries in addition to the
  // integer coordinates used in the actual building placement scan.
  for(const t of sim.grid){check(sim,{x:t.wx,z:t.wz});check(sim,{x:Math.round(t.wx),z:Math.round(t.wz)});}
  for(const p of [{x:-size,z:0},{x:size,z:0},{x:1.123,z:3.456},{x:Number.MAX_SAFE_INTEGER,z:0},{x:NaN,z:2}])check(sim,p);
  assert.equal(sim.experimentProbe.index(),idx);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 }
 console.log('PASS FSI1 all exact 22/36 cell and placement rows, fractional and extreme queries, one lazy index');
}
{
 const {sim}=boot(37);
 assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);
 const trees=raw.trees.filter(t=>t.state==='mature'&&!sim.grid[t.cell].build).slice(0,4);
 assert.equal(trees.length,4);
 // Explicit old-save mechanism fixture: coordinates may disagree with the
 // recorded physical cell, and exact-distance ties must preserve dense IDs.
 const R=boot(37).sim.experimentProbe.radius;
 for(const [i,p] of trees.entries()){
  p.x=i===0?-R:i===1?R:i===2?R+1e-12:31;
  p.z=i===3?32:0;
 }
 raw.trees.reverse(); // loader has always normalized historical record order
 const w=boot(37,{nativeRaw:JSON.stringify(raw)}),b={x:0,z:0};
 check(w.sim,b);check(w.sim,{x:31,z:32});
 const ids=w.sim.forestTrees(b);
 assert.ok(ids.includes(trees[0].id)&&ids.includes(trees[1].id)&&!ids.includes(trees[2].id));
 assert.ok(ids.indexOf(trees[0].id)<ids.indexOf(trees[1].id));
 assert.ok(w.sim.forestTrees({x:31,z:32}).includes(trees[3].id));
 console.log('PASS FSI2 historical off-cell/off-map coordinates and exact radius and tie order');
}
{
 const {sim,snapshot}=boot(37),q=sim.experimentProbe;
 const rec=sim.treeRecords.find(p=>!sim.removedTrees.has(p.id)&&!sim.grid[p.cell].build);
 const b={x:rec.x,z:rec.z},idx=q.index(),base=snapshot.capture();
 assert.ok(sim.forestTrees(b).includes(rec.id));
 // Dynamic occupancy is filtered live, without rebuilding geometric bins.
 const t=sim.grid[rec.cell],previous=t.build;
 t.build={type:'plot'};check(sim,b);assert.ok(!sim.forestTrees(b).includes(rec.id));t.build=previous;
 assert.equal(q.index(),idx);assert.ok(sim.removeTreeInstance(rec.id));check(sim,b);
 assert.equal(q.index(),idx);assert.ok(!sim.forestTrees(b).includes(rec.id));
 // Reuse an existing removed ID and add an independent new slot; both
 // invalidate geometry. Maturity transition is filtered live.
 assert.equal(sim.plantedTreeSlot(rec.cell,'pine'),rec.id);
 const afterReuse=q.index();assert.notEqual(afterReuse,idx);check(sim,b);
 for(let i=0;i<4;i++)q.growForest();
 assert.equal(q.index(),afterReuse);check(sim,b);assert.ok(sim.forestTrees(b).includes(rec.id));
 const cell=sim.grid.findIndex((t,i)=>q.forestLand(t)&&!sim.treeRecords.some(p=>p.cell===i));
 assert.ok(cell>=0);const tile=sim.grid[cell],anchor={x:tile.wx,z:tile.wz};
 check(sim,anchor);const id=sim.plantedTreeSlot(cell,'oak');assert.ok(id>=0);const afterNew=q.index();
 assert.notEqual(afterNew,afterReuse);check(sim,anchor);assert.ok(!sim.forestTrees(anchor).includes(id));
 for(let i=0;i<6;i++)q.growForest();
 assert.equal(q.index(),afterNew);check(sim,anchor);assert.ok(sim.forestTrees(anchor).includes(id));
 q.repackTreeRenderSlots(sim.treeRecords.map(p=>p.id).reverse());check(sim,anchor);assert.equal(q.index(),afterNew);
 const planted=snapshot.capture();assert.ok(sim.save());
 const cold=boot(37,{nativeRaw:sim.savedRaw});check(cold.sim,anchor);eq(cold.sim.forestTrees(anchor),sim.forestTrees(anchor));
 assert.ok(snapshot.restore(base).ok);assert.ok(snapshot.compare(base,snapshot.capture()).equal);assert.notEqual(q.index(),afterNew);check(sim,anchor);
 assert.ok(snapshot.restore(planted).ok);assert.ok(snapshot.compare(planted,snapshot.capture()).equal);check(sim,anchor);
 console.log('PASS FSI3 live occupancy/fell/grow, append/reuse, repack, native and full snapshot restore');
}
{
 const {sim}=boot(37),q=sim.experimentProbe;
 const cell=sim.grid.findIndex((t,i)=>!t.build&&t.type==='grass'&&!sim.treeRecords.some(p=>p.cell===i));
 const t=sim.grid[cell],b={x:t.wx,z:t.wz};assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);
 const before=q.index();
 delete raw.trees;raw.plantedTrees=[cell,cell];raw.removedForest=[];
 sim.setSavedRawForWorkTest(JSON.stringify(raw));assert.ok(sim.load());assert.notEqual(q.index(),before);check(sim,b);
 assert.equal(sim.treeRecords.filter(p=>p.cell===cell).length,1);
 const reset=boot(37);check(reset.sim,b);assert.equal(reset.sim.treeRecords.filter(p=>p.cell===cell).length,0);
 console.log('PASS FSI4 same-process legacy tree-slot restore and independent fresh reset');
}
console.log('FOREST-SPACE-INDEX 4/4');
