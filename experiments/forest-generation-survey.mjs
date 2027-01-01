// Static forest-generation comparison (research only; no production rule changes).
// Compares four deterministic terrain/tree layouts on fresh t=0 worlds:
// A current, B near-settlement tree density, C near-settlement forest cover,
// D separated sparse (forage) + dense (timber) resource centres.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=')[1]??d;
const seeds=arg('seeds','1-29,719').split(',').flatMap(part=>{
 if(part.includes('-')){const [a,b]=part.split('-').map(Number);return Array.from({length:b-a+1},(_,i)=>a+i)}
 return [Number(part)];
}).filter(Number.isInteger);
const size=22, output=arg('out',''), csv=arg('csv','');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim();
const source={head:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url)))};

const baseTerrain="if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.19&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';";
const variants={
 A:{label:'现行森林生成',terrain:baseTerrain,treeCount:"resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223)"},
 B:{label:'聚落附近成树密度↑（森林格不变，9格内每格至少2棵成树）',terrain:baseTerrain,
    prep:"const rc=resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223);const near=Math.hypot(t.wx,t.wz)<=9;const nTreesForCell=near?Math.max(2,rc):rc;",
    treeCount:"nTreesForCell"},
 C:{label:'聚落附近森林覆盖↑（9格内森林概率0.19→0.32）',
    terrain:"const near=Math.hypot(wx,wz)<9;const forestP=near?.32:.19;if(plaza)type='grass';else if(waterCorner)type='water';else if(r<forestP&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';",
    treeCount:"resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223)"},
 D:{label:'相邻但独立的疏林/密林中心（南侧(2,7) 疏林0.62覆盖2棵/格；西北(-3,-6) 密林0.46覆盖3棵/格）',
    terrain:"const dg=Math.hypot(wx-2,wz-7),dl=Math.hypot(wx+3,wz+6);const forestP=dg<=6.8?.62:(dl<=5.6?.46:0);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<forestP&&(dg<=6.8||dl<=5.6)&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';",
    prep:"const dg=Math.hypot(t.wx-2,t.wz-7);const nTreesForCell=dg<=6.8?2:3;",
    treeCount:"nTreesForCell"},
};

function terrainFunction(v,layout){
 return `function generateWorldTerrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION){
 let state=(worldSeed>>>0);
 const next=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296};
 const hw=width/2,hh=height/2;
 const cells=[],buckets=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const wx=x-hw+.5,wz=z-hh+.5,r=next();let type='grass';
  const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;
  const waterCorner=(x<3&&z<7)||(x>=width-4&&z>=height-7);
  ${v.terrain}
  const y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,bridge:false,roadSite:false,y};
  cells.push(t);buckets.push(type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2');
 }
 const trees=[],allTreeSlots=[];
 for(const t of cells)if(t.type==='forest'){
  ${v.prep||''}
  for(let k=0;k<3;k++){
   const id=allTreeSlots.length;
   allTreeSlots.push({keep:k<${v.treeCount},id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 ${layout==='current'?'if(frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);':''}
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}`;
}
function sourcePatch(v,layout){
 return src=>{
  const a=src.indexOf('function generateWorldTerrain('),b=src.indexOf('function createWorld(',a);
  assert.ok(a>=0&&b>a,'terrain function not found');
  return src.slice(0,a)+terrainFunction(v,layout)+'\n'+src.slice(b);
 };
}
const probe=`
function fgCell(t){return t.z*GRID_W+t.x}
function fgRoute(ap,start){
 if(!ap||!start)return null;
 const points=ap.path.map(p=>({x:p.x,z:p.z})),lane=walkingLane(points.map(p=>({...p})));
 const snapped=nearestWalkableCell(clamp(Math.floor(start.x+HALF_W),0,GRID_W-1),clamp(Math.floor(start.z+HALF_H),0,GRID_H-1));
 const gridPath=[];let d=0,prev={x:start.x,z:start.z};
 for(const q of lane){d+=Math.hypot(q.x-prev.x,q.z-prev.z);prev=q}
 for(const q of points){const k=[Math.floor(q.x+HALF_W),Math.floor(q.z+HALF_H)];if(!gridPath.length||k[0]!==gridPath.at(-1)[0]||k[1]!==gridPath.at(-1)[1])gridPath.push(k)}
 return {waypoints:points.length,pathCells:gridPath.length,weightedCost:ap.pathCost??null,worldDistance:d,rawStart:{x:start.x,z:start.z},snappedStart:snapped&&{x:snapped.x-HALF_W+.5,z:snapped.z-HALF_H+.5},endpoint:points.at(-1),personSeconds:null,gridPath};
}
function fgRouteAt(b,v,proposed){
 const footprint=new Set(footprintCells(b.type,b.x,b.z,b.rot)),oldWalkable=walkable;
 if(proposed)walkable=(x,z)=>oldWalkable(x,z)&&!footprint.has(grid[z*GRID_W+x]);
 try{
  const site=buildingApproach(b,v,'worker');
  if(b.type==='gather'){
   const end=site?.path.at(-1),cargo=end&&{x:end.x,z:end.z,lot:{kind:'food',foodKind:'vegetable',amount:1}},haul=cargo&&stockpileApproach(cargo);
   return {site:fgRoute(site,v),siteToDepot:fgRoute(haul,cargo),storeId:haul?.store?.id??null};
  }
  return {site:fgRoute(site,v)};
 }finally{walkable=oldWalkable}
}
function fgGeom(b,radius,inclusive){
 const {rows}=forestCandidateIndex(),out=[];
 for(let z=Math.floor(b.z-radius)-1;z<=Math.floor(b.z+radius)+1;z++){
  const row=rows.get(z);if(!row)continue;
  for(let x=Math.floor(b.x-radius)-1;x<=Math.floor(b.x+radius)+1;x++){
   const bucket=row.get(x);if(!bucket)continue;
   for(const id of bucket){const p=treeRecord(id),d=Math.hypot(p.x-b.x,p.z-b.z);if(inclusive?d<=radius:d<radius)out.push(p);}
  }
 }
 return out.sort((a,b)=>a.id-b.id);
}
function fgForest(at,foot){
 const isLumber=at.type==='lumber',radius=isLumber?FORESTRY_RADIUS:FOREST_FOOD_RADIUS;
 const geom=fgGeom(at,radius,!isLumber),live=geom.filter(t=>treeStateOf(t)==='mature');
 const raw=isLumber?forestryCandidates(at,{footprint:foot,cut:true,plant:true}):null;
 const ids=isLumber?raw.cut.map(p=>p.id):forageRangeIds(at,foot),idSet=new Set(ids);
 let data={};
 if(isLumber){data={workable:ids.length,workableTreeIds:ids}}
 else{
  const after=forageRangeStats(at,foot),before=forageRangeStats(at);
  data={matureBefore:live.length,workable:ids.length,workableTreeIds:ids,seasonCapacity:after.seasonCapacity,seasonCapacityBefore:before.seasonCapacity,seasonCapacityLost:before.seasonCapacity-after.seasonCapacity,foodCells:after.forestCells};
 }
 return data;
}
globalThis.__experimentProbe={surveyForest:fgForest,surveyRouteAt:fgRouteAt,treeStateOf};
`;
function analyze(sim,api,variant,layout,seed){
 const p=sim.experimentProbe, obs=api.observe();
 const mature=sim.treeRecords.filter(t=>p.treeStateOf(t)==='mature');
 const forestCells=sim.grid.filter(t=>t.type==='forest').length;
 const sitesG=[],sitesL=[];
 function getSites(type){
  const out=[],anchors=api.sites(type,sim.grid.length*4),accessDeclared=!!false;
  for(const [x,z,rot0] of anchors){
   const groups=new Map();
   for(let rot=0;rot<4;rot++)if(sim.canPlace(type,x,z,rot)){
    const cells=sim.footprintCells(type,x,z,rot),ids=cells.map(t=>t.z*size+t.x).sort((a,b)=>a-b),key=ids.join(',')+(accessDeclared?'|'+rot:'');
    if(!groups.has(key))groups.set(key,{rot,ids,cells,legalRotations:[]});groups.get(key).legalRotations.push(rot);
   }
   for(const g of groups.values()){
    const b={type,x,z,rot:g.rot};const forest=p.surveyForest(b,new Set(g.cells));
    out.push({type,x,z,rot:g.rot,legalRotations:g.legalRotations,footprint:g.ids,forest});
   }
  }
  return out;
 }
 sitesG.push(...getSites('gather'));sitesL.push(...getSites('lumber'));
 const bestG=[...sitesG].sort((a,b)=>b.forest.seasonCapacity-a.forest.seasonCapacity||b.forest.workable-a.forest.workable||a.x-b.x||a.z-b.z)[0];
 const bestL=[...sitesL].sort((a,b)=>b.forest.workable-a.forest.workable||a.x-b.x||a.z-b.z)[0];
 const gIds=bestG?.forest.workableTreeIds||[],lIds=bestL?.forest.workableTreeIds||[],lSet=new Set(lIds);
 const overlap=gIds.filter(id=>lSet.has(id));
 // exact gather quota helper from tree multiplicities in best gather range
 const treeById=new Map(sim.treeRecords.map(t=>[t.id,t]));
 const counts=new Map();for(const id of gIds){const c=treeById.get(id)?.cell;if(c!=null)counts.set(c,(counts.get(c)||0)+1)}
 const quota=removed=>{let q=0;for(const [cell,n] of counts){let left=n;for(const id of removed){if(treeById.get(id)?.cell===cell)left--}q+=Math.min(.5*Math.max(0,left),1)}return q};
 const baseCap=bestG?.forest.seasonCapacity??0;
 // remove up to 10 early-build trees from best lumber site that overlap gather range
 const cutsFromLumber=overlap.slice(0,10);
 const residualAfter10Lumber=baseCap-(quota([])-quota(new Set(cutsFromLumber)));
 // worst-case 10 cuts from gather range (highest marginal loss greedy)
 const remaining=new Set(gIds),removedWorst=[];
 for(let i=0;i<10&&remaining.size;i++){
  let best=null,bestLoss=-1;
  for(const id of remaining){const before=quota(removedWorst),after=quota([...removedWorst,id]),loss=before-after;if(loss>bestLoss||(loss===bestLoss&&(best==null||id<best))){best=id;bestLoss=loss}}
  removedWorst.push(best);remaining.delete(best);
 }
 const residualWorst10=baseCap-(quota([])-quota(new Set(removedWorst)));
 // route of best gather site output to depot, proposed footprint blocked
 const route=bestG?p.surveyRouteAt({type:'gather',x:bestG.x,z:bestG.z,rot:bestG.rot},sim.villagers[0],true):null;
 const good16=sitesG.filter(s=>s.forest.seasonCapacity>=16-1e-9).length;
 const goodTarget=sitesG.filter(s=>s.forest.seasonCapacity>=64/3-1e-9).length;
 return {
  seed,variant:variant.key,layout,label:variant.label,
  frontierMovedTrees:obs.frontierLayout?.movedTrees??0,frontierTargetAnnual:obs.frontierLayout?.targetAnnual??0,frontierSelectedCamp:obs.frontierLayout?.selectedCamp??null,
  totalMature:mature.length,totalTrees:sim.treeRecords.length,forestCells,
  legalGatherSites:sitesG.length,legalLumberSites:sitesL.length,
  bestGatherCap:baseCap,bestGatherX:bestG?.x,bestGatherZ:bestG?.z,bestGatherMature:bestG?.forest.matureBefore,
  bestGatherWorkable:bestG?.forest.workable,bestGatherFoodCells:bestG?.forest.foodCells,bestGatherFootprintLoss:bestG?.forest.seasonCapacityLost,
  good16Sites:good16,good16Share:sitesG.length?good16/sitesG.length:0,
  goodTargetSites:goodTarget,goodTargetShare:sitesG.length?goodTarget/sitesG.length:0,
  bestLumberWorkable:bestL?.forest.workable,bestLumberX:bestL?.x,bestLumberZ:bestL?.z,
  overlapTrees:overlap.length,overlapRate:gIds.length?overlap.length/gIds.length:0,
  residualAfter10BestLumberCuts:residualAfter10Lumber,residualAfter10WorstGatherCuts:residualWorst10,
  bestGatherPathCells:route?.siteToDepot?.pathCells??null,bestGatherPathWorldDistance:route?.siteToDepot?.worldDistance??null,bestGatherWeightedCost:route?.siteToDepot?.weightedCost??null,
 };
}
const rows=[],outputData={schema:'frosthold-forest-generation-survey-v1',source,seeds,size,variants:Object.entries(variants).map(([key,v])=>({key,label:v.label,terrain:v.terrain,treeCount:v.treeCount})),rows:null,summary:null};
const layouts=arg('layouts','raw,current').split(',');
assert.ok(layouts.every(l=>['raw','current'].includes(l)));
for(const layout of layouts)for(const [key,v] of Object.entries(variants)){
 const variant={key,...v};
 for(const seed of seeds){
  const {sim,api}=bootGame(seed,{search:'?new=1&seed='+seed+'&size='+size+'&tutorial=0',sourcePatch:sourcePatch(v,layout),experimentPatch:probe});
  const row=analyze(sim,api,variant,layout,seed);
  rows.push(row);
 }
}
if(seeds.includes(719)){
 const a719=rows.find(r=>r.seed===719&&r.variant==='A'&&r.layout==='current');
 assert.ok(a719,'seed719 A current row missing');
 assert.equal(a719.totalMature,119);assert.equal(a719.forestCells,65);assert.equal(a719.legalGatherSites,364);assert.equal(a719.bestGatherCap,17);assert.equal(a719.good16Sites,5);
}
const quant=(xs,p)=>{const a=[...xs].sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.max(0,Math.floor((a.length-1)*p)))]};
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const summaryKeys=['totalMature','forestCells','bestGatherCap','bestGatherWorkable','bestGatherFoodCells','bestGatherFootprintLoss','good16Share','goodTargetShare','bestLumberWorkable','overlapRate','residualAfter10BestLumberCuts','residualAfter10WorstGatherCuts','bestGatherPathCells','bestGatherPathWorldDistance','legalGatherSites'];
outputData.rows=rows;
outputData.summary=layouts.flatMap(layout=>Object.keys(variants).map(key=>{
 const rs=rows.filter(r=>r.variant===key&&r.layout===layout), s={variant:key,layout,label:variants[key].label,n:rs.length};
 for(const k of summaryKeys)s[k]={mean:mean(rs.map(r=>r[k])),median:quant(rs.map(r=>r[k]),.5),p10:quant(rs.map(r=>r[k]),.1),p90:quant(rs.map(r=>r[k]),.9),min:Math.min(...rs.map(r=>r[k])),max:Math.max(...rs.map(r=>r[k]))};
 s.bestCapMeetsTarget=rs.filter(r=>r.bestGatherCap>=64/3-1e-9).length;
 s.bestCapMeets16=rs.filter(r=>r.bestGatherCap>=16-1e-9).length;
 s.bestCapMeets213=rs.filter(r=>r.bestGatherCap>=21.33-1e-9).length;
 return s;
}));
if(output)fs.writeFileSync(output,JSON.stringify(outputData)+'\n');
if(csv){
 const keys=['seed','variant','layout','frontierMovedTrees','frontierTargetAnnual','totalMature','forestCells','legalGatherSites','bestGatherCap','bestGatherX','bestGatherZ','bestGatherMature','bestGatherWorkable','bestGatherFoodCells','bestGatherFootprintLoss','good16Sites','good16Share','goodTargetSites','goodTargetShare','bestLumberWorkable','bestLumberX','bestLumberZ','overlapTrees','overlapRate','residualAfter10BestLumberCuts','residualAfter10WorstGatherCuts','bestGatherPathCells','bestGatherPathWorldDistance'];
 fs.writeFileSync(csv,keys.join(',')+'\n'+rows.map(r=>keys.map(k=>r[k]??'').join(',')).join('\n')+'\n');
}
console.error(JSON.stringify(outputData.summary.map(s=>({variant:s.variant+':'+s.layout,bestCapMedian:s.bestGatherCap.median,bestCapMean:+s.bestGatherCap.mean.toFixed(2),good16ShareMean:+s.good16Share.mean.toFixed(4),overlapMedian:s.overlapRate.median,residualLumberMedian:s.residualAfter10BestLumberCuts.median,meets213:s.bestCapMeets213,n:s.n})),null,1));
if(!output)console.log(JSON.stringify(outputData));
