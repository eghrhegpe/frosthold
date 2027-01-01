// Wide-map placement guard: compare the complete native ordered query against
// the same live engine with only the existing exact full-label predicate.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const asJSON=x=>JSON.stringify(x);
const probe=`globalThis.__experimentProbe={
 seal:depotSealReason,now:depotSealedNow,
 reset(){DEPOT_GUARD=null},
 compare(blocked){
  const G=depotGuardState(),W=GRID_W,H=GRID_H,stamp=++G.stamp;
  for(const k of blocked)G.stampArr[k]=stamp;
  const actual=depotSealedAfter(G,stamp,W,H),ref=depotSealedLabeled(G,stamp,W,H);
  return {actual,ref,cleared:!G.localSeen||!G.localSeen.some(Boolean)};
 }
};`;
function boot(seed,w,h=w,reference=false){
 return bootGame(seed,{search:'?new=1&seed='+seed+'&w='+w+'&h='+h+'&tutorial=0',experimentPatch:probe,...(reference?{sourcePatch:src=>{
  const a='if(W>31)return depotSealedLocal(G,stamp,W,H);';assert.equal(src.split(a).length,2);
  return src.replace(a,'if(W>31)return depotSealedLabeled(G,stamp,W,H);');
 }}:{})});
}
for(const [w,h] of [[32,32],[33,34],[36,35]]){
 const a=boot(11,w,h,true),b=boot(11,w,h);
 assert.equal(b.sim.GRID_W,w);assert.equal(b.sim.GRID_H,h);
 const before=b.snapshot.capture(),x=a.api.sites('plot',100000),y=b.api.sites('plot',100000);
 assert.ok(x.length>0);assert.equal(asJSON(x),asJSON(y));assert.ok(b.snapshot.compare(before,b.snapshot.capture()).equal);
 // The concurrently added critical-cell overlay calls this very predicate
 // with singleton stamps. Compare its entire output and cached identity.
 const critical=b.sim.depotCriticalDeliveryCells(),criticalRef=a.sim.depotCriticalDeliveryCells();
 assert.equal(asJSON(critical),asJSON(criticalRef));assert.equal(b.sim.depotCriticalDeliveryCells(),critical);
 assert.ok(b.snapshot.compare(before,b.snapshot.capture()).equal);
 // Test the actual wide-map branch on arbitrary multiple-cell blocks,
 // including near hall/depot and disconnected terrain. Exact old label is oracle.
 let rng=w*h;const next=n=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)%n);
 for(let i=0;i<100;i++){
  const blocked=Array.from({length:1+i%9},()=>next(w*h));
  const r=b.sim.experimentProbe.compare(blocked);assert.equal(r.actual,r.ref);assert.equal(r.cleared,true);
 }
 console.log('PASS DW'+([32,33,36].indexOf(w)+1)+' native '+w+'x'+h+' full plot list and block oracle '+x.length+' sites');
}
{
 const {sim,api,snapshot}=boot(101,32),q=sim.experimentProbe,W=32,shift=5;
 // Controlled connectivity fixture: recreate the narrow depot corridor at
 // the same world coordinates in the wider grid. No production state edits.
 for(const t of sim.grid)if(!t.build){t.type='grass';t.bridge=false;t.road=false;}
 for(const [x,z] of [[11,12],[12,11],[12,12],[12,13],[11,13],[13,12],[13,13],[13,10],[14,10],[14,12],[15,10],[15,12],[16,10],[16,12],[17,10],[17,12]]){
  const t=sim.grid[(z+shift)*W+x+shift];assert.ok(!t.build);t.build={type:'woodcutter',progress:1,rot:0,x:t.wx,z:t.wz};
 }
 q.reset();assert.equal(q.now(),false);
 const tile=sim.grid[(11+shift)*W+17+shift],blocked=[tile.z*W+tile.x];
 const r=q.compare(blocked);assert.equal(r.ref,true);assert.equal(r.actual,true);assert.equal(r.cleared,true);
 const why=q.seal('plot',tile.wx,tile.wz,0);
 assert.match(why,/中央堆场围死/);
 assert.ok(sim.depotCriticalDeliveryCells().includes(blocked[0]),'wide distant choke appears in critical-cell overlay');
 // The same distant choke proof is followed by an explicit open control.
 const free=sim.grid[(9+shift)*W+13+shift];
 const control=q.compare([free.z*W+free.x]);assert.equal(control.actual,control.ref);
 console.log('PASS DW4 distant corridor on wide world still rejects (exact fallback)');
}
console.log('DEPOT-WIDE-GUARD 4/4');
