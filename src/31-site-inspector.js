let siteView='',inspectTab='info',inspectReturnPage=null;
function updateInspectBack(){const btn=$('inspectBack');if(btn)btn.hidden=!inspectReturnPage}
function setInspectReturn(page){inspectReturnPage=page||null;updateInspectBack()}
function siteFactParts(b,production=productionFacts(b),exterior=siteExteriorAccess(b)){
 const facts=siteBaseFacts(b,production);
 const diagnosis=buildingEconomyDiagnosis(b,production,exterior);
 const diagnostics=[siteExteriorAccessText(exterior),buildingEconomyDiagnosisText(diagnosis)].filter(Boolean);
 return {facts,diagnosis,diagnostics};
}
function siteFacts(b,production=productionFacts(b),exterior=siteExteriorAccess(b)){
 const {facts,diagnosis,diagnostics}=siteFactParts(b,production,exterior);
 facts[3]=[facts[3],...diagnostics].filter(Boolean).join(' · ');
 facts[4]=diagnosis;
 return facts;
}
// 概况页信息分层：主数值牌只留结论；仓储占用/接收状态结构化；道路与经营诊断降入次级折叠区。
// 保持 siteFacts 返回值不变，供 GameAPI/既有契约继续读取完整文本。
function siteOverviewModel(b){
 const production=productionFacts(b),exterior=siteExteriorAccess(b);
 const parts=siteFactParts(b,production,exterior);
 const tiles=siteStatTiles(b);
 const diagnosis=parts.diagnosis;
 if(b.type==='warehouse'&&b.progress>=1&&b.upgradeProgress==null){
  industrialWarehouseNormalize(b);
  const total=industrialWarehouseStoredTotal(b),reserved=industrialWarehouseReservedTotal(b,null),cap=industrialWarehouseCapacity();
  const room=Math.max(0,cap-total-reserved),byRes=industrialWarehouseReservedByKind(b),n=Math.floor,def=buildingDefs.warehouse;
  const state=b.active===false?'已暂停':(buildingInfo(b).state||'已建成');
  const kinds=[['wood','木材'],['stone','石料'],['ore','矿石']];
  const mainTiles=[
   {label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z},
   {label:'状态',value:state,sub:b.active===false?'运行已暂停':'无需岗位'},
   {label:'容量',value:String(cap),sub:'已用 '+n(total)+' · 剩余 '+n(room)+(room<=1e-9?'（已满）':'')}];
  const breakdown={title:'仓储占用',rows:kinds.map(([k,label])=>({label,value:String(n(industrialWarehouseStored(b,k))),sub:'在途 '+n(byRes[k]||0)}))};
  const receiving={title:'接收物资',rows:kinds.map(([k,label])=>{const on=industrialWarehouseAccepts(b,k);return {label,value:on?'接收中':'已停收',off:!on}})};
  const diagnostics=[`在途预留 ${n(reserved)} · 剩余容量 ${n(room)}`,siteExteriorAccessText(exterior),buildingEconomyDiagnosisText(diagnosis)].filter(Boolean);
  const detail='在「设置」里分别开关木材、石材、矿石的接收；关闭接收不影响已有库存取用，无需岗位。'+(room<=1e-9?'仓容已满，暂停接收新批次。':'');
  return {tiles:mainTiles,detail,breakdown,receiving,diagnostics,diagnosis,diagnosticsOpen:!!(exterior?.villageReachable===0||diagnosis?.category||room<=1e-9),hideMeta:true};
 }
 return {tiles,detail:parts.facts[3],breakdown:null,receiving:null,diagnostics:parts.diagnostics,diagnosis,
  diagnosticsOpen:!!(exterior?.villageReachable===0||diagnosis?.category),hideMeta:false};
}
// 只读批次生命周期文案：批次与数量分列，只展示非零阶段；不拥有库存、不参与派工。
function lotLifecycleStageText(summary){
 const pn=productionNumber;
 return [
  [summary.waitingPickup,'待领取'],
  [summary.toPickup,'前往拾取'],
  [summary.carrying,'搬运中'],
 ].filter(([bucket])=>bucket.lots>0).map(([bucket,label])=>`${label} ${bucket.lots} 批 / ${pn(bucket.amount)} 份`).join(' · ');
}
function lotLifecyclePendingText(summary){
 const pn=productionNumber;
 return `待运 ${pn(summary.pending.amount)} 份 / ${summary.pending.lots} 批`;
}
function lotLifecycleTotalText(summary){
 const stages=lotLifecycleStageText(summary);
 return lotLifecyclePendingText(summary)+(stages?`（${stages}）`:'');
}
// 生产对象统一信息模型：生产目标 → 当前库存 → 在途任务 → 生产诊断。
// 生产管理长列表和单建筑检查面板共用同一组只读事实；这里只组织展示，不改派工、库存或产量规则。
function productionObjectModel(b){
 const head=b?.region?.[0]??b;
 if(!head)return null;
 const type=head.type,def=buildingDefs[type]||{},idx=buildings.indexOf(head),info=buildingInfo(head);
 const site=head.progress<1,paused=head.active===false;
 const facts=site?null:productionFacts(head),exterior=siteExteriorAccess(head),diagnosis=site?null:buildingEconomyDiagnosis(head,facts,exterior);
 const reason=facts?.reason||null,stop=facts?.stop||null,n=Math.floor,pn=productionNumber;
 let goal,current,transit,diagValue,diagSub='',alert='',tone='ok';
 if(site){
  const work=getSiteWorkState(head),m=work.materials,pct=n(head.progress*100);
  goal={label:'生产目标',value:'建成',sub:`施工进度 ${pct}%`};
  current={label:'当前进度',value:`${pct}%`,sub:`木材送达 ${m.delivered}/${m.required}`};
  transit={label:'在途任务',value:String(m.inTransit||0),sub:m.inTransit?'木材运输中':'无在途木材'};
  diagValue=info.state;diagSub=info.detail;alert=info.state+' · '+info.detail;
  tone=paused?'paused':(info.state==='主体施工'?'ok':'warn');
 }else{
  const tiles=siteStatTiles(head),key=siteStockKey(type);
  const inputs=facts?.inputs||[],lotsIn=groundLots.filter(l=>l&&(l.dest===head||l.mill===head));
  const outLots=isField(head)?fieldGroup(head).flatMap(fieldLots):fieldLots(head);
  const outLife=lotLifecycleSummary(outLots);
  const inIncoming=inputs.reduce((sum,e)=>sum+(Number(e.incoming)||0),0);
  const inAssigned=inputs.reduce((sum,e)=>sum+(Number(e.assigned)||0),0);
  const inCarried=inputs.reduce((sum,e)=>sum+(Number(e.carried)||0),0);
  const taskCount=new Set([...lotsIn,...outLots]).size,parts=[];
  if(inputs.length){
   if(inIncoming>0)parts.push(inputs.filter(e=>Number(e.incoming)>0).map(e=>`${e.label} ${pn(e.incoming)}`).join(' / ')+`（已认领 ${pn(inAssigned)} · 已提货 ${pn(inCarried)}）`);
   else parts.push(inputs.map(e=>e.label).join('/')+'无在途原料');
  }
  if(outLife.pending.lots)parts.push(lotLifecycleTotalText(outLife));
  const transitSub=parts.join('；')||'无在途任务';
  if(isField(head)){
   const planted=tiles[0]||{value:'—',sub:''},ripe=tiles[1]||{value:'—',sub:''},phase=tiles[2]||{value:'—',sub:''};
   goal={label:'生产目标',value:phase.value,sub:'已播 '+planted.value};
   current={label:'当前产出',value:String(ripe.value),sub:ripe.sub||'格待收'};
   transit={label:'在途任务',value:String(taskCount),sub:transitSub};
  }else if(type==='bakery'){
   const t=productionTargets().bakery;
   goal={label:'生产目标',value:pn(t.target),sub:'即食谷物'+(t.stock+t.pending+1e-7>=t.target?' · 已达标':'')};
   current={label:'当前库存',value:String(pn(t.stock)),sub:`原粮 ${pn(resources.foodTypes?.grain||0)} + 面包 ${pn(t.bread)}`+(t.pending>0?` · 全村待入库面包 ${pn(t.pending)}`:'')};
   transit={label:'在途任务',value:String(taskCount),sub:transitSub};
  }else if(type==='tailor'){
   goal={label:'生产目标',value:Math.round(p2ClothesCoverage()*100)+'%',sub:'衣物覆盖全村'};
   current={label:'当前库存',value:String(n(resources.clothes)),sub:`皮革 ${n(resources.leather)} · 全村`};
   transit={label:'在途任务',value:String(taskCount),sub:transitSub};
  }else if(key&&tiles.length>=2){
   goal={label:'生产目标',value:String(tiles[1].value),sub:[tiles[1].label,tiles[1].sub].filter(Boolean).join(' · ')};
   const committed=stop?.basis?.startsWith('committed');
   current={label:committed?tiles[0].label:'当前库存',value:String(tiles[0].value),sub:[committed?'':tiles[0].label,tiles[0].sub].filter(Boolean).join(' · ')};
   transit={label:'在途任务',value:String(taskCount),sub:transitSub};
  }else{
   goal={label:'生产目标',value:info.state,sub:'持续运行'};
   current={label:'当前库存',value:tiles[0]?String(tiles[0].value):'—',sub:tiles[0]?[tiles[0].label,tiles[0].sub].filter(Boolean).join(' · '):''};
   transit={label:'在途任务',value:String(taskCount),sub:transitSub};
  }
  const quiet=['stockReached','targetReached','fallow','seasonIdle','forestOff','handmillIdle'].includes(reason?.code);
  if(paused){
   diagValue='已暂停';diagSub=reason?.text||'建筑已暂停';tone='paused';alert='建筑已暂停，暂不派工';
  }else if(quiet){
   diagValue=reason.label;diagSub=reason.text||'';tone='muted';alert=reason.label;
  }else if(diagnosis?.categoryLabel){
   diagValue=diagnosis.categoryLabel+'限制';
   diagSub=[reason?.label,reason?.text].filter(Boolean).join('：')||diagnosis.detail||'';
   tone='warn';alert=diagSub;
  }else if(reason){
   diagValue=reason.label;diagSub=reason.text||'';tone='warn';alert=diagSub||reason.label;
  }else{
   diagValue=facts?.activity||info.state||'运行中';tone='ok';
  }
 }
 const diagnosisCell={label:'生产诊断',value:diagValue,sub:diagSub};
 return {b:head,index:idx,label:resolveBuilding(type,houseVariant(head)).variantMeta?.label||def.label||type,state:info.state,site,paused,tone,alert,
  goal,current,transit,diagnosis:diagnosisCell,chain:[goal,current,transit,diagnosisCell],detail:info.detail};
}
function siteOverviewEsc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function siteBaseFacts(b,facts){
 const n=Math.floor,t=b.type;
 if(b.progress<1)return ['🔨',n(b.progress*100)+'%','施工进度',siteStatus(b)+' · 在途木材 '+(b.materialsInTransit||0)+' · 施工人员 '+b.workers.length];
 if(isField(b)){
  const plots=fieldGroup(b),beds=plots.flatMap(p=>p.type==='farm'?[p.sown?.[0],p.sown?.[1]]:[p.sown?.[0]]);
  const planted=beds.filter(Boolean).length,ripe=beds.filter(c=>cropStage(c)===4).length;
  const paused=plots.filter(p=>p.fallow).length;
  const cropLabel=fieldCropLabel(b);
  const soilText=typeof fieldSoilState==='function'?(fieldSoilState(b)==='fertile'?(fieldSoilBonusActive(b)?'养地（收获 +1）':'养地（明年生效）'):'普通'):'';
  const life=lotLifecycleSummary(plots.flatMap(fieldLots));
  return ['🌾',planted+'/'+beds.length,cropLabel+' · '+(paused===plots.length?'休耕':paused?'部分休耕':'春播'),
   '已播 '+planted+' / '+beds.length+' · 成熟 '+ripe+' · 地力 '+soilText+' · '+lotLifecycleTotalText(life)];
 }
 if(t==='house'){
  const stone=houseVariant(b)==='stone',blocked=gameApiActiveGuardReason(b,false);
  const note=resolveBuilding(b.type,houseVariant(b)).definition.desc;
  return ['🛏️',b.active===false?'0':'+'+houseCapacity(b),stone?'石基住宅床位':'住宅床位',note+(blocked?' · '+(familyEnabled()?blocked:'已住满，不能关闭') :'')];
 }
 if(t==='watch'){const st=watchStatsFor(b);return ['🏹',raid?Math.ceil(Math.hypot(raid.x-b.x,raid.z-b.z))+'格':'—','哨塔警戒',`射程 ${st.range} 格 · 每秒伤害 ${st.dps} · `+(raid?'狼群距离 '+Math.hypot(raid.x-b.x,raid.z-b.z).toFixed(1)+' 格':'无狼群')]}
 if(t==='granary'||t==='barn'){
  const reserved=reservedFood(b),desc=buildingDefs[t].desc||'就近接收并储存口粮。';
  return ['📦',n(storedFood(b)+storedFlour(b))+'/'+storageCapacity(b),'本仓库存',desc+(reserved>0?` 在途预留 ${reserved.toFixed(1)}。`:'')];
 }
 if(t==='warehouse'){
  industrialWarehouseNormalize(b);
  const total=industrialWarehouseStoredTotal(b),reserved=industrialWarehouseReservedTotal(b,null),cap=industrialWarehouseCapacity();
  const room=Math.max(0,cap-total-reserved),byRes=industrialWarehouseReservedByKind(b);
  return ['🏭',n(total)+'/'+cap,'工业堆场',`在「设置」里分别开关木材、石材、矿石的接收；关闭接收不影响已有库存取用，无需岗位。${room<=1e-9?'仓容已满。':''}`];
 }
 const key=siteStockKey(t),stop=facts?.stop;
 const stock=stop?productionNumber(stop.basis==='heatingSupply'&&stop.physical!=null?stop.physical:stop.stock):n(industrialWarehouseSlots(key)?industrialStockTotal(key):(resources[key]||0));
 if(!key){
  const blocked=t==='dorm'?gameApiActiveGuardReason(b,false):'',outLife=lotLifecycleSummary(fieldLots(b));
  const detail=[buildingInfo(b).detail,blocked,outLife.pending.lots?lotLifecycleTotalText(outLife):''].filter(Boolean).join(' · ');
  return ['📖','查看',buildingDefs[t].label,detail];
 }
 let info='';
 if(t==='lumber'){
  const opts=forestOptions(b),species=(treeSpecies[b.plantSpecies||'oak']||treeSpecies.oak).label;
  info=forestryWorkSummary(b)+' · 补种 '+(opts.plant?species:'已关闭（保存选择：'+species+'）');
 }
 if(t==='gather')info=forageRangeText(forageRangeStats(b));
 if(t==='fisher')info=fisheryRangeText(fisheryStats(b));
 if(t==='hunter')info=huntingRangeText(huntingStatus(b))+' · 皮革库存 '+n(resources.leather);
 if(t==='stonePit'){
  const s=facts?.stop?.stoneSupply;
  if(s){
   const stoneLife=s.lifecycle;
   info=buildingInfo(b).detail+' · 公共可用石料 '+productionNumber(s.publicAvailable)+'（堆场 '+productionNumber(s.warehouse)+'） · '+lotLifecycleTotalText(stoneLife)+' · 建设下单即扣石';
  }else info=buildingInfo(b).detail;
 }
 if(t==='mine')info=mineralStockText(t,b.x,b.z);
 if(t==='blacksmith')info='每件 2 铁矿 + 1 木材 · '+buildingCacheSummary(b)+' · 全村铁矿 '+n(industrialStockTotal('ore'))+' · 木材 '+n(industrialStockTotal('wood'))+' · 工具容量 '+p2ToolCap();
 if(t==='woodcutter')info='每批 '+buildingDefs.woodcutter.recipe.inputs.wood+' 木材 · '+buildingCacheSummary(b)+' · 全村木材 '+n(industrialStockTotal('wood'));
 if(t==='mill')info=`${buildingCacheSummary(b)} · 在途原粮 ${groundLots.reduce((a,l)=>a+(l.mill===b?l.amount:0),0).toFixed(1)} · 每批最多 ${GRAIN_PROCESS.waterBatch} → 等量面粉`;
 if(t==='hall')info=`手磨每批最多 ${GRAIN_PROCESS.handBatch} · 全村原粮 ${n(totalGrain())} · 面粉 ${n(totalFlour())} · 启用水磨 ${workingMills().length}`;
 if(t==='bakery')info=buildingCacheSummary(b)+' · 面粉 '+n(p2.flour.total())+' · 木柴 '+n(resources.firewood);
 if(t==='tailor')info=buildingCacheSummary(b)+' · 皮革 '+n(resources.leather)+' · 成衣 '+n(resources.clothes);
 const outLife=lotLifecycleSummary(fieldLots(b)),lifeText=t==='stonePit'&&facts?.stop?.stoneSupply?'':outLife.pending.lots?lotLifecycleTotalText(outLife):'';
 return [{stone:'🪨',wood:'🪵',ore:'⛏️',tools:'⚒️',food:'🍞',flour:'🥣',firewood:'🔥'}[key],stock,flowKeys[key]+' · '+(facts?.stop?.reached?'已达停产线':'库存停产线'),[info,productionStopText(facts?.stop),facts?.inputs.map(productionInputText).join('；'),lifeText,facts?.reason?.label].filter(Boolean).join(' · ')];
}
function siteIcon(id,icon,value,label,visibleLabel){
 const el=$(id);
 if(el.title!==label){el.title=label;el.setAttribute('aria-label',label)}
 if(el.querySelector('span').textContent!==icon)el.querySelector('span').textContent=icon;
 if(el.querySelector('small').textContent!==String(value))el.querySelector('small').textContent=value;
 const em=el.querySelector('em');
 if(em&&visibleLabel&&em.textContent!==visibleLabel)em.textContent=visibleLabel;
}
function setRadioState(button,checked){
 if(!button)return;
 button.classList.toggle('active',!!checked);
 button.setAttribute('aria-checked',String(!!checked));
}
function setInspectTab(tab){
 if(!['info','settings','upgrade'].includes(tab))tab='info';
 const upgradeTab=document.getElementById('inspectTabUpgrade');
 if(tab==='upgrade'&&upgradeTab.hidden)tab='info';
 inspectTab=tab;
 const map={info:'inspectPaneInfo',settings:'inspectPaneSettings',upgrade:'inspectPaneUpgrade'};
 for(const [key,id] of Object.entries(map)){
  const pane=$(id),button=document.getElementById(`inspectTab${key[0].toUpperCase()+key.slice(1)}`);
  if(pane)pane.hidden=key!==tab;
  if(button)button.setAttribute('aria-selected',String(key===tab));
 }
}
for(const button of document.querySelectorAll('#inspectTabs [data-inspect-tab]')){
 button.onclick=()=>setInspectTab(button.dataset.inspectTab);
}
// 概况页的数值牌：直接读运行时库存/容量/岗位，避免把关键数字藏进折叠气泡。
function siteStatTiles(b){
 const n=Math.floor,t=b.type,def=buildingDefs[t];
 if(b.progress<1){
  const {clearing,materials:m}=getSiteWorkState(b);
  if(clearing.pending)return [{label:'施工进度',value:'清障中',sub:siteClearingText(clearing)}];
  return [{label:'施工进度',value:n(b.progress*100)+'%',sub:m.ready?'主体施工':(m.awaitingArrival?'木料在途':'等待材料')},
   {label:'木材送达',value:m.delivered+'/'+m.required,sub:m.inTransit?'在途 '+m.inTransit:'已送齐'},
   {label:'施工人员',value:String(b.workers.length),sub:'人'}];
 }
 if(b.upgradeProgress!=null){
  const up=buildingUpgrade(b);
  return [{label:'改造进度',value:n(b.upgradeProgress*100)+'%',sub:up?up.workLabel:''},
   {label:'施工人员',value:String(b.workers.length),sub:'人'},
   {label:'改造期间',value:b.active===false?'已暂停':'照常运行',sub:up?up.duringWork:''}];
 }
 if(isField(b)){
  const plots=fieldGroup(b),beds=plots.flatMap(p=>p.type==='farm'?[p.sown?.[0],p.sown?.[1]]:[p.sown?.[0]]);
  const planted=beds.filter(Boolean).length,ripe=beds.filter(c=>cropStage(c)===4).length,paused=plots.filter(p=>p.fallow).length;
  const phase=paused===plots.length?'休耕':paused?'部分休耕':(b.fallow?'休耕':fieldCropLabel(b));
  const life=lotLifecycleSummary(plots.flatMap(fieldLots));
  return [{label:'已播',value:planted+'/'+beds.length,sub:'格'},{label:'成熟',value:String(ripe),sub:'格待收'},{label:'当季',value:phase,sub:lotLifecyclePendingText(life)}];
 }
 if(t==='house'){
  const stone=houseVariant(b)==='stone',housing=housingBuildingFacts(b);
  return [{label:stone?'石基床位':'住宅床位',value:String(housing.usableBeds),sub:'最多 '+housing.nominalBeds+' 人'},
   {label:'已入住',value:housing.occupants+'/'+housing.usableBeds,sub:resolveBuilding(b.type,houseVariant(b)).definition.label},
   {label:'全村木柴',value:String(n(resources.firewood)),sub:stone?'柴耗同木屋':'冬季取暖'}];
 }
 if(t==='watch'){
  const dist=raid?Math.hypot(raid.x-b.x,raid.z-b.z):null,st=watchStatsFor(b);
  return [{label:'射程',value:st.range+' 格'},{label:'伤害',value:st.dps+'/秒'},{label:'狼群',value:dist!=null?Math.ceil(dist)+' 格':'无'}];
 }
 if(t==='granary'||t==='barn'){
  const reserved=reservedFood(b);
  return [{label:'本仓库存',value:n(storedFood(b)+storedFlour(b))+'/'+storageCapacity(b)},
   {label:'即食口粮',value:storedFood(b).toFixed(1)},
   {label:'面粉',value:storedFlour(b).toFixed(1),sub:reserved>0?'在途预留 '+reserved.toFixed(1):'非即食'}];
 }
 if(t==='bakery'){
  const tgt=productionTargets().bakery,flour=n(tgt.flour);
  const fuel=n((resources.firewood||0)+(typeof buildingInputTotal==='function'?buildingInputTotal('firewood')||0:0));
  return [{label:'面粉',value:String(flour),sub:'含建筑缓存'},{label:'木柴',value:String(fuel),sub:'全村可用'},
   {label:'即食谷物',value:String(n(tgt.stock)),sub:'目标 '+n(tgt.target)+(tgt.pending>0?' · 全村待入库面包 '+n(tgt.pending):'')}];
 }
 if(t==='tailor'){
  const cost=typeof P2_TAILOR_LEATHER_COST==='number'?P2_TAILOR_LEATHER_COST:1;
  return [{label:'皮革',value:String(n(resources.leather)),sub:'全村'},{label:'成衣',value:String(n(resources.clothes)),sub:'已制'},
   {label:'衣物覆盖',value:Math.round(p2ClothesCoverage()*100)+'%',sub:'每件耗 '+cost+' 皮革'}];
 }
 if(t==='market'){
  const count=villagers.filter(v=>Math.hypot(v.x-b.x,v.z-b.z)<=marketRadius(b)).length;
  return [{label:'覆盖居民',value:count+' 人',sub:'半径 '+marketRadius(b)+' 格'},{label:'推车速度',value:'×'+MARKET_CART_SPEED_MULT,sub:'最多 3 名小贩'},
   {label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z}];
 }
 if(t==='well'||t==='waterwheel'){
  const {fields,beds}=irrigationCoverageFacts(b),radius=irrigationRadiusFor(b);
  const tier=t==='waterwheel'?'河岸水车':(b.variant===wellUpgrade.variant?wellUpgrade.label:'');
  return [{label:'覆盖农田',value:fields+' 格',sub:(tier?tier+' · ':'')+irrigationReachLabel(radius)},
   {label:'可灌畦数',value:beds+' 畦',sub:'夏季生长期逐畦一次'},
   {label:'灌溉增益',value:'×'+IRRIGATION_YIELD_MULT,sub:irrigationYieldLabel(false)},
   {label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z}];
 }
 if(t==='school'){
  return [{label:'在读',value:String(villagers.filter(v=>v.enrolled).length),sub:'人'},
   {label:'已受教育',value:String(villagers.filter(v=>v.educated).length),sub:'人'},
   {label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z}];
 }
 if(t==='tradingPost'){
  const visit=tradeActiveVisit();
  return [{label:'商队',value:visit?'驻留':'等待',sub:visit?'可在总览交易':'抵达后可交易'},
   {label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z},
   {label:'全村人口',value:villagers.length+'/'+popCap(),sub:''}];
 }
 const key=siteStockKey(t),facts=productionFacts(b),stop=facts?.stop;
 const heatingStop=stop?.basis==='heatingSupply';
 const stock=stop?productionNumber(heatingStop&&stop.physical!=null?stop.physical:stop.stock):n(resources[key]||0);
 if(key&&def){
  const label={food:'口粮',flour:'面粉',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'}[key]||'库存';
  const productive=p2.isProductive(t),crew=productive?primaryCrew(b).length:null,limit=b.staffLimit??maxJobs(b);
  const stopSub=stop?.target==null?'不自动停线':(productionStopBasis[stop.basis]||'达到后暂停');
  const s=stop?.stoneSupply;
  const stockSub=s?'已入库可用 '+productionNumber(s.publicAvailable)+' · 待入库 '+productionNumber(s.pending):
   heatingStop?'中央 '+productionNumber(stop.stored)+' · 有效供热保障 '+productionNumber(stop.stock)+(stop.reached?' · 已达停产线':''):
   stop?.basis&&stop.basis!=='stored'?'中央 '+productionNumber(stop.stored)+(stop.reached?' · 已达停产线':''):stop?.reached?'已达停产线':'全村';
  const stockLabel=heatingStop?'木柴库存':label+(stop?.basis&&stop.basis!=='stored'?'停产计量':'库存');
  const tiles=[{label:stockLabel,value:String(stock),sub:stockSub},
   {label:'停产线',value:stop?.target==null?'不限':(stop.automatic?'自动 ':'')+productionNumber(stop.target),sub:stopSub}];
  if(productive)tiles.push({label:'在岗 / 设定',value:crew+'/'+limit,sub:(facts?.reason?.label||facts?.activity||'')+' · 当前需求 '+(facts?.limit??0)});
  else tiles.push({label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z});
  return tiles;
 }
 if(t==='warehouse'){
  industrialWarehouseNormalize(b);
  const total=industrialWarehouseStoredTotal(b),reserved=industrialWarehouseReservedTotal(b,null),cap=industrialWarehouseCapacity();
  const room=Math.max(0,cap-total-reserved),byRes=industrialWarehouseReservedByKind(b);
  const kinds=[['wood','木'],['stone','石'],['ore','矿']];
  const enabled=kinds.filter(([k])=>b.accept?.[k]!==false).length;
  const closed=kinds.filter(([k])=>b.accept?.[k]===false).map(([,m])=>m);
  return [{label:'仓容',value:n(total)+'/'+cap,sub:'在途预留 '+n(reserved)+' · 剩余 '+n(room)+(room<=1e-9?'（已满）':'')},
   {label:'木 / 石 / 矿',value:kinds.map(([k])=>n(industrialWarehouseStored(b,k))).join(' / '),sub:'在途 '+kinds.map(([k])=>n(byRes[k])).join(' / ')},
   {label:'接收',value:enabled+'/3 开启',sub:closed.length?'关闭：'+closed.join('、'):'三类物资均接收'}];
 }
 const info=buildingInfo(b);
 return [{label:'占地',value:def.w+'×'+def.d,sub:'坐标 '+b.x+','+b.z},{label:'状态',value:info.state||'已建成',sub:''},{label:'全村人口',value:villagers.length+'/'+popCap(),sub:''}];
}
function renderInspectStats(b,model){
 const el=$('inspectStats');
 if(!el)return;
 const tiles=model?model.tiles:siteStatTiles(b);
 const html=tiles.map(t=>`<div class="statTile"><small>${t.label}</small><b>${t.value}</b>${t.sub?`<em>${t.sub}</em>`:''}</div>`).join('');
 if(el.innerHTML!==html)el.innerHTML=html;
 el.dataset.count=String(tiles.length);
}
function renderInspectInfoSection(sectionId,titleId,rowsId,section){
 const box=$(sectionId),title=$(titleId),rows=$(rowsId);
 if(!box||!title||!rows)return;
 if(!section){box.hidden=true;title.textContent='';rows.innerHTML='';rows.dataset.count='0';return}
 box.hidden=false;title.textContent=section.title;
 const html=section.rows.map(r=>`<div class="infoCell${r.off?' off':''}"><small>${siteOverviewEsc(r.label)}</small><b>${siteOverviewEsc(r.value)}</b>${r.sub?`<em>${siteOverviewEsc(r.sub)}</em>`:''}</div>`).join('');
 if(rows.innerHTML!==html)rows.innerHTML=html;
 rows.dataset.count=String(section.rows.length);
}
function renderInspectOverview(b){
 const model=siteOverviewModel(b);
 renderInspectStats(b,model);
 $('inspectText').textContent=model.detail;
 if($('inspectMeta'))$('inspectMeta').hidden=!!model.hideMeta;
 renderInspectInfoSection('inspectBreakdown','inspectBreakdownTitle','inspectBreakdownRows',model.breakdown);
 renderInspectInfoSection('inspectReceiving','inspectReceivingTitle','inspectReceivingRows',model.receiving);
 const box=$('inspectDiagnostics'),body=$('inspectDiagnosticsBody');
 if(box&&body){
  if(model.diagnostics.length){
   box.hidden=false;
   const html=model.diagnostics.map(x=>`<p>${siteOverviewEsc(x)}</p>`).join('');
   if(body.innerHTML!==html)body.innerHTML=html;
   const sig=html+'|'+(model.diagnosticsOpen?'1':'0');
   if(box.dataset.sig!==sig){box.dataset.sig=sig;box.open=!!model.diagnosticsOpen}
  }else{box.hidden=true;box.open=false;body.innerHTML='';delete box.dataset.sig}
 }
 return model;
}
function refreshSiteStaff(){
 const b=selected?.region?.[0]??selected;
 if(!b)return;
 const done=b.progress>=1,staff=done&&p2.isProductive(b.type),paused=b.active===false;
 const model=renderInspectOverview(b);
 const diagnosis=model.diagnosis;
 $('staffSetting').hidden=!staff;
 $('prioritySetting').hidden=done&&!staff&&b.type!=='hall';
 const rank=b.priority||1;
 for(const button of document.querySelectorAll('#sitePriority [role="radio"]'))setRadioState(button,Number(button.dataset.priority)===rank);
 const task=done?({house:'床位',dorm:'床位',granary:'收储',watch:'警戒',hall:'手磨'}[b.type]||'生产'):'施工';
 siteIcon('siteToggle',paused?'▶':'Ⅱ',paused?'已暂停':task,(paused?'恢复':'暂停')+task,'生产开关');
 $('siteToggle').setAttribute('aria-checked',String(!paused));
 $('siteToggle').disabled=!!gameApiActiveGuardReason(b,false);
 $('siteToggle').classList.toggle('stopped',paused);
 const toggleState=$('siteToggleState');
 if(toggleState)toggleState.textContent=paused?'已暂停':(done?'开启':'施工中');
 $('openRemoval').hidden=b.type==='hall';
 $('rotateInspect').hidden=b.type==='plot';
 const limit=b.staffLimit??maxJobs(b),roster=staff?primaryCrew(b):[],count=roster.length;
 if(staff){
  $('siteLimit').textContent=count+' / '+limit;
  $('siteLimit').setAttribute('aria-label','在岗 '+count+'，岗位上限 '+limit);
  $('siteMinus').disabled=limit<=0;
  $('sitePlus').disabled=limit>=maxJobs(b);
  $('siteAuto').hidden=!isField(b);
  $('siteAuto').disabled=!b.manual;
 }
 const remove=siteView==='remove';
 $('targetRow').hidden=!((done||b.type==='stonePit')&&siteStockKey(b.type));
 $('siteSow').hidden=!(done&&isField(b));
 $('removeBox').hidden=!remove;
 $('demolish').hidden=!remove;
 $('siteSow').textContent=fieldGroup(b).every(p=>p.fallow)?'恢复春播':'暂停播种';
 const stop=productionFacts(b)?.stop;
 const automatic=stop?.automatic?stop.target:null;
 const cappedManual=b.type==='blacksmith'&&b.stopAt!=null&&stop?.target<b.stopAt;
 $('targetValue').textContent=cappedManual?productionNumber(stop.target)+'（上限）':b.stopAt??(automatic!=null?'自动 '+productionNumber(automatic):'∞');
 $('targetValue').title=cappedManual?'设置 '+b.stopAt+'，受工具仓容 '+stop.target+' 限制':'';
 $('targetMinus').disabled=b.stopAt===0;
 $('targetReset').textContent=automatic!=null?'自动':'不限';
 $('targetReset').disabled=b.stopAt==null;
 if(remove){
  const target=selected;
  $('siteHeading').textContent='拆除 '+buildingDefs[target.type].label;
  const why=demolitionBlockReason(target);
  const blocked=why==='这栋民居里还住着居民（先建好另一栋民居腾出容量）'?'剩余床位不足':why==='议事厅不能拆除'?'':why;
  const hint=$('removeHint');
  if(hint)hint.textContent=blocked||(target.region?'仅拆除所选地格':'回收木材 '+buildingDemolishWoodRefund(target));
  $('demolish').disabled=!!why;
 }
 return diagnosis;
}
function setSiteView(view){
 siteView=view;
 if(view==='remove')setInspectTab('settings');
 refreshSiteStaff();
 if(view)$('removeBox').scrollIntoView?.({block:'nearest'});
}
$('openRemoval').onclick=()=>setSiteView('remove');
for(const [id,delta] of Object.entries({targetMinus:-1,targetPlus:1,targetReset:0})){
 $(id).onclick=()=>{
  const b=selected;if(!b)return;
  const key=siteStockKey(b.type),step=key==='tools'?1:5;
  const base=b.type==='stonePit'&&delta&&b.stopAt==null?extractedStoneSupply():resources[key];
  const value=delta?Math.max(0,(b.stopAt??Math.floor(base||0))+delta*step):null;
  const r=uiGameAction({type:'setStopAt',buildingId:b.id,value});
  if(!r.ok)return;
  refreshSiteStaff();save();
 };
}
$('siteSow').onclick=()=>{
 const b=selected;if(!b)return;
 const plots=fieldGroup(b),pause=!plots.every(p=>p.fallow);
 const r=uiGameAction({type:'setFallow',buildingId:b.id,fallow:pause});
 if(!r.ok)return;
 refreshSiteStaff();save();
};

function siteClearingText({automaticRemaining,manualRemaining,manualAssigned}){
 const parts=[];
 if(automaticRemaining)parts.push('施工队剩余 '+automaticRemaining+' 处');
 if(manualRemaining)parts.push('独立清障 '+manualRemaining+' 格（已派工 '+manualAssigned+' 格）');
 return parts.join(' · ');
}
function siteStatus(b,work){
 if(b.upgradeProgress!=null)return `${buildingUpgrade(b).workLabel} · ${b.active===false?'已暂停':Math.floor(b.upgradeProgress*100)+'%'}`;
 if(b.progress<1){
  const {paused,clearing,materials:m}=work||getSiteWorkState(b);
  if(clearing.pending)return (paused?'工地已暂停 · ':'')+'等待清障 · '+siteClearingText(clearing);
  const wait=paused?'已暂停':m.ready?(b.workers.length?'施工中':'等施工'):
   b.deliveryWorkers?.length||m.inTransit?'运料中':woodPolicy.deliverable(b)?'等运料':'木材不足或已预留';
  return wait+' · 木材 '+Math.floor(m.delivered)+'/'+m.required+' · '+Math.floor(b.progress*100)+'%';
 }
 return '在岗 '+primaryCrew(b).length+'/'+(b.staffLimit??maxJobs(b))+(b.region?' · '+b.region.length+' 格':'');
}
for(const button of document.querySelectorAll('#sitePriority [role="radio"]')){
 button.onclick=()=>{
  const b=selected?.region?.[0]??selected;
  if(!b||b.removed)return;
  const next=Number(button.dataset.priority);
  if(![1,2,3].includes(next)||(b.priority||1)===next)return;
  const r=uiGameAction({type:'setPriority',buildingId:b.id,priority:next});
  if(!r.ok)return;
  refreshSiteStaff();save();
 };
}
$('siteToggle').onclick=()=>{
 const b=selected?.region?.[0]??selected;
 if(!b||b.removed)return;
 const r=uiGameAction({type:'setActive',buildingId:b.id,active:b.active===false});
 if(!r.ok)return;
 refreshInspect(b);
 refreshSiteStaff();
 save();
};
for(const [id,delta] of [['siteMinus',-1],['sitePlus',1],['siteAuto',0]]){
 $(id).onclick=()=>{
  const b=selected?.region?.[0]??selected;
  if(!b)return;
  const r=uiGameAction(delta?{type:'setStaff',buildingId:b.id,delta}:{type:'setFieldAuto',buildingId:b.id});
  if(!r.ok)return;
  refreshSiteStaff();save();
 };
}
