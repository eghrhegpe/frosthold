// Real headless test: legal actions with/without optional measurement; no resource injection.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {makeLaborLedger,instrumentLaborSource} from '../experiments/labor-ledger.mjs';
const ledger=makeLaborLedger(),a=bootGame(11),b=bootGame(11,{ledger});
const normalize=s=>{const r=structuredClone(s);r.state.world.id='fixture-world';return r;};
function exact(label){
 const x=normalize(a.snapshot.capture()),y=normalize(b.snapshot.capture()),cmp=a.snapshot.compare(x,y);
 assert.ok(cmp.equal,label+' '+JSON.stringify(cmp.differences));
}
exact('fresh same seeded state');
// Strict frontier really starts empty. Build the legitimate once-free camp,
// earn wood by worker delivery from land clearing, and pay the real orders.
assert.ok(a.api.observe().frontierCampAvailable);
for(const g of [a,b])for(const k of ['food','wood','stone','tools','firewood'])assert.equal(g.sim.resources[k],0,k+' must start at zero');
function executeBoth(action,label){
 const r1=a.api.execute(action),r2=b.api.execute(action);
 assert.ok(r1.ok&&r2.ok,label+' '+JSON.stringify([r1,r2]));
 assert.deepEqual(JSON.parse(JSON.stringify(r1)),JSON.parse(JSON.stringify(r2)));
 exact(label);return r1;
}
let requestedSeconds=0;
function advanceBoth(duration,label){
 assert.ok(a.api.advance(duration).ok&&b.api.advance(duration).ok);
 requestedSeconds+=duration;
 a.api.observe();b.api.observe(); // equal actual observation and no synthetic time advancement
 exact(label);
}
const [gx,gz,grot]=a.api.sites('gather',1)[0];
executeBoth({type:'build',building:'gather',x:gx,z:gz,rot:grot},'legal frontier camp');
advanceBoth(30,'frontier camp and first meal');
assert.ok(a.sim.deliveries.food>0&&b.sim.deliveries.food>0);
// Use far-out clearing sites so the camp's nearby food forest is not disturbed.
const clearing=[];let quotedWood=0;
for(const c of a.api.clearingSites('fell',a.sim.grid.length)){
 clearing.push({x:c.x,z:c.z});quotedWood+=c.wood;if(quotedWood>=7)break;
}
assert.ok(quotedWood>=7,'real seed must offer enough west/far wood');
executeBoth({type:'clearCells',tool:'fell',cells:clearing},'legal fell order');
for(let i=0;i<24&&a.api.observe().wood.available<5;i++)advanceBoth(5,'earned wood '+i);
assert.ok(a.api.observe().wood.available>=5&&b.api.observe().wood.available>=5,'paid road and woodcutter require five delivered wood');
assert.ok(a.sim.deliveries.wood>=5&&b.sim.deliveries.wood>=5,'actual wood receipt, not a stock injection');
const bootstrapSeconds=requestedSeconds;
const road=a.sim.grid.filter(t=>!t.road&&!t.build&&t.type==='grass'&&a.sim.roadLand(t)).sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz))[0];
assert.ok(road);
const availableBeforeRoad=a.api.observe().wood.available;
const paidRoad=executeBoth({type:'planRoad',cells:[{x:road.x,z:road.z}]},'real paid road order');
assert.equal(paidRoad.result.wood,1);
assert.equal(a.api.observe().wood.available,availableBeforeRoad-1);
advanceBoth(10,'actual road crew/finish');
for(const g of [a,b])assert.ok(g.sim.grid.find(t=>t.x===road.x&&t.z===road.z).road,'road actually finished');
const [x,z,rot]=a.api.sites('woodcutter',1)[0];
const applicableWood=a.api.observe().wood.available;
const cutter=executeBoth({type:'build',building:'woodcutter',x,z,rot},'legal paid woodcutter');
assert.equal(a.api.observe().wood.available,applicableWood-4);
for(const g of [a,b])assert.equal(g.sim.buildings.find(h=>h.id===cutter.result.buildingId).materialsRequired,4);
for(const duration of [5,30,45.05,30])advanceBoth(duration,'after '+duration);
const r=ledger.result(),seconds=r.periods.reduce((n,p)=>n+p.seconds,0);
assert.ok(Math.abs(requestedSeconds-bootstrapSeconds-120.05)<1e-6,'preserve the original measured road/build/season slice');
assert.ok(Math.abs(seconds-requestedSeconds)<1e-6,'only actual dt counted including the earned-wood prefix and season edge');
assert.ok(r.periods.every(p=>Math.abs(p.populationClosure)<1e-5&&Math.abs(p.readyClosure)<1e-5&&p.unknown===0&&p.recipeFailures===0));
assert.ok(r.periods.some(p=>(p.byRole.road?.work||0)>0));
assert.ok(r.periods.some(p=>(p.byRole.road?.walk||0)>0));
assert.ok(r.periods.some(p=>p.season===1),'real season transition recorded');
assert.throws(()=>instrumentLaborSource('function stepWorld(dt){}'),'source anchor must fail closed');
// Short autumn checkpoint: two ripe beds on one real farm, so the same
// worker can move onto the next bed before the previous drop is recorded.
// Fixture supplies standing crops only; real assignment, harvest, lots and
// delivery all go through public advance(). No production callback is faked.
{
 const measured=makeLaborLedger();
 const plain=bootGame(11,{tutorial:false}),observed=bootGame(11,{tutorial:false,ledger:measured});
 let farmId;
 for(const g of [plain,observed]){
  const {sim,api}=g,[x,z]=api.sites('farm',1)[0];
  sim.seedBuild('farm',x,z);const b=sim.buildings.at(-1);farmId=b.id;
  b.sown=[0,1].map(i=>({id:'barley',batchId:5500+i,heat:90,start:0,irrigated:!!i}));b.sownYears=[sim.year,sim.year];
  sim.setSeasonForWorkTest(2);sim.setSeasonTimeForWorkTest(0);sim.rebuildPlots();
  assert.ok(api.advance(65).ok);
 }
 assert.ok(plain.snapshot.compare(normalize(plain.snapshot.capture()),normalize(observed.snapshot.capture())).equal,'harvest probe must not change the world');
 const drops=measured.result().events.filter(e=>e.type==='drop'&&e.role==='farm');
 assert.deepEqual(drops.map(e=>[e.buildingId,e.crop.buildingId,e.crop.bed,e.crop.batchId,e.crop.crop,e.kind,e.amount]),
  [[farmId,farmId,0,5500,'barley','rawGrain',8],[farmId,farmId,1,5501,'barley','rawGrain',12]]);
 assert.equal(new Set(drops.map(e=>e.lotId)).size,2,'distinct real lots');
 console.log('PASS labor ledger attributes harvested lots to the consumed beds and batches, without changing the simulated world');
}
console.log('PASS labor ledger actual legal route + build + advance parity, split-season closure, road state classification, explicit source-anchor failure');
console.log('LABOR-LEDGER-RECEIPT',JSON.stringify({seconds,bootstrapSeconds,periods:r.periods.map(p=>({year:p.year,season:p.season,ticks:p.ticks,seconds:p.seconds,populationSeconds:p.populationSeconds,readySeconds:p.readySeconds,populationClosure:p.populationClosure,readyClosure:p.readyClosure,counts:p.counts,road:p.byRole.road,recipeCalls:p.recipeCalls,recipeFailures:p.recipeFailures,unknown:p.unknown})),events:r.events.length}));
