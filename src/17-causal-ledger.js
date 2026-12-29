// ===== P0-1a：只读因果事件账本（resources.eventLog，环形 100 条）=====
// 契约来源：docs/frosthold-vs-banished-analysis.md §10 P0-1a / _worktrees/causal-winter/_analysis/feature-causal-winter.md
//   只记录、不改任何数值/rnd()/golden 轨迹；账本挂在 resources.eventLog 上，随 save()/load() 自动落盘，
//   旧存档缺字段由 p2.afterLoad 回填空数组。落盘结构可被脚本/测试读取（见 tests/scenarios/s24_first_year.py）。
//   记录的是「边沿」而不是每 tick：同一状态持续时只记第一条，恢复后再次触发才记第二条。
//   事件类型：winter_start / food_short / food_empty / food_low /
//             firewood_empty_winter / health_critical / villager_grew / villager_left / raid_breach
//   实现方式：本文件排在 13（p2.food）、15（p2.wellbeing）之后，包装它们的入口来观察：
//     p2.food.consume(amt, reason)     reason: 'daily' | 'growth' | 'raid'（省略时按 'daily' 处理，兼容旧调用）
//     p2.wellbeingStep / p2.wellbeing.declineStep
//   50-world-step.js 的三处 consume 调用已带上 reason（行为与数值不变，仅多传一个标签）。
//   事件字段：{id, t, year, season, type, cause, pop, food, firewood, health, happiness, amount?}
const P2_LEDGER_MAX=100;
const P2_LEDGER_LOW_FOOD=20;           // 与总览「存粮告急」、人口增长门槛 20 一致
const P2_LEDGER_SEASONS=['春','夏','秋','冬'];
const P2_LEDGER_LABELS={
  winter_start:'入冬',food_short:'口粮不足',food_empty:'断粮',food_low:'存粮告急',
  firewood_empty_winter:'冬季断柴',health_critical:'健康告急',
  villager_grew:'新居民',villager_left:'居民离开',raid_breach:'狼群破门',
  // 19-almanac.js 也会做一次相同的 Object.assign；这里兜底，保证账本独立加载时文案完整。
  frost_warning:'早霜预警',merchant_offer:'行商来访',
  merchant_trade:'行商换货',merchant_decline:'婉拒行商',
};
const P2_LEDGER_COST_NAMES={leather:'皮革',tools:'工具'};

// 新开局立即补 []，并在 load() 用存档整体替换 resources 后由 p2.ensureResource 再补一次；
// 旧实现的顶层三元判断与 afterLoad 里的 p2LedgerLog() 兜底收敛到这一处。
p2.ensureResource('eventLog',()=>[],Array.isArray);
function p2LedgerLog(){if(!Array.isArray(resources.eventLog))resources.eventLog=[];return resources.eventLog}
function p2LedgerPush(type,cause,extra){
  const arr=p2LedgerLog(),last=arr[arr.length-1];
  const ev={id:(last&&Number.isFinite(last.id)?last.id:0)+1,t:Math.round(gameTime*100)/100,
    year:year,season:seasonIndex,type:type,cause:cause||type,pop:villagers.length,
    food:Math.round((resources.food||0)*10)/10,firewood:Math.round((resources.firewood??0)*10)/10,
    health:Math.round((resources.health??P2_WELLBEING_INIT)*10)/10,
    happiness:Math.round((resources.happiness??P2_WELLBEING_INIT)*10)/10};
  if(extra)Object.assign(ev,extra);
  arr.push(ev);
  while(arr.length>P2_LEDGER_MAX)arr.shift();
  return ev;
}
function p2LedgerText(ev){
  const label=P2_LEDGER_LABELS[ev.type]||ev.type,when=`第${ev.year}年${P2_LEDGER_SEASONS[ev.season]??'?'}`;
  const cause={daily:'日常消耗',growth:'新居民口粮',raid:'狼群破门',season_change:'季节切换',
    winter_no_firewood:'冬季断柴',health_low:'健康过低',wolf:'狼群破门',threshold:'跌破警戒线'}[ev.cause]||ev.cause||'';
  let extra='';
  if(ev.type==='winter_start')extra=`人口 ${ev.pop} · 口粮 ${Math.floor(ev.food)} · 木柴 ${Math.floor(ev.firewood)}`;
  else if(ev.type==='food_short')extra=`${cause} · 只扣到 ${ev.amount}（需要 ${ev.requested}）`;
  else if(ev.type==='food_empty')extra=`${cause} · 口粮扣到 0`;
  else if(ev.type==='food_low')extra=`口粮 ${ev.food}（低于 ${P2_LEDGER_LOW_FOOD}）`;
  else if(ev.type==='firewood_empty_winter')extra='木柴 0 · 冬季取暖中断';
  else if(ev.type==='health_critical')extra=`健康 ${ev.health}（≤25，持续 40 秒将减员）`;
  else if(ev.type==='villager_grew')extra=`人口 ${ev.pop} · 口粮 ${Math.floor(ev.food)}`;
  else if(ev.type==='villager_left')extra=`人口 ${ev.pop} · 健康 ${ev.health}`;
  else if(ev.type==='raid_breach')extra=`被抢走 ${ev.amount??12} 口粮`;
  // 19-almanac 的早霜/旅商事件。措辞避开实时横幅独有短语（如「畦作物仍在地里」），
  // 因为入冬后横幅摘除、账本历史行仍在，s25 会断言横幅文案已消失。
  else if(ev.type==='frost_warning')extra=`秋末 ${ev.amount??0} 畦作物待收（约剩 ${ev.secondsLeft??0} 秒）`;
  else if(ev.type==='merchant_offer')extra=`${ev.amount??0} 项换货待决`;
  else if(ev.type==='merchant_trade'){
    const costName=P2_LEDGER_COST_NAMES[ev.costKey]||ev.costKey||'物资';
    extra=`${costName} -${ev.cost??0} · 口粮 +${ev.amount??0}`;
  }
  else if(ev.type==='merchant_decline')extra='婉拒行商，本季不再提示';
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
  const winter=seasonIndex===3,firewood=resources.firewood??0;
  if(winter&&firewood<=0){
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
  p2LedgerCold=seasonIndex===3&&(resources.firewood??0)<=0;
  p2LedgerSick=(resources.health??P2_WELLBEING_INIT)<=P2_HEALTH_DECLINE_MAX;
  p2LedgerPopTick=villagers.length;p2LedgerStepSeen=false;
});

// ── 4) 总览页「最近事件」行（插在「中央堆场」之后、其它附加行之前）── 最近 3 条，新的在前 ──
p2.pages.overviewLines.unshift(function(){
  const arr=p2LedgerLog();
  if(!arr.length)return '最近事件 · 暂无（入冬、断粮、断柴、减员、狼袭会自动记在这里）';
  return `最近事件 · ${arr.slice(-3).reverse().map(p2LedgerText).join(' ｜ ')}`;
});
