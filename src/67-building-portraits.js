// One PNG per requested type, shared across menu rebuilds for this page's lifetime.
const buildingPortraits=new Map();
let portraitQueue=Promise.resolve();
function showBuildingPortrait(slot,type){
 if(!buildingPortraits.has(type)){
  portraitQueue=portraitQueue.then(()=>new Promise(resolve=>requestAnimationFrame(resolve)))
   .then(()=>renderer.getContext().isContextLost()?null:renderBuildingPortrait(type))
   .catch(error=>{console.warn('建筑预览不可用',type,error);return null})
   .then(url=>{if(!url)buildingPortraits.delete(type);return url});
  buildingPortraits.set(type,portraitQueue);
 }
 buildingPortraits.get(type).then(url=>{
  if(!url||!slot.isConnected)return;
  const img=new Image();img.alt='';
  img.onload=()=>{if(slot.isConnected)slot.replaceChildren(img)};
  img.src=url;
 });
}

function renderBuildingPortrait(type){
 const size=192,studio=new THREE.Scene(),model=makeBuilding(type,0,0);
 model.position.set(0,0,0);
 for(const child of [...model.children])if(child.material===mats.outline)model.remove(child);
 const key=new THREE.DirectionalLight(0xffebcf,2.15);
 key.position.set(-3,6,4);
 studio.add(model,key,new THREE.HemisphereLight(0xfff8ec,0xb6a48c,1.65));
 const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,60);
 camera.position.set(10,10,14);camera.lookAt(0,0,0);camera.updateMatrixWorld();
 // Fit actual vertices in camera space instead of projecting empty AABB corners.
 model.updateMatrixWorld(true);
 const bounds=new THREE.Box3(),point=new THREE.Vector3(),matrix=new THREE.Matrix4();
 model.traverse(mesh=>{
  if(!mesh.isMesh||!mesh.visible)return;
  matrix.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
  const pos=mesh.geometry.attributes.position;
  for(let i=0;i<pos.count;i++)bounds.expandByPoint(point.fromBufferAttribute(pos,i).applyMatrix4(matrix));
 });
 if(bounds.isEmpty())throw Error('empty model');
 const center=bounds.getCenter(new THREE.Vector3()),extent=bounds.getSize(new THREE.Vector3());
 const half=Math.max(extent.x,extent.y)*.55;
 camera.left=center.x-half;camera.right=center.x+half;
 camera.bottom=center.y-half;camera.top=center.y+half;camera.updateProjectionMatrix();
 const pixels=new Uint8Array(size*size*4);
 const previous=renderer.getRenderTarget(),color=renderer.getClearColor(new THREE.Color());
 const alpha=renderer.getClearAlpha(),shadows=renderer.shadowMap.enabled;
 const target=new THREE.WebGLRenderTarget(size,size,{colorSpace:THREE.SRGBColorSpace});
 try{
  renderer.shadowMap.enabled=false;
  renderer.setRenderTarget(target);renderer.setClearColor(0,0);
  renderer.clear();renderer.render(studio,camera);
  renderer.readRenderTargetPixels(target,0,0,size,size,pixels);
 }finally{
  renderer.setRenderTarget(previous);renderer.setClearColor(color,alpha);
  renderer.shadowMap.enabled=shadows;target.dispose();
 }
 if(!pixels.some((v,i)=>i%4===3&&v))throw Error('empty render');
 const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d'),image=ctx.createImageData(size,size),stride=size*4;
 for(let y=0;y<size;y++)image.data.set(pixels.subarray(y*stride,(y+1)*stride),(size-1-y)*stride);
 ctx.putImageData(image,0,0);
 return new Promise(resolve=>canvas.toBlob(blob=>resolve(blob?URL.createObjectURL(blob):null)));
}
