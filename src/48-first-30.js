// Five-year teaching scenario. Only a ?first30 game creates this ledger.
// All counters use game seconds. Only finishLot can award a delivery.
function lessonPeriod(){
 return {minPop:villagers.length,dry:0,cold:0,lost:0,raw:0,hand:0,water:0,forest:0,bread:0,tools:0,paid:0,
  grinding:0,hauling:0,minFood:resources.food,minFuel:resources.firewood};
}
let lessonPaused=first30,lessonRecap=false;
const lesson=first30?{
 arrivals:0,forestUsed:{},huts:{},forestForageKey:null,
 season:lessonPeriod(),annual:lessonPeriod(),years:[],lastSeason:null,
 millLog:{hand:{work:0,walk:0,haul:0,food:0},water:{work:0,walk:0,haul:0,food:0},build:0,first:null},
 waterDeliveries:[],bestWater:0,waterIdle:0,stable:false
}:null;
// 经营运行时状态由场景引擎持有；教学习账本只保留同名兼容访问器，供旧 UI/测试读写。
if(lesson)Object.defineProperties(lesson,{
 quota:{get:()=>scenarioRun.quota,set:v=>{scenarioRun.quota=v}},
 quotaYear:{get:()=>scenarioRun.quotaYear,set:v=>{scenarioRun.quotaYear=v}},
 order:{get:()=>scenarioRun.toolOrder,set:v=>{scenarioRun.toolOrder=v}},
 protect:{get:()=>scenarioRun.protectForage,set:v=>{scenarioRun.protectForage=!!v}},
 helpUntil:{get:()=>scenarioRun.helpUntil,set:v=>{const n=Number(v);scenarioRun.helpUntil=Number.isFinite(n)?n:0}},
});
// The full catalog and mobile tray both read the rows assembled by the P2 modules.
if(lesson){
 const info={
  house:buildingDefs.house.desc,
  gather:buildingDefs.gather.desc,
  hunter:'首夏起猎取肉类与皮革，和采集小屋共享林食，每屋每季最多 9 粮。',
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
 // 三层语义：原粮交付已记为农田收成 raw（可直接吃）；面粉交付按水磨/手磨记入 water/hand；
 // 面包交付单列 bread；采集/狩猎/其它即食食品记入 forest。
 if(l.kind==='flour'||l.kind==='food'||l.kind==='hunter'){
  const key=l.kind==='flour'
   ?(l.source==='mill'?'water':l.source==='hall'?'hand':null)
   :(l.source==='bakery'?'bread':l.source==='mill'?'water':l.source==='hall'?'hand':'forest');
  if(!key)return;
  lessonAdd(key,gain);
  if(key==='water'||key==='hand'){
   lesson.millLog[key].food+=gain;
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
}
function lessonSetQuota(count){return setImmigrationQuota(count)}
// 教学习账本只记录结果；真正的人口接纳走场景引擎 admissionPlan/admitVillagers。
function lessonRecordAdmission({quota,plan}){
 lessonAdd('paid',plan.cost);
 lesson.arrivals=plan.count;
 lesson.lastWelcome={year,...plan};
 if(quota)message('夏末入住 '+plan.count+' 人，安家用粮 '+plan.cost+'。'+plan.reason);
}
function lessonRollover(lost){
 const yearEnd=seasonIndex===0;
 lessonAdd('lost',lost);
 lesson.lastSeason={...lesson.season,year:year-(yearEnd?1:0),index:(seasonIndex+3)%4};
 lesson.season=lessonPeriod();
 lesson.forestUsed={};lesson.huts={};lesson.forestForageKey=null;
 // 旧季林食票据由公共换季流程 resetForageTickets() 统一释放（见 46-scenario-engine.js / 50-world-step.js）。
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
}
function lessonTick(dt,winter){
 if(resources.food<=1e-8)lessonAdd('dry',dt);
 if(winter&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():resources.firewood)<=1e-8)lessonAdd('cold',dt);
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
 // 水磨闲置计时改为“有可磨余粮且面粉缓冲未满却未在磨”，不再把全部原粮当待磨库存。
 if(gameTime>=(lesson.sampleAt||0)){
  lesson.sampleAt=gameTime+.99999;
  lessonWatch();
 }
 lesson.waterIdle=!milling&&typeof millableGrain==='function'&&millableGrain()>0&&flourCommitted()<GRAIN_PROCESS.flourBuffer&&workingMills().length?lesson.waterIdle+dt:0;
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
 return !!(SCENARIO.policies.forage.protectForageTrees&&scenarioRun.protectForage&&buildings.some(b=>['gather','hunter'].includes(b.type)&&b.active!==false&&forestTrees(b).slice(0,6).includes(id)));
}
// 采集/狩猎共用场景引擎的公共林食账本（见 46-scenario-engine.js）。
function lessonForage(v,b){
 const hunt=b.type==='hunter',max=(hunt?2.5:3)*p2.yieldMult(v,b);
 const amount=forageConsume(v,b,max);
 if(amount<=1e-7){releaseVillager(v);return false}
 dropGoods(v,b,hunt?'hunter':'food',amount,hunt?amount/2.5:0);
 return true;
}

function pendingGoods(kind){
 return groundLots.reduce((n,l)=>n+(l.kind===kind?l.amount:0),0);
}
// 生产目标统一在 47-production-targets.js；以下保留给教学习账本 UI/诊断/测试使用的同名读取接口。
function lessonFuelTarget(){return productionTargets().firewood.target}
function lessonToolNeed(){return productionTargets().tools.demand}
function lessonJobOpen(b,v){return productionJobOpen(b,v)}
