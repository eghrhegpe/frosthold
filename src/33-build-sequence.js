// 建造阶段序列：按已完工建筑解锁建筑并给出阶段建议；按存档保留最高阶段、不改数值。?first30 不接管，?buildseq=0 或 p2.buildSequence.setEnabled(false) 关闭。
const BUILD_SEQ_OFF=/(?:^|[?&])buildseq=0(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
const BUILD_STAGES=[
 {id:'settle',name:'站稳脚跟',unlocks:['gather','woodcutter','house','plot','lumber','stonePit'],advance:{of:['house','gather','woodcutter'],need:2}},
 {id:'process',name:'加工与防御',unlocks:['granary','mill','watch'],advance:{of:['granary','mill','watch'],need:1}},
 {id:'craft',name:'分工',unlocks:['mine','blacksmith','hunter','tailor','stoneHouse'],advance:{of:['mine','blacksmith','hunter','tailor'],need:2}},
 {id:'prosper',name:'丰足与贸易',unlocks:['market','barn','tradingPost','school','dorm'],advance:null},
];
const BUILD_STAGE_TYPES=new Set(BUILD_STAGES.flatMap(s=>s.unlocks));
let buildSeqPeak=0,buildSeqDisabled=BUILD_SEQ_OFF,buildSeqUnlockedAll=false,buildSeqSig='',buildSeqSeenStage=-1;
const buildSeqActive=()=>!first30&&!buildSeqDisabled;
const buildSeqDone=type=>buildings.filter(b=>b.type===type&&b.progress>=1).length;
const buildSeqAdvText=adv=>`建成任意 ${adv.need} 座 ${adv.of.map(t=>buildingDefs[t].label).join('/')}`;
function buildSeqState(){
 let index=buildSeqPeak;
 for(let i=index;i<BUILD_STAGES.length-1;i++){
  const adv=BUILD_STAGES[i].advance;
  if(adv.of.reduce((n,t)=>n+buildSeqDone(t),0)>=adv.need)index=i+1;else break;
 }
 buildSeqPeak=index;
 const def=BUILD_STAGES[index],adv=def.advance,unlocked=new Set();
 for(let i=0;i<=index;i++)for(const t of BUILD_STAGES[i].unlocks)unlocked.add(t);
 return {index,def,unlocked,next:BUILD_STAGES[index+1]||null,progress:adv?{done:adv.of.reduce((n,t)=>n+buildSeqDone(t),0),need:adv.need,text:buildSeqAdvText(adv)}:null};
}
function buildSeqAdvice(s){
 s=s||buildSeqState();
 try{
  if(typeof goalState==='function')for(const b of goalState().blockers||[]){
   const m=/data-mode="([A-Za-z]+)"/.exec(b.attr||'');
   if(m&&buildingDefs[m[1]]&&s.unlocked.has(m[1]))return {type:m[1],title:b.cta,reason:b.title+'：'+b.detail};
  }
 }catch(e){}
 for(const type of s.def.unlocks)if(buildingDefs[type]&&buildSeqDone(type)===0)return {type,title:buildingDefs[type].label,reason:buildingDefs[type].desc};
 return null;
}
function buildSeqBlockReason(type){
 if(!buildSeqActive()||buildSeqUnlockedAll||!buildingDefs[type]||!BUILD_STAGE_TYPES.has(type))return '';
 const s=buildSeqState();if(s.unlocked.has(type))return '';
 const idx=BUILD_STAGES.findIndex(st=>st.unlocks.includes(type)),st=BUILD_STAGES[idx]||s.def,adv=s.progress;
 return `「${buildingDefs[type].label}」属于阶段 ${idx+1}「${st.name}」：${adv?`先${adv.text}（${adv.done}/${adv.need}）`:'继续发展'}后解锁。`;
}
function buildSeqVisibleRows(rows){
 if(!buildSeqActive()||buildSeqUnlockedAll)return rows;
 const s=buildSeqState();
 return rows.filter(([type])=>!BUILD_STAGE_TYPES.has(type)||s.unlocked.has(type));
}
// Keep instructions and catalog cards on the same rules as placement.
function buildEntryAvailability(key){
 return {locked:buildSeqBlockReason(key),shortage:buildingShortage(key==='road'?{wood:2}:buildingDefs[key]?.cost||{})};
}
function startBuildEntry(key){
 const {locked,shortage}=buildEntryAvailability(key);
 if(locked||shortage){message(locked||shortage+'。');return false;}
 setMode(key);
 if(typeof closePage==='function')closePage();
 return true;
}
function buildSeqBannerHtml(){
 if(!buildSeqActive()||buildSeqUnlockedAll)return '';
 const adv=buildSeqAdvice();
 return adv?`<button class="primary" data-mode="${adv.type}" data-build-advice="${adv.type}">建${buildingDefs[adv.type].label}</button>`:'';
}
function buildSeqHudEnsure(){
 let hud=document.getElementById('taskHud');
 if(hud)return hud;
 if(typeof document==='undefined'||!document.body)return null;
 hud=document.createElement('div');
 hud.id='taskHud';hud.hidden=true;hud.setAttribute('role','region');hud.setAttribute('aria-label','建造阶段进度');
 document.body.appendChild(hud);
 hud.addEventListener('click',ev=>{
  const b=ev.target.closest('[data-build-advice]');if(!b)return;
  startBuildEntry(b.dataset.mode);
 });
 return hud;
}
function buildSeqHudHtml(s,adv,prog){
  const rows=p2.pages&&p2.pages.newBuild||[],row=adv?rows.find(r=>r[0]===adv.type):null;
  const shortage=adv?buildEntryAvailability(adv.type).shortage:'';
  return `<div class="taskHudCard">`+
   `<div class="taskHudHead"><b data-build-stage="${s.def.id}">📜 ${s.index+1}/${BUILD_STAGES.length} · ${s.def.name}</b>`+
   (prog?`<span class="taskHudProg" data-build-progress>${prog.done}/${prog.need}</span>`:'')+`</div>`+
   `<div class="taskHudRow"><span>${adv?`建议：${buildingDefs[adv.type].label}${row?` · ${row[2]}`:''}`:'本阶段建筑已齐全，继续发展聚落'}${shortage?`<br>${shortage}`:''}</span>`+
   (adv?`<button class="primary" data-mode="${adv.type}" data-build-advice="${adv.type}" ${shortage?'disabled':''}>建${buildingDefs[adv.type].label}</button>`:'')+
   `</div></div>`;
}
function buildSeqRefresh(){
 const active=buildSeqActive(),s=buildSeqState(),unlockAll=buildSeqUnlockedAll;
 if(buildSeqSeenStage<0||!active||unlockAll)buildSeqSeenStage=s.index;
 else if(s.index>buildSeqSeenStage){
  const st=s.def;message(`进入阶段 ${s.index+1}「${st.name}」：解锁 ${st.unlocks.map(t=>buildingDefs[t].label).join('、')}`);buildSeqSeenStage=s.index;
 }else buildSeqSeenStage=s.index;
 const adv=active&&!unlockAll?buildSeqAdvice(s):null,prog=s.progress;
 const hud=buildSeqHudEnsure();
 const hudHtml=active&&!unlockAll?buildSeqHudHtml(s,adv,prog):'';
 if(hud){
  hud.hidden=!hudHtml;
  if(hud.dataset.source!==hudHtml){hud.dataset.source=hudHtml;hud.innerHTML=hudHtml;}
 }
 const all=[...document.querySelectorAll('#buildbar [data-build]')];
 const sig=(active?'1':'0')+(unlockAll?'a':'l')+s.index+'|'+[...s.unlocked].join(',')+'|'+(prog?prog.done+'/'+prog.need:'-')+'|'+(adv?adv.type:'-')+'|'+all.length;
 if(sig===buildSeqSig)return;
 buildSeqSig=sig;
 for(const b of all){
  const t=b.dataset.build,lock=active&&!unlockAll&&!!buildingDefs[t]&&BUILD_STAGE_TYPES.has(t)&&!s.unlocked.has(t);
  b.hidden=lock;if(lock)b.setAttribute('data-locked','1');else b.removeAttribute('data-locked');
 }
 let k=0;
 for(const b of all){
  if(b.dataset.baseTitle===undefined)b.dataset.baseTitle=(b.title||'').replace(/ · 快捷键 [0-9]+$/,'');
  b.title=b.dataset.baseTitle+(!b.hidden&&k<=9?(b.dataset.baseTitle?' · ':'')+'快捷键 '+(k===9?'0':k+1):'');
  if(!b.hidden)k++;
 }
}
function buildSeqStageHint(){
 if(!buildSeqActive()||buildSeqUnlockedAll)return '';
 const s=buildSeqState(),adv=buildSeqAdvice(s),prog=s.progress,row=adv&&p2.pages.newBuild?p2.pages.newBuild.find(r=>r[0]===adv.type):null;
 let out=`<b data-build-stage="${s.def.id}">阶段 ${s.index+1}/${BUILD_STAGES.length} · ${s.def.name}</b>`;
 if(prog)out+=`<br>目标：${prog.text}（${prog.done}/${prog.need}）`;
 if(adv)out+=`<br>建议：${buildingDefs[adv.type].label}${row?` · ${row[2]}`:''}`;
 if(s.next)out+=`<br><span data-build-next>下一阶段 · ${s.next.name}：解锁 ${s.next.unlocks.map(t=>buildingDefs[t].label).join('、')}</span>`;
 return out;
}
p2.buildSequence={state:buildSeqState,visibleRows:buildSeqVisibleRows,blockReason:buildSeqBlockReason,enabled:buildSeqActive,
 unlockAll(on=true){buildSeqUnlockedAll=!!on;buildSeqSig='';buildSeqRefresh()},
 setEnabled(on=true){buildSeqDisabled=!on;buildSeqSig='';buildSeqRefresh()}};
