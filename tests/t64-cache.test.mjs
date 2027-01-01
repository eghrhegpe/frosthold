// Content-addressed T6.4 seed cache + cross-worktree lock/coalescing contracts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {seedKey,seedKeys,readSeedRecords,partitionSeedRecords,mergeSeedRecords,writeSeedRecords,acquireGroupLock,waitForSeedRecords,groupLockState,validEntry,validRow,recordDigest,seedEntryPath,seedCacheDir} from './t64-cache.mjs';

const self=fileURLToPath(import.meta.url);
const tmp=process.env.FROSTHOLD_TEST_CACHE_DIR||fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-t64-cache-'));
const ownedTmp=!process.env.FROSTHOLD_TEST_CACHE_DIR;
process.env.FROSTHOLD_TEST_CACHE_DIR=tmp;
const identity={htmlSha256:'html-a',coreSha256:'core-a',campaignSha256:'campaign-a',policySha256:'policy-a',goldenSha256:'g1',primaryGoldenSha256:'p1'};
const seeds=[11,3,19];
const fakeRows=Object.fromEntries(seeds.map(seed=>[seed,{seed,variant:'base',pop:20,tools:11,toolTime:1200,best:0,dry:0,cold:0,lost:0,food:200,low:60,grain:90,wood:190,missed:[],won:true,challenge:true}]));
const fakeRecords=seeds.map((seed,i)=>({seed,ticks:36000,boots:1,row:fakeRows[seed],wallMs:100+i}));

if(process.argv.includes('--cache-child')){
 const keys=seedKeys(identity,seeds);
 const pre=readSeedRecords(keys,tmp);
 if(pre){process.stdout.write(JSON.stringify({role:'hit',waitMs:0,records:pre})+'\n');process.exit(0);}
 const lock=acquireGroupLock(keys,tmp);
 if(lock){
  const plan=partitionSeedRecords(keys,tmp,seeds);
  await new Promise(r=>setTimeout(r,800));
  const fresh=fakeRecords.filter(r=>plan.missing.includes(r.seed));
  mergeSeedRecords(seeds,plan.records,fresh);
  writeSeedRecords(keys,fresh,tmp,{test:'child-owner'});
  lock.release();
  process.stdout.write(JSON.stringify({role:'owner',keys,computed:plan.missing})+'\n');
 }else{
  const found=await waitForSeedRecords(keys,tmp,{timeoutMs:10000,pollMs:25});
  process.stdout.write(JSON.stringify({role:found?'waiter':'none',waitMs:found?.waitMs??0,records:found?.records??null})+'\n');
 }
 process.exit(0);
}

let passed=0;const test=(name,fn)=>{fn();console.log('PASS',name);passed++;};
const testAsync=async(name,fn)=>{await fn();console.log('PASS',name);passed++;};

try{
 test('simulation key ignores golden hashes and changes with runtime/campaign/seed inputs',()=>{
  const base=seedKey(identity,11);
  assert.equal(seedKey({...identity,goldenSha256:'changed',primaryGoldenSha256:'changed2'},11),base);
  assert.notEqual(seedKey({...identity,htmlSha256:'html-b'},11),base);
  assert.notEqual(seedKey({...identity,coreSha256:'core-b'},11),base);
  assert.notEqual(seedKey({...identity,campaignSha256:'campaign-b'},11),base);
  assert.notEqual(seedKey({...identity,policySha256:'policy-b'},11),base);
  assert.notEqual(seedKey({...identity,workerSha256:'worker-b'},11),base);
  assert.notEqual(seedKey(identity,3),base);
  assert.deepEqual(Object.keys(seedKeys(identity,seeds)).map(Number).sort((a,b)=>a-b),[3,11,19]);
 });
 test('seed cache lives under the shared test cache dir and keys the file by simulation hash',()=>{
  assert.ok(seedCacheDir(tmp).startsWith(tmp),'seed cache must be rooted at the shared cache dir');
  const keys=seedKeys(identity,seeds);
  assert.equal(seedEntryPath(keys[11],tmp),path.join(seedCacheDir(tmp),'seeds',keys[11]+'.json'));
 });
 test('valid entry requires complete seed fields; corrupt/tampered cache is rejected, not reused',()=>{
  const keys=seedKeys(identity,seeds);
  const before=readSeedRecords(keys,tmp);assert.equal(before,null);
  writeSeedRecords(keys,fakeRecords,tmp,{test:'fixture'});
  const hit=readSeedRecords(keys,tmp);assert.equal(hit.length,3);assert.ok(hit.every(r=>r.cached===true&&r.ticks===36000&&r.boots===1));
  const file=seedEntryPath(keys[11],tmp);
  const entry=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.ok(validEntry(entry,keys[11],11));
  assert.ok(!validEntry({...entry,key:'wrong'},keys[11],11));
  assert.ok(!validEntry({...entry,record:{...entry.record,ticks:35999}},keys[11],11));
  assert.ok(!validEntry({...entry,record:{...entry.record,row:{...entry.record.row,seed:3}}},keys[11],11));
  assert.ok(!validEntry({...entry,record:{...entry.record,row:{...entry.record.row,won:'yes'}}},keys[11],11));
  const missing={...entry.record.row};delete missing.food;
  assert.ok(!validEntry({...entry,record:{...entry.record,row:missing}},keys[11],11),'missing complete-row field must be rejected');
  assert.ok(!validEntry({...entry,record:{...entry.record,row:{...entry.record.row,missed:'none'}}},keys[11],11),'wrong field type must be rejected');
  assert.ok(!validEntry({...entry,record:{...entry.record,row:{...entry.record.row,food:entry.record.row.food+1}}},keys[11],11),'legal JSON numeric tamper must be rejected by record digest');
  assert.ok(!validEntry({...entry,recordSha256:'0'.repeat(64)},keys[11],11),'corrupt digest must be rejected');
  assert.ok(!validEntry({...entry,recordSha256:undefined},keys[11],11),'missing digest must be rejected');
  fs.writeFileSync(file,JSON.stringify({...entry,record:{...entry.record,row:{...entry.record.row,food:entry.record.row.food+1}}},null,1));
  assert.equal(readSeedRecords(keys,tmp),null,'numeric tamper on disk must invalidate the whole seed set');
  assert.throws(()=>writeSeedRecords(keys,[{seed:11,ticks:35999,boots:1,row:fakeRows[11],wallMs:1}],tmp));
  assert.throws(()=>writeSeedRecords(keys,[{seed:11,ticks:36000,boots:1,row:missing,wallMs:1}],tmp),'incomplete row must not be cached');
  fs.writeFileSync(file,'{not json');assert.equal(readSeedRecords(keys,tmp),null);
  writeSeedRecords(keys,fakeRecords,tmp,{test:'restore'});
  const goldenChanged={...identity,goldenSha256:'g2',primaryGoldenSha256:'p2'};
  const reused=readSeedRecords(seedKeys(goldenChanged,seeds),tmp);
  assert.ok(reused&&reused.length===3,'golden-only change must still hit simulated rows');
 });
 test('one missing or corrupt seed preserves siblings and complete ordered merge gates',()=>{
  const keys=seedKeys({...identity,htmlSha256:'partial'},seeds);
  writeSeedRecords(keys,fakeRecords.filter(r=>r.seed!==3),tmp);
  let plan=partitionSeedRecords(keys,tmp,seeds);assert.deepEqual(plan.records.map(r=>r.seed),[11,19]);assert.deepEqual(plan.missing,[3]);assert.equal(readSeedRecords(keys,tmp),null);
  const fresh=fakeRecords.filter(r=>r.seed===3);const combined=mergeSeedRecords(seeds,plan.records,fresh);
  assert.deepEqual(combined.map(r=>[r.seed,r.cached]),[[11,true],[3,false],[19,true]]);
  assert.throws(()=>mergeSeedRecords(seeds,plan.records,[]));assert.throws(()=>mergeSeedRecords(seeds,plan.records,[fresh[0],fresh[0]]));
  assert.throws(()=>mergeSeedRecords(seeds,plan.records,[{...fresh[0],ticks:35999}]));
  const unaffected=fs.readFileSync(seedEntryPath(keys[19],tmp),'utf8');writeSeedRecords(keys,fresh,tmp);assert.equal(fs.readFileSync(seedEntryPath(keys[19],tmp),'utf8'),unaffected);
  fs.writeFileSync(seedEntryPath(keys[11],tmp),'bad-json');plan=partitionSeedRecords(keys,tmp,seeds);assert.deepEqual(plan.missing,[11]);assert.deepEqual(plan.records.map(r=>r.seed),[3,19]);
  assert.deepEqual(partitionSeedRecords(seedKeys({...identity,htmlSha256:'changed-source'},seeds),tmp,seeds).missing,seeds);
 });
 test('complete failed campaign evidence survives cache; invalid numerics, shape and checksum do not',()=>{
  const keys=seedKeys({...identity,htmlSha256:'failed-campaign'},seeds);
  const failed={...fakeRows[11],pop:17,tools:0,toolTime:null,best:4.25,dry:56.35,cold:.05,missed:['smith'],won:false,challenge:false};
  const rs=fakeRecords.map(r=>r.seed===11?{...r,row:failed}:r);
  assert.ok(validRow(failed,11));
  assert.equal(failed.won&&failed.dry===0&&failed.cold===0&&failed.tools>0&&failed.toolTime>0&&failed.missed.length===0,false,'valid evidence is not a successful challenge');
  writeSeedRecords(keys,rs,tmp,{test:'failed-but-complete'});
  const hit=readSeedRecords(keys,tmp).find(r=>r.seed===11);assert.deepEqual(hit.row,failed);
  const path11=seedEntryPath(keys[11],tmp),entry=JSON.parse(fs.readFileSync(path11,'utf8'));
  for(const key of ['best','dry','cold','toolTime','food'])for(const value of [-.05,NaN,Infinity,-Infinity,'1']){
   const row={...failed,[key]:value},record={...entry.record,row};
   assert.ok(!validRow(row,11));assert.ok(!validEntry({...entry,record,recordSha256:recordDigest(record)},keys[11],11));
   assert.throws(()=>writeSeedRecords(keys,[record],tmp));
  }
  for(const key of ['best','dry','cold','toolTime']){const row={...failed};delete row[key];assert.ok(!validRow(row,11));}
  for(const key of ['pop','tools','lost'])assert.ok(!validRow({...failed,[key]:.5},11));
  const tampered={...entry,record:{...entry.record,row:{...failed,dry:56.36}}};
  fs.writeFileSync(path11,JSON.stringify(tampered));assert.equal(readSeedRecords(keys,tmp),null);
  writeSeedRecords(keys,rs,tmp);assert.deepEqual(readSeedRecords(keys,tmp).find(r=>r.seed===11).row,failed);
 });
 test('group lock blocks a live holder, releases cleanly and reclaims a dead-PID lock',()=>{
  fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
  const keys=seedKeys(identity,seeds);
  const lock=acquireGroupLock(keys,tmp);assert.ok(lock);
  assert.equal(acquireGroupLock(keys,tmp),null,'second caller must not own live group');
  const state=groupLockState(keys,tmp);assert.equal(state.holder.pid,process.pid);assert.equal(state.holder.alive,true);
  lock.release();assert.equal(groupLockState(keys,tmp).holder,null);
  const {path:lockPath}=groupLockState(keys,tmp);
  fs.mkdirSync(path.dirname(lockPath),{recursive:true});
  fs.writeFileSync(lockPath,JSON.stringify({pid:99999999,token:'dead',started:new Date().toISOString(),key:lock.groupKey}));
  const reclaimed=acquireGroupLock(keys,tmp);assert.ok(reclaimed,'dead holder lock must be reclaimed');reclaimed.release();
 });
 await testAsync('two concurrent processes fill only missing seed once and both receive all rows',async()=>{
  fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
  const spawnChild=()=>new Promise((resolve,reject)=>{
   const c=spawn(process.execPath,[self,'--cache-child'],{env:{...process.env,FROSTHOLD_TEST_CACHE_DIR:tmp},stdio:['ignore','pipe','pipe']});
   let out='',err='';c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);
   c.on('close',code=>{if(code!==0)reject(new Error('child '+code+' '+err));else resolve(JSON.parse(out.trim()));});
  });
  const keys=seedKeys(identity,seeds);writeSeedRecords(keys,fakeRecords.filter(r=>r.seed!==3),tmp,{test:'two-cached'});
  const before=fs.readFileSync(seedEntryPath(keys[11],tmp),'utf8');
  const [a,b]=await Promise.all([spawnChild(),spawnChild()]);
  const roles=[a.role,b.role].sort();assert.deepEqual(roles,['owner','waiter']);
  const waiter=a.role==='waiter'?a:b,owner=a.role==='owner'?a:b;
  assert.deepEqual(owner.computed,[3]);assert.equal(fs.readFileSync(seedEntryPath(keys[11],tmp),'utf8'),before);
  assert.ok(waiter.waitMs>=250,'waiter should actually wait for owner compute');
  assert.equal(waiter.records.length,3);assert.deepEqual(waiter.records.map(r=>r.seed).sort((a,b)=>a-b),[3,11,19]);
  const rowBySeed=Object.fromEntries(fakeRecords.map(r=>[r.seed,r.row]));
  for(const r of waiter.records)assert.deepEqual(r.row,rowBySeed[r.seed]);
  assert.equal(groupLockState(seedKeys(identity,seeds),tmp).holder,null,'owner releases group lock after publish');
 });
 test('stale group lock from a dead process is taken over',()=>{
  fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
  const keys=seedKeys(identity,seeds);
  const {path:lockPath}=groupLockState(keys,tmp);
  fs.mkdirSync(path.dirname(lockPath),{recursive:true});
  fs.writeFileSync(lockPath,JSON.stringify({pid:88888888,token:'dead',started:new Date().toISOString()}));
  const lock=acquireGroupLock(keys,tmp);assert.ok(lock);lock.release();
 });
 console.log('T64 CACHE CONTRACTS '+passed+'/'+passed+' passed');
}finally{if(ownedTmp)fs.rmSync(tmp,{recursive:true,force:true});}
