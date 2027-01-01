// New-world physical material contracts; explicit isolated fixtures are not
// claimed as survival playthroughs. Player clearing uses actual GameAPI.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {snap} from '../experiments/economy-accounting.mjs';
const clone=x=>JSON.parse(JSON.stringify(x));
let pass=0;
function check(label,fn){fn();console.log('PASS ME'+(++pass)+' '+label)}
function until(h,done,limit=150,dt=.05){for(let i=0;i<=limit/dt;i++){if(done())return h.sim.gameTime;assert.ok(h.api.advance(dt).ok)}assert.fail('time limit '+h.sim.gameTime)}
function quarry(h,units=3){const site=h.api.clearingSites('quarry',64).find(t=>t.stone===units);assert.ok(site);return {site,t:h.sim.grid.find(t=>t.x===site.x&&t.z===site.z),a:{type:'clearCells',tool:'quarry',cells:[site]}};}
check('new material worlds have deterministic 1–3 actual entities and legacy identity unchanged',()=>{
 const h=bootGame(11,{tutorial:false,historicalFrontierFixture:true});assert.equal(h.sim.materialVersion,2);assert.equal(h.sim.resources.wood,7);
 for(const seed of [11,37,719])for(const [w,z] of [[22,22],[18,36]]){
  const a=h.sim.generateWorldTerrain(seed,w,z,1,0),b=h.sim.generateWorldTerrain(seed,w,z,2,0);
  assert.equal(a.rngState,b.rngState);assert.deepEqual(clone(a.grid.map(t=>[t.x,t.z,t.type,t.y])),clone(b.grid.map(t=>[t.x,t.z,t.type,t.y])));
  const per=new Map();for(const r of b.treePositions){assert.equal(r.id,r.renderSlot);per.set(r.cell,(per.get(r.cell)||0)+1);}
  assert.equal(per.size,b.grid.filter(t=>t.type==='forest').length);assert.ok([...per.values()].every(n=>n>=1&&n<=3));
  assert.ok(b.grid.filter(t=>t.type==='rock').every(t=>Number.isInteger(t.rockRemaining)&&t.rockRemaining>=1&&t.rockRemaining<=3));
  assert.ok(a.grid.filter(t=>t.type==='rock').every(t=>t.rockRemaining===5));
 }
});
check('three actual stone units, partial native load, stale and repeated action negatives',()=>{
 const h=bootGame(11,{tutorial:false,historicalFrontierFixture:true}),{sim,api,snapshot}=h,{site,t,a}=quarry(h);
 assert.equal(t.boulderIndices.length,3);assert.equal(api.execute(a).result.cells[0].stone,3);
 const before=snap(sim).stone,arrivals=[];
 sim.installLaborEvents({drop(v,b,j,lots){for(const l of lots)if(l.kind==='stone'){assert.equal(l.amount,1);arrivals.push(l.id)}},finishLot(){},sow(){},frost(){}});
 until(h,()=>t.rockRemaining===2,70);assert.equal(t.type,'rock');assert.equal(sim.excavations.find(q=>q.t===t).stone,2);assert.equal(snap(sim).stone-before,1);
 assert.equal(api.execute(a).ok,false);assert.equal(sim.completeSurfaceRock(sim.villagers[0],null,t,3),0);
 assert.equal(sim.completeSurfaceRock(sim.villagers[0],null,{...t},2),0);
 const partial=snapshot.capture();assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw),key=t.z*22+t.x;
 assert.deepEqual(clone(raw.rockRemaining),[[key,2]]);
 const cold=bootGame(11,{nativeRaw:sim.savedRaw,tutorial:false});assert.equal(cold.sim.grid[key].rockRemaining,2);assert.equal(cold.sim.excavations.find(q=>q.key===key).stone,2);
 assert.equal(cold.sim.grid[key].boulderIndices.length,3);assert.ok(cold.snapshot.restore(partial).ok);assert.ok(cold.snapshot.compare(partial,cold.snapshot.capture()).equal);
 until(h,()=>t.type==='grass',70);assert.equal(t.rockRemaining,0);assert.ok(sim.clearedRock.has(key));assert.equal(api.execute(a).ok,false);
 assert.equal(arrivals.length,3);assert.equal(new Set(arrivals).size,3);assert.equal(snap(sim).stone-before,3);
 until(h,()=>sim.deliveries.stone===3,90);assert.equal(sim.resources.stone,3);
 assert.ok(sim.save());const post=bootGame(11,{nativeRaw:sim.savedRaw,tutorial:false});assert.equal(post.sim.grid[key].type,'grass');assert.equal(post.api.execute(a).ok,false);
});
check('automatic building obstacles also finish one entity at a time before construction',()=>{
 const h=bootGame(37,{tutorial:false,historicalFrontierFixture:true}),{sim,api}=h;
 const site=api.sites('plot',sim.grid.length).find(([x,z,r])=>sim.footprintCells('plot',x,z,r)[0]?.rockRemaining===3);assert.ok(site);
 const [x,z,rot]=site,t=sim.footprintCells('plot',x,z,rot)[0],order=api.execute({type:'build',building:'plot',x,z,rot});assert.ok(order.ok);
 const b=sim.buildings.find(b=>b.id===order.result.buildingId);assert.equal(b.materialsRequired,1);
 for(const remain of [2,1]){until(h,()=>t.rockRemaining===remain,80);assert.equal(b.progress,0);assert.equal(b.obstacleIndex,0);assert.equal(b.clearedStone,3-remain);}
 until(h,()=>t.rockRemaining===0,90);assert.equal(b.clearedStone,3);assert.equal(b.obstacleIndex,1);
 until(h,()=>b.progress===1,100);assert.equal(b.materialsDelivered,1);
});
check('actual mature/seedling tree identities: no double reward and zero seedling yield',()=>{
 const h=bootGame(37,{tutorial:false,historicalFrontierFixture:true}),{sim,api}=h;
 const site=api.clearingSites('fell',64).find(s=>s.wood===3);assert.ok(site);
 const t=sim.grid.find(t=>t.x===site.x&&t.z===site.z),ids=sim.treeRecords.filter(r=>r.cell===t.z*22+t.x&&!sim.removedTrees.has(r.id));
 assert.equal(ids.length,3);
 // Explicit source fixture: one actual existing trunk becomes a seedling.
 const sap=ids[0];sim.removedTrees.add(sap.id);sim.saplingIds.set(sap.id,6);sap.state='sapling';
 const quoted=sim.clearingQuote([t],'fell').wood;assert.equal(quoted,2);
 const a={type:'clearCells',tool:'fell',cells:[site,site]},out=api.execute(a);assert.ok(out.ok);assert.equal(out.result.queued,1);assert.equal(out.result.cells[0].wood,2);
 const drops=[];sim.installLaborEvents({drop(v,b,j,lots){for(const l of lots)if(l.kind==='wood'&&l.source!=='lumber')drops.push(l.amount)},finishLot(){},sow(){},frost(){}});
 until(h,()=>!sim.excavations.some(q=>q.t===t),100);assert.deepEqual(drops,[1,1]);assert.ok(ids.every(r=>sim.removedTrees.has(r.id)));assert.ok(!sim.saplingIds.has(sap.id));assert.equal(api.execute(a).ok,false);
});
check('road payment anchors survive cold load and free roads cannot create wood',()=>{
 const h=bootGame(37,{tutorial:false,historicalFrontierFixture:true}),{sim,api}=h;
 const t=sim.grid.filter(t=>t.type==='grass'&&!t.road&&sim.roadLand(t)).sort((a,b)=>Math.hypot(a.wx-1.8,a.wz-1.8)-Math.hypot(b.wx-1.8,b.wz-1.8))[0],coord={x:t.x,z:t.z};
 for(const b of sim.buildings)if(b.type!=='hall')b.active=false; // isolate real road labor in this transaction fixture
 const free=sim.grid.find(t=>t.road&&t.roadPaidWood===0);assert.ok(free);const stock=sim.resources.wood;
 assert.equal(sim.demolishTilesQuote([free]).doneRoadRefund,0);sim.applyDemolishTiles([free]);assert.equal(sim.resources.wood,stock);
 assert.ok(api.execute({type:'planRoad',cells:[coord]}).ok);assert.equal(sim.resources.wood,stock-1);assert.ok(sim.save());
 const cold=bootGame(37,{nativeRaw:sim.savedRaw,tutorial:false});assert.equal(cold.sim.roadJobs.find(j=>j.x===t.x&&j.z===t.z).paidWood,1);
 assert.equal(cold.api.execute({type:'cancelRoad',...coord}).result.refund,1);assert.equal(cold.sim.resources.wood,stock);
 assert.ok(cold.api.execute({type:'planRoad',cells:[coord]}).ok);
 const u=cold.sim.grid[t.z*22+t.x];until(cold,()=>u.road,70);assert.equal(u.roadPaidWood,1);assert.ok(cold.sim.save());
 const final=bootGame(37,{nativeRaw:cold.sim.savedRaw,tutorial:false}),r=final.sim.grid[t.z*22+t.x];assert.equal(r.roadPaidWood,1);assert.equal(final.sim.demolishTilesQuote([r]).doneRoadRefund,0);
 const before=final.sim.resources.wood;final.sim.applyDemolishTiles([r]);assert.equal(final.sim.resources.wood,before);
});
check('legacy raw keeps actual units and paid construction, cross-version branches reject atomically',()=>{
 const old=bootGame(37,{legacyMaterialFixture:true}),{sim,api}=old;assert.equal(sim.materialVersion,1);assert.equal(sim.resources.wood,28);
 const [x,z,rot]=api.sites('gather',1)[0],b=api.execute({type:'build',building:'gather',x,z,rot});assert.ok(b.ok);
 const q=sim.buildings.find(q=>q.id===b.result.buildingId);assert.equal(q.materialsRequired,10);
 const t=sim.grid.filter(t=>t.type==='grass'&&!t.road&&sim.roadLand(t)).sort((a,b)=>Math.hypot(a.wx-1.8,a.wz-1.8)-Math.hypot(b.wx-1.8,b.wz-1.8))[0];assert.ok(api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}]}).ok);
 assert.equal(sim.resources.wood,26);assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);
 delete raw.world.materialVersion;const cold=bootGame(37,{nativeRaw:JSON.stringify(raw)}),s=cold.sim;assert.equal(s.materialVersion,1);assert.equal(s.resources.wood,26);
 assert.equal(s.grid.filter(t=>t.type==='rock')[0].rockRemaining,5);assert.equal(s.buildings.find(v=>v.id===q.id).materialsRequired,10);assert.equal(cold.api.execute({type:'cancelRoad',x:t.x,z:t.z}).result.refund,2);
 assert.ok(s.save());assert.equal(JSON.parse(s.savedRaw).world.materialVersion,1);
 const modern=bootGame(37,{tutorial:false,historicalFrontierFixture:true}),snapshot=modern.snapshot.capture();assert.equal(modern.snapshot.restore(old.snapshot.capture()).code,'worldMismatch');assert.ok(modern.snapshot.compare(snapshot,modern.snapshot.capture()).equal);
});
check('new material save rejects invalid identifiers, preserves native bytes and physical state',()=>{
 const h=bootGame(11,{tutorial:false,historicalFrontierFixture:true}),{sim,snapshot}=h;
 assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw),orig=snapshot.capture(),key=sim.grid.findIndex(t=>t.rockInitial===3);
 for(const change of [d=>{d.world.materialVersion=3},d=>{d.rockRemaining=[[key,9]]},d=>{d.rockRemaining=[[key,2],[key,1]]},d=>{d.rockRemaining=[[key,2]];d.clearedRock.push(key)},d=>{delete d.roadPaidWood},d=>{d.roadPaidWood[0][1]=9}]){
  const bad=clone(raw);change(bad);sim.setSavedRawForWorkTest(JSON.stringify(bad));assert.equal(sim.load(),false);assert.equal(sim.savedRaw,JSON.stringify(bad));const current=snapshot.capture();const materialState=s=>({world:s.state.world,stock:Object.fromEntries(['wood','stone','ore','tools','firewood','food'].map(k=>[k,s.state.resources[k]])),roads:s.state.roads,roadPayments:s.state.roadPaidWood,rocks:s.state.rockRemaining,cleared:s.state.clearedRock,buildings:s.state.buildings.map(b=>[b.id,b.type,b.materialsRequired,b.materialsDelivered,b.materialsInTransit,b.inputs]),lots:s.state.groundLots});assert.deepEqual(materialState(current),materialState(orig));
  sim.setSavedRawForWorkTest(JSON.stringify(raw));assert.ok(sim.load());
 }
});
check('new one-wood delivery: real commitments do not starve the blacksmith',()=>{
 const h=bootGame(37,{tutorial:false,historicalFrontierFixture:true}),{sim,api}=h;
 // Explicit transaction fixture: actual placement, controlled two raw wood in stock.
 for(const b of sim.buildings)b.active=false;
 const add=type=>{const [x,z,rot]=api.sites(type,sim.grid.length).find(p=>sim.footprintCells(type,...p).every(t=>t.type==='grass'));sim.seedBuild(type,x,z,rot);return sim.buildings.at(-1)};
 const a=add('woodcutter'),b=add('woodcutter'),c=add('blacksmith');sim.resources.wood=2;sim.resources.firewood=0;
 const hall=sim.buildings.find(b=>b.type==='hall');hall.active=true;
 const l1=sim.offerBuildingInputLot(sim.villagers[0],a,'wood'),l2=sim.offerBuildingInputLot(sim.villagers[1],b,'wood'),l3=sim.offerBuildingInputLot(sim.villagers[2],c,'wood');
 assert.equal(l1?.amount,1);assert.equal(l2,null);assert.equal(l3?.amount,1);assert.equal(sim.resources.wood,0);
 assert.equal(snap(sim).wood,2);
});
console.log('MATERIAL-ENTITY-CONTRACTS '+pass+'/8');
