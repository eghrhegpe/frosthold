// 自由经营建造建议：基础建筑在满足真实地形、空间、资源条件时都可直接建造；
// 这里只排列推荐顺序并显示缺柴/缺粮等硬警告，不再隐藏建筑或写阶段解锁条件。
// 共享瓶颈判断：HUD 发展建议、GameAPI diagnostics.advice / tutorial.advice 与教程文本
// 都从 buildSeqAdvice()（内部由 buildSpringInfo + buildSeqAdviceOptions 推导）取
// 「当前瓶颈 → 可执行行动」。可执行性一律复用 buildingShortage(cost) / buildEntryAvailability，
// 这里不再自带第二套资源判断。
const BUILD_ADVICE_ORDER=['house','gather','plot','woodcutter','lumber','granary','mill','bakery','mine','blacksmith','watch','hunter','tailor','stonePit','market','barn','tradingPost','school','dorm'];
// 这五类已由瓶颈规则（免费营地/春播/住房缺口/起步链）负责，旧的「每类只建一次」不再覆盖它们。
const BUILD_ADVICE_BOTTLENECK=new Set(['house','gather','plot','woodcutter','lumber']);
let buildSeqSig='';
const buildSeqCount=(type,complete)=>buildings.filter(b=>b&&b.type===type&&(complete?b.progress>=1:true)).length;
const buildSeqDone=type=>buildSeqCount(type,true);
function buildSeqGoalBlockers(){
 try{return (typeof goalState==='function'&&goalState().blockers)||[]}catch(e){return []}
}
// 只做文案归类：缺多少由 buildingShortage() 给出的 shortage 文本决定，不在这里重算数值。
function buildSeqPrereqText(shortage){
 if(!shortage)return '';
 const out=[];
 if(shortage.includes('木材'))out.push('清障伐木（每棵成树约 2 木，伐倒运回后可用）');
 if(shortage.includes('石料'))out.push('清障采石（或先建采石场）');
 if(shortage.includes('口粮'))out.push('先补食物（采集小屋/耕地）');
 return out.length?'前置行动：'+out.join('；'):'';
}
function buildSeqPrereqTool(shortage){
 if(!shortage)return '';
 if(shortage.includes('木材'))return 'fell';
 if(shortage.includes('石料'))return 'quarry';
 return '';
}
// 已关闭的实验建筑（学校/宿舍）不进入建议：建造动作本身会被 buildingFeatureBlockReason 拦下。
function buildSeqFeatureBlocked(type){
 try{return typeof buildingFeatureBlockReason==='function'&&!!buildingFeatureBlockReason(type)}catch(e){return false}
}
// 仓容利用率只用于决定是否推荐粮仓；不改变建筑合法性或存储规则。
function buildSeqStorageUtil(){
 try{
  const cap=typeof foodCap==='function'?foodCap():0;
  if(!(cap>0))return 0;
  return ((Number(resources.food)||0)+(Number(resources.flour)||0))/cap;
 }catch(e){return 0}
}
function buildSeqHunterReady(){
 try{
  if(typeof wildlifeEnabled==='function'&&wildlifeEnabled()){
   const floor=(typeof herdSpecies!=='undefined'&&herdSpecies.deer&&herdSpecies.deer.harvestFloor)||0;
   if(typeof herds==='undefined'||!Array.isArray(herds))return true;
   return herds.some(h=>h&&Number(h.population)>floor);
  }
  if(typeof forestTrees==='function'&&typeof buildings!=='undefined')
   return buildings.some(b=>b&&b.type==='gather'&&forestTrees(b).length>=3);
 }catch(e){}
 return true;
}
// 可选的“每类建一次”只在对应前置/需要出现时推荐，避免粮仓/磨坊/狩猎/裁缝在口粮告急时抢木料。
function buildSeqOptionalReady(type){
 if(buildSeqFeatureBlocked(type))return false;
 if(type==='granary')return buildSeqStorageUtil()>=0.75;
 if(type==='hunter')return buildSeqHunterReady();
 if(type==='mill'){const grain=Number(resources.grain)||0;return grain>=Math.max(24,typeof readyFoodReserve==='function'?readyFoodReserve():0);}
 if(type==='bakery')return buildSeqDone('mill')>0;
 if(type==='mine')return buildSeqDone('stonePit')>0||(Number(resources.stone)||0)>=(buildingDefs.mine.cost.stone||0);
 if(type==='blacksmith')return buildSeqDone('mine')>0;
 if(type==='tailor')return buildSeqDone('hunter')>0||(Number(resources.leather)||0)>0;
 if(type==='watch'){const ev=Array.isArray(resources.eventLog)?resources.eventLog:[];return ev.some(e=>e&&e.type==='raid_breach');}
 return true;
}
// 春季播种窗只从真实季节时钟与 canSow() 读取；窗关（或没有可播/在建耕地）后 hint 自动清空。
function buildSpringInfo(){
 const spring=seasonIndex===0;
 const seasonSec=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 const left=spring?Math.max(0,seasonSec-seasonTime):0;
 let sowable=0,readyPlots=0,pendingPlots=0;
 for(const b of buildings){
  if(!b||b.removed)continue;
  if(b.type==='plot'){if(b.progress>=1)readyPlots++;else pendingPlots++;}
  if(typeof isField==='function'&&isField(b)&&b.progress>=1){
   const beds=b.type==='plot'?1:2;
   for(let i=0;i<beds;i++)if(typeof canSow==='function'&&canSow(b,i))sowable++;
  }
 }
 let hint='';
 if(spring&&left>0){
  if(sowable>0)hint=`春播剩 ${Math.ceil(left)} 秒：${sowable} 格耕地待播种（豆类 72 秒成熟）`;
  else if(pendingPlots>0)hint=`春播剩 ${Math.ceil(left)} 秒：${pendingPlots} 格耕地施工中`;
  else if(readyPlots===0)hint=`春播剩 ${Math.ceil(left)} 秒：尚无耕地，春季结束前播下才赶得上今年收成`;
 }
 return {spring,left,sowable,readyPlots,pendingPlots,hint};
}
function buildSeqAdviceOptions(blockers=buildSeqGoalBlockers()){
 const out=[],seen=new Set();
 const add=a=>{if(a&&buildingDefs[a.type]&&!seen.has(a.type)&&!buildSeqFeatureBlocked(a.type)){seen.add(a.type);out.push(a)}};
 const blockerAdvice=b=>{
  const m=/data-mode="([A-Za-z]+)"/.exec(b?.attr||'');
  return m&&buildingDefs[m[1]]?{type:m[1],title:b.cta,reason:b.title+'：'+b.detail,blocker:b.id}:null;
 };
 const strict=typeof strictFrontierEnabled==='function'&&strictFrontierEnabled();
 const campFree=typeof frontierCampAvailable==='function'&&frontierCampAvailable();
 const gatherOrders=buildSeqCount('gather');
 const pop=typeof villagers!=='undefined'?villagers.length:0;
 const cap=typeof popCap==='function'?popCap():0;
 const hallReady=typeof hallBuilding!=='function'||(hallBuilding()&&hallBuilding().progress>=1);
 let outlookSafe=true;try{outlookSafe=typeof foodOutlook==='function'?!!foodOutlook().safe:true}catch(e){}
 let growthCode='';try{growthCode=typeof growthBlockReason==='function'?(growthBlockReason()?.code||''):''}catch(e){}
 const foodConcern=!outlookSafe||growthCode==='food';
 const spring=buildSpringInfo();
 // 1) 首座免费采集营地：零库存下唯一「零成本、点得动」的开局动作，必须先于任何需要木材的目标。
 if(campFree&&gatherOrders===0)add({type:'gather',id:'free-camp',title:'先建采集营地',reason:'首座采集营地仅一次不耗木材。居民必须先施工、采集并运回第一份食物；不要先砍掉营地周围的森林。'});
 // 2) 秋/冬缺柴的硬卡点先于常规建造。
 for(const b of blockers)if(b&&b.id==='firewood')add(blockerAdvice(b));
 // 3) 春播窗：春季还没有任何耕地（也没在建）时，先赶上春播，再谈其它扩张；窗关后自动让位。
 if(spring.spring&&spring.left>0&&spring.readyPlots===0&&spring.pendingPlots===0)add({type:'plot',id:'spring-plot',title:'赶在春播前建耕地',reason:`春播剩 ${Math.ceil(spring.left)} 秒：耕地要先施工完工再播种，豆类 72 秒成熟；错过只能等明年春季。`});
 // 4) 住房：按真实床位缺口重复推荐（有空床后不再推荐；只在一座民居正在施工时避免重复推荐，已完工的不算）。
 const housePending=buildings.some(b=>b&&b.type==='house'&&!b.removed&&b.progress<1);
 const houseNeed=pop>=cap&&hallReady&&!housePending;
 if(houseNeed)add({type:'house',id:'house',title:'民居',reason:'住房已满：新增床位后才会接纳新居民。'});
 // 5) 起步链：各一次。
 if(gatherOrders===0)add({type:'gather',title:buildingDefs.gather.label,reason:buildingDefs.gather.desc});
 for(const type of ['woodcutter','lumber'])if(buildSeqDone(type)===0)add({type,title:buildingDefs[type].label,reason:buildingDefs[type].desc});
 // 6) 春季食物展望不安全时，允许重复推荐耕地（每块地每年按地块产量补口粮且只在春季播下有效）。
 // 已有可播耕地时先把种子播下去（此时 HUD 的 hint 行会提示待播种），不要催着再建一块。
 let springMore=false;
 const targetPlots=Math.max(2,Math.ceil(pop*1.1));
 const springWaiting=spring.spring&&spring.left>0&&spring.sowable>0;
 if(spring.spring&&spring.left>0&&foodConcern&&spring.readyPlots>=1&&spring.sowable===0&&spring.pendingPlots===0&&spring.readyPlots<targetPlots){
  add({type:'plot',id:'spring-plot-more',title:'补耕地',reason:'当前食物展望不安全：春季内补播的耕地今年就能收+8；错过要等明年春季。'});
  springMore=true;
 }
 // 6b) 口粮瓶颈优先于其它“每类建一次”：第二座采集营地/补耕地先顶上，不把木料推给粮仓、磨坊或禁用建筑。
 // 耕地按人口设目标（每块地每年约 8 粮）；有耕地在建或春季有待播空畦时先不叠推。
 if(foodConcern){
  if(gatherOrders<2)add({type:'gather',id:'food-gather',title:'再建采集营地',reason:'食物展望不安全或存粮偏低：第二座采集营地能就近利用森林补口粮（3 木）。'});
  if(!springMore&&spring.pendingPlots===0&&!springWaiting&&spring.readyPlots<targetPlots)add({type:'plot',id:'food-plot',title:'补耕地',reason:spring.spring&&spring.left>0
   ?`食物展望不安全：耕地不足以稳粮，春季剩余 ${Math.ceil(spring.left)} 秒，赶在窗内完工才能今年收成（1 木）。`
   :'食物展望不安全：趁现在补一块耕地（1 木），来年春季播下就能多收 +8 粮。'});
 }
 // 7) 其余建筑沿用原顺序（未建过、且对应前置或真实需要成立时才推荐）。
 // 口粮告急或住房已满时，不推荐会分走木料/劳力的可选建筑（粮仓/磨坊/裁缝等），先攒资源解决硬瓶颈。
 if(!houseNeed&&!foodConcern)for(const type of BUILD_ADVICE_ORDER)if(buildingDefs[type]&&!BUILD_ADVICE_BOTTLENECK.has(type)&&buildSeqDone(type)===0&&buildSeqOptionalReady(type))add({type,title:buildingDefs[type].label,reason:buildingDefs[type].desc});
 // 8) 其余卡点（原粮富余、工具不足、待运）仍排在最后；硬瓶颈未解时不让可选面包链/铁匠铺分走木料。
 const hardBottleneck=houseNeed||foodConcern;
 for(const b of blockers)if(b&&b.id!=='firewood'&&!(hardBottleneck&&(b.id==='grain'||b.id==='tools')))add(blockerAdvice(b));
 return out;
}
function buildSeqAffordable(type){
 if(buildSeqFeatureBlocked(type))return false;
 const cost=buildingDefs[type]?.cost||{};
 // 只问 buildingShortage：首座免费采集营地 cost={wood:0}，合法且付得起（旧实现用 (wood+stone)>0 把它永久排除了）。
 return !buildingShortage(cost);
}
function buildSeqAdvice(blockers=buildSeqGoalBlockers()){
 const options=buildSeqAdviceOptions(blockers);
 const pick=options.find(a=>buildSeqAffordable(a.type))||options[0]||null;
 if(!pick)return null;
 const shortage=buildEntryAvailability(pick.type).shortage;
 const cost=pick.type==='gather'&&frontierCampAvailable()?{}:buildingDefs[pick.type].cost||{};
 const spring=buildSpringInfo();
 return {...pick,shortage,affordable:!shortage,prerequisite:buildSeqPrereqText(shortage),prereqTool:buildSeqPrereqTool(shortage),hint:spring.hint,springLeft:spring.left,
  action:shortage?null:{kind:'build',type:pick.type,cost:{...cost},funded:true}};
}
function buildSeqWarn(blockers=buildSeqGoalBlockers()){
 const warns=[];
 const add=(id,text)=>{if(text!==undefined&&text!==null&&String(text))warns.push({id,text:String(text)});};
 try{
  const food=Math.floor((resources.food||0)*10)/10;
  if(food<P2_LEDGER_LOW_FOOD)add('food',`存粮告急：口粮 ${food}`);
 }catch(e){}
 try{
  const firewood=blockers.find(b=>b&&b.id==='firewood');
  if(firewood)add('firewood',`${firewood.title}：${firewood.detail}`);
 }catch(e){}
 try{
  const health=growthBlockReason();
  if(health&&health.code==='health')add('health',health.text);
 }catch(e){}
 return warns.slice(0,2);
}
// Keep instructions and catalog cards on the same rules as placement: only real cost blocks.
// 建造卡片右上角的产出摘要：产出取自建筑配方（industryRecipeOf），工时取各岗位/加工声明的名义满工具周期，
// 不在界面里重复维护数字。无法归类的建筑（道路工具、纯功能建筑）返回空串。
function buildingNominalCycle(key){
 if(typeof GRAIN_PROCESS!=='undefined'&&key==='mill')return GRAIN_PROCESS.waterCycle;
 if(key==='stonePit')return 12; // 与 pitDesc「工具齐备 12 秒」一致
 if(typeof p2!=='undefined'&&p2.jobs&&p2.jobs[key]&&typeof p2.jobs[key].cycle==='function')
  return typeof P2_NORMAL_WORK_INTERVAL!=='undefined'?P2_NORMAL_WORK_INTERVAL:6;
 return 0;
}
function buildingFact(key){
 if(key==='road')return `移速 +${Math.round((ROAD_SPEED_MULT-1)*100)}%`;
 if(key==='stoneRoad')return `移速 +${Math.round((STONE_ROAD_SPEED_MULT-1)*100)}%`;
 if(key==='watch'){const st=watchStatsFor('wooden');return `射程 ${st.range} 格 · 每秒伤害 ${st.dps}`}
 if(key==='market')return `效率 +${Math.round(MARKET_YIELD_BONUS*100)}% · 半径 ${MARKET_RADIUS} 格`;
 if(key==='tradingPost')return `商队每 ${TRADE_VISIT_INTERVAL} 秒到访`;
 const def=buildingDefs[key];if(!def)return '';
 const recipe=typeof industryRecipeOf==='function'?industryRecipeOf(key):null;
 const outs=recipe?Object.entries(recipe.outputs).filter(([,v])=>Number(v)>0):[];
 if(outs.length){
  const label=k=>typeof industryResourceLabel==='function'?industryResourceLabel(k):k;
  const inputs=recipe?Object.entries(recipe.inputs||{}).filter(([,v])=>Number(v)>0):[];
  const parts=outs.map(([k,v])=>'+'+industryRound(v)+label(k));
  const sec=buildingNominalCycle(key);
  if(inputs.length)return inputs.map(([k,v])=>industryRound(v)+' '+label(k)).join(' + ')+' → '+parts.join(' ')+(sec?' · '+sec+'s':'');
  if(!sec&&(key==='plot'||key==='farm'))return parts.join(' ')+' · 按季';
  const qualifier={fisher:'受水域季额限制',gather:'受共享季额限制',hunter:'受猎场季额限制'}[key]||'';
  return '每批 '+parts.join(' ')+(sec?' · '+sec+'s':'')+(qualifier?' · '+qualifier:'');
 }
 if(Number.isFinite(def.beds)&&def.beds>0)return '人口上限 +'+def.beds;
 if(Number.isFinite(def.storageCapacity)&&def.storageCapacity>0)return '仓容 +'+def.storageCapacity;
 return '';
}
// 建造列表里的升级线索：直接问 buildingUpgrade 拿到升级动作的标签与石料成本，避免在界面里抄一份。
function buildingUpgradeHint(key){
 if(typeof buildingUpgrade!=='function')return '';
 const up=buildingUpgrade({type:key,progress:1,removed:false});
 return up?`可升级 ${up.label} · ${up.stone} 石料`:'';
}
function buildEntryAvailability(key){
 const cost=key==='road'?{wood:roadPriceWood(false)}:key==='stoneRoad'?{stone:roadPriceStone(false)}:buildingDefs[key]?.cost||{};
 return {shortage:buildingShortage(cost)};
}
function startBuildEntry(key){
 const {shortage}=buildEntryAvailability(key);
 if(shortage){message(shortage+'。');return false;}
 setMode(key);
 if(typeof closePage==='function')closePage();
 return true;
}
function buildSeqHudEnsure(){
 let hud=document.getElementById('taskHud');
 if(hud)return hud;
 if(typeof document==='undefined'||!document.body)return null;
 hud=document.createElement('div');
 hud.id='taskHud';hud.hidden=true;hud.setAttribute('role','region');hud.setAttribute('aria-label','发展建议');
 document.body.appendChild(hud);
 hud.addEventListener('click',ev=>{
  const b=ev.target.closest('[data-build-advice]');
  if(b){startBuildEntry(b.dataset.mode);return;}
  const p=ev.target.closest('[data-build-prereq]');
  if(p){if(typeof setMode==='function')setMode(p.dataset.buildPrereq);if(typeof closePage==='function')closePage();}
 });
 return hud;
}
function buildSeqHudHtml(adv,warns=null){
 const rows=p2.pages&&p2.pages.newBuild||[],row=adv?rows.find(r=>r[0]===adv.type):null;
 const shortage=adv?buildEntryAvailability(adv.type).shortage:'';
 const hint=adv&&adv.hint?`<br>${adv.hint}`:'';
 const prereq=adv&&shortage&&adv.prerequisite?`<br>${adv.prerequisite}`:'';
 const prereqTool=adv&&shortage&&adv.prereqTool?adv.prereqTool:'';
 const prereqBtn=prereqTool?`<button data-build-prereq="${prereqTool}">去${prereqTool==='fell'?'伐木':'采石'}</button>`:'';
 const warnHtml=(warns??buildSeqWarn()).map(w=>`<div class="taskHudWarn" data-build-warn="1">⚠ ${w.text}</div>`).join('');
 return `<div class="taskHudCard">`+
  `<div class="taskHudHead"><b data-build-guide="1">💡 发展建议</b></div>`+
  `<div class="taskHudRow"><span>${adv?`建议：${buildingDefs[adv.type].label}${row?` · ${buildCostText(adv.type)}`:''}`:'建筑目录全部开放，按当前需要自由选择'}${shortage?`<br>${shortage}`:''}${prereq}${hint}</span>`+
  (adv?`<button class="primary" data-mode="${adv.type}" data-build-advice="${adv.type}"${shortage?' disabled':''}>建${buildingDefs[adv.type].label}</button>${prereqBtn}`:'')+
  `</div>${warnHtml}</div>`;
}
function buildSeqRefresh(){
 // Advice, warning rows and signature observe the same synchronous world state.
 // Direct callers still compute from current state; never store a frame result.
 const blockers=buildSeqGoalBlockers(),adv=buildSeqAdvice(blockers);
 const hud=buildSeqHudEnsure();
 const warns=hud?buildSeqWarn(blockers):null;
 const hudHtml=hud?buildSeqHudHtml(adv,warns):'';
 if(hud){
  hud.hidden=!hudHtml;
  if(hud.dataset.source!==hudHtml){hud.dataset.source=hudHtml;hud.innerHTML=hudHtml;}
 }
 if(typeof document==='undefined'||typeof document.querySelectorAll!=='function')return;
 const all=[...document.querySelectorAll('#buildbar [data-build]')];
 const warnSig=(warns??buildSeqWarn(blockers)).map(w=>`${w.id}:${w.text}`).join('|');
 const sig=(adv?adv.type:'-')+'|'+warnSig+'|'+all.length;
 if(sig===buildSeqSig)return;
 buildSeqSig=sig;
 let k=0;
 for(const b of all){
  b.hidden=false;b.removeAttribute('data-locked');
  if(b.dataset.baseTitle===undefined)b.dataset.baseTitle=(b.title||'').replace(/ · 快捷键 [0-9]+$/,'');
  b.title=b.dataset.baseTitle+(k<=9?(b.dataset.baseTitle?' · ':'')+'快捷键 '+(k===9?'0':k+1):'');
  k++;
 }
}
p2.buildAdvice={advice:buildSeqAdvice,warn:buildSeqWarn,hudHtml:buildSeqHudHtml,springInfo:buildSpringInfo,options:buildSeqAdviceOptions};
