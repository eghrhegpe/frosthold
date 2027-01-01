// Experiment-only layout-difficulty scan for directional access points.
// Counts, over legal mill placements on a fresh world, how often a front access
// face is blocked by terrain/water/rock/edge for each rotation. Read-only.
import {bootGame} from './game-api.mjs';
import {prepareAccessPointSource,accessPointPatch} from './access-point-patch.mjs';
const seeds=(process.argv.find(a=>a.startsWith('--seeds='))?.split('=')[1]||'77,23,11').split(',').map(Number);
const out=[];
for(const seed of seeds){
 const {sim,api}=bootGame(seed,{tutorial:false,sourcePatch:(src,sb)=>prepareAccessPointSource(src,sb,{mode:'A'}),experimentPatch:accessPointPatch({mode:'A'})});
 const probe=sim.experimentProbe;
 const sites=api.sites('mill',5000).map(s=>({x:s[0],z:s[1]}));
 const W=sim.GRID_W,H=sim.GRID_H,cells=sim.grid;
 let byRot=[0,0,0,0],total=0,anyOk=0,allBlocked=0;
 for(const s of sites)for(let rot=0;rot<4;rot++){
  total++;byRot[rot]+=1;
  const f=probe.cellsFor({type:'mill',x:s.x,z:s.z,rot});
  const blocked=!f.length||f.every(c=>{const t=cells[c.gz*W+c.gx];return !t||t.type==='water'||t.type==='rock'||!!t.build});
  const ok=!blocked;
  if(ok)anyOk++;
 }
 allBlocked=total-anyOk;
 out.push({seed,legalSites:sites.length,orientationCases:total,blockedFront:allBlocked,blockedPct:total?+(100*allBlocked/total).toFixed(1):0,byRotSamples:sites.length?+(byRot[0]/4).toFixed(0):0});
}
console.log(JSON.stringify(out,null,2));
