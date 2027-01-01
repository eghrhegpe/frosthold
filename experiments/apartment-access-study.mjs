// Counterfactual entries on an identical, static apartment layout. No simulation advances.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {apartmentStudy as study, bootPlanningWorld, defaults, formatPlan, planHousing} from './static-housing-plan.mjs';

export {study};
const popsDefault=[50,100,200,500];
const directions=[[0,-1],[-1,0],[1,0],[0,1]];
const round=n=>Math.round(n*100)/100;
const paved=c=>c==='='||c==='+';

// Read the game's real projection and terrain costs inside an isolated Node world.
// The temporary definition only serves footprint/mesh-offset queries and is never
// registered as a building model, offered to the game API, or placed on the grid.
const probe=`globalThis.__experimentProbe={
  entries(w,d,x,z,rot,points){
    const type='__studio_apartment_access';
    if(Object.hasOwn(buildingDefs,type))throw Error('temporary access definition exists');
    try{
      buildingDefs[type]={w,d,accessPoints:[]};
      // Live odd-footprint placement anchors are half a cell ahead of the mesh centre.
      const b={type,x:x+Math.ceil(w/2)-HALF_W,z:z+Math.ceil(d/2)-HALF_H,rot};
      return points.map(p=>{
        buildingDefs[type].accessPoints=[p];
        const cells=buildingAccessRawCells(b);
        if(cells.length>1)throw Error('study panel must snap to a single boundary cell');
        return cells.length?cells[0].gz*GRID_W+cells[0].gx:null;
      });
    }finally{delete buildingDefs[type]}
  },tileCosts:()=>grid.map(travelCost),pathOpenQueue
};`;

function roadTree(size, terrain, roots, occupied, cellCost, weighted, queueFactory) {
  const cost=new Float64Array(terrain.length).fill(Infinity);
  const parent=new Int32Array(terrain.length).fill(-1), steps=new Int32Array(terrain.length);
  const heap=queueFactory();
  for(const i of roots){cost[i]=0;heap.push({i,f:0});}
  while(heap.length){
    const {i,f}=heap.shift();
    if(f!==cost[i])continue;
    const x=i%size,z=Math.floor(i/size);
    for(const [dx,dz] of directions){
      const u=x+dx,v=z+dz,j=v*size+u;
      if(u<0||v<0||u>=size||v>=size||occupied[j]||'#~B'.includes(terrain[j]))continue;
      const next=f+(weighted?cellCost[j]:1);
      if(next>=cost[j])continue;
      cost[j]=next;parent[j]=i;steps[j]=steps[i]+1;
      heap.push({i:j,f:next});
    }
  }
  return {cost,parent,steps};
}

function rotationFacing(x,z,door,size,w,d) {
  const u=door%size,v=Math.floor(door/size);
  if(v===z+d)return 0;
  if(u===x+w)return 1;
  if(v===z-1)return 2;
  if(u===x-1)return 3;
  throw Error('original apartment access must face a boundary');
}

function compareVariant(variant, ctx) {
  const {buildings,unhoused,tree,project,terrain,pop}=ctx;
  const {cost,parent,steps}=tree, entries=[], routes=new Map(), entrances=new Map();
  let residentSteps=0,residentPathCost=0,cargoSteps=0,cargoPathCost=0,residentsUnserved=0,cargoTripsUnserved=0;
  for(const [index,[x,z,rot,residents]] of buildings.entries()){
    const cells=project(study.w,study.d,x,z,rot,variant.accessPoints);
    const ports=variant.accessPoints.map((p,i)=>({cell:cells[i],roles:p.roles,penalty:p.penalty,
      resident:0,cargo:0,reachable:cells[i]!==null&&Number.isFinite(cost[cells[i]])}));
    const eligible=role=>ports.filter(p=>p.reachable&&p.roles.includes(role))
      .sort((a,b)=>(cost[a.cell]+a.penalty)-(cost[b.cell]+b.penalty)||a.cell-b.cell);
    const homes=eligible('worker'), deliveries=eligible('cargo');
    if(!homes.length)residentsUnserved+=residents;
    // Balanced demand is an explicit planning assumption, not a shortest-door behavior claim.
    homes.forEach((port,i)=>{port.resident=Math.floor(residents/homes.length)+Number(i<residents%homes.length);});
    if(deliveries.length)deliveries[0].cargo=1;else cargoTripsUnserved++;
    for(const p of ports){
      entries.push([p.cell,index,p.resident,p.cargo,p.reachable,p.roles]);
      if(!p.resident&&!p.cargo)continue;
      entrances.set(p.cell,(entrances.get(p.cell)||0)+p.resident);
      residentSteps+=p.resident*steps[p.cell];residentPathCost+=p.resident*cost[p.cell];
      cargoSteps+=p.cargo*steps[p.cell];cargoPathCost+=p.cargo*cost[p.cell];
      for(let i=p.cell;parent[i]>=0;i=parent[i]){
        if(!routes.has(i))routes.set(i,[i,parent[i],0,0]);
        const row=routes.get(i);row[2]+=p.resident;row[3]+=p.cargo;
      }
    }
  }
  const rows=[...routes.values()].sort((a,b)=>a[0]-b[0]);
  const served=buildings.reduce((a,b)=>a+b[3],0)-residentsUnserved;
  const peak=weight=>rows.reduce((max,r)=>Math.max(max,r[weight]),0);
  return {id:variant.id,label:variant.label,summary:{pop,placedBuildings:buildings.length,
    footprintCells:buildings.length*study.w*study.d,unhoused,residentsUnserved,
    routeCells:rows.length,newRoadCells:rows.filter(r=>!paved(terrain[r[0]])).length,
    residentRouteCells:rows.filter(r=>r[2]>0).length,extraCargoRoadCells:rows.filter(r=>!r[2]&&r[3]&&!paved(terrain[r[0]])).length,
    residentSteps,meanResidentSteps:served?round(residentSteps/served):null,
    meanResidentPathCost:served?round(residentPathCost/served):null,
    cargoTripsServed:buildings.length-cargoTripsUnserved,cargoTripsUnserved,cargoSteps,cargoPathCost:round(cargoPathCost),
    peakEntranceResidentLoad:[...entrances.values()].reduce((a,b)=>Math.max(a,b),0),
    peakRoadResidentLoad:peak(2),peakRoadCargoTrips:peak(3)},entries,routes:rows};
}

export function planApartmentAccess({seed=defaults.seed,size=defaults.size,pops=popsDefault,blockWidth=defaults.blockWidth,path='grid'}={}) {
  assert.ok(Array.isArray(pops)&&pops.length&&pops.every(p=>Number.isSafeInteger(p)&&p>0&&p<=500),'pops must be positive integers up to 500');
  assert.ok(path==='grid'||path==='weighted','path must be grid or weighted');
  assert.equal(study.w,study.d,'rotation helper assumes a square building');
  pops=[...new Set(pops)].sort((a,b)=>a-b);
  const base=planHousing({seed,size,pops:[500],blockWidth});
  const plan=base.schemes.find(s=>s.id==='apartment');
  assert.deepEqual([study.w,study.d,study.beds],[plan.w,plan.d,plan.beds]);
  const {sim,snapshot}=bootPlanningWorld(seed,size,probe), before=snapshot.capture();
  const {entries,tileCosts,pathOpenQueue}=sim.experimentProbe;
  const {hallBeds}=base.parameters;
  const terrain=base.map.terrain.join(''), costs=tileCosts();
  const layout=plan.largestLayout.buildings.map(([x,z,door])=>[x,z,rotationFacing(x,z,door,size,study.w,study.d)]);
  const layouts=pops.map(pop=>{
    let slots=Math.max(0,pop-hallBeds);
    const buildings=[], footprint=new Uint8Array(size*size);
    for(const [x,z,rot] of layout){
      if(slots<=0)break;
      const residents=Math.min(study.beds,slots);
      slots-=residents;
      buildings.push([x,z,rot,residents]);
      for(let dz=0;dz<study.d;dz++)for(let dx=0;dx<study.w;dx++)footprint[(z+dz)*size+x+dx]=1;
    }
    const tree=roadTree(size,terrain,base.map.depotRing,footprint,costs,path==='weighted',pathOpenQueue);
    const scenarios=study.variants.map(v=>compareVariant(v,{buildings,unhoused:slots,tree,project:entries,terrain,pop}));
    return {pop,buildings,scenarios};
  });
  assert.ok(snapshot.compare(before,snapshot.capture()).equal,'apartment study changed game state');
  return {schema:'frosthold-apartment-access-v1',parameters:{seed,size,pops,blockWidth,hallBeds,path,
    w:study.w,d:study.d,beds:study.beds},map:base.map,layouts};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const options={},io={};
  for(const arg of process.argv.slice(2)){
    const m=/^--(seed|size|pops|block-width|path|out|check)=(.+)$/.exec(arg);
    if(!m)throw Error('Usage: node experiments/apartment-access-study.mjs [--seed=77] [--size=64] [--pops=50,100,200,500] [--block-width=12] [--path=grid|weighted] [--out=FILE | --check=FILE]');
    const [,key,value]=m;
    if(key==='out'||key==='check')io[key]=value;
    else options[key==='block-width'?'blockWidth':key]=key==='path'?value:key==='pops'?value.split(',').map(Number):Number(value);
  }
  assert.ok(!(io.out&&io.check),'use either --out or --check');
  const text=formatPlan(planApartmentAccess(options));
  if(io.out)writeFileSync(io.out,text);
  else if(io.check){assert.equal(readFileSync(io.check,'utf8'),text,`stale entry study: ${io.check}`);console.log('APARTMENT ACCESS STUDY OK');}
  else process.stdout.write(text);
}
