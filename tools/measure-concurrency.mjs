#!/usr/bin/env node
// Measure 1/2/3 concurrent test processes on Linux (/proc sampling, no daemon).
// Usage: node tools/measure-concurrency.mjs [--cmd="node tests/economy-conservation.mjs --quick"] [--counts=1,2,3]
import fs from 'node:fs';
import os from 'node:os';
import {spawn} from 'node:child_process';

const args=process.argv.slice(2);
const opt=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const cmd=opt('cmd','node tests/economy-conservation.mjs --quick');
const counts=opt('counts','1,2,3').split(',').map(Number).filter(n=>Number.isInteger(n)&&n>0);
const clkTck=100; // Linux USER_HZ
const argv=cmd.match(/(?:[^\s"]+|"[^"]*")+/g).map(x=>x.replace(/^"|"$/g,''));

function readProc(pid){
 try{
  const stat=fs.readFileSync('/proc/'+pid+'/stat','utf8');
  const rest=stat.slice(stat.lastIndexOf(')')+2).split(' ');
  const cpuMs=(Number(rest[11])+Number(rest[12]))*1000/clkTck;
  let rssMB=0,peakMB=0;
  try{
   const status=fs.readFileSync('/proc/'+pid+'/status','utf8');
   const r=/VmRSS:\s+(\d+)\s+kB/.exec(status),h=/VmHWM:\s+(\d+)\s+kB/.exec(status);
   if(r)rssMB=Number(r[1])/1024;if(h)peakMB=Number(h[1])/1024;
  }catch{}
  return {alive:true,cpuMs,rssMB,peakMB};
 }catch{return {alive:false,cpuMs:null,rssMB:0,peakMB:0};}
}

async function round(n){
 const started=performance.now();
 const children=[];
 for(let i=0;i<n;i++){
  const child=spawn(argv[0],argv.slice(1),{cwd:process.cwd(),stdio:['ignore','ignore','ignore'],env:{...process.env}});
  children.push({child,pid:child.pid,cpuMs:0,peakMB:0,exit:null});
 }
 const done=children.map(c=>new Promise(resolve=>{c.child.on('close',(code,signal)=>{c.exit={code,signal};resolve();});c.child.on('error',err=>{c.exit={code:null,signal:null,error:String(err.message||err)};resolve();});}));
 const timer=setInterval(()=>{
  for(const c of children){if(c.exit)continue;const p=readProc(c.pid);if(p.alive){c.cpuMs=p.cpuMs;c.peakMB=Math.max(c.peakMB,p.peakMB||p.rssMB);}}
 },50);
 await Promise.all(done);
 clearInterval(timer);
 const wallMs=Math.round(performance.now()-started);
 const totalCpuMs=Math.round(children.reduce((s,c)=>s+(c.cpuMs||0),0));
 const peakRssMB=Math.round(children.reduce((s,c)=>s+c.peakMB,0));
 return {n,wallMs,totalCpuMs,cpuUtilizationPct:wallMs?Math.round(totalCpuMs/wallMs*1000)/10:0,peakRssMB,throughputRunsPerSec:Math.round(n/(wallMs/1000)*1000)/1000,exitCodes:children.map(c=>c.exit?.code),failed:children.filter(c=>c.exit?.code!==0).length};
}
const rows=[];let base=null;
for(const n of counts){
 const r=await round(n);
 if(n===1)base=r;
 r.speedup=base?Math.round(base.wallMs/r.wallMs*1000)/1000:1;
 r.scalingEfficiencyPct=base?Math.round((base.wallMs/r.wallMs)/n*1000)/10:100;
 rows.push(r);
 console.log('CONCURRENCY '+JSON.stringify(r));
}
console.log('CONCURRENCY-SUMMARY '+JSON.stringify({cmd,cpuLogical:typeof os.availableParallelism==='function'?os.availableParallelism():os.cpus().length,rows}));
