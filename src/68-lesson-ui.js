// Coaching uses the normal placement, worker and delivery systems.
let lessonTab='plan',lessonPin='',lessonTiles=null,lessonPreview='';
const lessonTime=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const lessonN=n=>Number(n.toFixed(1));
const lessonButton=(cmd,label,cls='',attrs='')=>`<button class="${cls}" data-lesson="${cmd}" ${attrs}>${label}</button>`;
const lessonNote={
 forest:'开局 28 木，建完采集屋要等伐木工送木才能盖房。留住林边 6 棵树，从首夏起每季最多采 9 粮。填上麦熟前的缺口。',
 fuel:'开局 12 柴够撑过第一冬。备到冬耗再多 4 柴，劈柴场会停工省木。',
 timber:'留 15 木建护林小屋。采伐与种植默认都开：先砍后补种，幼苗六季成材。',
 water:'先看搬运距离。同样磨完 60 粮并送回，近岸约用 180 人秒，远岸超过 500 人秒。',
 iron:'先采 12 铁矿。开局 28 石刚够矿场、水磨和铁匠铺，挪用后得补石。',
 tools:'预订 6 件工具，每件 2 矿 1 木。矿场按单备料，铁匠铺完工后才开始锻造。',
 smith:'把存矿变成工具。只有送回堆场的成品才计入挑战，开局库存不算。',
 retire:'第五年试着停采。观察全年能否只靠农田和水磨养活大家。缺粮时可在建造页恢复。'
};
function lessonPlanText(p){
 if(p.quota)return ['决定夏末接几人','入住当场扣 10 粮，30 秒后新人才上工。空床和口粮在夏末结算。'];
 if(p.type==='plot'){
  const f=plotOutlook(lessonFieldCells(p)),gap=p.count-f.count;
  const note=gap>0?'另找空地补 '+gap+' 格。':'每格基准收 6 原粮，积压时可缓扩。';
  return ['扩到 '+p.count+' 格田','本次能添 '+f.added+' 格。'+plotOutlookText(f)+'。'+note];
 }
 if(p.type==='house')return ['建第 '+p.count+' 座民居','完工增加 3 张床。只盖房不会自动接人，夏末前记得定名额。'];
 return [p.id==='tools'?'下单 6 件工具':p.id==='retire'?'暂停采集':p.id==='water'?'在近岸建水磨':'建'+buildingDefs[p.type].label,lessonNote[p.id]];
}
function lessonCost(p){
 const c=buildingDefs[p.type]?.cost;
 if(!c)return '';
 return [c.wood?c.wood+' 木':'',c.stone?c.stone+' 石':''].filter(Boolean).join(' · ')||'只用工时';
}
function lessonBlock(p){
 if(!p.type)return '';
 if(p.type==='plot')return lessonFieldCells(p).length?'':'建议地块已占用，请自选空地';
 return placeBlockReason(p.type,p.x,p.z,0)||buildingShortage(buildingDefs[p.type].cost);
}
function lessonCard(p){
 const far=p.id==='water'&&lessonPin==='far';
 const target=far?lessonPlans.find(t=>t.id==='far'):p;
 const [title,note]=far?['在远岸建水磨','同样磨完 60 原粮并送回，远岸要用 500 多人秒。比手磨更早交齐，却要占用更多人手。']:lessonPlanText(p);
 const due=p.at<=gameTime+.00001,block=lessonBlock(target),pin=p.id===lessonPin;
 const build=far?'在远岸施工':p.id==='water'?'在近岸施工':due?'按图施工':'提前施工';
 const action=lessonButton('order:'+target.id,p.type?build:p.id==='tools'?'确认订单':'暂停采集','main',block?'disabled':'');
 return `<section class="fl-card">
  <header><strong>${title}</strong><span>${due?'建议现在':'建议 '+lessonTime(p.at)}</span></header>
  <p>${note}</p>
  ${p.quota?lessonQuota():`
   ${p.type?`<div class="fl-between"><b>${lessonCost(p)}</b><span>可用 ${Math.floor(woodPolicy.available())} 木 · ${Math.floor(resources.stone)} 石</span></div>`:''}
   ${p.id==='water'?`<p>${placeBlockReason('mill',target.x,target.z,0)?'':lessonRouteText(lessonMillRoute(target.x,target.z))}延后两季可能错过第三次接人。</p>
   <div class="fl-actions">${gameTime<830-1e-6?lessonButton('delay',lesson.lateWater?'恢复冬初计划':'改到第三年夏 · 13:50'):''}${lessonButton('pin:far',far?'取消远岸':'看远岸对照')}</div>`:''}
   ${block?`<p class="fl-bad">${block}</p>`:''}
   <div class="fl-actions">${action}${p.type?lessonButton('pin:'+p.id,pin?'收起标记':far?'看近岸':'看位置')+`<button data-mode="${p.type}">自选址</button>`:''}${lessonButton('skip:'+p.id,'略过','quiet')}</div>
  `}
 </section>`;
}
function lessonQuota(){
 const q=lesson.quota,plan=welcomePlan(),target=lessonSettlement(),space=popCap()-villagers.length;
 const can=plan.count===q;
 return `<div class="fl-quota"><div class="fl-between"><b>夏末接人 · 还剩 ${Math.ceil(target.delay)} 秒</b><span>空床 ${Math.max(0,space)}</span></div>
 <div class="fl-actions">${[0,1,2,3].map(n=>lessonButton('quota:'+n,n?n+' 人':'不接',q===n?'chosen':'','aria-pressed="'+(q===n)+'"')).join('')}</div>
 <p>${q?`新增冬耗 ${lessonN(q*3.15)} 粮、${lessonN(q*1.08)} 柴。夏末至少需 ${Math.ceil(target.min*10)/10} 粮，含安家费 ${10*q}。按现有人口，届时还要入库 ${Math.ceil(target.gap*10)/10} 粮。${can?'':`<br>按当前条件只能接 ${plan.count} 人。${plan.reason}。`}`:'默认不接人。选好人数后自动在夏末结算，可随时改。'}</p></div>`;
}
function lessonPrompt(f,c){
 const [title,note,level]=lessonAdvice(f,c);
 return `<div class="fl-advice ${level}"><b>${title}</b><p>${note}</p></div>`;
}
function lessonSaving(m){
 if(m.saved===null)return m.water.food?'等两边各送回 24 粮再估算':'水磨还没送回口粮';
 return '扣掉施工，估计'+(m.saved>=0?'省下':'多用')+Math.round(Math.abs(m.saved))+' 人秒';
}
function lessonLabor(m,key){
 if(!m)return '';
 const line=(name,l)=>`<p>${name}入库 ${lessonN(l.food)} 粮${l.per60===null?'':' · 每 60 粮约 '+Math.round(l.per60)+' 人秒'}<br>磨制 ${Math.round(l.work)} · 到岗 ${Math.round(l.walk)} · 运粮 ${Math.round(l.haul)}</p>`;
 const first=m.first===null?'':`<p>水磨首批 ${lessonTime(m.first+1e-6)} 入库。</p>`;
 const detail=`${line('手磨',m.hand)}${m.build||m.water.total||m.water.food?line('水磨',m.water):''}<p>水磨施工含送料 ${Math.round(m.build)} 人秒。用本局手磨平均工时估算同量口粮。计已派工的在途时间，材料、种田和收粮另算。</p>`;
 return `<section class="fl-card"><b>${lessonSaving(m)}</b>${first}${overviewFoldHtml(key,'磨粮用工 · 累计人秒',detail)}</section>`;
}
function lessonPlanView(f,c){
 const next=lessonPending(),p=next[0],last=lesson.lastWelcome;
 const qDue=next.find(t=>t.quota&&t.at<=gameTime+1e-6);
 const focus=qDue||p;
 const preview=focus&&focus.at-gameTime>30&&lessonPreview!==focus.id;
 const decision=focus&&lessonPlanText(focus)[0];
 const recent=last&&last.year===year&&seasonIndex===2;
 const mill=year===3&&seasonIndex<2&&lesson.millLog.water.food?lessonMillReport():null;
 const report=last?`<p class="fl-meta">第 ${last.year} 年夏末接到 ${last.count} 人，付 ${last.cost} 粮。${last.reason}</p>`:'';
 const stop=lessonStopAt??lessonNextStop();
 const runTo=gameTime<1800-1e-6&&(!focus||focus.at>gameTime+1e-6||lessonBlock(focus))?
  `<div class="fl-actions">${lessonButton('next',lessonStopAt===null?'三倍速到 '+lessonTime(stop+1e-6)+' 暂停':'取消定时 · '+lessonTime(stop+1e-6))}</div>`:'';
 const following=next.filter(t=>t!==focus).slice(0,3);
 const delayed=lesson.lateWater&&gameTime<830&&focus?.id!=='water'&&next.some(t=>t.id==='water');
 const first=gameTime<.01&&lessonPaused;
 const constructing=buildings.filter(b=>b.progress<1);
 const under=constructing.filter(b=>b.type!=='plot');
 const plots=constructing.length-under.length;
 return `${first?`<div class="fl-intro"><b>五个人，五个冬天</b><p>先建采集小屋和民居，夏末再决定接几人。第五年全年守住 14 人，全年不断粮，冬天不断柴。</p>
 <div class="fl-actions">${lessonButton('pause','开始第一春','main')}<span>独立存档 · 无狼袭</span></div></div>`:''}
 ${!first?lessonPrompt(f,c):''}
 ${recent?report:''}
 ${preview?`<section class="fl-card"><header><strong>${decision}</strong><span>建议 ${lessonTime(focus.at)}</span></header><p>${lessonPlanText(focus)[1]}</p>
 <div class="fl-actions">${lessonButton('preview:'+focus.id,focus.quota?'现在选人数':'提前安排')}</div></section>`:focus?lessonCard(focus):`<section class="fl-card"><b>看年账，检查过冬准备</b><p>${lesson.result?'五冬成绩已保留，可继续经营和安排入住。':'还能继续自由规划聚落。第五年冬末结算一次。'}</p>${lessonButton('tab:book','查看年账')}</section>`}
 ${!first||focus?.at>gameTime?runTo:''}
 ${mill?`<div class="fl-actions"><span>水磨已交 ${lessonN(mill.water.food)} 粮。${lessonSaving(mill)}。</span>${lessonButton('tab:flow','查用工')}</div>`:''}
 ${delayed?`<div class="fl-actions">${lessonButton('delay','水磨已延后 · 改回冬初')}</div>`:''}
 ${constructing.length?`<p class="fl-meta">施工中　${[...under.map(b=>buildingDefs[b.type].label+' '+Math.floor(b.progress*100)+'%'),plots?plots+' 格田':''].filter(Boolean).join(' · ')}</p>`:''}
 ${following.length?`<div class="fl-sub">接下来 · 可自行改顺序</div>${following.map(t=>`<div class="fl-row"><time>${lessonTime(t.at)}</time><b>${lessonPlanText(t)[0]}</b><span>${lessonCost(t)||'决定'}</span></div>`).join('')}`:''}
 ${focus?.quota?'':'<section class="fl-card">'+lessonQuota()+'</section>'}
 ${recent?'':report}
 ${Object.keys(lesson.skipped||{}).length?lessonButton('restore','恢复略过的建议','quiet'):''}`;
}
function lessonGrainView(f,c){
 const bins=[['田边及回仓',f.field],['仓内原粮',f.store],['送往水磨',f.supply],['磨内原粮',f.inside],['成品待入库',f.finished],['可吃口粮',f.edible]];
 const last=lesson.lastSeason,a=lesson.season;
 const remaining=Math.max(0,Math.ceil((scenarioRun.helpUntil||0)-gameTime));
 const area=lessonAcreage();
 const huts=buildings.filter(b=>['gather','hunter'].includes(b.type)&&b.active!==false);
 const trees=new Set(huts.flatMap(b=>forestTrees(b)));
 const spots=huts.reduce((n,b)=>n+forageTicket(b,null).reduce((m,t)=>m+t.amount,0),0);
 const pool=[...trees].reduce((n,i)=>n+1.5-(lesson.forestUsed[i]||0),0);
 const foodIn=t=>`手磨 ${lessonN(t.hand)} · 水磨 ${lessonN(t.water)} · 林食 ${lessonN(t.forest)}`;
 return `${lessonPrompt(f,c)}
 ${overviewFoldHtml('lesson-bins','粮路库存桶',`<div class="fl-bins">${bins.map(([label,n])=>`<div><span>${label}</span><b>${lessonN(n)}</b></div>`).join('')}</div>`)}
 <p class="fl-meta">在田 ${c.growing} 畦 · 已熟 ${c.ripe} 畦 · ${Number.isFinite(c.eta)?'最早 '+Math.ceil(c.eta)+' 秒后成熟':'暂无可预报收成'}。${c.late?c.late+' 畦来不及在初霜前成熟。':''}原粮要磨制，成品要送达。</p>
 <div class="fl-actions">${lessonButton('help',remaining?'优先运粮 · '+remaining+' 秒':'优先运粮 90 秒','main',remaining?'disabled':'')}<button data-action="page:people">调人手</button></div>
 <p class="fl-meta">下一位空闲者优先接粮、供磨或磨粮。已有运粮员时按常规分工。</p>
 ${lesson.millLog.build||lesson.millLog.water.food?lessonLabor(lessonMillReport(),'lesson-labor-flow'):''}
 <div class="fl-sub">只种小麦，一年要多少田</div>
 <section class="fl-card"><b>${villagers.length} 人年吃 ${lessonN(area.need)} 粮 · 至少 ${area.minimum} 格</b>
 <p>已成田 ${area.ready} 格，整地中 ${area.queued} 格。按每格 ${cropDefinitions.barley.yield} 原粮，现有成田满收 ${area.harvest}。${area.short?'还差 '+area.short+' 格，或靠林食补足。':'再看能不能收完、磨完、运到。'}不计入住和霜损。</p></section>
 ${lesson.millLog.build||lesson.millLog.water.food?'':lessonLabor(lessonMillReport(),'lesson-labor-flow')}
 <div class="fl-sub">到账记录</div>
 <section class="fl-card"><b>本季　${foodIn(a)}</b>
 ${overviewFoldHtml('lesson-arrival','实收与工时明细',`<p>实收 ${lessonN(a.raw)} 原粮，磨工连路程 ${Math.round(a.grinding)} 人秒，粮食运输 ${Math.round(a.hauling)} 人秒。</p>`)}
 ${last?`<p>上季　${foodIn(last)}<br>霜损 ${last.lost} 畦 · 断粮 ${lessonN(last.dry)} 秒 · 缺柴 ${lessonN(last.cold)} 秒</p>`:''}
 <p>水磨连续 90 秒最高送回 ${lessonN(lesson.bestWater)} 粮。单人手磨每批 2 粮要 12 秒，超过 16 可解锁可选成就。</p></section>
 <div class="fl-sub">林地和冬储</div>
 <section class="fl-card"><b>活树 ${trees.size} 棵 · 本季至多再派采 ${lessonN(Math.min(spots,pool))} 粮</b><p>首春休采。每屋最多 9 粮，相邻小屋共享每棵树的 1.5 粮。留树只约束伐木工，施工仍会清障。</p>
 ${lessonButton('protect',scenarioRun.protectForage?'每屋保留 6 棵 · 已开启':'恢复每屋留 6 棵',scenarioRun.protectForage?'chosen':'')}
 <p>冬柴已存 ${lessonN(typeof firewoodHousingStock==='function'?firewoodHousingStock():resources.firewood)} / 计划 ${lessonFuelTarget()}。按现有人数与当年名额，另备 4 柴。</p></section>`;
}
function lessonBook(){
 const a=lesson.annual,r=lesson.result,s=lesson.summary;
 const {pop,stable,tools,bestWater}=s||{pop:villagers.length,stable:false,tools:deliveries.tools||0,bestWater:lesson.bestWater};
 const status=s?(stable?'已完成':'未达成'):year<5?'未开始':a.minPop<14||a.dry>0||a.cold>0?'已失守':'维持中';
 const recap=s?`<section class="fl-card"><header><b>五年总账 · ${s.pop} 人</b><span>余 ${lessonN(s.food)} 口粮</span></header>
 <p>收 ${lessonN(s.raw)} 原粮，磨成 ${lessonN(s.hand+s.water)} 粮入库。压仓 ${lessonN(s.grain)}，仓外 ${lessonN(s.outside)}。<br>林食 ${lessonN(s.forest)} · 安家 ${lessonN(s.paid)} · 断粮 ${lessonN(s.dry)} 秒 · 缺柴 ${lessonN(s.cold)} 秒</p>
 <strong>${lessonVerdict(s)}</strong></section>`:'';
 const goals=[[pop>=14,'聚落人口',pop+' / 14 人'],[stable,'第五年全年达标',status]];
 const bonuses=[[pop>=20,'聚落扩至 20 人',pop+' / 20 人'],[tools>=6,'新工具入库',tools+' / 6 件'],[bestWater>16,'水磨 90 秒内入库',lessonN(bestWater)+' / >16 粮']];
 const checks=rows=>rows.map(([ok,key,value])=>`<div class="fl-between fl-check ${ok?'met':''}"><span>${ok?'✓':'○'}　${key}</span><b>${value}</b></div>`).join('');
 const archive=lesson.years.slice().reverse().map(y=>`<section class="fl-card"><header><b>第 ${y.year} 年 · ${y.pop} 人</b><span>年底 ${lessonN(y.food)} 口粮</span></header>
 <p>收 ${lessonN(y.raw)} 原粮 · 手磨 ${lessonN(y.hand)} · 水磨 ${lessonN(y.water)} · 林食 ${lessonN(y.forest)}<br>安家 ${y.paid} 粮 · 交工具 ${y.tools} · 年底压仓 ${lessonN(y.grain)} 原粮${y.outside==null?'':' · 仓外待转口粮 '+lessonN(y.outside)}<br>最低 ${lessonN(y.minFood)} 粮 · 断粮 ${lessonN(y.dry)} 秒 · 缺柴 ${lessonN(y.cold)} 秒 · 霜损 ${y.lost} 畦</p></section>`).join('');
 return `<div class="fl-intro"><b>${r?(r.challenge?'五冬结算 · 二十人达成':r.won?'五冬结算 · 聚落立足':'五冬结算 · 未达成'):'第五年冬末结算'}</b>
 <p>${r?'五年成绩已保留，继续经营不会改变这次结果。':'第五年全年至少 14 人，全年不断粮，冬天不断柴。产业路线由你决定。'}</p>
 ${r&&lessonPaused?lessonButton('pause','继续经营','main'):''}</div>
 ${recap}
 <div class="fl-sub">${r?'结算时的目标':'当前进度'}</div>
 ${checks(goals)}
 <div class="fl-sub">可选成就 · 不影响通关</div>
 ${checks(bonuses)}
 ${s?lessonLabor(s.mill,'lesson-labor-book'):''}
 ${s&&gameTime<=1800+1e-6?'':`<section class="fl-card"><b>第 ${year} 年至今</b><p>收 ${lessonN(a.raw)} 原粮，送回 ${lessonN(a.water+a.hand+a.forest)} 口粮。安家付了 ${a.paid} 粮。<br>断粮 ${lessonN(a.dry)} 秒 · 缺柴 ${lessonN(a.cold)} 秒 · 霜损 ${a.lost} 畦</p>
 <p>铁矿 ${lessonN(resources.ore)} · 工具库存 ${lessonN(resources.tools)} · 订单 ${lesson.order} 件</p>
 ${deliveries.tools>=6?'六件工具已交齐':lessonButton('tools',lesson.order?'暂停工具订单':'订制 6 件工具')}</section>`}
 ${archive}
 <p class="fl-meta">按游戏时间计。1 年 360 秒，暂停时不计时，倍速会缩短实际时长。切换模式会先存档。</p>
 <div class="fl-actions">${lessonButton('leave','回到自由经营','quiet')}${lessonButton('reset','重开挑战','quiet')}</div>`;
}
function renderLesson(content){
 const f=lessonFlow(),c=lessonCropEta(),r=foodHorizon().seconds;
 const now=lessonTime(gameTime+1e-6),tabs=[['plan','本季'],['flow','粮路'],['book','年账']];
 content.innerHTML=`<div class="fl-wrap"><div class="fl-tabs">${tabs.map(([k,t])=>lessonButton('tab:'+k,t,k===lessonTab?'chosen':'','aria-pressed="'+(k===lessonTab)+'"')).join('')}</div>
 <div class="fl-between fl-clock"><b>${now} ${lesson.result?'· 已结算':'/ 30:00'}</b><span>只吃现粮约 ${Math.floor(r)} 秒</span></div>
 <div class="fl-track"><i style="width:${Math.min(100,gameTime/18)}%"></i></div>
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
  lessonTiles=new THREE.InstancedMesh(boxGeo(.94,.08,.94),new THREE.MeshBasicMaterial({color:0xffdb70,transparent:true,opacity:.82,depthTest:false,depthWrite:false}),SIZE*SIZE);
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
 if(!p){lessonDrawMark([],null);return}
 const cells=p.type==='plot'?lessonFieldCells(p).map(t=>footprintCells('plot',t.x,t.z,0)[0]):footprintCells(p.type,p.x,p.z,0);
 const route=p.type==='mill'?lessonMillRoute(p.x,p.z):null;
 lessonDrawMark(cells,route);
 if(p.type==='mill')message(placeBlockReason('mill',p.x,p.z,0)||lessonRouteText(route));
 controls.target.set(p.x,0,p.z);
}
function lessonBar(){
 if(!lesson)return;
 if(lessonPin&&lessonPlanDone(lessonPlans.find(p=>p.id===lessonPin)))lessonMark(null);
 if(lessonStopped&&!lessonRecap){
  lessonStopped=false;lessonTab='plan';activePage='lesson';renderPage();resetPageScroll();save();
 }
 if(lessonRecap){
  lessonStopped=false;
  lessonRecap=false;lessonTab='book';activePage='lesson';renderPage();resetPageScroll();save();
 }
 const next=lessonPending()[0],advice=lessonAdvice();
 $('lessonPause').textContent=lessonPaused?(gameTime?'继续':'开始'):lessonStopAt===null?'暂停':'×3 暂停';
 $('lessonPause').setAttribute('aria-pressed',String(lessonPaused));
 $('lessonOpen').textContent=lessonTime(gameTime+1e-6)+'　'+(lessonPaused?'五年挑战':advice[2]!=='ok'?advice[0]:next&&next.at<=gameTime?lessonPlanText(next)[0]:'口粮约 '+Math.floor(foodHorizon().seconds)+' 秒');
 $('lessonOpen').dataset.level=lessonPaused?'ok':advice[2];
}
function lessonSwitch(enter){
 save();
 location.search=enter?'?first30':'';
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
 else if(act==='reset'){$('reset').click();return}
 else if(act==='tab'){
  activePage='lesson';lessonTab=arg;resetPageScroll();
 }else if(act==='quota'){
  lessonSetQuota(Number(arg));
  message('下次夏末计划接 '+arg+' 人。');
 }else if(act==='order'){
  if(lessonOrder(arg)){lessonPreview='';lessonMark(null);resetPageScroll()}
 }else if(act==='delay'){
  if(lessonDelayWater(!lesson.lateWater)){
   lessonPreview='';lessonMark(null);
   if(lessonStopAt!==null)lessonStopAt=lessonNextStop();
   message(lesson.lateWater?'水磨改到第三年夏，手磨先接着干。':'水磨改回第二年冬初。');
  }
 }else if(act==='skip'){
  lesson.skipped??={};lesson.skipped[arg]=true;lessonMark(null);
 }else if(act==='pin'){
  lessonMark(lessonPin===arg?null:lessonPlans.find(p=>p.id===arg));
  if(lessonPin&&mobileHUD.matches)closePage();
 }else if(act==='restore')lesson.skipped={};
 else if(act==='tools')setToolOrder(lesson.order?0:6);
 else if(act==='help')scenarioRun.helpUntil=gameTime+90;
 else if(act==='protect')scenarioRun.protectForage=!scenarioRun.protectForage;
 if(['order','quota','delay','skip','restore','tools','help','protect'].includes(act))save();
 if(act==='tab'||pagePanel.classList.contains('open'))renderPage();
 lessonBar();refreshHUD();
}
$('pageContent').addEventListener('click',ev=>{
 const btn=ev.target.closest('[data-lesson]');
 if(btn)lessonClick(btn.dataset.lesson);
});
function startLessonUI(){
 if(!lesson)return;
 document.body.classList.add('teaching');
 if(lesson.result&&gameTime<=1800+1e-6)lessonRecap=true;
 const commands=document.createElement('div');
 commands.className='fl-commands';
 commands.append($('rotate'),$('speed'),$('reset'));
 $('buildbar').parentElement.append(commands);
 $('lessonBar').hidden=false;
 $('lessonPause').onclick=()=>lessonClick('pause');
 $('lessonOpen').onclick=()=>lessonClick('tab:'+(lessonAdvice()[2]==='ok'||lessonPaused||lessonPending().some(p=>p.at<=gameTime+1e-6)?'plan':'flow'));
 lessonBar();setInterval(lessonBar,500);
}
