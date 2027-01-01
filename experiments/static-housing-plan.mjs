// A read-only town-planning sketch. No villagers are spawned and no ticks advance.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {bootGame} from './game-api.mjs';

const WORLD_LIMIT = 'WORLD_MAX_SIZE=36';
const dirs = [[0,-1],[-1,0],[1,0],[0,1]];
export const defaults = Object.freeze({seed:77,size:64,pops:Object.freeze([20,50,100,200,500]),blockWidth:12});
export const apartmentStudy = JSON.parse(readFileSync(new URL('../tools/building-viewer/apartment-study.json',import.meta.url),'utf8'));
const round = n => Math.round(n*100)/100;

export function bootPlanningWorld(seed,size,experimentPatch) {
  return bootGame(seed,{search:`?new=1&seed=${seed}&size=${size}&tutorial=0`,
    sourcePatch:src=>{
      if (size<=36) return src;
      assert.ok(src.includes(WORLD_LIMIT),'in-memory map size override anchor changed');
      return src.replace(WORLD_LIMIT,'WORLD_MAX_SIZE=64');
    },experimentPatch});
}

function pathsFrom(terrain, reserved, sources, size) {
  const parent = new Int32Array(terrain.length).fill(-2), distance = new Int32Array(terrain.length).fill(-1);
  const queue = [];
  for (const i of sources) { parent[i] = -1; distance[i] = 0; queue.push(i); }
  for (let k=0;k<queue.length;k++) {
    const i=queue[k], x=i%size, z=Math.floor(i/size);
    for (const [dx,dz] of dirs) {
      const u=x+dx,v=z+dz,j=v*size+u;
      if (u<0||v<0||u>=size||v>=size||parent[j]!==-2||reserved[j]||'#~B'.includes(terrain[j])) continue;
      parent[j]=i; distance[j]=distance[i]+1; queue.push(j);
    }
  }
  return {parent,distance};
}

// Two rows of houses face their shared street, and every block gets a cross street.
function slotsFor(ctx, scheme, axis) {
  const {size,terrain,sim,depot,grade,blockWidth}=ctx;
  const {w,d,hypothetical}=scheme;
  const at=(u,v)=>axis==='eastWest'?v*size+u:u*size+v;
  const reserved=new Uint8Array(terrain.length), slots=[];
  for (let street=d;street<size;street+=2*d+1) {
    for (const side of [-1,1]) {
      const row=side<0?street-d:street+1;
      if (row<0||row+d>size) continue;
      for (let block=1;block<size;block+=blockWidth+1) {
        for (let u=block;u+w<=Math.min(size,block+blockWidth);u+=w) {
          const cells=[];
          for (let dv=0;dv<d;dv++) for (let du=0;du<w;du++) cells.push(at(u+du,row+dv));
          if (cells.some(i=>depot.near[i]||'#~B=+'.includes(terrain[i]))) continue;
          const heights=cells.map(i=>sim.grid[i].y);
          if (Math.max(...heights)-Math.min(...heights)>grade) continue;
          const x=axis==='eastWest'?u:row, z=axis==='eastWest'?row:u;
          if (!hypothetical&&!sim.canPlace('house',x+(axis==='eastWest'?w:d)/2-sim.HALF_W,
            z+(axis==='eastWest'?d:w)/2-sim.HALF_Z,axis==='eastWest'?0:1)) continue;
          for (const i of cells) reserved[i]=1;
          const access=Array.from({length:w},(_,j)=>at(u+j,street)).sort((a,b)=>a-b);
          slots.push({cells,access,x,z});
        }
      }
    }
  }
  return {reserved,slots};
}

function layout(ctx, scheme) {
  // Same two orientations and ranking rule for every architecture; not a global optimum.
  const options=['eastWest','northSouth'].map(axis=>{
    const {reserved,slots}=slotsFor(ctx,scheme,axis);
    const {parent,distance}=pathsFrom(ctx.terrain,reserved,ctx.sources,ctx.size);
    const connected=[];
    for (const s of slots) {
      const door=s.access.filter(i=>distance[i]>=0).sort((a,b)=>distance[a]-distance[b]||a-b)[0];
      if (door!==undefined) connected.push({...s,door,steps:distance[door]});
    }
    connected.sort((a,b)=>a.steps-b.steps||a.z-b.z||a.x-b.x);
    return {axis,slots:connected,parent,feasible:slots.length};
  });
  const target=ctx.pops.at(-1)-ctx.hallBeds;
  const required=Math.ceil(Math.max(0,target)/scheme.beds);
  const score=o=>o.slots.slice(0,required).reduce((n,s)=>n+s.steps,0);
  options.sort((a,b)=>Math.min(required,b.slots.length)-Math.min(required,a.slots.length)||score(a)-score(b));
  const {axis,slots,parent,feasible}=options[0];
  const reports=ctx.pops.map(pop=>{
    let left=Math.max(0,pop-ctx.hallBeds);
    const buildings=[], road=new Map(), doors=new Map();
    let doorSteps=0,residentSteps=0,forestFootprint=0;
    for (const s of slots) {
      if (left<=0) break;
      const residents=Math.min(left,scheme.beds);
      left-=residents;
      doorSteps+=s.steps;
      residentSteps+=s.steps*residents;
      forestFootprint+=s.cells.filter(i=>ctx.forest[i]).length;
      buildings.push([s.x,s.z,s.door,residents,s.steps]);
      doors.set(s.door,(doors.get(s.door)||0)+residents);
      for (let j=s.door;parent[j]>=0;j=parent[j]) road.set(j,(road.get(j)||0)+residents);
    }
    const area=buildings.length*scheme.w*scheme.d;
    const residentsInNewHousing=Math.max(0,pop-ctx.hallBeds)-left;
    const ranked=[...road].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
    const summary={pop,requiredBuildings:Math.ceil(Math.max(0,pop-ctx.hallBeds)/scheme.beds),
      placedBuildings:buildings.length,residentsInNewHousing,unhoused:left,footprintCells:area,mapPct:round(100*area/ctx.terrain.length),
      forestFootprintCells:forestFootprint,routeCells:road.size,
      newRoadCells:[...road.keys()].filter(i=>!'=+'.includes(ctx.terrain[i])).length,
      forestRouteCells:[...road.keys()].filter(i=>ctx.forest[i]).length,
      doorSteps,residentSteps,meanResidentSteps:residentsInNewHousing?round(residentSteps/residentsInNewHousing):null,
      maxDoorSteps:buildings.at(-1)?.[4]??null,peakDoorLoad:Math.max(0,...doors.values()),
      peakResidentLoad:ranked[0]?.[1]??0,topRouteLoads:ranked.slice(0,3)};
    const geometry={buildings, routes:[...road].sort((a,b)=>a[0]-b[0]).map(([i,load])=>[i,parent[i],load])};
    return {summary,geometry};
  });
  return {...scheme,axis,footprint:axis==='eastWest'?[scheme.w,scheme.d]:[scheme.d,scheme.w],
    terrainSlots:feasible,connectedSlots:slots.length,reports:reports.map(r=>r.summary),
    largestLayout:reports.at(-1).geometry};
}

export function planHousing({seed=defaults.seed,size=defaults.size,pops=defaults.pops,blockWidth=defaults.blockWidth}={}) {
  assert.ok(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff,'seed must be an unsigned 32-bit integer');
  assert.ok(Number.isInteger(size)&&size>=18&&size<=64,'size must be an integer in 18..64');
  assert.ok(Array.isArray(pops)&&pops.length>0&&pops.every(p=>Number.isSafeInteger(p)&&p>0),'pops must be positive integers');
  assert.ok(Number.isInteger(blockWidth)&&blockWidth>=3&&blockWidth<=size,'blockWidth must be in 3..size');
  pops=[...new Set(pops)].sort((a,b)=>a-b);
  const {sim,snapshot}=bootPlanningWorld(seed,size,'globalThis.__experimentProbe={hallBeds:HALL_BEDS, terrainWalkable:walkable};');
  assert.equal(sim.GRID_W,size); assert.equal(sim.GRID_H,size);
  const before=snapshot.capture();
  const {hallBeds,terrainWalkable}=sim.experimentProbe, depot=sim.depotGeometry();
  const terrain=Array.from(sim.grid,t=>t.build?'B':t.bridge?'+':t.type==='water'?'~':t.type==='rock'?'#':t.road?'=':'.');
  const sources=Array.from(depot.ring).filter(i=>terrain[i]!=='B'&&terrainWalkable(i%size,Math.floor(i/size))).sort((a,b)=>a-b);
  assert.ok(sources.length,'no accessible depot delivery ring');
  const wooded=new Set(Array.from(sim.treeRecords).filter(t=>t?.state==='mature').map(t=>t.cell));
  const forest=Array.from(sim.grid,(_,i)=>wooded.has(i));
  const context={seed,size,pops,blockWidth,hallBeds,sim,depot,terrain,sources,forest,grade:.42};
  const {house,stoneHouse}=sim.buildingDefs;
  const schemes=[{id:'house',w:house.w,d:house.d,beds:house.beds,hypothetical:false},
    {id:'stoneHouse',w:stoneHouse.w,d:stoneHouse.d,beds:stoneHouse.beds,hypothetical:false},
    {id:'duplex',w:2,d:2,beds:8,hypothetical:true},
    {id:'apartment',w:apartmentStudy.w,d:apartmentStudy.d,beds:apartmentStudy.beds,hypothetical:true}];
  const result={schemaVersion:1,parameters:{seed,size,pops,blockWidth,hallBeds,maxFootprintGrade:context.grade},
    map:{terrain:Array.from({length:size},(_,z)=>terrain.slice(z*size,(z+1)*size).join('')),
      forest:Array.from({length:size},(_,z)=>forest.slice(z*size,(z+1)*size).map(v=>v?'f':'.').join('')),
      depotRing:sources},schemes:schemes.map(s=>layout(context,s))};
  assert.ok(snapshot.compare(before,snapshot.capture()).equal,'planner changed the game state');
  return result;
}

// Compact coordinate tuples while keeping report fields readable in review diffs.
export function formatPlan(plan) {
  return JSON.stringify(plan,null,2).replace(/\[\s*-?\d+(?:,\s*-?\d+)*\s*\]/g,s=>s.replace(/\s+/g,''))+'\n';
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const params={}, files={};
  for (const arg of process.argv.slice(2)) {
    const m=/^--(seed|size|pops|block-width|out|check)=(.+)$/.exec(arg);
    if (!m) throw Error('Usage: node experiments/static-housing-plan.mjs [--seed=77] [--size=64] [--pops=20,50,100,200,500] [--block-width=12] [--out=FILE | --check=FILE]');
    const [,key,value]=m;
    if (key==='out'||key==='check') files[key]=value;
    else params[key==='block-width'?'blockWidth':key]=key==='pops'?value.split(',').map(Number):Number(value);
  }
  assert.ok(!(files.out&&files.check),'use either --out or --check');
  const text=formatPlan(planHousing(params));
  if (files.out) writeFileSync(files.out,text);
  else if (files.check) { assert.ok(readFileSync(files.check,'utf8')===text,`stale plan: ${files.check}`); console.log('STATIC HOUSING PLAN OK'); }
  else process.stdout.write(text);
}
