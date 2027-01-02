// Cross-worktree content-addressed cache primitives.
// The cache lives under the repository's Git common dir so linked worktrees share it.
// No daemon: coordination is filesystem locks (+ PID liveness) and atomic rename.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {execFileSync} from 'node:child_process';

export const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export function gitCommonDir(cwd=process.cwd()){
  try{
    const out=execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    return out||path.join(cwd,'.git');
  }catch{return path.join(cwd,'.git');}
}

// Single shared cache root for receipts, T6.4 seed rows and CPU slot locks.
// FROSTHOLD_SHARED_CACHE is the low-level override used by cache unit tests;
// FROSTHOLD_TEST_CACHE_DIR is the existing test-plan override.
export function sharedCacheRoot(cwd=process.cwd()){
  if(process.env.FROSTHOLD_SHARED_CACHE)return path.resolve(process.env.FROSTHOLD_SHARED_CACHE);
  if(process.env.FROSTHOLD_TEST_CACHE_DIR)return path.resolve(process.env.FROSTHOLD_TEST_CACHE_DIR);
  return path.join(gitCommonDir(cwd),'frosthold-test-cache');
}

export function ensureDir(dir){fs.mkdirSync(dir,{recursive:true});return dir;}

export function atomicWriteFile(file,text){
  ensureDir(path.dirname(file));
  const tmp=file+'.'+process.pid+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  let fd=null;
  try{
    fd=fs.openSync(tmp,'wx');
    fs.writeFileSync(fd,text);
    fs.fsyncSync(fd);
    fs.closeSync(fd);fd=null;
    fs.renameSync(tmp,file);
  }finally{
    if(fd!==null&&fd!==undefined){try{fs.closeSync(fd);}catch{}}
    try{fs.unlinkSync(tmp);}catch{}
  }
}

export function atomicWriteJson(file,value){
  atomicWriteFile(file,JSON.stringify(value,null,1)+'\n');
}

export function readJson(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}
}

export function pidAlive(pid){
  if(!Number.isInteger(pid)||pid<=0)return false;
  try{process.kill(pid,0);return true;}catch(e){return e?.code==='EPERM';}
}

export function lockInfo(lockPath){
  const v=readJson(lockPath);
  if(!v||typeof v!=='object'||!Number.isInteger(v.pid)||typeof v.token!=='string')return null;
  return v;
}

function reapPathFor(lockPath){return lockPath+'.reap';}

function cleanupStaleReap(reapPath){
  try{
    const st=fs.statSync(reapPath);
    if(Date.now()-st.mtimeMs<10000)return false;
    const info=lockInfo(reapPath);
    if(info&&pidAlive(info.pid)&&Date.now()-(Date.parse(info.startedAt)||0)<60000)return false;
    fs.unlinkSync(reapPath);
    return true;
  }catch{return false;}
}

// All stale-lock deletions for one lock path serialize through its short-lived
// reap lock. Without this, two processes could both check the same dead token
// and one could unlink the new live lock created by the other (TOCTOU).
function withReapLock(lockPath,fn){
  const reapPath=reapPathFor(lockPath);
  const token=crypto.randomBytes(12).toString('hex');
  let fd=null;
  try{
    ensureDir(path.dirname(lockPath));
    fd=fs.openSync(reapPath,'wx');
    fs.writeFileSync(fd,JSON.stringify({pid:process.pid,host:os.hostname(),token,startedAt:new Date().toISOString()}));
    fs.closeSync(fd);fd=null;
  }catch(e){
    if(fd!==null&&fd!==undefined){try{fs.closeSync(fd);}catch{}}
    if(e?.code==='EEXIST'){cleanupStaleReap(reapPath);return false;}
    throw e;
  }
  try{return !!fn();}
  finally{
    try{const cur=lockInfo(reapPath);if(cur&&cur.token===token)fs.unlinkSync(reapPath);}catch{}
  }
}

export function foreignLockTtlMs(){
  const raw=Number(process.env.FROSTHOLD_FOREIGN_LOCK_TTL_MS);
  return Number.isFinite(raw)&&raw>0?raw:30*60*1000;
}
function lockAgeMs(lockPath){
  try{return Math.max(0,Date.now()-fs.statSync(lockPath).mtimeMs);}catch{return 0;}
}

// Holder-side release/refresh must serialize with stale-lock reaping. Otherwise
// an old holder that pauses after its token check can unlink a new holder's
// replacement lock, or refresh a new holder's lease without owning it.
function removeOwnedLock(lockPath, token){
  for(let attempt=0;attempt<100;attempt++){
    const cur=lockInfo(lockPath);
    if(!cur||cur.token!==token)return true;
    let resolved=false;
    const ok=withReapLock(lockPath,()=>{
      const again=lockInfo(lockPath);
      if(!again||again.token!==token){resolved=true;return true;}
      try{fs.unlinkSync(lockPath);resolved=true;return true;}catch{return false;}
    });
    if(ok&&resolved)return true;
    const after=lockInfo(lockPath);
    if(!after||after.token!==token)return true;
    sleepSync(5);
  }
  return false;
}
function refreshOwnedLock(lockPath, token){
  const cur=lockInfo(lockPath);
  if(!cur||cur.token!==token)return false;
  let owned=true;
  withReapLock(lockPath,()=>{
    const again=lockInfo(lockPath);
    if(!again||again.token!==token){owned=false;return false;}
    try{const now=new Date();fs.utimesSync(lockPath,now,now);}catch{}
    return true;
  });
  return owned;
}

// Try once to take an exclusive advisory filesystem lock. A lock whose holder
// PID is gone is reclaimed (the holder process may have crashed mid-run); a
// lock from another (possibly dead sandbox) host is reclaimed once its
// heartbeat lease is stale.
export function tryAcquireLock(lockPath,{meta={}}={}){
  ensureDir(path.dirname(lockPath));
  const token=crypto.randomBytes(12).toString('hex');
  const payload={...meta,pid:process.pid,host:os.hostname(),token,startedAt:new Date().toISOString()};
  for(let attempt=0;attempt<5;attempt++){
    try{
      const fd=fs.openSync(lockPath,'wx');
      try{fs.writeFileSync(fd,JSON.stringify(payload));}finally{fs.closeSync(fd);}
      let released=false;
      const release=()=>{
        if(released)return;released=true;
        try{removeOwnedLock(lockPath,token);}catch{}
      };
      return {token,payload,lockPath,release};
    }catch(e){
      if(e?.code!=='EEXIST')throw e;
      const cur=lockInfo(lockPath);
      if(!cur){
        // Unreadable/half-written lock: serialize and remove only if old enough.
        const reaped=withReapLock(lockPath,()=>{
          if(lockInfo(lockPath))return false;
          try{
            const st=fs.statSync(lockPath);
            if(Date.now()-st.mtimeMs<=5000)return false;
            fs.unlinkSync(lockPath);
            return true;
          }catch{return false;}
        });
        if(reaped)continue;
        return null;
      }
      if(cur.host&&cur.host!==os.hostname()){
        // Sandbox hostnames are ephemeral but share one Git common dir. A lock
        // from another host cannot be probed with process.kill; rely on a
        // heartbeat lease (cpu-budget-exec refreshes mtime while its child
        // runs) and reclaim only after the lease is stale.
        const ageMs=lockAgeMs(lockPath);
        if(ageMs<=foreignLockTtlMs())return null;
        const reaped=withReapLock(lockPath,()=>{
          const again=lockInfo(lockPath);
          if(!again||again.token!==cur.token||!again.host||again.host===os.hostname())return false;
          if(lockAgeMs(lockPath)<=foreignLockTtlMs())return false;
          try{fs.unlinkSync(lockPath);return true;}catch{return false;}
        });
        if(reaped)continue;
        return null;
      }
      if(cur.pid===process.pid)return null;
      if(pidAlive(cur.pid))return null;
      // Dead holder on this host: re-check and delete under the reap lock.
      const reaped=withReapLock(lockPath,()=>{
        const again=lockInfo(lockPath);
        if(!again||again.token!==cur.token||pidAlive(again.pid))return false;
        fs.unlinkSync(lockPath);
        return true;
      });
      if(reaped)continue;
      return null;
    }
  }
  return null;
}

// Blocking form of tryAcquireLock with a wait budget.
export function acquireFileLock(lockPath,{timeoutMs=300000,pollMs=50,meta={}}={}){
  const started=Date.now();
  for(;;){
    const lock=tryAcquireLock(lockPath,{meta});
    if(lock)return {acquired:true,waitMs:Date.now()-started,path:lockPath,release:lock.release,token:lock.token};
    if(Date.now()-started>=timeoutMs){
      const holder=lockInfo(lockPath);
      return {acquired:false,waitMs:Date.now()-started,path:lockPath,timeout:true,holder};
    }
    sleepSync(pollMs);
  }
}

export function sleepSync(ms){
  const ab=new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(ab,0,0,ms);
}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Lock files include the holder PID; this helper returns diagnostic wait state
// without creating a lock (used by callers that poll a shared result file).
export function describeLock(lockPath){
  const cur=lockInfo(lockPath);
  if(!cur)return null;
  const hostMatches=!cur.host||cur.host===os.hostname();
  const ageMs=lockAgeMs(lockPath);
  return {...cur,hostMatches,ageMs,alive:hostMatches?pidAlive(cur.pid):null,stale:hostMatches?!pidAlive(cur.pid):ageMs>foreignLockTtlMs()};
}

// ---- Cross-worktree weighted CPU budget (no daemon; slot locks under Git common dir) ----
export function logicalParallelism(){
  return typeof os.availableParallelism==='function'?os.availableParallelism():os.cpus().length;
}
export function cpuSlotCount(){
  const raw=Number(process.env.FROSTHOLD_CPU_BUDGET);
  if(Number.isInteger(raw)&&raw>0)return raw;
  return Math.max(1,logicalParallelism()||1);
}
export function cpuBudgetInfo(cwd=process.cwd()){
  return {slots:cpuSlotCount(),root:path.join(sharedCacheRoot(cwd),'cpu'),parallelism:Math.max(1,logicalParallelism()||1)};
}
export async function acquireCpuBudget(weight=1,{cwd=process.cwd(),timeoutMs=30*60*1000,pollMs=120,onWait=null}={}){
  const w=Math.max(1,Math.trunc(weight)||1);
  const info=cpuBudgetInfo(cwd);
  if(w>info.slots)throw Error('cpu budget weight '+w+' exceeds available slots '+info.slots);
  const slotDir=ensureDir(path.join(info.root,'slots'));
  const slotPaths=Array.from({length:info.slots},(_,i)=>path.join(slotDir,'slot-'+i+'.lock'));
  const started=Date.now();let waitMs=0,notified=false;
  const timeoutError=elapsed=>{
    const holders=slotPaths.map(p=>({path:p,lock:describeLock(p)})).filter(x=>x.lock);
    const err=Error('CPU budget wait timed out after '+elapsed+'ms (weight '+w+'/'+info.slots+')'+(holders.length?' holders='+JSON.stringify(holders.map(x=>x.lock)):''));
    err.code='CPU_BUDGET_TIMEOUT';err.waitMs=elapsed;err.holders=holders;
    return err;
  };
  const decorate=held=>{
    const lockPaths=held.map(l=>l.lockPath);
    const heartbeat=()=>{
      let allOwned=true;
      for(const l of held){
        try{if(!refreshOwnedLock(l.lockPath,l.token))allOwned=false;}catch{allOwned=false;}
      }
      return allOwned;
    };
    let released=false;
    const release=()=>{if(released)return;released=true;for(const l of held){try{l.release();}catch{}}};
    return {weight:w,slots:info.slots,parallelism:info.parallelism,waitMs,release,lockPaths,heartbeat};
  };
  for(;;){
    const held=[];
    for(let i=0;i<info.slots&&held.length<w;i++){
      const lock=tryAcquireLock(slotPaths[i],{meta:{kind:'cpu-slot',weight:w}});
      if(lock)held.push(lock);
    }
    if(held.length===w)return decorate(held);
    for(const l of held)l.release();
    if(!notified){notified=true;if(onWait)onWait({weight:w,slots:info.slots});}
    const elapsed=Date.now()-started;
    if(elapsed>timeoutMs)throw timeoutError(elapsed);
    await new Promise(r=>setTimeout(r,pollMs));
    waitMs=Date.now()-started;
  }
}

export function acquireCpuBudgetSync(weight=1,{cwd=process.cwd(),timeoutMs=30*60*1000,pollMs=100,onWait=null}={}){
  const w=Math.max(1,Math.trunc(weight)||1);
  const info=cpuBudgetInfo(cwd);
  if(w>info.slots)throw Error('cpu budget weight '+w+' exceeds available slots '+info.slots);
  const slotDir=ensureDir(path.join(info.root,'slots'));
  const slotPaths=Array.from({length:info.slots},(_,i)=>path.join(slotDir,'slot-'+i+'.lock'));
  const started=Date.now();let waitMs=0,notified=false;
  const timeoutError=elapsed=>{
    const holders=slotPaths.map(p=>({path:p,lock:describeLock(p)})).filter(x=>x.lock);
    const err=Error('CPU budget wait timed out after '+elapsed+'ms (weight '+w+'/'+info.slots+')'+(holders.length?' holders='+JSON.stringify(holders.map(x=>x.lock)):''));
    err.code='CPU_BUDGET_TIMEOUT';err.waitMs=elapsed;err.holders=holders;
    return err;
  };
  const decorate=held=>{
    const lockPaths=held.map(l=>l.lockPath);
    const heartbeat=()=>{
      let allOwned=true;
      for(const l of held){
        try{if(!refreshOwnedLock(l.lockPath,l.token))allOwned=false;}catch{allOwned=false;}
      }
      return allOwned;
    };
    let released=false;
    const release=()=>{if(released)return;released=true;for(const l of held){try{l.release();}catch{}}};
    return {weight:w,slots:info.slots,parallelism:info.parallelism,waitMs,release,lockPaths,heartbeat};
  };
  for(;;){
    const held=[];
    for(let i=0;i<info.slots&&held.length<w;i++){
      const lock=tryAcquireLock(slotPaths[i],{meta:{kind:'cpu-slot',weight:w}});
      if(lock)held.push(lock);
    }
    if(held.length===w)return decorate(held);
    for(const l of held)l.release();
    if(!notified){notified=true;if(onWait)onWait({weight:w,slots:info.slots});}
    const elapsed=Date.now()-started;
    if(elapsed>timeoutMs)throw timeoutError(elapsed);
    sleepSync(pollMs);
    waitMs=Date.now()-started;
  }
}
