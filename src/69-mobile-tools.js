// All icons share a 24-unit grid. Only known keys are interpolated into SVG.
const hudPaths={
 map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15',
 overview:'M2 21h20M4 21v-7l4-4 4 4v7m0-7 4-4 4 4v7M9 11V7l3-4 3 4v4m-3-3v1m4 12v-4h2v4',
 build:'M10 10 3 17a2 2 0 0 0 3 3l7-7M6 7l5-5 4 1 7 7-4 4-7-7z',
 economy:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
 people:'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2 20a6.5 6 0 0 1 13 0M16 5a3 3 0 0 1 0 6m1 3a6 6 0 0 1 5 6',
 land:'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
 food:'M3 21 16 8q-1-6 5-6 1 7-5 6m-4 4q-5-2-3-8 5 2 3 8 2 5 8 3-2-5-8-3m-5 5q-5-2-3-8 5 2 3 8 2 5 8 3-2-5-8-3',
 wood:'M2 16a4 4 0 1 0 8 0 4 4 0 1 0-8 0m2-3L16 4a4 4 0 0 1 5 6L9 19M13 10l5-4M6 16h.1',
 stone:'m2 16 4-9 9-4 6 6 1 8-9 4-9-2zM6 7l5 5 10-3m-10 3 2 9',
 firewood:'M12 2c1 5-6 7-6 12a7 7 0 1 0 14-1l-3-4-1 4q1-7-4-11zM11 20q-2-3 2-6 4 4 1 7',
 sun:'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
 compass:'M20 8a9 9 0 1 0 0 8M20 3v5h-5m-7 8 3-6 5-2-2 5z',
 target:'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M12 2v5m0 10v5M2 12h5m10 0h5m-10 0h.1',
 close:'M6 6l12 12M6 18 18 6',
 rotate:'M20 9a8 8 0 1 0 0 6m0-11v5h-5',
 house:'M2 11l10-8 10 8M5 9v12h14V9M10 21v-7h4v7M16 6V4h2v4',
 granary:'m4 8 8-5 8 5v2H4zM6 10v10h12V10M6 14h12m-6 0v6M4 21h16',
 mill:'M4 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0M4 11h16m-8-8v16M6 5l12 12M6 17 18 5M2 21h20',
 plot:'m2 10 10-6 10 6-10 6zM2 14l10 6 10-6M6 12l10-6m-6 9 10-6',
 lumber:'M4 20 17 3l3 2L7 22zm10-13-4-3-7 6q3 5 7 3m7-5 3 2 2-3-3-2',
 woodcutter:'M3 18l18 3m0-3L3 21M11 2c1 4-4 5-4 9a5 5 0 1 0 10 0l-2-4-1 3z',
 gather:'M3 10h18l-2 10H5zM6 10l4-7m8 7-4-7M9 14v3m6-3v3',
 watch:'M3 8l9-6 9 6zM6 8v5h12V8M8 13l-2 8m10-8 2 8M8 14l9 7m-10 0 9-7',
 stonePit:'M2 5h20v14H2zM2 9h5v4h5v3h10M17 5v5h5',
 mine:'m3 19 12-12 2 2L5 21zM4 4q6 0 11 6t5 10q2-9-5-14Q9 2 4 4z',
 blacksmith:'M3 19h18m-14 0 2-6h7l2 6M3 7h12V4h6v6l-5 3H9zM9 7V4H4v3',
 hunter:'M5 4q15-1 15 15L5 4zM3 21 20 4m-5 0h5v5M4 17l3 3',
 tailor:'M8 3a4 4 0 0 0 8 0l6 4-3 5-2-1v10H7V11l-2 1-3-5z',
 barn:'m2 10 4-5 6-2 6 2 4 5M4 9v12h16V9m-12 12v-9h8v9m-8-9 8 9m0-9-8 9',
 market:'M5 4h14l3 6q-2 5-7 1-3 4-6 0-5 4-7-1zM5 13v8h14v-8m-9 8v-6h4v6M10 4l-1 7m5-7 1 7',
 tradingPost:'M12 3v18m-6 0h12M3 6h18M6 6l-4 9q4 4 8 0zm12 0-4 9q4 4 8 0z',
 school:'m2 9 10-5 10 5-10 5zM6 12v5l6 3 6-3v-5m4-3v7',
 dorm:'M3 4v16m18 0v-7H3m12 0V8H9v5M3 17h18',
 road:'M3 21 8 3h8l5 18M12 5v2m0 4v3m0 4v3',
 quarry:'M3 20l3-9 6-3 5 5 3 7zm3-9 7 4 4-2m-4 2-1 5M15 7l3-4 4 7',
 clearing:'M12 2l7 9h-3l5 7H3l5-7H5zM12 18v4'
};
function hudIcon(key){
 return `<svg class="uiIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="${hudPaths[key]||hudPaths.land}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',hudIcon(el.dataset.icon)));

const mobileToolPages = {
 build: {title:'建造',items:()=>buildSeqVisibleRows(p2.familyBuildRows?p2.familyBuildRows():p2.pages.newBuild), details:'生产管理', action:'选址'},
 land:{title:'规划',details:'开发详情'},
 overview:{title:'聚落',details:'聚落详情'},
 economy:{title:'经济',details:'经济详情'}
};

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
  {key:'population',icon:'👥',label:'人口 / 住房容量',value:villagers.length+'/'+popCap(),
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
  sites(false,'construction','🔨','施工中'),
  setting('crops','🌱','作物显示','田间麦株 · 仅影响显示'),
  setting('grid','▦','露天堆场点阵','木材、食物、石料库存 · 仅影响显示')
 ];
}
const buildGroups=[
 ['village','house','聚落',['house','granary','watch']],
 ['forest','wood','林业',['lumber','gather','hunter','woodcutter']],
 ['fields','food','农业',['plot','mill']],
 ['industry','build','工业',['mine','blacksmith','stonePit','tailor']],
 ['land','road','基建',['road','quarry']]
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
   `<button data-category="${id}" title="${label}" aria-label="${label}" aria-pressed="${id===buildGroup[0]}">${hudIcon(icon)}${label}</button>`).join('')+'</div>';
}
function setting(key,icon,label,detail){
 const on=workOptions[key];
 return {key,icon,label,value:on?'开':'关',on,detail,
  actions:`<button data-action="work:${key}" aria-pressed="${on}" aria-label="${label}">${on?'关闭':'开启'}</button>`};
}
function buildItems(){
 const rows=mobileToolPages.build.items();
 const groupKeys=buildGroup[3].filter(k=>['road','quarry'].includes(k)||rows.some(row=>row[0]===k));
 if(buildGroup[0]==='village')for(const [key] of rows){
  if(!buildGroups.some(g=>g[3].includes(key)))groupKeys.push(key);
 }
 const sites=buildings.flatMap((b,index)=>groupHead(b)&&(b.progress<1||p2.isProductive(b.type))?[{b,index}]:[]);
 return [
   ...groupKeys.map(key=>{
    if(key==='road'||key==='quarry')return {...quickItems('land').find(i=>i.key===key),icon:hudIcon(key)};
   const [,label,cost,description]=rows.find(row=>row[0]===key);
   return {
   key,label,portrait:true,icon:hudIcon(key),cost,value:'',detail:cost+'<br>'+description,
   actions:`<button class="primary" data-mode="${key}">选址</button>`
  }}),
   ...(buildSeqActive()&&!buildSeqUnlockedAll?[{
    key:'stage',label:'建造阶段',value:(buildSeqState().index+1)+'/'+BUILD_STAGES.length,
    detail:buildSeqStageHint,actions:buildSeqBannerHtml
   }]:[]),
   {key:'sites',icon:hudIcon('build'),label:'工地与生产建筑',value:sites.length,detail:sites.length?'':'暂无工地或生产建筑',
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
  const ready=villagers.filter(readyWorker),builders=builderCount();
  const sites=buildings.filter(b=>b.progress<1&&b.active!==false);
  const waiting=groundLots.filter(l=>!l.worker);
  const full=waiting.filter(l=>!hasRoom({...l})).length;
  const blocked=waiting.filter(l=>!walkable(Math.floor(l.x+HALF),Math.floor(l.z+HALF))).length;
  const ripe=buildings.filter(b=>isField(b)&&b.active!==false&&b.sown?.some(c=>cropStage(c)===4)).length;
  const exhausted=buildings.some(b=>b.type==='lumber'&&b.progress>=1&&b.active!==false&&!b.forestMode&&!forestWork(b)&&[...stumps].some(i=>forestRange(b,i)));
  return [
   {key:'idle',icon:'👥',label:'空闲居民',value:ready.filter(v=>v.state==='idle').length,
    detail:`全村 ${villagers.length} 人 · 可上岗 ${ready.length} · 未成年或安置中 ${villagers.length-ready.length}${exhausted?" · 林场无树可砍，切换轮伐补种":""}`},
   {key:'builder',icon:'🔨',label:'正在施工',value:builders,
    detail:'每处工地 1 人 · '+sites.length+' 处未完工 · 送材 '+ready.filter(v=>v.state==='toSupply'||v.state==='toSite').length+' 人'+(sites.length?' · '+siteStatus(sites.find(b=>!b.workers.length)||sites[0]):'')},
   {key:'haulers',icon:'📦',label:'正在搬运',value:activeHaulers(),
    detail:'待取 '+waiting.length+' 批'+(full?' · '+full+' 批缺仓容，腾出库存':'')+(blocked?' · '+blocked+' 批取货点受阻，清理通道':'')},
   ...Object.entries({farm:'农夫',lumber:'伐木工',woodcutter:'劈柴工',gather:'采集工',mill:'磨工',mine:'矿工',blacksmith:'铁匠',hunter:'猎人'}).map(([key,label])=>{
    const cap=roleCaps[key],current=primaryCrew(key).length;
    const capacity=buildings.reduce((n,b)=>groupHead(b)&&b.progress>=1&&b.active!==false&&roleOf(b)===key?n+(b.staffLimit??maxJobs(b)):n,0);
    return {key,label,icon:mobileToolIcons[key],value:current+'/'+(cap??'∞'),
     detail:`在岗 ${current} · 全图上限 ${cap??'不限'} · 可用岗位 ${capacity}${key==="farm"?" · 成熟待收 "+ripe+" 格":""}`,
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
   {key:'quarry',icon:'🪨',label:'岩石露头',value:count(t=>t.type==='rock'),detail:'开凿 '+stoneSeconds()+' 秒 · 每块 5 石料 · 不再生',actions:'<button data-mode="quarry">采石</button>'},
   {key:'clearing',icon:'🌲',label:'森林地块',value:count(t=>t.type==='forest'),detail:'工地自动清障 · 每棵树 2 木材 · 每块岩石 5 石料'},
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
// The overview has visible names even without icons; HUD values are not repeated in its shortcuts.
const overviewGroups=[
 ['概况',[['health','健康'],['mood','幸福'],['completed','已完工'],['construction','施工中']]],
 ['地图显示',[['crops','作物显示'],['grid','堆场点阵']]],
 ['更多详情',[['population','人口'],['food','口粮'],['fuel','木柴'],['season','五年挑战']]]
];
function overviewQuickGroups(){
 return overviewGroups.map(([title,entries],index)=>`<section class="settlementQuickGroup${index===2?' settlementLinks':''}" aria-label="${title}">
  <h3>${title}</h3><div>${entries.map(([key,label])=>`<button data-quick="${key}"><span>${label}</span><small${index===2?' hidden':''}></small></button>`).join('')}</div></section>`).join('');
}
function quickPanel(content,page){
 const items=quickItems(page),item=items.find(i=>i.key===quickKey)||items[0];
 const settlement=page==='overview';
 const category=page==='build'?buildGroup[0]:'';
 const keys=items.map(i=>i.key).join(',');
 if(content.firstElementChild?.dataset.quickPage!==page||content.firstElementChild.dataset.keys!==keys||content.firstElementChild.dataset.categoryId!==category){
  content.innerHTML=`<div data-keys="${keys}" data-quick-page="${page}" data-category-id="${category}">
   ${category?buildTabs():''}
   <div class="quickAlerts" role="status"></div>
   ${category&&!items.some(i=>i.portrait||i.key==='road')?'<p class="pageSub">本类建筑尚未解锁，完成地图上的阶段目标后再来看看。</p>':''}
    ${settlement?overviewQuickGroups():`<div class="toolIcons quickIcons">${items.filter(i=>i.key!=='stage').map(i=>`<button data-quick="${i.key}" aria-label="${i.label}"><span aria-hidden="true">${i.icon}</span><small></small>${i.portrait?`<span class="buildCost">${i.cost.replace(/木材/g,'木').replace(/石料/g,'石').replace(/\s/g,'')}</span>`:''}</button>`).join('')}</div>`}
   ${items.some(i=>i.key==='stage')?'<button class="unlockGuide" data-quick="stage" aria-controls="quickInfo">查看解锁条件 ›</button>':''}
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
   if(i.key==='stage')continue;
   if(settlement){
    const value=b.querySelector('small');
    if(!value.hidden){
     const text=i.on===undefined?String(i.value):i.on?'开启':'关闭';
     if(value.textContent!==text)value.textContent=text;
    }
    b.setAttribute('aria-controls','quickInfo');
    continue;
   }
  b.classList.toggle('remembered',!!category&&buildPrefs[category]===i.key);
  b.title=i.label;
  if(i.on!==undefined)b.dataset.enabled=String(i.on);
  const icon=b.querySelector('span');
  if(i.portrait){
   if(!icon.dataset.portrait){icon.dataset.portrait=i.key;showBuildingPortrait(icon,i.key)}
  }else if(!category&&icon.textContent!==i.icon)icon.textContent=i.icon;
  b.setAttribute('aria-label',i.label+' '+(i.cost||i.value));
  b.setAttribute('aria-controls','quickInfo');
  b.querySelector('small').textContent=category?i.label+(i.value===''?'':' · '+i.value):i.value;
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
 barn:'🏚️',stonePit:'🪨',tailor:'🧵',market:'🛒',tradingPost:'⚖️',school:'📚',dorm:'🛏️',
 house:'🏠', plot:'🌾', farm:'🌾', granary:'📦', mill:'⚙️', lumber:'🪓', woodcutter:'🔥',
 gather:'🧺', watch:'🛡️', mine:'⛏️', blacksmith:'⚒️', hunter:'🏹',

};
