// 五年挑战定义：时限、目标谓词与结算规则。
// 它不读取教程目标/提示顺序，也不创建自己的世界、存档槽、布局或模拟规则。
const CHALLENGE_SPEC=Object.freeze({
 id:'five-year-village',
 title:'五年挑战',
 durationYears:5,
 timeLimitSeconds:1800,
 // 兼容 GameAPI.challenge.spec.initial 的默认新局元数据；附加挑战从不重置现有库存。
 initial:Object.freeze({stone:0,tools:0,wood:0,food:0,firewood:0,ore:0}),
 goals:Object.freeze([
  {id:'settle',label:'聚落人口',test:({pop})=>pop>=14},
  {id:'stable',label:'第五年全年达标',test:({stable})=>!!stable}
 ]),
 bonusPredicates:Object.freeze({
  pop20:({pop})=>pop>=20,
  tools6:({tools})=>tools>=6,
  water16:({bestWater})=>bestWater>16
 })
});
function challengeEvaluate({pop=villagers.length,stable=!!lesson?.stable}={}){
 const won=CHALLENGE_SPEC.goals.every(g=>g.test({pop,stable}));
 return {won,challenge:won&&pop>=20};
}
// 五年挑战任务对象：附加在世界存档上的观察/目标层。
// All counters use game seconds. Only finishLot can award a delivery.
function lessonPeriod(){
 return {minPop:villagers.length,dry:0,cold:0,lost:0,raw:0,hand:0,water:0,forest:0,bread:0,tools:0,paid:0,
  grinding:0,hauling:0,minFood:resources.food,minFuel:resources.firewood};
}
function makeLessonLedger(){
 return {startYear:year,arrivals:0,
  season:lessonPeriod(),annual:lessonPeriod(),years:[],lastSeason:null,
  millLog:{hand:{work:0,walk:0,haul:0,food:0},water:{work:0,walk:0,haul:0,food:0},build:0,first:null},
  waterDeliveries:[],bestWater:0,waterIdle:0,stable:false};
}
let lesson=null,lessonPaused=false,lessonRecap=false;
function attachChallengeTask(saved=null,{pause=false}={}){
 if(lesson)return lesson;
 lesson=makeLessonLedger();
 if(saved&&typeof saved==='object'){
  Object.assign(lesson,saved);
  if(!lesson.season)lesson.season=lessonPeriod();
  if(!lesson.annual)lesson.annual=lessonPeriod();
  if(!Array.isArray(lesson.years))lesson.years=[];
  if(!lesson.millLog)lesson.millLog={hand:{work:0,walk:0,haul:0,food:0},water:{work:0,walk:0,haul:0,food:0},build:0,first:null};
  if(!lesson.waterDeliveries)lesson.waterDeliveries=[];
  if(!Number.isFinite(lesson.startYear))lesson.startYear=1;
  delete lesson.forestUsed;delete lesson.huts;delete lesson.forestForageKey;
  delete lesson.quota;delete lesson.quotaYear;delete lesson.order;delete lesson.protect;delete lesson.helpUntil;
  delete lesson.skipped;delete lesson.lateWater;
 }
 // 旧存档在第五年冬末已结算：按冻结的 summary 重新评分，不跟随之后继续经营的新人口。
 if(lesson.result&&lesson.summary)lesson.result=lessonGoals(lesson.summary);
 first30=true;
 if(pause)lessonPaused=true;
 if(typeof onChallengeAttached==='function'&&typeof window!=='undefined'&&window.__frostReady)onChallengeAttached();
 return lesson;
}
function detachChallengeTask(){
 if(!lesson)return false;
 lesson=null;first30=false;lessonPaused=false;lessonRecap=false;
 if(typeof lessonStopAt!=='undefined')lessonStopAt=null;
 if(typeof onChallengeDetached==='function'&&typeof window!=='undefined'&&window.__frostReady)onChallengeDetached();
 return true;
}
function lessonAdd(key,n){
 lesson.season[key]+=n;
 lesson.annual[key]+=n;
}
function lessonReceipt(l,gain){
 if(l.kind==='tool')lessonAdd('tools',gain);
 // 渔夫小屋是自由经营新增水域食物源，不混入教学追踪的森林/水磨/手磨/烘焙收成。
 if(l.source==='fisher')return;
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
function lessonRollover(lost){
 const yearEnd=seasonIndex===0;
 lessonAdd('lost',lost);
 lesson.lastSeason={...lesson.season,year:year-(yearEnd?1:0),index:(seasonIndex+3)%4};
 lesson.season=lessonPeriod();
 // 公共林食账本按 year*4+seasonIndex 自然换季（见 46-scenario-engine.js），任务对象不再维护单独额度。
 if(yearEnd){
  const a=lesson.annual,f=lessonFlow();
  const outside=f.field+f.supply+f.inside+f.flourGround+f.finished;
  lesson.years.push({...a,year:year-1,pop:villagers.length,food:resources.food,grain:f.store,outside,
   fuel:resources.firewood,wood:industrialStockTotal('wood')});
  if(lesson.years.length>10)lesson.years.shift();
  lesson.stable=a.minPop>=14&&a.dry===0&&a.cold===0;
  if(year===(lesson.startYear||1)+CHALLENGE_SPEC.durationYears){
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
 // 水磨闲置计时仅为挑战统计；不调用教程诊断，不改变模拟经济。
 lesson.waterIdle=!milling&&typeof millableGrain==='function'&&millableGrain()>0&&flourCommitted()<GRAIN_PROCESS.flourBuffer&&workingMills().length?lesson.waterIdle+dt:0;
}
function lessonGoals({pop=villagers.length,stable=lesson.stable}={}){
 return challengeEvaluate({pop,stable});
}

// Forest food is shared per trunk and season. Tickets reserve the same trees
// while walking, release on cancellation and debit only the trees still alive.
const nearTrees=new WeakMap();
const FOREST_FOOD_RADIUS=15, LEGACY_HUNT_RADIUS=4.5; // 采集半径 15；历史林食狩猎保持原 4.5，避免改采集半径时连带改变狩猎
// Index geometry, not maturity, occupancy or the seasonal quota. The same
// version already invalidates per-hut range caches after a new/reused slot or
// either native tree-record restore. Fell/grow/build only affect the live
// filter, so historical IDs remain indexed. Coordinates are authoritative:
// old imported tree positions need not be inside their recorded terrain cell.
let forestFoodIndex=null;
function forestFoodBuckets(){
 if(forestFoodIndex?.version===forestPositionsVersion)return forestFoodIndex;
 const rows=new Map();
 for(let i=0;i<treePositions.length;i++){
  const p=treePositions[i],x=Math.floor(p.x),z=Math.floor(p.z);
  if(!Number.isSafeInteger(x)||!Number.isSafeInteger(z))continue;
  let row=rows.get(z);if(!row)rows.set(z,row=new Map());
  let bucket=row.get(x);if(!bucket)row.set(x,bucket=[]);
  bucket.push(i);
 }
 return forestFoodIndex={version:forestPositionsVersion,rows};
}
function forestFoodRange(b){
 const radius=b?.type==='hunter'?LEGACY_HUNT_RADIUS:FOREST_FOOD_RADIUS;
 // A one-cell conservative margin covers fractional/legacy coordinates and
 // floating boundary rounding. Very large/non-numeric queries use the exact
 // original scan rather than iterating unsafe integer coordinates.
 const x0=Math.floor(b.x-radius)-1,x1=Math.floor(b.x+radius)+1;
 const z0=Math.floor(b.z-radius)-1,z1=Math.floor(b.z+radius)+1;
 if(typeof b.x!=='number'||typeof b.z!=='number'||![x0,x1,z0,z1].every(Number.isSafeInteger))
  return treePositions.map((p,i)=>({i,d:Math.hypot(p.x-b.x,p.z-b.z)})).filter(p=>p.d<=radius).sort((a,b)=>a.d-b.d).map(p=>p.i);
 const {rows}=forestFoodBuckets(),nearby=[];
 for(let z=z0;z<=z1;z++){
  const row=rows.get(z);if(!row)continue;
  for(let x=x0;x<=x1;x++){
   const bucket=row.get(x);if(!bucket)continue;
   for(const i of bucket){
    const p=treePositions[i],d=Math.hypot(p.x-b.x,p.z-b.z);
    if(d<=radius)nearby.push({i,d});
   }
  }
 }
 // The original stable distance sort used array order for equal distance.
 // Bucket traversal is spatial, so explicitly preserve that tie order.
 return nearby.sort((a,b)=>a.d-b.d||a.i-b.i).map(p=>p.i);
}
function forestTrees(b){
 let cached=nearTrees.get(b);
 if(cached?.version!==forestPositionsVersion)
  nearTrees.set(b,cached={version:forestPositionsVersion,ids:forestFoodRange(b)});
 return cached.ids.filter(i=>!removedForest.has(i)&&!grid[treePositions[i].cell].build&&tileInOwnedTerritory(grid[treePositions[i].cell]));
}
function forestHabitatCount(x,z,type){return new Set(forestTrees({x,z,type}).map(i=>treePositions[i].cell)).size}
function pendingGoods(kind){
 return groundLots.reduce((n,l)=>n+(l.kind===kind?l.amount:0),0);
}
// 生产目标统一在 47-production-targets.js；以下保留给教学习账本 UI/诊断/测试使用的同名读取接口。
function lessonFuelTarget(){return productionTargets().firewood.target}
function lessonToolNeed(){return productionTargets().tools.demand}
function lessonJobOpen(b,v){return productionJobOpen(b,v)}
