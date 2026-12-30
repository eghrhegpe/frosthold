// Keep the controls mounted while live counts change.
let quickKey='';
function quickItems(page){
 if(page==='people'){
  const ready=villagers.filter(readyWorker);
  const crew=(key,icon,label,current,target)=>({
   key,icon,label,value:current+'/'+target,detail:'在岗或前往 '+current+' · 目标 '+target,
   actions:[-1,1].map(n=>`<button data-action="${key}:${n}" aria-label="${n<0?'减少':'增加'}${label}" ${target+n<0||target+n>villagers.length?'disabled':''}>${n<0?'−':'＋'}</button>`).join('')
  });
  return [
   {key:'idle',icon:'👥',label:'空闲居民',value:ready.filter(v=>v.state==='idle').length,
    detail:`全村 ${villagers.length} 人 · 可上岗 ${ready.length} · 安置中 ${villagers.length-ready.length}`},
   crew('builder','🔨','建筑工',villagers.filter(v=>['building','toBuild'].includes(v.state)).length,builderTarget),
   crew('haulers','📦','搬运工',activeHaulers(),haulTarget),
   {key:'posts',icon:'🛠️',label:'生产岗位',value:villagers.filter(v=>onProduction(v)&&p2.isProductive(v.job.type)).length,
    detail:'当前分配人数',actions:'<button data-mobile-details="true" data-posts>全图上限</button>'}
  ];
 }
 const first=ledger[0],last=ledger.at(-1);
 const icons={food:'🍞',wood:'🪵',stone:'🪨',firewood:'🔥',tools:'⚒️',ore:'⛏️'};
 return [
  {key:'grain',icon:'🌾',label:'原粮',value:Math.floor(totalGrain()),detail:`启用水磨 ${workingMills().length} 座 · 20 木 8 石`,actions:'<button data-mode="mill">建水磨</button>'},
  {key:'farm',icon:'🧑‍🌾',label:'固定农职',value:resources.autoFarm?'开':'关',detail:`已固定 ${villagers.filter(v=>v.farmPost).length} 人`,actions:pageButton(resources.autoFarm?'关闭':'启用','reserve')},
  ...Object.entries(flowKeys).map(([key,label])=>{
   const change=(last?.stock[key]||0)-(first?.stock[key]||0);
   return {key,label,icon:icons[key],value:Math.floor(resources[key]||0),
    detail:ledger.length<2?'等待库存采样':`近 ${Math.round(last.time-first.time)} 秒 · 净变 ${change>0?'+':''}${change.toFixed(1)}`};
  })
 ];
}
function quickPanel(content,page){
 const items=quickItems(page),item=items.find(i=>i.key===quickKey)||items[0];
 if(content.firstElementChild?.dataset.quickPage!==page){
  content.innerHTML=`<div data-quick-page="${page}">
   <div class="toolIcons quickIcons">${items.map(i=>`<button data-quick="${i.key}" aria-label="${i.label}"><span aria-hidden="true">${i.icon}</span><small></small></button>`).join('')}</div>
   <div class="toolInfo quickInfo"><div class="toolCopy"><strong></strong><p></p></div><div class="quickActions"></div></div>
   <button class="toolMore" data-mobile-details="true">${page==='people'?'岗位与居民':'库存趋势'} ›</button>
   ${page==='economy'&&!lesson?lessonButton('enter','五年挑战'):''}</div>`;
 }
 for(const i of items){
  const b=content.querySelector('[data-quick="'+i.key+'"]');
  b.setAttribute('aria-pressed',String(i===item));
  b.querySelector('small').textContent=i.value;
 }
 content.querySelector('.quickInfo strong').textContent=item.label+' · '+item.value;
 content.querySelector('.quickInfo p').textContent=item.detail;
 const actions=content.querySelector('.quickActions');
 if(actions.dataset.source!==(item.actions||'')){
  actions.dataset.source=item.actions||'';
  actions.innerHTML=item.actions||'';
 }
}

// Compact tool pickers. Building names, costs and descriptions come from the shared catalog.
const mobileToolIcons = {
 house:'🏠', plot:'🌾', farm:'🌾', granary:'📦', mill:'⚙️', lumber:'🪓', woodcutter:'🔥',
 gather:'🧺', watch:'🛡️', mine:'⛏️', blacksmith:'⚒️', hunter:'🏹',
 road:'🛤️', quarry:'🪨', clearing:'🌲',
};

const mobileToolPages = {
 build: {items:()=>p2.pages.newBuild, details:'生产管理', action:'选址'},
 land: {items:()=>[
  ['road','铺设道路','每格 2 木材','村民经过道路时，移动速度提高 35%。'],
  ['quarry','开凿岩石','产出 5 石料','选择岩石露头，由空闲居民前往开凿。'],
  ['clearing','自动清障','','工地上的树木和碎石由建筑工自动清理，不用手动操作。'],
 ], details:'开发详情', action:'去地图选择'},
};

function mobileToolPicker(page){
 const {items,details}=mobileToolPages[page];
 const buttons=items().map(([id,label])=>`
  <button data-mobile-tool="${id}" aria-label="${label}" aria-pressed="false">
   <span aria-hidden="true">${mobileToolIcons[id]||'▦'}</span>
  </button>`).join('');
 return `<div class="toolPicker">
  <div class="toolIcons">${buttons}</div>
  <div id="mobileToolInfo" class="toolInfo" aria-live="polite">点图标查看用途和成本</div>
  <button class="toolMore" data-mobile-details="true">${details} ›</button>
 </div>`;
}

function showMobileTool(page,button){
 const id=button.dataset.mobileTool, config=mobileToolPages[page];
 const item=config?.items().find(([key])=>key===id);
 if(!item)return;
 const [,name,cost,description]=item;
 $('pageContent').querySelectorAll('[data-mobile-tool]').forEach(el=>{
  el.setAttribute('aria-pressed',String(el===button));
 });
 $('mobileToolInfo').innerHTML=`<div class="toolCopy">
  <strong>${name}</strong>${cost?`<small>${cost}</small>`:''}<p>${description}</p>
 </div>${id==='clearing'?'':`<button class="primary" data-mode="${id}">${config.action}</button>`}`;
}
