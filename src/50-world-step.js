function updateBuildingConstructionVisual(b){if(!b.mesh)return;const p=b.progress;b.mesh.scale.set(1,.18+.82*p,1);b.mesh.position.y=heightAt(b.x+(b.mesh.userData.ox||0),b.z+(b.mesh.userData.oz||0));/* staged silhouette: roof appears only in the final phase */b.mesh.traverse(o=>{if(o.isMesh&&o.userData.stage==='roof')o.visible=p>=.62});if(b.site){b.site.visible=p<1}}
const boltMat=new THREE.LineBasicMaterial({color:0xffe08a,transparent:true,opacity:.9});
/* Object pool for watch-tower tracer lines: reuse geometry/material across shots instead of allocating and disposing per bolt. */
const _boltPool=[];const _BOLT_POOL_MAX=16;
function acquireBoltLine(ax,ay,az,bx,by,bz){let line;_boltPool.length?line=_boltPool.pop():(line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]),boltMat.clone()),line.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage));const pos=line.geometry.attributes.position;pos.setXYZ(0,ax,ay,az);pos.setXYZ(1,bx,by,bz);pos.needsUpdate=true;line.geometry.computeBoundingSphere();line.material.transparent=true;line.material.opacity=.9;line.visible=true;world.add(line);return line}
function releaseBoltLine(line){world.remove(line);if(_boltPool.length<_BOLT_POOL_MAX){line.visible=false;_boltPool.push(line)}else{line.geometry.dispose();line.material.dispose()}}
function spawnRaid(){const g=new THREE.Group(),fur=mats.fur;for(const off of [-.42,.42]){const wolf=new THREE.Group();const body=new THREE.Mesh(boxGeo(.3,.3,.7),fur);body.position.y=.34;body.castShadow=true;wolf.add(body);const head=new THREE.Mesh(boxGeo(.22,.22,.26),fur);head.position.set(0,.46,.42);head.castShadow=true;wolf.add(head);for(const sx of [-.08,.08]){const ear=new THREE.Mesh(plainConeGeo(.06,.16),fur);ear.position.set(sx,.62,.4);wolf.add(ear)}const tail=new THREE.Mesh(plainConeGeo(.07,.42),fur);tail.rotation.x=-1.1;tail.position.set(0,.42,-.5);wolf.add(tail);wolf.position.x=off;g.add(wolf)}const spawn=raidSpawnPoint(),rx=spawn.x;g.position.set(rx,heightAt(rx,spawn.z),spawn.z);world.add(g);raid={x:spawn.x,z:spawn.z,hp:RAID_WOLF_HP,maxHp:RAID_WOLF_HP,mesh:g};shadowDirty=true;refreshAlert()}
function clearRaid(){if(!raid)return;world.remove(raid.mesh);raid=null;shadowDirty=true;refreshAlert()}
// Watch towers fire a visible tracer at any wolf pack inside their tier's range; damage is applied per simulation tick.
function watchTowersFire(dt){if(!raid)return;let dps=0;for(const tw of buildings){if(tw.type!=='watch'||tw.progress<1||tw.active===false)continue;const stats=watchStatsFor(tw);if(Math.hypot(tw.x-raid.x,tw.z-raid.z)>stats.range)continue;dps+=stats.dps;if(!raid.nextBolt||gameTime>=raid.nextBolt){raid.nextBolt=gameTime+.45;const line=acquireBoltLine(tw.x,heightAt(tw.x,tw.z)+2.6,tw.z,raid.x,heightAt(raid.x,raid.z)+.45,raid.z);effects.push({line,ttl:.18})}}if(dps>0){raid.hp-=dps*dt;if(raid.hp<=0){clearRaid();message('哨塔击退了狼群，聚落安全了！')}}}
function advanceSeason(){
  seasonTime=0;
  seasonIndex=(seasonIndex+1)%4;growForest();
  if(seasonIndex===0){year++;if(typeof advanceFieldSoilNewYear==='function')advanceFieldSoilNewYear(year);}
  if(typeof advanceWildlifeSeason==='function')advanceWildlifeSeason();
  const lost=seasonIndex===3?frostFields():0;
  if(lesson)lessonRollover(lost);
  message(['春天来了，农田开始播种。','夏季到来，庄稼继续生长。','秋季到来，准备收割。',lost?`冬季降临，${lost} 畦未收作物遭霜冻损失。`:'冬季降临，食物消耗增加。'][seasonIndex]);
 }
// ===== R10-E：按已入住住宅供暖（建筑自身基础热负荷 + 变体保温系数）=====
// 口径：已完工且有人入住的住宅按整栋基础热负荷耗柴，空屋不耗；单人住一栋与满住同栋
// 耗柴相同（家庭合住分摊），过早铺大量单人房会有真实供暖成本。基础热负荷在
// buildingDefs.heatBase（木屋 0.036/s，90s 冬季=3.24，即旧口径 3 床×0.012），
// 保温系数在 buildingDefs.insulation；石基与木屋均为 1。
// 是否启用供暖只看入住状态（occupants>0），热负荷不再与床位数永久绑定。
// 无家可归/占用账缺失的村民走人均兜底，避免旧档或超容时漏算；断柴后幸福/健康链路不变，
// 石基住宅也不免疫断柴。
const HOMELESS_HEAT_PER_PERSON_SEC=0.012;
// HEAT_RESIDENTIAL_TYPES / isResidentialHeatBuilding / residentialFuelCapacity 定义在 10-defs-buildings.js。
// 宿舍定义由 22-family.js 注册（4 名成人床位口径），注册后把整栋热负荷补到 buildingDefs：
// 0.048/s（4×0.012，90s 冬季约 4.32），保温默认 1。
if(buildingDefs.dorm&&typeof buildingDefs.dorm.heatBase!=='number'){
 buildingDefs.dorm.heatBase=0.048;
 if(typeof buildingDefs.dorm.insulation!=='number')buildingDefs.dorm.insulation=1;
}
function buildingHeatRate(b){
 if(!b||b.progress<1||!(b.occupants>0))return 0;
 const spec=residentialHeatSpec(b);
 return spec?spec.heatBase*spec.insulation:0;
}
function housingHeatRate(){
 let rate=0,housed=0;
 for(const b of buildings){
  if(HEAT_RESIDENTIAL_TYPES.has(b.type)){
   rate+=buildingHeatRate(b);
   housed+=b.occupants||0;
  }
 }
 rate+=Math.max(0,villagers.length-housed)*HOMELESS_HEAT_PER_PERSON_SEC;
 return rate;
}
// 实际耗柴、住宅整冬/剩余需求、提示层共用同一成衣倍率与热负荷口径。
function housingHeatMultiplier(){
 return resources.clothes>0&&typeof p2.clothesFuelMult==='function'?p2.clothesFuelMult():1;
}
function buildingHeatNeed(b,seconds){
 return Math.max(0,buildingHeatRate(b)*housingHeatMultiplier()*Math.max(0,Number(seconds)||0));
}
function housingHeatNeed(seconds){
 return Math.max(0,housingHeatRate()*housingHeatMultiplier()*Math.max(0,Number(seconds)||0));
}
p2.housingHeat={
 perOccupant:HOMELESS_HEAT_PER_PERSON_SEC, // 无家可归兜底人均（旧键名保留）
 rate:housingHeatRate,
 building:buildingHeatRate,
 factor:b=>residentialHeatSpec(b)?.insulation??1,
 spec:residentialHeatSpec,
 capacity:residentialFuelCapacity,
 stock:()=>firewoodHousingStock(),
};
function stepWorld(dt){
 // 换季切分对所有场景统一：一次 stepWorld 不跨季节边界，跨过时按「到季节末的余量 + 剩余量」
 // 递归结算（因此每个小段的口粮/柴耗都按它所在的季节口径计），到 90 秒的末尾再 advanceSeason()。
 // 五年挑战的教学账本要求末段 50 ms 也对齐季节边界，旧实现只有 lesson 做了切分，现在共用。
 if(seasonTime+dt>90+1e-8){
  const part=90-seasonTime;
  stepWorld(part);stepWorld(dt-part);return;
 }
 const previousToolEpoch=beginToolStep();
 try{
 growFields(dt);
 seasonTime+=dt;
 // 正式早霜：秋季跨过降霜时刻后、冬季清作物前结算一次；旧档保护由模块自己判断。
 if(seasonIndex===2)p2.frost.check();
 gameTime+=dt;
 const winter=seasonIndex===3;
 p2.food.consume(villagers.length*dt*(winter?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther),'daily'); // reason 标签只供 17-causal-ledger 记账，不参与数值
 // Round3 F：成衣覆盖率只在 clothes>0 时接入冬季柴耗（k 未标定，见 18-tailor.js）；
 // clothes=0（默认/未建裁缝铺）走下方原始表达式，逐位不变。
 if(winter){
  // R10-E + 住宅柴垛：已入住住宅只烧自家本地柴垛；空屋不耗；无家可归者仍从全村库存兜底。
  // 衣物覆盖率降低每栋住宅与无家可归者的实际热耗；本地柴不够时只烧到 0，不跨屋借柴、不虚空补柴。
  const heatMult=housingHeatMultiplier();
  let housed=0;
  for(const b of buildings){
   if(!isResidentialHeatBuilding(b))continue;
   housed+=b.occupants||0;
   const rate=buildingHeatRate(b)*heatMult;
   if(!(rate>0))continue;
   const need=rate*dt;
   if(b.inputs){
    const local=Math.max(0,Number(b.inputs.firewood)||0);
    const take=Math.min(local,need);
    b.inputs.firewood=Math.max(0,local-take);
    // 柴垛烧空后的缺口才从全村库存应急兜底（和旧口径一致，避免“空柴垛=免费取暖”）；
    // 正常备冬后住宅整冬都只烧自己的柴垛。
    const short=need-take;
    if(short>1e-12)resources.firewood=Math.max(0,(resources.firewood||0)-short);
   }else{
    // 缺少 inputs 的旧测试桩保持旧口径：直接扣全村库存。
    resources.firewood=Math.max(0,(resources.firewood||0)-need);
   }
  }
  const homeless=Math.max(0,villagers.length-housed);
  if(homeless>0){
   resources.firewood=Math.max(0,(resources.firewood||0)-homeless*HOMELESS_HEAT_PER_PERSON_SEC*heatMult*dt);
  }
 }
 if(lesson)lessonTick(dt,winter);
 p2.wellbeingStep(dt);
 for(const b of buildings)if(b.progress<1){
  updateBuildingConstructionVisual(b);
  if(b.site)b.site.visible=true;
 }
 stepVillagers(dt);
 for(const b of buildings)if(isField(b))syncBeds(b);
 // Houses raise the population cap; settlers arrive only with spare housing, enough food AND enough public
 // health (health >= 50). Sustained poor health (<= 25) now costs one villager every 40 s — wellbeing feeds
 // back into population instead of being a decorative number.
 if(typeof p2.peopleEnabled==='function'&&p2.peopleEnabled()){
  p2.familyGrowthTick(dt);
 }else if(SCENARIO.policies.immigration.mode==='growth'&&naturalGrowthStatus()==='ready'){
  popTimer-=dt;
  if(popTimer<=0){
   // 自然增长只决定「何时尝试」，真正接纳仍走统一的 admissionPlan + admitVillagers。
   if(admitVillagers(1).length>0){popTimer=20;message('新居民来到聚落定居，人口增加！')}
   else if(popTimer<8)popTimer=8;
  }
 }else if(popTimer<8)popTimer=8;
 p2.wellbeing.declineStep(dt);
 if(SCENARIO.environment.events.raids)raidTimer-=dt;if(SCENARIO.environment.events.raids&&raidTimer<=0&&!raid){spawnRaid();raidTimer=190;message('警告：狼群自西侧逼近聚落！')}
 if(raid){watchTowersFire(dt);if(raid){const dx=RAID_TARGET_X-raid.x,dz=RAID_TARGET_Z-raid.z,d=Math.hypot(dx,dz)||1;raid.x+=dx/d*dt*RAID_WOLF_SPEED;raid.z+=dz/d*dt*RAID_WOLF_SPEED;raid.mesh.position.set(raid.x,heightAt(raid.x,raid.z)+Math.abs(Math.sin(gameTime*9))*.04,raid.z);raid.mesh.rotation.y=Math.atan2(dx,dz);if(d<RAID_BREACH_RADIUS){p2.food.consume(12,'raid');resources.lastBreachAt=gameTime;clearRaid();message('狼群冲破防线，抢走了 12 食物！')}}}
 for(let i=effects.length-1;i>=0;i--){const fx=effects[i];fx.ttl-=dt;fx.line.material.opacity=Math.max(0,fx.ttl/.18)*.9;if(fx.ttl<=0){releaseBoltLine(fx.line);effects.splice(i,1)}}
 if(seasonTime>=90-1e-8)advanceSeason();
 if(lesson)lessonCheckStop();
 sampleEconomy();
 /* no DOM writes here: refreshHUD / refreshSeasonHud / refreshAlert run from the render loop at 10 Hz real time, so simulation cost stays independent of the number of viewers (and of fast-forward) */
 }finally{endToolStep(previousToolEpoch);}
}
