// Keep the controls mounted while live counts change.
let quickKey='';
function overviewItems(){
 const homes=buildings.filter(b=>b.type==='house'&&b.progress>=1).length;
 const wellbeing=p2.wellbeing.targets(),mood=p2.wellbeing.mood();
 const sites=(done,key,icon,label)=>{
  const list=buildings.flatMap((b,i)=>groupHead(b)&&(b.progress>=1)===done?
   [`<button data-inspect="${i}">${buildingDefs[b.type].label} · ${done?(b.region?b.region.length+' 格':b.active===false?'暂停':'查看'):Math.floor(b.progress*100)+'%'}</button>`]:[]);
  return {key,icon,label,value:list.length,detail:list.length?'': '暂无建筑',actions:list.join('')};
 };
 return [
  {key:'population',icon:'👥',label:'人口 / 住房容量',value:villagers.length+'/'+(5+homes*3),
   detail:`住宅 ${homes} 座 · 空闲 ${villagers.filter(v=>readyWorker(v)&&v.state==='idle').length} 人`,actions:pageButton('居民与劳动力','page:people')},
  {key:'health',icon:'❤️',label:'健康',value:Math.round(resources.health??85),
   detail:`营养 ${wellbeing.nutritionPct}%${wellbeing.starving?' · 断粮':''}`},
  {key:'mood',icon:'🙂',label:'幸福',value:Math.round(mood.value),detail:`${mood.low?'低落':'正常'} · 工作间隔 ${mood.interval} 秒`},
  {key:'season',icon:['🌱','☀️','🍂','❄️'][seasonIndex],label:'当季',value:['春','夏','秋','冬'][seasonIndex],
   detail:'五年挑战 · 独立存档',actions:lesson?lessonButton('tab:plan','五年挑战'):lessonButton('enter','进入挑战')},
  {key:'food',icon:'🍞',label:'口粮与物资',value:Math.floor(resources.food),alert:resources.food<20?'⚠ 存粮告急':'',
   detail:`容量 ${foodCap()} · 原粮 ${totalGrain().toFixed(1)}<br>累计交付口粮 ${deliveries.food.toFixed(1)}<br>${p2.pages.overviewLines.map(fn=>fn()).join('<br>')}`,actions:pageButton('经济与农业','page:economy')},
  {key:'fuel',icon:'🔥',label:'木柴与建材',value:Math.floor(resources.firewood??0),alert:seasonIndex===3&&(resources.firewood??0)<=0?'⚠ 木柴耗尽':'',
   detail:`木材 ${Math.floor(resources.wood)} · 石料 ${Math.floor(resources.stone)}<br>累计交付木柴 ${(deliveries.firewood||0).toFixed(1)} · 木材 ${deliveries.wood.toFixed(1)} · 石料 ${deliveries.stone||0}`,actions:pageButton('经济与农业','page:economy')},
  sites(true,'completed','🏠','已完工建筑'),
  sites(false,'construction','🔨','施工中')
 ];
}
const buildGroups=[
 ['village','🏘️','聚落',['house','granary','watch']],
 ['forest','🌲','林业',['lumber','gather','hunter','woodcutter']],
 ['fields','🌾','农业',['plot','mill']],
 ['industry','⚒️','矿业',['mine','blacksmith']],
 ['land','🛤️','基建',['road','quarry']]
];
const buildPrefsKey='frosthold.buildMenu.v1';
let buildPrefs={};
try{buildPrefs=JSON.parse(localStorage.getItem(buildPrefsKey))||{}}catch{}
let buildGroup=buildGroups.find(g=>g[0]===buildPrefs.group)||buildGroups[0];
function rememberBuild(key){
 if(buildGroup[3].includes(key))buildPrefs[buildGroup[0]]=key;
 buildPrefs.group=buildGroup[0];
 try{localStorage.setItem(buildPrefsKey,JSON.stringify(buildPrefs))}catch{}
}
function buildTabs(){
 return '<div class="buildTabs">'+buildGroups.map(([id,icon,label])=>
  `<button data-category="${id}" title="${label}" aria-label="${label}" aria-pressed="${id===buildGroup[0]}">${icon}</button>`).join('')+'</div>';
}
function buildItems(){
 const sites=buildings.flatMap((b,index)=>groupHead(b)&&(b.progress<1||p2.isProductive(b.type))?[{b,index}]:[]);
 const setting=(key,icon,label,detail)=>{
  const on=workOptions[key];
  return {key,icon,label,value:on?'开':'关',on,detail,
   actions:`<button data-action="work:${key}" aria-pressed="${on}" aria-label="${label}">${on?'关闭':'开启'}</button>`};
 };
 return [
  ...buildGroup[3].map(key=>{
   if(key==='road'||key==='quarry')return quickItems('land').find(i=>i.key===key);
   const [,label,cost,description]=p2.pages.newBuild.find(row=>row[0]===key);
   return {
   key,label,icon:mobileToolIcons[key]||'▦',value:'',detail:cost+'<br>'+description,
   actions:`<button class="primary" data-mode="${key}">选址</button>`
  }}),
  {key:'rotate',icon:'↻',label:'建筑朝向',value:rotation*90+'°',detail:'新建建筑',actions:pageButton('旋转 90°','rotate')},
  setting('haul','🚚','自动搬运',()=>{
   const moving=groundLots.filter(l=>l.worker?.carry).length;
   return `${workOptions.haul?'空闲居民搬运':'生产者自运'} · 待取 ${groundLots.length-moving} 批 · 运输中 ${moving} 批`;
  }),
  setting('crops','🌱','作物显示','田间麦株 · 仅影响显示'),
  setting('move','👣','多点作业','农民沿田边换位 · 建筑工按施工阶段换位'),
  setting('grid','▦','露天堆场点阵','木材、食物、石料库存 · 仅影响显示'),
  {key:'sites',icon:'🏗️',label:'工地与生产建筑',value:sites.length,detail:sites.length?'':'暂无工地或生产建筑',
   actions:()=>sites.map(({b,index})=>{
    const state=b.active===false?'暂停':b.progress<1?'施工中':stockReached(b)?'已达停产线':'生产';
    return `<button data-inspect="${index}">${buildingDefs[b.type].label} · ${state} · ${['','低','中','高'][b.priority||1]}优先级<br><small>${siteStatus(b)}</small></button>`;
   }).join('')}
 ];
}
function quickItems(page){
 if(page==='build')return buildItems();
 if(page==='overview')return overviewItems();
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
   ...Object.entries({farm:'农夫',lumber:'伐木工',woodcutter:'劈柴工',gather:'采集工',mill:'磨工',mine:'矿工',blacksmith:'铁匠',hunter:'猎人'}).map(([key,label])=>{
    const cap=roleCaps[key],current=roleWorkers(key).length;
    const capacity=buildings.reduce((n,b)=>groupHead(b)&&b.progress>=1&&b.active!==false&&roleOf(b)===key?n+(b.staffLimit??maxJobs(b)):n,0);
    return {key,label,icon:mobileToolIcons[key],value:current+'/'+(cap??'∞'),
     detail:`在岗 ${current} · 全图上限 ${cap??'不限'} · 可用岗位 ${capacity}`,
     actions:`<button data-action="cap:${key}:-1" aria-label="降低上限" ${cap===0?'disabled':''}>−</button>
      <button data-action="cap:${key}:1" aria-label="提高上限" ${cap==null?'disabled':''}>＋</button>
      <button data-action="cap:${key}:reset" ${cap==null?'disabled':''}>不限</button>`};
   })
  ];
 }
 if(page==='land'){
  const count=test=>grid.filter(test).length;
  return [
   {key:'road',icon:'🛤️',label:'道路',value:count(t=>t.road),detail:'每格 2 木材 · 移速 +35%',actions:'<button data-mode="road">铺路</button>'},
   {key:'quarry',icon:'🪨',label:'岩石露头',value:count(t=>t.type==='rock'),detail:'开凿 12 秒 · 每块 5 石料 · 不再生',actions:'<button data-mode="quarry">采石</button>'},
   {key:'clearing',icon:'🌲',label:'森林地块',value:count(t=>t.type==='forest'),detail:'工地自动清障 · 每棵树 2 木材 · 每块岩石 1 石料'},
   {key:'tasks',icon:'⛏️',label:'开凿任务',value:excavations.length,
    detail:excavations.map(q=>`(${q.t.x}, ${q.t.z}) · ${q.worker?(q.worker.state==='workingRock'?'开凿中':'前往中'):'待工'} · ${Math.floor(q.progress*100)}%`).join('<br>')||'暂无任务'}
  ];
 }
 const icons={food:'🍞',wood:'🪵',stone:'🪨',firewood:'🔥',tools:'⚒️',ore:'⛏️'};
 return [
  {key:'grain',icon:'🌾',label:'原粮',value:Math.floor(totalGrain()),detail:`启用水磨 ${workingMills().length} 座 · 20 木 8 石`,actions:'<button data-mode="mill">建水磨</button>'},
  {key:'farm',icon:'🧑‍🌾',label:'固定农职',value:resources.autoFarm?'开':'关',detail:`已固定 ${villagers.filter(v=>v.farmPost).length} 人`,actions:pageButton(resources.autoFarm?'关闭':'启用','reserve')},
  ...Object.entries(flowKeys).map(([key,label])=>({
   key,label,icon:icons[key],value:Math.floor(resources[key]||0),detail:()=>stockTrend(key)
  })),
  ...(!lesson?[{key:'challenge',icon:'🏆',label:'五年挑战',value:'5年',detail:'独立存档',actions:lessonButton('enter','进入挑战')}]:[])
 ];
}
function quickPanel(content,page){
 const items=quickItems(page),item=items.find(i=>i.key===quickKey)||items[0];
 const category=page==='build'?buildGroup[0]:'';
 if(content.firstElementChild?.dataset.quickPage!==page||content.firstElementChild.dataset.categoryId!==category){
  content.innerHTML=`<div data-quick-page="${page}" data-category-id="${category}">
   ${category?buildTabs():''}
   <div class="quickAlerts" role="status"></div>
   <div class="toolIcons quickIcons">${items.map(i=>`<button data-quick="${i.key}" aria-label="${i.label}"><span aria-hidden="true">${i.icon}</span><small></small></button>`).join('')}</div>
   <div class="toolInfo quickInfo" id="quickInfo" popover="auto" aria-labelledby="quickTitle"><div class="toolCopy"><strong id="quickTitle"></strong><p></p></div><div class="quickActions"></div></div>
   ${page==='people'?'<button class="toolMore" data-mobile-details="true">居民详情 ›</button>':''}</div>`;
 }
 const alerts=content.querySelector('.quickAlerts'),warning=items.map(i=>i.alert).filter(Boolean).join(' · ');
 if(alerts.textContent!==warning)alerts.textContent=warning;
 const popup=content.querySelector('#quickInfo');
 if(popup)popup.ontoggle=()=>content.querySelectorAll('[data-quick]').forEach(b=>b.setAttribute('aria-pressed',String(popup.matches(':popover-open')&&b.dataset.quick===quickKey)));
 for(const i of items){
  const b=content.querySelector('[data-quick="'+i.key+'"]');
  b.setAttribute('aria-pressed',String(i===item&&popup.matches(':popover-open')));
  b.classList.toggle('remembered',!!category&&buildPrefs[category]===i.key);
  b.title=i.label;
  if(i.on!==undefined)b.dataset.enabled=String(i.on);
  const icon=b.querySelector('span');
  if(icon.textContent!==i.icon)icon.textContent=i.icon;
  b.setAttribute('aria-label',i.label+' '+i.value);
  b.setAttribute('aria-controls','quickInfo');
  b.querySelector('small').textContent=i.key==='sites'?i.label+' · '+i.value:i.value;
 }
 content.querySelector('.quickInfo strong').textContent=item.label+(item.value===''?'':' · '+item.value);
 content.querySelector('.quickInfo p').innerHTML=typeof item.detail==='function'?item.detail():item.detail;
 const actions=content.querySelector('.quickActions');
 const html=typeof item.actions==='function'?item.actions():item.actions||'';
 if(actions.dataset.source!==html){
  actions.dataset.source=html;
  actions.innerHTML=html;
 }
}

// Compact tool pickers. Building names, costs and descriptions come from the shared catalog.
const mobileToolIcons = {
 house:'🏠', plot:'🌾', farm:'🌾', granary:'📦', mill:'⚙️', lumber:'🪓', woodcutter:'🔥',
 gather:'🧺', watch:'🛡️', mine:'⛏️', blacksmith:'⚒️', hunter:'🏹',

};
