// HISTORICAL ARCHIVE: V1→V2 material unit-price migration research, separated from
// current live price contracts and default test gates on 2027-01-02. Kept for provenance only.
// Research only: read the current built runtime, never mutate a live game or save.
// Run node build.mjs && node experiments/material-price-model.mjs
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';

// Measure the permanent material price namespace, not a fresh-world one-time camp entitlement.
const {sim,api}=bootGame(11,{historicalFrontierFixture:true});
const defs=sim.buildingDefs;
const legacyCosts=sim.p2.materialPrices?.legacy??Object.fromEntries(Object.entries(defs).map(([type,d])=>[type,d.cost]));
const activeMaterialVersion=sim.p2.materialPrices?.version??1;
const observation=api.observe();
const liveRules={
 toolMultiplierAtZero:sim.p2.tools.mult(),toolStock:sim.resources.tools,
 annualFoodPerPerson:observation.needs.annualFoodDemand/observation.population.count,
 crops:Object.fromEntries(Object.entries(sim.cropDefinitions).map(([k,v])=>[k,v.yield])),
 forage:sim.foragePolicy(),gatherBatch:defs.gather.recipe.outputs.food,
 fisherBatchMax:defs.fisher.recipe.outputs.food,
};
assert.equal(liveRules.toolStock,0,'first-material model requires zero tools');
assert.ok(liveRules.toolMultiplierAtZero>0&&liveRules.toolMultiplierAtZero<=1);

const round=n=>Math.round(n*100)/100;
const H={
 gather:{wood:3},lumber:{wood:4},woodcutter:{wood:4},plot:{wood:1},
 mine:{wood:5,stone:5},blacksmith:{wood:7,stone:5},stonePit:{wood:7},
 house:{wood:7},granary:{wood:5},
};
// These are candidate economic decisions, not a new runtime price registry.
// Legacy farm is a 3x3 plot alias: if still purchasable, all 9 cells pay.
const special={
 hall:{},farm:{wood:9},stoneHouse:{wood:7,stone:8},
};
const upgrade={house:{stone:8},granary:{stone:5}};
function quote(type,d){
 if(Object.hasOwn(H,type))return {...H[type]};
 if(Object.hasOwn(special,type))return {...special[type]};
 const c=d.cost||{}, result={};
 for(const k of Object.keys(c))assert.ok(['wood','stone'].includes(k),'new unmapped material '+k);
 if(c.wood>0)result.wood=Math.ceil(c.wood/4);
 if(c.stone>0)result.stone=Math.ceil(c.stone/2);
 return result;
}
const expected='bakery barn blacksmith dorm farm fisher gather granary hall house hunter lumber market mill mine plot school stoneHouse stonePit tailor tradingPost watch woodcutter'.split(' ');
assert.deepEqual(Object.keys(defs).sort(),expected);
const costs=Object.fromEntries(expected.map(k=>[k,quote(k,{cost:legacyCosts[k]})]));
if(activeMaterialVersion===2)for(const k of expected)assert.deepEqual({...defs[k].cost},costs[k],k+' live D vs approved research price');
assert.equal(costs.farm.wood,9*costs.plot.wood);
assert.equal(costs.stoneHouse.wood,costs.house.wood);
assert.equal(costs.stoneHouse.stone,upgrade.house.stone);
// Baseline H actual: full-tool 6 s ordinary natural resource, bare 6/.65.
// The recent D food strength candidate uses 0.6; report both sensitivities.
const rates={
 old:{woodFull:6/4,woodBare:6/.65/4,stoneSurfaceFull:12/5,stoneSurfaceBare:24/5,stonePitFull:12,stonePitBare:24},
 H:{woodFull:6,woodBare:6/.65,stoneSurfaceFull:6,stoneSurfaceBare:6/.65,stonePitFull:12,stonePitBare:24},
 D:{woodFull:6,woodBare:6/.6,stoneSurfaceFull:6,stoneSurfaceBare:6/.6,stonePitFull:12,stonePitBare:24},
 liveEta:{woodFull:6,woodBare:6/liveRules.toolMultiplierAtZero,stoneSurfaceFull:6,stoneSurfaceBare:6/liveRules.toolMultiplierAtZero,stonePitFull:12,stonePitBare:24},
 sustainable:{woodFull:12,woodBare:6/.6+6,stoneSurfaceFull:6,stoneSurfaceBare:6/.6,stonePitFull:12,stonePitBare:24}
};
function materials(c,phase,tool,stoneMode='Surface'){
 const r=rates[phase],suffix=tool==='full'?'Full':'Bare';
 return round((c.wood||0)*r['wood'+suffix]+(c.stone||0)*r['stone'+stoneMode+suffix]);
}
const rows=expected.map(k=>{
 const d=defs[k],c=costs[k],labor={legacyFull:materials(legacyCosts[k],'old','full'),HFull:materials(c,'H','full'),HBare:materials(c,'H','bare'),DBare:materials(c,'D','bare'),currentEtaBare:materials(c,'liveEta','bare'),sustainableFull:materials(c,'sustainable','full','Pit')};
 return {type:k,label:d.label,old:legacyCosts[k],candidate:c,live:d.cost,tiles:d.w*d.d,jobs:d.jobs,bedCount:d.beds??null,storage:d.storageCapacity??null,labor,materialsPerTile:round(((c.wood||0)+(c.stone||0))/(d.w*d.d))};
});
const trade=[
 ['wood','stone',3,1,8],['stone','wood',4,1,8],['food','wood',8,1,6],['food','stone',6,1,6],
 ['leather','food',2,12,4],['tools','food',1,14,3],['clothes','food',2,18,3],
 ['leather','clothes',3,1,2],['ore','tools',4,1,2],
];
// Potential is an admissible arithmetic witness, NOT market equilibrium/price claim.
const potential={wood:8,stone:6,food:1,leather:6,tools:14,clothes:9,ore:4,firewood:1};
const tradeChecks=trade.map(([from,to,input,output,maxBatches])=>{
 const slack=input*potential[from]-output*potential[to];
 assert.ok(slack>=0,'value-increasing trade '+from+' -> '+to);
 return {from,to,input,output,maxBatches,slack};
});
function recipeSlack(inputs,outputs){
 const value=items=>Object.entries(items).reduce((s,[k,n])=>s+potential[k]*n,0);
 return value(inputs)-value(outputs);
}
assert.ok(recipeSlack({ore:2,wood:1},{tools:1})>=0);
assert.ok(recipeSlack({wood:1},{firewood:8})>=0);
assert.ok(recipeSlack({leather:2},{clothes:1})>=0);
const road={old:{road:2,bridge:6},candidate:{road:1,bridge:2}};
const completedRefund=(paid,fraction)=>Math.floor(paid*fraction);
for(const c of Object.values(costs))assert.ok(completedRefund(c.wood||0,.35)<= (c.wood||0));
for(const n of Object.values(road.candidate))assert.ok(completedRefund(n,.5)<n);
const horizon={
 forestAnnualLogsPerOak:360/(6*90),forestAnnualLogsPerPine:360/(4*90),
 forestOakYearsForHouse:7/(360/(6*90)),forestPineYearsForHouse:7/(360/(4*90)),
 housingUpgrade:{newHouseSustainableLabor:materials(costs.house,'sustainable','full','Pit'),upgradeSustainableLabor:materials(upgrade.house,'sustainable','full','Pit'),newBeds:3,upgradeBeds:2,avoidedTiles:4,winterFuelNewOccupiedHouse:3.24,winterFuelUpgradeIncrement:0},
 granaryUpgrade:{newGranarySustainableLabor:materials(costs.granary,'sustainable','full','Pit'),upgradeSustainableLabor:materials(upgrade.granary,'sustainable','full','Pit'),newCapacity:120,upgradeCapacity:60,avoidedTiles:4},
 toolCapital:{wood:12,stone:10,firstToolInputs:{wood:1,ore:2},
  surfaceFull:materials({wood:12,stone:10},'H','full'),
  sustainableFull:materials({wood:12,stone:10},'sustainable','full','Pit'),
  directToolFull:24,steadyToolFull:30,netWearPoints:36,steadyOrdinarySavingSeconds:round(6/.65-6-30/36)},
};
console.log(JSON.stringify({kind:'material-price-candidate-not-runtime',activeMaterialVersion,liveRules,rates,rows,upgrade,road,trade:tradeChecks,potential,horizon,recipes:{
 live: Object.fromEntries(expected.filter(k=>defs[k].recipe).map(k=>[k,defs[k].recipe])),
 candidate:{lumber:{wood:1},gather:{food:1},woodcutter:{inputs:{wood:1},outputs:{firewood:8},baseSeconds:12},surfaceRock:{stonePerEntity:1,wear:1}},
 retainedSmithBuffer:sim.p2.buildingBuffers.blacksmith,
 candidateWoodcutterBuffer:{key:'wood',batch:1,capacity:6,outputWait:2,label:'木材'},
},checks:'23 live identities, 3x3 price, 2 upgrade identities, 9 no-increasing-potential trade edges, 3 native production conversions, 23 building / 2 road refund bounds'},null,2));
