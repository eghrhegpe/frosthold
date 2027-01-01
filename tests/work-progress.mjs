// Real engine branch fixtures: no long world simulation, no production resources granted outside test fixture.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
let passed=0, failed=0;
function test(name,fn){try{fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.error('FAIL '+name,e.stack)}}
const near=(a,b,eps=1e-8)=>Math.abs(a-b)<eps;
const BASE=BALANCE.farm.base, ORDINARY_BASE=BALANCE.workInterval, NO_TOOL=TOOL_RULE.noToolMult, WEAR_EDGE=BALANCE.toolWearLimit-1;
const dt=.05, low=BASE/NO_TOOL;
function field(tools){
 const {sim,api,snapshot}=bootGame(719,{tutorial:false});
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const w of sim.villagers){w.job=null;w.state='idle';w.retryAt=1e9;w.wait=1e9;w.readyAt=0;w.path=[];w.wandering=false;}
 sim.groundLots.length=0;sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;
 let b=sim.buildings.find(x=>x.type==='plot'),v=sim.villagers[0];
 if(!b){const spots=api.sites('plot',sim.grid.length);assert.ok(spots.length);sim.seedBuild('plot',...spots[0]);b=sim.buildings.at(-1);}
 for(const p of sim.buildings.filter(p=>p.type==="plot")){p.active=true;p.staffLimit=1;p.manual=false;}sim.sowBed(b,0);if(!b.sown?.[0])b.sown[0]=sim.cropDefinition?sim.cropDefinition('barley'):{crop:'barley'};b.sown[0].heat=200;
 sim.setSeasonForWorkTest(2);b.workers=[v];v.job=b;v.state='working';v.bed=0;v.x=b.x-.5;v.z=b.z-.5;v.wait=0;
 assert.equal(sim.p2.tools.posts(),1);
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt);};
 return {sim,api,snapshot,v,b,step,harvest:()=>sim.groundLots.find(l=>l.source==='plot'&&l.kind==='rawGrain')};
}
function run(f,limit=500){let n=0;while(!f.harvest()&&n<limit){f.step();n++}assert.ok(f.harvest(),'expected actual harvest batch');return n;}
function ticks(duration){let w=0,n=0;while(w<duration){w+=dt;n++;}return n;}
for(const tools of [0,1])test('WP1 constant field tools='+tools+' uses D actual ticks and yield',()=>{
 const f=field(tools),eta=tools?1:NO_TOOL,n=run(f);
 assert.equal(n,ticks(BASE/eta));assert.equal(f.harvest().amount,BALANCE.farm.barley);console.log('WP RECEIPT',JSON.stringify({tools,ticks:n,seconds:n*dt,amount:f.harvest().amount}));
});
test('WP2 actual tool arrival at 3s integrates old low-rate work',()=>{
 const f=field(0);for(let n=0;n<60;n++)f.step();
 assert.ok(near(f.v.wait/f.v.workCycleBasis,3/low));
 const carrier=f.sim.villagers[1],lot={id:123456,kind:'tool',amount:1,worker:carrier};f.sim.groundLots.push(lot);carrier.lot=lot;f.sim.finishLot(carrier);
 assert.equal(f.sim.resources.tools,1);
 const extra=run(f),expected=ticks(BASE-3*NO_TOOL);assert.ok(Math.abs(extra-expected)<=1,`continued ${extra} vs ${expected} ticks`);
 assert.equal(f.harvest().amount,BALANCE.farm.barley);console.log('WP RECEIPT',JSON.stringify({switch:'arrival',ticks:60+extra,seconds:(60+extra)*dt,amount:f.harvest().amount}));
});
test('WP3 actual last tool wears out at 3s, past effort is preserved',()=>{
 const f=field(1);for(let n=0;n<60;n++)f.step();
 assert.ok(near(f.v.wait/f.v.workCycleBasis,3/BASE));
 f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);assert.equal(f.sim.resources.tools,0);
 const extra=run(f),expected=ticks((BASE-3)/NO_TOOL);assert.ok(Math.abs(extra-expected)<=1,`continued ${extra} vs ${expected} ticks`);
 assert.equal(f.harvest().amount,BALANCE.farm.barley);console.log('WP RECEIPT',JSON.stringify({switch:'wear',ticks:60+extra,seconds:(60+extra)*dt,amount:f.harvest().amount}));
});
test('WP4 ordinary clock with changing happiness threshold and already weighted stone step',()=>{
 const {sim}=field(0);
 const v={wait:3,workCycleBasis:6};sim.advanceProductionClock(v,9,.05);assert.ok(near(v.wait,4.55));
 const stone={wait:3,workCycleBasis:6};sim.advanceProductionClock(stone,9,.025);assert.ok(near(stone.wait,4.525));
});
test('WP5 same-cycle waypoint and complete snapshot retain seconds and duration; new task clears',()=>{
 const f=field(0);for(let n=0;n<60;n++)f.step();
 const {v,sim,snapshot}=f,wait=v.wait,basis=v.workCycleBasis;
 assert.ok(sim.sendVillager(v,v.x,v.z,'toWork',v.job,[{x:v.x,z:v.z,resumeWork:wait,resumeBasis:basis}]));
 const s=snapshot.capture();assert.ok(snapshot.restore(s).ok);
 const cmp=snapshot.compare(s,snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences));
 const r=sim.villagers[0];assert.ok(near(r.path.at(-1).resumeWork,wait)&&near(r.path.at(-1).resumeBasis,basis));
 f.step();assert.equal(r.state,'working');assert.ok(near(r.wait,wait)&&near(r.workCycleBasis,basis));
 sim.releaseVillager(r);assert.equal(r.workCycleBasis,undefined);assert.equal(r.wait,0);
});
test('WP6 save/load matching live task retains saved timer, legacy file cannot borrow future timer, cold reopen remains idle',()=>{
 const f=field(1);for(let n=0;n<40;n++)f.step();
 const {v,sim}=f,wait=v.wait,basis=v.workCycleBasis;
 assert.ok(sim.save());const raw=sim.savedRaw;assert.ok(JSON.parse(raw).productionCycles?.[0]);
 for(let n=0;n<15;n++)f.step();assert.ok(v.wait>wait);
 assert.ok(sim.load());assert.ok(near(v.wait,wait)&&near(v.workCycleBasis,basis));
 const cold=bootGame(719,{nativeRaw:raw,tutorial:false});assert.ok(cold.sim.villagers.every(w=>w.state!=='working'&&w.workCycleBasis===undefined));
 const old=JSON.parse(raw);delete old.productionCycles;sim.setSavedRawForWorkTest(JSON.stringify(old));
 assert.ok(sim.load());assert.ok(!v.workCycleBasis&&v.wait===0);
});
test('WP7 real gather ordinary work uses integrated changing happiness threshold',()=>{
 const f=field(0),{sim,v}=f;for(const p of sim.buildings.filter(p=>p.type==="plot")){p.active=false;p.workers=[];}
 const t=sim.grid.find(t=>sim.canPlace('gather',Math.round(t.wx),Math.round(t.wz),0));
 assert.ok(t);sim.seedBuild('gather',Math.round(t.wx),Math.round(t.wz));const b=sim.buildings.at(-1);
 b.workers=[v];v.job=b;v.state='working';v.wait=0;delete v.workCycleBasis;
 for(let n=0;n<60;n++)f.step();assert.ok(near(v.wait/v.workCycleBasis,3*NO_TOOL/ORDINARY_BASE));
 sim.resources.happiness=0;let n=0;while(!sim.groundLots.some(l=>l.source==='gather')&&n<220){f.step();n++;}
 assert.ok(n>=209&&n<=211,'ordinary continuation '+n*dt);
});
console.log('WORK-PROGRESS-CONTRACTS '+passed+'/'+(passed+failed));
process.exitCode=failed?1:0;
