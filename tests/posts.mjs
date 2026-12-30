// Paired replay. Clock and construction orders are independent of worker decisions.
export function replay(boot,firstSpot){
 const seed=12345;
 for(const mode of ['normal','haul','short'])for(const posts of [false,true]){
  const s=boot(seed),yard=s.buildings.find(b=>b.type==='lumber');
  s.workOptions.posts=posts;
  if(mode==='haul')s.haulTarget=2;
  if(mode==='short')s.removeLastVillager();
  const tracks=new Map(),sites=[];
  let distance=0,working=0,busy=0,total=0,changes=0,switches=0,interrupts=0,support=0;
  for(let i=0;i<3600;i++){
   if(i===400||i===1500||i===2400){
    const xy=firstSpot(s,'house');
    if(!xy||!s.placeBuilding('house',...xy,0,false))throw Error('house order failed');
    sites.push({b:s.buildings.at(-1),start:i});
   }
   if(i===1200)yard.stopAt=0;
   if(i===1600)yard.stopAt=null;
   s.stepWorld(.05);
   for(const h of sites)if(h.b.progress>=1)h.time??=(i+1-h.start)/20;
   for(const v of s.villagers){
    const t=tracks.get(v)||{x:v.x,z:v.z};
    distance+=Math.hypot(v.x-t.x,v.z-t.z);
    if(s.readyWorker(v)){
     total++;
     busy+=v.state!=='idle';
     working+=['working','building','workingRock','clearingSite'].includes(v.state);
    }
    if(v.lastInterrupt!==t.event)interrupts++;
    const role=s.primaryPost(v)?.type;
    const job=(v.state==="working"||v.state==="toWork")?v.job?.type:null;
    if(job&&t.job&&job!==t.job)changes++;
    t.job=job||t.job;
    if(role&&t.role&&role!==t.role)switches++;
    if(v.post&&s.supporting(v,v.post))support++;
    tracks.set(v,{job:t.job,x:v.x,z:v.z,role:role||t.role,event:v.lastInterrupt});
   }
  }
  console.log({mode,seed,posts,wood:s.woodOutput,working:+(100*working/total).toFixed(2),busy:+(100*busy/total).toFixed(2),distance:Math.round(distance),interrupts,changes,switches,support:support/20,houses:sites.map(h=>h.time)});
 }
}

export function postChecks(boot,firstSpot,check){
 {
  const s=boot(12345),yard=s.buildings.find(b=>b.type==='lumber');
  for(const b of s.buildings)b.active=b===yard;
  s.buildingDefs.lumber.jobs=yard.staffLimit=3;
  const crew=s.villagers.slice(-3);
  for(const v of crew)s.assignIdle(v);
  const ids=crew.map(v=>v.treeId);
  s.treePositions.forEach((_,i)=>{if(!ids.includes(i))s.removedForest.add(i)});
  check('Three loggers reserve separate trees',new Set(ids).size===3&&crew.every(v=>v.job===yard&&v.state==='toWork'),ids);
  for(const v of crew)s.rerouteTrip(v);
  check('Rerouting keeps the last three claims',crew.every((v,i)=>v.job===yard&&v.treeId===ids[i]&&v.path.length)&&yard.workers.length===3);
  for(const v of crew)s.releaseVillager(v);
  const [a,blocker]=crew,p=s.treePositions[ids[0]];
  Object.assign(blocker,{state:'building',x:p.x,z:p.z});
  s.assignIdle(a);
  check('Skip a reachable tree with no standing room',a.job===yard&&ids.slice(1).includes(a.treeId)&&a.path.length>0);

 }
 {
  const s=boot(12345),yard=s.buildings.find(b=>b.type==='lumber');
  const [a,b]=s.villagers.slice(-2);
  s.workOptions.posts=true;
  for(const site of s.buildings)site.active=site===yard;
  yard.staffLimit=2;
  s.assignIdle(a);
  const id=a.treeId;
  s.treePositions.forEach((_,i)=>{if(i!==id)s.removedForest.add(i)});
  s.assignIdle(b);
  check('T19 最后一棵树已被认领，不再招人',a.post===yard&&a.job===yard&&!b.post&&s.primaryCrew(yard).length===1);
  s.releaseVillager(a);
  s.assignIdle(b);
  check('T19 同一人等到树可用才入岗',b.post===yard&&b.treeId===id);
  s.assignIdle(a);
  check('T19 同伴暂占目标时保留原岗',a.post===yard&&!a.job);
  s.releaseVillager(b);
  s.removedForest.add(id);
  s.assignIdle(a);
  s.assignIdle(b);
  check('T19 采伐区耗尽后空闲时释放岗位',!a.post&&!b.post&&!s.primaryCrew(yard).length);
 }
 for(const action of ['pause','site','role','remove','death','resume']){
  const s=boot(12345),yard=s.buildings.find(b=>b.type==='lumber'),v=s.villagers.at(-1);
  s.workOptions.posts=true;
  for(const b of s.buildings)b.active=b===yard;
  yard.staffLimit=1;
  s.assignIdle(v);
  check('T19 '+action+' 独立岗位与生产任务',v.post===yard&&v.job===yard);
  s.releaseVillager(v);
  yard.stopAt=0;
  s.placeBuilding('house',...firstSpot(s,'house'),0,false);
  const site=Object.assign(s.buildings.at(-1),{obstacles:[],materialsRequired:5,materialsDelivered:0});
  s.assignIdle(v);
  for(let i=0;i<400&&v.state==='toSupply';i++)s.stepWorld(.05);
  check('T19 '+action+' 载货支援仍占岗',v.state==='toSite'&&v.carryAmount===5&&
   s.primaryCrew(yard).length===1&&s.primaryPost(v)===yard&&!s.roleWorkers('lumber').length);
  if(action==='resume'){
   s.save();
   const next=boot(12345);
   next.savedRaw=s.savedRaw;
   next.load();
   check('T19 读档保留岗位',next.workOptions.posts&&next.villagers.some(w=>w.post?.type==='lumber'&&next.buildings.includes(w.post)));
  }
  if(action==='pause')s.manageProduction(yard,'toggle');
  if(action==='site')s.adjustStaff(yard,-1);
  if(action==='role')s.changeRoleCap('lumber',-1);
  if(action==='remove'){s.inspect(yard);s.demolish()}
  if(action==='death'){
   s.removeLastVillager();
   check('T19 死亡释放岗位',!s.villagers.includes(v)&&!s.primaryCrew(yard).length);
   continue;
  }
  yard.stopAt=null;
  for(let i=0;i<600&&v.state==='toSite';i++)s.stepWorld(.05);
  check('T19 '+action+' 不打断运输',site.materialsDelivered===5&&!v.carry&&!v.lastInterrupt);
  if(action==='resume'){
   s.fast(.2);
   check('T19 交货后回岗',v.post===yard&&v.job===yard&&s.roleWorkers('lumber').includes(v));
  }else check('T19 '+action+' 释放支援中的岗位',!v.post&&!s.primaryCrew(yard).length);
 }
}
