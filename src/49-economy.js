// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'食物',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
function sampleEconomy(){
 const last=ledger.at(-1);
 if(last&&gameTime-last.time<.99999)return;
 ledger.push({time:gameTime,stock:{...resources},received:{...deliveries}});
 if(ledger.length>61)ledger.shift();
}
function readyWorker(v){return !(v.readyAt>gameTime)}
function millActive(){return resources.millOn && gameTime>=resources.millReadyAt && resources.tools>=1}
function reserveBounds(){
 const cap=foodCap();
 return {low:Math.floor(cap*.6),high:Math.floor(cap*.85)};
}
function updateReserve(){
 if(!resources.autoFarm)return;
 const {low,high}=reserveBounds();
 if(resources.food>=high)resources.farmRest=true;
 else if(resources.food<=low)resources.farmRest=false;
}
function toggleReserve(){
 resources.autoFarm=!resources.autoFarm;
 resources.farmRest=false;
 updateReserve();
 save();renderPage();
}
function adjustStaff(b,delta){
 const max=maxJobs(b)||0;
 b.staffLimit=Math.max(0,Math.min(max,(b.staffLimit??max)+delta));
 if(b.region){b.manual=true;sharePlan(b)}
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
// Task-based automatic field scheduling (global 农田自动调度):
// a plot is a temporary task only while it needs sowing or is ripe; growing plots release their worker.
// One worker per ready plot, no fixed 1-per-5-tiles cap while automatic scheduling is enabled.
const FIELD_WINTER_PREP_TIME=60; // seconds into autumn (season length 90)
function fieldYieldNow(){return barley.yield*SEASON_YIELD[seasonIndex]}
function fieldGroundFoodAmount(){
 let n=0;
 for(const l of groundLots)if(l.kind==='food'||l.kind==='hunter')n+=(l.amount||0);
 return n;
}
function fieldProjectedHarvest(){
 let n=0;
 for(const b of buildings){
  if(b.progress<1||b.active===false||!isField(b)||!groupHead(b))continue;
  for(const t of fieldGroup(b))if(t.sown?.[0])n+=fieldYieldNow();
 }
 return n;
}
// How many empty plots may still be sown before food reaches the reserve's upper band.
// Existing crops, ground lots and stock all reserve space first; harvest tasks are never blocked by this quota.
function fieldSowQuota(group){
 const empties=group.filter(t=>!t.sown?.[0]).length;
 if(!empties||!resources.autoFarm)return empties;
 const {high}=reserveBounds();
 const room=Math.max(0,high-(resources.food+fieldGroundFoodAmount()+fieldProjectedHarvest()));
 const allowance=Math.floor((room+1e-9)/Math.max(.001,fieldYieldNow()));
 if(allowance<=0)return 0;
 const peers=[],seen=new Set();
 for(const b of buildings){
  if(b.progress<1||b.active===false||!isField(b))continue;
  const g=fieldGroup(b);
  if(seen.has(g))continue;
  seen.add(g);
  if(b.manual)continue;
  const e=g.filter(t=>!t.sown?.[0]).length;
  if(e)peers.push({g,e});
 }
 const totalEmpty=peers.reduce((n,p)=>n+p.e,0);
 if(allowance>=totalEmpty)return empties;
 const shares=peers.map((p,i)=>{const exact=allowance*p.e/totalEmpty,base=Math.floor(exact);return {p,i,base,frac:exact-base}});
 let used=shares.reduce((n,x)=>n+x.base,0);
 for(const x of [...shares].sort((a,b)=>b.frac-a.frac||a.i-b.i).slice(0,allowance-used))x.base++;
 const mine=shares.find(x=>x.p.g===group);
 return Math.min(empties,mine?mine.base:0);
}
function fieldAutoDemand(b){
 const group=fieldGroup(b);
 let ripe=0,empty=0;
 for(const t of group){
  const crop=t.sown?.[0];
  if(!crop)empty++;
  else if(cropStage(crop)===4)ripe++;
 }
 if(!empty&&!ripe)return 0;
 return Math.min(group.length,ripe+(empty?Math.min(empty,fieldSowQuota(group)):0));
}
function jobPriority(b){
 if(resources.autoFarm&&isField(b)&&!resources.farmRest){
  const crop=b.sown?.[0];
  let extra=0;
  if(crop){
   extra=.5;
   // Before winter, bring ripe crops in before the seasonal yield drops.
   if(cropStage(crop)===4&&seasonIndex===2&&seasonTime>=FIELD_WINTER_PREP_TIME)extra+=1;
  }
  return 4+extra;
 }
 return (b.priority||1)+(b.region&&b.sown?.[0] ? .5 : 0);
}
function jobLimit(b){
 if(b.active===false||isField(b)&&resources.autoFarm&&resources.farmRest)return 0;
 if(isField(b)&&resources.autoFarm&&!b.manual)return fieldAutoDemand(b);
 const target=b.staffLimit??buildingDefs[b.type].jobs;
 return isField(b)&&millActive()?Math.min(target,Math.ceil(maxJobs(b)/2)):target;
}
function changeMill(){
 if(resources.millReadyAt==null){
  if(resources.wood-reservedWood()<20||resources.stone<8||!grid.some(t=>t.type==='water')){
   message('水磨需要水域、20 未预留木材和 8 石料');return;
  }
  resources.wood-=20;resources.stone-=8;
  resources.millReadyAt=gameTime+60;
  resources.millOn=true;
 }else resources.millOn=!resources.millOn;
 save();renderPage();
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
 const left=Math.ceil(resources.millReadyAt-gameTime);
 const status=resources.millReadyAt==null?'未建设':left>0?'建设中 · '+left+' 秒':!resources.millOn?'手作':millActive()?'水磨运行中':'缺工具 · 暂用手作';
 const farms=buildings.filter(b=>isField(b)&&groupHead(b)&&b.progress>=1&&b.active!==false);
 const saved=millActive()?farms.reduce((n,b)=>n+(resources.autoFarm&&!b.manual?0:Math.max(0,b.staffLimit-Math.ceil(maxJobs(b)/2))),0):0;
 const {low,high}=reserveBounds();
 const reserveStatus=!resources.autoFarm?'关闭':resources.farmRest?'休耕 · 等待复工':'优先补粮';
 const action=resources.millReadyAt==null?'建设水磨 · 20 木 8 石':resources.millOn?'切回手作':'启用水磨';
 return `${pageButton('返回聚落','page:overview',true)}
 <div class="pageSection">人口 ${villagers.length} · 劳动力 ${villagers.length-trainees.length} · 空闲 ${idle}</div>
 <p class="pageSub">安置中 ${trainees.length} 人 · 新居民消耗口粮，30 秒后上岗。</p>
 <div class="pageSection">全村农田 · ${status}</div>
 <p class="pageSub">农田在岗 ${farms.reduce((n,b)=>n+groupWorkers(b).length,0)} 人 · 水磨满产时可节省 ${saved} 个岗位</p>
 <p class="pageSub">手动农田或关闭自动调度时仍是每 5 格一岗、向上取整；开启自动调度后，自动农田按待播/成熟格数逐格临时招工，作物生长时自动离岗，不再受固定比例限制。水磨建设需 60 秒，固定岗位上限减半向上取整，单次收获翻倍，每批另耗 0.1 工具。连片时任一田停用则合并后停用，优先级取最高，手动岗位相加；拆分时有作物的片段先分满原岗位，再按面积顺序分配；手动调整后可点「自动」恢复自动排岗。</p>
 <div class="pageActions">${pageButton(action,'mill')}</div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>
 <p class="pageSub">食物 ${resources.food.toFixed(1)} / ${foodCap()}。达到 ${high} 后停止新田务、交完本批再转岗，降至 ${low} 时优先从空闲劳动力补员；接近上限会按剩余仓容和当季预计产量减少播种，入秋最后 30 秒提高成熟收割优先级。4 批以上露天粮食会缩短搬运等待并优先抢收。自动农田农闲时可接普通劳工任务，手动农田保留停用和人数上限，采集与狩猎照常。</p>
 <div class="pageActions">${pageButton(resources.autoFarm?'关闭自动调度':'启用自动调度','reserve')}</div>
 <div class="pageSection">库存趋势 · 近 ${Math.round(seconds)} 游戏秒</div>
 <p class="pageSub">交付只计运抵物资，净变包含建设、消耗和损失。曲线各自缩放。</p>${rows}`;
}
