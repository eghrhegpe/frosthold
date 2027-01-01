// Native farm plan restore: precise short season-boundary fixtures, no long simulation.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const seed=12345,plots=h=>Array.from(h.sim.buildings).filter(b=>b.type==='plot'&&b.progress===1);
const save=h=>{assert.equal(h.sim.save(),true);return h.sim.savedRaw;};
const reopen=raw=>bootGame(seed,{nativeRaw:raw,tutorial:false});
const clock=h=>h.snapshot.capture().runtime.timers.lastFarmCapCheck;
const staff=h=>plots(h).map(b=>b.staffLimit);
const max=h=>h.sim.p2.farmCalendar.maxJobs(plots(h)[0]);
const advance=(h,dt)=>assert.equal(h.api.advance(dt).ok,true);
function nearBoundary(season){
 const raw=JSON.parse(save(bootGame(seed,{tutorial:false})));
 // Explicit clock fixture only. The subsequent season transition, planning, save,
 // native restore and worker selection all run the real game implementation.
 Object.assign(raw,{gameTime:season*90+89.8,year:1,seasonIndex:season,seasonTime:89.8});
 delete raw.lastFarmCapCheck;
 for(const b of raw.buildings.filter(b=>b.type==='plot'))Object.assign(b,{staffLimit:1,manual:false,sown:[null],sownYears:[null]});
 return reopen(JSON.stringify(raw));
}
function springRoot(){
 const h=nearBoundary(3);advance(h,.3);
 assert.equal(h.sim.year,2);assert.equal(h.sim.seasonIndex,0);
 assert.equal(plots(h).length,9);assert.equal(max(h),2);assert.ok(staff(h).every(n=>n===1),'pending real auto update');
 return h;
}
function timeline(h){
 return [.2,.5,.2,.2].map(dt=>{advance(h,dt);return {clock:clock(h),staff:staff(h),obs:h.api.observe()};});
}
function plan(h){return plots(h).map(b=>({id:b.id,manual:b.manual,staffLimit:b.staffLimit,active:b.active,priority:b.priority,region:Array.from(b.region,t=>t.id)}));}
let passed=0;
function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}
test('FP1 winter-to-spring native same-process preserves deferred automatic plan and full future observation',()=>{
 const h=springRoot(),raw=save(h),s=h.snapshot.capture(),original=h.api.observe(),before=plan(h),cursor=clock(h);
 assert.equal(JSON.parse(raw).lastFarmCapCheck,cursor,'planner cursor must be persisted');
 const expected=timeline(h);assert.deepEqual(expected.map(x=>x.staff[0]),[1,1,2,2]);
 assert.ok(h.snapshot.restore(s).ok);h.sim.setSavedRawForWorkTest(raw);assert.equal(h.sim.load(),true);
 assert.deepEqual(plan(h),before);assert.equal(clock(h),cursor);assert.deepEqual(h.api.observe(),original);
 assert.deepEqual(timeline(h),expected,'same-process native continuation must keep the same staffing/worker trajectory');
});
test('FP2 cold load preserves shared automatic plan and starts scheduled refresh at saved time',()=>{
 const root=springRoot(),raw=save(root),cursor=clock(root),h=reopen(raw);
 assert.deepEqual(plan(h),plan(root));assert.equal(clock(h),cursor);
 assert.deepEqual(timeline(h).map(x=>x.staff[0]),[1,1,2,2]);
 // Native cold boot may normally reassign temporary worker tasks; do not equate it
 // with a full branch snapshot. Exact original plan and refresh phase are required.
});
test('FP3 actual manual spring cap above summer soft capacity survives save/load rather than being trimmed',()=>{
 const h=nearBoundary(0),head=plots(h)[0];assert.ok(max(h)>=2);
 assert.ok(h.api.execute({type:'setStaff',buildingId:head.id,limit:2}).ok);
 advance(h,.3);assert.equal(h.sim.seasonIndex,1);assert.equal(max(h),1);
 assert.ok(plots(h).every(b=>b.manual&&b.staffLimit===2));const p=plan(h),raw=save(h);
 assert.equal(h.sim.load(),true);assert.deepEqual(plan(h),p);const cold=reopen(raw);assert.deepEqual(plan(cold),p);
 advance(cold,1.1);assert.deepEqual(plan(cold),p,'manual cap must not be touched by auto refresh');
 // Explicit return to automatic mode must still recompute against current demand.
 assert.ok(cold.api.execute({type:'setFieldAuto',buildingId:head.id}).ok);
 assert.ok(plots(cold).every(b=>!b.manual&&b.staffLimit===1));
});
test('FP4 explicit zero/pause and priority are preserved; legacy invalid posts do not reappear',()=>{
 const h=nearBoundary(0),id=plots(h)[0].id;
 assert.ok(h.api.execute({type:'setStaff',buildingId:id,limit:0}).ok);
 assert.ok(h.api.execute({type:'setActive',buildingId:id,active:false}).ok);
 assert.ok(h.api.execute({type:'setPriority',buildingId:id,priority:3}).ok);
 const p=plan(h),raw=JSON.parse(save(h));raw.resources.autoFarm=true;
 raw.farmPosts[0]=[plots(h)[0].x,plots(h)[0].z]; // malformed legacy reservation of a paused zero-cap group
 const cold=reopen(JSON.stringify(raw));assert.deepEqual(plan(cold),p);
 assert.ok(cold.sim.villagers.every(v=>!v.farmPost),'disabled/zero-cap saved post must be reconciled');
});
test('FP5 legacy missing or inconsistent caps fall back, invalid or absent clock never inherits future time',()=>{
 const h=springRoot(),raw=JSON.parse(save(h));delete raw.lastFarmCapCheck;
 for(const b of raw.buildings.filter(b=>b.type==='plot'))delete b.staffLimit;
 // The existing process runs later, then loads the older legacy save.
 advance(h,2);assert.ok(clock(h)>raw.gameTime);
 h.sim.setSavedRawForWorkTest(JSON.stringify(raw));assert.equal(h.sim.load(),true);
 assert.ok(staff(h).every(n=>n===max(h)));assert.equal(clock(h),h.sim.gameTime-1);
 advance(h,.05);assert.ok(clock(h)>raw.gameTime);
 // A corrupt future timer and a disagreeing saved group plan are not authoritative.
 const bad=JSON.parse(save(h));bad.lastFarmCapCheck=bad.gameTime+100;
 bad.buildings.find(b=>b.type==='plot').staffLimit=-1;
 const cold=reopen(JSON.stringify(bad));assert.ok(staff(cold).every(n=>n===max(cold)));assert.equal(clock(cold),cold.sim.gameTime-1);
});
test('FP6 full branch snapshot restores scheduler and each observed future step exactly',()=>{
 const h=springRoot(),s=h.snapshot.capture(),expected=timeline(h);assert.ok(h.snapshot.restore(s).ok);
 assert.equal(h.snapshot.compare(s,h.snapshot.capture()).equal,true);assert.deepEqual(timeline(h),expected);
});
test('FP7 valid reserved crew rebinds to rebuilt cells and respects the saved manual plan',()=>{
 const h=nearBoundary(0),head=plots(h)[0];assert.ok(h.api.execute({type:'setStaff',buildingId:head.id,limit:2}).ok);
 advance(h,.3);assert.equal(max(h),1);
 const raw=JSON.parse(save(h));raw.resources.autoFarm=true;
 // Fixed-post mode currently has no public GameAPI toggle. Seed the saved
 // reservation fixture, then exercise actual native rebind/reconciliation.
 raw.farmPosts[0]=[plots(h)[0].x,plots(h)[0].z];raw.farmPosts[1]=[plots(h)[1].x,plots(h)[1].z];
 const cold=reopen(JSON.stringify(raw)),posts=()=>Array.from(cold.sim.villagers).filter(v=>v.farmPost).map(v=>v.farmPost);
 assert.equal(posts().length,2);assert.ok(posts().every(b=>plots(cold).includes(b)&&b.staffLimit===2));
 const ids=posts().map(b=>b.id);save(cold);assert.equal(cold.sim.load(),true);
 assert.deepEqual(posts().map(b=>b.id),ids);assert.ok(posts().every(b=>plots(cold).includes(b)&&b.staffLimit===2));
 // The current manual cap still wins; a real player lowering it must trim.
 assert.ok(cold.api.execute({type:'setStaff',buildingId:head.id,limit:1}).ok);
 assert.equal(posts().length,1);
});
console.log(`FARM-PLAN-PERSISTENCE ${passed}/7`);
if(passed!==7)process.exitCode=1;
