// ===== 区域动物种群（首版：鹿群区域种群，不做个体 AI）=====
// 动物不继承树木生命周期：鹿群是区域种群记录，只按季确定性推进繁殖/死亡/承载量，渲染另做代表性个体。
const herdSpecies={
 // foodReserve 在首版是“繁殖储备”，不是现实生态食物库存；不模拟草料消耗/啃食/冬季短缺。
 deer:{label:'鹿群',harvestFloor:4,birthMinPopulation:2,birthFoodCost:5,seasonFoodGain:6},
};
const herds=[];
const herdById=new Map();
let herdIdSeq=1;
let wildlifeLedger={initialPopulation:0,births:0,deaths:0,harvests:0};

function wildlifeEnabled(){return !!(SCENARIO.features&&SCENARIO.features.wildlife)}
// 固定领地身份；承载量来自尚有成熟树且未被占用的唯一格，不按历史格数保底。
function herdLiveForestKeys(){
 const cells=new Set();
 for(const t of treePositions){const c=grid[t.cell];if(t.state==='mature'&&!removedForest.has(t.id)&&c&&!c.build&&!c.road&&!c.roadSite&&c.type!=='water'&&c.type!=='rock')cells.add(t.cell)}
 return cells;
}
function herdLiveHabitat(h,live=herdLiveForestKeys()){
 return [...new Set(h.habitatCellKeys||[])].filter(k=>live.has(k));
}
function herdCapacityFromCells(cells){return Math.floor(cells.length*1.25)}
function herdCapacity(h,live=herdLiveForestKeys()){return herdCapacityFromCells(herdLiveHabitat(h,live))}
function herdCenter(h){
 const cells=(h.habitatCellKeys||[]).map(k=>grid[k]).filter(Boolean);
 if(!cells.length)return {x:0,z:0};
 return {x:cells.reduce((n,t)=>n+t.wx,0)/cells.length,z:cells.reduce((n,t)=>n+t.wz,0)/cells.length};
}
function createHerd(species='deer',cells=[],population=12){
 if(!herdSpecies[species])throw new Error('未知动物种群');
 const id=herdIdSeq++;
 const pop=Math.max(0,Math.floor(population));
 const juveniles=Math.min(pop,Math.max(0,Math.floor(pop*.25)));
 const h={id,species,habitatCellKeys:cells.slice(),population:pop,adults:pop-juveniles,juveniles,foodReserve:8,health:1,lastUpdatedSeason:year*4+seasonIndex};
 herds.push(h);herdById.set(id,h);wildlifeLedger.initialPopulation=(wildlifeLedger.initialPopulation||0)+pop;
 rebuildHerdVisuals();
 return h;
}
function ensureWildlife(){
 if(!wildlifeEnabled()||herds.length)return herds;
 const keys=[...herdLiveForestKeys()].sort((a,b)=>a-b);
 let cells=[];
 // 保留首发12头的目标，选实际林格最多的邻域（同数取较小格ID），不注入随机流。
 for(const k of keys){const at=grid[k],near=keys.filter(j=>Math.hypot(grid[j].x-at.x,grid[j].z-at.z)<=4.5).slice(0,12);if(near.length>cells.length)cells=near;if(cells.length===12)break;}
 if(cells.length>=4)createHerd('deer',cells,Math.min(12,herdCapacityFromCells(cells)));
 return herds;
}
function restoreHerds(records,seq,ledger){
 herds.length=0;herdById.clear();
 for(const raw of records.slice().sort((a,b)=>a.id-b.id)){
  const h={id:raw.id,species:raw.species,habitatCellKeys:raw.habitatCellKeys.slice(),population:raw.population,
   adults:raw.adults,juveniles:raw.juveniles,foodReserve:raw.foodReserve,health:raw.health,lastUpdatedSeason:raw.lastUpdatedSeason};
  herds.push(h);herdById.set(h.id,h);
 }
 herdIdSeq=Math.max(1,Number.isFinite(seq)?seq:0,herds.reduce((m,h)=>Math.max(m,h.id+1),0));
 const births=Number(ledger?.births)||0,deaths=Number(ledger?.deaths)||0,harvests=Number(ledger?.harvests)||0;
 const sum=herds.reduce((n,h)=>n+h.population,0);
 const initial=Number.isFinite(ledger?.initialPopulation)?ledger.initialPopulation:sum-births+deaths+harvests;
 wildlifeLedger={initialPopulation:initial,births,deaths,harvests};
 rebuildHerdVisuals();
}
function wildlifeBalanced(){
 const sum=herds.reduce((n,h)=>n+h.population,0);
 const split=herds.every(h=>h.adults+h.juveniles===h.population&&h.adults>=0&&h.juveniles>=0);
 return split&&sum===wildlifeLedger.initialPopulation+wildlifeLedger.births-wildlifeLedger.deaths-wildlifeLedger.harvests;
}
function serializeHerds(){
 return herds.map(h=>({id:h.id,species:h.species,habitatCellKeys:h.habitatCellKeys.slice(),population:h.population,
  adults:h.adults,juveniles:h.juveniles,foodReserve:h.foodReserve,health:h.health,lastUpdatedSeason:h.lastUpdatedSeason}));
}
function advanceWildlifeSeason(){
 if(!wildlifeEnabled()||!herds.length)return;
 const key=year*4+seasonIndex;
 for(const h of herds){
  if(h.lastUpdatedSeason===key)continue;
  h.lastUpdatedSeason=key;
  const sp=herdSpecies[h.species];if(!sp)continue;
  const cap=herdCapacity(h);
  h.foodReserve=Math.max(0,(h.foodReserve||0)+sp.seasonFoodGain);
  if(h.population>cap){
   const d=h.population-cap;
   h.population-=d;
   let cut=d;
   const fromJ=Math.min(cut,h.juveniles);h.juveniles-=fromJ;cut-=fromJ;
   h.adults=Math.max(0,h.adults-cut);
   wildlifeLedger.deaths+=d;
  }else if(h.population>=sp.birthMinPopulation&&h.population<cap&&h.foodReserve>=sp.birthFoodCost){
   h.foodReserve-=sp.birthFoodCost;
   h.population+=1;h.juveniles+=1;wildlifeLedger.births+=1;
  }
  h.health=Math.max(.2,Math.min(1,h.foodReserve>=sp.birthFoodCost?1:.6));
 }
 rebuildHerdVisuals();
}
const HERD_HUNT_RADIUS=6.5;
// 选址预览、派工、捕猎和玩家观察共用同样的活栖息地/距离/保护线。
function herdHuntRange(b,excluded=null){
 const live=herdLiveForestKeys(),out=[];
 for(const h of herds){
  if(h.species!=='deer')continue;
  const cells=herdLiveHabitat(h,live).filter(k=>!excluded?.has(grid[k]));
  const near=cells.filter(k=>!b||Math.hypot(grid[k].wx-b.x,grid[k].wz-b.z)<=HERD_HUNT_RADIUS);
  if(!near.length)continue;
  const distance=b?Math.min(...near.map(k=>Math.hypot(grid[k].wx-b.x,grid[k].wz-b.z))):0;
  out.push({id:h.id,population:h.population,capacity:herdCapacityFromCells(cells),floor:herdSpecies.deer.harvestFloor,
   harvestable:Math.max(0,h.population-herdSpecies.deer.harvestFloor),liveCellKeys:near,distance});
 }
 return out.sort((a,b)=>a.distance-b.distance||a.id-b.id);
}
function herdHuntStatus(b,excluded=null){
 const groups=herdHuntRange(b,excluded),site=groups.find(g=>g.population>0),ready=groups.find(g=>g.harvestable>0);
 return {mode:'herds',radius:HERD_HUNT_RADIUS,groups,placeable:!!site,ready:!!ready,selectedHerdId:ready?.id??null,
  liveCellKeys:[...new Set(groups.flatMap(g=>g.liveCellKeys))].sort((a,b)=>a-b),
  reason:ready?'':site?'鹿群休养（保护线）':groups.length?'附近鹿群已灭绝':'无有效鹿群栖息地'};
}
function harvestableHerd(b){const id=herdHuntStatus(b).selectedHerdId;return id==null?null:herdById.get(id)||null}
function herdSiteAvailable(x,z,cells){return herdHuntStatus({x,z},new Set(cells||[])).placeable}
function herdAvailable(b){return herdHuntStatus(b).ready}
function wildlifeSummary(){
 if(!wildlifeEnabled())return {mode:'legacy-forest',herds:[],ledger:null};
 const live=herdLiveForestKeys();return {mode:'herds',herds:herds.map(h=>({id:h.id,species:h.species,population:h.population,capacity:herdCapacity(h,live),harvestFloor:herdSpecies[h.species].harvestFloor})),ledger:{...wildlifeLedger}};
}
function harvestWildlife(b,requested=buildingDefs.hunter.recipe.outputs.food){
 if(!wildlifeEnabled()||!Number.isFinite(requested)||requested<=1e-7)return {amount:0,leather:0,herd:null};
 const h=harvestableHerd(b);if(!h)return {amount:0,leather:0,herd:null};
 const recipe=buildingDefs.hunter.recipe.outputs;
 h.population-=1;
 if(h.juveniles>0)h.juveniles-=1;else h.adults=Math.max(0,h.adults-1);
 wildlifeLedger.harvests+=1;
 const amount=Math.max(0,requested);
 rebuildHerdVisuals();
 return {amount,leather:amount/recipe.food*recipe.leather,herd:h};
}

// 表现层只抽取有限代表个体槽位；改变镜头或代表数量不会改 HerdRecord。
function herdRepresentativeSlots(h,max=6){return Array.from({length:Math.min(max,Math.max(0,h?.population||0))},(_,i)=>i)}

// ===== 鹿群 3D 表现（仅代表性个体，不参与模拟）=====
let herdVisualRoot=null;
const deerBodyMat=new THREE.MeshStandardMaterial({color:0x8a5a36,roughness:.86});
function makeDeerMesh(){
 const g=new THREE.Group();
 const body=new THREE.Mesh(boxGeo(.28,.24,.55),deerBodyMat);body.position.y=.42;body.castShadow=true;g.add(body);
 const neck=new THREE.Mesh(boxGeo(.16,.24,.16),deerBodyMat);neck.position.set(0,.57,.25);neck.rotation.x=-.35;g.add(neck);
 const head=new THREE.Mesh(boxGeo(.16,.14,.24),deerBodyMat);head.position.set(0,.69,.36);g.add(head);
 for(const sx of [-.085,.085])for(const sz of [-.18,.18]){const leg=new THREE.Mesh(boxGeo(.055,.3,.055),deerBodyMat);leg.position.set(sx,.15,sz);g.add(leg);}
 for(const sx of [-.055,.055]){const ear=new THREE.Mesh(plainConeGeo(.035,.12),deerBodyMat);ear.position.set(sx,.77,.33);ear.rotation.z=sx>0?-.4:.4;g.add(ear);}
 return g;
}
function rebuildHerdVisuals(){
 if(typeof THREE==='undefined'||typeof deco==='undefined')return;
 if(!herdVisualRoot){herdVisualRoot=new THREE.Group();try{herdVisualRoot.name='wildlife-herds'}catch(e){}deco.add(herdVisualRoot);}
 while(herdVisualRoot.children.length)herdVisualRoot.remove(herdVisualRoot.children[0]);
 if(!wildlifeEnabled())return;
 for(const h of herds){
  const center=herdCenter(h),n=Math.min(6,Math.max(0,h.population));
  for(let i=0;i<n;i++){
   const g=makeDeerMesh(),ang=h.id*1.7+i*2.399,rad=.65+(i%3)*.42;try{g.name='deer-'+h.id+'-'+i}catch(e){}
   const x=center.x+Math.cos(ang)*rad,z=center.z+Math.sin(ang)*rad;
   g.position.set(x,typeof heightAt==='function'?heightAt(x,z):0,z);g.rotation.y=ang+Math.PI/2;
   g.scale.setScalar(.82+(i%2)*.14);
   herdVisualRoot.add(g);
  }
 }
}
