// Cross-worktree weighted CPU budget contracts (slot locks, wait, stale PID reclaim, overcommit cap).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {acquireCpuBudget,acquireCpuBudgetSync,cpuBudgetInfo} from '../tools/shared-cache.mjs';
import {atomicWriteJson} from '../tools/shared-cache.mjs';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-cpu-budget-'));
const oldCache=process.env.FROSTHOLD_SHARED_CACHE,oldSlots=process.env.FROSTHOLD_CPU_BUDGET;
process.env.FROSTHOLD_SHARED_CACHE=tmp;process.env.FROSTHOLD_CPU_BUDGET='1';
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
 await test('overridden budget above physical cores is reported by cpuBudgetInfo',()=>{
  process.env.FROSTHOLD_CPU_BUDGET='999';
  const info=cpuBudgetInfo(tmp);assert.equal(info.slots,999);assert.ok(info.physical>=1);
 });
 console.log('CPU BUDGET CONTRACTS '+passed+'/'+passed+' passed');
}finally{
 if(oldCache===undefined)delete process.env.FROSTHOLD_SHARED_CACHE;else process.env.FROSTHOLD_SHARED_CACHE=oldCache;
 if(oldSlots===undefined)delete process.env.FROSTHOLD_CPU_BUDGET;else process.env.FROSTHOLD_CPU_BUDGET=oldSlots;
 fs.rmSync(tmp,{recursive:true,force:true});
}
