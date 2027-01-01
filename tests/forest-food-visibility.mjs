import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const fresh=()=>bootGame(37,{tutorial:false});
const json=x=>JSON.parse(JSON.stringify(x));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const pick=(sim,api)=>{const [x,z,rot]=api.sites('gather',12).find(([x,z])=>sim.forestTrees({x,z}).length>=12);return {x,z,rot,type:'gather'};};
let passed=0;function check(name,fn){try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name,e.stack);process.exitCode=1;}}
check('FV1 actual placement preview excludes own footprint, API parity and no ledger mutation',()=>{
 const {sim,api}=fresh(),b=pick(sim,api),foot=new Set(sim.footprintCells('gather',b.x,b.z,b.rot));
 const ids=sim.forestTrees(b).filter(i=>!foot.has(sim.grid[sim.treeRecords[i].cell]));
 const raw=JSON.stringify(sim.resources.forestForage);
 const q=api.explain({building:'gather',x:b.x,z:b.z,rot:b.rot}).building.forage;
 assert.ok(q.matureTrees>=9);assert.equal(q.matureTrees,ids.length);
 assert.equal(q.forestCells,new Set(ids.map(i=>sim.treeRecords[i].cell)).size);
 assert.ok(q.seasonCapacity>0);close(q.seasonRemaining,q.seasonCapacity);
 sim.setMode('gather');sim.rotation=b.rot;const preview=sim.showWorkRange(b.x,b.z);
 assert.ok(preview.includes(`有效林地 ${q.forestCells} 格`)&&preview.includes(`成树 ${q.matureTrees} 棵`)&&preview.includes('本季共享额度'));
 assert.equal(JSON.stringify(sim.resources.forestForage),raw);
});
check('FV2 real paid construction and inspected data match projected forest',()=>{
 const {sim,api}=fresh(),b=pick(sim,api),q=api.explain({building:'gather',x:b.x,z:b.z,rot:b.rot}).building.forage;
 const r=api.execute({type:'build',building:'gather',x:b.x,z:b.z,rot:b.rot});assert.ok(r.ok);
 const hut=sim.buildings.at(-1);assert.equal(hut.type,'gather');
 assert.deepEqual(json(api.explain({buildingId:hut.id}).building.forage),json(q));
 const o=api.observe().buildings.find(x=>x.id===hut.id);assert.deepEqual(json(o.forage),json(q));
 // The same inspector facts function serves the real game UI after completion.
 const f=fresh(),site=pick(f.sim,f.api);f.sim.seedBuild('gather',site.x,site.z);
 const h=f.sim.buildings.at(-1),info=f.api.explain({buildingId:h.id});assert.ok(info.detail.includes('有效林地')&&info.detail.includes('可采'));
});
check('FV3 shared deduction is visible from overlapping viewpoints',()=>{
 const {sim,api}=fresh(),b=pick(sim,api),peer={x:b.x+.001,z:b.z};
 const a=sim.forageRangeStats(b),p=sim.forageRangeStats(peer);assert.ok(a.seasonRemaining>3);
 assert.deepEqual(json(a),json(p));assert.equal(sim.regularForageTake(b,3),3);
 const next=sim.forageRangeStats(peer);close(next.seasonRemaining,p.seasonRemaining-3);close(next.seasonUsed,3);
});
check('FV4 observation after season switch does not write a new ledger',()=>{
 const {sim,api}=fresh(),b=pick(sim,api);sim.regularForageTake(b,3);
 const raw=JSON.stringify(sim.resources.forestForage);sim.setSeasonForWorkTest((sim.seasonIndex+1)%4);
 const q=sim.forageRangeStats(b);close(q.seasonRemaining,q.seasonCapacity);close(q.seasonUsed,0);
 assert.equal(JSON.stringify(sim.resources.forestForage),raw);
});
console.log('FOREST-FOOD-VISIBILITY '+passed+'/4');if(passed!==4)process.exitCode=1;
