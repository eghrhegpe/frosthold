// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'口粮',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
function sampleEconomy(){
 const last=ledger.at(-1);
 if(last&&gameTime-last.time<.99999)return;
 ledger.push({time:gameTime,stock:{...resources},received:{...deliveries}});
 if(ledger.length>61)ledger.shift();
}
function readyWorker(v){return !(v.readyAt>gameTime)}
function workingMills(){
 if(roleCaps.mill===0)return [];
 return buildings.filter(b=>b.type==='mill'&&b.progress===1&&b.active!==false&&b.staffLimit>0);
}
function offerMillSupply(v){
 if(totalGrain()<=0)return false;
 for(const mill of workingMills()){
  const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
  const room=12-(mill.millGrain||0)-incoming;
  if(room<1e-8||!buildingApproach(mill,v))continue;
  for(const store of [null,...granaries()]){
   const amount=Math.min(6,room,grainStock(store));
   if(amount<1e-8)continue;
   const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});
   if(!source)continue;
   const lot={x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};
   if(!reserveLot(v,lot,source.path))continue;
   changeGrainStock(store,-amount);
   groundLots.push(lot);
   syncDrops();
   return true;
  }
 }
 return false;
}
function grindGrain(v,b){
 if(b.type==='mill'){
  const amount=Math.min(6,b.millGrain);
  b.millGrain-=amount;
  // With a second worker to carry, keep milling instead of walking back from town.
  const stay=lesson&&b.millGrain>1e-7&&villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle');
  dropGoods(v,b,'food',amount,0,false,stay);
  if(stay)v.wait=0;
 }else{
  let amount=0;
  for(const store of [null,...granaries()]){
   const take=Math.min(2-amount,grainStock(store));
   changeGrainStock(store,-take);
   amount+=take;
   if(amount>=2)break;
  }
  if(amount>0)dropGoods(v,b,'food',amount);
 }
 return false;
}
p2.jobs.mill={work:grindGrain};
p2.jobs.hall={work:grindGrain};
p2.pages.productionTypes.push('mill');
p2.pages.productionDesc.mill='每批最多加工 6 原粮，成品运入库后计入口粮。';
function toggleReserve(){
 resources.autoFarm=!resources.autoFarm;
 if(resources.autoFarm){
  for(const v of villagers)if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
 }
 reconcileFarmCrews();
 save();renderPage();
}
function roleOf(b){return isField(b)?'farm':b.type}
function onProduction(v){return v.job&&(v.state==='working'||v.state==='toWork')}
function roleWorkers(key){
 return villagers.filter(v=>onProduction(v)&&roleOf(v.job)===key);
}
function roleRows(sites){
 const labels={farm:'农夫',lumber:'伐木工',gather:'采集工',woodcutter:'劈柴工',mill:'磨工',hunter:'猎人',mine:'矿工',blacksmith:'铁匠'};
 return [...new Set(sites.map(roleOf))].map(key=>{
  const cap=roleCaps[key],local=sites.filter(b=>roleOf(b)===key);
  const capacity=local.reduce((n,b)=>n+(b.active===false?0:b.staffLimit??maxJobs(b)),0);
  return `<div class="listCard" style="align-items:center"><div style="flex:1"><b>${labels[key]||buildingDefs[key].label}</b><small>在岗 ${roleWorkers(key).length} · 可用岗位 ${capacity}</small></div>
   <button data-action="cap:${key}:-1" ${(cap??capacity)<=0?'disabled':''}>−</button>
   <b>${cap??'∞'}</b><button data-action="cap:${key}:1" ${cap==null?'disabled':''}>＋</button>
   <button data-action="cap:${key}:reset" ${cap==null?'disabled':''}>不限</button></div>`;
 }).join('');
}
function changeRoleCap(key,step){
 const sites=buildings.filter(b=>groupHead(b)&&b.progress>=1&&roleOf(b)===key&&b.active!==false);
 if(step==='reset'){delete roleCaps[key];return}
 const current=roleCaps[key]??sites.reduce((n,b)=>n+(b.staffLimit??maxJobs(b)),0);
 roleCaps[key]=Math.max(0,current+Number(step));
 if(key==='farm')reconcileFarmCrews();
 const crew=roleWorkers(key).sort((a,b)=>jobPriority(b.job)-jobPriority(a.job));
 for(const v of crew.slice(roleCaps[key]))releaseVillager(v);
}
function adjustStaff(b,delta){
 const max=maxJobs(b)||0;
 b.staffLimit=Math.max(0,Math.min(max,(b.staffLimit??max)+delta));
 if(b.region){b.manual=true;sharePlan(b)}
 if(isField(b))reconcileFarmCrews();
 // Keep paid-for cargo in transit. Idle input-starved workers can leave immediately.
 for(const v of [...groupWorkers(b)].reverse()){
  if(groupWorkers(b).length<=b.staffLimit)break;
  if(v.state==='working'||v.state==='toWork')releaseVillager(v);
 }
}
// Drop a region's manual cap and resume staffing from its current field capacity.
// This is also the way out of a merge that inherited manual management from one side.
function setFieldAuto(b){
 if(!isField(b))return false;
 const head=b.region?b.region[0]:b,cap=maxJobs(head)||0;
 for(const t of fieldGroup(b)){t.manual=false;t.staffLimit=cap}
 sharePlan(head);
 return true;
}
const FIELD_WINTER_PREP_TIME=60; // seconds into autumn (season length 90)
function jobPriority(b){
 if(resources.autoFarm&&isField(b)){
  const crop=b.sown?.[0];
  let extra=0;
  if(crop){
   extra=.5;
   // Before winter, bring ripe crops in before frost ends the harvest.
   if(cropStage(crop)===4&&seasonIndex===2&&seasonTime>=FIELD_WINTER_PREP_TIME)extra+=1;
  }
  return 4+extra;
 }
 return (b.priority||1)+(b.region&&b.sown?.[0] ? .5 : 0);
}
function jobLimit(b){
 if(b.active===false)return 0;
 if(b.type==='mill'&&!(b.millGrain>0))return 0;
 if(b.type==='hall'||b.type==='mill'){
  const waiting=fieldLots(b).filter(l=>l.kind==='food'&&!l.worker);
  if(waiting.length>=(lesson&&b.type==='mill'?2:1))return 0;
 }
 if(b.type==='hall')return totalGrain()>0&&(!workingMills().length||lesson&&lesson.waterIdle>=15)?1:0;
 return b.staffLimit??buildingDefs[b.type].jobs;
}
function economyPage(){
 const first=ledger[0],last=ledger.at(-1);
 const seconds=first?last.time-first.time:0;
 const rows=Object.entries(flowKeys).map(([k,label])=>{
  const stock=resources[k]||0;
  const delta=(last?.stock[k]||0)-(first?.stock[k]||0);
  const received=(last?.received[k]||0)-(first?.received[k]||0);
  const net=Math.abs(delta)<.005?0:delta;
  const series=ledger.map(s=>s.stock[k]||0);
  const low=Math.min(...series),range=Math.max(...series)-low;
  const points=series.map((n,i)=>[i*80/Math.max(1,series.length-1),range?22-20*(n-low)/range:12].join(',')).join(' ');
  const color=net<0?'#ffaf82':'#95e5b1';
  return `<div class="listCard"><div><b>${label}　${stock.toFixed(1)}</b><small>交付 ${received.toFixed(1)} · 净变 <span style="color:${color}">${net>0?'+':''}${net.toFixed(1)}</span></small></div><svg width="82" height="24"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="2"/></svg></div>`;
 }).join('');
 const trainees=villagers.filter(v=>!readyWorker(v));
 const idle=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const reserveStatus=!resources.autoFarm?'关闭':'固定农职';
 return `${pageButton('返回聚落','page:overview',true)}
 <div class="pageSection">人口 ${villagers.length} · 劳动力 ${villagers.length-trainees.length} · 空闲 ${idle}</div>
 <p class="pageSub">安置中 ${trainees.length} 人 · 安置期 30 秒</p>
 <div class="pageSection">原粮加工</div>
 <p class="pageSub">粮仓与堆场原粮 ${totalGrain().toFixed(1)} · 启用水磨 ${workingMills().length} 座</p>

 <div class="pageActions"><button data-mode="mill">选址建造水磨 · 20 木 8 石</button></div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>

 <div class="pageActions">${pageButton(resources.autoFarm?'关闭固定农职':'启用固定农职','reserve')}</div>
 <div class="pageSection">库存趋势 · 近 ${Math.round(seconds)} 游戏秒</div>
${rows}`;
}
