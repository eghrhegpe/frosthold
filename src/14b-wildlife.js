// ===== 区域动物种群（首版：鹿群区域种群，不做个体 AI）=====
// 动物不继承树木生命周期：鹿群是区域种群记录，只按季确定性推进繁殖/死亡/承载量，渲染另做代表性个体。
const herdSpecies={
 deer:{label:'鹿群',meatPerHarvest:2.5,leatherRatio:.4,harvestFloor:4,birthMinPopulation:6,birthFoodCost:5,seasonFoodGain:6},
};
const herds=[];
const herdById=new Map();
let herdIdSeq=1;
let wildlifeLedger={births:0,deaths:0,harvests:0};

function wildlifeEnabled(){return !!(SCENARIO.features&&SCENARIO.features.wildlife)}
function herdCapacity(h){
 const cells=Array.isArray(h.habitatCellKeys)?h.habitatCellKeys.length:0;
 return Math.max(4,Math.floor(cells*1.25));
}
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
 herds.push(h);herdById.set(id,h);
 return h;
}
function ensureWildlife(){
 if(!wildlifeEnabled()||herds.length)return herds;
 const seed=grid.find(t=>t.type==='forest');
 if(!seed)return herds;
 const cells=[];
 for(const t of grid){
  if(cells.length>=12)break;
  if((t.type==='forest'||t.type==='grass')&&!t.build&&Math.hypot(t.x-seed.x,t.z-seed.z)<=4.5)cells.push(t.z*SIZE+t.x);
 }
 if(cells.length>=4)createHerd('deer',cells,12);
 return herds;
}
function restoreHerds(records,seq,ledger){
 herds.length=0;herdById.clear();
 for(const raw of records.slice().sort((a,b)=>a.id-b.id)){
  const h={id:raw.id,species:raw.species,habitatCellKeys:raw.habitatCellKeys.slice(),population:raw.population,
   adults:raw.adults,juveniles:raw.juveniles,foodReserve:raw.foodReserve,health:raw.health,lastUpdatedSeason:raw.lastUpdatedSeason};
  herds.push(h);herdById.set(h.id,h);
 }
 herdIdSeq=Math.max(Number.isFinite(seq)?seq:0,herds.reduce((m,h)=>Math.max(m,h.id+1),0));
 wildlifeLedger={births:Number(ledger?.births)||0,deaths:Number(ledger?.deaths)||0,harvests:Number(ledger?.harvests)||0};
}
function serializeHerds(){
 return herds.map(h=>({id:h.id,species:h.species,habitatCellKeys:h.habitatCellKeys.slice(),population:h.population,
  adults:h.adults,juveniles:h.juveniles,foodReserve:h.foodReserve,health:h.health,lastUpdatedSeason:h.lastUpdatedSeason}));
}
function advanceWildlifeSeason(){
 if(!herds.length)return;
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
}
function herdDistanceTo(h,b){
 let best=Infinity;
 for(const key of h.habitatCellKeys||[]){
  const t=grid[key];if(!t)continue;
  best=Math.min(best,Math.hypot(t.wx-b.x,t.wz-b.z));
 }
 return best;
}
function harvestableHerd(b){
 const floor=herdSpecies.deer.harvestFloor;
 let best=null,bestD=Infinity;
 for(const h of herds){
  if(h.species!=='deer'||h.population<=floor)continue;
  const d=b?herdDistanceTo(h,b):0;
  if(d<bestD&&(!b||d<=6.5)){best=h;bestD=d}
 }
 return best;
}
function herdAvailable(b){return !!harvestableHerd(b)}
function harvestWildlife(b,requested=2.5){
 const h=harvestableHerd(b);if(!h)return {amount:0,leather:0,herd:null};
 const sp=herdSpecies[h.species];
 h.population-=1;
 if(h.juveniles>0)h.juveniles-=1;else h.adults=Math.max(0,h.adults-1);
 wildlifeLedger.harvests+=1;
 const amount=Math.max(0,requested);
 return {amount,leather:amount*(sp.leatherRatio||.4),herd:h};
}

// 表现层只抽取有限代表个体槽位；改变镜头或代表数量不会改 HerdRecord。
function herdRepresentativeSlots(h,max=6){return Array.from({length:Math.min(max,Math.max(0,h?.population||0))},(_,i)=>i)}
