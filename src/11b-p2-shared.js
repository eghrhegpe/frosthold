// ===== 11b：P2 共享接入助手（有序 tick 订阅 / 读档字段回填）=====
// Round3 机制审议抽出（2026-12-29，基点 71aa271）。字典序位于 11-p2-hooks.js 之后、
// 12-p2-tools.js 之前，因此在 12~17 等切片的顶层代码之前执行；只提供接线能力，
// 不改任何默认数值、rnd()、存档结构或 golden 轨迹。
//
// 1) p2.onStep(fn)：有序世界推进订阅，替代「保存原函数 → 重新赋值 p2.wellbeingStep」的链式包装。
//    50-world-step.js 仍只调用一次 p2.wellbeingStep(dt)；dispatcher 按注册顺序执行全部订阅，
//    单个订阅抛错只记 console.error、不中断后续订阅（观察层异常不得拖垮模拟主循环）。
//    注册顺序=文件加载顺序：15 的健康/幸福漂移、17 的账本边沿、17b 的年度反馈、19 的年鉴 tick
//    依次注册，与旧链式包装的「15 在内层、17/17b/19 依次在外层」调用顺序一致。
//    需要在推进前后插入逻辑时，用注册顺序表达，而不是再包一层 p2.wellbeingStep。
//    订阅可直接读取模块级 year/seasonIndex/gameTime 等状态；若未来需要显式季节/年份变更事件，
//    再在本文件小步增加 emit/on 契约，当前全局快照已满足现有观察者。
//    p2.wellbeing.declineStep 目前只有 17 一个观察者，仍保留直接包装（YAGNI，不另造第二套总线）。
//
// 2) p2.onLoad(fn)：带隔离的读档迁移注册。60-persistence-loop.js 仍按 p2.afterLoad 数组顺序执行；
//    经本助手注册的迁移，单条抛错会被捕获并打印，不影响后续迁移。
//
// 3) p2.ensureResource / p2.ensureDelivery：字段默认值 + 读档后重填。
//    立即对当前 resources/deliveries 补默认（新开局/脚本直改），并通过 p2.onLoad 在 load() 用
//    存档对象整体替换 resources/deliveries 之后再补一次。旧代码每个切片各写一份
//    「==null || !Number.isFinite(x)」+ afterLoad.push，这里收敛成一行。
//    isValid 可选：数值传 Number.isFinite，数组传 Array.isArray；不传时按 fallback 类型给默认
//    校验（数组/普通对象按类型，标量要求非 null/undefined）。对象或数组默认值请传工厂函数
//    （如 ()=>[]），避免同一引用被多局/多次读档共享并原地 mutate。
//
// 本提交迁移：15 的 health/happiness/lastBreachAt、14 的 leather（resources+deliveries）、
//    17 的 eventLog 数组。12/13 的 afterLoad 含 clamp、foodTypes 重建、粮仓库存分配等业务迁移，
//    保留原写法，不强行套用。

p2.stepHooks=[];
p2.onStep=function(fn){
  if(typeof fn==='function')p2.stepHooks.push(fn);
  return fn;
};
// 11 原本给的是空函数；这里替换为有序 dispatcher。15 改用 p2.onStep 注册核心漂移。
p2.wellbeingStep=function(dt){
  const hooks=p2.stepHooks;
  for(let i=0;i<hooks.length;i++){
    try{ hooks[i](dt); }
    catch(err){ if(typeof console!=='undefined')console.error('[p2.onStep] 订阅执行异常:',err); }
  }
};

p2.onLoad=function(fn){
  if(typeof fn!=='function')return;
  p2.afterLoad.push(function(){
    try{ fn(); }
    catch(err){ if(typeof console!=='undefined')console.error('[p2.onLoad] 读档迁移异常:',err); }
  });
};

// 注意：target 必须是 getter 而不是对象引用——load() 会用存档对象整体替换 resources/deliveries
// 绑定（60-persistence-loop.js: resources=d.resources||resources），闭包若捕获旧对象，
// afterLoad 回填会写到已废弃的旧对象上。
function p2EnsureOn(getTarget,key,fallback,isValid){
  const isPlainObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  let valid=isValid;
  if(!valid){
    if(Array.isArray(fallback))valid=Array.isArray;
    else if(isPlainObject(fallback))valid=isPlainObject;
    else valid=v=>v!==null&&v!==undefined;
  }
  const fill=function(){
    const target=getTarget();
    if(!target)return;
    if(!valid(target[key]))target[key]=typeof fallback==='function'?fallback():fallback;
  };
  fill();
  p2.onLoad(fill);
  return getTarget()[key];
}
p2.ensureResource=function(key,fallback,isValid){return p2EnsureOn(()=>resources,key,fallback,isValid);};
p2.ensureDelivery=function(key,fallback,isValid){return p2EnsureOn(()=>deliveries,key,fallback,isValid);};
