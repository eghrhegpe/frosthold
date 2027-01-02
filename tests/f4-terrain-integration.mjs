// Focused regression tests for F4 (terrainVersion 3) integration into the real game.
// Run after `node build.mjs`: node tests/f4-terrain-integration.mjs
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bootGame} from '../experiments/game-api.mjs';
import {compactStatus} from '../experiments/play-session.mjs';
import {compactView,compactLegalActions} from '../experiments/ai-view.mjs';
import {projectArenaObservation} from '../experiments/arena-observation.mjs';

let passed=0,failed=0;
const results=[];
function check(name,fn){
 try{const detail=fn();passed++;results.push({name,ok:true,detail});console.log('PASS',name,detail===undefined?'':JSON.stringify(detail));}
 catch(e){failed++;results.push({name,ok:false,error:String(e?.stack||e)});console.log('FAIL',name,String(e?.message||e));}
}
const rnd=(n,d=4)=>Number(Number(n).toFixed(d));
const same=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const treeSig=sim=>createHash('sha256').update(JSON.stringify(sim.treeRecords.map(p=>[p.species,rnd(p.x,4),rnd(p.z,4),rnd(p.s,3)]).sort((a,b)=>a[2]-b[2]||a[1]-b[1]||a[0].localeCompare(b[0])))).digest('hex').slice(0,16);
const treeSetSmall=trees=>trees.map(p=>[p.species,rnd(p.x,4),rnd(p.z,4),rnd(p.s,3)]).sort((a,b)=>a[2]-b[2]||a[1]-b[1]||a[0].localeCompare(b[0]));

const {sim:sim22,api:api22}=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=22&tutorial=0'});
const {sim:sim44,api:api44}=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'});
const o22=api22.observe(),o44=api44.observe();
const audit22=api22.openingAudit({workers:2,workShare:.6}),audit44=api44.openingAudit({workers:2,workShare:.6});

check('F4.T1 22/44 boot as terrainVersion 3 with expected grids, tree counts, central four territories',()=>{
 assert.equal(sim22.worldBoot.error,null);assert.equal(sim44.worldBoot.error,null);
 assert.equal(o22.terrainVersion,3);assert.equal(o44.terrainVersion,3);
 assert.equal(sim22.grid.length,484);assert.equal(sim44.grid.length,1936);
 assert.equal(sim22.treeRecords.length,450);assert.equal(sim44.treeRecords.length,1244);
 same(o22.territory.owned,[[-1,-1],[0,-1],[-1,0],[0,0]]);
 same(o44.territory.owned,o22.territory.owned);
 return {trees22:450,trees44:1244,owned:o22.territory.owned};
});
check('F4.T2 44×44 is a centered crop: central 22×22 cells/fields and trees/species match 22×22 exactly',()=>{
 let sameCells=0;
 for(const t22 of sim22.grid){
  const x=t22.x+11,z=t22.z+11,t44=sim44.grid[z*44+x];
  assert.ok(t44,'missing 44 cell');assert.equal(t44.wx,t22.wx);assert.equal(t44.wz,t22.wz);assert.equal(t44.type,t22.type);
  for(const k of ['elevation','moisture','mineral','forestScore','rockScore','riverCenterDist','riverEdge','halfWidth'])assert.ok(Math.abs(t44[k]-t22[k])<1e-12,k+' mismatch');
  sameCells++;
 }
 const small=treeSetSmall(sim22.treeRecords).filter(([,x,z])=>x>-11&&x<11&&z>-11&&z<11);
 const big=treeSetSmall(sim44.treeRecords).filter(([,x,z])=>x>-11&&x<11&&z>-11&&z<11);
 assert.equal(small.length,450);assert.equal(big.length,450);same(small,big);
 const species=t=>Object.fromEntries(Object.entries(t.reduce((m,p)=>(m[p.species]=(m[p.species]||0)+1,m),{})).sort());
 same(species(sim22.treeRecords),species(sim44.treeRecords.filter(p=>p.x>-11&&p.x<11&&p.z>-11&&p.z<11)));
 return {sameCells,centralTrees:small.length,species:species(sim22.treeRecords)};
});
check('F4.T3 territory blocks building outside central 22×22; all legal sites stay inside',()=>{
 for(const [x,z] of [[15,0],[-15,0],[0,15],[0,-15]])assert.match(sim44.placeBlockReason('house',x,z,0),/不在当前领土范围内/);
 const sites44=api44.sites('house',20);
 assert.equal(sites44.length,20);
 for(const [x,z] of sites44){assert.ok(x>=-10&&x<=10&&z>=-10&&z<=10,'site outside central territory: '+x+','+z);}
 const clear44=api44.clearingSites('fell',12,{forageImpact:true});
 for(const c of clear44){assert.ok(c.x>=11&&c.x<=32&&c.z>=11&&c.z<=32,'clearing cell outside territory: '+c.x+','+c.z);}
 assert.match(sim44.placeBlockReason('house',15,0,0),/中央 22×22/);
 return {outsideReason:sim44.placeBlockReason('house',15,0,0),sitesChecked:sites44.length,clearSitesChecked:clear44.length};
});
check('F4.T4 live opening audit parity: 22 and 44 share candidate anchors, best gather site and resource ceiling',()=>{
 assert.equal(audit22.sites.housing.label,'住宅候选选址');assert.ok(/不是可同时建设/.test(audit22.sites.housing.note));
 assert.equal(audit22.sites.housing.candidateAnchors,365);assert.equal(audit44.sites.housing.candidateAnchors,365);
 assert.equal(audit22.sites.gather.candidateAnchors,365);assert.equal(audit44.sites.gather.candidateAnchors,365);
 same(audit22.sites.gather.best,audit44.sites.gather.best);
 assert.equal(audit22.sites.gather.best.x,-2);assert.equal(audit22.sites.gather.best.z,2);
 assert.equal(audit22.sites.gather.best.seasonCapacity,192);assert.equal(audit22.sites.gather.best.distanceToDepot,3.805);
 assert.equal(audit22.geography.ownedCells,484);same(audit22.geography,audit44.geography);
 assert.equal(audit22.gather.naturalCapacityPerSeason,192);assert.equal(audit22.gather.bareCycleSeconds,10);assert.equal(audit22.gather.fullToolCycleSeconds,6);
 assert.equal(audit22.gather.laborPerWorkerSeasonBare,9);assert.equal(audit22.gather.laborPerWorkerSeasonFullTool,15);
 assert.equal(audit22.gather.example.perSeason,10.8);assert.ok(/不含搬运/.test(audit22.gather.note));
 return {best:audit22.sites.gather.best,house:audit22.sites.housing.candidateAnchors,farm:audit22.sites.farm.candidateAnchors,gatherLabor:audit22.gather.example};
});
check('F4.T5 legal save/reload preserves F4 terrainVersion, 22/44 dimensions, trees and audit parity',()=>{
 const s22=api22.snapshot();assert.ok(s22.saved);const w22=JSON.parse(s22.raw).world;
 assert.equal(w22.terrainVersion,3);assert.equal(w22.width,22);assert.equal(w22.height,22);
 const r22=bootGame(2027,{nativeRaw:s22.raw});assert.equal(r22.sim.worldBoot.error,null);
 assert.equal(r22.api.observe().terrainVersion,3);assert.equal(treeSig(r22.sim),treeSig(sim22));
 same(r22.api.openingAudit().sites.gather.best,audit22.sites.gather.best);
 const s44=api44.snapshot();assert.ok(s44.saved);const w44=JSON.parse(s44.raw).world;
 assert.equal(w44.terrainVersion,3);assert.equal(w44.width,44);assert.equal(w44.height,44);
 const r44=bootGame(2027,{nativeRaw:s44.raw});assert.equal(r44.sim.worldBoot.error,null);
 assert.equal(r44.api.observe().terrainVersion,3);assert.equal(treeSig(r44.sim),treeSig(sim44));assert.equal(r44.sim.grid.length,1936);
 return {bytes22:s22.raw.length,bytes44:s44.raw.length,treeSig:treeSig(sim44)};
});
check('F4.T6 legacy 22 and default 36 keep their old terrain versions and layouts',()=>{
 const legacy=bootGame(2027,{search:'?new=1&seed=2027&size=22&tutorial=0'});
 assert.equal(legacy.api.observe().terrainVersion,1);assert.ok(legacy.sim.grid.frontierLayoutPlan);
 const f3=bootGame(719,{search:'?new=1&seed=719&tutorial=0'});
 assert.equal(f3.api.observe().terrainVersion,2);assert.equal(f3.sim.grid.length,1296);
 const f4default=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&tutorial=0'});
 assert.equal(f4default.api.observe().terrainVersion,3);assert.equal(f4default.api.observe().territory.initialTerritorySize,22);assert.equal(f4default.sim.grid.length,484);
 return {legacy:1,f3:2,f4Default:22};
});
check('F4.T7 unsupported F4 sizes, tampered saves and unknown terrain are rejected explicitly',()=>{
 for(const [q,expect] of [['?new=1&seed=2027&terrain=f4&size=36','36×36'],['?new=1&seed=2027&terrain=f4&size=66','66×66'],['?new=1&seed=2027&terrain=f4&w=22&h=44','22×44']]){
  const b=bootGame(2027,{search:q});
  assert.match(b.sim.worldBoot.error,/F4 地形仅支持 22×22 或 44×44/);assert.ok(b.sim.worldBoot.error.includes(expect),b.sim.worldBoot.error);
 }
 const badT=bootGame(2027,{search:'?new=1&seed=2027&terrain=f9'});assert.match(badT.sim.worldBoot.error,/未知地形版本/);
 const raw=api22.snapshot().raw;
 for(const [mode,mut,expect] of [
  ['width36',d=>{d.world.width=36;d.world.height=36;},/存档 F4 地图尺寸不受支持/],
  ['badVersion',d=>{d.world.terrainVersion=99;},/存档地形生成版本不受支持/]
 ]){
  const d=JSON.parse(raw);mut(d);const b=bootGame(2027,{nativeRaw:JSON.stringify(d)});
  assert.match(b.sim.worldBoot.error,expect,mode);
 }
 return {rejected:['url36','url66','url22x44','unknownTerrain','savedWidth36','savedBadVersion']};
});

check('F4.T8 territory expansion: four-neighbour unlock opens placement and resource access, costs nothing',()=>{
 const b=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'});
 const {sim,api}=b,t0=api.observe().territory;
 assert.equal(t0.ownedCount,4);assert.equal(t0.totalTerritories,16);assert.equal(t0.ownedCells,484);assert.equal(t0.totalCells,1936);
 assert.equal(t0.unlockable.length,8);
 const a0=api.openingAudit({workers:2,workShare:.6});
 // Warm the actual public scan and action catalog before touching territory.
 const houses=a=>a.legalActions({types:['build'],sites:false}).actions.find(x=>x.building==='house').siteCount;
 const options={types:['unlockTerritory']};
 const actions=a=>a.legalActions(options).actions;
 const coords=rows=>rows.map(({tx,tz})=>[tx,tz]);
 const v0=api.revision(),sites0=api.sites('house',sim.grid.length);
 assert.equal(api.siteCount('house'),a0.sites.housing.candidateAnchors);
 assert.equal(houses(api),sites0.length);
 const choices=actions(api);assert.ok(choices.every(a=>a.allowed&&a.type==='unlockTerritory'));
 same(coords(choices),t0.unlockable);
 const chosen=choices.find(a=>a.tx===1&&a.tz===0);assert.ok(chosen);
 const woodBefore=sim.resources.wood,stoneBefore=sim.resources.stone,popBefore=api.observe().population.count;
 assert.match(sim.placeBlockReason('house',13,2,0),/不在当前领土范围内/);
 const far=api.execute({type:'unlockTerritory',tx:1,tz:1});assert.equal(far.ok,false);assert.equal(far.code,'notAdjacent');
 const bad=api.execute({type:'unlockTerritory',tx:2,tz:0});assert.equal(bad.ok,false);assert.equal(bad.code,'outOfBounds');
 assert.equal(api.revision(),v0);same(api.sites('house',sim.grid.length),sites0);
 const roadPt={x:33,z:26};
 const roadBefore=b.snapshot.capture();
 for(const stone of [false,true]){
  const preview=api.roadPath(roadPt,roadPt,{stone});
  assert.equal(preview.ok,false);assert.match(preview.why,/不在当前领土范围内/);
  const path=api.execute({type:'planRoad',from:roadPt,to:roadPt,stone});
  const cells=api.execute({type:'planRoad',cells:[roadPt],stone});
  assert.equal(path.ok,false);assert.equal(cells.ok,false);
  assert.equal(path.error,preview.why);assert.equal(cells.error,preview.why);
 }
 assert.ok(b.snapshot.compare(roadBefore,b.snapshot.capture()).equal,'denied foreign road is a pure refusal');
 same(coords(actions(api)),t0.unlockable);
 const r=api.execute(chosen);assert.equal(r.ok,true);assert.equal(r.result.ownedCount,5);assert.equal(r.result.ownedCells,605);
 assert.equal(sim.resources.wood,woodBefore);assert.equal(sim.resources.stone,stoneBefore);assert.equal(api.observe().population.count,popBefore);
 const t1=api.observe().territory;
 same(t1.owned,t0.owned.concat([[1,0]]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]));assert.equal(t1.unlockable.length,8);
 assert.equal(sim.placeBlockReason('house',13,2,0),'');
 for(const stone of [false,true]){
  const preview=api.roadPath(roadPt,roadPt,{stone});
  same(preview.path,[[roadPt.x,roadPt.z]]);
  assert.doesNotMatch(preview.why,/不在当前领土范围内/);
 }
 const a1=api.openingAudit({workers:2,workShare:.6});
 assert.equal(a1.geography.ownedCells,605);assert.ok(a1.geography.forestTrees>a0.geography.forestTrees);
 assert.ok(a1.sites.housing.candidateAnchors>a0.sites.housing.candidateAnchors);
 assert.ok(a1.sites.gather.best.seasonCapacity>=a0.sites.gather.best.seasonCapacity);
 const sites1=api.sites('house',sim.grid.length),v1=api.revision();
 assert.notEqual(v1,v0);assert.equal(api.observe().time,0);
 assert.equal(sites1.length,a1.sites.housing.candidateAnchors);
 assert.ok(sites1.some(([x,z])=>x===13&&z===2));
 assert.equal(api.siteCount('house'),sites1.length);assert.equal(houses(api),sites1.length);
 assert.equal(api.legalActions(options).revision,v1);
 same(coords(actions(api)),t1.unlockable);
 same(coords(compactLegalActions(api,options).management.unlockTerritory.targets),t1.unlockable);
 const pair=api.observeAndExplain();
 for(const view of [compactStatus(api,pair),compactView(api),projectArenaObservation(api,pair,'compact')]){
  assert.equal(view.terrainVersion,3);assert.equal(view.territory.ownedCount,5);
  assert.equal(view.territory.totalTerritories,16);same(view.territory.unlockable,t1.unlockable);
 }
 assert.equal('territory' in projectArenaObservation(api,pair,'legacy'),false);
 const saved=api.snapshot();assert.ok(saved.saved);
 const cold=bootGame(2027,{nativeRaw:saved.raw}).api;
 assert.equal(cold.revision(),v1);same(cold.sites('house',sim.grid.length),sites1);
 // Different regions of the same size are not the same state; the same owned
 // set reached in opposite order must nevertheless have identical revisions.
 const alt=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'}).api;
 const north={type:'unlockTerritory',tx:0,tz:1};
 assert.ok(alt.execute(north).ok);assert.notEqual(alt.revision(),v1);
 assert.ok(alt.execute(chosen).ok);assert.ok(cold.execute(north).ok);
 assert.equal(alt.revision(),cold.revision());
 // Building inside the newly unlocked territory is now permitted (normal build material cost only).
 sim.resources.wood=50;
 const built=api.execute({type:'build',building:'house',x:13,z:2,rot:0});
 assert.equal(built.ok,true,built.error);
 assert.equal(api.observe().population.count,popBefore);assert.equal(sim.resources.stone,stoneBefore);
 assert.equal(api.execute({type:'unlockTerritory',tx:1,tz:0}).code,'owned');
 const s22=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=22&tutorial=0'});
 assert.equal(s22.api.observe().territory.unlockable.length,0);
 same(actions(s22.api),[]);
 assert.equal(s22.api.execute({type:'unlockTerritory',tx:1,tz:0}).code,'outOfBounds');
 return {owned:t1.owned,ownedCells:t1.ownedCells,forestBefore:a0.geography.forestTrees,forestAfter:a1.geography.forestTrees,housingBefore:a0.sites.housing.candidateAnchors,housingAfter:a1.sites.housing.candidateAnchors,woodBefore};
});
check('F4.T9 territory save/reload, old-save default and tampered-territory rejection',()=>{
 const b=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'}),{api}=b;
 assert.equal(api.execute({type:'unlockTerritory',tx:-1,tz:-2}).ok,true);
 const snap=api.snapshot();assert.ok(snap.saved);
 const savedWorld=JSON.parse(snap.raw).world;
 same(savedWorld.territories,[[-1,-2],[-1,-1],[0,-1],[-1,0],[0,0]]);
 const reload=bootGame(2027,{nativeRaw:snap.raw});
 assert.equal(reload.sim.worldBoot.error,null);assert.equal(reload.api.observe().territory.ownedCount,5);
 same(reload.api.observe().territory.owned,savedWorld.territories);
 // Old F4 save without territories restores the initial central four blocks.
 const old=JSON.parse(snap.raw);delete old.world.territories;
 const oldBoot=bootGame(2027,{nativeRaw:JSON.stringify(old)});assert.equal(oldBoot.sim.worldBoot.error,null);
 assert.equal(oldBoot.api.observe().territory.ownedCount,4);
 // Reloading an old save into a live F4 world clears previously unlocked state (no leak).
 b.sim.setSavedRawForWorkTest(JSON.stringify(old));assert.equal(b.sim.load(),true);
 assert.equal(api.observe().territory.ownedCount,4);
 const cases=[
  ['badList',d=>{d.world.territories={};},/领土列表无效/],
  ['badCoord',d=>{d.world.territories=[[1.5,0]];},/领土坐标/],
  ['outOfBounds',d=>{d.world.territories=[[-1,-1],[0,-1],[-1,0],[0,0],[2,0]];},/超出地图范围/],
  ['duplicate',d=>{d.world.territories=[[-1,-1],[0,-1],[-1,0],[0,0],[0,0]];},/重复/],
  ['missingInitial',d=>{d.world.territories=[[1,0]];},/缺少初始领土/],
  ['disconnected',d=>{d.world.territories=[[-1,-1],[0,-1],[-1,0],[0,0],[1,1]];},/四邻相连/],
 ];
 for(const [name,mut,re] of cases){const d=JSON.parse(snap.raw);mut(d);const r=bootGame(2027,{nativeRaw:JSON.stringify(d)});assert.match(r.sim.worldBoot.error,re,name);}
 const legacy=bootGame(2027,{search:'?new=1&seed=2027&size=22&tutorial=0'});
 const lp=legacy.api.observeAndExplain();
 same(legacy.api.legalActions({types:['unlockTerritory']}).actions,[]);
 assert.equal('unlockTerritory' in compactLegalActions(legacy.api,{types:['unlockTerritory']}).management,false);
 for(const view of [compactStatus(legacy.api,lp),compactView(legacy.api),projectArenaObservation(legacy.api,lp,'compact')]){
  assert.equal('territory' in view,false);assert.equal('terrainVersion' in view,false);
 }
 const lr=legacy.api.execute({type:'unlockTerritory',tx:1,tz:0});
 assert.equal(lr.ok,false);assert.equal(lr.code,'unsupported');
 return {ownedOnReload:5,oldDefault:4,rejected:cases.map(c=>c[0])};
});

check('F4.T10 territory survey previews exact resources without unlocking or changing ownership',()=>{
 const b=bootGame(2027,{search:'?new=1&seed=2027&terrain=f4&size=44&tutorial=0'}),{api}=b;
 const s=api.surveyTerritory(1,0);
 assert.equal(s.ok,true);assert.equal(s.territory.status,'unlockable');assert.equal(s.cells,121);
 assert.equal(s.geography.water,28);assert.equal(s.geography.forestCells,42);assert.equal(s.geography.forestTrees,70);
 assert.ok(s.arable.farmAnchors>0&&s.arable.plotAnchors>0);
 assert.equal(api.observe().territory.ownedCount,4);assert.equal(api.observe().territory.ownedCells,484);
 const rich=api.surveyTerritory(0,1);
 assert.equal(rich.ok,true);assert.equal(rich.territory.status,'unlockable');
 assert.equal(rich.geography.visibleRockCells,3);assert.equal(rich.minerals.stone.remaining,180);assert.equal(rich.minerals.ore.remaining,90);
 const before=api.openingAudit();
 assert.equal(api.observe().territory.ownedCount,4);
 assert.equal(api.execute({type:'unlockTerritory',tx:1,tz:0}).ok,true);
 const after=api.openingAudit();
 for(const k of ['water','forestCells','grassCells','forestTrees','matureTrees','clearableMatureTrees','clearWood','visibleRockCells','surfaceStone']){
  assert.equal(+(after.geography[k]-before.geography[k]).toFixed(2),s.geography[k],k);
 }
 assert.equal(after.geography.rockCells-before.geography.rockCells,s.geography.visibleRockCells);
 const locked=api.surveyTerritory(-2,-2);assert.equal(locked.ok,true);assert.equal(locked.territory.status,'locked');assert.equal(locked.territory.unlockable,false);
 assert.equal(api.surveyTerritory(2,0).code,'outOfBounds');
 const nonF4=bootGame(2027,{search:'?new=1&seed=2027&size=22&tutorial=0'}).api.surveyTerritory(1,0);
 assert.equal(nonF4.ok,false);assert.equal(nonF4.code,'unsupported');
 const ownedSurvey=api.surveyTerritory(1,0);assert.equal(ownedSurvey.territory.status,'owned');assert.equal(ownedSurvey.territory.owned,true);
 assert.equal(api.observe().territory.ownedCount,5);
 return {preview:{forest:s.geography.forestCells,trees:s.geography.forestTrees,water:s.geography.water,shore:s.geography.shore,farmAnchors:s.arable.farmAnchors,plotAnchors:s.arable.plotAnchors},oreTerritory:{rocks:rich.geography.visibleRockCells,stone:rich.minerals.stone.remaining,ore:rich.minerals.ore.remaining},deltasMatch:true,locked:locked.territory.status};
});

console.log(`F4 INTEGRATION SUMMARY: ${passed}/${passed+failed} passed`);
if(failed)process.exit(1);
