// ===== Round 3 方向 E：口粮链条只读诊断（exp/r3-food-chain） =====
// 只派生展示，不改任何数值、rnd()、存档结构或消耗/加工逻辑。
// 背景：四品类（13-p2-food-types.js）除了经 15-p2-wellbeing.js 平均成营养满足率外，
// 没有偏好/腐败/加工差异；消耗按「当前存量最多的品类」扣（deductFoodTypes），
// 总览只能看到原始库存（13 的「食物构成」行）和一个聚合营养百分比（70-pages.js 健康卡），
// 玩家看不出：① 当前口粮还能撑多久；② 哪一品类拖低营养；③ 成品粮低但原粮积压时的加工/搬运瓶颈。
// 本文件在「食物构成」行之后追加一条纯派生诊断行（p2.pages.overviewLines），
// 不新增 .statCard、不改 goalState 芯片/卡点、不写 eventLog、不新增 resources 字段。
//
// 库存-only 日常消耗跨季积分与实际 GRAIN_PROCESS 同源；不计狼袭等偶发支出。
// 与 70-pages.js 低粮提示条、17-causal-ledger.js P2_LEDGER_LOW_FOOD、50 增长门槛一致（20）。
const FOOD_DIAG_LOW_FOOD=20;
// 每品类的来源提示（用于「最缺品类」建议）。产量口径见 13/14/16/49：
//   grain：农田收割得原粮（16 cropDefinitions.barley.goods='rawGrain', yield=8），可直接食用；也可经水磨/议事厅磨成面粉，再由面包房烘焙成面包；
//   vegetable：采集小屋春/夏/冬（13 kindFor）；fruit：采集小屋秋季；protein：狩猎小屋（14）。
const FOOD_DIAG_SOURCE_HINT={
  grain:'原粮靠农田收割，可直接食用；也可磨面粉做面包',
  vegetable:'蔬菜靠采集小屋（春/夏/冬）',
  protein:'肉类靠狩猎小屋',
  fruit:'水果靠采集小屋（秋季）'
};

// 当前库存口径的人均覆盖（与 15-p2-wellbeing.js p2NutritionCoverage 同公式）。
// 单独包一层 typeof 防御：若文件拼接顺序变化或 p2.wellbeing 尚未就绪，返回零值而不是抛错。
function foodDiagCoverage(){
  const keys=typeof P2_NUTRITION_KINDS!=='undefined'?P2_NUTRITION_KINDS:['grain','vegetable','protein','fruit'];
  const out={};
  for(const k of keys)out[k]=0;
  try{
    if(typeof p2NutritionCoverage==='function'){
      const c=p2NutritionCoverage();
      for(const k of keys)out[k]=Number.isFinite(c[k])?c[k]:0;
    }else{
      const ft=resources.foodTypes||{};
      const need=Math.max(1,villagers.length)*P2_NUTRITION_PER_CAPITA;
      for(const k of keys){
       const stock=k==='grain'?(Number(ft.grain)||0)+(Number(ft.bread)||0):(Number(ft[k])||0);
       out[k]=clamp(stock/need,0,1);
      }
    }
  }catch(e){/* 诊断永不阻断渲染 */}
  return out;
}

// 纯派生诊断对象。所有字段都来自当前世界状态，不缓存、不写存档。
function foodChainDiagnostic(){
  const pop=villagers.length;
  const winter=seasonIndex===3;
  const rate=pop*(winter?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
  const food=Math.max(0,Number(resources.food)||0);
  const seconds=foodHorizon(Infinity,food,pop).seconds;
  const coverage=foodDiagCoverage();

  // 平滑后的营养满足率（健康卡同款 EMA 口径）。targets() 内部会做一次幂等初始化，
  // 70-pages 渲染本身也已调用，不会改变数值。
  let nutritionPct=null;
  try{
    if(p2&&p2.wellbeing&&typeof p2.wellbeing.targets==='function'){
      nutritionPct=p2.wellbeing.targets().nutritionPct;
    }
  }catch(e){nutritionPct=null;}

  // 最缺品类：覆盖最低者；并列按 grain→vegetable→protein→fruit（营养四维，面包计入 grain 覆盖）。
  const covKeys=Object.keys(coverage);
  let weakestKey=covKeys[0],weakestValue=coverage[covKeys[0]];
  for(let i=1;i<covKeys.length;i++){
    const k=covKeys[i];
    if(coverage[k]<weakestValue){weakestValue=coverage[k];weakestKey=k;}
  }
  const missingKinds=covKeys.filter(k=>(coverage[k]||0)<1e-9);

  // 三层语义诊断：原粮可直接吃；面粉是不可直接食用的中间品，低口粮时提示可能卡在加工链。
  const grain=typeof totalGrain==='function'?Math.max(0,totalGrain()):0;
  const bread=Math.max(0,Number(resources.foodTypes?.bread)||0);
  const flour=Math.max(0,Number(resources.flour)||0);
  const lowFinished=food<FOOD_DIAG_LOW_FOOD;
  const flourBacklog=lowFinished&&flour>1e-6;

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
      const waitingOut=typeof fieldLots==='function'?fieldLots(b).filter(l=>(l.kind==='flour'||l.foodKind==='flour')&&!l.worker).length:0;
      if(w&&w.state==='working')millProcessing++;
      else if((b.millGrain||0)<=0)millWaitingGrain++;
      else if(waitingOut>=2)millBlocked++;
      else millWaitingWorker++;
    }
  }catch(e){/* 诊断永不阻断渲染 */}

  return {
    pop,winter,rate,food,seconds,seasons:seconds/FARM_SEASON_SECONDS,
    coverage,nutritionPct,
    weakestKey,weakestValue,missingKinds,
    grain,bread,flour,lowFinished,flourBacklog,
    groundRawAmount,groundRawLots,rawInTransit,
    millTotal,millProcessing,millWaitingGrain,millWaitingWorker,millBlocked,
    starving:pop>0&&food<=1e-9
  };
}

function foodDiagPct(v){return Math.round((Number(v)||0)*100)+'%';}

// 总览行文本。以「口粮诊断」开头，避免与 13 的「食物构成」、17 的「最近事件」、
// 70 的「当前目标」等前缀选择器冲突；不包含按钮，不会新增 .listCard/.statCard。
function foodChainDiagnosticLine(){
  const d=foodChainDiagnostic();
  const covText=`谷 ${foodDiagPct(d.coverage.grain)} / 蔬 ${foodDiagPct(d.coverage.vegetable)} / 蛋 ${foodDiagPct(d.coverage.protein)} / 果 ${foodDiagPct(d.coverage.fruit)}`;
  let head;
  if(d.pop===0){head='口粮诊断 · 当前无人，无日常口粮消耗';}else if(d.starving){
    head='口粮诊断 · 已断粮：日常消耗无法满足，健康将持续下降（原粮可直接食用；面粉需经面包房烘焙才能入口）';
  }else{
    const secs=Math.round(d.seconds);
    const seasons=foodCoverageText({seconds:d.seconds},d.pop);
    head=`口粮诊断 · 按当前与后续季节连续日常消耗（当前 ${d.rate.toFixed(3)}/秒），现存即食口粮 ${d.food.toFixed(1)}（原粮 ${d.grain.toFixed(1)} + 面包 ${d.bread.toFixed(1)} 等）约撑 ${secs} 秒（${seasons}；不含新居民/狼袭等一次性支出）`;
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
  if(d.flourBacklog){
    backlog=`；另有面粉 ${d.flour.toFixed(1)}（非即食中间品），需面包房+木柴烘焙成面包才算即食口粮`;
  }

  let logistics='';
  if(d.groundRawLots>0||d.groundRawAmount>1e-6||d.rawInTransit>0){
    logistics+=`；地面待运原粮 ${d.groundRawLots} 批 ${d.groundRawAmount.toFixed(1)}（在运 ${d.rawInTransit} 批）→ 增加搬运或靠近粮仓修路`;
  }
  if(d.millTotal>0){
    logistics+=`；水磨 ${d.millTotal} 座：加工 ${d.millProcessing} / 等原粮 ${d.millWaitingGrain} / 等工人 ${d.millWaitingWorker}${d.millBlocked?` / 成品积压 ${d.millBlocked}`:''}`;
  }

  const outlook=foodOutlook(),first=outlook.arrivals[0],arrival=first?`首批距成熟 ${Math.ceil(first.maturityEta)} 秒、距收割完成约 ${Math.ceil(first.harvestEta)} 秒、距预计入库约 ${Math.ceil(outlook.nextArrival)} 秒`:'暂无预计入库批次';
  const natural=naturalFoodTrend(outlook);
  const naturalText=natural.known?`；采集和捕鱼近 ${natural.windowSeconds} 秒实际入库 ${Number((natural.sources.gather.received+natural.sources.fisher.received).toFixed(2))} 粮，若近期交付速度维持，按本季剩余额度，未来 ${natural.horizonSeconds} 秒可再入库约 ${natural.estimatedNewDelivery} 粮（非保证，不预支下季配额）`:'；采渔入库样本不足，暂不预测';
  const projection=d.pop>0?`；农田估算（非保证）：${arrival}，${Math.ceil(outlook.horizon)} 秒内预计收粮 ${outlook.expectedEdible.toFixed(1)}，最低库存 ${outlook.minStock.toFixed(1)}；若没有任何新入库，同期日耗需 ${outlook.stockOnly.need.toFixed(1)}。未模拟逐人派工、收割吞吐与运输；不含未来采渔或偶发支出。`:'';
  const nutrition=d.nutritionPct==null?'--':`${d.nutritionPct}%`;
  const body=`${head} · 平滑营养满足率 ${nutrition}（即时覆盖 ${covText}） · ${weak}${backlog}${logistics}${projection}${naturalText}`;
  const coverageAvg=Object.values(d.coverage).reduce((sum,v)=>sum+(Number(v)||0),0)/Math.max(1,Object.keys(d.coverage).length);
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
