import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),seed=37, dt=.05;
function setup(){const g=bootGame(seed,{historicalFrontierFixture:true,tutorial:false});Object.assign(g.sim.resources,{wood:100,stone:100,food:200,firewood:50,tools:10});return g;}
function site(g,type,origin=null){const a=g.api.sites(type,g.sim.grid.length).filter(([x,z,r])=>r===0&&g.sim.footprintCells(type,x,z,r).every(t=>t.type==='grass'));if(origin){a.sort((p,q)=>Math.hypot(q[0]-origin.x,q[1]-origin.z)-Math.hypot(p[0]-origin.x,p[1]-origin.z));}else a.sort((p,q)=>Math.hypot(...p)-Math.hypot(...q));assert.ok(a.length);return a[0];}
function add(g,type){const [x,z]=site(g,type);g.sim.seedBuild(type,x,z);return g.sim.buildings.at(-1);}
function facts(g,b){const o=g.api.observe().buildings.find(q=>q.id===b?.id);const r={id:b.id,variant:b.variant??null,beds:o?.beds??null,capacity:o?.storageCapacity??null,popCap:g.sim.popCap(),foodCap:g.sim.foodCap(),occupants:b.occupants??null};if(b.type==='house'){const n=b.occupants;b.occupants=1;r.occupiedWinterBaseHeat=g.sim.p2.housingHeat.building(b)*90;b.occupants=n;r.fuelCapacity=g.sim.p2.housingHeat.capacity(b);}if(b.type==='market'){r.radius=o.market.radius;r.jobs=o.maxJobs;}return r;}
function completion(g,b,expected){let person=0,n=0;for(;n<2400&&!expected();n++){person+=g.sim.villagers.filter(v=>v.state==='building'&&v.job===b).length*dt;g.sim.stepWorld(dt);}assert.ok(expected(),'construction timed out '+b.type);return {wallGameSeconds:n*dt,buildStatePersonSeconds:Math.round(person*100)/100};}
function restore(g){g.sim.save();return bootGame(seed,{nativeRaw:g.sim.savedRaw,tutorial:false});}
function coverage(g,markets,points=null){for(const m of g.sim.buildings.filter(b=>b.type==='market'))m.workers=[];for(const [i,m] of markets.entries())m.workers=[g.sim.villagers[i]];
 return {...(points?{fixedResidents:points.residents.filter(v=>g.sim.marketYieldFactor(v)>1).length,fixedMapCenters:points.cells.filter(v=>g.sim.marketYieldFactor(v)>1).length}:{}),coveredCurrent:g.sim.villagers.filter(v=>g.sim.marketYieldFactor(v)>1).length,residents:g.sim.villagers.length,coveredMapCenters:g.sim.grid.filter(t=>t.type!=='water'&&!t.build&&g.sim.marketYieldFactor({x:t.wx,z:t.wz})>1).length};}
const rows=[];
for(const spec of [
 {type:'house',action:'upgradeHouse',variant:'stone',stone:8,effect:'3→5 beds'},
 {type:'house',action:'upgradeApartment',variant:'apartment',stone:10,effect:'5→9 beds'},
 {type:'granary',action:'upgradeGranary',variant:'raised',stone:5,effect:'120→180 storage'},
 {type:'market',action:'upgradeMarket',variant:'coveredStalls',stone:2,effect:'8→9 radius'}]){
 const g=setup(),b=add(g,spec.type);
 if(spec.variant==='apartment'){assert.ok(g.api.execute({type:'upgradeHouse',buildingId:b.id}).ok);completion(g,b,()=>b.variant==='stone');}
 const base=facts(g,b);
 const a=restore(g),c=restore(g);const ba=a.sim.buildings.find(x=>x.id===b.id),bc=c.sim.buildings.find(x=>x.id===b.id);
 let stock0=a.sim.resources.stone;assert.ok(a.api.execute({type:spec.action,buildingId:ba.id}).ok);
 const paid=stock0-a.sim.resources.stone;assert.equal(paid,spec.stone);
 const during=facts(a,ba),upTime=completion(a,ba,()=>ba.variant===spec.variant),upgrade=facts(a,ba);
 
 const [x,z,rot]=site(c,spec.type,spec.type==='market'?bc:null);
 const cost=c.sim.buildingDefs[spec.type].cost;const ok=c.api.execute({type:'build',building:spec.type,x,z,rot});assert.ok(ok.ok,JSON.stringify(ok));const nb=c.sim.buildings.at(-1);
 const newTime=completion(c,nb,()=>nb.progress>=1),newBuild=facts(c,nb);
 if(spec.type==='market'){
   const points={residents:g.sim.villagers.map(v=>({x:v.x,z:v.z})),cells:g.sim.grid.filter((t,i)=>t.type!=='water'&&!t.build&&!c.sim.grid[i].build).map(t=>({x:t.wx,z:t.wz}))};
   base.coverage=coverage(g,[b],points);
   upgrade.coverage=coverage(a,[ba],points);
   newBuild.coverage=coverage(c,[bc,nb],points);
   newBuild.standaloneCoverage=coverage(c,[nb],points);
   newBuild.overlapFixedCells=base.coverage.fixedMapCenters+newBuild.standaloneCoverage.fixedMapCenters-newBuild.coverage.fixedMapCenters;
   newBuild.fixedSampleCells=points.cells.length;
 }
 rows.push({...spec,sourceSha,scope:'established mechanism fixture: seeded building + starting inventory; native GameAPI paid construction/same-root save arms, not legal zero-start or sustained operation',cost:{wood:0,stone:paid,constructionPersonSeconds:upTime.buildStatePersonSeconds,constructionWaitSeconds:upTime.wallGameSeconds,materialLaborBound:null,tiles:0,jobs:0},ab:{sameRoot:true,base,during,upgrade,newBuild:{...newBuild,time:newTime,cost,extraTiles:c.sim.buildingDefs[spec.type].w*c.sim.buildingDefs[spec.type].d}},effect:{description:spec.effect},bottleneck:spec.type==='house'?'available housing versus food, heat and household admission':spec.type==='granary'?'local grain storage saturation and hauling': 'uncovered active workers with actual +5% yield eligibility',
 recommendation:spec.variant==='stone'?'prefer when land/heat dominate; new house cheaper if land plentiful':spec.variant==='apartment'?'prefer dense housing only with actual occupancy and full fuel/food budget':spec.type==='granary'?'prefer cheap new granary if land and routes allow; upgrade when local storage/land bind':'upgrade only when radius annulus covers sustained uncovered productive work, not simply more area',
 unknown:['long-term occupancy','real annual throughput','upstream material labor and all freight','market pinned workers are a mechanism assay, not sustained staffing'],command:'node build.mjs && node experiments/storage-upgrade-roi.mjs'});
}
console.log(JSON.stringify(rows,null,2));
