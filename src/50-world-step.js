function updateBuildingConstructionVisual(b){if(!b.mesh)return;const p=b.progress;b.mesh.scale.set(1,.18+.82*p,1);b.mesh.position.y=heightAt(b.x+(b.mesh.userData.ox||0),b.z+(b.mesh.userData.oz||0));/* staged silhouette: roof appears only in the final phase */b.mesh.traverse(o=>{if(o.isMesh&&o.userData.stage==='roof')o.visible=p>=.62});if(b.site){b.site.visible=p<1}}
const boltMat=new THREE.LineBasicMaterial({color:0xffe08a,transparent:true,opacity:.9});
/* Object pool for watch-tower tracer lines: reuse geometry/material across shots instead of allocating and disposing per bolt. */
const _boltPool=[];const _BOLT_POOL_MAX=16;
function acquireBoltLine(ax,ay,az,bx,by,bz){let line;_boltPool.length?line=_boltPool.pop():(line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]),boltMat.clone()),line.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage));const pos=line.geometry.attributes.position;pos.setXYZ(0,ax,ay,az);pos.setXYZ(1,bx,by,bz);pos.needsUpdate=true;line.geometry.computeBoundingSphere();line.material.transparent=true;line.material.opacity=.9;line.visible=true;world.add(line);return line}
function releaseBoltLine(line){world.remove(line);if(_boltPool.length<_BOLT_POOL_MAX){line.visible=false;_boltPool.push(line)}else{line.geometry.dispose();line.material.dispose()}}
function spawnRaid(){const g=new THREE.Group(),fur=mats.fur;for(const off of [-.42,.42]){const wolf=new THREE.Group();const body=new THREE.Mesh(boxGeo(.3,.3,.7),fur);body.position.y=.34;body.castShadow=true;wolf.add(body);const head=new THREE.Mesh(boxGeo(.22,.22,.26),fur);head.position.set(0,.46,.42);head.castShadow=true;wolf.add(head);for(const sx of [-.08,.08]){const ear=new THREE.Mesh(plainConeGeo(.06,.16),fur);ear.position.set(sx,.62,.4);wolf.add(ear)}const tail=new THREE.Mesh(plainConeGeo(.07,.42),fur);tail.rotation.x=-1.1;tail.position.set(0,.42,-.5);wolf.add(tail);wolf.position.x=off;g.add(wolf)}g.position.set(-10,heightAt(-10,0),0);world.add(g);raid={x:-10,z:0,hp:16,maxHp:16,mesh:g};shadowDirty=true;refreshAlert()}
function clearRaid(){if(!raid)return;world.remove(raid.mesh);raid=null;shadowDirty=true;refreshAlert()}
// Watch towers fire a visible tracer at any wolf pack within 9 tiles; damage is applied per simulation tick.
function watchTowersFire(dt){if(!raid)return;let dps=0;for(const tw of buildings){if(tw.type!=='watch'||tw.progress<1||tw.active===false)continue;if(Math.hypot(tw.x-raid.x,tw.z-raid.z)>9)continue;dps+=3;if(!raid.nextBolt||gameTime>=raid.nextBolt){raid.nextBolt=gameTime+.45;const line=acquireBoltLine(tw.x,heightAt(tw.x,tw.z)+2.6,tw.z,raid.x,heightAt(raid.x,raid.z)+.45,raid.z);effects.push({line,ttl:.18})}}if(dps>0){raid.hp-=dps*dt;if(raid.hp<=0){clearRaid();message('哨塔击退了狼群，聚落安全了！')}}}
function advanceSeason(){
  seasonTime=0;
  seasonIndex=(seasonIndex+1)%4;growForest();
  if(seasonIndex===0)year++;
  const lost=seasonIndex===3?frostFields():0;
  if(lesson)lessonRollover(lost);
  message(['春天来了，农田开始播种。','夏季到来，庄稼继续生长。','秋季到来，准备收割。',lost?`冬季降临，${lost} 畦未收作物遭霜冻损失。`:'冬季降临，食物消耗增加。'][seasonIndex]);
 }
// ===== R10-E：按已入住住宅供暖（替代按总人口平摊）=====
// 口径：每栋已完工住宅按实际入住人数耗柴；空屋不耗。满住 3 人木屋对齐旧口径
// 0.012 柴/人·秒（90s 冬季 = 1.08/人、3.24/栋）。议事厅/宿舍同为按人头折算。
// 石基住宅 b.stone=true 时乘 STONE_HOUSE_HEAT_FACTOR（候选 0.6，即约省 40%，未标定）。
// 无家可归/占用账缺失的村民走人均兜底，避免旧档或超容时漏算；断柴后幸福/健康链路不变。
const HEAT_PER_OCCUPANT_SEC=0.012;
const STONE_HOUSE_HEAT_FACTOR=0.6;
const HEAT_RESIDENTIAL_TYPES=new Set(['house','hall','dorm']);
function residentialHeatFactor(b){
 if(b&&b.type==='house'&&b.stone)return STONE_HOUSE_HEAT_FACTOR;
 return 1;
}
function residentialHeatBeds(b){
 if(!b)return 0;
 if(b.type==='house')return HOUSE_BEDS;
 if(b.type==='hall')return HALL_BEDS;
 if(b.type==='dorm')return typeof FAMILY_DORM_CAP==='number'?FAMILY_DORM_CAP:4;
 return 0;
}
// R10-E 修订：按“建筑实际热损失”计费，而不是按入住人数线性计费。
// 已入住住宅按整栋床位数（满住热负荷）计燃料，空屋不耗；这样单人住一栋小屋
// 与三口之家住满同栋木屋耗柴相同，过早铺大量单人房会有真实供暖成本，家庭合住可分摊。
function buildingHeatRate(b){
 if(!b||b.progress<1)return 0;
 if(typeof globalThis!=='undefined'&&globalThis.__R10_LEGACY__===true)return (b.occupants||0)*HEAT_PER_OCCUPANT_SEC*residentialHeatFactor(b);
 if(!(b.occupants>0))return 0;
 return residentialHeatBeds(b)*HEAT_PER_OCCUPANT_SEC*residentialHeatFactor(b);
}
function housingHeatRate(){
 let rate=0,housed=0;
 for(const b of buildings){
  if(HEAT_RESIDENTIAL_TYPES.has(b.type)){
   rate+=buildingHeatRate(b);
   housed+=b.occupants||0;
  }
 }
 rate+=Math.max(0,villagers.length-housed)*HEAT_PER_OCCUPANT_SEC;
 return rate;
}
p2.housingHeat={
 perOccupant:HEAT_PER_OCCUPANT_SEC,
 stoneFactor:STONE_HOUSE_HEAT_FACTOR,
 rate:housingHeatRate,
 building:buildingHeatRate,
 factor:residentialHeatFactor,
};
// 旧档/读档恢复：save() 的建筑字段白名单不含 stone，用 resources.stoneHouseKeys 补回。
p2.afterLoad.push(()=>{
 const keys=new Set((resources&&resources.stoneHouseKeys)||[]);
 for(const b of buildings){
  if(b.type==='house'&&keys.has(`${b.x},${b.z}`))b.stone=true;
 }
});
function stepWorld(dt){
 // The teaching ledger closes after the last 50 ms of the outgoing season.
 // Keep the timing of existing free games, including their saved fractions.
 if(lesson&&seasonTime+dt>90+1e-8){
  const part=90-seasonTime;
  stepWorld(part);stepWorld(dt-part);return;
 }
 let remaining=dt;
 while(remaining>0){
  const part=Math.min(remaining,90-seasonTime);
  growFields(part);
  seasonTime+=part;
  remaining-=part;
  // Phase 4.3 实验早霜：仅 resources.frostExperiment===true 时由 24-frost.js 结算；
  // 默认关闭时连函数调用都不发生，数值/随机流/golden 不变。大跳步跨过降霜时刻也能在
  // 换季清作物（advanceSeason→frostFields）之前标记减产。
  if(p2.frost&&typeof p2.frost.enable==='function'&&p2.frost.enable()&&typeof p2.frost.check==='function')p2.frost.check();
  if(lesson||seasonTime<90)break;
  advanceSeason();
 }
 gameTime+=dt;
 const winter=seasonIndex===3;
 p2.food.consume(villagers.length*dt*(winter?.035:.018),'daily'); // reason 标签只供 17-causal-ledger 记账，不参与数值
 // Round3 F：成衣覆盖率只在 clothes>0 时接入冬季柴耗（k 未标定，见 18-tailor.js）；
 // clothes=0（默认/未建裁缝铺）走下方原始表达式，逐位不变。
 if(winter){
  // R10-E：按已入住住宅（含议事厅/宿舍）+ 无家可归兜底计算；衣物系数仍在最外层叠加。
  let heatRate=housingHeatRate();
  if(resources.clothes>0&&typeof p2.clothesFuelMult==='function'){
   heatRate*=p2.clothesFuelMult();
  }
  resources.firewood=Math.max(0,resources.firewood-heatRate*dt);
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
 }else if(!lesson&&villagers.length<popCap()&&resources.food>=20&&p2.wellbeing.allowsGrowth()){popTimer-=dt;if(popTimer<=0){p2.food.consume(10,'growth');spawnVillager();villagers.at(-1).readyAt=gameTime+30;popTimer=20;message('新居民来到聚落定居，人口增加！')}}else if(popTimer<8)popTimer=8;
 p2.wellbeing.declineStep(dt);
 if(!lesson)raidTimer-=dt;if(!lesson&&raidTimer<=0&&!raid){spawnRaid();raidTimer=190;message('警告：狼群自西侧逼近聚落！')}
 if(raid){watchTowersFire(dt);if(raid){const dx=0-raid.x,dz=0-raid.z,d=Math.hypot(dx,dz)||1;raid.x+=dx/d*dt*.35;raid.z+=dz/d*dt*.35;raid.mesh.position.set(raid.x,heightAt(raid.x,raid.z)+Math.abs(Math.sin(gameTime*9))*.04,raid.z);raid.mesh.rotation.y=Math.atan2(dx,dz);if(d<1.2){p2.food.consume(12,'raid');resources.lastBreachAt=gameTime;clearRaid();message('狼群冲破防线，抢走了 12 食物！')}}}
 for(let i=effects.length-1;i>=0;i--){const fx=effects[i];fx.ttl-=dt;fx.line.material.opacity=Math.max(0,fx.ttl/.18)*.9;if(fx.ttl<=0){releaseBoltLine(fx.line);effects.splice(i,1)}}
 if(lesson&&seasonTime>=90-1e-8)advanceSeason();
 if(lesson)lessonCheckStop();
 sampleEconomy();
 /* no DOM writes here: refreshHUD / refreshSeasonHud / refreshAlert run from the render loop at 10 Hz real time, so simulation cost stays independent of the number of viewers (and of fast-forward) */
}
