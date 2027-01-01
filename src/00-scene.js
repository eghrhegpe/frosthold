const $=id=>document.getElementById(id), clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
let shadowDirty=true;/* shadow map is re-rendered at most 5x/s (or immediately after a structural change), never every frame */
// 世界尺寸来自启动世界（P2）：宽高可独立为 18~36 的整数，不再写死 22×22。
const GRID_W=WORLD_BOOT.width, GRID_H=WORLD_BOOT.height, HALF_W=GRID_W/2, HALF_H=GRID_H/2;
const SIZE=GRID_W, HALF=HALF_W, CELL=1; // SIZE/HALF 仅保留给默认正方形世界的旧测试/兼容读取；内部一律用 GRID_W/GRID_H/HALF_W/HALF_H
const MAP_SCALE=Math.max(GRID_W,GRID_H)/22;
const scene=new THREE.Scene();scene.background=new THREE.Color(0x9bb7b5);scene.fog=new THREE.Fog(0x9bb7b5,34*MAP_SCALE,78*MAP_SCALE);
const camera=new THREE.PerspectiveCamera(42,innerWidth/innerHeight,.1,120*MAP_SCALE);const CAMERA_HOME=[0,20*MAP_SCALE,29*MAP_SCALE];camera.position.set(...CAMERA_HOME);
let renderer;
try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});window.__frostFillGLInfo?.(renderer.getContext())}catch(error){window.__frostRecordError?.(error?.message||error);if(window.__frostGLInfo)window.__frostGLInfo.reason=error?.message||String(error);window.__frostFatalFromError?.();throw error}
renderer.setPixelRatio(Math.min(devicePixelRatio,innerWidth<700?1.15:1.5));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;$('game').appendChild(renderer.domElement);
renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();if(window.__frostGLInfo)window.__frostGLInfo.contextLost=(window.__frostGLInfo.contextLost||0)+1;window.__frostReport?.('context-lost')});
renderer.domElement.addEventListener('webglcontextrestored',()=>{if(window.__frostGLInfo)window.__frostGLInfo.contextRestored=(window.__frostGLInfo.contextRestored||0)+1;window.__frostReport?.('restored')});
const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,0,0);controls.enableDamping=true;controls.dampingFactor=.075;controls.minDistance=10*MAP_SCALE;controls.maxDistance=38*MAP_SCALE;controls.maxPolarAngle=Math.PI*.46;controls.minPolarAngle=.22;controls.enablePan=true;controls.panSpeed=.7;controls.rotateSpeed=.65;
scene.add(new THREE.HemisphereLight(0xe8f3ff,0x526044,1.75));const sun=new THREE.DirectionalLight(0xffe4b5,2.5);sun.position.set(-12*MAP_SCALE,22*MAP_SCALE,10*MAP_SCALE);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-24*MAP_SCALE;sun.shadow.camera.right=24*MAP_SCALE;sun.shadow.camera.top=24*MAP_SCALE;sun.shadow.camera.bottom=-24*MAP_SCALE;sun.shadow.bias=-.0003;scene.add(sun);
const mats=createMats(); // 材质定义在 src/buildings/core/materials.js（单一来源，独立预览器复用）
const ground=new THREE.Group();scene.add(ground);const world=new THREE.Group();scene.add(world);const deco=new THREE.Group();scene.add(deco);
// 世界创建（P0）：地图是 G(seed,width,height) 的确定性输出，不在页面启动时隐式写死。
// 地形尺寸由世界宽高决定（18~36 的整数，可矩形）；默认 22×22 保持与既有种子/存档完全一致。
function resourceCellCount(worldSeed,cell,salt){
 let x=(worldSeed^Math.imul(cell+1,0x9e3779b1)^salt)>>>0;
 x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);
 return 1+((x^(x>>>16))>>>0)%3;
}
function generateWorldTerrain(worldSeed,width,height,materialVersion=MATERIAL_ECONOMY_VERSION,frontierVersion=FRONTIER_VERSION){
 let state=(worldSeed>>>0);
 const next=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296};
 const hw=width/2,hh=height/2;
 const cells=[],buckets=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const wx=x-hw+.5,wz=z-hh+.5,r=next();let type='grass';
  const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;/* the central plaza is always clean grass: starter buildings, spawn points and the stockpile never share a tile with trees or boulders */
  const waterCorner=(x<3&&z<7)||(x>=width-4&&z>=height-7); // 22×22 时与原 x>17 && z>14 完全等价，大/小地图按角部缩放
  if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.19&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';
  const y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,bridge:false,roadSite:false,y};
  cells.push(t);buckets.push(type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2');
 }
 const trees=[],allTreeSlots=[];
 for(const t of cells)if(t.type==='forest'){
  for(let k=0;k<3;k++){
   const id=allTreeSlots.length;
   allTreeSlots.push({keep:materialVersion===1||k<resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223),id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 // 保留旧版随机流顺序：全部树位 → 树朝向 → 每块岩石的旧装饰抽样 → 旧岸边装饰（默认 22×22 保持 90 次）。
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=materialVersion===2?resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2):5;const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 if(materialVersion===2&&frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}
function createWorld(opts={}){
 const worldSeed=opts.seed==null?WORLD_DEFAULT_SEED:parseWorldSeed(opts.seed);
 if(worldSeed===null)throw new Error('世界种子必须是 0~4294967295 的整数');
 const width=opts.width==null?WORLD_DEFAULT_WIDTH:Number(opts.width),height=opts.height==null?WORLD_DEFAULT_HEIGHT:Number(opts.height);
 if(!validWorldDimensions(width,height))throw new Error(`地图尺寸必须为 ${WORLD_MIN_SIZE}~${WORLD_MAX_SIZE} 的整数（收到 ${width}×${height}）`);
 const data=generateWorldTerrain(worldSeed,width,height,opts.materialVersion??MATERIAL_ECONOMY_VERSION,opts.frontierVersion??FRONTIER_VERSION);
 return {id:opts.id||makeWorldInstanceId(worldSeed),seed:worldSeed,width,height,grid:data.grid,treePositions:data.treePositions,tileBuckets:data.tileBuckets,rngState:data.rngState};
}
let seed=WORLD_BOOT.seed;
function rnd(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
const bootWorld=createWorld({seed:WORLD_BOOT.seed,width:WORLD_BOOT.width,height:WORLD_BOOT.height,id:WORLD_BOOT.id});
const grid=bootWorld.grid;
// 按格交通流量：规则网格用稠密 Uint32Array 运行时计数，存档只写非零格。
let trafficCounts=new Uint32Array(GRID_W*GRID_H),trafficLoaded=new Uint32Array(GRID_W*GRID_H);
let WORLD={id:bootWorld.id,seed:bootWorld.seed,width:bootWorld.width,height:bootWorld.height,name:WORLD_BOOT.name||null,materialVersion:MATERIAL_ECONOMY_VERSION,frontierVersion:FRONTIER_VERSION};
seed=bootWorld.rngState;
function heightAt(x,z){return .12*Math.sin(x*.55)*Math.cos(z*.38)+.08*Math.sin(z*.7)}
// 484 terrain tiles are drawn as 4 InstancedMeshes (one per material) instead of 484 individual meshes: 484 -> 4 draw calls, static matrices uploaded once.
const terrainGeo=new THREE.PlaneGeometry(1,1,1,1);terrainGeo.rotateX(-Math.PI/2);let dummy=new THREE.Object3D();
const tileBucket={grass:[],grass2:[],forest:[],water:[]};
bootWorld.tileBuckets.forEach((bucket,i)=>tileBucket[bucket].push(grid[i]));
for(const key of ['grass','grass2','forest','water']){const list=tileBucket[key],im=new THREE.InstancedMesh(terrainGeo,mats[key],Math.max(1,list.length));list.forEach((t,i)=>{t.tileSlot=i;dummy.position.set(t.wx,t.y-.08,t.wz);dummy.scale.set(.99,.99,.99);dummy.rotation.set(0,0,0);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix)});im.count=list.length;im.receiveShadow=true;im.frustumCulled=false;im.instanceMatrix.needsUpdate=true;ground.add(im)}
// Water shore stones and ground decoration are batched into instanced meshes.
// Lift the canopy above the trunk while retaining the existing felling and sapling pivots.
// The asymmetry reads differently at each tree's seeded rotation.
const treeGeo=new THREE.DodecahedronGeometry(.405,0);
const crownVertices=treeGeo.attributes.position;
for(let i=0;i<crownVertices.count;i++){
 const x=crownVertices.getX(i),y=crownVertices.getY(i),z=crownVertices.getZ(i);
 const width=1-y*.38;
 crownVertices.setXYZ(i,x*width+y*.14,.205+y*1.11+x*.13,z*width*.91);
}
treeGeo.computeVertexNormals();
const treeSpecies={
 oak:{label:'橡树',saplingSeasons:6,lumberYield:4,scale:1},
 pine:{label:'松树',saplingSeasons:4,lumberYield:5,scale:1.12},
};
function treeSpeciesTraitParts(id){
 const sp=treeSpecies[id];if(!sp)return null;
 return {main:`${treeLumberYield({species:id})} 木材/棵`,sub:`${sp.saplingSeasons||6} 季成材`,title:treeSpeciesTraitText(id)};
}
function treeSpeciesTraitText(id){
 const sp=treeSpecies[id];if(!sp)return '';
 return `成材 ${treeLumberYield({species:id})} 木材 · 补种 ${sp.saplingSeasons||6} 季成材`;
}
const trunkGeo=new THREE.CylinderGeometry(.09,.13,.48,5);
const treePositions=bootWorld.treePositions;
const treeById=new Map(treePositions.map(p=>[p.id,p]));let treeIdSeq=treePositions.length;
function treeRecord(id){if(!Number.isInteger(id)||id<0)return null;const rec=treePositions[id];return rec&&rec.id===id?rec:(treeById.get(id)||null)}
// Separate foliage from the crop and building materials. A single batch still draws the forest.
const canopyMat=mats.leaf.clone();
canopyMat.color.setHex(0xffffff);
const originalTreeCount=treePositions.length;
const originalTreeRecords=treePositions.map(p=>({...p}));
const MANAGED_FOREST_SLOT_CAP=6;
function managedForestSlotCap(){return entityMaterialsEnabled()?MANAGED_FOREST_SLOT_CAP:1}
const treeCapacity=entityMaterialsEnabled()?Math.max(originalTreeCount+grid.length,grid.length*MANAGED_FOREST_SLOT_CAP):originalTreeCount+grid.length;
const treeInst=new THREE.InstancedMesh(treeGeo,canopyMat,treeCapacity);
const trunkInst=new THREE.InstancedMesh(trunkGeo,mats.wood,treeCapacity);treeInst.count=trunkInst.count=originalTreeCount;treePositions.forEach((p,i)=>{dummy.position.set(p.x,p.s*.5+heightAt(p.x,p.z),p.z);dummy.scale.set(p.s,p.s,p.s);dummy.rotation.y=p.rot;dummy.updateMatrix();treeInst.setMatrixAt(p.renderSlot,dummy.matrix);dummy.position.y=.22+heightAt(p.x,p.z);dummy.scale.set(.85,1,.85);dummy.updateMatrix();trunkInst.setMatrixAt(p.renderSlot,dummy.matrix)});treeInst.frustumCulled=trunkInst.frustumCulled=false;treeInst.castShadow=true;treeInst.receiveShadow=true;trunkInst.castShadow=true;deco.add(treeInst,trunkInst);const removedForest=new Set();function clearForestCells(cells){let ids=new Set(cells.filter(Boolean).map(t=>t.z*GRID_W+t.x)),felled=0;for(let i=0;i<treePositions.length;i++)if(ids.has(treePositions[i].cell)&&removeTreeInstance(i))felled++;return felled;}
// Scatter a few stones and tufts as cheap instances.
// Small, scattered surface stones: they read as ordinary ground clutter, not giant mineable boulders.
// Rock tiles remain a finite, non-regenerating obstacle/resource record in the simulation.
const SURFACE_STONE=5; // legacy whole-rock yield
function surfaceRockRemaining(t){return t?.type==='rock'?(entityMaterialsEnabled()?t.rockRemaining:SURFACE_STONE):0}
function surfaceRockWorkSeconds(v){return entityMaterialsEnabled()?toolSpeedWorkInterval(v):stoneSeconds()}
// One cluster per resource tile. Keep every mesh inside its cell, even during excavation.
const stoneLayout=[[0,0,1.32],[-.23,-.19,.86],[.22,-.2,.73],[-.19,.22,.65],[.23,.18,.9]];
const boulderGeo=new THREE.DodecahedronGeometry(.15,0),boulderCells=grid.filter(t=>t.type==='rock'),boulderInst=new THREE.InstancedMesh(boulderGeo,mats.stone,boulderCells.length*stoneLayout.length);
let rockInstanceCursor=0;
for(const t of boulderCells){
 t.boulderIndices=stoneLayout.slice(0,t.rockInitial).map(()=>rockInstanceCursor++);
 setBoulderProgress(t,0);
}
boulderInst.count=rockInstanceCursor;boulderInst.instanceMatrix.needsUpdate=true;boulderInst.castShadow=true;deco.add(boulderInst);const clearedRock=new Set(),excavations=[];
function hideRockInstances(t){if(!t)return;for(const i of (t.boulderIndices||[])){dummy.position.set(0,-100,0);dummy.scale.set(0,0,0);dummy.updateMatrix();boulderInst.setMatrixAt(i,dummy.matrix)}boulderInst.instanceMatrix.needsUpdate=true}
function removeBoulder(t){if(!t||t.type!=='rock')return false;hideRockInstances(t);t.rockRemaining=0;clearedRock.add(t.z*GRID_W+t.x);t.type='grass';/* rock tiles already live in the 'grass' terrain instance bucket, so the ground colour is identical without touching the instanced mesh; a rock tile can also be removed by a construction crew: drop any quarry job pointing at it and free its worker */for(let i=excavations.length-1;i>=0;i--){const q=excavations[i];if(q.key===t.z*GRID_W+t.x||q.t===t){if(q.worker){const w=q.worker;q.worker=null;if(w.job===q){w.job=null;w.state='idle';w.path=[];w.wait=0;}}excavations.splice(i,1);}}invalidateMineRockCache();return true;}function setTreeClearProgress(i,progress){if(i==null||removedForest.has(i))return;const p=treeRecord(i);if(!p)return;const slot=p.renderSlot;dummy.position.set(p.x,heightAt(p.x,p.z)+p.s*.5*(1-progress*.7),p.z);dummy.scale.set(p.s,p.s*(1-progress*.72),p.s);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();treeInst.setMatrixAt(slot,dummy.matrix);dummy.position.set(p.x,heightAt(p.x,p.z)+.22,p.z);dummy.scale.set(.85,1-progress*.65,.85);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();trunkInst.setMatrixAt(slot,dummy.matrix);treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true}
// Meadow, grass, understory, river and canopy swatches. No simulation RNG calls.
const countrysideSeasons=[
 [0xa4c779,0xadc97f,0x7ca15d,0x73acb2,[0x75a755,0x92b960,0x61964d,0x87b55d,0xe8b7b0],[0x2f6148,0x356b50,0x28523f,0x3f7558]],
 [0x91b265,0x99b96d,0x64864e,0x669eaa,[0x48784e,0x659448,0x528958,0x799e4b,0x3e704c],[0x244f3d,0x2d5b46,0x214737,0x34654b]],
 [0xb5ac65,0xc1b672,0x96824c,0x72989b,[0xc87937,0xe0ac46,0xaa5234,0x8c944c,0xd3923b],[0x355c46,0x3e634a,0x2c4e3d,0x4a6d50]],
 [0xd6dfd8,0xe1e8e1,0xa6b6af,0x89aeb9,[0x95afa4,0xb8c9bc,0x829b91,0xd0d9ce,0x8ca099],[0x5d7a6d,0x6b887a,0x527064,0x7a9486]]
];
let landscapeSeason=-1;
function syncCountryside(season){
 if(landscapeSeason===season)return;
 const [meadow,grass,understory,water,leaves,pineLeaves]=countrysideSeasons[season];
 mats.grass.color.setHex(meadow);mats.grass2.color.setHex(grass);
 mats.forest.color.setHex(understory);mats.water.color.setHex(water);
 const tint=new THREE.Color();
 treePositions.forEach((p,i)=>{
  // Sparse spring blossom; related tones cluster within a stand.
  const key=(Math.imul(p.cell+1,2654435761)>>>0)>>>16;
  if(p.species==='pine')treeInst.setColorAt(p.renderSlot,tint.setHex(pineLeaves[(key+p.id)%pineLeaves.length]));
  else{const shade=season===0&&key%13===0?4:(key+p.id%3)%(season===0?4:5);treeInst.setColorAt(p.renderSlot,tint.setHex(leaves[shade]))}
 });
 if(treeInst.instanceColor)treeInst.instanceColor.needsUpdate=true;
 landscapeSeason=season;
}
syncCountryside(0);
 // Old whole-pile worlds and the pre-TreeRecord save format retain their
 // one appended slot per cell. Modern worlds instead reuse stable records.
 const plantedTreeIds=new Map();
 let forestPositionsVersion=0;
 function legacyPlantedTreeSlot(cell,species='oak'){
  if(plantedTreeIds.has(cell))return plantedTreeIds.get(cell);
  const t=grid[cell];
  if(!t||treePositions.length>=treeCapacity)return null;
  const sp=treeSpecies[species]?species:'oak';
  const id=treeIdSeq++;
  const rec={id,species:sp,x:t.wx,z:t.wz,s:.96*(treeSpecies[sp].scale||1),cell,ageSeasons:0,health:1,state:'mature',planted:true,renderSlot:treePositions.length,rot:0};
  treePositions.push(rec);treeById.set(id,rec);
  plantedTreeIds.set(cell,id);
  treeInst.count=trunkInst.count=treePositions.length;
  forestPositionsVersion++;landscapeSeason=-1;
  return id;
 }
 function plantedTreeSlot(cell,species='oak'){
  if(!entityMaterialsEnabled())return legacyPlantedTreeSlot(cell,species);
  const t=grid[cell];if(!forestLand(t))return null;
  const history=treePositions.filter(p=>p.cell===cell);
  const occupied=history.filter(p=>treeStateOf(p)!=='removed');
  if(occupied.length>=managedForestSlotCap())return null;
  const sp=treeSpecies[species]?species:'oak';
  // Reuse a fully removed record only: stump/sapling/mature each occupy a
  // position. Old ID and cell must survive because seasonal forage uses IDs.
  let rec=history.find(p=>treeStateOf(p)==='removed');
  if(!rec){
   if(history.length>=managedForestSlotCap()||treePositions.length>=treeCapacity)return null;
   // Choose the point with greatest minimum distance from existing trunks.
   // Original natural tree positions and the world RNG are not changed.
   const offsets=[[-.34,-.28],[-.34,0],[-.34,.28],[.34,-.28],[.34,0],[.34,.28],[0,-.36],[0,.36],[0,0]];
   const spacing=off=>Math.min(...history.map(p=>Math.hypot(p.x-t.wx-off[0],p.z-t.wz-off[1])));
   offsets.sort((a,b)=>spacing(b)-spacing(a));
   const id=treeIdSeq++,off=offsets[0];
   rec={id,species:sp,x:t.wx+off[0],z:t.wz+off[1],cell,renderSlot:treePositions.length,rot:0};
   treePositions.push(rec);treeById.set(id,rec);
  }
  rec.species=sp;rec.s=.96*(treeSpecies[sp].scale||1);rec.ageSeasons=0;rec.health=1;rec.state='sapling';rec.growLeft=treeSpecies[sp].saplingSeasons||6;rec.planted=true;
  removedForest.add(rec.id);saplings.set(rec.id,rec.growLeft);
  treeInst.count=trunkInst.count=treePositions.length;
  forestPositionsVersion++;landscapeSeason=-1;
  return rec.id;
 }
 function restorePlantedTreeSlots(cells){
  // A whole-record load may have replaced the shared boot array in the same
  // process. Rebuild the original natural records before legacy replay.
  plantedTreeIds.clear();treePositions.length=0;treeById.clear();
  for(const original of originalTreeRecords){const rec={...original};treePositions.push(rec);treeById.set(rec.id,rec);drawTreeFull(rec)}
  treeIdSeq=originalTreeCount;
  treeInst.count=trunkInst.count=originalTreeCount;
  forestPositionsVersion++;landscapeSeason=-1;
  for(const cell of cells||[])if(Number.isInteger(cell)&&grid[cell]){
   const id=legacyPlantedTreeSlot(cell);
   drawRegrowth(id,0);
  }
 }
 const stumps=new Set(),saplings=new Map();
function drawRegrowth(id,left){
 const p=treeRecord(id);if(!p)return;
 const slot=p.renderSlot,s=1-left*.13,h=heightAt(p.x,p.z);
 dummy.rotation.set(0,0,0);
 dummy.position.set(p.x,h+p.s*s*.5,p.z);
 dummy.scale.set(p.s*s,p.s*s,p.s*s);
 dummy.updateMatrix();treeInst.setMatrixAt(slot,dummy.matrix);
 dummy.position.y=h+.22*s;dummy.scale.set(.85*s,s,.85*s);
 dummy.updateMatrix();trunkInst.setMatrixAt(slot,dummy.matrix);
 treeInst.instanceMatrix.needsUpdate=trunkInst.instanceMatrix.needsUpdate=true;
 shadowDirty=true;
}
function hideTreeRenderSlot(p){
 if(!p)return;
 dummy.position.set(0,-100,0);dummy.scale.set(0,0,0);dummy.updateMatrix();
 treeInst.setMatrixAt(p.renderSlot,dummy.matrix);trunkInst.setMatrixAt(p.renderSlot,dummy.matrix);
}
function drawTreeFull(p){
 if(!p)return;
 const h=heightAt(p.x,p.z);
 dummy.rotation.set(0,0,0);dummy.rotation.y=p.rot||0;
 dummy.position.set(p.x,p.s*.5+h,p.z);dummy.scale.set(p.s,p.s,p.s);dummy.updateMatrix();treeInst.setMatrixAt(p.renderSlot,dummy.matrix);
 dummy.position.set(p.x,h+.22,p.z);dummy.scale.set(.85,1,.85);dummy.updateMatrix();trunkInst.setMatrixAt(p.renderSlot,dummy.matrix);
}
function redrawTreeRecord(p){
 if(!p)return;
 if(saplings.has(p.id))drawRegrowth(p.id,saplings.get(p.id));
 else if(removedForest.has(p.id))hideTreeRenderSlot(p);
 else drawTreeFull(p);
}
function repackTreeRenderSlots(order=null){
 const ids=(order||treePositions.map(p=>p.id)).filter(id=>treeRecord(id));
 const seen=new Set();
 for(const id of ids){const p=treeRecord(id);if(!seen.has(id)){p.renderSlot=seen.size;seen.add(id)}}
 for(const p of treePositions){if(p&&!seen.has(p.id)){p.renderSlot=seen.size;seen.add(p.id)}}
 treeInst.count=trunkInst.count=treePositions.length;
 for(const p of treePositions)redrawTreeRecord(p);
 treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true;
 landscapeSeason=-1;syncCountryside(seasonIndex);shadowDirty=true;
 return treePositions.map(p=>({id:p.id,renderSlot:p.renderSlot}));
}
function treeLumberYield(p){return entityMaterialsEnabled()?1:((treeSpecies[p?.species]||treeSpecies.oak).lumberYield||4)}
function treeStateOf(p){
 if(!p)return 'removed';
 if(saplings.has(p.id))return 'sapling';
 if(stumps.has(p.id))return 'stump';
 if(removedForest.has(p.id))return 'removed';
 return 'mature';
}
function serializeTreeRecords(){
 return treePositions.filter(Boolean).map(p=>({id:p.id,species:p.species||'oak',cell:p.cell,x:p.x,z:p.z,s:p.s,ageSeasons:p.ageSeasons||0,health:p.health??1,state:treeStateOf(p),growLeft:saplings.get(p.id)??0,planted:!!p.planted}));
}
function restoreTreeRecords(records,seq){
 treePositions.length=0;treeById.clear();plantedTreeIds.clear();removedForest.clear();stumps.clear();saplings.clear();
 const sorted=records.slice().sort((a,b)=>a.id-b.id);
 for(const raw of sorted){
  const sp=treeSpecies[raw.species]?raw.species:'oak';
  const p={...raw,species:sp,renderSlot:treePositions.length};
  treePositions.push(p);treeById.set(p.id,p);
  if(p.planted)plantedTreeIds.set(p.cell,p.id);
  if(p.state==='sapling'){removedForest.add(p.id);saplings.set(p.id,Math.max(1,p.growLeft??treeSpecies[sp].saplingSeasons))}
  else if(p.state==='stump'){removedForest.add(p.id);stumps.add(p.id)}
  else if(p.state==='removed')removedForest.add(p.id);
 }
 // All normalized IDs are dense. A stale cursor cannot create a gap.
 treeIdSeq=treePositions.length;
 treeInst.count=trunkInst.count=treePositions.length;
 for(const p of treePositions){if(!removedForest.has(p.id)&&!saplings.has(p.id)&&!stumps.has(p.id))p.state='mature'}
 for(const p of treePositions)redrawTreeRecord(p);
 treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true;
 forestPositionsVersion++;landscapeSeason=-1;syncCountryside(seasonIndex);shadowDirty=true;
}
function growForest(){
 for(const [id,left] of saplings){
  const p=treeRecord(id);
  if(left>1){saplings.set(id,left-1);if(p){p.growLeft=left-1;p.state='sapling'}}
  else{saplings.delete(id);removedForest.delete(id);if(p){p.growLeft=0;p.state='mature';p.ageSeasons=(p.ageSeasons||0)+1}}
  drawRegrowth(id,left-1);
 }
}
function removeTreeInstance(i){if(i==null||removedForest.has(i))return false;invalidateDispatchForestWork();const p=treeRecord(i);if(!p)return false;hideTreeRenderSlot(p);treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true;removedForest.add(i);p.state='removed';shadowDirty=true;return true}
function setBoulderProgress(t,progress){
 if(t?.type!=='rock')return;
 stoneLayout.slice(0,t.boulderIndices.length).forEach(([dx,dz,size],n)=>{
  const depleted=n>=t.rockRemaining,scale=depleted?0:size*(1-(entityMaterialsEnabled()&&n!==t.rockRemaining-1?0:progress)*.85);
  dummy.position.set(t.wx+dx,depleted?-100:t.y+.045+scale*.075,t.wz+dz);
  dummy.scale.set(scale,scale*.74,scale*.9);
  dummy.rotation.set(.1,n*2.4+t.x+t.z,.12);
  dummy.updateMatrix();
  boulderInst.setMatrixAt(t.boulderIndices[n],dummy.matrix);
 });
 boulderInst.instanceMatrix.needsUpdate=true;
}
// A winding shallow stream and a few shoreline details.
const streamMat=new THREE.MeshStandardMaterial({color:0x4b8992,roughness:.25,metalness:.08});const stream=new THREE.Mesh(new THREE.PlaneGeometry(4.3,2.1),streamMat);stream.rotation.x=-Math.PI/2;stream.position.set(-HALF_W+Math.min(3,HALF_W),-.025,-HALF_H+Math.min(4.2,HALF_H));stream.rotation.z=-.18;scene.add(stream);
const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0),hitPoint=new THREE.Vector3();
