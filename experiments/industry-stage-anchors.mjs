// Read-only design model + optional explicitly partial legal GameAPI simulation.
// Run from any cwd after node build.mjs: node experiments/industry-stage-anchors.mjs [--live]
// This research never changes src/, initial inventory, map instances, or golden.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {execFileSync} from 'node:child_process';
const src=name=>fs.readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
const number=(name,re)=>{const m=src(name).match(re);assert.ok(m, name+' '+re);return Number(m[1]);};
const r=x=>Math.round(x*1000)/1000;
const {sim}=bootGame(719);
const defs=sim.buildingDefs,cal=sim.p2.farmCalendar,base=cal.baseSec;
const eta=number('12-p2-tools.js',/const P2_NO_TOOL_MULT=([.\d]+);/);
const wear=number('12-p2-tools.js',/const P2_TOOL_WEAR_LIMIT=([.\d]+);/);
const rockBatch=number('00-scene.js',/const SURFACE_STONE=([.\d]+);/);
const pitPerCell=number('12b-stone.js',/const PIT_PER_CELL=([.\d]+);/);
const oak=number('00-scene.js',/oak:\{[^\n]*lumberYield:(\d+)/);
const pine=number('00-scene.js',/pine:\{[^\n]*lumberYield:(\d+)/);
const year=cal.seasonLength*4;
const gatherY=defs.gather.recipe.outputs.food, toolRecipe=defs.blacksmith.recipe.inputs;
const sourceTree=execFileSync('git',['rev-parse','HEAD:src'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const initial={wood:sim.resources.wood,stone:sim.resources.stone,tools:sim.resources.tools,food:sim.resources.food,firewood:sim.resources.firewood,pop:sim.villagers.length,plots:sim.buildings.filter(b=>b.type==='plot').length};
const forage=JSON.parse(JSON.stringify(sim.scenario.policies.forage));
const original={baseSec:base,bareSec:r(base/eta),oakWood:oak,pineWood:pine,manualTreeClear:{wood:2,sec:3.2},rock:{stone:rockBatch,bareSec:24,fullSec:12},pit:{stone:defs.stonePit.recipe.outputs.stone,perCell:pitPerCell,bareSec:24,fullSec:12},gather:gatherY,forage,forestReserve:sim.p2.forestry.reserve,forestRegrowSec:sim.p2.forestry.regrow,plantBaseSec:base,wear:{toolPoints:wear,ordinary:1,surfacePerOldCell:20,pit:4},yearSec:year,foodPerPopYear:8.01,construction:{plotWorkSec:1/.3,buildingWorkSec:1/.035},initial,crops:Object.fromEntries(Object.entries(sim.cropDefinitions).map(([k,v])=>[k,{yield:v.yield,maturity:v.maturity,growth:v.growth}]))};
const costs=Object.fromEntries(Object.entries(defs).map(([k,d])=>[k,{wood:d.cost?.wood||0,stone:d.cost?.stone||0,land:d.w*d.d,jobs:d.jobs||0}]));
const demand=initial.pop*original.foodPerPopYear;
const bareOld=base/eta,oldWoodSec=bareOld/oak;
function chain(c,bare,woodSec,stoneSec,startWood){
 const materialWood=c.mine.wood+c.blacksmith.wood+toolRecipe.wood;
 const materialStone=c.mine.stone+c.blacksmith.stone;
 const afterSurvivalWood=startWood-c.gather.wood-c.woodcutter.wood;
 const acquiredWood=Math.max(0,materialWood-afterSurvivalWood);
 const construction=2*original.construction.buildingWorkSec; // 2 actual structures
 return {materialWood,materialStone,startingWoodAfterGatherAndCutter:afterSurvivalWood,newWoodNeeded:acquiredWood,
  acquisitionWoodSec:r(acquiredWood*woodSec),acquisitionStoneSec:r(materialStone*stoneSec),oreAndSmithSec:r((toolRecipe.ore+1)*bare),constructionSec:r(construction),
  lowerBoundIncrementalSec:r(acquiredWood*woodSec+materialStone*stoneSec+(toolRecipe.ore+1)*bare+construction),
  mineAndSmithLand:c.mine.land+c.blacksmith.land,note:'after paying gather + woodcutter, excluding their own construction, planting, hauling, path/access, other orders or food labor'};
}
function candidate(name,bare){
 const full=bare*eta,woodScale=oldWoodSec/bare,stoneScale=Math.min(.5,(24/rockBatch)/bare);
 const c=Object.fromEntries(Object.entries(costs).map(([k,v])=>[k,{...v,wood:Math.ceil(v.wood*woodScale-1e-9),stone:Math.ceil(v.stone*stoneScale-1e-9)}]));
 c.plot.wood=1;c.gather.jobs=2;
 const startWood=Math.ceil(initial.wood*woodScale);
 // Only raw resource anchor changes. Existing crop sow/harvest and mine/smith rhythm
 // are held constant to identify which path actually gives agriculture an advantage.
 const annualBarley=original.crops.barley.yield;
 const farmSec=2*bareOld,annualSaving=annualBarley*bare-farmSec,fieldCapital=bare+original.construction.plotWorkSec;
 const toolNetWear=wear-(toolRecipe.ore+1+toolRecipe.wood);
 const toolLabor=base*(toolRecipe.ore+1)+full*toolRecipe.wood+base*toolRecipe.wood; // ore+smith+tree cut AND replace tree
 const maintenance=toolLabor/toolNetWear;
 return {name,anchor:{bareSec:r(bare),fullSec:r(full),eachResourceUnit:1,wearPerSurfaceEntity:1,wearPerPitBatch:4},woodCostScale:r(woodScale),stoneCostScale:r(stoneScale),initialCandidate:{wood:startWood,food:initial.food,stone:0,tools:0,firewood:initial.firewood,starterBeds:[3,0]},
  proposedCosts:c,annualFood:{neededFor5:r(demand),singleGatherUpperBound:r(year/bare),twoGatherUpperBound:r(2*year/bare),workSecFor5:r(demand*bare),shareOfFiveLaborPct:r(demand*bare/(year*initial.pop)*100),ignores:'commute, delivery, mood, seasons, quota; not a promise of sufficiency'},
  farm:{perBarley:annualBarley,sowAndHarvestSec:r(farmSec),noToolsSecPerFood:r(farmSec/annualBarley),gatherToFarmLaborAdvantage:r(bare/(farmSec/annualBarley)),fieldWood:1,fieldCapitalSec:r(fieldCapital),annualStationSavings:r(annualSaving),stationPaybackYears:annualSaving>0?r(fieldCapital/annualSaving):null,ifCropCycleAlsoChangedPaybackYears:r(fieldCapital/(annualBarley*bare-2*bare)),note:'not accounting for season loss, walk, transport, occupied land or unneeded output'},
  forageCandidate:{treePerSeason:.5,cellPerSeason:1,annualFoodByTreeCount:[2,4,4],averageIfUniform1to3:r(10/3),barleyLandGainAverage:r(annualBarley/(10/3)),barleyLandGainDense:r(annualBarley/4)},
  roadCostCandidate:{road:Math.ceil(2*woodScale-1e-9),bridge:Math.ceil(6*woodScale-1e-9),note:'existing refund max(1,floor(cost/2)) can become full refund; calibrate with road/bridge labor and actual uses separately'},
  woodcutterCandidate:{wood:1,firewood:8,baseSec:12,note:'old oak4 wood supports two 2→4 fuel batches; preserves tree-to-heat and full-time processing quantities; separate trial, not a rule change'},
  tool:{recipe:toolRecipe,netExternalWearPoints:toolNetWear,supplyLaborSecIncludingTreeReplacement:r(toolLabor),replacementSecPerExternalPoint:r(maintenance),basicGrossSaving:r(bare-full),basicNetSavingAtWear1:r(bare-full-maintenance),surfaceNetSavingIfWear4:r(bare-full-4*maintenance),surfaceNetSavingIfWear20:r(bare-full-20*maintenance),pitNetSavingAt4:r(12-4*maintenance),note:'steady capital, ore/smith6s, planting6s, no transport or initial costs. Current ore has no depletion ledger; pit and surface are finite.'},
  firstTool:chain(c,bareOld,bare,bare,startWood)};
}
const light=candidate('light',3.2),heavy=candidate('heavy',bareOld);
const maps=[];
function scoreSites(h,n=64){
 const {api,sim}=h;
 return api.sites('gather',n).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x,z),quota:sim.forageRangeStats({type:'gather',x,z,rot},new Set(sim.footprintCells('gather',x,z,rot)))}))
 .sort((a,b)=>b.quota.seasonCapacity-a.quota.seasonCapacity||a.d-b.d||a.x-b.x||a.z-b.z||a.rot-b.rot);
}
for(const seed of [3,11,19,37,719]){
 const h=bootGame(seed),s=h.sim,forester=s.buildings.find(b=>b.type==='lumber');
 const trees=s.treeRecords.filter(t=>!s.removedTrees.has(t.id)&&!s.grid[t.cell].build&&!s.grid[t.cell].road);
 const cells=new Set(trees.map(t=>t.cell));
 const liveRock=s.grid.filter(t=>t.type==='rock'&&!t.build&&!t.road).length;
 const mature=s.forestMatureIn(forester),site=scoreSites(h)[0];
 maps.push({seed,currentLivingTreeCount:trees.length,currentForestCells:cells.size,currentSurfaceRockCells:liveRock,currentSurfaceStone:liveRock*rockBatch,
  proposedSurfaceTotalBounds:[liveRock,3*liveRock],heavyFirstToolStoneNeed:heavy.firstTool.materialStone,
  nearStarterForesterMature:mature,nearStarterUniformCountEstimate:r(mature*2/3),approxCurrentForestTokenCutsPerYear:r(mature*year/original.forestRegrowSec),starterReserve:original.forestReserve,
  starterForage:s.forageRangeStats(forester),bestAmongFirst64ActualGatherSites:site,actualMineSite:h.api.sites('mine',1)[0]??null});
}
const model={kind:'experimental-stage-anchors-not-golden',designBasis:'ca3e50a7292f515d65eadba665f49ab58a078c2d',sourceTree,units:'game seconds, person-seconds for direct work; no market equivalence assumed',original:{...original,costs,roads:{road:2,bridge:6,refund:'max(1,floor(cost/2))'},tradeQuotes:[...src('23-trade.js').matchAll(/id: '([^']+)', fromKey: '([^']+)', fromCost: (\d+), toKey: '([^']+)', toAmount: (\d+), maxBatches: (\d+)/g)].map(m=>({id:m[1],from:m[2],fromCost:Number(m[3]),to:m[4],toAmount:Number(m[5]),maxBatches:Number(m[6])})),firstTool:chain(costs,bareOld,oldWoodSec,24/rockBatch,initial.wood)},candidates:[light,heavy],maps,
 limitations:['map 1–3 bounds use actual remaining rock cells, not new generated entities; near-hut tree estimate uses 2/3 of current count and is not a measured new map','one-time surface clearing and underground finite stock differ from seasonal renewable gathering and managed regrowth','existing starting fields already produce up to 54 grain/year; starter 3 or 0 tests are explicit alternate starts','prices and starting inventories proposed only; no production source or saved values changed']};
if(process.argv.includes('--live')){
 // Partial experiment: current native terrain, current starting inventory, current
 // timber/stone/processing rules. Compare the H forage subset, not the full H model.
 const observations=[];
 for(const seed of [11,37])for(const mode of ['current','heavy-gather-only']){
  const revised=mode!=='current',ledger=makeLaborLedger(),h=bootGame(seed,{ledger,...(revised?{variantPatch:s=>{s.policies.forage={perTreeSeasonYield:.5,perCellSeasonYield:1};}}:{})}),{api,sim}=h;
  const initialWood=sim.resources.wood;
  if(revised){sim.buildingDefs.gather.recipe.outputs.food=1;sim.buildingDefs.gather.jobs=2;sim.buildingDefs.gather.cost.wood=heavy.proposedCosts.gather.wood;}
  const plots=sim.buildings.filter(b=>b.type==='plot').slice();
  const actions=[];
  for(const p of plots.slice(3)){const a={type:'demolish',buildingId:p.id};assert.ok(api.execute(a).ok);actions.push(a);}
  assert.equal(sim.buildings.filter(b=>b.type==='plot').length,3);
  const site=scoreSites(h,96)[0];assert.ok(site);
  const a={type:'build',building:'gather',x:site.x,z:site.z,rot:site.rot};
  assert.ok(api.execute(a).ok);actions.push(a);
  for(let i=0;i<4;i++)assert.ok(api.advance(90).ok);
  const report=ledger.result(),periods=report.periods;
  const result={seed,mode,actions,initialWood,site,seconds:report.years[0].seconds,finalPopulation:sim.villagers.length,finalFood:r(sim.resources.food),finalHealth:r(sim.resources.health),finalWood:r(sim.resources.wood),deliveries:JSON.parse(JSON.stringify(sim.deliveries)),
   periods:periods.map(p=>({season:p.season,foodMin:r(p.minFood),healthMin:r(p.minHealth),foodConsumed:r(p.consumed.daily||0),foodShortfallSec:r(p.foodShortfallSeconds),heatShortfallSec:r(p.heatShortfallSeconds),gather:p.byRole.gather??null,produce:p.commodityProduction,delivered:p.commodityDelivered,allLabor:p.counts,closed:r(p.populationClosure),legacyRecipeOracleMismatches:p.recipeFailures}))};
  observations.push(result);
 }
 model.partialLive={scope:'4 legal one-year runs with same current map/initial inventory; six starter fields demolished through GameAPI, H changes only gather capacity, cost, batch and forage quota; old oracle may report expected gather recipe mismatches with changed batch; not a full H launch nor new map simulation',observations};
}
console.log(JSON.stringify(model,null,2));
