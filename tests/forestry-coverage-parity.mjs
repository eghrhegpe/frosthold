// C 阶段：forestryPlan 单次空间覆盖/成熟计数与原全树扫描的随机对拍。
// 只比较只读 plan 的 mature、tokens、allowedCuts；不推进采伐时钟、不扣额度。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const { sim } = bootGame(20270102, {
 tutorial:false,
 historicalFrontierFixture:true,
 sourcePatch:src=>`${src}\np2.__cForestRange=forestRange;`
});
const forestRange = sim.p2.__cForestRange;
const yard = sim.buildings.find(b => b.type === 'lumber');
assert.ok(yard);
const all = sim.treeRecords
  .map((p,id)=>({id,p}))
  .filter(o => o.p.cell !== undefined && forestRange(yard, o.id));
assert.ok(all.length >= 10, `fixture should contain lumber-range trees: ${all.length}`);

function mulberry32(seed){
 return function(){
  let t = seed += 0x6D2B79F5;
  t = Math.imul(t ^ t >>> 15, t | 1);
  t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
 };
}
const rng = mulberry32(987654321);
const oldJobs = sim.villagers.map(v => ({job:v.job, planting:v.planting, treeId:v.treeId}));
const tempClaimIds = [];
let checks = 0;

function restoreVillagers(){
 sim.villagers.forEach((v,i)=>Object.assign(v, oldJobs[i]));
 for(let i=sim.villagers.length-1;i>=0;i--){
  if(tempClaimIds.includes(sim.villagers[i].__cClaim)) sim.villagers.splice(i,1);
 }
 tempClaimIds.length=0;
}
function shape(keep, stumps){
 sim.removedTrees.clear();
 sim.stumps.clear();
 const keepSet = new Set(keep);
 for(const {id} of all){
  if(!keepSet.has(id)) sim.removedTrees.add(id);
 }
 for(const id of stumps) sim.stumps.add(id);
}
function claim(id){
 const v={__cClaim:id, job:{type:'lumber'}, planting:false, treeId:id, state:'working'};
 sim.villagers.push(v);
 tempClaimIds.push(v.__cClaim);
}
function plan(b){
 b.forestCutTokens=2;
 b.forestCutClock=sim.gameTime;
 return sim.forestryPlan(b,null,true);
}
function ids(result){
 return [...result.allowedCuts].sort((a,b)=>a-b);
}

try{
 for(let iter=0; iter<400; iter++){
  restoreVillagers();
  const keepCount = 1 + Math.floor(rng()*Math.min(18,all.length));
  const keep = all.slice(0,keepCount).map(o=>o.id);
  const stumpCount = Math.floor(rng()*Math.min(4,keep.length));
  const stumps = keep.slice(0,stumpCount);
  shape(keep,stumps);

  sim.p2.forestry.reserve = Math.floor(rng()*9);
  const huts=[yard];
  const extraCount = rng()<.45 ? 1 : 0;
  for(let i=0;i<extraCount;i++){
   const dx=(rng()*2-1)*3.5, dz=(rng()*2-1)*3.5;
   const b={
    id:`c-coverage-${iter}-${i}`, type:'lumber', x:yard.x+dx, z:yard.z+dz,
    progress:1, active:rng()<.9, forestCut:rng()<.9, forestPlant:false,
    forestCutTokens:2, forestCutClock:sim.gameTime
   };
   sim.buildings.push(b);
   huts.push(b);
  }

  const claimCount = Math.floor(rng()*Math.min(keep.length,5));
  for(let i=0;i<claimCount;i++) claim(keep[Math.floor(rng()*keep.length)]);

  for(const b of huts){
   const spatial = plan(b);
   sim.p2.forestry.setSpatialCoverage(false);
   const legacy = plan(b);
   sim.p2.forestry.setSpatialCoverage(true);
   assert.equal(spatial.mature, legacy.mature, `mature mismatch iter=${iter} hut=${b.id}`);
   assert.equal(spatial.cutAllowed, legacy.cutAllowed, `cutAllowed mismatch iter=${iter} hut=${b.id}`);
   assert.equal(spatial.tokens, legacy.tokens, `tokens mismatch iter=${iter} hut=${b.id}`);
   assert.deepEqual(ids(spatial), ids(legacy), `allowedCuts mismatch iter=${iter} hut=${b.id}`);
   checks++;
  }
  for(let i=sim.buildings.length-1;i>=0;i--){
   if(String(sim.buildings[i].id).startsWith('c-coverage-')) sim.buildings.splice(i,1);
  }
 }
 restoreVillagers();
}finally{
 sim.p2.forestry.setSpatialCoverage(true);
}

const stats=sim.p2.forestry.stats;
console.log(JSON.stringify({ok:true,checks,iterations:400,stats},null,2));
