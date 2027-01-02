// 五年挑战面板：只展示目标、建议与统计；使用正常放置/工人/交付系统，不提供第二套规则。
let lessonTab='plan',lessonPin='',lessonTiles=null,lessonPreview='',lessonUIStarted=false,lessonBarTimer=0;
const lessonTime=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const lessonN=n=>Number(n.toFixed(1));
const lessonButton=(cmd,label,cls='',attrs='')=>`<button class="${cls}" data-lesson="${cmd}" ${attrs}>${label}</button>`;
function lessonPlanText(p){
 const ctx=tutorialCtx();
 if(p.id==='quarry')return ['采石备料',tutorialGoalNote(p,ctx)];
 if(p.kind==='knowledge')return [tutorialGoalTitle(p,ctx),tutorialGoalNote(p,ctx)];
 if(p.type==='plot'){
  const f=plotOutlook(lessonFieldCells(p)),need=ctx.acreage.minimum;
  return [String(tutorialGoalTitle(p,ctx)),'至少需 '+need+' 格，现有 '+ctx.plots+' 格；本次可添 '+f.added+' 格。'+plotOutlookText(f)+'。' + (ctx.acreage.short>0?'还差 '+ctx.acreage.short+' 格。':'')];
 }
 return [typeof tutorialGoalTitle(p,ctx)==='string'?tutorialGoalTitle(p,ctx):'建'+(buildingDefs[p.type]?.label||p.id),tutorialGoalNote(p,ctx)];
}
function lessonCost(p){
 if(p.type==='gather'&&frontierCampAvailable())return buildCostText('gather');
 const c=buildingDefs[p.type]?.cost;
 if(!c)return '';
 return [c.wood?c.wood+' 木':'',c.stone?c.stone+' 石':''].filter(Boolean).join(' · ');
}
function lessonBlock(p){
 if(p.kind==='knowledge')return '';
 if(p.id==='quarry'){if(lessonRockJobs(p).length)return '';return excavations.some(q=>!q.trees)||groundLots.some(l=>l.kind==='stone')?'等待已安排石料实际入库':'附近没有可达的地表岩石，请手工开采或建采石场。';}
 if(!p.type)return '';
 if(p.type==='plot')return lessonFieldCells(p).length?'':'当前没有需要补的合法耕地';
 const spot=lessonSpot(p);
 if(!spot)return '当前世界没有可用空地';
 return placeBlockReason(p.type,spot.x,spot.z,0)||buildingShortage(buildingDefs[p.type].cost);
}
function lessonCard(p){
 const [title,note]=lessonPlanText(p),block=lessonBlock(p),spot=p.type&&p.type!=='plot'?lessonSpot(p):null;
 const extra=p.id==='water'&&spot?`<p>${placeBlockReason('mill',spot.x,spot.z,0)?'':lessonRouteText(lessonMillRoute(spot.x,spot.z))}</p>`:'';
 const label=p.kind==='knowledge'?'记下了':p.id==='quarry'?'安排采石':p.type?'按建议施工':'执行';
 const cmd=p.kind==='knowledge'?'know:'+p.id:'order:'+p.id;
 return `<section class="fl-card" data-tutorial-goal="${p.id}" data-tutorial-category="${p.category||''}">
  <header><strong>${title}</strong><span>${TUTORIAL_CATEGORY_LABELS[p.category]||'当前建议'}</span></header>
  <p>${note}</p>
  ${p.type?`<div class="fl-between"><b>${lessonCost(p)}</b><span>可用 ${Math.floor(woodPolicy.available())} 木 · ${Math.floor(industrialStockTotal('stone'))} 石</span></div>`:''}
  ${p.id==='quarry'?`<div class="fl-between"><b>已入库石料 ${Math.floor(industrialStockTotal('stone'))} / ${lessonStoneNeed()}</b><span>累计交付 ${Math.floor(deliveries.stone||0)}</span></div>`:''}
  ${extra}
  ${block?`<p class="fl-bad">${block}</p>`:''}
  <div class="fl-actions">${lessonButton(cmd,label,'main',block?'disabled':'')}${p.type||p.id==='quarry'?lessonButton('pin:'+p.id,lessonPin===p.id?'收起标记':'看位置'):''}${lessonButton('skip:'+p.id,'略过','quiet')}</div>
 </section>`;
}
function lessonPrompt(f,c){
 if(!tutorialEnabled())return '';
 const [title,note,level]=lessonAdvice(f,c);
 return `<div class="fl-advice ${level}"><b>${title}</b><p>${note}</p></div>`;
}
function lessonSaving(m){
 if(m.saved===null)return m.water.food?'等两边各送回 24 面粉再估算':'水磨还没送回面粉';
 return '扣掉施工，估计'+(m.saved>=0?'省下':'多用')+Math.round(Math.abs(m.saved))+' 人秒';
}
function lessonLabor(m,key){
 if(!m)return '';
 const line=(name,l)=>`<p>${name}入库 ${lessonN(l.food)} 面粉${l.per60===null?'':' · 每 60 面粉约 '+Math.round(l.per60)+' 人秒'}<br>磨制 ${Math.round(l.work)} · 到岗 ${Math.round(l.walk)} · 运粮 ${Math.round(l.haul)}</p>`;
 const first=m.first===null?'':`<p>水磨首批面粉 ${lessonTime(m.first+1e-6)} 入库。</p>`;
 const detail=`${line('手磨',m.hand)}${m.build||m.water.total||m.water.food?line('水磨',m.water):''}<p>水磨施工含送料 ${Math.round(m.build)} 人秒。用本局手磨平均工时估算同量面粉。计已派工的在途时间，材料、种田和收粮另算。</p>`;
 return `<section class="fl-card"><b>${lessonSaving(m)}</b>${first}${overviewFoldHtml(key,'磨粉用工 · 累计人秒',detail)}</section>`;
}
function lessonPlanView(f,c){
 const next=lessonPending(),focus=next[0];
 const mill=lesson.millLog.water.food?lessonMillReport():null;
 const stop=lessonStopAt??lessonNextStop();
 const runTo=gameTime<1800-1e-6?
  `<div class="fl-actions">${lessonButton('next',lessonStopAt===null?'快进 60 秒检查':'取消定时 · '+lessonTime(stop+1e-6))}</div>`:'';
 const following=next.slice(1,4);
 const first=gameTime<.01&&lessonPaused;
 const constructing=buildings.filter(b=>b.progress<1);
 const under=constructing.filter(b=>b.type!=='plot');
 const plots=constructing.length-under.length;
 return `${first?`<div class="fl-intro"><b>五年，从同一座世界出发</b><p>挑战只是附加在当前世界上的任务：地图、开局、人口、林食、生产与存档规则和自由经营完全相同。五年内守住 14 人、全年不断粮、冬天不断柴。</p>
 <div class="fl-actions">${lessonButton('pause','开始第一春','main')}<span>随当前世界存档 · 可随时解除</span></div></div>`:''}
 ${!first?lessonPrompt(f,c):''}
 ${focus?lessonCard(focus):`<section class="fl-card"><b>看年账，检查过冬准备</b><p>${lesson.result?'五年成绩已保留，可继续经营当前世界。':'还能继续自由规划聚落。第五年冬末结算一次。'}</p>${lessonButton('tab:book','查看年账')}</section>`}
 ${!first?runTo:''}
 ${mill&&gameTime>=900?`<div class="fl-actions"><span>水磨已交 ${lessonN(mill.water.food)} 面粉。${lessonSaving(mill)}。</span>${lessonButton('tab:flow','查用工')}</div>`:''}
 ${constructing.length?`<p class="fl-meta">施工中　${[...under.map(b=>buildingDefs[b.type].label+' '+Math.floor(b.progress*100)+'%'),plots?plots+' 格田':''].filter(Boolean).join(' · ')}</p>`:''}
 ${following.length?`<div class="fl-sub">其它可做 · 按当前状态排序</div>${following.map(t=>`<div class="fl-row"><time>${TUTORIAL_CATEGORY_LABELS[t.category]||'建议'}</time><b>${lessonPlanText(t)[0]}</b><span>${lessonCost(t)||'建议'}</span></div>`).join('')}`:''}
 ${Object.keys(tutorialState.skipped||{}).length?lessonButton('restore','恢复略过的建议','quiet'):''}`;
}
function lessonGrainView(f,c){
 const bins=[['田边原粮',f.field],['送磨原粮',f.supply],['磨内原粮',f.inside],['地面面粉',f.flourGround],['即食成品待运',f.finished],['即食口粮',f.edible]];
 const last=lesson.lastSeason,a=lesson.season;
 const area=lessonAcreage();
 return `${lessonPrompt(f,c)}
 ${overviewFoldHtml('lesson-bins','粮路库存桶',`<div class="fl-bins">${bins.map(([label,n])=>`<div><span>${label}</span><b>${lessonN(n)}</b></div>`).join('')}</div>`)}
 <p class="fl-meta">在田 ${c.growing} 畦 · 已熟 ${c.ripe} 畦 · ${Number.isFinite(c.eta)?'最早 '+Math.ceil(c.eta)+' 秒后成熟':'暂无可预报收成'}。${c.late?c.late+' 畦来不及在初霜前成熟。':''}原粮可直接食用；磨成面粉后供面包房做面包。</p>
 ${lesson.millLog.build||lesson.millLog.water.food?lessonLabor(lessonMillReport(),'lesson-labor-flow'):''}
 <div class="fl-sub">只种小麦，一年要多少田</div>
 <section class="fl-card"><b>${villagers.length} 人年吃 ${lessonN(area.need)} 粮 · 至少 ${area.minimum} 格</b>
 <p>已成田 ${area.ready} 格，整地中 ${area.queued} 格。按每格 ${cropDefinitions.barley.yield} 原粮，现有成田满收 ${area.harvest}。${area.short?'还差 '+area.short+' 格，或靠林食补足。':'再看能不能收完、磨完、运到。'}不计自然增长与霜损。</p></section>
 <div class="fl-sub">到账记录</div>
 <section class="fl-card"><b>本季　手磨面粉 ${lessonN(a.hand)} · 水磨面粉 ${lessonN(a.water)} · 面包 ${lessonN(a.bread||0)} · 林食 ${lessonN(a.forest)}</b>
 ${overviewFoldHtml('lesson-arrival','实收与工时明细',`<p>实收 ${lessonN(a.raw)} 原粮（可直接吃），磨粉连路程 ${Math.round(a.grinding)} 人秒，粮食运输 ${Math.round(a.hauling)} 人秒。</p>`)}
 ${last?`<p>上季　手磨面粉 ${lessonN(last.hand)} · 水磨面粉 ${lessonN(last.water)} · 面包 ${lessonN(last.bread||0)} · 林食 ${lessonN(last.forest)}<br>霜损 ${last.lost} 畦 · 断粮 ${lessonN(last.dry)} 秒 · 缺柴 ${lessonN(last.cold)} 秒</p>`:''}
 <p>水磨连续 90 秒最高送回 ${lessonN(lesson.bestWater)} 面粉（非即食）。单人手磨每批 2 原粮要 12 秒；面包房 2 面粉 + 1 木柴 → 3 面包。</p></section>
 <div class="fl-sub">林地和冬储</div>
 <section class="fl-card"><b>每棵成树每季 ${foragePolicy().perTreeSeasonYield} 粮，每林格合计最多 ${foragePolicy().perCellSeasonYield} 粮 · ${wildlifeEnabled()?'采集全村共享；狩猎独立鹿群':'采集与历史森林式狩猎共享'}</b><p>首春即可采集，无单屋上限；派工不预留树，走到才扣本季额度。冬柴按已入住住宅热负荷备一季（目标 ${lessonN(lessonFuelTarget())} 柴）。</p></section>`;
}
function lessonBook(){
 const a=lesson.annual,r=lesson.result,s=lesson.summary;
 const {pop,stable,tools,bestWater}=s||{pop:villagers.length,stable:false,tools:deliveries.tools||0,bestWater:lesson.bestWater};
 const status=s?(stable?'已完成':'未达成'):year<5?'未开始':a.minPop<14||a.dry>0||a.cold>0?'已失守':'维持中';
 const recap=s?`<section class="fl-card"><header><b>五年总账 · ${s.pop} 人</b><span>余 ${lessonN(s.food)} 口粮</span></header>
 <p>收 ${lessonN(s.raw)} 原粮，磨出 ${lessonN(s.hand+s.water)} 面粉，烤出 ${lessonN(s.bread||0)} 面包。压仓 ${lessonN(s.grain)} 原粮，仓外待运 ${lessonN(s.outside)}。<br>林食 ${lessonN(s.forest)} · 断粮 ${lessonN(s.dry)} 秒 · 缺柴 ${lessonN(s.cold)} 秒</p>
 <strong>${lessonVerdict(s)}</strong></section>`:'';
 const goals=[[pop>=14,'聚落人口',pop+' / 14 人'],[stable,'第五年全年达标',status]];
 const bonuses=[[pop>=20,'聚落扩至 20 人',pop+' / 20 人'],[tools>=6,'新工具入库',tools+' / 6 件'],[bestWater>16,'水磨 90 秒内送回面粉',lessonN(bestWater)+' / >16 面粉']];
 const checks=rows=>rows.map(([ok,key,value])=>`<div class="fl-between fl-check ${ok?'met':''}"><span>${ok?'✓':'○'}　${key}</span><b>${value}</b></div>`).join('');
 const archive=lesson.years.slice().reverse().map(y=>`<section class="fl-card"><header><b>第 ${y.year} 年 · ${y.pop} 人</b><span>年底 ${lessonN(y.food)} 口粮</span></header>
 <p>收 ${lessonN(y.raw)} 原粮 · 手磨面粉 ${lessonN(y.hand)} · 水磨面粉 ${lessonN(y.water)} · 面包 ${lessonN(y.bread||0)} · 林食 ${lessonN(y.forest)}<br>交工具 ${y.tools} · 年底压仓 ${lessonN(y.grain)} 原粮${y.outside==null?'':' · 仓外待运 '+lessonN(y.outside)}<br>最低 ${lessonN(y.minFood)} 粮 · 断粮 ${lessonN(y.dry)} 秒 · 缺柴 ${lessonN(y.cold)} 秒 · 霜损 ${y.lost} 畦</p></section>`).join('');
 return `<div class="fl-intro"><b>${r?(r.challenge?'五年结算 · 二十人达成':r.won?'五年结算 · 聚落立足':'五年结算 · 未达成'):'第五年冬末结算'}</b>
 <p>${r?'五年成绩已保留，继续经营当前世界不会改变这次结果。':'从任务附加当年起，第五年全年至少 14 人，全年不断粮，冬天不断柴。产业路线由你决定。'}</p>
 ${r&&lessonPaused?lessonButton('pause','继续经营当前世界','main'):''}</div>
 ${recap}
 <div class="fl-sub">${r?'结算时的目标':'当前进度'}</div>
 ${checks(goals)}
 <div class="fl-sub">可选成就 · 不影响通关</div>
 ${checks(bonuses)}
 ${s&&gameTime<=1800+1e-6?'':`<section class="fl-card"><b>第 ${year} 年至今</b><p>收 ${lessonN(a.raw)} 原粮，磨出 ${lessonN(a.hand+a.water)} 面粉，烤出 ${lessonN(a.bread||0)} 面包，林食 ${lessonN(a.forest)}。<br>断粮 ${lessonN(a.dry)} 秒 · 缺柴 ${lessonN(a.cold)} 秒 · 霜损 ${a.lost} 畦</p>
 <p>铁矿 ${lessonN(industrialStockTotal('ore'))} · 工具库存 ${lessonN(resources.tools)} · 累计交付工具 ${deliveries.tools||0} 件（自动补到岗位容量）</p></section>`}
 ${archive}
 <p class="fl-meta">按游戏时间计。1 年 360 秒，暂停时不计时，倍速会缩短实际时长。挑战任务随当前世界存档，不再独立存档。</p>
 <div class="fl-actions">${lessonButton('reset','按当前种子重开世界','quiet')}</div>`;
}
function renderLesson(content){
 const f=lessonFlow(),c=lessonCropEta(),r=foodHorizon().seconds;
 const now=lessonTime(gameTime+1e-6),tabs=[['plan','本季'],['flow','粮路'],['book','年账']];
 content.innerHTML=`<div class="fl-wrap"><div class="fl-tabs">${tabs.map(([k,t])=>lessonButton('tab:'+k,t,k===lessonTab?'chosen':'','aria-pressed="'+(k===lessonTab)+'"')).join('')}</div>
 <div class="fl-between fl-clock"><b>${now} ${lesson.result?'· 已结算':'/ 30:00'}</b><span>只吃现粮约 ${Math.floor(r)} 秒</span></div>
 <div class="fl-track"><i style="width:${Math.min(100,gameTime/18)}%"></i></div>
 <div class="fl-exit"><span>挑战是可选任务；解除后继续自由经营，不删建筑、人口、库存和世界存档。</span>${lessonButton('leave','解除挑战 · 继续自由经营','quiet')}</div>
 ${lessonTab==='plan'?lessonPlanView(f,c):lessonTab==='flow'?lessonGrainView(f,c):lessonBook()}</div>`;
}
function lessonRoutePreview(p,why){
 const route=why?null:lessonMillRoute(Math.round(p.x),Math.round(p.z),rotation);
 lessonDrawMark([],route);
 return why||lessonRouteText(route);
}
function lessonDrawMark(cells,route){
 if(lessonTiles)lessonTiles.visible=!!(cells.length||route);
 if(!cells.length&&!route)return;
 if(!lessonTiles){
  lessonTiles=new THREE.InstancedMesh(boxGeo(.94,.08,.94),new THREE.MeshBasicMaterial({color:0xffdb70,transparent:true,opacity:.82,depthTest:false,depthWrite:false}),grid.length);
  lessonTiles.frustumCulled=false;lessonTiles.renderOrder=90;world.add(lessonTiles);
 }
 lessonTiles.count=0;
 function mark(t,size){
  if(!t)return;
  dummy.position.set(t.wx,t.y+.1,t.wz);dummy.rotation.set(0,0,0);dummy.scale.set(size,1,size);dummy.updateMatrix();
  lessonTiles.setMatrixAt(lessonTiles.count++,dummy.matrix);
 }
 for(const p of route?.path||[])mark(cellAt(p.x,p.z),.34);
 for(const t of cells)mark(t,1);
 lessonTiles.instanceMatrix.needsUpdate=true;
}
function lessonMark(p){
 lessonPin=p?.id||'';
 if(!p){if(lessonTiles)lessonTiles.visible=false;return}
 if(p.id==='quarry'){lessonDrawMark(lessonRockJobs(p).map(q=>q.t),null);return;}
 if(p.type==='plot'){
  lessonDrawMark(lessonFieldCells(p).map(t=>footprintCells('plot',t.x,t.z,0)[0]).filter(Boolean),null);
  return;
 }
 const spot=lessonSpot(p);if(!spot){if(lessonTiles)lessonTiles.visible=false;return}
 const cells=footprintCells(p.type,spot.x,spot.z,0);
 const route=p.type==='mill'?lessonMillRoute(spot.x,spot.z):null;
 lessonDrawMark(cells,route);
 if(p.type==='mill')message(placeBlockReason('mill',spot.x,spot.z,0)||lessonRouteText(route));
 controls.target.set(spot.x,0,spot.z);
}
function lessonBar(){
 if(!lesson)return;
 if(lessonPin&&!lessonPlans.some(p=>p.id===lessonPin&&tutorialState.skipped[p.id]!==true&&lessonPlanDone(p)))lessonMark(null);
 if(lessonStopped&&!lessonRecap){
  lessonStopped=false;lessonTab='plan';activePage='lesson';renderPage();resetPageScroll();save();
 }
 if(lessonRecap){
  lessonStopped=false;lessonRecap=false;lessonTab='book';activePage='lesson';renderPage();resetPageScroll();save();
 }
 const next=lessonPending()[0],advice=lessonAdvice();
 const pauseBtn=$('lessonPause'),openBtn=$('lessonOpen');
 if(pauseBtn){
  pauseBtn.textContent=lessonPaused?(gameTime?'继续':'开始'):lessonStopAt===null?'暂停':'×3 暂停';
  pauseBtn.setAttribute('aria-pressed',String(lessonPaused));
 }
 if(openBtn){
  openBtn.textContent=lessonTime(gameTime+1e-6)+'　'+(lessonPaused?'五年挑战':advice[2]!=='ok'?advice[0]:next?lessonPlanText(next)[0]:'口粮约 '+Math.floor(foodHorizon().seconds)+' 秒');
  openBtn.dataset.level=lessonPaused?'ok':advice[2];
 }
}
function lessonSwitch(enter){
 if(enter){
  if(!lesson)attachChallengeTask(null,{pause:gameTime===0});
  lessonPaused=gameTime===0;
  first30=true;save();
  activePage='lesson';lessonTab='plan';resetPageScroll();
  startLessonUI();renderPage();refreshHUD();
 }else{
  detachChallengeTask();
  save();activePage='overview';resetPageScroll();
  stopLessonUI();renderPage();refreshHUD();
 }
 cleanChallengeQuery();
}
function lessonClick(cmd){
 if(cmd==='enter'||cmd==='leave'){lessonSwitch(cmd==='enter');return}
 if(!lesson)return;
 const [act,arg]=cmd.split(':');
 if(act==='pause'){
  lessonStopAt=null;lessonPaused=!lessonPaused;
  if(!lessonPaused&&gameTime===0)message('春播已经开始。点右上角的时间可随时回到挑战。');
 }else if(act==='next'){
  if(lessonStopAt===null)lessonRunToNext();
  else{lessonStopAt=null;lessonPaused=true}
 }else if(act==='preview')lessonPreview=arg;
 else if(act==='reset'){requestResetCurrentWorld();return}
 else if(act==='tab'){activePage='lesson';lessonTab=arg;resetPageScroll();}
 else if(act==='order'){
  if(lessonOrder(arg)){lessonPreview='';lessonMark(null);resetPageScroll()}
 }else if(act==='know'){
  tutorialMarkKnown(arg);lessonPreview='';lessonMark(null);
 }else if(act==='skip'){
  tutorialSkip(arg);lessonMark(null);
 }else if(act==='pin'){
  lessonMark(lessonPin===arg?null:lessonPlans.find(p=>p.id===arg));
  if(lessonPin&&mobileHUD.matches)closePage();
 }else if(act==='restore')tutorialRestore();
 if(['order','know','skip','restore'].includes(act))save();
 if(act==='tab'||pagePanel.classList.contains('open'))renderPage();
 lessonBar();refreshHUD();
}
$('pageContent').addEventListener('click',ev=>{
 const btn=ev.target.closest('[data-lesson]');
 if(btn)lessonClick(btn.dataset.lesson);
});
function onChallengeAttached(){
 startLessonUI();activePage='lesson';lessonTab='plan';resetPageScroll();renderPage();lessonBar();
}
function onChallengeDetached(){
 stopLessonUI();if(activePage==='lesson')activePage='overview';renderPage();
}
function startLessonUI(){
 if(!lesson)return stopLessonUI();
 if(typeof document==='undefined'||!document.body||typeof document.querySelector!=='function')return;
 document.body.classList.add('teaching');
 if(!$('lessonBar').hidden&&lessonUIStarted)return;
 $('lessonBar').hidden=false;
 let commands=document.querySelector('.fl-commands');
 if(!commands){
  commands=document.createElement('div');commands.className='fl-commands';
  commands.append($('rotate'),$('speed'));
  $('buildbar').parentElement.append(commands);
 }
 $('lessonPause').onclick=()=>lessonClick('pause');
 $('lessonOpen').onclick=()=>lessonClick('tab:'+(lessonPaused||lessonAdvice()[2]==='ok'||lessonPending().length===0?'plan':'flow'));
 if(!lessonUIStarted){
  lessonUIStarted=true;
  lessonBarTimer=setInterval(lessonBar,500);
 }
 lessonBar();
}
function stopLessonUI(){
 if(typeof document==='undefined'||!document.body||typeof document.querySelector!=='function'){
  if(lessonBarTimer){clearInterval(lessonBarTimer);lessonBarTimer=0}
  lessonUIStarted=false;return;
 }
 document.body.classList.remove('teaching');
 const bar=$('lessonBar');if(bar)bar.hidden=true;
 const commands=document.querySelector('.fl-commands');
 if(commands){
  for(const id of ['rotate','speed']){const el=$(id);if(el)$('buildbar').append(el)}
  commands.remove();
 }
 if(lessonBarTimer){clearInterval(lessonBarTimer);lessonBarTimer=0}
 lessonUIStarted=false;
}
