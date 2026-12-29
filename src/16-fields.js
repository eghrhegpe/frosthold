// Local rows describe reserved cells. Only '=' is a through lane after completion.
function buildingLane(t){
 const b=t.build,def=buildingDefs[b?.type];
 if(def?.walkCost&&b.progress>=1)return true;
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
// Leave both axes clear at each cell centre, including after rotation.
const cropOffsets=[-1.29,-.71,-.29,.29,.71,1.29];
const cropRows=cropOffsets.slice(3);
const plantsPerBed=cropRows.length*cropOffsets.length;
function makeBeds(g,box,small=false){
 if(small){
  box(.98,.12,.98,mats.soil,0,fieldSurface.top-.06,0);
  for(const z of [-.29,.29])box(.96,.06,.18,mats.cropRow,0,.17,z);
  const plants=new THREE.InstancedMesh(boxGeo(1,1,1),mats.whiteCrop??=new THREE.MeshStandardMaterial({color:0xffffff}),4);
  plants.frustumCulled=false;plants.visible=false;g.add(plants);
  g.userData.beds=[{plants,stage:0}];return;
 }
 box(fieldSurface.half*2,.12,fieldSurface.half*2,mats.soil,0,fieldSurface.top-.06,0);
 g.userData.beds=[-1,1].map(side=>{
  const plants=new THREE.InstancedMesh(boxGeo(1,1,1),mats.whiteCrop??=new THREE.MeshStandardMaterial({color:0xffffff}),plantsPerBed);
  plants.frustumCulled=false;
  plants.visible=false;
  g.add(plants);
  for(const z of cropRows)box(2.74,.06,.18,mats.cropRow,0,.17,z*side);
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
  for(let j=0;j<(b.type==='plot'?4:plantsPerBed);j++){
   if(b.type==='plot')dummy.position.set(j%2 ? .29 : -.29,.2+h/2,j<2?-.29:.29);else
   dummy.position.set(cropOffsets[j%cropOffsets.length],.2+h/2,bed.side*cropRows[Math.floor(j/cropOffsets.length)]);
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

// Rebuild only on completion, removal or load. Crop clocks stay on the tile.
function isField(b){return b?.type==='farm'||b?.type==='plot'}
function fieldGroup(b){return b.region||[b]}
function groupHead(b){return !b.region||b.region[0]===b}
function groupWorkers(b){return b.region?b.region.flatMap(t=>t.workers):b.workers}
function maxJobs(b){return b.region?Math.ceil(b.region.length/5):buildingDefs[b.type].jobs}
function sharePlan(b){
 for(const t of fieldGroup(b)){
  t.active=b.active;t.priority=b.priority;t.staffLimit=b.staffLimit;t.manual=b.manual;
 }
}
function rebuildPlots(){
 // Snapshot existing regional plans before graph changes:
 // merge = pause if any paused, strongest priority, manual posts add up;
 // split = planted fragments take priority and fill up first, then larger/first fragments;
 // total configured posts never exceed the old limit or the new-capacity sum.
 const oldGroups=[],oldSeen=new Set();
 for(const b of buildings){
  if(b.type!=='plot'||b.progress<1||!b.region||oldSeen.has(b.region))continue;
  oldSeen.add(b.region);
  oldGroups.push({members:new Set(b.region),active:b.active!==false,priority:b.priority||1,manual:!!b.manual,staffLimit:b.staffLimit??maxJobs(b)});
 }
 const remaining=new Map();
 for(const b of buildings)if(b.type==='plot'&&b.progress>=1)remaining.set(b.x+','+b.z,b);
 const groups=[];
 for(const [key,first] of remaining){
  remaining.delete(key);
  const group=[first];
  for(const b of group){
   for(const [x,z] of [[b.x+1,b.z],[b.x-1,b.z],[b.x,b.z+1],[b.x,b.z-1]]){
    const k=x+','+z,t=remaining.get(k);
    if(t){remaining.delete(k);group.push(t)}
   }
  }
  for(const t of group)Object.defineProperty(t,'region',{value:group,configurable:true});
  groups.push(group);
 }
 const inherited=new Map(groups.map(g=>[g,[]]));
 for(const old of oldGroups){
  const parts=groups.filter(g=>g.some(t=>old.members.has(t)));
  if(!parts.length)continue;
  const order=parts.map((g,i)=>({i,planted:g.filter(t=>t.sown?.[0]).length})).sort((a,b)=>b.planted-a.planted||parts[b.i].length-parts[a.i].length||a.i-b.i);
  const caps=parts.map(g=>maxJobs(g[0])),allocated=parts.map(()=>0);
  let left=Math.min(old.staffLimit,caps.reduce((n,v)=>n+v,0));
  for(const {i} of order){
   if(left<=0)break;
   const take=Math.min(left,caps[i]);
   allocated[i]=take;left-=take;
  }
  parts.forEach((g,i)=>inherited.get(g).push({active:old.active,priority:old.priority,manual:old.manual,staff:allocated[i]}));
 }
 for(const group of groups){
  const head=group[0],capacity=maxJobs(head),sources=inherited.get(group);
  if(sources.length){
   head.active=sources.every(s=>s.active);
   head.priority=Math.max(...sources.map(s=>s.priority));
   head.manual=sources.some(s=>s.manual);
   head.staffLimit=head.manual?Math.min(capacity,sources.reduce((n,s)=>n+s.staff,0)):capacity;
  }else{
   head.active=head.active!==false;
   head.priority=head.priority||1;
   head.manual=!!head.manual;
   head.staffLimit=head.manual?Math.min(capacity,Math.max(0,head.staffLimit??0)):capacity;
  }
  sharePlan(head);
 }
}
// Expand saved fields before creating any meshes. Unfinished sites keep their construction state.
function migrateField(b){
 if(b.type!=='farm'||b.progress<1)return [b];
 const angle=(b.rot||0)*Math.PI/2;
 return footprintCells('farm',b.x,b.z,b.rot||0).map(c=>{
  const dx=c.wx+.5-b.x,dz=c.wz+.5-b.z;
  const row=Math.round(dx*Math.sin(angle)+dz*Math.cos(angle));
  const crop=row&&Math.abs(dx)+Math.abs(dz)===1?b.sown?.[row>0?1:0]:null;
  return {...b,type:'plot',x:c.wx+.5,z:c.wz+.5,rot:0,manual:b.manual??(b.staffLimit<2),sown:[crop??null]};
 });
}
