// ===== P2 2.3：健康与幸福度（health / happiness，0–100） =====
// 契约（2026-12-29 P1 修订：健康不再是「每类库存 ≥1」的开关）：
//   resources.health    0–100，初始 85；目标 = clamp(40 + 60 × 人均营养满足率 − 断粮惩罚(食物为 0 时 −40), 0, 100)
//   resources.famineGrace  0–90：殖民地一次性断粮宽限秒数（新开局 90s，旧档缺字段按 90 回填）；食物为 0 时逐 tick 消耗，
//       耗尽前 starving=false（不施加 −40 断粮惩罚），耗尽后按原公式；食物 >0 不消耗宽限。
//   resources.happiness 0–100，初始 85；目标 = clamp(70 + 温暖(非冬季或冬季木柴>0 ? +10 : -25) + 工具(>0 ? +5 : -15) - 破门记忆(120 s 内 -20), 0, 100)
//   resources.nutritionRate  {grain,vegetable,protein,fruit} 各项 0–1：该品类的人均可得性（存量 ÷ (人口 × 0.5)）按 20 s 时间常数平滑。
//       人均营养满足率 = 四项 rate 的平均值（0–1），不是「库存里有没有这一品类」。
//   resources.lastBreachAt 最近一次狼群破门的 gameTime（默认 -1e9）；120 s 内算「刚破门」
//   两个标量每 tick 以 P2_WELLBEING_DRIFT=4 点/秒向目标线性靠拢（不越过目标），始终 clamp 到 0..100
//   低幸福（< P2_LOW_HAPPINESS=30）→ 生产工作间隔由 6 s 变成 9 s（摸鱼）；否则保持 6 s（golden 脚本轨迹不受影响）
//   健康 Population gate（供 50-world-step 调用）：
//       health >= P2_HEALTH_GROWTH_MIN(50) 时才允许住房/食物驱动的自然增长（原 20 s 节奏不变）
//       health <= P2_HEALTH_DECLINE_MAX(25) 时每 P2_DECLINE_INTERVAL(40) 秒流失 1 名居民（至少保留 1 人）
//   旧存档缺字段：p2.afterLoad 回填 85 / 85 / -1e9，营养满足率按当前库存与人口重建并 clamp。
// 本文件不新增任何 rnd() 调用，不改变既有随机序列。
const P2_WELLBEING_INIT=85;
const P2_WELLBEING_DRIFT=4;
const P2_LOW_HAPPINESS=30;
const P2_MOPEY_WORK_INTERVAL=9;
const P2_BREACH_WINDOW=120;
const P2_NUTRITION_KINDS=['grain','vegetable','protein','fruit'];
// 面包是谷物制品：计入 grain 营养覆盖与多样性，但不新增第五营养维度（营养均值仍按四类算）。
function p2NutritionKindStock(ft,k){return k==='grain'?(Number(ft?.grain)||0)+(Number(ft?.bread)||0):(Number(ft?.[k])||0);}
const P2_NUTRITION_PER_CAPITA=.5;   // 每人每类 0.5 份即可视为该品类完全满足
const P2_NUTRITION_SMOOTH=20;       // 满足率 EMA 时间常数（秒）
const P2_HEALTH_GROWTH_MIN=50;
const P2_HEALTH_DECLINE_MAX=25;
const P2_DECLINE_INTERVAL=40;
const P2_FAMINE_GRACE=90;

// 新开局默认 + 旧存档读档回填：p2.ensureResource 同时负责当前会话与 load() 后的重填
// （读档时 resources 被存档对象整体替换，见 60-persistence-loop.js）。
p2.ensureResource('health',P2_WELLBEING_INIT,Number.isFinite);
p2.ensureResource('happiness',P2_WELLBEING_INIT,Number.isFinite);
p2.ensureResource('lastBreachAt',-1e9,Number.isFinite);
p2.ensureResource('famineGrace',P2_FAMINE_GRACE,v=>Number.isFinite(v)&&v>=0);

// 当前库存能支撑的人均营养覆盖（0..1/品类）。人口至少按 1 人算，避免空聚落除零。
function p2NutritionCoverage(){
  const ft=resources.foodTypes||{};
  const need=Math.max(1,villagers.length)*P2_NUTRITION_PER_CAPITA;
  const out={};
  for(const k of P2_NUTRITION_KINDS)out[k]=clamp(p2NutritionKindStock(ft,k)/need,0,1);
  return out;
}
function p2NutritionInit(coverage){
  let rate=resources.nutritionRate;
  const valid=rate&&typeof rate==='object'&&P2_NUTRITION_KINDS.every(k=>Number.isFinite(rate[k]));
  // Valid EMA rates only need clamping; stock coverage is read when seeding missing/invalid rates.
  if(!valid){rate={};coverage??=p2NutritionCoverage();}
  for(const k of P2_NUTRITION_KINDS)rate[k]=valid?clamp(rate[k],0,1):coverage[k];
  resources.nutritionRate=rate;
  return rate;
}
p2NutritionInit();

// R5：在岗市集的「多品类分发」营养加成由 21-storage-market.js 注入
// p2.marketNutritionExtra()（按覆盖人口比例 × 现有食物品类多样性计算）。
// 未注入、无在岗市集、无覆盖或无食物品类时返回 0；此时健康目标与漂移逐位不变。
// 注意：本加成只作用于健康目标的有效营养率，不修改 resources.nutritionRate
// （EMA 平滑口径），也不改变返回对象里的原始 nutrition 均值（core T9.4 锁定）。
function p2MarketNutritionExtra(){
  if(typeof p2.marketNutritionExtra!=='function')return 0;
  const v=Number(p2.marketNutritionExtra());
  return Number.isFinite(v)&&v>0?v:0;
}
function p2WellbeingTargets(){
  const ft=resources.foodTypes||{};
  const rate=p2NutritionInit();
  let nutrition=0,variety=0;
  for(const k of P2_NUTRITION_KINDS){
    nutrition+=rate[k];
    if(p2NutritionKindStock(ft,k)>=1)variety++;
  }
  nutrition/=P2_NUTRITION_KINDS.length;
  // 市集分发加成（R5）：默认 0；clamp 到 1，健康公式其余部分不变。
  const marketExtra=p2MarketNutritionExtra();
  const effectiveNutrition=clamp(nutrition+marketExtra,0,1);
  const winter=seasonIndex===3;
  const warm=!winter||(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))>0;
  const hasTools=(resources.tools??0)>0;
  const breach=gameTime-(resources.lastBreachAt??-1e9)<P2_BREACH_WINDOW;
  const famineGrace=Math.max(0,Number(resources.famineGrace)||0);
  const foodZero=(resources.food??0)<=0;
  const starving=foodZero&&famineGrace<=1e-9;
  return {
    variety,nutrition,nutritionBase:nutrition,marketNutritionExtra:marketExtra,
    nutritionPct:Math.round(effectiveNutrition*100),starving,foodZero,famineGrace,winter,warm,hasTools,breach,
    health:clamp(40+60*effectiveNutrition-(starving?40:0),0,100),
    happiness:clamp(70+(warm?10:-25)+(hasTools?5:-15)-(breach?20:0),0,100),
  };
}
function p2WellbeingStep(dt){
  // 先把每个品类的人均覆盖平滑进 nutritionRate，再按平滑后的满足率算健康目标。
  const coverage=p2NutritionCoverage();
  const rate=p2NutritionInit(coverage);
  const a=1-Math.exp(-dt/P2_NUTRITION_SMOOTH);
  for(const k of P2_NUTRITION_KINDS)rate[k]=clamp(rate[k]+(coverage[k]-rate[k])*a,0,1);
  if((resources.food??0)<=0&&(resources.famineGrace??0)>0)resources.famineGrace=Math.max(0,resources.famineGrace-dt);
  const t=p2WellbeingTargets(),step=P2_WELLBEING_DRIFT*dt;
  const move=(v,target)=>{const d=target-v;return Math.abs(d)<=step?target:v+Math.sign(d)*step};
  resources.health=clamp(move(resources.health??P2_WELLBEING_INIT,t.health),0,100);
  resources.happiness=clamp(move(resources.happiness??P2_WELLBEING_INIT,t.happiness),0,100);
}
const P2_NORMAL_WORK_INTERVAL=6;
function p2WorkInterval(){return (resources.happiness??P2_WELLBEING_INIT)<P2_LOW_HAPPINESS?P2_MOPEY_WORK_INTERVAL:P2_NORMAL_WORK_INTERVAL}
function p2WellbeingMood(){
  const value=resources.happiness??P2_WELLBEING_INIT,low=value<P2_LOW_HAPPINESS;
  return {value,low,interval:p2WorkInterval()};
}
// 人口演化：健康达标才增长；长期偏低则流失人口。实际增减由 50-world-step 执行。
function p2HealthAllowsGrowth(){return (resources.health??P2_WELLBEING_INIT)>=P2_HEALTH_GROWTH_MIN}
let p2DeclineTimer=0;
function p2PopulationDeclineStep(dt){
  const health=resources.health??P2_WELLBEING_INIT;
  if(health>P2_HEALTH_DECLINE_MAX||villagers.length<=1){p2DeclineTimer=0;return false}
  p2DeclineTimer+=dt;
  if(p2DeclineTimer<P2_DECLINE_INTERVAL)return false;
  p2DeclineTimer=0;
  removeLastVillager();
  message('健康长期低下，一名居民离开了聚落。');
  return true;
}

p2.workInterval=p2WorkInterval;
p2.onStep(p2WellbeingStep);
p2.wellbeing={targets:p2WellbeingTargets,mood:p2WellbeingMood,nutritionCoverage:p2NutritionCoverage,famineGrace:P2_FAMINE_GRACE,
  allowsGrowth:p2HealthAllowsGrowth,declineStep:p2PopulationDeclineStep};

p2.afterLoad.push(()=>{
  // health/happiness/lastBreachAt 的缺省与有限性回填由文件顶部 p2.ensureResource 注册的
  // afterLoad 完成（其注册早于本回调，先填后 clamp）。
  resources.health=clamp(resources.health,0,100);
  resources.happiness=clamp(resources.happiness,0,100);
  p2NutritionInit();
});
