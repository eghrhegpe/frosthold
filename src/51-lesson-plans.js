// 条件驱动的教程/知识目标目录。教程只读取当前世界状态并给玩家建议；
// 它不保存挑战胜负、不驱动自动经营策略、也不参与模拟数值。
const TUTORIAL_CATEGORY_LABELS={food:'粮食安全',housing:'住房',fuel:'冬季取暖',tools:'工具生产',industry:'产业解锁',knowledge:'经营知识'};
const TUTORIAL_QUERY_OFF=/(?:^|[?&])tutorial=0(?:&|$)/.test(typeof location!=='undefined'&&location.search||'');
let tutorialState={enabled:!TUTORIAL_QUERY_OFF,skipped:{},known:{},stallSince:null,overrides:{copy:{},priority:{},disabled:{}}};
function tutorialReset(){tutorialState={enabled:!TUTORIAL_QUERY_OFF,skipped:{},known:{},stallSince:null,overrides:{copy:{},priority:{},disabled:{}}};}
function tutorialSnapshot(){
 return {enabled:tutorialState.enabled!==false,
  skipped:Object.keys(tutorialState.skipped).filter(k=>tutorialState.skipped[k]).sort(),
  known:Object.keys(tutorialState.known).filter(k=>tutorialState.known[k]).sort()};
}
function tutorialApplySaved(data){
 if(!data||typeof data!=='object')return false;
 const ids=v=>Array.isArray(v)?v:(v&&typeof v==='object'?Object.keys(v).filter(k=>v[k]):[]);
 const skipped={},known={};
 for(const id of ids(data.skipped??data.dismissedGoals))if(typeof id==='string'&&id)skipped[id]=true;
 for(const id of ids(data.known??data.acknowledgedGoals))if(typeof id==='string'&&id)known[id]=true;
 tutorialState.enabled=data.enabled!==false;
 tutorialState.skipped=skipped;tutorialState.known=known;tutorialState.stallSince=null;
 return true;
}
function tutorialSetGoalCopy(id,text){if(!id)return false;if(text==null)delete tutorialState.overrides.copy[id];else tutorialState.overrides.copy[id]=String(text);return true;}
function tutorialSetGoalPriority(id,priority){if(!id)return false;if(priority==null)delete tutorialState.overrides.priority[id];else tutorialState.overrides.priority[id]=Number(priority);return true;}
function tutorialSetGoalEnabled(id,enabled){if(!id)return false;if(enabled)delete tutorialState.overrides.disabled[id];else tutorialState.overrides.disabled[id]=true;return true;}
function tutorialEnabled(){return tutorialState.enabled!==false;}
function tutorialSetEnabled(on){tutorialState.enabled=!!on;return tutorialEnabled();}
function tutorialMarkKnown(id){if(!id)return false;tutorialState.known[id]=true;return true;}
function tutorialSkip(id){tutorialState.skipped[id]=true;}
function tutorialRestore(){tutorialState.skipped={};}

function tutorialCtx(){
 const list=(type,complete=false)=>buildings.filter(b=>b&&!b.removed&&b.type===type&&(!complete||b.progress>=1));
 const acreage=typeof lessonAcreage==='function'?lessonAcreage():{minimum:0,short:0,need:0};
 const toolsIndustry=typeof industryInfer==='function'?industryInfer('tools'):null;
 const fuelStock=typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood||0);
 const fuelTarget=typeof lessonFuelTarget==='function'?lessonFuelTarget():0;
 const toolNeed=typeof lessonToolNeed==='function'?lessonToolNeed():0;
 const seconds=typeof foodHorizon==='function'?foodHorizon().seconds:Infinity;
 const byType={};
 for(const b of buildings)if(b&&!b.removed&&b.type)byType[b.type]=(byType[b.type]||0)+1;
 return {byType,pop:villagers.length,cap:popCap(),houses:byType.house||0,gather:byType.gather||0,woodcutters:byType.woodcutter||0,
  lumber:byType.lumber||0,granaries:(byType.granary||0)+(byType.barn||0),mills:byType.mill||0,mines:byType.mine||0,blacksmiths:byType.blacksmith||0,
  plots:buildings.filter(b=>b&&b.type==='plot'&&!b.removed).length,acreage,toolsIndustry,
  food:resources.food,foodSeconds:seconds,stone:industrialStockTotal('stone'),wood:industrialStockTotal('wood'),tools:resources.tools,toolNeed,
  fuelStock,fuelTarget,fuelShort:Math.max(0,fuelTarget-fuelStock),seasonIndex};
}
function tutorialGoalNote(p,ctx=tutorialCtx()){
 if(Object.prototype.hasOwnProperty.call(tutorialState.overrides.copy,p.id))return tutorialState.overrides.copy[p.id];
 if(typeof p.note==='function')return p.note(ctx);
 if(p.id==='quarry')return '没有初始石料。优先开凿地表岩石并等石料实际入库；当前待建产业还差 '+Math.max(0,lessonStoneNeed()-ctx.stone)+' 石料。';
 return p.note||'';
}
function tutorialGoalTitle(p,ctx=tutorialCtx()){
 if(typeof p.title==='function')return p.title(ctx);
 if(p.id==='field')return '补足耕地（至少 '+ctx.acreage.minimum+' 格）';
 return p.title||p.id;
}
// 目标目录：完成条件全部是当前世界/知识谓词；priority(ctx) 只决定提示顺序，不写死时间。
const lessonPlans=[
 {id:'gather',category:'food',type:'gather',kind:'building',title:()=>frontierCampAvailable()?'先建初始采集营地':'建采集小屋',note:()=>frontierCampAvailable()?'首座营地仅一次不耗木材，居民实际施工、采集并将食物送达堆场。优先近仓且森林丰富的位置。收到第一餐后，框选外围成熟树取得木材；先备柴，再建护林小屋。':'在聚落附近建采集小屋，先补上麦熟前的口粮。',
  priority:ctx=>ctx.gather?-Infinity:(ctx.foodSeconds<150?100:72),done:ctx=>ctx.gather>=1},
 {id:'house1',category:'housing',type:'house',count:1,kind:'building',title:'建第一座民居',note:'住房将满时补一座民居；居民会按住房、口粮和健康自然增长。',
  priority:ctx=>ctx.houses>=1?-Infinity:(ctx.pop>=ctx.cap?96:58),done:ctx=>ctx.houses>=1},
 {id:'field',category:'food',type:'plot',kind:'building',repeatable:true,title:ctx=>'补足耕地（至少 '+ctx.acreage.minimum+' 格）',
  note:ctx=>'只种小麦养 '+ctx.pop+' 人至少需要 '+ctx.acreage.minimum+' 格田，现有 '+ctx.plots+' 格；按当前人口和搬运能力补齐，不必追求固定格数。',
  priority:ctx=>ctx.acreage.short>0?(ctx.foodSeconds<180?88:62):-Infinity,done:ctx=>ctx.acreage.short<=0},
 {id:'woodcutter',category:'fuel',type:'woodcutter',kind:'building',title:'建劈柴场',note:'把木材变成过冬木柴；秋季前检查劈柴场是否有人和木材。',
  priority:ctx=>ctx.woodcutters>=1?-Infinity:((ctx.seasonIndex>=2||ctx.fuelShort>4)?94:56),done:ctx=>ctx.woodcutters>=1},
 {id:'lumber',category:'industry',type:'lumber',count:2,kind:'building',title:'扩建护林小屋',note:'木材是建房、造田和过冬的共用投入；第二座护林小屋默认采伐与补种都开。',
  priority:ctx=>ctx.lumber>=2?-Infinity:(ctx.wood<40?52:28),done:ctx=>ctx.lumber>=2},
 {id:'quarry',category:'industry',action:'quarry',kind:'building',title:'采石备料',note:ctx=>'没有初始石料。优先开凿地表岩石并等石料实际入库；当前待建产业还差 '+Math.max(0,lessonStoneNeed()-ctx.stone)+' 石料。',
  priority:ctx=>ctx.stone<lessonStoneNeed()?(ctx.stone===0?74:36):-Infinity,done:ctx=>ctx.stone>=lessonStoneNeed()},
 {id:'granary',category:'industry',type:'granary',count:1,kind:'building',title:'建粮仓',note:'粮仓扩大本仓储存，按口粮余量决定要不要继续建水磨；没有粮仓也能先建其他生产建筑。',
  priority:ctx=>ctx.granaries<1&&ctx.food>=30&&(ctx.gather>=1||ctx.houses>=1)?68:-Infinity,done:ctx=>ctx.granaries>=1},
 {id:'water',category:'industry',type:'mill',count:1,kind:'building',title:'在近岸建水磨（可选）',note:'原粮可以直接吃；有余粮时再考虑水磨磨粉 → 面包房烤面包，这是净增口粮的可选链，不做也不影响挑战通关。',
  priority:ctx=>ctx.granaries>=1&&ctx.mills<1&&ctx.food>=30?42:-Infinity,done:ctx=>ctx.mills>=1},
 {id:'iron',category:'tools',type:'mine',count:1,kind:'building',title:'建矿场采铁',note:'按工具产业缺口推导：只有原料库存不足且缺矿场时才推荐；已有矿石库存不会强制先建矿场。',
  priority:ctx=>ctx.mines<1&&ctx.toolsIndustry?.bottlenecks?.some(b=>b.resource==='ore'&&b.building==='mine')?86:-Infinity,done:ctx=>ctx.mines>=1},
 {id:'smith',category:'tools',type:'blacksmith',count:1,kind:'building',title:'建铁匠铺',note:'从矿石和木材锻造工具；只有工具缺口且缺少铁匠铺时才推荐。',
  priority:ctx=>ctx.blacksmiths<1&&ctx.toolsIndustry?.bottlenecks?.some(b=>b.building==='blacksmith'&&b.kind==='building_missing')?90:-Infinity,done:ctx=>ctx.blacksmiths>=1},
 {id:'tool_advice',category:'knowledge',kind:'knowledge',title:ctx=>{const b=ctx.toolsIndustry?.bottlenecks?.[0];return b?'工具供应提示：'+b.message:'工具供应状态';},
  note:ctx=>{const r=ctx.toolsIndustry?.recommendations||[];return r.length?'可按需要处理：'+r.map(x=>(buildingDefs[x.building]?.label||x.resource||x.kind)).filter((v,i,a)=>a.indexOf(v)===i).join('、'):'当前工具库存与岗位可满足需求。';},
  priority:ctx=>ctx.toolsIndustry?.bottlenecks?.some(b=>['worker_shortage','in_transit','target_limit','capacity_shortage','raw_shortage'].includes(b.kind))?70:-Infinity,
  done:ctx=>!!tutorialState.known.tool_advice||!(ctx.toolsIndustry?.bottlenecks?.length)},
 {id:'winter_check',category:'knowledge',kind:'knowledge',title:'冬季取暖要提前备柴',note:()=>`每批 ${buildingDefs.woodcutter.recipe.inputs.wood} 木换 ${buildingDefs.woodcutter.recipe.outputs.firewood} 柴；入秋前确认木柴已实际入库。`,
  priority:ctx=>ctx.seasonIndex>=1&&ctx.woodcutters>=1&&ctx.fuelShort>4?76:-Infinity,
  done:ctx=>!!tutorialState.known.winter_check||(ctx.woodcutters>=1&&ctx.seasonIndex>=2&&ctx.fuelShort<=4),keepKnown:true}
];
function lessonPlanDone(p,ctx=tutorialCtx()){
 if(typeof p==='string')p=lessonPlans.find(g=>g.id===p);
 if(!p)return false;
 if(tutorialState.overrides.disabled[p.id])return true;
 if(tutorialState.known[p.id])return true;
 if(p.done)return !!p.done(ctx);
 if(p.type==='plot')return ctx.plots>=(p.count??ctx.plots+ctx.acreage.short);
 if(p.type)return (ctx.byType[p.type]||0)>=(p.count||1);
 return false;
}
// 按离聚落中心由近到远扫描合法地块；统一走 canPlace/spaceCompatReason，不维护教学专用坐标表。
function lessonCandidateCells(){
 const cells=[];
 for(const t of grid){
  if(t.type==='water')continue;
  const x=Math.round(t.wx),z=Math.round(t.wz);
  cells.push({x,z,d:Math.hypot(x+4,z-2),wx:t.wx,wz:t.wz});
 }
 return cells.sort((a,b)=>a.d-b.d||a.z-b.z||a.x-b.x);
}
// Remaining actual payments, not a lifetime delivery counter. A player who already
// has enough stone needs no extra clearing; spending on other buildings may reopen advice.
function lessonStoneNeed(){
 const ctx=tutorialCtx();
 let need=0;
 for(const p of lessonPlans){
  if(p.id==='quarry'||!p.type||tutorialState.skipped[p.id])continue;
  const cost=(buildingDefs[p.type]?.cost?.stone)||0;
  if(cost&&!lessonPlanDone(p,ctx))need+=cost;
 }
 return need;
}
// Reuse the visible player clearing quote; pending jobs and in-transit stone are not stock.
function lessonRockJobs(p){
 const pending=excavations.filter(q=>!q.trees&&q.t?.type==='rock').reduce((n,q)=>n+q.stone,0)+groundLots.filter(l=>l.kind==='stone').reduce((n,l)=>n+l.amount,0);
 const needed=Math.max(0,lessonStoneNeed()-industrialStockTotal('stone')-pending);
 if(!needed)return [];
 const tiles=grid.filter(t=>t.type==='rock').sort((a,b)=>Math.hypot(a.wx,a.wz)-Math.hypot(b.wx,b.wz)||a.z-b.z||a.x-b.x);
 const jobs=[];let quoted=0;
 for(const job of clearingQuote(tiles,'quarry').jobs.values()){
  if(!villagers.some(v=>readyWorker(v)&&rockApproach(job,v)))continue;
  jobs.push(job);quoted+=job.stone;if(quoted>=needed)break;
 }
 return jobs;
}
function lessonSpot(p){
 if(p.type==='plot')return null;
 const type=p.type;
 const recommended=type==='gather'&&frontierCampAvailable()?grid.frontierLayoutPlan?.selectedCamp:null;
 if(recommended&&canPlace(type,recommended[0],recommended[1],0))return {x:recommended[0],z:recommended[1]};
 if(type==='gather'||type==='hunter'){
  for(const c of lessonCandidateCells())if(canPlace(type,c.x,c.z,0)&&forestHabitatCount(c.x,c.z)>=3)return {x:c.x,z:c.z};
 }
 if(type==='mill'){
  for(const c of lessonCandidateCells())if(canPlace('mill',c.x,c.z,0)&&typeof lessonMillRoute==='function'&&lessonMillRoute(c.x,c.z))return {x:c.x,z:c.z};
 }
 if(type==='lumber'){
  for(const c of lessonCandidateCells())if(canPlace('lumber',c.x,c.z,0)&&forestHabitatCount(c.x,c.z)>=3)return {x:c.x,z:c.z};
 }
 for(const c of lessonCandidateCells())if(canPlace(type,c.x,c.z,0))return {x:c.x,z:c.z};
 return null;
}
// 农田候选：按当前人口需要的缺口找可耕格；返回与 plotOutlook/标记兼容的 {x,z,ok} 列表。
function lessonFieldCells(p){
 const ctx=tutorialCtx();
 const target=p.count??(ctx.plots+Math.max(0,ctx.acreage.short));
 const remaining=Math.max(0,target-ctx.plots);
 if(!remaining)return [];
 const out=[];
 for(const c of lessonCandidateCells()){
  if(out.length>=remaining)break;
  if(canPlace('plot',c.x,c.z,0))out.push({x:c.x,z:c.z,ok:true});
 }
 return out;
}
function lessonOrder(id){
 const p=lessonPlans.find(t=>t.id===id);
 if(!tutorialEnabled()||!p||tutorialState.overrides.disabled[p.id]||lessonPlanDone(p))return false;
 if(p.kind==='knowledge'){tutorialMarkKnown(p.id);refreshHUD();return true;}
 if(p.id==='quarry'){
  const jobs=lessonRockJobs(p);if(!jobs.length)return false;
  for(const job of jobs)queueClearJob(job);
  message('已安排 '+jobs.length+' 块岩石开采，等待石料实际入库。');refreshHUD();return true;
 }
 if(p.type==='plot'){
  const cells=lessonFieldCells(p);
  let count=0;
  for(const t of cells)if(placeBuilding('plot',t.x,t.z,0,false,true))count++;
  if(count){clearDropFootprint();refreshHUD();message('已划定 '+count+' 格耕地。')}
  return count>0;
 }
 const spot=lessonSpot(p);
 if(!spot)return false;
 return placeBuilding(p.type,spot.x,spot.z,0);
}
// 兼容旧调用：固定时间的水磨步骤已取消；教程只按条件给出可选水磨建议。
function lessonDelayWater(){return false;}
function lessonPending(){
 if(!tutorialEnabled())return [];
 const ctx=tutorialCtx();
 for(const p of lessonPlans)if(p.keepKnown&&lessonPlanDone(p,ctx))tutorialState.known[p.id]=true;
 return lessonPlans.map((p,i)=>{
  const override=tutorialState.overrides.priority[p.id];
  const priority=Number.isFinite(override)?override:(typeof p.priority==='function'?p.priority(ctx):0);
  return {p,i,priority};
 }).filter(({p,priority})=>Number.isFinite(priority)&&!lessonPlanDone(p,ctx)&&!tutorialState.skipped[p.id])
  .sort((a,b)=>b.priority-a.priority||a.i-b.i)
  .map(({p,priority})=>({...p,title:tutorialGoalTitle(p,ctx),note:tutorialGoalNote(p,ctx),priority}));
}
function lessonNextStop(){return Math.min(gameTime+60,1800);}
// Stop at a check point, without advancing a single unpaid tick.
let lessonStopAt=null,lessonStopped=false;
function lessonRunToNext(){
 if(!lesson||gameTime>=1800-1e-6)return;
 lessonStopAt=lessonNextStop();
 lessonPaused=false;
}
function lessonCheckStop(){
 if(lessonStopAt===null||gameTime<lessonStopAt-1e-6)return;
 lessonStopAt=null;
 lessonPaused=true;
 lessonStopped=true;
}
