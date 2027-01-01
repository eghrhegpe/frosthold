// Independent economic-design model for Frosthold's existing industries.
// This is NOT a regression golden and NOT a permanent gate: it reads the live
// runtime definitions/recipes from the built game, prints the derived thresholds,
// and the companion scenarios script tests a few live points on both sides.
// Run: node experiments/industry-economics-model.mjs [--out=experiments/fixtures/industry-economics/model.json]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args={}; for(const a of process.argv.slice(2)){if(a.startsWith('--')){const i=a.indexOf('=');args[a.slice(2,i<0?undefined:i)]=i<0?true:a.slice(i+1);}}
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;

function readSource(re){const s=fs.readFileSync(new URL('../src/49-economy.js',import.meta.url),'utf8');const m=s.match(re);if(!m)throw Error('failed to read runtime constant: '+re);return m[1];}
const GRAIN_PROCESS=(new Function('return ('+readSource(/const GRAIN_PROCESS=(\{[\s\S]*?\n\});/)+')'))();

const {sim,api}=bootGame(11,{});
const defs=sim.buildingDefs;
const fc=sim.p2.farmCalendar;
const baseWork=fc.baseSec;
const etaNo=0.65, etaFull=1;
const noToolSec=baseWork/etaNo, fullSec=baseWork/etaFull;
const grossSavedActionSec=noToolSec-fullSec;
const harvestWindow=Number(fc.harvestWindow)||fc.harvestWindowSec?.()||90;
const seasonLength=fc.seasonLength||90;
const yearSec=seasonLength*4;

// Tree yields are read from src/00-scene.js so the supply-chain wood cost is real.
const sceneSrc=fs.readFileSync(new URL('../src/00-scene.js',import.meta.url),'utf8');
const woodYields=[...sceneSrc.matchAll(/lumberYield:(\d+)/g)].map(m=>Number(m[1]));
const woodYieldMin=Math.min(...woodYields), woodYieldMax=Math.max(...woodYields);
const woodYieldMid=(woodYieldMin+woodYieldMax)/2;

// ---- tools: wear and supply-chain accounting ----
// Every completed ordinary production/harvest action wears 1 point; stonePit=4,
// surface rock=20, service=0. A tool holds 40 points. A smith action itself also
// wears 1 point once tools exist, and making one tool needs 2 mine actions, 1
// smith action and 1 wood (1/y lumber cuts).
const wearLimit=40;
function toolSupply(y){
  const cutsPerTool=1/y;
  const supplyActions=2+1+cutsPerTool;
  const supplyLaborSec=supplyActions*fullSec;
  const wearPerTool=2+1+cutsPerTool; // mine2 + smith1 + lumber fraction
  const finalActionsPerNetTool=wearLimit-wearPerTool;
  const toolsPerFinalAction=1/finalActionsPerNetTool;
  const replacementLaborPerActionSec=toolsPerFinalAction*supplyLaborSec;
  const netSavedPerActionSec=grossSavedActionSec-replacementLaborPerActionSec;
  const minEta=baseWork/(baseWork/etaNo-replacementLaborPerActionSec);
  return {woodPerTool:1,woodPerCut:y,supplyActionsPerTool:supplyActions,supplyLaborSec,
    wearPerTool,finalActionsPerNetTool,toolsPerFinalAction,replacementLaborPerActionSec,
    netSavedPerActionSec,netSavedPerPlotYearSec:netSavedPerActionSec*2,
    minEta,minCoverage:(minEta-etaNo)/(etaFull-etaNo)};
}
const toolByYield=Object.fromEntries(woodYields.map(y=>[y,Object.fromEntries(Object.entries(toolSupply(y)).map(([k,v])=>[k,r3(v)]))]));
const toolSupplyMid=toolSupply(woodYieldMid);
const toolSupplyWorst=toolSupply(woodYieldMin);

const capital={
  mine:defs.mine.cost,blacksmith:defs.blacksmith.cost,
  totalWood:(defs.mine.cost?.wood||0)+(defs.blacksmith.cost?.wood||0),
  totalStone:(defs.mine.cost?.stone||0)+(defs.blacksmith.cost?.stone||0),
  tiles:(defs.mine.w||2)*(defs.mine.d||2)+(defs.blacksmith.w||2)*(defs.blacksmith.d||2),
};
const noToolPlotsPerWorker=harvestWindow*fc.travelFactor/(baseWork/etaNo);
const fullToolPlotsPerWorker=harvestWindow*fc.travelFactor/(baseWork/etaFull);
const farmCapacity=[1,2,3,5,10,20].map(L=>({workers:L,noToolPlots:r2(L*noToolPlotsPerWorker),fullToolPlots:r2(L*fullToolPlotsPerWorker),extraPlots:r2(L*(fullToolPlotsPerWorker-noToolPlotsPerWorker))}));
const foodNeedPlotsPerPop=(GRAIN_PROCESS.annualFoodPerPop||8.01)/(sim.cropDefinitions?.barley?.yield||6);

// ---- processing: batch economics, throughput, land, labor and gate ----
const mill=defs.mill.recipe, bakery=defs.bakery.recipe, woodcutter=defs.woodcutter.recipe;
const grainBatch=mill.inputs.grain; // 6
const flourBatch=mill.outputs.flour; // 6
const flourPerBreadBatch=bakery.inputs.flour; // 2
const breadBatch=bakery.outputs.bread; // 3
const firewoodPerBreadBatch=bakery.inputs.firewood; // 1
const breadBatches=flourBatch/flourPerBreadBatch; // 3
const breadOutput=breadBatch*breadBatches; // 9
const extraFood=breadOutput-grainBatch; // 3
const millCycle=GRAIN_PROCESS.waterCycle; // 5
const bakeryCycle=6; // p2.jobs.bakery has no cycle override -> workInterval=6s at normal mood
const woodcutterCycle=baseWork/etaFull; // tool-speed job, full tools
const firewoodBatches=breadBatches*firewoodPerBreadBatch/(woodcutter.outputs.firewood||4);
const millSec=millCycle;
const bakerySec=breadBatches*bakeryCycle;
const woodcutterSec=firewoodBatches*woodcutterCycle;
const stationLaborSec=millSec+bakerySec+woodcutterSec;
const woodUsed=firewoodBatches*(woodcutter.inputs.wood||2);
const millBatchesPerYear=yearSec/millCycle;
const bakeryBatchesPerYear=yearSec/bakeryCycle;
const maxBakeriesPerMill=(millBatchesPerYear*flourBatch)/(bakeryBatchesPerYear*flourPerBreadBatch);
const extraFoodPerBakeryYear=bakeryBatchesPerYear*(breadBatch-flourPerBreadBatch); // each 2 flour gives net +1 food
const bakeryTiles=(defs.bakery.w||3)*(defs.bakery.d||3);
const millTiles=(defs.mill.w||2)*(defs.mill.d||2);
const landPerBakeryTiles=bakeryTiles+millTiles/maxBakeriesPerMill;
const landPerExtraFoodTile=landPerBakeryTiles/extraFoodPerBakeryYear;
const directFarmLaborPerFoodSec=(2*fullSec)/(sim.cropDefinitions?.barley?.yield||6);
const gatherRecipe=defs.gather.recipe?.outputs?.food||3;
const directGatherLaborPerFoodSec=fullSec/gatherRecipe;
const noToolDirectFarmLaborPerFoodSec=(2*noToolSec)/(sim.cropDefinitions?.barley?.yield||6);
const noToolGatherLaborPerFoodSec=noToolSec/gatherRecipe;

// Forage shared quota on the real fresh map (from runtime trees/grid).
const trees=sim.treeRecords||[]; const byCell=new Map();
for(const t of trees){const cell=t.cell??(t.cellKey??null);byCell.set(cell,(byCell.get(cell)||0)+1);}
const perTree=0.75,perCell=2;
const seasonQuota=[...byCell.values()].reduce((n,c)=>n+Math.min(c*perTree,perCell),0);
const annualForageQuota=seasonQuota*4;
const gatherWorkerAnnualFull=yearSec/fullSec*gatherRecipe;

// Gate on ready-grain stock (grain-only illustration).
const gateRows=[5,8,10,20,50,100].map(P=>{
  const target=Math.max(48,Math.ceil(P*6));
  const reserve=Math.max(GRAIN_PROCESS.reserveFloor,P*GRAIN_PROCESS.annualFoodPerPop*GRAIN_PROCESS.reserveSeasons);
  return {pop:P,targetGrain:target,reserveGrain:r2(reserve),activeBandGrain:r2(target-reserve),
    activeBandPctOfAnnualDemand:r2(100*(target-reserve)/(P*GRAIN_PROCESS.annualFoodPerPop)),
    activeRatioOfReserveToTarget:r2(reserve/target)};
});

// ---- storage: capacity and break-even ----
const depotCap=api.observe().storage.cap; // 270
const granaryCap=defs.granary.storageCapacity||120;
const granaryCost=defs.granary.cost||{wood:20};
const granaryTiles=(defs.granary.w||2)*(defs.granary.d||2);
const capacityRows=[5,10,20,50,100,200].map(P=>({
  pop:P,demandPerYear:r2(P*GRAIN_PROCESS.annualFoodPerPop),
  depotYears:r2(depotCap/(P*GRAIN_PROCESS.annualFoodPerPop)),
  granaryYearsAdded:r2(granaryCap/(P*GRAIN_PROCESS.annualFoodPerPop)),
  depotPlusOneGranaryYears:r2((depotCap+granaryCap)/(P*GRAIN_PROCESS.annualFoodPerPop)),
}));

// ---- roads: per-tile travel time saving and payback ----
const roadWoodPerTile=2,roadBuildSec=1.5,roadSpeedMult=1.35;
const normalSpeed=1.35,slowSpeed=1.15;
const savedNormalSec=1/normalSpeed-1/(normalSpeed*roadSpeedMult);
const savedSlowSec=1/slowSpeed-1/(slowSpeed*roadSpeedMult);
const woodLaborPerWoodSec=baseWork/woodYieldMid;
const roadTileLaborSec=roadBuildSec+roadWoodPerTile*woodLaborPerWoodSec;
const breakEvenTraversalsPerYearNoLand=roadTileLaborSec/savedNormalSec;
const fieldOpportunitySecPerTileYear=(sim.cropDefinitions?.barley?.yield||6)*directFarmLaborPerFoodSec; // replacing 1 field tile-year: 6 food × 2 s/food at full tools
const breakEvenTraversalsPerYearWithLand=(roadTileLaborSec+fieldOpportunitySecPerTileYear)/savedNormalSec;

const out={
  kind:'economic-design-model-not-golden',
  note:'Derived from runtime definitions and source constants; not a regression gate. Station-time figures exclude hauling unless stated; live scenarios add real travel/capital costs.',
  runtime:{seed:11,yearSec,seasonLength,harvestWindow,travelFactor:fc.travelFactor,baseWorkSec:baseWork,etaNo,etaFull,warehouse:{depotCap,granaryCap,granaryCost,granaryTiles},foodPerPopYear:GRAIN_PROCESS.annualFoodPerPop},
  tools:{
    speed:{etaNo,etaFull,baseWorkSec:baseWork,noToolActionSec:r3(noToolSec),fullToolActionSec:r3(fullSec),grossSavedPerActionSec:r3(grossSavedActionSec),grossSavedPerPlotYearSec:r3(grossSavedActionSec*2)},
    supplyByWoodYield:toolByYield,
    supplyMid:{woodYieldMid:r3(woodYieldMid),...Object.fromEntries(Object.entries(toolSupplyMid).map(([k,v])=>[k,r3(v)]))},
    supplyWorstCase:{woodYieldMin,...Object.fromEntries(Object.entries(toolSupplyWorst).map(([k,v])=>[k,r3(v)]))},
    capital,noToolPlotsPerWorker:r3(noToolPlotsPerWorker),fullToolPlotsPerWorker:r3(fullToolPlotsPerWorker),
    farmCapacity,foodNeedPlotsPerPop:r3(foodNeedPlotsPerPop),
    conditions:[
      'coverage η must be at least ~0.69 (coverage ≈11%–12%) before tool replacement labor is paid back even in station time only',
      'saved action time must be converted into extra harvest/output or freed labor used elsewhere; when workers are idle or walking dominates, tools change no output',
      'the 45 wood + 20 stone mine/blacksmith chain and the tool-production labor must be affordable from food/labor surplus; otherwise the build-up itself causes a food/health dip'
    ]
  },
  processing:{
    batch:{grainBatch,flourBatch,breadBatches,breadOutput,extraFood,firewoodUsed:breadBatches*firewoodPerBreadBatch,
      woodUsed:r2(woodUsed),millSec,bakerySec,woodcutterSec,stationLaborSec:r2(stationLaborSec),
      stationLaborPerExtraFoodSec:r2(stationLaborSec/extraFood),woodPerExtraFood:r2(woodUsed/extraFood),
      millToBakeryCapacityRatio:r2(maxBakeriesPerMill)},
    throughputYear:{millBatchesPerYear:r2(millBatchesPerYear),bakeryBatchesPerYear:r2(bakeryBatchesPerYear),
      maxBakeriesPerMill:r2(maxBakeriesPerMill),extraFoodPerBakeryYear:r2(extraFoodPerBakeryYear),
      bakeryTiles,millTiles,landPerBakeryTiles:r2(landPerBakeryTiles),landPerExtraFoodTile:r3(landPerExtraFoodTile),
      fieldLandPerFoodTile:r3(1/(sim.cropDefinitions?.barley?.yield||6)),landRatioVsField:r3(landPerExtraFoodTile*(sim.cropDefinitions?.barley?.yield||6))},
    alternatives:{directFarmLaborPerFoodSec:r3(directFarmLaborPerFoodSec),directGatherLaborPerFoodSec:r3(directGatherLaborPerFoodSec),
      noToolDirectFarmLaborPerFoodSec:r3(noToolDirectFarmLaborPerFoodSec),noToolGatherLaborPerFoodSec:r3(noToolGatherLaborPerFoodSec),
      stationLaborMultipleVsFarm:r3((stationLaborSec/extraFood)/directFarmLaborPerFoodSec)},
    forage:{perTreeSeasonYield:perTree,perCellSeasonYield:perCell,forestCellsWithTrees:byCell.size,treeCount:trees.length,
      freshMapSeasonQuota:r2(seasonQuota),freshMapAnnualQuota:r2(annualForageQuota),
      oneGatherWorkerFullToolAnnualFood:r2(gatherWorkerAnnualFull)},
    gate:{targetFormula:'max(48, ceil(6*pop))',reserveFormula:'max(12, pop*8.01*0.5)',millableFormula:'min(grain, totalReadyFood-reserve)',rows:gateRows},
    conditions:[
      'only starts when ready grain (grain+bread) is below target max(48,6*pop), total ready food is above reserve max(12,4.005*pop), and grain is millable; at pop>=8 the grain-only band is roughly (4.005P,6P)',
      'needs a bakery + flour + firewood above winter reserve; without woodcutter/wood surplus the bakery stalls even when grain is low',
      'per extra food it costs ~9.17 station-seconds, ~0.5 wood, slightly more land than a field at full utilization, and extra hauling; direct farm/gather costs ~2 station-seconds/food with tools',
      'bread currently has no separate utility over grain, so a village that already keeps >0.75 year of ready grain never runs processing'
    ]
  },
  storage:{
    depotCap,granaryCap,granaryCost,granaryTiles,
    capacityRows,
    overflowNote:'Full-storage food is not destroyed: delivery stays as a ground lot and can be hauled later. Thus capacity has zero spoilage value; it matters through hauling congestion/unblocking work and local distance.',
    conditions:[
      'capacity binds only when harvest arrivals push stored food against depotCap (or block deliveries long enough to consume worker trips / slow harvest)',
      'granary is positive when avoided ground-lot congestion / extra harvested food exceeds 20 wood + 4 tiles + construction/hauling labor',
      'when peak utilization stays well under 100% (fresh 5 pop starts with 270 cap and peaks low), building a granary is pure wood/labor cost'
    ]
  },
  roads:{
    tileWood:roadWoodPerTile,tileBuildSec:roadBuildSec,roadSpeedMult,normalSpeed,slowSpeed,
    timeSavedPerTraversalSec:{normal:r3(savedNormalSec),slowReturn:r3(savedSlowSec)},
    tileLaborSecNoLand:r3(roadTileLaborSec),fieldOpportunitySecPerTileYear:r3(fieldOpportunitySecPerTileYear),
    breakEvenTraversalsPerYearNoLand:r2(breakEvenTraversalsPerYearNoLand),
    breakEvenTraversalsPerYearWithFieldOpportunity:r2(breakEvenTraversalsPerYearWithLand),
    conditions:[
      'each road tile costs 2 wood + 1.5 build seconds + land opportunity; each traversal crossing it saves ~0.19s (normal) / ~0.23s (slow return)',
      'pays back only when the same tile is crossed repeatedly (roughly >22 traversals/year per tile ignoring land, >80 if replacing an arable field; the exact land value depends on how food-constrained the map is)',
      'roads improve labor time/output only when travel is on the critical path (long field haul or tight harvest window); compact villages with idle labor gain ~nothing'
    ]
  }
};

const json=JSON.stringify(out,null,2)+'\n';
if(args.out){fs.mkdirSync(new URL('./fixtures/industry-economics/',import.meta.url),{recursive:true});fs.writeFileSync(new URL('./fixtures/industry-economics/model.json',import.meta.url),json);}
else console.log(json);
