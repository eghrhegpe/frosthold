// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'口粮',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
// 原粮加工事实的唯一来源：批量、周期、缓冲、积压线、年人均需求、派工滞回。
// 45-villager-ai 的加工周期、本文件的取料/派工/成品缓冲与无头探针都读这里，
// 不再在状态机里散落 5/12/2/6/24/8.01 这类重复数字。
const GRAIN_PROCESS={
 handBatch:2,           // 议事厅手磨：每批消耗的原粮与产出的口粮
 waterBatch:6,          // 水磨：每批最多加工的原粮
 handCycle:12,          // 手磨一个加工周期（秒）
 waterCycle:5,          // 水磨一个加工周期（秒）
 waterInputBuffer:24,   // 水磨机内+在途原粮缓冲（R10-G2 候选值，全年实测前集中保留）
 waterOutputWait:2,     // 水磨地面未被认领的成品批上限；达到后磨工释放去搬运
 backlogRaw:24,         // 无口粮缺口时，原粮超过该储备线才允许按积压加工
 annualFoodPerPop:8.01, // 每名居民全年口粮需求（R10 候选估算）
 rationRateOther:0.018, // 非冬每人每秒口粮消耗（与 50-world-step 共用）
 rationRateWinter:0.035,// 冬季每人每秒口粮消耗（与 50-world-step 共用）
 recheckSeconds:5       // 手磨派工目标的滞回重算间隔（秒）
};
// 议事厅是公共加工设施。buildingDefs.hall.jobs=1 只是常设厅务岗的默认编制
// （议事厅未接入生产管理页，也不是并行手磨的人数上限）。手磨是空闲居民可随时
// 补位的公共劳动，并发由“可用劳力 / 原粮批次 / 口粮覆盖需求 / 成品待运
// 缓冲”共同决定；物理站位由 buildingApproach 的 freeStation 自然限制，因此
// 不另设凭空的固定人数上限。
const handmillPlan={nextAt:-99,target:0,last:null};
function hallCrewCount(b){return (b.workers||[]).filter(w=>w&&w.job===b).length}
// 纯计算：给定人口、口粮、原粮、可用劳力，返回手磨需求与目标人数。
// 负反馈原则：原粮积压只说明“有可加工库存”，不等于“现在缺粮”。以两个现有季长
// 作为覆盖阈值（2×FARM_SEASON_SECONDS）：覆盖不足两季视为紧急，按覆盖缺口/年缺口/
// 积压批次多人并行；覆盖充足时只保留按当前消耗速率推导的稳态人数，且不允许越过
// backlogRaw 储备线。steady 是毛加工吞吐（不含搬运损耗），用于常规积压而不是追产。
function handmillDemand(input){
 const {pop,food,raw,idleReady,activeCrew}=input;
 const winter=input.winter===true||(input.winter===undefined&&typeof seasonIndex==='number'&&seasonIndex===3);
 const annualNeed=pop*GRAIN_PROCESS.annualFoodPerPop;
 const foodGap=Math.max(0,annualNeed-food);
 const rawBatches=Math.floor(raw/GRAIN_PROCESS.handBatch);
 const gapBatches=Math.ceil(foodGap/GRAIN_PROCESS.handBatch);
 const backlogBatches=Math.max(0,Math.floor((raw-GRAIN_PROCESS.backlogRaw)/GRAIN_PROCESS.handBatch));
 const rate=pop*(winter?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
 const coverageSec=rate>1e-9?food/rate:Infinity;
 const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 const coverWindow=season*2; // 至少覆盖两个季节（跨越一次收获周期），不另设魔法阈值
 const urgent=coverageSec<coverWindow;
 const coverageBatches=Math.ceil(Math.max(0,rate*coverWindow-food)/GRAIN_PROCESS.handBatch);
 const steadyCrew=Math.max(0,Math.ceil(rate/(GRAIN_PROCESS.handBatch/GRAIN_PROCESS.handCycle)));
 const demandBatches=urgent?Math.max(gapBatches,coverageBatches,backlogBatches):Math.min(backlogBatches,steadyCrew);
 const labor=activeCrew+idleReady;
 let desired=0,reason='no-demand';
 if(rawBatches>0&&demandBatches>0){
  desired=Math.min(labor,rawBatches,demandBatches);
  reason=urgent?(foodGap>0?'food-gap':backlogBatches>0?'coverage-backlog':'coverage-gap'):'backlog-capped';
 }
 return {annualNeed,foodGap,rawBatches,gapBatches,backlogBatches,coverageBatches,steadyCrew,rate,coverageSec,urgent,demandBatches,labor,desired,reason};
}
// 带滞回的议事厅派工目标；已在岗人数作为下限，避免目标收缩时打断进行中的批次。
function handmillTarget(b){
 const active=hallCrewCount(b);
 if(gameTime<handmillPlan.nextAt)return Math.max(active,handmillPlan.target);
 const idleReady=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const d=handmillDemand({
  pop:villagers.length,
  food:resources.food||0,
  raw:totalGrain(),
  idleReady,
  activeCrew:active
 });
 handmillPlan.last=d;
 handmillPlan.target=Math.max(active,d.desired);
 handmillPlan.nextAt=gameTime+GRAIN_PROCESS.recheckSeconds;
 return handmillPlan.target;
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
  const room=GRAIN_PROCESS.waterInputBuffer-(mill.millGrain||0)-incoming;
  if(room<1e-8||!buildingApproach(mill,v))continue;
  for(const store of [null,...granaries()]){
   const amount=Math.min(GRAIN_PROCESS.waterBatch,room,grainStock(store));
   if(amount<1e-8)continue;
   const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});
   if(!source)continue;
   const lot={id:groundLotId(),x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};
   if(!reserveLot(v,lot,source.path))continue;
   changeGrainStock(store,-amount);
   groundLots.push(lot);
   syncDrops();
   return true;
  }
 }
 return false;
}
// 水磨地面上尚未被搬运工认领的成品批数（l.worker 存在表示已被认领/在途）。
function millUnclaimedOutput(b){
 return fieldLots(b).filter(l=>l.kind==='food'&&!l.worker).length;
}
// 水磨是否留在机旁连续加工：机内仍有原粮，且成品地面批数未到搬运上限。
// 不再绑定“恰好有另一个居民 idle”——没有其他人可搬时，成品批到上限后磨工
// 自己走 dropGoods 的既有自领逻辑去搬运，因此不会无人搬运却无限加工爆仓，
// 也不会只因某个居民瞬时不空闲就在还有原料时停工。在途原粮由 offerMillSupply
// 按 waterInputBuffer 计入缓冲，不属于本批次的连续判定。
function millShouldStay(b,produced){
 if((b.millGrain||0)<=1e-7)return false;
 return millUnclaimedOutput(b)+(produced>0?1:0)<GRAIN_PROCESS.waterOutputWait;
}
function grindGrain(v,b){
 if(b.type==='mill'){
  const amount=Math.min(GRAIN_PROCESS.waterBatch,b.millGrain);
  b.millGrain-=amount;
  const stay=amount>0&&millShouldStay(b,amount);
  dropGoods(v,b,'food',amount,0,false,stay);
  if(stay)v.wait=0;
 }else{
  let amount=0;
  for(const store of [null,...granaries()]){
   const take=Math.min(GRAIN_PROCESS.handBatch-amount,grainStock(store));
   changeGrainStock(store,-take);
   amount+=take;
   if(amount>=GRAIN_PROCESS.handBatch)break;
  }
  if(amount>0)dropGoods(v,b,'food',amount);
 }
 return false;
}
// 周期/批量随工种定义登记：45 状态机读 rule.cycle，避免 5s/12s 写在 AI 里。
p2.jobs.mill={stockKey:'food',work:grindGrain,cycle:GRAIN_PROCESS.waterCycle,batch:GRAIN_PROCESS.waterBatch,buffer:GRAIN_PROCESS.waterInputBuffer,outputWait:GRAIN_PROCESS.waterOutputWait};
p2.jobs.hall={stockKey:'food',work:grindGrain,cycle:GRAIN_PROCESS.handCycle,batch:GRAIN_PROCESS.handBatch};
p2.pages.productionTypes.push('mill');
p2.pages.productionDesc.mill=`每批最多加工 ${GRAIN_PROCESS.waterBatch} 原粮，成品运入库后计入口粮。`;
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
const ROLE_LABELS={farm:'农夫',lumber:'伐木工',woodcutter:'劈柴工',gather:'采集工',mill:'磨工',mine:'矿工',blacksmith:'铁匠',hunter:'猎人',stonePit:'采石工',tailor:'裁缝',bakery:'面包师',market:'小贩',tradingPost:'商人',school:'教师'};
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
// 木柴自动覆盖目标：按当前已入住住宅的冬季热负荷与一个季节长度推导所需库存。
// 只读现有状态（housingHeatRate / groundLots），不建立第二套库存或计划器；
// 已投产但尚未入库的木柴计入覆盖，避免同批反复生产。manual stopAt 始终优先。
function fuelStockIncludingTransit(){
 let total=Number(resources.firewood)||0;
 for(const l of groundLots)if(l.kind==='firewood')total+=Number(l.amount)||0;
 return total;
}
function fuelCoverTarget(){
 const rate=typeof housingHeatRate==='function'?housingHeatRate():0;
 const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 return Math.max(0,rate*season);
}
function stockReached(b){
 const key=siteStockKey(b.type);
 if(key==null)return false;
 if(b.type==='woodcutter'&&b.stopAt==null)return fuelStockIncludingTransit()>=fuelCoverTarget();
 return b.stopAt!=null&&resources[key]>=b.stopAt;
}
function productionStockStopped(b){
 return stockReached(b)&&!(b.type==='lumber'&&forestOptions(b).plant);
}
p2.fuelCover={target:fuelCoverTarget,stock:fuelStockIncludingTransit};
function jobLimit(b){
 if(productionStockStopped(b))return 0;
 if(b.active===false)return 0;
 if(b.type==='mill'&&!(b.millGrain>0))return 0;
 const hallTarget=b.type==='hall'?handmillTarget(b):0;
 if(b.type==='hall'||b.type==='mill'){
  const waiting=fieldLots(b).filter(l=>l.kind==='food'&&!l.worker);
  // 水磨：地面未认领成品达到 waterOutputWait 批即停，等搬运工腾位。
  // 手磨：每名在产磨工最多对应 1 批未认领成品（随目标人数伸缩，而非固定 1 或 5）；
  // 已被搬运者 reserve 的批次带 l.worker，不占用该等待额度。
  const waitCap=b.type==='mill'?GRAIN_PROCESS.waterOutputWait:Math.max(1,hallTarget);
  if(waiting.length>=waitCap)return 0;
 }
 if(b.type==='hall'){
  // 手磨是公共劳动：与水磨并行，不再以“没有水磨/水磨闲置”为排他前提。
  if(totalGrain()<=0)return 0;
  return hallTarget;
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
 <p class="pageSub">农田收获原粮。搬运工从库房送原粮到水磨，加工完成后再把口粮运入库。水磨与议事厅手磨可同时工作：水磨连续加工更省劳动，手磨由空闲居民按口粮缺口与原粮积压量并行补位，人数随可用劳力和待加工批次伸缩。</p>
 <div class="pageActions"><button data-mode="mill">选址建造水磨 · 20 木 8 石</button></div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>
 <p class="pageSub">农田按当季工作量动态估算用工（春播整季、${typeof farmCalendarSummary==='function'?farmCalendarSummary():'入秋成熟后抢收'}；工具越好单格用时越短），农闲时可送料、磨粮和搬运。粮仓满时收获留在地面待运，入冬仍在田里的作物会受霜损失。</p>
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
