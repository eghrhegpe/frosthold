import assert from 'node:assert/strict';
import fs from 'node:fs';
import {freeReference,assessFreeRun,assessFreeDeterminism} from './free-reference.mjs';
const bytes=fs.readFileSync(new URL('./golden.json',import.meta.url));
const meta=JSON.parse(fs.readFileSync(new URL('./golden.meta.json',import.meta.url),'utf8'));
const ref=freeReference(meta,bytes);
const compare=(a,b)=>Object.keys({...a,...b}).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
// Predicate replay of the real frozen equipped fixture observation from 94f9e92.
// This test does not execute the three game years; it preserves the observed failure evidence.
const observed=()=>({seed:719,ticks:21600,boots:1,elapsed:1079.9999999995655,
 survival:{initialPopulation:5,minPopulation:5,dailyRequests:21600,unmetDailyRequests:2509,unmetFood:15.972000000001811,emptyFoodTicks:2508,emptyWinterFuelTicks:2734,minFood:0,minFuel:0},
 invariantsClean:true,seen:{deliveriesDown:0,badState:null,stuck:null,jobOnRemoved:null,badPos:null,outOfRange:null,capBust:0,ledger:null,settlement:null,settlements:79},
 golden:structuredClone(ref.golden)});
const healthy=()=>{const r=observed();Object.assign(r.survival,{unmetDailyRequests:0,unmetFood:0,emptyFoodTicks:0,minFood:20});return r};
const assess=(r,options)=>assessFreeRun(r,ref,compare,options);
let count=0;function check(name,fn){fn();console.log('PASS FR'+(++count)+' '+name)}
check('genuine same historical snapshot does not certify survival; strict history still matches',()=>{
 const r=observed(),a=assess(r,{strict:true});
 assert.ok(a.complete&&a.invariants&&a.ok);assert.equal(a.replay.status,'match');assert.ok(!a.survival);
 assert.ok(!assess(r,{requireSurvival:true}).ok);assert.equal(r.survival.unmetDailyRequests,2509);
});
check('reasonable inventory drift is diagnostic for current fixture, strict replay rejects',()=>{
 const r=healthy();r.golden.food+=10;r.golden.foodTypes.grain+=10;r.golden.wood+=50;
 const a=assess(r,{requireSurvival:true});assert.ok(a.ok&&a.survival);assert.equal(a.replay.status,'different');
 assert.ok(!assess(r,{strict:true}).ok);
});
check('real famine, zero-pop loss and tampered production invariant cannot pass relevant gate',()=>{
 const r=healthy();r.survival.unmetDailyRequests=1;r.survival.unmetFood=.01;assert.ok(!assess(r,{requireSurvival:true}).ok);
 const p=healthy();p.survival.minPopulation=4;assert.ok(!assess(p,{requireSurvival:true}).ok);
 const bad=healthy();bad.seen.ledger='real material mismatch';assert.ok(!assess(bad).ok);
 const flag=healthy();flag.invariantsClean=false;assert.ok(!assess(flag).ok);
 const noDelivery=healthy();noDelivery.seen.settlements=0;assert.ok(!assess(noDelivery).ok);
});
check('missing/wrong seed, shortened time, missing or corrupt evidence all reject',()=>{
 for(const mutate of [
  r=>delete r.seed,r=>r.seed=11,r=>r.ticks--,r=>r.boots=2,r=>r.elapsed=90,r=>delete r.survival,
  r=>r.golden.food=NaN,r=>r.golden.foodTypes.grain=1234,r=>delete r.golden.wood,r=>r.golden.pop=8,
  r=>r.survival.dailyRequests=0,r=>r.survival.unmetFood=-1,r=>r.survival.unmetDailyRequests=0,r=>r.survival.minPopulation=6
 ]){const r=observed();mutate(r);assert.ok(!assess(r).complete&&!assess(r).ok)}
});
check('historical source honestly unknown and original bytes immutable',()=>{
 assert.equal(ref.meta.recordedSourceCommit,null);
 assert.throws(()=>freeReference(meta,Buffer.concat([bytes,Buffer.from(' ')])),/historical/);
 assert.throws(()=>freeReference({...meta,referencePresentAt:'fake'},bytes),/historical/);
 assert.throws(()=>freeReference({...meta,ticks:1},bytes),/historical/);
});
check('same-source repeat checks current rows and survival, not historical balances',()=>{
 const a=healthy(),b=healthy();a.golden.wood+=20;b.golden.wood+=20;
 assert.ok(assessFreeDeterminism(a,b,ref,compare).ok);
 b.golden.wood++;assert.ok(!assessFreeDeterminism(a,b,ref,compare).ok);
 b.golden.wood--;b.survival.minFood++;assert.ok(!assessFreeDeterminism(a,b,ref,compare).ok);
});
console.log('FREE REFERENCE CONTRACTS '+count+'/6');
