let trafficHeatOn=false;
let mineralMapOn=false;
const mineralMapStone=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({color:0xffdc7a,size:5,sizeAttenuation:false,depthTest:false,depthWrite:false}));
const mineralMapOre=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({color:0x81dbff,size:5,sizeAttenuation:false,depthTest:false,depthWrite:false}));
for(const marker of [mineralMapStone,mineralMapOre]){
 marker.visible=false;marker.renderOrder=20;scene.add(marker);
}
function refreshMineralMap(){
 const visible=mineralMapOn&&mode==='select';
 for(const [type,marker,offset] of [['stonePit',mineralMapStone,-.14],['mine',mineralMapOre,.14]]){
  marker.visible=visible;
  if(visible)drawRangeMarkers(marker,grid.filter(t=>mineralRemaining(type,t)>0).map(t=>({x:t.wx+offset,z:t.wz})));
 }
}
function trafficHeatText(){let total=0,loaded=0,cells=0;for(let k=0;k<trafficCounts.length;k++){if(trafficCounts[k]){cells++;total+=trafficCounts[k];loaded+=trafficLoaded[k]}}return `交通热力：${cells} 格 · 通行 ${total} 次 · 载货 ${loaded} 次（蓝=低频，橙/红=高频；只统计村民实际跨格）`;}
function refreshTrafficHeat(){
 if(!trafficHeatOn||mode!=='select')return;
 let max=0;const tiles=[];
 for(let k=0;k<trafficCounts.length;k++)if(trafficCounts[k]&&grid[k]){tiles.push(grid[k]);if(trafficCounts[k]>max)max=trafficCounts[k];}
 if(!tiles.length){hideCells();return;}
 showCells(tiles,t=>{const n=trafficCounts[t.z*GRID_W+t.x]||0,r=n/max;return r>.66?0xff5a36:r>.33?0xffb347:0x59c3ff;});
}
function exitPlacement(){
 setMode('select');
 if(activePage==='build')renderPage();
}
renderer.domElement.addEventListener('contextmenu',ev=>{
 if(mode==='select')return;
 ev.preventDefault();exitPlacement();
});
const rangeOverlay=new THREE.Group();
const rangeStyle={transparent:true,depthTest:false,depthWrite:false};
const boundary=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({...rangeStyle,color:0xffdb88}));
const markers=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({...rangeStyle,color:0xffef99,size:6,sizeAttenuation:false}));
const plantMarkers=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({...rangeStyle,color:0x72efa6,size:4,sizeAttenuation:false}));
rangeOverlay.add(boundary,markers,plantMarkers);
rangeOverlay.visible=false;
rangeOverlay.renderOrder=20;
scene.add(rangeOverlay);
// F4 territory boundary overlay: visible only in land management or build
// placement, hidden during normal select-mode play to keep the landscape clean.
const territoryOverlay=new THREE.Group();
territoryOverlay.visible=false;
territoryOverlay.renderOrder=89;
ground.add(territoryOverlay);
let territoryOverlayBuiltRevision=-1;
const territoryOwnedLineMat=new THREE.LineBasicMaterial({color:0xb8f28f,transparent:true,opacity:.98,depthTest:false,depthWrite:false,toneMapped:false});
const territoryUnlockLineMat=new THREE.LineBasicMaterial({color:0xffd166,transparent:true,opacity:.95,depthTest:false,depthWrite:false,toneMapped:false});
const territoryPreviewFillMat=new THREE.MeshBasicMaterial({color:0xffd76a,transparent:true,opacity:.22,depthTest:false,depthWrite:false,toneMapped:false,side:THREE.DoubleSide});
const territoryPreviewLineMat=new THREE.LineBasicMaterial({color:0xfff3bf,transparent:true,opacity:1,depthTest:false,depthWrite:false,toneMapped:false});
function territoryLineGeometry(keys){
 const size=F4Terrain.TERRITORY_SIZE,y=.16,pts=[];
 for(const [tx,tz] of keys){
  const x0=tx*size,x1=(tx+1)*size,z0=tz*size,z1=(tz+1)*size;
  pts.push(new THREE.Vector3(x0,y,z0),new THREE.Vector3(x1,y,z0),new THREE.Vector3(x1,y,z0),new THREE.Vector3(x1,y,z1),
   new THREE.Vector3(x1,y,z1),new THREE.Vector3(x0,y,z1),new THREE.Vector3(x0,y,z1),new THREE.Vector3(x0,y,z0));
 }
 return new THREE.BufferGeometry().setFromPoints(pts);
}
function rebuildTerritoryOverlay(){
 const owned=ownedTerritories(),unlock=typeof f4UnlockableTerritories==='function'?f4UnlockableTerritories():[];
 for(const child of [...territoryOverlay.children]){territoryOverlay.remove(child);child.geometry?.dispose?.()}
 const add=(keys,mat)=>{
  if(!keys.length)return;
  const geo=territoryLineGeometry(keys),line=new THREE.LineSegments(geo,mat);
  line.renderOrder=89;line.frustumCulled=false;territoryOverlay.add(line);
 };
 add(owned,territoryOwnedLineMat);
 add(unlock,territoryUnlockLineMat);
 // Preview target is highlighted independently of panel scroll: a warm translucent
 // fill plus a bright outline makes the currently surveyed territory obvious.
 const preview=typeof territoryPreviewKey!=='undefined'&&territoryPreviewKey?territoryPreviewKey.split(',').map(Number):null;
 if(preview&&Number.isInteger(preview[0])&&Number.isInteger(preview[1])&&f4TerritoryInBounds(preview[0],preview[1])){
  const size=F4Terrain.TERRITORY_SIZE;
  const fill=new THREE.Mesh(new THREE.PlaneGeometry(size-.08,size-.08),territoryPreviewFillMat);
  fill.rotation.x=-Math.PI/2;fill.position.set((preview[0]+.5)*size,.145,(preview[1]+.5)*size);
  fill.renderOrder=88;fill.frustumCulled=false;fill.userData.territoryRole='preview';
  territoryOverlay.add(fill);
  const line=new THREE.LineSegments(territoryLineGeometry([[preview[0],preview[1]]]),territoryPreviewLineMat);
  line.renderOrder=90;line.frustumCulled=false;line.userData.territoryRole='preview';
  territoryOverlay.add(line);
 }
 territoryOverlayBuiltRevision=territoryOverlayRevision;
}
function refreshTerritoryOverlay(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return;
 const open=typeof pagePanel!=='undefined'&&pagePanel.classList.contains('open');
 const show=mode!=='select'||(open&&typeof activePage!=='undefined'&&(activePage==='land'||activePage==='build'));
 if(territoryOverlayBuiltRevision!==territoryOverlayRevision)rebuildTerritoryOverlay();
 territoryOverlay.visible=show;
}
function forestCandidateText({cut,plant}){
 return `可采伐候选 ${cut.length} 棵（实际采伐受储备、额度及认领限制） · 可种植 ${plant.length} 处`;
}
function drawRangeMarkers(cloud,points){
 const geometry=cloud.geometry;
 let attr=geometry.attributes.position;
 if(!attr||attr.count<points.length){
  if(attr)geometry.dispose();
  attr=new THREE.BufferAttribute(new Float32Array(3*Math.max(grid.length+treePositions.length,points.length)),3);
  geometry.setAttribute('position',attr);
 }
 points.forEach(({x,z},i)=>attr.setXYZ(i,x,heightAt(x,z)+.2,z));
 attr.needsUpdate=true;
 geometry.setDrawRange(0,points.length);
 cloud.frustumCulled=false;
}
function showWorkRange(x,z){
 const mineral=Object.hasOwn(MINERAL_DEPOSITS,mode),lumber=mode==='lumber',watch=mode==='watch';
 const radius=watch?watchStatsFor('wooden').range:mineral?MINERAL_DEPOSITS[mode].radius:lumber?FORESTRY_RADIUS:mode==='fisher'?FISHERY_RADIUS:mode==='hunter'&&wildlifeEnabled()?HERD_HUNT_RADIUS:mode==='gather'?FOREST_FOOD_RADIUS:mode==='hunter'?4.5:0;
 if(!radius)return '';
 const footprint=new Set(footprintCells(mode,x,z,rotation).filter(Boolean));
 const b={type:mode,x,z,rot:rotation};
 let points=[],plants=[],label;
 if(watch){
  const st=watchStatsFor('wooden');
  const existingWatches=buildings.filter(b=>b&&b.type==='watch'&&b.progress>=1&&b.active!==false);
  label=`射程 ${st.range} 格 · 每秒伤害 ${st.dps} · ${watchInterceptText(x,z,'wooden',existingWatches)}`;
 }else if(lumber){
  const candidates=forestryCandidates(b,{footprint,cut:true,plant:true});
  points=candidates.cut;
  plants=candidates.plant;
  const mature=treePositions.reduce((n,p,id)=>n+(!removedForest.has(id)&&!stumps.has(id)&&forestRange(b,id)&&!footprint.has(grid[p.cell])?1:0),0);
  label=`范围内成树 ${mature} 棵 · 金色可采伐候选 ${points.length} 棵（非保证可采伐） · 绿色可种植 ${plants.length} 处`;
 }else if(mineral){
  points=mineralCells(mode,x,z).map(t=>({x:t.wx,z:t.wz}));
  label=mineralStockText(mode,x,z);
 }else if(mode==='hunter'){
  const q=huntingStatus(b,footprint);points=q.liveCellKeys.map(k=>({x:grid[k].wx,z:grid[k].wz}));label=huntingRangeText(q);
 }else if(mode==='fisher'){
  const q=fisheryStats(b,footprint);points=fisheryWaterTiles(b,footprint).map(t=>({x:t.wx,z:t.wz}));label=fisheryRangeText(q);
 }else{
  points=forestTrees(b).map(i=>treePositions[i]).filter(p=>!footprint.has(grid[p.cell]));
  label=forageRangeText(forageRangeStats(b,footprint));
 }
 boundary.geometry.setFromPoints(Array.from({length:96},(_,i)=>{
  const a=i*Math.PI/48,px=x+radius*Math.cos(a),pz=z+radius*Math.sin(a);
  return new THREE.Vector3(px,heightAt(px,pz)+.08,pz);
 }));
 boundary.geometry.computeBoundingSphere();
 drawRangeMarkers(markers,points);
 drawRangeMarkers(plantMarkers,plants);
 rangeOverlay.visible=true;
 return mode==='fisher'||mode==='watch'?label:`${label} · 半径 ${radius} 格`;
}

// Integer placement anchors follow footprintCells: an odd side centres half a cell before its anchor.
const mobileHUD=matchMedia('(max-width: 600px), (pointer: coarse) and (max-width: 1024px)');
const clearLabels={quarry:'采石',fell:'伐木',clearLand:'清理树石'};
const isClearTool=()=>Object.hasOwn(clearLabels,mode);
const isRectangleTool=()=>mode==='plot'||isClearTool()||mode==='demolish';
const isAreaTool=()=>isRectangleTool()||isRoadMode(mode);
const planCell=p=>cellAt(p.x-.5,p.z-.5);
const samePoint=(a,b)=>a.x===b.x&&a.z===b.z;
function snapPoint(p){
 const [ox,oz]=buildingDefs[mode]?meshOffset(mode,rotation):[-.5,-.5];
 return {x:Math.round(p.x-ox),z:Math.round(p.z-oz)};
}
function rectanglePoints(a,b){
 const cells=[];
 for(let z=Math.max(1-HALF_H,Math.min(a.z,b.z));z<=Math.min(HALF_H,Math.max(a.z,b.z));z++)
  for(let x=Math.max(1-HALF_W,Math.min(a.x,b.x));x<=Math.min(HALF_W,Math.max(a.x,b.x));x++)
   cells.push({x,z});
 return cells;
}
function plotRectangle(a,b){
 return rectanglePoints(a,b).map(({x,z})=>({x,z,ok:canPlace('plot',x,z,rotation),rock:planCell({x,z})?.type==='rock'}));
}
// Index actual trees, including plantings on grass and excluding felled trunks.
function standingTrees(){
 const byTile=new Map();
 for(const p of treePositions){
  if(removedForest.has(p.id)&&!saplings.has(p.id))continue;
  const t=grid[p.cell];
  if(!byTile.has(t))byTile.set(t,[]);
  byTile.get(t).push(p.id);
 }
 return byTile;
}
// Surface clearing yields wood only from an extant mature tree; seedlings
// are legal obstacles but not a lumber source. Re-read the state on execution
// and in the pending queue rather than retaining a stale wood quote.
const CLEAR_TREE_WOOD=1;
function clearingTreeWood(id){return treeStateOf(treeRecord(id))==='mature'?CLEAR_TREE_WOOD:0}
function clearingJobWood(job){return [...new Set(job.trees||[])].reduce((n,id)=>n+clearingTreeWood(id),0)}
function clearingQuote(tiles,tool,{clearedCells=null}={}){
 const busy=new Set(excavations.map(q=>q.t)),trees=standingTrees(),jobs=new Map();
 let wood=0,stone=0;
 for(const t of tiles){
  const ignored=!!clearedCells?.has(t);
  if(!t||((t.build||t.road||t.roadSite)&&!ignored)||busy.has(t)||jobs.has(t)||t.type==='water')continue;
  if(typeof tileInOwnedTerritory==='function'&&!tileInOwnedTerritory(t))continue;
  const ids=trees.get(t);
  const job={t,key:t.z*GRID_W+t.x,progress:0,workTime:0,worker:null};
  if(t.type==='rock'&&tool!=='fell'){
   job.stone=surfaceRockRemaining(t);job.expectedRemaining=job.stone;stone+=job.stone;
  }else if(ids&&tool!=='quarry'&&(forestLand(t)||(ignored&&!t.clearing&&(t.type==='grass'||t.type==='forest')))){
   job.trees=ids;wood+=clearingJobWood(job);
  }else continue;
  jobs.set(t,job);
 }
 return {jobs,wood,stone};
}
function queueClearJob(job){
 if(job.trees)job.t.clearing=true;
 excavations.push(job);
}
function clearingRectangle(a,b,tool){
 const tiles=rectanglePoints(a,b).map(planCell);
 return {tiles,...clearingQuote(tiles,tool)};
}
function plantRectangle(a,b,limit=Infinity){
 const cells=plotRectangle(a,b);
 const legal=cells.filter(t=>t.ok);
 const chosen=(Number.isFinite(limit)?legal.slice(0,Math.max(0,Math.floor(limit))):legal).map(t=>({x:t.x,z:t.z}));
 const r=chosen.length?GameAPI.execute({type:'buildArea',building:'plot',cells:chosen,rot:rotation}):null;
 const count=Number(r?.result?.succeeded)||0;
 message('已划定 '+count+' 格耕地，跳过 '+(cells.length-count)+' 格。');
 return count;
}
// Find a shortest four-connected route. Prefer clear neighbors when distances tie.
// Unlike a walking trip, never substitute a different destination for a blocked end.
const roadLand=t=>!!t&&!spaceCompatReason('road',t);
const roadBridgeLand=t=>!!t&&t.type==='water'&&!spaceCompatReason('bridge',t);
const roadSurfaceForMode=m=>m==='stoneRoad'?'stone':'wood';
const isRoadMode=m=>m==='road'||m==='stoneRoad';
// 石路只落在陆地/已有道路格；水面只能在已有木桥上通过，不会新建石桥。
const roadTraversableFor=(t,stone)=>stone?!!t&&(roadLand(t)||(!!t.road&&roadBridgeLand(t))):roadLand(t)||roadBridgeLand(t);
const roadEndpointFor=(t,stone)=>!!t&&(roadLand(t)||(!stone&&!!t.road&&roadBridgeLand(t)));
const roadTraversable=t=>roadTraversableFor(t,false);
const roadEndpoint=t=>roadEndpointFor(t,false);
function roadPriceWood(bridge){return bridge?2:1}
function roadPriceStone(bridge){return bridge?0:1}
const roadTileCost=t=>roadPriceWood(t.type==='water');
const roadStoneTileCost=t=>roadPriceStone(false);
function roadPriceText(){return '每格 '+roadPriceWood(false)+' 木材 · 跨水架桥 '+roadPriceWood(true)+' 木材'}
function stoneRoadPriceText(){return '每格 '+roadPriceStone(false)+' 石料 · 仅陆地，不新建石桥，木路可直接升级'}
function roadJobPaidWood(t){const job=roadJobAt(t);if(job?.stone)return 0;return job?.paidWood??0}
// 道路施工任务：玩家铺路时先扣料、标出工地，空闲村民到场施工后才成为可通行道路/桥。
let roadJobs=[];
const roadJobAt=t=>roadJobs.find(j=>j.x===t.x&&j.z===t.z);
function addRoadSiteMesh(t){
 if(t.roadSiteMesh||t.road)return;
 // 工地先用建筑工地同款半透明金色地垫+描边+四角木桩，避免和已完工的棕色路面混淆。
 const g=new THREE.Group();g.userData={roadSite:true};
 const pad=new THREE.Mesh(new THREE.PlaneGeometry(.84,.84),mats.sitePad);pad.rotation.x=-Math.PI/2;pad.position.y=.042;g.add(pad);
 const pts=[[-.42,-.42],[.42,-.42],[.42,.42],[-.42,.42],[-.42,-.42]].map(([x,z])=>new THREE.Vector3(x,.052,z));
 g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),mats.siteLine));
 for(const sx of [-1,1])for(const sz of [-1,1]){const peg=new THREE.Mesh(boxGeo(.055,.18,.055),mats.wood);peg.position.set(sx*.36,.09,sz*.36);peg.castShadow=true;g.add(peg)}
 g.position.set(t.wx,t.y,t.wz);world.add(g);t.roadSiteMesh=g;
}
function removeRoadSiteMesh(t){if(t.roadSiteMesh){world.remove(t.roadSiteMesh);t.roadSiteMesh=null}}
function addRoadUpgradeMesh(t){
 if(t.roadUpgradeMesh||!t.road)return;
 const g=new THREE.Group();g.userData={roadUpgrade:true};
 const pad=new THREE.Mesh(new THREE.PlaneGeometry(.8,.8),mats.sitePad);pad.rotation.x=-Math.PI/2;pad.position.y=.072;g.add(pad);
 const pts=[[-.4,-.4],[.4,-.4],[.4,.4],[-.4,.4],[-.4,-.4]].map(([x,z])=>new THREE.Vector3(x,.084,z));
 g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),mats.siteLine));
 g.position.set(t.wx,t.y,t.wz);world.add(g);t.roadUpgradeMesh=g;
}
function removeRoadUpgradeMesh(t){if(t.roadUpgradeMesh){world.remove(t.roadUpgradeMesh);t.roadUpgradeMesh=null}}
function roadUpgradeWoodRefundTotal(tiles){return tiles.reduce((n,t)=>n+roadUpgradeWoodRefund(t),0);}
function roadUpgradeWoodRefund(t){
 return Math.floor((Number.isFinite(t.roadPaidWood)?t.roadPaidWood:0)*.5);
 return Math.max(1,Math.floor(roadTileCost(t)*.5));
}
function finishRoadTile(t){
 if(!t)return;
 const job=roadJobAt(t),stone=job?!!job.stone:!!t.roadStone;
 const upgrade=job?!!job.upgrade:!!t.roadUpgrade;
 const paidWood=job?(job.stone?0:roadJobPaidWood(t)):undefined;
 const upgradeRefund=upgrade?roadUpgradeWoodRefund(t):0;
 removeRoadSiteMesh(t);removeRoadUpgradeMesh(t);t.roadSite=false;delete t.roadUpgrade;
 roadJobs=roadJobs.filter(j=>j.x!==t.x||j.z!==t.z);
 if(upgrade){
  if(upgradeRefund>0)resources.wood+=upgradeRefund;
  if(t.roadMesh){world.remove(t.roadMesh);t.roadMesh=null}
  t.roadPaidWood=0;
  t.roadStone=true;t.bridge=false;t.road=true;addRoadMesh(t);hasStoneRoad=true;
 }else if(stone){
  if(!Number.isFinite(t.roadPaidWood))t.roadPaidWood=0;
  if(t.roadMesh){world.remove(t.roadMesh);t.roadMesh=null}
  t.roadStone=true;t.bridge=false;t.road=true;addRoadMesh(t);hasStoneRoad=true;
 }else if(!t.road){
  if(!Number.isFinite(t.roadPaidWood))t.roadPaidWood=paidWood??roadTileCost(t);
  t.roadStone=false;t.bridge=t.type==='water';t.road=true;addRoadMesh(t);
 }
 invalidateWalkConnectivity('finishRoadTile');
 _spotsVersion++;
}
function cancelRoadJobAt(x,z,{refund=true,silent=false}={}){
 const t=Number.isInteger(x)&&Number.isInteger(z)?grid[z*GRID_W+x]:null;
 if(!t)return false;
 const job=roadJobAt(t);if(!job)return false;
 const upgrade=!!job.upgrade;
 if(!t.roadSite&&!upgrade)return false;
 const worker=job.worker;job.worker=null;
 // 施工者若正前往/正在铺这一格，释放回空闲；只取消道路任务，共用清障任务继续完成。
 if(worker&&worker.job===job)releaseVillager(worker);
 const cost=roadJobPaidWood(t),costStone=job.stone?roadPriceStone(false):0;
 roadJobs=roadJobs.filter(j=>j!==job);
 removeRoadSiteMesh(t);removeRoadUpgradeMesh(t);
 if(!upgrade){t.roadSite=false;delete t.roadPaidWood}
 delete t.roadUpgrade;
 t.roadSite=false;
 if(refund){resources.wood+=cost;resources.stone+=costStone}
 _spotsVersion++;shadowDirty=true;
 if(!silent){const label=upgrade?'石路升级':job.stone?'石路':(t.type==='water'?'桥梁':'道路');const parts=[];if(cost)parts.push(cost+' 木材');if(costStone)parts.push(costStone+' 石料');message('已取消'+label+'施工，退还 '+parts.join('、')+'。');}
 return true;
}
const roadDemolishRefund=t=>t.roadStone?Math.floor((t.roadPaidWood??0)*.5):Math.floor((t.roadPaidWood??0)*.5);
const roadDemolishStoneRefund=t=>t.roadStone?Math.floor(roadStoneTileCost(t)*.5):0;
function removeRoadTile(t,{refund=true}={}){
 if(!t||!t.road)return null;
 const pendingJob=roadJobAt(t);
 if(pendingJob&&pendingJob.upgrade)cancelRoadJobAt(t.x,t.z,{refund:true,silent:true});
 const wasStone=!!t.roadStone;
 const amount=refund?roadDemolishRefund(t):0,stoneAmount=refund?roadDemolishStoneRefund(t):0;
 if(t.roadMesh){world.remove(t.roadMesh);t.roadMesh=null}
 removeRoadSiteMesh(t);const wasWater=t.bridge||t.type==='water';
 t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;
 delete t.roadPaidWood;if(amount)resources.wood+=amount;if(stoneAmount)resources.stone+=stoneAmount;
 if(wasStone)hasStoneRoad=grid.some(x=>x&&x.roadStone);
 invalidateWalkConnectivity('removeRoadTile');
 _spotsVersion++;shadowDirty=true;
 return {x:t.x,z:t.z,refund:amount,refundStone:stoneAmount,water:wasWater,stone:wasStone};
}
function demolishTilesQuote(tiles){
 const valid=tiles.filter(Boolean),seen=new Set(),allowedBuildings=[],blockedBuildings=[];
 let houseLoss=0;
 for(const t of valid){
  const b=t.build;if(!b||seen.has(b))continue;seen.add(b);
  const why=typeof demolitionBlockReason==='function'?demolitionBlockReason(b,{houseLoss,housingExcluded:allowedBuildings}):'';
  if(why)blockedBuildings.push({b,why});
  else{allowedBuildings.push(b);if(typeof isDemolishCapacityHouse==='function'&&isDemolishCapacityHouse(b))houseLoss+=houseCapacity(b)}
 }
 const removedCells=new Set(),pendingRoads=[],doneRoads=[];
 for(const t of valid){
  if(t.build&&allowedBuildings.includes(t.build))removedCells.add(t);
  const job=roadJobAt(t);
  if(job&&job.upgrade){pendingRoads.push(t);removedCells.add(t)}
  else if(t.roadSite&&job){pendingRoads.push(t);removedCells.add(t)}
  else if(t.road){doneRoads.push(t);removedCells.add(t)}
 }
 const {jobs,wood,stone}=clearingQuote(valid,'clearLand',{clearedCells:removedCells});
 const pendingRoadRefund=pendingRoads.reduce((n,t)=>n+roadJobPaidWood(t)+(roadJobAt(t)?.upgrade?roadDemolishRefund(t):0),0);
 const pendingRoadRefundStone=pendingRoads.reduce((n,t)=>n+(roadJobAt(t)?.stone?roadPriceStone(false):0),0);
 const doneRoadRefund=doneRoads.reduce((n,t)=>n+roadDemolishRefund(t),0);
 const doneRoadRefundStone=doneRoads.reduce((n,t)=>n+roadDemolishStoneRefund(t),0);
 const buildingRefund=allowedBuildings.reduce((n,b)=>n+(typeof buildingDemolishWoodRefund==='function'?buildingDemolishWoodRefund(b):0),0);
 const busyClear=valid.filter(t=>excavations.some(q=>q.t===t)).length;
 return {tiles:valid,allowedBuildings,blockedBuildings,pendingRoads,doneRoads,clearJobs:jobs,clearWood:wood,clearStone:stone,
  pendingRoadRefund,doneRoadRefund,buildingRefund,totalRefund:pendingRoadRefund+doneRoadRefund+buildingRefund,busyClear,
  pendingRoadRefundStone,doneRoadRefundStone,totalStoneRefund:pendingRoadRefundStone+doneRoadRefundStone};
}
function applyDemolishTiles(tiles){
 const q=demolishTilesQuote(tiles);
 let removedBuildings=0,buildingRefund=0;
 const blockedReasons=new Map();
 for(const b of q.allowedBuildings){
  if(!buildings.includes(b))continue;
  const r=typeof demolishBuildingCore==='function'?demolishBuildingCore(b,{housingExcluded:q.allowedBuildings.filter(t=>t!==b&&buildings.includes(t))}):{ok:false,reason:'无法拆除'};
  if(r.ok){removedBuildings++;buildingRefund+=r.refund||0}
  else blockedReasons.set(r.reason,(blockedReasons.get(r.reason)||0)+1);
 }
 for(const {why} of q.blockedBuildings)blockedReasons.set(why,(blockedReasons.get(why)||0)+1);
 let cancelled=0,cancelledRefund=0,cancelledRefundStone=0,removedRoads=0,roadRefund=0,roadRefundStone=0;
 for(const t of q.tiles){
  const job=roadJobAt(t);
  if(job&&job.upgrade){
   const paid=roadJobPaidWood(t),paidStone=job.stone?roadPriceStone(false):0;
   if(cancelRoadJobAt(t.x,t.z,{refund:true,silent:true})){cancelled++;cancelledRefund+=paid;cancelledRefundStone+=paidStone}
   if(t.road){const r=removeRoadTile(t,{refund:true});if(r){removedRoads++;roadRefund+=r.refund;roadRefundStone+=r.refundStone||0}}
  }else if(t.roadSite&&job){
   const paid=roadJobPaidWood(t),paidStone=job.stone?roadPriceStone(false):0;
   if(cancelRoadJobAt(t.x,t.z,{refund:true,silent:true})){cancelled++;cancelledRefund+=paid;cancelledRefundStone+=paidStone}
  }else if(t.road){
   const r=removeRoadTile(t,{refund:true});if(r){removedRoads++;roadRefund+=r.refund;roadRefundStone+=r.refundStone||0}
  }
 }
 const {jobs}=clearingQuote(q.tiles,'clearLand');
 let queued=0;
 for(const job of jobs.values()){queueClearJob(job);queued++}
 if(selected&&selected.removed)closeInspect();
 if(typeof managedBuilding!=='undefined'&&managedBuilding&&managedBuilding.removed)managedBuilding=null;
 const parts=[];
 if(removedBuildings)parts.push('拆除 '+removedBuildings+' 处建筑（回收 '+buildingRefund+' 木材）');
 if(cancelled)parts.push('取消 '+cancelled+' 格在建道路（退还 '+[cancelledRefund?cancelledRefund+' 木材':null,cancelledRefundStone?cancelledRefundStone+' 石料':null].filter(Boolean).join('、')+'）');
 if(removedRoads){const refunds=[roadRefund?roadRefund+' 木材':null,roadRefundStone?roadRefundStone+' 石料':null].filter(Boolean);parts.push('拆除 '+removedRoads+' 格道路/桥梁'+(refunds.length?'（回收 '+refunds.join('、')+'）':''));}
 if(queued)parts.push('安排 '+queued+' 格清障');
 const blockedTotal=[...blockedReasons.values()].reduce((n,v)=>n+v,0);
 const blockedText=blockedTotal?[...blockedReasons.keys()].join('；'):'';
 const changed=removedBuildings+cancelled+removedRoads+queued>0;
 if(!changed){
  message(blockedTotal?'无法拆除：'+blockedText+'。':q.busyClear?'拆除范围内只有正在清障的格，居民会继续清理。':'拆除范围内没有可拆除的对象。');
  return false;
 }
 if(blockedTotal)parts.push('跳过 '+blockedTotal+' 处建筑（'+blockedText+'）');
 shadowDirty=true;refreshHUD();
 message('已'+parts.join('；')+'。');
 return true;
}
function applyDemolishPlan(start,end){return applyDemolishTiles(rectanglePoints(start,end).map(planCell).filter(Boolean))}
function roadPath(a,b,opts={}){
 return roadPathTiles(planCell(a),planCell(b),opts);
}
function roadPathTiles(start,end,opts={}){
 const stone=opts.stone===true;
 if(!roadEndpointFor(start,stone)||!roadEndpointFor(end,stone))return [];
 const queue=[start],parent=new Map([[start,null]]);
 const trees=standingTrees();
 const blocked=n=>Number(n.type==='rock'||trees.has(n));
 for(const t of queue){
  if(t===end){
   const path=[];
   for(let n=t;n;n=parent.get(n))path.push(n);
   return path.reverse();
  }
  const neighbors=[];
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=t.x+dx,z=t.z+dz;
   if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;
   const n=grid[z*GRID_W+x];
   if(!parent.has(n)&&roadTraversableFor(n,stone)){neighbors.push(n);parent.set(n,t)}
  }
  queue.push(...neighbors.sort((a,b)=>blocked(a)-blocked(b)));
 }
 return [];
}
function roadBlockedReason(tiles,stone){
 if(typeof territoryPlacementReason==='function')for(const t of tiles){
  const why=t&&territoryPlacementReason(t);
  if(why)return '道路不通：'+why;
 }
 return stone?'道路不通：石路需在陆地或已有道路上铺设，不能穿过建筑或水域，且不能新建石桥':'道路不通：起点和终点需在陆地或已有道路上，并避开建筑';
}
function roadQuote(path,opts={}){
 const stone=opts.stone===true;
 const endpointsOk=path.length>=1&&roadEndpointFor(path[0],stone)&&roadEndpointFor(path[path.length-1],stone);
 const traversable=path.length>0&&path.every(t=>roadTraversableFor(t,stone));
 const contiguous=path.length>0&&path.every((t,i)=>i===0||Math.abs(t.x-path[i-1].x)+Math.abs(t.z-path[i-1].z)===1);
 const busyJobs=stone?path.filter(t=>!!roadJobAt(t)):[];
 const fresh=traversable&&contiguous?[...new Set(path.filter(t=>!t.road&&!t.roadSite&&(!stone||t.type!=='water')))]:[];
 const upgrades=stone&&traversable&&contiguous?[...new Set(path.filter(t=>t.road&&!t.roadStone&&!t.bridge&&t.type!=='water'&&!roadJobAt(t)))]:[];
 const bridgeCount=stone?0:fresh.filter(t=>t.type==='water').length;
 const wood=stone?0:fresh.reduce((n,t)=>n+roadTileCost(t),0);
 const stoneCost=stone?fresh.reduce((n,t)=>n+roadStoneTileCost(t),0)+upgrades.reduce((n,t)=>n+roadStoneTileCost(t),0):0;
 const why=!endpointsOk||!traversable?(roadBlockedReason(path.length?path:(opts.endpoints||[]),stone)):
  !contiguous?'道路不通：路径需要连续相邻的格子':
  stone&&busyJobs.length?'路径中有在建道路，请等待完工或先取消':
  !wood&&!stoneCost?(path.some(t=>t.roadSite)&&path.every(t=>t.road||t.roadSite)?'这些格已有道路或在施工中，可向外延伸':'已有道路，可向外延伸'):buildingShortage({wood,stone:stoneCost});
 const pending=new Set(excavations.map(q=>q.t));
 const waiting=new Set(fresh.filter(t=>pending.has(t)));
 return {fresh,wood,stone:stoneCost,bridges:bridgeCount,waiting,why,surface:stone?'stone':'wood',upgrades};
}
function pave(path,instant=false,opts={}){
 const stone=opts.stone===true||opts.surface==='stone';
 const {fresh,upgrades,wood,stone:stoneCost,bridges,waiting,why}=roadQuote(path,{stone});
 if(why){message(why);return false}
 if(instant&&waiting.size){message('请等待清障完成。');return false}
 if(!woodPolicy.spend(wood))return false;
 if(stoneCost){if(industrialStockTotal('stone')+1e-9<stoneCost)return false;industrialSpendCentralFirst('stone',stoneCost)}
 if(instant){
  clearRegrowth(new Set(fresh.map(t=>t.z*GRID_W+t.x)));clearForestCells(fresh);
  for(const t of fresh)if(t.type==='rock')removeBoulder(t);
  for(const t of upgrades){t.roadUpgrade=true;finishRoadTile(t)}
  for(const t of fresh){t.roadPaidWood=stone?0:roadTileCost(t);if(stone)t.roadStone=true;finishRoadTile(t)}
  shadowDirty=true;refreshHUD();
  const label=stone?(upgrades.length?'石路':'石路'):('道路'+(bridges?'（含 '+bridges+' 格桥梁）':''));
  const parts=[];if(fresh.length)parts.push('新铺 '+fresh.length+' 格');if(upgrades.length)parts.push('升级 '+upgrades.length+' 格木路');
  const cost=stone?stoneCost+' 石料':wood+' 木材';
  const refund=upgrades.length?roadUpgradeWoodRefundTotal(upgrades):0;
  message('已'+(parts.join('、')||('铺 '+fresh.length+' 格'+label))+'，消耗 '+cost+(upgrades.length?'，升级退旧木 '+refund:'')+'。');
  return true;
 }
 const {jobs}=clearingQuote(fresh,'clearLand');
 for(const t of fresh){
  if(jobs.has(t))queueClearJob(jobs.get(t));
  else if(!waiting.has(t))clearRegrowth(new Set([t.z*GRID_W+t.x]));
  const job={x:t.x,z:t.z,t,progress:0,workTime:stone?2.5:(t.type==='water'?3:1.5),bridge:!stone&&t.type==='water',stone,worker:null};
  job.paidWood=stone?0:roadTileCost(t);
  roadJobs.push(job);t.roadSite=true;addRoadSiteMesh(t);
 }
 for(const t of upgrades){
  t.roadUpgrade=true;addRoadUpgradeMesh(t);
  const job={x:t.x,z:t.z,t,progress:0,workTime:2.5,bridge:false,stone:true,upgrade:true,worker:null,paidWood:0};
  roadJobs.push(job);
 }
 shadowDirty=true;refreshHUD();
 const parts=[];if(fresh.length)parts.push('新铺 '+fresh.length+' 格');if(upgrades.length)parts.push('升级 '+upgrades.length+' 格木路');
 const label='石路';const cost=stone?stoneCost+' 石料':wood+' 木材';
 const refund=upgrades.length?roadUpgradeWoodRefundTotal(upgrades):0;
 message('已规划 '+(parts.join('、')||(fresh.length+' 格'+label))+'，消耗 '+cost+(upgrades.length?'（升级完工退旧木 '+refund+'）':'')+'；空闲居民将到场施工。');
 return true;
}

// Reuse the same overlay for sites, paths, fields and demolition. Draw above trees.
let tilesOverlay,handlesOverlay;
function siteClearingQuote(tiles){
 const pending=new Set(excavations.map(q=>q.t));
 const waiting=tiles.filter(t=>pending.has(t)).length;
 return (waiting?' · 沿用清障 '+waiting+' 格':'')+stoneQuote(tiles.filter(t=>!pending.has(t)&&t.type==='rock'));
}
function stoneQuote(tiles){
 const count=tiles.length,stone=tiles.reduce((n,t)=>n+surfaceRockRemaining(t),0);
 return count?' · 金色岩格 '+count+' · 自动清障 +'+stone+' 石料 · 每块 '+surfaceRockWorkSeconds(null)+' 秒':'';
}
const planRock=0xffba36,planGood=0x54eb91,planBad=0xff5656;
function planLayer(geometry,count,opacity,order){
 const layer=new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial({
  transparent:true,opacity,depthTest:false,depthWrite:false,toneMapped:false
 }),count);
 layer.frustumCulled=false;layer.renderOrder=order;
 scene.add(layer);
 return layer;
}
function showCells(tiles,color,handles=[]){
 tilesOverlay??=planLayer(new THREE.PlaneGeometry(.92,.92).rotateX(-Math.PI/2),GRID_W*GRID_H,.55,91);
 handlesOverlay??=planLayer(new THREE.RingGeometry(.16,.31,24).rotateX(-Math.PI/2),64,1,92);
 const mat=new THREE.Matrix4(),ink=new THREE.Color();
 function draw(layer,items,tint){
  layer.count=0;
  items.forEach((t,i)=>{
   if(!t)return;
   const n=layer.count++;
   layer.setMatrixAt(n,mat.makeTranslation(t.wx,t.y-.06,t.wz));
   layer.setColorAt(n,ink.set(tint(t,i)));
  });
  layer.instanceMatrix.needsUpdate=true;
  if(layer.instanceColor)layer.instanceColor.needsUpdate=true;
  layer.visible=!!layer.count;
 }
 draw(tilesOverlay,tiles,color);
 draw(handlesOverlay,handles,()=>0xfff7cb);
}
function hideCells(){
 if(tilesOverlay)tilesOverlay.visible=false;
 if(handlesOverlay)handlesOverlay.visible=false;
}
const frontArrow=new THREE.BufferGeometry().setFromPoints([
 new THREE.Vector3(-.35,0,0),new THREE.Vector3(.35,0,0),new THREE.Vector3(0,0,.44)
]);
function makePreview(){
 if(preview){
  scene.remove(preview);
  preview.traverse(o=>{if(o.isMesh||o.isLineSegments)o.material.dispose()});
  preview=null;
 }
 if(!buildingDefs[mode]||mode==='plot')return;
 preview=makeBuilding(mode,0,0,rotation,1);
 preview.traverse(o=>{
  if(!o.isMesh&&!o.isLineSegments)return;
  o.material=o.material.clone();
  o.userData.baseColor=o.material.color?.clone();
  o.material.transparent=true;o.material.opacity=o.isMesh ? .88 : 1;o.material.depthWrite=false;
  o.material.depthTest=false;
  o.renderOrder=o.isMesh?90:92;
  o.castShadow=false;
 });
 const arrow=new THREE.Mesh(frontArrow,new THREE.MeshBasicMaterial({
  color:0xfff4b0,side:THREE.DoubleSide,transparent:true,depthTest:false,depthWrite:false,toneMapped:false
 }));
 arrow.position.set(0,.09,buildingDefs[mode].d/2+.03);
 arrow.renderOrder=93;
 preview.add(arrow);
 preview.visible=false;
 scene.add(preview);
}
function siteIssue({x,z}){
 return placeBlockReason(mode,x,z,rotation)||buildingShortage(buildingDefs[mode].cost);
}
function updatePreview({x,z},why){
 const [ox,oz]=meshOffset(mode,rotation);
 preview.visible=true;
 preview.position.set(x+ox,heightAt(x+ox,z+oz)+.02,z+oz);
 preview.rotation.y=rotation*Math.PI/2;
 Object.assign(preview.userData,{x,z,ox,oz,rot:rotation,issue:why});
 const tint=new THREE.Color(why?planBad:planGood);
 preview.traverse(o=>{
  if(o.isLineSegments)o.material.color.set(why?0xffbca8:0xe0ffbd);
  else if(o.isMesh&&o.userData.baseColor)o.material.color.copy(o.userData.baseColor).lerp(tint,why ? .45 : .08);
 });
 const cells=footprintCells(mode,x,z,rotation);
 // 堆场交付区提示（复用 depotGeometry 的同一份几何，不另写半径）：普通预览淡黄；会把堆场围死时整片交付区转红。
 const sealHit=why===DEPOT_SEAL_TEXT;
 const zone=typeof depotGeometry==='function'?depotGeometry().depot.map(k=>grid[k]):[];
 const critTiles=typeof depotCriticalDeliveryCells==='function'?depotCriticalDeliveryCells().map(k=>grid[k]):[];
 const inZone=new Set(zone),inCrit=new Set(critTiles);
 // 建筑入口预览直接读取同一份生产事实：优先面青绿、备用面琥珀、地形/占用阻挡红，格上同时画入环。
 const access=typeof buildingAccessFacts==='function'?buildingAccessFacts({type:mode,x,z,rot:rotation},'*'):null;
 const accessCells=access&&access.hasAccessDef?access.cells:[];
 const accessByKey=new Map(accessCells.map(c=>[c.gz*GRID_W+c.gx,c]));
 const overlay=[...cells,...zone,...critTiles];
 const seen=new Set(overlay.map(t=>t&&t.z*GRID_W+t.x));
 for(const c of accessCells){
  const t=grid[c.gz*GRID_W+c.gx];
  if(t&&!seen.has(c.gz*GRID_W+c.gx)){overlay.push(t);seen.add(c.gz*GRID_W+c.gx)}
 }
 const tintCell=(t)=>{
  const ac=accessByKey.get(t.z*GRID_W+t.x);
  if(ac)return ac.blocked?planBad:ac.preferencePenalty>0?0xffc857:0x7dffd0;
  if(cells.includes(t))return why?planBad:(inCrit.has(t)?0xff9b42:planGood);
  if(inCrit.has(t))return 0xff9b42;
  if(inZone.has(t))return sealHit?planBad:0xffd94a;
  return planGood;
 };
 showCells(overlay,tintCell,accessCells.map(c=>grid[c.gz*GRID_W+c.gx]).filter(Boolean));
}
function planCorners({start:a,end:b}){
 if(samePoint(a,b))return [a];
 if(isRoadMode(mode)||a.x===b.x||a.z===b.z)return [a,b];
 return [a,b,{x:a.x,z:b.z},{x:b.x,z:a.z}];
}
function houseOrderBudgetText(){
 const people=buildingDefs[mode]?.beds||HOUSE_BEDS;
 const settle=people*10;
 const annual=Math.round(people*FARM_SEASON_SECONDS*(3*GRAIN_PROCESS.rationRateOther+GRAIN_PROCESS.rationRateWinter));
 return `住满 +${people} 人 · 安家 ${settle} 粮 · 每年约多吃 ${annual} 粮`;
}
function describePlan(plan,touch){
 const {start,end}=plan;
 let why='',text='';
 if(mode==='demolish'){
  const tiles=rectanglePoints(start,end).map(planCell).filter(Boolean),q=demolishTilesQuote(tiles);
  const allowedSet=new Set(q.allowedBuildings),blockedSet=new Set(q.blockedBuildings.map(x=>x.b));
  const allowedCells=new Set(),blockedCells=new Set();
  for(const t of tiles){
   if(t.build&&allowedSet.has(t.build))allowedCells.add(t);
   if(t.build&&blockedSet.has(t.build))blockedCells.add(t);
  }
  showCells(tiles,t=>blockedCells.has(t)?planBad:
   (q.clearJobs.has(t)?(t.type==='rock'?planRock:planGood):
    (allowedCells.has(t)||q.doneRoads.includes(t)||q.pendingRoads.includes(t)?planGood:planBad)),
   planCorners(plan).map(planCell));
  const bits=[];
  if(q.allowedBuildings.length)bits.push('建筑 '+q.allowedBuildings.length+' 处（回收 '+q.buildingRefund+' 木）');
  if(q.pendingRoads.length)bits.push('取消在建道路 '+q.pendingRoads.length+' 格（退还 '+q.pendingRoadRefund+' 木）');
  if(q.doneRoads.length)bits.push('拆道路/桥 '+q.doneRoads.length+' 格（回收 '+q.doneRoadRefund+' 木）');
  if(q.clearJobs.size)bits.push('安排清障 '+q.clearJobs.size+' 格（'+q.clearWood+' 木 / '+q.clearStone+' 石）');
  if(q.blockedBuildings.length)bits.push('不可拆 '+q.blockedBuildings.length+' 处：'+q.blockedBuildings[0].why);
  if(q.busyClear)bits.push('清障中 '+q.busyClear+' 格');
  why=bits.length?'':'没有可拆除的目标';
  text='拆除 · '+(why||bits.join(' · '))+(touch?' · 点另一角或拖圆环':' · 松开执行');
 }else if(isClearTool()){
  const {tiles,jobs,wood,stone}=clearingRectangle(start,end,mode);
  showCells(tiles,t=>!jobs.has(t)?planBad:jobs.get(t).trees?planGood:planRock,planCorners(plan).map(planCell));
  why=jobs.size?'':'没有可清理的目标';
  text=clearLabels[mode]+' · '+(why||jobs.size+' 格 · 预计 '+wood+' 木材 / '+stone+' 石料')+' · 跳过 '+(tiles.length-jobs.size)+' 格';
  text+=touch?' · 点另一角或拖圆环':' · 松开派工';
 }else if(mode==='plot'){
  const cells=plotRectangle(start,end),f=plotOutlook(cells);
  showCells(cells.map(planCell),(_,i)=>!cells[i].ok?planBad:cells[i].rock?planRock:planGood,planCorners(plan).map(planCell));
  if(!f.added)why='请避开红格';
  const size=(Math.abs(end.x-start.x)+1)+'×'+(Math.abs(end.z-start.z)+1);
  const skipped=cells.length-f.added;
  text=size+' · 可建 '+f.added+' 格'+(skipped?' · 跳过 '+skipped+' 格':'');
  text+=siteClearingQuote(cells.filter(c=>c.ok).map(planCell));
  if(why)text+=' · '+why;
  else if(touch)text+=' · 全村农职上限 '+plotOutlook([]).capacity+'→'+f.capacity;
  else text+='。'+plotOutlookText(f);
  text+=touch?(samePoint(start,end)?' · 点另一角或拖圆环':' · 拖边角调整，拖内部移动'):'。松开确认，Esc 取消。';
 }else if(isRoadMode(mode)){
  const stone=roadSurfaceForMode(mode)==='stone';
  const ends=planCorners(plan).map(planCell);
  const path=plan.path=roadPath(start,end,{stone}),{fresh,upgrades,wood,stone:stoneCost,bridges,waiting,why:issue}=roadQuote(path,{stone,endpoints:ends});
  why=issue;
  const {jobs}=clearingQuote(fresh,'clearLand');
  const upSet=new Set(upgrades);
  showCells(path.length?path:ends,t=>upSet.has(t)?0xffc857:(t.road||t.roadSite)?(t.roadStone?0xb7c7ff:0x66caff):why?planBad:(jobs.has(t)||waiting.has(t))?planRock:planGood,ends);
  const label=stone?'石路':'道路';
  const cost=stone?(stoneCost+' 石料'+(upgrades.length?'（含升级 '+upgrades.length+' 格）':'')):(wood+' 木材'+(bridges?'（含桥 '+bridges+' 格）':''));
  text=(path.length?'新铺 '+fresh.length+' 格'+label+(upgrades.length?' + 升级 '+upgrades.length+' 格 · ':' · ')+cost:'')+
   (upgrades.length?' · 升级完工退旧木 '+roadUpgradeWoodRefundTotal(upgrades)+'（逐格向下取整）':'')+
   (path.length>fresh.length+upgrades.length?' · 沿用/在建 '+(path.length-fresh.length-upgrades.length)+' 格':'');
  if(jobs.size||waiting.size)text+=' · 金格先清障 '+(jobs.size+waiting.size)+' 格';
  if(waiting.size)text+='（沿用清障 '+waiting.size+' 格）';
  text+=(why?(text?' · ':'')+why:'')+(touch?' · 点终点或拖圆环':' · 松开铺路');
 }else{
  why=siteIssue(end);
  if(preview)updatePreview(end,why);
  else showCells([planCell(end)],()=>why?planBad:planGood);
  const name=buildingDefs[mode]?.label||'';
  const cost=buildingDefs[mode]?.cost;
  const quote=touch&&cost?[(cost.wood||0)+' 木材',cost.stone&&cost.stone+' 石料'].filter(Boolean).join(' + '):'';
  text=first30&&mode==='mill'?lessonRoutePreview(end,why):
   why||name+(preview?' · '+rotation*90+'°':'')+(quote?' · '+quote:'')+(touch?' · 拖动微调':' · 点击放置');
  if(!why&&buildingDefs[mode]?.beds)text+=' · '+houseOrderBudgetText();

  if(!why&&preview)text+=siteClearingQuote(footprintCells(mode,end.x,end.z,rotation));
  if(!why&&preview){
   const b={type:mode,x:end.x,z:end.z,rot:rotation},footprint=new Set(footprintCells(mode,end.x,end.z,rotation));
   const access=siteExteriorAccessText(siteExteriorAccess(b,true)),impact=siteForageImpactText(siteForageImpact(footprint));
   if(access)text+=' · 施工期 '+access;
   if(impact)text+=' · '+impact;
   const crit=typeof depotCriticalDeliveryCells==='function'?depotCriticalDeliveryCells().length:0;
   if(crit)text+=' · 橙色关键交付格 '+crit+' 格';
  }
  if(preview&&typeof buildingAccessFacts==='function'&&typeof buildingAccessPreviewText==='function'){
   const access=buildingAccessFacts({type:mode,x:end.x,z:end.z,rot:rotation},'*');
   const accessText=buildingAccessPreviewText(access);
   if(accessText)text+=' · '+accessText;
  }
 }
 rangeOverlay.visible=false;
 if(preview){
  const range=showWorkRange(end.x,end.z);
  if(range)text+=' · '+range;
 }
 plan.issue=why;plan.text=text;
 if(touch)$('mobileConfirm').disabled=!!why;
 message(text);
}
function applyPlan({start,end,path}){
 if(mode==='demolish')return applyDemolishPlan(start||end,end);
 if(isRoadMode(mode))return pave(path,false,{stone:roadSurfaceForMode(mode)==='stone'});
 if(mode==='plot')return plantRectangle(start,end)>0;
 if(isClearTool()){
  const {jobs}=clearingRectangle(start||end,end,mode);
  if(!jobs.size){message('没有可清理的目标。');return false}
  for(const job of jobs.values())queueClearJob(job);
  message('已安排 '+jobs.size+' 格清障，物资运回后入库。');refreshHUD();return true;
 }
 const r=GameAPI.execute({type:'build',building:mode,x:end.x,z:end.z,rot:rotation});
 if(!r.ok){if(r.error)message(r.error);return false}
 return true;
}

let pendingPlacement=null;
const edits=[];
function clearPlacement(){
 rangeOverlay.visible=false;
 pendingPlacement=null;
 edits.length=0;
 if(first30)lessonMark(null);
 delete document.body.dataset.stagedPlacement;
 $('mobileCancel').textContent='退出';
 $('mobileConfirm').disabled=$('mobileUndo').disabled=true;
 if(preview)preview.visible=false;
 hideCells();
}
function displayPlacement(plan){
 pendingPlacement=plan;
 document.body.dataset.stagedPlacement='1';
 $('mobileCancel').textContent='取消';
 rotation=plan.rot;
 describePlan(plan,true);
 $('mobileUndo').disabled=!edits.length;
}
function remember(plan){
 if(edits.length>=32)edits.shift();
 edits.push(plan);
 $('mobileUndo').disabled=false;
}
function stagePlacement(p){
 const end=snapPoint(p);
 if(!cellAt(p.x,p.z)){message('请在地图内选址');return}
 let start=isAreaTool()&&pendingPlacement?pendingPlacement.start:end;
 if(isRoadMode(mode)&&!roadEndpointFor(planCell(start),roadSurfaceForMode(mode)==='stone'))start=end;
 if(pendingPlacement&&samePoint(end,pendingPlacement.end)&&samePoint(start,pendingPlacement.start))return;
 remember(pendingPlacement);
 displayPlacement({start,end,rot:rotation});
}
// Inventory or a site condition can change while the finger is off the map.
function refreshPlacement(){
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
 const plan=pendingPlacement;
 if(!plan){
  if(preview?.visible){
   const end=preview.userData;
   if(siteIssue(end)!==end.issue)describePlan({end},false);
  }
  return;
 }
 if(isRectangleTool())return;
 const why=isRoadMode(mode)?roadQuote(plan.path,{stone:roadSurfaceForMode(mode)==='stone',endpoints:planCorners(plan).map(planCell)}).why:siteIssue(plan.end);
 if(why!==plan.issue)describePlan(plan,true);
}
function rotatePreview(){
 rotation=(rotation+1)%4;
 if(pendingPlacement&&preview){
  remember(pendingPlacement);
  displayPlacement({...pendingPlacement,rot:rotation});
 }else if(preview?.visible){
  const {x,z}=preview.userData;
  describePlan({end:{x,z}},false);
 }else message('建筑朝向 '+rotation*90+'°，点地图选址。');
}
// A second finger landing on the tray during a drag must not commit the draft.
$('mobilePlacement').addEventListener('click',ev=>{
 if(contacts.size)ev.stopImmediatePropagation();
},true);
$('mobileUndo').onclick=()=>{
 if(!edits.length)return;
 const previous=edits.pop();
 if(previous)displayPlacement(previous);
 else {clearPlacement();message(toolHint())}
};
$('mobileCancel').onclick=()=>setMode('select');
$('mobileRotate').onclick=rotatePreview;
$('mobileConfirm').onclick=()=>{
 const plan=pendingPlacement;
 if(!plan||$('mobileConfirm').disabled)return;
 if(!applyPlan(plan)){refreshPlacement();return}
 const result=$('status').textContent;
 clearPlacement();
 message(mode==='select'?result:result.split('。')[0]+' · 可继续选址');
};
