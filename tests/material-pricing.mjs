// Transaction-level fixture; not a zero-resource gameplay claim.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const seed=37, clone=o=>JSON.parse(JSON.stringify(o));
const approved={mill:{wood:5,stone:4},granary:{wood:5},plot:{wood:1},house:{wood:7},stoneHouse:{wood:7,stone:8},farm:{wood:9},lumber:{wood:4},woodcutter:{wood:4},gather:{wood:3},watch:{wood:9,stone:5},hall:{},barn:{wood:8,stone:5},market:{wood:7,stone:3},tradingPost:{wood:9,stone:8},mine:{wood:5,stone:5},blacksmith:{wood:7,stone:5},stonePit:{wood:7},hunter:{wood:4},fisher:{wood:3},tailor:{wood:7},bakery:{wood:8,stone:6},school:{wood:8,stone:5},dorm:{wood:5}};
let passed=0;
function check(label,fn){fn();console.log('PASS MP'+(++passed)+' '+label)}
function flatSites(game,type){
 const {sim,api}=game;
 return api.sites(type,sim.grid.length).filter(([x,z])=>sim.footprintCells(type,x,z,0).every(t=>t?.type==='grass')).sort((a,b)=>Math.hypot(...a)-Math.hypot(...b));
}
function placeSeed(game,type){
 const [x,z]=flatSites(game,type)[0];game.sim.seedBuild(type,x,z);return game.sim.buildings.at(-1);
}
check('all new prices and old native price namespace stay separate',()=>{
 const {sim,api}=bootGame(seed,{historicalFrontierFixture:true});
 assert.equal(sim.p2.materialPrices.version,2);
 assert.deepEqual(clone(Object.fromEntries(Object.entries(sim.buildingDefs).map(([k,d])=>[k,d.cost]))),approved);
 const row=api.legalActions({types:['build'],sites:false}).actions.find(r=>r.building==='house');
 assert.deepEqual(clone(row.cost),{wood:7});
 assert.equal(sim.buildingDefs.farm.cost.wood,9*sim.buildingDefs.plot.cost.wood);
 const historical=bootGame(seed,{legacyMaterialFixture:true}).sim;assert.equal(historical.materialVersion,1);historical.save();const legacy=JSON.parse(historical.savedRaw);delete legacy.world.materialVersion;
 const old=bootGame(seed,{nativeRaw:JSON.stringify(legacy)});
 assert.equal(old.sim.p2.materialPrices.version,1);
 assert.deepEqual(clone(old.sim.buildingDefs.house.cost),{wood:25});
 assert.deepEqual(clone(old.sim.buildingDefs.plot.cost),{});
 assert.equal(old.sim.resources.wood,legacy.resources.wood);
});
check('paid plot area reserves each wood and rejects third cell on two-wood budget',()=>{
 const game=bootGame(seed,{historicalFrontierFixture:true}),{sim,api}=game;sim.resources.wood=2;
 const cells=flatSites(game,'plot').slice(0,3).map(([x,z])=>({x,z}));
 const r=api.execute({type:'buildArea',building:'plot',cells,rot:0});
 assert.ok(r.ok);assert.equal(r.result.succeeded,2);assert.equal(r.result.failed,1);
 assert.equal(sim.resources.wood,2,'wood is reserved before physical delivery');
 const sites=r.result.results.filter(x=>x.ok).map(x=>sim.buildings.find(b=>b.id===x.buildingId));
 assert.ok(sites.every(b=>b.materialsRequired===1&&b.materialsDelivered===0));
 assert.equal(api.execute({type:'build',building:'plot',x:cells[2].x,z:cells[2].z,rot:0}).code,'shortage');
 // Stop unrelated forestry imports so physical delivery is attributable to actual construction.
 const lumber=sim.buildings.find(b=>b.type==='lumber');if(lumber)api.execute({type:'setActive',buildingId:lumber.id,active:false});
 for(let i=0;i<1400&&sites.some(b=>b.progress<1);i++)sim.stepWorld(.05);
 assert.ok(sites.every(b=>b.progress===1&&b.materialsDelivered===1));
 assert.equal(sim.resources.wood,0);
 assert.equal(sim.buildingDemolishWoodRefund(sites[0]),0);
});
check('free starter and completed paid building use delivered wood, not list price',()=>{
 const game=bootGame(seed,{historicalFrontierFixture:true}),{sim}=game;
 const starter=sim.buildings.find(b=>b.type==='lumber');
 assert.equal(sim.buildingDemolishWoodRefund(starter),0);
 sim.resources.wood=7;
 const [x,z]=flatSites(game,'house')[0];
 assert.ok(game.api.execute({type:'build',building:'house',x,z,rot:0}).ok);
 const b=sim.buildings.at(-1);
 assert.equal(b.materialsRequired,7);assert.equal(sim.buildingDemolishWoodRefund(b),0);
 if(starter)game.api.execute({type:'setActive',buildingId:starter.id,active:false});
 for(let i=0;i<2200&&b.progress<1;i++)sim.stepWorld(.05);
 assert.equal(b.progress,1);assert.equal(b.materialsDelivered,7);
 assert.equal(sim.buildingDemolishWoodRefund(b),2);
});
check('road paid cancellation and complete dismantle cannot manufacture wood',()=>{
 const {sim,api}=bootGame(seed,{historicalFrontierFixture:true});sim.resources.wood=8;
 const t=sim.grid.find(t=>t.type==='grass'&&!t.road&&!t.roadSite&&sim.roadLand(t));
 const before=sim.resources.wood;
 const r=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}]});
 assert.ok(r.ok);assert.equal(r.result.wood,1);assert.equal(sim.roadJobs.find(j=>j.x===t.x&&j.z===t.z).paidWood,1);
 assert.equal(api.execute({type:'cancelRoad',x:t.x,z:t.z}).result.refund,1);assert.equal(sim.resources.wood,before);
 assert.ok(sim.pave([t],true)); // same paid core; deterministic instant fixture only
 assert.equal(t.roadPaidWood,1);assert.equal(sim.resources.wood,before-1);
 const quote=sim.demolishTilesQuote([t]);assert.equal(quote.doneRoadRefund,0);
 sim.applyDemolishTiles([t]);assert.equal(sim.resources.wood,before-1);assert.equal(t.roadPaidWood,undefined);
 assert.ok(sim.pave([t],true));assert.equal(sim.resources.wood,before-2);
});
check('actual upgrade and trade use D prices including wood and stone exchange',()=>{
 const game=bootGame(seed,{historicalFrontierFixture:true}),{sim,api}=game;const house=placeSeed(game,'house'),granary=placeSeed(game,'granary');
 sim.resources.stone=7;assert.equal(api.execute({type:'upgradeHouse',buildingId:house.id}).code,'shortage');
 sim.resources.stone=13;assert.equal(api.execute({type:'upgradeHouse',buildingId:house.id}).result.stone,8);
 assert.equal(api.execute({type:'upgradeGranary',buildingId:granary.id}).result.stone,5);assert.equal(sim.resources.stone,0);
 placeSeed(game,'tradingPost');sim.p2.trade.openVisit();
 sim.resources.wood=12;sim.resources.stone=0;
 const t=sim.p2.trade.execute('wood_to_stone',4);
 assert.ok(t.ok);assert.equal(sim.resources.wood,0);assert.equal(sim.resources.stone,4);
 assert.ok(sim.p2.trade.execute('stone_to_wood',1).ok);assert.equal(sim.resources.wood,1);assert.equal(sim.resources.stone,0);
 assert.equal(sim.p2.trade.quotes.find(q=>q.id==='food_to_wood').toAmount,1);
 assert.equal(sim.p2.trade.quotes.find(q=>q.id==='food_to_stone').toAmount,1);
});
check('frost group quote and settlement round up once for five beds',()=>{
 const {sim,api}=bootGame(seed,{historicalFrontierFixture:true,experimentPatch:'seasonIndex=2;seasonTime=82;buildings.filter(b=>b.type==="plot").slice(0,5).forEach(b=>b.sown=[{heat:100,id:"barley"}]);'});
 sim.resources.wood=1;
 const denied=api.execute({type:'coverFrost'});assert.equal(denied.code,'shortage');assert.equal(sim.resources.wood,1);
 sim.resources.wood=2;
 const q=api.legalActions({types:['coverFrost'],sites:false}).actions.find(r=>r.type==='coverFrost');
 assert.equal(q.beds,5);assert.equal(q.cost.wood,2);
 const covered=api.execute({type:'coverFrost'});assert.ok(covered.ok);assert.equal(covered.result.woodSpent,2);assert.equal(sim.resources.wood,0);
 assert.equal(api.execute({type:'coverFrost'}).ok,false);assert.equal(sim.resources.wood,0);
});
console.log('MATERIAL PRICING: '+passed+'/6 passed');
