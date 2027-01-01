// 自由经营建造建议：基础建筑在满足真实地形、空间、资源条件时都可直接建造；
// 这里只排列推荐顺序并显示缺柴/缺粮等硬警告，不再隐藏建筑或写阶段解锁条件。
const BUILD_ADVICE_ORDER=['house','gather','plot','woodcutter','lumber','granary','mill','bakery','mine','blacksmith','watch','hunter','tailor','stonePit','market','barn','tradingPost','school','dorm'];
let buildSeqSig='';
const buildSeqDone=type=>buildings.filter(b=>b.type===type&&b.progress>=1).length;
function buildSeqGoalBlockers(){
 try{return (typeof goalState==='function'&&goalState().blockers)||[]}catch(e){return []}
}
function buildSeqAdviceOptions(blockers=buildSeqGoalBlockers()){
 const out=[],seen=new Set();
 const add=a=>{if(a&&buildingDefs[a.type]&&!seen.has(a.type)){seen.add(a.type);out.push(a)}};
 const blockerAdvice=b=>{
  const m=/data-mode="([A-Za-z]+)"/.exec(b?.attr||'');
  return m&&buildingDefs[m[1]]?{type:m[1],title:b.cta,reason:b.title+'：'+b.detail,blocker:b.id}:null;
 };
 for(const b of blockers)if(b&&b.id==='firewood')add(blockerAdvice(b));
 try{for(const type of BUILD_ADVICE_ORDER)if(buildingDefs[type]&&buildSeqDone(type)===0)add({type,title:buildingDefs[type].label,reason:buildingDefs[type].desc});}catch(e){}
 for(const b of blockers)if(b&&b.id!=='firewood')add(blockerAdvice(b));
 return out;
}
function buildSeqAffordable(type){
 const cost=buildingDefs[type]?.cost||{};
 return ((cost.wood||0)+(cost.stone||0)>0)&&!buildingShortage(cost);
}
function buildSeqAdvice(blockers=buildSeqGoalBlockers()){
 const options=buildSeqAdviceOptions(blockers);
 return options.find(a=>buildSeqAffordable(a.type))||options[0]||null;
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
 if(key==='watch')return `射程 ${WATCH_RANGE_CELLS} 格 · 每秒伤害 ${WATCH_DAMAGE_PER_SEC}`;
 if(key==='market')return `效率 +${Math.round(MARKET_YIELD_BONUS*100)}% · 半径 ${MARKET_RADIUS} 格`;
 if(key==='tradingPost')return `商队每 ${TRADE_VISIT_INTERVAL} 秒到访`;
 const def=buildingDefs[key];if(!def)return '';
 const recipe=typeof industryRecipeOf==='function'?industryRecipeOf(key):null;
 const outs=recipe?Object.entries(recipe.outputs).filter(([,v])=>Number(v)>0):[];
 if(outs.length){
  const label=k=>typeof industryResourceLabel==='function'?industryResourceLabel(k):k;
  const parts=outs.map(([k,v])=>'+'+industryRound(v)+label(k));
  const sec=buildingNominalCycle(key);
  return parts.join(' ')+(sec?' · '+sec+'s':'');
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
  const b=ev.target.closest('[data-build-advice]');if(!b)return;
  startBuildEntry(b.dataset.mode);
 });
 return hud;
}
function buildSeqHudHtml(adv,warns=null){
 const rows=p2.pages&&p2.pages.newBuild||[],row=adv?rows.find(r=>r[0]===adv.type):null;
 const shortage=adv?buildEntryAvailability(adv.type).shortage:'';
 const warnHtml=(warns??buildSeqWarn()).map(w=>`<div class="taskHudWarn" data-build-warn="1">⚠ ${w.text}</div>`).join('');
 return `<div class="taskHudCard">`+
  `<div class="taskHudHead"><b data-build-guide="1">💡 发展建议</b></div>`+
  `<div class="taskHudRow"><span>${adv?`建议：${buildingDefs[adv.type].label}${row?` · ${buildCostText(adv.type)}`:''}`:'建筑目录全部开放，按当前需要自由选择'}${shortage?`<br>${shortage}`:''}</span>`+
  (adv?`<button class="primary" data-mode="${adv.type}" data-build-advice="${adv.type}"${shortage?' disabled':''}>建${buildingDefs[adv.type].label}</button>`:'')+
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
p2.buildAdvice={advice:buildSeqAdvice,warn:buildSeqWarn,hudHtml:buildSeqHudHtml};
