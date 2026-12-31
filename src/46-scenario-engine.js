// 场景引擎层（Phase 2/3）：场景配置只描述条件，这里提供两种场景共用的经营机制。
// 1) 人口接纳：admissionPlan（床位/健康/口粮校验）+ admitVillagers（扣 10 粮、spawnVillager、置 readyAt）。
//    immigration.mode 只决定「何时调用」：growth 在 stepWorld 定时检查，scheduled 在换季由 advanceSeason 触发。
// 2) 公共林食账本：一棵树每季产出 perTreeSeasonYield，采集小屋与狩猎小屋共享；perBuildingSeasonCap/
//    firstSeasonAvailable/reserveOnAssign 都是参数，不再有第二套票据算法。
const scenarioRun={quota:0,quotaYear:0}; // 计划式移民的运行时请求（lesson.quota/quotaYear 是它的别名）
function admissionPlan(request=0){
 const pop=villagers.length,space=Math.max(0,popCap()-pop);
 let count=Math.min(request,space),reason=space<request?'空床不足':'';
 if(!p2.wellbeing.allowsGrowth()){count=0;reason='健康低于 50'}
 // 不预支未收获的作物或磨坊里的原粮。
 while(count>0&&resources.food-count*10<Math.max(12,(pop+count)*90*.018)-1e-7){
  count--;reason='安家后须留下至少 12 粮并够吃一秋';
 }
 return {count,reason,cost:10*count,food:resources.food-count*10};
}
function admitVillagers(plan){
 for(let i=0;i<plan.count;i++){
  p2.food.consume(10);spawnVillager();villagers.at(-1).readyAt=gameTime+30;
 }
 return plan.count;
}
function welcomePlan(request=scenarioRun.quota){return admissionPlan(request)}
function setImmigrationQuota(count){
 if(!Number.isInteger(count)||count<0||count>3)return false;
 scenarioRun.quota=count;scenarioRun.quotaYear=year+(seasonIndex>=2?1:0);
 return true;
}
// 执行一次计划式接纳（不检查季节）。由 scheduledAdmission 或测试/事件调用；只改人口与粮食，
// 教学场景的统计由 lessonRecordAdmission 记录（教学习账本不持有第二套接人逻辑）。
function runScheduledAdmission(){
 const quota=scenarioRun.quota,plan=admissionPlan(quota);
 admitVillagers(plan);scenarioRun.quota=0;
 const result={quota,plan};
 if(typeof lesson!=='undefined'&&lesson)lessonRecordAdmission(result);
 return result;
}
// 换季时由 advanceSeason 调用（与 lesson 是否存在无关）。
function scheduledAdmission(){
 const pol=SCENARIO.policies.immigration;
 if(pol.mode!=='scheduled'||seasonIndex!==(pol.arrivalSeason??2))return null;
 return runScheduledAdmission();
}

// ===== 公共林食账本 =====
function foragePolicy(){return SCENARIO.policies.forage}
// 五年挑战沿用 lesson.forestUsed/huts（教学习账本与测试直接读写它们），按季 key 判断是否过期；
// 不持有独立账本对象，存档读回后引擎与 UI 读写的始终是 lesson 上的同一份字段。
// 其余场景持久化在 resources.forestForage 上（按 year*4+seasonIndex 分季，读档后保留本季已采额度）。
function forageSeasonState(){
 const key=year*4+seasonIndex;
 if(typeof lesson!=='undefined'&&lesson){
  if(lesson.forestForageKey!==key){
   lesson.forestForageKey=key;lesson.forestUsed={};lesson.huts={};
  }
  return {key,used:lesson.forestUsed,huts:lesson.huts};
 }
 let st=resources.forestForage;
 if(!st||typeof st!=='object'||st.key!==key||!st.used||typeof st.used!=='object')
  st=resources.forestForage={key,used:{},huts:{}};
 if(!st.huts||typeof st.huts!=='object')st.huts={};
 return st;
}
// 社区林食票据：按照离小屋由近到远的活树依次分配，返回待采片段 [{hut,i,amount}]。
// limit 默认 9 只是 UI/派工的默认查询上限；真正额度由 foragePolicy 参数决定。
function forageTicket(b,v,limit=9){
 const pol=foragePolicy();
 if(pol.firstSeasonAvailable===false&&year===1&&seasonIndex===0)return [];
 const state=forageSeasonState();
 const hut=b.x+','+b.z;
 const cap=pol.perBuildingSeasonCap??Infinity;
 const tickets=pol.reserveOnAssign?villagers.filter(w=>w!==v&&w.forage).flatMap(w=>w.forage):[];
 const pendingHut=tickets.reduce((n,t)=>n+(t.hut===hut?t.amount:0),0);
 let left=Math.min(limit,cap-(state.huts[hut]||0)-pendingHut);
 const parts=[];
 for(const i of forestTrees(b)){
  if(left<=1e-7)break;
  const reserved=tickets.reduce((n,t)=>n+(t.i===i?t.amount:0),0);
  const amount=Math.min(left,(pol.perTreeSeasonYield??1.5)-(state.used[i]||0)-reserved);
  if(amount>1e-7){parts.push({hut,i,amount});left-=amount}
 }
 return parts;
}
function forageLeft(b){return forageTicket(b,null,Infinity).reduce((n,t)=>n+t.amount,0)>1e-7}
// 按当前账本扣额度；跳过已砍掉/被建筑占用的树。返回实际采到的量。
function forageDebit(parts,limit){
 const state=forageSeasonState();
 let taken=0;
 for(const part of parts){
  if(taken>=limit-1e-7)break;
  if(removedForest.has(part.i)||grid[treePositions[part.i].cell].build)continue;
  const take=Math.min(part.amount,limit-taken);
  if(take<=1e-7)continue;
  state.used[part.i]=(state.used[part.i]||0)+take;
  state.huts[part.hut]=(state.huts[part.hut]||0)+take;
  taken+=take;
 }
 return taken;
}
// 村民作业周期内扣林食：reserveOnAssign 时优先用派工时预留的票据，否则现场按额度分配。
function forageConsume(v,b,limit){
 const parts=v.forage||forageTicket(b,v,limit);
 if(v.forage)v.forage=null;
 return forageDebit(parts,limit);
}
// 旧自由经营接口（测试与旧调用点使用）：同一份账本。
function regularForageUsed(){return forageSeasonState().used}
function regularForageLeft(b){return forageLeft(b)}
function regularForageTake(b,amount){
 return forageDebit(forageTicket(b,null,amount),amount);
}
