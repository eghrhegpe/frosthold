// Surface work and underground extraction share tool coverage, never a yield multiplier.
function stoneSeconds(){
 const coverage=p2ToolCoverage();
 return 12/(0.6+0.4*coverage);
}

// World-cell reserves sit below terrain and building occupancy. Until a terrain
// generator supplies independent deposits, original rock cells seed both minerals.
const MINERAL_DEPOSITS={
 stonePit:{radius:MINERAL_RADIUS,units:60,ledger:'pitLeft',label:'石料'},
 mine:{radius:MINERAL_RADIUS,units:30,ledger:'oreLeft',label:'铁矿石'},
};
resources.mineralVersion=1;
function mineralRemaining(type,t){
 if(!t||t.type==='water')return 0;
 const deposit=MINERAL_DEPOSITS[type],key=t.z*GRID_W+t.x;
 const stored=resources[deposit.ledger]?.[key];
 return Number.isFinite(stored)?Math.max(0,stored):t.rockInitial>0?deposit.units:0;
}
function mineralCells(type,x,z){
 const radius=MINERAL_DEPOSITS[type].radius,cells=[];
 for(let gz=Math.max(0,Math.ceil(z+HALF_H-.5-radius));gz<=Math.min(GRID_H-1,Math.floor(z+HALF_H-.5+radius));gz++){
  for(let gx=Math.max(0,Math.ceil(x+HALF_W-.5-radius));gx<=Math.min(GRID_W-1,Math.floor(x+HALF_W-.5+radius));gx++){
   const t=grid[gz*GRID_W+gx];
   if((t.wx-x)**2+(t.wz-z)**2<=radius**2&&mineralRemaining(type,t)>0&&tileInOwnedTerritory(t))cells.push(t);
  }
 }
 return cells;
}
function mineralStock(type,x,z){
 return +(mineralCells(type,x,z).reduce((sum,t)=>sum+mineralRemaining(type,t),0)).toFixed(2);
}
function mineralStockText(type,x,z){
 const {radius,label}=MINERAL_DEPOSITS[type];
 return `半径 ${radius} 格 · 地下剩余 ${mineralStock(type,x,z)} ${label}`;
}
function extractMineral(b,requested){
 const cells=mineralCells(b.type,b.x,b.z);
 const distance=t=>(t.wx-b.x)**2+(t.wz-b.z)**2;
 cells.sort((a,c)=>distance(a)-distance(c));
 const ledger=resources[MINERAL_DEPOSITS[b.type].ledger]??={};
 let pending=requested;
 for(const t of cells){
  const remaining=mineralRemaining(b.type,t),amount=Math.min(pending,remaining);
  ledger[t.z*GRID_W+t.x]=+(remaining-amount).toFixed(2);
  pending=+(pending-amount).toFixed(2);
  if(pending<=0)break;
 }
 if(pending<requested){
  markDispatchDirty('extractMineral');
  if(mineralMapOn)refreshMineralMap();
 }
 return +(requested-pending).toFixed(2);
}
p2.afterLoad.push(()=>{
 if(resources.mineralVersion===1)return;
 // Existing pits retain their original footprint reserves, including zero entries.
 const ledger=resources.pitLeft??={};
 for(const b of buildings){
  if(b.type!=='stonePit')continue;
  for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
   if(t&&t.type!=='water')ledger[t.z*GRID_W+t.x]??=15;
  }
 }
 resources.mineralVersion=1;
});
// Physical output already extracted. A carried/reserved lot still appears once in
// groundLots until receipt. Geological reserves are not inventory.
function extractedStoneSupply(facts=null,b=null){
 const available=industrialStockTotal('stone'),pending=pendingGoods('stone');
 if(facts){
  const central=Math.max(0,Number(resources.stone)||0);
  const lifecycle=lotLifecycleSummary(groundLots.filter(l=>l?.kind==='stone'));
  const {waitingPickup,toPickup,carrying}=lifecycle;
  // Buildings, construction upgrades and stone roads spend stone at order
  // time. No unpaid stone reservation exists (materialsRequired is wood).
  facts.stoneSupply={publicAvailable:available,central,warehouse:available-central,
   pending,carried:carrying.amount,awaitingPickup:waitingPickup.amount+toPickup.amount,
   waitingPickup:waitingPickup.amount,toPickup:toPickup.amount,lifecycle,
   unpaidConstruction:0,undergroundRemaining:b?mineralStock(b.type,b.x,b.z):null};
 }
 return available+pending;
}
const pitDesc=`每批 1 石，工具齐备 12 秒，徒手 20 秒。开采 ${MINERAL_RADIUS} 格内的地下石料，重叠范围共享储量，拆建不恢复。默认不限产；可按已入库和待入库的石料设停产线。`;
buildingDefs.stonePit={label:'采石场',cost:{wood:7},w:2,d:2,jobs:1,desc:pitDesc,recipe:{outputs:{stone:1}}};
p2.placeRules.stonePit=(x,z)=>mineralStock('stonePit',x,z)>0;
p2.jobs.stonePit={
 stockKey:'stone',
 canAssign(b){return mineralStock(b.type,b.x,b.z)>0},
 work(v,b){
  const amount=extractMineral(b,buildingDefs.stonePit.recipe.outputs.stone);
  if(!amount){releaseVillager(v);return false}
  dropGoods(v,b,'stone',amount);
  if(!this.canAssign(b))message('采石场已采尽，工人送回最后一批后将转岗。');
  return true;
 }
};

p2.addBuildButton('stonePit',buildingDefs.stonePit.label);
p2.pages.newBuild.push(['stonePit',buildingDefs.stonePit.label,buildCostText('stonePit'),pitDesc]);
p2.pages.productionTypes.push('stonePit');
p2.pages.productionDesc.stonePit=pitDesc;
