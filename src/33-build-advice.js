// 自由经营建造建议：基础建筑在满足真实地形、空间、资源条件时都可直接建造；
// 这里只排列推荐顺序并显示缺柴/缺粮等硬警告，不再隐藏建筑或写阶段解锁条件。
// 共享瓶颈判断：HUD 发展建议、GameAPI diagnostics.advice / tutorial.advice 与教程文本
// 都从 buildSeqAdvice()（内部由 buildSpringInfo + buildSeqAdviceOptions 推导）取
// 「当前瓶颈 → 可执行行动」。可执行性一律复用 buildingShortage(cost) / buildEntryAvailability，
// 这里不再自带第二套资源判断。
const BUILD_ADVICE_ORDER=['house','gather','plot','woodcutter','lumber','granary','mill','bakery','mine','blacksmith','watch','hunter','tailor','stonePit','market','barn','tradingPost','school','dorm'];
// 这五类已由瓶颈规则（免费营地/春播/住房缺口/起步链）负责，旧的「每类只建一次」不再覆盖它们。
const BUILD_ADVICE_BOTTLENECK=new Set(['house','gather','plot','woodcutter','lumber']);
const BUILD_ADVICE_SPRING_LEAD=40;
// 规划用人口：按当前人口和床位取一个略超前的备粮规模，避免只看眼前人数导致耕地永远慢一拍。
function buildSeqPlannedPop(pop,cap){
 return Math.max(2,Math.min(14,Math.max(pop+2,cap||pop)));
}
function buildSeqTargetPlots(pop,cap){
 return Math.max(2,Math.min(14,Math.ceil(buildSeqPlannedPop(pop,cap)*0.9)));
}
function buildSeqAvailableWood(){
 try{if(typeof woodPolicy!=='undefined'&&woodPolicy&&typeof woodPolicy.available==='function')return Math.max(0,Number(woodPolicy.available())||0);}catch(e){}
 return Math.max(0,Number(resources.wood)||0);
}
function buildSeqGrowthCanProceed(){
 try{
  if(!(Number(resources.food)>=20))return false;
  if(typeof growthFoodSafe==='function'&&!growthFoodSafe())return false;
  if(typeof p2!=='undefined'&&p2.wellbeing&&typeof p2.wellbeing.allowsGrowth==='function'&&!p2.wellbeing.allowsGrowth())return false;
  return true;
 }catch(e){return true}
}
function buildSeqDefenseInfo(){
 const ev=Array.isArray(resources.eventLog)?resources.eventLog:[];
 let breaches=0,loss=0;
 for(const e of ev)if(e&&e.type==='raid_breach'){breaches++;loss+=Number(e.amount)||0}
 const done=buildSeqDone('watch')>0;
 const pending=buildings.some(b=>b&&b.type==='watch'&&!b.removed&&(b.progress||0)<1);
 return {breaches,loss,done,pending};
}
function buildSeqWaitAdvice(){
 const constructing=buildings.filter(b=>b&&!b.removed&&(b.progress||0)<1&&b.type!=='hall');
 const spring=buildSpringInfo();
 if(constructing.length){
  const b=constructing[0];
  return {type:null,id:'wait-construction',phase:'wait',phaseLabel:'等待',waitFor:'construction',nextCheck:5,
   title:'等待施工',reason:`${buildingDefs[b.type]?.label||b.type} 正在施工，等待材料运送和工人施工完成；此时不需要另开低优先级建筑。`};
 }
 if(spring.spring&&spring.left>0&&spring.sowable>0){
  return {type:null,id:'wait-sowing',phase:'wait',phaseLabel:'等待',waitFor:'sowing',nextCheck:Math.min(10,Math.max(2,spring.left)),
   title:'等待春播',reason:`春播剩 ${Math.ceil(spring.left)} 秒：${spring.sowable} 格耕地待播种，先让居民完成播种再考虑新建筑。`};
 }
 return null;
}
let buildSeqSig='';
const buildSeqCount=(type,complete)=>buildings.filter(b=>b&&b.type===type&&(complete?b.progress>=1:true)).length;
const buildSeqDone=type=>buildSeqCount(type,true);
function buildSeqGoalBlockers(){
 try{return (typeof goalState==='function'&&goalState().blockers)||[]}catch(e){return []}
}
// 只做文案归类：缺多少由 buildingShortage() 给出的 shortage 文本决定，不在这里重算数值。
function buildSeqPrereqText(shortage){
 if(!shortage)return '';
 const out=[];
 if(shortage.includes('木材'))out.push('清障伐木（每棵成树约 2 木，伐倒运回后可用）');
 if(shortage.includes('石料'))out.push('清障采石（或先建采石场）');
 if(shortage.includes('口粮'))out.push('先补食物（采集小屋/耕地）');
 return out.length?'前置行动：'+out.join('；'):'';
}
function buildSeqPrereqTool(shortage){
 if(!shortage)return '';
 if(shortage.includes('木材'))return 'fell';
 if(shortage.includes('石料'))return 'quarry';
 return '';
}
// 已关闭的实验建筑（学校/宿舍）不进入建议：建造动作本身会被 buildingFeatureBlockReason 拦下。
function buildSeqFeatureBlocked(type){
 try{return typeof buildingFeatureBlockReason==='function'&&!!buildingFeatureBlockReason(type)}catch(e){return false}
}
// 仓容利用率只用于决定是否推荐粮仓；不改变建筑合法性或存储规则。
function buildSeqStorageUtil(){
 try{
  const cap=typeof foodCap==='function'?foodCap():0;
  if(!(cap>0))return 0;
  return ((Number(resources.food)||0)+(Number(resources.flour)||0))/cap;
 }catch(e){return 0}
}
function buildSeqHunterReady(){
 try{
  if(typeof wildlifeEnabled==='function'&&wildlifeEnabled()){
   const floor=(typeof herdSpecies!=='undefined'&&herdSpecies.deer&&herdSpecies.deer.harvestFloor)||0;
   if(typeof herds==='undefined'||!Array.isArray(herds))return true;
   return herds.some(h=>h&&Number(h.population)>floor);
  }
  if(typeof forestTrees==='function'&&typeof buildings!=='undefined')
   return buildings.some(b=>b&&b.type==='gather'&&forestTrees(b).length>=3);
 }catch(e){}
 return true;
}
// 可选的“每类建一次”只在对应前置/需要出现时推荐，避免粮仓/磨坊/狩猎/裁缝在口粮告急时抢木料。
function buildSeqOptionalReady(type){
 if(buildSeqFeatureBlocked(type))return false;
 if(type==='granary')return buildSeqStorageUtil()>=0.75;
 if(type==='hunter')return buildSeqHunterReady();
 if(type==='mill'){const grain=Number(resources.grain)||0;return grain>=Math.max(24,typeof readyFoodReserve==='function'?readyFoodReserve():0);}
 if(type==='bakery')return buildSeqDone('mill')>0;
 if(type==='mine')return buildSeqDone('stonePit')>0||(Number(resources.stone)||0)>=(buildingDefs.mine.cost.stone||0);
 if(type==='blacksmith')return buildSeqDone('mine')>0;
 if(type==='tailor')return buildSeqDone('hunter')>0||(Number(resources.leather)||0)>0;
 if(type==='watch'){const ev=Array.isArray(resources.eventLog)?resources.eventLog:[];return ev.some(e=>e&&e.type==='raid_breach');}
 return true;
}
// 春季播种窗只从真实季节时钟与 canSow() 读取；窗关（或没有可播/在建耕地）后 hint 自动清空。
function buildSpringInfo(){
 const spring=seasonIndex===0;
 const seasonSec=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 const left=spring?Math.max(0,seasonSec-seasonTime):0;
 let sowable=0,readyPlots=0,pendingPlots=0;
 for(const b of buildings){
  if(!b||b.removed)continue;
  if(b.type==='plot'){if(b.progress>=1)readyPlots++;else pendingPlots++;}
  if(typeof isField==='function'&&isField(b)&&b.progress>=1){
   const beds=b.type==='plot'?1:2;
   for(let i=0;i<beds;i++)if(typeof canSow==='function'&&canSow(b,i))sowable++;
  }
 }
 let hint='',missed=false;
 if(spring&&left>0){
  if(sowable>0)hint=`春播剩 ${Math.ceil(left)} 秒：${sowable} 格耕地待播种（豆类 72 秒成熟）`;
  else if(pendingPlots>0)hint=`春播剩 ${Math.ceil(left)} 秒：${pendingPlots} 格耕地施工中`;
  // 窗口已无法赶上（剩余不足施工+播种时间且没有任何耕地）：明确宣告错过，不再暗示还能抢种。
  else if(readyPlots===0&&left<BUILD_ADVICE_SPRING_LEAD){missed=true;hint=`今年春播窗口已错过（剩 ${Math.ceil(left)} 秒，不足 ${BUILD_ADVICE_SPRING_LEAD} 秒施工+播种）：明年春季再建耕地播种。`;}
  else if(readyPlots===0)hint=`春播剩 ${Math.ceil(left)} 秒：尚无耕地，春季结束前播下才赶得上今年收成`;
 }
 return {spring,left,sowable,readyPlots,pendingPlots,hint,missed};
}
// 统一建议事实源（audit 2027-01-02）：goal/deadline 与 title/action/等级出自同一对象，
// 消费方（52 诊断、61 GameAPI）不再各自判断局势。
const BUILD_ADVICE_GOALS={'free-camp':'first_food','spring-plot':'spring_sowing','spring-plot-more':'spring_sowing','food-plot':'food_security','house':'housing','house-soon':'housing','watch-defense':'defense',firewood:'fuel','firewood-add':'fuel','wait-construction':'wait','wait-sowing':'spring_sowing'};
function buildSeqAdviceOptions(blockers=buildSeqGoalBlockers()){
 const out=[],seen=new Set();
 const add=a=>{if(a&&buildingDefs[a.type]&&!seen.has(a.type)&&!buildSeqFeatureBlocked(a.type)){seen.add(a.type);out.push(a)}};
 const blockerAdvice=b=>{
  const m=/data-mode="([A-Za-z]+)"/.exec(b?.attr||'');
  if(m&&buildingDefs[m[1]])return {type:m[1],title:b.cta,reason:b.title+'：'+b.detail,blocker:b.id};
  // 已有劈柴场时 goalState 的缺柴 blocker 只给 data-action="page:build"；建议层仅在不足 2 座时建议补一座，不再无限加建。
  if(b&&b.id==='firewood'){
   const wc=buildSeqDone('woodcutter')+buildings.filter(x=>x&&x.type==='woodcutter'&&!x.removed&&(x.progress||0)<1).length;
   if(wc<2)return {type:'woodcutter',id:'firewood-add',title:'补充柴火产能',reason:`${b.title}：${b.detail}。现有劈柴场不足或未开工，增设第二座劈柴场/检查用工与木材供给。`,blocker:b.id};
   return null;
  }
  return null;
 };
 const pendingTypes=new Set(buildings.filter(b=>b&&!b.removed&&(b.progress||0)<1).map(b=>b.type));
 const strict=typeof strictFrontierEnabled==='function'&&strictFrontierEnabled();
 const campFree=typeof frontierCampAvailable==='function'&&frontierCampAvailable();
 const gatherOrders=buildSeqCount('gather');
 const pop=typeof villagers!=='undefined'?villagers.length:0;
 const cap=typeof popCap==='function'?popCap():0;
 const hallReady=typeof hallBuilding!=='function'||(hallBuilding()&&hallBuilding().progress>=1);
 let outlookSafe=true;try{outlookSafe=typeof foodOutlook==='function'?!!foodOutlook().safe:true}catch(e){}
 let growthCode='';try{growthCode=typeof growthBlockReason==='function'?(growthBlockReason()?.code||''):''}catch(e){}
 // 住房满时 growthBlockReason 会先返回 housing，掩盖“其实粮不够或预测不安全”；这里补查粮食门槛。
 const growthFoodUnsafe=!(Number(resources.food)>=20)||(typeof growthFoodSafe==='function'&&!growthFoodSafe());
 const foodConcern=!outlookSafe||growthCode==='food'||((growthCode==='housing'||growthCode==='health')&&growthFoodUnsafe);
 const spring=buildSpringInfo();
 const springBuildable=spring.spring&&spring.left>=BUILD_ADVICE_SPRING_LEAD;
 const springWaiting=spring.spring&&spring.left>0&&spring.sowable>0;
 // 1) 首座免费采集营地：零库存下唯一「零成本、点得动」的开局动作。
 if(campFree&&gatherOrders===0)add({type:'gather',id:'free-camp',title:'先建采集营地',reason:'首座采集营地仅一次不耗木材。居民必须先施工、采集并运回第一份食物；不要先砍掉营地周围的森林。'});
 // 2) 秋/冬缺柴的硬卡点先于常规建造。
 for(const b of blockers)if(b&&b.id==='firewood')add(blockerAdvice(b));
 // 3) 春播窗：留够施工+播种时间，窗尾不再推荐新耕地。
 if(springBuildable&&spring.readyPlots===0&&spring.pendingPlots===0)add({type:'plot',id:'spring-plot',title:'赶在春播前建耕地',reason:`春播剩 ${Math.ceil(spring.left)} 秒（至少留 ${BUILD_ADVICE_SPRING_LEAD} 秒施工+播种）：耕地要先施工完工再播种，豆类 72 秒成熟；错过只能等明年春季。`});
 // 4) 起步链：先建立持续木柴与木材，再谈住房。空木料时贸然筹备民居会截胡过冬工具。
 for(const type of ['woodcutter','lumber'])if(buildSeqDone(type)===0&&!pendingTypes.has(type))add({type,title:buildingDefs[type].label,reason:buildingDefs[type].desc});
 // 5) 住房：只有人口确实能增长（粮食展望/健康达标）且空床≤1或已满时才建；食物不足时不提前占木料。
 const housePending=buildings.some(b=>b&&b.type==='house'&&!b.removed&&(b.progress||0)<1);
 const freeBeds=Math.max(0,cap-pop);
 const growthReady=growthCode==='ready'||(growthCode==='housing'&&buildSeqGrowthCanProceed());
 const houseFull=pop>=cap&&cap>=0;
 const houseSoon=cap>0&&freeBeds<=1&&growthCode==='ready';
 const houseNeed=hallReady&&!housePending&&(houseFull||houseSoon)&&growthReady;
 if(houseNeed){
  add({type:'house',id:houseFull?'house':'house-soon',title:houseFull?'民居':'预建民居',
   reason:houseFull?`住房已满且粮食与健康允许增长（${growthReady?'增长条件已满足':'等待条件'}）：新增床位后才会继续接纳新居民。`
    :`只剩 ${freeBeds} 张空床，粮食与健康已允许增长：在下一人入住前建好民居，避免人口撞床停工。`});
 }
 // 5b) 防御也是经济投资：已有重复破门损失时，哨塔保护存粮而不占生产岗位；排在春播抢种之后、常规补地/可选建筑之前。
 const defense=buildSeqDefenseInfo();
 const defenseNeed=!defense.done&&!defense.pending&&defense.breaches>=2&&buildSeqDone('woodcutter')>0&&buildSeqDone('lumber')>0;
 if(defenseNeed&&!(springBuildable&&foodConcern))add({type:'watch',id:'watch-defense',title:'建木质哨塔',reason:`狼袭破门 ${defense.breaches} 次、累计损失 ${Math.round(defense.loss*10)/10} 粮；哨塔不占生产岗位，能保护已有存粮，避免继续被抢。`});
 // 6) 食物：按“预测空床/下一人”备粮，春季新地必须留足施工+播种时间；已有可播空畦时先播种。
 let springMore=false;
 // 耕地目标与教程「补足耕地（至少 N 格）」同源：在挑战备粮目标之外，不得低于 lessonAcreage 推导的最低格数。
 const targetPlots=Math.max(buildSeqTargetPlots(pop,cap),typeof lessonAcreage==='function'?lessonAcreage(pop).minimum:0);
 if(springBuildable&&foodConcern&&spring.readyPlots>=1&&spring.sowable===0&&spring.pendingPlots===0&&spring.readyPlots<targetPlots){
  add({type:'plot',id:'spring-plot-more',title:'补耕地',reason:`当前食物展望不安全：春季内补播的耕地今年就能收+8；错过要等明年春季。`});
  springMore=true;
 }
 if(foodConcern&&!springMore&&spring.pendingPlots===0&&!springWaiting&&(!spring.spring||springBuildable)&&spring.readyPlots<targetPlots){
  add({type:'plot',id:'food-plot',title:'补耕地',reason:spring.spring&&spring.left>=BUILD_ADVICE_SPRING_LEAD
   ?`食物展望不安全：耕地不足以稳粮，春季剩余 ${Math.ceil(spring.left)} 秒，赶在窗内完工才能今年收成（1 木）。`
   :'食物展望不安全：趁现在补一块耕地（1 木），来年春季播下就能多收 +8 粮。'});
 }
 // 8) 其余建筑沿用原顺序（未建过、且对应前置或真实需要成立时才推荐）。
 const optionalSafe=hallReady&&!houseNeed&&!housePending&&!foodConcern&&!defenseNeed&&!defense.pending&&!springWaiting&&outlookSafe&&growthCode==='ready'&&freeBeds>=2;
 if(optionalSafe)for(const type of BUILD_ADVICE_ORDER)if(type!=='watch'&&buildingDefs[type]&&!BUILD_ADVICE_BOTTLENECK.has(type)&&buildSeqDone(type)===0&&!pendingTypes.has(type)&&buildSeqOptionalReady(type))add({type,title:buildingDefs[type].label,reason:buildingDefs[type].desc});
 // 9) 其余卡点（原粮富余、工具不足、待运）仍排在最后；硬瓶颈未解时不让可选面包链/铁匠铺分走木料。
 const hardBottleneck=houseNeed||housePending||foodConcern||defenseNeed||defense.pending;
 for(const b of blockers)if(b&&b.id!=='firewood'&&!(b.id==='housing'&&(housePending||houseNeed))&&!(hardBottleneck&&(b.id==='grain'||b.id==='tools')))add(blockerAdvice(b));
 return out;
}
function buildSeqAffordable(type){
 if(buildSeqFeatureBlocked(type))return false;
 const cost=buildingDefs[type]?.cost||{};
 return !buildingShortage(cost);
}
function buildSeqAdvice(blockers=buildSeqGoalBlockers()){
 const options=buildSeqAdviceOptions(blockers);
 if(!options.length){
  const wait=buildSeqWaitAdvice();
  if(!wait)return null;
  const spring=buildSpringInfo();
  return {...wait,goal:BUILD_ADVICE_GOALS[wait.id]||'wait',deadline:wait.id==='wait-sowing'?spring.left:null,
   feasible:false,blockedReason:wait.id==='wait-construction'?'construction_in_progress':'sowing_in_progress',
   shortage:'',affordable:false,prerequisite:'',prereqTool:'',hint:spring.hint,springLeft:spring.left,action:null};
 }
 // 关键目标储蓄：总是以当前第一目标为准；付不起就明确进入「筹备」，不再跳到后面付得起的 1 木建筑截胡。
 const pick=options[0];
 const shortage=buildEntryAvailability(pick.type).shortage;
 const cost=pick.type==='gather'&&frontierCampAvailable()?{}:buildingDefs[pick.type].cost||{};
 const spring=buildSpringInfo();
 const woodGap=Math.max(0,Math.ceil((Number(cost.wood)||0)-buildSeqAvailableWood()));
 const stone=Math.max(0,Number(resources.stone)||0);
 const stoneGap=Math.max(0,Math.ceil((Number(cost.stone)||0)-stone));
 const phase=!shortage?'build':(woodGap>0||stoneGap>0)?'prepare':'wait';
 const id=pick.id||pick.blocker||'build-'+pick.type;
 const goal=BUILD_ADVICE_GOALS[pick.id]||(pick.type==='woodcutter'?'fuel':pick.type==='lumber'?'wood':'expansion');
 const deadline=(goal==='spring_sowing'||goal==='food_security')&&spring.spring&&spring.left>0?spring.left:null;
 const prereqTool=phase==='prepare'?(woodGap>0?'fell':stoneGap>0?'quarry':''):'';
 const phaseLabel=phase==='build'?'建造':phase==='prepare'?'筹备':'等待';
 const phaseReason=phase==='build'?pick.reason
  :phase==='prepare'?`${pick.reason} 先筹备：还差${woodGap>0?` ${woodGap} 木`:''}${stoneGap>0?` ${stoneGap} 石`:''}；不要中途把木料花在低优先级建筑上。`
  :`${pick.reason} 当前材料暂未到位，等待配送/预留释放后再建。`;
 return {...pick,id,title:phase==='build'?pick.title:phase==='prepare'?`筹备：${buildingDefs[pick.type].label}`:pick.title,
  reason:phaseReason,phase,phaseLabel,waitFor:phase==='wait'?'delivery':null,nextCheck:phase==='build'?0:5,
  goal,deadline,feasible:phase==='build',blockedReason:phase==='build'?null:phase==='prepare'?'resources_shortage':'delivery_pending',
  targetCost:{...cost},woodGap,stoneGap,shortage,affordable:phase==='build',prerequisite:buildSeqPrereqText(shortage),prereqTool,
  hint:spring.hint,springLeft:spring.left,
  action:phase==='build'?{kind:'build',type:pick.type,cost:{...cost},funded:true}:null};
}
function buildSeqWarn(blockers=buildSeqGoalBlockers()){
 const warns=[];
 const add=(id,text)=>{if(text!==undefined&&text!==null&&String(text))warns.push({id,text:String(text)});};
 try{
  const food=Math.floor((resources.food||0)*10)/10;
  if(food<P2_LEDGER_LOW_FOOD)add('food',`存粮告急：口粮 ${food}`);
 }catch(e){}
 try{
  const firewood=blockers.find(b=>b&&b.id==='firewood');
  if(firewood)add('firewood',`${firewood.title}：${firewood.detail}`);
 }catch(e){}
 try{
  const health=growthBlockReason();
  if(health&&health.code==='health')add('health',health.text);
 }catch(e){}
 return warns.slice(0,2);
}
// Keep instructions and catalog cards on the same rules as placement: only real cost blocks.
// 建造卡片右上角的产出摘要：产出取自建筑配方（industryRecipeOf），工时取各岗位/加工声明的名义满工具周期，
// 不在界面里重复维护数字。无法归类的建筑（道路工具、纯功能建筑）返回空串。
function buildingNominalCycle(key){
 if(typeof GRAIN_PROCESS!=='undefined'&&key==='mill')return GRAIN_PROCESS.waterCycle;
 if(key==='stonePit')return 12; // 与 pitDesc「工具齐备 12 秒」一致
 if(typeof p2!=='undefined'&&p2.jobs&&p2.jobs[key]&&typeof p2.jobs[key].cycle==='function')
  return typeof P2_NORMAL_WORK_INTERVAL!=='undefined'?P2_NORMAL_WORK_INTERVAL:6;
 return 0;
}
function buildingFact(key){
 if(key==='road')return `移速 +${Math.round((ROAD_SPEED_MULT-1)*100)}%`;
 if(key==='stoneRoad')return `移速 +${Math.round((STONE_ROAD_SPEED_MULT-1)*100)}%`;
 if(key==='watch'){const st=watchStatsFor('wooden');return `射程 ${st.range} 格 · 每秒伤害 ${st.dps}`}
 if(key==='market')return `最多 3 名小贩 · 推车速度 ×${MARKET_CART_SPEED_MULT}`;
 if(key==='tradingPost')return `商队每 ${TRADE_VISIT_INTERVAL} 秒到访`;
 if(key==='well')return `半径 ${IRRIGATION_RADIUS} 格 · 可升级 ${wellUpgrade.radius} 格 · 灌溉：${irrigationYieldLabel()}`;
 if(key==='waterwheel')return `需临河 · 半径 ${WATERWHEEL_RADIUS} 格 · 基础 ${WATERWHEEL_WORK_SECONDS} 秒 · 灌溉：${irrigationYieldLabel()}`;
 if(key==='channel')return `四邻成网 · 接有效水源 · 农田距有效水渠 ≤${CHANNEL_ACCESS_MANHATTAN} 格`;
 const def=buildingDefs[key];if(!def)return '';
 const recipe=typeof industryRecipeOf==='function'?industryRecipeOf(key):null;
 const outs=recipe?Object.entries(recipe.outputs).filter(([,v])=>Number(v)>0):[];
 if(outs.length){
  const label=k=>typeof industryResourceLabel==='function'?industryResourceLabel(k):k;
  const inputs=recipe?Object.entries(recipe.inputs||{}).filter(([,v])=>Number(v)>0):[];
  const parts=outs.map(([k,v])=>'+'+industryRound(v)+label(k));
  const sec=buildingNominalCycle(key);
  if(inputs.length)return inputs.map(([k,v])=>industryRound(v)+' '+label(k)).join(' + ')+' → '+parts.join(' ')+(sec?' · '+sec+'s':'');
  if(!sec&&(key==='plot'||key==='farm'))return parts.join(' ')+' · 按季';
  const qualifier={fisher:'受水域季额限制',gather:'受共享季额限制',hunter:'受猎场季额限制'}[key]||'';
  return '每批 '+parts.join(' ')+(sec?' · '+sec+'s':'')+(qualifier?' · '+qualifier:'');
 }
 if(Number.isFinite(def.beds)&&def.beds>0)return '人口上限 +'+def.beds;
 if(Number.isFinite(def.storageCapacity)&&def.storageCapacity>0)return '仓容 +'+def.storageCapacity;
 return '';
}
// 建造列表里的升级线索：直接问 buildingUpgrade 拿到升级动作的标签与石料成本，避免在界面里抄一份。
function buildingUpgradeHint(key){
 if(typeof buildingUpgrade!=='function')return '';
 const up=buildingUpgrade({type:key,progress:1,removed:false});
 return up?`可升级 ${up.label} · ${up.stone} 石料`:'';
}
function buildEntryAvailability(key){
 const cost=key==='road'?{wood:roadPriceWood(false)}:key==='stoneRoad'?{stone:roadPriceStone(false)}:buildingDefs[key]?.cost||{};
 return {shortage:buildingShortage(cost)};
}
function startBuildEntry(key){
 const {shortage}=buildEntryAvailability(key);
 if(shortage){message(shortage+'。');return false;}
 setMode(key);
 if(typeof closePage==='function')closePage();
 return true;
}
function buildSeqHudEnsure(){
 let hud=document.getElementById('taskHud');
 if(hud)return hud;
 if(typeof document==='undefined'||!document.body)return null;
 hud=document.createElement('div');
 hud.id='taskHud';hud.hidden=true;hud.setAttribute('role','region');hud.setAttribute('aria-label','发展建议');
 document.body.appendChild(hud);
 hud.addEventListener('click',ev=>{
  const b=ev.target.closest('[data-build-advice]');
  if(b){startBuildEntry(b.dataset.mode);return;}
  const p=ev.target.closest('[data-build-prereq]');
  if(p){if(typeof setMode==='function')setMode(p.dataset.buildPrereq);if(typeof closePage==='function')closePage();}
 });
 return hud;
}
function buildSeqHudHtml(adv,warns=null){
 const rows=p2.pages&&p2.pages.newBuild||[],row=adv&&adv.type?rows.find(r=>r[0]===adv.type):null;
 const shortage=adv&&adv.type?buildEntryAvailability(adv.type).shortage:'';
 const hint=adv&&adv.hint?`<br>${adv.hint}`:'';
 const prereq=adv&&shortage&&adv.prerequisite?`<br>${adv.prerequisite}`:'';
 const prereqTool=adv?((shortage&&adv.prereqTool)?adv.prereqTool:(shortage?(shortage.includes('木')?'fell':shortage.includes('石')?'quarry':''):'')):'';
 const prereqBtn=prereqTool?`<button data-build-prereq="${prereqTool}">去${prereqTool==='fell'?'伐木':'采石'}</button>`:'';
 const phaseNow=adv&&adv.type?(shortage?(prereqTool?'prepare':'wait'):'build'):(adv&&adv.phase||'');
 const phase=phaseNow?` data-build-phase="${phaseNow}"`:'';
 const phaseText=phaseNow?`${phaseNow==='prepare'?'筹备':phaseNow==='wait'?'等待':'建造'}：${phaseNow==='prepare'?'目标材料未齐，先筹备再建（不中途改买低优先级建筑）':phaseNow==='wait'?'等待当前施工/播种/交付完成':'材料已足，可立即建造'}`:'';
 const label=adv?(adv.type?buildingDefs[adv.type].label:adv.title):'';
 const warnHtml=(warns??buildSeqWarn()).map(w=>`<div class="taskHudWarn" data-build-warn="1">⚠ ${w.text}</div>`).join('');
 const hintHtml=hint?`<div class="taskHudHint" data-build-hint="1">${adv.hint}</div>`:'';
 return `<div class="taskHudCard">`+
  `<div class="taskHudHead"><b data-build-guide="1">💡 发展建议</b></div>`+
  hintHtml+
  `<div class="taskHudRow"${phase}><span>${adv?`建议：${label}${row?` · ${buildCostText(adv.type)}`:''}${phaseText?`<br>${phaseText}`:''}`:'建筑目录全部开放，按当前需要自由选择'}${shortage?`<br>${shortage}`:''}${prereq}</span>`+
  (adv&&adv.type?`<button class="primary" data-mode="${adv.type}" data-build-advice="${adv.type}"${shortage?' disabled':''}>建${buildingDefs[adv.type].label}</button>${prereqBtn}`:'')+
  `</div>${warnHtml}</div>`;
}
function buildSeqRefresh(){
 // Advice, warning rows and signature observe the same synchronous world state.
 // Direct callers still compute from current state; never store a frame result.
 const blockers=buildSeqGoalBlockers(),adv=buildSeqAdvice(blockers);
 const hud=buildSeqHudEnsure();
 const warns=hud?buildSeqWarn(blockers):null;
 const hudHtml=hud?buildSeqHudHtml(adv,warns):'';
 if(hud){
  hud.hidden=!hudHtml;
  if(hud.dataset.source!==hudHtml){hud.dataset.source=hudHtml;hud.innerHTML=hudHtml;}
 }
 if(typeof document==='undefined'||typeof document.querySelectorAll!=='function')return;
 const all=[...document.querySelectorAll('#buildbar [data-build]')];
 const warnSig=(warns??buildSeqWarn(blockers)).map(w=>`${w.id}:${w.text}`).join('|');
 const sig=(adv?adv.type:'-')+'|'+warnSig+'|'+all.length;
 if(sig===buildSeqSig)return;
 buildSeqSig=sig;
 let k=0;
 for(const b of all){
  b.hidden=false;b.removeAttribute('data-locked');
  if(b.dataset.baseTitle===undefined)b.dataset.baseTitle=(b.title||'').replace(/ · 快捷键 [0-9]+$/,'');
  b.title=b.dataset.baseTitle+(k<=9?(b.dataset.baseTitle?' · ':'')+'快捷键 '+(k===9?'0':k+1):'');
  k++;
 }
}
p2.buildAdvice={advice:buildSeqAdvice,warn:buildSeqWarn,hudHtml:buildSeqHudHtml,springInfo:buildSpringInfo,options:buildSeqAdviceOptions};
