// F4-6 read-only probe: measure REAL forest query call frequency on the F3 32-person
// legal fixture during normal AI stepping, to replace isolated microbenchmark-only claims.
// No actions, no resource injection, no rule changes.
// Usage: node experiments/forest-query-call-probe.mjs --seconds=120
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const seconds=Number(arg('seconds','120'));
const outPath=arg('out','');
const save=arg('save',fileURLToPath(new URL('./fixtures/wilderness/f3-mid719-32.json',import.meta.url)));
const raw=fs.readFileSync(save,'utf8');
const probePatch=`
(()=>{
 const stats={forestTrees:{calls:0,ms:0,inclusiveMs:0},forestryCandidates:{calls:0,ms:0},forestryPlan:{calls:0,ms:0},forestMatureIn:{calls:0,ms:0},forageLeft:{calls:0,ms:0}};
 // Assignments below operate on the concatenated game script's lexical function bindings.
 const oFT=forestTrees,oFC=forestryCandidates,oFP=forestryPlan,oFMI=forestMatureIn,oFL=forageLeft;
 forestTrees=function(...a){const s=stats.forestTrees;s.calls++;const t=performance.now();try{return oFT.apply(this,a)}finally{s.ms+=performance.now()-t}};
 forestryCandidates=function(...a){const s=stats.forestryCandidates;s.calls++;const t=performance.now();try{return oFC.apply(this,a)}finally{s.ms+=performance.now()-t}};
 forestryPlan=function(...a){const s=stats.forestryPlan;s.calls++;const t=performance.now();try{return oFP.apply(this,a)}finally{s.ms+=performance.now()-t}};
 forestMatureIn=function(...a){const s=stats.forestMatureIn;s.calls++;const t=performance.now();try{return oFMI.apply(this,a)}finally{s.ms+=performance.now()-t}};
 forageLeft=function(...a){const s=stats.forageLeft;s.calls++;const t=performance.now();try{return oFL.apply(this,a)}finally{s.ms+=performance.now()-t}};
 globalThis.__experimentProbe={...(globalThis.__experimentProbe||{}),forestQueryStats:()=>JSON.parse(JSON.stringify(stats))};
})();
`;
const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,sourcePatch:makeF3SourcePatch(36),experimentPatch:probePatch});
const t0=sim.gameTime;
const wall0=performance.now();
// measure only during normal stepping after a brief settle of 5s to include ongoing jobs
api.advance(5);
const start=sim.experimentProbe.forestQueryStats();
let guard=0;
while(sim.gameTime-t0<seconds-1e-6){
 if(++guard>10000)throw new Error('guard');
 const step=Math.min(5,seconds-(sim.gameTime-t0));
 const r=api.advance(step);if(!r.ok)throw new Error(JSON.stringify(r));
}
const wallMs=performance.now()-wall0;
const end=sim.experimentProbe.forestQueryStats();
const delta={};
for(const [k,v] of Object.entries(end))delta[k]={calls:v.calls-start[k].calls,ms:+(v.ms-start[k].ms).toFixed(3),avgMsPerCall:v.calls>start[k].calls?+((v.ms-start[k].ms)/(v.calls-start[k].calls)).toFixed(4):null};
const out={schema:'frosthold-forest-query-call-probe-v1',save,seconds,wallMs:+wallMs.toFixed(1),time:[+t0.toFixed(2),+sim.gameTime.toFixed(2)],forestQueryCalls:delta,notes:'Counts actual calls during normal ai.advance stepping of the F3 32-person fixture with no actions; times are wrapper-measured inclusive durations in ms.'};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify(out,null,2));
