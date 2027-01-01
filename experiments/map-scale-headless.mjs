// Strict-world map size study: no resource/actor injection, no production-rule changes.
// Run one process per size sequentially: node experiments/map-scale-headless.mjs --size=22
// For 64/128 only the experimental VM size validator is enlarged; browser support is NOT tested.
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
const get=(k,d)=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1]??d;
const size=Number(get('size',22)),seed=Number(get('seed',11)),seconds=90,dt=.05;
assert.ok([22,36,64,128].includes(size));
const expanded=size>36,strictUrl=`?new=1&seed=${seed}&size=${size}&tutorial=0`;
const git=(...argv)=>execFileSync('git',argv,{encoding:'utf8'}).trim();
const emit=(phase,data)=>console.log(JSON.stringify({size,seed,phase,...data}));
const measure=fn=>{const start=performance.now(),cpu=process.cpuUsage(),value=fn(),used=process.cpuUsage(cpu);return {value,wallMs:performance.now()-start,cpuMs:(used.user+used.system)/1000};};
const replace=(s,a,b)=>{assert.equal(s.split(a).length,2,'unique source anchor '+a);return s.replace(a,b);};
const bootTiming='const bootWorld=createWorld({seed:WORLD_BOOT.seed,width:WORLD_BOOT.width,height:WORLD_BOOT.height,id:WORLD_BOOT.id});';
const sourcePatch=source=>{
 if(expanded)source=replace(source,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;','const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;');
 return replace(source,bootTiming,`const _mapStudyGenStart=performance.now();${bootTiming}\n globalThis.__mapStudyGenMs=performance.now()-_mapStudyGenStart;`);
};
const functions=['stepWorld','stepVillagers','assignIdle','productionQueue','yieldToTraffic','findPath','reachableApproach','forestTrees','forestryCandidates','forageLeft'];
const instrument=`let _mapStudyStats={};function _mapStudyWrap(name,fn){return function(...args){const s=_mapStudyStats[name]??={calls:0,ms:0},a=performance.now();try{return fn.apply(this,args)}finally{s.calls++;s.ms+=performance.now()-a;}}}\n${functions.map(n=>`${n}=_mapStudyWrap('${n}',${n});`).join('\n')}\nlet _mapStudyPlacements=0;const _mapStudyCanPlace=canPlace;canPlace=function(...args){_mapStudyPlacements++;return _mapStudyCanPlace.apply(this,args)};\n globalThis.__experimentProbe={bootError:WORLD_BOOT.error,world:WORLD,genMs:globalThis.__mapStudyGenMs,treeCapacity,villagerCapacity:VILLAGER_CAPACITY,walkable,findPath,siteExteriorAccess,reset(){_mapStudyStats={};_mapStudyPlacements=0;},stats(){return _mapStudyStats},placements(){return _mapStudyPlacements}};`;
let stage='unmodified-size-validator';
try{
 emit('meta',{head:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),htmlSHA256:crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex'),node:process.version,dt,seconds,expanded,support:'native 18–36 only; >36 VM-only validation ceiling override, no other rule changed'});
 if(expanded){const vanilla=measure(()=>bootGame(seed,{search:strictUrl,experimentPatch:'globalThis.__experimentProbe={error:WORLD_BOOT.error};'}));const {sim}=vanilla.value;emit('unmodified-size-validator',{actual:[sim.GRID_W,sim.GRID_H],error:sim.experimentProbe.error,wallMs:vanilla.wallMs,cpuMs:vanilla.cpuMs});assert.ok(sim.experimentProbe.error);assert.notEqual(sim.GRID_W,size);}
 stage='initialize';const boot=measure(()=>bootGame(seed,{search:strictUrl,sourcePatch,experimentPatch:instrument}));const {sim,api}=boot.value,p=sim.experimentProbe;
 const o=api.observe();assert.equal(p.bootError,null);assert.equal(sim.GRID_W,size);assert.equal(sim.GRID_H,size);assert.equal(sim.grid.length,size*size);assert.equal(o.population.count,5);assert.equal(o.frontierVersion,1);assert.equal(o.materialVersion,2);assert.ok(o.frontierCampAvailable);
 for(const k of ['food','wood','stone','firewood','ore','tools','leather','clothes'])assert.equal(o.resources[k],0,k+' must start empty');
 const counts={};for(const t of sim.grid)counts[t.type]=(counts[t.type]??0)+1;
 const rocks=sim.grid.reduce((sum,t)=>sum+(t.rockRemaining||0),0),trees=sim.treeRecords.length;
 // Independent BFS uses authoritative current walkable predicate only; no edits.
 const x=Math.floor(sim.depotCenter.x+size/2),z=Math.floor(sim.depotCenter.z+size/2),key=x+size*z,q=[key],seen=new Set(q);
 for(let idx=0;idx<q.length;idx++){const k=q[idx],i=k%size,j=Math.floor(k/size);for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const a=i+dx,b=j+dz,h=a+b*size;if(p.walkable(a,b)&&!seen.has(h)){q.push(h);seen.add(h);}}}
 const walkable=sim.grid.filter(t=>p.walkable(t.x,t.z)).length;
 emit('initialize',{actual:[sim.GRID_W,sim.GRID_H],cells:sim.grid.length,wallMs:boot.wallMs,cpuMs:boot.cpuMs,worldGenerationWallMs:p.genMs,terrain:counts,rockUnits:rocks,treeRecords:trees,treeCapacity:p.treeCapacity,villagerCapacity:p.villagerCapacity,walkable,depotReachable:seen.size,layout:o.frontierLayout,initialPop:o.population.count,initialResources:o.resources,headless:'DOM/Three stubs; no Browser/GPU claims'});
 stage='strict-actions';const camp=o.frontierLayout.selectedCamp;assert.ok(camp,'no planned camp; stop instead of rewriting layout');
 const campAction={type:'build',building:'gather',x:camp[0],z:camp[1],rot:0};let r=api.execute(campAction);assert.ok(r.ok,JSON.stringify(r));const campBuilding=sim.buildings.find(b=>b.id===r.result.buildingId);assert.equal(campBuilding.materialsRequired,0);
 const actions=[{at:0,action:campAction,result:r}],advances=[];
 const advance=duration=>{p.reset();const m=measure(()=>api.advance(duration));assert.ok(m.value.ok,JSON.stringify(m.value));advances.push({duration,wallMs:m.wallMs,cpuMs:m.cpuMs,inclusive:p.stats(),result:m.value.result});assert.equal(sim.villagers.length,5);};
 advance(20);
 // Three real legal clearing cells outside camp's radius, chosen by current
 // shortest available query order and a real path to each cell. Same policy,
 // actual destinations/resources can differ between maps and are reported.
 const candidates=api.clearingSites('fell',64),picked=[];
 for(const c of candidates){const t=sim.grid[c.z*size+c.x];if(Math.hypot(t.wx-camp[0],t.wz-camp[1])<=4.8)continue;const path=p.findPath(sim.depotCenter.x,sim.depotCenter.z,t.wx,t.wz);if(!path.length)continue;picked.push({...c,worldX:t.wx,worldZ:t.wz,pathCells:path.length-1});if(picked.length===3)break;}
 assert.equal(picked.length,3,'not enough legal connected non-camp forest clearing');
 const clearAction={type:'clearCells',tool:'fell',cells:picked.map(({x,z})=>({x,z}))};r=api.execute(clearAction);assert.ok(r.ok,JSON.stringify(r));actions.push({at:20,action:clearAction,result:r});advance(70);
 const final=api.observe(),campLive=final.buildings.find(b=>b.id===campBuilding.id);assert.ok(Math.abs(sim.gameTime-seconds)<1e-6);assert.equal(final.population.count,5);assert.equal(advances.reduce((n,x)=>n+x.inclusive.stepWorld.calls,0),seconds/dt);
 emit('strict-actions',{actions,picked,plannedWood:picked.reduce((n,c)=>n+c.wood,0),campAccess:p.siteExteriorAccess(campBuilding),campForage:campLive.forage,advances,final:{time:final.time,population:final.population,resources:final.resources,labor:final.labor,delivery:Object.fromEntries(Object.entries(sim.deliveries)),pendingClearing:final.clearing}});
 stage='observe';p.reset();const observation=measure(()=>{let ret;for(let i=0;i<10;i++)ret=api.observe();return ret;});emit('observe',{queries:10,totalWallMs:observation.wallMs,totalCpuMs:observation.cpuMs,chars:JSON.stringify(observation.value).length,inclusive:p.stats()});
 // Isolate query cost after actual gameplay. Cold query scans untouched types;
 // warm query measures same-state cache-key/serialization, not game stepping.
 for(const type of ['plot','gather']){stage=`${type}-candidate-scan`;p.reset();const cold=measure(()=>api.sites(type,3)),checks=p.placements(),coldStats=p.stats();p.reset();const warm=measure(()=>api.sites(type,3));assert.deepEqual(JSON.parse(JSON.stringify(cold.value)),JSON.parse(JSON.stringify(warm.value)));emit('candidate-scan',{type,coldWallMs:cold.wallMs,coldCpuMs:cold.cpuMs,coldChecks:checks,coldInclusive:coldStats,warmWallMs:warm.wallMs,warmCpuMs:warm.cpuMs,warmChecks:p.placements(),siteCount:api.siteCount(type),sites:cold.value});}
 stage='native-save';const saved=measure(()=>api.snapshot());assert.ok(saved.value.saved);const native=JSON.parse(saved.value.raw);assert.equal(native.world.width,size);assert.equal(native.world.height,size);emit('native-save',{wallMs:saved.wallMs,cpuMs:saved.cpuMs,bytes:Buffer.byteLength(saved.value.raw),world:native.world,treeRecords:native.trees.length});
 emit('complete',{actualTicks:seconds/dt});
}catch(e){emit('failure',{stage,error:String(e?.stack||e)});process.exitCode=1;}
