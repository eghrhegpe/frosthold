// Native A* regression: frozen sorted reference, identical map/terrain/actors.
// --benchmark additionally replays the same fixed strict player actions and real
// saved midgame from cold boot. Only A* frontier queue differs between arms.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from '../experiments/game-api.mjs';

const sortedReference=`function findPath(sx,sz,tx,tz){
 const toCell=(x,z)=>({x:clamp(Math.floor(x+HALF_W),0,GRID_W-1),z:clamp(Math.floor(z+HALF_H),0,GRID_H-1)});
 const rawS=toCell(sx,sz),rawG=toCell(tx,tz),s0=nearestWalkableCell(rawS.x,rawS.z),goal=nearestWalkableCell(rawG.x,rawG.z);
 if(!s0||!goal)return [];
 const hStep=hasStoneRoad?STONE_ROAD_TRAVEL_COST:.82;
 const key=(x,z)=>z*GRID_W+x,open=[{...s0,g:0,f:hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z))}],came=new Map(),cost=new Map([[key(s0.x,s0.z),0]]),closed=new Set();
 while(open.length){open.sort((a,b)=>a.f-b.f);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;
  if(n.x===goal.x&&n.z===goal.z){const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}return path.reverse()}
  closed.add(nk);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!walkable(x,z)||closed.has(k))continue;const step=travelCost(grid[k]),ng=n.g+step;if(ng<(cost.get(k)??Infinity)){cost.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng,f:ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z))})}}
 }
 return [];
}
`;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const json=x=>JSON.stringify(x);
const oldSource=src=>{
 const start=src.indexOf('function findPath(sx,sz,tx,tz){'),end=src.indexOf('// Multi-target Dijkstra',start);
 assert.ok(start>=0&&end>start,'A* source anchor');
 return src.slice(0,start)+sortedReference+src.slice(end);
};
const patch='globalThis.__experimentProbe={findPath,walkable};';
function host(seed,options,reference=false){
 return bootGame(seed,{...options,experimentPatch:patch,...(reference?{sourcePatch:oldSource}:{})});
}
function compare(a,b){
 // Independent fresh strict starts receive different wall-clock world IDs.
 // No other state/runtime field is normalized.
 const normalize=v=>({...v,state:{...v.state,world:{...v.state.world,id:'path-test'}}});
 const c=a.state.world.id===b.state.world.id?cmp(a,b):cmp(normalize(a),normalize(b));assert.ok(c.equal,JSON.stringify(c));
}
let cmp;
const fixture=fs.readFileSync(new URL('../experiments/fixtures/warehouse-fixture-seed77-12y.json',import.meta.url),'utf8');
const traceRaw=fs.readFileSync(new URL('../experiments/fixtures/arena-v1.json',import.meta.url),'utf8');
const trace=JSON.parse(traceRaw).requests;
let pathCount=0;
function paths(seed,options){
 const a=host(seed,options,true),b=host(seed,options);cmp=b.snapshot.compare;
 const run=({sim})=>{
  const land=sim.grid.filter(t=>sim.experimentProbe.walkable(t.x,t.z));
  // Explicit stone-road test geometry, not an economic simulation.
  sim.resources.stone=1000;
  const clear=land.filter(t=>!t.build&&t.type==='grass'&&!t.road&&!sim.treeRecords.some(r=>r.cell===t.z*sim.GRID_W+t.x&&!sim.removedTrees.has(r.id)));
  let built=0;
  for(const t of clear){if(sim.pave([t],true,{stone:true}))built++;if(built===4)break;}
  assert.equal(built,4);assert.equal(sim.hasStoneRoad,true);
  return sim;
 };
 const r=a.sim.experimentProbe.findPath,n=b.sim.experimentProbe.findPath;
 let rng=seed;const next=n=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)%n);
 const pairs=Array.from({length:120},()=>[a.sim.grid[next(a.sim.grid.length)],a.sim.grid[next(a.sim.grid.length)]]);
 // Endpoints include blocked terrain, boundaries, equal scores, and same cell.
 pairs.push([a.sim.grid[0],a.sim.grid[0]], [a.sim.grid[0],a.sim.grid.at(-1)]);
 for(const mode of ['base','stone']){
  if(mode==='stone'){run(a);run(b);assert.equal(a.sim.hasStoneRoad,b.sim.hasStoneRoad);}
  for(const [s,t] of pairs){
   assert.equal(json(n(s.wx,s.wz,t.wx,t.wz)),json(r(s.wx,s.wz,t.wx,t.wz)));
   pathCount++;
  }
 }
}
paths(11,{tutorial:false});
paths(37,{search:'?new=1&seed=37&w=19&h=21&tutorial=0'});
paths(719,{search:'?new=1&seed=719&w=36&h=36&tutorial=0'});
console.log('PASS PQ1 '+pathCount+' exact paths on three maps');
function replay(reference,kind,limit){
 const h=kind==='strict'?host(11,{tutorial:false},reference):host(77,{nativeRaw:fixture},reference);
 const {sim,api,snapshot}=h;cmp=snapshot.compare;
 const states=[snapshot.capture()],receipts=[];let ms=0,ticks=0;
 const advance=seconds=>{
  const start=sim.gameTime,t=performance.now(),r=api.advance(seconds);
  ms+=performance.now()-t;
  assert.ok(r.ok,JSON.stringify(r));assert.ok(Math.abs(sim.gameTime-start-seconds)<1e-5);
  ticks+=Math.round(seconds*20);receipts.push(r);
  states.push(snapshot.capture());
 };
 if(kind==='strict'){
  for(const row of trace){
   const req=row.request;
   if(sim.gameTime>=limit-1e-6)break;
   if(req.op==='execute'){
    const start=performance.now();receipts.push(api.execute(req.action));ms+=performance.now()-start;
    states.push(snapshot.capture());
   }else if(req.op==='advance'){
    const dt=Math.round((Math.min(limit,row.observation.time)-sim.gameTime)*20)/20;
    if(dt>0)advance(dt);
   }
  }
 }else{
  for(let t=0;t<limit;){const dt=Math.min(15,limit-t);advance(dt);t+=dt;}
 }
 assert.equal(ticks,limit*20);
 return {states,receipts,ticks,ms,summary:{time:sim.gameTime,pop:sim.villagers.length,food:sim.resources.food,health:sim.resources.health}};
}
function pair(a,b){
 assert.equal(a.states.length,b.states.length);
 assert.equal(json(a.receipts),json(b.receipts));
 for(let i=0;i<a.states.length;i++)compare(a.states[i],b.states[i]);
 assert.deepEqual(a.summary,b.summary);assert.equal(a.ticks,b.ticks);
 return {ticks:a.ticks,checkpoints:a.states.length,oldMs:a.ms,newMs:b.ms,end:a.summary};
}
const bench=process.argv.includes('--benchmark'),probe=process.argv.includes('--probe'),reports={};
for(const [index,kind,limit] of (probe?[[3,'native77',60]]:[[2,'strict',bench?360:45],[3,'native77',bench?95:15]])){
 const rounds=[],repetitions=probe?2:bench?3:1;
 // Reverse alternating execution order to mitigate warmup bias.
 for(let i=0;i<repetitions;i++){
  let a,b;if(i%2===0){a=replay(true,kind,limit);b=replay(false,kind,limit);}
  else{b=replay(false,kind,limit);a=replay(true,kind,limit);}
  rounds.push(pair(a,b));
 }
 reports[kind]=rounds;
 console.log('PASS PQ'+index+' '+kind+' '+JSON.stringify(rounds));
}
if(bench)console.log(JSON.stringify({sourceBase:'0524b92fd977de067cdb55b0cf96f209c894e641',currentHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),pathSourceSha256:sha(fs.readFileSync(new URL('../src/40-pathfinding.js',import.meta.url))),referenceSha256:sha(sortedReference),htmlSha256:sha(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),fixtureSha256:sha(fixture),traceSha256:sha(traceRaw),repetitions:reports},null,2));
console.log(probe?'PATH-PROBE 2/2':'PATH-PRIORITY 3/3');
