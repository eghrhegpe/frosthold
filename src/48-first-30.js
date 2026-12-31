// Five-year teaching scenario. Only a ?first30 game creates this ledger.
// All counters use game seconds. Only finishLot can award a delivery.
function lessonPeriod(){
 return {minPop:villagers.length,dry:0,cold:0,lost:0,raw:0,hand:0,water:0,forest:0,tools:0,paid:0,
  grinding:0,hauling:0,minFood:resources.food,minFuel:resources.firewood};
}
let lessonPaused=first30,lessonRecap=false;
const lesson=first30?{
 quota:0,arrivals:0,order:0,protect:true,forestUsed:{},huts:{},
 season:lessonPeriod(),annual:lessonPeriod(),years:[],lastSeason:null,
 millLog:{hand:{work:0,walk:0,haul:0,food:0},water:{work:0,walk:0,haul:0,food:0},build:0,first:null},
 waterDeliveries:[],bestWater:0,waterIdle:0,stable:false,helpUntil:0
}:null;
// The full catalog and mobile tray both read the rows assembled by the P2 modules.
if(lesson){
 const info={
  house:buildingDefs.house.desc,
  gather:buildingDefs.gather.desc,
  hunter:'首夏起猎取蛋白与皮革，和采集小屋共享林食，每屋每季最多 9 粮。',
  woodcutter:'2 木劈成基准 4 柴。备够冬耗和 4 柴余量后停工，给工具订单留木。',
  mine:'金色岩格附近可采铁，清障后仍有效。按工具订单采铁，每件工具需要 2 矿。',
  blacksmith:'每件工具消耗 2 矿和 1 木，在「年账」下单。配齐工具后采石工时减半。成品送到堆场才计数。',
  watch:'本次挑战没有狼袭，石料可留给水磨、矿场和铁匠铺。'
 };
 for(const [type,desc] of Object.entries(info))buildingDefs[type].desc=desc;
 for(const row of p2.pages.newBuild)if(info[row[0]])row[3]=info[row[0]];
 Object.assign(p2.pages.productionDesc,info);
}
function lessonAdd(key,n){
 lesson.season[key]+=n;
 lesson.annual[key]+=n;
}
function lessonReceipt(l,gain){
 if(l.kind==='tool')lessonAdd('tools',gain);
 if(l.kind==='food'||l.kind==='hunter'){
  const key=l.source==='mill'?'water':l.source==='hall'?'hand':'forest';
  lessonAdd(key,gain);
  if(key!=='forest')lesson.millLog[key].food+=gain;
  if(key==='water'&&gain>0){
   lesson.millLog.first??=gameTime;
   // A half-open rolling 90 s avoids counting two deliveries exactly 90 s apart.
   const a=lesson.waterDeliveries;
   while(a.length&&a[0][0]<=gameTime-90+1e-7)a.shift();
   a.push([gameTime,gain]);
   lesson.bestWater=Math.max(lesson.bestWater,a.reduce((s,e)=>s+e[1],0));
  }
 }
}
function welcomePlan(request=lesson.quota){
 const pop=villagers.length,space=Math.max(0,popCap()-pop);
 let count=Math.min(request,space),reason=space<request?'空床不足':'';
 if(!p2.wellbeing.allowsGrowth()){count=0;reason='健康低于 50'}
 // Do not pledge unharvested crops or grain still in the mill.
 while(count>0&&resources.food-count*10<Math.max(12,(pop+count)*90*.018)-1e-7){
  count--;reason='安家后须留下至少 12 粮并够吃一秋';
 }
 return {count,reason,cost:10*count,food:resources.food-count*10};
}
function lessonSetQuota(count){
 if(!lesson||!Number.isInteger(count)||count<0||count>3)return false;
 lesson.quota=count;lesson.quotaYear=year+(seasonIndex>=2?1:0);
 return true;
}
function lessonWelcome(){
 const plan=welcomePlan();
 for(let i=0;i<plan.count;i++){
  p2.food.consume(10);spawnVillager();villagers.at(-1).readyAt=gameTime+30;
 }
 lessonAdd('paid',plan.cost);
 lesson.arrivals=plan.count;
 lesson.lastWelcome={year,...plan};
 if(lesson.quota)message('夏末入住 '+plan.count+' 人，安家用粮 '+plan.cost+'。'+plan.reason);
 lesson.quota=0;
}
function lessonRollover(lost){
 const yearEnd=seasonIndex===0;
 lessonAdd('lost',lost);
 lesson.lastSeason={...lesson.season,year:year-(yearEnd?1:0),index:(seasonIndex+3)%4};
 lesson.season=lessonPeriod();
 lesson.forestUsed={};lesson.huts={};
 for(const v of villagers)v.forage=null;
 if(yearEnd){
  const a=lesson.annual,f=lessonFlow();
  const outside=f.field+f.supply+f.inside+f.milled;
  lesson.years.push({...a,year:year-1,pop:villagers.length,food:resources.food,grain:f.store,outside,
   fuel:resources.firewood,wood:resources.wood});
  if(lesson.years.length>10)lesson.years.shift();
  lesson.stable=a.minPop>=14&&a.dry===0&&a.cold===0;
  if(year===6){
   lesson.result=lessonGoals();
   lesson.summary=lessonSummary();
   lessonPaused=true;lessonRecap=true;
  }
  lesson.annual=lessonPeriod();
 }
 if(seasonIndex===2)lessonWelcome();
}
function lessonTick(dt,winter){
 if(resources.food<=1e-8)lessonAdd('dry',dt);
 if(winter&&resources.firewood<=1e-8)lessonAdd('cold',dt);
 for(const a of [lesson.season,lesson.annual]){
  a.minPop=Math.min(a.minPop??villagers.length,villagers.length);
  a.minFood=Math.min(a.minFood,resources.food);
  a.minFuel=Math.min(a.minFuel,resources.firewood);
 }
 let milling=false;
 const log=lesson.millLog;
 for(const v of villagers){
  const l=v.lot,b=v.job;
  if(l){
   const line=l.mill||l.source==='mill'?log.water:l.source==='hall'?log.hand:null;
   if(line)line.haul+=dt;
   if(line||l.source==='plot'||l.source==='farm')lessonAdd('hauling',dt);
  }else if(b?.type==='mill'||b?.type==='hall'){
   // Site delivery and building have the same job object as an operating mill.
   if(b.type==='mill'&&b.progress<1){log.build+=dt;continue}
   const line=b.type==='mill'?log.water:log.hand;
   if(v.state==='working'){
    line.work+=dt;
    if(b.type==='mill')milling=true;
   }else line.walk+=dt;
   lessonAdd('grinding',dt);
  }
 }
 // The hand mill can rescue a stalled line. Already dispatched grain is absent from totalGrain().
 if(gameTime>=(lesson.sampleAt||0)){
  lesson.sampleAt=gameTime+.99999;
  lessonWatch();
 }
 lesson.waterIdle=!milling&&totalGrain()>0&&workingMills().length?lesson.waterIdle+dt:0;
}
function lessonGoals({pop=villagers.length,stable=lesson.stable}={}){
 const won=pop>=14&&stable;
 return {won,challenge:won&&pop>=20};
}

// Forest food is shared per trunk and season. Tickets reserve the same trees
// while walking, release on cancellation and debit only the trees still alive.
const nearTrees=new WeakMap();
function forestTrees(b){
 let cached=nearTrees.get(b);
 if(cached?.version!==forestPositionsVersion){
  const ids=treePositions.map((p,i)=>({i,d:Math.hypot(p.x-b.x,p.z-b.z)}))
   .filter(p=>p.d<=4.5).sort((a,b)=>a.d-b.d).map(p=>p.i);
  nearTrees.set(b,cached={version:forestPositionsVersion,ids});
 }
 return cached.ids.filter(i=>!removedForest.has(i)&&!grid[treePositions[i].cell].build);
}
function forestHabitatCount(x,z){return new Set(forestTrees({x,z}).map(i=>treePositions[i].cell)).size}
function lessonProtected(id){
 return lesson.protect&&buildings.some(b=>['gather','hunter'].includes(b.type)&&b.active!==false&&forestTrees(b).slice(0,6).includes(id));
}
function forageTicket(b,v,limit=9){
 if(year===1&&seasonIndex===0)return [];
 const hut=b.x+','+b.z;
 const tickets=villagers.filter(w=>w!==v&&w.forage).flatMap(w=>w.forage);
 let left=Math.min(limit,9-(lesson.huts[hut]||0)-tickets.reduce((n,t)=>n+(t.hut===hut?t.amount:0),0));
 const parts=[];
 for(const i of forestTrees(b)){
  if(left<=1e-7)break;
  const amount=Math.min(left,1.5-(lesson.forestUsed[i]||0)-tickets.reduce((n,t)=>n+(t.i===i?t.amount:0),0));
  if(amount>1e-7){parts.push({hut,i,amount});left-=amount}
 }
 return parts;
}
function lessonForage(v,b){
 const hunt=b.type==='hunter',max=(hunt?2.5:3)*p2.yieldMult(v,b);
 let amount=0;
 for(const part of v.forage||forageTicket(b,v,max)){
  if(removedForest.has(part.i)||grid[treePositions[part.i].cell].build)continue;
  const take=Math.min(part.amount,max-amount);
  lesson.forestUsed[part.i]=(lesson.forestUsed[part.i]||0)+take;
  lesson.huts[part.hut]=(lesson.huts[part.hut]||0)+take;
  amount+=take;
 }
 v.forage=null;
 if(amount<=1e-7){releaseVillager(v);return false}
 dropGoods(v,b,hunt?'hunter':'food',amount,hunt?amount/2.5:0);
 return true;
}

function pendingGoods(kind){
 return groundLots.reduce((n,l)=>n+(l.kind===kind?l.amount:0),0);
}
function lessonFuelTarget(){
 const n=villagers.length+(seasonIndex<2?lesson.quota:0);
 return Math.ceil(n*.012*(seasonIndex===3?90-seasonTime:90)+4);
}
function lessonToolNeed(){
 return Math.max(0,lesson.order-deliveries.tools-pendingGoods('tool'));
}
function lessonJobOpen(b,v){
 switch(b.type){
  case 'gather':case 'hunter':return forageTicket(b,v).length>0;
  case 'woodcutter':return resources.firewood+pendingGoods('firewood')<lessonFuelTarget()&&
   woodPolicy.available()-lessonToolNeed()>=2;
  case 'mine':return resources.ore+pendingGoods('ore')+1e-7<lessonToolNeed()*P2_BLACKSMITH_ORE_COST;
  case 'blacksmith':return lessonToolNeed()>0&&resources.ore>=P2_BLACKSMITH_ORE_COST&&
   woodPolicy.available()>=P2_BLACKSMITH_WOOD_COST&&resources.tools+pendingGoods('tool')<p2ToolCap();
  default:return true;
 }
}
