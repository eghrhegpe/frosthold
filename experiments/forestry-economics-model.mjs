// 森林经营稳态/劳动上限的独立数学模型（只读源码常量，不写归档 golden，不作门禁）
// 用法：node experiments/forestry-economics-model.mjs [--out=experiments/fixtures/forestry-2027-01-01/model.json]
import fs from 'node:fs';
import path from 'node:path';
const args={}; for(const a of process.argv.slice(2)){if(a.startsWith('--')){const i=a.indexOf('=');args[a.slice(2,i<0?undefined:i)]=i<0?true:a.slice(i+1);}}
const r2=v=>Math.round(v*100)/100,r3=v=>Math.round(v*1000)/1000;
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const scene=read('src/00-scene.js');
function sp(label){const m=scene.match(new RegExp(label+":\\{label:'[^']+',saplingSeasons:(\\d+),lumberYield:(\\d+)"));if(!m)throw Error('missing treeSpecies '+label);return {saplingSeasons:Number(m[1]),lumberYield:Number(m[2])};}
const species={oak:sp('oak'),pine:sp('pine')};
const materialV2=/treeLumberYield\(p\)\{return entityMaterialsEnabled\(\)\?1:/.test(scene);
const woodPerTree=(name)=>materialV2?1:species[name].lumberYield;
const fields=read('src/16-fields.js');
const tools=read('src/12-p2-tools.js');
const scenario=read('src/00-scenario.js');
const CELLS=12, MIXED={oak:6,pine:6};
const seasonSec=Number(fields.match(/const FARM_SEASON_SECONDS=(\d+)/)[1]);
const baseWork=6,noToolMult=Number(tools.match(/const P2_NO_TOOL_MULT=([\d.]+)/)[1]); // read live bare-hand tool multiplier
const cutSec=baseWork/noToolMult, plantSec=baseWork;
const farmActionSec=Number(fields.match(/const FARM_ACTION_SEC=(\d+)/)[1]);
const barleyYield=Number(fields.match(/barley:\{label:'大麦',goods:'rawGrain',yield:(\d+)/)[1]);
const foragePerCellSeasonYield=Number(scenario.match(/forage:\{perTreeSeasonYield:[\d.]+,perCellSeasonYield:([\d.]+)/)[1]);
const foragePerCellYear=foragePerCellSeasonYield*4;
const understoryFoodYear=CELLS*foragePerCellYear;
const farmFoodYear=CELLS*barleyYield;
const farmDirectFullToolSec=CELLS*2*farmActionSec/farmFoodYear; // direct sow+harvest sec per food, full tools eta=1
const farmDirectBareSec=CELLS*2*(farmActionSec/noToolMult)/farmFoodYear;
const gatherBatchesPerSeasonOneWorker=Math.floor(seasonSec/(baseWork/noToolMult));
const gatherFoodYearOneWorker=Math.min(understoryFoodYear, gatherBatchesPerSeasonOneWorker*4);
const cellSplit=(name)=>name==='mixed'?MIXED:{[name]:CELLS};
function growth(name,density){
 const split=cellSplit(name);let trees=0,wood=0;
 for(const [s,n] of Object.entries(split)){
  const cycYears=species[s].saplingSeasons/4; // 4 seasons/year
  trees+=n*density/cycYears;wood+=n*density/cycYears*woodPerTree(s);
 }
 return {trees,wood,avgYield:wood/trees};
}
const scenarios=[];
for(const density of [3,4,6,8])for(const name of ['oak','pine','mixed'])for(const foresters of [1,2,3]){
 const g=growth(name,density), gPer=g.trees, wPer=g.wood;
 const labStrict=foresters*(seasonSec*4)/(cutSec+plantSec); // 无行走/辅助，仅砍+补
 const labAux=foresters*(seasonSec*4)/(cutSec+plantSec+5); // H 锚点：每棵额外 5s 辅助
 const bindingAux=Math.min(gPer,labAux), bindingStrict=Math.min(gPer,labStrict);
 scenarios.push({density,species:name,foresters,
  growthTreesPerYear:r2(gPer),growthWoodPerYear:r2(wPer),avgWoodPerTree:r2(g.avgYield),
  laborTreesPerYearNoAux:r2(labStrict),laborTreesPerYearHAnchor:r2(labAux),
  steadyWoodPerYearHAnchor:r2(bindingAux*g.avgYield),
  steadyWoodPerYearNoAux:r2(bindingStrict*g.avgYield),
  laborUtilizationHAnchor:r3(bindingAux/labAux),
  bottleneckHAnchor:labAux<gPer?'labor':'growth',
  bottleneckNoAux:labStrict<gPer?'labor':'growth'});
}
const matrix=scenarios;
// 阈值推导：在给定护林员数下，生长=劳动（H 锚点）的临界密度
const thresholds=[];
for(const name of ['oak','pine','mixed'])for(const foresters of [1,2,3]){
 const labAux=foresters*(seasonSec*4)/(cutSec+plantSec+5);
 const gPerD=growth(name,1).trees;
 thresholds.push({species:name,foresters,laborTreesPerYearHAnchor:r2(labAux),densityBreakEven:r2(labAux/gPerD)});
}
const out={constants:{seasonSec,yearSec:seasonSec*4,baseWork,noToolMult,cutSec:r3(cutSec),plantSec,species,materialV2,woodPerTree:materialV2?1:null,legacyYields:{oak:species.oak.lumberYield,pine:species.pine.lumberYield},cells:CELLS,
 farmActionSec,barleyYield,foragePerCellSeasonYield,foragePerCellYear,understoryFoodYear,farmFoodYear,
 farmDirectFullToolSec:r2(farmDirectFullToolSec),farmDirectBareSec:r2(farmDirectBareSec),
 gatherBatchesPerSeasonOneWorker,gatherFoodYearOneWorker},thresholds,scenarios};
console.log('=== Forestry steady-state model (12 cells, bare hands, 1 tree yield by species) ===');
console.log('species',JSON.stringify(species),'cutSec',r2(cutSec),'plantSec',plantSec,'yearSec',seasonSec*4,'noToolMult',noToolMult,'materialV2',materialV2);
console.log('food anchor: farm',farmFoodYear+'/yr','direct',r2(farmDirectFullToolSec)+'s/food(full)/'+r2(farmDirectBareSec)+'s/food(bare)','| understory',understoryFoodYear+'/yr','1 gatherer bare',gatherFoodYearOneWorker+'/yr');
console.log('threshold density where growth = labor (H anchor: cut+plant+5s aux):');
for(const t of thresholds)console.log(` ${t.species} f=${t.foresters}: labor ${t.laborTreesPerYearHAnchor} trees/yr -> D*=${t.densityBreakEven}`);
for(const density of [3,4,6,8]){
 console.log(`\nD=${density} trees/cell`);
 for(const s of ['oak','pine','mixed'])for(const f of [1,2,3]){
  const x=matrix.find(v=>v.density===density&&v.species===s&&v.foresters===f);
  console.log(` ${s.padEnd(5)} f=${f} growth ${x.growthTreesPerYear}t/${x.growthWoodPerYear}w | labor(H) ${x.laborTreesPerYearHAnchor}t | steady(H) ${x.steadyWoodPerYearHAnchor}w util ${(x.laborUtilizationHAnchor*100).toFixed(0)}% [${x.bottleneckHAnchor}] | noAux ${x.steadyWoodPerYearNoAux}w [${x.bottleneckNoAux}]`);
 }
}
if(args.out){const abs=path.resolve(args.out);fs.mkdirSync(path.dirname(abs),{recursive:true});fs.writeFileSync(abs,JSON.stringify(out,null,2));console.log('WROTE',abs);}
