
// --- Focused management UI: overview / construction / land / residents ---
let activePage=lesson?'lesson':'overview';
let mobileToolDetails=false;
const quickPage=()=>mobileHUD.matches&&['people','economy'].includes(activePage);
const isMobileToolPicker=()=>mobileHUD.matches&&!!mobileToolPages[activePage]&&!mobileToolDetails;
const pageNames={lesson:'五年挑战',economy:'经济与农业',overview:'聚落总览',build:'建筑与生产',land:'土地开发',people:'居民与劳动力'};
function pageButton(label,action,secondary=false){return `<button ${secondary?'':'class="primary"'} data-action="${action}">${label}</button>`}
function renderPage(){
 const panel=$('pagePanel'),content=$('pageContent');$('pageTitle').textContent=pageNames[activePage];content.dataset.page=activePage;
 const help=$('pageHelp'),topic=$('pageTopic');
 const showHelp=['people','economy'].includes(activePage)&&(!quickPage()||mobileToolDetails);
 topic.hidden=!showHelp;
 if(!showHelp||help.dataset.topic!==activePage){
  help.hidePopover?.();
  help.dataset.topic=activePage;
  help.textContent=activePage==='people'?'全图上限由同职业建筑共享，点建筑调本地上限。高优先级岗位先招工，同级就近分配。调低建筑工目标后，在建任务会继续。空闲居民优先补足搬运缺口。':'原粮磨成口粮并运回后才能食用。无水磨时由议事厅手磨。固定农职每 5 格田配 1 人，不足 5 格向上取整，农闲可搬运和磨粮。交付只计入库，净变包含消耗和损失，曲线独立缩放。';
 }
 $('mobileMap').classList.remove('active');
 document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===activePage));
 if(quickPage()&&!mobileToolDetails){
  panel.classList.add('open');
  quickPanel(content,activePage);
  return;
 }
 if(isMobileToolPicker()){
  panel.classList.add('open');
  $('pageTitle').textContent=activePage==='build'?'建造':'规划';
  content.innerHTML=mobileToolPicker(activePage);
  return;
 }
 const cap=5+buildings.filter(b=>b.type==='house'&&b.progress===1).length*3;
 if(lesson&&activePage==='lesson'){renderLesson(content)}else if(activePage==='economy'){content.innerHTML=(mobileHUD.matches&&!lesson?'<div class="pageActions">'+lessonButton("enter","五年挑战 · 独立存档")+'</div>':'')+economyPage()}else if(activePage==='overview'){
  const completed=buildings.filter(b=>b.progress>=1).length,constructing=buildings.filter(b=>b.progress<1).length;
  const lowFood=resources.food<20?`<div style="color:#b91c1c;background:rgba(220,38,38,.12);border:1px solid rgba(220,38,38,.5);border-radius:8px;padding:6px 10px;margin-bottom:8px;font-weight:600">⚠ 存粮告急：当前存粮 ${Math.floor(resources.food)}（低于 20），居民将停止增长，请暂停扩建或增建农田。</div>`:'';
  const lowFirewood=seasonIndex===3&&(resources.firewood??0)<=0?`<div style="color:#b91c1c;background:rgba(220,38,38,.12);border:1px solid rgba(220,38,38,.5);border-radius:8px;padding:6px 10px;margin-bottom:8px;font-weight:600">⚠ 木柴耗尽：冬季居民取暖受影响，请建造劈柴场或保留木材。</div>`:'';
  const wellbeing=p2.wellbeing.targets(),mood=p2.wellbeing.mood();
  content.innerHTML=`<div class="pageActions">${lesson?lessonButton('tab:plan','五年挑战'):lessonButton('enter','五年挑战 · 独立存档')}${pageButton('经济趋势 · 原粮加工','page:economy')}</div>${lowFood}${lowFirewood}<div class="statGrid"><div class="statCard"><b>${villagers.length}/${cap}</b><small>人口 / 住房容量</small></div><div class="statCard"><b>${completed}</b><small>已完工建筑</small></div><div class="statCard"><b>${constructing}</b><small>施工中</small></div><div class="statCard"><b>${Math.floor(resources.food)}</b><small>当前食物库存 · 上限 ${foodCap()}</small></div><div class="statCard"><b>${Math.round(resources.health??85)}</b><small>健康 · 营养 ${wellbeing.nutritionPct}%${wellbeing.starving?' · 断粮':''}</small></div><div class="statCard"><b>${Math.round(mood.value)}</b><small>幸福 · ${mood.low?'摸鱼中':'正常'}（工作间隔 ${mood.interval} 秒）</small></div></div><div class="pageSection">全村库存 · 已入库 ${Math.floor(resources.wood)} 木材 / ${Math.floor(resources.food)} 口粮 / ${totalGrain().toFixed(1)} 原粮 / ${Math.floor(resources.stone)} 石料 / ${Math.floor(resources.firewood??0)} 木柴</div>${p2.overviewExtraHtml()}<div class="pageSection">当季：${['春','夏','秋','冬'][seasonIndex]}</div><div class="listCard"><div><b>实际交付累计</b><small>木材 ${Math.round(deliveries.wood*10)/10} · 食物 ${Math.round(deliveries.food*10)/10} · 石料 ${deliveries.stone||0} · 木柴 ${Math.round((deliveries.firewood||0)*10)/10}；村民必须携带物资送达堆场或粮仓才会增加库存。</small></div><span class="tag">运输中可见</span></div><div class="pageSection">生产与建设</div>${buildings.map((b,i)=>!groupHead(b)?'':`<div class="listCard"><div><b>${buildingDefs[b.type].label}</b><small>${b.progress<1?`运料 ${Math.floor(b.materialsDelivered||0)}/${b.materialsRequired||0} · 施工 ${Math.floor(b.progress*100)}%`:b.region?`连片 ${b.region.length} 格 · 每格收获基准 ${cropDefinitions.barley.yield} 粮`:b.type==='farm'?`每畦收获基准 ${cropDefinitions.barley.yield} 粮`:buildingDefs[b.type].desc}</small></div><button data-inspect="${i}">查看</button></div>`).join('')}<div class="pageSection">快捷操作</div><div class="pageActions">${pageButton('建筑管理','page:build')}${pageButton('整理土地','page:land',true)}</div>`;
 }else if(activePage==='build'){
  const productive=buildings.filter(b=>groupHead(b)&&p2.isProductive(b.type));
  const productionRows=productive.map((b)=>{const idx=buildings.indexOf(b),def=buildingDefs[b.type],working=groupWorkers(b).filter(v=>v.state==='working'||v.state==='toWork').length;return `<div class="listCard" style="align-items:flex-start"><div style="flex:1;min-width:0"><b>${def.label} · ${b.progress<1?'施工中':b.active===false?'已停用':'运行中'}</b><small>${b.progress<1?`${b.stage==='clearing'?`清障 ${b.obstacleIndex||0}/${b.obstacles?.length||0}`:`材料 ${Math.floor(b.materialsDelivered||0)}/${b.materialsRequired||0} 木材 · 施工 ${Math.floor(b.progress*100)}%`}`:`岗位 ${working}/${isField(b)?jobLimit(b):maxJobs(b)} · 优先级 ${b.priority||1}`}</small><div class="meter"><i style="width:${b.progress<1?b.progress*100:working/Math.max(1,isField(b)?jobLimit(b):maxJobs(b))*100}%"></i></div><small>${(b.region?b.region.length+" 格连片 · 成熟 "+b.region.filter(t=>cropStage(t.sown?.[0])===4).length+" 格":p2.pages.productionDesc[b.type])||(b.type==='farm'?'春季播种，成熟后收割':b.type==='woodcutter'?'每 6 秒消耗 2 木材，产出 4 木柴并运回堆场（冬季取暖）':b.type==='gather'?buildingDefs.gather.desc:'消耗附近有限树木，采伐后运回木材')}</small></div><div style="display:grid;gap:5px"><button data-action="toggle:${idx}">${b.active===false?'启用':'暂停'}</button><button data-action="priority:${idx}">优先级＋</button><button data-inspect="${idx}">定位</button></div></div>`}).join('');
  content.innerHTML=`<p class="pageSub">这里管理已放置建筑。生产建筑会自动招募空闲居民；暂停后，居民会退出该岗位并重新寻找工作。优先级越高，越容易获得新劳动力。${first30?'五年挑战关闭狼袭，先把石料留给水磨、矿场和铁匠铺。':'哨塔无需守卫，会自动射击靠近的狼群。'}</p><div class="pageSection">作业与显示</div>
  <div class="listCard"><div><b>自动搬运</b><small>空闲居民捡取地面物资，等待 6 秒后优先于普通生产。关闭后由生产者自运，清障物资仍会回收。待取 ${groundLots.filter(l=>!l.worker?.carry).length} 批 · 运输中 ${groundLots.filter(l=>l.worker?.carry).length} 批</small></div><button data-action="work:haul" aria-pressed="${workOptions.haul}">${workOptions.haul?'已开启':'生产者自运'}</button></div>
  <div class="listCard"><div><b>作物显示</b><small>隐藏麦株后，生长与收获照常进行。</small></div><button data-action="work:crops" aria-pressed="${workOptions.crops}">${workOptions.crops?'已开启':'已关闭'}</button></div>
  <div class="listCard"><div><b>多点作业</b><small>农民沿田边换位，建筑工分阶段换位。走动耗时，关闭后完成当前移动。</small></div><button data-action="work:move" aria-pressed="${workOptions.move}">${workOptions.move?'已开启':'已关闭'}</button></div>
  <div class="listCard"><div><b>露天堆场点阵</b><small>按库存显示木材、食物、石料。隐藏后仍可交货。</small></div><button data-action="work:grid" aria-pressed="${workOptions.grid}">${workOptions.grid?'已开启':'已关闭'}</button></div><div class="buildCatalog"><div class="pageSection">新建建筑</div><div class="buildChoices">${p2.pages.newBuild.map(([id,n,c,d])=>`<div class="listCard"><div><b>${n}</b><small>${c} · ${d}</small></div><button data-mode="${id}">放置</button></div>`).join('')}</div></div><div class="pageSection">生产建筑管理 · ${productive.length} 座</div>${productionRows||'<small>尚无生产建筑，先建造农田、伐木场、劈柴场或采集小屋。</small>'}<div class="pageSection">建造操作</div><div class="listCard"><div><b>旋转建筑</b><small>每次旋转 90°，改变占地朝向</small></div><button data-action="rotate">旋转 ↻</button></div>`;
 }else if(activePage==='land'){
  const forests=grid.filter(t=>t.type==='forest').length,rocks=grid.filter(t=>t.type==='rock').length,roads=grid.filter(t=>t.road).length,rockBusy=excavations.length;
  content.innerHTML=`<p class="pageSub">碎石和森林都是有限的地表资源，不会再生：建筑占地内的障碍由施工队自动清理，掉落物运回后入库（每棵树 +2 木材、每块岩石 +1 石料）；也可以用「采石」派人开凿岛上的岩石露头，完工后运回 5 石料。</p><div class="statGrid"><div class="statCard"><b>${forests}</b><small>森林地块</small></div><div class="statCard"><b>${rocks}</b><small>待清理碎石地块</small></div><div class="statCard"><b>${rockBusy}</b><small>开凿任务</small></div></div><div class="pageSection">土地工具</div><div class="listCard"><div><b>建筑自动清障</b><small>建筑占地内的树木和小石块清理后在工地边缘待运；清理后地块永久变为可建造地面。石块不会再生。</small></div><span class="tag">自动</span></div><div class="listCard"><div><b>开凿岩石</b><small>点击岛上的岩石露头，空闲居民前往开凿 12 秒，运回 5 石料${first30?'，可补水磨、矿场或铁匠铺的缺口':'（石料可用于建造哨塔）'}</small></div><button data-mode="quarry">采石</button></div><div class="listCard"><div><b>铺设道路</b><small>每格消耗 2 木材；村民经过道路时移动速度 +35%</small></div><button data-mode="road">开始</button></div>${excavations.length?`<div class="pageSection">进行中的开凿</div>${excavations.map(q=>`<div class="listCard"><div><b>岩石露头 · ${Math.floor(q.progress*100)}%</b><small>施工 ${Math.floor(q.workTime)} / 12 秒 · 完工后运输 ${q.stone} 石料</small><div class="meter"><i style="width:${q.progress*100}%"></i></div></div><span class="tag">${q.worker?(q.worker.state==='workingRock'?'开凿中':'居民前往中'):'等待劳动力'}</span></div>`).join('')}`:''}<div class="pageSection">建筑自动处理</div><div class="listCard"><div><b>树木清理</b><small>建筑占地内自动砍伐，木材入库</small></div><span class="tag">自动</span></div><div class="listCard"><div><b>地形整平</b><small>当前仅允许坡度较小的地块建造</small></div><span class="tag">有限</span></div>`;
 }else{
  const states={idle:'空闲',toRock:'前往开凿',workingRock:'开凿岩石',clearingSite:'清理工地',toPickup:'拾取物资',toSupply:'前往堆场取料',toSite:'向工地运料',toBuild:'前往施工',building:'施工中',toWork:'前往岗位',working:'工作中',return:'运输返程'};
  const staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type));const assigned=villagers.filter(v=>onProduction(v)&&p2.isProductive(v.job.type)).length;const builders=villagers.filter(v=>v.state==='building'||v.state==='toBuild').length;const laborers=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;const traveling=villagers.filter(v=>['toPickup','toWork','toBuild','toSupply','toSite','toRock','return'].includes(v.state)).length;const clearingSites=buildings.filter(b=>b.progress<1&&(b.obstacleIndex||0)<(b.obstacles?.length||0)).length;const waitingMaterials=buildings.filter(b=>b.progress<1&&(b.obstacleIndex||0)>=(b.obstacles?.length||0)&&(b.materialsDelivered||0)+(b.materialsInTransit||0)<(b.materialsRequired||0)).length;const working=villagers.filter(v=>v.state==='working'||v.state==='building'||v.state==='workingRock').length;const planned=staffed.reduce((n,b)=>n+jobLimit(b),0);content.innerHTML=`<div class="statGrid"><div class="statCard"><b>${villagers.length}</b><small>居民总数</small></div><div class="statCard"><b>${assigned}/${planned}</b><small>生产岗位 / 需求</small></div><div class="statCard"><b>${builders}/${builderTarget}</b><small>建设队伍 / 目标</small></div><div class="statCard"><b>${laborers}</b><small>劳动力池 / 空闲</small></div></div><div class="pageSection">全局建设队伍</div><div class="listCard" style="align-items:center"><div style="flex:1"><b>建筑工目标人数</b><small>当前 ${builders} 人施工或在途</small></div><button data-action="builder:-1" ${builderTarget<=0?'disabled':''}>−</button><b>${builderTarget}</b><button data-action="builder:1" ${builderTarget>=villagers.length?'disabled':''}>＋</button></div><div class="listCard" style="align-items:center"><div style="flex:1"><b>搬运人数目标</b><small>当前 ${activeHaulers()} 人搬运</small></div><button data-action="haulers:-1" ${haulTarget<=0?'disabled':''}>−</button><b>${haulTarget}</b><button data-action="haulers:1" ${haulTarget>=villagers.length?'disabled':''}>＋</button></div><div class="pageSection">劳动力实时去向</div><div class="listCard"><div><b>正在工作 / 施工</b><small>已抵达工作地点并执行任务</small></div><b>${working}</b></div><div class="listCard"><div><b>正在移动</b><small>前往岗位、前往工地或运输返程</small></div><b>${traveling}</b></div><div class="listCard"><div><b>等待清障 / 等待材料</b><small>工地清障 ${clearingSites} 座 · 等待配送 ${waitingMaterials} 座</small></div><b>${clearingSites+waitingMaterials}</b></div><div class="listCard"><div><b>未分配劳动力</b><small>暂时没有生产或施工任务</small></div><b>${laborers}</b></div><div class="pageSection">全图职业上限</div>${roleRows(staffed)||'<small>暂无生产岗位</small>'}<div class="pageSection">居民当前状态</div>${villagers.map((v,i)=>`<div class="listCard"><div><b>居民 ${i+1}</b><small>${readyWorker(v)?states[v.state]||v.state:'安置中 · '+Math.ceil(v.readyAt-gameTime)+' 秒'}${v.farmPost?' · 固定农职':''}${v.job?' · '+(v.job.type?buildingDefs[v.job.type].label:'施工工地'):''}${v.state.startsWith('to')&&v.path?.length?' · 路径 '+(v.pathIndex+1)+'/'+v.path.length:''}${v.lastBlockReason?' · '+v.lastBlockReason:''}</small></div><span class="tag">${v.carry?'携带物资':'—'}</span></div>`).join('')}<div class="listCard"><div><b>空闲居民</b><small>空闲居民会自动接下采石、工地清障、木料配送与生产岗位；没有任务时在堆场附近休息。</small></div><span class="tag">${laborers} 人</span></div>`;
 }
 if(quickPage()&&mobileToolDetails){
  content.insertAdjacentHTML('afterbegin','<button class="toolMore" data-mobile-details="false">‹ 返回概览</button>');
 }else if(mobileHUD.matches&&mobileToolDetails&&mobileToolPages[activePage]){
  content.insertAdjacentHTML('afterbegin','<button class="toolMore" data-mobile-details="false">‹ 返回工具</button>');
 }
 panel.classList.add('open');
}
const pagePanel=$('pagePanel');
function closePage(){$('pageHelp').hidePopover?.();pagePanel.classList.remove('open');$('mobileMap').classList.add('active');if(mobileHUD.matches)document.querySelectorAll('[data-page]').forEach(b=>b.classList.remove('active'));}
$('mobileMap').onclick=()=>{closePage();setMode('select');};
$('mobileSpeed').onclick=()=>{$('speed').click();$('mobileSpeed').textContent=$('speed').textContent;};
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{
 if(mobileHUD.matches){
  setMode('select');
  if(pagePanel.classList.contains('open')&&activePage===b.dataset.page){closePage();return;}
 }
 activePage=b.dataset.page;quickKey='';mobileToolDetails=false;renderPage();resetPageScroll();
}));
function resetPageScroll(){pagePanel.scrollTop=0;$('pageContent').scrollTop=0;}
$('pageClose').addEventListener('click',closePage);
$('pageContent').addEventListener('click',e=>{
 const tool=e.target.closest('[data-mobile-tool]');
 const quick=e.target.closest('[data-quick]');
 if(quick){quickKey=quick.dataset.quick;renderPage();return;}
 if(tool){showMobileTool(activePage,tool);return;}
 const more=e.target.closest('[data-mobile-details]');
 if(more){mobileToolDetails=more.dataset.mobileDetails==='true';renderPage();resetPageScroll();}
 if(more?.hasAttribute('data-posts'))$('pageContent').querySelector('[data-action^="cap:"]')?.closest('.listCard').scrollIntoView({block:'start'});
});
$('pageContent').addEventListener('click',e=>{const m=e.target.closest('[data-mode]'),a=e.target.closest('[data-action]'),v=e.target.closest('[data-inspect]');if(m){setMode(m.dataset.mode);closePage();return}if(v){const b=buildings[Number(v.dataset.inspect)];if(b){inspect(b);controls.target.set(b.x,0,b.z);message('已定位：'+buildingDefs[b.type].label)}return}if(a){const act=a.dataset.action;if(act==='work:haul'||act==='work:crops'||act==='work:move'||act==='work:grid'){const key=act.slice(5);workOptions[key]=!workOptions[key];if(key==="crops")for(const b of buildings)if(isField(b))syncBeds(b);shadowDirty=true;syncStockpile();save();renderPage();return}if(act==='reserve'){toggleReserve();return}if(act==='rotate'){$('rotate').click();return}if(act.startsWith('haulers:')){haulTarget=Math.max(0,Math.min(villagers.length,haulTarget+Number(act.split(':')[1])));save();renderPage();return}if(act.startsWith('builder:')){builderTarget=Math.max(0,Math.min(villagers.length,builderTarget+Number(act.split(':')[1])));message(`建筑工目标人数调整为 ${builderTarget} 人。`);save();renderPage();return}if(act.startsWith('cap:')){const [,key,step]=act.split(':');changeRoleCap(key,step);save();renderPage();return}if(act.startsWith('toggle:')){const b=buildings[Number(act.split(':')[1])];if(b){b.active=b.active===false;sharePlan(b);message(`${buildingDefs[b.type].label}${b.active?'已恢复生产':'已暂停生产'}`);save();renderPage()}return}if(act.startsWith('priority:')){const b=buildings[Number(act.split(':')[1])];if(b){b.priority=(b.priority||1)%3+1;sharePlan(b);message(`${buildingDefs[b.type].label}优先级调整为${b.priority}`);save();renderPage()}return}if(act.startsWith('page:')){activePage=act.split(':')[1];renderPage()}}});
// Refresh management readouts at 1 Hz, not every simulation tick (20 Hz).
setInterval(()=>{if(pagePanel.classList.contains('open')&&!isMobileToolPicker()&&!pagePanel.querySelector('button:active')&&!(activePage==='lesson'&&lessonPaused))renderPage()},1000);
$('loading').classList.add('hide');setMode('select');if(mobileHUD.matches&&!lesson)closePage();else renderPage();startLessonUI();
