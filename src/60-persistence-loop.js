// Save compact simulation state; the scene is reconstructed from data on reload.
let resettingSave=false,persistenceLoading=false,persistenceWriteBlocked=false;
let persistenceLastSavedAt=null,persistenceWriteError=null,persistenceWriteOperation=null,persistenceLoadError=null;
function refreshPersistenceStatus(){
 const status=$('saveStatus'),retry=$('saveRetry');
 const last=persistenceLastSavedAt==null?'尚无成功保存':new Date(persistenceLastSavedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
 const msg=persistenceWriteBlocked?'读取失败 · 自动保存已暂停 · 请重新加载':persistenceWriteError?(persistenceWriteOperation==='clear'?'清除存档失败 · 未重开 · '+last:'保存失败 · 进度仅在内存 · '+last):(persistenceLastSavedAt==null?'等待自动保存':'已保存 '+last);
 if(status.textContent!==msg)status.textContent=msg;
 status.dataset.state=persistenceWriteBlocked||persistenceWriteError?'error':'ok';
 status.title=persistenceWriteBlocked?(persistenceLoadError||'请重新加载原始存档'):(persistenceWriteError||'每 5 秒自动保存');
 retry.textContent=persistenceWriteBlocked?'重新加载':'重试保存';
 retry.hidden=persistenceLoadBlocked||(!persistenceWriteBlocked&&(!persistenceWriteError||persistenceWriteOperation==='clear'));
}
function reportPersistenceWriteError(error,operation="save"){
 persistenceWriteOperation=operation;persistenceWriteError=String(error?.message||error);
 console.warn(operation==='clear'?'清除存档失败':'存档保存失败',error);
 refreshPersistenceStatus();
}
function failPersistenceLoad(error){
 persistenceLoading=false;persistenceLoadBlocked=true;persistenceWriteBlocked=true;lessonPaused=true;
 persistenceLoadError=String(error?.message||error);
 console.warn('存档读取失败',error);
 window.__frostReady=false;
 document.body.dataset.persistenceBlocked='1';
 // 前面模块已绑定输入；隔离除恢复对话框外的整个场景和 HUD。
 const box=$('loading');
 for(const el of document.body.children)if(el!==box&&el.tagName!=='SCRIPT')el.inert=true;
 box.classList.remove('hide');box.textContent='';box.setAttribute('role','alertdialog');
 box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','loadFailureTitle');
 const panel=document.createElement('div');panel.className='saveRecovery';
 const title=document.createElement('h2');title.id='loadFailureTitle';title.textContent='存档加载失败，游戏已暂停';panel.appendChild(title);
 const detail=document.createElement('p');detail.textContent=persistenceLoadError;panel.appendChild(detail);
 const note=document.createElement('p');note.textContent='原存档未覆盖。请重试加载，或先下载原档再明确重建世界。';panel.appendChild(note);
 function action(id,label,fn){
  const b=document.createElement('button');b.id=id;b.textContent=label;b.onclick=fn;panel.appendChild(b);
 }
 action('loadRetry','保留存档并重试',()=>{
  // 避免误入 new=1 的链接重复触发同一个保留原档错误。
  if(WORLD_BOOT.fresh){
   const kept=String(location.search||'').replace(/^\?/,'').split('&').filter(p=>p&&p!=='new'&&p!=='new=1');
   history.replaceState(null,'',(location.pathname||'')+(kept.length?'?'+kept.join('&'):'')+(location.hash||''));
  }
  location.reload();
 });
 action('loadExport','下载原始存档',()=>{
  try{
   const raw=localStorage.getItem(bootSaveSlot);
   if(raw===null){note.textContent='没有可读取的原档，未修改存档。';return;}
   const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
   const a=document.createElement('a');a.href=url;a.download='frosthold-save-backup.json';a.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
   note.textContent='已请求下载原档，存档未删除。';
  }catch(e){note.textContent='读取原档失败，未修改存档：'+String(e?.message||e);}
 });
 action('loadReset','明确清除统一存档并重开',()=>{
  if(confirm('此操作将清除当前唯一的统一世界存档。请确认已备份需要保留的原档，仍要重开？')&&!startFreshWorld(WORLD.seed,true))
   note.textContent='无法清除存档，未重开。请检查浏览器存储权限。';
 });
 box.appendChild(panel);
 return false;
}
function restoreForestOptions(b){
 if(b.type!=='lumber')return {};
 // 旧档只有 forestMode（0 采伐 / 1 种植园 / 2 轮伐）；新档直接存两个开关，缺省按场景默认补种策略。
 if(b.forestPlant===undefined&&b.forestMode!==undefined)return {forestCut:b.forestCut??(b.forestMode!==1),forestPlant:b.forestPlant??(b.forestMode===1||b.forestMode===2)};
 const out={forestCut:b.forestCut??true,forestPlant:b.forestPlant??SCENARIO.policies.forestry.defaultPlant};
 if(Number.isFinite(b.forestCutTokens))out.forestCutTokens=Math.max(0,Math.min(10,b.forestCutTokens));
 if(Number.isFinite(b.forestCutClock))out.forestCutClock=b.forestCutClock;
 return out;
}
function sparseTrafficList(arr){
 const out=[];
 for(let k=0;k<arr.length;k++)if(arr[k])out.push([k,arr[k]]);
 return out;
}
function collectSaveData(){
 if(typeof p2.familySerialize==='function')p2.familySerialize();
 if(typeof p2.peopleSync==='function')p2.peopleSync();
 const productionCycles=villagers.map(captureProductionCycle);
 return {...(productionCycles.some(Boolean)?{productionCycles}:{}),world:{id:WORLD.id,name:WORLD.name||null,seed:WORLD.seed,width:WORLD.width,height:WORLD.height,materialVersion:MATERIAL_ECONOMY_VERSION,frontierVersion:FRONTIER_VERSION,terrainVersion:TERRAIN_VERSION,...(TERRAIN_VERSION===TERRAIN_VERSION_F4?{territories:ownedTerritories()}:{})},rngState:seed>>>0,buildingIdSeq,cropBatchSeq,groundLotSeq,roleCaps,lastFarmCapCheck,tutorial:typeof tutorialSnapshot==='function'?tutorialSnapshot():undefined,challenge:lesson||undefined,features:{wildlife:typeof wildlifeEnabled==='function'?!!wildlifeEnabled():false},watchTierVersion:2,savedAt:Date.now(),groundLots:groundLots.map(({worker,store,reserved,mill,dest,...lot})=>({...lot,millId:mill?mill.id:undefined,destId:dest?dest.id:undefined,destType:dest?dest.type:undefined,...(store&&store.type==='warehouse'&&!dest&&!mill?{storeId:store.id,reserved:Math.max(0,Number(reserved)||0)}:reserved!==undefined?{reserved:Math.max(0,Number(reserved)||0)}:{})})),workOptions,posts:workOptions.posts?villagers.map(v=>v.post?[v.post.x,v.post.z]:null):undefined,farmPosts:villagers.map(v=>v.farmPost?[v.farmPost.x,v.farmPost.z]:null),readyTimes:villagers.map(v=>v.readyAt||0),resources,deliveries,seasonIndex,year,seasonTime,gameTime,popTimer,population:villagers.length,homeHouses:villagers.map(v=>v.homeHouseKey||null),buildings:buildings.map(({id,type,x,z,rot,forestCut,forestPlant,plantSpecies,forestCutTokens,forestCutClock,sown,sownYears,frostLoss,manual,progress,active,priority,staffLimit,stopAt,fallow,crop,soilState,soilYear,materialsRequired,materialsDelivered,materialsInTransit,stage,obstacleIndex,obstacles,clearedWood,clearedStone,millGrain,inputs,foodStock,flourStock,occupants,variant,upgradeProgress,hideRecovery,frontierCamp,storage,accept})=>({id,type,x,z,rot,forestCut,forestPlant,plantSpecies,forestCutTokens,forestCutClock,sown,sownYears,frostLoss,manual,progress,active,priority,staffLimit,stopAt,fallow,crop,soilState,soilYear,materialsRequired,materialsDelivered,materialsInTransit,stage,obstacleIndex,obstacles:obstacles?.map(o=>({kind:o.kind,id:o.id,progress:o.progress})),clearedWood,clearedStone,millGrain,inputs:inputs&&typeof inputs==='object'?{...inputs}:{},foodStock,flourStock,occupants,variant,upgradeProgress,hideRecovery,frontierCamp,storage:type==='warehouse'?industrialWarehouseSnapshot({type:'warehouse',storage,accept}):undefined,accept:type==='warehouse'?industrialWarehouseAcceptSnapshot({type:'warehouse',storage,accept}):undefined})),roads:grid.filter(t=>t.road).map(t=>[t.x,t.z]),...(grid.some(t=>t.roadStone)?{stoneRoads:grid.filter(t=>t.roadStone).map(t=>[t.x,t.z])}:{}),roadPaidWood:grid.filter(t=>t.road).map(t=>[t.z*GRID_W+t.x,t.roadPaidWood??0]),bridges:grid.filter(t=>t.bridge).map(t=>[t.x,t.z]),...(roadJobs.length?{roadJobs:roadJobs.map(j=>({x:j.x,z:j.z,progress:j.progress||0,workTime:j.workTime||(j.stone?2.5:j.bridge?3:1.5),...(j.stone?{stone:true}:{}),...(j.upgrade?{upgrade:true}:{}),paidWood:j.stone?0:j.paidWood}))}:{}),trees:serializeTreeRecords(),treeIdSeq,herds:serializeHerds(),herdIdSeq,wildlifeLedger:{...wildlifeLedger},clearedRock:[...clearedRock],rockRemaining:grid.filter(t=>t.type==='rock'&&t.rockRemaining<t.rockInitial).map(t=>[t.z*GRID_W+t.x,t.rockRemaining]),excavations:excavations.map(q=>({key:q.key,progress:q.progress,workTime:q.workTime,trees:q.trees?.slice()})),...(trafficCounts.some(Boolean)?{traffic:sparseTrafficList(trafficCounts)}:{}),...(trafficLoaded.some(Boolean)?{trafficLoaded:sparseTrafficList(trafficLoaded)}:{})};
}
function save(){
 if(resettingSave||persistenceLoading||persistenceLoadBlocked||persistenceWriteBlocked)return false;
 try{
  const data=collectSaveData();
  localStorage.setItem(saveSlot,JSON.stringify(data));
  if(typeof syncWorldSaveMeta==='function')syncWorldSaveMeta(data);
  persistenceLastSavedAt=data.savedAt;persistenceWriteError=null;persistenceWriteOperation=null;
  refreshPersistenceStatus();return true;
 }catch(e){reportPersistenceWriteError(e);return false;}
}
function loadOnce(rawOverride=null){invalidateMineRockCache();
 let savedStoneRoadKeys=new Set();
 let d=null,normalizedBuildings=null,restoredBuildingIdSeq=0,restoredCropBatchSeq=0,restoredGroundLotSeq=0,normalizedLots=null,normalizedTrees=null,restoredTreeSeq=0,normalizedHerds=null,restoredHerdSeq=0,restoredWildlifeLedger=null,savedWildlifeFlag=null,savedPopulation=5,hasNativeRoster=false;
 // 阶段 1（只解析/迁移/预验证，不写任何游戏状态）：失败直接拒绝整次加载。
 try{
  const overrideIsObject=rawOverride!=null&&typeof rawOverride==='object';
  let rawSave=rawOverride!=null?rawOverride:localStorage.getItem(saveSlot);
  // 旧挑战存档只在统一槽为空时只读载入；下一步保存会写入统一槽，旧槽原样保留。
  if(rawSave==null&&rawOverride==null&&WORLD_BOOT.fromLegacy)rawSave=localStorage.getItem(LEGACY_CHALLENGE_SLOT);
  // An address bar query alone cannot authorize deleting any existing save.
  if(rawOverride==null&&rawSave!==null&&WORLD_BOOT.fresh&&!freshBootConsumed)throw new Error('新世界链接不能覆盖已有存档');
  d=parseStoredWorld(rawSave);
  if(overrideIsObject&&d===rawSave){/* 解析对象直接复用；下面预验证/恢复会修改 d，调用方必须传独立副本 */}
  const mismatch=d&&worldIdentityMismatch(d,WORLD);
  if(mismatch)throw new Error(mismatch.error);
  if(d&&strictFrontierEnabled()){
   if(typeof d.resources.frontierCampUsed!=='boolean')throw new Error('存档初营地资格无效');
   const camps=d.buildings.filter(b=>b.frontierCamp===true);
   if(d.buildings.some(b=>b.frontierCamp!==undefined&&b.frontierCamp!==true)||camps.length>1||camps.some(b=>b.type!=='gather'||b.materialsRequired!==0||b.materialsDelivered!==0||b.materialsInTransit!==0)||camps.length&&!d.resources.frontierCampUsed)throw new Error('存档初营地身份或材料不一致');
  }else if(d&&d.buildings.some(b=>b.frontierCamp===true))throw new Error('历史世界不能携带初营地身份');
  savedStoneRoadKeys=new Set();
  if(d&&d.stoneRoads!==undefined){
   if(!Array.isArray(d.stoneRoads))throw new Error('石路存档字段无效');
   const savedRoadSet=new Set((d.roads||[]).filter(x=>Array.isArray(x)).map(([x,z])=>z*GRID_W+x));
   for(const pair of d.stoneRoads){
    if(!Array.isArray(pair)||pair.length!==2)throw new Error('石路坐标无效');
    const [x,z]=pair;
    if(!Number.isInteger(x)||!Number.isInteger(z)||x<0||z<0||x>=GRID_W||z>=GRID_H)throw new Error('石路坐标无效');
    const k=z*GRID_W+x,t=grid[k];
    if(!t||t.type==='water'||!savedRoadSet.has(k)||savedStoneRoadKeys.has(k))throw new Error('石路必须位于已建成陆地道路');
    savedStoneRoadKeys.add(k);
   }
  }
  if(d){
   for(const key of ['traffic','trafficLoaded']){
    if(d[key]===undefined)continue;
    if(!Array.isArray(d[key]))throw new Error('交通流量存档字段无效');
    const seen=new Set();
    for(const pair of d[key]){
     if(!Array.isArray(pair)||pair.length!==2)throw new Error('交通流量记录无效');
     const [k,n]=pair;
     if(!Number.isInteger(k)||k<0||k>=grid.length||seen.has(k)||!Number.isSafeInteger(n)||n<=0)throw new Error('交通流量记录无效');
     seen.add(k);
    }
   }
  }
  if(d){
   if(d.resources.millReadyAt!=null)throw new Error('新材料世界不能携带旧水磨退款标记');
   const remaining=d.rockRemaining;
   if(!Array.isArray(remaining))throw new Error('新材料存档缺少地表石状态');
   const keys=new Set(),cleared=new Set(d.clearedRock||[]);
   for(const pair of remaining){
    if(!Array.isArray(pair)||pair.length!==2)throw new Error('地表石状态无效');
    const [k,n]=pair,t=grid[k];
    if(!Number.isInteger(k)||!t?.rockInitial||keys.has(k)||cleared.has(k)||!Number.isInteger(n)||n<1||n>=t.rockInitial)throw new Error('地表石剩余量无效');
    keys.add(k);
   }
   for(const k of cleared)if(!Number.isInteger(k)||!grid[k]?.rockInitial)throw new Error('地表石清除身份无效');
   const roadKeys=new Set((d.roads||[]).map(([x,z])=>z*GRID_W+x));
   const paid=new Set();
   if(!Array.isArray(d.roadPaidWood))throw new Error('新材料存档缺少道路实付价');
   for(const pair of d.roadPaidWood){
    if(!Array.isArray(pair)||pair.length!==2)throw new Error('道路实付价无效');
    const [k,n]=pair;
    if(!Number.isInteger(k)||!grid[k]||!roadKeys.has(k)||paid.has(k)||!Number.isInteger(n)||n<0||n>(savedStoneRoadKeys.has(k)?0:roadTileCost(grid[k])))throw new Error('道路实付价无效');
    paid.add(k);
   }
   if(paid.size!==roadKeys.size)throw new Error('道路实付价不完整');
   const pendingRoads=new Set();
   for(const j of d.roadJobs||[]){
    const k=j.z*GRID_W+j.x,t=grid[k];
    if(!Number.isInteger(j.x)||!Number.isInteger(j.z)||j.x<0||j.x>=GRID_W||j.z<0||j.z>=GRID_H||!t||pendingRoads.has(k)||(j.stone!==undefined&&typeof j.stone!=='boolean')||(j.upgrade!==undefined&&typeof j.upgrade!=='boolean'))throw new Error('在建道路实付价无效');
    if(j.upgrade===true){
     if(j.stone!==true||!roadKeys.has(k)||savedStoneRoadKeys.has(k)||t.type==='water'||t.bridge||j.paidWood!==0)throw new Error('升级道路任务无效');
    }else if(roadKeys.has(k)||(j.stone===true?(t.type==='water'||j.paidWood!==0):j.paidWood!==roadTileCost(t)))throw new Error('在建道路实付价无效');
    pendingRoads.add(k);
   }
  }
  if(d){
   // Bound untrusted allocation by a loose physical maximum: one maximum-size
   // household per map cell, plus the hall. This is not a simulation growth cap.
   const populationBound=HALL_BEDS+grid.length*Math.max(buildingDefs.house.beds,buildingDefs.stoneHouse.beds,FAMILY_DORM_CAP);
   if(d.population!==undefined){
    savedPopulation=d.population;
    if(!Number.isSafeInteger(savedPopulation)||savedPopulation<0||savedPopulation>populationBound)throw new Error('存档人口数无效');
    const hasReady=Array.isArray(d.readyTimes),hasFarmPosts=Array.isArray(d.farmPosts);
    hasNativeRoster=hasReady&&hasFarmPosts&&d.readyTimes.length===savedPopulation&&d.farmPosts.length===savedPopulation;
    // Older saves lack one or more per-person arrays. Preserve their bounded
    // scalar migration. A complete modern save may infer malformed home
    // assignments independently, but its roster arrays must agree in length.
    if(hasReady&&hasFarmPosts&&Array.isArray(d.homeHouses)&&!hasNativeRoster)throw new Error('存档人口与居民记录不一致');
   }
   // 场景功能开关随本局存档恢复：明确保存的 wildlife 优先；旧档有鹿群但无 features 时推断启用。
   const fw=d.features&&typeof d.features.wildlife==='boolean'?d.features.wildlife:null;
   savedWildlifeFlag=fw??(Array.isArray(d.herds)&&d.herds.length>0);
   // R10 旧档坐标迁移：预验证阶段在存档副本上把 resources.stoneHouseKeys 折算成建筑 variant。
   if(d.resources&&Array.isArray(d.resources.stoneHouseKeys)&&d.resources.stoneHouseKeys.length){
    const stoneKeys=new Set(d.resources.stoneHouseKeys);
    for(const sb of (d.buildings||[])){
     if(sb&&sb.type==='house'&&!sb.variant&&stoneKeys.has(`${sb.x},${sb.z}`))sb.variant='stone';
    }
   }
   // 旧哨塔时代没有 watchTierVersion：当时唯一哨塔已付 9 木 + 5 石，实质是现在的石基哨塔；迁移不得降级成木塔。
   if(d.watchTierVersion!==2){
    for(const sb of (d.buildings||[])){
     if(sb&&sb.type==='watch'&&!sb.variant)sb.variant='stone';
    }
   }
   normalizedBuildings=ensureUniqueBuildingIds((d.buildings||[]).flatMap(migrateField).map(normalizeSavedBuilding));
   if(!buildingIdsUnique(normalizedBuildings))throw new Error('建筑 ID 归一化失败');
   restoredBuildingIdSeq=Math.max(Number.isFinite(d.buildingIdSeq)?d.buildingIdSeq:0,...normalizedBuildings.map(b=>Number.isFinite(b.id)?b.id:0));
   const maxCropBatch=ensureUniqueCropBatchIds(normalizedBuildings);
   if(!cropBatchIdsUnique(normalizedBuildings))throw new Error('作物批次 ID 归一化失败');
   restoredCropBatchSeq=Math.max(Number.isSafeInteger(d.cropBatchSeq)&&d.cropBatchSeq>=0?d.cropBatchSeq:0,maxCropBatch);
    // Native cursor is durable even after all batches were delivered. Old
    // files without it derive a deterministic lower bound from live IDs.
    normalizedLots=d.groundLots||d.grainLots?.map(l=>({...l,kind:'food',foodKind:'grain',source:'farm'}))||[];
    if(!Array.isArray(normalizedLots))throw new Error('地面批次列表无效');
    restoredGroundLotSeq=Number.isSafeInteger(d.groundLotSeq)&&d.groundLotSeq>=0?d.groundLotSeq:0;
    const lotIds=new Set();
    for(const lot of normalizedLots){
     if(!lot||typeof lot!=='object')throw new Error('地面批次无效');
     if(!Number.isFinite(lot.amount)||lot.amount<=0)throw new Error('地面批次数量无效');
     if(!Number.isSafeInteger(lot.id)||lot.id<=0)continue;
     if(lotIds.has(lot.id))throw new Error('地面批次 ID 重复');
     lotIds.add(lot.id);restoredGroundLotSeq=Math.max(restoredGroundLotSeq,lot.id);
    }
    for(const lot of normalizedLots)if(!Number.isSafeInteger(lot.id)||lot.id<=0){
     if(restoredGroundLotSeq>=Number.MAX_SAFE_INTEGER)throw new Error('地面批次 ID 游标溢出');
     lot.id=++restoredGroundLotSeq;
    }
   if(Array.isArray(d.trees)){
    if(d.trees.length>treeCapacity)throw new Error('树木记录超出渲染容量');
    const treeSeen=new Set();normalizedTrees=[];
    for(const raw of d.trees.slice().sort((a,b)=>(a?.id??0)-(b?.id??0))){
     if(!raw||!Number.isSafeInteger(raw.id)||raw.id<0||treeSeen.has(raw.id)||raw.id!==normalizedTrees.length)throw new Error('树木 ID 归一化失败');
     if(!Number.isSafeInteger(raw.cell)||!grid[raw.cell])throw new Error('树木地形格无效');
     treeSeen.add(raw.id);
     const cell=grid[raw.cell];
     normalizedTrees.push({id:raw.id,species:treeSpecies[raw.species]?raw.species:'oak',cell:raw.cell,
      x:Number.isFinite(raw.x)?raw.x:cell.wx,z:Number.isFinite(raw.z)?raw.z:cell.wz,s:Number.isFinite(raw.s)?raw.s:.96,
      ageSeasons:Number.isFinite(raw.ageSeasons)?raw.ageSeasons:0,health:Number.isFinite(raw.health)?raw.health:1,
      state:['mature','sapling','stump','removed'].includes(raw.state)?raw.state:'mature',
      growLeft:Number.isFinite(raw.growLeft)?raw.growLeft:0,planted:!!raw.planted,rot:0});
    }
    // IDs above were validated as dense and stable; preserve every real
    // record without admitting nonexistent gaps from an obsolete cursor.
    restoredTreeSeq=normalizedTrees.length;
   }
   if(Array.isArray(d.herds)){
    const herdSeen=new Set();normalizedHerds=[];
    for(const raw of d.herds.slice().sort((a,b)=>(a?.id??0)-(b?.id??0))){
     if(!raw||!Number.isInteger(raw.id)||raw.id<0||herdSeen.has(raw.id))throw new Error('鹿群 ID 归一化失败');
     if(!herdSpecies[raw.species]||!Array.isArray(raw.habitatCellKeys)||raw.habitatCellKeys.some(k=>!Number.isInteger(k)||!grid[k]))throw new Error('鹿群区域无效');
     herdSeen.add(raw.id);
     const pop=Math.max(0,Math.floor(Number.isFinite(raw.population)?raw.population:0));
     const jus=Math.max(0,Math.min(pop,Math.floor(Number.isFinite(raw.juveniles)?raw.juveniles:0)));
     let adults=Math.max(0,Math.min(pop-jus,Math.floor(Number.isFinite(raw.adults)?raw.adults:pop-jus)));
     adults+=Math.max(0,pop-adults-jus);
     if(adults+jus!==pop)throw new Error('鹿群人口拆分不一致');
     normalizedHerds.push({id:raw.id,species:raw.species,habitatCellKeys:raw.habitatCellKeys.slice(),population:pop,
      adults,juveniles:jus,
      foodReserve:Number.isFinite(raw.foodReserve)?raw.foodReserve:0,health:Number.isFinite(raw.health)?raw.health:1,
      lastUpdatedSeason:Number.isFinite(raw.lastUpdatedSeason)?raw.lastUpdatedSeason:-1});
    }
    restoredHerdSeq=Math.max(Number.isFinite(d.herdIdSeq)?d.herdIdSeq:0,normalizedHerds.reduce((m,h)=>Math.max(m,h.id+1),0));
    if(d.wildlifeLedger&&typeof d.wildlifeLedger==='object')restoredWildlifeLedger={births:Number(d.wildlifeLedger.births)||0,deaths:Number(d.wildlifeLedger.deaths)||0,harvests:Number(d.wildlifeLedger.harvests)||0};
    if(Number.isFinite(d.wildlifeLedger?.initialPopulation))restoredWildlifeLedger.initialPopulation=d.wildlifeLedger.initialPopulation;
    if(restoredWildlifeLedger){
     const sum=normalizedHerds.reduce((n,h)=>n+h.population,0);
     if(!Number.isFinite(restoredWildlifeLedger.initialPopulation))restoredWildlifeLedger.initialPopulation=sum-restoredWildlifeLedger.births+restoredWildlifeLedger.deaths-restoredWildlifeLedger.harvests;
     if(restoredWildlifeLedger.initialPopulation+restoredWildlifeLedger.births-restoredWildlifeLedger.deaths-restoredWildlifeLedger.harvests!==sum)throw new Error('鹿群账本不平');
    }
   }
   if(d.resources){d.resources={...d.resources};delete d.resources.stoneHouseKeys;}
  }
 }catch(e){persistenceLoadError=String(e?.message||e);console.warn('存档读取失败',e);return false;}
 if(!d){if(!strictFrontierEnabled()){clearStarterBuffer();seedStarterRoads();}if(typeof ensureWildlife==='function')ensureWildlife();if(typeof worldSpatialDiagnostics==='object')worldSpatialDiagnostics={count:0,items:[],truncated:false,checkedAt:null};if(rawOverride==null)persistenceLastSavedAt=null;return true;}
 // 阶段 2：预验证通过后再正式恢复；恢复中途失败也中止，不进入后续人口/家庭收尾。
 try{
  if(d.world&&typeof d.world==='object'){
   if(typeof d.world.id==='string'&&d.world.id)WORLD.id=d.world.id;
   if(typeof d.world.name==='string'&&d.world.name)WORLD.name=d.world.name;
   if(Number.isInteger(d.world.seed))WORLD.seed=d.world.seed>>>0;
   if(Number.isInteger(d.world.width))WORLD.width=d.world.width;
   if(Number.isInteger(d.world.height))WORLD.height=d.world.height;
   if(Number.isInteger(d.world.terrainVersion))WORLD.terrainVersion=d.world.terrainVersion;
  }
  if(TERRAIN_VERSION===TERRAIN_VERSION_F4)setF4OwnedTerritories(d.world&&Array.isArray(d.world.territories)?d.world.territories:null);
  if(Number.isInteger(d.rngState))seed=d.rngState>>>0;
  if(savedWildlifeFlag!==null)SCENARIO.features.wildlife=savedWildlifeFlag;
  buildingIdSeq=restoredBuildingIdSeq;cropBatchSeq=restoredCropBatchSeq;groundLotSeq=restoredGroundLotSeq;
  if(d.tutorial&&typeof d.tutorial==='object'&&typeof tutorialApplySaved==='function')tutorialApplySaved(d.tutorial);
  // 挑战任务是世界存档上的可选对象：新档写 challenge，旧档回退读 lesson；解除任务后存档不再带任务。
  const savedChallenge=d.challenge&&typeof d.challenge==='object'?d.challenge:(d.lesson&&typeof d.lesson==='object'?d.lesson:null);
  if(savedChallenge){if(lesson)detachChallengeTask();attachChallengeTask(savedChallenge);}
  else if(lesson)detachChallengeTask();
 groundLots.splice(0,groundLots.length,...normalizedLots);industrialReservedIndexInvalidate();markDispatchDirty('loadGroundLots.replace');workOptions.posts=SCENARIO.policies.labor.fixedPosts&&d.workOptions?.posts===true;workOptions.haul=d.workOptions?.haul!==false;workOptions.crops=d.workOptions?.crops!==false;workOptions.move=d.workOptions?.move===true;workOptions.grid=d.workOptions?.grid!==false;if(typeof p2.familyLoadBegin==='function')p2.familyLoadBegin();roleCaps=d.roleCaps||{};resources=d.resources||resources;if(typeof foodLedgerNormalize==='function')foodLedgerNormalize(resources);
 pendingHomeHouses=Array.isArray(d.homeHouses)?d.homeHouses:null;
 // 老档缺失或非法石料字段按零处理；已有合法库存与历史退款保留。
 if(!Number.isFinite(resources.stone)||resources.stone<0)resources.stone=0;
 if(resources.millReadyAt!=null){
  resources.wood+=20;resources.stone+=8;
  delete resources.millReadyAt;delete resources.millOn;
 }
 if(resources.firewood==null)resources.firewood=30;for(const savedSite of normalizedBuildings)resources.wood+=(savedSite.materialsInTransit||0);deliveries=d.deliveries||deliveries;if(deliveries.firewood==null)deliveries.firewood=0;popTimer=d.popTimer??12;
 // 现有存档的空种群是已保存事实，不允许因加载或 URL 补出新鹿。
 restoreHerds(normalizedHerds||[],restoredHerdSeq,restoredWildlifeLedger);
 if(normalizedTrees){
  restoreTreeRecords(normalizedTrees,restoredTreeSeq);
 }else{
  stumps.clear();saplings.clear();
  for(const id of removedForest)drawRegrowth(id,0);
  removedForest.clear();restorePlantedTreeSlots(d.plantedTrees);
  (d.removedForest||[]).forEach(i=>{if(Number.isInteger(i)&&i>=0&&i<treePositions.length){removedForest.add(i);const rec=treeRecord(i);if(rec)rec.state='removed';dummy.position.set(0,-100,0);dummy.scale.set(0,0,0);dummy.updateMatrix();const slot=rec?rec.renderSlot:i;treeInst.setMatrixAt(slot,dummy.matrix);trunkInst.setMatrixAt(slot,dummy.matrix)}});treeInst.instanceMatrix.needsUpdate=true;trunkInst.instanceMatrix.needsUpdate=true;
  for(const id of d.stumps||[])if(removedForest.has(id)){stumps.add(id);const rec=treeRecord(id);if(rec)rec.state='stump'}
  for(const [id,left] of d.saplings||[])if(removedForest.has(id)){saplings.set(id,left);const rec=treeRecord(id);if(rec){rec.state='sapling';rec.growLeft=left}drawRegrowth(id,left)}
 }
 // 同一进程内读档/分支回档：先恢复初始岩石与清空挖掘任务，再按存档重放已清除/进行中的项。
 // 否则后续分支清掉的岩石或开凿任务会泄漏到更早的存档/快照。
 invalidateWalkConnectivity('loadReset');
 if(typeof clearedRock!=='undefined'&&typeof setBoulderProgress==='function'){
  clearedRock.clear();
  for(const t of grid)if(t&&t.boulderIndices&&t.boulderIndices.length){t.type='rock';t.rockRemaining=t.rockInitial;setBoulderProgress(t,0)}
 }
 if(typeof excavations!=='undefined'){
  for(const q of excavations){delete q.t.clearing;if(q.worker){const w=q.worker;q.worker=null;if(w.job===q){w.job=null;w.state='idle';w.path=[];w.wait=0}}}
  excavations.length=0;
 }
 (d.clearedRock||[]).forEach(i=>{let t=grid[i];if(t&&t.type==='rock')removeBoulder(t)});
 for(const [k,n] of d.rockRemaining){grid[k].rockRemaining=n;setBoulderProgress(grid[k],0)}
 for(const q of d.excavations||[]){
  const t=grid[q.key];
  if(!t||excavations.some(job=>job.t===t))continue;
  const job={key:q.key,t,progress:q.progress||0,workTime:q.workTime||0,worker:null};
  if(t.type==='rock'){
   job.stone=surfaceRockRemaining(t);job.expectedRemaining=job.stone;
   setBoulderProgress(t,job.progress);
  }else{
   job.trees=q.trees?.filter(id=>treeRecord(id)?.cell===q.key&&(!removedForest.has(id)||saplings.has(id)));
   if(!job.trees?.length)continue;
   setTreeClearProgress(job.trees[0],job.progress);
  }
  queueClearJob(job);
 }
 seasonIndex=d.seasonIndex||0;year=d.year||1;seasonTime=d.seasonTime||0;gameTime=d.gameTime||0;grid.forEach(t=>{t.build=null});buildings.forEach(b=>world.remove(b.mesh));buildings=[];for(const b of normalizedBuildings){let cells=footprintCells(b.type,b.x,b.z,b.rot),cellIds=new Set(cells.filter(Boolean).map(t=>t.z*GRID_W+t.x));let currentObstacles=(b.obstacles||[]).map(o=>o.kind==='tree'?({kind:'tree',id:o.id,progress:o.progress||0}):({kind:'rock',id:o.id,t:grid[o.id],progress:o.progress||0,expectedRemaining:surfaceRockRemaining(grid[o.id])})).filter(o=>o.kind==='tree'?!removedForest.has(o.id):o.t&&o.t.type==='rock');currentObstacles.forEach(o=>{if(o.kind==='tree')setTreeClearProgress(o.id,o.progress);else setBoulderProgress(o.t,o.progress)});let obj={inputs:b.inputs&&typeof b.inputs==='object'?{...b.inputs}:{},active:b.active!==false,priority:b.priority||1,staffLimit:b.staffLimit??buildingDefs[b.type].jobs??0,materialsRequired:b.materialsRequired??(b.progress>=1?0:(buildingDefs[b.type].cost.wood||0)),materialsDelivered:b.materialsDelivered??(b.progress>=1?0:0),...b,...restoreForestOptions(b),staffLimit:b.type==="hall"?1:b.staffLimit??buildingDefs[b.type].jobs??0,obstacles:currentObstacles,obstacleIndex:0,stage:b.progress>=1?'complete':'clearing',id:Number.isFinite(b.id)?b.id:Math.random(),mesh:makeBuilding(b.type,b.x,b.z,b.rot,b.progress,b.variant),site:b.progress<1||b.upgradeProgress!=null?makeConstructionSite(b.type,b.x,b.z,b.rot):null,workers:[],deliveryWorkers:[],materialsInTransit:0};delete obj.forestMode;world.add(obj.mesh);if(obj.site)world.add(obj.site);buildings.push(obj);if(isField(obj))syncBeds(obj);cells.forEach(t=>{if(t)t.build=obj});if(obj.progress<1){syncSiteStage(obj);updateBuildingConstructionVisual(obj)}if(obj.type==='warehouse')industrialWarehouseNormalize(obj)}
 for(const lot of groundLots){
  if(!Number.isFinite(lot.id))lot.id=groundLotId();else groundLotSeq=Math.max(groundLotSeq,lot.id);
  const wantKey=lot.destKey||lot.kind;
  if(lot.destId!==undefined){
   // 新档以建筑稳定 ID 作为运输目标身份；同坐标重建的新建筑不会继承旧目标。
   const dest=buildings.find(b=>b.id===lot.destId&&b.progress===1&&(!lot.destType||b.type===lot.destType)&&(!lot.destKey||lot.destKey===lot.kind)&&buildingAcceptsInput(b,wantKey));
   if(dest)lot.dest=dest;else{delete lot.dest;delete lot.destKey}
   delete lot.destId;delete lot.destType;delete lot.destSite;
  }else if(lot.destSite){
   // 旧档兼容：没有 destId 时才按坐标 + 类型 + 接收槽位兜底重绑。
   const [x,z]=lot.destSite;
   const dest=buildings.find(b=>b.x===x&&b.z===z&&b.progress===1&&(!lot.destType||b.type===lot.destType)&&(!lot.destKey||lot.destKey===lot.kind)&&buildingAcceptsInput(b,wantKey));
   if(dest)lot.dest=dest;else{delete lot.dest;delete lot.destKey}
   delete lot.destSite;delete lot.destType;
  }
  if(lot.millId!==undefined){
   lot.mill=buildings.find(b=>b.id===lot.millId&&b.type==='mill'&&b.progress===1);
   delete lot.millId;delete lot.millSite;
  }else if(lot.millSite){
   const [x,z]=lot.millSite;
   lot.mill=buildings.find(b=>b.type==='mill'&&b.x===x&&b.z===z&&b.progress===1);
   delete lot.millSite;
  }
  if(lot.storeId!==undefined){
   const store=buildings.find(b=>b.id===lot.storeId&&b.type==='warehouse'&&b.progress>=1);
   if(store){
    lot.store=store;
    lot.reserved=Math.min(Math.max(0,Number(lot.reserved)||0),Math.max(0,Number(lot.amount)||0));
   }else{
    delete lot.store;
    delete lot.reserved;
   }
   delete lot.storeId;
  }else if(lot.store){
   delete lot.store;
   delete lot.reserved;
  }
 }
 industrialReservedIndexInvalidate();
 markDispatchDirty('loadGroundLots.bindings');
 // Staffing cadence is simulation state, not a fresh plan to calculate on load.
 // Legacy saves without a valid cursor refresh normally on the next real tick;
 // never inherit a future cursor from the currently loaded world.
 lastFarmCapCheck=Number.isFinite(d.lastFarmCapCheck)&&d.lastFarmCapCheck<=gameTime?d.lastFarmCapCheck:gameTime-1;
 // The building table has just been replaced. Rebuild the channel graph on
 // the first read from the saved world (including farm grouping and task
 // restore); F3/legacy worlds have no territory reset to invalidate it.
 if(typeof markChannelNetworkDirty==='function')markChannelNetworkDirty('loadBuildingGraph');
 rebuildPlots(new Map(normalizedBuildings.filter(b=>b.type==='plot'&&b.progress>=1).map(b=>[b.id,b])));syncDrops();
 trafficCounts.fill(0);trafficLoaded.fill(0);
 for(const [k,n] of (d.traffic||[]))if(grid[k])trafficCounts[k]=n;
 for(const [k,n] of (d.trafficLoaded||[]))if(grid[k])trafficLoaded[k]=n;
 for(const t of grid){delete t.roadPaidWood;delete t.roadUpgrade;t.road=false;t.bridge=false;t.roadSite=false;delete t.roadStone;if(t.roadMesh){world.remove(t.roadMesh);t.roadMesh=null}removeRoadSiteMesh(t);removeRoadUpgradeMesh(t);}
 hasStoneRoad=false;
 roadJobs=[];
 const savedRoadPayments=new Map(d.roadPaidWood||[]);
 const savedBridges=new Set((d.bridges||[]).filter(b=>Array.isArray(b)).map(([x,z])=>z*GRID_W+x));
 for(const [x,z] of (d.roads||[])){if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;let t=grid[z*GRID_W+x];if(t&&!t.road){const k=t.z*GRID_W+t.x;t.roadStone=savedStoneRoadKeys.has(k);if(t.roadStone)hasStoneRoad=true;t.bridge=!t.roadStone&&t.type==='water'&&savedBridges.has(k);t.road=true;t.roadPaidWood=savedRoadPayments.get(k);addRoadMesh(t)}}
 for(const j of (d.roadJobs||[])){
  if(!j||!Number.isInteger(j.x)||!Number.isInteger(j.z))continue;
  const x=j.x,z=j.z;if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;
  const t=grid[z*GRID_W+x],stone=j.stone===true,upgrade=j.upgrade===true;
  if(upgrade){
   if(!t||!t.road||t.roadStone||t.roadSite||t.bridge||!stone)continue;
   t.roadUpgrade=true;addRoadUpgradeMesh(t);
   roadJobs.push({x,z,t,progress:Math.max(0,Math.min(.999,Number(j.progress)||0)),workTime:Number(j.workTime)||2.5,bridge:false,stone:true,upgrade:true,worker:null,paidWood:0});
   continue;
  }
  if(!t||t.road||t.roadSite||t.build||(stone&&t.type==='water'))continue;
  t.roadSite=true;addRoadSiteMesh(t);
  roadJobs.push({x,z,t,progress:Math.max(0,Math.min(.999,Number(j.progress)||0)),workTime:Number(j.workTime)||(stone?2.5:(t.type==='water'?3:1.5)),bridge:!stone&&t.type==='water',worker:null,...(stone?{stone:true}:{}),paidWood:stone?0:j.paidWood});
 }
 shadowDirty=true;_spotsVersion++;invalidateWalkConnectivity('loadApplied');}catch(e){persistenceLoadError=String(e?.message||e);console.warn('存档读取失败',e);invalidateWalkConnectivity('loadFailed');return false;}
 // 阶段 3：人口、岗位与家庭收尾（只在完整恢复成功后执行）。
 try{
 // Capacity restricts new admissions, not the restoration of existing
 // residents. Legacy scalar-only saves retain the historical capped fallback.
 const restoreCount=hasNativeRoster?savedPopulation:Math.min(savedPopulation||5,popCap());
 if(hasNativeRoster)while(villagers.length>restoreCount)discardLastVillagerSlot();
 while(villagers.length<restoreCount)spawnVillager();villagers.forEach((v,i)=>{v._trafficCell=null;
 v.readyAt=d.readyTimes?.[i]||0;
 const xy=d.posts?.[i],p=xy&&buildings.find(b=>b.x===xy[0]&&b.z===xy[1]);
 v.post=workOptions.posts&&p?.type==='lumber'&&p.progress>=1&&p.active!==false?p:null;
 const site=d.farmPosts?.[i];
 v.farmPost=site?buildings.find(b=>isField(b)&&b.progress>=1&&b.x===site[0]&&b.z===site[1]):null;
  if(v.job){
   const oldJob=v.job;
   const nb=buildings.find(b=>b.type===oldJob.type&&b.x===oldJob.x&&b.z===oldJob.z)||buildings.find(b=>b.id===oldJob.id);
   if(nb&&nb.type===oldJob.type&&nb.progress>=1){
    v.job=nb;if(!nb.workers.includes(v))nb.workers.push(v);
    if(typeof fieldBedReady==='function'&&isField(nb)&&v.bed&&!nb.region?.some(bed=>bed===v.bed))v.bed=null;
   }else{
    if(v.carry==='wood'&&oldJob?.materialsInTransit!==undefined){v.carry=null;v.carryAmount=0;if(v.cargo)v.cargo.visible=false}
    v.job=null;v.state='idle';v.path=[];v.treeId=-1;v.planting=false;v.bed=null;
   }
  }
  if(v.lot){
   const old=v.lot;
   const nl=groundLots.find(l=>l.id===old.id)||groundLots.find(l=>l.kind===old.kind&&l.since===old.since&&l.x===old.x&&l.z===old.z&&l.amount===old.amount);
   if(nl){v.lot=nl;nl.worker=v;nl.reserved=old.reserved??nl.amount;if(old.store===null)nl.store=null;else if(old.store&&typeof old.store==='object'){const ns=buildings.find(b=>b.type===old.store.type&&b.x===old.store.x&&b.z===old.store.z);if(ns)nl.store=ns;else delete nl.store}else delete nl.store;industrialReservedIndexInvalidate()}
   else{delete old.worker;delete old.reserved;delete old.store;v.lot=null;v.carry=null;v.carryAmount=0;if(v.cargo)v.cargo.visible=false;if(v.state==='toPickup'||v.state==='return')v.state='idle'}
  }
  restoreProductionCycle(v,d.productionCycles?.[i]);
 });reconcileFarmCrews();invalidateWalkConnectivity('loadRestored');if(typeof p2.familyLoadEnd==='function')p2.familyLoadEnd();/* 2026-12-29 P1 修订：离线收益已整体移除。世界只在游戏实际运行时推进——读档不再按离开时长补发食物、不再推进季节/年份，工具损耗与物流同样不模拟。savedAt 字段仍写入存档，但只用于诊断展示；玩家暂停即真暂停。 */p2.afterLoad.forEach(fn=>fn());industrialReservedIndexInvalidate();markDispatchDirty('loadGroundLots.afterLoad');if(typeof markChannelNetworkDirty==='function')markChannelNetworkDirty('load');if(typeof diagnoseWorldSpatialConflicts==='function')diagnoseWorldSpatialConflicts();
 }catch(e){persistenceLoadError=String(e?.message||e);console.warn('存档读取失败',e);return false;}
 if(rawOverride==null)persistenceLastSavedAt=Number.isFinite(d.savedAt)?d.savedAt:null;
 return true;
}
// 读档事务包装：先留存当前运行时的存档快照；读档任一阶段失败则回滚到快照。
function load(){
 if(persistenceLoading||persistenceLoadBlocked)return false;
 // No save (including migration callbacks) may write while applying target or backup.
 persistenceLoading=true;
 let ok=false;
 try{
  if(WORLD_BOOT.error){persistenceLoadError=WORLD_BOOT.error;return false;}
  ok=loadWithRollback();return ok;
 }catch(e){persistenceLoadError=String(e?.message||e);console.warn('存档读取失败',e);return false;}
 finally{
  persistenceLoading=false;persistenceWriteBlocked=!ok;
  if(ok){persistenceLoadError=null;persistenceWriteError=null;persistenceWriteOperation=null;}
  refreshPersistenceStatus();
 }
}
function loadWithRollback(){
 const backupWildlife=!!(SCENARIO.features&&SCENARIO.features.wildlife);
 const backupTileTypes=grid.map(t=>t.type);
 const backupClearedRock=new Set(typeof clearedRock!=='undefined'?clearedRock:[]);
 let backupRaw=null;
 try{ backupRaw=JSON.stringify(collectSaveData()); }
 catch(e){persistenceLoadError=String(e?.message||e);console.warn('存档读取前备份当前状态失败',e); return false; }
 if(loadOnce(null)) return true;
 if(backupRaw!=null){
  const targetError=persistenceLoadError;
  const rolledBack=loadOnce(backupRaw);
  persistenceLoadError=targetError;
  if(SCENARIO.features)SCENARIO.features.wildlife=backupWildlife;
  if(typeof clearedRock!=='undefined'){ clearedRock.clear(); backupClearedRock.forEach(k=>clearedRock.add(k)); }
  grid.forEach((t,i)=>{
   if(backupTileTypes[i]==='rock'&&t.type!=='rock'){
    t.type='rock';
    if(typeof setBoulderProgress==='function')setBoulderProgress(t,0);
   }
  });
  invalidateMineRockCache();
  invalidateWalkConnectivity('loadRollback');
  if(rolledBack)console.warn('存档读取失败，已回滚到读档前状态');
  else console.warn('存档读取失败，且回滚读档前状态也失败');
 }
 return false;
}
const persistenceBootOK=load();
if(!persistenceBootOK)failPersistenceLoad(persistenceLoadError||'无法恢复存档');
if(persistenceBootOK){
 $('saveRetry').onclick=()=>persistenceWriteBlocked?location.reload():save();
 consumeFreshBootQuery();
// 首次从 ?first30 进入：存档尚无任务时附加一个属于当前世界的挑战；已有任务则保持同一世界同一存档。
if(BOOT_CHALLENGE_QUERY){if(!lesson){attachChallengeTask(null,{pause:gameTime===0});save();}cleanChallengeQuery();}
sampleEconomy();refreshHUD();setInterval(save,5000);document.addEventListener('visibilitychange',()=>{if(document.hidden)save()});
// Resize / mobile-friendly rendering budget.
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,innerWidth<700?1.15:1.5))});
let last=performance.now(),acc=0,fpsFrames=0,fpsTime=0,lastHud=0,lastShadow=0;renderer.setAnimationLoop(now=>{if(persistenceLoadBlocked||persistenceWriteBlocked)return;let real=Math.min((now-last)/1000,.1);last=now;if(!lessonPaused)acc+=real*(lessonStopAt===null?gameSpeed:3);while(!lessonPaused&&acc>=.05){stepWorld(.05);acc-=.05}if(lessonPaused)acc=0;controls.update();/* DOM text: 10 Hz real time, decoupled from the simulation tick */if(now-lastHud>100){lastHud=now;refreshPlacement();refreshHUD();refreshSeasonHud();refreshAlert();if(typeof refreshTrafficHeat==='function')refreshTrafficHeat()}/* shadow map: 4 Hz + immediately after structural changes, not every frame */if(shadowDirty||now-lastShadow>250){shadowDirty=false;lastShadow=now;renderer.shadowMap.needsUpdate=true}syncCountryside(seasonIndex);updateLivingFx(now,real);try{renderer.render(scene,camera)}catch(error){window.__frostRecordError?.(error?.message||error);window.__frostFatalFromError?.();renderer.setAnimationLoop(null);return}fpsFrames++;fpsTime+=real;if(fpsTime>2){document.body.dataset.fps=Math.round(fpsFrames/fpsTime);fpsFrames=0;fpsTime=0}});

}
