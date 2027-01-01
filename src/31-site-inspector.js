let siteView='';
function siteFacts(b){
 const n=Math.floor,t=b.type;
 if(b.progress<1)return ['🔨',n(b.progress*100)+'%','施工进度',siteStatus(b)+' · 在途木材 '+(b.materialsInTransit||0)+' · 施工人员 '+b.workers.length];
 if(isField(b)){
  const plots=fieldGroup(b),beds=plots.flatMap(p=>p.type==='farm'?[p.sown?.[0],p.sown?.[1]]:[p.sown?.[0]]);
  const planted=beds.filter(Boolean).length,ripe=beds.filter(c=>cropStage(c)===4).length;
  const paused=plots.filter(p=>p.fallow).length;
  const cropLabel=fieldCropLabel(b);
  return ['🌾',planted+'/'+beds.length,cropLabel+' · '+(paused===plots.length?'休耕':paused?'部分休耕':'春播'),
   '已播 '+planted+' / '+beds.length+' · 成熟 '+ripe+' · 待运 '+fieldHaulStatus(plots)];
 }
 if(t==='house'){
  const stone=houseVariant(b)==='stone';
  const heatNote=stone?` · 石基保温，${insulationText(b)}（仍会断柴）`:'';
  return ['🛏️',b.active===false?'0':'+'+HOUSE_BEDS,stone?'石基住宅床位':'住宅床位','全村入住 '+villagers.length+' / '+popCap()+' · 木柴 '+n(resources.firewood)+heatNote+(b.active!==false&&popCap()-HOUSE_BEDS<villagers.length?' · 剩余床位不足以关闭':'')];
 }
 if(t==='watch')return ['🏹',raid?Math.ceil(Math.hypot(raid.x-b.x,raid.z-b.z))+'格':'—','哨塔警戒','射程 9 格 · 每秒伤害 3 · '+(raid?'狼群距离 '+Math.hypot(raid.x-b.x,raid.z-b.z).toFixed(1)+' 格':'无狼群')];
 if(t==='granary'||t==='barn')return ['📦',n(storedFood(b)+storedFlour(b))+'/'+storageCapacity(b),'本仓库存','即食口粮 '+storedFood(b).toFixed(1)+' · 面粉 '+storedFlour(b).toFixed(1)+'（非即食） · 在途预留 '+reservedFood(b).toFixed(1)];
 const key=siteStockKey(t),stock=n(resources[key]||0);
 if(!key)return ['📖','查看',buildingDefs[t].label,buildingInfo(b).detail];
 let info='';
 if(t==='lumber'){
  const opts=forestOptions(b),species=(treeSpecies[b.plantSpecies||'oak']||treeSpecies.oak).label;
  info=forestCandidateText(forestryCandidates(b,{cut:true,plant:true}))+' · 补种 '+(opts.plant?species:'已关闭（保存选择：'+species+'）');
 }
 if(t==='hunter'||t==='gather')info='范围内成树 '+forestTrees(b).length+(t==='hunter'?' · 皮革库存 '+n(resources.leather):'');
 if(t==='mine')info=p2MineHasRock(b.x,b.z)?'范围内有岩石':'范围内无岩石';
 if(t==='blacksmith')info='每件 2 铁矿 + 1 木材 · '+buildingCacheSummary(b)+' · 全村铁矿 '+n(resources.ore)+' · 木材 '+n(resources.wood)+' · 工具容量 '+p2ToolCap();
 if(t==='woodcutter')info='每批 2 木材 · '+buildingCacheSummary(b)+' · 全村木材 '+n(resources.wood);
 if(t==='mill')info=`${buildingCacheSummary(b)} · 在途原粮 ${groundLots.reduce((a,l)=>a+(l.mill===b?l.amount:0),0).toFixed(1)} · 每批最多 ${GRAIN_PROCESS.waterBatch} → 等量面粉`;
 if(t==='hall')info=`手磨每批最多 ${GRAIN_PROCESS.handBatch} · 全村原粮 ${n(totalGrain())} · 面粉 ${n(totalFlour())} · 启用水磨 ${workingMills().length}`;
 if(t==='bakery')info=buildingCacheSummary(b)+' · 面粉 '+n(p2.flour.total())+' · 木柴 '+n(resources.firewood);
 if(t==='tailor')info=buildingCacheSummary(b)+' · 皮革 '+n(resources.leather)+' · 成衣 '+n(resources.clothes);
 const fuelAuto=t==='woodcutter'&&b.stopAt==null?` · 自动覆盖目标 ${n(fuelCoverTarget())} 柴`:``;
 return [{wood:'🪵',ore:'⛏️',tools:'⚒️',food:'🍞',flour:'🥣',firewood:'🔥'}[key],stock,flowKeys[key]+' · '+(stockReached(b)?'已达停产线':'库存停产线'),
  info+'。全村库存 '+stock+' · 本楼停产线 '+(b.stopAt??'自动')+fuelAuto];
}
function siteIcon(id,icon,value,label,visibleLabel){
 const el=$(id);
 if(el.title!==label){el.title=label;el.setAttribute('aria-label',label)}
 if(el.querySelector('span').textContent!==icon)el.querySelector('span').textContent=icon;
 if(el.querySelector('small').textContent!==String(value))el.querySelector('small').textContent=value;
 const em=el.querySelector('em');
 if(em&&visibleLabel&&em.textContent!==visibleLabel)em.textContent=visibleLabel;
}
const siteCropControls={barley:'siteCropBarley',beans:'siteCropBeans'};
function setRadioState(button,checked){
 if(!button)return;
 button.classList.toggle('active',!!checked);
 button.setAttribute('aria-checked',String(!!checked));
}
function refreshSiteCrop(b){
 const active=fieldCropId(b);
 for(const [cropId,id] of Object.entries(siteCropControls))setRadioState($(id),active===cropId);
}
function refreshSiteStaff(){
 const b=selected?.region?.[0]??selected;
 if(!b)return;
 const done=b.progress>=1,staff=done&&p2.isProductive(b.type),paused=b.active===false;
 const [icon,value,title,detail]=siteFacts(b);
 const dataLabel=title.includes('库存')?'库存':title.includes('进度')?'进度':title.includes('床位')?'床位':title.includes('警戒')?'警戒':(title.includes('大麦')||title.includes('豆类')||title.includes('混种'))?'农田':'说明';
 siteIcon('siteData',icon,value,title,dataLabel);
 $('siteData').classList.toggle('stopped',done&&stockReached(b));
 const detailOpen=siteView==='data'||siteView==='remove';
 $('siteData').setAttribute('aria-expanded',String(siteView==='data'));
 $('staffSetting').hidden=!staff;
 $('prioritySetting').hidden=done&&!staff&&b.type!=='hall';
 const rank=b.priority||1;
 for(const button of document.querySelectorAll('#sitePriority [role="radio"]'))setRadioState(button,Number(button.dataset.priority)===rank);
 const task=done?({house:'床位',granary:'收储',watch:'警戒',hall:'手磨'}[b.type]||'生产'):'施工';
 siteIcon('siteToggle',paused?'▶':'Ⅱ',paused?'已暂停':task,(paused?'恢复':'暂停')+task,'生产开关');
 $('siteToggle').setAttribute('aria-checked',String(!paused));
 $('siteToggle').disabled=done&&b.type==='house'&&!paused&&popCap()-HOUSE_BEDS<villagers.length;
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
 const cropControlsVisible=done&&isField(b);
 if(cropControlsVisible)refreshSiteCrop(b);

 const remove=siteView==='remove',data=detailOpen&&!remove;
 $('inspectDetail').hidden=!detailOpen;
 $('siteTarget').hidden=!(data&&done&&siteStockKey(b.type));
 $('siteSow').hidden=!(data&&done&&isField(b));
 $('siteCrop').hidden=!(data&&done&&isField(b));
 $('demolish').hidden=!remove;
 $('siteSow').textContent=fieldGroup(b).every(p=>p.fallow)?'恢复春播':'暂停播种';
 const supply=(b?.type==='mine'||b?.type==='blacksmith')?productionTargets():null;
 const automatic=b?.type==='woodcutter'?fuelCoverTarget():b?.type==='mine'?supply.ore.target:b?.type==='blacksmith'?supply.tools.autoTarget:null;
 const cappedManual=b?.type==='blacksmith'&&b.stopAt!=null&&b.stopAt>supply.tools.cap;
 $('targetValue').textContent=cappedManual?`${supply.tools.cap}（上限）`:b.stopAt??(automatic!=null?`自动 ${Math.floor(automatic)}`:'∞');
 $('targetValue').title=cappedManual?`设置 ${b.stopAt}，受工具仓容 ${supply.tools.cap} 限制`:'';
 $('targetMinus').disabled=b.stopAt===0;
 $('targetReset').textContent=automatic!=null?'自动':'不限';
 $('targetReset').disabled=b.stopAt==null;
 if(remove){
  $('siteHeading').textContent='拆除 · '+buildingDefs[b.type].label;
  const blocked=done&&(b.type==='granary'||b.type==='barn')&&storedFood(b)+storedFlour(b)>1e-6?(b.type==='barn'?'仓库仍有库存':'粮仓仍有库存'):$('siteToggle').disabled?'剩余床位不足':'';
  $('inspectText').textContent=blocked||(b.region?'仅拆除所选地格':'回收木材 '+(done?Math.floor((buildingDefs[b.type].cost.wood||0)*.35):b.materialsDelivered||0));
  $('demolish').disabled=!!blocked||b.type==='hall';
 }else if(data){
  $('siteHeading').textContent=title+(paused?' · '+task+'已关闭':'');
  $('inspectText').textContent=detail;
 }
}
function setSiteView(view){
 siteView=view;refreshSiteStaff();
 if(view)$('inspectDetail').scrollIntoView?.({block:'nearest'});
}
$('siteData').onclick=()=>setSiteView(siteView==='data'?'':'data');
$('openRemoval').onclick=()=>setSiteView('remove');
for(const [id,delta] of Object.entries({targetMinus:-1,targetPlus:1,targetReset:0})){
 $(id).onclick=()=>{
  const b=selected;if(!b)return;
  const key=siteStockKey(b.type),step=key==='tools'?1:5;
  const value=delta?Math.max(0,(b.stopAt??Math.floor(resources[key]||0))+delta*step):null;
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
for(const [cropId,id] of Object.entries(siteCropControls)){
 $(id).onclick=()=>{
  const b=selected?.region?.[0]??selected;
  if(!b||b.removed||!isField(b)||!cropDefinitions[cropId])return;
  const r=uiGameAction({type:'setFieldCrop',buildingId:b.id,crop:cropId});
  if(!r.ok)return;
  refreshSiteStaff();
  if(selected)refreshInspect(selected);
  save();
 };
}

function siteClearingText({automaticRemaining,manualRemaining,manualAssigned}){
 const parts=[];
 if(automaticRemaining)parts.push('施工队剩余 '+automaticRemaining+' 处');
 if(manualRemaining)parts.push('独立清障 '+manualRemaining+' 格（已派工 '+manualAssigned+' 格）');
 return parts.join(' · ');
}
function siteStatus(b,work){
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
