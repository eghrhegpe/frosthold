// Fishery land/labor economy anchor study (experiment-only; does not freeze production rules).
// Reads real runtime definitions, evaluates Q=min(Q_natural,Q_labor), and runs controlled
// live GameAPI world trials plus unmodified native opening runs. Usage:
//   node experiments/fishery-land-economy.mjs --out=experiments/fixtures/industry-economics/fishery-land-economy.json
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2),arg=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const outPath=arg('out'),skipLive=args.includes('--no-live'),seedList=(arg('seeds')??'11,37').split(',').map(Number);
const root=new URL('../',import.meta.url);
const read=rel=>fs.readFileSync(new URL(rel,root),'utf8');
const num=(src,re,label)=>{const m=src.match(re);if(!m)throw Error('missing runtime constant: '+label);return Number(m[1]);};
const toolsSrc=read('src/12-p2-tools.js'),fieldSrc=read('src/16-fields.js'),econSrc=read('src/49-economy.js'),aiSrc=read('src/45-villager-ai.js'),sceneSrc=read('src/00-scene.js'),fisherSrc=read('src/14c-p2-fisher.js');
const Y=num(fieldSrc,/const FARM_SEASON_SECONDS=(\d+)/,'FARM_SEASON_SECONDS')*4;
const NO_TOOL_MULT=num(toolsSrc,/const P2_NO_TOOL_MULT=([\d.]+)/,'P2_NO_TOOL_MULT');
const TOOL_WEAR_LIMIT=num(toolsSrc,/const P2_TOOL_WEAR_LIMIT=(\d+)/,'P2_TOOL_WEAR_LIMIT');
const TOOL_CAP=num(toolsSrc,/const P2_TOOLS_CAP=(\d+)/,'P2_TOOLS_CAP');
const FOOD_PER_POP_YEAR=num(econSrc,/annualFoodPerPop:([\d.]+)/,'annualFoodPerPop');
const BUILD_RATE=num(aiSrc,/b\.progress\+dt\*\(b\.type==='plot' \? \.3 : ([\d.]+)\)/,'construction rate');
const WOOD_YIELD={oak:num(sceneSrc,/oak:\{[^}]*lumberYield:(\d+)/,'oak yield'),pine:num(sceneSrc,/pine:\{[^}]*lumberYield:(\d+)/,'pine yield')};
const REGROW_SEASONS={oak:num(sceneSrc,/oak:\{[^}]*saplingSeasons:(\d+)/,'oak regrow'),pine:num(sceneSrc,/pine:\{[^}]*saplingSeasons:(\d+)/,'pine regrow')};
const FISH={radius:num(fisherSrc,/const FISHERY_RADIUS=([\d.]+)/,'radius'),minWater:num(fisherSrc,/const FISHERY_MIN_WATER=(\d+)/,'minWater'),base:num(fisherSrc,/const FISHERY_BASE_YIELD=([\d.]+)/,'base'),bonus:num(fisherSrc,/const FISHERY_WATER_BONUS=([\d.]+)/,'bonus'),max:num(fisherSrc,/const FISHERY_MAX_YIELD=([\d.]+)/,'max')};

const baseline=bootGame(11,{tutorial:false});
const defs=baseline.sim.buildingDefs,crops=baseline.sim.cropDefinitions,forage=baseline.sim.scenario.policies.forage;
const gatherDef=defs.gather,fisherDef=defs.fisher;
assert.equal(crops.barley.yield,6);assert.equal(crops.beans.yield,5);
const baseCycleSec=6;
const toolFactor=cov=>NO_TOOL_MULT+(1-NO_TOOL_MULT)*cov;
const cycleFor=cov=>baseCycleSec/toolFactor(cov);
const currentFisherBatch=w=>w>=FISH.minWater?+Math.min(FISH.max,FISH.base+FISH.bonus*w).toFixed(2):0;
const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();
const runtime={
  gitHead:git('rev-parse','--short','HEAD'),
  workingTreeDirtyAtRun:!!git('status','--porcelain'),
  yearSeconds:Y,seasonsPerYear:4,baseWorkSec:baseCycleSec,noToolMult:NO_TOOL_MULT,toolWearLimit:TOOL_WEAR_LIMIT,toolCap:TOOL_CAP,
  constructionRatePerSec:BUILD_RATE,annualFoodPerPop:FOOD_PER_POP_YEAR,
  fisher:{def:{cost:fisherDef.cost,w:fisherDef.w,d:fisherDef.d,jobs:fisherDef.jobs,recipe:fisherDef.recipe},radius:FISH.radius,minWater:FISH.minWater,baseYield:FISH.base,bonusPerWaterCell:FISH.bonus,maxYield:FISH.max,cycleBareSec:cycleFor(0),cycleFullToolSec:cycleFor(1)},
  gather:{def:{cost:gatherDef.cost,w:gatherDef.w,d:gatherDef.d,jobs:gatherDef.jobs,recipe:gatherDef.recipe},foragePolicy:{...forage}},
  crops:Object.fromEntries(Object.entries(crops).map(([k,v])=>[k,{label:v.label,goods:v.goods,yield:v.yield,maturity:v.maturity}])),
  wood:{oak:WOOD_YIELD.oak,pine:WOOD_YIELD.pine,regrowSeasons:REGROW_SEASONS},
  constants:{toolSpeedIntervalSec:baseCycleSec,age:0},
};
delete runtime.constants;
const capitalLaborSec=(woodCost=12)=>woodCost*(cycleFor(0)/WOOD_YIELD.oak)+1/BUILD_RATE;
const toolMaintSecPerBatch=(cov=0)=>4*cycleFor(cov)/TOOL_WEAR_LIMIT;

// ---------- 1. Current production model reproduction + split-water pathology ----------
const currentWaterRows=[3,8,12,16,20,24,28].map(W=>{
  const batch=currentFisherBatch(W),bare=cycleFor(0),full=cycleFor(1);
  const oneBare=batch*Y/bare,oneFull=batch*Y/full;
  return {waterCells:W,batchYield:batch,oneJobBareAnnual:+oneBare.toFixed(2),oneJobFullToolAnnual:+oneFull.toFixed(2),twoJobsBareAnnual:+(2*oneBare).toFixed(2),twoJobsFullToolAnnual:+(2*oneFull).toFixed(2),twoJobsBareSupportPop:+(2*oneBare/FOOD_PER_POP_YEAR).toFixed(2),twoJobsFullToolSupportPop:+(2*oneFull/FOOD_PER_POP_YEAR).toFixed(2)};
});
function legalSites(seed,type='fisher',limit=150){
  const {api,sim}=bootGame(seed,{tutorial:false});
  const out=[];
  for(const [x,z,rot] of api.sites(type,limit)){
    const ex=api.explain({building:'fisher',x,z,rot});
    const raw=sim.fisheryRawWaterTiles({Type:'fisher',type:'fisher',x,z,rot},new Set(sim.footprintCells('fisher',x,z,rot)));
    const cells=sim.footprintCells('fisher',x,z,rot).map(c=>`${c.x},${c.z}`);
    out.push({x,z,rot,waterCells:ex.building.fishery.waterCells,rawWaterCells:ex.building.fishery.rawWaterCells,adjacentWater:ex.building.fishery.adjacentWater,batchYield:ex.building.fishery.batchYield,cells,raw:raw.map(w=>`${w.x},${w.z}`)});
  }
  return out;
}
const splitBySeed={};
for(const seed of seedList){
  const sites=legalSites(seed);let best=null,legalPairs=0;
  for(const A of sites)for(const B of sites){
    if(A===B)continue;const overlap=B.raw.filter(k=>A.raw.includes(k)).length;
    if(overlap<=0)continue;
    const residualB=B.rawWaterCells-overlap;if(residualB<FISH.minWater)continue;
    if(B.cells.some(k=>A.cells.includes(k)))continue;
    const union=new Set([...A.raw,...B.raw]).size;
    const totalCurrent=A.batchYield+currentFisherBatch(residualB);
    const singleCapCurrent=currentFisherBatch(union);
    if(!best||totalCurrent-singleCapCurrent>best.totalCurrent-best.singleCapCurrent)best={A:{x:A.x,z:A.z,raw:A.rawWaterCells,batchYield:A.batchYield},B:{x:B.x,z:B.z,raw:B.rawWaterCells,effectiveB:residualB,batchYieldAfterA:currentFisherBatch(residualB)},overlap,unionCells:union,totalCurrentBatch:+totalCurrent.toFixed(2),singleCapBatchForUnion:singleCapCurrent,extraBatchRatio:+(totalCurrent/singleCapCurrent).toFixed(3)};
    legalPairs++;
  }
  const n=sites.length;const dist={minWaterCells:Math.min(...sites.map(s=>s.waterCells)),maxWaterCells:Math.max(...sites.map(s=>s.waterCells)),minRaw:Math.min(...sites.map(s=>s.rawWaterCells)),maxRaw:Math.max(...sites.map(s=>s.rawWaterCells)),maxAdjacent:Math.max(...sites.map(s=>s.adjacentWater)),sizes:[...new Set(sites.map(s=>s.rawWaterCells))].sort((a,b)=>a-b)};
  splitBySeed[seed]={legalSites:n,waterSizeDistribution:dist,legalSplitPairs:legalPairs,bestCurrentSplit:best};
}

// ---------- 2. Unified Q=min(Q_natural,Q_labor) model ----------
const perCellList=[2,3,4,6],batchList=[1,1.5,2],jobList=[1,2,3,4],covList=[0,1],waterList=[3,8,12,16,20,28];
const modelRows=[];
for(const waterCells of waterList)for(const perCellAnnual of perCellList)for(const batchYield of batchList)for(const jobs of jobList)for(const cov of covList){
  const c=cycleFor(cov),natural=waterCells*perCellAnnual,labor=jobs*batchYield*Y/c,q=Math.min(natural,labor);
  const batches=q/batchYield,cap=capitalLaborSec(12);
  const refGatherLaborPerFood=cycleFor(0)/Number(gatherDef.recipe.outputs.food);
  const maintenance=batches*toolMaintSecPerBatch(cov);
  const assignedLabor=jobs*Y;
  const refGatherLabor=refGatherLaborPerFood*q;
  const netAnnualLaborSaving=refGatherLabor-assignedLabor-maintenance;
  modelRows.push({waterCells,perCellAnnual,batchYield,jobs,toolCoverage:cov,toolCycleSec:+c.toFixed(3),naturalCapAnnual:+natural.toFixed(2),laborCapAnnual:+labor.toFixed(2),foodAnnual:+q.toFixed(2),bottleneck:natural<labor-1e-9?'natural':labor<natural-1e-9?'labor':'tie',laborUtilization:+(q/labor).toFixed(3),perJobAnnual:+(q/jobs).toFixed(2),perWorkerSupportPop:+(q/jobs/FOOD_PER_POP_YEAR).toFixed(2),supportPop:+(q/FOOD_PER_POP_YEAR).toFixed(2),footprintLand:4,waterPerBuildingLand:+(waterCells/4).toFixed(2),foodPerFootprintLand:+(q/4).toFixed(2),batchesPerYear:+batches.toFixed(1),assignedLaborSecPerYear:assignedLabor,avgAssignedLaborSecPerFood:+(q>0?assignedLabor/q:0).toFixed(2),toolMaintenanceSecPerYear:+maintenance.toFixed(1),capitalLaborSec:+cap.toFixed(2),grossPaybackYearsAtCurrentGatherLaborValue:+(q>0?cap/(q*refGatherLaborPerFood):null),netLaborSavingVsCurrentGatherSecPerYear:+netAnnualLaborSaving.toFixed(1),netPaybackYears:netAnnualLaborSaving>1e-6?+(cap/netAnnualLaborSaving).toFixed(2):null});
}
const thresholdRows=[];
for(const perCellAnnual of perCellList)for(const batchYield of batchList)for(const jobs of jobList)for(const cov of covList){
  thresholdRows.push({perCellAnnual,batchYield,jobs,toolCoverage:cov,toolCycleSec:+cycleFor(cov).toFixed(3),minWaterNaturalNotBinding:Math.ceil(jobs*batchYield*Y/(cycleFor(cov)*perCellAnnual))});
}
// User's candidate steady-state example: W=16,a=4,batch=1.5,jobs=2,bare + 4 s transport per batch.
const anchorExample=(()=>{const W=16,a=4,b=1.5,N=2,transport=4;const base=cycleFor(0)+transport,natural=W*a,labor=N*b*Y/base,q=Math.min(natural,labor);return {waterCells:W,perCellAnnual:a,batchYield:b,jobs:N,transportSecPerBatch:transport,toolCyclePlusTransportSec:+base.toFixed(2),naturalCapAnnual:natural,laborCapAnnual:+labor.toFixed(2),foodAnnual:+q.toFixed(2),supportPop:+(q/FOOD_PER_POP_YEAR).toFixed(2),perJobAnnual:+(q/N).toFixed(2),laborUtilization:+(q/labor).toFixed(3),bottleneck:natural<=labor?'natural':'labor'};})();
const comparison={
  actors:[
    {id:'fisher-current',label:'渔业现行',output:'protein/food',naturalPerCellYear:null,formula:'q(W)=min(2.5,0.5+0.12W), 2 jobs, no natural cap',batch:2.5,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),workerAnnualBare:+(2.5*Y/cycleFor(0)).toFixed(1),workerAnnualFull:+(2.5*Y/cycleFor(1)).toFixed(1),footprintLand:4,costWood:12,notes:'current b307c4d; q(W) nominal at W≥17; live transport reduces actual output'},
    {id:'fisher-candidate',label:'渔业双重约束候选',output:'protein/food',naturalPerCellYear:'2/3/4/6 (candidate)',formula:'Q=min(W*a, N*B*Y/cycle)',batch:'1/1.5/2 (candidate)',cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),footprintLand:4,costWood:12,jobs:'1–4 (model); current max 2',notes:'natural cap enforced by work-cycle lower bound, no fish stock ledger'},
    {id:'gather-current',label:'林下采集现行',output:'food',naturalPerCellYear:forage.perCellSeasonYield*4,formula:'per-cell-season '+forage.perTreeSeasonYield+' per tree, '+forage.perCellSeasonYield+' per forest cell; batch '+gatherDef.recipe.outputs.food,cellSeasonCap:forage.perCellSeasonYield,perTreeSeasonCap:forage.perTreeSeasonYield,batch:gatherDef.recipe.outputs.food,jobs:gatherDef.jobs,costWood:gatherDef.cost.wood,footprintLand:gatherDef.w*gatherDef.d,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),workerAnnualBare:+(gatherDef.recipe.outputs.food*Y/cycleFor(0)).toFixed(1),workerAnnualFull:+(gatherDef.recipe.outputs.food*Y/cycleFor(1)).toFixed(1)},
    {id:'gather-H-cell1',label:'林下采集 H 锚点（每格每季1）',output:'food',naturalPerCellYear:4,formula:'H anchor batch 1, jobs 2, per-tree 0.5/cell 1 per season',batch:1,jobs:2,footprintLand:4,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),workerAnnualBare:+(1*Y/cycleFor(0)).toFixed(1),workerAnnualFull:+(1*Y/cycleFor(1)).toFixed(1),notes:'docs/industry-stage-anchors.md H anchor'},
    {id:'gather-H-cell2',label:'林下采集 H 兄弟会话候选（每格每季2）',output:'food',naturalPerCellYear:8,formula:'H batch 1, jobs 2, per-cell 2/season (=8/yr)',batch:1,jobs:2,footprintLand:4,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),workerAnnualBare:+(1*Y/cycleFor(0)).toFixed(1),workerAnnualFull:+(1*Y/cycleFor(1)).toFixed(1),notes:'user-provided candidate table; not frozen'},
    {id:'barley',label:'大麦农田现行',output:'rawGrain/food',naturalPerCellYear:crops.barley.yield,formula:'yield 6 per plot-year; sow+harvest 2 actions per cell-year',actionsPerCellYear:2,footprintLand:1,maturity:crops.barley.maturity,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),foodPerWorkerBare:+(crops.barley.yield*Y/(2*cycleFor(0))).toFixed(1),foodPerWorkerFull:+(crops.barley.yield*Y/(2*cycleFor(1))).toFixed(1),notes:'seasonal spring sow/autumn harvest; raw grain can be eaten or milled'},
    {id:'beans',label:'豆类农田现行',output:'food(vegetable)',naturalPerCellYear:crops.beans.yield,formula:'yield 5 per plot-year; sow+harvest 2 actions per cell-year',actionsPerCellYear:2,footprintLand:1,maturity:crops.beans.maturity,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),foodPerWorkerBare:+(crops.beans.yield*Y/(2*cycleFor(0))).toFixed(1),foodPerWorkerFull:+(crops.beans.yield*Y/(2*cycleFor(1))).toFixed(1),notes:'summer-maturing vegetable food'},
    {id:'lumber-H',label:'林业 H 锚点（木材参考）',output:'wood',naturalPerCellYear:'oak 0.67–2.0 / pine 1.0–3.0 by tree density 1–3',formula:'1 wood per tree action; oak lumberYield '+WOOD_YIELD.oak+' (> changed in H anchor to 1), regrow oak '+REGROW_SEASONS.oak+' / pine '+REGROW_SEASONS.pine+' seasons; density 1–3 trees/cell',batch:1,jobs:2,footprintLand:4,cycleBareSec:+cycleFor(0).toFixed(2),cycleFullSec:+cycleFor(1).toFixed(2),workerAnnualBare:+(1*Y/cycleFor(0)).toFixed(1),workerAnnualFull:+(1*Y/cycleFor(1)).toFixed(1),notes:'H anchor changes lumber yield to 1 tree; wood not directly food, shown for land/labor reference only'},
  ],
  landTable:[
    {landType:'林下采集（现行）',naturalFoodPerCellYear:forage.perCellSeasonYield*4,source:'runtime foragePolicy'},
    {landType:'大麦农田',naturalFoodPerCellYear:crops.barley.yield,source:'runtime cropDefinitions'},
    {landType:'豆类农田',naturalFoodPerCellYear:crops.beans.yield,source:'runtime cropDefinitions'},
    {landType:'水域捕捞（候选）',naturalFoodPerCellYear:'2 / 3 / 4 / 6',source:'user-proposed candidates, test values'},
  ],
};

// ---------- 3. Live controlled trials and native openings ----------
function patchFor({perCellAnnual=null,batch=null,naturalCap=true,jobs4=false}={}){
  let code='\n';
  if(jobs4)code+='buildingDefs.fisher.jobs=4;\n';
  code+=`raidTimer=1e9;\n`;
  if(batch!=null)code+=`fisheryBatchYield=function(waterCells){return waterCells>=FISHERY_MIN_WATER?${batch}:0};\n`;
  if(naturalCap&&perCellAnnual!=null)code+=`p2.jobs.fisher.cycle=function(v){const base=toolSpeedWorkInterval(v),b=v&&v.job;if(!b)return base;const q=fisheryStats(b);if(!q.ready||!(q.waterCells>0))return base;const crew=Math.max(1,(primaryCrew(b)||[]).length);const R=q.waterCells*${perCellAnnual}/${Y};if(!(R>0))return base;const b0=q.batchYield*p2.nonToolYieldMult(v,b);return Math.max(base,b0*crew/R)};\n`;
  return code;
}
const liveRuntime=performance.now();
function chooseSite(seed,size='max'){
  const {api,sim}=bootGame(seed,{tutorial:false});
  const list=api.sites('fisher',120).map(([x,z,rot])=>{const ex=api.explain({building:'fisher',x,z,rot});return {x,z,rot,waterCells:ex.building.fishery.waterCells,rawWaterCells:ex.building.fishery.rawWaterCells,adjacentWater:ex.building.fishery.adjacentWater,batchYield:ex.building.fishery.batchYield};});
  assert.ok(list.length>0);
  const sorted=[...list].sort((a,b)=>a.waterCells-b.waterCells||a.rawWaterCells-b.rawWaterCells||a.adjacentWater-b.adjacentWater||a.x-b.x||a.z-b.z);
  const site=size==='min'?sorted[0]:size==='mid'?sorted[Math.floor(sorted.length/2)]:sorted.at(-1);
  return {site,distribution:{count:list.length,minWaterCells:sorted[0].waterCells,medianWaterCells:sorted[Math.floor(list.length/2)].waterCells,maxWaterCells:sorted.at(-1).waterCells,sizes:[...new Set(sorted.map(s=>s.waterCells))]}};
}
function liveFisherTrial({seed,config,siteSize='max',site=null,tools=0,staff=2,jobs4=null,warmup=90,measure=360,ledger=false}){
  const useJobs4=jobs4??staff>2;
  const patch=config==='baseline'?patchFor({naturalCap:false,jobs4:useJobs4}):patchFor({perCellAnnual:config.perCellAnnual,batch:config.batchYield,jobs4:useJobs4});
  let chosen=site;
  if(!chosen){const {api}=bootGame(seed,{tutorial:false});const l=api.sites('fisher',120).map(([x,z,rot])=>({x,z,rot,...api.explain({building:'fisher',x,z,rot}).building.fishery}));const sorted=[...l].sort((a,b)=>a.waterCells-b.waterCells||a.rawWaterCells-b.rawWaterCells||a.adjacentWater-b.adjacentWater||a.x-b.x||a.z-b.z);chosen=siteSize==='min'?sorted[0]:siteSize==='mid'?sorted[Math.floor(sorted.length/2)]:sorted.at(-1);}
  const opts={tutorial:false,experimentPatch:patch};if(ledger)opts.ledger=makeLaborLedger();
  const {sim,api}=bootGame(seed,opts);
  if(tools>0)sim.resources.tools=Math.min(tools,runtime.toolCap);
  for(const b of sim.buildings)if(['plot','lumber'].includes(b.type)){const r=api.execute({type:'setActive',buildingId:b.id,active:false});assert.ok(r.ok,JSON.stringify(r));}
  const build=api.execute({type:'build',building:'fisher',x:chosen.x,z:chosen.z,rot:chosen.rot});assert.ok(build.ok,JSON.stringify({build,chosen}));const id=build.result.buildingId;
  let b=sim.buildings.find(q=>q.id===id),guard=0;while(b.progress<1&&guard<240){assert.ok(api.advance(2).ok);guard+=2;b=sim.buildings.find(q=>q.id===id);}assert.equal(b.progress,1,'construction did not complete');
  const staffAction=api.execute({type:'setStaff',buildingId:id,limit:staff});assert.ok(staffAction.ok,JSON.stringify(staffAction));
  api.advance(warmup);
  const before={deliveries:{...sim.deliveries},food:sim.resources.food,protein:sim.resources.foodTypes?.protein,t:sim.gameTime,tools:sim.resources.tools,toolWear:sim.resources.toolWear};
  let measured=0;while(measured<measure){const step=Math.min(10,measure-measured);assert.ok(api.advance(step).ok);measured+=step;}
  const o=api.observe(),qb=o.buildings.find(x=>x.id===id);
  const deliveryOut=+(sim.deliveries.food-before.deliveries.food).toFixed(2);
  const out={
    seed,config:config==='baseline'?'baseline':{perCellAnnual:config.perCellAnnual,batchYield:config.batchYield},siteSize,waterCells:chosen.waterCells,rawWaterCells:chosen.rawWaterCells??chosen.waterCells,adjacentWater:chosen.adjacentWater??null,requestedJobs:staff,crew:qb?.crew??qb?.workers??null,effectiveJobs:qb?.crew??null,maxJobs:qb?.maxJobs??null,toolsFixture:tools,measureSeconds:measured,annualFoodOut:+(deliveryOut*Y/measured).toFixed(2),rawMeasuredFoodOut:deliveryOut,proteinDelta:+(sim.resources.foodTypes.protein-before.protein).toFixed(2),toolCoverageEnd:tools>0?+(o.tools.mult).toFixed(3):null,toolStockEnd:sim.resources.tools,health:o.population.health,pop:o.population.count,
  };
  if(ledger){const m=opts.ledger.result();out.ledger={fisherWorkSeconds:+m.periods.reduce((n,p)=>n+(p.byRole.fisher?.work||0)+(p.byRole.fisher?.idle||0)+(p.byRole.fisher?.walk||0)+(p.byRole.fisher?.haul||0),0).toFixed(1),commodityProduction:m.periods.reduce((acc,p)=>{for(const [k,v] of Object.entries(p.commodityProduction||{}))acc[k]=(acc[k]||0)+v;return acc;},{}),commodityDelivered:m.periods.reduce((acc,p)=>{for(const [k,v] of Object.entries(p.commodityDelivered||{}))acc[k]=(acc[k]||0)+v;return acc;},{})};}
  return out;
}
function liveMultiHut({seed=11,perCellAnnual=4,batchYield=1.5,tools=0,staffPerHut=1}){
  const patch=patchFor({perCellAnnual,batchYield,naturalCap:true});
  const {sim,api}=bootGame(seed,{tutorial:false,experimentPatch:patch});
  if(tools>0)sim.resources.tools=Math.min(tools,runtime.toolCap);
  for(const b of sim.buildings)if(['plot','lumber'].includes(b.type))api.execute({type:'setActive',buildingId:b.id,active:false});
  let pair=null;const candidates=[];
  for(const t of sim.grid){
    if(t.type==='water'||t.build)continue;const x=Math.round(t.wx),z=Math.round(t.wz);
    if(!sim.canPlace('fisher',x,z,0))continue;
    const cells=sim.footprintCells('fisher',x,z,0);if(!cells.length||cells.some(c=>!c||c.type==='water'||c.build))continue;
    const keys=new Set(cells.map(c=>`${c.x},${c.z}`));const raw=sim.fisheryRawWaterTiles({type:'fisher',x,z,rot:0},new Set(cells));
    if(raw.length<3||!sim.fisherWaterCount(cells))continue;
    const cand={x,z,keys,raw:new Set(raw.map(w=>`${w.x},${w.z}`)),rawCount:raw.length};
    for(const A of candidates){
      const overlap=[...cand.raw].filter(k=>A.raw.has(k)).length;
      if(overlap<=0||cand.rawCount-overlap<FISH.minWater||[...cand.keys].some(k=>A.keys.has(k)))continue;
      const union=new Set([...A.raw,...cand.raw]).size;
      if(!pair||overlap>pair.overlap)pair={A,B:cand,overlap,union};
    }
    candidates.push(cand);
  }
  assert.ok(pair&&pair.A&&pair.B,'no split pair');
  function buildAt(p){const r=api.execute({type:'build',building:'fisher',x:p.x,z:p.z,rot:0});assert.ok(r.ok,JSON.stringify(r));const id=r.result.buildingId;let b=sim.buildings.find(q=>q.id===id),guard=0;while(b.progress<1&&guard<300){assert.ok(api.advance(2).ok);guard+=2;b=sim.buildings.find(q=>q.id===id);}assert.equal(b.progress,1);const st=api.execute({type:'setStaff',buildingId:id,limit:staffPerHut});assert.ok(st.ok,JSON.stringify(st));return id;}
  const idA=buildAt(pair.A),idB=buildAt(pair.B);
  const oAfter=api.observe();const fA=oAfter.buildings.find(b=>b.id===idA).fishery,fB=oAfter.buildings.find(b=>b.id===idB).fishery;
  api.advance(90);const d0=sim.deliveries.food,t0=sim.gameTime;api.advance(360);
  const out=sim.deliveries.food-d0;
  return {seed,config:{perCellAnnual,batchYield},toolsFixture:tools,A:{x:pair.A.x,z:pair.A.z,raw:pair.A.rawCount,effective:fA.waterCells,shared:fA.sharedWaterCells},B:{x:pair.B.x,z:pair.B.z,raw:pair.B.rawCount,effective:fB.waterCells,shared:fB.sharedWaterCells},overlap:pair.overlap,unionCells:pair.union,unionNaturalCapAnnual:pair.union*perCellAnnual,sumEffectiveWater:fA.waterCells+fB.waterCells,measuredFoodOut:+out.toFixed(2),perYearFoodOut:+(out*Y/(sim.gameTime-t0)).toFixed(2),respectsUnionCap:(out*Y/(sim.gameTime-t0))<=pair.union*perCellAnnual+1e-6};
}
function nativeOpening({seed,route}){
  const ledger=makeLaborLedger();const opts={ledger,tutorial:false};if(route==='fisher-candidate')opts.experimentPatch=patchFor({perCellAnnual:4,batchYield:1.5,naturalCap:true});
  const {sim,api}=bootGame(seed,opts);
  const start=api.observe();let built=null;
  if(route==='gather-current'||route==='fisher-current'||route==='fisher-candidate'){
    const type=route==='gather-current'?'gather':'fisher';
    const sites=api.sites(type,120);assert.ok(sites.length,'no legal '+type);
    const chosen=sites[0];
    const r=api.execute({type:'build',building:type,x:chosen[0],z:chosen[1],rot:chosen[2]});assert.ok(r.ok,JSON.stringify(r));built={id:r.result.buildingId,type,x:chosen[0],z:chosen[1]};
  }
  let t=0;while(t<720){assert.ok(api.advance(10).ok);t+=10;}
  const end=api.observe(),m=ledger.result();
  const sums={work:{},haul:{},walk:{},idle:{}};for(const p of m.periods){for(const [role,c] of Object.entries(p.byRole)){for(const k of Object.keys(sums))sums[k][role]=(sums[k][role]||0)+(c[k]||0);}}
  const firstYearDel=Object.fromEntries(Object.entries(sim.deliveries)); // deliveries are cumulative; also store per-year via ledger periods
  const fisherBuild=built&&built.type==='fisher'?api.observe().buildings.find(b=>b.id===built.id):null;
  return {seed,route,initial:{time:start.time,pop:start.population.count,food:start.resources.food,wood:start.resources.wood,tools:start.tools.stock,firewood:start.firewood.housingStock},built,fisherStats:fisherBuild?.fishery??null,end:{time:end.time,pop:end.population.count,health:end.population.health,food:+end.resources.food.toFixed(2),protein:+(end.resources.foodTypes?.protein??0).toFixed(2),wood:+end.resources.wood.toFixed(1),firewood:+end.firewood.housingStock.toFixed(1),deliveriesFood:+sim.deliveries.food.toFixed(2),toolStock:end.tools.stock},laborSeconds:sums,periodProduction:m.periods.reduce((acc,p)=>{for(const [k,v] of Object.entries(p.commodityProduction||{}))acc[k]=+( (acc[k]||0)+v).toFixed(2);return acc;},{}),minFood:+Math.min(...m.periods.map(p=>p.minFood)).toFixed(2),minHealth:+Math.min(...m.periods.map(p=>p.minHealth)).toFixed(2),minPop:Math.min(...m.periods.map(p=>p.minPopulation))};
}
const live={wallSeconds:0,sitesBySeed:{},controlled:[],multiHut:null,nativeOpenings:[]};
if(!skipLive){
  for(const seed of seedList){
    const {site,distribution}=chooseSite(seed,'max');live.sitesBySeed[seed]={...distribution,selectedMaxSite:site};
    const sizeMin=chooseSite(seed,'min').site,sizeMid=chooseSite(seed,'mid').site;
    // baseline current (no patch except raid suppression/jobs4 if needed)
    for(const staff of [1,2])for(const tools of [0,runtime.toolCap])live.controlled.push(liveFisherTrial({seed,config:'baseline',site,tools,staff}));
    // candidate matrix on max site: seeds list first seed gets full matrix; subsequent seeds get anchor subset
    const full=seed===seedList[0];
    const pcs=full?[2,4,6]:[4],bs=full?[1,1.5,2]:[1.5];
    for(const perCellAnnual of pcs)for(const batchYield of bs)for(const tools of [0,runtime.toolCap])live.controlled.push(liveFisherTrial({seed,site,tools,staff:2,config:{perCellAnnual,batchYield}}));
    // jobs variation (1-4): for N>2 use hypothetical 4-slot fisher; skip duplicate N=2 already run if present
    for(const staff of full?[1,2,3,4]:[1,2])for(const tools of [0,runtime.toolCap]){
      const exists=live.controlled.some(x=>x.seed===seed&&x.siteSize==='max'&&x.requestedJobs===staff&&x.toolsFixture===tools&&typeof x.config==='object'&&x.config.perCellAnnual===4&&x.config.batchYield===1.5&&x.waterCells===site.waterCells);
      if(!exists)live.controlled.push(liveFisherTrial({seed,site,tools,staff,config:{perCellAnnual:4,batchYield:1.5},jobs4:staff>2}));
    }
    // water size: min and mid sites at anchor config perCell=4,batch=1.5,N=2,bare (and full tools on full seed)
    for(const [label,s] of [['min',sizeMin],['mid',sizeMid]])for(const tools of (full?[0,runtime.toolCap]:[0]))live.controlled.push(liveFisherTrial({seed,config:{perCellAnnual:4,batchYield:1.5},siteSize:label,site:s,tools,staff:2}));
  }
  live.multiHut=liveMultiHut({seed:seedList[0],perCellAnnual:4,batchYield:1.5,tools:0,staffPerHut:1});
  for(const seed of seedList)for(const route of ['default','gather-current','fisher-current','fisher-candidate'])live.nativeOpenings.push(nativeOpening({seed,route}));
  live.wallSeconds=+((performance.now()-liveRuntime)/1000).toFixed(1);
}

const document={schema:1,title:'Frosthold 渔业与林下采集/农业统一经济锚点实验（不冻结正式参数）',generatedBy:'experiments/fishery-land-economy.mjs',gitHead:runtime.gitHead,runtime,currentModels:{waterRows:currentWaterRows,splitBySeed},model:{assumptions:{yearSeconds:Y,foodPerPopYear:FOOD_PER_POP_YEAR,noToolMult:NO_TOOL_MULT,baseCycleSec,toolCycleBareSec:+cycleFor(0).toFixed(4),toolCycleFullSec:cycleFor(1),toolWearLimit:TOOL_WEAR_LIMIT,toolMaintenanceFormula:'1 tool per 40 batches; tool supply = 2 mining cycles + 1 wood cycle + 1 smith cycle = 4 cycles; maintenance = 4*cycle/40 = cycle/10 sec per batch (lower bound; excludes mining travel/transport)',capitalLaborFormula:`woodCost*(bareCycle/oakYield=${WOOD_YIELD.oak}) + construction 1/${BUILD_RATE} s = ${capitalLaborSec(12).toFixed(2)} s for 12 wood`,paybackWarning:'Gross payback uses food valued at gather labor; net payback subtracts assigned fisher labor + tool maintenance and returns null if <=0. Not a full economic ROI; excludes transport/build clearing/seasonality/happiness and other opportunity values.'},anchorExample,rows:modelRows,thresholds:thresholdRows,comparison},live,summary:{
  currentBestProbe:'see currentModels.waterRows and splitBySeed',
  candidateAnchorExamples:modelRows.filter(r=>r.waterCells===16&&r.perCellAnnual===4&&r.batchYield===1.5&&[1,2].includes(r.jobs)),
  liveControlledCount:live.controlled.length,liveNativeCount:live.nativeOpenings.length,
  keyLiveAnchor:live.controlled.filter(x=>x.config&&x.config.perCellAnnual===4&&x.config.batchYield===1.5&&x.seed===seedList[0]&&[1,2].includes(x.requestedJobs)),
}};
if(outPath){const url=new URL(outPath,new URL('../',import.meta.url));fs.mkdirSync(new URL('.',url),{recursive:true});fs.writeFileSync(url,JSON.stringify(document,null,2)+'\n');console.log('WROTE',url.pathname,fs.statSync(url).size,'bytes');}
console.log('FISHERY_LAND_ECONOMY',JSON.stringify({runtime:{yearSeconds:Y,foodPerPop:FOOD_PER_POP_YEAR,bare:+cycleFor(0).toFixed(2),full:cycleFor(1),fisher:FISH},anchorExample,split:splitBySeed[seedList[0]]?.bestCurrentSplit,live:{trials:live.controlled.length,native:live.nativeOpenings.length,wallSeconds:live.wallSeconds,multiHut:live.multiHut,nativeSummary:live.nativeOpenings.map(x=>({seed:x.seed,route:x.route,built:x.built,deliveriesFood:x.end.deliveriesFood,pop:x.end.pop,health:x.end.health,minFood:x.minFood,minHealth:x.minHealth,fisherOutput:x.periodProduction['fisher:food:protein']??null,gatherOutput:x.periodProduction['gather:food:vegetable']??null}))}}));
