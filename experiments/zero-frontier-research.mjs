// Disposable source-transform research harness. No modification to src/ or production
// defaults. The transformed module still executes ordinary GameAPI + actual world ticks.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {makeLaborLedger} from './labor-ledger.mjs';
import {observeHJob,observeUnifiedFoodJob,hSourceObserver} from './zero-frontier-accounting.mjs';
const root=new URL('../',import.meta.url);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const base=git('rev-parse','HEAD'),sourceTree=git('rev-parse','HEAD:src');
if(git('status','--porcelain','--','src','build.mjs','tools/src-modules.mjs','experiments/game-api.mjs','experiments/labor-ledger.mjs','experiments/economy-accounting.mjs','experiments/zero-frontier-accounting.mjs','experiments/zero-frontier-research.mjs'))
 throw Error('Frontier research requires an unmodified checked-out engine to bind the evidence.');
execFileSync(process.execPath,['build.mjs','--check'],{cwd:root,stdio:['ignore','ignore','inherit']});
const hostURL=new URL('./game-api.mjs',import.meta.url);
const html=fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url),'utf8');
const original=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm,'');
const formalMaterialEntities=original.includes('function entityMaterialsEnabled()')&&original.includes('function surfaceRockRemaining(t)');
const hostTemplate=fs.readFileSync(hostURL,'utf8').replace("from './labor-ledger.mjs'",'from '+JSON.stringify(new URL('labor-ledger.mjs',hostURL).href));
function patchOne(s,old,newValue){assert.equal(s.split(old).length,2,'source anchor must be unique: '+old.slice(0,100));return s.replace(old,newValue)}
const H={gather:3,lumber:4,woodcutter:4,plot:1,mine:5,blacksmith:7,stonePit:7};
// D is the previously witnessed six-arm experiment. C is the sibling's
// higher-demand integer anchor; only the shared ration/yield parameters differ.
const FOOD_ANCHORS={
 D:{quarterFood:[1.6,1.6,1.6,3.2],annualFood:8,barley:8,beans:8},
 C:{quarterFood:[2,2,2,4],annualFood:10,barley:10,beans:8},
};

// Adapt the independent geometry study's conservative 4.04-radius quota floor,
// BFS and tree relocation to the original H map. Unlike its separate globally
// reallocated layout, this paired experiment preserves the exact initial number
// of H trees, rock cells/units and old RNG stream per seed.
function frontierRelocate(seed,w,h,cells,trees,buckets,minAnnual=60){
 const at=(x,z)=>x>=0&&z>=0&&x<w&&z<h?z*w+x:-1;
 const neighbors=i=>{const t=cells[i];return [at(t.x+1,t.z),at(t.x-1,t.z),at(t.x,t.z+1),at(t.x,t.z-1)].filter(j=>j>=0)};
 const hash=(k,salt)=>{let v=(seed^Math.imul(k+1,0x9e3779b1)^salt)>>>0;v=Math.imul(v^(v>>>16),0x7feb352d);v=Math.imul(v^(v>>>15),0x846ca68b);return (v^(v>>>16))>>>0};
 const dDepot=t=>Math.hypot(t.wx-1.8,t.wz-1.8), depot=at(Math.floor(w/2+1.8),Math.floor(h/2+1.8));
 const hall=new Set();for(let x=Math.floor(w/2-1.5);x<Math.floor(w/2-1.5)+3;x++)for(let z=Math.floor(h/2-1.5);z<Math.floor(h/2-1.5)+3;z++)hall.add(at(x,z));
 const count=Array(cells.length).fill(0);for(const t of trees)count[t.cell]++;
 const idx=cells.map((_,i)=>i), eligible=i=>cells[i].type!=='water'&&cells[i].type!=='rock'&&!hall.has(i)&&i!==depot;
 const outsidePlaza=i=>Math.abs(cells[i].wx)>=4.5||Math.abs(cells[i].wz)>=4.5;
 function bfs(blocked=[]){const block=new Set(blocked),dist=new Map([[depot,0]]),q=[depot];for(let n=0;n<q.length;n++)for(const i of neighbors(q[n]))if(eligible(i)&&!block.has(i)&&!dist.has(i)){dist.set(i,dist.get(q[n])+1);q.push(i)}return dist;}
 const empty=count=>idx.filter(i=>eligible(i)&&count[i]===0);
 function cleanSites(count){const clear=new Set(empty(count)),sites=[];for(let x=1;x<w;x++)for(let z=1;z<h;z++){
  const fp=[at(x-1,z-1),at(x,z-1),at(x-1,z),at(x,z)],wx=x-w/2,wz=z-h/2;
  if(!fp.every(i=>clear.has(i)))continue;
  const d=Math.hypot(wx-1.8,wz-1.8);if(d>8)continue;
  sites.push({x:wx,z:wz,fp,d});
 }return sites;}
 const near=(site,i,r)=>Math.hypot(cells[i].wx-site.x,cells[i].wz-site.z)<=r;
 const pathTo=(site,dist)=>Math.min(...site.fp.flatMap(neighbors).filter(i=>!site.fp.includes(i)&&dist.has(i)).map(i=>dist.get(i)));
 function support(site,c){
  const sites=cleanSites(c),block=new Set(site.fp),gdist=bfs(site.fp);
  for(const l of sites.filter(l=>l.fp.every(i=>!block.has(i))&&pathTo(l,gdist)<=8)){
   const inL=idx.filter(i=>c[i]&&near(l,i,4.34)&&gdist.has(i));
   if(inL.reduce((n,i)=>n+c[i],0)<12||inL.filter(i=>!near(site,i,4.5+.46)).reduce((n,i)=>n+c[i],0)<6)continue;
   const b2=new Set([...site.fp,...l.fp]),dist2=bfs([...b2]);
   for(const f of sites.filter(f=>f.fp.every(i=>!b2.has(i))&&pathTo(f,dist2)<=8)){
    const b3=new Set([...b2,...f.fp]),dist3=bfs([...b3]);
    if(pathTo(site,dist3)>8||pathTo(l,dist3)>8||pathTo(f,dist3)>8)continue;
    const farm=empty(c).filter(i=>!b3.has(i)&&dist3.has(i)&&dDepot(cells[i])<=3.5);
    if(farm.length>=3)return {lumber:[l.x,l.z],woodcutter:[f.x,f.z],cleanFarmCells:farm.length};
   }
  }return null;
 }
 let best=null;
 for(const site of cleanSites(count)){
  if(site.d>6)continue;
  const dist=bfs(site.fp),route=pathTo(site,dist);if(route>6)continue;
  const within=idx.filter(i=>eligible(i)&&!site.fp.includes(i)&&dist.has(i)&&near(site,i,4.04)),inside=new Set(within);
  const capacity=c=>within.reduce((n,i)=>n+4*Math.min(1,.5*c[i]),0);
  const trial=[...count],initial=capacity(trial),moves=[];
  const slots=within.filter(i=>outsidePlaza(i)&&trial[i]<2).sort((a,b)=>Number(trial[b]>0)-Number(trial[a]>0)||hash(a,0x432165ab)-hash(b,0x432165ab));
  // Donors beyond the entire camp radius (including jitter) preserve all
  // actual quota already in the candidate circle; prefer distant surplus.
  const donors=idx.filter(i=>trial[i]>0&&!near(site,i,4.96)).sort((a,b)=>Number(dDepot(cells[b])>8)-Number(dDepot(cells[a])>8)||trial[b]-trial[a]||hash(a,0x391826df)-hash(b,0x391826df));
  let annual=initial;for(const dst of slots){while(trial[dst]<2&&annual<minAnnual){const src=donors.find(i=>trial[i]>0);if(src===undefined)break;trial[src]--;trial[dst]++;moves.push([src,dst]);annual+=2;}if(annual>=minAnnual)break;}
  if(annual<minAnnual)continue;
  const reserved=support(site,trial);if(!reserved)continue;
  const key=[route,site.d,moves.length,site.x,site.z];
  if(!best||key.some((v,i)=>v!==best.key[i]&&key.slice(0,i).every((k,j)=>k===best.key[j])&&v<best.key[i]))best={site,route,key,moves,annual,initial,reserved};
 }
 if(!best)throw Error('no conserved near-depot H layout with quota '+minAnnual+' for seed '+seed);
 // Transfer actual existing tree records, including rotation/species/scale/ID.
 // Fit distinct per-cell centers without changing old random draws or adding entities.
 for(const [src,dst] of best.moves){const p=trees.find(t=>t.cell===src);if(!p)throw Error('relocation donor missing');const t=cells[dst],other=trees.filter(r=>r.cell===dst);
  const offsets=[[-.27,-.27],[-.27,.27],[.27,-.27],[.27,.27]];offsets.sort((a,b)=>Math.min(...other.map(o=>Math.hypot(o.x-t.wx-b[0],o.z-t.wz-b[1])))-Math.min(...other.map(o=>Math.hypot(o.x-t.wx-a[0],o.z-t.wz-a[1]))));
  p.cell=dst;p.x=t.wx+offsets[0][0];p.z=t.wz+offsets[0][1];count[src]--;count[dst]++;
 }
 for(const i of idx){if(count[i]){cells[i].type='forest';buckets[i]='forest';}else if(cells[i].type==='forest'){cells[i].type='grass';buckets[i]='grass';}}
 if(count.reduce((a,b)=>a+b,0)!==trees.length||count.some(n=>n<0||n>3))throw Error('layout resource conservation failed');
 cells.frontierLayoutPlan={targetAnnual:minAnnual,conservativeAnnual:best.annual,originalAtSelectedSite:best.initial,movedTrees:best.moves.length,
  selectedCamp:[best.site.x,best.site.z],depotDistance:best.site.d,depotPathCells:best.route,reservedSupport:best.reserved,transfers:best.moves};
}
function transformed(mode,layout='stock',foodAnchor='D'){
 assert.ok(Object.hasOwn(FOOD_ANCHORS,foodAnchor),'unknown unified food anchor: '+foodAnchor);
 assert.ok(mode==='camp-unified'||foodAnchor==='D','food-anchor only applies to the unified candidate');
 let s=original;
 const sub=(a,b)=>{s=patchOne(s,a,b)};
 // Current formal D already owns the common food rules. Historical exact
 // replay remains frozen to each receipt's source tree; never relabel a
 // new-base H run as the original. Detect by exact, independently checked
 // production anchors, not a permissive replace or a swallowed mismatch.
 const formalD=s.includes('const P2_NO_TOOL_MULT=0.6;');
 if(formalD)for(const anchor of ['const FARM_ACTION_SEC=12;','return interval*2;','buildingDefs.gather.recipe={outputs:{food:1}}','forage:{perTreeSeasonYield:.5,perCellSeasonYield:1}','rationRateOther:1.6/FARM_SEASON_SECONDS','rationRateWinter:3.2/FARM_SEASON_SECONDS','const FISHERY_BATCH_YIELD=1;','function fisheryDebit(b){',"barley:{label:'大麦',goods:'rawGrain',yield:8,maturity:90","beans:{label:'豆类',goods:'food',foodKind:'vegetable',yield:8,maturity:72"])assert.ok(s.includes(anchor),'incomplete formal D anchor: '+anchor);

 // In a formal strict source, this remains an explicitly isolated historical
 // replay variant. The native current-world opening has its own experiment.
 if(s.includes('function strictFrontierEnabled()')){
  sub('const FRONTIER_VERSION=WORLD_BOOT.frontierVersion;','const FRONTIER_VERSION=0;');
  sub('food:strictFrontierEnabled()?0:86,flour:0,wood:strictFrontierEnabled()?0:entityMaterialsEnabled()?7:28,woodReserve:0,stone:0,firewood:strictFrontierEnabled()?0:12,...(strictFrontierEnabled()?{frontierCampUsed:false}:{})','food:86,flour:0,wood:entityMaterialsEnabled()?7:28,woodReserve:0,stone:0,firewood:12');
  sub('const FOOD_TYPES_INITIAL=strictFrontierEnabled()?{grain:0,vegetable:0,protein:0,fruit:0,bread:0}:{grain:36,vegetable:30,protein:20,fruit:0,bread:0}','const FOOD_TYPES_INITIAL={grain:36,vegetable:30,protein:20,fruit:0,bread:0}');
  sub("if(strictFrontierEnabled()){\n if(!placeBuilding('hall',0,0,0,true,true))throw new Error('议事厅蓝图无法建立');\n rebuildPlots();\n}else{\n seedBuild('hall',0,0);\n for(let z=1;z<=3;z++)for(let x=-5;x<-2;x++)seedBuild('plot',x,z);\n rebuildPlots();\n seedBuild('lumber',8,-3);\n}","seedBuild('hall',0,0);\nfor(let z=1;z<=3;z++)for(let x=-5;x<-2;x++)seedBuild('plot',x,z);\nrebuildPlots();\nseedBuild('lumber',8,-3);");
  sub("if(materialVersion===2&&frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);","");
  sub("(b.type==='plot'||b.frontierCamp) ? .3 : .035","b.type==='plot' ? .3 : .035");
  sub("if(b.type==='plot')rebuildPlots();if(b.type==='hall')reassignDisplacedHomes(villagers.filter(v=>!v.homeHouseKey));b.stage='complete';","if(b.type==='plot')rebuildPlots();b.stage='complete';");
 }
 sub(formalMaterialEntities?'food:86,flour:0,wood:entityMaterialsEnabled()?7:28,woodReserve:0,stone:0,firewood:12':'food:86,flour:0,wood:28,woodReserve:0,stone:0,firewood:12','food:0,flour:0,wood:0,woodReserve:0,stone:0,firewood:0');
 sub('const FOOD_TYPES_INITIAL={grain:36,vegetable:30,protein:20,fruit:0,bread:0}','const FOOD_TYPES_INITIAL={grain:0,vegetable:0,protein:0,fruit:0,bread:0}');
 sub("seedBuild('hall',0,0);\nfor(let z=1;z<=3;z++)for(let x=-5;x<-2;x++)seedBuild('plot',x,z);\nrebuildPlots();\nseedBuild('lumber',8,-3);","if(!placeBuilding('hall',0,0,0,false,true))throw Error('zero-cost hall order rejected');\nrebuildPlots();");
 sub('clearStarterBuffer();seedStarterRoads();','clearStarterBuffer();');
 if(formalMaterialEntities){
  // v2 already performs individual stone and tree work, so applying old H
  // aggregate transformations would duplicate the economy and break saves.
  const returnTerrain='return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};';
  const alias="for(const t of cells)if(t.rockInitial)Object.defineProperty(t,'frontierStoneCount',{get(){return this.rockRemaining}});";
  const relocated=layout==='near-60'?'('+frontierRelocate.toString()+')(worldSeed,width,height,cells,trees,buckets,60);':'';
  assert.ok(['stock','near-60'].includes(layout));
  sub(returnTerrain,alias+'\n'+relocated+'\n'+returnTerrain);
  if(mode==='native')return s;
  sub("if(b.type==='plot')rebuildPlots();b.stage='complete';","if(b.type==='plot')rebuildPlots();if(b.type==='hall')reassignDisplacedHomes(villagers.filter(v=>!v.homeHouseKey));b.stage='complete';");
  sub('// Starter buildings placed in the central clearing.',`// Explicit zero-stock frontier experiment, not ordinary D construction.
  buildingDefs.gather.jobs=${mode==='camp-fast'?1:2};
  ${mode.startsWith('camp')?'buildingDefs.gather.cost.wood=0;':''}
  ${mode==='camp-unified'?'buildingDefs.fisher.cost.wood=0;':''}
  // Starter buildings placed in the central clearing.`);
  if(mode.startsWith('camp')){
   sub("b.type==='plot' ? .3 : .035",mode==='camp-unified'?"(['plot','gather','fisher'].includes(b.type)) ? .3 : .035":"(b.type==='plot'||b.type==='gather') ? .3 : .035");
   if(mode==='camp-fast')sub("gather:{stockKey:'food',work:gatherWork,cycle:toolSpeedWorkInterval}","gather:{stockKey:'food',work:gatherWork,cycle:v=>toolSpeedInterval(p2.workInterval(v)*0.6)}");
  }
  if(foodAnchor==='C'){
   sub('rationRateOther:1.6/FARM_SEASON_SECONDS','rationRateOther:2/FARM_SEASON_SECONDS');
   sub('rationRateWinter:3.2/FARM_SEASON_SECONDS','rationRateWinter:4/FARM_SEASON_SECONDS');
   sub("barley:{label:'大麦',goods:'rawGrain',yield:8,maturity:90","barley:{label:'大麦',goods:'rawGrain',yield:10,maturity:90");
  }
  return s;
 }
 if(mode==='native')return s;
 // Candidate-only corrections: a real completed hall must house existing homeless
 // villagers; no bed or housing benefit is granted before construction.
 sub("if(b.type==='plot')rebuildPlots();b.stage='complete';","if(b.type==='plot')rebuildPlots();if(b.type==='hall')reassignDisplacedHomes(villagers.filter(v=>!v.homeHouseKey));b.stage='complete';");
 // A second deterministic stream changes only visible/physical entity counts, not terrain
 // cell types or the original future RNG state. Retain all original tree random draws.
 sub('function generateWorldTerrain(worldSeed,width,height){',`function frontierCount(seed,cell,salt){
 let x=(seed ^ Math.imul(cell+1,0x9e3779b1) ^ salt)>>>0;
 x=Math.imul(x^(x>>>16),0x7feb352d); x=Math.imul(x^(x>>>15),0x846ca68b);
 return 1+((x^(x>>>16))>>>0)%3;
}
function generateWorldTerrain(worldSeed,width,height){`);
 sub('const trees=[];\n for(const t of cells)', 'const trees=[],allTreeSlots=[];\n for(const t of cells)');
 sub('const id=trees.length;\n   trees.push({id,species:', 'const id=allTreeSlots.length;\n   allTreeSlots.push({keep:k<frontierCount(worldSeed,t.z*width+t.x,0x7cd4e223),id,species:');
 sub('for(const p of trees)p.rot=next()*6.28;', 'for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}');
 sub('const oldCount=4+Math.floor(next()*3);','t.frontierStoneCount=frontierCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);');
 if(layout==='near-60')sub('return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};',`(${frontierRelocate.toString()})(worldSeed,width,height,cells,trees,buckets,60);\n return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};`);
 else if(layout!=='stock')throw Error('unknown H map layout: '+layout);
 sub('t.boulderIndices=stoneLayout.map(()=>rockInstanceCursor++);','t.boulderIndices=stoneLayout.slice(0,t.frontierStoneCount).map(()=>rockInstanceCursor++);');
 sub('stoneLayout.forEach(([dx,dz,size],n)=>{','stoneLayout.slice(0,t.frontierStoneCount).forEach(([dx,dz,size],n)=>{');
 sub("const SURFACE_STONE=5;","const SURFACE_STONE=5; // legacy constants unused by this fresh research case\nfunction frontierRockAmount(t){return t?.frontierStoneCount||0}\nfunction frontierRockSeconds(t){return frontierRockAmount(t)*toolSpeedWorkInterval(null)}");
 // Aggregate rock-cell work in this prototype is N visible stones, N unit
 // work times, N wear points, N delivered units; individual partial depletion
 // and native save migration are NOT claimed.
 sub('job.stone=SURFACE_STONE;stone+=job.stone','job.stone=frontierRockAmount(t);stone+=job.stone');
 sub('const CLEAR_TREE_WOOD=2;','const CLEAR_TREE_WOOD=1;');
 sub("o.kind==='rock'?stoneSeconds():3.2","o.kind==='rock'?frontierRockSeconds(o.t):toolSpeedWorkInterval(v)");
 sub("b.clearedWood=(b.clearedWood||0)+2;dropGoods(v,b,'wood',2,0,true);gain='木材 ×2'","b.clearedWood=(b.clearedWood||0)+1;dropGoods(v,b,'wood',1,0,true);gain='木材 ×1'");
 sub("b.clearedStone=(b.clearedStone||0)+SURFACE_STONE;dropGoods(v,b,'stone',SURFACE_STONE,0,true);gain='石料 ×'+SURFACE_STONE","b.clearedStone=(b.clearedStone||0)+frontierRockAmount(o.t);dropGoods(v,b,'stone',frontierRockAmount(o.t),0,true);gain='石料 ×'+frontierRockAmount(o.t)");
 sub('q.progress+dt/3.2','q.progress+dt/toolSpeedWorkInterval(v)');
 sub('dt/stoneSeconds());setBoulderProgress(q.t','dt/frontierRockSeconds(q.t));setBoulderProgress(q.t');
 sub("dropGoods(v,null,'stone',SURFACE_STONE);","dropGoods(v,null,'stone',frontierRockAmount(q.t));");
 sub("surfaceRock:20,service:0","surfaceRock:1,service:0");
 sub("completeToolAction(v,b,'surfaceRock');","for(let i=0;i<frontierRockAmount(t);i++)completeToolAction(v,b,'surfaceRock');");
 sub('lumberYield:4,scale:1','lumberYield:1,scale:1');
 sub('lumberYield:5,scale:1.12','lumberYield:1,scale:1.12');
 sub("dropGoods(v,b,'wood',+(treeLumberYield(rec)*mult).toFixed(2))","dropGoods(v,b,'wood',1)");
 sub('buildingDefs.lumber.recipe={outputs:{wood:2}}','buildingDefs.lumber.recipe={outputs:{wood:1}}');
 if(!formalD)sub('buildingDefs.gather.recipe={outputs:{food:3}}','buildingDefs.gather.recipe={outputs:{food:1}}');
 sub('buildingDefs.woodcutter.recipe={inputs:{wood:2},outputs:{firewood:4}}','buildingDefs.woodcutter.recipe={inputs:{wood:1},outputs:{firewood:8}}');
 sub("woodcutter:{stockKey:'firewood',work:woodcutterWork,cycle:toolSpeedWorkInterval}","woodcutter:{stockKey:'firewood',work:woodcutterWork,cycle:()=>toolSpeedInterval(12)}");
 // Update declared cache minimum as required by new wood recipe, not just work().
 sub("woodcutter: { key: 'wood',     batch: 2, capacity: 6,  outputWait: 2, label: '木材' }","woodcutter: { key: 'wood',     batch: 1, capacity: 6,  outputWait: 2, label: '木材' }");

 // Declared building rules changed before boot, never edit resources after boot.
 sub("// Starter buildings placed in the central clearing.",`// Frontier research rules, applied before placement:
 for(const [type,wood] of Object.entries(${JSON.stringify(H)}))buildingDefs[type].cost.wood=wood;
 buildingDefs.mine.cost.stone=buildingDefs.blacksmith.cost.stone=5;
 buildingDefs.gather.jobs=${mode==='camp-fast'?1:2};
 ${mode.startsWith('camp')?"buildingDefs.gather.cost.wood=0;":""}
 // Starter buildings placed in the central clearing.`);
 if(mode.startsWith('camp')){
  sub("b.type==='plot' ? .3 : .035",mode==='camp-unified'?"(['plot','gather','fisher'].includes(b.type)) ? .3 : .035":"(b.type==='plot'||b.type==='gather') ? .3 : .035");
  if(mode==='camp-fast')sub("gather:{stockKey:'food',work:gatherWork,cycle:toolSpeedWorkInterval}","gather:{stockKey:'food',work:gatherWork,cycle:v=>toolSpeedInterval(p2.workInterval(v)*"+(formalD?"0.6":"0.65")+")}");
 }
 // Quote and API return must agree with delivered prototype quantities.
 sub("stoneQuote(tiles.filter(t=>!pending.has(t)&&t.type==='rock').length)","stoneQuote(tiles.filter(t=>!pending.has(t)&&t.type==='rock').reduce((n,t)=>n+frontierRockAmount(t),0))");
 sub("count*SURFACE_STONE+' 石料 · 每格 '+stoneSeconds()+' 秒'","count+' 石料 · 每单位 '+toolSpeedWorkInterval(null)+' 秒'");
 if(mode==='camp-unified'&&formalD){
  if(foodAnchor==='C'){
   sub('rationRateOther:1.6/FARM_SEASON_SECONDS','rationRateOther:2/FARM_SEASON_SECONDS');
   sub('rationRateWinter:3.2/FARM_SEASON_SECONDS','rationRateWinter:4/FARM_SEASON_SECONDS');
   sub("barley:{label:'大麦',goods:'rawGrain',yield:8,maturity:90","barley:{label:'大麦',goods:'rawGrain',yield:10,maturity:90");
  }
  sub("buildingDefs.fisher={\n  label:'渔夫小屋',cost:{wood:12}","buildingDefs.fisher={\n  label:'渔夫小屋',cost:{wood:0}");
 }else if(mode==='camp-unified'){
  // Isolated common food anchors. All historical H source transformations
  // stay byte-identical; only this candidate changes the economic design.
  sub('const P2_NO_TOOL_MULT=0.65;','const P2_NO_TOOL_MULT=0.6;');
  const a=FOOD_ANCHORS[foodAnchor],summer=a.quarterFood[0],winter=a.quarterFood[3];
  sub('rationRateOther:0.018','rationRateOther:'+summer+'/90');
  sub('rationRateWinter:0.035','rationRateWinter:'+winter+'/90');
  sub('const FOOD_DIAG_RATE_SUMMER=0.018;','const FOOD_DIAG_RATE_SUMMER='+summer+'/90;');
  sub('const FOOD_DIAG_RATE_WINTER=0.035;','const FOOD_DIAG_RATE_WINTER='+winter+'/90;');
  // C's mathematically derived annual grain-milling reserve parameter also
  // follows the new demand. D preserves the historical 8.01 reserve anchor;
  // neither observed route builds/activates grain processing.
  if(foodAnchor==='C')sub('annualFoodPerPop:8.01','annualFoodPerPop:10');
  sub("barley:{label:'大麦',goods:'rawGrain',yield:6,maturity:90","barley:{label:'大麦',goods:'rawGrain',yield:"+a.barley+",maturity:90");
  sub("beans:{label:'豆类',goods:'food',foodKind:'vegetable',yield:5,maturity:72","beans:{label:'豆类',goods:'food',foodKind:'vegetable',yield:8,maturity:72");
  sub('const FARM_ACTION_SEC=6;','const FARM_ACTION_SEC=12;');
  sub('if(Number.isFinite(interval)&&interval>0)return interval;','if(Number.isFinite(interval)&&interval>0)return interval*2;');
  sub('forageConsume(v,b,buildingDefs.gather.recipe.outputs.food*p2.nonToolYieldMult(v,b))','forageConsume(v,b,1)');
  sub("buildingDefs.fisher={\n  label:'渔夫小屋',cost:{wood:12}","buildingDefs.fisher={\n  label:'渔夫小屋',cost:{wood:0}");
  sub('const FISHERY_MAX_YIELD=2.5;','const FISHERY_MAX_YIELD=1;');
  sub('return +Math.min(FISHERY_MAX_YIELD,FISHERY_BASE_YIELD+FISHERY_WATER_BONUS*waterCells).toFixed(2);','return 1;');
  sub('function fisheryStats(b, footprint=null){',`// One world ledger, keyed by actual water cell and season; claims still
// come from the original first-built stable-ID priority.
function fisherySeasonKey(){return year*4+seasonIndex}
function fisheryCurrentUsed(){const st=resources.fisheryForage;return st?.key===fisherySeasonKey()?st.used:{}}
function fisheryCellKey(t){return t.z*GRID_W+t.x}
function fisheryAvailableCell(b){const used=fisheryCurrentUsed();return fisheryWaterTiles(b).find(t=>!used[fisheryCellKey(t)])}
function fisheryDebit(b){
 const t=fisheryAvailableCell(b);if(!t)return false;
 const key=fisherySeasonKey();if(resources.fisheryForage?.key!==key)resources.fisheryForage={key,used:{}};
 resources.fisheryForage.used[fisheryCellKey(t)]=1;return true;
}
function fisheryStats(b, footprint=null){`);
  sub('return {radius:FISHERY_RADIUS,waterCells,rawWaterCells,sharedWaterCells,adjacentWater:adjacent,minWater:FISHERY_MIN_WATER,batchYield,ready,reason};',
      'const used=fisheryCurrentUsed(),seasonRemaining=effective.filter(t=>!used[fisheryCellKey(t)]).length;return {radius:FISHERY_RADIUS,waterCells,rawWaterCells,sharedWaterCells,adjacentWater:adjacent,minWater:FISHERY_MIN_WATER,batchYield,ready,reason,seasonCapacity:waterCells,seasonRemaining};');
  sub('canAssign(b){return fisheryStats(b).ready},','canAssign(b){const q=fisheryStats(b);return q.ready&&q.seasonRemaining>0},');
  sub("const amount=q.batchYield*p2.nonToolYieldMult(v,b);\n    dropGoods(v,b,'food',amount,0,false,false,'protein');",
      "if(!fisheryDebit(b)){releaseVillager(v);return false;}\n    dropGoods(v,b,'food',1,0,false,false,'protein');");
 }
 return s;
}
const cache=new Map();
async function nativeBoot(mode,layout='stock',foodAnchor='D'){
 const key=mode+':'+layout+':'+foodAnchor;if(cache.has(key))return cache.get(key);
 const source=transformed(mode,layout,foodAnchor);
 const template=mode==='camp-unified'?hostTemplate.replace('forageRangeStats, foragePolicy, siteFacts, showWorkRange, setMode,','forageRangeStats, foragePolicy, fisheryWaterTiles, fisheryStats, siteFacts, showWorkRange, setMode,'):hostTemplate;
 const host=template.replace(/const html = [^\n]+\nconst gameSrc = [^\n]+\n/,'const gameSrc = '+JSON.stringify(source)+';\n');
 assert.ok(!host.includes("fs.readFileSync(new URL('../frosthold-threejs.html'"));
 const boot=(await import('data:text/javascript;base64,'+Buffer.from(host).toString('base64'))).bootGame;
 cache.set(key,{boot,sha:createHash('sha256').update(source).digest('hex')});return cache.get(key);
}
const n=r=>Math.round(r*100)/100;
const args=process.argv.slice(2);
const opts=Object.fromEntries(args.filter(x=>x.includes('=')).map(x=>x.replace(/^--/,'').split('=')));
const modes=(opts.modes||'native,paid,camp-steady,camp-fast').split(',');
const seeds=(opts.seeds||'11,37').split(',').map(Number);
const foodAnchor=opts['food-anchor']||'D';assert.ok(Object.hasOwn(FOOD_ANCHORS,foodAnchor),'food-anchor must be C or D');
if(opts['food-anchor'])assert.ok(opts['food-unified']==='1'||opts['check-transform']==='1','food-anchor is only for unified food experiments');
const configurations=opts['food-unified']==='1'?seeds.flatMap(seed=>(opts.routes||(foodAnchor==='C'?'forest,farm':'forest,fishing,farm')).split(',').map(policy=>({seed,mode:'camp-unified',until:360,policy,layout:'near-60',foodAnchor}))):opts['tool-frontier']==='1'?seeds.map(seed=>({seed,mode:'camp-steady',until:opts.until?Number(opts.until):720,policy:'field-first',layout:'near-60',industrial:true,industrialStrategy:opts['tool-strategy']||'wood-first',checkpointDir:opts['checkpoint-dir']||null,stopAfterTool:opts['stop-after-tool']==='1'})):opts['layout-pairs']==='1'?seeds.flatMap(seed=>['stock','near-60'].map(layout=>({seed,mode:'camp-steady',until:opts.until?Number(opts.until):360,policy:'local-floor',layout}))):opts.suite==='1'?[
 {seed:11,mode:'native',until:120,policy:'near-first'},{seed:11,mode:'paid',until:120,policy:'near-first'},
 ...['camp-steady','camp-fast'].flatMap(mode=>[11,37].map(seed=>({mode,seed,until:360,policy:'near-first'}))),
 ...[11,37].map(seed=>({seed,mode:'camp-steady',until:360,policy:'balanced'}))
]:modes.flatMap(mode=>seeds.map(seed=>({mode,seed,until:opts.until?Number(opts.until):mode.startsWith('camp')?360:120,policy:opts.policy||'near-first',layout:opts.layout||'stock'})));
function resources(s){return Object.fromEntries(['wood','food','firewood','stone','ore','tools','flour','leather','clothes'].map(k=>[k,n(s.resources[k]||0)]))}
function bestSite(h,type,policy='near-first'){
 const balanced=policy!=='near-first',localFloor=policy==='local-floor'||policy==='field-first';
 const {api,sim}=h;
 const sites=api.sites(type,500).map(([x,z,rot])=>{
  const cells=sim.footprintCells(type,x,z,rot),q=sim.clearingQuote(cells,'clearLand');
  // clearingQuote deliberately ignores existing buildings, already ruled out by sites().
  const obstacles=q.jobs.size;
  const b={type,x,z,rot},distance=Math.hypot(x-1.8,z-1.8);
  const forage=type==='gather'?sim.forageRangeStats(b,new Set(cells)):null;
  const mature=type==='lumber'?sim.forestMatureIn(b):0;
  const outside=type==='lumber'?sim.treeRecords.filter(t=>!sim.removedTrees.has(t.id)&&!sim.grid[t.cell].build&&
    !sim.grid[t.cell].road&&Math.hypot(t.x-x,t.z-z)<4.8&&
    !sim.buildings.some(g=>g.type==='gather'&&Math.hypot(g.x-t.x,g.z-t.z)<=4.5)).length:0;
  return {x,z,rot,obstacles,distance,forage,mature,outside};
 });
 sites.sort((a,b)=>{
  if(type==='gather'){
   if(localFloor){const shortage=s=>Math.max(0,15-s.forage.seasonCapacity);return a.obstacles-b.obstacles||Number(a.distance>6)-Number(b.distance>6)||shortage(a)-shortage(b)||a.distance-b.distance;}
   if(balanced){
    const shortage=s=>Math.max(0,13-s.forage.seasonCapacity);
    return a.obstacles-b.obstacles||shortage(a)-shortage(b)||a.distance-b.distance;
   }
   const quality=s=>s.forage.seasonCapacity>=7?0:s.forage.seasonCapacity>=3?1:2;
   return a.obstacles-b.obstacles||quality(a)-quality(b)||a.distance-b.distance||b.forage.seasonCapacity-a.forage.seasonCapacity;
  }
  if(type==='lumber')return Number(a.mature<9)-Number(b.mature<9)||(balanced?Number(a.outside<6)-Number(b.outside<6):0)||a.obstacles-b.obstacles||a.distance-b.distance||b.mature-a.mature;
  return a.obstacles-b.obstacles||a.distance-b.distance;
 });
 return sites[0];
}
async function trial({seed,mode,until:limit,policy,layout='stock',industrial=false,industrialStrategy='wood-first',checkpointDir=null,stopAfterTool=false,foodAnchor='D'}){
 assert.ok(['wood-first','stone-first','forge-reserve'].includes(industrialStrategy),'unknown industrial strategy');
 assert.ok(!checkpointDir||industrial&&limit>=720,'checkpoint requires at least two full years');
 const unified=mode==='camp-unified',balanced=policy!=='near-first',fieldFirst=policy==='field-first'||unified&&policy==='farm',localFloor=policy==='local-floor'||fieldFirst||unified;
 if(unified)assert.ok(['forest','fishing','farm'].includes(policy));
 const {boot,sha}=await nativeBoot(mode,layout,foodAnchor),ledger=makeLaborLedger(unified?{recipeObserver:observeUnifiedFoodJob,sourceObserver:hSourceObserver}:industrial?{recipeObserver:observeHJob,sourceObserver:hSourceObserver}:undefined);
 // A daily shortage event represents the exact native leaf tick; record dt
 // rather than guessing from 0.25-second public milestone samples.
 const tickDt=new Map(),originalBegin=ledger.worldBegin;
 ledger.worldBegin=function(dt,start,...args){tickDt.set(Math.round((start+dt)*1e6),dt);return originalBegin.call(this,dt,start,...args);};
 const variantPatch=s=>{s.policies.forage={perTreeSeasonYield:.5,perCellSeasonYield:1};};
 const h=boot(seed,{tutorial:false,ledger,...(mode==='native'?{}:{variantPatch})}),{api,sim}=h;
 const initial=resources(sim),initialFoodTypes={...sim.resources.foodTypes};
 assert.ok(Object.values(initial).every(x=>x===0)&&Object.values(initialFoodTypes).every(x=>x===0),'nonzero starting stock');
 assert.equal(sim.groundLots.length,0);assert.ok(sim.buildings.every(b=>!b.progress&&Object.values(b.inputs||{}).every(x=>x===0)));assert.equal(sim.buildings.length,1);assert.equal(sim.buildings[0].type,'hall');assert.equal(sim.villagers.length,5);assert.equal(sim.grid.filter(t=>t.road||t.roadSite).length,0);
 const initialSites=sim.buildings.map(b=>({type:b.type,id:b.id,progress:b.progress,cost:b.materialsRequired,stage:b.stage}));
 const initialMap={trees:sim.treeRecords.filter(t=>!sim.removedTrees.has(t.id)).length,rockCells:sim.grid.filter(t=>t.type==='rock').length,rockUnits:sim.grid.filter(t=>t.type==='rock').reduce((v,t)=>v+(t.frontierStoneCount||5),0),rockHash:createHash('sha256').update(JSON.stringify(sim.grid.filter(t=>t.type==='rock').map(t=>[t.x,t.z,t.frontierStoneCount||5]))).digest('hex'),layoutPlan:sim.grid.frontierLayoutPlan||null};
 if(mode!=='native'){
  const perCell=new Map();for(const t of sim.treeRecords)if(!sim.removedTrees.has(t.id))perCell.set(t.cell,(perCell.get(t.cell)||0)+1);
  assert.ok([...perCell.values()].every(v=>v>=1&&v<=3),'tree entity density');
  assert.ok(sim.grid.filter(t=>t.type==='rock').every(t=>t.frontierStoneCount>=1&&t.frontierStoneCount<=3&&t.boulderIndices.length===t.frontierStoneCount),'rock visible count');
 }
 const actions=[],samples=[],milestones={},stageSnapshots=[];
 const foodEvidence=unified?{anchor:foodAnchor,design:FOOD_ANCHORS[foodAnchor],route:policy,initialTerrainSha:createHash('sha256').update(JSON.stringify(sim.grid.map(t=>[t.x,t.z,t.type,t.frontierStoneCount??null,t.y]))).digest('hex'),initialTreeSha:createHash('sha256').update(JSON.stringify(sim.treeRecords.map(t=>[t.id,t.cell,t.x,t.z,t.state]))).digest('hex'),sites:[],seasonQuotas:[],negativeControls:[]}:null;
 const phaseEvidence={strategy:industrialStrategy,firstYearLive:null,negativeControls:[],spatialBlockers:[],treeTransitions:[],speedReceipts:[],toolChain:[],capitalBudgets:[],overlapOrders:[]};
 const previousTreeState=new Map(),speedSeen=new Set();
 const actorStart=ledger.actorStart;ledger.actorStart=function(v,ready){const token=actorStart.call(this,v,ready);if(industrial&&sim.gameTime>360&&ready&&v.state==='working'&&v.job&&!v.planting&&sim.toolUsingWorker(v)&&typeof sim.p2.jobs[v.job.type]?.cycle==='function'){
  const t=sim.p2.tools,stock=sim.resources.tools,type=v.job.type,actor=sim.villagers.indexOf(v),key=(stock>0?'tool':'bare')+':'+type+':'+actor;
  if(!speedSeen.has(key)){speedSeen.add(key);phaseEvidence.speedReceipts.push({time:sim.gameTime,actor,type,storedTools:stock,actual:t.actual(),coverage:t.coverage(),factor:t.mult(),personalBase:sim.p2.workInterval(v),cycleBase:sim.p2.jobs[type].cycle(v)*t.mult(),cycle:sim.p2.jobs[type].cycle(v),progressTimer:v.wait,cycleBasis:v.workCycleBasis??null});}
 }return token;};
 function recordForest(){if(!industrial)return;for(const r of sim.treeRecords){const state=sim.saplingIds.has(r.id)?'sapling':sim.stumps.has(r.id)?'stump':sim.removedTrees.has(r.id)?'removed':'mature',old=previousTreeState.get(r.id);
  if(old!==state){if(old!==undefined||state!=='mature'||sim.gameTime>.3)phaseEvidence.treeTransitions.push({time:n(sim.gameTime),id:r.id,cell:r.cell,species:r.species,from:old??null,to:state,growLeft:sim.saplingIds.get?.(r.id)??null,inGather:state==='mature'&&by('gather').some(g=>sim.forestTrees(g).includes(r.id))});previousTreeState.set(r.id,state);}
 }}
 function liveState(){return {time:n(sim.gameTime),stock:resources(sim),population:sim.villagers.length,health:n(sim.resources.health),happiness:n(sim.resources.happiness),buildingSites:sim.buildings.map(b=>({id:b.id,type:b.type,x:b.x,z:b.z,progress:b.progress,inputs:{...b.inputs},materialsRequired:b.materialsRequired,materialsDelivered:b.materialsDelivered,active:b.active})),forage:by('gather').map(b=>sim.forageRangeStats(b)),forest:{mature:sim.treeRecords.filter(r=>!sim.removedTrees.has(r.id)).length,stumps:sim.stumps.size,saplings:sim.saplingIds.size},remainingSurfaceStone:sim.grid.filter(t=>t.type==='rock').reduce((n,t)=>n+t.frontierStoneCount,0),inTransit:sim.groundLots.map(l=>({kind:l.kind,amount:l.amount})),fuelLocal:sim.buildings.reduce((n,b)=>n+(b.inputs?.firewood||0),0)};}
 // A real native save and an exact branch snapshot encode different scopes.
 // Save both original serializations; cold-open and cold-restore in a separate
 // VM, never substitute restored state for the live arm. The full comparison
 // must tell the truth if this H terrain prototype is not save-compatible.
 function rockState(s){return {grid:s.grid.filter(t=>t.type==='rock').map(t=>[t.x,t.z,t.frontierStoneCount,t.boulderIndices?.length]),cleared:[...s.clearedRock].sort((a,b)=>a-b),excavations:s.excavations.map(q=>({key:q.key,stone:q.stone??null,trees:q.trees??null}))};}
 function digestBytes(raw){return createHash('sha256').update(raw).digest('hex')}
 function checkpoint720(){
  const before=h.snapshot.capture(),rock=rockState(sim);assert.ok(sim.save(),'native save failed');const nativeRaw=sim.savedRaw,full=h.snapshot.capture(),fullRaw=JSON.stringify(full);
  assert.equal(typeof nativeRaw,'string');assert.ok(Math.abs(JSON.parse(nativeRaw).gameTime-720)<1e-5);
  const dir=path.resolve(checkpointDir);fs.mkdirSync(dir,{recursive:true});const prefix=`seed-${seed}-${industrialStrategy}-t720`;
  function writeReceipt(name,raw){const file=prefix+'-'+name+'.json',out=path.join(dir,file);fs.writeFileSync(out,raw);assert.equal(digestBytes(fs.readFileSync(out)),digestBytes(raw));return {file,bytes:Buffer.byteLength(raw),sha256:digestBytes(raw)};}
  const receipt={native:writeReceipt('native',nativeRaw),snapshot:writeReceipt('snapshot',fullRaw),saveWithoutSimulationChange:h.snapshot.compare(before,full).equal,liveRockSha256:digestBytes(JSON.stringify(rock))};
  const compare=(a,b)=>{const c=h.snapshot.compare(a,b);return {ok:c.ok,equal:c.equal??false,differenceCount:c.differences?.length??null,firstDifferences:(c.differences||[]).slice(0,10)};};
  try{
   const cold=boot(seed,{tutorial:false,nativeRaw,...(mode==='native'?{}:{variantPatch})});
   receipt.nativeCold={time:n(cold.sim.gameTime),population:cold.sim.villagers.length,stock:resources(cold.sim),compare:compare(full,cold.snapshot.capture()),rockEqual:digestBytes(JSON.stringify(rockState(cold.sim)))===receipt.liveRockSha256};
   const restored=cold.snapshot.restore(JSON.parse(fullRaw));
   receipt.branchRestore={result:restored,compare:restored.ok?compare(full,cold.snapshot.capture()):null,rockEqual:restored.ok&&digestBytes(JSON.stringify(rockState(cold.sim)))===receipt.liveRockSha256};
  }catch(e){receipt.coldError=String(e.message||e);}
  // The live arm has not advanced or loaded anything during the isolated test.
  receipt.liveStillExact=compare(full,h.snapshot.capture());assert.ok(receipt.liveStillExact.equal,'isolated checkpoint audit affected live world');
  return receipt;
 }
 // Read-only geometry to avoid opening roads or relying on an unwalkable rock.
 function accessible(exclude=[]){const w=Math.max(...sim.grid.map(t=>t.x))+1,h=Math.max(...sim.grid.map(t=>t.z))+1;
  const index=(x,z)=>x>=0&&x<w&&z>=0&&z<h?z*w+x:-1,block=new Set(exclude.map(t=>index(t.x,t.z)));
  const neighbors=i=>{const t=sim.grid[i];return [index(t.x+1,t.z),index(t.x-1,t.z),index(t.x,t.z+1),index(t.x,t.z-1)].filter(i=>i>=0)};
  const pass=i=>{const t=sim.grid[i];return !block.has(i)&&t.type!=='water'&&t.type!=='rock'&&(!t.build||['plot','farm'].includes(t.build.type)&&t.build.progress>=1);};
  const start=index(Math.floor(w/2+1.8),Math.floor(h/2+1.8)),dist=new Map([[start,0]]),q=[start];for(let n=0;n<q.length;n++)for(const i of neighbors(q[n]))if(pass(i)&&!dist.has(i)){dist.set(i,dist.get(q[n])+1);q.push(i);}
  return {index,neighbors,dist,footprintReach:cells=>Math.min(...cells.flatMap(t=>neighbors(index(t.x,t.z))).filter(i=>dist.has(i)).map(i=>dist.get(i)))};
 }
 function strictSite(type){const {index}=accessible(),gs=by('gather');for(const [x,z,rot] of api.sites(type,500)){
   const cells=sim.footprintCells(type,x,z,rot),q=sim.clearingQuote(cells,'clearLand');if(q.jobs.size)continue;
   const route=accessible(cells),original=accessible();if(!Number.isFinite(route.footprintReach(cells)))continue;
   if(sim.buildings.some(b=>b.progress>=1&&b.type!=='plot'&&b.type!=='farm'&&Number.isFinite(original.footprintReach(sim.footprintCells(b.type,b.x,b.z,b.rot)))&&!Number.isFinite(route.footprintReach(sim.footprintCells(b.type,b.x,b.z,b.rot)))))continue;
   // A tree, including a currently empty/sapling forage cell, is not allowed
   // to be destroyed by industry construction even if the public quote is zero.
   if(sim.treeRecords.some(r=>!sim.removedTrees.has(r.id)&&cells.some(t=>index(t.x,t.z)===r.cell)&&gs.some(g=>Math.hypot(g.x-r.x,g.z-r.z)<=4.5)))continue;
   return {x,z,rot,obstacles:0,distance:Math.hypot(x-1.8,z-1.8),pathCells:route.footprintReach(cells)};
  }return null;
 }
 function quarry(needed=Infinity){const {index,neighbors,dist}=accessible();const candidates=api.clearingSites('quarry',64).map(t=>({...t,path:Math.min(...neighbors(index(t.x,t.z)).filter(i=>dist.has(i)).map(i=>dist.get(i)))})).filter(t=>Number.isFinite(t.path)&&t.stone>0);
  const cost=t=>(2*t.path+9.23*t.stone)/Math.min(t.stone,needed);
  candidates.sort((a,b)=>(industrialStrategy==='forge-reserve'&&Number.isFinite(needed)?cost(a)-cost(b):a.path/a.stone-b.path/b.stone)||a.path-b.path||b.stone-a.stone||a.z-b.z||a.x-b.x);const t=candidates[0];if(!t)return false;
  act({type:'clearCells',tool:'quarry',cells:[{x:t.x,z:t.z}]});return true;
 }
 function safeFell(){const {index,dist}=accessible(),gs=by('gather');const candidates=api.clearingSites('fell',64).map(t=>({...t,path:dist.get(index(t.x,t.z))??Infinity})).filter(t=>Number.isFinite(t.path)&&t.wood>0&&!sim.treeRecords.some(r=>r.cell===index(t.x,t.z)&&(gs.some(g=>Math.hypot(g.x-r.x,g.z-r.z)<=4.96)||(unified||industrialStrategy!=='wood-first')&&sim.saplingIds.has(r.id))));
  candidates.sort((a,b)=>a.path/a.wood-b.path/b.wood||a.path-b.path||a.z-b.z||a.x-b.x);const t=candidates[0];if(!t)return false;act({type:'clearCells',tool:'fell',cells:[{x:t.x,z:t.z}]});return true;
 }
 const unboundPending=k=>sim.groundLots.filter(l=>l.kind===k&&!l.dest&&!l.mill).reduce((sum,l)=>sum+l.amount,0);
 const overlappedSites=new Set();let previousCapital=null;
 function capitalBudget(){const mine=by('mine')[0],smith=by('blacksmith')[0],siteRemaining=(b,c)=>b?Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0)):c;
  return {centralWood:sim.resources.wood,spendableWood:sim.p2.woodPolicy.available(),unboundWood:unboundPending('wood'),centralStone:sim.resources.stone,unboundStone:unboundPending('stone'),constructionWoodNotYetAssigned:siteRemaining(mine,5)+siteRemaining(smith,7),smithLocalWood:smith?.inputs?.wood||0,forgeAdditionalWood:sim.deliveries.tools>0?0:Math.max(0,1-(smith?.inputs?.wood||0)),smithLocalOre:smith?.inputs?.ore||0,centralOre:sim.resources.ore,completedTool:sim.deliveries.tools||0};}
 let testedClear=false;
 function negative(a,label){const before=h.snapshot.capture(),r=act(a,{allowFail:true}),after=h.snapshot.capture(),same=h.snapshot.compare(before,after);assert.equal(r.ok,false,label);assert.ok(same.ok&&same.equal,label+' affected snapshot');phaseEvidence.negativeControls.push({time:n(sim.gameTime),label,ok:r.ok,unchanged:same.equal});}
 function industrialStage(t){
  if(!phaseEvidence.firstYearLive){phaseEvidence.firstYearLive=liveState();const s=strictSite('blacksmith');if(s)negative({type:'build',building:'blacksmith',x:s.x,z:s.z,rot:s.rot},'no initial stone for smith');}
  if(!testedClear&&sim.deliveries.stone>0){const a=actions.find(a=>a.action.type==='clearCells'&&a.action.tool==='quarry'&&a.result.ok&&a.action.cells.every(c=>sim.grid.find(t=>t.x===c.x&&t.z===c.z).type!=='rock'));if(a){negative(a.action,'same depleted rock rejected');testedClear=true;}}
  const budget=capitalBudget(),encoded=JSON.stringify(budget);if(encoded!==previousCapital){phaseEvidence.capitalBudgets.push({time:n(t),...budget});previousCapital=encoded;}
  if(sim.deliveries.tools>0)return;
  if(sim.excavations.length)return;
  const unfinished=sim.buildings.filter(b=>b.progress<1);
  if(unfinished.length){
   // One bounded overlap after ALL building wood is actually delivered and a
   // builder is already working. Do not dispatch clearing ahead of supplies.
   const b=unfinished[0],reserve=b.type==='mine'?8:b.type==='blacksmith'?1:0;
   if(industrialStrategy==='forge-reserve'&&unfinished.length===1&&reserve>0&&b.progress>0&&b.materialsDelivered>=b.materialsRequired&&b.workers.length&&!overlappedSites.has(b.id)&&budget.centralWood+budget.unboundWood<reserve){
    if(safeFell()){overlappedSites.add(b.id);phaseEvidence.overlapOrders.push({time:n(t),buildingId:b.id,type:b.type,progress:b.progress,constructionMaterials:b.materialsDelivered,plannedWood:reserve,...budget});}
   }
   return;
  }
  const type=!by('mine').length?'mine':!by('blacksmith').length?'blacksmith':null;
  const requiredWood=type==='mine'?5:type==='blacksmith'?7:1,requiredStone=type?5:0;
  // Build one link at a time. Keep real cooking/firewood orders and existing
  // food fields. No additional clearing inside the protected gather ring.
  if(industrialStrategy!=='wood-first'){
   // One outstanding clearing order, count only actual unbound in-transit
   // commodities to avoid repeating a job just before its delivery. Never
   // count a sapling, nor a local input reserved by another building.
   const pending=unboundPending,requiredBudget=industrialStrategy==='forge-reserve'&&type==='blacksmith'?8:requiredWood,stoneShortfall=requiredStone-(sim.resources.stone||0)-pending('stone');
   if(stoneShortfall>0){if(!quarry(stoneShortfall)&&!phaseEvidence.spatialBlockers.includes('no accessible rock'))phaseEvidence.spatialBlockers.push('no accessible rock');return;}
   if((sim.resources.wood||0)+pending('wood')<requiredBudget){if(!safeFell()&&!phaseEvidence.spatialBlockers.includes('no accessible non-forage mature-only wood'))phaseEvidence.spatialBlockers.push('no accessible non-forage mature-only wood');return;}
   // Promised/in-transit stocks avoid duplicate orders but don't finance a
   // building; keep waiting for actual warehouse receipt before construction.
   if((sim.resources.wood||0)<requiredBudget||(sim.resources.stone||0)<requiredStone||industrialStrategy==='forge-reserve'&&budget.spendableWood<requiredBudget)return;
  }else{
   if((sim.resources.wood||0)<requiredWood){if(!safeFell()&&!phaseEvidence.spatialBlockers.includes('no accessible non-forage wood'))phaseEvidence.spatialBlockers.push('no accessible non-forage wood');return;}
   if(requiredStone&&(sim.resources.stone||0)<requiredStone){if(!quarry()&&!phaseEvidence.spatialBlockers.includes('no accessible rock'))phaseEvidence.spatialBlockers.push('no accessible rock');return;}
  }
  if(type){const s=strictSite(type);if(!s){if(!phaseEvidence.spatialBlockers.includes('no clean reachable '+type))phaseEvidence.spatialBlockers.push('no clean reachable '+type);return;}
   if(order(type,s)){const b=by(type).at(-1);act({type:'setStopAt',buildingId:b.id,value:type==='mine'?2:1});phaseEvidence.toolChain.push({time:n(sim.gameTime),type,site:s,physicalStock:resources(sim),materialsRequired:b.materialsRequired,preOrderCapital:budget});}
  }
 }

 const by=type=>sim.buildings.filter(b=>b.type===type);
 function act(a,{allowFail=false}={}){const result=api.execute(a);actions.push({time:n(sim.gameTime),action:a,result});if(!allowFail)assert.ok(result.ok,JSON.stringify({a,result}));return result;}
 function order(type,preferred=null){const site=preferred||bestSite(h,type,policy);if(!site)return false;
  const action={type:'build',building:type,x:site.x,z:site.z,rot:site.rot};
  const result=act(action,{allowFail:true});
  if(!result.ok)return false;
  const milestone=type+'-ordered';if(!milestones[milestone])milestones[milestone]={time:n(sim.gameTime),site,stock:resources(sim)};
  if(type==='gather'||type==='fisher'&&unified||fieldFirst&&type==='plot')act({type:'setPriority',buildingId:result.result.buildingId,priority:3});
  return true;
 }
 function fell(count,protect=true){
  const gs=by('gather'),possible=api.clearingSites('fell',64);
  possible.sort((a,b)=>{
   const score=t=>{let p=sim.grid.find(q=>q.x===t.x&&q.z===t.z);return Math.hypot(p.wx-1.8,p.wz-1.8)+(protect&&gs.some(g=>Math.hypot(g.x-p.wx,g.z-p.wz)<(fieldFirst?4.96:4.7))?50:0)};
   return score(a)-score(b)
  });
  const chosen=possible.slice(0,count);if(!chosen.length)return;
  act({type:'clearCells',tool:'fell',cells:chosen.map(({x,z})=>({x,z}))});
 }
 const mark=()=>{for(const k of ['wood','food','stone','firewood','rawGrain','ore','tools'])if(!milestones[k]&&sim.deliveries[k]>0)milestones[k]={time:n(sim.gameTime),delivered:sim.deliveries[k],stock:resources(sim),population:sim.villagers.length,health:n(sim.resources.health)};
  for(const b of sim.buildings)if(b.progress>=1&&!milestones[b.type+'-complete'])milestones[b.type+'-complete']={time:n(sim.gameTime),id:b.id,stock:resources(sim)};
  if(!milestones.firstDeparture&&sim.villagers.length<5)milestones.firstDeparture={time:n(sim.gameTime),population:sim.villagers.length};
 };
 function fishSite(){
  const candidates=api.sites('fisher',500).map(([x,z,rot])=>{const cells=sim.footprintCells('fisher',x,z,rot),q=sim.clearingQuote(cells,'clearLand');
   const pathCells=accessible(cells).footprintReach(cells),data=sim.fisheryStats({type:'fisher',x,z,rot},new Set(cells));
   const obstacles=[...q.jobs.values()].reduce((n,j)=>n+(j.trees?.length||j.stone||0),0);
   return {x,z,rot,pathCells,obstacles,wood:q.wood,stone:q.stone,quota:data.seasonCapacity,adjacent:data.adjacentWater,estimatedCost:10*obstacles+2*pathCells};
  }).filter(c=>Number.isFinite(c.pathCells));
  candidates.sort((a,b)=>Math.max(0,13-a.quota)-Math.max(0,13-b.quota)||a.estimatedCost-b.estimatedCost||a.pathCells-b.pathCells||b.quota-a.quota);
  foodEvidence.legalFishSites=candidates.slice(0,12);return candidates[0];
 }
 if(unified){
  const type=policy==='fishing'?'fisher':'gather',site=type==='fisher'?fishSite():bestSite(h,'gather','field-first');
  foodEvidence.initialCamp=site??null;
  if(site)assert.ok(order(type,site),'free camp order rejected');else foodEvidence.blocker='no accessible legal adjacent-water camp';
 }else if(mode.startsWith('camp')){
  assert.ok(order('gather'),'free camp order rejected');
 }else{
  // Cost rejection is observed via the exact public GameAPI, no fabricated inventory.
  assert.equal(order('gather'),false);
  fell(3,false);
 }
 let nextSample=0,firstFell=false;
 for(let step=0;sim.gameTime<limit-1e-5;step++){
  // Bounded public ticks. Only decisions at 1s intervals; milestones observed at
  // every .25s rather than approximating from a season snapshot.
  if(step%4===0){
   const t=sim.gameTime;
   if(!mode.startsWith('camp')&&!by('gather').length&&sim.resources.wood>=sim.buildingDefs.gather.cost.wood)order('gather');
   if(mode.startsWith('camp')){
    if(localFloor&&t<90)for(const p of by('plot').filter(p=>p.progress>=1&&p.crop!=='beans'))act({type:'setFieldCrop',buildingId:p.id,crop:'beans'});
    const camp=by(unified&&policy==='fishing'?'fisher':'gather')[0];
    if(unified){
     if(camp?.progress>=1&&milestones.food){
      const newOrder=sim.buildings.some(b=>b.progress<1&&b.type!=='hall'),fields=by('plot'),sown=fields.filter(p=>p.sown?.some(Boolean)).length;
      // Same legal resource/heat policy on all arms, except farm pays for
      // spring field(s) before heat infrastructure. Preserve forest camp.
      const wantField=policy==='farm'&&t<90&&(fields.length===0&&t<65||fields.length===1&&sown===1&&t<58);
      const needed=wantField?1:!by('lumber').length?4:!by('woodcutter').length?4:0;
      if(!newOrder&&!sim.excavations.length&&needed&&sim.p2.woodPolicy.available()+unboundPending('wood')<needed)safeFell();
      if(!newOrder&&sim.p2.woodPolicy.available()>=needed){
       if(wantField){const s=strictSite('plot');if(s)order('plot',s);}
       else if(!by('lumber').length){const s=bestSite(h,'lumber','field-first');if(s?.outside>=6&&s?.obstacles===0)order('lumber',s);}
       else if(by('lumber').every(b=>b.progress>=1)&&!by('woodcutter').length){const s=strictSite('woodcutter');if(s)order('woodcutter',s);}
      }
     }
    }else if(camp.progress>=1){
     if(industrial&&t>=360){industrialStage(t);}else{
     if(!firstFell){fell(fieldFirst?1:2);firstFell=true;}
     const newOrder=sim.buildings.some(b=>b.progress<1&&b.type!=='hall');
     if(fieldFirst){
      // One clearing order at a time. Until the first field actually has a
      // sown crop, do not keep feeding construction/clearing priority above
      // food or seed a second unfinished field. Keep both gather posts.
      if(t<90){
       const fields=by('plot'),sown=fields.filter(p=>p.sown?.some(Boolean)).length;
       const want=fields.length===0&&t<72||fields.length===1&&sown===1&&t<67;
       if(want&&!newOrder){if(sim.resources.wood>=1&&milestones.food)order('plot');else if(!sim.excavations.length&&sim.resources.wood<1)fell(1);}
      }else{
       const needWood=by('lumber').length===0?4:by('woodcutter').length===0?4:0;
       if(needWood&&!sim.excavations.length&&!newOrder&&sim.resources.wood<needWood)fell(1);
       if(!newOrder){if(!by('lumber').length&&sim.resources.wood>=4)order('lumber');else if(!by('woodcutter').length&&sim.resources.wood>=4&&by('lumber').some(b=>b.progress>=1))order('woodcutter');}
      }
     }else{
     const needWood=by('lumber').length===0?4:by('woodcutter').length===0?4:by('plot').length<3?1:0;
     if(needWood&&!sim.excavations.length&&sim.resources.wood<needWood)fell(2);
     if(!newOrder&&sim.excavations.length<=1){
      // Put early food infrastructure ahead of optional mine/ore or houses.
      if(t<(balanced?82:75)&&milestones.food&&by('plot').length<(balanced?3:2)&&sim.resources.wood>=1)order('plot');
      else if(!by('lumber').length&&sim.resources.wood>=4&&t>=35)order('lumber');
      else if(!by('woodcutter').length&&sim.resources.wood>=4&&by('lumber').some(b=>b.progress>=1))order('woodcutter');
      else if(t>=90&&by('plot').length<3&&sim.resources.wood>=1&&by('lumber').length&&by('woodcutter').length)order('plot');
     }
     }
     }
    }
   }
  }
  assert.ok(api.advance(Math.min(.25,limit-sim.gameTime)).ok);
  mark();recordForest();
  if(industrial&&Math.abs(sim.gameTime-720)<1e-5&&!phaseEvidence.strict720){phaseEvidence.strict720={state:liveState(),capital:capitalBudget(),deliveries:{...sim.deliveries},toolInWarehouse:sim.deliveries.tools>0};if(checkpointDir)phaseEvidence.checkpoint720=checkpoint720();}
  if(unified&&[90,180,270,360].some(t=>Math.abs(t-sim.gameTime)<1e-5)){
   // The native world has already transitioned; retain its previous season
   // ledger by reading the key, never resetting on a query.
   const forest=sim.resources.forestForage,fishing=sim.resources.fisheryForage;
   foodEvidence.seasonQuotas.push({time:n(sim.gameTime),forest:forest?JSON.parse(JSON.stringify(forest)):null,fishing:fishing?JSON.parse(JSON.stringify(fishing)):null,buildings:by('gather').map(b=>({id:b.id,...sim.forageRangeStats(b)})).concat(by('fisher').map(b=>({id:b.id,...sim.fisheryStats(b)})))});
  }
  if([90,150,165,175,180,270,360,450,510,525,535,540,630,720].some(t=>Math.abs(t-sim.gameTime)<1e-5))stageSnapshots.push({time:n(sim.gameTime),stock:resources(sim),foodInTransit:sim.groundLots.filter(l=>l.kind==='food'||l.kind==='rawGrain').reduce((n,l)=>n+l.amount,0),sown:sim.cropBeds.filter(b=>b.stage>0).length,forage:by('gather').map(b=>sim.forageRangeStats(b))});
  if(sim.gameTime+1e-5>=nextSample){samples.push({time:n(sim.gameTime),stock:resources(sim),p:sim.villagers.length,h:n(sim.resources.health),states:sim.villagers.map(v=>v.state)});nextSample+=15;}
  if(stopAfterTool&&sim.gameTime>=720-1e-5&&sim.deliveries.tools>0)break;
 }
 const report=ledger.result(),periods=report.periods;
 if(unified){
  foodEvidence.sites=sim.buildings.map(b=>({id:b.id,type:b.type,x:b.x,z:b.z,progress:b.progress,footprint:sim.footprintCells(b.type,b.x,b.z,b.rot).map(t=>[t.x,t.z]),...(b.type==='gather'?{forage:sim.forageRangeStats(b)}:b.type==='fisher'?{fishery:sim.fisheryStats(b)}:{})}));
  const drops=new Map(report.events.filter(e=>e.type==='drop').map(e=>[e.lotId,e]));
  foodEvidence.industries={};
  for(const role of ['gather','fisher','farm','lumber','woodcutter','clearing']){
   const prod=[...drops.values()].filter(e=>e.role===role),ids=new Set(prod.map(e=>e.lotId)),arrivals=report.events.filter(e=>e.type==='delivery'&&ids.has(e.id));
   const workRole=role==='clearing'?'clear:tree':role,transportRole=role==='farm'?['transport:plot','transport:farm']:['transport:'+role];
   const sums=keys=>Object.fromEntries(['work','walk','haul','wait','idle','other'].map(k=>[k,periods.reduce((n,p)=>n+keys.reduce((n,key)=>n+(p.byRole[key]?.[k]||0),0),0)]));
   const time=sums([workRole]),transport=sums(transportRole),produced=prod.reduce((n,e)=>n+e.amount,0),delivered=arrivals.reduce((n,e)=>n+Object.values(e.deliveryDelta).reduce((a,b)=>a+b,0),0);
   foodEvidence.industries[role]={produced,delivered,firstDelivery:arrivals[0]?.t??null,lots:prod.length,work:time,transport,workPerProduced:produced?time.work/produced:null,workWalkHaulPerDelivered:delivered?(time.work+time.walk+transport.haul)/delivered:null,deliveryEvidence:arrivals.map(e=>({t:e.t,id:e.id,kind:e.kind,amount:e.amount,deliveryDelta:e.deliveryDelta})),sourceJobs:prod.map(e=>({t:e.t,lotId:e.lotId,amount:e.amount,buildingId:e.buildingId,crop:e.crop}))};
  }
  foodEvidence.oracle={recipeCalls:periods.reduce((n,p)=>n+p.recipeCalls,0),failures:periods.reduce((n,p)=>n+p.recipeFailures,0),unverified:periods.reduce((n,p)=>n+p.unverifiedRecipes,0),sources:report.events.filter(e=>e.type==='source-action'),byJob:{}};
  for(const e of report.events.filter(e=>e.type==='recipe'&&e.expected)){const row=foodEvidence.oracle.byJob[e.job]??={calls:0,success:0,failed:0};row.calls++;if(e.ok)row.success++;if(!e.matched)row.failed++;}
 }
 const firstFood=report.events.find(e=>e.type==='delivery'&&(e.deliveryDelta?.food||0)>0),shortageEvents=report.events.filter(e=>e.type==='consume'&&e.reason==='daily'&&e.requested-e.actual>1e-8);
 let beforeFood=0,afterFood=0;for(const e of shortageEvents){const dt=tickDt.get(Math.round(e.t*1e6));assert.ok(dt>0,'unbound shortage dt');if(!firstFood||e.seq<firstFood.seq)beforeFood+=dt;else afterFood+=dt;}
 assert.ok(Math.abs(beforeFood+afterFood-periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<1e-6,'daily shortage closure');
 if(industrial){phaseEvidence.end=liveState();phaseEvidence.toolDeliveryEvents=report.events.filter(e=>e.type==='delivery'&&((e.deliveryDelta?.tools||0)>0||(e.deliveryDelta?.ore||0)>0)).map(e=>({t:e.t,source:e.source,kind:e.kind,deliveryDelta:e.deliveryDelta}));phaseEvidence.sourceReceipts=report.events.filter(e=>e.type==='source-action');phaseEvidence.recipeSummary={};for(const e of report.events.filter(e=>e.type==='recipe'&&e.expected)){const b=phaseEvidence.recipeSummary[e.job]??={calls:0,success:0,mismatches:0};b.calls++;if(e.ok)b.success++;if(!e.matched)b.mismatches++;}phaseEvidence.productionReceipts=report.events.filter(e=>e.type==='recipe'&&['mine','blacksmith','woodcutter','lumber'].includes(e.job)&&e.ok).map(e=>({t:e.t,job:e.job,actor:e.actor,buildingId:e.buildingId,actual:e.actual,expected:e.expected,matched:e.matched}));}
 const metrics={firstActualFoodSec:firstFood?.t??null,earlyFoodShortfallSeconds:beforeFood,laterFoodShortfallSeconds:afterFood,stageSnapshots,raidEvents:report.events.filter(e=>e.type==='consume'&&e.reason==='raid').map(e=>({t:e.t,requested:e.requested,consumed:e.actual})),
  raidRequested:periods.reduce((n,p)=>n+(p.foodRequested.raid||0),0),raidConsumed:periods.reduce((n,p)=>n+(p.consumed.raid||0),0),dailyRequested:periods.reduce((n,p)=>n+(p.foodRequested.daily||0),0),dailyConsumed:periods.reduce((n,p)=>n+(p.consumed.daily||0),0),
  sowEvents:report.events.filter(e=>e.type==='sow').map(e=>({t:e.t,crop:e.crop,buildingId:e.buildingId})),harvestEvents:report.events.filter(e=>e.type==='drop'&&e.crop).map(e=>({t:e.t,amount:e.amount,crop:e.crop.crop,buildingId:e.crop.buildingId}))};
 return {seed,mode,policy,layout,industrial,foodEvidence:unified?foodEvidence:undefined,actualElapsed:n(sim.gameTime),phaseEvidence:industrial?phaseEvidence:undefined,metrics,variantSourceSha256:sha,initial,initialFoodTypes,initialSites,initialMap,actions,limit,milestones,samples,end:resources(sim),endPopulation:sim.villagers.length,endHealth:n(sim.resources.health),totalDelivered:{...sim.deliveries},actualYears:report.years,periods:periods.map(p=>({year:p.year,season:p.season,seconds:p.seconds,minFood:p.minFood,minHealth:p.minHealth,minPopulation:p.minPopulation,foodShortfallSeconds:p.foodShortfallSeconds,heatShortfallSeconds:p.heatShortfallSeconds,...(unified?{foodRequested:p.foodRequested}:{}),foodConsumed:p.consumed,heatBurn:p.heatBurn,heatDemand:p.heatDemand,gather:p.byRole.gather??null,construction:p.byRole.construction??null,actorCounts:p.counts,byRole:p.byRole,produced:p.commodityProduction,delivered:p.commodityDelivered,populationClosure:p.populationClosure,...(industrial||unified?{recipeCalls:p.recipeCalls,unverifiedRecipes:p.unverifiedRecipes,recipeFailures:p.recipeFailures}:{oldRecipeOracleMismatches:p.recipeFailures})}))};
}
async function rockProbe(seed){
 const {boot,sha}=await nativeBoot('paid'),h=boot(seed,{tutorial:false}),{api,sim}=h;
 const site=api.clearingSites('quarry',64).find(s=>s.stone>=2);
 assert.ok(site);const cell=sim.grid.find(t=>t.x===site.x&&t.z===site.z);
 assert.equal(site.stone,cell.frontierStoneCount);assert.equal(site.stone,cell.boulderIndices.length);
 const a={type:'clearCells',tool:'quarry',cells:[{x:site.x,z:site.z}]};
 assert.ok(api.execute(a).ok);
 let first=null;
 for(let i=0;i<420&&sim.deliveries.stone<site.stone;i++){assert.ok(api.advance(.25).ok);if(!first&&sim.deliveries.stone>0)first=n(sim.gameTime);if(!formalMaterialEntities&&first)break;}
 assert.ok(first,'stone not delivered');assert.equal(sim.deliveries.stone,site.stone);assert.equal(sim.resources.stone,site.stone);
 assert.equal(cell.type,'grass');assert.equal(api.execute(a).ok,false);
 return {seed,quantityVisible:site.stone,firstDeliveredSec:first,delivered:sim.deliveries.stone,secondOrderRejected:true,sourceSha256:sha,note:formalMaterialEntities?'real v2 individual stone depletion; see formal material entity contracts for save migration':'one legal whole pile (aggregate per-unit work); no claim of partial depletion or native save migration'};
}
// Short candidate-only real GameAPI contract. No longrun, no resource grants:
// check first-built ownership, same-season persistence and owner removal.
// Not a third economic route or a claim about full deterministic cold replay.
async function unifiedFishProbe(){
 const {boot,sha}=await nativeBoot('camp-unified','near-60'),ledger=makeLaborLedger({recipeObserver:observeUnifiedFoodJob,sourceObserver:hSourceObserver});
 const variantPatch=s=>{s.policies.forage={perTreeSeasonYield:.5,perCellSeasonYield:1};};
 const h=boot(11,{tutorial:false,ledger,variantPatch}),{api,sim,snapshot}=h;
 const actions=[],eth=(a,ok=true)=>{const r=api.execute(a);actions.push({t:n(sim.gameTime),action:a,ok:r.ok});assert.equal(r.ok,ok);return r;};
 const step=()=>assert.ok(api.advance(.25).ok);
 const hut=(x,z,rot)=>{const r=eth({type:'build',building:'fisher',x,z,rot}),b=sim.buildings.find(b=>b.id===r.result.buildingId);eth({type:'setPriority',buildingId:b.id,priority:3});return b;};
 const used=()=>JSON.parse(JSON.stringify(sim.resources.fisheryForage??null)),keys=b=>sim.fisheryWaterTiles(b).map(t=>t.z*(Math.max(...sim.grid.map(q=>q.x))+1)+t.x);
 const A=hut(6,8,0);while(!sim.deliveries.food&&sim.gameTime<50)step();assert.ok(sim.deliveries.food>0);
 const before=used(),statsA=sim.fisheryStats(A);assert.ok(Object.keys(before.used).length>0);
 // Same physical building/site proposal is rejected without any state mutation.
 const rejectedBefore=snapshot.capture();eth({type:'build',building:'fisher',x:6,z:8,rot:0},false);
 assert.ok(snapshot.compare(rejectedBefore,snapshot.capture()).equal);
 // Native save carries the complete world season ledger, not the hut.
 sim.save();const raw=sim.savedRaw,native=JSON.parse(raw),cold=boot(11,{tutorial:false,nativeRaw:raw,variantPatch}),coldA=cold.sim.buildings.find(b=>b.id===A.id);
 assert.equal(JSON.stringify(native.resources.fisheryForage),JSON.stringify(before));assert.equal(JSON.stringify(cold.sim.resources.fisheryForage),JSON.stringify(before));
 assert.equal(cold.sim.fisheryStats(coldA).seasonRemaining,statsA.seasonRemaining);
 const candidates=api.sites('fisher',500).map(([x,z,rot])=>({x,z,rot,stats:sim.fisheryStats({type:'fisher',x,z,rot}),clear:sim.clearingQuote(sim.footprintCells('fisher',x,z,rot),'clearLand').jobs.size}))
 .filter(x=>x.stats.sharedWaterCells>0).sort((a,b)=>a.clear-b.clear||b.stats.waterCells-a.stats.waterCells);
 const second=candidates[0];let B=null,ownedA=keys(A),ownedB=[],beforeB=null,afterB=null;
 if(second){B=hut(second.x,second.z,second.rot);ownedB=keys(B);assert.ok(ownedB.length>=3&&ownedB.every(k=>!ownedA.includes(k)));assert.equal(JSON.stringify(used()),JSON.stringify(before));}
 while(sim.gameTime<60)step();
 const beforeRemove=used();if(B)beforeB=sim.fisheryStats(B);eth({type:'demolish',buildingId:A.id});
 const afterRemove=used();assert.equal(JSON.stringify(afterRemove),JSON.stringify(beforeRemove));
 if(B){afterB=sim.fisheryStats(B);assert.ok(afterB.waterCells>beforeB.waterCells);assert.equal(afterB.seasonRemaining,keys(B).filter(k=>!afterRemove.used[k]).length);}
 // Rebuild prior camp only if the now-later building has >=3 exclusive water cells.
 const canRebuild=api.sites('fisher',500).find(([x,z])=>x===6&&z===8);let rebuilt=null,C=null;
 if(canRebuild){C=hut(...canRebuild);const newUsed=used();assert.equal(JSON.stringify(newUsed),JSON.stringify(afterRemove));rebuilt={id:C.id,stats:sim.fisheryStats(C)};}
 assert.ok(B||C,'no living camp for rollover probe');
 while(sim.gameTime<90-1e-5)step();const last=used();assert.equal(last.key,4);
 for(const [id,v] of Object.entries(beforeRemove.used))assert.equal(last.used[id],v);
 const readBefore=used();sim.fisheryStats(B||C);assert.equal(JSON.stringify(used()),JSON.stringify(readBefore));
 while(sim.gameTime<130&&used()?.key===4)step();const next=used();assert.equal(next.key,5);assert.ok(Object.keys(next.used).length>=1&&Object.keys(next.used).length<=2);
 const report=ledger.result();assert.equal(report.periods.reduce((n,p)=>n+p.recipeFailures,0),0);
 return {kind:'unified-fishery-short-native-contract',base,sourceTree,variantSourceSha256:sha,seed:11,actions,firstSeasonLedger:before,statsA,duplicateRejectedSnapshotEqual:true,save:{bytes:Buffer.byteLength(raw),sha256:createHash('sha256').update(raw).digest('hex'),coldLedgerEqual:true,coldRemainingEqual:true},secondSite:second??null,disjoint:B?ownedB.every(k=>!ownedA.includes(k)):null,beforeRemove,afterRemove,beforeB,afterB,rebuilt,last,next,actualElapsed:n(sim.gameTime),oracleFailures:0};
}
function compactRun(run){
 const years=run.actualYears.map(y=>({year:y.year,seconds:y.seconds,readySeconds:y.readySeconds,foodRequested:y.foodRequested,consumed:y.consumed,heatBurn:y.heatBurn,heatDemand:y.heatDemand,counts:y.counts}));
 const samples=run.samples.filter((p,i)=>i===0||i===run.samples.length-1||Math.abs(p.time%90)<.3).map(({states,...p})=>p);
 const periods=run.periods.map(({actorCounts,byRole,...p})=>({...p,workRoles:byRole}));
 return JSON.parse(JSON.stringify({...run,actualYears:years,samples,periods},(_,v)=>typeof v==='number'&&Number.isFinite(v)?Math.round(v*1000)/1000:v));
}
// Bounded read-back of the actual persisted research checkpoint. The original
// continuous A arm issued no new player orders from t720 to t780. This replay
// uses precisely the same no-order interval, compares observed t780 state and
// first forged event, and then stops at actual warehouse delivery or t810.
async function resumeCheckpoint(){
 const prior=JSON.parse(fs.readFileSync(opts['resume-receipt'],'utf8')),r=prior.runs.find(r=>r.seed===11&&r.phaseEvidence?.strategy==='stone-first');
 assert.ok(r&&r.actualElapsed===780&&prior.sourceTree===sourceTree,'checkpoint receipt/source mismatch');
 assert.ok(!r.actions.some(a=>a.time>=720),'unexpected player activity in original continuation');
 const {boot,sha}=await nativeBoot(r.mode,r.layout);assert.equal(sha,r.variantSourceSha256,'transformed engine mismatch');
 const expected=r.phaseEvidence.checkpoint720,dir=path.resolve(opts['checkpoint-dir']);
 function read(x){const raw=fs.readFileSync(path.join(dir,path.basename(x.file)));assert.equal(raw.length,x.bytes);assert.equal(createHash('sha256').update(raw).digest('hex'),x.sha256);return raw.toString('utf8');}
 const raw=read(expected.native),full=JSON.parse(read(expected.snapshot)),ledger=makeLaborLedger({recipeObserver:observeHJob,sourceObserver:hSourceObserver});
 const h=boot(11,{nativeRaw:raw,tutorial:false,ledger,variantPatch:s=>{s.policies.forage={perTreeSeasonYield:.5,perCellSeasonYield:1};}}),{api,sim,snapshot}=h;
 const restored=snapshot.restore(full),comparison=snapshot.compare(full,snapshot.capture());assert.ok(restored.ok&&comparison.ok&&comparison.equal,'exact persisted H snapshot restore failed');
 const rock={grid:sim.grid.filter(t=>t.type==='rock').map(t=>[t.x,t.z,t.frontierStoneCount,t.boulderIndices?.length]),cleared:[...sim.clearedRock].sort((a,b)=>a-b),excavations:sim.excavations.map(q=>({key:q.key,stone:q.stone??null,trees:q.trees??null}))};
 assert.equal(createHash('sha256').update(JSON.stringify(rock)).digest('hex'),expected.liveRockSha256,'H terrain/active clearing signature');
 function observed(){return {time:n(sim.gameTime),stock:resources(sim),population:sim.villagers.length,health:n(sim.resources.health),happiness:n(sim.resources.happiness),buildingSites:sim.buildings.map(b=>({id:b.id,type:b.type,x:b.x,z:b.z,progress:b.progress,inputs:{...b.inputs},materialsRequired:b.materialsRequired,materialsDelivered:b.materialsDelivered,active:b.active})),forage:sim.buildings.filter(b=>b.type==='gather').map(b=>sim.forageRangeStats(b)),forest:{mature:sim.treeRecords.filter(r=>!sim.removedTrees.has(r.id)).length,stumps:sim.stumps.size,saplings:sim.saplingIds.size},remainingSurfaceStone:sim.grid.filter(t=>t.type==='rock').reduce((n,t)=>n+t.frontierStoneCount,0),inTransit:sim.groundLots.map(l=>({kind:l.kind,amount:l.amount})),fuelLocal:sim.buildings.reduce((n,b)=>n+(b.inputs?.firewood||0),0)};}
 const lotTrail=[],upper=Math.min(Number(opts.until||810),810);assert.ok(upper>=780,'resume must first recheck witnessed t780');let compared780=null,lastLotKey=null;
 for(let steps=0;sim.gameTime<upper-1e-5;steps++){
  assert.ok(api.advance(Math.min(.25,upper-sim.gameTime)).ok);
  const lots=sim.groundLots.filter(l=>l.kind==='tool').map(l=>({id:l.id,amount:l.amount,kind:l.kind,source:l.source,worker:l.worker?sim.villagers.indexOf(l.worker):null,workerState:l.worker?.state??null,workerLot:l.worker?.lot?.id??null,workerCarry:l.worker?.carry??null,x:l.x,z:l.z}));
  const key=JSON.stringify(lots.map(l=>[l.id,l.worker,l.workerState,l.workerCarry,l.workerLot]));if(key!==lastLotKey){lastLotKey=key;lotTrail.push({time:n(sim.gameTime),storedTools:sim.resources.tools,lots});}
  if(Math.abs(sim.gameTime-780)<1e-5){const rawObserved=observed(),old=r.phaseEvidence.end,actual=JSON.parse(JSON.stringify(rawObserved,(_,v)=>typeof v==='number'&&Number.isFinite(v)?Math.round(v*1000)/1000:v));const differences=Object.keys(old).filter(k=>JSON.stringify(old[k])!==JSON.stringify(actual[k]));compared780={actual,sameObservedState:differences.length===0,differences,rawSerializationDifferences:Object.keys(old).filter(k=>JSON.stringify(old[k])!==JSON.stringify(rawObserved[k])),comparisonPrecision:'same 0.001 numeric compact receipt precision; not a full t780 snapshot'};if(differences.length)break;}
  if(sim.gameTime>=780-1e-5&&sim.deliveries.tools>0)break;
 }
 const report=ledger.result(),drop=report.events.find(e=>e.type==='drop'&&e.kind==='tool'),forge=report.events.find(e=>e.type==='recipe'&&e.job==='blacksmith'&&e.ok),arrival=report.events.find(e=>e.type==='delivery'&&e.kind==='tool'&&(e.deliveryDelta?.tools||0)>0);
 const oldForge=r.phaseEvidence.productionReceipts.find(e=>e.job==='blacksmith'&&e.t>=720),forgeTimeEqual=!!(forge&&oldForge&&Math.abs(forge.t-oldForge.t)<1e-5),linkedLot=!!(drop&&arrival&&drop.lotId===arrival.id);
 return {kind:'zero-resource-frontier-restored-tool-delivery-not-golden',base,sourceTree,variantSourceSha256:sha,priorHead:prior.base,checkpoint:expected,exactRestore:comparison.equal,rockSignatureEqual:true,playerActions:0,compared780,forgeTimeEqual,forge:forge?{time:forge.t,actual:forge.actual,expected:forge.expected,matched:forge.matched}:null,drop,lotTrail,arrival,linkedLot,actualElapsed:n(sim.gameTime),end:observed(),periods:report.periods.map(p=>({year:p.year,season:p.season,seconds:p.seconds,foodShortfallSeconds:p.foodShortfallSeconds,heatShortfallSeconds:p.heatShortfallSeconds,foodRequested:p.foodRequested,consumed:p.consumed,recipeFailures:p.recipeFailures,populationClosure:p.populationClosure,transport:p.byRole['transport:blacksmith']}))};
}
const runs=[];
if(opts['check-transform']==='1'){
 const variants=[['native','stock'],...['paid','camp-steady','camp-fast','camp-unified'].flatMap(mode=>['stock','near-60'].map(layout=>[mode,layout])),...['stock','near-60'].map(layout=>['camp-unified',layout,'C'])].map(([mode,layout,anchor='D'])=>{const source=transformed(mode,layout,anchor);new vm.Script(source,{filename:'frontier-check-'+mode+'-'+layout+'-'+anchor+'.js'});return {mode,layout,anchor,sha256:createHash('sha256').update(source).digest('hex')};});
 console.log(JSON.stringify({kind:'frontier-source-anchor-compile-only',base,sourceTree,variants},null,2));
}else if(opts['fish-probe']==='1')console.log(JSON.stringify(await unifiedFishProbe(),null,2));else if(opts['resume-receipt'])console.log(JSON.stringify(await resumeCheckpoint(),null,2));else{
for(const c of configurations){
 const {mode,seed}=c;
 try{const result=await trial(c);runs.push(compactRun(result));console.error(mode,seed,JSON.stringify({milestones:result.milestones,pop:result.endPopulation,end:result.end,health:result.endHealth,shortage:result.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0)}));}
 catch(e){console.error(mode,seed,e.stack);runs.push({mode,seed,error:String(e.stack||e)});process.exitCode=1;}
}
const stoneProbe=opts.rock==='1'||opts.suite==='1'?await rockProbe(11):null;
console.log(JSON.stringify({stoneProbe,kind:opts['food-unified']==='1'?(foodAnchor==='C'?'zero-resource-unified-anchor-c-not-golden':'zero-resource-unified-forest-fish-farm-not-golden'):opts['checkpoint-dir']?'zero-resource-frontier-native-checkpoint-tool-continuation-not-golden':opts['tool-frontier']==='1'?'zero-resource-frontier-tool-chain-not-golden':opts['layout-pairs']==='1'?'zero-resource-frontier-layout-pairs-not-golden':opts.policy==='field-first'?'zero-resource-frontier-layout-strategy-not-golden':'zero-resource-frontier-experiment-not-golden',base,sourceTree,...(opts['food-unified']==='1'?{foodAnchor,anchorDesign:FOOD_ANCHORS[foodAnchor]}:{}),designBasis:'e787c72bf47cc87720858bc0a847d89c941ba3ba',infrastructure:{implicitDepot:'existing central open-air fixed pile; no completed building/road supplied',hall:'zero-cost legal blueprint at gameTime zero; completed by native workers'},notes:['new-world source transformations only',formalMaterialEntities?'v2 entity depletion from production; prior H evidence is a different source':'rock pile counts and N unit labor aggregate; no partial entity depletion/save claim','camp costs zero but player must order, workers build it in 3.33s; paid permanent upgrade not yet modeled','H other population, hunger, weather/health, raids and transport unchanged; current tool recipe/storage behavior partly retained','all initial commodity stocks zero; all actions ordinary GameAPI, no direct work/resource writes'],runs},null,2));
}
