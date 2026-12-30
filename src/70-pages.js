
// --- Focused management UI: overview / construction / land / residents ---
let activePage=lesson?'lesson':'overview';
let mobileToolDetails=false;
const quickPage=()=>['overview','build','people','economy','land'].includes(activePage);
const pageNames={lesson:'五年挑战',economy:'经济与农业',overview:'聚落总览',build:'建筑与生产',land:'土地开发',people:'居民与劳动力'};
function pageButton(label,action,secondary=false){return `<button ${secondary?'':'class="primary"'} data-action="${action}">${label}</button>`}
function renderPage(){
 const panel=$('pagePanel'),content=$('pageContent');$('pageTitle').textContent=pageNames[activePage];content.dataset.page=activePage;
 const help=$('pageHelp'),topic=$('pageTopic');
 const showHelp=activePage==='people';
 topic.hidden=!showHelp;
 if(!showHelp||help.dataset.topic!==activePage){
  help.hidePopover?.();
  help.dataset.topic=activePage;
  help.textContent='全图上限由同职业建筑共享。高优先级岗位先招工，同级就近分配。';
 }
 $('mobileMap').classList.remove('active');
 document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===activePage));
 if(quickPage()&&!mobileToolDetails){
  panel.classList.add('open');
  quickPanel(content,activePage);
  return;
 }
 if(lesson&&activePage==='lesson'){renderLesson(content)}else{
  const states={idle:'空闲',toRock:'前往开凿',workingRock:'开凿岩石',clearingSite:'清理工地',toPickup:'拾取物资',toSupply:'前往堆场取料',toSite:'向工地运料',toBuild:'前往施工',building:'施工中',toWork:'前往岗位',working:'工作中',return:'运输返程'};
  const staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type));const assigned=villagers.filter(v=>onProduction(v)&&p2.isProductive(v.job.type)).length;const builders=villagers.filter(v=>v.state==='building'||v.state==='toBuild').length;const laborers=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;const traveling=villagers.filter(v=>['toPickup','toWork','toBuild','toSupply','toSite','toRock','return'].includes(v.state)).length;const clearingSites=buildings.filter(b=>b.progress<1&&(b.obstacleIndex||0)<(b.obstacles?.length||0)).length;const waitingMaterials=buildings.filter(b=>b.progress<1&&(b.obstacleIndex||0)>=(b.obstacles?.length||0)&&(b.materialsDelivered||0)+(b.materialsInTransit||0)<(b.materialsRequired||0)).length;const working=villagers.filter(v=>v.state==='working'||v.state==='building'||v.state==='workingRock').length;const planned=staffed.reduce((n,b)=>n+jobLimit(b),0);content.innerHTML=`<div class="statGrid"><div class="statCard"><b>${villagers.length}</b><small>居民总数</small></div><div class="statCard"><b>${assigned}/${planned}</b><small>生产岗位 / 需求</small></div><div class="statCard"><b>${builders}/${builderTarget}</b><small>建设队伍 / 目标</small></div><div class="statCard"><b>${laborers}</b><small>劳动力池 / 空闲</small></div></div><div class="pageSection">劳动力实时去向</div><div class="listCard"><div><b>正在工作 / 施工</b><small>已抵达工作地点并执行任务</small></div><b>${working}</b></div><div class="listCard"><div><b>正在移动</b><small>前往岗位、前往工地或运输返程</small></div><b>${traveling}</b></div><div class="listCard"><div><b>等待清障 / 等待材料</b><small>工地清障 ${clearingSites} 座 · 等待配送 ${waitingMaterials} 座</small></div><b>${clearingSites+waitingMaterials}</b></div><div class="listCard"><div><b>未分配劳动力</b><small>暂时没有生产或施工任务</small></div><b>${laborers}</b></div><div class="pageSection">居民当前状态</div>${villagers.map((v,i)=>`<div class="listCard"><div><b>居民 ${i+1}</b><small>${readyWorker(v)?states[v.state]||v.state:'安置中 · '+Math.ceil(v.readyAt-gameTime)+' 秒'}${v.farmPost?' · 固定农职':''}${v.job?' · '+(v.job.type?buildingDefs[v.job.type].label:'施工工地'):''}${v.state.startsWith('to')&&v.path?.length?' · 路径 '+(v.pathIndex+1)+'/'+v.path.length:''}${v.lastBlockReason?' · '+v.lastBlockReason:''}</small></div><span class="tag">${v.carry?'携带物资':'—'}</span></div>`).join('')}<div class="listCard"><div><b>空闲居民</b><small>空闲居民会自动接下采石、工地清障、木料配送与生产岗位；没有任务时在堆场附近休息。</small></div><span class="tag">${laborers} 人</span></div>`;
 }
 if(quickPage()&&mobileToolDetails){
  content.insertAdjacentHTML('afterbegin','<button class="toolMore" data-mobile-details="false">‹ 返回概览</button>');
 }
 panel.classList.add('open');
}
const pagePanel=$('pagePanel');
function closePage(){$('quickInfo')?.hidePopover();$('pageHelp').hidePopover?.();pagePanel.classList.remove('open');$('mobileMap').classList.add('active');if(mobileHUD.matches)document.querySelectorAll('[data-page]').forEach(b=>b.classList.remove('active'));}
$('mobileMap').onclick=()=>{closePage();setMode('select');};
$('mobileSpeed').onclick=()=>{$('speed').click();$('mobileSpeed').textContent=$('speed').textContent;};
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{
 if(mode!=='select')setMode('select');
 if(mobileHUD.matches){
  if(pagePanel.classList.contains('open')&&activePage===b.dataset.page){closePage();return;}
 }
 activePage=b.dataset.page;quickKey='';mobileToolDetails=false;renderPage();resetPageScroll();
}));
function resetPageScroll(){pagePanel.scrollTop=0;$('pageContent').scrollTop=0;}
$('pageClose').addEventListener('click',closePage);
$('pageContent').addEventListener('click',e=>{
 const tab=e.target.closest('[data-category]');
 if(tab){
  buildGroup=buildGroups.find(g=>g[0]===tab.dataset.category);
  rememberBuild();quickKey=buildPrefs[buildGroup[0]]||'';
  renderPage();resetPageScroll();return;
 }
 const quick=e.target.closest('[data-quick]');
 if(quick){quickKey=quick.dataset.quick;if(activePage==="build")rememberBuild(quickKey);renderPage();$('quickInfo')?.showPopover();return;}
 const more=e.target.closest('[data-mobile-details]');
 if(more){mobileToolDetails=more.dataset.mobileDetails==='true';renderPage();resetPageScroll();}
});
$('pageContent').addEventListener('click',e=>{const m=e.target.closest('[data-mode]'),a=e.target.closest('[data-action]'),v=e.target.closest('[data-inspect]');if(m){setMode(m.dataset.mode);closePage();return}if(v){const b=buildings[Number(v.dataset.inspect)];if(b){setMode("select");inspect(b);controls.target.set(b.x,0,b.z);message('已定位：'+buildingDefs[b.type].label)}return}if(a){const act=a.dataset.action;if(act==='work:haul'||act==='work:crops'||act==='work:move'||act==='work:grid'){const key=act.slice(5);workOptions[key]=!workOptions[key];if(key==="crops")for(const b of buildings)if(isField(b))syncBeds(b);shadowDirty=true;syncStockpile();save();renderPage();return}if(act==='reserve'){toggleReserve();return}if(act==='rotate'){$('rotate').click();renderPage();return}if(act.startsWith('haulers:')){haulTarget=Math.max(0,Math.min(villagers.length,haulTarget+Number(act.split(':')[1])));save();renderPage();return}if(act.startsWith('builder:')){builderTarget=Math.max(0,Math.min(villagers.length,builderTarget+Number(act.split(':')[1])));message(`建筑工目标人数调整为 ${builderTarget} 人。`);save();renderPage();return}if(act.startsWith('cap:')){const [,key,step]=act.split(':');changeRoleCap(key,step);save();renderPage();return}if(act.startsWith('page:')){activePage=act.split(':')[1];quickKey='';mobileToolDetails=false;renderPage();resetPageScroll()}}});
// Refresh management readouts at 1 Hz, not every simulation tick (20 Hz).
setInterval(()=>{if(pagePanel.classList.contains('open')&&!pagePanel.querySelector('button:active')&&!(activePage==='lesson'&&lessonPaused))renderPage()},1000);
$('loading').classList.add('hide');setMode('select');if(mobileHUD.matches&&!lesson)closePage();else renderPage();startLessonUI();
