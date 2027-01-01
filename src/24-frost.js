// ===== 正式季节规则：早霜冻害（复用 19-almanac 的 frost_warning 与 p2 账本/步进）=====
// 契约来源：docs/banished-remake-plan.md Phase 4.3；_analysis/r5-frost.md。
//
// 设计边界（反臃肿）：
//   - 不新建灾害/事件/账本框架。预警仍由 19-almanac.js 在秋末最后 10 秒产生（frost_warning），
//     本文件只在预警窗口结束后把「减产」落到作物上，并通过 p2.registerLedgerType 注册
//     frost_damage / frost_cover 两个账本类型。
//   - 正式规则：自由经营和挑战共享同一时序。仅迁移历史未启用档的当前秋季，
//     不追溯伤害当时无此规则的作物；下一个秋季自动使用正式规则。
//   - 固定时序、确定性：不调用 Math.random/rnd()。秋末 seasonTime>=FROST_HIT_AT（默认 86s，
//     即 80s 预警后 6 秒）对仍在地里、未覆盖的作物按 FROST_LOSS 比例减产；当季只结算一次。
//
// 减产如何生效：
//   霜害发生时在建筑上记录 b.frostLoss[bed]=loss（同时写 crop.frostLoss 便于存档/排查）。
//   收获结算在 45-villager-ai.js 用 fieldCrop.yield*p2.fieldYieldMult(v,b)，本文件导出
//   frostYieldFactor，在该畦收获时乘 (1-loss) 并清除标记。已收获（sown[bed]=null）、无作物、
//   已覆盖的畦不受影响；入冬仍未收的作物继续走 16-fields.js 既有 frostFields() 全损流程。
//
// 缓解：预警期内（80s<=seasonTime<86s）可花木材「覆盖保温」，每畦 FROST_COVER_WOOD_PER_BED
// 木材；覆盖的作物霜害时跳过，且收获不减产。点击委托在本文件注册（data-frost-action），
// 总览横幅由 19-almanac.js 通过 p2.frost.warningText / p2.frost.bannerActions 两个钩子渲染，
// 不新增 .statCard。
//
// 存档：resources.frost 随 resources 整体入档，旧 frostExperiment 仅由 onLoad 迁移；b.frostLoss 是
// 建筑级字段，已在 60-persistence-loop.js 的 buildings 序列化白名单中补登；crop.covered
// 随 sown 作物对象自动入档。旧档缺字段由 p2.onLoad 回填。

const FROST_CONFIG = {
  hitAt: 86,                 // 秋末第 86 秒降霜（预警 80s 起，提前 6 秒）；与 ALMANAC_FROST_WARN_AT=80 配合
  loss: 0.5,                 // 未覆盖作物收获产量乘 (1-0.5)=0.5；可在测试/实验中改 p2.frost.config
  coverWoodPerBed: 1,        // 每畦覆盖保温消耗的木材
};

const FROST_RULES_VERSION=1;
function frostSkippedThisAutumn(){
  return seasonIndex===2&&resources.frost?.skipYear===year;
}
function frostState(){
  if(!resources.frost || typeof resources.frost!=='object' || Array.isArray(resources.frost)) resources.frost={rulesVersion:FROST_RULES_VERSION};
  const f=resources.frost;
  if(!f.fired || typeof f.fired!=='object' || Array.isArray(f.fired)) f.fired={};
  if(typeof f.lastHit!=='object'||f.lastHit===null) f.lastHit=null;
  return f;
}
function frostHasHit(){
  const f=resources.frost;
  return !!(f && f.fired && Object.hasOwn(f.fired,year));
}

// 只读枚举：仍在地里（heat!=null）的作物畦。与 19-almanac.almanacStandingCrops 同口径，
// 但返回建筑/畦号/作物引用，便于写标记；不做任何清空。
function frostStandingBeds(){
  const out=[];
  for(const b of buildings){
    if(!isField(b)) continue;
    (b.sown||[]).forEach((crop,i)=>{
      if(crop && crop.heat!=null) out.push({b,i,crop});
    });
  }
  return out;
}
// 预警期可覆盖的畦：在田、未覆盖、尚未降霜。
function frostCoverableBeds(){
  if(seasonIndex!==2 || seasonTime<ALMANAC_FROST_WARN_AT || seasonTime>=FROST_CONFIG.hitAt || frostSkippedThisAutumn() || frostHasHit()) return [];
  return frostStandingBeds().filter(({crop})=>!crop.covered);
}

// 实际降霜结算。幂等：同一游戏年只结算一次（fired[year]）。
// 返回 {damaged,covered,loss}；无作物或已结算时返回 null。
function frostApplyDamage(){
  if(seasonIndex!==2 || seasonTime+1e-8<FROST_CONFIG.hitAt || frostSkippedThisAutumn() || frostHasHit()) return null;
  const f=frostState();
  const loss=FROST_CONFIG.loss;
  let damaged=0, covered=0;
  for(const {b,i,crop} of frostStandingBeds()){
    if(crop.covered){ covered++; continue; }
    if(b.frostLoss && typeof b.frostLoss[i]==='number') continue;
    b.frostLoss=b.frostLoss||{};
    b.frostLoss[i]=loss;
    crop.frostLoss=loss;
    damaged++;
  }
  f.fired[year]=Math.round(gameTime*100)/100;
  f.lastHit={
    year, time:Math.round(gameTime*100)/100,
    damaged, covered, loss,
  };
  // 只有确实有作物被减产才写灾损账本；全被覆盖时只保留覆盖事件。
  if(damaged>0){
    try{
      p2LedgerPush('frost_damage','early_frost',{
        amount:damaged, loss, covered,
        secondsLeft:Math.max(0,Math.ceil(90-seasonTime)),
      });
    }catch(e){ /* 账本不可用不影响模拟 */ }
    if(typeof message==='function'){
      message(`早霜降临，${damaged} 畦未收作物减产 ${Math.round(loss*100)}%。`);
    }
  }
  return {damaged,covered,loss};
}

// 50-world-step.js 在每个季节分段推进后、换季前调用；大跳步跨过时也能在入冬清作物前结算。
function frostCheck(){
  if(seasonIndex!==2 || seasonTime+1e-8<FROST_CONFIG.hitAt) return;
  frostApplyDamage();
}

// 同一只读报价供玩家 UI 和 GameAPI。无有效窗口、旧档保护、已结算或无目标均不可消费木料。
function frostCoverQuote(){
  const beds=frostCoverableBeds().length,wood=entityMaterialsEnabled()?Math.ceil(beds/4):beds*FROST_CONFIG.coverWoodPerBed;
  let reason='',code='';
  if(frostSkippedThisAutumn()){code='legacySeason';reason='本秋沿用旧档规则，不追溯早霜；下年正式生效。';}
  else if(seasonIndex!==2||seasonTime<ALMANAC_FROST_WARN_AT||seasonTime>=FROST_CONFIG.hitAt||frostHasHit()){
    code='outsideWindow';reason='仅秋末预警至早霜前可覆盖。';
  }else if(!beds){code='noBeds';reason='没有尚未覆盖的在田作物。';}
  else if(!woodPolicy.canSpend(wood)){code='shortage';reason=`可用木材不足，覆盖 ${beds} 畦需要 ${wood} 木材。`;}
  return {allowed:!code,code,reason,beds,wood};
}
// 玩家覆盖保温：一次性核对实际作物和可用木；报价未通过则无任何物料/账本变动。
function frostCover(){
  const q=frostCoverQuote();
  if(!q.allowed)return {ok:false,error:q.reason,code:q.code};
  const beds=frostCoverableBeds();
  if(beds.length!==q.beds||!woodPolicy.spend(q.wood))return {ok:false,error:'覆盖条件已变化或可用木材不足。',code:'shortage'};
  for(const {crop} of beds) crop.covered=true;
  try{
    p2LedgerPush('frost_cover','frost_cover',{amount:beds.length,cost:q.wood});
  }catch(e){ /* 账本不可用不影响模拟 */ }
  return {ok:true,result:{beds:beds.length,woodSpent:q.wood}};
}

// ── 收获减产因子：由 12-p2-tools 的 p2.fieldYieldMult 显式乘入，只对本季被霜标记的畦生效 ──
function frostYieldFactor(v,b){
  try{
    if(v && b && isField(b) && v.bed!=null && b.frostLoss){
      const loss=b.frostLoss[v.bed];
      if(typeof loss==='number' && loss>0 && loss<1){
        // 收获结算发生在 sown[bed]=null 之后；标记在此消费，避免重复乘算。
        delete b.frostLoss[v.bed];
        return 1-loss;
      }
    }
  }catch(e){ /* 倍率因子异常时回退 1，不阻断收获 */ }
  return 1;
}

// ── 总览横幅：明确早霜与入冬两个不同截止点 ──
function frostWarningText(){
  if(seasonIndex!==2 || seasonTime<ALMANAC_FROST_WARN_AT) return null;
  if(frostSkippedThisAutumn())return '本秋沿用旧档规则，不触发早霜减产；入冬仍未收作物全损。明年早霜正式生效。';
  if(!frostHasHit())return `早霜预警 · 约 ${Math.max(0,Math.ceil(FROST_CONFIG.hitAt-seasonTime))} 秒后未覆盖作物减产 ${Math.round(FROST_CONFIG.loss*100)}%，入冬未收仍全损。`;
  const last=resources.frost && resources.frost.lastHit;
  const damaged=last?.damaged??0;
  const covered=last?.covered??0;
  const pct=Math.round(FROST_CONFIG.loss*100);
  if(damaged>0){
    return `早霜已降临 · ${damaged} 畦未收作物减产 ${pct}%，尽快抢收；已覆盖的 ${covered} 畦不受早霜影响；入冬未收仍全损。`;
  }
  return `早霜已降临 · 已覆盖的 ${covered} 畦未减产；入冬未收仍全损。`;
}
function frostBannerActions(){
  if(seasonIndex!==2 || seasonTime<ALMANAC_FROST_WARN_AT || seasonTime>=FROST_CONFIG.hitAt || frostSkippedThisAutumn() || frostHasHit()) return '';
  const q=frostCoverQuote();
  if(q.beds<=0){
    // 仍有在田作物但都已覆盖：给一句状态，不显示按钮。
    const standing=frostStandingBeds().length;
    return standing>0 ? '<small style="display:block;margin-top:4px">在田作物均已覆盖保温，仍须入冬前抢收。</small>' : '';
  }
  const cost=q.wood;
  const can=q.allowed;
  return `<div class="pageActions" style="margin-top:6px">
      <button type="button" data-frost-action="cover"${can?'':' disabled'}>覆盖保温（${q.beds} 畦 · 耗 ${cost} 木）</button>
    </div>
    <small style="display:block;margin-top:4px">覆盖可避免本次早霜减产，${entityMaterialsEnabled()?'每4畦耗1木材（不足4畦也耗1）':'每畦耗 '+FROST_CONFIG.coverWoodPerBed+' 木材'}；霜后不可再覆盖，入冬未收仍全损。</small>`;
}

// 点击委托：与 19-almanac 的 data-almanac-action 监听并存（不 stopPropagation）。
if(typeof document!=='undefined' && document.addEventListener){
  document.addEventListener('click',function(ev){
    const btn=ev.target && ev.target.closest ? ev.target.closest('[data-frost-action]') : null;
    if(!btn) return;
    if(btn.dataset.frostAction==='cover'){
      ev.preventDefault();
      const r=uiGameAction({type:'coverFrost'});
      if(r.ok){save();renderPage();}
    }
  });
}

// ── 账本类型（经 r4 的 registerLedgerType 扩展目录，不改动 17 的静态表）──
p2.registerLedgerType('frost_damage',{
  label:'早霜冻害',
  detail:ev=>`${ev.amount??0} 畦未收作物减产 ${Math.round((ev.loss??FROST_CONFIG.loss)*100)}%`+
    ((ev.covered??0)>0?`，${ev.covered} 畦已覆盖`:''),
});
p2.registerLedgerType('frost_cover',{
  label:'覆盖保温',
  detail:ev=>`${ev.amount??0} 畦作物覆盖保温（耗木 ${ev.cost??0}）`,
});

// 唯一正式规则：新开局无实验旗标。原 onLoad 钩子在存档季节/年份和建筑恢复后运行。
// 旧 false、缺字段或非布尔值档，只保护已经开始且此前无早霜的当年秋季；
// 历史 true 若已经经过降霜时刻却没有结算记录，同样不做读档追溯。已记录灾损不变。
resources.frost={rulesVersion:FROST_RULES_VERSION,fired:{},lastHit:null};
p2.onLoad(function(){
  const legacy=resources.frost?.rulesVersion!==FROST_RULES_VERSION||Object.hasOwn(resources,'frostExperiment');
  const oldEnabled=resources.frostExperiment===true;
  const f=frostState();
  if(legacy&&seasonIndex===2&&!frostHasHit()&&(!oldEnabled||seasonTime>=FROST_CONFIG.hitAt))
    f.skipYear=year;
  f.rulesVersion=FROST_RULES_VERSION;
  delete resources.frostExperiment;
});

p2.frost={
  quote:frostCoverQuote,
  config:FROST_CONFIG,
  state:frostState,
  hasHit:frostHasHit,
  standingBeds:frostStandingBeds,
  coverableBeds:frostCoverableBeds,
  check:frostCheck,
  applyDamage:frostApplyDamage,
  cover:frostCover,
  warningText:frostWarningText,
  bannerActions:frostBannerActions,
};
