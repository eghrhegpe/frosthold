// 严格零库存开局不再预置农田与护林小屋；岗位/林务夹具显式种回旧开局的建筑与库存。
function starter(s,{lumber=true,plots=true}={}){
 s.resources.wood=200;s.resources.food=200;
 const nearestGrassBlock=()=>{
  const cell=(x,z)=>s.grid.find(t=>t&&t.x===x&&t.z===z);
  let best=null,bestD=1e9;
  for(let z=1;z<20;z++)for(let x=1;x<20;x++){
   const area=[];let ok=true;
   for(let dz=0;dz<3&&ok;dz++)for(let dx=0;dx<3;dx++){
    const t=cell(x+dx,z+dz);
    if(!t||t.build||t.road||t.type!=='grass'||t.clearing){ok=false;break}
    area.push(t);
   }
   if(!ok)continue;
   const d=Math.max(...area.map(t=>Math.abs(t.wx)+Math.abs(t.wz)));
   if(d<bestD){bestD=d;best=area;}
  }
  return best||[];
 }
 if(lumber&&!s.buildings.some(b=>b.type==='lumber')){
  const t=s.grid.find(t=>t&&t.type==='grass'&&!t.build&&!t.road&&!t.clearing&&Math.abs(t.wx)+Math.abs(t.wz)<=6);
  if(t)s.seedBuild('lumber',t.wx+.5,t.wz+.5);
 }
 if(plots&&!s.buildings.some(b=>b.type==='plot')){
  for(const t of nearestGrassBlock())s.seedBuild('plot',t.wx+.5,t.wz+.5);
  s.rebuildPlots();
 }
 return s;
}
// Paired replay. Clock and construction orders are independent of worker decisions.
export function replay(boot,firstSpot){
 const seed=12345;
 for(const mode of ['normal','haul','short'])for(const posts of [false,true]){
  const s=starter(boot(seed)),yard=s.buildings.find(b=>b.type==='lumber');s.p2.forestry.burst=99;s.p2.forestry.reserve=0;
  s.workOptions.posts=posts;
  if(mode==='haul')s.workOptions.haul=false;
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
  const s=starter(boot(12345)),yard=s.buildings.find(b=>b.type==='lumber');s.p2.forestry.burst=99;s.p2.forestry.reserve=0;
  for(const b of s.buildings)b.active=b===yard;
  yard.staffLimit=2;
  const [a,b]=s.villagers.slice(-2);
  s.assignIdle(a);
  s.assignIdle(b);
  const original=a.treeId,other=b.treeId,p=s.treePositions[other];
  s.releaseVillager(b);
  a.x=p.x;a.z=p.z;
  s.rerouteTrip(a);
  check('Open forest keeps reachable claim beside a closer free tree',original!==other&&a.treeId===original&&a.job===yard,{original,other,actual:a.treeId});
  s.removedForest.add(original);
  s.rerouteTrip(a);
  check('Lost tree switches to a reachable alternative',a.job===yard&&a.treeId!==original);
  s.inspect(yard);s.demolish();
  check('Demolition releases tree',!a.job&&a.treeId==null&&!yard.workers.includes(a));
 }
 {
  const s=starter(boot(12345));
  for(const b of s.buildings)b.active=b.type==='plot';
  // R10-B 动态用工：无工具 η≈.65 时，9 畦春窗（90s）需求为 ceil(54/(90*.65*.75))=2；
  // 再把地块组钉成手动 2 岗，避免季节/积温刷新改变本用例的双人前提。
  s.resources.tools=0;
  s.toggleReserve();
  const head=s.buildings.find(b=>b.type==='plot');
  s.adjustStaff(head,1);
  s.stepWorld(.05);
  let farmers=s.villagers.filter(v=>v.job?.type==='plot');
  if(farmers.length<2){ // 兜底：若首拍尚未派工，再给一个 tick 让动态岗位认领
   s.stepWorld(.05);
   farmers=s.villagers.filter(v=>v.job?.type==='plot');
  }
  const [a,b]=farmers;
  check('Dynamic farm crew reserves two distinct beds in the shared group',
   !!a&&!!b&&a.job!==b.job&&a.job.region===b.job.region&&a.bed===0&&b.bed===0,
   {n:farmers.length,cap:head.staffLimit,region:head.region?.length});
  const first=a.job;
  s.rerouteTrip(a);
  check('Rerouting retains ready plot',a.job===first&&a.bed===0);
  first.fallow=true;
  s.rerouteTrip(a);
  check('Invalid bed switches within group without stealing',a.job?.region===first.region&&a.job!==first&&a.job!==b.job&&!first.workers.includes(a));
  const blocked=a.job;
  // 用“该畦已在作业/不可播”的确定性占用模拟挡路（旧实现用村民站到工位上），
  // 等价于 availableFieldBed 不再把这一畦当作可派床；不得抢 b 已占的床。
  blocked.sown??=[];blocked.sown[0]={id:'barley',start:s.gameTime,heat:1};
  s.rerouteTrip(a);
  check('Blocked plot redirects to another free bed',a.job?.region===first.region&&a.job!==blocked&&a.job!==b.job&&!blocked.workers.includes(a));
  const plot=b.job;
  s.inspect(plot);s.demolish();
  check('Demolition releases bed',!b.job&&b.bed==null&&!plot.workers.includes(b));
 }

 {
  const s=starter(boot(12345)),yard=s.buildings.find(b=>b.type==='lumber');s.p2.forestry.burst=99;s.p2.forestry.reserve=0;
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
 }
 {
  const s=starter(boot(12345)),yard=s.buildings.find(b=>b.type==='lumber');s.p2.forestry.burst=99;s.p2.forestry.reserve=0;
  for(const b of s.buildings)b.active=b===yard;
  const [a,...blockers]=s.villagers.slice(-4),ids=[];
  // Discover four reachable cells in search order, keeping one trunk per cell.
  for(let i=0;i<4;i++){
   s.assignIdle(a);
   const id=a.treeId;
   ids.push(id);
   s.releaseVillager(a);
   s.treePositions.forEach((p,k)=>{if(p.cell===s.treePositions[id].cell)s.removedForest.add(k)});
  }
  s.treePositions.forEach((_,k)=>s.removedForest.add(k));
  for(const id of ids)s.removedForest.delete(id);
  blockers.forEach((v,i)=>{
   const {x,z}=s.treePositions[ids[i]];
   Object.assign(v,{state:'building',x,z});
  });
  s.countSearches();
  s.assignIdle(a);
  check('Three blocked cells use one search',s.searches===1,s.searches);
  check('Skip blocked trees for the fourth cell',a.job===yard&&a.treeId===ids[3]&&a.path.length>0);
 }
 {
  const s=starter(boot(12345)),yard=s.buildings.find(b=>b.type==='lumber');s.p2.forestry.burst=99;s.p2.forestry.reserve=0;
  const [a,b]=s.villagers.slice(-2);
  s.workOptions.posts=true;
  for(const site of s.buildings)site.active=site===yard;
  yard.staffLimit=2;
  s.setForestOption(yard,'plant',false); // 种植默认开启；本段测“只采伐的林区砍光后释放岗位”，需先把补种关掉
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
  const s=starter(boot(12345)),yard=s.buildings.find(b=>b.type==='lumber'),v=s.villagers.at(-1);
  s.workOptions.posts=true;
  for(const b of s.buildings)b.active=b===yard;
  yard.staffLimit=1;
  s.setForestOption(yard,'plant',false); // 停产线只停采伐；关掉补种让 stopAt=0 时护林小屋彻底无活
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
