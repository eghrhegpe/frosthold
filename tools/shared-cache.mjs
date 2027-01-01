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

export function sharedCacheRoot(cwd=process.cwd()){
  if(process.env.FROSTHOLD_SHARED_CACHE)return path.resolve(process.env.FROSTHOLD_SHARED_CACHE);
  return path.join(gitCommonDir(cwd),'frosthold-cache');
}

export function ensureDir(dir){fs.mkdirSync(dir,{recursive:true});return dir;}

export function atomicWriteFile(file,text){
  ensureDir(path.dirname(file));
  const tmp=file+'.'+process.pid+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  let fd;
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

// Try once to take an exclusive advisory filesystem lock. A lock whose holder
// PID is gone is reclaimed (the holder process may have crashed mid-run).
export function tryAcquireLock(lockPath,{meta={}}={}){
  ensureDir(path.dirname(lockPath));
  const token=crypto.randomBytes(12).toString('hex');
  const payload={...meta,pid:process.pid,host:os.hostname(),token,startedAt:new Date().toISOString()};
  for(let attempt=0;attempt<3;attempt++){
    try{
      const fd=fs.openSync(lockPath,'wx');
      fs.writeFileSync(fd,JSON.stringify(payload));
      fs.closeSync(fd);
      let released=false;
      const release=()=>{
        if(released)return;released=true;
        try{
          const cur=lockInfo(lockPath);
          if(cur&&cur.token===token)fs.unlinkSync(lockPath);
        }catch{}
      };
      return {token,payload,lockPath,release};
    }catch(e){
      if(e?.code!=='EEXIST')throw e;
      const cur=lockInfo(lockPath);
      if(!cur){
        // Unreadable/half-written lock: only remove if it is old enough.
        try{const st=fs.statSync(lockPath);if(Date.now()-st.mtimeMs>5000)fs.unlinkSync(lockPath);}catch{}
        continue;
      }
      if(cur.host&&cur.host!==os.hostname())return null;
      if(pidAlive(cur.pid)&&cur.pid!==process.pid)return null;
      if(cur.pid===process.pid)return null;
      // Dead holder on this host: reclaim after double-checking its token.
      try{const again=lockInfo(lockPath);if(again&&again.token===cur.token)fs.unlinkSync(lockPath);}catch{}
    }
  }
  return null;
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
  return {...cur,alive:pidAlive(cur.pid)};
}

// ---- Cross-worktree weighted CPU budget (no daemon; slot locks under Git common dir) ----
export function cpuSlotCount(){
  const raw=Number(process.env.FROSTHOLD_CPU_BUDGET);
  const physical=typeof os.availableParallelism==='function'?os.availableParallelism():os.cpus().length;
  if(Number.isInteger(raw)&&raw>0)return raw;
  return Math.max(1,physical||1);
}
export function cpuBudgetInfo(cwd=process.cwd()){
  return {slots:cpuSlotCount(),root:path.join(sharedCacheRoot(cwd),'cpu'),physical:(typeof os.availableParallelism==='function'?os.availableParallelism():os.cpus().length)};
}
export async function acquireCpuBudget(weight=1,{cwd=process.cwd(),timeoutMs=30*60*1000,pollMs=120,onWait=null}={}){
  const w=Math.max(1,Math.trunc(weight)||1);
  const info=cpuBudgetInfo(cwd);
  if(w>info.slots)throw Error('cpu budget weight '+w+' exceeds available slots '+info.slots);
  const slotDir=ensureDir(path.join(info.root,'slots'));
  const started=Date.now();let waitMs=0,notified=false;
  for(;;){
    const held=[];
    for(let i=0;i<info.slots&&held.length<w;i++){
      const lock=tryAcquireLock(path.join(slotDir,'slot-'+i+'.lock'),{meta:{kind:'cpu-slot',weight:w}});
      if(lock)held.push(lock);
    }
    if(held.length===w){
      let released=false;
      const release=()=>{if(released)return;released=true;for(const l of held){try{l.release();}catch{}}};
      return {weight:w,slots:info.slots,waitMs,release};
    }
    for(const l of held)l.release();
    if(!notified){notified=true;if(onWait)onWait({weight:w,slots:info.slots});}
    const elapsed=Date.now()-started;
    if(elapsed>timeoutMs)throw Error('CPU budget wait timed out after '+elapsed+'ms (weight '+w+'/'+info.slots+')');
    await new Promise(r=>setTimeout(r,pollMs));
    waitMs=Date.now()-started;
  }
}

export function acquireCpuBudgetSync(weight=1,{cwd=process.cwd(),timeoutMs=30*60*1000,pollMs=100,onWait=null}={}){
  const w=Math.max(1,Math.trunc(weight)||1);
  const info=cpuBudgetInfo(cwd);
  if(w>info.slots)throw Error('cpu budget weight '+w+' exceeds available slots '+info.slots);
  const slotDir=ensureDir(path.join(info.root,'slots'));
  const started=Date.now();let waitMs=0,notified=false;
  for(;;){
    const held=[];
    for(let i=0;i<info.slots&&held.length<w;i++){
      const lock=tryAcquireLock(path.join(slotDir,'slot-'+i+'.lock'),{meta:{kind:'cpu-slot',weight:w}});
      if(lock)held.push(lock);
    }
    if(held.length===w){
      let released=false;
      const release=()=>{if(released)return;released=true;for(const l of held){try{l.release();}catch{}}};
      return {weight:w,slots:info.slots,physical:info.physical,waitMs,release};
    }
    for(const l of held)l.release();
    if(!notified){notified=true;if(onWait)onWait({weight:w,slots:info.slots});}
    const elapsed=Date.now()-started;
    if(elapsed>timeoutMs)throw Error('CPU budget wait timed out after '+elapsed+'ms (weight '+w+'/'+info.slots+')');
    sleepSync(pollMs);
    waitMs=Date.now()-started;
  }
}
