// 石路机制与“围死预警 → 预留通道”策略的受控探针。
// 这里只验证机制/选址策略，不把注入的测试资源或受控围死夹具当作经济平衡结论。
// 运行：node build.mjs && node experiments/stone-road-strategy-experiment.mjs --out=/tmp/stone-road-strategy.json
import fs from 'node:fs';
import crypto from 'node:crypto';
import {bootGame} from './game-api.mjs';

const args=process.argv.slice(2);
const outPath=args.find(a=>a.startsWith('--out='))?.slice(6);
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:v;
const SEAL_MARK='围死';

// 与 tests/depot-ring.mjs 同构的“回字形只剩一条入口”的受控夹具（seed 101）。
function nearlySealed(opts={challenge:true,tutorial:false}){
 const h=bootGame(101,opts);
 for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1],['plot',2,1]])h.sim.seedBuild(type,x,z);
 return h;
}
function criticalPlacements(sim,type='plot'){
 const out=[];
 for(let x=-10;x<=10;x++)for(let z=-10;z<=10;z++){
  const why=sim.placeBlockReason(type,x,z,0);
  if(why&&why.includes(SEAL_MARK))out.push({x,z,why,cells:sim.footprintCells(type,x,z,0).map(t=>[t.x,t.z])});
 }
 return out;
}

// 1) 真实 moveAlongPath 计时：同一段 5 格直线，裸地、木路、石路各走一遍。
function speedProbe(){
 const {sim}=bootGame(101,{challenge:true,tutorial:false});
 sim.resources.wood=100;sim.resources.stone=100;
 const W=sim.GRID_W,H=sim.GRID_H;
 const treeCells=new Set(sim.treeRecords.map(r=>r.cell));
 let line=null;
 for(let z=2;z<H-2&&!line;z++)for(let x=2;x<W-6&&!line;x++){
  const cells=[];let ok=true;
  for(let k=0;k<5;k++){
   const c=sim.grid[z*W+x+k];
   if(!c||c.type!=='grass'||c.build||c.road||!sim.roadLand(c)||treeCells.has(z*W+x+k)){ok=false;break}
   if(sim.villagers.some(v=>Math.abs(v.x-c.wx)<2&&Math.abs(v.z-c.wz)<2)){ok=false;break}
   cells.push(c);
  }
  if(ok)line=cells;
 }
 if(!line)throw new Error('找不到 5 格连续空草地测速线');
 const walk=()=>{
  const first=line[0];
  const v={x:first.wx,z:first.wz,tx:first.wx,tz:first.wz,path:line.map(c=>({x:c.wx,z:c.wz})),pathIndex:0,state:'toWork',job:null};
  let t=0,g=0;
  while(g++<10000&&!sim.moveAlongPath(v,0.02,1.6))t+=0.02;
  return r3(t);
 };
 const run={
  line:line.map(c=>[c.x,c.z]),
  bare:{seconds:walk(),travelCost:r3(sim.travelCost(line[0]))},
 };
 const woodCost=sim.roadQuote(line).wood,stoneCost=sim.roadQuote(line,{stone:true}).stone;
 if(!sim.pave(line,true))throw new Error('木路测速线铺设失败');
 run.wood={seconds:walk(),travelCost:r3(sim.travelCost(line[0])),lineCost:woodCost};
 for(const c of line)sim.removeRoadTile(c,{refund:false});
 if(!sim.pave(line,true,{stone:true}))throw new Error('石路测速线铺设失败');
 run.stone={seconds:walk(),travelCost:r3(sim.travelCost(line[0])),lineCost:stoneCost,meshStone:line.every(c=>c.roadMesh?.userData?.stone===true)};
 run.ratios={
  woodVsBare:r3(run.wood.seconds/run.bare.seconds),
  stoneVsBare:r3(run.stone.seconds/run.bare.seconds),
  stoneVsWood:r3(run.stone.seconds/run.wood.seconds),
  theoreticalWood:r3(1/1.35),
  theoreticalStone:r3(1/1.65),
 };
 return run;
}

// 2) 预警 → 把“会围死堆场的入口格”先铺成道路（道路不可建建筑，同时仍可走）。
function warningProbe(material='wood'){
 const h=nearlySealed({challenge:true,tutorial:false});const sim=h.sim,api=h.api;
 const beforeCritical=criticalPlacements(sim,'plot');
 const target=beforeCritical[0];
 if(!target)throw new Error('受控夹具未出现围死预警位置');
 const tile=sim.grid[target.cells[0][1]*sim.GRID_W+target.cells[0][0]];
 const before={
  criticalCount:beforeCritical.length,
  firstCritical:{x:target.x,z:target.z,tile:[tile.x,tile.z],why:target.why},
  depotSealedNow:api.explain().issues.some(i=>i.code==='depot_sealed'),
  approach:!!sim.stockpileApproach(sim.villagers[0]),
 };
 const resKey=material==='wood'?'wood':'stone';
 const startRes=sim.resources[resKey];
 sim.resources[resKey]=Math.max(startRes,20);
 const ok=sim.pave([tile],true,{stone:material==='stone'});
 const spent=startRes+Math.max(0,20-startRes)-sim.resources[resKey];
 if(!ok)throw new Error(material+' 道路保护入口格失败');
 const after={
  paid:spent,
  resource:resKey,
  tileRoad:!!tile.road,tileStone:!!tile.roadStone,
  placeReason:sim.placeBlockReason('plot',target.x,target.z,0),
  criticalCount:criticalPlacements(sim,'plot').length,
  depotSealedNow:api.explain().issues.some(i=>i.code==='depot_sealed'),
  approach:!!sim.stockpileApproach(sim.villagers[0]),
  sidePlotStillLegal:sim.placeBlockReason('plot',2,-1,0)==='',
  tileStillWalkable:!!sim.stockpileApproach(sim.villagers[0]),
 };
 return {material,before,after};
}

// 3) 反事实：如果忽略预警硬在入口格施工，堆场真的会被围死（高风险 issue）。
function ignoreWarningProbe(){
 const h=nearlySealed({challenge:true,tutorial:false});const sim=h.sim,api=h.api;
 sim.seedBuild('plot',2,0);sim.buildings.at(-1).progress=0;
 const issues=api.explain().issues.filter(i=>i.code==='depot_sealed').map(i=>({code:i.code,severity:i.severity,text:i.text}));
 return {depotSealedNow:issues.length>0,issues,approach:!!sim.stockpileApproach(sim.villagers[0])};
}

// 4) 两种材料世界的报价（只读 legalActions，不执行建造）。
function materialPrices(){
 const out={};
 for(const [name,opts] of [['materialV2',{historicalFrontierFixture:true}],['legacyV1',{legacyMaterialFixture:true}]]){
  const {api}=bootGame(11,opts);
  const row=api.legalActions({types:['planRoad']}).actions[0];
  out[name]={woodPerTile:row.woodPerTile,bridgeWood:row.bridgeWood,stonePerTile:row.stonePerTile};
 }
 return out;
}

const payload={
 schema:1,
 kind:'stone-road-strategy-controlled-probe',
 generatedAt:new Date().toISOString(),
 buildSha256:crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex'),
 note:'受控机制探针：测速线/围死夹具会用测试资源或 seedBuild 布置既有建筑，不代表正常经济流程的投入产出；未改生产规则或写 golden。',
 prices:materialPrices(),
 speedProbe:speedProbe(),
 warningProtectionWood:warningProbe('wood'),
 warningProtectionStone:warningProbe('stone'),
 ignoreWarning:ignoreWarningProbe(),
};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(payload,null,2));
console.log(JSON.stringify(payload,null,2));
