// Forestry candidate scan probe: no rule/resource changes.
// Raises only the VM size validator for >36; browser enlarged-map support unverified.
// Usage: node experiments/forestry-candidate-probe.mjs --size=64 --seed=11 --calls=300
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';

const arg=(k,d)=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1]??d;
const size=Number(arg('size',64)),seed=Number(arg('seed',11)),calls=Number(arg('calls',300));
const url=`?new=1&seed=${seed}&size=${size}&tutorial=0`;
const replace=(s,a,b)=>{assert.equal(s.split(a).length,2,'unique anchor '+a);return s.replace(a,b);};
const sourcePatch=source=>size>36
  ? replace(source,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;','const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;')
  : source;
const probe='globalThis.__experimentProbe={candidates:(b,o)=>forestryCandidates(b,o),get treeCount(){return treePositions.length}};';
const {sim}=bootGame(seed,{search:url,sourcePatch,experimentPatch:probe});
const p=sim.experimentProbe;
let s=987654321;
const rnd=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
const pts=Array.from({length:calls},()=>({x:-size/2+0.5+rnd()*size,z:-size/2+0.5+rnd()*size,forestCut:true,forestPlant:true}));
p.candidates(pts[0],{cut:true,plant:true});
const wall=performance.now(),cpu=process.cpuUsage();
let candidates=0;
for(const b of pts){const r=p.candidates(b,{cut:true,plant:true});candidates+=r.cut.length+r.plant.length;}
const used=process.cpuUsage(cpu);
const wallMs=+(performance.now()-wall).toFixed(1),cpuMs=+((used.user+used.system)/1000).toFixed(1);
console.log(JSON.stringify({size,seed,trees:p.treeCount,calls,wallMs,cpuMs,avgMs:+(wallMs/calls).toFixed(3),candidates}));
