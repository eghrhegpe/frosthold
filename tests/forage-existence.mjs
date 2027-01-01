// Boolean scheduler probe versus the complete, still-unmodified production ticket path.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const sites=h=>Array.from(h.api.sites('gather',24),([x,z])=>({x,z}));
const key=h=>h.sim.year*4+h.sim.seasonIndex;
const policy=h=>h.sim.foragePolicy();
const clone=x=>x===undefined?undefined:structuredClone(x);
function setState(h,st){if(st===undefined)delete h.sim.resources.forestForage;else h.sim.resources.forestForage=clone(st);}
function equalProbe(h,b,...arg){
 const initial=clone(arg.length?arg[0]:h.sim.resources.forestForage);setState(h,initial);const expected=h.sim.forageTicket(b,null,Infinity).length>0;
 const expectedState=JSON.stringify(h.sim.resources.forestForage);setState(h,initial);
 const actual=h.sim.forageLeft(b);assert.equal(actual,expected);assert.equal(JSON.stringify(h.sim.resources.forestForage),expectedState,'preserve initialization and ledger side effects');return actual;
}
function cellIds(h,b){const groups=new Map();for(const i of h.sim.forestTrees(b)){const k=h.sim.treeRecords[i].cell;(groups.get(k)??groups.set(k,[]).get(k)).push(i);}return groups;}
const state=(h,used={})=>({key:key(h),used,huts:{}});
let passed=0;
function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}
test('FE1 missing/old/malformed season ledger initializes identically, without debiting',()=>{
 for(const seed of [11,23,37]){const h=bootGame(seed,{tutorial:false}),b=sites(h)[0];assert.ok(b);
  assert.ok(equalProbe(h,b,undefined));assert.ok(equalProbe(h,b,{key:key(h)-1,used:{0:100},huts:{}}));
  assert.ok(equalProbe(h,b,{key:key(h),used:{},huts:null}));assert.deepEqual(h.sim.resources.forestForage.used,{});
 }
});
test('FE2 deterministic diverse shared ledgers and real map positions match the full ticket',()=>{
 let r=7851;const rnd=()=>{r=(Math.imul(r,1664525)+1013904223)>>>0;return r/4294967296;};
 let n=0;for(const seed of [11,23,37]){
  const h=bootGame(seed,{tutorial:false}),ss=sites(h),eps=policy(h).perTreeSeasonYield;assert.ok(ss.length>=8);
  for(let t=0;t<20;t++){const used={};for(let i=0;i<h.sim.treeRecords.length;i++){
   if(rnd()<.6){const v=[-1,null,'0.2',eps,eps*.5,eps*2][Math.floor(rnd()*6)];used[i]=v;}
  }
  for(const b of ss){equalProbe(h,b,state(h,used));n++;}}
 }
 assert.ok(n>=480);console.log('FE2 probes',n);
});
test('FE3 empty, fully capped, and infinitesimal above/below epsilon tail match real ticket',()=>{
 const h=bootGame(37,{tutorial:false}),limit=policy(h).perTreeSeasonYield;
 const b=sites(h).find(b=>Array.from(cellIds(h,b).values()).some(a=>a.length<=2));assert.ok(b);
 const ids=Array.from(h.sim.forestTrees(b)), used=Object.fromEntries(ids.map(i=>[i,limit]));
 assert.equal(equalProbe(h,b,state(h,used)),false);
 const i=Array.from(cellIds(h,b).values()).find(a=>a.length<=2)[0];
 for(const [tail,wanted] of [[0,false],[.5e-7,false],[2e-7,true]])assert.equal(equalProbe(h,b,state(h,{...used,[i]:limit-tail})),wanted);
 assert.equal(equalProbe(h,{x:1e6,z:1e6},state(h)),false);
});
test('FE4 shared cell includes legacy debit on felled tree, even with another individually fresh tree',()=>{
 const h=bootGame(37,{tutorial:false}),p=policy(h),b=sites(h).find(b=>Array.from(cellIds(h,b).values()).some(a=>a.length>=2));assert.ok(b);
 const a=Array.from(cellIds(h,b).values()).find(a=>a.length>=2),[dead,fresh]=a;
 const ids=Array.from(h.sim.forestTrees(b)),used=Object.fromEntries(ids.map(i=>[i,p.perTreeSeasonYield]));used[dead]=p.perCellSeasonYield;used[fresh]=0;
 assert.equal(equalProbe(h,b,state(h,used)),false);assert.ok(h.sim.removeTreeInstance(dead));
 assert.equal(equalProbe(h,b,state(h,used)),false,'removed history still consumes shared cell');
 assert.equal(equalProbe(h,b,state(h,{...used,[dead]:0})),true,'tree and cell both have positive remainder');
});
test('FE5 live overlap debit/exhaustion, season rollover and branch rollback do not stale the probe',()=>{
 const h=bootGame(37,{tutorial:false}),b=sites(h)[0],peer={x:b.x+.000001,z:b.z};assert.ok(equalProbe(h,b,undefined));
 const saved=h.snapshot.capture(),taken=h.sim.regularForageTake(b,1e6);assert.ok(taken>0);
 assert.equal(equalProbe(h,b),false);equalProbe(h,peer);const exhausted=h.snapshot.capture();
 h.sim.setSeasonForWorkTest((h.sim.seasonIndex+1)%4);assert.ok(equalProbe(h,b));
 assert.ok(h.snapshot.restore(exhausted).ok);assert.equal(equalProbe(h,b),false);
 assert.ok(h.snapshot.restore(saved).ok);assert.ok(equalProbe(h,b));
});
console.log(`FORAGE-EXISTENCE ${passed}/5`);if(passed!==5)process.exitCode=1;
