// Surface work and underground extraction share tool coverage, never a yield multiplier.
function stoneSeconds(){
 const coverage=p2ToolCoverage();
 return 12/(0.6+0.4*coverage);
}

// Depletion belongs to map cells, so moving a pit one tile only opens the new strip.
const PIT_PER_CELL=15;
function pitStock(cells){
 return cells.reduce((n,t)=>n+(resources.pitLeft?.[t.z*GRID_W+t.x]??PIT_PER_CELL),0);
}
// Physical output already extracted. A carried/reserved lot still appears once in
// groundLots until receipt. Geological reserves are not inventory.
function extractedStoneSupply(facts=null,b=null){
 const available=industrialStockTotal('stone'),pending=pendingGoods('stone');
 if(facts){
  const central=Math.max(0,Number(resources.stone)||0);
  let carried=0;
  for(const l of groundLots)if(l.kind==='stone'&&l.worker?.carry)carried+=l.amount;
  // Buildings, construction upgrades and stone roads spend stone at order
  // time. No unpaid stone reservation exists (materialsRequired is wood).
  facts.stoneSupply={publicAvailable:available,central,warehouse:available-central,
   pending,carried,awaitingPickup:pending-carried,
   unpaidConstruction:0,undergroundRemaining:b?pitStock(footprintCells(b.type,b.x,b.z,b.rot)):null};
 }
 return available+pending;
}
const pitDesc='每批 1 石，工具齐备 12 秒，徒手 20 秒。地下每格限采 15 石，拆建不恢复。默认不限产；可按已入库和待入库的石料设停产线。';
buildingDefs.stonePit={label:'采石场',cost:{wood:7},w:2,d:2,jobs:1,desc:pitDesc,recipe:{outputs:{stone:1}}};
p2.placeRules.stonePit=(x,z,rot,cells)=>pitStock(cells)>0;
p2.jobs.stonePit={
 stockKey:'stone',
 canAssign(b){return pitStock(footprintCells(b.type,b.x,b.z,b.rot))>0},
 work(v,b){
  const left=resources.pitLeft??={};
  for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
   const key=t.z*GRID_W+t.x,remaining=left[key]??PIT_PER_CELL;
   if(remaining<=0)continue;
   left[key]=remaining-1;
   dropGoods(v,b,'stone',buildingDefs.stonePit.recipe.outputs.stone);
   if(!this.canAssign(b))message('采石场已采尽，工人送回最后一批后将转岗。');
   return true;
  }
  releaseVillager(v);
  return false;
 }
};

p2.addBuildButton('stonePit',buildingDefs.stonePit.label);
p2.pages.newBuild.push(['stonePit',buildingDefs.stonePit.label,buildCostText('stonePit'),pitDesc]);
p2.pages.productionTypes.push('stonePit');
p2.pages.productionDesc.stonePit=pitDesc;
