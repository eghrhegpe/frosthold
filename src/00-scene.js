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
function generateLegacyTerrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION){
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
   allTreeSlots.push({keep:k<resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223),id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 // 保留旧版随机流顺序：全部树位 → 树朝向 → 每块岩石的旧装饰抽样 → 旧岸边装饰（默认 22×22 保持 90 次）。
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 if(frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}
// F3 world generation (terrainVersion 2): radial spatially-correlated forest
// calibrated in the 2027-01-02 wilderness survey. Same random stream order as
// legacy F so a world remains deterministic for a given seed/size/version.
function generateF3Terrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION){
 let state=(worldSeed>>>0);
 const next=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296};
 const hw=width/2,hh=height/2;
 const F3_SCALE=2.6;
 const f2hash=(ix,iz)=>{let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263)+Math.imul(worldSeed>>>0,1442695041))|0;h=Math.imul(h^(h>>>13),1274126177);h^=h>>>16;return (h>>>0)/4294967296};
 const f2val=(x,z)=>{const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);const a=f2hash(ix,iz),b=f2hash(ix+1,iz),c=f2hash(ix,iz+1),d=f2hash(ix+1,iz+1);return (a+(b-a)*sx)*(1-sz)+(c+(d-c)*sx)*sz};
 const f2noise=(x,z)=>{let n=0,amp=1,tot=0;const fr=[1,2.03,4.1];for(let o=0;o<3;o++){const f=fr[o]/F3_SCALE;n+=f2val(x*f+(worldSeed%97)*0.31+o*17.3,z*f+(worldSeed%89)*0.37+o*9.7)*amp;tot+=amp;amp*=.5}return n/tot};
 const f2u=(x,z)=>{const ix=Math.round(x*2),iz=Math.round(z*2);let h=(Math.imul(ix|0,668265263)+Math.imul(iz|0,2246822519)+Math.imul((worldSeed>>>0)^0x9e3779b9,3266489917))|0;h=Math.imul(h^(h>>>15),2246822519);h^=h>>>13;return (h>>>0)/4294967296};
 const cells=[],buckets=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const wx=x-hw+.5,wz=z-hh+.5,r=next();let type='grass';let cand=false,candBand=0,candNoise=0,candRand=0;
  const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;
  const waterCorner=(x<3&&z<7)||(x>=width-4&&z>=height-7);
  const rr=Math.hypot(wx,wz);
  if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else{cand=true;candBand=rr<=11.2?0:1;candNoise=f2noise(wx,wz);candRand=f2u(wx,wz);}
  const y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,bridge:false,roadSite:false,y,_cand:cand,_band:candBand,_noise:candNoise,_rand:candRand};
  cells.push(t);buckets.push(type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2');
 }
 const zoneTotal=[0,0];
 for(const t of cells){if(t.type==='water')continue;const rr=Math.hypot(t.wx,t.wz);if(rr<=6.2||(Math.abs(t.wx)<4.5&&Math.abs(t.wz)<4.5))continue;zoneTotal[rr<=11.2?0:1]++;}
 for(const band of [0,1]){
  const frac=band===0?.40:.45;const k=Math.round(zoneTotal[band]*frac);const alpha=band===0?.6:1.0;
  const raw=cells.filter(t=>t._cand&&t._band===band).sort((a,b)=>b._noise-a._noise||a.z-b.z||a.x-b.x);
  const n=raw.length;for(let i=0;i<n;i++){const q=n>1?(n-1-i)/(n-1):.5;raw[i]._score=alpha*q+(1-alpha)*raw[i]._rand;}
  raw.sort((a,b)=>b._score-a._score||a.z-b.z||a.x-b.x);
  for(let i=0;i<Math.min(k,n);i++){const t=raw[i];t.type='forest';buckets[t.z*width+t.x]='forest';}
 }
 for(const t of cells){delete t._cand;delete t._band;delete t._noise;delete t._rand;delete t._score;}
 const trees=[],allTreeSlots=[];
 for(const t of cells)if(t.type==='forest'){
  const rr=Math.hypot(t.wx,t.wz),nTreesForCell=rr<=11.2?2:3;
  for(let k=0;k<3;k++){
   const id=allTreeSlots.length;
   allTreeSlots.push({keep:k<nTreesForCell,id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 // F3's natural radial layout is kept as generated; legacy frontier relocation
 // is intentionally not applied, matching the calibrated F3 experiments.
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}
// F4 world generation (terrainVersion 3): coordinate-local space fields from
// src/00-f4-terrain.js. Larger sizes are centered crops of the same infinite
// world. Trees keep their F4 species and local offsets; rocks are single-unit
// visible surface rocks (matching the opening audit's 1 stone per rock cell).
function generateF4Terrain(worldSeed,width,height){
 const map=F4Terrain.generateMap(worldSeed,width,height);
 const cells=[],buckets=[],trees=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const c=map.cells[z*width+x],y=heightAt(c.wx,c.wz);
  const t={x,z,wx:c.wx,wz:c.wz,type:c.type,build:null,road:false,bridge:false,roadSite:false,y,
   elevation:c.elevation,moisture:c.moisture,mineral:c.mineral,forestScore:c.forestScore,rockScore:c.rockScore,
   riverCenterDist:c.riverCenterDist,riverEdge:c.riverEdge,halfWidth:c.halfWidth};
  if(c.type==='rock')t.rockInitial=t.rockRemaining=1;
  cells.push(t);
  const grassKind=F4Terrain.unit(worldSeed,c.gx,c.gz,0x51f0a1)>.5?'grass2':'grass';
  buckets.push(c.type==='water'?'water':c.type==='forest'?'forest':c.type==='rock'?'grass':grassKind);
 }
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const c=map.cells[z*width+x];
  if(c.type!=='forest')continue;
  for(let k=0;k<c.trees.length;k++){
   const tr=c.trees[k],id=trees.length;
   trees.push({id,species:tr.species,x:c.wx+tr.dx,z:c.wz+tr.dz,s:tr.scale,cell:z*width+x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id,
    rot:F4Terrain.unit(worldSeed,c.gx,c.gz,0x7f4a7b1+k*11)*6.28});
  }
 }
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:worldSeed>>>0};
}
function generateWorldTerrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION,terrainVersion=TERRAIN_VERSION){
 if(terrainVersion===TERRAIN_VERSION_F4)return generateF4Terrain(worldSeed,width,height);
 return terrainVersion===TERRAIN_VERSION_F3?generateF3Terrain(worldSeed,width,height,frontierVersion):generateLegacyTerrain(worldSeed,width,height,frontierVersion);
}
function createWorld(opts={}){
 const worldSeed=opts.seed==null?WORLD_DEFAULT_SEED:parseWorldSeed(opts.seed);
 if(worldSeed===null)throw new Error('世界种子必须是 0~4294967295 的整数');
 const terrainVersion=opts.terrainVersion??defaultTerrainVersion(opts.width==null?WORLD_DEFAULT_WIDTH:opts.width,opts.height==null?WORLD_DEFAULT_HEIGHT:opts.height);
 if(validTerrainVersion(terrainVersion)!==terrainVersion)throw new Error('地形生成版本不受支持');
 const f4=terrainVersion===TERRAIN_VERSION_F4;
 const width=opts.width==null?(f4?F4_DEFAULT_SIZE:WORLD_DEFAULT_WIDTH):Number(opts.width),height=opts.height==null?(f4?F4_DEFAULT_SIZE:WORLD_DEFAULT_HEIGHT):Number(opts.height);
 if(!terrainSupportsDimensions(terrainVersion,width,height))throw new Error(terrainDimensionError(terrainVersion,width,height));
 const data=generateWorldTerrain(worldSeed,width,height,opts.frontierVersion??FRONTIER_VERSION,terrainVersion);
 return {id:opts.id||makeWorldInstanceId(worldSeed),seed:worldSeed,width,height,grid:data.grid,treePositions:data.treePositions,tileBuckets:data.tileBuckets,rngState:data.rngState,terrainVersion};
}
let seed=WORLD_BOOT.seed;
function rnd(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
const bootWorld=createWorld({seed:WORLD_BOOT.seed,width:WORLD_BOOT.width,height:WORLD_BOOT.height,id:WORLD_BOOT.id,terrainVersion:WORLD_BOOT.terrainVersion});
const grid=bootWorld.grid;
// F4 territory contract: territories are 11x11 world-coordinate blocks. The
// initial owned set is always the central four blocks ([-11,11) x [-11,11));
// expansion may add any four-neighbour adjacent block inside the fixed map.
// State is persisted in world.territories and shared by every economic check.
const F4_INITIAL_TERRITORY_KEYS=new Set(F4_INITIAL_TERRITORY_COORDS.map(([tx,tz])=>tx+','+tz));
const F4_OWNED_TERRITORY_KEYS=new Set(F4_INITIAL_TERRITORY_KEYS);
let territoryOverlayRevision=0;
function f4TerritoryBounds(){
 const step=F4Terrain.TERRITORY_SIZE,cols=GRID_W/step,half=cols/2;
 return {step,cols,half,min:-half,max:half-1};
}
function f4TerritoryInBounds(tx,tz){
 const b=f4TerritoryBounds();
 return Number.isInteger(tx)&&Number.isInteger(tz)&&tx>=b.min&&tx<=b.max&&tz>=b.min&&tz<=b.max;
}
function f4TerritoryTotal(){const cols=f4TerritoryBounds().cols;return cols*cols;}
function f4TerritoryNeighbors(tx,tz){return [[tx+1,tz],[tx-1,tz],[tx,tz+1],[tx,tz-1]];}
function f4TerritoryIsUnlockable(tx,tz){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4||!f4TerritoryInBounds(tx,tz))return false;
 if(F4_OWNED_TERRITORY_KEYS.has(tx+','+tz))return false;
 return f4TerritoryNeighbors(tx,tz).some(([nx,nz])=>F4_OWNED_TERRITORY_KEYS.has(nx+','+nz));
}
function f4UnlockableTerritories(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return [];
 const b=f4TerritoryBounds(),out=[];
 for(let tz=b.min;tz<=b.max;tz++)for(let tx=b.min;tx<=b.max;tx++)if(f4TerritoryIsUnlockable(tx,tz))out.push([tx,tz]);
 return out;
}
function territoryCoordAtWorld(wx,wz){return F4Terrain.territoryCoord(wx,wz);}
function territoryKeyAtWorld(wx,wz){return F4Terrain.territoryKey(wx,wz);}
function tileInOwnedTerritory(t){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return true;
 return !!t&&F4_OWNED_TERRITORY_KEYS.has(territoryKeyAtWorld(t.wx,t.wz));
}
function territoryPlacementReason(t){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4||!t)return '';
 return tileInOwnedTerritory(t)?'':'不在当前领土范围内（初始经营区为中央 22×22；可在土地管理中解锁相邻领土）';
}
function ownedTerritories(){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return [];
 return [...F4_OWNED_TERRITORY_KEYS].map(k=>k.split(',').map(Number)).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
}
function territoryOverlayDirty(){
 territoryOverlayRevision++;
 if(typeof shadowDirty!=='undefined')shadowDirty=true;
 if(typeof invalidateMineRockCache==='function')invalidateMineRockCache();
 if(typeof markChannelNetworkDirty==='function')markChannelNetworkDirty('territory');
}
function setF4OwnedTerritories(list){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return false;
 const next=new Set(F4_INITIAL_TERRITORY_KEYS);
 for(const item of Array.isArray(list)?list:[]){
  if(!Array.isArray(item)||item.length!==2)continue;
  const tx=Number(item[0]),tz=Number(item[1]);
  if(!f4TerritoryInBounds(tx,tz))continue;
  next.add(tx+','+tz);
 }
 F4_OWNED_TERRITORY_KEYS.clear();for(const k of next)F4_OWNED_TERRITORY_KEYS.add(k);
 territoryOverlayDirty();
 return true;
}
function unlockF4Territory(tx,tz){
 if(TERRAIN_VERSION!==TERRAIN_VERSION_F4)return {ok:false,code:'unsupported',error:'仅 F4 世界支持领土扩张'};
 if(!Number.isInteger(tx)||!Number.isInteger(tz))return {ok:false,code:'badArguments',error:'unlockTerritory 需要整数领土坐标 tx tz'};
 if(!f4TerritoryInBounds(tx,tz))return {ok:false,code:'outOfBounds',error:`领土 (${tx}, ${tz}) 超出当前地图范围`};
 const key=tx+','+tz;
 if(F4_OWNED_TERRITORY_KEYS.has(key))return {ok:false,code:'owned',error:`领土 (${tx}, ${tz}) 已经拥有`};
 if(!f4TerritoryIsUnlockable(tx,tz))return {ok:false,code:'notAdjacent',error:'只能解锁与已拥有领土四邻相邻的领土'};
 F4_OWNED_TERRITORY_KEYS.add(key);territoryOverlayDirty();
 return {ok:true,result:{tx,tz,owned:ownedTerritories(),ownedCount:F4_OWNED_TERRITORY_KEYS.size,totalTerritories:f4TerritoryTotal(),ownedCells:F4_OWNED_TERRITORY_KEYS.size*F4Terrain.TERRITORY_SIZE*F4Terrain.TERRITORY_SIZE,totalCells:GRID_W*GRID_H}};
}
function territorySnapshot(){
 const owned=ownedTerritories(),unlockable=f4UnlockableTerritories(),f4=TERRAIN_VERSION===TERRAIN_VERSION_F4;
 return {terrainVersion:TERRAIN_VERSION,territorySize:f4?F4Terrain.TERRITORY_SIZE:null,
  initialTerritorySize:f4?22:null,owned,ownedCount:owned.length,totalTerritories:f4?f4TerritoryTotal():0,
  ownedCells:owned.length*F4Terrain.TERRITORY_SIZE*F4Terrain.TERRITORY_SIZE,totalCells:GRID_W*GRID_H,unlockable,
  overlayVisible:typeof territoryOverlay!=='undefined'?!!territoryOverlay.visible:false,
  preview:typeof territoryPreviewKey!=='undefined'&&territoryPreviewKey?territoryPreviewKey:null,
  previewHighlighted:typeof territoryOverlay!=='undefined'&&territoryOverlay.children.some(o=>o.userData?.territoryRole==='preview')};
}
// 按格交通流量：规则网格用稠密 Uint32Array 运行时计数，存档只写非零格。
let trafficCounts=new Uint32Array(GRID_W*GRID_H),trafficLoaded=new Uint32Array(GRID_W*GRID_H);
let WORLD={id:bootWorld.id,seed:bootWorld.seed,width:bootWorld.width,height:bootWorld.height,name:WORLD_BOOT.name||null,materialVersion:MATERIAL_ECONOMY_VERSION,frontierVersion:FRONTIER_VERSION,terrainVersion:TERRAIN_VERSION};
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
function managedForestSlotCap(){return MANAGED_FOREST_SLOT_CAP}
const treeCapacity=Math.max(originalTreeCount+grid.length,grid.length*MANAGED_FOREST_SLOT_CAP);
const treeInst=new THREE.InstancedMesh(treeGeo,canopyMat,treeCapacity);
const trunkInst=new THREE.InstancedMesh(trunkGeo,mats.wood,treeCapacity);treeInst.count=trunkInst.count=originalTreeCount;treePositions.forEach((p,i)=>{dummy.position.set(p.x,p.s*.5+heightAt(p.x,p.z),p.z);dummy.scale.set(p.s,p.s,p.s);dummy.rotation.y=p.rot;dummy.updateMatrix();treeInst.setMatrixAt(p.renderSlot,dummy.matrix);dummy.position.y=.22+heightAt(p.x,p.z);dummy.scale.set(.85,1,.85);dummy.updateMatrix();trunkInst.setMatrixAt(p.renderSlot,dummy.matrix)});treeInst.frustumCulled=trunkInst.frustumCulled=false;treeInst.castShadow=true;treeInst.receiveShadow=true;trunkInst.castShadow=true;deco.add(treeInst,trunkInst);const removedForest=new Set();function clearForestCells(cells){let ids=new Set(cells.filter(Boolean).map(t=>t.z*GRID_W+t.x)),felled=0;for(let i=0;i<treePositions.length;i++)if(ids.has(treePositions[i].cell)&&removeTreeInstance(i))felled++;return felled;}
// Scatter a few stones and tufts as cheap instances.
// Small, scattered surface stones: they read as ordinary ground clutter, not giant mineable boulders.
// Rock tiles remain a finite, non-regenerating obstacle/resource record in the simulation.
function surfaceRockRemaining(t){return t?.type==='rock'?t.rockRemaining:0}
function surfaceRockWorkSeconds(v){return toolSpeedWorkInterval(v)}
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
function removeBoulder(t){if(!t||t.type!=='rock')return false;hideRockInstances(t);t.rockRemaining=0;clearedRock.add(t.z*GRID_W+t.x);t.type='grass';/* rock tiles already live in the 'grass' terrain instance bucket, so the ground colour is identical without touching the instanced mesh; a rock tile can also be removed by a construction crew: drop any quarry job pointing at it and free its worker */for(let i=excavations.length-1;i>=0;i--){const q=excavations[i];if(q.key===t.z*GRID_W+t.x||q.t===t){if(q.worker){const w=q.worker;q.worker=null;if(w.job===q){w.job=null;w.state='idle';w.path=[];w.wait=0;}}excavations.splice(i,1);}}invalidateMineRockCache();invalidateWalkConnectivity('removeBoulder');return true;}function setTreeClearProgress(i,progress){if(i==null||removedForest.has(i))return;const p=treeRecord(i);if(!p)return;const slot=p.renderSlot;dummy.position.set(p.x,heightAt(p.x,p.z)+p.s*.5*(1-progress*.7),p.z);dummy.scale.set(p.s,p.s*(1-progress*.72),p.s);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();treeInst.setMatrixAt(slot,dummy.matrix);dummy.position.set(p.x,heightAt(p.x,p.z)+.22,p.z);dummy.scale.set(.85,1-progress*.65,.85);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();trunkInst.setMatrixAt(slot,dummy.matrix);treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true}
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
 function plantedTreeSlot(cell,species='oak'){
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
 function replayPlantedTreeSlot(cell,species='oak'){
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
 function restorePlantedTreeSlots(cells){
  // A whole-record load may have replaced the shared boot array in the same
  // process. Rebuild the original natural records before legacy replay.
  plantedTreeIds.clear();treePositions.length=0;treeById.clear();
  for(const original of originalTreeRecords){const rec={...original};treePositions.push(rec);treeById.set(rec.id,rec);drawTreeFull(rec)}
  treeIdSeq=originalTreeCount;
  treeInst.count=trunkInst.count=originalTreeCount;
  forestPositionsVersion++;landscapeSeason=-1;
  for(const cell of cells||[])if(Number.isInteger(cell)&&grid[cell]){
   const id=replayPlantedTreeSlot(cell);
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
function treeLumberYield(p){return 1}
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
  const depleted=n>=t.rockRemaining,scale=depleted?0:size*(1-(n!==t.rockRemaining-1?0:progress)*.85);
  dummy.position.set(t.wx+dx,depleted?-100:t.y+.045+scale*.075,t.wz+dz);
  dummy.scale.set(scale,scale*.74,scale*.9);
  dummy.rotation.set(.1,n*2.4+t.x+t.z,.12);
  dummy.updateMatrix();
  boulderInst.setMatrixAt(t.boulderIndices[n],dummy.matrix);
 });
 boulderInst.instanceMatrix.needsUpdate=true;
}
// A winding shallow stream and a few shoreline details.
const streamMat=new THREE.MeshStandardMaterial({color:0x4b8992,roughness:.25,metalness:.08});const stream=new THREE.Mesh(new THREE.PlaneGeometry(4.3,2.1),streamMat);stream.rotation.x=-Math.PI/2;stream.position.set(-HALF_W+Math.min(3,HALF_W),-.025,-HALF_H+Math.min(4.2,HALF_H));stream.rotation.z=-.18;stream.visible=TERRAIN_VERSION!==TERRAIN_VERSION_F4;scene.add(stream);
const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0),hitPoint=new THREE.Vector3();
