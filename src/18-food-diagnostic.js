// ===== Round 3 方向 E：口粮链条只读诊断（exp/r3-food-chain） =====
// 只派生展示，不改任何数值、rnd()、存档结构或消耗/加工逻辑。
// 背景：四品类（13-p2-food-types.js）除了经 15-p2-wellbeing.js 平均成营养满足率外，
// 没有偏好/腐败/加工差异；消耗按「当前存量最多的品类」扣（deductFoodTypes），
// 总览只能看到原始库存（13 的「食物构成」行）和一个聚合营养百分比（70-pages.js 健康卡），
// 玩家看不出：① 当前口粮还能撑多久；② 哪一品类拖低营养；③ 成品粮低但原粮积压时的加工/搬运瓶颈。
// 本文件在「食物构成」行之后追加一条纯派生诊断行（p2.pages.overviewLines），
// 不新增 .statCard、不改 goalState 芯片/卡点、不写 eventLog、不新增 resources 字段。
//
// 常量与 50-world-step.js 第 27 行的日常消耗保持镜像（季节长度 90s 见 50-world-step.js 第 14 行）：
//   每秒人均消耗：冬季 0.035，其余季节 0.018；新居民 +10（50 第 39 行）、狼袭 -12（50 第 42 行）
//   属于偶发支出，不计入「仅日常消耗」的可撑时间，避免把一次事件误算进稳态速率。
const FOOD_DIAG_RATE_SUMMER=0.018;
const FOOD_DIAG_RATE_WINTER=0.035;
const FOOD_DIAG_SEASON_SECONDS=90;
// 与 70-pages.js 低粮提示条、17-causal-ledger.js P2_LEDGER_LOW_FOOD、50 增长门槛一致（20）。
const FOOD_DIAG_LOW_FOOD=20;
// 每品类的来源提示（用于「最缺品类」建议）。产量口径见 13/14/16/49：
//   grain：农田收割得原粮（16 cropDefinitions.barley.goods='rawGrain', yield=6），经水磨/议事厅加工成口粮；
//   vegetable：采集小屋春/夏/冬（13 kindFor）；fruit：采集小屋秋季；protein：狩猎小屋（14）。
const FOOD_DIAG_SOURCE_HINT={
  grain:'谷物靠农田收割，原粮需水磨或议事厅加工',
  vegetable:'蔬菜靠采集小屋（春/夏/冬）',
  protein:'肉类靠狩猎小屋',
  fruit:'水果靠采集小屋（秋季）'
};

// 当前库存口径的人均覆盖（与 15-p2-wellbeing.js p2NutritionCoverage 同公式）。
// 单独包一层 typeof 防御：若文件拼接顺序变化或 p2.wellbeing 尚未就绪，返回零值而不是抛错。
function foodDiagCoverage(){
  const out={grain:0,vegetable:0,protein:0,fruit:0};
  try{
    if(typeof p2NutritionCoverage==='function'){
      const c=p2NutritionCoverage();
      for(const k of FOOD_KINDS)out[k]=Number.isFinite(c[k])?c[k]:0;
    }else{
      const ft=resources.foodTypes||{};
      const need=Math.max(1,villagers.length)*P2_NUTRITION_PER_CAPITA;
      for(const k of FOOD_KINDS)out[k]=clamp((ft[k]||0)/need,0,1);
    }
  }catch(e){/* 诊断永不阻断渲染 */}
  return out;
}

// 纯派生诊断对象。所有字段都来自当前世界状态，不缓存、不写存档。
function foodChainDiagnostic(){
  const pop=Math.max(1,villagers.length);
  const winter=seasonIndex===3;
  const rate=pop*(winter?FOOD_DIAG_RATE_WINTER:FOOD_DIAG_RATE_SUMMER);
  const food=Math.max(0,Number(resources.food)||0);
  const seconds=rate>1e-9?food/rate:Infinity;
  const coverage=foodDiagCoverage();

  // 平滑后的营养满足率（健康卡同款 EMA 口径）。targets() 内部会做一次幂等初始化，
  // 70-pages 渲染本身也已调用，不会改变数值。
  let nutritionPct=null;
  try{
    if(p2&&p2.wellbeing&&typeof p2.wellbeing.targets==='function'){
      nutritionPct=p2.wellbeing.targets().nutritionPct;
    }
  }catch(e){nutritionPct=null;}

  // 最缺品类：覆盖最低者；并列按 grain→vegetable→protein→fruit（与 13 deductFoodTypes 同序）。
  let weakestKey=FOOD_KINDS[0],weakestValue=coverage[FOOD_KINDS[0]];
  for(let i=1;i<FOOD_KINDS.length;i++){
    const k=FOOD_KINDS[i];
    if(coverage[k]<weakestValue){weakestValue=coverage[k];weakestKey=k;}
  }
  const missingKinds=FOOD_KINDS.filter(k=>(coverage[k]||0)<1e-9);

  // 原粮瓶颈：成品口粮已低于警戒线，却有未加工原粮（rawGrain 不进 resources.food，
  // 不能直接吃；见 35-hud.js grainStock/totalGrain、42-harvest.js finishLot 的 rawGrain 分支）。
  let rawGrain=0;
  try{rawGrain=typeof totalGrain==='function'?Math.max(0,totalGrain()):0;}catch(e){rawGrain=0;}
  const lowFinished=food<FOOD_DIAG_LOW_FOOD;
  const processingBacklog=lowFinished&&rawGrain>1e-6;

  // 运输/磨坊只读快照：让玩家分清“地里有原粮没搬”“水磨缺料”还是“成品积压”。
  let groundRawAmount=0,groundRawLots=0,rawInTransit=0;
  try{
    for(const l of groundLots||[]){
      if(l.kind!=='rawGrain')continue;
      if(l.worker?.carry)rawInTransit++;
      else{groundRawLots++;groundRawAmount+=Number(l.amount)||0;}
    }
  }catch(e){/* 诊断永不阻断渲染 */}
  let millTotal=0,millProcessing=0,millWaitingGrain=0,millWaitingWorker=0,millBlocked=0;
  try{
    for(const b of buildings||[]){
      if(b.type!=='mill'||b.progress!==1||b.active===false)continue;
      millTotal++;
      const w=(b.workers||[])[0];
      const waitingOut=typeof fieldLots==='function'?fieldLots(b).filter(l=>l.kind==='food'&&!l.worker).length:0;
      if(w&&w.state==='working')millProcessing++;
      else if((b.millGrain||0)<=0)millWaitingGrain++;
      else if(waitingOut>=2)millBlocked++;
      else millWaitingWorker++;
    }
  }catch(e){/* 诊断永不阻断渲染 */}

  return {
    pop,winter,rate,food,seconds,seasons:seconds/FOOD_DIAG_SEASON_SECONDS,
    coverage,nutritionPct,
    weakestKey,weakestValue,missingKinds,
    rawGrain,lowFinished,processingBacklog,
    groundRawAmount,groundRawLots,rawInTransit,
    millTotal,millProcessing,millWaitingGrain,millWaitingWorker,millBlocked,
    starving:food<=1e-9
  };
}

function foodDiagPct(v){return Math.round((Number(v)||0)*100)+'%';}

// 总览行文本。以「口粮诊断」开头，避免与 13 的「食物构成」、17 的「最近事件」、
// 70 的「当前目标」等前缀选择器冲突；不包含按钮，不会新增 .listCard/.statCard。
function foodChainDiagnosticLine(){
  const d=foodChainDiagnostic();
  const covText=`谷 ${foodDiagPct(d.coverage.grain)} / 蔬 ${foodDiagPct(d.coverage.vegetable)} / 蛋 ${foodDiagPct(d.coverage.protein)} / 果 ${foodDiagPct(d.coverage.fruit)}`;
  let head;
  if(d.starving){
    head='口粮诊断 · 已断粮：日常消耗无法满足，健康将持续下降（原粮需加工后才能食用）';
  }else{
    const secs=Math.round(d.seconds);
    const seasons=d.seasons.toFixed(1);
    head=`口粮诊断 · 按${d.winter?'冬季':'当前季节'}日常消耗 ${d.rate.toFixed(3)}/秒，现存 ${d.food.toFixed(1)} 约撑 ${secs} 秒（${seasons} 季；不含新居民/狼袭等一次性支出）`;
  }

  let weak;
  if(d.weakestValue>=1-1e-9){
    weak='四类人均存量均已达 0.5 份的覆盖线';
  }else{
    const label=FOOD_KIND_LABELS[d.weakestKey]||d.weakestKey;
    weak=`最缺${label} ${foodDiagPct(d.weakestValue)}（${FOOD_DIAG_SOURCE_HINT[d.weakestKey]||''}）`;
    if(d.missingKinds.length>1){
      const others=d.missingKinds.filter(k=>k!==d.weakestKey).map(k=>FOOD_KIND_LABELS[k]||k).join('、');
      if(others)weak+=`；同时为 0 的还有 ${others}`;
    }
  }

  let backlog='';
  if(d.processingBacklog){
    backlog=`；另有原粮 ${d.rawGrain.toFixed(1)} 尚未加工，若水磨/议事厅产能或搬运跟不上，成品粮会继续见底`;
  }else if(d.starving&&d.rawGrain>1e-6){
    backlog=`；仓内还有原粮 ${d.rawGrain.toFixed(1)}，需水磨/议事厅加工`;
  }

  let logistics='';
  if(d.groundRawLots>0||d.groundRawAmount>1e-6||d.rawInTransit>0){
    logistics+=`；地面待运原粮 ${d.groundRawLots} 批 ${d.groundRawAmount.toFixed(1)}（在运 ${d.rawInTransit} 批）→ 增加搬运或靠近粮仓修路`;
  }
  if(d.millTotal>0){
    logistics+=`；水磨 ${d.millTotal} 座：加工 ${d.millProcessing} / 等原粮 ${d.millWaitingGrain} / 等工人 ${d.millWaitingWorker}${d.millBlocked?` / 成品积压 ${d.millBlocked}`:''}`;
  }

  const nutrition=d.nutritionPct==null?'--':`${d.nutritionPct}%`;
  const body=`${head} · 平滑营养满足率 ${nutrition}（即时覆盖 ${covText}） · ${weak}${backlog}${logistics}`;
  const coverageAvg=Object.values(d.coverage).reduce((sum,v)=>sum+(Number(v)||0),0)/FOOD_KINDS.length;
  const coveragePct=d.nutritionPct==null?Math.round(coverageAvg*100):d.nutritionPct;
  const summary=d.starving?'口粮诊断 · 已断粮':`口粮诊断 · 覆盖率 ${coveragePct}%`;
  return overviewFoldHtml('food-diagnostic',summary,body);
}

// 注册到共享总览行（11-p2-hooks.js p2.pages.overviewLines）。
p2.pages.overviewLines.push(foodChainDiagnosticLine);

// 暴露给浏览器测试/独立实验脚本（p2 已在 11 定义、13 替换过 food 对象，这里只追加只读方法）。
if(p2.food){
  p2.food.diagnostic=foodChainDiagnostic;
  p2.food.diagnosticLine=foodChainDiagnosticLine;
}
