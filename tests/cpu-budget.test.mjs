// Cross-worktree weighted CPU budget, shared lock reclamation and abnormal-exit contracts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {acquireCpuBudget,acquireCpuBudgetSync,cpuBudgetInfo,tryAcquireLock,lockInfo} from '../tools/shared-cache.mjs';
import {atomicWriteJson} from '../tools/shared-cache.mjs';
import {executeGroupWithCache} from '../tools/test-plan.mjs';

const self=fileURLToPath(import.meta.url);
const sharedUrl=new URL('../tools/shared-cache.mjs',import.meta.url).href;
const planUrl=new URL('../tools/test-plan.mjs',import.meta.url).href;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-cpu-budget-'));
const oldCache=process.env.FROSTHOLD_SHARED_CACHE,oldSlots=process.env.FROSTHOLD_CPU_BUDGET;
process.env.FROSTHOLD_SHARED_CACHE=tmp;process.env.FROSTHOLD_CPU_BUDGET='1';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
let passed=0;const test=async(name,fn)=>{await fn();console.log('PASS',name);passed++;};
try{
 await test('one-slot budget blocks a second request, rejects overweight request, releases cleanly',async()=>{
  assert.equal(cpuBudgetInfo(tmp).slots,1);
  const first=await acquireCpuBudget(1,{cwd:tmp,pollMs:20});
  assert.equal(first.waitMs,0);
  let blocked=false;try{await acquireCpuBudget(1,{cwd:tmp,pollMs:20,timeoutMs:150});}catch(e){blocked=/timed out/.test(e.message);}
  assert.equal(blocked,true);
  await assert.rejects(()=>acquireCpuBudget(2,{cwd:tmp}),/exceeds available slots/);
  first.release();
  const second=acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:300});
  assert.equal(second.slots,1);second.release();
 });
 await test('sync and async callers share the same slot pool',async()=>{
  const held=acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:300});
  let blocked=false;try{await acquireCpuBudget(1,{cwd:tmp,pollMs:20,timeoutMs:120});}catch(e){blocked=/timed out/.test(e.message);}
  assert.equal(blocked,true);
  held.release();
 });
 await test('two slots allow two weight-1 holders concurrently; stale slot lock is reclaimed',async()=>{
  process.env.FROSTHOLD_CPU_BUDGET='2';
  const a=await acquireCpuBudget(1,{cwd:tmp,pollMs:20});const b=await acquireCpuBudget(1,{cwd:tmp,pollMs:20});
  assert.equal(a.waitMs,0);assert.equal(b.waitMs,0);
  let third=false;try{await acquireCpuBudget(1,{cwd:tmp,pollMs:20,timeoutMs:150});}catch(e){third=/timed out/.test(e.message);}
  assert.equal(third,true);
  a.release();b.release();
  const slotFile=path.join(tmp,'cpu','slots','slot-0.lock');
  atomicWriteJson(slotFile,{pid:99999999,token:'dead',host:os.hostname()});
  const reclaimed=await acquireCpuBudget(1,{cwd:tmp,pollMs:20,timeoutMs:400});assert.equal(reclaimed.slots,2);reclaimed.release();
 });
 await test('overridden budget above logical CPU parallelism is reported by cpuBudgetInfo',()=>{
  process.env.FROSTHOLD_CPU_BUDGET='999';
  const info=cpuBudgetInfo(tmp);assert.equal(info.slots,999);assert.ok(info.parallelism>=1);
 });
 await test('single-slot host degrades weight-2 core to serial weight 1 instead of throwing',()=>{
  process.env.FROSTHOLD_CPU_BUDGET='1';
  const r=executeGroupWithCache({id:'core',seconds:1,noReuse:true,commands:[['node','-e','console.log("PASS single-core")']],coverage:{mode:['probe']}},
    {cwd:tmp,cacheDir:path.join(tmp,'single-cache'),mode:'changed'});
  assert.equal(r.status,'passed');assert.equal(r.cpuWeight,1);assert.equal(r.cpuSlots,1);
 });
 await test('killing test-plan parent does not release CPU slots while the command child is alive',async()=>{
  const run=path.join(tmp,'parent-kill');fs.mkdirSync(run,{recursive:true});const pidFile=path.join(run,'child.pid');
  const parentCode=`import {executeGroupWithCache} from ${JSON.stringify(planUrl)};\n`+
   `const g={id:'core',seconds:1,noReuse:true,commands:[['node','-e',"require('fs').writeFileSync(process.env.CHILD_PID_FILE,String(process.pid));setTimeout(()=>console.log('PASS slow'),1500)"]]};\n`+
   `executeGroupWithCache(g,{cwd:${JSON.stringify(run)},cacheDir:${JSON.stringify(path.join(run,'cache'))},mode:'changed'});`;
  const parent=spawn(process.execPath,['--input-type=module','-e',parentCode],{env:{...process.env,FROSTHOLD_CPU_BUDGET:'2',CHILD_PID_FILE:pidFile},stdio:'ignore'});
  let childPid=null;
  try{
   for(let i=0;i<80&&!childPid;i++){try{childPid=Number(fs.readFileSync(pidFile,'utf8'))||null;}catch{}if(!childPid)await sleep(25);}
   assert.ok(childPid&&alive(childPid),'command child must start');
   parent.kill('SIGKILL');
   for(let i=0;i<40&&alive(parent.pid);i++)await sleep(25);
   assert.equal(alive(parent.pid),false);
   assert.equal(alive(childPid),true,'command child must survive killed parent');
   let blocked=false;try{acquireCpuBudgetSync(1,{cwd:tmp,timeoutMs:250,pollMs:20});}catch(e){blocked=/timed out/.test(e.message);}
   assert.equal(blocked,true,'slots must remain held while surviving child runs');
  }finally{
   if(childPid)try{process.kill(childPid,'SIGKILL');}catch{}
   try{process.kill(parent.pid,'SIGKILL');}catch{}
   await sleep(150);
  }
  let after=null;try{after=acquireCpuBudgetSync(1,{cwd:tmp,timeoutMs:800,pollMs:20});}catch{}
  assert.ok(after,'slots must be reclaimable after wrapper/child exit');after.release();
 });
 await test('concurrent dead-PID lock reclamation never removes a live holder lock',async()=>{
  const dir=path.join(tmp,'reclaim');fs.mkdirSync(dir,{recursive:true});
  const lockFile=path.join(dir,'x.lock'),roundFile=path.join(dir,'round'),ackDir=path.join(dir,'ack');fs.mkdirSync(ackDir);
  const N=6,rounds=40;
  const worker=`import fs from 'node:fs';import {tryAcquireLock,lockInfo,sleepSync} from ${JSON.stringify(sharedUrl)};
const lockFile=process.env.LOCK_FILE,roundFile=process.env.ROUND_FILE,ackDir=process.env.ACK_DIR,id=process.env.WID;let last=-1;
for(;;){let round;try{round=Number(fs.readFileSync(roundFile,'utf8'));}catch{continue;}if(round<0)break;if(round===last){sleepSync(1);continue;}
last=round;fs.writeFileSync(ackDir+'/'+id+'.'+round,'1');const lock=tryAcquireLock(lockFile);
if(lock){sleepSync(4);const cur=lockInfo(lockFile);if(!cur||cur.token!==lock.token)fs.writeFileSync(ackDir+'/violation.'+round+'.'+id,JSON.stringify({id,round,expected:lock.token,got:cur?cur.token:null,pid:cur?.pid}));lock.release();}
fs.writeFileSync(ackDir+'/done.'+id+'.'+round,'1');}`;
  const workers=Array.from({length:N},(_,i)=>{
   const w=spawn(process.execPath,['--input-type=module','-e',worker],
    {env:{...process.env,LOCK_FILE:lockFile,ROUND_FILE:roundFile,ACK_DIR:ackDir,WID:String(i)},stdio:'ignore'});
   w.closed=new Promise(res=>w.on('close',res));return w;
  });
  try{
   fs.writeFileSync(roundFile,'-1');await sleep(50);
   for(let r=0;r<rounds;r++){
    try{fs.unlinkSync(lockFile);}catch{}
    fs.writeFileSync(lockFile,JSON.stringify({pid:99999999,host:os.hostname(),token:'dead-'+r,startedAt:new Date().toISOString()}));
    fs.writeFileSync(roundFile,String(r));
    const deadline=Date.now()+3000;
    while(true){
     let done=0;for(let i=0;i<N;i++)if(fs.existsSync(path.join(ackDir,'done.'+i+'.'+r)))done++;
     if(done===N)break;if(Date.now()>deadline)throw Error('round ack timeout '+r);await sleep(2);
    }
   }
  }finally{
   fs.writeFileSync(roundFile,'-1');
   await sleep(60);
   for(const w of workers)if(w.exitCode===null&&w.signalCode===null)w.kill('SIGKILL');
   await Promise.all(workers.map(w=>w.closed));
  }
  const violations=fs.readdirSync(ackDir).filter(x=>x.startsWith('violation.')).map(x=>JSON.parse(fs.readFileSync(path.join(ackDir,x),'utf8')));
  assert.equal(violations.length,0,'live holder locks must not be reclaimed: '+JSON.stringify(violations.slice(0,3)));
 });
 await test('foreign-host stale lease is reclaimed; fresh foreign lease reports holder and timeout',async()=>{
  process.env.FROSTHOLD_CPU_BUDGET='1';
  const slotDir=path.join(tmp,'cpu','slots');fs.mkdirSync(slotDir,{recursive:true});
  for(const name of fs.readdirSync(slotDir))fs.unlinkSync(path.join(slotDir,name));
  const slotFile=path.join(slotDir,'slot-0.lock');
  const old=new Date(Date.now()-2*60*60*1000);
  atomicWriteJson(slotFile,{kind:'cpu-slot',weight:1,pid:424242,token:'foreign-stale',host:'dead-sandbox-host',startedAt:old.toISOString()});
  fs.utimesSync(slotFile,old,old);
  const held=acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:500});held.release();
  atomicWriteJson(slotFile,{kind:'cpu-slot',weight:1,pid:424242,token:'foreign-live',host:'live-other-sandbox',startedAt:new Date().toISOString()});
  let err=null;try{acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:120});}catch(e){err=e;}
  assert.ok(err&&/timed out/.test(err.message));
  assert.equal(err.code,'CPU_BUDGET_TIMEOUT');assert.ok(err.waitMs>=100);
  assert.equal(err.holders.length,1);assert.equal(err.holders[0].lock.hostMatches,false);assert.equal(err.holders[0].lock.alive,null);assert.equal(err.holders[0].lock.stale,false);
  fs.unlinkSync(slotFile);
 });
 await test('old holder stale token read cannot unlink a replacement lock (release serializes with reaper)',async()=>{
  const dir=path.join(tmp,'toctou-release');fs.mkdirSync(dir,{recursive:true});
  const lockFile=path.join(dir,'x.lock');
  const old=tryAcquireLock(lockFile);assert.ok(old);
  const replacement={...old.payload,token:'new-holder-token',startedAt:new Date().toISOString()};
  fs.writeFileSync(lockFile,JSON.stringify(replacement));
  const realRead=fs.readFileSync;
  let injected=false;
  fs.readFileSync=function(file,...args){
   if(String(file)===lockFile&&!injected){injected=true;return JSON.stringify(old.payload);}
   return realRead.call(this,file,...args);
  };
  try{old.release();}finally{fs.readFileSync=realRead;}
  assert.equal(injected,true,'must simulate the stale token read before replacement');
  const cur=lockInfo(lockFile);
  assert.ok(cur&&cur.token==='new-holder-token','old holder must not unlink a replacement lock');
  fs.unlinkSync(lockFile);
 });
 await test('paused old holder heartbeat/release leave the new foreign-host lease untouched and report ownership loss',async()=>{
  process.env.FROSTHOLD_CPU_BUDGET='1';
  const slotDir=path.join(tmp,'cpu','slots');fs.mkdirSync(slotDir,{recursive:true});
  for(const name of fs.readdirSync(slotDir))fs.unlinkSync(path.join(slotDir,name));
  const slotFile=path.join(slotDir,'slot-0.lock');
  const old=acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:300});
  const oldLock=lockInfo(slotFile);assert.ok(oldLock&&oldLock.token);
  // Simulate the old holder having paused long enough to look like a dead foreign host.
  const stale=new Date(Date.now()-2*60*60*1000);
  const stalePayload={...oldLock,host:'paused-old-sandbox',startedAt:stale.toISOString()};
  fs.writeFileSync(slotFile,JSON.stringify(stalePayload));fs.utimesSync(slotFile,stale,stale);
  const fresh=acquireCpuBudgetSync(1,{cwd:tmp,pollMs:10,timeoutMs:500});
  const before=lockInfo(slotFile);assert.ok(before&&before.token!==oldLock.token);
  const pinned=new Date(Date.now()-5000);fs.utimesSync(slotFile,pinned,pinned);
  const mtimeBefore=fs.statSync(slotFile).mtimeMs;
  assert.equal(old.heartbeat(),false,'old holder must detect lost token ownership');
  assert.equal(lockInfo(slotFile)?.token,before.token);
  assert.equal(fs.statSync(slotFile).mtimeMs,mtimeBefore,'old heartbeat must not refresh the new lease');
  old.release();
  assert.equal(lockInfo(slotFile)?.token,before.token,'old release must not delete the new lease');
  fresh.release();
  assert.equal(lockInfo(slotFile),null,'new holder still releases its own lock');
 });
 console.log('CPU BUDGET CONTRACTS '+passed+'/'+passed+' passed');
}finally{
 if(oldCache===undefined)delete process.env.FROSTHOLD_SHARED_CACHE;else process.env.FROSTHOLD_SHARED_CACHE=oldCache;
 if(oldSlots===undefined)delete process.env.FROSTHOLD_CPU_BUDGET;else process.env.FROSTHOLD_CPU_BUDGET=oldSlots;
 fs.rmSync(tmp,{recursive:true,force:true});
}
