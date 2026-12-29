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
function jobPriority(b){
 return (resources.autoFarm&&isField(b)&&!resources.farmRest?4:(b.priority||1))+(b.region&&b.sown?.[0] ? .5 : 0);
}
function jobLimit(b){
 if(b.active===false||isField(b)&&resources.autoFarm&&resources.farmRest)return 0;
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
 const saved=millActive()?farms.reduce((n,b)=>n+Math.max(0,b.staffLimit-Math.ceil(maxJobs(b)/2)),0):0;
 const {low,high}=reserveBounds();
 const reserveStatus=!resources.autoFarm?'关闭':resources.farmRest?'休耕 · 等待复工':'优先补粮';
 const action=resources.millReadyAt==null?'建设水磨 · 20 木 8 石':resources.millOn?'切回手作':'启用水磨';
 return `${pageButton('返回聚落','page:overview',true)}
 <div class="pageSection">人口 ${villagers.length} · 劳动力 ${villagers.length-trainees.length} · 空闲 ${idle}</div>
 <p class="pageSub">安置中 ${trainees.length} 人 · 新居民消耗口粮，30 秒后上岗。</p>
 <div class="pageSection">全村农田 · ${status}</div>
 <p class="pageSub">农田在岗 ${farms.reduce((n,b)=>n+groupWorkers(b).length,0)} 人 · 水磨满产时可节省 ${saved} 个岗位</p>
 <p class="pageSub">单格耕地每 5 格一岗，向上取整。水磨建设需 60 秒，岗位上限减半向上取整，单次收获翻倍，每批另耗 0.1 工具。旧班次完成后释放岗位。连片时任一田停用则合并后停用，优先级取最高，手动岗位相加；拆分时按现有作物优先分配原岗位。</p>
 <div class="pageActions">${pageButton(action,'mill')}</div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>
 <p class="pageSub">食物 ${resources.food.toFixed(1)} / ${foodCap()}。达到 ${high} 后农民交完本批再转岗，降至 ${low} 时优先从空闲劳动力补员。保留手动停工和人数上限，采集与狩猎照常。</p>
 <div class="pageActions">${pageButton(resources.autoFarm?'关闭自动调度':'启用自动调度','reserve')}</div>
 <div class="pageSection">库存趋势 · 近 ${Math.round(seconds)} 游戏秒</div>
 <p class="pageSub">交付只计运抵物资，净变包含建设、消耗和损失。曲线各自缩放。</p>${rows}`;
}
