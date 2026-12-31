// ===== P0-1a：只读因果事件账本（resources.eventLog，环形 100 条）=====
// 契约来源：docs/frosthold-vs-banished-analysis.md §10 P0-1a / _worktrees/causal-winter/_analysis/feature-causal-winter.md
//   只记录、不改任何数值/rnd()/golden 轨迹；账本挂在 resources.eventLog 上，随 save()/load() 自动落盘，
//   旧存档缺字段由 p2.afterLoad 回填空数组。落盘结构可被脚本/测试读取（见 tests/scenarios/s24_first_year.py）。
//   记录的是「边沿」而不是每 tick：同一状态持续时只记第一条，恢复后再次触发才记第二条。
//   事件类型：winter_start / food_short / food_empty / food_low /
//             firewood_empty_winter / health_critical / villager_grew / villager_left / raid_breach
//             frost_warning / merchant_offer / merchant_trade / merchant_decline
//   实现方式：本文件排在 13（p2.food）、15（p2.wellbeing）之后，包装它们的入口来观察：
//     p2.food.consume(amt, reason)     reason: 'daily' | 'growth' | 'raid'（省略时按 'daily' 处理，兼容旧调用）
//     p2.wellbeingStep / p2.wellbeing.declineStep
//   50-world-step.js 的三处 consume 调用已带上 reason（行为与数值不变，仅多传一个标签）。
//   事件字段：{id, t, year, season, type, cause, pop, food, firewood, health, happiness, amount?}
const P2_LEDGER_MAX=100;
const P2_LEDGER_LOW_FOOD=20;           // 与总览「存粮告急」、人口增长门槛 20 一致
const P2_LEDGER_SEASONS=['春','夏','秋','冬'];
const P2_LEDGER_CAUSE_LABELS={
  daily:'日常消耗',growth:'新居民口粮',raid:'狼群破门',season_change:'季节切换',
  winter_no_firewood:'冬季断柴',health_low:'健康过低',wolf:'狼群破门',threshold:'跌破警戒线'
};
const P2_LEDGER_COST_NAMES={
  leather:'皮革',tools:'工具',wood:'木材',stone:'石料',food:'口粮',firewood:'木柴',
  clothes:'衣物',ore:'铁矿石',grain:'谷物'
};
// 每个事件类型的展示契约：label 为账本标题；detail(ev, ctx) 返回该行的可变明细。
// 19-almanac.js 的早霜/旅商文案也集中在这里，避免生产者只补 label、明细仍为空。
const P2_LEDGER_TYPES={
  winter_start:{label:'入冬',detail:ev=>`人口 ${ev.pop} · 口粮 ${Math.floor(ev.food)} · 木柴 ${Math.floor(ev.firewood)}`},
  food_short:{label:'口粮不足',detail:ev=>`${p2LedgerCauseLabel(ev.cause)} · 只扣到 ${ev.amount}（需要 ${ev.requested}）`},
  food_empty:{label:'断粮',detail:ev=>`${p2LedgerCauseLabel(ev.cause)} · 口粮扣到 0`},
  food_low:{label:'存粮告急',detail:ev=>`口粮 ${ev.food}（低于 ${P2_LEDGER_LOW_FOOD}）`},
  firewood_empty_winter:{label:'冬季断柴',detail:()=>'木柴 0 · 冬季取暖中断'},
  health_critical:{label:'健康告急',detail:ev=>`健康 ${ev.health}（≤25，持续 40 秒将减员）`},
  villager_grew:{label:'新居民',detail:ev=>`人口 ${ev.pop} · 口粮 ${Math.floor(ev.food)}`},
  villager_left:{label:'居民离开',detail:ev=>`人口 ${ev.pop} · 健康 ${ev.health}`},
  raid_breach:{label:'狼群破门',detail:ev=>`被抢走 ${ev.amount??12} 口粮`},
  // 措辞避开实时横幅独有短语（如「畦作物仍在地里」），因为入冬后横幅摘除、账本历史行仍在，
  // s25.2c 会断言横幅文案已消失。
  frost_warning:{label:'早霜预警',detail:ev=>`秋末 ${ev.amount??0} 畦作物待收（约剩 ${ev.secondsLeft??0} 秒）`},
  merchant_offer:{label:'行商来访',detail:ev=>ev.station?`贸易站商队带来 ${ev.amount??0} 项报价`:`${ev.amount??0} 项换货待决`},
  merchant_trade:{label:'行商换货',detail:ev=>{
    const costName=p2LedgerCostName(ev.costKey);
    const gainName=ev.gainKey?p2LedgerCostName(ev.gainKey):'口粮';
    const gain=ev.gain??ev.amount??0;
    const batches=Number(ev.batches)>1?`（${ev.batches} 批）`:'';
    if(ev.gainKey&&ev.gainKey!=='food')return `${costName} -${ev.cost??0} · ${gainName} +${gain}${batches}`;
    return `${costName} -${ev.cost??0} · 口粮 +${gain}${batches}`;
  }},
  merchant_decline:{label:'婉拒行商',detail:ev=>ev.station?'商队离开贸易站':'婉拒行商，本季不再提示'}
};
// 兼容旧全局名；新代码使用 p2.ledgerTypes / p2.ledgerTypeLabel。注册新类型时同步维护此映射。
const P2_LEDGER_LABELS={};
for(const [type,spec] of Object.entries(P2_LEDGER_TYPES))P2_LEDGER_LABELS[type]=spec.label;

function p2LedgerCauseLabel(cause){return P2_LEDGER_CAUSE_LABELS[cause]||cause||'';}
function p2LedgerCostName(costKey){return P2_LEDGER_COST_NAMES[costKey]||costKey||'物资';}
function p2LedgerTypeLabel(type){
  const spec=P2_LEDGER_TYPES[type];
  return (spec&&spec.label)||type||'';
}
function p2LedgerDetail(ev){
  if(!ev||typeof ev!=='object')return '';
  const spec=P2_LEDGER_TYPES[ev.type];
  try{
    if(spec){
      if(typeof spec.detail==='function'){
        const out=spec.detail(ev,{cause:p2LedgerCauseLabel,costName:p2LedgerCostName});
        if(out!==undefined&&out!==null)return String(out);
      }else if(typeof spec.detail==='string'){
        return spec.detail;
      }
    }
    // 未知类型的可选结构化明细；没有时保持历史行为（空明细），label 仍回退为原始 type。
    if(typeof ev.detail==='string'&&ev.detail)return ev.detail;
    return '';
  }catch(err){
    if(typeof console!=='undefined')console.error('[p2.ledgerTypes] 明细渲染异常:',err);
    return typeof ev.detail==='string'?ev.detail:'';
  }
}
p2.ledgerTypes=P2_LEDGER_TYPES;
p2.ledgerCauses=P2_LEDGER_CAUSE_LABELS;
p2.ledgerCostNames=P2_LEDGER_COST_NAMES;
p2.ledgerLabels=P2_LEDGER_LABELS;
p2.ledgerTypeLabel=p2LedgerTypeLabel;
p2.ledgerDetail=p2LedgerDetail;
p2.ledgerPush=p2LedgerPush;
// 后续切片可用 p2.registerLedgerType('new_type',{label,detail,costNames,causeLabels}) 扩展目录。
p2.registerLedgerType=function(type,spec){
  if(typeof type!=='string'||!type)throw new TypeError('ledger type must be a non-empty string');
  const entry=P2_LEDGER_TYPES[type]||(P2_LEDGER_TYPES[type]={label:type,detail:''});
  if(spec&&typeof spec==='object'){
    if(spec.label)entry.label=String(spec.label);
    if(typeof spec.detail==='function'||typeof spec.detail==='string')entry.detail=spec.detail;
    if(spec.costNames&&typeof spec.costNames==='object')Object.assign(P2_LEDGER_COST_NAMES,spec.costNames);
    if(spec.causeLabels&&typeof spec.causeLabels==='object')Object.assign(P2_LEDGER_CAUSE_LABELS,spec.causeLabels);
  }
  P2_LEDGER_LABELS[type]=entry.label;
  return entry;
};

// 新开局立即补 []，并在 load() 用存档整体替换 resources 后由 p2.ensureResource 再补一次；
// 旧实现的顶层三元判断与 afterLoad 里的 p2LedgerLog() 兜底收敛到这一处。
p2.ensureResource('eventLog',()=>[],Array.isArray);
function p2LedgerLog(){if(!Array.isArray(resources.eventLog))resources.eventLog=[];return resources.eventLog}
function p2LedgerPush(type,cause,extra){
  const arr=p2LedgerLog(),last=arr[arr.length-1];
  // food_low 的明细固定写“低于 20”，事件口粮必须向下取到 0.1；
  // 四舍五入会把 19.95~19.99 记成 20，造成“口粮 20（低于 20）”的矛盾。
  const foodValue=type==='food_low'
    ?Math.floor((resources.food||0)*10)/10
    :Math.round((resources.food||0)*10)/10;
  const ev={id:(last&&Number.isFinite(last.id)?last.id:0)+1,t:Math.round(gameTime*100)/100,
    year:year,season:seasonIndex,type:type,cause:cause||type,pop:villagers.length,
    food:foodValue,firewood:Math.round((typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))*10)/10,
    health:Math.round((resources.health??P2_WELLBEING_INIT)*10)/10,
    happiness:Math.round((resources.happiness??P2_WELLBEING_INIT)*10)/10};
  if(extra)Object.assign(ev,extra);
  arr.push(ev);
  while(arr.length>P2_LEDGER_MAX)arr.shift();
  return ev;
}
function p2LedgerText(ev){
  const label=p2LedgerTypeLabel(ev&&ev.type);
  const when=`第${ev.year}年${P2_LEDGER_SEASONS[ev.season]??'?'}`;
  const extra=p2LedgerDetail(ev);
  return `${label} · ${when} · ${extra}`;
}

// ── 1) 耗粮入口：短耗/断粮/低粮边沿 + 狼群破门 ────────────────────────────────────────
const p2LedgerConsume=p2.food.consume.bind(p2.food);
let p2LedgerFoodShort=false;
p2.food.consume=function(amt,reason){
  const req=Number(amt)||0,before=resources.food||0,took=p2LedgerConsume(amt);
  const cause=reason||'daily';
  if(cause==='raid'){
    p2LedgerPush('raid_breach','wolf',{amount:Math.round(Math.max(0,took)*10)/10});
    if(before>=P2_LEDGER_LOW_FOOD&&(resources.food||0)<P2_LEDGER_LOW_FOOD)p2LedgerPush('food_low','threshold');
    return took;
  }
  if(req>0){
    if(took<req-1e-6){
      if(!p2LedgerFoodShort){
        p2LedgerFoodShort=true;
        p2LedgerPush(took<=1e-9?'food_empty':'food_short',cause,
          {amount:Math.round(Math.max(0,took)*100)/100,requested:Math.round(req*100)/100});
      }
    }else p2LedgerFoodShort=false;
  }
  if(before>=P2_LEDGER_LOW_FOOD&&(resources.food||0)<P2_LEDGER_LOW_FOOD)p2LedgerPush('food_low','threshold');
  return took;
};

// ── 2) 世界推进入口：季节/年切换、冬季断柴、健康临界、人口增减 ──────────────────────────
// 健康/幸福漂移（15）先经 p2.onStep 注册，本账本作为后注册观察者在同一 tick 其后执行，
// 顺序与旧实现「15 内层、17 外层」一致；不再保存/重包 p2.wellbeingStep。
const p2LedgerDeclineStep=p2.wellbeing.declineStep;
let p2LedgerYear=year,p2LedgerSeason=seasonIndex,p2LedgerCold=false,p2LedgerSick=false;
let p2LedgerPopTick=villagers.length,p2LedgerStepSeen=false;
p2.onStep(function(){
  p2LedgerStepSeen=true;
  if(year!==p2LedgerYear||seasonIndex!==p2LedgerSeason){
    p2LedgerYear=year;p2LedgerSeason=seasonIndex;
    if(seasonIndex===3)p2LedgerPush('winter_start','season_change');
  }
  const winter=seasonIndex===3,firewood=typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0);
  if(winter&&firewood<=1e-8){
    if(!p2LedgerCold){p2LedgerCold=true;p2LedgerPush('firewood_empty_winter','winter_no_firewood')}
  }else p2LedgerCold=false;
  const health=resources.health??P2_WELLBEING_INIT;
  if(health<=P2_HEALTH_DECLINE_MAX){
    if(!p2LedgerSick){p2LedgerSick=true;p2LedgerPush('health_critical','health_low')}
  }else p2LedgerSick=false;
  p2LedgerPopTick=villagers.length;
});
p2.wellbeing.declineStep=function(dt){
  const before=villagers.length,out=p2LedgerDeclineStep.call(p2.wellbeing,dt),after=villagers.length;
  // 增长发生在 50 的两次调用之间（wellbeingStep 之后、declineStep 之前），所以用「本次 tick 起始人口」对比
  if(p2LedgerStepSeen&&after>p2LedgerPopTick)p2LedgerPush('villager_grew','growth',{amount:after-p2LedgerPopTick});
  if(after<before)p2LedgerPush('villager_left','health_low',{amount:before-after});
  p2LedgerPopTick=after;p2LedgerStepSeen=false;
  return out;
};

// ── 3) 读档回填：旧存档没有 eventLog 时补空数组（结构兼容），并把边沿状态对齐到当前世界 ──
p2.afterLoad.push(function(){
  // eventLog 数组的缺省/类型回填已由文件顶部 p2.ensureResource 注册的 afterLoad 完成（更早执行）。
  p2LedgerYear=year;p2LedgerSeason=seasonIndex;p2LedgerFoodShort=false;
  // 存档时已处于「冬季断柴 / 健康告急」的话，把边沿状态直接对齐，读档后第一个 tick 不重复记同一条
  p2LedgerCold=seasonIndex===3&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))<=1e-8;
  p2LedgerSick=(resources.health??P2_WELLBEING_INIT)<=P2_HEALTH_DECLINE_MAX;
  p2LedgerPopTick=villagers.length;p2LedgerStepSeen=false;
});

// ── 4) 总览页「最近事件」行（插在「中央堆场」之后、其它附加行之前）── 最近 3 条，新的在前 ──
p2.pages.overviewLines.unshift(function(){
  const arr=p2LedgerLog();
  if(!arr.length)return '最近事件 · 暂无（入冬、断粮、断柴、减员、狼袭会自动记在这里）';
  return `最近事件 · ${arr.slice(-3).reverse().map(p2LedgerText).join(' ｜ ')}`;
});
