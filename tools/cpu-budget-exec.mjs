#!/usr/bin/env node
// Acquire the weighted cross-worktree CPU budget for one test command, run it,
// and release in this process. The slot lock belongs to this wrapper, so if the
// test-plan parent is killed the still-running command keeps its CPU slots.
// While the command runs we refresh the lock lease mtime so another sandbox host
// does not reclaim a live foreign-host slot; wait time and actual execution time
// are reported separately in FROSTHOLD_CPU_META_FILE.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {acquireCpuBudgetSync,cpuBudgetInfo} from './shared-cache.mjs';

const sep=process.argv.indexOf('--');
const requested=Math.max(1,Math.trunc(Number(process.argv[2]))||1);
const argv=sep>=0?process.argv.slice(sep+1):[];
if(!argv.length){
  console.error('usage: cpu-budget-exec.mjs <weight> -- <command...>');
  process.exit(2);
}
const metaFile=process.env.FROSTHOLD_CPU_META_FILE||'';
function writeMeta(meta){
  if(!metaFile)return;
  try{fs.writeFileSync(metaFile,JSON.stringify(meta));}catch{}
}
const info=cpuBudgetInfo(process.cwd());
const weight=Math.min(requested,info.slots);
const acquireStarted=performance.now();
let hold=null;
try{
  hold=acquireCpuBudgetSync(weight,{timeoutMs:Number(process.env.FROSTHOLD_CPU_WAIT_TIMEOUT_MS||30*60*1000)});
}catch(e){
  const waitMs=Number.isFinite(e?.waitMs)?e.waitMs:Math.round(performance.now()-acquireStarted);
  const meta={requested,weight,slots:info.slots,waitMs,timeout:true,error:String(e?.message||e),holders:e?.holders||[]};
  writeMeta(meta);
  console.error('CPU WAIT FAILED '+JSON.stringify({waitMs,weight,slots:info.slots,error:meta.error,holders:meta.holders}));
  process.exit(75);
}
const waitMs=hold.waitMs;
writeMeta({requested,weight:hold.weight,slots:hold.slots,waitMs,execMs:null,status:null});
const heartbeatMs=Math.max(1000,Number(process.env.FROSTHOLD_CPU_HEARTBEAT_MS)||15000);
let child=null,leaseLost=false;
const execStarted=performance.now();
const heartbeat=setInterval(()=>{
  try{
    if(hold.heartbeat()===false&&!leaseLost){
      leaseLost=true;
      console.error('CPU LEASE LOST: slot lock token changed; stopping child');
      if(child)try{child.kill('SIGTERM');}catch{}
    }
  }catch{}
},heartbeatMs);
if(heartbeat.unref)heartbeat.unref();
let settled=false;
function finish(status,spawnError=null){
  if(settled)return;settled=true;
  clearInterval(heartbeat);
  const execMs=Math.round(performance.now()-execStarted);
  try{hold.release();}catch{}
  if(spawnError)console.error(String(spawnError));
  writeMeta({requested,weight:hold.weight,slots:hold.slots,waitMs,execMs,status,...(leaseLost?{leaseLost:true}:{}),...(spawnError?{error:String(spawnError?.message||spawnError)}:{})});
  process.exit(status);
}
try{
  child=spawn(argv[0],argv.slice(1),{stdio:'inherit',env:process.env});
  child.on('error',err=>finish(1,err));
  child.on('close',(code,signal)=>finish(code??(signal?1:1)));
}catch(e){
  finish(1,e);
}
