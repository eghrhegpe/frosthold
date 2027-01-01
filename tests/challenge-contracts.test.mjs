import assert from 'node:assert/strict';
import fs from 'node:fs';
import {historicalReference,assessChallenge} from './challenge-contracts.mjs';
import {seeds} from './t64-worker.mjs';
const bytes=fs.readFileSync(new URL('./challenge_golden.json',import.meta.url));
const meta=JSON.parse(fs.readFileSync(new URL('./challenge_golden.meta.json',import.meta.url),'utf8'));
const ref=historicalReference(meta,bytes);
const fresh=()=>seeds.map(seed=>({seed,ticks:36000,boots:1,wallMs:1,row:structuredClone(ref.golden.seeds[String(seed)])}));
const compare=(a,b)=>Object.keys({...a,...b}).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
const assess=(rows=fresh(),strict=false)=>assessChallenge(rows,ref,compare,strict);
let count=0;
function check(name,fn){fn();console.log('PASS CC'+(++count)+' '+name)}
check('unchanged reference exact, all current gates and strict replay pass',()=>{
 const a=assess(fresh(),true);assert.ok(a.complete&&a.currentWin&&a.selfSufficient&&a.advanced&&a.ok);assert.equal(a.replay.status,'match');
});
check('changed inventory/harvest balance is visible, not a rule for current survival',()=>{
 const r=fresh();r[0].row.food+=25;r[1].row.wood-=10;r[2].row.lost+=1;
 r[0].row.best=.5;const current=assess(r),strict=assess(r,true);
 assert.ok(current.ok);assert.equal(current.replay.status,'different');assert.equal(current.replay.diffs.length,4);
 assert.ok(!strict.ok);assert.ok(strict.selfSufficient);
});
check('ordinary official win at 14 not mistaken for optional twenty-person achievement',()=>{
 const r=fresh();r[0].row.pop=14;r[0].row.challenge=false;
 const a=assess(r);assert.ok(a.currentWin&&a.selfSufficient&&a.ok);assert.ok(!a.advanced);
});
check('unchanged self-sufficiency contract still fails actual loss, dry/cold, no tools or missed fixed actions',()=>{
 for(const mutate of [r=>{r.won=false;r.challenge=false},r=>r.dry=56.35,r=>r.cold=.05,r=>{r.tools=0;r.toolTime=null},r=>r.toolTime=0,r=>r.missed=['stone']]){
  const r=fresh();mutate(r[0].row);const a=assess(r);assert.ok(a.complete);assert.ok(!a.selfSufficient&&!a.ok);
 }
});
check('three real seed receipts cannot be replaced by fewer, extra, duplicate or shortened runs',()=>{
 for(const change of [r=>r.pop(),r=>r.push(r[0]),r=>r[1]=structuredClone(r[0]),r=>r[0].ticks--,r=>r[0].boots++,r=>r[0].wallMs=NaN,r=>r[0].row.food=Infinity,r=>delete r[0].row.wood]){
  const r=fresh();change(r);const a=assess(r);assert.ok(!a.complete&&!a.ok);assert.equal(a.replay.status,'unavailable');
 }
});
check('immutable history requires original bytes, source commit, full seeds and exact rules',()=>{
 assert.throws(()=>historicalReference(meta,Buffer.concat([bytes,Buffer.from(' ')])),/historical/);
 assert.throws(()=>historicalReference({...meta,sourceCommit:'bad'},bytes),/historical/);
 assert.throws(()=>historicalReference({...meta,seeds:[11,3]},bytes),/historical/);
 assert.throws(()=>historicalReference({...meta,ticksPerSeed:1},bytes),/historical/);
});
console.log('CHALLENGE CONTRACTS '+count+'/6');
