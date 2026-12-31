// 挑战任务的教学里程碑：只是建议，不自动触发、不锁定建筑、不改模拟规则。
// 地点由当前世界的统一空间规则动态寻找，不再写死旧挑战布局的坐标；世界怎么变，建议就跟着找合法空地。
const lessonPlans=[
 {id:'forest',at:0,type:'gather',note:'在聚落附近建采集小屋，先补上麦熟前的口粮。'},
 {id:'home1',at:35,type:'house',count:1,note:'建第一座民居增加床位；居民会按住房、口粮和健康自然增长。'},
 {id:'field15',at:230,type:'plot',count:15,note:'在现有九格田外补到十五格，给增长的人口多留口粮。'},
 {id:'home2',at:360,type:'house',count:2,note:'第二座民居增加三张床。'},
 {id:'fuel',at:365,type:'woodcutter',note:'建劈柴场，把木材变成过冬木柴。'},
 {id:'timber',at:410,type:'lumber',count:2,note:'第二座护林小屋扩大木材来源；默认采伐与补种都开。'},
 {id:'field20',at:605,type:'plot',count:20,note:'扩到二十格田；也可以先看粮仓和搬运是否跟得上。'},
 {id:'water',at:650,type:'mill',note:'在近岸建水磨，把富余原粮磨成面粉，供面包房增产口粮。'},
 {id:'home3',at:720,type:'house',count:3,note:'第三座民居，继续按口粮和健康节奏接纳新居民。'},
 {id:'iron',at:740,type:'mine',note:'建矿场采铁，为工具和后续生产备料。'},
 {id:'home4',at:1080,type:'house',count:4,note:'第四座民居增加床位。'},
 {id:'smith',at:1090,type:'blacksmith',note:'建铁匠铺，把矿石和木材做成工具。'},
 {id:'field25',at:1320,type:'plot',count:25,note:'按人口和搬运能力扩到二十五格田。'},
 {id:'home5',at:1440,type:'house',count:5,note:'第五座民居，给聚落留出继续增长的空间。'},
 {id:'retire',at:1620,note:'第五年试着停采观察：农田、水磨和仓储能否支撑聚落。'}
];
function lessonPlanDone(p){
 if(p.id==='retire')return !buildings.some(b=>b.type==='gather'&&b.active!==false);
 return buildings.filter(b=>b.type===p.type).length>=(p.count||1);
}
// 按离聚落中心由近到远扫描合法地块；统一走 canPlace/spaceCompatReason，不维护教学专用坐标表。
function lessonCandidateCells() {
 const cells=[];
 for(const t of grid){
  if(t.type==='water')continue;
  const x=Math.round(t.wx),z=Math.round(t.wz);
  cells.push({x,z,d:Math.hypot(x+4,z-2),wx:t.wx,wz:t.wz});
 }
 return cells.sort((a,b)=>a.d-b.d||a.z-b.z||a.x-b.x);
}
function lessonSpot(p){
 if(p.type==='plot')return null;
 const type=p.type;
 if(type==='gather'||type==='hunter'){
  for(const c of lessonCandidateCells())if(canPlace(type,c.x,c.z,0)&&forestHabitatCount(c.x,c.z)>=3)return {x:c.x,z:c.z};
 }
 if(type==='mill'){
  for(const c of lessonCandidateCells())if(canPlace('mill',c.x,c.z,0)&&typeof lessonMillRoute==='function'&&lessonMillRoute(c.x,c.z))return {x:c.x,z:c.z};
 }
 if(type==='lumber'){
  for(const c of lessonCandidateCells())if(canPlace('lumber',c.x,c.z,0)&&forestHabitatCount(c.x,c.z)>=3)return {x:c.x,z:c.z};
 }
 for(const c of lessonCandidateCells())if(canPlace(type,c.x,c.z,0))return {x:c.x,z:c.z};
 return null;
}
// 农田候选：从现有九格田向外找可耕格；返回与 plotOutlook/标记兼容的 {x,z,ok} 列表。
function lessonFieldCells(p){
 const remaining=Math.max(0,p.count-buildings.filter(b=>b.type==='plot').length);
 if(!remaining)return [];
 const out=[];
 for(const c of lessonCandidateCells()){
  if(out.length>=remaining)break;
  if(canPlace('plot',c.x,c.z,0))out.push({x:c.x,z:c.z,ok:true});
 }
 return out;
}
function lessonOrder(id){
 const p=lessonPlans.find(t=>t.id===id);
 if(!lesson||!p||lessonPlanDone(p))return false;
 if(p.id==='retire'){
  for(const b of buildings)if(b.type==='gather')b.active=false;
  refreshHUD();return true;
 }
 if(p.type==='plot'){
  const cells=lessonFieldCells(p);
  let count=0;
  for(const t of cells)if(placeBuilding('plot',t.x,t.z,0,false,true))count++;
  if(count){clearDropFootprint();refreshHUD();message('已划定 '+count+' 格耕地。')}
  return count>0;
 }
 const spot=lessonSpot(p);
 if(!spot)return false;
 return placeBuilding(p.type,spot.x,spot.z,0);
}
function lessonDelayWater(delay){
 const water=lessonPlans.find(t=>t.id==='water');
 if(!lesson||!water||lessonPlanDone(water)||gameTime>=water.at+180)return false;
 lesson.lateWater=!!delay;
 return true;
}
function lessonPending(){
 if(lesson.result)return [];
 return lessonPlans.filter(p=>!lessonPlanDone(p)&&!lesson.skipped?.[p.id])
  .map(p=>p.id==='water'&&lesson.lateWater?{...p,at:p.at+180}:p)
  .sort((a,b)=>a.at-b.at);
}

// Stop at a decision or suggested time, without advancing a single unpaid tick.
let lessonStopAt=null,lessonStopped=false;
function lessonNextStop(){
 const future=lessonPending().filter(p=>p.at>gameTime+1e-6);
 return Math.min(...future.map(p=>p.at),gameTime+60,1800);
}
function lessonRunToNext(){
 if(!lesson||gameTime>=1800-1e-6)return;
 lessonStopAt=lessonNextStop();
 lessonPaused=false;
}
function lessonCheckStop(){
 if(lessonStopAt===null||gameTime<lessonStopAt-1e-6)return;
 lessonStopAt=null;
 lessonPaused=true;
 lessonStopped=true;
}
