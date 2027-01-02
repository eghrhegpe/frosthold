// Controlled short world fixtures: real forestry claims, production clocks and lots.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
const dt=.05,close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const BASE=BALANCE.workInterval, WEAR_EDGE=BALANCE.toolWearLimit-1;
const eta=(tools,posts=2)=>TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*Math.min(1,tools/posts);
const WEAR_PER_POINT=BALANCE.toolWearSecondsPerPoint??9;
const totalWear=(ticks,tools,actual=2)=>ticks*dt*Math.min(actual,tools)/WEAR_PER_POINT;
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
function fixture(tools,species='oak',plant=false){
 const {sim,api,snapshot}=bootGame(37,{tutorial:false,historicalFrontierFixture:true});
 const yard=sim.buildings.find(b=>b.type==='lumber'),v=sim.villagers[0],w=sim.villagers[1];
 for(const b of sim.buildings){b.active=b===yard;b.workers=[];}
 for(const actor of sim.villagers)Object.assign(actor,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;
 yard.forestCut=!plant;yard.forestPlant=plant;yard.plantSpecies=species;yard.stopAt=null;
 const plan=sim.forestryPlan(yard),mature=plan.mature;
 const beforeIds=new Set(sim.treeRecords.map(t=>t.id));
 const ap=sim.lumberApproach(yard,v);assert.ok(ap);assert.equal(v.planting,plant);
 const id=v.treeId,rec=id>=0?sim.treeRecords[id]:null, tile=id<0?sim.grid[~id]:null;
 if(rec&&!plant)rec.species=species; // controlled species on same actual selected tree ID
 assert.ok(plant||plan.allowedCuts.has(id));
 const xy=rec?{x:rec.x,z:rec.z}:{x:tile.wx,z:tile.wz};
 yard.workers=[v];Object.assign(v,{job:yard,state:'working',wait:0,...xy,tx:xy.x,tz:xy.z});
 if(!plant){assert.ok(sim.forestReservedIds().has(id));assert.ok(!sim.forestryPlan(yard).allowedCuts.has(id));}
 const spots=api.sites('gather',20);assert.ok(spots.length);
 // Keep the helper gather hut footprint off every live tree cell and the
 // selected target cell; the wider forestry range reaches farther targets.
 const targetCell=rec?rec.cell:(id<0?~id:-1);
 const spot=spots.find(s=>!sim.footprintCells('gather',s[0],s[1],s[2]||0).some(t=>{const c=sim.grid.indexOf(t);return c===targetCell||sim.treeRecords.some(r=>!sim.removedTrees.has(r.id)&&r.cell===c);}));
 assert.ok(spot);
 sim.seedBuild('gather',...spot);const other=sim.buildings.at(-1);
 other.active=true;other.stopAt=null;other.workers=[w];Object.assign(w,{job:other,state:'working',wait:-1000,readyAt:0});
 assert.equal(sim.p2.tools.actual(),plant?1:2);
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt)};
 return {sim,api,snapshot,id,rec,plant,mature,beforeIds,step,get v(){return sim.villagers[0]},get yard(){return sim.buildings.find(b=>b.type==='lumber')},lot:()=>sim.groundLots.find(l=>l.source==='lumber'&&l.kind==='wood')};
}
function ticks(seconds){let n=0,x=0;while(x<seconds){x+=dt;n++}return n;}
function finish(f){let n=0;while((f.plant?f.v.job===f.yard:!f.lot())&&n<220){f.step();n++;}assert.ok(f.plant?f.v.job!==f.yard:f.lot());return n;}
for(const species of ['oak','pine'])for(const tools of [0,1,2])check(`LS1 ${species} tools=${tools}`,()=>{
 const f=fixture(tools,species),n=finish(f),q=1;
 assert.equal(n,ticks(BASE/eta(tools)));assert.equal(f.lot().amount,q);assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,tools))<.01,`wear ${f.sim.resources.toolWear}`);
 assert.ok(f.sim.stumps.has(f.id)&&f.sim.removedTrees.has(f.id));assert.equal(f.sim.treeRecords[f.id].state,'stump');assert.equal(f.sim.forestMatureIn(f.yard),f.mature-1);
 const lot=f.lot(),c=f.sim.villagers[3];c.lot=lot;lot.worker=c;const d=f.sim.deliveries.wood;f.sim.finishLot(c);close(f.sim.deliveries.wood-d,q);
 console.log('LS RECEIPT',JSON.stringify({species,tools,eta,seconds:n*dt,treeId:f.id,trees:1,batch:q,delivered:q,wear:f.sim.resources.toolWear}));
});
check('LS2 delivery during cut preserves previous work',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();close(f.v.wait/f.v.workCycleBasis,3*TOOL_RULE.noToolMult/BASE);
 const c=f.sim.villagers[3],lot={id:99999,kind:'tool',amount:2,worker:c};f.sim.groundLots.push(lot);c.lot=lot;f.sim.finishLot(c);assert.equal(f.sim.resources.tools,2);
 const n=finish(f),expected=ticks(BASE-3*TOOL_RULE.noToolMult);assert.ok(Math.abs(n-expected)<=1,`delivery continuation ${n} vs ${expected} ticks`);assert.equal(f.lot().amount,1);assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,2))<.01,`wear ${f.sim.resources.toolWear}`);
 console.log('LS RECEIPT',JSON.stringify({switch:'delivery',seconds:(60+n)*dt,batch:f.lot().amount}));
});
check('LS3 wear then restore preserves remaining cut and claims',()=>{
 const f=fixture(2);for(let i=0;i<60;i++)f.step();close(f.v.wait/f.v.workCycleBasis,.5);
 const state=f.snapshot.capture();const expected=ticks((BASE-3)/TOOL_RULE.noToolMult);const run=()=>{for(let i=0;i<2;i++){f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);}assert.equal(f.sim.resources.tools,0);const n=finish(f);assert.ok(Math.abs(n-expected)<=1,`wear continuation ${n} vs ${expected} ticks`);assert.equal(f.lot().amount,1);return n;};
 const n=run(),future=f.snapshot.capture();assert.ok(f.snapshot.restore(state).ok);assert.equal(f.v.treeId,f.id);close(f.v.wait/f.v.workCycleBasis,.5);
 assert.equal(run(),n);const cmp=f.snapshot.compare(future,f.snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences));
 console.log('LS RECEIPT',JSON.stringify({switch:'wear',seconds:(60+n)*dt,batch:f.lot().amount,restore:true}));
});
for(const species of ['oak','pine'])for(const tools of [0,2])check(`LS4 planting ${species} tools=${tools}`,()=>{
 const f=fixture(tools,species,true),n=finish(f);assert.equal(n,ticks(BASE));assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,tools,1))<.01,`wear ${f.sim.resources.toolWear}`);assert.equal(f.lot(),undefined);
 const newTree=f.sim.treeRecords.find(r=>!f.beforeIds.has(r.id));assert.ok(newTree);assert.equal(newTree.species,species);assert.equal(newTree.state,'sapling');assert.equal(f.sim.saplingIds.get(newTree.id),species==='pine'?4:6);
 assert.equal(f.sim.forestMatureIn(f.yard),f.mature);console.log('LS RECEIPT',JSON.stringify({species,tools,plantSeconds:n*dt,id:newTree.id,growLeft:f.sim.saplingIds.get(newTree.id)}));
});
console.log(`LUMBER-SPEED-CONTRACTS ${passed}/${passed+failed}`);process.exitCode=failed?1:0;
