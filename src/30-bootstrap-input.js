// 发布已注册的全部价格，模板按钮不成为第二套定价。
configureMaterialBuildingCosts();
for(const button of document.querySelectorAll('#buildbar [data-build]')){
 const type=button.dataset.build;
 if(buildingDefs[type])button.textContent=button.textContent.split(' · ')[0]+' · '+buildCostShort(type);
 else if(type==='road')button.textContent='道路 · '+roadPriceWood(false)+'木';
 else if(type==='stoneRoad')button.textContent='石路 · '+roadPriceStone(false)+'石';
}
// Starter buildings placed in the central clearing.
function seedBuild(type,x,z){let b={id:nextBuildingId(buildings),type,x,z,rot:0,progress:1,inputs:{},...(type==='lumber'?{forestCut:true,forestPlant:SCENARIO.policies.forestry.defaultPlant}:{}),occupants:(type==='house'||type==='hall')?0:undefined,mesh:makeBuilding(type,x,z,0,1),workers:[],deliveryWorkers:[],materialsRequired:0,materialsDelivered:0,materialsInTransit:0,active:true,priority:1,staffLimit:buildingDefs[type].jobs||0};world.add(b.mesh);buildings.push(b);if(type==='warehouse')industrialWarehouseNormalize(b);footprintCells(type,x,z,0).forEach(t=>{if(t)t.build=b});invalidateWalkConnectivity('seedBuild');if(typeof markChannelNetworkDirty==='function'&&(type==='channel'||type==='well'||type==='waterwheel'))markChannelNetworkDirty('seedBuild:'+type)}
// New frontier worlds have a zero-material hall blueprint, not a gift of
// completed industry. Existing versioned worlds retain their original layout.
if(strictFrontierEnabled()){
 if(!placeBuilding('hall',0,0,0,true,true))throw new Error('议事厅蓝图无法建立');
 rebuildPlots();
}else{
 seedBuild('hall',0,0);
 for(let z=1;z<=3;z++)for(let x=-5;x<-2;x++)seedBuild('plot',x,z);
 rebuildPlots();
 seedBuild('lumber',8,-3);
}
function seedStarterRoads(){
 // The ring surrounds both the hall and stockpile. The east spur reaches the
 // lumber yard, leaving 2×2 sites on either side for gathering and firewood.
 const add=(x,z)=>{
  const t=grid[(z+HALF_H)*GRID_W+x+HALF_W];
  if(!roadLand(t)||t.type==='rock'||t.road)return;
  t.road=true;
  t.roadPaidWood=0;
  addRoadMesh(t);
 };
 for(let z=-3;z<=2;z++)for(let x=-3;x<=2;x++){
  if(x===-3||x===2||z===-3||z===2)add(x,z);
 }
 for(let x=3;x<=6;x++)add(x,-3);
}
// Villagers are created after the starter buildings so their spawn spots can avoid footprints.
for(let i=0;i<5;i++)spawnVillager();
let statusTimer,demolitionTarget=null;
function message(s){
 const el=$('status');
 el.textContent=s;el.classList.add('recent');
 clearTimeout(statusTimer);
 statusTimer=setTimeout(()=>{
  el.classList.remove('recent');
  if(pendingPlacement)el.textContent=pendingPlacement.text;
 },3200);
}
function uiGameAction(action){
 const r=GameAPI.execute(action);
 if(!r.ok&&r.error)message(r.error);
 return r;
}
function toolHint(){
 if(isClearTool())return clearLabels[mode]+(mobileHUD.matches?' · 点两角框选，确认派工':' · 点击单格或拖出矩形，松开派工');
 if(mode==='demolish')return '拆除'+(mobileHUD.matches?' · 点两角框选，确认执行':' · 点击单格或拖出矩形，松开执行');
 if(mobileHUD.matches){
  if(mode==='select')return '单指平移 · 双指缩放 · 轻点建筑查看';
  if(mode==='plot')return '耕地 · 点第一角，再点另一角或拖动圆环。';
  if(mode==='road')return '道路 · 点起点，再点终点或拖圆环，每格 '+roadPriceWood(false)+' 木材（跨水架桥每格 '+roadPriceWood(true)+' 木材）。';
  if(mode==='stoneRoad')return '石路 · 点起点，再点终点或拖圆环，'+stoneRoadPriceText()+'（已有木路自动升级）。';
  return buildingDefs[mode].label+' · 点地图选址，拖预览调整，拖空地平移。';
 }
 if(mode==='plot')return '左键拖出矩形，绿格直接施工，金格先清石再耕种，跳过红格。Esc 取消。';
 if(mode==='road')return '左键拖出道路，松开铺设，每格 '+roadPriceWood(false)+' 木材（跨水架桥每格 '+roadPriceWood(true)+' 木材）。Esc 取消。';
 if(mode==='stoneRoad')return '左键拖出石路，松开铺设，'+stoneRoadPriceText()+'，已有木路原地升级，移速 +'+Math.round((STONE_ROAD_SPEED_MULT-1)*100)+'%。Esc 取消。';
 if(mode==='select')return '左键旋转视角，右键平移，点击建筑查看信息。';
 return '放置'+buildingDefs[mode].label+'：点击绿色预览位置确认。';
}
function setMode(m){
 stopGestures();closeInspect();clearPlacement();
 mode=m;
 refreshMineralMap();
 if(typeof refreshTerritoryOverlay==='function')refreshTerritoryOverlay();
 document.body.dataset.buildMode=m;
 document.querySelectorAll('[data-build]').forEach(b=>b.classList.toggle('active',b.dataset.build===m));
 makePreview();
 message(toolHint());
}
function cancelDemolition(){
 if(demolitionTarget)hideCells();
 demolitionTarget=null;
 $('inspectNotice').textContent='';
 $('removePrompt').hidden=true;
 $('removeBox').hidden=true;
 $('demolish').hidden=true;
 $('inspectActions').hidden=false;
 if(siteView==='remove'){siteView='';if(selected&&$('inspect').style.display==='block')refreshSiteStaff();}
}
function hideInspectMore(){
 const panel=$('inspectMorePanel'),more=$('inspectMore');
 if(panel)panel.hidden=true;
 if(more)more.setAttribute('aria-expanded','false');
}
function closeInspect(){
 if(typeof setInspectReturn==='function')setInspectReturn(null);
 hideInspectMore();
 siteView='';
 if(typeof setInspectTab==='function')setInspectTab('info');
 $('inspect').classList.remove('building');
 cancelDemolition();selected=null;$('inspect').style.display='none';
}
$('keepBuilding').onclick=cancelDemolition;
$('upgradeBuilding').onclick=()=>{
 const upgrade=buildingUpgrade(selected);
 if(upgrade&&uiGameAction({type:upgrade.action,buildingId:selected.id}).ok){
  message(`已安排${upgrade.workLabel}，${upgrade.duringWork}。`);save();
 }
};
$('removeBuilding').onclick=()=>{
 const b=demolitionTarget;
 cancelDemolition();
 if(b&&b===selected&&buildings.includes(b)){
  const r=uiGameAction({type:'demolish',buildingId:b.id});
  if(selected)$('inspectNotice').textContent=$('status').textContent;
  return r.ok;
 }
 return false;
};
$('demolish').onclick=()=>{
 if(!selected)return false;
 return uiGameAction({type:'demolish',buildingId:selected.id}).ok;
};
function inspect(b){
 if(typeof setInspectReturn==='function')setInspectReturn(null);
 $('inspect').classList.add('building');
 hideInspectMore();
 siteView='';
 if(typeof setInspectTab==='function')setInspectTab('info');
 if(typeof pagePanel!=='undefined'&&pagePanel.classList.contains('open'))closePage();
 cancelDemolition();
 $('inspectManage').hidden=!p2.isProductive(b.type);
 $('rotateInspect').disabled=false;
 $('rotateInspect').textContent=mobileHUD.matches?'旋转 90°（当前 '+b.rot*90+'°）':'旋转建筑 90°';
 selected=b;$('inspect').style.display='block';$('inspectTitle').textContent=buildingDefs[b.type].label;$('demolish').disabled=!!demolitionBlockReason(b);
 $('inspect').scrollTop=0;
 refreshInspect(b);
}
function manageProduction(b,action){
 if(!b||!p2.isProductive(b.type))return;
 const r=uiGameAction(action==='toggle'
  ?{type:'setActive',buildingId:b.id,active:b.active===false}
  :{type:'setPriority',buildingId:b.id,priority:(b.priority||1)%3+1});
 if(!r.ok)return;
 message(buildingDefs[b.type].label+(action==='toggle'?(r.result.active?'已恢复生产':'已暂停生产'):'优先级调整为 '+r.result.priority));
 if(selected===b)refreshInspect(b);
 save();
}
const forestControls={cut:'forestCut',plant:'forestPlant'};
const forestSpeciesControls={oak:'forestOak',pine:'forestPine'};
function setSwitchState(button,checked){
 if(!button)return;
 button.classList.toggle('active',!!checked);
 button.setAttribute('aria-checked',String(!!checked));
}
function refreshForestInspect(b){
 const options=forestOptions(b),activeSpecies=b.plantSpecies||'oak';
 const speciesGroup=$('forestSpecies');
 for(const [species,id] of Object.entries(forestSpeciesControls)){
  const button=$(id);setRadioState(button,activeSpecies===species);
  button.disabled=!options.plant;
  const parts=typeof treeSpeciesTraitParts==='function'?treeSpeciesTraitParts(species):null;
  if(parts){
   const main=$(id+'Main'),meta=$(id+'Meta');
   if(main&&main.textContent!==parts.main)main.textContent=parts.main;
   if(meta&&meta.textContent!==parts.sub)meta.textContent=parts.sub;
   button.title=parts.title;
  }
 }
 if(speciesGroup){
  speciesGroup.classList.toggle('disabled',!options.plant);
  speciesGroup.setAttribute('aria-disabled',String(!options.plant));
 }
 for(const [key,id] of Object.entries(forestControls)){
  const button=$(id);setSwitchState(button,options[key]);
  const state=button.querySelector('small');
  if(state)state.textContent=options[key]?'已开启':'已关闭';
 }
 // 候选数放在分区标题的 tooltip 里，不再常驻两行小字；开关本身已显示开/关与禁用。
 const all=forestryCandidates(b,{cut:true,plant:true}),cutOnly=forestryCandidates(b,{cut:true,plant:false});
 const head=$('forestSubhead');
 if(head)head.title=`可采伐 ${cutOnly.cut.length} 棵 · 可种植 ${all.plant.length} 处 · 采伐与种植可分别开关`;
 if(speciesGroup)speciesGroup.title=options.plant?'选择补种树种':'种植已关闭，树种不可选';
}
function setForestOption(b,key,enabled){
 if(b?.type!=='lumber'||b.removed||(key!=='cut'&&key!=='plant'))return;
 b[forestControls[key]]=!!enabled;
 if(selected===b)refreshInspect(b);
 save();
 if($('pagePanel').classList.contains('open'))renderPage();
}
for(const [key,id] of Object.entries(forestControls))$(id).onclick=()=>{
 if(selected?.type==='lumber')uiGameAction({type:'setForestOption',buildingId:selected.id,key,enabled:!forestOptions(selected)[key]});
};
function setForestPlantSpecies(b,species){
 if(b?.type!=='lumber'||b.removed||!treeSpecies[species])return;
 b.plantSpecies=species;
 if(selected===b)refreshInspect(b);
 save();
 if($('pagePanel')?.classList.contains('open'))renderPage();
}
for(const [species,id] of Object.entries(forestSpeciesControls))$(id).onclick=()=>{
 const b=selected?.type==='lumber'?selected:null;
 if(b&&forestOptions(b).plant)uiGameAction({type:'setForestSpecies',buildingId:b.id,species});
};
const cropControls={barley:'cropBarley',beans:'cropBeans'};
function refreshCropInspect(b){
 const active=fieldCropId(b);
 for(const [cropId,id] of Object.entries(cropControls)){
  const button=$(id);setRadioState(button,active===cropId);
  const parts=typeof cropTraitParts==='function'?cropTraitParts(cropId):null;
  if(parts&&button){
   const main=$(id+'Main'),meta=$(id+'Meta'),label=button.querySelector('.speciesLabel small');
   if(main&&main.textContent!==parts.main)main.textContent=parts.main;
   if(meta&&meta.textContent!==parts.sub)meta.textContent=parts.sub;
   if(label&&label.textContent!==parts.use)label.textContent=parts.use;
   button.title=parts.title;
  }
 }
}
function setFieldCrop(b,cropId){
 if(!isField(b)||!cropDefinitions[cropId]||b.removed)return;
 b.crop=cropId;
 sharePlan(b);
 if(selected===b)refreshInspect(b);
 save();
 if($('pagePanel')?.classList.contains('open'))renderPage();
}
for(const [cropId,id] of Object.entries(cropControls))$(id).onclick=()=>{
 if(selected&&isField(selected))uiGameAction({type:'setFieldCrop',buildingId:selected.id,crop:cropId});
};
$('closeInspect').onclick=closeInspect;
$('inspectMore').onclick=()=>{
 const panel=$('inspectMorePanel'),open=panel.hidden;
 panel.hidden=!open;
 $('inspectMore').setAttribute('aria-expanded',String(open));
 if(open)panel.scrollIntoView({block:'nearest'});
};
for(const [mobile,original] of [['mobileInspectRotate','rotateInspect'],['mobileInspectRemove','openRemoval']]){
 $(mobile).onclick=()=>{
  hideInspectMore();
  const button=$(original);
  if(!button.hidden&&!button.disabled)button.click();
 };
}
$('rotateInspect').onclick=()=>{
 if(!selected||demolitionTarget)return;
 const b=selected,newRot=(b.rot+1)%4,cells=footprintCells(b.type,b.x,b.z,newRot);
 if(cells.some(t=>spaceCompatReason(buildingSpaceKind(b.type),t,b))||Math.max(...cells.map(t=>t.y))-Math.min(...cells.map(t=>t.y))>.42){
  message('无法旋转：新朝向会占用其他地块、道路、水域或坡度过大。');
  if(mobileHUD.matches)$('inspectNotice').textContent=$('status').textContent;
  return;
 }
 grid.forEach(t=>{if(t.build===b)t.build=null});
 b.rot=newRot;cells.forEach(t=>{t.build=b});invalidateWalkConnectivity('rotateBuilding');clearDropFootprint();
 b.mesh.rotation.y=b.rot*Math.PI/2;
 const [ox,oz]=meshOffset(b.type,b.rot),hy=heightAt(b.x+ox,b.z+oz);
 b.mesh.position.set(b.x+ox,hy,b.z+oz);
 Object.assign(b.mesh.userData,{ox,oz,rot:b.rot});
 if(b.site){b.site.rotation.y=b.rot*Math.PI/2;b.site.position.set(b.x+ox,hy+.035,b.z+oz)}
 shadowDirty=true;
 message('建筑朝向已旋转。');
 if(mobileHUD.matches)$('rotateInspect').textContent='旋转 90°（当前 '+b.rot*90+'°）';
};
function isDemolishCapacityHouse(b){return !!b&&b.type==='house'&&b.progress>=1&&b.active!==false}
function housingClosurePlan(b,{houseLoss=0,housingExcluded=[]}={}){
 if(!b||b.progress<1||!(b.type==='house'||b.type==='dorm'))return {ok:true,reason:''};
 if(familyEnabled())return familyRelocationPlan(new Set([...housingExcluded,b]));
 if(isDemolishCapacityHouse(b)&&popCap()-houseCapacity(b)-houseLoss<villagers.length)
  return {ok:false,reason:'这栋民居里还住着居民（先建好另一栋民居腾出容量）'};
 return {ok:true,reason:''};
}
function buildingDemolishWoodRefund(b){
 if(!b)return 0;
 return b.progress<1?(b.materialsDelivered||0):Math.floor((b.materialsDelivered||0)*.35);
}
function demolitionBlockReason(b,opts={}){
 if(!b)return '建筑不存在';
 if(b.type==='hall')return '议事厅不能拆除';
 const housing=housingClosurePlan(b,opts);if(!housing.ok)return housing.reason;
 if((b.type==='granary'||b.type==='barn')&&b.progress===1&&storedFood(b)+storedFlour(b)>1e-6)return b.type==='barn'?'仓库仍有库存':'粮仓仍有库存';
 return '';
}
function demolishGuardMessage(why){
 if(!why)return '';
 if(why==='议事厅不能拆除')return '';
 if(why==='这栋民居里还住着居民（先建好另一栋民居腾出容量）')return '无法拆除：'+why+'。';
 if(why==='仓库仍有库存')return '请先消耗本仓库库存，再拆除仓库。';
 if(why==='粮仓仍有库存')return '请先消耗本仓库存，再拆除粮仓。';
 return '无法拆除：'+why+'。';
}
// 建筑拆除核心：单座检查面板、批量规划拆除与 GameAPI 共用，不负责弹窗/刷新。
function demolishBuildingCore(b,opts={}){
 const why=demolitionBlockReason(b,opts);if(why)return {ok:false,reason:why};
 const housing=familyEnabled()&&(b.type==='house'||b.type==='dorm')&&b.progress>=1?housingClosurePlan(b,opts):null;
 if(housing&&!housing.ok)return {ok:false,reason:housing.reason};
 if(housing)applyFamilyRelocation(housing,b);
 if(b.type==='warehouse')industrialWarehouseOnDemolish(b);
 /* a finished house that still shelters settlers cannot be removed while it would leave population above the cap */
 if((b.type==='granary'||b.type==='barn')&&b.progress===1){
  // R5：barn 与粮仓同口径——有食物/原粮存量时禁止拆除，避免存量在拆除后超中央堆场上限或丢失。
  for(const v of villagers)if(v.lot?.store===b){
   delete v.lot.store;
   delete v.lot.reserved;
   if(v.state==='return'){v.path=[];v.routeRetryAt=0}
  }
 }
 if(b.type==='mill'&&b.millGrain>0){
  const l={id:groundLotId(),x:b.x,z:b.z,kind:'rawGrain',foodKind:'grain',amount:b.millGrain,since:gameTime};
  groundLots.push(l);
 }
 // 建筑内部缓存的主原料随拆除退回地面，不凭空消失。
 if(b.inputs)for(const key of Object.keys(b.inputs)){
  const amount=Math.max(0,Number(b.inputs[key])||0);
  if(!(amount>1e-8))continue;
  const lot={id:groundLotId(),x:b.x,z:b.z,kind:key,amount,since:gameTime};
  if(key==='flour')lot.foodKind='flour';
  groundLots.push(lot);
 }
 // 拆除会删除在途批次的 store/reserved，也可能把磨坊/建筑输入拆成新地面批；
 // 若恰好处于派工缓存作用域，必须在所有地面批次字段与数组增删完成后失效。
 industrialReservedIndexInvalidate();
 markDispatchDirty('demolishBuilding.groundLots');
 b.inputs={};
 // Release every villager bound to this building: builders, haulers and producers, and return wood still on their backs.
 for(const v of villagers){if(v.post===b)v.post=null;if(v.job===b){leaveStation(v);if(villagerUsesCart(v)){v.job=null;continue}woodPolicy.cancelDelivery(v);if(v.carry==='firewood'&&v.carryAmount>0)resources.firewood+=v.carryAmount;v.carry=null;v.carryAmount=0;if(v.cargo)v.cargo.visible=false;v.job=null;v.state='idle';v.path=[];v.wait=0;delete v.workCycleBasis}}
 const displacedHomes=(!housing&&b.type==='house'&&b.progress>=1)?villagers.filter(v=>v.homeHouseKey===houseKey(b)):[];for(const v of displacedHomes)v.homeHouseKey=null; // 先摘出被拆民居的床位归属，建筑移除后再改派
 const refund=buildingDemolishWoodRefund(b);
 resources.wood+=refund; // 未完工退已送达木材；已完工回收 35% 木材
 if(b.site){world.remove(b.site);b.site=null}
 world.remove(b.mesh);b.removed=true;b.active=false;shadowDirty=true;
 if(typeof markChannelNetworkDirty==='function'&&(b.type==='channel'||b.type==='well'||b.type==='waterwheel'))markChannelNetworkDirty('demolish:'+b.type);
 buildings=buildings.filter(q=>q!==b);markDispatchDirty('demolishBuilding.removed');grid.forEach(t=>{if(t.build===b)t.build=null});invalidateWalkConnectivity('demolishBuilding');if(isField(b)){
  for(const v of villagers)if(v.farmPost===b)v.farmPost=b.region?.find(t=>t!==b)||null;
  if(b.type==='plot')rebuildPlots();
 }
 if(displacedHomes.length)reassignDisplacedHomes(displacedHomes); // 容量守卫通过后，把被拆民居居民改派到剩余空床
 syncDrops();
 // 拆掉堵口建筑后刷新旧存档空间诊断，HUD 的“空间冲突”提示随拆除消失（没诊断过的世界不额外扫图）。
 if(typeof diagnoseWorldSpatialConflicts==='function'&&typeof worldSpatialDiagnostics==='object'&&worldSpatialDiagnostics&&worldSpatialDiagnostics.count)diagnoseWorldSpatialConflicts();
 return {ok:true,refund,id:b.id,type:b.type};
}
function demolishSelected(){
 if(!selected)return;
 const b=selected,r=demolishBuildingCore(b);
 if(!r.ok){const msg=demolishGuardMessage(r.reason);if(msg)message(msg);return}
 closeInspect();refreshHUD();message('建筑已拆除，回收了部分材料。')
}
// 世界生命周期（P0）：重置=同种子重新开始；新建世界=新种子/新地形。二者都清空当前存档再由启动阶段生成世界。
// keepChallenge 只用于“同一个世界”的重置/恢复；新建世界和切换世界永远以目标世界自己的存档为准，
// 不能把当前世界的五年挑战任务靠 URL 参数带到另一个世界（否则新世界会直接进入挑战、进不了自由经营）。
function worldBootQuery(seed,worldId,width,height,keepChallenge=false,terrainVersion=TERRAIN_VERSION){
 const parts=[];if(keepChallenge&&first30)parts.push('first30=1');
 parts.push('new=1','seed='+((seed>>>0)));
 const tv=validTerrainVersion(terrainVersion)??TERRAIN_VERSION;
 const base=tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_WIDTH;
 const ok=terrainSupportsDimensions(tv,width,height);
 const w=ok?width:base,h=ok?height:(tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_HEIGHT);
 if(tv===TERRAIN_VERSION_F4)parts.push('terrain=f4');
 const nonDefault=tv===TERRAIN_VERSION_F4||w!==WORLD_DEFAULT_WIDTH||h!==WORLD_DEFAULT_HEIGHT;
 if(nonDefault){parts.push('w='+w,'h='+h);}
 if(worldId)parts.push('world='+encodeURIComponent(worldId));
 return '?'+parts.join('&');
}
function freshWorldSeed(){
 const mixed=(((Date.now()&0x7fffffff)^Math.imul(++worldInstanceSeq,2654435761))>>>0);
 return mixed||1;
}
function startFreshWorld(seed,worldId=null,confirmedRecovery=false,width=null,height=null,terrainVersion=null){
 // 兼容恢复对话框的 startFreshWorld(seed, true)：第二个布尔参数表示“玩家已明确确认清理存档”。
 if(typeof worldId==='boolean'){confirmedRecovery=worldId;worldId=null;}
 if(persistenceLoading||(persistenceLoadBlocked&&!confirmedRecovery))return false;
 const tv=validTerrainVersion(terrainVersion)??validTerrainVersion(WORLD.terrainVersion)??TERRAIN_VERSION;
 const curW=WORLD.width||(tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_WIDTH),curH=WORLD.height||(tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_HEIGHT);
 const ok=terrainSupportsDimensions(tv,width,height);
 const w=ok?width:curW,h=ok?height:curH;
 try{localStorage.removeItem(saveSlot)}catch(e){reportPersistenceWriteError(e,"clear");return false;}
 resettingSave=true;
 location.search=worldBootQuery(seed,worldId,w,h,true,tv);
 return true;
}
function newWorld(seed,width=null,height=null,terrainVersion=null){
 if(resettingSave||persistenceLoading||persistenceLoadBlocked||persistenceWriteBlocked)return false;
 const s=seed==null?freshWorldSeed():parseWorldSeed(seed);
 if(s===null){message('世界种子必须是 0~4294967295 的整数。');return false;}
 const tv=terrainVersion==null?defaultTerrainVersion(width??WORLD_DEFAULT_WIDTH,height??WORLD_DEFAULT_HEIGHT):Number(terrainVersion);
 if(validTerrainVersion(tv)!==tv){message('地形生成版本不受支持。');return false;}
 const defSize=tv===TERRAIN_VERSION_F4?F4_DEFAULT_SIZE:WORLD_DEFAULT_WIDTH;
 const w=Number(width==null?defSize:width),h=Number(height==null?defSize:height);
 if(!terrainSupportsDimensions(tv,w,h)){message(terrainDimensionError(tv,w,h)+'。');return false;}
 // 新建世界前把当前世界最新快照写入归档槽（不先改写统一槽：若随后清槽失败，原档字节保持原样）。
 if(WORLD&&WORLD.id){
  try{
   const data=collectSaveData();
   localStorage.setItem(worldArchiveKey(WORLD.id),JSON.stringify(data));
   syncWorldSaveMeta(data);
  }catch(e){reportPersistenceWriteError(e,"archive");return false;}
 }
 // 先清空统一槽再登记新世界；若存储拒绝写入，当前世界原档保持不动。
 try{localStorage.removeItem(saveSlot)}catch(e){reportPersistenceWriteError(e,"clear");return false;}
 const store=readWorldStore();
 const id=makeWorldInstanceId(s);
 upsertWorldRecord(store,{id,seed:s,width:w,height:h,name:nextWorldName(store),materialVersion:2,frontierVersion:1,terrainVersion:tv,hasSave:false,
  updatedAt:Date.now(),savedAt:null,year:1,gameTime:0,population:0,buildings:0,challenge:false});
 store.activeId=id;
 writeWorldStore(store);
 resettingSave=true;
 location.search=worldBootQuery(s,id,w,h,false,tv);
 return s;
}
function requestResetCurrentWorld(){
 if(!confirm('确定清除当前世界存档并按当前世界种子重开？'))return false;
 return resetCurrentWorld();
}
function resetCurrentWorld(confirmedRecovery=false){
 if(persistenceLoading||(persistenceLoadBlocked&&!confirmedRecovery))return false;
 try{
  localStorage.removeItem(saveSlot);
  localStorage.removeItem(worldArchiveKey(WORLD.id));
 }catch(e){reportPersistenceWriteError(e,"clear");return false;}
 const store=readWorldStore();
 const existing=store.worlds.find(w=>w.id===WORLD.id);
 upsertWorldRecord(store,{
  id:WORLD.id,seed:WORLD.seed,width:WORLD.width,height:WORLD.height,materialVersion:MATERIAL_ECONOMY_VERSION,frontierVersion:FRONTIER_VERSION,terrainVersion:TERRAIN_VERSION,
  name:WORLD.name||existing?.name||nextWorldName(store),
  hasSave:false,updatedAt:Date.now(),savedAt:null,year:1,gameTime:0,population:0,buildings:0,challenge:false,
 });
 store.activeId=WORLD.id;
 writeWorldStore(store);
 resettingSave=true;
 location.search=worldBootQuery(WORLD.seed,WORLD.id,WORLD.width,WORLD.height,true,TERRAIN_VERSION);
 return true;
}
function switchWorld(id){
 if(!id||id===WORLD.id)return false;
 if(persistenceLoading||persistenceLoadBlocked)return false;
 const store=readWorldStore();
 const target=store.worlds.find(w=>w.id===id);
 if(!target)return false;
 if(!save()){message('当前世界保存失败，未切换世界。');return false;}
 try{
  const currentRaw=localStorage.getItem(saveSlot);
  if(currentRaw!=null)localStorage.setItem(worldArchiveKey(WORLD.id),currentRaw);
  const targetRaw=localStorage.getItem(worldArchiveKey(id));
  if(targetRaw!=null)localStorage.setItem(saveSlot,targetRaw);
  else localStorage.removeItem(saveSlot);
 }catch(e){reportPersistenceWriteError(e,"switch");return false;}
 store.activeId=id;
 writeWorldStore(store);
 resettingSave=true;
 if(typeof location.reload==='function')location.reload();
 else location.search=worldBootQuery(target.seed,id);
 return true;
}
function deleteWorld(id){
 if(!id||id===WORLD.id)return false;
 if(persistenceLoading||persistenceLoadBlocked)return false;
 const store=readWorldStore();
 const idx=store.worlds.findIndex(w=>w.id===id);
 if(idx<0)return false;
 store.worlds.splice(idx,1);
 writeWorldStore(store);
 try{localStorage.removeItem(worldArchiveKey(id))}catch(e){}
 return true;
}
document.querySelectorAll('[data-build]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.build)));$('rotate').onclick=rotatePreview;$('speed').onclick=()=>{gameSpeed=gameSpeed===1?2:gameSpeed===2?3:1;$('speed').textContent=`▶ ×${gameSpeed}`};
// exp/hotkeys-batch：桌面快捷键（实验原型）。数字/0 按 buildbar 顺序切模式，Space 暂停/继续，R 旋转，H 总览，F 定位所选。
let lastSpeedForPause=1;
document.querySelectorAll('#buildbar [data-build]').forEach((b,i)=>{if(i<=9)b.title=(b.title?b.title+' · ':'')+'快捷键 '+(i===9?'0':String(i+1));});
window.addEventListener('keydown',ev=>{
 if(persistenceLoadBlocked)return;
 if(ev.repeat||ev.ctrlKey||ev.metaKey||ev.altKey)return;
 const tag=(ev.target&&ev.target.tagName||'').toLowerCase();
 if(tag==='input'||tag==='textarea'||ev.target&&ev.target.isContentEditable)return;
 if(ev.key===' '){ev.preventDefault();
  if(gameSpeed===0)gameSpeed=lastSpeedForPause||1;else{lastSpeedForPause=gameSpeed;gameSpeed=0;}
  $('speed').textContent=gameSpeed===0?'⏸ 已暂停':`▶ ×${gameSpeed}`;return;}
 if(/^[0-9]$/.test(ev.key)){
  const btns=[...document.querySelectorAll('#buildbar [data-build]')].filter(b=>!b.hidden);
  const idx=ev.key==='0'?9:Number(ev.key)-1;
  if(btns[idx]){if(typeof closePage==='function')closePage();setMode(btns[idx].dataset.build);}
  return;}
 const k=ev.key.toLowerCase();
 if(k==='r'){$('rotate').click();}
 else if(k==='h'){document.querySelector('[data-page="overview"]')?.click();}
 else if(k==='f'&&selected){inspect(selected);controls.target.set(selected.x,0,selected.z);}
});
