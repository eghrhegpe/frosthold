
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $=id=>document.getElementById(id), clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
let shadowDirty=true;/* shadow map is re-rendered at most 5x/s (or immediately after a structural change), never every frame */
const scene=new THREE.Scene();scene.background=new THREE.Color(0x9bb7b5);scene.fog=new THREE.Fog(0x9bb7b5,34,78);
const camera=new THREE.PerspectiveCamera(42,innerWidth/innerHeight,.1,120);const CAMERA_HOME=[0,20,29];camera.position.set(...CAMERA_HOME);
let renderer;
try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});window.__frostFillGLInfo?.(renderer.getContext())}catch(error){window.__frostRecordError?.(error?.message||error);if(window.__frostGLInfo)window.__frostGLInfo.reason=error?.message||String(error);window.__frostFatalFromError?.();throw error}
renderer.setPixelRatio(Math.min(devicePixelRatio,innerWidth<700?1.15:1.5));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;$('game').appendChild(renderer.domElement);
renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();if(window.__frostGLInfo)window.__frostGLInfo.contextLost=(window.__frostGLInfo.contextLost||0)+1;window.__frostReport?.('context-lost')});
renderer.domElement.addEventListener('webglcontextrestored',()=>{if(window.__frostGLInfo)window.__frostGLInfo.contextRestored=(window.__frostGLInfo.contextRestored||0)+1;window.__frostReport?.('restored')});
const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,0,0);controls.enableDamping=true;controls.dampingFactor=.075;controls.minDistance=10;controls.maxDistance=38;controls.maxPolarAngle=Math.PI*.46;controls.minPolarAngle=.22;controls.enablePan=true;controls.panSpeed=.7;controls.rotateSpeed=.65;
scene.add(new THREE.HemisphereLight(0xe8f3ff,0x526044,1.75));const sun=new THREE.DirectionalLight(0xffe4b5,2.5);sun.position.set(-12,22,10);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-24;sun.shadow.camera.right=24;sun.shadow.camera.top=24;sun.shadow.camera.bottom=-24;sun.shadow.bias=-.0003;scene.add(sun);
const mats={grass:new THREE.MeshStandardMaterial({color:0x78975c,roughness:1}),grass2:new THREE.MeshStandardMaterial({color:0x829d65,roughness:1}),forest:new THREE.MeshStandardMaterial({color:0x315b42,roughness:1}),water:new THREE.MeshStandardMaterial({color:0x477f8a,roughness:.35,metalness:.05}),rock:new THREE.MeshStandardMaterial({color:0x858e8b,roughness:1}),wood:new THREE.MeshStandardMaterial({color:0x79563a,roughness:1}),roof:new THREE.MeshStandardMaterial({color:0x914f3d,roughness:1}),roofBlue:new THREE.MeshStandardMaterial({color:0x536c76,roughness:1}),stone:new THREE.MeshStandardMaterial({color:0x9b9b88,roughness:1}),gold:new THREE.MeshStandardMaterial({color:0xd9b45f,roughness:.7}),leaf:new THREE.MeshStandardMaterial({color:0x356b46,roughness:1}),leaf2:new THREE.MeshStandardMaterial({color:0x477c4d,roughness:1}),berry:new THREE.MeshStandardMaterial({color:0xb04a3f,roughness:1}),fire:new THREE.MeshStandardMaterial({color:0xff8c3a,emissive:0xff5a1e,emissiveIntensity:.9,roughness:.8}),flour:new THREE.MeshStandardMaterial({color:0xe8dfc6,roughness:1}),skin:new THREE.MeshStandardMaterial({color:0xe0b58d}),cloth:new THREE.MeshStandardMaterial({color:0x557a8a}),dark:new THREE.MeshStandardMaterial({color:0x343c37}),soil:new THREE.MeshStandardMaterial({color:0x6b5835,roughness:1}),cropRow:new THREE.MeshStandardMaterial({color:0x9c8a4a,roughness:1}),road:new THREE.MeshStandardMaterial({color:0x927b59,roughness:1}),pileFood:new THREE.MeshStandardMaterial({color:0xb89b5b}),sack:new THREE.MeshStandardMaterial({color:0xc5a35e}),hood:new THREE.MeshStandardMaterial({color:0x514536}),limb:new THREE.MeshStandardMaterial({color:0x493d32}),tunic:[0x557a8a,0x8a5948,0x68734d,0x9a7545,0x625c78].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.92})),outline:new THREE.LineBasicMaterial({color:0xe3c16d}),siteLine:new THREE.LineBasicMaterial({color:0xe2bd70}),sitePad:new THREE.MeshStandardMaterial({color:0xd7b66b,transparent:true,opacity:.22,roughness:1,depthWrite:false}),fur:new THREE.MeshStandardMaterial({color:0x4b5054,roughness:1})};
const ground=new THREE.Group();scene.add(ground);const world=new THREE.Group();scene.add(world);const deco=new THREE.Group();scene.add(deco);
const SIZE=22, HALF=SIZE/2, CELL=1;let seed=719;function rnd(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}const grid=[];
function heightAt(x,z){return .12*Math.sin(x*.55)*Math.cos(z*.38)+.08*Math.sin(z*.7)}
// 484 terrain tiles are drawn as 4 InstancedMeshes (one per material) instead of 484 individual meshes: 484 -> 4 draw calls, static matrices uploaded once.
const terrainGeo=new THREE.PlaneGeometry(1,1,1,1);terrainGeo.rotateX(-Math.PI/2);let dummy=new THREE.Object3D();
const tileBucket={grass:[],grass2:[],forest:[],water:[]};
for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){let wx=x-HALF+.5,wz=z-HALF+.5,r=rnd(),type='grass';const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;/* the central plaza is always clean grass: starter buildings, spawn points and the stockpile never share a tile with trees or boulders */if(plaza)type='grass';else if((x<3&&z<7)||(x>17&&z>14))type='water';else if(r<.19&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';let y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,y};grid.push(t);tileBucket[type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2'].push(t)}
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
const trunkGeo=new THREE.CylinderGeometry(.09,.13,.48,5);const treePositions=[];for(const t of grid)if(t.type==='forest'){for(let k=0;k<3;k++)treePositions.push({x:t.wx+(rnd()-.5)*.65,z:t.wz+(rnd()-.5)*.65,s:.75+rnd()*.55,cell:t.z*SIZE+t.x});}
// Separate foliage from the crop and building materials. A single batch still draws the forest.
const canopyMat=mats.leaf.clone();
canopyMat.color.setHex(0xffffff);
const originalTreeCount=treePositions.length;
const treeCapacity=originalTreeCount+grid.length;
const treeInst=new THREE.InstancedMesh(treeGeo,canopyMat,treeCapacity);
const trunkInst=new THREE.InstancedMesh(trunkGeo,mats.wood,treeCapacity);treeInst.count=trunkInst.count=originalTreeCount;treePositions.forEach((p,i)=>{dummy.position.set(p.x,p.s*.5+heightAt(p.x,p.z),p.z);dummy.scale.set(p.s,p.s,p.s);dummy.rotation.y=rnd()*6.28;dummy.updateMatrix();treeInst.setMatrixAt(i,dummy.matrix);dummy.position.y=.22+heightAt(p.x,p.z);dummy.scale.set(.85,1,.85);dummy.updateMatrix();trunkInst.setMatrixAt(i,dummy.matrix)});treeInst.frustumCulled=trunkInst.frustumCulled=false;treeInst.castShadow=true;treeInst.receiveShadow=true;trunkInst.castShadow=true;deco.add(treeInst,trunkInst);const removedForest=new Set();function clearForestCells(cells){let ids=new Set(cells.filter(Boolean).map(t=>t.z*SIZE+t.x)),felled=0;for(let i=0;i<treePositions.length;i++)if(ids.has(treePositions[i].cell)&&removeTreeInstance(i))felled++;return felled;}
// Scatter a few stones and tufts as cheap instances.
// Small, scattered surface stones: they read as ordinary ground clutter, not giant mineable boulders.
// Rock tiles remain a finite, non-regenerating obstacle/resource record in the simulation.
const SURFACE_STONE=5;
// One cluster per resource tile. Keep every mesh inside its cell, even during excavation.
const stoneLayout=[[0,0,1.32],[-.23,-.19,.86],[.22,-.2,.73],[-.19,.22,.65],[.23,.18,.9]];
const boulderGeo=new THREE.DodecahedronGeometry(.15,0),boulderCells=grid.filter(t=>t.type==='rock'),boulderInst=new THREE.InstancedMesh(boulderGeo,mats.stone,boulderCells.length*stoneLayout.length);
let rockInstanceCursor=0;
for(const t of boulderCells){
 // Preserve the legacy seeded stream for downstream simulation and saves.
 const oldCount=4+Math.floor(rnd()*3);
 for(let k=0;k<oldCount*8;k++)rnd();
 t.boulderIndices=stoneLayout.map(()=>rockInstanceCursor++);
 setBoulderProgress(t,0);
}
boulderInst.count=rockInstanceCursor;boulderInst.instanceMatrix.needsUpdate=true;boulderInst.castShadow=true;deco.add(boulderInst);const clearedRock=new Set(),excavations=[];
function hideRockInstances(t){if(!t)return;for(const i of (t.boulderIndices||[])){dummy.position.set(0,-100,0);dummy.scale.set(0,0,0);dummy.updateMatrix();boulderInst.setMatrixAt(i,dummy.matrix)}boulderInst.instanceMatrix.needsUpdate=true}
function removeBoulder(t){if(!t||t.type!=='rock')return false;hideRockInstances(t);clearedRock.add(t.z*SIZE+t.x);t.type='grass';/* rock tiles already live in the 'grass' terrain instance bucket, so the ground colour is identical without touching the instanced mesh; a rock tile can also be removed by a construction crew: drop any quarry job pointing at it and free its worker */for(let i=excavations.length-1;i>=0;i--){const q=excavations[i];if(q.key===t.z*SIZE+t.x||q.t===t){if(q.worker){const w=q.worker;q.worker=null;if(w.job===q){w.job=null;w.state='idle';w.path=[];w.wait=0;}}excavations.splice(i,1);}}return true;}function setTreeClearProgress(i,progress){if(i==null||removedForest.has(i))return;const p=treePositions[i];if(!p)return;dummy.position.set(p.x,heightAt(p.x,p.z)+p.s*.5*(1-progress*.7),p.z);dummy.scale.set(p.s,p.s*(1-progress*.72),p.s);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();treeInst.setMatrixAt(i,dummy.matrix);dummy.position.set(p.x,heightAt(p.x,p.z)+.22,p.z);dummy.scale.set(.85,1-progress*.65,.85);dummy.rotation.set(0,0,progress*.48);dummy.updateMatrix();trunkInst.setMatrixAt(i,dummy.matrix);treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true}
// Meadow, grass, understory, river and canopy swatches. No simulation RNG calls.
const countrysideSeasons=[
 [0xa4c779,0xadc97f,0x7ca15d,0x73acb2,[0x75a755,0x92b960,0x61964d,0x87b55d,0xe8b7b0]],
 [0x91b265,0x99b96d,0x64864e,0x669eaa,[0x48784e,0x659448,0x528958,0x799e4b,0x3e704c]],
 [0xb5ac65,0xc1b672,0x96824c,0x72989b,[0xc87937,0xe0ac46,0xaa5234,0x8c944c,0xd3923b]],
 [0xd6dfd8,0xe1e8e1,0xa6b6af,0x89aeb9,[0x95afa4,0xb8c9bc,0x829b91,0xd0d9ce,0x8ca099]]
];
let landscapeSeason=-1;
function syncCountryside(season){
 if(landscapeSeason===season)return;
 const [meadow,grass,understory,water,leaves]=countrysideSeasons[season];
 mats.grass.color.setHex(meadow);mats.grass2.color.setHex(grass);
 mats.forest.color.setHex(understory);mats.water.color.setHex(water);
 const tint=new THREE.Color();
 treePositions.forEach((p,i)=>{
  // Sparse spring blossom; related tones cluster within a stand.
  const key=(Math.imul(p.cell+1,2654435761)>>>0)>>>16;
  const shade=season===0&&key%13===0?4:(key+i%3)%(season===0?4:5);
  treeInst.setColorAt(i,tint.setHex(leaves[shade]));
 });
 if(treeInst.instanceColor)treeInst.instanceColor.needsUpdate=true;
 landscapeSeason=season;
}
syncCountryside(0);
 // Append at most one new planting slot per tile. Original tree IDs never move;
 // append order is saved so saplings, stumps, and per-tree foraging remain compatible.
 const plantedTreeIds=new Map();
 let forestPositionsVersion=0;
 function plantedTreeSlot(cell){
  if(plantedTreeIds.has(cell))return plantedTreeIds.get(cell);
  const t=grid[cell];
  if(!t)return null;
  const id=treePositions.length;
  treePositions.push({x:t.wx,z:t.wz,s:.96,cell});
  plantedTreeIds.set(cell,id);
  treeInst.count=trunkInst.count=treePositions.length;
  forestPositionsVersion++;
  landscapeSeason=-1;
  return id;
 }
 function restorePlantedTreeSlots(cells){
  plantedTreeIds.clear();treePositions.length=originalTreeCount;
  treeInst.count=trunkInst.count=originalTreeCount;
  forestPositionsVersion++;landscapeSeason=-1;
  for(const cell of cells||[])if(Number.isInteger(cell)&&grid[cell]){
   const id=plantedTreeSlot(cell);
   drawRegrowth(id,0);
  }
 }
 const stumps=new Set(),saplings=new Map();
function drawRegrowth(id,left){
 const p=treePositions[id],s=1-left*.13,h=heightAt(p.x,p.z);
 dummy.rotation.set(0,0,0);
 dummy.position.set(p.x,h+p.s*s*.5,p.z);
 dummy.scale.set(p.s*s,p.s*s,p.s*s);
 dummy.updateMatrix();treeInst.setMatrixAt(id,dummy.matrix);
 dummy.position.y=h+.22*s;dummy.scale.set(.85*s,s,.85*s);
 dummy.updateMatrix();trunkInst.setMatrixAt(id,dummy.matrix);
 treeInst.instanceMatrix.needsUpdate=trunkInst.instanceMatrix.needsUpdate=true;
 shadowDirty=true;
}
function growForest(){
 for(const [id,left] of saplings){
  if(left>1)saplings.set(id,left-1);
  else{saplings.delete(id);removedForest.delete(id)}
  drawRegrowth(id,left-1);
 }
}
function removeTreeInstance(i){if(i==null||removedForest.has(i))return false;dummy.position.set(0,-100,0);dummy.scale.set(0,0,0);dummy.updateMatrix();treeInst.setMatrixAt(i,dummy.matrix);trunkInst.setMatrixAt(i,dummy.matrix);treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true;removedForest.add(i);shadowDirty=true;return true}
function setBoulderProgress(t,progress){
 if(t?.type!=='rock')return;
 stoneLayout.forEach(([dx,dz,size],n)=>{
  const scale=size*(1-progress*.85);
  dummy.position.set(t.wx+dx,t.y+.045+scale*.075,t.wz+dz);
  dummy.scale.set(scale,scale*.74,scale*.9);
  dummy.rotation.set(.1,n*2.4+t.x+t.z,.12);
  dummy.updateMatrix();
  boulderInst.setMatrixAt(t.boulderIndices[n],dummy.matrix);
 });
 boulderInst.instanceMatrix.needsUpdate=true;
}
// Former uncollectable scenery consumed six draws per pebble.
for(let i=0;i<90*6;i++)rnd();
// A winding shallow stream and a few shoreline details.
const streamMat=new THREE.MeshStandardMaterial({color:0x4b8992,roughness:.25,metalness:.08});const stream=new THREE.Mesh(new THREE.PlaneGeometry(4.3,2.1),streamMat);stream.rotation.x=-Math.PI/2;stream.position.set(-8,-.025,-6.8);stream.rotation.z=-.18;scene.add(stream);
const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0),hitPoint=new THREE.Vector3();
