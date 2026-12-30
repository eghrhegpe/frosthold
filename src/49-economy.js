// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'口粮',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
// R10 standard playable mode: parallel hand-milling is enabled by default in the
// playable build; legacy single-hand-mill behavior remains available by setting
// globalThis.__R10_LEGACY__ = true before load (for old golden/regression runs).
const R10_LEGACY=typeof globalThis!=='undefined'&&globalThis.__R10_LEGACY__===true;
const R10_GRIND={
 enabled:!R10_LEGACY,
 maxWorkers:5,
 cooldown:5,
 targetFoodPerPop:8.01
};
// R10-G2 logistics probe: 12 raw grain buffer was filled by in-flight deliveries;
// standard playable candidate raises the mill input buffer to 24 (still a probe
// parameter, evaluate in full-year playtest before locking).
const MILL_GRAIN_BUFFER=24;
const r10GrindState={nextAt:-99,target:0,forced:null,batches:0,foodDropped:0,lastReason:'disabled'};
if(R10_GRIND.enabled&&typeof p2!=='undefined'){
 p2.r10Grind={
  state:r10GrindState,
  setWorkers(n){R10_GRIND.maxWorkers=Math.max(1,Math.min(8,Math.floor(n)));r10GrindState.nextAt=-99},
  force(n){r10GrindState.forced=Math.max(0,Math.min(8,Math.floor(n)));r10GrindState.nextAt=-99},
  clearForce(){r10GrindState.forced=null;r10GrindState.nextAt=-99}
 };
}
function r10HallCrew(b){return (b.workers||[]).filter(w=>w&&w.job===b).length}
function r10HallTarget(b){
 if(!R10_GRIND.enabled)return 1;
 const st=r10GrindState;
 const active=r10HallCrew(b);
 if(st.forced!=null)return Math.max(active,Math.min(R10_GRIND.maxWorkers,st.forced));
 if(gameTime<st.nextAt)return Math.max(active,st.target);
 const n=villagers.length;
 const raw=totalGrain();
 const food=resources.food||0;
 const annualNeed=n*R10_GRIND.targetFoodPerPop;
 const foodGap=Math.max(0,annualNeed-food);
 const rawBatches=Math.floor(raw/2);
 const idle=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 let desired=0,reason='no-gap';
 if(rawBatches>0&&(foodGap>0||raw>=24)){
  // A 2-food batch is the hand-mill unit. Keep the cap small and hysteretic;
  // idle farmers are included because they are already eligible in farmerTasks.
  desired=Math.min(R10_GRIND.maxWorkers,rawBatches,Math.ceil(foodGap/2),active+idle);
  reason=foodGap>0?'food-gap':'raw-backlog';
 }
 st.target=Math.max(active,desired);
 st.nextAt=gameTime+R10_GRIND.cooldown;
 st.lastReason=reason;
 return st.target;
}
function sampleEconomy(){
 const last=ledger.at(-1);
 if(last&&gameTime-last.time<.99999)return;
 ledger.push({time:gameTime,stock:{...resources},received:{...deliveries}});
 if(ledger.length>61)ledger.shift();
}
function readyWorker(v){return !(v.readyAt>gameTime)&&p2.peopleCanWork(v)}
function workingMills(candidates=buildings){
 if(roleCaps.mill===0)return [];
 return candidates.filter(b=>!b.removed&&b.type==='mill'&&b.progress===1&&!stockReached(b)&&b.active!==false&&b.staffLimit>0);
}
function offerMillSupply(v,mills){
 if(totalGrain()<=0)return false;
 for(const mill of workingMills(mills)){
  const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
  const room=MILL_GRAIN_BUFFER-(mill.millGrain||0)-incoming;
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
  // With another ready villager to carry output/supply, keep milling instead of
  // walking back from town after every 6-grain batch (regular and lesson alike).
  const stay=b.millGrain>1e-7&&villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle');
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
  if(amount>0){
   dropGoods(v,b,'food',amount);
   if(R10_GRIND.enabled){
    r10GrindState.batches++;
    r10GrindState.foodDropped+=amount;
   }
  }
 }
 return false;
}
p2.jobs.mill={stockKey:'food',work:grindGrain};
p2.jobs.hall={stockKey:'food',work:grindGrain};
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
function recruit(v,board){
 if(v.post&&!forestWork(v.post))v.post=null;
 if(!v.post&&!v.farmPost&&resources.autoFarm)v.farmPost=claimFarmPost(v,board.fields);
}
function trimPosts(b,n){
 const crew=primaryCrew(b).filter(v=>v.post);
 crew.sort((a,b)=>jobPriority(b.post)-jobPriority(a.post)||Number(b.job===b.post)-Number(a.job===a.post)||retainWorker(a,b));
 for(const v of crew.slice(n)){
  if(v.job===v.post&&onProduction(v))interruptTask(v,'staff');
  v.post=null;
 }
}
const CARRY_NAMES={wood:'木材',food:'粮',rawGrain:'原粮',firewood:'木柴',stone:'石料',tool:'工具',hunter:'肉'};
const ROLE_LABELS={farm:'农夫',lumber:'伐木工',woodcutter:'劈柴工',gather:'采集工',mill:'磨工',mine:'矿工',blacksmith:'铁匠',hunter:'猎人',stonePit:'采石工',tailor:'裁缝',market:'小贩',tradingPost:'商人',school:'教师'};
function carryingLot(v){return v.lot&&(v.state==='toPickup'||v.state==='return')?v.lot:null}
function supporting(v,b){
 const l=v.lot;
 return v.job!==b&&v.state!=='idle'&&!(l?.source===b.type&&l.fx===b.x&&l.fz===b.z);
}
function crewDetail(b,crew){
 const n=f=>crew.filter(f).length;
 return b.type==='lumber'&&workOptions.posts?
  ' · 生产 '+n(v=>v.job===b&&v.state==='working')+' · 支援 '+n(v=>supporting(v,b)):
  n(v=>!onProduction(v))?' · 含搬运 '+n(v=>!onProduction(v)):'';
}
function primaryPost(v){
 if(v.post)return v.post;
 if(v.job&&p2.isProductive(v.job.type)&&(v.state==='toWork'||v.state==='working'))return isField(v.job)?fieldGroup(v.job)[0]:v.job;
 if(carryingLot(v)&&resources.autoFarm&&v.farmPost&&!v.farmPost.removed)return fieldGroup(v.farmPost)[0];
 return null;
}
function primaryCrew(b){
 const group=typeof b==='string'?null:isField(b)?fieldGroup(b):null;
 return villagers.filter(v=>{const p=primaryPost(v);return p&&(typeof b==='string'?roleOf(p)===b:group?group.includes(p):p===b)});
}
function villagerDuty(v){
 const lot=carryingLot(v),returning=v.state==='return'&&v.carry;
 const kind=returning?v.carry:lot?.kind,amount=returning?v.carryAmount:lot?.amount;
 if((lot||returning)&&amount>0)return '正在搬运（'+(CARRY_NAMES[kind]||'物资')+' '+Math.round(amount*10)/10+'）';
 return VILLAGER_STATE_LABELS[v.state]||v.state;
}
function villagerLine(v){
 if(!p2.peopleCanWork(v))return '未成年';
 if(!readyWorker(v))return '安置中 · '+Math.ceil(v.readyAt-gameTime)+' 秒';
 const post=primaryPost(v);
 return [post?ROLE_LABELS[roleOf(post)]||buildingDefs[post.type].label:'',villagerDuty(v),v.farmPost?'固定农职':''].filter(Boolean).join(' · ');
}
function laborBuckets(){
 const b={working:0,traveling:0,idle:0,settling:0};
 for(const v of villagers){
  if(!readyWorker(v)){b.settling++;continue}
  if(['working','building','workingRock','clearingSite'].includes(v.state))b.working++;
  else if(['toPickup','toWork','toBuild','toSupply','toSite','toRock','return'].includes(v.state))b.traveling++;
  else b.idle++;
 }
 return b;
}
function builderCount(){return villagers.filter(v=>['toBuild','building','clearingSite'].includes(v.state)).length}
function changeRoleCap(key,step){
 const sites=buildings.filter(b=>groupHead(b)&&b.progress>=1&&roleOf(b)===key&&b.active!==false);
 if(step==='reset'){delete roleCaps[key];return}
 const current=roleCaps[key]??sites.reduce((n,b)=>n+(b.staffLimit??maxJobs(b)),0);
 roleCaps[key]=Math.max(0,current+Number(step));
 if(key==='farm')reconcileFarmCrews();
 if(key==='lumber')trimPosts(key,roleCaps[key]);
 trimProduction(roleWorkers(key),roleCaps[key]);
}
function adjustStaff(b,delta){
 const max=maxJobs(b)||0;
 b.staffLimit=Math.max(0,Math.min(max,(b.staffLimit??max)+delta));
 if(b.region){b.manual=true;sharePlan(b)}
 if(isField(b))reconcileFarmCrews();
 if(b.type==='lumber')trimPosts(b,b.staffLimit);
 trimProduction(groupWorkers(b),b.staffLimit);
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
// 停产库存键登记在 p2.jobs[type].stockKey（与地面 lot 的 tool/tools 标识不同）；无停产线的岗位不登记。
function siteStockKey(type){return p2.jobs[type]?.stockKey||null}
function stockReached(b){const key=siteStockKey(b.type);return key!=null&&b.stopAt!=null&&resources[key]>=b.stopAt}
function jobLimit(b){
 if(stockReached(b))return 0;
 if(b.active===false)return 0;
 if(b.type==='mill'&&!(b.millGrain>0))return 0;
 if(b.type==='hall'||b.type==='mill'){
  const waiting=fieldLots(b).filter(l=>l.kind==='food'&&!l.worker);
  // A mill may keep one finished batch on the ground while the same worker
  // starts the next one; a second waiting batch means the carrier is lagging.
  // R10-G: parallel hand milling may have one unreserved output lot per active
  // grinder; reserved lots already have a carrier and must not block the next batch.
  const hallWaitLimit=R10_GRIND.enabled?Math.max(1,r10HallTarget(b)):1;
  if(waiting.length>=(b.type==='mill'?2:hallWaitLimit))return 0;
 }
 if(b.type==='hall'){
  if(R10_GRIND.enabled){
   if(totalGrain()<=0)return 0;
   return r10HallTarget(b);
  }
  return totalGrain()>0&&(!workingMills().length||lesson&&lesson.waterIdle>=15)?1:0;
 }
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
  const color=net<0?'var(--bad)':'var(--good)';
  return `<div class="listCard"><div><b>${label}　${stock.toFixed(1)}</b><small>交付 ${received.toFixed(1)} · 净变 <span style="color:${color}">${net>0?'+':''}${net.toFixed(1)}</span></small></div><svg width="82" height="24"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="2"/></svg></div>`;
 }).join('');
 const trainees=villagers.filter(v=>!readyWorker(v));
 const idle=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const reserveStatus=!resources.autoFarm?'关闭':'固定农职';
 return `<div class="pageActions">${pageButton('聚落总览','page:overview',true)}${mobileHUD.matches&&!lesson?lessonButton('enter','五年挑战 · 独立存档'):''}</div>
 <div class="pageSection">人口 ${villagers.length} · 劳动力 ${villagers.length-trainees.length} · 空闲 ${idle}</div>
 <p class="pageSub">未成年或安置中 ${trainees.length} 人</p>
 <div class="pageSection">原粮加工</div>
 <p class="pageSub">粮仓与堆场原粮 ${totalGrain().toFixed(1)} · 启用水磨 ${workingMills().length} 座</p>
 <p class="pageSub">农田收获原粮。搬运工从库房送原粮到水磨，加工完成后再把口粮运入库。水磨与议事厅手磨可同时工作：水磨连续加工更省劳动，手磨在秋收峰值或缺料时由空闲居民并行补位。</p>
 <div class="pageActions"><button data-mode="mill">选址建造水磨 · 20 木 8 石</button></div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>
 <p class="pageSub">农田按当季工作量动态估算用工（春播整季、入秋约 45 秒成熟后约 45 秒抢收；工具越好单格用时越短），农闲时可送料、磨粮和搬运。粮仓满时收获留在地面待运，入冬仍在田里的作物会受霜损失。</p>
 <div class="pageActions">${pageButton(resources.autoFarm?'关闭固定农职':'启用固定农职','reserve')}</div>
 <div class="pageSection">库存趋势 · 近 ${Math.round(seconds)} 游戏秒</div>
 <p class="pageSub">交付只计运抵物资，净变包含建设、消耗和损失。曲线各自缩放。</p>${rows}`;
}

function stockTrend(k){
 const first=ledger[0],last=ledger.at(-1);
 const seconds=first?last.time-first.time:0;
  const stock=resources[k]||0;
  const delta=(last?.stock[k]||0)-(first?.stock[k]||0);
  const received=(last?.received[k]||0)-(first?.received[k]||0);
  const net=Math.abs(delta)<.005?0:delta;
  const series=ledger.map(s=>s.stock[k]||0);
  const low=Math.min(...series),range=Math.max(...series)-low;
  const points=series.map((n,i)=>[i*80/Math.max(1,series.length-1),range?22-20*(n-low)/range:12].join(',')).join(' ');
  const color=net<0?'#ffaf82':'#95e5b1';
  if(series.length<2)return '库存 '+stock.toFixed(1)+' · 等待采样';
  return `库存 ${stock.toFixed(1)} · 近 ${Math.round(seconds)} 秒<br>
   交付 ${received.toFixed(1)} · 净变 <span style="color:${color}">${net>0?'+':''}${net.toFixed(1)}</span>
   <svg viewBox="0 0 80 24" width="100%" role="img" aria-label="库存趋势"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="1"/></svg>`;
}
