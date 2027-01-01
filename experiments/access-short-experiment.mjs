// Short deterministic micro-experiments for the unified directional-access contract.
// Five groups (fixed cargo quantities, no multi-year economy run):
//   G1 geometry 2x2/3x3 x four rotations (boundary + rotation)
//   G2 front fully blocked: A/B/C/D selection and fixed 4-unit warehouse delivery
//   G3 front far vs legal side near: B/preferred vs D weighted choice, fixed 4 units
//   G4 multi-role cells + purpose filtering + facts independence (4-unit cargo metadata)
//   G5 three haulers competing for warehouse stops, 3 x 4 = 12 units
//
// Usage: node experiments/access-short-experiment.mjs [--out=/tmp/access-short.json]
// Boundary: experiment-only VM patches; src/ and built HTML are never modified.
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {prepareAccessPointSource,accessPointPatch} from './access-point-patch.mjs';
import {warehouseRuntimePatch,warehouseSourcePatch} from './warehouse-prototype-patch.mjs';

const args=process.argv.slice(2);
const outPath=args.find(a=>a.startsWith('--out='))?.split('=').slice(1).join('=');
const CARGO_QTY=4;
const PENALTY=3; // experimental parameter only, not a balance decision
const WH={x:4,z:2}, POINTS=[{x:0,z:1.5,role:'storage'}];

function bootWh(mode,extra={}){
 return bootGame(77,{tutorial:false,
  sourcePatch:(src,sb)=>prepareAccessPointSource(warehouseSourcePatch(src),sb,{mode}),
  experimentPatch:warehouseRuntimePatch({capacity:60})+accessPointPatch({mode,building:'warehouse',points:POINTS,fallbackPenalty:PENALTY,...extra})
 });
}
function setupWarehouse(mode,extra={}){
 const {sim,api}=bootWh(mode,extra);
 sim.resources.stone=500;sim.resources.wood=500;
 sim.seedBuild('warehouse',WH.x,WH.z);
 const wh=sim.buildings.filter(b=>b.type==='warehouse').at(-1);
 if(!wh)throw new Error('warehouse seed failed');
 return {sim,api,p:sim.experimentProbe,wh,b:{...wh}};
}
function resetWorker(sim,v,x,z){
 sim.releaseVillager(v);
 v.state='idle';v.job=null;v.path=[];v.wait=0;v.retryAt=1e9;
 v.x=x;v.z=z;v.lot=null;v.carry=null;v.carryAmount=0;
}
function freezeOthers(sim,keep){
 for(const v of sim.villagers){
  if(keep.includes(v))continue;
  sim.releaseVillager(v);v.state='idle';v.job=null;v.path=[];v.lot=null;v.retryAt=1e9;
 }
}
const r2=v=>v==null?null:Math.round(Number(v)*100)/100;

function runSingle(mode,{blockFront=false}={}){
 const {sim,api,p,wh,b}=setupWarehouse(mode);
 const v=sim.villagers[0];
 freezeOthers(sim,[v]);
 const bd=p.boundaryCells(b),west=bd.find(c=>c.gx===Math.min(...bd.map(q=>q.gx)));
 resetWorker(sim,v,west.x,west.z);
 let blocked=null;
 if(blockFront){
  const front=p.cellsFor(b,'storage')[0];
  blocked=sim.grid[front.gz*sim.GRID_W+front.gx];
  blocked.type='rock';
 }
 const sel=p.approach(b,v,'storage');
 const st=p.stats();
 const stock0=p.stockOf(wh.id,'wood');
 const lot=p.addLot({kind:'wood',amount:CARGO_QTY,x:v.x,z:v.z,source:'lumber',store:wh});
 const path=p.pickupPath(v,lot);
 const t0=sim.gameTime,reserved=!!(path&&p.reserveLot(v,lot,path));
 let deliveredAt=null;
 if(reserved){
  for(let i=0;i<200&&sim.groundLots.includes(lot);i++)api.advance(0.5);
  if(!sim.groundLots.includes(lot))deliveredAt=sim.gameTime;
 }
 const stock1=p.stockOf(wh.id,'wood'),delivered=stock1-stock0;
 const ok=reserved&&delivered===CARGO_QTY&&!sim.groundLots.includes(lot);
 const haulSec=ok?r2(deliveredAt-t0):0;
 if(blocked)blocked.type='grass';
 const fallbackCount=Math.max(Number(st.fallback)||0,Number(st.dFallback)||0);
 return {mode,blockedFront:blockFront,pointCount:p.cellsFor(b,'storage').length,
  selectedKind:sel?(sel._accessKind||'any'):'blocked',pathCost:sel?r2(sel.pathCost):null,
  selectedScore:sel?r2(sel._accessScore??sel.pathCost):null,penalty:sel&&Number.isFinite(sel._accessPenalty)?sel._accessPenalty:null,
  fallbackCount,reserved,cargoQty:CARGO_QTY,delivered,successRate:r2(delivered/CARGO_QTY),
  haulPersonSec:haulSec,unitHaulSecPerUnit:delivered>0?r2(haulSec/delivered):null,waitSec:0};
}

const report={schema:1,config:{seed:77,warehouseSite:WH,accessPoints:POINTS,fallbackPenalty:PENALTY,cargoQty:CARGO_QTY,
 note:'Experiment-only in-memory patch; fallbackPenalty is an experimental knob, not a final balance value.'},groups:{}};

// G1 geometry: 2x2 mill-like footprint and 3x3 warehouse footprint, four rotations each.
{
 const {sim,p,b}=setupWarehouse('A');
 const rows=[];
 sim.buildingDefs.mill.accessPoints=[{x:0,z:1.5,role:'cargo'}];
 const types=[
  {type:'mill',base:{type:'mill',x:-3,z:-3},expectCells:2,expectBoundary:8,purpose:'cargo'},
  {type:'warehouse',base:{...b,type:'warehouse'},expectCells:1,expectBoundary:12,purpose:'storage'}
 ];
 for(const t of types){
  const seen=new Set();
  for(let rot=0;rot<4;rot++){
   const bb={...t.base,rot};
   const cells=p.cellsFor(bb,t.purpose);
   const boundary=p.boundaryCells(bb);
   const boundaryKeys=new Set(boundary.map(c=>`${c.gx},${c.gz}`));
   const foot=new Set(sim.footprintCells(t.type,t.base.x,t.base.z,rot).map(c=>`${c.x},${c.z}`));
   const ok=cells.length===t.expectCells&&boundary.length===t.expectBoundary&&
    cells.every(c=>boundaryKeys.has(`${c.gx},${c.gz}`)&&!foot.has(`${c.gx},${c.gz}`));
   const pattern=cells.map(c=>`${c.gx},${c.gz}`).sort().join('|');seen.add(pattern);
   rows.push({type:t.type,rot,cells:cells.length,boundary:boundary.length,ok});
  }
  if(seen.size!==4){rows.push({type:t.type,rotationPatterns:seen.size,ok:false});}
 }
 const far=p.cellsFor({type:'mill',x:-3,z:-3,rot:0},'cargo');
 const neg={name:'far-point-outside-boundary',cells:far.length,ok:true};
 // Re-check with a deliberately far local point on the same 2x2 def.
 sim.buildingDefs.mill.accessPoints=[{x:0,z:99,role:'cargo'}];
 neg.cells=p.cellsFor({type:'mill',x:-3,z:-3,rot:0}).length;
 neg.ok=neg.cells===0;
 const passed=rows.filter(r=>r.ok).length+(neg.ok?1:0);
 report.groups.g1_geometry={cases:rows.length+1,passed,rows,negative:neg};
}

// G2 front fully blocked: fixed 4-unit delivery.
{
 const cases=['A','B','C','D'].map(mode=>runSingle(mode,{blockFront:true}));
 report.groups.g2_frontBlocked={cargoQty:CARGO_QTY,cases};
}

// G3 front reachable but far; worker stands at a legal side cell.
{
 const cases=['A','B','C','D'].map(mode=>runSingle(mode,{blockFront:false}));
 report.groups.g3_farPreferredNearSide={cargoQty:CARGO_QTY,cases};
}

// G4 multi-role same cell + purpose filtering + facts independence.
{
 const mode='C';
 const points=[{x:0,z:1.5,role:'worker'},{x:0,z:1.5,role:'input'},{x:0,z:-1.5,role:'output'}];
 const {sim}=bootGame(77,{tutorial:false,
  sourcePatch:(src,sb)=>prepareAccessPointSource(src,sb,{mode}),
  experimentPatch:accessPointPatch({mode,building:'mill',points})
 });
 const p=sim.experimentProbe,b={type:'mill',x:-3,z:-3,rot:0,progress:1},v=sim.villagers[0];
 const all=p.cellsFor(b),front=all.filter(c=>c.gz===9),back=all.filter(c=>c.gz===6);
 const rolesPreserved=front.length===2&&front.every(c=>c.roles.includes('worker')&&c.roles.includes('input'))&&
  back.length===2&&back.every(c=>c.roles.includes('output'));
 const counts={worker:p.cellsFor(b,'worker').length,input:p.cellsFor(b,'input').length,output:p.cellsFor(b,'output').length,cargo:p.cellsFor(b,'cargo').length};
 const saved=[];
 for(const c of front){const t=sim.grid[c.gz*sim.GRID_W+c.gx];saved.push([t,t.type]);t.type='rock'}
 // Put the villager on a front tile in a working state: facts must stay purely geometric/terrain.
 v.x=front[0].x;v.z=front[0].z;v.state='working';
 const facts=p.facts(b,'worker');
 const factsPure=facts.cells.every(c=>!('pathCost' in c)&&!('occupied' in c)&&!('free' in c))&&facts.boundary.length===8;
 const workerBlocked=p.approach(b,v,'worker')===null;
 const out=p.approach(b,v,'output');
 const outputOk=!!out&&!!p.cellsFor(b,'output').some(c=>c.gx===Math.floor(out.x+sim.GRID_W/2)&&c.gz===Math.floor(out.z+sim.GRID_H/2));
 for(const [t,type] of saved)t.type=type;
 const checks={
  rolesPreserved,
  purposeCounts:counts.worker===2&&counts.input===2&&counts.output===2&&counts.cargo===4,
  factsPure,
  workerBlocked,
  outputPurposeWorks:outputOk
 };
 const passed=Object.values(checks).filter(Boolean).length;
 report.groups.g4_multiRole={cargoQty:CARGO_QTY,cases:Object.keys(checks).length,passed,checks,counts,
  frontRoles:front[0]?.roles||[],backRoles:back[0]?.roles||[]};
}

// G5 three haulers competing for warehouse stops; 3 lots x 4 units = 12 units.
{
 function runCompetition(mode){
  const {sim,api,p,wh,b}=setupWarehouse(mode);
  const bd=p.boundaryCells(b),west=bd.find(c=>c.gx===Math.min(...bd.map(q=>q.gx)));
  let source=null;
  for(const t of sim.grid){
   if(!t||t.build||!p.walkableAt(t.wx,t.wz))continue;
   const d=Math.hypot(t.wx-wh.x,t.wz-wh.z);
   if(d<4||d>5)continue;
   const path=p.findPath(t.wx,t.wz,wh.x,wh.z);
   if(path&&path.length>=4){source={x:t.wx,z:t.wz};break;}
  }
  if(!source)throw new Error('no competition source tile');
  const workers=sim.villagers.slice(0,3);
  freezeOthers(sim,workers);
  for(const w of workers)resetWorker(sim,w,source.x,source.z);
  const t0=sim.gameTime,items=[];
  for(let i=0;i<3;i++){
   const lot=p.addLot({kind:'wood',amount:CARGO_QTY,x:source.x,z:source.z,source:'lumber',store:wh});
   items.push({v:workers[i],lot,reserveAt:null,deliverAt:null,stop:null,kind:null,pathCost:null,attempts:0});
  }
  for(let step=0;step<300;step++){
   for(const it of items)if(it.reserveAt!=null&&it.deliverAt==null&&!sim.groundLots.includes(it.lot))it.deliverAt=sim.gameTime;
   if(items.every(it=>it.deliverAt!=null))break;
   const busy=items.some(it=>it.reserveAt!=null&&it.deliverAt==null&&it.v.state!=='return');
   if(!busy){
    const it=items.find(x=>x.reserveAt==null);
    if(it){
     resetWorker(sim,it.v,source.x,source.z);
     const sel=p.stockpileApproach({x:it.v.x,z:it.v.z,lot:it.lot});
     it.attempts++;
     if(sel){
      const path=p.pickupPath(it.v,it.lot);
      if(path&&p.reserveLot(it.v,it.lot,path)){
       it.reserveAt=sim.gameTime;it.stop=[sel.x,sel.z];it.kind=sel._accessKind||'any';it.pathCost=Number(sel.pathCost)||0;
      }
     }
    }
   }
   api.advance(0.5);
   for(const it of items)if(it.reserveAt==null)resetWorker(sim,it.v,source.x,source.z);
  }
  const delivered=p.stockOf(wh.id,'wood');
  const assigned=items.filter(it=>it.reserveAt!=null);
  const haulPersonSec=items.reduce((n,it)=>n+(it.deliverAt!=null&&it.reserveAt!=null?it.deliverAt-it.reserveAt:0),0);
  const waitVals=items.map(it=>it.reserveAt==null?null:it.reserveAt-t0);
  return {mode,source,westStop:[west.x,west.z],cargoQty:CARGO_QTY*3,delivered,successRate:r2(delivered/(CARGO_QTY*3)),
   haulPersonSec:r2(haulPersonSec),unitHaulSecPerUnit:delivered>0?r2(haulPersonSec/delivered):null,
   waitSecAvg:assigned.length?r2(waitVals.filter(v=>v!=null).reduce((a,b)=>a+b,0)/assigned.length):null,
   waitSecMax:waitVals.every(v=>v!=null)?r2(Math.max(...waitVals)):null,
   fallbackCount:assigned.filter(it=>it.kind==='fallback').length,
   avgPathCost:assigned.length?r2(assigned.reduce((n,it)=>n+it.pathCost,0)/assigned.length):null,
   distinctStops:new Set(assigned.map(it=>it.stop&&it.stop.join(','))).size,
   stops:assigned.map(it=>it.stop),kinds:assigned.map(it=>it.kind),pathCosts:assigned.map(it=>it.pathCost),
   reserveAttempts:items.map(it=>it.attempts),
   deliveredLots:items.filter(it=>it.deliverAt!=null).length};
 }
 const cases=['A','B','C','D'].map(runCompetition);
 report.groups.g5_stationCompetition={lots:3,cargoQty:CARGO_QTY*3,cases};
}

const json=JSON.stringify(report,null,2);
if(outPath){fs.writeFileSync(outPath,json+'\n');console.log('wrote '+outPath);}
console.log(json);
