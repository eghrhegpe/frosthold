// ===== 确定性季节/年度事件簿（镇长公告）：秋末抢收预警 + 旅商待决换货 =====
// 契约来源：_analysis/feature-events-almanac.md（Q3 实现路径）。
// 与 17-causal-ledger 的分工：eventLog 是「已发生」的环形流水（100 条）；本文件的
// resources.almanac 是「去重键 + 当前待决公告」的持久状态（fired 表 / offer），
// 不依赖 eventLog 容量，也不把待决选择写进只记录历史的流水。
// 触发全部为纯条件（year/seasonIndex/seasonTime/gameTime/库存/建筑），不用 Math.random/rnd()；
// 自动触发只写状态与 eventLog，不扣资源、不改人口；资源变动只发生在玩家点击成交时。
// 挂载：p2.onStep 有序订阅（注册在 17 账本、17b 年度反馈之后；50-world-step.js:29 季节切换与耗粮之后），
//       p2.pages.overviewLines 动态插入总览公告行（无公告时不保留空 pageSection），
//       点击委托挂 document（data-almanac-action），不改 50/60/70。
// 读档：resources 整体入档（60-persistence-loop.js:2），p2.afterLoad 回填并清理过期 offer。

const ALMANAC_SEASON_LEN = 90;        // 与 50-world-step.js 季节长度一致
const ALMANAC_FROST_WARN_AT = 80;     // 秋季最后 10 秒（90-80）
const ALMANAC_MERCHANT_AT = 12;       // 秋初 12 秒后，旅商出现（每年轻一次）
const ALMANAC_MERCHANT_START_YEAR = 2;
const ALMANAC_LEATHER_COST = 2, ALMANAC_LEATHER_FOOD = 12;
const ALMANAC_TOOL_COST = 1, ALMANAC_TOOL_FOOD = 14;

function almanacEnsureState(){
  if(!resources.almanac || typeof resources.almanac!=='object') resources.almanac={};
  const a=resources.almanac;
  if(!a.fired || typeof a.fired!=='object') a.fired={};
  if(typeof a.nextId!=='number' || !Number.isFinite(a.nextId)) a.nextId=0;
  if(a.offer && typeof a.offer!=='object') a.offer=null;
  return a;
}
function almanacFiredKey(kind){ return `${kind}:${year}:${seasonIndex}`; }

// 只读统计：与 frostFields()（16-fields.js:64）同一口径——仍在地里、heat!=null 的作物。
// 不调用 frostFields()，因为它会把作物清空（霜冻结算），预警阶段不能提前破坏农田。
function almanacStandingCrops(){
  let n=0;
  for(const b of buildings){
    if(!isField(b)) continue;
    for(const c of b.sown||[]) if(c && c.heat!=null) n++;
  }
  return n;
}

// 预警窗口的纯派生判断：仅秋季最后 10 秒且确有未收作物。
function almanacActiveWarning(){
  if(seasonIndex!==2 || seasonTime<ALMANAC_FROST_WARN_AT) return null;
  const crops=almanacStandingCrops();
  if(crops<=0) return null;
  return {crops, left:Math.max(0,Math.ceil(ALMANAC_SEASON_LEN-seasonTime))};
}

function almanacPushLedger(type,cause,extra){
  try{
    if(typeof p2LedgerPush==='function') p2LedgerPush(type,cause,extra);
  }catch(e){ /* 账本不可用时不影响公告状态 */ }
}
// frost_warning / merchant_* 的 label 与明细统一由 17-causal-ledger 的 P2_LEDGER_TYPES 维护；
// 本文件只负责产生结构化事件字段（amount/secondsLeft/costKey/cost）与实时公告文案。

function almanacMakeMerchantOffer(){
  // R5 贸易站营业时，商队周期由 23-trade.js 的贸易站会话承接；默认无贸易站时本分支不触发。
  if(typeof p2TradeStationOpen==='function' && p2TradeStationOpen()) return null;
  const options=[];
  if((resources.leather||0)>=ALMANAC_LEATHER_COST){
    options.push({kind:'leather_food', costKey:'leather', cost:ALMANAC_LEATHER_COST, food:ALMANAC_LEATHER_FOOD,
      label:`${ALMANAC_LEATHER_COST} 皮革换 ${ALMANAC_LEATHER_FOOD} 口粮`});
  }
  if((resources.tools||0)>=ALMANAC_TOOL_COST){
    options.push({kind:'tools_food', costKey:'tools', cost:ALMANAC_TOOL_COST, food:ALMANAC_TOOL_FOOD,
      label:`${ALMANAC_TOOL_COST} 工具换 ${ALMANAC_TOOL_FOOD} 口粮`});
  }
  if(!options.length) return null;
  const a=almanacEnsureState();
  a.nextId+=1;
  return {id:a.nextId, kind:'merchant', year, season:seasonIndex, options};
}

// 每 tick 推进；作为最后注册的 step observer，在 17 账本边沿与 17b 年度反馈之后执行。
function almanacTick(){
  const a=almanacEnsureState();
  // 待决公告只在它出现的那个季节有效；换季（含入冬）后自动过期，过期=无效果、不补结算。
  if(a.offer && (a.offer.year!==year || a.offer.season!==seasonIndex)) a.offer=null;

  // 1) 早霜预警：秋季最后 10 秒、有未收作物、本季未记过。
  if(seasonIndex===2 && seasonTime>=ALMANAC_FROST_WARN_AT){
    const crops=almanacStandingCrops();
    const key=almanacFiredKey('frost');
    if(crops>0 && !a.fired[key]){
      a.fired[key]=Math.round(gameTime*100)/100;
      almanacPushLedger('frost_warning','early_frost',
        {amount:crops, secondsLeft:Math.max(0,Math.ceil(ALMANAC_SEASON_LEN-seasonTime))});
    }
  }

  // 2) 行商：第 2 年起秋初，每年最多一次；只生成待决公告，不自动成交。
  if(!a.offer && year>=ALMANAC_MERCHANT_START_YEAR && seasonIndex===2 &&
     seasonTime>=ALMANAC_MERCHANT_AT && !a.fired[`merchant:${year}`]){
    const offer=almanacMakeMerchantOffer();
    if(offer){
      a.offer=offer;
      a.fired[`merchant:${year}`]=Math.round(gameTime*100)/100;
      almanacPushLedger('merchant_offer','merchant',{amount:offer.options.length});
    }
  }
  almanacSyncLine();
}

p2.onStep(almanacTick);

// ── 总览公告行（无活跃公告时从 overviewLines 摘除，避免空 pageSection）──────────────────────
function almanacOptionAffordable(opt){
  return (resources[opt.costKey]||0)>=opt.cost &&
         (typeof foodCap==='function' ? foodCap()-resources.food : Infinity)>=opt.food-1e-6;
}
function almanacLineHtml(){
  const w=almanacActiveWarning();
  const o=resources.almanac && resources.almanac.offer;
  const stationOpen=typeof p2TradeStationOpen==='function' && p2TradeStationOpen();
  let html='';
  if(w){
    // 24-frost.js 的实验钩子（统一走 p2.frost 命名空间）：默认关闭时返回 null，沿用原文案。
    const frostApi=(typeof p2!=='undefined'&&p2&&p2.frost)?p2.frost:null;
    const frostText=(frostApi&&typeof frostApi.warningText==='function')
      ? frostApi.warningText(w) : null;
    html+=frostText||`早霜预警 · 还有约 ${w.left} 秒入冬，${w.crops} 畦作物仍在地里，抢收可避免霜冻损失。`;
    if(frostApi&&typeof frostApi.bannerActions==='function'){
      try{ html+=frostApi.bannerActions(w); }catch(e){ /* 实验横幅异常不影响年鉴主流程 */ }
    }
  }
  if(o && !stationOpen){
    const buttons=o.options.map((opt,i)=>{
      const ok=almanacOptionAffordable(opt);
      return `<button type="button" data-almanac-action="trade" data-almanac-opt="${i}"${ok?'':' disabled'}>${opt.label}</button>`;
    }).join('');
    html+=`<div class="listCard" style="flex-direction:column;align-items:stretch;gap:6px;margin-top:6px">
      <div style="display:flex;flex-direction:column;gap:2px">
        <b>行商来访 · 秋季换货</b>
        <small>商队愿用口粮换取皮革或工具；仅在你点击时成交，婉拒后本季不再出现。</small>
      </div>
      <div class="pageActions" style="grid-template-columns:1fr 1fr">
        ${buttons}
        <button type="button" data-almanac-action="decline" style="grid-column:1/-1">婉拒（本季不再提示）</button>
      </div>
    </div>`;
  }
  return html;
}
const almanacLineFn=function(){ return almanacLineHtml(); };
function almanacSyncLine(){
  if(!p2.pages || !Array.isArray(p2.pages.overviewLines)) return;
  const idx=p2.pages.overviewLines.indexOf(almanacLineFn);
  const stationOpen=typeof p2TradeStationOpen==='function' && p2TradeStationOpen();
  const hasLegacyOffer=!!(resources.almanac && resources.almanac.offer) && !stationOpen;
  const active=!!(almanacActiveWarning() || hasLegacyOffer);
  if(active && idx<0) p2.pages.overviewLines.unshift(almanacLineFn);
  if(!active && idx>=0) p2.pages.overviewLines.splice(idx,1);
}

// ── 玩家选择：点击才改资源；成交失败（粮仓满/库存不足）回滚并保留公告 ─────────────────────────
function almanacDecline(){
  const a=almanacEnsureState();
  if(!a.offer) return;
  almanacPushLedger('merchant_decline','merchant');
  a.offer=null;
  almanacSyncLine();
  if(typeof save==='function') save();
  if(typeof renderPage==='function') renderPage();
}
function almanacAccept(optIndex){
  const a=almanacEnsureState();
  const offer=a.offer;
  if(!offer) return;
  const opt=offer.options[Number(optIndex)];
  if(!opt) return;
  if((resources[opt.costKey]||0)<opt.cost){
    if(typeof message==='function') message('库存不足，无法完成这笔交易。');
    return;
  }
  if(typeof foodCap==='function' && foodCap()-resources.food<opt.food-1e-6){
    if(typeof message==='function') message('粮仓空间不足，无法接收更多口粮。');
    return;
  }
  // 先加粮；若受仓储/容量限制只入账一部分，按操作前快照原子恢复四个品类与各粮仓位置，避免扣了货却没给足粮。
  const foodTypesBefore=resources.foodTypes?{...resources.foodTypes}:null;
  const granaryStocksBefore=typeof granaries==='function'?granaries().map(b=>[b,b.foodStock||0]):[];
  const gained=(typeof p2.food.add==='function') ? p2.food.add('grain',opt.food) : 0;
  if(gained<opt.food-1e-6){
    if(foodTypesBefore)Object.assign(resources.foodTypes,foodTypesBefore);
    for(const [b,stock] of granaryStocksBefore)b.foodStock=stock;
    if(typeof message==='function') message('粮仓空间不足，交易未完成。');
    return;
  }
  resources[opt.costKey]=(resources[opt.costKey]||0)-opt.cost;
  almanacPushLedger('merchant_trade','merchant',
    {amount:opt.food, cost:opt.cost, costKey:opt.costKey});
  a.offer=null;
  almanacSyncLine();
  if(typeof save==='function') save();
  if(typeof renderPage==='function') renderPage();
}
if(typeof document!=='undefined' && document.addEventListener){
  document.addEventListener('click',function(ev){
    const btn=ev.target && ev.target.closest ? ev.target.closest('[data-almanac-action]') : null;
    if(!btn) return;
    const act=btn.dataset.almanacAction;
    if(act==='decline'){ ev.preventDefault(); almanacDecline(); }
    else if(act==='trade'){ ev.preventDefault(); almanacAccept(btn.dataset.almanacOpt); }
  });
}

// ── 读档迁移：旧档无 almanac 回填；过期 offer 清掉；不在读档时补记预警（避免 S24.6 流水漂移）──
p2.afterLoad.push(function(){
  const a=almanacEnsureState();
  if(a.offer && (a.offer.year!==year || a.offer.season!==seasonIndex)) a.offer=null;
  almanacSyncLine();
});

// 测试/场景只读入口（不暴露写操作给自动流程）。
p2.almanac={
  state:almanacEnsureState,
  standingCrops:almanacStandingCrops,
  activeWarning:almanacActiveWarning,
  currentOffer:function(){ return resources.almanac ? resources.almanac.offer : null; },
  tick:almanacTick,
  syncLine:almanacSyncLine,
  accept:almanacAccept,
  decline:almanacDecline
};

almanacSyncLine();
