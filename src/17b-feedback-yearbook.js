// ===== 17b：第一年回顾模态 + 稳定卡点首次解除正反馈（只读观察层，MVP）=====
// 基点 feat/first-year-slice @71aa271。不修改 50-world-step.js / 17-causal-ledger.js，
// 不把 goal_done/blocker_cleared 写进 eventLog（账本保持“故障/压力因果”语义），
// 不改 rnd()、不改任何模拟数值、不动 golden。
//
// 触发：链式包装 p2.wellbeingStep（17-causal-ledger 已包一层，本文件排在 17 之后），
//   在 seasonIndex 3→0 且 year++ 的入春边沿弹一次「第 N 年回顾」，N=刚结束的年份。
// 去重：resources.yearbookShownYear 记录“最近已弹的入春后新年份”；旧档缺字段时
//   afterLoad 对齐为当前 year（不补弹往年），模块内 ybFbShownYear 双保险。
// 卡点：每 0.5 游戏秒调一次 goalState() 做 active 集合 diff；只对 grain/housing/tools/haul
//   四类“稳定解除”给 message()。firewood 随季节翻转（秋缺春满），按需求不做 toast。
//   解除必须再确认业务条件（水磨运转/容量真的增加/工具配齐/待运批次清零），避免粮食被消耗、
//   人口离开等“假解除”。每类每会话首次解除只弹一次；读档时已满足解除条件的不补弹。
// 模态：惰性创建，挂 document.body（#pageContent 之外，不会被 renderPage 的 innerHTML 清掉）；
//   默认 display:none 且不可点；卡类名统一 yb-*，不使用 .statCard（s23/s24 断言 #pageContent .statCard 恰 6）。

const YB_FB_TOASTERS=['grain','housing','tools','haul'];
const YB_FB_MESSAGES={
  grain:'目标达成：原粮积压已缓解，水磨开始加工。',
  housing:'目标达成：空余住房增加，新居民可以入住了。',
  tools:'目标达成：工具已配齐，生产效率恢复。',
  haul:'目标达成：待运物资已全部安排搬运。',
};
const YB_FB_CSS=`
.yb-overlay{position:fixed;inset:0;z-index:1000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(15,20,24,.62);}
.yb-overlay.show{display:flex;}
.yb-card{width:min(480px,94vw);max-height:86vh;overflow:auto;background:#f4efe3;color:#2b2620;border:1px solid #c9bfa8;border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.45);padding:18px 20px;box-sizing:border-box;font-size:13px;line-height:1.55;}
.yb-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;}
.yb-head h2{margin:0;font-size:18px;}
.yb-close{border:0;background:transparent;font-size:22px;line-height:1;color:#6b6151;cursor:pointer;padding:2px 8px;}
.yb-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin:10px 0 12px;}
.yb-stat{background:#fff8ea;border:1px solid #ddd2ba;border-radius:9px;padding:7px 4px;text-align:center;}
.yb-stat b{display:block;font-size:16px;}
.yb-stat small{color:#7a6f5d;font-size:11px;}
.yb-sec{font-weight:700;margin:12px 0 5px;}
.yb-events{margin:0;padding-left:18px;}
.yb-events li{margin:2px 0;}
.yb-muted{color:#8a7f6c;}
.yb-chips{display:flex;flex-wrap:wrap;gap:6px;}
.yb-chip{white-space:nowrap;border-radius:999px;padding:3px 9px;background:#e7ddc8;color:#5b5140;font-size:12px;}
.yb-chip.done{background:#dcefe0;color:#2f6b43;}
.yb-chip.active{background:#fbe6c6;color:#8a5a17;}
.yb-ok{width:100%;margin-top:14px;padding:9px;border:0;border-radius:9px;background:#3f6b4f;color:#fff;font-weight:700;cursor:pointer;}
@media(max-width:480px){.yb-grid{grid-template-columns:repeat(3,1fr);}.yb-card{padding:14px;}}
`;

let ybFbLastYear=year;
let ybFbShownYear=Number.isFinite(resources.yearbookShownYear)?resources.yearbookShownYear:year;
let ybFbLastCheck=-1;
let ybFbLastCap=null;
const ybFbFired=new Set();
const ybFbWasActive={};
let ybFbModal=null;

// 某类稳定卡点的“真解除”业务条件；返回 true 表示问题确实被解决（而非条件临时消失）。
function ybFbResolver(id){
  try{
    if(id==='grain')return typeof workingMills==='function'&&workingMills().length>0;
    if(id==='tools'){
      const posts=(p2&&p2.tools&&typeof p2.tools.posts==='function')?p2.tools.posts():0;
      return posts>0&&(resources.tools||0)>=posts;
    }
    if(id==='haul')return groundLots.filter(l=>!l.worker&&l.amount>1e-6).length===0;
    if(id==='housing')return villagers.length<popCap();
  }catch(e){return false;}
  return false;
}

// 读档/新档初始化：旧档缺 marker 对齐当前 year（不补往年回顾），已解除的卡点不补 toast。
if(p2&&Array.isArray(p2.afterLoad)){
  p2.afterLoad.push(function(){
    if(!Number.isFinite(resources.yearbookShownYear))resources.yearbookShownYear=year;
    ybFbShownYear=resources.yearbookShownYear;
    ybFbLastYear=year;
    ybFbLastCheck=gameTime||0;
    ybFbLastCap=null;
    ybFbFired.clear();
    for(const id of YB_FB_TOASTERS)if(ybFbResolver(id))ybFbFired.add(id);
  });
}

// 每 0.5 游戏秒：goalState 卡点 diff + 稳定解除确认。
function ybFbCheckGoalClears(){
  if(typeof goalState!=='function')return;
  let g;
  try{g=goalState();}catch(e){return;}
  const active={};
  for(const b of g.blockers)active[b.id]=true;
  const cap=popCap();
  const capGrew=ybFbLastCap!==null&&cap>ybFbLastCap;
  ybFbLastCap=cap;
  for(const id of YB_FB_TOASTERS){
    if(active[id]){ybFbWasActive[id]=true;continue;}
    if(!ybFbWasActive[id]||ybFbFired.has(id))continue;
    let resolved=false;
    if(id==='housing')resolved=capGrew&&villagers.length<popCap();
    else resolved=ybFbResolver(id);
    if(resolved){
      ybFbFired.add(id);
      ybFbWasActive[id]=false;
      try{message(YB_FB_MESSAGES[id]);}catch(e){}
    }
  }
}

// 年度回顾数据：人口/口粮/木柴/完工建筑/新增与离开；大事取自 eventLog（按刚结束的年过滤）。
function ybFbYearbookData(y){
  const log=Array.isArray(resources.eventLog)?resources.eventLog:[];
  const events=log.filter(e=>e&&e.year===y);
  let grown=0,left=0;
  for(const e of events){
    if(e.type==='villager_grew')grown+=Number(e.amount)||1;
    else if(e.type==='villager_left')left+=Number(e.amount)||1;
  }
  return {
    y,
    pop:villagers.length,
    food:Math.floor(resources.food||0),
    firewood:Math.floor(resources.firewood||0),
    buildings:buildings.filter(b=>b.progress>=1).length,
    grown,left,events,
  };
}

function ybFbEventText(e){
  let t=e.type||'事件';
  try{if(typeof p2LedgerText==='function')t=p2LedgerText(e);}catch(_){}
  // 年度卡内不再重复“第 N 年 · 季节”前缀。
  return String(t).replace(/^第\d+年[春夏秋冬]\s*·\s*/,'');
}

function ybFbEnsureModal(){
  if(ybFbModal)return ybFbModal;
  try{
    if(typeof document==='undefined'||!document.createElement)return null;
    if(!document.getElementById('yb-style')){
      const style=document.createElement('style');
      style.id='yb-style';
      style.textContent=YB_FB_CSS;
      (document.head||document.body).appendChild(style);
    }
    const ov=document.createElement('div');
    ov.id='yearbookModal';
    ov.className='yb-overlay';
    document.body.appendChild(ov);
    ov.addEventListener('click',ev=>{if(ev&&ev.target===ov)ybFbHide();});
    ybFbModal=ov;
  }catch(err){ybFbModal=null;}
  return ybFbModal;
}

function ybFbHide(){if(ybFbModal)ybFbModal.classList.remove('show');}

function ybFbShowYearbook(y){
  const ov=ybFbEnsureModal();
  if(!ov)return; // 无头环境（如 Node core）只保证 marker 已写，不渲染 DOM。
  const d=ybFbYearbookData(y);
  let chips='';
  try{
    const g=goalState();
    const mark={done:'✓',active:'●',waiting:'○'};
    chips=g.steps.map(s=>`<span class="yb-chip ${s.status}">${mark[s.status]||'○'} ${s.label} ${s.detail||''}</span>`).join('');
  }catch(e){chips='';}
  const events=d.events.length
    ?`<ul class="yb-events">${d.events.map(e=>`<li>${ybFbEventText(e)}</li>`).join('')}</ul>`
    :'<div class="yb-muted">本年没有记录到的大事。</div>';
  ov.innerHTML=`
    <div class="yb-card" role="dialog" aria-modal="true" aria-label="第${d.y}年回顾">
      <div class="yb-head"><h2>第 ${d.y} 年回顾</h2><button class="yb-close" data-yb-close aria-label="关闭">×</button></div>
      <div class="yb-grid">
        <div class="yb-stat"><b>${d.pop}</b><small>人口</small></div>
        <div class="yb-stat"><b>${d.food}</b><small>口粮</small></div>
        <div class="yb-stat"><b>${d.firewood}</b><small>木柴</small></div>
        <div class="yb-stat"><b>${d.buildings}</b><small>完工建筑</small></div>
        <div class="yb-stat"><b>+${d.grown}/-${d.left}</b><small>新增/离开</small></div>
      </div>
      <div class="yb-sec">本年大事</div>
      ${events}
      <div class="yb-sec">下一年目标</div>
      <div class="yb-chips">${chips||'<span class="yb-muted">暂无</span>'}</div>
      <button class="yb-ok" data-yb-close>继续经营</button>
    </div>`;
  ov.classList.add('show');
  const btn=ov.querySelector('[data-yb-close]');
  if(btn)btn.addEventListener('click',ybFbHide);
}

// 链式观察：入春 year 变化（50-world-step 在 seasonIndex 3→0 时 year++）+ 节流卡点 diff。
if(p2&&typeof p2.wellbeingStep==='function'){
  const ybFbOrigWellbeing=p2.wellbeingStep;
  p2.wellbeingStep=function(dt){
    ybFbOrigWellbeing(dt);
    try{
      if(year!==ybFbLastYear){
        const prevYear=ybFbLastYear;
        ybFbLastYear=year;
        if(seasonIndex===0&&year>prevYear
          &&year>(resources.yearbookShownYear||0)&&year>ybFbShownYear){
          const completedYear=year-1;
          resources.yearbookShownYear=year;
          ybFbShownYear=year;
          try{if(typeof save==='function')save();}catch(_){}
          // 五年挑战/教学关卡有自己的年账与暂停节奏，不叠加自由模式的年度回顾遮罩。
          if(typeof lesson==='undefined'||!lesson)ybFbShowYearbook(completedYear);
        }
      }
      if(gameTime-ybFbLastCheck>=0.5){
        ybFbLastCheck=gameTime;
        ybFbCheckGoalClears();
      }
    }catch(e){/* 反馈层异常不得影响模拟主循环 */}
  };
}
