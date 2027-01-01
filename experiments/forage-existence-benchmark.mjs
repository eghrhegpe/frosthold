// Bounded A/B: build both isolated worktrees first; no production state injection
// in the real 180s simulation. Synthetic ledgers are isolated query benchmarks only.
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {bootGame as candidate} from './game-api.mjs';
const arg=process.argv.find(a=>a.startsWith('--baseline='));
if(!arg)throw Error('Use --baseline=/path/to/built/baseline-worktree');
const {bootGame:baseline}=await import(pathToFileURL(path.join(path.resolve(arg.slice(11)),'experiments/game-api.mjs')));
const seed=37,ref=baseline(seed,{tutorial:false});assert.equal(ref.sim.save(),true);const nativeRaw=ref.sim.savedRaw;
const engines={old:baseline,next:candidate},timings={old:[],next:[]};let expected=null,legalActions=null;
function simulate(boot){
 const h=boot(seed,{tutorial:false,nativeRaw}),actions=[],snapshots=[];let ms=0;
 for(const [index,building] of ['gather','woodcutter'].entries()){
  const [x,z,rot]=h.api.sites(building,1)[0];
  const action={type:'build',building,x,z,rot};if(legalActions)assert.deepEqual(action,legalActions[index].action);
  const receipt=h.api.execute(action);assert.ok(receipt.ok);actions.push({action,receipt});
 }
 for(let i=0;i<6;i++){const t=performance.now(),r=h.api.advance(30);ms+=performance.now()-t;assert.ok(r.ok);snapshots.push(h.snapshot.capture());}
 assert.equal(h.api.observe().time,180);assert.equal(JSON.stringify(actions),JSON.stringify(legalActions??actions));
 if(expected)for(let i=0;i<snapshots.length;i++){const cmp=h.snapshot.compare(expected[i],snapshots[i]);assert.ok(cmp.equal,JSON.stringify({time:snapshots[i].time,diffs:cmp.differences}));}
 else{expected=snapshots;legalActions=actions;}
 return {ms,food:h.api.observe().resources.food,hash:h.snapshot.digest(snapshots.at(-1))};
}
for(const order of [['old','next'],['next','old'],['old','next']])for(const arm of order){const r=simulate(engines[arm]);timings[arm].push(r);console.log('SIM',arm,JSON.stringify(r));}
// Query fixture only: same seed, same unchanged live geometry and per-ID ledger.
const h=candidate(seed,{tutorial:false}),positions=Array.from(h.api.sites('gather',24),([x,z])=>({x,z}));
const count=h.sim.treeRecords.length,limit=h.sim.foragePolicy().perTreeSeasonYield;
const states={fresh:{},mixed:Object.fromEntries(Array.from({length:count},(_,i)=>[i,i%3===0?limit:i%3===1?limit/2:0])),exhausted:Object.fromEntries(Array.from({length:count},(_,i)=>[i,limit]))};
const query={old:b=>h.sim.forageTicket(b,null,Infinity).length>0,next:b=>h.sim.forageLeft(b)};
const micro={};for(const [state,used] of Object.entries(states)){
 h.sim.resources.forestForage={key:h.sim.year*4+h.sim.seasonIndex,used,huts:{}};
 const run=(fn,n)=>{let found=0;const t=performance.now();for(let i=0;i<n;i++)found+=fn(positions[i%positions.length])?1:0;return {ms:performance.now()-t,found};};
 micro[state]={old:[],next:[]};run(query.old,1000);run(query.next,1000);
 for(const order of [['old','next'],['next','old'],['old','next']]){const a=run(query[order[0]],5000),b=run(query[order[1]],5000);assert.equal(a.found,b.found);micro[state][order[0]].push(a);micro[state][order[1]].push(b);}
}
console.log('FORAGE A/B',JSON.stringify({seed,simSeconds:180,ticksPerArm:3600,pairs:3,snapshotComparisons:30,legalActions,timings,micro,queryCallsPerTrial:5000}));
