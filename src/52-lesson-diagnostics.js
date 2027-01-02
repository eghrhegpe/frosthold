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
  if(walkable(t.x+dx,t.z+dz)&&!cells.includes(grid[(t.z+dz)*GRID_W+t.x+dx]))
   ends.push({x:t.wx+dx,z:t.wz+dz});
 }
 let route=null;
 for(const k of depotGeometry().ring){
  const t=grid[k];
  if(cells.includes(t)||!walkable(t.x,t.z))continue;
  const ap=reachableApproach({x:t.wx,z:t.wz},ends);
  if(ap&&(!route||ap.pathCost<route.pathCost))route=ap;
 }
 lastMillRoute={key,route};
 return route;
}
function lessonRouteText(route){
 return route?'中央堆场到水磨单程约 '+(route.path.length-1)+' 格。送原粮去磨、运面粉回仓都要走。':'中央堆场外围没有通路，建议另选位置。';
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
 return {mill:lessonMillReport(),pop:y.pop,food:y.food,grain:y.grain,outside:y.outside,raw:total('raw'),hand:total('hand'),water:total('water'),bread:total('bread'),
  forest:total('forest'),dry:total('dry'),cold:total('cold'),paid:total('paid'),lost:total('lost'),
  stable:lesson.stable,tools:deliveries.tools||0,bestWater:lesson.bestWater,lastRaw:y.raw,minPop:y.minPop,
  lastCold:y.cold,lastDry:y.dry};
}
function lessonVerdict(s){
 if(s.lastCold>0)return '最后一冬断了柴。冬前检查劈柴场、木材供应和住宅保温。';
 if(s.lastDry>0&&s.grain>=24)return '第五年断过粮，年末仍有原粮库存。原粮可直接食用，先查搬运为何没把口粮送进堆场或粮仓，再考虑扩田。';
 if(s.lastDry>0)return '最后一年粮食断供。检查农田、采集/狩猎和林地是否被砍光，再考虑扩张。';
 if(s.minPop<14)return '第五年人口曾低于 14 人。先补齐住房、口粮、健康与工具。';
 if(s.grain>=s.pop*6&&s.food<s.pop*FARM_SEASON_SECONDS*GRAIN_PROCESS.rationRateOther)return '原粮很多，即食口粮却撑不满一个秋天。原粮可直接食用，先查搬运是否及时，以及有多少原粮/面粉占在加工链上。';
 if(s.pop<20)return '聚落立足了。继续改善住房、健康与食物供给，观察能否自然增长到 20 人。';
 return '聚落稳稳立足，而且自然增长到了 20 人以上。继续经营，看看能否撑过更多冬天。';
}
// Read-only projections. Never count a sack twice, including reserved deliveries.
function lessonFlow(){
 const f={field:0,store:totalGrain(),supply:0,inside:0,flourGround:0,finished:0,milled:0,edible:resources.food,waiting:0,oldest:0};
 for(const b of buildings)if(b.type==='mill')f.inside+=b.millGrain||0;
 for(const l of groundLots)if(l.foodKind){
  if(l.kind==='flour'||l.foodKind==='flour'){f.flourGround+=l.amount;f.milled+=l.amount;}
  else if(l.kind==='rawGrain')f[l.mill?'supply':'field']+=l.amount;
  else f.finished+=l.amount;
  if(!l.worker){f.waiting+=l.amount;f.oldest=Math.max(f.oldest,gameTime-l.since)}
 }
 return f;
}
// A planning ceiling only. Never add this crop estimate to available meals.
function lessonAcreage(pop=villagers.length){
 const plots=buildings.filter(b=>b.type==='plot'&&b.active!==false);
 const ready=plots.filter(b=>b.progress>=1).length;
 const need=pop*GRAIN_PROCESS.annualFoodPerPop;
 const minimum=Math.ceil(need/cropDefinitions.barley.yield);
 return {ready,queued:plots.length-ready,need,minimum,harvest:ready*cropDefinitions.barley.yield,short:Math.max(0,minimum-plots.length)};
}
// Walk across seasons. Stop at the earlier of the requested date and stockout.
function foodHorizon(seconds=Infinity,food=resources.food,pop=villagers.length){
 let left=Math.max(0,FARM_SEASON_SECONDS-seasonTime),season=seasonIndex,elapsed=0,cost=0;
 if(!pop)return {seconds,cost};
 while(elapsed<seconds-1e-8){
  const rate=pop*(season===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
  const span=Math.min(seconds-elapsed,left);
  if(food-cost<=span*rate+1e-8)return {seconds:elapsed+Math.max(0,food-cost)/rate,cost:food};
  elapsed+=span;cost+=span*rate;
  season=(season+1)%4;left=FARM_SEASON_SECONDS;
 }
 return {seconds:elapsed,cost};
}
function foodCoverageText(h=foodHorizon(),pop=villagers.length){return !pop?'无人消耗':h.seconds<FARM_SEASON_SECONDS?'不足 1 季':(h.seconds/FARM_SEASON_SECONDS).toFixed(1)+' 季';}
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
function lessonSettlement(n=0){
 const delay=60-seasonTime;
 return {delay,expense:0,min:Math.max(12,villagers.length*FARM_SEASON_SECONDS*GRAIN_PROCESS.rationRateOther),gap:Math.max(0,villagers.length*FARM_SEASON_SECONDS*GRAIN_PROCESS.rationRateOther-resources.food)};
}
function tutorialMillStalled(){
 return activeBakeryExists()&&millableGrain()>=2&&flourCommitted()<flourBufferTarget()&&
  !workingMills().length&&!villagers.some(v=>v.job?.type==='hall'||v.job?.type==='mill');
}
// 教程诊断状态独立于挑战账本；只由界面/提示读取，不参与世界步进。
function lessonWatch(){
 const stalled=tutorialMillStalled();
 if(!stalled)tutorialState.stallSince=null;
 else tutorialState.stallSince??=gameTime;
}
function lessonAdviceProjection(f=lessonFlow(),c=lessonCropEta()){
 const seconds=foodHorizon().seconds;
 // 共享瓶颈（src/33-build-advice.js）：免费营地、春播窗口与 HUD 发展建议同一份判断；
 // 这里只把同一条瓶颈的可执行行动改写成诊断文本，不再自己判断资源。
 const bott=typeof buildSeqAdvice==='function'?buildSeqAdvice():null;
 const project=(text,linked=false)=>({text,linked,decision:bott});
 if(bott&&bott.id==='free-camp')return project(['从零开始：先建营地',bott.reason,'danger'],true);
 // 春播窗标题只挂在瓶颈对象本身就是春播行动（建耕地/等待播种）时：标题与动作出自同一决策
 // 对象（audit 2027-01-02）。其余瓶颈用自己的行动标题，倒计时降级为附注，不再张冠李戴。
 if(bott&&bott.goal==='spring_sowing'&&bott.springLeft>0&&String(bott.hint||'').startsWith('春播剩')){
  const tail=bott.shortage?` 现在${bott.shortage}；${bott.prerequisite}`:'';
  return project(['春播窗口',`${bott.hint}。${bott.id&&bott.id.startsWith('spring-plot')?bott.reason+'。':''}${tail}`,bott.springLeft<=30?'danger':'warn'],true);
 }
 // 春播已无法赶上：明确宣告错过，并给出真实可执行的下一项建议，不再保留过期的抢种文案。
 if(bott&&String(bott.hint||'').startsWith('今年春播窗口已错过')){
  const act=bott.type?`${bott.phase==='prepare'?'先筹备':'当前建议'}：${buildingDefs[bott.type].label}`:(bott.title?`当前建议：${bott.title}`:'');
  const h=String(bott.hint||'').replace(/。$/,'');
  return project(['今年春播已错过',`${h}。${act}${act?'。':''}`,'warn']);
 }
 // 春播窗仍开着/在途，但当前第一瓶颈是别的行动：标题跟随真实动作，倒计时作为附注保留。
 if(bott&&bott.springLeft>0&&String(bott.hint||'').startsWith('春播剩')){
  const label=bott.type?buildingDefs[bott.type].label:(bott.title||'等待施工');
  const base=bott.type?(bott.phase==='build'?`建${label}`:bott.phase==='prepare'?`筹备：${label}`:label):(bott.title||'等待施工');
  const tail=bott.shortage?` 现在${bott.shortage}；${bott.prerequisite}`:'';
  return project([base,`${bott.hint}。${bott.reason||''}${tail}`,bott.springLeft<=30?'danger':'warn'],true);
 }
 if(f.edible<=1e-7)return project(['断粮了','先抢运即食口粮。林边采集能绕过加工链。','danger']);
 if(f.oldest>=15){
  const full=groundLots.some(l=>!l.worker&&l.foodKind&&!l.mill&&gameTime-l.since>=15&&!storageCanStoreLot(l));
  if(full)return project(['仓位不够','即食口粮和面粉都在等仓容；先吃原粮/面包，必要时增建粮仓或仓库。','danger']);
  return project(['有粮等人搬','有 '+Math.floor(f.waiting)+' 粮或面粉待取，最久已等 '+Math.floor(f.oldest)+' 秒。先调人搬运，检查道路。','warn']);
 }
 if(c.ripe&&seasonIndex===2&&seasonTime>=60)return project(['霜冻前抢收',c.ripe+' 畦已熟。暂停新工地，入冬未收的作物会损失。','warn']);
 if(tutorialMillStalled())return project(['面包房缺面粉','检查水磨或议事厅手磨是否有人/通路；面粉不可直接吃，烤成面包才净增口粮。','warn']);
 if(seasonIndex>=2&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood+pendingGoods('firewood')))<lessonFuelTarget()-4)
  return project(['过冬还缺柴',`给劈柴场留人和木材。每批 ${buildingDefs.woodcutter.recipe.inputs.wood} 木换 ${buildingDefs.woodcutter.recipe.outputs.firewood} 柴，送达后可用。`,'warn']);
 if(seconds<90&&c.eta>seconds&&f.store+f.supply+f.inside+f.field+f.finished<2)
  return project(['下顿饭等不到麦熟','先抢运即食口粮；保住林边的成树，下一次春播再扩田。','danger']);
 const land=lessonAcreage();
 if(land.short&&seasonIndex>=2&&f.store+f.supply+f.inside<12&&seconds<180)
  return project(['收成养不满全村','只靠小麦养 '+villagers.length+' 人，来春至少还要 '+land.short+' 格田。先留林地采食，下一次春播再补田。','warn']);
 if(f.finished>=2)return project(['即食成品还在路上','已有 '+f.finished.toFixed(1)+' 即食口粮待入库，送到才够吃。','ok']);
 if(activeBakeryExists()){
  if(f.flourGround>0)return project(['面粉待运','面粉不能直接吃，还会占仓容；送进面包房烤成面包才变成即食口粮。','ok']);
  if(f.supply+f.inside>0)return project(['水磨正在磨粉','面粉不可直接吃；接下来还要有人把它送进面包房。','ok']);
  if(buildings.some(b=>b.type==='mill'&&b.progress<1))return project(['等水磨完工','原粮可以直接吃；水磨建成后再把富余原粮磨成面粉喂给面包房。','ok']);
  if(f.store>=2)return project(['原粮可直接吃','有余粮时：水磨磨粉，面包房 2 面粉 + 1 木柴 → 3 面包，是净增口粮的可选链。','ok']);
 }else if(buildings.some(b=>b.type==='mill'&&b.progress>=1)){
  return project(['有磨坊但还没有启用面包房','面粉不能直接吃；建好并启用面包房，才能把面粉烤成面包。','ok']);
 }
 if(c.ripe)return project(['麦熟了','先收，再搬到仓里。原粮入库即可直接吃，不必等磨制。','ok']);
 if(c.growing)return project(['麦子正在长','最早成熟后还要收割和搬运；原粮入库即可食用。','ok']);
 if(f.store>=2)return project(['原粮已到仓','原粮入库即可直接食用；有余粮再考虑水磨 + 面包房加工链。','ok']);
 return project(['先看口粮够吃多久','春播、秋收。第一次收成之前，靠存粮和林边采集。','ok']);
}

// Existing lesson UI reads the original three display fields; decision-aware consumers
// use the same projection instead of computing a second build decision.
function lessonAdvice(f=lessonFlow(),c=lessonCropEta()){return lessonAdviceProjection(f,c).text;}
