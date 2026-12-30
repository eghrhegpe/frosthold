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

// These rates use the game's 90-second seasons, not real-world growing degree days.
const cropDefinitions={
 barley:{goods:'rawGrain',yield:6,maturity:145,growth:[.4,1,.55,0],stages:['空畦','已播种','青苗','抽穗','成熟']}
};
function cropDefinition(crop){
 // Crops saved before crop IDs were introduced are all barley.
 return cropDefinitions[crop.id??'barley'];
}
function cropStage(crop){
 if(!crop)return 0;
 // Older saves retain their existing crop and its original maturation time.
 const age=crop.heat==null?(gameTime-crop.start+1e-9)/crop.duration:crop.heat/cropDefinition(crop).maturity;
 return age>=1?4:age>=.65?3:age>=.25?2:1;
}
function canSow(b,bed){
 return !b.fallow&&seasonIndex===0&&!b.sown?.[bed]&&b.sownYears?.[bed]!==year;
}
function fieldBedReady(b,bed){
 return cropStage(b.sown?.[bed])===4||canSow(b,bed);
}
function claims(crew,v,key){
 return new Set(crew.filter(w=>w!==v&&onProduction(w)).map(w=>w[key]));
}
function availableFieldBed(b,v){
 const busy=claims(b.workers,v,'bed');
 return (b.type==='plot'?[0]:[0,1]).filter(i=>fieldBedReady(b,i)&&!busy.has(i))
  .sort((a,z)=>cropStage(b.sown?.[z])-cropStage(b.sown?.[a]))[0];
}
function sowBed(b,bed){
 b.sown??=[];
 b.sownYears??=[];
 b.sown[bed]={id:'barley',start:gameTime,heat:0};
 b.sownYears[bed]=year;
 // 上一年未收作物的霜害减产标记随新播种失效（24-frost.js）；默认无此字段时为空操作。
 if(b.frostLoss)delete b.frostLoss[bed];
}
function growFields(dt){
 for(const b of buildings)if(isField(b)){
  for(const crop of b.sown||[])if(crop?.heat!=null){
   const definition=cropDefinition(crop);
   crop.heat=Math.min(definition.maturity,crop.heat+dt*definition.growth[seasonIndex]);
  }
 }
}
function frostFields(){
 let lost=0;
 for(const b of buildings)if(isField(b)){
  b.sown?.forEach((crop,i)=>{
   if(crop?.heat!=null){b.sown[i]=null;lost++}
  });
 }
 return lost;
}
function fieldBedStatus(b,bed){
 const crop=b.sown?.[bed];
 const stage=cropStage(crop);
 if(stage)return cropDefinition(crop).stages[stage];
 if(canSow(b,bed))return '待春播';
 return b.sownYears?.[bed]===year?'本年农事结束':'休耕 · 等待春播';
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
function plotJobs(count){return Math.ceil(count/5)}
function maxJobs(b){return b.region?plotJobs(b.region.length):buildingDefs[b.type].jobs}
function farmCrew(b){
 const region=fieldGroup(b);
 return villagers.filter(v=>v.farmPost&&region.includes(v.farmPost));
}
function reconcileFarmCrews(){
 let remaining=roleCaps.farm??Infinity;
 const counts=new Map();
 // Reserve posts before trimming active crews, using the same retention order.
 const farmers=villagers.filter(v=>v.farmPost);
 farmers.sort((a,b)=>jobPriority(b.farmPost)-jobPriority(a.farmPost)||retainWorker(a,b));
 for(const v of farmers){
  const post=v.farmPost;
  if(post.active===false){v.farmPost=null;continue}
  const region=post.region||post;
  const used=counts.get(region)||0;
  if(!resources.autoFarm||post.removed||remaining<=0||used>=(post.staffLimit??maxJobs(post))){
   v.farmPost=null;
   if(resources.autoFarm&&isField(v.job))interruptTask(v,'staff');
  }else {remaining--;counts.set(region,used+1)}
 }
}
function claimFarmPost(v,fields){
 if(roleCaps.farm!=null&&villagers.filter(w=>w.farmPost).length>=roleCaps.farm)return null;
 const sites=fields.filter(b=>!b.removed&&groupHead(b)&&b.progress>=1&&b.active!==false&&
  farmCrew(b).length<(b.staffLimit??maxJobs(b)));
 return sites.sort((a,b)=>(b.priority||1)-(a.priority||1)||
  Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(b.x-v.x,b.z-v.z))[0]||null;
}
function sharePlan(b){
 for(const t of fieldGroup(b)){
  t.active=b.active;t.priority=b.priority;t.staffLimit=b.staffLimit;t.manual=b.manual;
 }
 // Both pause controls share this path. Keep in-flight deliveries intact.
 if(b.active===false&&b.type==='lumber')trimPosts(b,0);
 if(b.active===false&&isField(b))for(const v of farmCrew(b))v.farmPost=null;
}
function connectedPlots(plots){
 const remaining=new Map();
 for(const b of plots)remaining.set(b.x+','+b.z,b);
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
  groups.push(group);
 }
 return groups;
}
// Include blueprints in both the total and the capacity. Do not touch live posts or crops.
function plotOutlook(cells){
 const planned=buildings.filter(b=>b.type==='plot');
 const added=cells.filter(c=>c.ok);
 const groups=connectedPlots(planned.concat(added));
 const capacity=groups.reduce((sum,g)=>sum+plotJobs(g.length),0);
 const paused=groups.filter(g=>g.some(t=>t.active===false)).reduce((n,g)=>n+g.length,0);
 const count=planned.length+added.length;
 const crop=cropDefinitions.barley;
 const springNeeded=(crop.maturity-90*(crop.growth[1]+crop.growth[2]))/crop.growth[0];
 const sowLeft=seasonIndex===0?Math.max(0,90-seasonTime-springNeeded):0;
 return {added:added.length,count,capacity,paused,groups:groups.length,yield:(count-paused)*crop.yield,sowLeft};
}
function plotOutlookText(f){
 const timing=f.sowLeft>5?'约 '+Math.floor(f.sowLeft)+' 秒内要播完，还要留抢收时间':'新田按来春播种规划';
 return '全村 '+f.count+' 格 · 至多 '+f.capacity+' 岗'+(f.paused?' · '+f.paused+' 格暂停':'')+' · 满收 '+f.yield+' 原粮。'+timing;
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
 const groups=connectedPlots(buildings.filter(b=>b.type==='plot'&&b.progress>=1));
 for(const group of groups)for(const t of group)Object.defineProperty(t,'region',{value:group,configurable:true});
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
 reconcileFarmCrews();
}
// Expand saved fields before creating any meshes. Unfinished sites keep their construction state.
function migrateField(b){
 if(b.type!=='farm'||b.progress<1)return [b];
 const angle=(b.rot||0)*Math.PI/2;
 return footprintCells('farm',b.x,b.z,b.rot||0).map(c=>{
  const dx=c.wx+.5-b.x,dz=c.wz+.5-b.z;
  const row=Math.round(dx*Math.sin(angle)+dz*Math.cos(angle));
  const bed=row&&Math.abs(dx)+Math.abs(dz)===1?(row>0?1:0):null;
  return {...b,type:'plot',x:c.wx+.5,z:c.wz+.5,rot:0,manual:b.manual??(b.staffLimit<2),sown:[b.sown?.[bed]??null],sownYears:[b.sownYears?.[bed]??null]};
 });
}
