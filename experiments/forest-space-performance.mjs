// Compare the prior full-tree range scan with the geometry bucket index in
// actual GameAPI cold placement. One old/new pair per dimension, never a
// full-year matrix; use an external timeout for the intentionally slow 128.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const size=Number(process.argv.find(x=>x.startsWith('--size='))?.split('=')[1]??64),seed=11;
assert.ok([22,36,64,128].includes(size));
const expanded=size>36,query='?new=1&seed='+seed+'&size='+size+'&tutorial=0';
const oldForest=`function forestTrees(b){
 let cached=nearTrees.get(b);
 if(cached?.version!==forestPositionsVersion){
  const ids=treePositions.map((p,i)=>({i,d:Math.hypot(p.x-b.x,p.z-b.z)}))
   .filter(p=>p.d<=4.5).sort((a,b)=>a.d-b.d).map(p=>p.i);
  nearTrees.set(b,cached={version:forestPositionsVersion,ids});
 }
 return cached.ids.filter(i=>!removedForest.has(i)&&!grid[treePositions[i].cell].build);
}
`;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const measure=fn=>{const c=process.cpuUsage(),start=performance.now(),value=fn(),u=process.cpuUsage(c);return {value,wallMs:performance.now()-start,cpuMs:(u.user+u.system)/1000}};
const sourcePatch=reference=>src=>{
 if(expanded){
  const anchor='const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;';
  assert.equal(src.split(anchor).length,2);
  src=src.replace(anchor,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;');
 }
 if(reference){
  const i=src.indexOf('function forestTrees(b){'),j=src.indexOf('function forestHabitatCount(',i);
  assert.ok(i>=0&&j>i);src=src.slice(0,i)+oldForest+src.slice(j);
 }
 return src;
};
const instrument=`
let calls=0,forestMs=0,checks=0,indexBuilds=0,indexSeen=null;
const origRange=forestTrees,origPlace=canPlace,origIndex=forestFoodBuckets;
forestTrees=function(...args){calls++;const t=performance.now();try{return origRange.apply(this,args)}finally{forestMs+=performance.now()-t}};
canPlace=function(...args){checks++;return origPlace.apply(this,args)};
forestFoodBuckets=function(...args){const value=origIndex.apply(this,args);if(value!==indexSeen){indexSeen=value;indexBuilds++}return value};
globalThis.__experimentProbe={siteScan:gameApiSiteScan,findPath,bootError:WORLD_BOOT.error,reset(){calls=0;forestMs=0;checks=0;indexBuilds=0},stats(){return {calls,forestMs,checks,indexBuilds}}};`;
const exact=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
function run(reference){
 const {sim,api,snapshot}=bootGame(seed,{search:query,sourcePatch:sourcePatch(reference),experimentPatch:instrument});
 const p=sim.experimentProbe,initial=api.observe(),states=[snapshot.capture()],receipts=[];
 assert.equal(p.bootError,null);assert.equal(sim.GRID_W,size);assert.equal(sim.GRID_H,size);
 assert.equal(initial.population.count,5);for(const k of ['food','wood','stone','firewood','ore','tools'])assert.equal(initial.resources[k],0);
 const camp=initial.frontierLayout.selectedCamp;assert.ok(camp);
 const advance=s=>{const r=api.advance(s);assert.ok(r.ok,JSON.stringify(r));receipts.push(r);states.push(snapshot.capture());};
 const execute=a=>{const r=api.execute(a);assert.ok(r.ok,JSON.stringify(r));receipts.push(r);states.push(snapshot.capture());};
 execute({type:'build',building:'gather',x:camp[0],z:camp[1],rot:0});advance(20);
 const picked=[];
 for(const c of api.clearingSites('fell',64)){
  const t=sim.grid[c.z*size+c.x];if(Math.hypot(t.wx-camp[0],t.wz-camp[1])<=4.8)continue;
  if(!p.findPath(sim.depotCenter.x,sim.depotCenter.z,t.wx,t.wz).length)continue;
  picked.push({x:c.x,z:c.z});if(picked.length===3)break;
 }
 assert.equal(picked.length,3);execute({type:'clearCells',tool:'fell',cells:picked});advance(70);
 const end=api.observe();assert.equal(end.population.count,5);assert.ok(Math.abs(sim.gameTime-90)<1e-6);
 // Cold full siteScan is the exact authoritative ordered list behind public
 // api.sites. Warm public query must not trigger another placement scan.
 p.reset();const cold=measure(()=>p.siteScan('gather'));const stats=p.stats();assert.ok(stats.checks>0);
 p.reset();const warm=measure(()=>api.sites('gather',3));assert.equal(p.stats().checks,0);
 exact(warm.value,cold.value.ordered.slice(0,3));states.push(snapshot.capture());
 return {snapshot,states,receipts,ordered:cold.value.ordered,report:{treeRecords:sim.treeRecords.length,candidates:cold.value.count,coldWallMs:cold.wallMs,coldCpuMs:cold.cpuMs,coldStats:stats,warmWallMs:warm.wallMs,wood:end.resources.wood,food:end.resources.food,health:end.population.health}};
}
// Optional integrated follow-up: verify against the previously recorded
// ordered list without repeating the ~39-second historical scan.
if(process.argv.includes('--index-only')){
 const b=run(false),expected={22:'67a792aab881e92fa6477e744950643ca797ce37367399d2781f37f96fbd376a',36:'23eceb8006d0716be3b818215ff2ed190bd317edf97001d66e6bcb1468b31510',64:'4c3d3011d996ad5dbf7c36dc406de22b6cfaf04ea3c2079c12940ef331055b78',128:'8b026ac1f1af260027841787325912659f240f6c8294bc2fc04d080be67f278c'};
 const orderedSha256=hash(JSON.stringify(b.ordered));assert.equal(orderedSha256,expected[size]);
 console.log(JSON.stringify({kind:'integrated-index-only',size,seed,orderedSha256,matchedPrior:true,htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),guardSourceSha256:hash(fs.readFileSync(new URL('../src/40-pathfinding.js',import.meta.url))),report:b.report},null,2));process.exit(0);
}
const a=run(true);console.log('REFERENCE',size,JSON.stringify(a.report));
const b=run(false);console.log('INDEX',size,JSON.stringify(b.report));
exact(a.receipts,b.receipts);exact(a.ordered,b.ordered);assert.equal(a.states.length,b.states.length);
const normalized=v=>({...v,state:{...v.state,world:{...v.state.world,id:'forest-space-probe'}}});
for(let i=0;i<a.states.length;i++){
 const c=b.snapshot.compare(normalized(a.states[i]),normalized(b.states[i]));assert.ok(c.equal,JSON.stringify(c));
}
console.log(JSON.stringify({size,expanded,seed,sourceHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),sourceSha256:hash(fs.readFileSync(new URL('../src/48-first-30.js',import.meta.url))),referenceSha256:hash(oldForest),checkpoints:a.states.length,orderedSha256:hash(JSON.stringify(b.ordered)),reference:a.report,index:b.report,exact:true},null,2));
