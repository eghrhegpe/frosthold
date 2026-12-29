// ===== Phase 4.3 实验原型：早霜冻害（复用 19-almanac 的 frost_warning 与 p2 账本/步进）=====
// 契约来源：docs/banished-remake-plan.md Phase 4.3；_analysis/r5-frost.md。
//
// 设计边界（反臃肿）：
//   - 不新建灾害/事件/账本框架。预警仍由 19-almanac.js 在秋末最后 10 秒产生（frost_warning），
//     本文件只在预警窗口结束后把「减产」落到作物上，并通过 p2.registerLedgerType 注册
//     frost_damage / frost_cover 两个账本类型。
//   - 核心模拟默认关闭：resources.frostExperiment !== true 时，本文件所有函数立即返回，
//     不改变数值、随机流、存档结构与 golden；50-world-step.js 的霜检调用也由开关门控。
//   - 固定时序、确定性：不调用 Math.random/rnd()。秋末 seasonTime>=FROST_HIT_AT（默认 86s，
//     即 80s 预警后 6 秒）对仍在地里、未覆盖的作物按 FROST_LOSS 比例减产；当季只结算一次。
//
// 减产如何生效：
//   霜害发生时在建筑上记录 b.frostLoss[bed]=loss（同时写 crop.frostLoss 便于存档/排查）。
//   收获结算在 45-villager-ai.js 用 fieldCrop.yield*p2.yieldMult(v,b)，本文件包装
//   p2.yieldMult，在该畦收获时乘 (1-loss) 并清除标记。已收获（sown[bed]=null）、无作物、
//   已覆盖的畦不受影响；入冬仍未收的作物继续走 16-fields.js 既有 frostFields() 全损流程。
//
// 缓解：预警期内（80s<=seasonTime<86s）可花木材「覆盖保温」，每畦 FROST_COVER_WOOD_PER_BED
// 木材；覆盖的作物霜害时跳过，且收获不减产。点击委托在本文件注册（data-frost-action），
// 总览横幅由 19-almanac.js 通过 p2.frostWarningText / p2.frostBannerActions 两个钩子渲染，
// 不新增 .statCard。
//
// 存档：resources.frostExperiment / resources.frost 随 resources 整体入档；b.frostLoss 是
// 建筑级字段，已在 60-persistence-loop.js 的 buildings 序列化白名单中补登；crop.covered
// 随 sown 作物对象自动入档。旧档缺字段由 p2.ensureResource + p2.onLoad 回填。

const FROST_CONFIG = {
  hitAt: 86,                 // 秋末第 86 秒降霜（预警 80s 起，提前 6 秒）；与 ALMANAC_FROST_WARN_AT=80 配合
  loss: 0.5,                 // 未覆盖作物收获产量乘 (1-0.5)=0.5；可在测试/实验中改 p2.frost.config
  coverWoodPerBed: 1,        // 每畦覆盖保温消耗的木材
};

function frostEnabled(){
  return typeof resources!=='undefined' && resources && resources.frostExperiment===true;
}
function frostState(){
  if(!resources.frost || typeof resources.frost!=='object') resources.frost={};
  const f=resources.frost;
  if(!f.fired || typeof f.fired!=='object') f.fired={};
  if(typeof f.lastHit!=='object'||f.lastHit===null) f.lastHit=null;
  return f;
}
function frostHasHit(){
  const f=resources.frost;
  return !!(f && f.fired && f.fired[year]);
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
  if(seasonIndex!==2 || seasonTime<ALMANAC_FROST_WARN_AT || seasonTime>=FROST_CONFIG.hitAt) return [];
  return frostStandingBeds().filter(({crop})=>!crop.covered);
}

// 实际降霜结算。幂等：同一游戏年只结算一次（fired[year]）。
// 返回 {damaged,covered,loss}；无作物或已结算时返回 null。
function frostApplyDamage(){
  if(!frostEnabled()) return null;
  const f=frostState();
  if(f.fired[year]) return null;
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
  if(!frostEnabled()) return;
  if(seasonIndex!==2) return;
  if(seasonTime<FROST_CONFIG.hitAt) return;
  frostApplyDamage();
}

// 玩家覆盖保温：预警窗口内、降霜前，按畦扣木材；木材不足整体不执行（不部分扣减）。
function frostCover(){
  if(!frostEnabled()) return;
  const beds=frostCoverableBeds();
  if(beds.length<=0) return;
  const cost=beds.length*FROST_CONFIG.coverWoodPerBed;
  if((resources.wood||0)<cost){
    if(typeof message==='function') message(`木材不足，覆盖 ${beds.length} 畦作物需要 ${cost} 木材。`);
    return;
  }
  resources.wood-=cost;
  for(const {crop} of beds) crop.covered=true;
  try{
    p2LedgerPush('frost_cover','frost_cover',{amount:beds.length,cost});
  }catch(e){ /* 账本不可用不影响模拟 */ }
  if(typeof save==='function') save();
  if(typeof renderPage==='function') renderPage();
}

// ── 收获减产：包装既有工具倍率（12-p2-tools.js 之后执行），只对本季被霜标记的畦生效 ──
const _frostBaseYieldMult=p2.yieldMult;
p2.yieldMult=function(v,b){
  const base=(typeof _frostBaseYieldMult==='function')
    ? _frostBaseYieldMult.apply(this,arguments) : 1;
  try{
    if(frostEnabled() && v && b && isField(b) && v.bed!=null && b.frostLoss){
      const loss=b.frostLoss[v.bed];
      if(typeof loss==='number' && loss>0 && loss<1){
        // 收获结算发生在 sown[bed]=null 之后；标记在此消费，避免重复乘算。
        delete b.frostLoss[v.bed];
        return base*(1-loss);
      }
    }
  }catch(e){ /* 倍率包装异常时回退基础倍率，不阻断收获 */ }
  return base;
};

// ── 总览横幅钩子（19-almanac.js 在预警文案处调用；关闭时返回 null/''，原文案逐字保留）──
p2.frostWarningText=function(){
  if(!frostEnabled() || seasonIndex!==2) return null;
  if(!frostHasHit()) return null;
  const last=resources.frost && resources.frost.lastHit;
  const damaged=last?.damaged??0;
  const covered=last?.covered??0;
  const pct=Math.round(FROST_CONFIG.loss*100);
  if(damaged>0){
    return `早霜已降临 · ${damaged} 畦未收作物减产 ${pct}%，尽快抢收；已覆盖的 ${covered} 畦不受影响。`;
  }
  return `早霜已降临 · 已覆盖的 ${covered} 畦作物安然无恙。`;
};
p2.frostBannerActions=function(){
  if(!frostEnabled() || seasonIndex!==2) return '';
  if(frostHasHit()) return '';
  const beds=frostCoverableBeds();
  if(beds.length<=0){
    // 仍有在田作物但都已覆盖：给一句状态，不显示按钮。
    const standing=frostStandingBeds().length;
    return standing>0 ? '<small style="display:block;margin-top:4px">在田作物均已覆盖保温，等待霜期过去。</small>' : '';
  }
  const cost=beds.length*FROST_CONFIG.coverWoodPerBed;
  const can=(resources.wood||0)>=cost;
  return `<div class="pageActions" style="margin-top:6px">
      <button type="button" data-frost-action="cover"${can?'':' disabled'}>覆盖保温（${beds.length} 畦 · 耗 ${cost} 木）</button>
    </div>
    <small style="display:block;margin-top:4px">降霜前覆盖可避免减产；每畦耗 ${FROST_CONFIG.coverWoodPerBed} 木材，霜后不可再覆盖。</small>`;
};

// 点击委托：与 19-almanac 的 data-almanac-action 监听并存（不 stopPropagation）。
if(typeof document!=='undefined' && document.addEventListener){
  document.addEventListener('click',function(ev){
    const btn=ev.target && ev.target.closest ? ev.target.closest('[data-frost-action]') : null;
    if(!btn) return;
    if(btn.dataset.frostAction==='cover'){
      ev.preventDefault();
      frostCover();
    }
  });
}

// 50-world-step.js 季节循环的门控入口（默认不存在/返回 false 时零行为变化）。
p2.frostEnable=frostEnabled;
p2.frostCheck=frostCheck;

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

// ── 读档回填：开关默认 false；frost 状态对象补 fired/lastHit；非严格布尔的旧值收敛为 false ──
p2.ensureResource('frostExperiment',()=>false);
p2.ensureResource('frost',()=>({fired:{},lastHit:null}));
p2.onLoad(function(){
  if(resources.frostExperiment!==true) resources.frostExperiment=false;
  if(!resources.frost || typeof resources.frost!=='object') resources.frost={fired:{},lastHit:null};
  if(!resources.frost.fired || typeof resources.frost.fired!=='object') resources.frost.fired={};
  if(resources.frost.lastHit===undefined) resources.frost.lastHit=null;
});

// 测试/实验只读与操作入口（不暴露给自动流程写默认路径；开关只能由测试/存档显式打开）。
p2.frost={
  enable:frostEnabled,
  config:FROST_CONFIG,
  state:frostState,
  hasHit:frostHasHit,
  standingBeds:frostStandingBeds,
  coverableBeds:frostCoverableBeds,
  check:frostCheck,
  applyDamage:frostApplyDamage,
  cover:frostCover,
  bannerText:p2.frostWarningText,
  bannerActions:p2.frostBannerActions,
};
