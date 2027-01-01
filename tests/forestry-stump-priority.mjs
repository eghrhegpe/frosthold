// Real production scheduler on a controlled historic-layout v2 stand. A
// previously reachable selected mature tree is made into a stump fixture;
// no mock pathfinder, no resource grants, no long simulation.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let passed=0,failed=0;
function check(id,title,fn){try{fn();passed++;console.log('PASS FP'+id+' '+title)}catch(e){failed++;console.error('FAIL FP'+id+' '+title,e.stack)}}
function setup(){
 const {sim:s}=bootGame(37,{historicalFrontierFixture:true,tutorial:false}),b=s.buildings.find(b=>b.type==='lumber'),[v,w]=s.villagers;
 for(const p of s.villagers)s.releaseVillager(p);
 b.forestCut=b.forestPlant=true;b.stopAt=null;
 const reset=()=>{b.forestCutTokens=2;b.forestCutClock=s.gameTime;};reset();
 const route=s.lumberApproach(b,v);assert.ok(route);assert.equal(v.planting,false);const id=v.treeId;
 s.releaseVillager(v);reset();assert.ok(s.removeTreeInstance(id));s.stumps.add(id);s.treeRecords[id].state='stump';
 assert.ok(s.forestryPlan(b,null,true).allowedCuts.size>0);
 return {s,b,v,w,id,route,reset};
}
check(1,'reachable unclaimed stump comes before a fresh eligible cut without spending token',()=>{
 const {s,b,v,id}=setup();assert.ok(s.lumberApproach(b,v));assert.equal(v.treeId,id);assert.equal(v.planting,true);assert.equal(b.forestCutTokens,2);
});
check(2,'busy stump is not duplicated; other worker can legitimately cut',()=>{
 const {s,b,v,w,id,route}=setup();Object.assign(v,{job:b,state:'toWork',treeId:id,planting:true,path:route.path});b.workers.push(v);
 assert.ok(s.lumberApproach(b,w));assert.notEqual(w.treeId,id);assert.equal(w.planting,false);assert.equal(b.forestCutTokens,1);
});
check(3,'own existing cut is continued before an unclaimed stump and not debited again',()=>{
 const {s,b,v,id,reset}=setup();b.forestPlant=false;const route=s.lumberApproach(b,v);assert.ok(route);assert.equal(v.planting,false);assert.notEqual(v.treeId,id);const own=v.treeId,rec=s.treeRecords[own];
 Object.assign(v,{job:b,state:'working',treeId:own,planting:false,path:route.path,x:rec.x,z:rec.z});b.workers.push(v);reset();b.forestPlant=true;
 assert.ok(s.lumberApproach(b,v));assert.equal(v.treeId,own);assert.equal(v.planting,false);assert.equal(b.forestCutTokens,2);
});
check(4,'player disables replanting: legal cut still selected',()=>{
 const {s,b,v,id}=setup();b.forestPlant=false;assert.ok(s.lumberApproach(b,v));assert.equal(v.planting,false);assert.notEqual(v.treeId,id);assert.equal(b.forestCutTokens,1);
});
check(5,'physically isolated stump falls back to a reachable cut with normal token calculation',()=>{
 const {s,b,v,id}=setup(),t=s.grid[s.treeRecords[id].cell];
 // Dijkstra uses cardinal neighbours. Isolate only this still-valid forest
 // cell, without introducing a source transformation or mocking the route.
 for(const [x,z] of [[t.x+1,t.z],[t.x-1,t.z],[t.x,t.z+1],[t.x,t.z-1]]){
  const u=s.grid[z*22+x];if(!u||x<0||x>=22||z<0||z>=22)continue;u.type='water';u.road=false;u.bridge=false;
 }
 if(Math.floor(v.x+11)===t.x&&Math.floor(v.z+11)===t.z)Object.assign(v,{x:1.8,z:1.8});
 assert.ok(s.forestryPlan(b,null,true).allowedCuts.size>0);
 const route=s.lumberApproach(b,v);assert.ok(route);assert.equal(v.planting,false);assert.notEqual(v.treeId,id);assert.equal(b.forestCutTokens,1);
});
console.log('FORESTRY-PRIORITY-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
