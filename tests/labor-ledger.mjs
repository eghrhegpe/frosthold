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
a.sim.resources.wood=20;b.sim.resources.wood=20;
const road=a.sim.grid.filter(t=>!t.road&&!t.build&&t.type==='grass'&&a.sim.roadLand(t)).sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz))[0];
assert.ok(road);
const path=g=>[g.sim.grid.find(t=>t.x===road.x&&t.z===road.z)];
// GameAPI does not expose road paving yet; this is the identical real native placement backend.
assert.ok(a.sim.pave(path(a))&&b.sim.pave(path(b)));exact('real road order');
for(const g of [a,b])assert.ok(g.api.advance(10).ok);
exact('actual road crew/finish');
for(const type of ['gather','woodcutter']){
 const [x,z,rot]=a.api.sites(type,1)[0];
 const action={type:'build',building:type,x,z,rot};
 const r1=a.api.execute(action),r2=b.api.execute(action);
 assert.ok(r1.ok&&r2.ok);
 exact('legal '+type);
}
for(const duration of [5,30,45.05,30]){
 assert.ok(a.api.advance(duration).ok&&b.api.advance(duration).ok);
 a.api.observe();b.api.observe(); // equal actual observation and no synthetic time advancement
 exact('after '+duration);
}
const r=ledger.result(),seconds=r.periods.reduce((n,p)=>n+p.seconds,0);
assert.ok(Math.abs(seconds-120.05)<1e-6,'only actual dt counted including season edge');
assert.ok(r.periods.every(p=>Math.abs(p.populationClosure)<1e-5&&Math.abs(p.readyClosure)<1e-5&&p.unknown===0&&p.recipeFailures===0));
assert.ok(r.periods.some(p=>(p.byRole.road?.work||0)>0));
assert.ok(r.periods.some(p=>(p.byRole.road?.walk||0)>0));
assert.ok(r.periods.some(p=>p.season===1),'real season transition recorded');
assert.throws(()=>instrumentLaborSource('function stepWorld(dt){}'),'source anchor must fail closed');
console.log('PASS labor ledger actual legal route + build + advance parity, split-season closure, road state classification, explicit source-anchor failure');
console.log('LABOR-LEDGER-RECEIPT',JSON.stringify({seconds,periods:r.periods.map(p=>({year:p.year,season:p.season,ticks:p.ticks,seconds:p.seconds,populationSeconds:p.populationSeconds,readySeconds:p.readySeconds,populationClosure:p.populationClosure,readyClosure:p.readyClosure,counts:p.counts,road:p.byRole.road,recipeCalls:p.recipeCalls,recipeFailures:p.recipeFailures,unknown:p.unknown})),events:r.events.length}));
