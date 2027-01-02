let siteView='',inspectTab='info';
function siteFacts(b,production=productionFacts(b),exterior=siteExteriorAccess(b)){
 const facts=siteBaseFacts(b,production);
 const diagnosis=buildingEconomyDiagnosis(b,production,exterior);
 facts[3]=[facts[3],siteExteriorAccessText(exterior),buildingEconomyDiagnosisText(diagnosis)].filter(Boolean).join(' · ');
 facts[4]=diagnosis;
 return facts;
}
function siteBaseFacts(b,facts){
 const n=Math.floor,t=b.type;
 if(b.progress<1)return ['🔨',n(b.progress*100)+'%','施工进度',siteStatus(b)+' · 在途木材 '+(b.materialsInTransit||0)+' · 施工人员 '+b.workers.length];
 if(isField(b)){
  const plots=fieldGroup(b),beds=plots.flatMap(p=>p.type==='farm'?[p.sown?.[0],p.sown?.[1]]:[p.sown?.[0]]);
  const planted=beds.filter(Boolean).length,ripe=beds.filter(c=>cropStage(c)===4).length;
  const paused=plots.filter(p=>p.fallow).length;
  const cropLabel=fieldCropLabel(b);
  const soilText=typeof fieldSoilState==='function'?(fieldSoilState(b)==='fertile'?(fieldSoilBonusActive(b)?'养地（收获 +1）':'养地（明年生效）'):'普通'):'';
  return ['🌾',planted+'/'+beds.length,cropLabel+' · '+(paused===plots.length?'休耕':paused?'部分休耕':'春播'),
   '已播 '+planted+' / '+beds.length+' · 成熟 '+ripe+' · 地力 '+soilText+' · 待运 '+fieldHaulStatus(plots)];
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
 if(!key){const blocked=t==='dorm'?gameApiActiveGuardReason(b,false):'';return ['📖','查看',buildingDefs[t].label,buildingInfo(b).detail+(blocked?' · '+blocked:'')];}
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
  info=buildingInfo(b).detail+(s?' · 公共可用石料 '+productionNumber(s.publicAvailable)+'（堆场 '+productionNumber(s.warehouse)+'） · 待运 '+productionNumber(s.awaitingPickup)+' · 搬运中 '+productionNumber(s.carried)+' · 建设下单即扣石':'');
 }
 if(t==='mine')info=mineralStockText(t,b.x,b.z);
 if(t==='blacksmith')info='每件 2 铁矿 + 1 木材 · '+buildingCacheSummary(b)+' · 全村铁矿 '+n(industrialStockTotal('ore'))+' · 木材 '+n(industrialStockTotal('wood'))+' · 工具容量 '+p2ToolCap();
 if(t==='woodcutter')info='每批 '+buildingDefs.woodcutter.recipe.inputs.wood+' 木材 · '+buildingCacheSummary(b)+' · 全村木材 '+n(industrialStockTotal('wood'));
 if(t==='mill')info=`${buildingCacheSummary(b)} · 在途原粮 ${groundLots.reduce((a,l)=>a+(l.mill===b?l.amount:0),0).toFixed(1)} · 每批最多 ${GRAIN_PROCESS.waterBatch} → 等量面粉`;
 if(t==='hall')info=`手磨每批最多 ${GRAIN_PROCESS.handBatch} · 全村原粮 ${n(totalGrain())} · 面粉 ${n(totalFlour())} · 启用水磨 ${workingMills().length}`;
 if(t==='bakery')info=buildingCacheSummary(b)+' · 面粉 '+n(p2.flour.total())+' · 木柴 '+n(resources.firewood);
 if(t==='tailor')info=buildingCacheSummary(b)+' · 皮革 '+n(resources.leather)+' · 成衣 '+n(resources.clothes);
 return [{stone:'🪨',wood:'🪵',ore:'⛏️',tools:'⚒️',food:'🍞',flour:'🥣',firewood:'🔥'}[key],stock,flowKeys[key]+' · '+(facts?.stop?.reached?'已达停产线':'库存停产线'),[info,productionStopText(facts?.stop),facts?.inputs.map(productionInputText).join('；'),facts?.reason?.label].filter(Boolean).join(' · ')];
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
  return [{label:'已播',value:planted+'/'+beds.length,sub:'格'},{label:'成熟',value:String(ripe),sub:'格待收'},{label:'当季',value:phase,sub:'待运 '+fieldHaulStatus(plots)}];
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
  const tgt=productionTargets().bakery,eff=n(tgt.stock+tgt.pending),flour=n(tgt.flour);
  const fuel=n((resources.firewood||0)+(typeof buildingInputTotal==='function'?buildingInputTotal('firewood')||0:0));
  return [{label:'面粉',value:String(flour),sub:'含建筑缓存'},{label:'木柴',value:String(fuel),sub:'全村可用'},
   {label:'即食谷物',value:String(eff),sub:'目标 '+n(tgt.target)}];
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
  return [{label:'覆盖农田',value:fields+' 格',sub:(tier?tier+' · ':'')+'半径 '+radius+' 格'},
   {label:'可灌畦数',value:beds+' 畦',sub:'夏季生长期逐畦一次'},
   {label:'单畦增益',value:'×'+IRRIGATION_YIELD_MULT,sub:'已完成灌溉的作物'},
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
function renderInspectStats(b){
 const el=$('inspectStats');
 if(!el)return;
 const tiles=siteStatTiles(b);
 const html=tiles.map(t=>`<div class="statTile"><small>${t.label}</small><b>${t.value}</b>${t.sub?`<em>${t.sub}</em>`:''}</div>`).join('');
 if(el.innerHTML!==html)el.innerHTML=html;
 el.dataset.count=String(tiles.length);
}
function refreshSiteStaff(){
 const b=selected?.region?.[0]??selected;
 if(!b)return;
 const done=b.progress>=1,staff=done&&p2.isProductive(b.type),paused=b.active===false;
 const [icon,value,title,detail,diagnosis]=siteFacts(b);
 renderInspectStats(b);
 $('inspectText').textContent=detail;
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
