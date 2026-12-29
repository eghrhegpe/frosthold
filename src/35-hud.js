function popCap(){return 5+buildings.filter(b=>b.type==='house'&&b.progress===1).length*3}
// 自然增长三态阻断原因（判定顺序与 50-world-step 的复合条件一致：住房→食物→健康）。
// 只做解释，不改变任何阈值、计时、扣粮与生成延迟。
function growthBlockReason(){
 if(villagers.length>=popCap())return {code:'housing',text:`住房已满：${villagers.length}/${popCap()}，完工新民居后才能继续增长。`};
 if((resources.food??0)<20)return {code:'food',text:`存粮不足：当前 ${Math.floor(resources.food??0)}，自然增长至少需要 20 食物。`};
 if(!p2.wellbeing.allowsGrowth())return {code:'health',text:`健康不足：当前 ${Math.round(resources.health??85)}，自然增长需要健康达到 50。`};
 return {code:'ready',text:''};
}
const granaryCapacity=120;
// Phase 3.4：barn 仓库是容量 30 的独立食物仓（与粮仓同一套存储/搬运/消耗/存档逻辑）。
// 没有完工 barn 时 granaries() 只含粮仓，foodCap 与旧公式逐位一致。
const barnCapacity=30;
function storageCapacity(b){return b&&b.type==='barn'?barnCapacity:granaryCapacity}
function foodCap(){return depotFoodCapacity+granaries().reduce((sum,b)=>sum+storageCapacity(b),0)}
const depotFoodCapacity=270;
function granaries(){return buildings.filter(b=>(b.type==='granary'||b.type==='barn')&&b.progress===1)}
function storedFood(store){
 return store ? store.foodStock||0 : Math.max(0,resources.food-granaries().reduce((sum,b)=>sum+(b.foodStock||0),0));
}
function grainStock(store){return store ? store.rawGrain||0 : resources.rawGrain||0}
function changeGrainStock(store,delta){
 const stock=store||resources;
 stock.rawGrain=grainStock(store)+delta;
}
function totalGrain(){return grainStock(null)+granaries().reduce((sum,b)=>sum+grainStock(b),0)}
function storageRoom(store,except){
 const free=(store?storageCapacity(store):depotFoodCapacity)-storedFood(store)-grainStock(store);
 // Leave a two-batch buffer at the central depot for edible deliveries.
 const buffer=first30&&!store&&except?.kind==='rawGrain'?12:0;
 // Keep one mill batch of headroom free of raw grain so milling can always
 // deliver its edible output into storage and let consumption drain it.
 const rawSlack=except?.kind==='rawGrain'?12:0;
 const globalRoom=foodCap()-resources.food-totalGrain()-millGrainTotal()-reservedFood(undefined,except)-rawSlack;
 return Math.max(0,Math.min(free-buffer-reservedFood(store,except),globalRoom));
}
function refreshHUD(){syncStockpile();
 if((selected?.type==='granary'||selected?.type==='barn')&&selected.progress===1){
  const reserved=reservedFood(selected);
  // R5：仓容按仓型取（barn 30 / granary 120）；granary 与旧文案逐字一致。
  $('inspectText').textContent=`已存 ${storedFood(selected).toFixed(1)} / ${storageCapacity(selected)} · 原粮 ${grainStock(selected).toFixed(1)} · 在途预留 ${reserved.toFixed(1)} · 剩余容量 ${storageRoom(selected).toFixed(1)}`;
 }
 if(selected?.type==='mill'&&selected.progress===1){
  $('inspectText').textContent=`待磨原粮 ${(selected.millGrain||0).toFixed(1)} / 12 · 磨工 ${selected.workers.length}/${selected.staffLimit} 人`;
 }
 if(selected?.type==='plot'&&selected.region){
  const group=selected.region;
  $('inspectText').textContent='本格 '+fieldBedStatus(selected,0)+' · 连片 '+group.length+' 格 · 成熟待收 '+group.filter(t=>cropStage(t.sown?.[0])===4).length+' 格 · 落地待运 '+fieldHaulStatus(group)+' · 在岗 '+groupWorkers(selected).length+'/'+jobLimit(selected)+' 人';
 }
 if(selected?.type==='farm'&&selected.progress>=1){
  const status=[0,1].map(i=>fieldBedStatus(selected,i));
  $('inspectText').textContent=buildingDefs.farm.desc+' · '+status.join(' / ')+' · 落地待运 '+fieldHaulStatus([selected]);
 }
 if(selected?.progress>=1&&isField(selected)){
  const lots=fieldLots(selected);
  if(lots.length)$('inspectText').textContent+=' · 本格待取 '+lots.filter(l=>!l.worker?.carry).length+' 批 · 在途 '+lots.filter(l=>l.worker?.carry).length+' 批';
 }
 $('food').textContent=Math.floor(resources.food);$('wood').textContent=Math.floor(resources.wood);$('stone').textContent=Math.floor(resources.stone);$('firewood').textContent=Math.floor(resources.firewood??0);$('pop').textContent=`${villagers.length}/${popCap()}`;const _popEl=$('pop');if(_popEl){const _r=growthBlockReason();_popEl.title=`已入住 ${totalOccupied()}/${totalBeds()}（民居 ${houseOccupants()}/${houseBeds()} · 议事厅 ${hallOccupants()}/${HALL_BEDS}）`+(_r.code==='ready'?'':`；${_r.text}`);}const foodEl=$('food');if(foodEl){if(resources.food<20)foodEl.dataset.low='1';else delete foodEl.dataset.low}const bodyEl=document.body;if(bodyEl){if(seasonIndex===3&&(resources.firewood??0)<=0)bodyEl.dataset.firewoodLow='1';else delete bodyEl.dataset.firewoodLow}}
function refreshSeasonHud(){$('season').textContent=['春','夏','秋','冬'][seasonIndex]+' · 第'+year+'年';$('clock').textContent=`${Math.floor(seasonTime/15)%6+6}:00`}
// Persistent raid banner: unlike the 3-second status line it stays visible until the wolves are gone.
function refreshAlert(){const el=$('raidAlert');if(!el)return;if(raid){const d=Math.hypot(raid.x,raid.z);el.textContent=`⚠ 狼群自西侧逼近 · 距议事厅 ${d.toFixed(1)} 格`+(raid.hp<raid.maxHp?` · 已受创 ${Math.max(0,Math.round((1-raid.hp/raid.maxHp)*100))}%`:'');el.classList.add('show')}else el.classList.remove('show')}
