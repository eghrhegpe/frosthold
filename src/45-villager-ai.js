// Cached free walkable home spots for idle wandering: same candidate set and order as filtering getHomeSpots() directly, but avoids a per-tick allocation. Key tracks building occupancy changes (add/remove/rotate), cleared rocks and save loads.
let _freeHomeSpots=null,_freeHomeSpotsKey='';
function getFreeHomeSpots(){const key=_spotsVersion+'|'+buildings.length+'|'+clearedRock.size+'|'+buildings.map(b=>b.x+','+b.z+','+b.rot).join(';');if(_freeHomeSpots&&key===_freeHomeSpotsKey)return _freeHomeSpots;const spots=getHomeSpots().filter(s=>{const t=grid[Math.floor(s.z+HALF)*SIZE+Math.floor(s.x+HALF)];return t&&!t.build});_freeHomeSpots=spots;_freeHomeSpotsKey=key;return spots}
function gatherForestOk(b){return treePositions.some((p,i)=>!removedForest.has(i)&&Math.hypot(p.x-b.x,p.z-b.z)<=4.5)}
function nearestJob(v){let jobs=[];for(const b of buildings){if(b.progress<1||b.active===false)continue;if(p2.isJobType(b.type)){const assigned=b.workers.filter(w=>w!==v).length;if(assigned<Math.min(buildingDefs[b.type].jobs,b.staffLimit??buildingDefs[b.type].jobs)){if(b.type==='lumber'&&!treePositions.some((p,i)=>!removedForest.has(i)&&Math.hypot(p.x-b.x,p.z-b.z)<4.8))continue;if(b.type==='gather'&&!gatherForestOk(b))continue;const rule=p2.jobs[b.type];if(rule&&rule.canAssign&&!rule.canAssign(b,v))continue;jobs.push(b)}}}jobs.sort((a,b)=>(b.priority||1)-(a.priority||1)||Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(b.x-v.x,b.z-v.z));return jobs[0]||null}
function moveAlongPath(v,dt,speed){if(!v.path||!v.path.length)return true;let dx=v.tx-v.x,dz=v.tz-v.z,d=Math.hypot(dx,dz);if(d<.09){if(v.pathIndex<v.path.length-1){v.pathIndex++;v.tx=v.path[v.pathIndex].x;v.tz=v.path[v.pathIndex].z;return false}return true}const gx=clamp(Math.floor(v.x+HALF),0,SIZE-1),gz=clamp(Math.floor(v.z+HALF),0,SIZE-1),onRoad=grid[gz*SIZE+gx]?.road;/* roads are a real 35% movement-speed bonus, on top of the lower A* cost that makes villagers prefer them */const step=Math.min(d,speed*dt*(onRoad?1.35:1));v.x+=dx/d*step;v.z+=dz/d*step;v.mesh.rotation.y=Math.atan2(dx,dz);return false}
function releaseVillager(v,retryDelay=0){if(v.job&&v.job.workers)v.job.workers=v.job.workers.filter(w=>w!==v);if(v.job&&v.job.deliveryWorkers)v.job.deliveryWorkers=v.job.deliveryWorkers.filter(w=>w!==v);if(v.job&&v.job.worker===v)v.job.worker=null;v.job=null;v.state='idle';v.path=[];v.wait=0;if(retryDelay)v.retryAt=gameTime+retryDelay}
// Walkable cells around a rock tile, resolved through the shared multi-goal Dijkstra.
function rockApproach(q,v){const gx=Math.floor(q.t.wx+HALF),gz=Math.floor(q.t.wz+HALF),cands=[];for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){const x=gx+dx,z=gz+dz;if(x<0||z<0||x>=SIZE||z>=SIZE)continue;const t=grid[z*SIZE+x];if(t)cands.push({x:t.wx,z:t.wz})}return reachableApproach(v,cands)}
// Choose the next task for an idle villager: quarry orders > construction sites > hauling wood to sites > production jobs.
function assignIdle(v){
 for(const q of excavations){if(q.worker||!q.t||q.t.type!=='rock')continue;const ap=rockApproach(q,v);if(!ap)continue;q.worker=v;if(sendVillager(v,ap.x,ap.z,'toRock',q))return true;q.worker=null}
 const activeBuilders=villagers.filter(q=>q.state==='toBuild'||q.state==='building'||q.state==='clearingSite').length;
 if(activeBuilders<builderTarget){
  const site=buildings.find(b=>b.progress<1&&b.active!==false&&b.workers.length<1&&((b.obstacles?.length||0)>(b.obstacleIndex||0)||(b.materialsDelivered||0)>=(b.materialsRequired||0)));
  if(site){const ap=siteApproach(site,v);if(ap){site.workers.push(v);if(sendVillager(v,ap.x,ap.z,'toBuild',site))return true;site.workers=site.workers.filter(w=>w!==v)}else{v.retryAt=gameTime+3;v.lastBlockReason='工地周围没有可达的施工位置';return false}}
 }
 if(resources.wood>0){
  const supplySite=buildings.filter(b=>b.progress<1&&b.active!==false&&(b.materialsDelivered||0)+(b.materialsInTransit||0)<(b.materialsRequired||0)&&(b.deliveryWorkers||[]).length<2&&(!b.obstacles||(b.obstacleIndex||0)>=b.obstacles.length)).sort((a,b)=>(b.priority||1)-(a.priority||1)||Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(b.x-v.x,b.z-v.z))[0];
  if(supplySite){const sp=stockpileApproach(v);if(sp){supplySite.deliveryWorkers=supplySite.deliveryWorkers||[];supplySite.deliveryWorkers.push(v);if(sendVillager(v,sp.x,sp.z,'toSupply',supplySite))return true;supplySite.deliveryWorkers=supplySite.deliveryWorkers.filter(w=>w!==v)}else{v.retryAt=gameTime+3;v.lastBlockReason='堆场周围没有可通行位置';return false}}
 }
 const job=nearestJob(v);
 if(job){const ap=buildingApproach(job,v);if(ap){job.workers.push(v);if(sendVillager(v,ap.x,ap.z,'toWork',job))return true;job.workers=job.workers.filter(w=>w!==v)}else{v.retryAt=gameTime+3;v.lastBlockReason='岗位周围没有可达的工作位置';return false}}
 return false;
}
function stepVillagers(dt){
 for(const v of villagers){
  v.phase+=dt*6;
  // Paused or demolished employers release their staff immediately.
  if(v.job&&(v.job.removed||(v.job.active===false&&['toWork','working','toBuild','building','clearingSite','toRock','workingRock'].includes(v.state))))releaseVillager(v);
  if(v.state==='idle'){
   if(gameTime>=(v.retryAt||0))assignIdle(v);
   if(v.state==='idle'){
    // Slow wander around the stockpile; every target is a free walkable tile so nobody drifts into a building.
    v.wait=(v.wait||0)-dt;const arrived=Math.hypot(v.tx-v.x,v.tz-v.z)<.12;
    if(v.wait<=0||arrived){const spots=getFreeHomeSpots();const s=spots.length?spots[Math.floor(rnd()*spots.length)]:{x:v.homeX,z:v.homeZ};v.tx=s.x;v.tz=s.z;v.wait=2.5+rnd()*3}
    const dx=v.tx-v.x,dz=v.tz-v.z,d=Math.hypot(dx,dz);if(d>.1){v.x+=dx/d*Math.min(d,.45*dt);v.z+=dz/d*Math.min(d,.45*dt)}
   }
  }
  if(v.state==='toSupply'||v.state==='toSite'||v.state==='toBuild'||v.state==='toWork'||v.state==='toRock'||v.state==='return'){
   if(moveAlongPath(v,dt,v.state==='return'||v.state==='toSite'?1.15:1.35)){
    if(v.state==='toSupply'){
     const job=v.job;if(!job||job.removed){v.job=null;v.state='idle';continue}
     v.carry='wood';const availableForJob=Math.max(0,resources.wood-reservedWood(job));v.carryAmount=Math.min(5,availableForJob,(job.materialsRequired||0)-(job.materialsDelivered||0)-(job.materialsInTransit||0));
     if(v.carryAmount<=0){job.deliveryWorkers=(job.deliveryWorkers||[]).filter(w=>w!==v);v.carry=null;v.carryAmount=0;v.job=null;v.state='idle';v.retryAt=gameTime+1;continue}
     resources.wood-=v.carryAmount;job.materialsInTransit=(job.materialsInTransit||0)+v.carryAmount;v.cargo.visible=true;v.cargo.children[0].visible=true;v.cargo.children[1].visible=false;v.cargo.children[2].visible=false;
     const ap=siteApproach(job,v);
     if(!ap){resources.wood+=v.carryAmount;job.materialsInTransit=Math.max(0,job.materialsInTransit-v.carryAmount);job.deliveryWorkers=(job.deliveryWorkers||[]).filter(w=>w!==v);v.carry=null;v.carryAmount=0;v.cargo.visible=false;v.job=null;v.state='idle';v.retryAt=gameTime+3;message('工地周围没有可到达的卸料位置，材料已退回库存。')}
     else sendVillager(v,ap.x,ap.z,'toSite',job);
    }
    else if(v.state==='toSite'){
     if(v.job&&!v.job.removed){v.job.materialsInTransit=Math.max(0,(v.job.materialsInTransit||0)-(v.carryAmount||0));v.job.materialsDelivered=Math.min(v.job.materialsRequired,(v.job.materialsDelivered||0)+(v.carryAmount||0));v.job.deliveryWorkers=(v.job.deliveryWorkers||[]).filter(w=>w!==v)}
     v.carry=null;v.carryAmount=0;v.cargo.visible=false;v.job=null;v.state='idle';
    }
    else if(v.state==='toRock'){
     if(v.job&&v.job.t&&v.job.t.type==='rock'){v.state='workingRock';v.job.worker=v;v.wait=0;message('居民抵达岩石，开始开凿。')}
     else releaseVillager(v,1);
    }
    else if(v.state==='toBuild'){
     if(v.job&&v.job.removed)releaseVillager(v);
     else if(v.job&&v.job.obstacles&&(v.job.obstacleIndex||0)<v.job.obstacles.length){v.state='clearingSite';v.wait=0;message('施工队抵达工地，开始清理占地障碍。')}
     else if(v.job){v.state='building';v.wait=0;v.job.stage='building'}
     else v.state='idle';
    }
    else if(v.state==='toWork'){if(v.job){v.state='working';v.wait=0}else v.state='idle'}
    else if(v.state==='return'){
     if(v.carry&&p2.deliver[v.carry])p2.deliver[v.carry](v);
     else if(v.carry==='food'){const gain=p2.food.add(p2.food.kindFor(v),v.carryAmount||6);deliveries.food+=gain}
     else if(v.carry==='wood'){resources.wood+=4;deliveries.wood+=4}
     else if(v.carry==='firewood'){const amt=v.carryAmount||4;resources.firewood+=amt;deliveries.firewood=(deliveries.firewood||0)+amt;message('木柴已运抵堆场。')}
     else if(v.carry==='stone'){const amt=v.carryAmount||5;resources.stone+=amt;deliveries.stone=(deliveries.stone||0)+amt;message('开凿石料已运抵堆场，石料库存增加。')}
     p2.finishReturn(v);
    }
   }
  }
  else if(v.state==='clearingSite'&&v.job){
   const b=v.job,o=b.obstacles[b.obstacleIndex];
   if(!o){v.state='building';b.stage='materials';v.wait=0}
   else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?8:3.2));b.clearProgress=o.progress;
    if(o.kind==='rock'){const t=o.t;if(t&&t.type==='rock')setBoulderProgress(t,o.progress)}else setTreeClearProgress(o.id,o.progress);
    if(o.progress>=1){let gain='';if(o.kind==='tree'){removeTreeInstance(o.id);b.clearedWood=(b.clearedWood||0)+2;resources.wood+=2;gain='木材 +2'}else if(o.kind==='rock'){removeBoulder(o.t);b.clearedStone=(b.clearedStone||0)+1;resources.stone+=1;gain='石料 +1'}b.obstacleIndex++;b.clearProgress=0;message(`工地清障 ${b.obstacleIndex}/${b.obstacles.length} 完成（${gain}入库）`);if(b.obstacleIndex>=b.obstacles.length){b.stage='materials';v.state='building';v.wait=0;message('工地障碍已清理，开始准备材料配送。')}}}
  }
  else if(v.state==='building'&&v.job){
   const b=v.job;
   if((b.obstacles?.length||0)>(b.obstacleIndex||0)){v.state='clearingSite'}
   else if((b.materialsDelivered||0)>=(b.materialsRequired||0)){
    b.stage='building';b.progress=Math.min(1,b.progress+dt*.035);updateBuildingConstructionVisual(b);
    if(b.progress>=1){b.stage='complete';b.mesh.scale.y=1;if(b.site){world.remove(b.site);b.site=null}b.workers=b.workers.filter(w=>w!==v);v.job=null;v.state='idle';message(b.type==='farm'?'农田建造完成，食物储备上限提高！':b.type==='house'?'民居建造完成，新居民即将入住！':'建筑施工完成！');refreshHUD()}
   }
   else{b.stage='materials';b.workers=b.workers.filter(w=>w!==v);v.job=null;v.state='idle';v.retryAt=gameTime+.5}
  }
  else if(v.state==='workingRock'&&v.job){
   const q=v.job;
   if(q.t.type!=='rock'){releaseVillager(v)}
   else{q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,q.workTime/12);setBoulderProgress(q.t,q.progress);
    if(q.progress>=1){q.worker=null;removeBoulder(q.t)/* also splices q from excavations */;v.job=null;v.state='idle';v.carry='stone';v.carryAmount=q.stone||5;v.cargo.visible=true;v.cargo.children[0].visible=false;v.cargo.children[1].visible=false;v.cargo.children[2].visible=true;if(!sendVillager(v,1.8,1.8,'return',null)){resources.stone+=v.carryAmount;deliveries.stone+=v.carryAmount;v.carry=null;v.carryAmount=0;v.cargo.visible=false}message('岩石已凿开，居民正在把石料运回堆场。');refreshHUD()}}
  }
  else if(v.state==='working'&&v.job){
   v.wait+=dt;
   if(v.wait>=p2.workInterval(v)){
    const b=v.job,rule=p2.jobs[b.type];
    if(rule){if(rule.work(v,b))p2.afterCycle(v,b)}
    else if(b.type==='woodcutter'){
     if(resources.wood>=2){
      resources.wood-=2;v.carry='firewood';v.carryAmount=+(4*p2.yieldMult(v,b)).toFixed(2);v.cargo.visible=true;v.cargo.children[0].visible=true;v.cargo.children[1].visible=false;v.cargo.children[2].visible=false;
      if(!sendVillager(v,1.8,1.8,'return',b)){/* no walkable route back: refund the wood and return to idle */resources.wood+=2;v.carry=null;v.carryAmount=0;v.cargo.visible=false}
      p2.afterCycle(v,b);
     }/* fewer than 2 wood in stock: stay at the block and retry next tick instead of deadlocking */
    }
    else if(b.type==='gather'){if(!gatherForestOk(b)){b.workers=b.workers.filter(w=>w!==v);v.job=null;v.state='idle';message('采集小屋附近的森林已被砍光，请保留森林或迁建。')}else{v.carry='food';v.carryAmount=+(3*p2.yieldMult(v,b)).toFixed(2);v.cargo.visible=true;v.cargo.children[0].visible=false;v.cargo.children[1].visible=true;v.cargo.children[2].visible=false;sendVillager(v,1.8,1.8,'return',b);p2.afterCycle(v,b)}}
    else if(b.type==='lumber'&&!fellNearestTree(b.x,b.z)){b.workers=b.workers.filter(w=>w!==v);v.job=null;v.state='idle';message('伐木场附近没有可采伐的树木，请迁建或保留森林。')}
    else{const mult=p2.yieldMult(v,b);v.carry=b.type==='farm'?'food':'wood';v.carryAmount=v.carry==='food'?+(6*SEASON_YIELD[seasonIndex]*mult).toFixed(2):+(4*mult).toFixed(2);v.cargo.visible=true;v.cargo.children[0].visible=v.carry==='wood';v.cargo.children[1].visible=v.carry==='food';v.cargo.children[2].visible=false;sendVillager(v,1.8,1.8,'return',b);p2.afterCycle(v,b)}
   }
  }
  v.mesh.position.set(v.x,heightAt(v.x,v.z),v.z);
  const moving=['toSupply','toSite','toBuild','toWork','toRock','return'].includes(v.state),working=v.state==='working'||v.state==='building'||v.state==='workingRock'||v.state==='clearingSite';
  const gait=moving?Math.sin(v.phase*1.65):0, bob=moving?Math.abs(Math.sin(v.phase*1.65))*.055:Math.sin(v.phase*.7)*.012;
  v.body.position.y=.62+bob;v.head.position.y=.99+bob;
  v.legL.rotation.x=gait*.72;v.legR.rotation.x=-gait*.72;
  v.armL.rotation.x=-gait*.55;v.armR.rotation.x=gait*.55;
  if(working){const chop=Math.max(0,Math.sin(v.phase*2.1));v.armR.rotation.x=-.3-chop*1.35;v.armL.rotation.x=.35+chop*.25;v.tool.rotation.z=-chop*.45;}
  if(v.cargo.visible){v.cargo.position.y=.04+Math.sin(v.phase*1.65)*.035;v.cargo.rotation.z=moving?Math.sin(v.phase*1.65)*.035:0;}
  syncVillagerInstance(v);
 }
 commitVillagerInstances();
}
