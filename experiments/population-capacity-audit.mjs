// 人口承载力源码审计：运行时读取建筑/作物/地图规则，汇总土地/住房/粮食上界与既有合法实验的增长阻塞。
// 不修改任何玩法规则；大尺寸地图仅用 sourcePatch 放宽配置常量做可行性/成本探针。
import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';

const root=path.resolve(import.meta.dirname,'..');
const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const outPath=arg('out',path.join(root,'experiments/fixtures/population-capacity/capacity.json'));
const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const ceil=v=>Math.ceil(v-1e-9);
const src=name=>fs.readFileSync(path.join(root,name),'utf8');
const scenarioSrc=src('src/00-scenario.js'),sceneSrc=src('src/00-scene.js');
const mapMin=Number(scenarioSrc.match(/WORLD_MIN_SIZE\s*=\s*(\d+)/)?.[1]);
const mapMax=Number(scenarioSrc.match(/WORLD_MAX_SIZE\s*=\s*(\d+)/)?.[1]);
const defaultW=Number(scenarioSrc.match(/WORLD_DEFAULT_WIDTH\s*=\s*(\d+)/)?.[1]);
const defaultH=Number(scenarioSrc.match(/WORLD_DEFAULT_HEIGHT\s*=\s*(\d+)/)?.[1]);
const sizeOptions=[...src('src/70-pages.js').matchAll(/\d+/g)].slice(0,0); // UI options read below
const uiOptionMatch=src('src/70-pages.js').match(/WORLD_SIZE_OPTIONS=\[([^\]]+)\]/);
const uiSizes=uiOptionMatch?uiOptionMatch[1].split(',').map(Number):[];

const seed=11;
const {sim,api}=bootGame(seed,{search:`?new=1&seed=${seed}`});
const defs=sim.buildingDefs;
const costs={};for(const [type,d] of Object.entries(defs))if(['house','stoneHouse','plot','granary','barn','mill','bakery','gather','woodcutter','lumber','hall','mine','blacksmith','school','market'].includes(type))costs[type]={wood:d.cost?.wood??0,stone:d.cost?.stone??0,tiles:(d.w||0)*(d.d||0),beds:d.beds??null,jobs:d.jobs??0};
const yieldDefs={};for(const [id,c] of Object.entries(sim.cropDefinitions))yieldDefs[id]={yield:c.yield,maturity:c.maturity};
const FARM_SEC=Number(src('src/16-fields.js').match(/const FARM_SEASON_SECONDS=(\d+)/)?.[1]);
const rates=[...src('src/49-economy.js').matchAll(/rationRate(?:Other|Winter):([0-9.]+)\/FARM_SEASON_SECONDS/g)].map(m=>Number(m[1]));
const annualFoodPerPop=3*rates[0]+rates[1]; // 8/pop/year (季均90s，速率已按秒归一)
const FARM_ACTION_SEC=Number(src('src/16-fields.js').match(/const FARM_ACTION_SEC=(\d+)/)?.[1]);
const FARM_TRAVEL_FACTOR=Number(src('src/16-fields.js').match(/const FARM_TRAVEL_FACTOR=([0-9.]+)/)?.[1]);
const FROST_HIT=Number(src('src/24-frost.js').match(/hitAt:\s*(\d+)/)?.[1]);
const FROST_LOSS=Number(src('src/24-frost.js').match(/loss:\s*([0-9.]+)/)?.[1]);
const BUILD_PROGRESS_PER_SEC=Number(src('src/45-villager-ai.js').match(/b\.progress=Math\.min\(1,b\.progress\+dt\*\(\(b\.type==='plot'\|b\.type==='frontierCamp'\) \? \.3 : \.035\)\)/)?.[1]||0.035);
const HALL_BEDS=Number(src('src/20-villagers.js').match(/HALL_BEDS=(\d+)/)?.[1]);
const VILLAGER_CAPACITY=Number(src('src/20-villagers.js').match(/VILLAGER_CAPACITY=(\d+)/)?.[1]);
const FARM_HEAT=Number(src('src/50-world-step.js').match(/木屋 ([0-9.]+)/)?.[1]||0.036);
const DEPOT_FOOD_CAP=Number(src('src/35-hud.js').match(/depotFoodCapacity=(\d+)/)?.[1]);
const granaryCap=defs.granary.storageCapacity;
const granaryRaised=Math.round(granaryCap*1.5);
const WOOD_TO_FIREWOOD=Number(src('src/45-villager-ai.js').match(/outputs:\{get firewood\(\)\{return entityMaterialsEnabled\(\)\?(\d+)/)?.[1]||8);
const houseBeds=defs.house.beds, stoneBeds=defs.stoneHouse.beds;
const houseTiles=defs.house.w*defs.house.d, stoneTiles=defs.stoneHouse.w*defs.stoneHouse.d;

// Real terrain grids at 22/36 (seeds 11/37/7) and config-only larger maps.
const terrainSeeds={};
for(const sz of [22,36]){
 terrainSeeds[sz]=[];
 for(const s of [11,37,7]){
  const h=bootGame(s,{search:`?new=1&seed=${s}&size=${sz}`});
  const cnt={};for(const t of h.sim.grid)cnt[t.type]=(cnt[t.type]||0)+1;
  terrainSeeds[sz].push({seed:s,total:h.sim.grid.length,...cnt,nonWater:h.sim.grid.length-(cnt.water||0)});
 }
}
const maxPatch=s=>s.replace('const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;','const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=256;');
const mapProbe=[];
for(const sz of [18,22,36,48,64,96,128]){
 try{
  const t0=performance.now();
  const h=bootGame(seed,{search:`?new=1&seed=${seed}&size=${sz}`,sourcePatch:sz>mapMax?maxPatch:null});
  const bootMs=performance.now()-t0;
  const cnt={};for(const t of h.sim.grid)cnt[t.type]=(cnt[t.type]||0)+1;
  const nonWater=h.sim.grid.length-(cnt.water||0);
  let saveLoad=null;
  if([48,64,96,128].includes(sz)){
   const raw=h.api.snapshot().raw;
   const h2=bootGame(seed,{nativeRaw:raw,sourcePatch:maxPatch});
   saveLoad={rawBytes:raw.length,reloadedDims:[h2.sim.GRID_W,h2.sim.GRID_H],ok:h2.sim.grid.length===h.sim.grid.length};
  }
  mapProbe.push({size:sz,accepted:true,configuredLimitReached:sz>mapMax,bootMs:round(bootMs,1),total:h.sim.grid.length,...cnt,nonWater,saveLoad});
 }catch(e){mapProbe.push({size:sz,accepted:false,error:String(e.message).slice(0,160)});}
}

// Land accounting: lower-bound footprint using nonwater land upper bound vs actual grass for real maps.
const landMaps={};for(const m of mapProbe)if([22,36,64,96,128].includes(m.size))landMaps[m.size]={total:m.total,nonWater:m.nonWater,grass:m.grass??null};
const pops=[30,50,100,200,500];
const supportBase=defs.hall.w*defs.hall.d + defs.mill.w*defs.mill.d + defs.bakery.w*defs.bakery.d + 2*(defs.lumber.w*defs.lumber.d) + 2*(defs.gather.w*defs.gather.d) + defs.woodcutter.w*defs.woodcutter.d + defs.school.w*defs.school.d + defs.market.w*defs.market.d;
function landRow(pop,housing,flourMode,storageMode='granary'){
 const beds=housing==='stone'?stoneBeds:houseBeds,ht=housing==='stone'?stoneTiles:houseTiles;
 const houses=Math.max(0,ceil((pop-HALL_BEDS)/beds));
 const demand=pop*annualFoodPerPop;
 const perPlot=flourMode==='bread'?yieldDefs.barley.yield*(3/2):yieldDefs.barley.yield;
 const plots=ceil(demand/perPlot);
 const cap=storageMode==='raised'?granaryRaised:granaryCap;
 const granaries=Math.max(0,ceil((demand-DEPOT_FOOD_CAP)/cap));
 const tiles=houses*ht+plots+granaries*defs.granary.w*defs.granary.d+supportBase;
 return {pop,annualFoodDemand:demand,housing,flourMode,storageMode,houses,houseTiles:houses*ht,plots,plotTiles:plots,granaries,granaryTiles:granaries*defs.granary.w*defs.granary.d,supportBaseTiles:supportBase,minimalTiles:tiles,shareOf22:round(tiles/landMaps[22].nonWater,3),shareOf36:round(tiles/landMaps[36].nonWater,3),shareOf64:round(tiles/landMaps[64].nonWater,3),shareOf22Grass:round(tiles/(terrainSeeds[22][0].grass),3),shareOf36Grass:round(tiles/(terrainSeeds[36][0].grass),3)};
}
const landRows=[];
for(const pop of pops)for(const housing of ['wood','stone'])for(const flourMode of ['direct','bread'])for(const storageMode of ['granary','raised'])landRows.push(landRow(pop,housing,flourMode,storageMode));

// Housing expansion cost / payback (labor-seconds and materials; excludes roads and travel).
const houseBuildWork=1/BUILD_PROGRESS_PER_SEC;
const houseFellingSec=7*6; // 7 wood, 1 wood/tree, full-tool lumber cycle 6s (travel excluded)
const houseConstructionLabor=houseBuildWork+houseFellingSec;
const houseHeatFirewood=FARM_HEAT*90, houseHeatWood=houseHeatFirewood/WOOD_TO_FIREWOOD, houseHeatLaborSec=houseHeatFirewood*(12/WOOD_TO_FIREWOOD);
const cropsPerPerson=annualFoodPerPop/yieldDefs.barley.yield; // 1 plot direct grain
const farmActionFull=FARM_ACTION_SEC, farmActionBare=Math.round(FARM_ACTION_SEC/0.6);
const bedsPerPeakWorkerFull=(90*FARM_TRAVEL_FACTOR)/farmActionFull;
const bedsPerPeakWorkerBare=(90*FARM_TRAVEL_FACTOR)/farmActionBare;
const housingEconomics={
 woodHouse:{cost:costs.house,beds:houseBeds,tiles:houseTiles,newResidents:houseBeds,woodPerResident:round(costs.house.wood/houseBeds,2),tilesPerResident:round(houseTiles/houseBeds,2),buildWorkSec:round(houseBuildWork,2),fellingFullToolSec:houseFellingSec,oneTimeLaborApproxSec:round(houseConstructionLabor,1),winterFirewoodPerOccupiedHouse:round(houseHeatFirewood,2),winterFirewoodPerResidentAtFull:round(houseHeatFirewood/houseBeds,2),winterHeatLaborSecPerHouseFull:round(houseHeatLaborSec,2),materialLaborPaybackYears:round(houseConstructionLabor/(houseBeds*360),2)},
 stoneHouse:{cost:costs.stoneHouse,beds:stoneBeds,tiles:stoneTiles,newResidents:stoneBeds,woodPerResident:round(costs.stoneHouse.wood/stoneBeds,2),stonePerResident:round(costs.stoneHouse.stone/stoneBeds,2),tilesPerResident:round(stoneTiles/stoneBeds,2),buildWorkSec:round(houseBuildWork,2),upgradeFromWood:{extraStone:costs.stoneHouse.stone-costs.house.stone,extraBeds:stoneBeds-houseBeds,upgradeWorkSec:round(houseBuildWork,2),landTilesSaved:0,note:'同一占地4格；升级+8石、约28.6升级工时，换+2床（3→5床），不新增占地'}},
 agriculture:{annualFoodPerPop,yieldBarley:yieldDefs.barley.yield,yieldBeans:yieldDefs.beans.yield,breadChain:{grainToFlour:1,flourToBread:[2,3],foodMultiplier:1.5,firewoodPer8Grain:4},farmActionSecFull:farmActionFull,farmActionSecBare:farmActionBare,seasonSeconds:FARM_SEC,frostHitAt:FROST_HIT,frostLoss:FROST_LOSS,peakBedsPerWorkerFull:round(bedsPerPeakWorkerFull,2),peakBedsPerWorkerBare:round(bedsPerPeakWorkerBare,2),peopleSupportedPerFarmWorkerFull:round(bedsPerPeakWorkerFull*yieldDefs.barley.yield/annualFoodPerPop,2),peopleSupportedPerFarmWorkerBare:round(bedsPerPeakWorkerBare*yieldDefs.barley.yield/annualFoodPerPop,2),annualActionSecPerPlotFull:2*farmActionFull,annualActionSecPerPlotBare:2*farmActionBare,plotsPerPersonDirect:cropsPerPerson},
 populationRules:{mapMin,mapMax,defaultW,defaultH,uiSizes,mapProbe,terrainSeeds,VILLAGER_CAPACITY,HALL_BEDS,houseBeds,stoneBeds,houseTiles,stoneTiles,popTimerAfterAdmit:20,admissionFoodCost:10,admissionReserveKeep:'max(12,(pop+1)*1.6)',minFoodGate:20,minHealthGate:50,readyDelaySec:30,theoreticalMaxAdmitPerYear:round(360/20,1),growthGateOrder:['housing','food>=20','foodOutlook.safe','health>=50','admissionPlan(10 food + keep max(12,(pop+1)*1.6) + forecast)'],renderCap:VILLAGER_CAPACITY,renderBehavior:'slot=_nextVillagerSlot<96?_nextVillagerSlot++:-1; slot=-1 仍参与模拟但不创建/更新实例网格'},
 policies:{adaptiveSustainable:{file:'experiments/adaptive-village-policy.mjs',defaultTargetPopulation:8,defaultMaxPlots:15,houseCondition:'pop<targetPopulation && pop>=cap-1 && tools.stock>0 && foodSafe && season<2',earlyReturnGate:'只要缺 mine 或 blacksmith 就 return false，永远到不了扩房分支；且 targetPopulation 默认8',implication:'不是中立的扩张策略：先完成矿场+铁匠铺且只到8人；manual模式禁建矿冶因此永久停在5人（housing阻塞1388/1800秒）'},adaptiveNonSustainable:{defaultMaxHouses:2,needHouseCondition:'pop<11 && (pop>=cap-1 || (housesDone===1 && pop>=house2Pop))',implication:'默认策略结构性上限11人（2民居×3床+议事厅5）'},historicalPopulation20Study:{file:'docs/population-20-30-experiment.md',baseline:'25c96ce',result:'储备/分工路线可到32人（分工路线930/940秒达≥30并完成2个目标冬）；快速扩房在粮食/工具链崩溃后失败；说明引擎本身没有低于32人的硬上限，瓶颈在策略/供应链'}}
};
const ladderPath=path.join(root,'experiments/fixtures/tool-production-ladder/results-5y.json');
let growthObserved=null;
if(fs.existsSync(ladderPath)){
 const j=JSON.parse(fs.readFileSync(ladderPath,'utf8'));
 growthObserved={source:'experiments/fixtures/tool-production-ladder/results-5y.json',runs:j.runs.map(r=>({seed:r.seed,mode:r.mode,pop:r.final.pop,growthSeconds:r.growthSeconds,actionCounts:r.actionCounts}))};
}
const out={
 kind:'population-capacity-source-audit',generatedAt:new Date().toISOString(),note:'静态规则+真实小地图地形+配置常量放宽探针；land budgets 是上界/下界几何估算，不含道路、更多产业、地形障碍清障与损耗。',
 runtime:{buildingCosts:costs,cropYields:yieldDefs,annualFoodPerPop,FARM_SEC,rates,DEPOT_FOOD_CAP,granaryCap,granaryRaised,WOOD_TO_FIREWOOD,houseHeatFirewood:round(houseHeatFirewood,2),houseHeatWood:round(houseHeatWood,3)},
 populationRules:housingEconomics.populationRules,
 housingEconomics,
 landRows,
 policies:housingEconomics.policies,
 growthObserved
};
fs.mkdirSync(path.dirname(outPath),{recursive:true});
fs.writeFileSync(outPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({out:outPath,mapProbe,landSummary:landRows.filter(r=>r.housing==='wood'&&r.flourMode==='direct').map(r=>({pop:r.pop,houses:r.houses,plots:r.plots,granaries:r.granaries,tiles:r.minimalTiles,share22:r.shareOf22,share36:r.shareOf36})),growthObserved:growthObserved?.runs.map(r=>({seed:r.seed,mode:r.mode,pop:r.pop,blocks:r.growthSeconds}))},null,2));
