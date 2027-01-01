#!/usr/bin/env node
// Acquire the weighted cross-worktree CPU budget for one test command, run it,
// and release in this process. The slot lock belongs to this wrapper, so if the
// test-plan parent is killed the still-running command keeps its CPU slots.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {acquireCpuBudgetSync,cpuBudgetInfo} from './shared-cache.mjs';

const sep=process.argv.indexOf('--');
const requested=Math.max(1,Math.trunc(Number(process.argv[2]))||1);
const argv=sep>=0?process.argv.slice(sep+1):[];
if(!argv.length){
  console.error('usage: cpu-budget-exec.mjs <weight> -- <command...>');
  process.exit(2);
}
const info=cpuBudgetInfo(process.cwd());
const weight=Math.min(requested,info.slots);
const hold=acquireCpuBudgetSync(weight,{timeoutMs:Number(process.env.FROSTHOLD_CPU_WAIT_TIMEOUT_MS||30*60*1000)});
if(process.env.FROSTHOLD_CPU_META_FILE){
  try{fs.writeFileSync(process.env.FROSTHOLD_CPU_META_FILE,JSON.stringify({requested,weight:hold.weight,slots:hold.slots,waitMs:hold.waitMs}));}catch{}
}
let result={status:1};
try{
  const r=spawnSync(argv[0],argv.slice(1),{stdio:'inherit',env:process.env});
  if(r.error)console.error(String(r.error));
  result={status:r.status??1};
}finally{
  hold.release();
}
process.exit(result.status);
