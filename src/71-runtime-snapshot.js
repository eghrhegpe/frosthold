// 只读运行时快照：直接序列化当前模块作用域里的真实状态，供浏览器/无头测试共用。
// 不维护第二套模拟数据、不写存档、不推进任何计时器或随机流；每次调用返回新的纯数据对象。
function runtimeSnapshot(){
 const round=(n,d=3)=>Number.isFinite(Number(n))?Number(Number(n).toFixed(d)):null;
 const villagerIndex=new Map();
 villagers.forEach((v,i)=>villagerIndex.set(v,i));
 const jobRef=(b)=>b?{type:b.type??(typeof isField==='function'&&isField(b)?'field':null),x:b.x,z:b.z}:null;
 const lotRef=(l)=>l?{
  kind:l.kind,foodKind:l.foodKind??null,amount:round(l.amount,2),source:l.source??null,
  x:round(l.x,3),z:round(l.z,3),since:round(l.since,3),
  mill:l.mill?[l.mill.x,l.mill.z]:null,store:l.store??null,reserved:round(l.reserved,2),
  claimed:!!l.worker,carrying:!!l.worker?.carry,worker:l.worker?villagerIndex.get(l.worker)??null:null
 }:null;
 const buildingsSnap=buildings.filter(b=>!b.removed).map(b=>({
  type:b.type,label:buildingDefs[b.type]?.label??b.type,x:b.x,z:b.z,rot:b.rot??0,
  variant:b.variant??null,progress:round(b.progress,3),active:b.active!==false,priority:b.priority??1,
  staffLimit:b.staffLimit??null,stopAt:b.stopAt??null,
  fuelTarget:b.type==='woodcutter'&&b.stopAt==null?round(woodcutterAutoStopTarget(),3):null,
  stockReached:typeof stockReached==='function'?!!stockReached(b):false,
  workers:(b.workers||[]).map(v=>villagerIndex.get(v)).filter(i=>i!=null),
  occupants:b.occupants??0,millGrain:round(b.millGrain,2),
  flourStock:round(b.flourStock,2),foodStock:round(b.foodStock,2),
  sownCount:Array.isArray(b.sown)?b.sown.filter(Boolean).length:null,
  region:b.region?b.region.length:null
 }));
 const tiles=[];
 for(const t of grid){
  if(!t)continue;
  const build=t.build&&!t.build.removed?t.build:null;
  if(t.type==='grass'&&!t.road&&!build&&!t.roadSite)continue;
  tiles.push({
   x:t.x,z:t.z,wx:round(t.wx,3),wz:round(t.wz,3),type:t.type,road:!!t.road,bridge:!!t.bridge,...(t.roadStone?{roadStone:true}:{}),...(t.roadUpgrade?{roadUpgrade:true}:{}),...(t.roadSite?{roadSite:true}:{}),
   build:build?{type:build.type,variant:build.variant??null,progress:round(build.progress,3)}:null
  });
 }
 const villagersSnap=villagers.map((v,i)=>({
  index:i,x:round(v.x,3),z:round(v.z,3),state:v.state,readyAt:round(v.readyAt,3),
  ready:typeof readyWorker==='function'?!!readyWorker(v):null,
  job:jobRef(v.job),post:jobRef(v.post),farmPost:jobRef(v.farmPost),
  bed:v.bed??null,carry:v.carry??null,carryAmount:round(v.carryAmount,2),
  lot:lotRef(v.lot),wait:round(v.wait,2),retryAt:round(v.retryAt,3)
 }));
 const lots=(groundLots||[]).map(lotRef);
 const snap={
  version:1,time:round(gameTime,3),year,seasonIndex,seasonTime:round(seasonTime,3),
  resources:{...resources},deliveries:{...deliveries},
  population:villagers.length,popCap:popCap(),foodCap:foodCap(),
  labor:typeof laborBuckets==='function'?laborBuckets():null,
  handmill:handmillPlan.last?{...handmillPlan.last,target:handmillPlan.target,nextAt:round(handmillPlan.nextAt,3)}:null,
  fuelCover:{target:round(fuelCoverTarget(),3),stock:round(fuelStockIncludingTransit(),3)},
  buildings:buildingsSnap,villagers:villagersSnap,groundLots:lots,
  tiles:{size:typeof SIZE==='number'?SIZE:null,width:GRID_W,height:GRID_H,nonDefault:tiles},
  diagnostics:typeof foodChainDiagnostic==='function'?foodChainDiagnostic():null
 };
 return snap;
}
p2.runtimeSnapshot=runtimeSnapshot;
if(typeof window!=='undefined'){
 try{Object.defineProperty(window,'__frostholdSnapshot',{value:runtimeSnapshot,writable:false,configurable:false,enumerable:true});}
 catch(e){/* 已定义或受限环境：保留 p2.runtimeSnapshot */}
}
