// Each batch has one owner at most. Only arrival at the depot credits inventory.
const groundLots=[],dropMeshes={};
function dropShape(kind){
 return kind==='wood'||kind==='firewood'?'wood':kind==='food'||kind==='hunter'?'food':'stone';
}
function syncDrops(){
 const counts={wood:0,food:0,stone:0},levels=new Map();
 for(const l of groundLots)if(!l.worker?.carry)counts[dropShape(l.kind)]++;
 for(const key in counts){
  let mesh=dropMeshes[key];
  if(counts[key]>(mesh?.instanceMatrix.count||0)){
   if(mesh){world.remove(mesh);mesh.dispose()}
   mesh=dropMeshes[key]=new THREE.InstancedMesh(stockInst[key].geometry,stockInst[key].material,Math.max(32,counts[key]*2));
   mesh.frustumCulled=false;world.add(mesh);
  }
  if(mesh){mesh.count=0;mesh.instanceMatrix.needsUpdate=true}
 }
 for(const l of groundLots){
  if(l.worker?.carry)continue;
  const mesh=dropMeshes[dropShape(l.kind)],key=l.x+','+l.z,n=levels.get(key)||0;
  levels.set(key,n+1);
  dummy.position.set(l.x,heightAt(l.x,l.z)+(isField(cellAt(l.x,l.z)?.build)?fieldSurface.top:0)+.15+n*.26,l.z);
  dummy.rotation.set(0,0,dropShape(l.kind)==='wood'?Math.PI/2:0);
  dummy.scale.set(1,.84,1);dummy.updateMatrix();
  mesh.setMatrixAt(mesh.count++,dummy.matrix);
 }
}
function fieldLots(b){
 return groundLots.filter(l=>l.fx===b.x&&l.fz===b.z&&l.source===b.type);
}
function leaveLot(v){
 if(!v.lot)return;
 delete v.lot.worker;
 v.lot=null;
 syncDrops();
}
function collectLot(v){
 const l=v.lot;
 if(gameTime-l.since<.75)return;
 v.carry=l.kind;v.carryAmount=l.amount;v.carryLeather=l.leather||0;
 v.cargo.visible=true;
 v.cargo.children.forEach((o,i)=>o.visible=i===['wood','food','stone'].indexOf(dropShape(l.kind)));
 syncDrops();
 sendVillager(v,1.8,1.8,'return');
}
function finishLot(v){
 const l=v.lot;
 const key=l.kind==='hunter'?'food':l.kind==='tool'?'tools':l.kind;
 let gain=l.amount;
 if(key==='food')gain=p2.food.add(l.foodKind,gain);
 else{
  if(key==='tools')gain=Math.min(gain,Math.max(0,p2ToolCap()-resources.tools));
  resources[key]+=gain;
 }
 deliveries[key]=(deliveries[key]||0)+gain;
 if(l.leather){
  resources.leather+=l.leather;deliveries.leather+=l.leather;l.leather=0;
 }
 v.carryLeather=0;
 l.amount-=gain;
 if(l.amount<1e-8)groundLots.splice(groundLots.indexOf(l),1);
 leaveLot(v);
}
function pickupRoute(v,l){
 const x=Math.floor(l.x+HALF),z=Math.floor(l.z+HALF);
 if(!walkable(x,z))return null;
 const path=findPath(v.x,v.z,l.x,l.z);
 if(!path.length)return null;
 path.push({x:l.x,z:l.z});
 return {x:l.x,z:l.z,path};
}
function reservedFood(){
 return groundLots.reduce((sum,q)=>sum+(q.worker&&q.foodKind?q.amount:0),0);
}
function hasRoom(l){
 if(l.kind==='food'||l.kind==='hunter'){
  const reserved=reservedFood();
  return foodCap()-resources.food-reserved>=Math.min(l.amount,2)-1e-6;
 }
 return l.kind!=='tool'||resources.tools<p2ToolCap();
}
function reserveLot(v,l,path){
 if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
 v.lot=l;l.worker=v;return true;
}
const PICKUP_URGENT_DELAY=6,PICKUP_BACKLOG_DELAY=.75,PICKUP_BACKLOG_LOTS=4;
function foodLotBacklog(){
 let n=0;
 for(const l of groundLots)if((l.kind==='food'||l.kind==='hunter')&&!l.worker?.carry)n++;
 return n;
}
function offerPickup(v,urgent){
 if(!groundLots.length||gameTime<(v.pickupRetry||0))return false;
 // Under automatic field scheduling, a glut of grain lots shortens the normal 6 s pickup grace
 // so idle hands haul the backlog before taking more field tasks.
 const delay=urgent&&resources.autoFarm&&foodLotBacklog()>=PICKUP_BACKLOG_LOTS?PICKUP_BACKLOG_DELAY:PICKUP_URGENT_DELAY;
 for(const l of groundLots){
  if(l.worker||!hasRoom(l)||urgent&&gameTime-l.since<delay)continue;
  const ap=pickupRoute(v,l);
  if(ap)return reserveLot(v,l,ap.path);
 }
 if(!urgent)v.pickupRetry=gameTime+1;
 return false;
}
function dropGoods(v,b,kind,amount,leather=0,clearing=false){
 const l={fx:b?.x,fz:b?.z,source:clearing?'clearing':b?.type||'quarry',x:v.x,z:v.z,amount,kind,leather,since:gameTime};
 if(kind==='food')l.foodKind=p2.food.kindFor(v);
 if(kind==='hunter')l.foodKind='protein';
 groundLots.push(l);
 if(clearing){clearDropFootprint(true);return}
 releaseVillager(v);
 syncDrops();
 if(hasRoom(l)&&(!workOptions.haul||!villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle')))
  reserveLot(v,l,[{x:l.x,z:l.z}]);
}
// Construction may absorb a former pickup tile. Move its staging point to
// the nearest free edge, including the recovery point of an in-flight lot.
function clearDropFootprint(changed=false){
 for(const l of groundLots){
  const x=Math.floor(l.x+HALF),z=Math.floor(l.z+HALF);
  if(walkable(x,z))continue;
  const spot=nearestWalkableCell(x,z);
  if(!spot)continue;
  l.x=spot.x-HALF+.5;l.z=spot.z-HALF+.5;
  if(l.worker?.state==='toPickup')l.worker.path=[];
  changed=true;
 }
 if(changed)syncDrops();
}
