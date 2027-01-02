// All icons share a 24-unit grid. Only known keys are interpolated into SVG.
const hudPaths={
 map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15',
 overview:'M2 21h20M4 21v-7l4-4 4 4v7m0-7 4-4 4 4v7M9 11V7l3-4 3 4v4m-3-3v1m4 12v-4h2v4',
 build:'M10 10 3 17a2 2 0 0 0 3 3l7-7M6 7l5-5 4 1 7 7-4 4-7-7z',
 economy:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
 people:'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2 20a6.5 6 0 0 1 13 0M16 5a3 3 0 0 1 0 6m1 3a6 6 0 0 1 5 6',
 land:'M2 20 8 10l4 5 3-3 7 8H2zm4-2h2m2 0h2m2 0h2m2 0h2',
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
 bakery:'M4 11c0-3 2-5 5-5h6c3 0 5 2 5 5v5c0 2-2 3-4 3H8c-2 0-4-1-4-3zM8 11v8m8-8v8M10 7l1 4m3-4-1 4',
 barn:'m2 10 4-5 6-2 6 2 4 5M4 9v12h16V9m-12 12v-9h8v9m-8-9 8 9m0-9-8 9',
 market:'M5 4h14l3 6q-2 5-7 1-3 4-6 0-5 4-7-1zM5 13v8h14v-8m-9 8v-6h4v6M10 4l-1 7m5-7 1 7',
 tradingPost:'M12 3v18m-6 0h12M3 6h18M6 6l-4 9q4 4 8 0zm12 0-4 9q4 4 8 0z',
 school:'m2 9 10-5 10 5-10 5zM6 12v5l6 3 6-3v-5m4-3v7',
 dorm:'M3 4v16m18 0v-7H3m12 0V8H9v5M3 17h18',
 road:'M3 21 8 3h8l5 18M12 5v2m0 4v3m0 4v3',
 stoneRoad:'M3 21 8 3h8l5 18M4 11h16M6 16h12M8 7h8',
 fell:'M12 2 4 13h4l-5 5h18l-5-5h4ZM12 18v4',
 clearLand:'M7 3 2 13h10ZM7 13v7M10 20l3-7 5-3 4 10Z',
 demolish:'M4 20 18 6l-3-3L1 17zM14 4l6 6M8 20h12',
 quarry:'M3 20l3-9 6-3 5 5 3 7zm3-9 7 4 4-2m-4 2-1 5M15 7l3-4 4 7',
 clearing:'M12 2l7 9h-3l5 7H3l5-7H5zM12 18v4'
};
function hudIcon(key){
 return `<svg class="uiIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="${hudPaths[key]||hudPaths.land}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',hudIcon(el.dataset.icon)));

const mobileToolPages = {
 build: {title:'建造',details:'生产管理'},
 land:{title:'土地',details:'土地管理'},
 overview:{title:'聚落',details:'聚落详情'},
 economy:{title:'经济',details:'经济详情'}
};

// Keep the controls mounted while live counts change.
let quickKey='';
let economyKey='food';
function overviewItems(){
  const wellbeing=p2.wellbeing.targets(),mood=p2.wellbeing.mood();
 const sites=(done,key,icon,label)=>{
  const list=buildings.flatMap((b,i)=>groupHead(b)&&(b.progress>=1)===done?
   [`<button data-inspect="${i}">${buildingDefs[b.type].label} · ${done?(b.region?b.region.length+' 格':b.active===false?'暂停':'查看'):Math.floor(b.progress*100)+'%'}</button>`]:[]);
  return {key,icon,label,value:list.length,detail:list.length?'': '暂无建筑',actions:list.join('')};
 };
 return [
  {key:'health',icon:'❤️',label:'健康',value:Math.round(resources.health??85),
   detail:`营养 ${wellbeing.nutritionPct}%${wellbeing.starving?' · 断粮':''}`},
  {key:'mood',icon:'🙂',label:'幸福',value:Math.round(mood.value),detail:`${mood.low?'低落':'正常'} · 工作间隔 ${mood.interval} 秒`},
  sites(true,'completed','🏠','已完工建筑'),
  sites(false,'construction','🔨','施工中'),
  setting('crops','🌱','作物显示','田间麦株 · 仅影响显示'),
  setting('grid','▦','露天堆场点阵','木材、食物、石料库存 · 仅影响显示')
 ];
}
// 分类按玩家目标组织：仓储与道路同属物流；市集是效率/营养服务，贸易站是对外商队，
// 二者都不负责聚落内部搬运。土地工具只保留框选类地形操作。
const buildGroups=[
 ['village','house','聚落',['house','watch','school','dorm']],
 ['food','food','食物',['gather','plot','well','waterwheel','channel','fisher','hunter','mill','bakery']],
 ['production','build','生产',['lumber','woodcutter','stonePit','mine','blacksmith','tailor']],
 ['logistics','granary','物流',['road','stoneRoad','granary','barn','warehouse']],
 ['trade','market','贸易',['market','tradingPost']],
 ['land','land','土地工具',['quarry','fell','clearLand','demolish']]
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
 return {key,icon,label,value:on?'开':'关',on,detail};
}
function buildItems(){
 const rows=p2.familyBuildRows?p2.familyBuildRows():p2.pages.newBuild;
 const groupKeys=buildGroup[3].filter(k=>['road','stoneRoad','quarry','fell','clearLand','demolish'].includes(k)||rows.some(row=>row[0]===k));
 if(buildGroup[0]==='village')for(const [key] of rows){
  if(!buildGroups.some(g=>g[3].includes(key)))groupKeys.push(key);
 }
 return groupKeys.map(key=>{
  if(key==='road')return {key,label:'道路',cost:roadPriceText(),description:`移速 +${Math.round((ROAD_SPEED_MULT-1)*100)}%，桥梁可跨水域`};
  if(key==='stoneRoad')return {key,label:'石路',cost:stoneRoadPriceText(),description:`移速 +${Math.round((STONE_ROAD_SPEED_MULT-1)*100)}%，耗石料、仅陆地；木路可原地升级，不新建石桥`};
  if(key==='fell')return {key,label:'伐木',cost:'每棵成树 '+CLEAR_TREE_WOOD+' 木材',description:'框选树木，幼树无产出'};
  if(key==='clearLand')return {key,label:'清理树石',cost:'同时伐木和采石',description:'框选区域派工'};
  if(key==='quarry')return {key,label:'开凿岩石',cost:'每块 1 石料',description:'框选岩石露头'};
  if(key==='demolish')return {key,label:'拆除',cost:'退部分木材',description:'框选拆除树木、岩石、道路与建筑；树石派工清理，建筑与道路按规则回收'} ;
  const [,label,cost,description]=rows.find(row=>row[0]===key);
  return {key,label,cost:buildCostText(key),description,portrait:true};
 });
}
function buildCardStatus(key){
 const {shortage}=buildEntryAvailability(key);
 return {reason:shortage,condition:'',fullCondition:''};
}
function buildCatalog(content){
 const items=buildItems(),keys=items.map(i=>i.key).join(',');
 const current=content.firstElementChild?.dataset;
 if(current?.quickPage!=='build'||current.categoryId!==buildGroup[0]||current.keys!==keys){
  content.innerHTML=`<div data-quick-page="build" data-category-id="${buildGroup[0]}" data-keys="${keys}">
   ${buildTabs()}<div class="toolIcons quickIcons">${items.map(i=>`<button type="button" data-build-card="${i.key}" title="${i.description}">
    <span class="buildPicture" aria-hidden="true">${hudIcon(i.key)}</span><small>${i.label}</small>
    <span class="buildCost">${i.cost}</span><span class="buildStatus"></span><span class="buildCondition"></span><span class="buildFact"></span><span class="buildUpgrade"></span></button>`).join('')}</div></div>`;
  const tabs=content.querySelector('.buildTabs'),activeTab=tabs?.querySelector('[aria-pressed="true"]');
  if(tabs&&activeTab)tabs.scrollLeft=Math.max(0,activeTab.offsetLeft-(tabs.clientWidth-activeTab.offsetWidth)/2);
  items.filter(i=>i.portrait).forEach(i=>{
   const icon=content.querySelector(`[data-build-card="${i.key}"] .buildPicture`);
   icon.dataset.portrait=i.key;
   showBuildingPortrait(icon,i.key);
  });
 }
 for(const item of items){
  const {key,description}=item;
  const button=content.querySelector(`[data-build-card="${key}"]`);
  const {reason,condition,fullCondition}=buildCardStatus(key);
  button.disabled=!!reason;
  button.removeAttribute('data-stage-locked');
  button.classList.toggle('remembered',!reason&&buildPrefs[buildGroup[0]]===key);
  const title=[description,reason,fullCondition].filter(Boolean).join('\n');
  if(button.title!==title)button.title=title;
  for(const [selector,text] of [['.buildCost',item.cost],['.buildStatus',''],['.buildCondition',condition],['.buildFact',typeof buildingFact==='function'?buildingFact(key):''],['.buildUpgrade',typeof buildingUpgradeHint==='function'?buildingUpgradeHint(key):'']]){
   const node=button.querySelector(selector);
   if(node.textContent!==text)node.textContent=text;
  }
 }
}
function quickItems(page){
 if(page==='overview')return overviewItems();
 if(page==='people'){
  const ready=villagers.filter(readyWorker),builders=builderCount();
  const sites=buildings.filter(b=>b.progress<1&&b.active!==false);
  const waiting=groundLots.filter(l=>!l.worker);
  const full=waiting.filter(l=>!hasRoom({...l})).length;
  const blocked=waiting.filter(l=>!walkable(Math.floor(l.x+HALF_W),Math.floor(l.z+HALF_H))).length;
  const ripe=buildings.filter(b=>isField(b)&&b.active!==false&&b.sown?.some(c=>cropStage(c)===4)).length;
  return [
   {key:'idle',icon:'👥',label:'空闲居民',value:ready.filter(v=>v.state==='idle').length,
    detail:`全村 ${villagers.length} 人 · 可上岗 ${ready.length} · 未成年或安置中 ${villagers.length-ready.length}`},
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
   (()=>{const pending=roadJobs.map(j=>{const t=grid[j.z*GRID_W+j.x],pct=Math.floor((j.progress||0)*100),status=j.worker?(j.worker.state==='workingRoad'?'施工中':'居民前往中'):'等待空闲居民';return {t,j,pct,status}});
    return {key:'road',icon:'🛤️',label:'道路',short:'道路',value:count(t=>t.road),
     detail:roadPriceText()+' · 石路 '+stoneRoadPriceText()+' · 需居民施工 · 木路移速 +'+Math.round((ROAD_SPEED_MULT-1)*100)+'% / 石路 +'+Math.round((STONE_ROAD_SPEED_MULT-1)*100)+'%'+(pending.length?'<br>在建道路 '+pending.length+' 格：'+pending.map(x=>`${x.j.upgrade?'升级石路':x.j.stone?'石路':x.j.bridge?'桥梁':'道路'} (${x.j.x}, ${x.j.z}) ${x.pct}% · ${x.status}`).join('；'):''),
      actions:pending.map(x=>`<button data-cancel-road="${x.j.x},${x.j.z}">取消 (${x.j.x},${x.j.z}) 退 ${x.j.stone?roadPriceStone(false)+' 石':roadJobPaidWood(x.t)+' 木'}</button>`).join('')};
    })(),
    {key:'quarry',icon:'🪨',label:'岩石露头',short:'岩石',value:count(t=>t.type==='rock'),detail:'开凿 '+surfaceRockWorkSeconds(null)+' 秒 · 每块 1 石料 · 不再生'},
    {key:'clearing',icon:'🌲',label:'森林地块',short:'森林',value:standingTrees().size,detail:'每棵成树 '+CLEAR_TREE_WOOD+' 木材 · 每块岩石 1 石料'},
   {key:'tasks',icon:'⛏️',label:'清障任务',short:'清障',value:excavations.length,
    detail:excavations.map(q=>`${q.t.roadSite?'道路 · ':''}${q.trees?'伐木':'采石'} (${q.t.x}, ${q.t.z}) · ${q.worker?(q.worker.state==='workingRock'?'清理中':'前往中'):'待工'} · ${Math.floor(q.progress*100)}%`).join('<br>')||'暂无任务'}
  ];
 }
  const icons={food:'🍞',flour:'🥣',wood:'🪵',stone:'🪨',firewood:'🔥',tools:'⚒️',ore:'⛏️'};
 return [
  ...Object.entries(flowKeys).map(([key,label])=>({
    key,label,short:{grain:'原粮',food:'口粮',flour:'面粉',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'}[key],icon:icons[key],value:Math.floor(typeof industrialStockTotal==='function'?industrialStockTotal(key):(resources[key]||0)),detail:()=>{
     const extra=key==='food'?`储存上限 ${foodCap()}${resources.food<20?' · 存粮告急':''}`:
      key==='firewood'&&seasonIndex===3&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))<=1e-8?'木柴耗尽，冬季取暖受影响':'';
     const wh=typeof industrialWarehouseSlots==='function'&&industrialWarehouseSlots(key)&&typeof industrialWarehouseTotal==='function'?industrialWarehouseTotal(key):0;
     const split=wh>0?`中央 ${Math.floor(resources[key]||0)} · 工业堆场 ${Math.floor(wh)}<br>`:'';
     return (extra?extra+'<br>':'')+split+stockTrend(key);
    }
  })),
   {key:'grain',icon:'🌾',label:'原粮',value:Math.floor(totalGrain()),detail:`可直接食用 · 面粉 ${Math.floor(totalFlour())}（非即食）· 面包 ${Math.floor(Number(resources.foodTypes?.bread)||0)} · 水磨 ${workingMills().length} 座 · 20 木 8 石`,actions:'<button data-mode="mill">建水磨</button>'},
   {key:'farm',icon:'🧑‍🌾',label:'固定农职',value:resources.autoFarm?'开':'关',detail:`已固定 ${villagers.filter(v=>v.farmPost).length} 人`,actions:pageButton(resources.autoFarm?'关闭':'启用','reserve')}
 ];
}
// Settlement metrics and display settings stay here; resources and population live where they are managed.
const overviewGroups=[
 ['概况',[['health','健康'],['mood','幸福'],['completed','已完工'],['construction','施工中']]],
 ['地图显示',[['crops','作物显示'],['grid','堆场点阵']]]
];
const overviewGroupSlug={概况:'metrics','地图显示':'display'};
function overviewQuickGroups(){
 return overviewGroups.map(([title,entries])=>{
  const slug=overviewGroupSlug[title]||'metrics';
  const kind=slug==='display'?'switch':'chip';
  return `<section class="settlementQuickGroup settlementQuickGroup--${slug}" data-group="${slug}" aria-label="${title}">
  <h3>${title}</h3><div>${entries.map(([key,label])=>`<button data-quick="${key}" data-kind="${kind}"${kind==='switch'?' role="switch" aria-checked="false"':''}><span>${label}</span><small></small></button>`).join('')}</div></section>`;
 }).join('');
}
function quickButtonHtml(i){
 return `<button data-quick="${i.key}" aria-label="${i.label}"><span class="quickIcon" aria-hidden="true">${i.icon}</span><span class="quickLabel"></span><small class="quickValue"></small></button>`;
}
// 经济页把库存资源和设置/入口分成两组，避免开关、挑战入口与数字资源混排。
const ECON_QUICK_GROUPS=[
 {id:'stock',title:'库存资源',keys:['grain','food','flour','wood','stone','firewood','tools','ore']},
 {id:'manage',title:'设置与入口',keys:['farm','challenge']}
];
function quickGridHtml(page,items){
 if(page==='people'){
  const group=(id,title,rows)=>`<section class="quickGroup" data-group="${id}"><h4>${title}</h4><div class="toolIcons quickIcons">${rows.map(quickButtonHtml).join('')}</div></section>`;
  return group('state','村民状态',items.slice(0,3))+group('jobs','职业与上限',items.slice(3));
 }
 if(page!=='economy')return `<div class="toolIcons quickIcons">${items.map(quickButtonHtml).join('')}</div>`;
 return ECON_QUICK_GROUPS.map(g=>{
  const rows=g.keys.map(k=>items.find(i=>i.key===k)).filter(Boolean);
  if(!rows.length)return '';
  return `<section class="quickGroup" data-group="${g.id}"><h4>${g.title}</h4><div class="toolIcons quickIcons">${rows.map(quickButtonHtml).join('')}</div></section>`;
 }).join('');
}
function quickPanel(content,page){
 if(page==='build')return buildCatalog(content);
 const economy=page==='economy',activeKey=economy?economyKey:quickKey;
 const items=quickItems(page),selected=items.find(i=>i.key===activeKey)||null,item=economy?(selected||items[0]):selected;
 const detailId=economy?'economyDetail':'quickInfo';
 const settlement=page==='overview';
 const mobileView=typeof mobileHUD!=='undefined'&&mobileHUD.matches;
 const mobileTerritoryDetail=typeof isMobileTerritoryDetail==='function'&&isMobileTerritoryDetail();
 const territoryKey=page==='land'&&TERRAIN_VERSION===TERRAIN_VERSION_F4?'|T'+territorySnapshot().ownedCount+'|P'+(territoryPreviewKey||'')+'|'+(mobileTerritoryDetail?'MD':mobileView?'MM':'DK'):'';
 const keys=items.map(i=>i.key).join(',')+territoryKey;
 if(content.firstElementChild?.dataset.quickPage!==page||content.firstElementChild.dataset.keys!==keys){
   content.innerHTML=mobileTerritoryDetail
    ?`<div data-keys="${keys}" data-quick-page="land" data-mobile-territory-detail="true">${mobileTerritoryDetailHtml()}</div>`
    :`<div data-keys="${keys}" data-quick-page="${page}">
    <div class="quickAlerts" role="status"></div>
    ${page==='people'?'<p class="quickPopulation pageSub"></p><p class="quickBuckets pageSub"></p>':''}
     ${page==='land'&&TERRAIN_VERSION===TERRAIN_VERSION_F4?`<div class="quickTerritory" data-territory-quick>${mobileView?mobileTerritoryManagerHtml():territoryUnlockPanelHtml()}</div>`:''}
     ${settlement?overviewQuickGroups():quickGridHtml(page,items)}
     <div class="toolInfo quickInfo" id="${detailId}" role="region" data-ui-surface="contextual" aria-labelledby="quickTitle" ${economy?'':'hidden'}><div class="toolCopy"><strong id="quickTitle"></strong><p></p></div><div class="quickActions"></div></div>
     ${page==='land'?'<div class="pageActions"><button data-open-build-group="land">打开土地工具</button><button data-traffic-heat="1">交通热力</button></div>':''}
     ${settlement?`<div class="settlementChallenge"><button data-action="world:manage" data-world-quick>当前：${worldEsc(WORLD.name||'世界')} · 管理世界 ›</button></div>`:''}
    ${settlement?`<div class="settlementChallenge">${lesson?lessonButton('tab:plan','五年挑战 ›'):lessonButton('enter','附加五年挑战 ›')}</div>`:''}
   ${page==='people'?'<button class="toolMore" data-mobile-details="true">居民详情 ›</button>':''}</div>`;
 }
 if(mobileTerritoryDetail)return;
 const spatialWarn=settlement&&typeof worldSpatialDiagnostics==='object'&&worldSpatialDiagnostics&&worldSpatialDiagnostics.count?'空间冲突 '+worldSpatialDiagnostics.count:'';
 const alerts=content.querySelector('.quickAlerts'),warning=(settlement?[
  resources.food<20?'存粮告急':'',seasonIndex===3&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))<=1e-8?'木柴耗尽':'',spatialWarn
 ]:items.map(i=>i.alert)).filter(Boolean).join(' · ');
 if(alerts.textContent!==warning)alerts.textContent=warning;
 const population=content.querySelector('.quickPopulation');
 if(population){
  const homes=buildings.filter(b=>b.type==='house'&&b.progress>=1).length;
  const text=`人口 / 住房容量 ${villagers.length}/${popCap()} · 住宅 ${homes} 座 · 空闲 ${items[0].value} 人`;
  if(population.textContent!==text)population.textContent=text;
 }
 const buckets=content.querySelector('.quickBuckets');
 if(buckets&&typeof laborBuckets==='function'){
  const lb=laborBuckets(), total=lb.working+lb.traveling+lb.idle+lb.settling;
  const text=`劳动力实时去向：工作/施工 ${lb.working} · 正在移动 ${lb.traveling} · 未分配 ${lb.idle} · 暂不能上岗 ${lb.settling}（合计 ${total}/${villagers.length} 人）`;
  if(buckets.textContent!==text)buckets.textContent=text;
 }
 const heat=content.querySelector('[data-traffic-heat]');
 if(heat){
  const text=typeof trafficHeatOn!=='undefined'&&trafficHeatOn?'关闭交通热力':'交通热力';
  if(heat.textContent!==text)heat.textContent=text;
  const on=typeof trafficHeatOn!=='undefined'&&!!trafficHeatOn;
  if(heat.getAttribute('aria-pressed')!==String(on))heat.setAttribute('aria-pressed',String(on));
 }
 const detailEl=content.querySelector('#'+detailId);
 if(detailEl)detailEl.hidden=!item;
 for(const i of items){
  const b=content.querySelector('[data-quick="'+i.key+'"]');
   if(settlement&&i.on!==undefined){
    const on=!!i.on,value=b.querySelector('small'),text=on?'开':'关';
    if(value.textContent!==text)value.textContent=text;
    if(b.dataset.on!==String(on))b.dataset.on=String(on);
    b.setAttribute('role','switch');
    b.setAttribute('aria-checked',String(on));
    b.removeAttribute('aria-pressed');
    if(b.title!==i.detail)b.title=i.detail||'';
    continue;
   }
   b.setAttribute('aria-pressed',String(i===item&&(economy||!!selected)));
   if(settlement){
    const value=b.querySelector('small');
    const text=String(i.value);
    if(value.textContent!==text)value.textContent=text;
    b.setAttribute('aria-controls','quickInfo');
    continue;
   }
  b.title=i.label;
  if(i.on!==undefined)b.dataset.enabled=String(i.on);
  const icon=b.querySelector('.quickIcon')||b.querySelector('span');
   if(icon.textContent!==i.icon)icon.textContent=i.icon;
  const labelNode=b.querySelector('.quickLabel');
  if(labelNode){
   const label=i.short||i.label;
   if(labelNode.textContent!==label)labelNode.textContent=label;
  }
  b.setAttribute('aria-label',i.label+' '+(i.cost||i.value));
  b.setAttribute('aria-controls',detailId);
  const valueNode=b.querySelector('small');
  const valueText=i.value===''?'':String(i.value);
  if(valueNode.textContent!==valueText)valueNode.textContent=valueText;
 }
 if(!item)return;
 content.querySelector('.quickInfo strong').textContent=item.label+(item.value===''?'':' · '+item.value);
  const copy=content.querySelector('.quickInfo p'),detail=typeof item.detail==='function'?item.detail():item.detail;
  if(copy.dataset.source!==detail){copy.dataset.source=detail;copy.innerHTML=detail;}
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
 gather:'🧺', watch:'🛡️', mine:'⛏️', blacksmith:'⚒️', hunter:'🏹', well:'💧', waterwheel:'⚙️', channel:'〰️',

};
