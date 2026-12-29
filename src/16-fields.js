// Local rows describe reserved cells. Only '=' is a through lane after completion.
function buildingLane(t){
 const b=t.build,def=buildingDefs[b?.type];
 if(!def?.layout||b.progress<1)return false;
 const [ox,oz]=meshOffset(b.type,b.rot);
 let x=t.wx-b.x-ox,z=t.wz-b.z-oz;
 for(let i=0;i<(b.rot||0)%4;i++) [x,z]=[-z,x];
 return def.layout[z+(def.d-1)/2]?.[x+(def.w-1)/2]==='=';
}

// Preserve the seeded resource indices referenced by existing saves.
function clearStarterBuffer(){
 const protectedCells=new Set();
 for(const b of buildings)for(const c of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const t of grid)if(Math.max(Math.abs(t.x-c.x),Math.abs(t.z-c.z))<=1){
   protectedCells.add(t.z*SIZE+t.x);
   if(t.type==='rock')removeBoulder(t);
  }
 }
 treePositions.forEach((p,i)=>{if(protectedCells.has(p.cell))removeTreeInstance(i)});
}

const barley={yield:6,grow:[5,4,4.5,8],stages:['空畦','播种','青苗','抽穗','成熟']};
function cropStage(crop){
 if(crop==null)return 0;
 const age=(gameTime-crop.start+1e-9)/crop.duration;
 return age>=1?4:age>=.65?3:age>=.25?2:1;
}
function tendBed(v){
 const b=v.job;
 b.sown??=[null,null];
 if(v.bed==null){
  const occupied=b.workers.find(w=>w!==v&&w.bed!=null&&['working','toWork'].includes(w.state));
  const localZ=(v.x-b.x+.5)*Math.sin(b.rot*Math.PI/2)+(v.z-b.z+.5)*Math.cos(b.rot*Math.PI/2);
  const [first,second]=b.sown;
  if(occupied)v.bed=1-occupied.bed;
  else if(!first&&!second)v.bed=localZ>0?1:0;
  else v.bed=(second?.start??Infinity)<(first?.start??Infinity)?1:0;
 }
 b.sown[v.bed]??={start:gameTime,duration:barley.grow[seasonIndex]};
}
function makeBeds(g,box){
 box(fieldSurface.half*2,.12,fieldSurface.half*2,mats.soil,0,fieldSurface.top-.06,0);
 box(2.55,.025,.82,mats.road,0,.15,0);
 g.userData.beds=[-1,1].map(side=>{
  const plants=new THREE.InstancedMesh(boxGeo(1,1,1),mats.whiteCrop??=new THREE.MeshStandardMaterial({color:0xffffff}),14);
  plants.frustumCulled=false;
  plants.visible=false;
  g.add(plants);
  for(const z of [.64,1.04])box(2.35,.06,.22,mats.cropRow,0,.17,z*side);
  return {plants,side,stage:0};
 });
}
function syncBeds(b){
 const beds=b.mesh.userData.beds;
 if(!Array.isArray(beds))return;
 beds.forEach((bed,i)=>{
  const stage=cropStage(b.sown?.[i]);
  bed.plants.visible=workOptions.crops&&stage>0;
  if(stage===bed.stage)return;
  bed.stage=stage;
  const m=bed.plants;

  if(!stage)return;
  const h=[0,.045,.16,.34,.48][stage],color=new THREE.Color([0,0xa67a47,0x83b947,0x58943a,0xf6bf42][stage]);
  for(let j=0;j<14;j++){
   dummy.position.set((j%7-3)*.35,.2+h/2,bed.side*(j<7?.64:1.04));
   dummy.rotation.set(0,0,j%2?.12:-.12);
   dummy.scale.set(.095,h,.095);
   dummy.updateMatrix();
   m.setMatrixAt(j,dummy.matrix);
   m.setColorAt(j,color);
  }
  m.instanceMatrix.needsUpdate=true;
  if(m.instanceColor)m.instanceColor.needsUpdate=true;
 });
}
