// ===== P2 2.3：健康与幸福度（health / happiness，0–100） =====
// 契约：
//   resources.health    0–100，初始 85；目标 = clamp(40 + 15*品类数, 0, 100)，品类数 = foodTypes 里存量 ≥1 的类别数（0..4）
//   resources.happiness 0–100，初始 85；目标 = clamp(70 + 温暖(非冬季或冬季木柴>0 ? +10 : -25) + 工具(>0 ? +5 : -15) - 破门记忆(120 s 内 -20), 0, 100)
//   resources.lastBreachAt 最近一次狼群破门的 gameTime（默认 -1e9）；120 s 内算「刚破门」
//   两个标量每 tick 以 P2_WELLBEING_DRIFT=4 点/秒向目标线性靠拢（不越过目标），始终 clamp 到 0..100
//   低幸福（< P2_LOW_HAPPINESS=30）→ 生产工作间隔由 6 s 变成 9 s（摸鱼）；否则保持 6 s（golden 脚本轨迹不受影响）
//   旧存档缺字段：p2.afterLoad 回填 85 / 85 / -1e9 并 clamp。
// 本文件不新增任何 rnd() 调用，不改变既有随机序列。
const P2_WELLBEING_INIT=85;
const P2_WELLBEING_DRIFT=4;
const P2_LOW_HAPPINESS=30;
const P2_MOPEY_WORK_INTERVAL=9;
const P2_BREACH_WINDOW=120;

resources.health=resources.health??P2_WELLBEING_INIT;
resources.happiness=resources.happiness??P2_WELLBEING_INIT;
if(resources.lastBreachAt==null||!Number.isFinite(resources.lastBreachAt))resources.lastBreachAt=-1e9;

function p2WellbeingTargets(){
  const ft=resources.foodTypes||{};
  const variety=['grain','vegetable','protein','fruit'].filter(k=>(ft[k]||0)>=1).length;
  const winter=seasonIndex===3;
  const warm=!winter||(resources.firewood??0)>0;
  const hasTools=(resources.tools??0)>0;
  const breach=gameTime-(resources.lastBreachAt??-1e9)<P2_BREACH_WINDOW;
  return {
    variety,winter,warm,hasTools,breach,
    health:clamp(40+15*variety,0,100),
    happiness:clamp(70+(warm?10:-25)+(hasTools?5:-15)-(breach?20:0),0,100),
  };
}
function p2WellbeingStep(dt){
  const t=p2WellbeingTargets(),step=P2_WELLBEING_DRIFT*dt;
  const move=(v,target)=>{const d=target-v;return Math.abs(d)<=step?target:v+Math.sign(d)*step};
  resources.health=clamp(move(resources.health??P2_WELLBEING_INIT,t.health),0,100);
  resources.happiness=clamp(move(resources.happiness??P2_WELLBEING_INIT,t.happiness),0,100);
}
function p2WorkInterval(v){return (resources.happiness??P2_WELLBEING_INIT)<P2_LOW_HAPPINESS?P2_MOPEY_WORK_INTERVAL:6}
function p2WellbeingMood(){
  const value=resources.happiness??P2_WELLBEING_INIT,low=value<P2_LOW_HAPPINESS;
  return {value,low,interval:p2WorkInterval()};
}

p2.workInterval=p2WorkInterval;
p2.wellbeingStep=p2WellbeingStep;
p2.wellbeing={targets:p2WellbeingTargets,mood:p2WellbeingMood};

p2.afterLoad.push(()=>{
  if(resources.health==null||!Number.isFinite(resources.health))resources.health=P2_WELLBEING_INIT;
  if(resources.happiness==null||!Number.isFinite(resources.happiness))resources.happiness=P2_WELLBEING_INIT;
  if(resources.lastBreachAt==null||!Number.isFinite(resources.lastBreachAt))resources.lastBreachAt=-1e9;
  resources.health=clamp(resources.health,0,100);
  resources.happiness=clamp(resources.happiness,0,100);
});
