// Estimate one loaded trip before committing to a site. Use the normal depot
// ring and weighted search, ignoring reservations. A path cannot cross the
// future mill: it stops at the first walkable neighbor of its footprint.
let lastMillRoute=null;
function lessonMillRoute(x,z,rot=0){
 const cells=footprintCells('mill',x,z,rot);
 if(cells.some(t=>!t||t.build||t.type==='water'))return null;
 const key=x+','+z+','+rot+':'+grid.map(t=>walkable(t.x,t.z)?travelCost(t):0).join(',');
 if(lastMillRoute?.key===key)return lastMillRoute.route;
 const ends=[];
 for(const t of cells)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
  if(walkable(t.x+dx,t.z+dz)&&!cells.includes(grid[(t.z+dz)*SIZE+t.x+dx]))
   ends.push({x:t.wx+dx,z:t.wz+dz});
 }
 let route=null;
 for(const t of grid){
  const d=Math.hypot(t.wx-depotCenter.x,t.wz-depotCenter.z);
  if(d<.85||d>1.65||cells.includes(t)||!walkable(t.x,t.z))continue;
  const ap=reachableApproach({x:t.wx,z:t.wz},ends);
  if(ap&&(!route||ap.pathCost<route.pathCost))route=ap;
 }
 lastMillRoute={key,route};
 return route;
}
function lessonRouteText(route){
 return route?'中央堆场到水磨单程约 '+(route.path.length-1)+' 格。送麦和运饭都要走。':'中央堆场外围没有通路，建议另选位置。';
}

// Compare delivered food, charging in-flight labor as it occurs. The hand
// baseline is local to this run. Never credit a building with unfinished food.
function lessonMillReport(){
 const {hand,water,build,first}=lesson.millLog;
 const line=l=>{
  const total=l.work+l.walk+l.haul;
  return {...l,total,per60:l.food>=24?60*total/l.food:null};
 };
 const h=line(hand),w=line(water);
 const saved=h.per60===null||w.per60===null?null:h.per60*w.food/60-w.total-build;
 return {hand:h,water:w,build,first,saved};
}
// Keep the fifth-winter result intact even after another decade of play.
function lessonSummary(){
 const y=lesson.years.at(-1);
 const total=k=>lesson.years.reduce((s,a)=>s+a[k],0);
 return {mill:lessonMillReport(),pop:y.pop,food:y.food,grain:y.grain,outside:y.outside,raw:total('raw'),hand:total('hand'),water:total('water'),
  forest:total('forest'),dry:total('dry'),cold:total('cold'),paid:total('paid'),lost:total('lost'),
  stable:lesson.stable,tools:deliveries.tools||0,bestWater:lesson.bestWater,lastRaw:y.raw,minPop:y.minPop,
  lastCold:y.cold,lastDry:y.dry};
}
function lessonVerdict(s){
 if(s.lastCold>0)return '最后一冬断了柴。冬前按每人 1.08 柴再留 4 柴，提前给劈柴场留木。';
 if(s.lastRaw+1e-6<s.pop*8.01)return '最后一年只收了 '+Math.round(s.lastRaw)+' 原粮。按现在的人口，单靠小麦至少要 '+Math.ceil(s.pop*8.01/6)+' 格满收。先补春播或恢复采集。';
 if(s.bestWater<=16)return s.grain>=24?'压仓粮足够多，水磨却没超过手磨上限。检查近岸水磨、磨工与送粮人手。':'水磨未达到 90 秒送回超过 16 粮的目标。先攒一批原粮，再检查水磨两头的运输。';
 if(s.lastDry>0)return '最后一年粮食断供。少接一批人，提前磨完旧粮，把成品运回仓库再接人。';
 if(s.minPop<14)return '第五年开春前还没站稳 14 人。第四年夏末前备够床位和安家粮。';
 if(s.tools<6)return '工具没交齐。核对订单、12 份铁矿和 6 木，再看成品有没有送到堆场。';
 if(s.grain>=s.pop*6&&s.food<s.pop*1.62)return '压仓原粮多，口粮却撑不满一个秋天。缩短水磨来回的路，优先送成品。';
 if(s.pop<20)return '聚落立足了。想接满 20 人，每次夏末都要留出 3 张床和付完 30 粮后的一秋口粮。';
 return '五个夏末全接满了。下一冬前，留意新增人口的柴耗和运磨距离。';
}
// Read-only projections. Never count a sack twice, including reserved deliveries.
function lessonFlow(){
 const f={field:0,store:totalGrain(),supply:0,inside:0,finished:0,milled:0,edible:resources.food,waiting:0,oldest:0};
 for(const b of buildings)if(b.type==='mill')f.inside+=b.millGrain||0;
 for(const l of groundLots)if(l.foodKind){
  if(l.kind==='rawGrain')f[l.mill?'supply':'field']+=l.amount;
  else{
   f.finished+=l.amount;
   if(l.kind==='food'&&(l.source==='mill'||l.source==='hall'))f.milled+=l.amount;
  }
  if(!l.worker){f.waiting+=l.amount;f.oldest=Math.max(f.oldest,gameTime-l.since)}
 }
 return f;
}
// A planning ceiling only. Never add this crop estimate to available meals.
function lessonAcreage(pop=villagers.length){
 const plots=buildings.filter(b=>b.type==='plot'&&b.active!==false);
 const ready=plots.filter(b=>b.progress>=1).length;
 const need=pop*90*(3*.018+.035);
 const minimum=Math.ceil(need/cropDefinitions.barley.yield);
 return {ready,queued:plots.length-ready,need,minimum,harvest:ready*cropDefinitions.barley.yield,short:Math.max(0,minimum-plots.length)};
}
// Walk across seasons. Stop at the earlier of the requested date and stockout.
function foodHorizon(seconds=Infinity,food=resources.food,pop=villagers.length){
 let left=90-seasonTime,season=seasonIndex,elapsed=0,cost=0;
 if(!pop)return {seconds,cost};
 while(elapsed<seconds-1e-8){
  const rate=pop*(season===3?.035:.018);
  const span=Math.min(seconds-elapsed,left);
  if(food-cost<=span*rate+1e-8)return {seconds:elapsed+Math.max(0,food-cost)/rate,cost:food};
  elapsed+=span;cost+=span*rate;
  season=(season+1)%4;left=90;
 }
 return {seconds:elapsed,cost};
}
function lessonCropEta(){
 let eta=Infinity,ripe=0,growing=0,late=0;
 for(const b of buildings)if(isField(b))for(const c of b.sown||[]){
  if(!c)continue;
  if(cropStage(c)===4){ripe++;eta=0;continue}
  growing++;
  if(c.heat==null){eta=Math.min(eta,c.start+c.duration-gameTime);continue}
  const def=cropDefinition(c);
  let need=def.maturity-c.heat,t=0;
  for(let i=seasonIndex;i<3;i++){
   const span=i===seasonIndex?90-seasonTime:90,rate=def.growth[i];
   if(rate>0&&need<=rate*span+1e-8){eta=Math.min(eta,t+need/rate);need=0;break}
   need-=rate*span;t+=span;
  }
  if(need>1e-8)late++;
 }
 return {eta,ripe,growing,late};
}
function lessonSettlement(n=lesson.quota){
 const delay=(seasonIndex<2?180:540)-seasonIndex*90-seasonTime;
 const expense=foodHorizon(delay,Infinity).cost;
 const min=10*n+Math.max(12,(villagers.length+n)*90*.018);
 return {delay,expense,min,gap:Math.max(0,min+expense-resources.food)};
}
function lessonWatch(){
 const f=lessonFlow();
 const stalled=f.store>=2&&(!workingMills().length||lesson.waterIdle>=15)&&
  !villagers.some(v=>v.job?.type==='hall'||v.job?.type==='mill');
 const backlog=f.store>=24&&!workingMills().length;
 if(!stalled)lesson.stallSince=null;
 else lesson.stallSince??=gameTime;
 if(!backlog)lesson.backlogSince=null;
 else lesson.backlogSince??=gameTime;
}
function lessonAdvice(f=lessonFlow(),c=lessonCropEta()){
 const seconds=foodHorizon().seconds;
 if(f.edible<=1e-7)return ['断粮了','先抢运成品，暂停下一次入住。林边采集能绕过磨坊。','danger'];
 if(f.oldest>=15){
  const full=groundLots.some(l=>!l.worker&&l.foodKind&&!l.mill&&gameTime-l.since>=15&&
   ![null,...granaries()].some(s=>storageRoom(s,l)>=Math.min(l.amount,2)-1e-6));
  if(full)return ['仓位不够','先磨掉库存，或在田边增建粮仓。堆场保留 12 格给口粮。','danger'];
  return ['有粮等人搬','有 '+Math.floor(f.waiting)+' 粮待取，最久已等 '+Math.floor(f.oldest)+' 秒。先调人运粮，检查道路。','warn'];
 }
 if(c.ripe&&seasonIndex===2&&seasonTime>=60)return ['霜冻前抢收',c.ripe+' 畦已熟。暂停新工地，入冬未收的作物会损失。','warn'];
 if(lesson.stallSince!=null&&gameTime-lesson.stallSince>=15)return ['原粮没人磨','检查议事厅或水磨的启用状态、岗位和通路。','warn'];
 if(lesson.backlogSince!=null&&gameTime-lesson.backlogSince>=15){
  if(buildings.some(b=>b.type==='mill'&&b.progress<1))
   return ['等水磨完工','仓内还有 '+Math.floor(f.store)+' 原粮。先留人手磨，保证今晚有饭。','ok'];
  return ['手磨赶不上收成','已积压 '+Math.floor(f.store)+' 原粮。先看近岸水磨，继续扩田会增加搬运。','warn'];
 }
 if(seasonIndex>=2&&resources.firewood+pendingGoods('firewood')<lessonFuelTarget()-4)
  return ['过冬还缺柴','给劈柴场留人和木材。每批 2 木换 4 柴，送达后可用。','warn'];
 if(seconds<90&&c.eta>seconds&&f.store+f.supply+f.inside+f.field+f.finished<2)
  return ['下顿饭等不到麦熟','减少入住，保住林边六棵树。下一次春播再扩田。','danger'];
 const land=lessonAcreage();
 if(land.short&&seasonIndex>=2&&f.store+f.supply+f.inside<12&&seconds<180)
  return ['收成养不满全村','只靠小麦养 '+villagers.length+' 人，来春至少还要 '+land.short+' 格田。先留林地采食或少接人。','warn'];
 if(f.finished>=2)return ['成品还在路上','已有 '+f.finished.toFixed(1)+' 粮待入库，送到才够吃。','ok'];
 if(f.supply+f.inside>0)return ['水磨正在接粮','看成品送回的速度。磨工需要有人送原粮、接成品。','ok'];
 if(f.store>=2)return ['原粮已到仓','议事厅可手磨。等原粮持续积压，再考虑水磨。','ok'];
 if(c.ripe)return ['麦熟了','先收，再搬到仓里。原粮还要经过磨制。','ok'];
 if(c.growing)return ['麦子正在长','最早成熟后还要收割、搬运和磨粮。','ok'];
 return ['先看口粮够吃多久','春播、秋收。第一次收成之前，靠存粮和林边采集。','ok'];
}
