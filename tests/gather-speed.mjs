// Controlled short quota/production contracts; GS9 is a genuine paid fresh-world action.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
const dt=.05,near=(a,b,eps=1e-8)=>Math.abs(a-b)<=eps;
const GY=BALANCE.gatherYield,BASE=BALANCE.workInterval,WEAR_EDGE=BALANCE.toolWearLimit-1;
const eta=(tools,posts=2)=>TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*Math.min(1,tools/posts);
const WEAR_PER_POINT=BALANCE.toolWearSecondsPerPoint??9;
const totalWear=(ticks,tools,actual=2)=>ticks*dt*Math.min(actual,tools)/WEAR_PER_POINT;
function fixture(tools,bonus=false){
 const {sim,api,snapshot}=bootGame(37,{tutorial:false});
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});
 function add(type,at=null){const sites=api.sites(type,sim.grid.length);const [x,z,rot]=at?sites.sort((a,b)=>Math.hypot(a[0]-at.x,a[1]-at.z)-Math.hypot(b[0]-at.x,b[1]-at.z))[0]:sites[0];sim.seedBuild(type,x,z,rot);return sim.buildings.at(-1)}
 const hut=add('gather'),v=sim.villagers[0],second=add('gather',hut),w=sim.villagers[1];
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;sim.resources.food=0;sim.resources.foodTypes={grain:0,vegetable:0,protein:0,fruit:0,bread:0};
 for(const [b,q,wait] of [[hut,v,0],[second,w,-1000]]){b.stopAt=100;b.active=true;b.workers=[q];Object.assign(q,{job:b,state:'working',wait,x:b.x+1,z:b.z,tx:b.x+1,tz:b.z});}
 if(bonus){sim.resources.peopleExperiment=true;for(const actor of sim.villagers)actor.age=3600;v.educated=true;const market=add('market',v),vendor=sim.villagers[2];market.workers=[vendor];vendor.job=market;vendor.state='working';vendor.wait=-1000;}
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt)};
 const used=()=>Object.values(sim.forageSeasonState().used).reduce((a,b)=>a+b,0);
 assert.equal(sim.p2.tools.actual(),2);
 return {sim,api,snapshot,hut,second,v,w,step,used,lot:()=>sim.groundLots.find(l=>l.source==='gather'&&l.kind==='food')};
}
function cycle(f,max=250){let n=0;while(!f.lot()&&n<max){f.step();n++}assert.ok(f.lot(),'no production batch');return n;}
function ticks(duration){let x=0,n=0;while(x<duration){x+=dt;n++}return n}
let passes=0,failed=0;function check(name,fn){try{fn();console.log('PASS',name);passes++}catch(e){console.log('FAIL',name,e.stack);failed++}}
for(const tools of [0,1,2])check('GS1/'+tools,()=>{
 const f=fixture(tools),n=cycle(f);
 console.log('GS OBSERVED',JSON.stringify({tools,seconds:n*dt,drop:f.lot().amount,seasonUsed:f.used()}));
 assert.equal(n,ticks(BASE/eta(tools)));assert.equal(f.lot().amount,GY);assert.equal(f.used(),GY);assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,tools))<.01,`wear ${f.sim.resources.toolWear}`);
 const l=f.lot(),carrier=f.sim.villagers[3];carrier.lot=l;l.worker=carrier;const before=f.sim.deliveries.food;f.sim.finishLot(carrier);assert.equal(f.sim.deliveries.food-before,GY);assert.equal(f.used(),GY);
 console.log('GS RECEIPT',JSON.stringify({tools,seconds:n*dt,drop:GY,seasonUsed:f.used(),delivered:GY}));
});
check('GS2 midcycle arrival',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();assert.ok(near(f.v.wait/f.v.workCycleBasis,3*TOOL_RULE.noToolMult/BASE));
 const c=f.sim.villagers[3],l={id:99999,kind:'tool',amount:2,worker:c};f.sim.groundLots.push(l);c.lot=l;f.sim.finishLot(c);
 assert.equal(f.sim.resources.tools,2);const n=cycle(f),expected=ticks(BASE-3*TOOL_RULE.noToolMult);assert.ok(Math.abs(n-expected)<=1,`arrival continuation ${n} vs ${expected} ticks`);assert.equal(f.lot().amount,GY);assert.equal(f.used(),GY);assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,2))<.01,`wear ${f.sim.resources.toolWear}`);console.log('GS RECEIPT',JSON.stringify({switch:'arrival',seconds:(60+n)*dt}));
});
check('GS3 midcycle wear',()=>{
 const f=fixture(2);for(let i=0;i<60;i++)f.step();assert.ok(near(f.v.wait/f.v.workCycleBasis,.5));
 f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);
 assert.equal(f.sim.resources.tools,0);const n=cycle(f),expected=ticks((BASE-3)/TOOL_RULE.noToolMult);assert.ok(Math.abs(n-expected)<=1,`wear continuation ${n} vs ${expected} ticks`);assert.equal(f.used(),GY);assert.equal(f.lot().amount,GY);console.log('GS RECEIPT',JSON.stringify({switch:'wear',seconds:(60+n)*dt}));
});
check('GS4 education+market',()=>{
 const f=fixture(1,true);const boosted=GY;assert.ok(f.sim.forageRangeStats(f.hut).seasonRemaining>=GY,'bonus fixture needs unexhausted forest capacity');const n=cycle(f);assert.equal(n,ticks(BASE/eta(1)));assert.ok(near(f.lot().amount,boosted));assert.ok(near(f.used(),f.lot().amount));console.log('GS RECEIPT',JSON.stringify({bonus:f.lot().amount,time:n*dt}));
});
check('GS5 partial tail, shared exhaustion, season reset',()=>{
 const f=fixture(1),a=f.sim.forestTrees(f.hut),policy=f.sim.foragePolicy(),treeCap=policy.perTreeSeasonYield,cellCap=policy.perCellSeasonYield;
 // Derive the independent expected amount from raw tree identities and declared policy, not the engine's quota routine.
 const counts=new Map();for(const i of a){const cell=f.sim.treeRecords[i].cell;counts.set(cell,(counts.get(cell)||0)+1)}
 const total=[...counts.values()].reduce((n,k)=>n+Math.min(k*treeCap,cellCap),0);
 assert.ok(total>=GY);assert.ok(near(f.sim.forageRangeStats(f.hut).seasonRemaining,total));
 const peer={x:f.hut.x+.001,z:f.hut.z};assert.equal(f.sim.forestTrees(peer).length,a.length);
 const challenge=bootGame(37,{first30:true}),cv=challenge.sim;
 const ui=cv.lessonGrainView(cv.lessonFlow(),cv.lessonCropEta());
 assert.ok(ui.includes('每棵成树每季 '+treeCap+' 粮')&&ui.includes('每林格合计最多 '+cellCap+' 粮')&&ui.includes('狩猎独立鹿群'),'challenge renderer must describe current rules');
 cv.save();const legacy=JSON.parse(cv.savedRaw);legacy.features.wildlife=false;
 const old=bootGame(37,{nativeRaw:JSON.stringify(legacy)}).sim;
 const oldUI=old.lessonGrainView(old.lessonFlow(),old.lessonCropEta());
 assert.ok(oldUI.includes('采集与历史森林式狩猎共享'),'legacy mode renderer must not describe separate deer');
 assert.ok(near(f.sim.regularForageTake(peer,total-.5),total-.5));
 assert.ok(f.sim.forageLeft(f.hut));cycle(f);assert.ok(near(f.lot().amount,.5));assert.ok(near(f.used(),total));
 assert.equal(f.sim.forageLeft(peer),false);assert.ok(near(f.sim.regularForageTake(peer,GY),0));const used=f.sim.forageSeasonState().used;
 assert.ok(Object.values(used).every(x=>x<=treeCap+1e-8));
 const cellsUsed=new Map();for(const [id,n] of Object.entries(used)){const cell=f.sim.treeRecords[Number(id)].cell;cellsUsed.set(cell,(cellsUsed.get(cell)||0)+n)}
 assert.ok([...cellsUsed.values()].every(n=>n<=cellCap+1e-8));
 assert.ok(f.sim.save());assert.ok(f.sim.load());assert.equal(f.sim.forageLeft(peer),false);
 f.sim.setSeasonForWorkTest((f.sim.seasonIndex+1)%4);assert.ok(f.sim.forageLeft(peer));assert.equal(f.used(),0);
});
check('GS6 no forest/empty quota produce nothing and no wear',()=>{
 for(const empty of ['noForest','quota']){
  const f=fixture(1);f.sim.releaseVillager(f.w);if(empty==='quota')f.sim.regularForageTake(f.hut,1e6);else for(const i of f.sim.forestTrees(f.hut))f.sim.removeTreeInstance(i);
  const before=f.used();for(let i=0;i<250;i++)f.step();assert.equal(f.lot(),undefined);assert.equal(f.used(),before);assert.equal(f.sim.resources.toolWear,0);assert.equal(f.v.job,null);
 }
});
check('GS7 exact GameSnapshot restore',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();
 const saved=f.snapshot.capture();const held=f.v.wait/f.v.workCycleBasis;
 assert.ok(near(held,3*TOOL_RULE.noToolMult/BASE));const n=cycle(f),future=f.snapshot.capture(),used=f.used(),amount=f.lot().amount;
 assert.ok(f.snapshot.restore(saved).ok);assert.ok(f.snapshot.compare(saved,f.snapshot.capture()).equal);assert.equal(cycle(f),n);const cmp=f.snapshot.compare(future,f.snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences));assert.equal(f.used(),used);assert.equal(f.lot().amount,amount);
});
check('GS8 native matching live task restore; cold reopen no stale basis',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();const basis=f.v.workCycleBasis,elapsed=f.v.wait;assert.ok(f.sim.save());const raw=f.sim.savedRaw;
 for(let i=0;i<20;i++)f.step();assert.ok(f.v.wait>elapsed);assert.ok(f.sim.load());assert.ok(near(f.v.wait,elapsed)&&near(f.v.workCycleBasis,basis));cycle(f);assert.equal(f.used(),GY);assert.equal(f.lot().amount,GY);
 const cold=bootGame(37,{nativeRaw:raw,tutorial:false});assert.ok(cold.sim.villagers.every(v=>v.workCycleBasis===undefined));assert.equal(cold.sim.resources.tools,0);
});
check('GS9 genuine zero-stock starter gather',()=>{
 const {sim,api}=bootGame(37,{tutorial:false}); const o=api.observe();
 assert.deepEqual([o.resources.wood,o.resources.stone,o.tools.stock,o.resources.food],[0,0,0,0]);
 const [x,z,rot]=api.sites('gather',1)[0];assert.ok(api.execute({type:'build',building:'gather',x,z,rot}).ok);
 const batches=new Map();let receipt=null;
 sim.installLaborEvents({
   drop(v,b,j,lots){for(const l of lots)if(l.source==='gather')batches.set(l.id,l.amount);},
   finishLot(v,l,remaining,d0,d1){if(receipt===null&&batches.has(l.id)&&d1.food>d0.food)receipt={id:l.id,amount:d1.food-d0.food};},
   sow(){},frost(){}
 });
 for(let t=0;t<120&&!receipt;t+=5)assert.ok(api.advance(5).ok);
 console.log('GS BOOT OBSERVED',JSON.stringify({time:sim.gameTime,batches:[...batches],receipt,stock:sim.resources.food,tools:sim.resources.tools}));
 assert.ok(receipt&&receipt.amount===GY&&batches.get(receipt.id)===GY);
 assert.equal(sim.resources.tools,0);assert.equal(sim.resources.stone,0);assert.equal(sim.resources.toolWear,0);
});
console.log('GATHER-SPEED-CONTRACTS '+passes+'/'+(passes+failed));process.exitCode=failed?1:0;
