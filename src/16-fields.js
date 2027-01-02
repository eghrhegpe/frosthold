// Local rows describe reserved cells. Only '=' is a through lane after completion.
function buildingLane(t){
 const b=t.build,def=buildingDefs[b?.type];
 if(def?.walkCost&&b.progress>=1)return true;
 if(!def?.layout||b.progress<1)return false;
 const [ox,oz]=meshOffset(b.type,b.rot);
 let x=t.wx-b.x-ox,z=t.wz-b.z-oz;
 for(let i=0;i<(b.rot||0)%4;i++) [x,z]=[-z,x];
 return def.layout[z+(def.d-1)/2]?.[x+(def.w-1)/2]==='=';
}

// Preserve the seeded resource indices referenced by existing saves.
function clearStarterBuffer(){
 const protectedCells=new Set();
 for(const b of buildings)for(const c of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const t of grid)if(Math.max(Math.abs(t.x-c.x),Math.abs(t.z-c.z))<=1){
   protectedCells.add(t.z*GRID_W+t.x);
   if(t.type==='rock')removeBoulder(t);
  }
 }
 treePositions.forEach((p,i)=>{if(protectedCells.has(p.cell))removeTreeInstance(i)});
}

// R10-B 作物日历：春季不积温（整季播种等价，无晚播热积温惩罚），夏季满生长，
// 秋季 0.40 速率；大麦 H=90 在入秋前积满，入秋即成熟，整季 90s 都是抢收窗，
// 与春播窗口等宽（9 畦满工具均为 1 岗），冬季仍清未收。
const DEFAULT_CROP_ID='barley';
let cropBatchSeq=0;
function nextCropBatchId(){return ++cropBatchSeq}
function ensureUniqueCropBatchIds(list){
 let max=0,next=1;
 for(const b of list||[])for(const c of b?.sown||[])if(c&&Number.isFinite(c.batchId)&&c.batchId>max)max=c.batchId;
 next=max+1;
 const used=new Set();
 for(const b of list||[])for(const c of b?.sown||[]){
  if(!c)continue;
  if(!Number.isFinite(c.batchId)||used.has(c.batchId))c.batchId=next++;
  used.add(c.batchId);
 }
 return next-1;
}
function cropBatchIdsUnique(list){
 const seen=new Set();
 for(const b of list||[])for(const c of b?.sown||[]){
  if(!c)continue;
  if(!Number.isFinite(c.batchId)||seen.has(c.batchId))return false;
  seen.add(c.batchId);
 }
 return true;
}
const cropDefinitions={
 // 大麦：春播、入秋即成熟，收原粮；原粮可直接食用，也可经水磨/手磨磨成面粉供面包房烘焙。
 barley:{label:'大麦',goods:'rawGrain',yield:8,maturity:90,growth:[0,1,.40,0],stages:['空畦','已播种','青苗','抽穗','成熟']},
 // 豆类：同一套畦与农事执行器，但更快成熟（夏季）、直接产蔬菜口粮，不经磨坊。
 beans:{label:'豆类',goods:'food',foodKind:'vegetable',yield:8,maturity:72,growth:[0,1,.25,0],stages:['空畦','已播种','豆苗','开花','豆荚成熟'],colorByStage:[0,0xa67a47,0x8fbf57,0x6fa84a,0xa9c95a]}
};
function cropDefinition(crop){
 // Crops saved before crop IDs were introduced are all barley.
 return cropDefinitions[crop?.id]||cropDefinitions.barley;
}
// ===== 五层农业·地力层：状态属于田区（fieldGroup），不属于单畦批次 =====
// 有限状态机：普通 --(豆类实际收获)--> 养地 --(下一年/后续年份作物实际收获消耗)--> 普通。
// 休耕整片经过一次年界也进入养地；连续种大麦不惩罚；同一年多个畦收豆只维持养地不叠加。
// 状态镜像写入田区每一格只为存档/拆分前可读；权威读取始终取组长（fieldGroup[0]）。
const FIELD_SOIL_NORMAL='normal';
const FIELD_SOIL_FERTILE='fertile';
const FIELD_FERTILE_YIELD_BONUS=1;
function fieldSoilHead(b){const g=fieldGroup(b);return g[0]||b;}
function fieldSoilState(b){const h=fieldSoilHead(b);return h&&h.soilState===FIELD_SOIL_FERTILE?FIELD_SOIL_FERTILE:FIELD_SOIL_NORMAL;}
function fieldSoilYear(b){const h=fieldSoilHead(b),y=Number(h?.soilYear);return Number.isFinite(y)?y:null;}
function setFieldSoilNormal(b){
 for(const t of fieldGroup(b)){delete t.soilState;delete t.soilYear;}
}
function setFieldSoilFertile(b,grantYear){
 const y=Number.isFinite(Number(grantYear))?Number(grantYear):null;
 for(const t of fieldGroup(b)){t.soilState=FIELD_SOIL_FERTILE;if(y!=null)t.soilYear=y;else delete t.soilYear;}
}
function syncFieldSoil(b){
 const g=fieldGroup(b),head=g[0]||b;
 if(!head)return;
 if(head.soilState===FIELD_SOIL_FERTILE){
  for(const t of g){if(t===head)continue;t.soilState=FIELD_SOIL_FERTILE;if(head.soilYear!=null)t.soilYear=head.soilYear;else delete t.soilYear;}
 }else{
  for(const t of g){if(t===head)continue;delete t.soilState;delete t.soilYear;}
 }
}
// 养地只在“收获年份晚于授予年份”时提供 +1；避免当年连续收多畦豆类重复吃加成。
function fieldSoilBonusActive(b,harvestYear=year){
 if(fieldSoilState(b)!==FIELD_SOIL_FERTILE)return false;
 const granted=fieldSoilYear(b);
 return granted==null||granted<Number(harvestYear);
}
// 产量加法定死为 base + 灌溉增量 base×(1.5-1) + 地力增量(+1)，最后才乘现有非工具产量因子。
function fieldCropYieldAmount(crop,{fertile=false}={}){
 const def=cropDefinition(crop),base=Number(def.yield)||0;
 const irrigationBonus=crop?.irrigated===true?base*(IRRIGATION_YIELD_MULT-1):0;
 const soilBonus=fertile?FIELD_FERTILE_YIELD_BONUS:0;
 return base+irrigationBonus+soilBonus;
}
function fieldYieldRawAmount(b,crop,{harvestYear=year}={}){
 return fieldCropYieldAmount(crop,{fertile:fieldSoilBonusActive(b,harvestYear)});
}
// 单畦、当前作物与田区状态下的毛收成。只读：不消费地力、霜标，不预计运输。
// 未指定收割者时不预支教育加成；多畦的未来工人或共享地力可能在下一次实收前改变。
function fieldHarvestAmount(b,bed,worker=null){
 const crop=b.sown?.[bed];if(!crop)return 0;
 return harvestLotAmount(fieldYieldRawAmount(b,crop),workerYieldMult(worker),fieldFrostLoss(b,bed));
}
// Pure arithmetic boundary: preserve the production multiplier order and round only the final lot.
function harvestLotAmount(raw,workerFactor,knownLoss){
 return +(raw*(workerFactor*(1-knownLoss))).toFixed(2);
}
// 只在作物实际收获成功时调用（45-villager-ai.js 收割完成分支）。
function recordFieldHarvest(b,cropOrDef){
 const cropId=typeof cropOrDef==='string'?cropOrDef:(cropOrDef?.id||fieldCropId(b));
 const harvestYear=Number(year)||1;
 if(cropId==='beans'){
  // 同一年多畦豆类：状态保持养地，授予年份固定为今年，不叠加层数。
  setFieldSoilFertile(b,harvestYear);
  return;
 }
 if(fieldSoilBonusActive(b,harvestYear))setFieldSoilNormal(b);
}
// 年界：整片休耕的田区恢复为养地（授予年份记作刚结束的年份，来年作物可消耗）。
function advanceFieldSoilNewYear(newYear){
 const seen=new Set();
 for(const b of buildings){
  if(!b||b.removed||!isField(b))continue;
  const group=fieldGroup(b),head=group[0]||b;
  if(seen.has(head))continue;seen.add(head);
  syncFieldSoil(head);
  if(group.length&&group.every(t=>t.fallow)&&fieldSoilState(head)!==FIELD_SOIL_FERTILE){
   setFieldSoilFertile(head,Number(newYear)-1);
  }
 }
}
function fieldCropId(b){
 return cropDefinitions[b?.crop]?b.crop:DEFAULT_CROP_ID;
}
function fieldCropDefinition(b){
 return cropDefinitions[fieldCropId(b)];
}
function fieldCropLabel(b){
 const ids=[...new Set(fieldGroup(b).map(fieldCropId))];
 return ids.length===1?cropDefinitions[ids[0]].label:'混种';
}
// 玩家面向的作物属性：全部从 cropDefinitions 派生，供检查面板选项下方的小字使用。
function cropMatureSeasonText(def){
 const names=['春','夏','秋','冬'];let heat=0;
 for(let i=0;i<names.length;i++){
  const gain=FARM_SEASON_SECONDS*(Number(def.growth?.[i])||0);
  if(gain>0&&heat+gain>=def.maturity-1e-9){
   const frac=(def.maturity-heat)/gain;
   return frac>=0.999?'秋初成熟':names[i]+'季成熟';
  }
  heat+=gain;
 }
 return '';
}
function cropTraitParts(cropId){
 const def=cropDefinitions[cropId];if(!def)return null;
 const kind=def.goods==='rawGrain'?'原粮':FOOD_KIND_LABELS[def.foodKind]||'口粮';
 const use=def.goods==='rawGrain'?'可磨粉':'直接即食';
 return {main:`${def.yield} ${kind}/格`,sub:cropMatureSeasonText(def),use:kind+' · '+use,
  title:cropTraitText(cropId)};
}
function cropTraitText(cropId){
 const def=cropDefinitions[cropId];if(!def)return '';
 const kind=def.goods==='rawGrain'?'原粮':FOOD_KIND_LABELS[def.foodKind]||'口粮';
 const use=def.goods==='rawGrain'?'可磨粉':'直接即食';
 return `${def.yield} ${kind}/格 · ${cropMatureSeasonText(def)} · ${use}`;
}
function cropStage(crop){
 if(!crop)return 0;
 // Older saves retain their existing crop and its original maturation time.
 const age=crop.heat==null?(gameTime-crop.start+1e-9)/crop.duration:crop.heat/cropDefinition(crop).maturity;
 return age>=1?4:age>=.65?3:age>=.25?2:1;
}
function canSow(b,bed){
 return !b.fallow&&seasonIndex===0&&!b.sown?.[bed]&&b.sownYears?.[bed]!==year;
}
// 农田动作的唯一判定：播种、灌溉、收割都由这里给出；岗位候选、编制估算与实际执行器共享。
// 灌溉是可选增益：只在夏季生长阶段、未灌溉且存在有效水井覆盖时可做，成熟后永远先收割。
function cropMaturityRemainingSec(crop,si=seasonIndex,seasonLength=FARM_SEASON_SECONDS){
 if(!crop)return Infinity;
 if(cropStage(crop)===4)return 0;
 const def=cropDefinition(crop);
 if(crop.heat==null){
  return Number.isFinite(crop.duration)&&Number.isFinite(crop.start)
   ?Math.max(0,crop.start+crop.duration-gameTime):Infinity;
 }
 const rate=Number(def.growth?.[si])||0;
 if(!(rate>0))return Infinity;
 return Math.max(0,(def.maturity-(Number(crop.heat)||0))/rate);
}
function fieldAction(b,bed){
 const crop=b?.sown?.[bed];
 if(cropStage(crop)===4)return 'harvest';
 if(canSow(b,bed))return 'sow';
 if(seasonIndex===1&&crop&&!crop.irrigated&&typeof fieldHasIrrigation==='function'&&fieldHasIrrigation(b))return 'irrigate';
 return null;
}
function fieldBedReady(b,bed){
 return fieldAction(b,bed)!=null;
}
// The job and bed identify the station; action and crop batch identify the work there.
function fieldTaskAt(b,bed){
 const action=bed!=null?fieldAction(b,bed):null;
 return action?{action,batchId:b.sown?.[bed]?.batchId??null}:null;
}
function fieldTaskMatches(task,action,batchId){
 return !!task&&task.action===action&&task.batchId===batchId;
}
function fieldTaskStillBound(v,task){
 return !!task&&(v.farmAction==null||fieldTaskMatches(task,v.farmAction,v.cropBatchId??null));
}
function matchOrBindFieldTask(v){
 const task=fieldTaskAt(v.job,v.bed);
 if(!fieldTaskStillBound(v,task))return null;
 if(task.action==='irrigate'){
  const already=v.farmAction==='irrigate'&&v.cropBatchId===task.batchId&&v.irrigationSourceId!=null;
  if(already){if(typeof irrigationLockStillValid==='function'&&!irrigationLockStillValid(v,v.job))return null;}
  else if(typeof lockIrrigationTask==='function'&&!lockIrrigationTask(v,v.job))return null;
 }else if(v.irrigationSourceId!=null&&typeof clearIrrigationLock==='function')clearIrrigationLock(v);
 v.farmAction=task.action;v.cropBatchId=task.batchId;
 return task;
}
function claims(crew,v,key){
 return new Set(crew.filter(w=>w!==v&&onProduction(w)).map(w=>w[key]));
}
function availableFieldBed(b,v){
 const busy=claims(b.workers,v,'bed');
 const rank={harvest:0,irrigate:1,sow:2};
 return (b.type==='plot'?[0]:[0,1]).filter(i=>fieldAction(b,i)&&!busy.has(i))
  .sort((a,z)=>{
   const aa=fieldAction(b,a),zz=fieldAction(b,z);
   if(rank[aa]!==rank[zz])return rank[aa]-rank[zz];
   if(aa==='irrigate')return cropMaturityRemainingSec(b.sown?.[a])-cropMaturityRemainingSec(b.sown?.[z]);
   return cropStage(b.sown?.[z])-cropStage(b.sown?.[a]);
  })[0];
}
function sowBed(b,bed){
 b.sown??=[];
 b.sownYears??=[];
 b.sown[bed]={id:fieldCropId(b),batchId:nextCropBatchId(),start:gameTime,heat:0};
 b.sownYears[bed]=year;
 // 上一年未收作物的霜害减产标记随新播种失效（24-frost.js）；默认无此字段时为空操作。
 if(b.frostLoss)delete b.frostLoss[bed];
}
function growFields(dt){
 for(const b of buildings)if(isField(b)){
  for(const crop of b.sown||[])if(crop?.heat!=null){
   const definition=cropDefinition(crop);
   crop.heat=Math.min(definition.maturity,crop.heat+dt*definition.growth[seasonIndex]);
  }
 }
}
function frostFields(){
 let lost=0;
 for(const b of buildings)if(isField(b)){
  b.sown?.forEach((crop,i)=>{
   if(crop?.heat!=null){b.sown[i]=null;lost++}
  });
 }
 return lost;
}
function fieldBedStatus(b,bed){
 const crop=b.sown?.[bed];
 const stage=cropStage(crop);
 if(stage)return cropDefinition(crop).stages[stage];
 if(canSow(b,bed))return '待春播';
 return b.sownYears?.[bed]===year?'本年农事结束':'休耕 · 等待春播';
}
// 作物行列常量与 makeBeds 模型已迁到 src/buildings/agriculture/farm.js（阶段 4）；
// syncBeds（本文件）继续引用同一作用域里的 cropOffsets/cropRows/plantsPerBed。
function syncBeds(b){
 const beds=b.mesh.userData.beds;
 if(!Array.isArray(beds))return;
 beds.forEach((bed,i)=>{
  const stage=cropStage(b.sown?.[i]);
  bed.plants.visible=workOptions.crops&&stage>0;
  if(stage===bed.stage)return;
  bed.stage=stage;
  const m=bed.plants;

  if(!stage)return;
  const h=[0,.045,.16,.34,.48][stage],color=new THREE.Color(
   cropDefinition(b.sown?.[i])?.colorByStage?.[stage]??[0,0xa67a47,0x83b947,0x58943a,0xf6bf42][stage]
  );
  for(let j=0;j<(b.type==='plot'?4:plantsPerBed);j++){
   if(b.type==='plot')dummy.position.set(j%2 ? .29 : -.29,.2+h/2,j<2?-.29:.29);else
   dummy.position.set(cropOffsets[j%cropOffsets.length],.2+h/2,bed.side*cropRows[Math.floor(j/cropOffsets.length)]);
   dummy.rotation.set(0,0,j%2?.12:-.12);
   dummy.scale.set(.095,h,.095);
   dummy.updateMatrix();
   m.setMatrixAt(j,dummy.matrix);
   m.setColorAt(j,color);
  }
  m.instanceMatrix.needsUpdate=true;
  if(m.instanceColor)m.instanceColor.needsUpdate=true;
 });
}

// Rebuild only on completion, removal or load. Crop clocks stay on the tile.
function isField(b){return b?.type==='farm'||b?.type==='plot'}
function fieldGroup(b){return b.region||[b]}
function groupHead(b){return !b.region||b.region[0]===b}
function groupWorkers(b){return b.region?b.region.flatMap(t=>t.workers):b.workers}
// D 经济锚：普通满工具6秒；农田播/收各12秒，η=.6裸手各20秒。
// 仍走 p2.workInterval 的个人/幸福修正，农田耗时在其基础上乘二。
// 旧档保存的生产周期 basis 由现有 advanceProductionClock 按已完成比例复原。
// 春窗等于季长；秋收窗由 cropDefinitions 的 maturity/growth 与季长推导，不再另写固定 45s。
// travelFactor=.75 扣除搬运/走路。需求是软上限：min1、不超过畦数，
// 全局岗位/可用工人仍由 49 的 roleCaps/jobLimit 与 claimFarmPost 约束。
const FARM_ACTION_SEC=12;
// 与 50-world-step.js advanceSeason() 的 90s 季长保持一致；若未来抽公共季节常量，
// 应让 50 与这里共同引用，而不是继续复制。
const FARM_SEASON_SECONDS=90;
const FARM_SPRING_WINDOW=FARM_SEASON_SECONDS;
const FARM_TRAVEL_FACTOR=.75;
const FARM_MIN_POSTS=1;

function farmBeds(b){
 if(!isField(b))return 0;
 // 单格耕地 1 畦；3x3 农田 2 畦（migrateField 后旧 farm 也会拆成 plot）。
 return b.type==='farm'?2:1;
}
function farmGroupBeds(b){
 return fieldGroup(b).reduce((n,t)=>n+farmBeds(t),0);
}
function farmSeasonLength(){return FARM_SEASON_SECONDS;}
// 目标季节内从季初到成熟所需的秒数；若在该季结束前仍不能成熟，返回 Infinity。
// 春季 growth=0 时不积温，因此从春季任意时刻播种都不会改变入秋时已积累的热量。
function farmMaturityOffsetSec(def=null,seasonIndex=2,seasonLength=FARM_SEASON_SECONDS){
 const crop=def||cropDefinitions.barley;
 const length=Number.isFinite(seasonLength)&&seasonLength>0?seasonLength:FARM_SEASON_SECONDS;
 const target=Number.isInteger(seasonIndex)?seasonIndex:2;
 let heatBefore=0;
 for(let i=0;i<target;i++)heatBefore+=length*(Number(crop.growth?.[i])||0);
 if(heatBefore>=crop.maturity-1e-9)return 0;
 const remaining=crop.maturity-heatBefore;
 const rate=Number(crop.growth?.[target])||0;
 if(!(rate>0))return Infinity;
 const offset=remaining/rate;
 return offset<=length+1e-9?Math.max(0,offset):Infinity;
}
// 成熟后到季末可抢收的总窗口；未在秋季成熟时为 0，由季节切换/霜害逻辑处理。
function farmHarvestWindowSec(def=null,seasonIndex=2,seasonLength=FARM_SEASON_SECONDS){
 const length=Number.isFinite(seasonLength)&&seasonLength>0?seasonLength:FARM_SEASON_SECONDS;
 const offset=farmMaturityOffsetSec(def,seasonIndex,length);
 return Number.isFinite(offset)?Math.max(0,length-offset):0;
}
// 保留旧快照字段兼容性；工具速度现在是无副作用的全局执行覆盖推导。
let farmSpeedCache=1;
let farmSpeedComputing=false;
function farmToolSpeed(){return p2.tools.mult();}
function farmPlanningToolSpeed(){return p2.tools.planMult();}
// 农田动作的基础节拍：始终走 p2.workInterval(v)，因此幸福度（6↔9）、宿舍额外工时，
// 以及未来移入该钩子的其他个人修正都会自动进入估算。v 为空时取全局当前状态；
// 家庭宿舍包装对空村民返回 false，所以不会误加宿舍修正。
function farmBaseWorkInterval(v){
 try{
  if(typeof p2!=='undefined'&&p2&&typeof p2.workInterval==='function'){
   const interval=Number(p2.workInterval(v));
   if(Number.isFinite(interval)&&interval>0)return interval*2;
  }
 }catch(e){}
 return FARM_ACTION_SEC;
}
// 实际执行与岗位估算共用的周期公式：基础工作间隔 / 工具速度 η。
// 农田工具仅改变播收工时；单畦产出由 fieldHarvestAmount 结算。
// 教育不改变周期；不要在这里再乘教育速度，
// 否则会与现有产出倍率重复。若后续教育改为工作速度，应迁入 p2.workInterval(v)。
function farmActionDuration(v,speed=farmToolSpeed(),baseSec){
 const base=Number.isFinite(baseSec)&&baseSec>0?baseSec:farmBaseWorkInterval(v);
 const eta=Number(speed);
 const safeSpeed=Number.isFinite(eta)&&eta>0?eta:1;
 return base/safeSpeed;
}
// 自动编制是容量上限，不是平均节拍：已分配时取该田区最慢在岗村民；尚未分配时，
// 取当前可上岗村民中的最慢者（幸福档相同，主要覆盖宿舍等逐人修正）。没有村民时回退
// p2.workInterval(null) 的全局当前状态。实际执行仍逐人计算，因此不会把估算值强加给快工人。
function farmEstimateCandidates(b){
 if(b&&typeof farmCrew==='function'){
  const crew=farmCrew(b);
  if(crew.length)return crew;
 }
 let eligible=villagers;
 if(typeof p2!=='undefined'&&p2&&typeof p2.peopleCanWork==='function'){
  eligible=villagers.filter(v=>{
   try{return p2.peopleCanWork(v);}catch(e){return true;}
  });
 }
 if(eligible.length)return eligible;
 return [null];
}
function farmEstimateWorker(b){
 const candidates=farmEstimateCandidates(b);
 return candidates.reduce((slow,v)=>farmBaseWorkInterval(v)>=farmBaseWorkInterval(slow)?v:slow,candidates[0]);
}
function farmEstimateBaseSec(b){
 return farmBaseWorkInterval(farmEstimateWorker(b));
}
function farmPhase(){
 if(seasonIndex===0)return 'spring';
 if(seasonIndex===1)return 'summer';
 if(seasonIndex===2)return 'autumn';
 return 'other';
}
// 春：当前窗口内仍可播的畦；夏：待灌溉或待抢收的畦；秋：已播种待收的畦。
function farmPendingBeds(b,phase){
 let n=0;
 for(const t of fieldGroup(b)){
  const beds=farmBeds(t);
  for(let bed=0;bed<beds;bed++){
   if(phase==='spring'){if(canSow(t,bed))n++;}
   else if(phase==='summer'){
    const action=fieldAction(t,bed);
    if(action==='irrigate'||action==='harvest')n++;
   }
   else if(phase==='autumn'){if(t.sown?.[bed])n++;}
  }
 }
 return n;
}
function farmCalendarSummary(){
 const offset=Math.round(farmMaturityOffsetSec(cropDefinitions.barley,2,FARM_SEASON_SECONDS));
 const window=Math.round(farmHarvestWindowSec(cropDefinitions.barley,2,FARM_SEASON_SECONDS));
 return offset<=0?`入秋即成熟，整季约 ${window} 秒抢收`:`入秋约 ${offset} 秒成熟后约 ${window} 秒抢收`;
}
if(typeof buildingDefs!=='undefined'&&buildingDefs.plot){
 buildingDefs.plot.desc='四邻连片；春季整季播种、'+farmCalendarSummary()+'。用工按当季播种/抢收量动态估算，工具仅缩短播收工时，不改变基础单畦产量（大麦 '+cropDefinitions.barley.yield+'、豆类 '+cropDefinitions.beans.yield+'）；正常幸福时播/收各 '+FARM_ACTION_SEC+' 秒（满工具）、'+toolBareDuration(FARM_ACTION_SEC)+' 秒（徒手）。';
}
function farmWindowSec(phase,defs=null){
 const seasonLength=farmSeasonLength();
 if(phase==='spring'&&seasonIndex===0)return Math.max(1,seasonLength-seasonTime);
 if(phase==='summer'&&seasonIndex===1)return Math.max(1,seasonLength-seasonTime);
 if(phase==='autumn'&&seasonIndex===2){
  // 成熟前不计抢收窗；总抢收窗由当前在田作物日历推导（混合田取最短窗，保守估计）。
  // 季内已消耗的时间只缩短实际剩余窗口，窗口上限仍取日历总窗。
  const list=(Array.isArray(defs)?defs:(defs?[defs]:[])).filter(Boolean);
  const window=Math.min(...(list.length?list:[cropDefinitions.barley]).map(d=>farmHarvestWindowSec(d,2,seasonLength)));
  const remaining=Math.max(1,seasonLength-seasonTime);
  return Math.min(window,remaining);
 }
 return 0;
}
function farmLaborNeed(beds,windowSec,speed,baseSec){
 const n=Math.max(0,beds|0);
 if(n<=0)return 0;
 const w=windowSec>0?windowSec:1;
 const duration=farmActionDuration(null,speed,baseSec);
 return Math.max(FARM_MIN_POSTS,Math.min(n,Math.ceil(n*duration/(w*FARM_TRAVEL_FACTOR))));
}
// 夏季同一批农民既可能要抢收已熟豆类，也可能要趁成熟前灌溉其他畦。
// 逐畦按各自剩余期限累计需求，再夹在 [1, 待办畦数]；已熟作物在 fieldAction 中优先归收割，绝不再算灌溉。
function farmSummerLaborNeed(b,speed,baseSec){
 const duration=farmActionDuration(null,speed,baseSec);
 const remainingSeason=Math.max(1,FARM_SEASON_SECONDS-seasonTime);
 let pending=0,demand=0;
 for(const t of fieldGroup(b))for(let bed=0;bed<farmBeds(t);bed++){
  const action=fieldAction(t,bed);
  if(action!=='irrigate'&&action!=='harvest')continue;
  pending++;
  let window=remainingSeason;
  if(action==='irrigate'){
   const left=cropMaturityRemainingSec(t.sown?.[bed]);
   if(Number.isFinite(left))window=Math.min(remainingSeason,left);
  }
  demand+=duration/(Math.max(1,window)*FARM_TRAVEL_FACTOR);
 }
 if(pending<=0)return 0;
 return Math.max(FARM_MIN_POSTS,Math.min(pending,Math.ceil(demand)));
}
// 兼容旧调用：按春季满窗、当前工具速度和全局工作节拍估算单组容量。
function plotJobs(count){
 return farmLaborNeed(count,FARM_SPRING_WINDOW,farmPlanningToolSpeed(),farmBaseWorkInterval(null));
}
function maxJobs(b){
 if(b?.type==='market')return 3;
 if(!b||!isField(b))return buildingDefs[b?.type]?.jobs??0;
 return fieldJobsAtSpeed(b,farmPlanningToolSpeed());
}
function plannedFarmToolJobs(b){return fieldJobsAtSpeed(b,1,farmBaseWorkInterval(null));}
function fieldJobsAtSpeed(b,speed,baseSec=farmEstimateBaseSec(b)){
 const phase=farmPhase();
 if(phase==='spring'||phase==='summer'||phase==='autumn'){
  const pending=farmPendingBeds(b,phase);
  // 本季动作已做完（无待办）时保留 1 个软岗，避免换季瞬间清空/抖动；
  // 真正的农闲释放由 updateFarmLaborCaps 按季节把自动编制下调。
  if(pending<=0)return FARM_MIN_POSTS;
  if(phase==='summer')return farmSummerLaborNeed(b,speed,baseSec);
  const standing=[];
  for(const t of fieldGroup(b))for(const c of t.sown||[])if(c)standing.push(cropDefinition(c));
  return farmLaborNeed(
   pending,
   farmWindowSec(phase,standing),
   speed,
   baseSec
  );
 }
 // 冬季无农事窗口：自动编制降到最低软岗；手动编制不受此覆盖。
 return FARM_MIN_POSTS;
}
// 季节切换、工具速度跨阈值或窗口剩余使整数需求变化时，刷新自动田区 staffLimit。
// 仅在 cap 整数变化时 sharePlan/reconcile，避免每秒抢岗抖动。
let lastFarmCapCheck=-99;
function updateFarmLaborCaps(){
 if(typeof gameTime==='number'&&gameTime-lastFarmCapCheck<1)return;
 lastFarmCapCheck=typeof gameTime==='number'?gameTime:0;
 let changed=false;
 for(const b of buildings){
  if(!isField(b)||!groupHead(b)||b.manual)continue;
  const cap=maxJobs(b);
  if(b.staffLimit!==cap){
   b.staffLimit=cap;
   sharePlan(b);
   changed=true;
  }
 }
 if(changed)reconcileFarmCrews();
}
if(typeof p2!=='undefined'){
 p2.soil={
  normal:FIELD_SOIL_NORMAL,fertile:FIELD_SOIL_FERTILE,bonus:FIELD_FERTILE_YIELD_BONUS,
  state:fieldSoilState,year:fieldSoilYear,bonusActive:fieldSoilBonusActive,
  yieldAmount:fieldCropYieldAmount,rawYield:fieldYieldRawAmount,
  setFertile:setFieldSoilFertile,setNormal:setFieldSoilNormal,sync:syncFieldSoil,
  recordHarvest:recordFieldHarvest,advanceNewYear:advanceFieldSoilNewYear
 };
 p2.farmCalendar={
  // actionSec/baseSec 是无个人修正时的标准基础节拍；当前正常幸福下两者均为 6s。
  actionSec:FARM_ACTION_SEC,baseSec:FARM_ACTION_SEC,
  seasonLength:FARM_SEASON_SECONDS,springWindow:FARM_SPRING_WINDOW,
  get harvestWindow(){return farmHarvestWindowSec(cropDefinitions.barley,2,FARM_SEASON_SECONDS);},
  travelFactor:FARM_TRAVEL_FACTOR,minPosts:FARM_MIN_POSTS,
  summary:farmCalendarSummary,farmBeds,farmGroupBeds,farmPendingBeds,farmSeasonLength,farmMaturityOffsetSec,farmHarvestWindowSec,
  maturityOffsetSec:farmMaturityOffsetSec,harvestWindowSec:farmHarvestWindowSec,
  farmBaseWorkInterval,farmActionDuration,farmEstimateWorker,farmEstimateBaseSec,
  baseWorkInterval:farmBaseWorkInterval,actionDuration:farmActionDuration,
  estimateCandidates:farmEstimateCandidates,estimateWorker:farmEstimateWorker,estimateBaseSec:farmEstimateBaseSec,
  toolSpeed:farmToolSpeed,planningToolSpeed:farmPlanningToolSpeed,plannedToolJobs:plannedFarmToolJobs,
  farmWindowSec,farmLaborNeed,farmSummerLaborNeed,fieldAction,cropMaturityRemainingSec,farmPhase,maxJobs,updateFarmLaborCaps
 };
 if(typeof p2.wellbeingStep==='function'){
  const __farmOriginalWellbeing=p2.wellbeingStep;
  p2.wellbeingStep=function farmWellbeingWithLabor(dt){
   try{__farmOriginalWellbeing(dt);}finally{updateFarmLaborCaps();}
  };
 }
}
function farmCrew(b){
 const region=fieldGroup(b);
 return villagers.filter(v=>v.farmPost&&region.includes(v.farmPost));
}
function reconcileFarmCrews(){
 let remaining=roleCaps.farm??Infinity;
 const counts=new Map();
 // Reserve posts before trimming active crews, using the same retention order.
 const farmers=villagers.filter(v=>v.farmPost);
 farmers.sort((a,b)=>jobPriority(b.farmPost)-jobPriority(a.farmPost)||retainWorker(a,b));
 for(const v of farmers){
  const post=v.farmPost;
  if(post.active===false){v.farmPost=null;continue}
  const region=post.region||post;
  const used=counts.get(region)||0;
  if(!resources.autoFarm||post.removed||remaining<=0||used>=(post.staffLimit??maxJobs(post))){
   v.farmPost=null;
   if(resources.autoFarm&&isField(v.job))interruptTask(v,'staff');
  }else {remaining--;counts.set(region,used+1)}
 }
}
function claimFarmPost(v,fields){
 if(roleCaps.farm!=null&&villagers.filter(w=>w.farmPost).length>=roleCaps.farm)return null;
 const sites=fields.filter(b=>!b.removed&&groupHead(b)&&b.progress>=1&&b.active!==false&&
  farmCrew(b).length<(b.staffLimit??maxJobs(b)));
 return sites.sort((a,b)=>(b.priority||1)-(a.priority||1)||
  Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(b.x-v.x,b.z-v.z))[0]||null;
}
function sharePlan(b){
 for(const t of fieldGroup(b)){
  t.active=b.active;t.priority=b.priority;t.staffLimit=b.staffLimit;t.manual=b.manual;
  if(b.crop&&cropDefinitions[b.crop])t.crop=b.crop;
 }
 if(typeof syncFieldSoil==='function')syncFieldSoil(b);
 // Both pause controls share this path. Keep in-flight deliveries intact.
 if(b.active===false&&b.type==='lumber')trimPosts(b,0);
 if(b.active===false&&isField(b))for(const v of farmCrew(b))v.farmPost=null;
}
function connectedPlots(plots){
 const remaining=new Map();
 for(const b of plots)remaining.set(b.x+','+b.z,b);
 const groups=[];
 for(const [key,first] of remaining){
  remaining.delete(key);
  const group=[first];
  for(const b of group){
   for(const [x,z] of [[b.x+1,b.z],[b.x-1,b.z],[b.x,b.z+1],[b.x,b.z-1]]){
    const k=x+','+z,t=remaining.get(k);
    if(t){remaining.delete(k);group.push(t)}
   }
  }
  groups.push(group);
 }
 return groups;
}
// Include blueprints in both the total and the capacity. Do not touch live posts or crops.
function plotOutlook(cells){
 const planned=buildings.filter(b=>b.type==='plot');
 const added=cells.filter(c=>c.ok);
 const groups=connectedPlots(planned.concat(added));
 const capacity=groups.reduce((sum,g)=>sum+plotJobs(g.length),0);
 const paused=groups.filter(g=>g.some(t=>t.active===false)).reduce((n,g)=>n+g.length,0);
 const count=planned.length+added.length;
 const crop=cropDefinitions.barley;
 const plannedYield=planned.filter(b=>!fieldGroup(b).some(t=>t.active===false)).reduce((n,b)=>n+fieldCropDefinition(b).yield,0);
 const yieldLabel=planned.length&&planned.some(b=>fieldCropDefinition(b).goods!=='rawGrain')?'食物':'原粮';
 // R10-B：春季生长系数为 0，整季播种积温相同，不再有“最晚播种”热积温惩罚。
 const sowLeft=seasonIndex===0?Math.max(0,FARM_SPRING_WINDOW-seasonTime):0;
 return {added:added.length,count,capacity,paused,groups:groups.length,yield:plannedYield+added.length*crop.yield,yieldLabel,sowLeft};
}
// A forecast about the first unsown bed of a new field, not a dispatch simulation.
// Omitting clearance, deliveries, travel and scheduler delays makes the
// happy, fully tooled sow time a floor, never a completion promise.
const PLOT_CONSTRUCTION_RATE=.3;
const BUILDING_CONSTRUCTION_RATE=.035;
function plotCalendarQuote({type='plot',work=null,placementBlocked=false,locationKnown=false,progress=0,cropId=DEFAULT_CROP_ID}={}){
 const season=farmSeasonLength(),springLeft=seasonIndex===0?Math.max(0,FARM_SPRING_WINDOW-seasonTime):0;
 const nextSpringIn=Math.max(0,(4-seasonIndex)*season-seasonTime);
 const crop=cropDefinitions[cropId]||cropDefinitions[DEFAULT_CROP_ID];
 const eligible=farmEstimateCandidates(null).filter(Boolean);
 const beds=farmBeds({type});
 const constructionMin=Math.max(0,1-progress)/(type==='plot'?PLOT_CONSTRUCTION_RATE:BUILDING_CONSTRUCTION_RATE);
 const sowMin=farmActionDuration(null,1,FARM_ACTION_SEC);
 const sowNow=eligible.length?Math.min(...eligible.map(v=>farmActionDuration(v))):null;
 let firstMatureFromSpring=Infinity;
 for(let i=0;i<4;i++){
  const offset=farmMaturityOffsetSec(crop,i,season);
  if(Number.isFinite(offset)){firstMatureFromSpring=i*season+offset;break;}
 }
 const harvestOffset=farmMaturityOffsetSec(crop,2,season);
 const harvestWindow=farmHarvestWindowSec(crop,2,season);
 const round=n=>Number.isFinite(n)?Math.round(n*1000)/1000:null;
 let status='possibleNotGuaranteed';
 if(placementBlocked)status='blocked';
 else if(seasonIndex!==0)status='springClosed';
 else if(constructionMin+sowMin>=springLeft-1e-9)status='tooLateEvenInBestCase';
 else if(!eligible.length||!harvestWindow||work?.paused)status='unknown';
 const next=seasonIndex!==0||status==='tooLateEvenInBestCase';
 return {status,type,beds,crop:cropDefinitions[cropId]?cropId:DEFAULT_CROP_ID,year,
  springSecondsRemaining:round(springLeft),
  nextSpring:{year:year+1,startsInSeconds:round(nextSpringIn)},
  timing:{constructionWorkMinimumSeconds:round(constructionMin),
   sowWorkMinimumSeconds:round(sowMin),sowWorkWithFastestCurrentWorkerSeconds:round(sowNow),
   harvestWorkMinimumSeconds:round(sowMin),eligibleWorkers:eligible.length,
   allBedsSowWorkMinimumPersonSeconds:round(sowMin*beds),
   allBedsHarvestWorkMinimumPersonSeconds:round(sowMin*beds),
   allBedsSowWorkAtCurrentFastestSpeedPersonSeconds:sowNow==null?null:round(sowNow*beds),
   allBedsGuaranteed:false,
   sowFinishLowerBoundFromNowSeconds:round(constructionMin+sowMin),
   springWorkSlackAtCurrentSpeedSeconds:springLeft>0&&sowNow!=null?round(springLeft-constructionMin-sowNow):null,
   estimatedReadyInSeconds:null,
   excludes:['clearance','materialDelivery','travel','dispatch']},
  site:{locationKnown,phase:work?.phase??null,paused:work?.paused??null,clearing:work?.clearing??null,materials:work?.materials??null},
  earliestPossibleHarvestInSeconds:round(!placementBlocked?(next?nextSpringIn:0)+firstMatureFromSpring+sowMin-(next?0:seasonTime):Infinity),
  harvestWindow:{year:year+(next?1:0),opensInSeconds:round(!placementBlocked&&harvestWindow>0?(next?nextSpringIn:0)+2*season+harvestOffset-(next?0:seasonTime):Infinity),
   windowSeconds:round(harvestWindow),guaranteed:false}};
}
function plotOutlookText(f){
 const timing=f.sowLeft>5?'约 '+Math.floor(f.sowLeft)+' 秒内要播完，还要留抢收时间':'新田按来春播种规划';
 return '全村 '+f.count+' 格 · 至多 '+f.capacity+' 岗'+(f.paused?' · '+f.paused+' 格暂停':'')+' · 满收 '+f.yield+' '+(f.yieldLabel||'原粮')+'。'+timing;
}
function rebuildPlots(savedPlots=null){
 // Snapshot existing regional plans before graph changes:
 // merge = pause if any paused, strongest priority, manual posts add up;
 // split = planted fragments take priority and fill up first, then larger/first fragments;
 // total configured posts never exceed the old limit or the new-capacity sum.
 const oldGroups=[],oldSeen=new Set();
 for(const b of buildings){
  if(b.type!=='plot'||b.progress<1||!b.region||oldSeen.has(b.region))continue;
  oldSeen.add(b.region);
  const soilHead=b.region[0]||b;
  oldGroups.push({members:new Set(b.region),active:b.active!==false,priority:b.priority||1,manual:!!b.manual,staffLimit:b.staffLimit??maxJobs(b),
   soilState:soilHead.soilState===FIELD_SOIL_FERTILE?FIELD_SOIL_FERTILE:FIELD_SOIL_NORMAL,soilYear:Number.isFinite(Number(soilHead.soilYear))?Number(soilHead.soilYear):null});
 }
 const groups=connectedPlots(buildings.filter(b=>b.type==='plot'&&b.progress>=1));
 for(const group of groups)for(const t of group)Object.defineProperty(t,'region',{value:group,configurable:true});
 // 地力随田区迁移：合并取“有养地的最新年份”，拆分只把养地交给一个优先片段，避免拆田复制加成。
 // 读档/首次建组（没有旧 region）时从各格保存的镜像字段恢复。
 const soilByGroup=new Map();
 const plantedCount=g=>g.reduce((n,t)=>n+(t.sown||[]).filter(Boolean).length,0);
 for(const old of oldGroups){
  if(old.soilState!==FIELD_SOIL_FERTILE)continue;
  const parts=groups.filter(g=>g.some(t=>old.members.has(t)));
  if(!parts.length)continue;
  const target=parts.slice().sort((a,c)=>plantedCount(c)-plantedCount(a)||c.length-a.length||groups.indexOf(a)-groups.indexOf(c))[0];
  const prev=soilByGroup.get(target);
  if(!prev||Number(old.soilYear??-Infinity)>Number(prev.soilYear??-Infinity))soilByGroup.set(target,{soilYear:old.soilYear});
 }
 if(!oldGroups.length){
  for(const group of groups){
   let best=null;
   for(const t of group)if(t.soilState===FIELD_SOIL_FERTILE){
    const y=Number.isFinite(Number(t.soilYear))?Number(t.soilYear):null;
    if(!best||Number(y??-Infinity)>Number(best.soilYear??-Infinity))best={soilYear:y};
   }
   if(best)soilByGroup.set(group,best);
  }
 }
 const inherited=new Map(groups.map(g=>[g,[]]));
 for(const old of oldGroups){
  const parts=groups.filter(g=>g.some(t=>old.members.has(t)));
  if(!parts.length)continue;
  const order=parts.map((g,i)=>({i,planted:g.filter(t=>t.sown?.[0]).length})).sort((a,b)=>b.planted-a.planted||parts[b.i].length-parts[a.i].length||a.i-b.i);
  const caps=parts.map(g=>maxJobs(g[0])),allocated=parts.map(()=>0);
  let left=Math.min(old.staffLimit,caps.reduce((n,v)=>n+v,0));
  for(const {i} of order){
   if(left<=0)break;
   const take=Math.min(left,caps[i]);
   allocated[i]=take;left-=take;
  }
  parts.forEach((g,i)=>inherited.get(g).push({active:old.active,priority:old.priority,manual:old.manual,staff:allocated[i]}));
 }
 for(const group of groups){
  const head=group[0],capacity=maxJobs(head),sources=inherited.get(group);
  const soil=soilByGroup.get(group);
  if(soil){head.soilState=FIELD_SOIL_FERTILE;if(soil.soilYear!=null)head.soilYear=soil.soilYear;else delete head.soilYear;}
  else{delete head.soilState;delete head.soilYear;}
  for(const t of group){if(t===head)continue;if(soil){t.soilState=FIELD_SOIL_FERTILE;if(soil.soilYear!=null)t.soilYear=soil.soilYear;else delete t.soilYear;}else{delete t.soilState;delete t.soilYear;}}
  if(sources.length){
   head.active=sources.every(s=>s.active);
   head.priority=Math.max(...sources.map(s=>s.priority));
   head.manual=sources.some(s=>s.manual);
   head.staffLimit=head.manual?Math.min(capacity,sources.reduce((n,s)=>n+s.staff,0)):capacity;
  }else{
   head.active=head.active!==false;
   head.priority=head.priority||1;
   head.manual=!!head.manual;
   // Native restore is not a merge/split or a scheduled labor-plan update. A
   // valid shared cap may temporarily differ from maxJobs (season transition,
   // timer phase, manual plan). Preserve the already committed group plan;
   // incomplete or inconsistent legacy fields retain the original fallback.
   const saved=savedPlots?.get(head.id);
   const valid=saved&&typeof saved.manual==='boolean'&&Number.isInteger(saved.staffLimit)&&
    saved.staffLimit>=(saved.manual?0:FARM_MIN_POSTS)&&saved.staffLimit<=farmGroupBeds(head)&&
    group.every(t=>{const row=savedPlots.get(t.id);return row?.manual===saved.manual&&row.staffLimit===saved.staffLimit});
   head.staffLimit=valid?saved.staffLimit:head.manual?Math.min(capacity,Math.max(0,head.staffLimit??0)):capacity;
  }
  sharePlan(head);
 }
 // loadOnce restores villagers' saved posts against the new groups in phase 3;
 // do not reconcile or interrupt workers against obsolete object references.
 if(!savedPlots)reconcileFarmCrews();
}
// Expand saved fields before creating any meshes. Unfinished sites keep their construction state.
function migrateField(b){
 if(b.type!=='farm'||b.progress<1)return [b];
 const angle=(b.rot||0)*Math.PI/2;
 return footprintCells('farm',b.x,b.z,b.rot||0).map((c,idx)=>{
  const dx=c.wx+.5-b.x,dz=c.wz+.5-b.z;
  const row=Math.round(dx*Math.sin(angle)+dz*Math.cos(angle));
  const bed=row&&Math.abs(dx)+Math.abs(dz)===1?(row>0?1:0):null;
  // 旧 farm 的 ID 只能留给第一格；其余格在读档预验证阶段由 ensureUniqueBuildingIds 分配新 ID。
  const materialShare=total=>{const n=Math.max(0,Number(total)||0);return Math.floor(n/9)+Math.min(1,Math.max(0,n%9-idx))};
  const paid={materialsRequired:materialShare(b.materialsRequired),materialsDelivered:materialShare(b.materialsDelivered),materialsInTransit:materialShare(b.materialsInTransit),clearedWood:materialShare(b.clearedWood),clearedStone:materialShare(b.clearedStone)};
  return {...b,...paid,...(idx?{id:undefined}:{}),type:'plot',x:c.wx+.5,z:c.wz+.5,rot:0,manual:b.manual??(b.staffLimit<2),sown:[b.sown?.[bed]??null],sownYears:[b.sownYears?.[bed]??null]};
 });
}
