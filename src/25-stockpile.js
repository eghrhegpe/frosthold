// Central stockpile: visible piles are a visual projection of delivered inventory.
const stockpile=new THREE.Group();stockpile.position.set(depotCenter.x,heightAt(depotCenter.x,depotCenter.z),depotCenter.z);world.add(stockpile);
// Up to 32 visible piles per resource are drawn as 3 InstancedMeshes (3 draw calls instead of up to 96 individual pile meshes).
const workOptions={posts:false,haul:true,move:false,grid:true,crops:true};
// Eight slots per layer, four layers. Each material occupies two rows.
function pileSlot(kind,i){
 const row=(kind==='wood'?-2:kind==='food'?0:2)+Math.floor(i%8/4);
 return {x:(i%4-1.5)*.32,y:.1+Math.floor(i/8)*.19,z:(row-.5)*.21};
}
const PILE_MAX=32,stockInst={};{const geos={wood:new THREE.CylinderGeometry(.075,.075,.9,6),food:new THREE.SphereGeometry(.18,7,6),stone:new THREE.DodecahedronGeometry(.18,0)};const m={wood:mats.wood,food:mats.pileFood,stone:mats.stone};for(const kind of ['wood','food','stone']){const im=new THREE.InstancedMesh(geos[kind],m[kind],PILE_MAX);im.count=0;im.castShadow=true;im.frustumCulled=false;im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);stockpile.add(im);stockInst[kind]=im}}
const _pileDummy=new THREE.Object3D();
function syncStockpile(){
 stockpile.visible=workOptions.grid;
 if(!stockpile.visible)return;
 for(const kind of ['wood','food','stone']){
  const im=stockInst[kind],units=kind==='wood'?5:kind==='food'?6:4;
  const count=Math.min(PILE_MAX,Math.ceil(Math.max(0,kind==='food'?storedFood(null)+grainStock(null):resources[kind])/units));
  if(im.userData.n===count)continue;
  for(let i=0;i<count;i++){
   const {x,y,z}=pileSlot(kind,i);
   _pileDummy.position.set(x,y,z);
   _pileDummy.rotation.set(0,0,kind==='wood'?Math.PI/2:0);
   if(kind==='wood')_pileDummy.scale.set(1.2,.33,1.2);
   else _pileDummy.scale.set(.72,.53,.53);
   _pileDummy.updateMatrix();im.setMatrixAt(i,_pileDummy.matrix);
  }
  im.count=count;im.userData.n=count;im.instanceMatrix.needsUpdate=true;shadowDirty=true;
 }
}
