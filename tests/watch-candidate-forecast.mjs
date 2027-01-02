import assert from 'node:assert/strict';
import {Arena} from '../experiments/arena.mjs';
const a=new Arena();assert(a.handle({op:'init',seed:11}).ok);
const query=(x,z,rot=0)=>a.handle({op:'explain',target:{building:'watch',x,z,rot}}).building;
const before=a.snapshot.capture();
const offered=a.handle({op:'explain',target:{building:'watch'}}).building;
assert.equal(offered.watchCandidates.length,3);
for(const q of offered.watchCandidates){
 const quote=query(q.x,q.z,q.rot);
 assert.deepEqual(q.watchForecast,quote.watchForecast);
 assert.equal(quote.placementBlockReason,'');
}
const actual=query(3,1);
assert.equal(actual.watchForecast.intercept,false);
assert.ok(Math.abs(actual.watchForecast.remainingHp-8.645372358144499)<1e-6);
assert.equal(actual.watchForecast.killSec,null);
assert.equal(actual.watchForecast.existingWatchCount,0);
assert.equal(query(999,999).watchForecast,null);
assert(a.snapshot.compare(before,a.snapshot.capture()).equal);

// Independent legal short game: no injected stock. Same candidate as prior Sol,
// not the historic game itself. Verify the observed raid after completion.
const act=action=>a.handle({op:'execute',action});
const step=seconds=>a.handle({op:'advance',seconds});
assert(act({type:'build',building:'gather',x:2,z:3,rot:0}).ok);
const cells=[{x:15,z:11},{x:9,z:15},{x:12,z:15},{x:10,z:5},{x:11,z:5},{x:11,z:16},{x:12,z:5},{x:16,z:12}];
assert(act({type:'clearCells',tool:'fell',cells}).ok);
const t=step(145);
assert(t.observation.resources.wood>=9);
const pre=a.snapshot.capture();
assert.equal(query(3,1).watchForecast.intercept,false);
assert(a.snapshot.compare(pre,a.snapshot.capture()).equal);
assert(act({type:'build',building:'watch',x:3,z:1,rot:0}).ok);
step(165);
const a2=a.handle({op:'observe',mode:'full'}).observation;
assert.equal(a2.buildings.find(b=>b.type==='watch').progress,1);
step(45);
const raidCheck=a.snapshot.capture();
const inFlight=a.handle({op:'observe'}).observation.activeRaid;
assert.equal(inFlight.basis,'remainingRouteWithOperationalTowers');
assert.equal(inFlight.intercept,false);
assert(inFlight.hp>0&&inFlight.hp<=16&&inFlight.breachSeconds>0);
assert.equal(inFlight.towerIds.length,1);
const activeQuote=query(0,-4);
assert.equal(activeQuote.watchForecast.basis,'freshRaidAfterCompletion');
assert.deepEqual(activeQuote.activeRaid,inFlight);
assert(a.snapshot.compare(raidCheck,a.snapshot.capture()).equal);
step(25);
const a3=a.handle({op:'observe',mode:'full'}).observation;
assert(a3.events.some(e=>e.type==='raid_breach'&&e.t>320));
assert.equal(a3.activeRaid,null);

// Isolated cooperation mechanism fixture; not real economy evidence.
const coop=new Arena();assert(coop.handle({op:'init',seed:11}).ok);
coop.sim.seedBuild('watch',0,4);
const quote=()=>coop.handle({op:'explain',target:{building:'watch',x:0,z:-4,rot:0}}).building.watchForecast;
const f=quote();assert(f.intercept&&!f.soloIntercept);
assert.equal(f.supportTowers,1);assert.equal(f.existingWatchCount,1);
assert.ok(Math.abs(f.killSec-21.127230604763106)<1e-6);
coop.sim.buildings.at(-1).active=false;
const g=quote();assert.equal(g.supportTowers,0);assert.equal(g.intercept,false);
console.log('WATCH CANDIDATE FORECAST PASS');
